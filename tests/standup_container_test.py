import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


BRIDGE = Path(__file__).resolve().parents[1] / 'bin' / 'standup-container-intake'
DAY = '2024-02-29'
BODY = 'Сводка\n- first\n- last'.encode() + b'\x00'
DOCKER_ARGS = ['exec', '-i', '--user', '1000:1000', 'pantheon-gateway',
               '/home/openclaw/bin/standup-intake']


class StandupContainerTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.fixture = Path(tmp.name)
        (self.fixture / 'date').symlink_to(shutil.which('date'))
        docker = self.fixture / 'docker'
        docker.write_text(f'#!{sys.executable}\n' + '''\
import json
import os
import sys
from pathlib import Path

fixture = Path(__file__).parent
with (fixture / 'calls').open('a') as calls:
    print(json.dumps([sys.argv[1:], os.environ['DOCKER_CONTEXT'], os.environ['DOCKER_HOST']]), file=calls)
(fixture / 'body').write_bytes(sys.stdin.buffer.read())
print('fixture stdout')
print('fixture stderr', file=sys.stderr)
sys.exit(int(os.environ['FIXTURE_RC']))
''')
        docker.chmod(0o700)

    def invoke(self, *args, rc=0):
        return subprocess.run(
            [BRIDGE, *args], input=BODY, capture_output=True, timeout=5,
            env={'PATH': str(self.fixture), 'FIXTURE_RC': str(rc),
                 'DOCKER_HOST': 'tcp://decoy.invalid:2375', 'DOCKER_CONTEXT': 'decoy',
                 'PANTHEON_GATEWAY_CONTAINER': 'decoy', 'PANTHEON_INTAKE': '/decoy'},
        )

    def assert_forwarded(self, flags, rc):
        calls = self.fixture / 'calls'
        calls.unlink(missing_ok=True)
        result = self.invoke(DAY, *flags, rc=rc)
        self.assertEqual(result.returncode, rc)
        self.assertEqual(result.stdout, b'fixture stdout\n')
        self.assertEqual(result.stderr, b'fixture stderr\n')
        self.assertEqual((self.fixture / 'body').read_bytes(), BODY)
        self.assertEqual([json.loads(line) for line in calls.read_text().splitlines()],
                         [[[*DOCKER_ARGS, DAY, *flags], 'default', 'unix:///var/run/docker.sock']])

    def test_forwards_current_invocations_in_original_order(self):
        for flags in ((), ('--resume',), ('--replace',), ('--resend',),
                      ('--resume', '--resend'), ('--resend', '--resume'),
                      ('--replace', '--resend'), ('--resend', '--replace')):
            with self.subTest(flags=flags):
                self.assert_forwarded(flags, 0)

    def test_propagates_failure_without_retry(self):
        self.assert_forwarded(('--resend',), 6)

    def test_rejects_bad_dates_and_arguments_before_docker(self):
        for args in ((), ('',), ('0000-01-01',), ('2025-02-29',), ('2024-2-29',),
                     (DAY + '\n',), (DAY + '; docker',), ('--resend',),
                     (DAY, ''), (DAY, 'pantheon-other'), (DAY, '--'), (DAY, '--interactive'),
                     (DAY, '--workspace=/decoy'), (DAY, '--chat=123'), (DAY, '--exec-arg=sh'),
                     (DAY, '--res'), (DAY, '--replace --resend'),
                     (DAY, '--resume', '--resume'), (DAY, '--resend', '--resend'),
                     (DAY, '--resume', '--replace'), (DAY, '--replace', '--resume'),
                     (DAY, '--replace', '--resend', '--resume')):
            with self.subTest(args=args):
                result = self.invoke(*args)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, b'')
                self.assertIn(b'usage: standup-container-intake', result.stderr)
                self.assertFalse((self.fixture / 'calls').exists())
