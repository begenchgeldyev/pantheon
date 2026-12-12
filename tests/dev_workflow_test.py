import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


CONTAINER = Path(__file__).resolve().parents[1] / "deploy/container"
IMAGE = "sha256:" + "a" * 64

FAKE_TOOLS = r'''
import json
import os
from pathlib import Path
import sys

fixture = Path(__file__).parent.parent
options = json.loads((fixture / "options.json").read_text())
tool = Path(sys.argv[0]).name
args = sys.argv[1:]
entry = {"tool": tool, "args": args, "env": dict(os.environ)}
if tool == "docker" and "--build-context" in args:
    context = Path(args[args.index("--build-context") + 1].split("=", 1)[1])
    entry["artifacts"] = {p.name: p.read_text() for p in context.iterdir()}
    entry["artifact_modes"] = {p.name: p.stat().st_mode & 0o777 for p in context.iterdir()}
    entry["context_mode"] = context.stat().st_mode & 0o777
with (fixture / "calls.jsonl").open("a") as log:
    log.write(json.dumps(entry) + "\n")

if tool == "curl":
    if options.get("curl_rc"):
        sys.exit(options["curl_rc"])
    body = options["downloads"][args[-1]] if not options.get("bad_archive") else "wrong bytes"
    Path(args[args.index("--output") + 1]).write_text(body)
elif tool == "docker":
    if "buildx" in args:
        if options.get("build_rc"):
            sys.exit(options["build_rc"])
        Path(args[args.index("--iidfile") + 1]).write_text(options["image"])
    elif "inspect" in args:
        print(options["image"])
    elif "up" in args:
        sys.exit(options.get("up_rc", 0))
    elif "exec" in args:
        sys.exit(options.get("ready_rc", 0))
    elif "stop" in args:
        sys.exit(options.get("stop_rc", 0))
    else:
        sys.exit("unexpected docker call")
'''


class DevWorkflowTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.fixture = Path(directory.name).resolve()
        self.root = self.fixture / "fixture worktree"
        self.script = self.root / "deploy/container/dev"
        self.script.parent.mkdir(parents=True)
        for name in ("dev", "compose.json", "Dockerfile"):
            shutil.copyfile(CONTAINER / name, self.script.parent / name)
        self.pins = {}
        downloads = {}
        for package, filename in (
            ("node", "node-v0.0.0-linux-x64.tar.xz"),
            ("openclaw", "openclaw-0.0.0.tgz"),
            ("proxy", "proxy-0.0.0.tar.gz"),
        ):
            url = f"https://example.invalid/{filename}"
            body = f"synthetic {package} archive"
            downloads[url] = body
            self.pins[package] = {"file": filename, "url": url, "sha256": hashlib.sha256(body.encode()).hexdigest()}
        (self.root / "deploy/releases.json").write_text(json.dumps(self.pins))
        (self.root / ".env").write_text("COMPOSE_FILE=production.json\nPANTHEON_HOME=/must-not-use\n")
        self.private = self.fixture / "outside"
        self.private.mkdir()
        binaries = self.fixture / "bin"
        binaries.mkdir()
        for tool in ("docker", "curl"):
            stub = binaries / tool
            stub.write_text(f"#!{sys.executable}\n{FAKE_TOOLS}")
            stub.chmod(0o700)
        self.options = {"downloads": downloads, "image": IMAGE}
        self.environment = {
            "PATH": f"{binaries}:/usr/bin:/bin",
            "HOME": str(self.private),
            "DOCKER_HOST": "tcp://example.invalid:2375",
            "DOCKER_CONTEXT": "remote",
            "DOCKER_CONFIG": str(self.private),
            "BUILDX_BUILDER": "remote",
            "BUILDX_CONFIG": str(self.private),
            "COMPOSE_FILE": "production.json",
            "COMPOSE_PROFILES": "production",
            "COMPOSE_PROJECT_NAME": "pantheon-production",
            "COMPOSE_ENV_FILES": str(self.root / ".env"),
            "PANTHEON_HOME": str(self.private),
            "PANTHEON_CONFIG": str(self.private / "config.json"),
            "PANTHEON_GATEWAY_IMAGE_ID": "b" * 64,
        }
        self.dev = self.root / ".pantheon-dev"
        self.log = self.fixture / "calls.jsonl"

    def invoke(self, *args, **options):
        (self.fixture / "options.json").write_text(json.dumps(self.options | options))
        self.log.write_text("")
        result = subprocess.run(
            ["/bin/bash", str(self.script), *args], cwd=self.fixture, env=self.environment,
            text=True, capture_output=True, timeout=8,
        )
        return result, [json.loads(line) for line in self.log.read_text().splitlines()]

    def assert_compose(self, entry):
        self.assertEqual(entry["tool"], "docker")
        self.assertEqual(entry["args"][:2], ["--host", "unix:///var/run/docker.sock"])
        self.assertEqual(entry["args"][2], "--config")
        self.assertTrue(Path(entry["args"][3]).is_relative_to(self.dev))
        project = "pantheon-dev-" + hashlib.sha256(os.fsencode(self.root)).hexdigest()[:24]
        self.assertEqual(entry["args"][4:15], [
            "compose", "--env-file", "/dev/null", "--project-directory", str(self.root),
            "--project-name", project, "-f", str(self.script.parent / "compose.json"), "--profile", "rehearsal",
        ])
        self.assertEqual(entry["env"]["PANTHEON_HOME"], str(self.dev / "home"))
        self.assertFalse((set(self.environment) - {"PATH", "PANTHEON_HOME", "PANTHEON_GATEWAY_IMAGE_ID"}) & entry["env"].keys())

    def test_first_start_and_repeat_use_only_pinned_gateway_archives_and_rehearsal(self):
        result, calls = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(IMAGE, result.stdout)
        self.assertIn("Gateway ready", result.stdout)
        self.assertEqual([entry["tool"] for entry in calls], ["curl", "curl", "docker", "docker", "docker", "docker"])
        self.assertEqual([entry["args"][-1] for entry in calls[:2]], [self.pins[key]["url"] for key in ("node", "openclaw")])
        for entry in calls[:2]:
            self.assertEqual(entry["args"][0], "-q")
        for entry in calls[2:4]:
            self.assertEqual(entry["args"][:2], ["--host", "unix:///var/run/docker.sock"])
            self.assertFalse((set(self.environment) - {"PATH"}) & entry["env"].keys())
        self.assertEqual(calls[2]["args"][4:11], ["buildx", "build", "--builder", "default", "--platform", "linux/amd64", "--load"])
        self.assertEqual(calls[2]["args"][-5:], ["-f", str(self.script.parent / "Dockerfile"), "-t", "pantheon-gateway:local", str(self.root)])
        self.assertEqual(calls[2]["artifacts"], {self.pins[key]["file"]: f"synthetic {key} archive" for key in ("node", "openclaw")})
        self.assertEqual(set(p.name for p in (self.dev / "artifacts").iterdir()), set(calls[2]["artifacts"]))
        self.assertEqual(calls[2]["artifact_modes"], {name: 0o644 for name in calls[2]["artifacts"]})
        self.assertEqual(calls[2]["context_mode"], 0o700)
        cache = self.dev / "artifacts"
        self.assertEqual(cache.stat().st_mode & 0o777, 0o700)
        self.assertTrue(all(path.stat().st_mode & 0o777 == 0o644 for path in cache.iterdir()))
        self.assertEqual((self.dev / "image-id").read_text(), IMAGE + "\n")
        self.assertEqual(calls[3]["args"][4:], ["image", "inspect", "--format", "{{.Id}}", IMAGE])
        for entry in calls[4:]:
            self.assert_compose(entry)
            self.assertEqual(entry["env"]["PANTHEON_GATEWAY_IMAGE_ID"], IMAGE.removeprefix("sha256:"))
        self.assertEqual(calls[4]["args"][15:], ["up", "--detach", "--no-build", "--pull", "never", "gateway"])
        self.assertEqual(calls[5]["args"][15:21], ["exec", "-T", "gateway", "/usr/bin/python3", "-I", "-c"])
        self.assertIn('("127.0.0.1", 18789)', calls[5]["args"][21])
        self.assertIn("time.monotonic() + 40", calls[5]["args"][21])
        for path in ("home/.openclaw", "home/.local/state/pantheon"):
            self.assertTrue((self.dev / path).is_dir())
            self.assertEqual((self.dev / path).stat().st_mode & 0o777, 0o700)

        marker = self.dev / "home/.openclaw/synthetic"
        marker.write_text("retained")
        binaries = self.dev / "bin"
        binaries.mkdir()
        binary = binaries / "local-tool"
        binary.write_text("keep")
        node = cache / self.pins["node"]["file"]
        node.chmod(0o600)
        next_image = "sha256:" + "b" * 64
        repeated, repeat_calls = self.invoke(image=next_image)
        self.assertEqual(repeated.returncode, 0, repeated.stderr)
        self.assertEqual([entry["tool"] for entry in repeat_calls], ["docker"] * 4)
        self.assertEqual(repeat_calls[2]["args"][4:], calls[4]["args"][4:])
        self.assertEqual(marker.read_text(), "retained")
        self.assertEqual(binary.read_text(), "keep")
        self.assertEqual(node.stat().st_mode & 0o777, 0o600)
        self.assertEqual(repeat_calls[0]["artifact_modes"][node.name], 0o644)
        self.assertEqual((self.dev / "image-id").read_text(), next_image + "\n")
        self.assertEqual(list(self.dev.glob("run.*")), [])
        self.assertEqual(list(self.private.iterdir()), [])

    def test_stop_never_builds_downloads_or_binds_state(self):
        result, calls = self.invoke("stop")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(calls), 1)
        self.assert_compose(calls[0])
        self.assertEqual(calls[0]["args"][15:], ["stop", "gateway"])
        self.assertFalse((self.dev / "home").exists())
        self.assertFalse((self.dev / "artifacts").exists())
        failed, calls = self.invoke("stop", stop_rc=19)
        self.assertEqual(failed.returncode, 19)
        self.assertEqual(len(calls), 1)

    def test_corrupt_cache_is_rechecked_and_bad_download_never_builds(self):
        cache = self.dev / "artifacts"
        cache.mkdir(parents=True)
        node = cache / self.pins["node"]["file"]
        node.write_text("corrupt cache")
        result, calls = self.invoke(bad_archive=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("checksum mismatch", result.stderr)
        self.assertEqual([entry["tool"] for entry in calls], ["curl"])
        self.assertEqual(node.read_text(), "corrupt cache")
        result, _ = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(node.read_text(), "synthetic node archive")

    def test_subprocess_failure_propagates_without_reporting_ready(self):
        for option, status, expected_calls in [("curl_rc", 21, 1), ("build_rc", 22, 3), ("up_rc", 23, 3), ("ready_rc", 24, 4)]:
            with self.subTest(option=option):
                result, calls = self.invoke(**{option: status})
                self.assertEqual(result.returncode, status)
                self.assertEqual(len(calls), expected_calls)
                self.assertNotIn("Gateway ready", result.stdout)
                if option == "ready_rc":
                    self.assertIn("did not become ready", result.stderr)
                self.assertFalse((self.dev / "image-id").exists())

    def test_ready_image_replaces_symlink_without_writing_through_it(self):
        target = self.private / "unrelated"
        target.write_text("untouched")
        self.dev.mkdir()
        marker = self.dev / "image-id"
        marker.symlink_to(target)
        result, _ = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(marker.is_symlink())
        self.assertEqual(marker.read_text(), IMAGE + "\n")
        self.assertEqual(target.read_text(), "untouched")
        result, _ = self.invoke(image="sha256:" + "b" * 64, ready_rc=24)
        self.assertEqual(result.returncode, 24)
        self.assertEqual(marker.read_text(), IMAGE + "\n")

    def test_symlinked_paths_fail_before_docker_or_download(self):
        for path in (
            self.dev, self.dev / "artifacts", self.dev / "home/.openclaw", self.dev / "home/.local/state",
            self.dev / "artifacts" / self.pins["node"]["file"],
        ):
            with self.subTest(path=path):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.symlink_to(self.private)
                result, calls = self.invoke()
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])
                path.unlink()
        self.assertEqual(list(self.private.iterdir()), [])

    def test_dev_state_dotenv_is_refused(self):
        state = self.dev / "home/.openclaw"
        state.mkdir(parents=True)
        (state / ".env").write_text("TOKEN=synthetic\n")
        result, calls = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("dev state .env", result.stderr)
        self.assertEqual(calls, [])
