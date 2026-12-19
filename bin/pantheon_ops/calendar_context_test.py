import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest


class CalendarTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.db = self.root / 'events.sqlite'
        self.ref = dict(owner='123', calendar='primary', request='msg1', item='a')
        self.event = dict(id='one', start={'dateTime': '2026-12-19T23:30:00+07:00'},
                          end={'dateTime': '2026-12-20T01:00:00+07:00'})

    def run_item(self, action, at=100, **values):
        from calendar_context import request
        db = sqlite3.connect(self.db)
        try:
            return request(db, {**self.ref, 'action': action, **values}, at)
        finally:
            db.close()

    def prepare(self, **overrides):
        return self.run_item('prepare', **{**dict(operation='update', event=self.event,
                            change='move', minutes=-30), **overrides})

    def test_correction_uses_original(self):
        plan = self.prepare()
        self.assertEqual(plan['fields']['start'], '2026-12-19T23:00:00+07:00')
        shifted = dict(id='one', start={'dateTime': '2026-12-19T16:00:00Z'},
                       end={'dateTime': '2026-12-19T17:30:00Z'})
        self.assertEqual(self.run_item('resolve', event=shifted)['status'], 'verified')
        correction = self.run_item('followup', change='shorten', minutes=30, correction=True)
        self.assertEqual(correction['start'], '2026-12-19T23:30:00+07:00')
        self.assertEqual(correction['end'], '2026-12-20T00:30:00+07:00')
        self.assertEqual(self.run_item('followup', change='after', minutes=20)['end'],
                         '2026-12-20T00:50:00+07:00')

    def test_confirmation_expires(self):
        self.assertEqual(self.prepare(ask=True)['status'], 'confirm')
        self.assertNotIn('fields', self.run_item('confirm', at=1000))
        self.prepare(ask=True, item='b')
        self.assertIn('fields', self.run_item('confirm', item='b', at=101))
        self.assertNotIn('fields', self.run_item('confirm', item='b', at=102))

    def test_wrong_scope(self):
        recurring = dict(self.event, recurringEventId='series')
        self.assertNotIn('fields', self.prepare(event=recurring))
        self.assertNotIn('fields', self.prepare(event=dict(self.event, recurrence=['RRULE:FREQ=DAILY'])))
        self.assertIn('fields', self.prepare(event=recurring, scope='occurrence'))
        for mismatch in [dict(owner='456'), dict(calendar='other'), dict(item='b')]:
            self.assertEqual(self.run_item('status', **mismatch)['status'], 'unknown')
        self.assertNotIn('start', self.run_item('followup', change='after', minutes=30))

    def test_reopen_uncertain_batch(self):
        self.prepare()
        self.assertEqual(self.run_item('resolve', error='timeout')['status'], 'unknown')
        self.assertNotIn('fields', self.prepare())
        self.prepare(item='b')
        self.run_item('resolve', item='b', rejected=True)
        self.assertEqual(self.run_item('status', at=5000)['status'], 'unknown')
        self.assertEqual(self.run_item('status', item='b')['status'], 'failed')
        self.assertNotIn('fields', self.prepare(item='b'))

    def test_unqualified_reply_needs_one_active_target(self):
        self.prepare(ask=True)
        self.assertEqual(self.run_item('context', item=None, request=None)['item'], 'a')
        self.prepare(ask=True, item='b')
        self.assertEqual(self.run_item('context', item=None, request=None), {'ask': 'target'})
        self.assertEqual(self.run_item('context', item=None, request=None, at=1000), {'ask': 'target'})

    def test_reject_contradictory_evidence(self):
        self.prepare(operation='delete')
        evidence = dict(self.event, status='cancelled')
        self.assertEqual(self.run_item('resolve', event=evidence, rejected=True)['status'], 'unknown')
        self.assertEqual(self.run_item('resolve', event=evidence, error='timeout')['status'], 'unknown')
        self.assertEqual(self.run_item('resolve', event=evidence)['status'], 'verified')

    def test_batch_needs_explicit_target(self):
        for part in ('a', 'b'):
            fields = self.prepare(item=part, event=dict(self.event, id=part))['fields']
            event = dict(fields, id=part)
            self.assertEqual(self.run_item('resolve', item=part, event=event)['status'], 'verified')
        self.assertEqual(self.run_item('context'), {'ask': 'target'})
        self.assertEqual(self.run_item('followup', item='a', change='move', minutes=10)['eventId'], 'a')

    def test_pending_revision_invalidates_previous_confirmation(self):
        self.prepare(ask=True)
        revised = self.run_item('followup', correction=True, change='shorten', minutes=30)
        self.assertEqual(revised['proposal']['start'], '2026-12-19T23:30:00+07:00')
        self.assertEqual(revised['proposal']['end'], '2026-12-20T00:30:00+07:00')
        self.assertNotIn('fields', self.run_item('confirm'))
        self.assertEqual(self.run_item('confirm', revision=revised['revision'])['fields'], revised['proposal'])

    def test_readback_requires_identity(self):
        plan = self.run_item('prepare', operation='create', start='2026-12-19T23:30:00+07:00',
                             end='2026-12-20T01:00:00+07:00', summary='fixture')
        event = dict(self.event, summary='fixture')
        self.assertEqual(self.run_item('resolve', event=event)['status'], 'unknown')
        event['extendedProperties'] = plan['fields']['extendedProperties']
        self.assertEqual(self.run_item('resolve', event=event)['status'], 'verified')
        self.assertNotIn('start', self.run_item('followup', at=1001, change='after', minutes=10))

    def test_cli_round_trip(self):
        cli = Path(__file__).resolve().parents[1] / 'pantheon-calendar'
        self.assertTrue(cli.is_file(), 'calendar helper missing')
        for action in ('prepare', 'status'):
            payload = dict(self.ref, action=action, operation='delete', event=self.event)
            result = subprocess.run([cli, '--state-dir', self.root], input=json.dumps(payload),
                                    capture_output=True, text=True, check=True)
            data = json.loads(result.stdout)
            if action == 'prepare':
                self.assertEqual(data['fields'], {'eventId': 'one'})
            else:
                self.assertEqual(data['status'], 'unknown')
