import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from portfolio import Ledger, catalog, deliver, native_sender, public_check


def stream(*items):
    return dict(
        generation="test",
        first=1,
        last=len(items),
        gap=False,
        events=[
            dict(seq=i, started=i * 1000, at=i * 1000 + 1, origin=o, outcome=v)
            for i, (o, v) in enumerate(items, 1)
        ],
    )


class PortfolioTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "monitor.json"
        self.monitor = Ledger(self.path)

    def test_sender_uses_the_service_executable(self):
        path = "/opt/pantheon/runtime/node/bin/openclaw"
        with patch.dict("os.environ", {"PANTHEON_NATIVE_EXECUTABLE": path}):
            self.assertEqual(native_sender().executable, (path,))

    def test_feed_and_crash(self):
        batch = stream(("visitor", "empty"), ("visitor", "upstream"), ("probe", "ok"))
        self.monitor.consume(batch)
        self.monitor = Ledger(self.path)
        self.monitor.consume(batch)
        self.assertIn("terminal", self.monitor.state["active"])
        self.assertEqual(len(self.monitor.state["notices"]), 1)
        self.monitor.claim()
        restarted = Ledger(self.path)
        self.assertIsNone(restarted.claim())
        self.assertEqual(restarted.state["notices"][0]["status"], "uncertain")
        restarted.consume(
            stream(
                ("visitor", "empty"),
                ("visitor", "upstream"),
                ("probe", "ok"),
                ("visitor", "ok"),
            )
        )
        self.assertNotIn("terminal", restarted.state["active"])
        self.assertEqual(len(restarted.state["notices"]), 2)

    def test_only_confirmed_target_and_no_blind_retry(self):
        send = Mock(return_value=Mock(outcome="unknown", retry_safe=False))
        answers = iter([False, True, False, False])
        delays = []
        for _ in range(2):
            public_check(self.monitor, "home", lambda: next(answers), delays.append)
        self.assertEqual(delays, [30, 30])
        deliver(self.monitor, send)
        deliver(self.monitor, send)
        self.assertEqual(send.call_count, 1)
        self.assertNotIn("secret", str(send.call_args))

    def test_catalog(self):
        def read(path, fragment=False):
            if fragment:
                return '<div class="project-empty">None</div>'
            if path == "/projects":
                return '<div id="project-gallery" hx-get="/api/projects"></div>'
            return '{"projects":[]}'

        self.assertTrue(catalog(read))
        self.assertFalse(
            catalog(
                lambda path, fragment=False: (
                    "<html>oops</html>" if fragment else read(path)
                )
            )
        )

    def test_schedule_and_duplicate_ticks(self):
        from unittest.mock import patch
        from portfolio import probe

        with patch(
            "portfolio.request", return_value='{"version":1,"outcome":"ok"}'
        ) as call:
            for i in range(24):
                with patch("portfolio.now", return_value=i * 3600000):
                    probe(self.monitor)
                    probe(self.monitor)
            self.assertEqual(call.call_count, 8)

    def test_healthy_dispatch_and_recovery(self):
        from portfolio import now

        start = now()
        batch = stream(("visitor", "upstream"))
        batch["events"][0].update(at=start, started=start - 100)
        self.monitor.consume(batch)
        sent = []

        def record(text):
            sent.append((now(), text))
            return Mock(outcome="sent")

        deliver(self.monitor, record, "terminal")
        deliver(self.monitor, record, "terminal")
        self.assertEqual(len(sent), 1)
        self.assertLess(sent[0][0] - start, 5000)
        batch["events"].append(
            dict(
                seq=2,
                origin="visitor",
                outcome="ok",
                at=start + 1000,
                started=start + 1,
            )
        )
        batch["last"] = 2
        self.monitor.consume(batch)
        deliver(self.monitor, record, "terminal")
        self.assertEqual(len(sent), 2)
        self.assertIn("работает снова", sent[-1][1])
