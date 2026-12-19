import errno
import json
import os
from pathlib import Path
import pty
import re
import shutil
import subprocess
import tempfile
import unittest


CONTAINER = Path(__file__).resolve().parents[1] / "deploy/container"
IMAGE = "sha256:" + "a" * 64
OLD = "b" * 64
NEW = "c" * 64
HOST = "pantheon-fixture"

FAKE_SSH = '''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

root = Path(__file__).resolve().parent
args = sys.argv[1:]
with (root / "log").open("a") as log:
    log.write(json.dumps(["ssh", *args]) + "\\n")
separator = args.index("--")
assert args[separator + 1] == "pantheon-fixture"
assert args[separator + 2] == "/opt/pantheon/deploy/container/deploy-remote"
if json.loads((root / "scenario").read_text())["case"] == "compose_mismatch":
    with (root / "compose.integrations.json").open("a") as file:
        file.write("\\n")
os.execve(root / "deploy-remote", ["deploy-remote", *args[separator + 3:]], {**os.environ, "REMOTE": "1"})
'''

FAKE_DOCKER = '''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

root = Path(__file__).resolve().parent
data = json.loads((root / "scenario").read_text())
case, image = data["case"], data["image"]
cli = sys.argv[1:]
assert cli[:2] == ["--host", "unix:///var/run/docker.sock"]
assert "DOCKER_CONTEXT" not in os.environ and "DOCKER_HOST" not in os.environ
args = cli[2:]
local = "PANTHEON_GATEWAY_IMAGE_ID" not in os.environ
with (root / "log").open("a") as log:
    log.write(json.dumps(["local" if local else "remote", *args]) + "\\n")

if args[:2] == ["image", "inspect"]:
    if local:
        assert args[2:] == ["--format", "{{.Id}}", image]
        if case == "missing_local":
            sys.exit(1)
        print("sha256:" + "0" * 64 if case == "bad_local" else image)
    else:
        assert args[2:] == ["--format", "{{.Id}}", image]
        assert (root / "loaded").exists()
        print("sha256:" + "0" * 64 if case == "image_mismatch" else image)
elif args[:2] == ["image", "save"]:
    assert local and args[2:] == [image]
    if case == "save_failure":
        sys.exit(1)
    print(image)
elif args == ["image", "load"]:
    assert not local
    stream = sys.stdin.read()
    if stream != image + "\\n" or case == "load_failure":
        sys.exit(1)
    (root / "loaded").touch()
elif args[0] == "compose":
    assert not local and os.environ["PANTHEON_GATEWAY_IMAGE_ID"] == image.split(":")[1]
    assert args[1:13] == ["--project-name", "pantheon-production", "--project-directory", str(root),
                          "--env-file", str(root / "production.env"), "-f", str(root / "compose.production.json"),
                          "-f", str(root / "compose.integrations.json"), "--profile", "production"]
    if args[13:] == ["config", "--format", "json"]:
        print(json.dumps(data["model"]))
    else:
        assert args[13:] == ["up", "-d", "--no-deps", "--no-build", "--pull", "never", "gateway"]
        if case == "update_failure":
            sys.exit(1)
        (root / "updated").touch()
elif args[0] == "ps":
    if case != "native" and not (case == "vanished" and (root / "loaded").exists()):
        after = (root / "updated").exists() or (case == "replaced" and (root / "loaded").exists())
        print(data["new"] if after else data["old"])
        if case == "duplicate":
            print(data["new"])
elif args[:2] == ["container", "inspect"]:
    status = data["container"]
    if case == "replaced" and (root / "loaded").exists():
        status["Id"] = data["new"]
    elif (root / "updated").exists():
        status["Id"] = data["new"]
        if case != "wrong_updated_image":
            status["Image"] = image
    assert args[2:] == [status["Id"]]
    print(json.dumps([status]))
elif args[0] == "exec":
    assert args[1:5] == [data["new"], "python3", "-I", "-c"] and "127.0.0.1" in args[5] and "18789" in args[5]
    sys.exit(1 if case == "readiness_failure" else 0)
else:
    raise AssertionError(args)
'''


class DeployWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        checkout = self.root / "checkout"
        scripts = checkout / "deploy/container"
        scripts.mkdir(parents=True)
        self.deploy = scripts / "deploy"
        shutil.copy(CONTAINER / "deploy", self.deploy)
        self.record = checkout / ".pantheon-dev/image-id"
        self.record.parent.mkdir()
        self.record.write_text(IMAGE + "\n")
        for name in ("compose.production.json", "compose.integrations.json"):
            shutil.copy(CONTAINER / name, self.root / name)
            shutil.copy(CONTAINER / name, scripts / name)
        helper = (CONTAINER / "deploy-remote").read_text()
        helper = helper.replace("dir=/opt/pantheon/deploy/container", f'dir="{self.root}"')
        helper = helper.replace("env_file=/etc/pantheon/production.env", 'env_file="$dir/production.env"')
        self.executable("deploy-remote", helper)
        self.executable("ssh", FAKE_SSH)
        self.executable("docker", FAKE_DOCKER)
        self.executable("sleep", "#!/bin/sh\nexit 0\n")
        (self.root / "production.env").touch(mode=0o600)

    def executable(self, name, contents):
        path = self.root / name
        path.write_text(contents)
        path.chmod(0o700)

    def scenario(self, case):
        files = [self.root / name for name in ("compose.production.json", "compose.integrations.json")]
        base, integrations = (json.loads(file.read_text())["services"]["gateway"] for file in files)
        volumes = base["volumes"] + integrations["volumes"]
        for volume in volumes:
            volume["source"] = re.sub(r"\$\{PANTHEON_(HOME|CONFIG|INTEGRATIONS)(?::\?[^}]+)?\}",
                                      lambda match: str(self.root / match[1].lower()), volume["source"])
        mounts = [dict(Type="bind", Source=v["source"], Destination=v["target"], RW=not v.get("read_only"))
                  for v in volumes]
        labels = {f"com.docker.compose.{key}": value for key, value in {
            "project": "pantheon-production", "service": "gateway", "oneoff": "False",
            "project.working_dir": str(self.root), "project.config_files": ",".join(map(str, files)),
        }.items()}
        if case == "wrong_labels":
            labels["com.docker.compose.project"] = "other"
        if case == "swapped_mount":
            mounts[-1]["Source"] += "-different"
        base.update(image=IMAGE, volumes=volumes)
        model = {"name": "pantheon-production", "services": {"gateway": base}}
        container = dict(Id=OLD, Name="/pantheon-gateway", Image="sha256:" + "d" * 64, Mounts=mounts,
                         State=dict(Running=case != "stopped", Restarting=False),
                         Config=dict(User="1000:1000", Cmd=["production"], Labels=labels, Env=[
                             "OPENCLAW_CONFIG_PATH=" + ("/other" if case == "wrong_config" else "/run/pantheon/openclaw.json")
                         ]))
        (self.root / "scenario").write_text(json.dumps(dict(case=case, image=IMAGE, old=OLD, new=NEW,
                                                            model=model, container=container)))

    def run_deploy(self, case="success", *, host=HOST, approval=HOST, interactive=True):
        self.scenario(case)
        for name in ("log", "loaded", "updated"):
            (self.root / name).unlink(missing_ok=True)
        env = {**os.environ, "PATH": f"{self.root}:{os.environ['PATH']}", "PANTHEON_DEPLOY_HOST": host,
               "DOCKER_CONTEXT": "must-not-use", "DOCKER_HOST": "tcp://must-not-use"}
        if interactive:
            master, slave = pty.openpty()
            try:
                os.write(master, (approval + "\n").encode())
                with subprocess.Popen([self.deploy], env=env, cwd=self.root, stdin=slave, stderr=slave,
                                      stdout=subprocess.PIPE, text=True) as process:
                    stdout, _ = process.communicate(timeout=10)
                    status = process.returncode
                # The terminal can return the echoed approval separately from
                # the diagnostic. Close our writer and drain through EOF.
                os.close(slave)
                slave = None
                output = bytearray()
                while True:
                    try:
                        chunk = os.read(master, 8192)
                    except OSError as exc:
                        if exc.errno == errno.EIO:  # Linux PTY hangup
                            break
                        raise
                    if not chunk:
                        break
                    output.extend(chunk)
                stderr = output.decode()
            finally:
                os.close(master)
                if slave is not None:
                    os.close(slave)
        else:
            process = subprocess.run([self.deploy], env=env, cwd=self.root, input=approval + "\n", text=True,
                                     capture_output=True, timeout=10)
            status, stdout, stderr = process.returncode, process.stdout, process.stderr
        log = self.root / "log"
        commands = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return status, stdout, stderr, commands

    def test_requires_terminal_exact_approval_and_explicit_host(self):
        for case, options in (
            ("success", {"approval": ""}), ("success", {"approval": "yes"}),
            ("success", {"interactive": False}), ("success", {"host": ""}),
            ("success", {"host": "-F"}), ("success", {"host": "owner@prod"}),
            ("success", {"host": "prod;exit"}),
        ):
            with self.subTest(case=case, options=options):
                status, stdout, _, commands = self.run_deploy(case, **options)
                self.assertNotEqual(status, 0)
                self.assertEqual(stdout, "")
                self.assertTrue(all(c[:3] == ["local", "image", "inspect"] for c in commands))

    def test_missing_or_malformed_checkout_record_never_inspects_a_fallback(self):
        self.record.unlink()
        status, _, stderr, commands = self.run_deploy()
        self.assertNotEqual(status, 0)
        self.assertIn("run make dev first", stderr)
        self.assertEqual(commands, [])
        for contents in ("", IMAGE[7:], IMAGE + "\nother\n", IMAGE + "\n\n", IMAGE + "\0\n"):
            with self.subTest(contents=contents):
                self.record.write_text(contents)
                status, _, stderr, commands = self.run_deploy()
                self.assertNotEqual(status, 0)
                self.assertIn("invalid gateway image record", stderr)
                self.assertEqual(commands, [])

    def test_record_must_resolve_to_the_exact_local_docker_image_id(self):
        for case in ("bad_local", "missing_local"):
            with self.subTest(case=case):
                status, _, stderr, commands = self.run_deploy(case)
                self.assertNotEqual(status, 0)
                self.assertIn("rerun make dev", stderr)
                self.assertEqual(commands, [["local", "image", "inspect", "--format", "{{.Id}}", IMAGE]])

    def test_refuses_unmatched_production_host_without_transferring(self):
        for case in ("native", "stopped", "wrong_labels", "swapped_mount", "wrong_config", "duplicate", "compose_mismatch"):
            with self.subTest(case=case):
                status, _, stderr, commands = self.run_deploy(case)
                self.assertNotEqual(status, 0)
                self.assertIn("remote preflight failed", stderr)
                self.assertNotIn(["local", "image", "save", IMAGE], commands)
        (self.root / "production.env").chmod(0o644)
        status, _, stderr, commands = self.run_deploy("native")
        self.assertNotEqual(status, 0)
        self.assertIn("mode-0600", stderr)
        self.assertNotIn(["local", "image", "save", IMAGE], commands)

    def test_transfer_failure_never_attempts_update(self):
        for case in ("save_failure", "load_failure", "image_mismatch"):
            with self.subTest(case=case):
                status, stdout, stderr, commands = self.run_deploy(case)
                self.assertNotEqual(status, 0)
                self.assertEqual(stdout, "")
                self.assertIn("gateway update was not attempted", stderr)
                self.assertFalse(any(c[0] == "ssh" and "update" in c for c in commands))

    def test_gateway_must_still_exist_and_match_after_transfer(self):
        for case in ("vanished", "replaced"):
            with self.subTest(case=case):
                status, stdout, _, commands = self.run_deploy(case)
                self.assertNotEqual(status, 0)
                self.assertEqual(stdout, "")
                self.assertTrue((self.root / "loaded").exists())
                self.assertFalse(any(c[:2] == ["remote", "compose"] and "up" in c for c in commands))

    def test_failure_after_update_attempt_does_not_claim_success_or_rollback(self):
        for case in ("update_failure", "wrong_updated_image", "readiness_failure"):
            with self.subTest(case=case):
                status, stdout, stderr, commands = self.run_deploy(case)
                self.assertNotEqual(status, 0)
                self.assertNotIn("accepting loopback connections", stdout)
                self.assertIn("no automatic rollback", stderr)
                self.assertEqual(sum(c[0] == "ssh" and "update" in c for c in commands), 1)
                if case == "readiness_failure":
                    self.assertEqual(sum(c[:2] == ["remote", "exec"] for c in commands), 10)

    def test_updates_only_gateway_to_the_approved_image(self):
        status, stdout, stderr, commands = self.run_deploy()
        self.assertEqual(status, 0, stderr)
        self.assertIn(IMAGE, stderr)
        self.assertIn(HOST, stderr)
        self.assertIn("accepting loopback connections", stdout)
        ssh = [c for c in commands if c[0] == "ssh"]
        self.assertEqual([c[c.index(HOST) + 2] for c in ssh], ["preflight", "load", "update"])
        self.assertTrue(all(c[c.index(HOST) + 3] == IMAGE for c in ssh))
        self.assertIn(["local", "image", "save", IMAGE], commands)
        mutations = [c for c in commands if c[:2] == ["remote", "compose"] and "up" in c]
        self.assertEqual(len(mutations), 1)
        self.assertEqual(mutations[0][-7:], ["up", "-d", "--no-deps", "--no-build", "--pull", "never", "gateway"])
