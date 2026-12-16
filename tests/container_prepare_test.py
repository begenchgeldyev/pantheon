import hashlib
import json
import os
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy"))

from container import prepare
from recovery import inventory
import runtime


class ContainerPrepareTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.recovered = self.root / "recovered"
        self.state = self.recovered / "state"
        self.manifest = self.recovered / "manifest.json"
        self.home = self.root / "new-home"
        self.write_database("state/openclaw.sqlite", "cron_jobs", [(1, 0), (2, 1)])
        self.write_database("agents/main/agent/openclaw-agent.sqlite", "sessions", [(1, 1)])
        self.write_database("agents/parked/agent/openclaw-agent.sqlite", "sessions", [(1, 0), (2, 0)])
        self.write("agents/parked/sessions/example.jsonl", '{}\n')
        self.write("workspace/MEMORY.md", "synthetic memory")
        self.write("workspace-parked/MEMORY.md", "retained memory")
        self.write("workspace/runtime/notes.md", "workspace data, not an installed runtime")
        self.write("config-inventory.json", '{"agents":["main"],"bindings":[],"integrations":{}}')

    def write_database(self, name, table, rows):
        path = self.state / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path)) as db:
            db.execute(f"CREATE TABLE {table} (id INTEGER, enabled INTEGER)")
            db.executemany(f"INSERT INTO {table} VALUES (?, ?)", rows)
            db.commit()

    def write(self, name, contents):
        path = self.state / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents)
        return path

    def seal(self):
        expected = inventory(self.state)
        self.manifest.write_text(json.dumps(expected))
        return expected

    def run_cli(self, recovered, home):
        return subprocess.run(
            [sys.executable, ROOT / "deploy/container/prepare.py", recovered, home],
            cwd=self.root, capture_output=True, text=True,
        )

    def test_cli_builds_private_writable_home_without_changing_original(self):
        self.write("state/openclaw.sqlite-shm", "transient")
        (self.state / "workspace/example.db-shm").mkdir()
        memory = self.state / "workspace/MEMORY.md"
        memory.chmod(0o444)
        self.state.chmod(0o555)
        expected = self.seal()
        original_manifest = self.manifest.read_bytes()

        result = self.run_cli(self.recovered, self.home)
        self.assertEqual(result.returncode, 0, result.stderr)

        copied_state = self.home / ".openclaw"
        copied = inventory(copied_state)
        self.assertEqual(copied["directories"], expected["directories"])
        self.assertEqual(copied["tables"], expected["tables"])
        self.assertEqual({name: file["sha256"] for name, file in copied["files"].items()},
                         {name: file["sha256"] for name, file in expected["files"].items()})
        self.assertTrue(all(file["mode"] == 0o600 for file in copied["files"].values()))
        self.assertEqual({entry.name for entry in self.home.iterdir()}, {".openclaw", ".local"})
        self.assertEqual(list((self.home / ".local/state/pantheon").iterdir()), [])
        for folder in (self.home, *(path for path in self.home.rglob("*") if path.is_dir())):
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        self.assertFalse((copied_state / "state/openclaw.sqlite-shm").exists())
        self.assertTrue((self.state / "state/openclaw.sqlite-shm").exists())
        self.assertEqual(self.manifest.read_bytes(), original_manifest)
        self.assertEqual(inventory(self.state), expected)
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o555)

    def test_moves_complete_durable_pantheon_state_out_of_openclaw_state(self):
        contents = {
            "monitor/state.json": json.dumps({"baseline_at": "2026-11-12T00:00:00Z", "seen": ["job:synthetic"]}),
            "standups/2026-11-12/state.json": json.dumps({"stage": "submitted", "attempt": "synthetic"}),
        }
        for name, text in contents.items():
            self.write(f"pantheon-receipts/{name}", text).chmod(0o444)
        source = self.state / "pantheon-receipts"
        (source / "empty").mkdir()
        source.chmod(0o555)
        expected = self.seal()
        original_manifest = self.manifest.read_bytes()

        result = self.run_cli(self.recovered, self.home)
        self.assertEqual(result.returncode, 0, result.stderr)

        restored = self.home / ".local/state/pantheon"
        self.assertFalse((self.home / ".openclaw/pantheon-receipts").exists())
        self.assertEqual({str(path.relative_to(restored)) for path in restored.rglob("*") if path.is_file()},
                         set(contents))
        self.assertTrue((restored / "empty").is_dir())
        for folder in (restored, *(path for path in restored.rglob("*") if path.is_dir())):
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        for name, text in contents.items():
            self.assertEqual((restored / name).read_text(), text)
            self.assertEqual(stat.S_IMODE((restored / name).stat().st_mode), 0o600)
        self.assertEqual(inventory(self.state), expected)
        self.assertEqual(self.manifest.read_bytes(), original_manifest)
        self.assertEqual(stat.S_IMODE(source.stat().st_mode), 0o555)

    def test_rejects_reserved_receipts_path_that_is_not_a_directory(self):
        entry = self.write("pantheon-receipts", "not a directory")
        self.seal()
        with self.assertRaisesRegex(ValueError, "pantheon-receipts must be a real directory"):
            prepare.prepare(self.recovered, self.home)
        entry.unlink()
        entry.symlink_to(self.state / "workspace", target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "pantheon-receipts must be a real directory"):
            prepare.prepare(self.recovered, self.home)
        self.assertFalse(self.home.exists())

    def test_rejects_live_config_credentials_and_installed_code_even_if_verified(self):
        for name in (
            ".env", "workspace/.env.local", "openclaw.json", "openclaw.json.bak.1",
            "agents/main/agent/auth-profiles.json", "agents/main/agent/models.json",
            "identity/device.json", "telegram-bot-token", "credentials/channel.json",
            "extensions/synthetic.js", "workspace/node_modules/dependency/index.js", "runtime/bin/openclaw",
            "tools/bin/synthetic", "mcp/server/synthetic.js",
        ):
            with self.subTest(name=name):
                path = self.write(name, "synthetic")
                self.seal()
                with self.assertRaisesRegex(ValueError, "provisioned separately"):
                    prepare.prepare(self.recovered, self.home)
                self.assertFalse(self.home.exists())
                path.unlink()
                for parent in path.parents:
                    if parent == self.state or any(parent.iterdir()):
                        break
                    parent.rmdir()

    def test_rejects_tampered_capture_without_disclosing_paths(self):
        self.seal()
        self.write("workspace/MEMORY.md", "unexpected change")
        result = self.run_cli(self.recovered, self.home)
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(str(self.recovered), result.stderr)
        self.assertFalse(self.home.exists())

    def test_rejects_symlink_entries_and_special_files(self):
        self.seal()
        sensitive = self.root / "separate"
        sensitive.write_text("do not copy")
        entry = self.state / "workspace/link"
        entry.symlink_to(sensitive)
        with self.assertRaises(ValueError):
            prepare.prepare(self.recovered, self.home)
        entry.unlink()
        os.mkfifo(entry)
        with self.assertRaises(ValueError):
            prepare.prepare(self.recovered, self.home)
        self.assertFalse(self.home.exists())
        self.assertEqual(sensitive.read_text(), "do not copy")

    def test_rejects_nested_dangerous_symlink_and_existing_paths(self):
        self.seal()
        alias = self.root / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        existing = self.root / "existing"
        existing.mkdir()
        sentinel = existing / "keep"
        sentinel.write_text("untouched")
        broken = self.root / "broken"
        broken.symlink_to(self.root / "missing")
        for recovered, home in (
            (self.recovered, existing), (self.recovered, broken), (self.recovered, self.recovered / "child"),
            (self.recovered, self.root), (self.recovered, Path("relative")),
            (self.recovered, self.root / ".openclaw"), (self.recovered, Path("/")),
            (self.recovered, self.root / "unused/../new-home"),
            (alias / "recovered", self.home), (self.recovered, alias / "new-home"),
        ):
            with self.subTest(recovered=recovered, home=home), self.assertRaises(ValueError):
                prepare.prepare(recovered, home)
        self.assertFalse(self.home.exists())
        self.assertEqual(sentinel.read_text(), "untouched")
        self.assertTrue(broken.is_symlink())

    def test_rechecks_copied_manifest_bytes_and_file_hashes_before_publishing(self):
        self.seal()
        copytree = prepare.shutil.copytree

        for name in ("manifest.json", "state/workspace/MEMORY.md"):
            def damage_copy(source, destination, *args, **kwargs):
                copy = copytree(source, destination, *args, **kwargs)
                if Path(source) == self.recovered:
                    damaged = Path(copy) / name
                    damaged.write_bytes(damaged.read_bytes() + b"\n")
                return copy

            with self.subTest(name=name), patch.object(prepare.shutil, "copytree", side_effect=damage_copy):
                with self.assertRaisesRegex(ValueError, "does not match"):
                    prepare.prepare(self.recovered, self.home)
            self.assertFalse(self.home.exists())
            self.assertEqual(set(self.root.iterdir()), {self.recovered})

    def test_concurrent_destination_is_not_overwritten(self):
        self.seal()

        def claim_destination(payload, home):
            home.mkdir()
            (home / "keep").write_text("winner")
            runtime.publish(payload, home)

        with patch.object(prepare, "publish", side_effect=claim_destination):
            with self.assertRaises(FileExistsError):
                prepare.prepare(self.recovered, self.home)
        self.assertEqual({entry.name for entry in self.home.iterdir()}, {"keep"})


class GatewayOnlyRuntimeTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.artifacts = self.root / "artifacts"
        self.artifacts.mkdir()
        node = self.artifacts / "node.tar"
        with tarfile.open(node, "w") as archive:
            package = tarfile.TarInfo("node-v1.2.3-linux-x64")
            package.type = tarfile.DIRTYPE
            archive.addfile(package)
        openclaw = self.artifacts / "openclaw.tgz"
        openclaw.write_bytes(b"mock package")
        self.pins = {
            name: {"version": "1.2.3", "file": artifact.name,
                   "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest()}
            for name, artifact in (("node", node), ("openclaw", openclaw))
        }
        self.pins["proxy"] = {"file": "absent.tar.gz", "sha256": "0" * 64}
        self.pin_file = self.root / "releases.json"
        self.pin_file.write_text(json.dumps(self.pins))
        self.bundle = self.root / "bundle"
        self.version = self.pins["openclaw"]["version"]
        self.redirect_package = None
        self.enterContext(patch.object(runtime, "PINS_FILE", self.pin_file))
        self.enterContext(patch.object(runtime.os, "geteuid", return_value=1000))
        self.install = self.enterContext(patch.object(runtime.subprocess, "run", side_effect=self.pretend_npm_install))

    def pretend_npm_install(self, args, **kwargs):
        prefix = args[args.index("--prefix") + 1]
        self.staged_package = prefix / "lib/node_modules/openclaw"
        self.staged_package.parent.mkdir(parents=True)
        if self.redirect_package is not None:
            self.staged_package.symlink_to(self.redirect_package, target_is_directory=True)
            return
        self.staged_package.mkdir()
        (self.staged_package / "package.json").write_text(json.dumps({"version": self.version}))

    def test_gateway_only_patches_staged_package_and_does_not_stage_proxy(self):
        def patch_staged(package):
            self.assertEqual(package, self.staged_package)
            self.assertFalse(self.bundle.exists())
            (package / "patched").touch()

        with patch.object(runtime, "patch_openclaw", side_effect=patch_staged) as patch_openclaw:
            runtime.stage(self.artifacts, self.bundle, gateway_only=True)
            with self.assertRaises(FileNotFoundError):
                runtime.stage(self.artifacts, self.root / "default-bundle")
        self.install.assert_called_once()
        patch_openclaw.assert_called_once_with(self.staged_package)
        self.assertTrue((self.bundle / "node/lib/node_modules/openclaw/patched").is_file())
        self.assertEqual({entry.name for entry in self.bundle.iterdir()}, {"node", "releases.json"})
        self.assertEqual(json.loads((self.bundle / "releases.json").read_text()),
                         {name: self.pins[name] for name in ("node", "openclaw")})
        self.assertEqual(json.loads(self.pin_file.read_text()), self.pins)

    def test_patch_failure_discards_unpublished_bundle(self):
        def fail_after_partial_patch(package):
            (package / "partially-patched").touch()
            raise ValueError("pristine OpenClaw chunk mismatch")

        with patch.object(runtime, "patch_openclaw", side_effect=fail_after_partial_patch):
            with self.assertRaisesRegex(ValueError, "pristine OpenClaw chunk mismatch"):
                runtime.stage(self.artifacts, self.bundle, gateway_only=True)
        self.assertEqual(set(self.root.iterdir()), {self.artifacts, self.pin_file})

    def test_version_mismatch_is_rejected_before_patch(self):
        self.version = "0.0.0"
        with patch.object(runtime, "patch_openclaw") as patch_openclaw:
            with self.assertRaisesRegex(ValueError, "version does not match"):
                runtime.stage(self.artifacts, self.bundle, gateway_only=True)
        patch_openclaw.assert_not_called()
        self.assertFalse(self.bundle.exists())

    def test_redirected_package_is_not_patched(self):
        self.redirect_package = self.root / "other-openclaw"
        self.redirect_package.mkdir()
        package_json = self.redirect_package / "package.json"
        package_json.write_text(json.dumps({"version": self.version}))
        with patch.object(runtime, "patch_openclaw") as patch_openclaw:
            with self.assertRaisesRegex(ValueError, "must resolve to its staged path"):
                runtime.stage(self.artifacts, self.bundle, gateway_only=True)
        patch_openclaw.assert_not_called()
        self.assertEqual(set(self.redirect_package.iterdir()), {package_json})
        self.assertFalse(self.bundle.exists())
