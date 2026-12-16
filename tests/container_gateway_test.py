import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
CONTAINER = ROOT / "deploy/container"


def load(name):
    return json.loads((CONTAINER / name).read_text())


class ContainerDefinitionTest(unittest.TestCase):
    def test_build_context_contains_only_explicit_public_inputs(self):
        dockerfile = (CONTAINER / "Dockerfile").read_text()
        allowed = (CONTAINER / "Dockerfile.dockerignore").read_text().splitlines()
        self.assertEqual(allowed[0], "**")
        self.assertEqual({line for line in allowed if not line.startswith("!")}, {
            "**", "bin/**", "bin/remind-impl/**", "bin/pantheon_ops/**", "deploy/**",
            "deploy/container/**", "server/**",
        })
        allowlisted_files = {line[1:] for line in allowed if line.startswith("!") and not line.endswith("/")}
        copied_files = set()
        for line in dockerfile.splitlines():
            if line.startswith("COPY ") and not line.startswith("COPY --from="):
                copied_files.update(part for part in line.split()[1:-1] if not part.startswith("--"))
        self.assertEqual(allowlisted_files, copied_files | {
            "deploy/container/Dockerfile", "deploy/container/Dockerfile.dockerignore",
        })
        for path in copied_files:
            self.assertTrue((ROOT / path).is_file(), path)
        self.assertTrue(dockerfile.startswith("FROM ubuntu:24.04 AS base\n"))
        runtime = dockerfile.split("FROM base AS runtime\n")[1].split("FROM base AS helpers\n")[0]
        runtime_sources = {part for line in runtime.splitlines() if line.startswith("COPY ")
                           for part in line.split()[1:-1]}
        self.assertTrue({"deploy/native_images.py", "deploy/native-images.mjs"} <= runtime_sources)
        self.assertIn("install -d -o 1000 -g 1000 -m 0700 /build /build/artifacts", runtime)
        self.assertIn("USER 1000:1000\nRUN --mount=type=bind,from=artifacts,target=/incoming", runtime)
        self.assertIn("for package in node openclaw; do", runtime)
        self.assertIn("jq -er --arg package", runtime)
        self.assertIn('cp -- "/incoming/$file" /build/artifacts/', runtime)
        self.assertLess(runtime.index("USER 1000:1000"), runtime.index("runtime.py --gateway-only"))
        self.assertIn("--gateway-only /build/artifacts /build/runtime", runtime)
        self.assertIn("install-pantheon-helpers server /helpers /unused-units", dockerfile)
        final = dockerfile.split("\nFROM base\n")[1]
        self.assertIn("COPY --from=helpers /helpers/ /home/openclaw/bin/", final)
        self.assertIn("PANTHEON_NATIVE_EXECUTABLE=/opt/pantheon/runtime/node/bin/openclaw", final)
        self.assertNotIn("unused-units", final)
        self.assertIn("USER 1000:1000\nENTRYPOINT", final)
        self.assertNotIn("\nCMD ", final)

    def test_compose_profiles_are_passive_with_narrow_mounts(self):
        expected_state_mounts = {
            "/home/openclaw/.openclaw": "${PANTHEON_HOME}/.openclaw",
            "/home/openclaw/.local/state/pantheon": "${PANTHEON_HOME}/.local/state/pantheon",
        }
        for mode, name in [("rehearsal", "compose.json"), ("production", "compose.production.json")]:
            with self.subTest(mode=mode):
                services = load(name)["services"]
                self.assertEqual(set(services), {"gateway"})
                service = services["gateway"]
                self.assertEqual(service["profiles"], [mode])
                self.assertEqual(service["command"], [mode])
                self.assertEqual(service["platform"], "linux/amd64")
                self.assertEqual(service["user"], "1000:1000")
                self.assertEqual(service["restart"], "no")
                self.assertEqual(service["image"], "sha256:${PANTHEON_GATEWAY_IMAGE_ID:?set to the full local image ID without the sha256 prefix}")
                self.assertEqual(service["pull_policy"], "never")
                self.assertFalse({"ports", "expose", "env_file", "build"} & service.keys())
                self.assertTrue(service["environment"]["PANTHEON_HOME"].startswith("${PANTHEON_HOME:?"))
                mounts = {mount["target"]: mount for mount in service["volumes"]}
                expected_targets = set(expected_state_mounts)
                if mode == "rehearsal":
                    self.assertEqual(service["network_mode"], "none")
                    self.assertNotIn("container_name", service)
                    self.assertNotIn("OPENCLAW_GATEWAY_TOKEN", service["environment"])
                    self.assertEqual(service["environment"]["OPENCLAW_CONFIG_PATH"], "/opt/pantheon/config/rehearsal.json")
                else:
                    self.assertNotIn("network_mode", service)
                    self.assertEqual(service["container_name"], "pantheon-gateway")
                    config = service["environment"]["OPENCLAW_CONFIG_PATH"]
                    expected_targets.add(config)
                    self.assertTrue(mounts[config]["read_only"])
                    self.assertEqual(mounts[config]["source"], "${PANTHEON_CONFIG}")
                self.assertEqual(set(mounts), expected_targets)
                for target, source in expected_state_mounts.items():
                    self.assertEqual(mounts[target]["source"], source)
                    self.assertFalse(mounts[target].get("read_only", False))
                for mount in mounts.values():
                    self.assertEqual(mount["type"], "bind")
                    self.assertFalse(mount["bind"]["create_host_path"])

    def test_private_integrations_are_only_in_the_explicit_overlay(self):
        overlay = load("compose.integrations.json")["services"]["gateway"]
        self.assertEqual(set(overlay), {"environment", "volumes"})
        self.assertEqual(overlay["volumes"], [{
            "type": "bind", "source": "${PANTHEON_INTEGRATIONS}",
            "target": "/opt/pantheon/private", "read_only": True,
            "bind": {"create_host_path": False},
        }, {
            "type": "bind", "source": "${PANTHEON_INTEGRATIONS}/wrappers",
            "target": "/home/openclaw/bin/agents", "read_only": True,
            "bind": {"create_host_path": False},
        }, {
            "type": "bind", "source": "${PANTHEON_INTEGRATIONS}/owner-chat",
            "target": "/home/openclaw/bin/remind-impl/owner-chat", "read_only": True,
            "bind": {"create_host_path": False},
        }])
        dockerfile = (CONTAINER / "Dockerfile").read_text()
        self.assertNotIn("owner-chat", dockerfile)
        self.assertIn("for name in remind remind-in remind-list remind-rm remind-cron; do", dockerfile)
        self.assertIn('ln -s "agents/main/$name" "/home/openclaw/bin/$name"', dockerfile)

    def test_static_rehearsal_config_has_no_credentials_or_live_integrations(self):
        config = load("openclaw.rehearsal.json")
        self.assertEqual(config["gateway"], {
            "mode": "local", "bind": "loopback", "port": 18789,
            "auth": {"mode": "token", "token": "${OPENCLAW_GATEWAY_TOKEN}"},
        })
        self.assertEqual(config["channels"], {"telegram": {"enabled": False}})
        self.assertEqual(config["cron"], {"enabled": False, "triggers": {"enabled": False}})
        self.assertFalse(config["plugins"]["enabled"])
        self.assertEqual(config["hooks"], {"enabled": False, "internal": {"enabled": False}})
        self.assertEqual(config["agents"]["defaults"]["heartbeat"]["every"], "0m")
        self.assertFalse({"bindings", "models", "mcp", "mcpServers"} & config.keys())


class GatewayEntrypointTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.python = self.root / "python3"
        self.python.symlink_to(sys.executable)
        fake = self.root / "openclaw"
        fake.write_text(
            f"#!{sys.executable}\n"
            "import hashlib, os, re, sys\n"
            "print(f'{os.umask(0o077):04o}')\n"
            "print(':'.join(os.getenv('OPENCLAW_SKIP_' + flag, '0') for flag in ('CHANNELS', 'CRON', 'GMAIL_WATCHER')))\n"
            "print(*sys.argv[1:], sep='\\n')\n"
            "token = os.getenv('OPENCLAW_GATEWAY_TOKEN')\n"
            "if token:\n"
            "    print('hex64' if re.fullmatch('[a-f0-9]{64}', token) else 'other')\n"
            "    print(hashlib.sha256(token.encode()).hexdigest())\n"
        )
        fake.chmod(0o700)
        self.config = self.root / "fixture.json"
        self.config.write_text("{}")
        self.environment = {
            "PATH": str(self.root), "PANTHEON_HOME": str(self.root / "home"),
            "OPENCLAW_CONFIG_PATH": str(self.config),
        }

    def invoke(self, *args, **environment):
        return subprocess.run(
            ["/bin/sh", str(CONTAINER / "gateway-entrypoint"), *args],
            env=self.environment | environment, capture_output=True, text=True,
        )

    def test_rehearsal_execs_only_loopback_gateway_with_skip_flags(self):
        result = self.invoke("rehearsal", OPENCLAW_SKIP_CHANNELS="0", OPENCLAW_SKIP_CRON="0")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[:-2], ["0077", "1:1:1", "gateway", "--bind", "loopback", "--port", "18789"])

    def test_rehearsal_generates_fresh_token_instead_of_using_environment(self):
        supplied = "0" * 64
        fingerprints = set()
        for _ in range(2):
            result = self.invoke("rehearsal", OPENCLAW_GATEWAY_TOKEN=supplied)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stderr, "")
            form, fingerprint = result.stdout.splitlines()[-2:]
            self.assertEqual(form, "hex64")
            fingerprints.add(fingerprint)
        self.assertEqual(len(fingerprints), 2)
        self.assertNotIn(hashlib.sha256(supplied.encode()).hexdigest(), fingerprints)

    def test_rehearsal_refuses_to_launch_when_token_generation_fails(self):
        self.python.unlink()
        for exit_code in (0, 1):
            with self.subTest(exit_code=exit_code):
                self.python.write_text(f"#!/bin/sh\nexit {exit_code}\n")
                self.python.chmod(0o700)
                result = self.invoke("rehearsal", OPENCLAW_GATEWAY_TOKEN="fixture")
                self.assertEqual(result.returncode, 2)
                self.assertIn("Could not generate the rehearsal gateway token", result.stderr)
                self.assertEqual(result.stdout, "")

    def test_production_uses_private_config_without_enabling_jobs_itself(self):
        result = self.invoke("production", PANTHEON_CONFIG=str(self.config), PANTHEON_INTEGRATIONS=str(self.root / "integrations"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), ["0077", "0:0:0", "gateway"])

    def test_invalid_inputs_fail_before_invoking_gateway(self):
        cases = [
            ((), {}, "Select rehearsal or production explicitly"),
            (("rehearsal", "--bind", "lan"), {}, "Select rehearsal or production explicitly"),
            (("rehearsal",), {"PANTHEON_HOME": "relative"}, "PANTHEON_HOME must be an absolute path"),
            (("rehearsal",), {"PANTHEON_HOME": "/"}, "PANTHEON_HOME must be an absolute path"),
            (("rehearsal",), {"PANTHEON_INTEGRATIONS": "/private"}, "Private integrations are not supported"),
            (("production",), {}, "PANTHEON_CONFIG must be an absolute path"),
            (("production",), {"PANTHEON_CONFIG": f"{self.environment['PANTHEON_HOME']}/.openclaw/production.json"}, "outside PANTHEON_HOME"),
            (("production",), {"PANTHEON_CONFIG": "/outside/../home/config"}, "PANTHEON_CONFIG must be an absolute path"),
            (("production",), {"PANTHEON_CONFIG": str(self.config), "PANTHEON_INTEGRATIONS": "relative"}, "PANTHEON_INTEGRATIONS must be an absolute path"),
            (("rehearsal",), {"OPENCLAW_CONFIG_PATH": str(self.root / "missing")}, "readable regular file"),
        ]
        for args, environment, message in cases:
            with self.subTest(args=args, environment=environment):
                result = self.invoke(*args, **environment)
                self.assertEqual(result.returncode, 2)
                self.assertIn(message, result.stderr)
                self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
