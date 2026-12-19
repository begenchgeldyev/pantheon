from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from deploy import native_images


class NativeImagePatchTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.package = self.root / "openclaw"
        self.dist = self.package / "dist"
        self.dist.mkdir(parents=True)
        self.write_version(native_images.VERSION)
        self.first = self.dist / "first.mjs"
        self.second = self.dist / "second.mjs"
        self.original = b"before\n"
        self.patched = b"after\n"
        self.first.write_bytes(self.original)
        self.second.write_bytes(self.original)
        self.helper = self.dist / native_images.HELPER
        self.patches = {
            path.name: (sha256(self.original).hexdigest(), ("before", "after"))
            for path in (self.first, self.second)
        }
        self.enterContext(patch.object(native_images, "PATCHES", self.patches))

    def write_version(self, version):
        (self.package / "package.json").write_text(json.dumps({"version": version}))

    def assert_not_patched(self, second=None):
        self.assertEqual(self.first.read_bytes(), self.original)
        self.assertEqual(self.second.read_bytes(), self.original if second is None else second)
        self.assertFalse(self.helper.exists())

    def test_patch_updates_chunks_and_installs_helper_only_once(self):
        native_images.patch_openclaw(self.package)
        helper_source = Path(native_images.__file__).with_name("native-images.mjs")
        before_repatch = {path: path.read_bytes() for path in (self.first, self.second, self.helper)}
        self.assertEqual(before_repatch, {
            self.first: self.patched,
            self.second: self.patched,
            self.helper: helper_source.read_bytes(),
        })
        with self.assertRaisesRegex(ValueError, "pristine"):
            native_images.patch_openclaw(self.package)
        self.assertEqual({path: path.read_bytes() for path in before_repatch}, before_repatch)

    def test_rejects_version_mismatch_without_writes(self):
        self.write_version("0.0.0")
        with self.assertRaisesRegex(ValueError, "requires OpenClaw"):
            native_images.patch_openclaw(self.package)
        self.assert_not_patched()

    def test_refuses_existing_profile_helper_before_creating_other_files(self):
        (self.dist / 'pantheon-agent-profiles.mjs').write_text('existing')
        with self.assertRaises(FileExistsError):
            native_images.patch_openclaw(self.package)
        self.assert_not_patched()

    def test_rejects_pristine_digest_drift_without_writing_earlier_chunk(self):
        drift = b"before\nchanged\n"
        self.second.write_bytes(drift)
        with self.assertRaisesRegex(ValueError, "non-pristine.*second\\.mjs"):
            native_images.patch_openclaw(self.package)
        self.assert_not_patched(second=drift)

    def test_rejects_ambiguous_anchor_even_with_matching_digest(self):
        ambiguous = self.original * 2
        self.second.write_bytes(ambiguous)
        self.patches[self.second.name] = (sha256(ambiguous).hexdigest(), ("before", "after"))
        with self.assertRaisesRegex(ValueError, "anchor is not unique.*second\\.mjs"):
            native_images.patch_openclaw(self.package)
        self.assert_not_patched(second=ambiguous)

    def test_rejects_dist_symlink_without_writing_outside_package(self):
        outside = self.root / "outside-dist"
        self.dist.rename(outside)
        self.dist.symlink_to(outside, target_is_directory=True)
        with self.assertRaises((ValueError, OSError)):
            native_images.patch_openclaw(self.package)
        self.assertTrue(self.dist.is_symlink())
        self.assertEqual(set(outside.iterdir()), {outside / self.first.name, outside / self.second.name})
        self.assert_not_patched()

    def assert_rejects_linked_chunk(self, link):
        outside = self.root / "outside.mjs"
        outside.write_bytes(self.original)
        self.second.unlink()
        link(outside)
        with self.assertRaises((ValueError, OSError)):
            native_images.patch_openclaw(self.package)
        self.assertEqual(outside.read_bytes(), self.original)
        self.assertTrue(self.second.samefile(outside))
        self.assert_not_patched()

    def test_rejects_symlinked_chunk_without_writing_outside_package(self):
        self.assert_rejects_linked_chunk(self.second.symlink_to)

    def test_rejects_hardlinked_chunk_without_writing_outside_package(self):
        self.assert_rejects_linked_chunk(self.second.hardlink_to)

    def test_rejects_helper_symlink_without_writing_through_it(self):
        outside = self.root / "not-created.mjs"
        self.helper.symlink_to(outside)
        with self.assertRaises((ValueError, OSError)):
            native_images.patch_openclaw(self.package)
        self.assertTrue(self.helper.is_symlink())
        self.assertFalse(outside.exists())
        self.assert_not_patched()
