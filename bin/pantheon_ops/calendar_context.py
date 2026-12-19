"""Local owner calendar intent receipts. This module never executes a calendar call."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import sqlite3
import stat
import sys
import time
import uuid
from zoneinfo import ZoneInfo

ZONE = ZoneInfo('Asia/Tomsk')
TTL = 15 * 60
UNKNOWN = {'status': 'unknown'}
KEY = 'owner=? AND calendar=? AND request=? AND item=?'


def identifier(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 256:
        raise ValueError('invalid identifier')
    return value


def instant(value):
    if isinstance(value, dict):
        value = value['dateTime']
    parsed = dt.datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError('offset required')
    return parsed.astimezone(ZONE)


def interval(event):
    start, end = instant(event['start']), instant(event['end'])
    if end <= start:
        raise ValueError('empty interval')
    return {'start': start.isoformat(), 'end': end.isoformat()}


def change_window(window, item):
    minutes = item['minutes']
    if type(minutes) is not int or not minutes or abs(minutes) > 10080:
        raise ValueError('invalid duration')
    delta = dt.timedelta(minutes=minutes)
    start, end = instant(window['start']), instant(window['end'])
    match item['change']:
        case 'move':
            start, end = start + delta, end + delta
        case 'shorten' if minutes > 0:
            end -= delta
        case 'after' if minutes > 0:
            start, end = end, end + delta
        case _:
            raise ValueError('unsupported change')
    return interval({'start': start.isoformat(), 'end': end.isoformat()})


def prepare(item):
    operation = item['operation']
    if operation == 'create':
        fields = {**interval(item), 'summary': identifier(item['summary']),
                  'extendedProperties': {'private': {'pantheonRequest': uuid.uuid4().hex}}}
        return {'operation': operation, 'fields': fields}
    if operation not in ('update', 'delete'):
        raise ValueError('unsupported operation')
    event = item.get('event')
    if not isinstance(event, dict) or not event.get('id') or event.get('status') == 'cancelled':
        return {'ask': 'target'}
    target = identifier(event['id'])
    series = event.get('recurringEventId')
    if (event.get('recurrence') or series == target or (event.get('originalStartTime') and not series)
            or item.get('scope') != ('occurrence' if series else None)):
        return {'ask': 'scope'}
    fields = {'eventId': target}
    original = interval(event)
    if operation == 'update':
        if item.get('change') == 'after':
            raise ValueError('use followup then create')
        fields.update(change_window(original, item) if 'change' in item else interval(item))
    return {'operation': operation, 'fields': fields, 'original': original, 'series': series}


def matches(plan, event):
    """A title or times alone never identify a recovered calendar write."""
    fields = plan['fields']
    if not isinstance(event, dict) or not event.get('id') or event.get('recurrence'):
        return False
    if plan['operation'] == 'create':
        private = event.get('extendedProperties', {}).get('private', {})
        if not fields['extendedProperties']['private'].items() <= private.items() or event.get('summary') != fields['summary']:
            return False
    elif event['id'] != fields['eventId']:
        return False
    if event.get('recurringEventId') != plan.get('series'):
        return False
    if plan['operation'] == 'delete':
        return event.get('status') == 'cancelled'
    return event.get('status') != 'cancelled' and interval(event).items() <= fields.items()


def request(db, item, now):
    scope = identifier(item['owner']), identifier(item['calendar'])
    action = item['action']
    with db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('''CREATE TABLE IF NOT EXISTS operations (
            owner TEXT, calendar TEXT, request TEXT, item TEXT, status TEXT, plan TEXT, touched INTEGER,
            PRIMARY KEY(owner, calendar, request, item))''')
        if action == 'context':
            rows = db.execute('''SELECT request, item, status, plan FROM operations
                                WHERE owner=? AND calendar=? AND touched>? AND touched<=?
                                ORDER BY touched DESC, rowid DESC''', (*scope, now - TTL, now)).fetchall()
            if not rows:
                return {'ask': 'target'}
            pending = [row for row in rows if row[2] == 'confirm']
            if len(pending) > 1 or (pending and rows[0] != pending[0]):
                return {'ask': 'target'}
            source, part, state, encoded = rows[0]
            if state == 'verified' and any(row[0] == source for row in rows[1:]):
                return {'ask': 'target'}
            plan = json.loads(encoded)
            if state not in ('confirm', 'verified') or (state == 'verified' and plan['operation'] == 'delete'):
                return {'ask': 'target'}
            return {'request': source, 'item': part, 'status': state, 'target': plan['fields'],
                    'revision': plan.get('revision', 0)}
        key = (*scope, identifier(item['request']), identifier(item['item']))
        row = db.execute(f'SELECT status, plan, touched FROM operations WHERE {KEY}', key).fetchone()
        if row is None:
            if action != 'prepare':
                return UNKNOWN
            plan = prepare(item)
            if 'ask' in plan:
                return plan
            state = 'confirm' if item.get('ask') else 'unknown'
            db.execute('INSERT INTO operations VALUES (?,?,?,?,?,?,?)', (*key, state, json.dumps(plan), now))
            if state == 'confirm':
                return {'status': state, 'proposal': plan['fields']}
            return {'status': 'ready', 'fields': plan['fields']}

        status, encoded, touched = row
        plan = json.loads(encoded)
        fields = plan['fields']
        fresh = 0 <= now - touched < TTL
        if action == 'confirm' and status == 'confirm' and fresh:
            if item.get('revision', 0) != plan.get('revision', 0):
                return {'ask': 'confirmation'}
            db.execute(f"UPDATE operations SET status='unknown', touched=? WHERE {KEY}", (now, *key))
            return {'status': 'ready', 'fields': fields}
        if action == 'resolve' and status == 'unknown':
            if item.get('rejected') is True and not item.get('event') and not item.get('error'):
                status = 'failed'
            elif not item.get('error') and not item.get('rejected') and matches(plan, item.get('event')):
                status = 'verified'
                fields['eventId'] = identifier(item['event']['id'])
            if status != 'unknown':
                db.execute(f'UPDATE operations SET status=?, plan=?, touched=? WHERE {KEY}',
                           (status, json.dumps(plan), now, *key))
        if action == 'followup':
            if fresh and status == 'confirm' and plan['operation'] == 'update' and item.get('correction') is True:
                if item['change'] == 'after' or item.get('revision', 0) != plan.get('revision', 0):
                    return {'ask': 'confirmation'}
                fields.update(change_window(plan['original'], item))
                plan['revision'] = plan.get('revision', 0) + 1
                db.execute(f'UPDATE operations SET plan=?, touched=? WHERE {KEY}', (json.dumps(plan), now, *key))
                return {'status': 'confirm', 'revision': plan['revision'], 'proposal': fields}
            if not fresh or status != 'verified' or plan['operation'] == 'delete':
                return {'ask': 'target'}
            window = plan.get('original', fields) if item.get('correction') else fields
            proposed = change_window(window, item)
            db.execute(f'UPDATE operations SET touched=? WHERE {KEY}', (now, *key))
            if item['change'] != 'after':
                proposed['eventId'] = fields['eventId']
            return proposed
        if action not in ('prepare', 'status', 'resolve', 'confirm'):
            raise ValueError('unknown action')
        if status == 'confirm' and not fresh:
            return {'status': 'expired'}
        answer = {'status': status}
        if status == 'unknown':
            answer['lookup'] = ({'eventId': fields['eventId']} if 'eventId' in fields else
                                fields['extendedProperties']['private'])
        return answer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state-dir', type=Path, required=True)
    root = parser.parse_args().state_dir
    try:
        os.umask(0o077)
        if not root.is_absolute():
            raise ValueError('absolute state directory required')
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = root / 'calendar.sqlite'
        for entry, kind in [(root, stat.S_ISDIR), (path, stat.S_ISREG)]:
            if entry == path and not os.path.lexists(entry):
                continue
            info = entry.lstat()
            if (not kind(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                    or (entry == path and info.st_nlink != 1)):
                raise ValueError('private state required')
        db = sqlite3.connect(path)
        try:
            result = request(db, json.load(sys.stdin), int(time.time()))
        finally:
            db.close()
    except (OSError, sqlite3.Error, KeyError, TypeError, ValueError, AttributeError, OverflowError):
        print('{"status":"unknown","error":"invalid request or unavailable state"}')
        return 2
    print(json.dumps(result, ensure_ascii=False))
