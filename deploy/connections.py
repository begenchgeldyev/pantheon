"""Private CLIProxyAPI authority. Run only on the provider side of the socket."""
import fcntl
import http.client
import json
import os
from pathlib import Path
import re
import stat
import sys


def require(condition):
    if not condition:
        raise ValueError('connection not verified')


def private(path, uid):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_nlink == 1
                and not info.st_mode & 0o077 and info.st_size <= 1024**2)
        return json.loads(stream.read(1024**2 + 1))


def public_inventory(accounts):
    # Never project arbitrary provider fields, credential paths or tokens.
    result = []
    for row in accounts:
        public = {key: row[key] for key in ('id', 'name', 'generation', 'quotaName') if key in row}
        public['models'] = [{k: model[k] for k in ('model', 'route', 'provider', 'tools', 'images', 'efforts')}
                            for model in row['models']]
        result.append(public)
    return result


def authorize(state, subject):
    require(state.get('version') == 1 and not state.get('blocked') and not state.get('switching'))
    require(state.get('removing') == subject and state['tracking'].get(subject['connectionId']) == 'stopped')
    require(set(state['profiles']) == {'zeus', 'main', 'seneca'})
    for profile in state['profiles'].values():
        require(profile.get('connectionId') and profile['connectionId'] != subject['connectionId'])


def address(row):
    require(re.fullmatch(r'[a-z][a-z0-9_]{0,47}', row['id']))
    require(re.fullmatch(r'[a-f0-9]{32}', row['generation']))
    return f"pantheon-{row['id']}-{row['generation']}.json"


class Authority:
    """All provisioning shares the broker lock. Addresses are never reused."""
    def __init__(self, policy, api, read_state):
        self.policy = policy
        self.api = api
        self.read_state = read_state
        self.root = Path(policy['authDir'])

    def inventory(self):
        accounts = self.policy['accounts']
        known = {address(row): row for row in accounts}
        require(len({row['id'] for row in accounts}) == len(accounts))
        files = self.api('GET', 'auth-files')['files']
        live = {f['name']: f for f in files}
        disk = {path.name for path in self.root.glob('*.json')}
        require(len(live) == len(files) and set(live) == disk and disk <= known.keys())
        for name, info in live.items():
            require(info['source'] == 'file' and info['type'] == known[name]['type'])
        return [row for row in accounts if address(row) in live], live

    def run(self, op, subject):
        require(self.policy.get('managed') is True)
        rows, live = self.inventory()
        if op == 'inventory':
            require(subject == {})
            return public_inventory(rows)
        match = [r for r in rows if r['id'] == subject['connectionId'] and r['generation'] == subject['generation']]
        require(len(match) == 1)
        row = match[0]
        name = address(row)
        auth = private(self.root / name, os.getuid())
        require(auth['type'] == row['type'])
        if op == 'verify':
            require(set(subject) == {'connectionId', 'generation', 'model', 'provider', 'route', 'effort'})
            require(not live[name]['disabled'] and not live[name]['unavailable'])
            require(self.read_state().get('tracking', {}).get(row['id']) != 'stopped')
            route = subject['route']
            candidates = [m for m in row['models'] if m['route'] == route]
            require(len(candidates) == 1)
            model = candidates[0]
            require(model['provider'] == subject['provider'] and model['model'] == subject['model']
                    and model['images'] is True and model['tools'] is True and subject['effort'] in model['efforts'])
            aliases = [a for a in auth['model_aliases'] if a['alias'] == route]
            require(len(aliases) == 1 and aliases[0]['name'] == model['model'] and aliases[0]['fork'] is True)
            serving = [n for n in live if any(m['id'] == route for m in
                       self.api('GET', 'auth-files/models?name=' + n)['models'])]
            require(serving == [name])
        else:
            require(op == 'remove' and set(subject) == {'connectionId', 'generation'})
            authorize(self.read_state(), subject)
            # Only the managed, immutable generation address is ever sent to
            # CLIProxyAPI. A fresh login MUST have a different filename.
            require(self.api('DELETE', 'auth-files?name=' + name)['status'] == 'ok')
            rows, live = self.inventory()
            require(name not in live)
        return public_inventory(rows)


def serve(policy_path):
    # One request per accepted local connection, including the final readback.
    request = json.loads(sys.stdin.buffer.readline(4096))
    with policy_path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        policy = private(policy_path, os.getuid())

        def api(method, endpoint):
            conn = http.client.HTTPConnection('127.0.0.1', policy['port'], timeout=1)
            try:
                conn.request(method, '/v0/management/' + endpoint,
                             headers={'Authorization': 'Bearer ' + policy['managementKey']})
                response = conn.getresponse()
                require(response.status == 200)
                return json.loads(response.read(2 * 1024**2))
            finally:
                conn.close()

        authority = Authority(policy, api, lambda: private(policy['profiles'], policy['gatewayUid']))
        rows = authority.run(request['op'], request['subject'])
        print(json.dumps(rows))


if __name__ == '__main__':
    try:
        serve(Path(sys.argv[1]))
    except Exception:
        # No private input, provider diagnostics or auth paths on the wire.
        sys.exit(1)
