"""Run only inside a disconnected disposable container with the pinned proxy."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    auth = root/'auth'
    auth.mkdir(mode=0o700)
    profiles = root/'profiles.json'
    profiles.touch(mode=0o600)
    key = secrets.token_hex(32)
    port = 18177
    config = {'config-version':8, 'server':{'host':'127.0.0.1','port':port,'discovery':{'enabled':False}},
              'management':{'secret-key':key,'disable-control-panel':True},
              'access':{'api-keys':['fixture']},'oauth':{'auth-dir':str(auth)}}
    (root/'config.yaml').write_text(json.dumps(config))
    policy = dict(managed=True, managementKey=key, accounts=[], authDir=str(auth), port=port,
                  gatewayUid=os.getuid(), profiles=str(profiles))
    models = []
    for name in ['team','other']:
        generation = secrets.token_hex(16)
        model = dict(provider='proxy', model='gpt-6.3-astra', route='pantheon-'+generation, images=True,
                     tools=True, efforts=['high'])
        models.append(dict(connectionId=name, generation=generation, model=model['model'], route=model['route'],
                           provider='proxy', effort='high'))
        policy['accounts'].append(dict(id=name, name=name, type='codex', generation=generation, models=[model]))
        path = auth/f'pantheon-{name}-{generation}.json'
        path.touch(mode=0o600)
        path.write_text(json.dumps(dict(type='codex',access_token=name,account_id=name,
                                        plan_type='self_serve_business_prolite',
                                        model_aliases=[dict(name=model['model'],alias=model['route'],fork=True)])))
    policy_file = root/'policy.json'
    policy_file.touch(mode=0o600)
    policy_file.write_text(json.dumps(policy))
    state = dict(version=1, revision=1, profiles={k:models[0] for k in ['zeus','main','seneca']}, tracking={})
    profiles.write_text(json.dumps(state))
    sock = root/'broker.sock'
    proc = subprocess.Popen([os.environ['PANTHEON_FIXTURE_PROXY'],'-local-model','-config',str(root/'config.yaml')],
                            cwd=root,env={'HOME':directory},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(str(sock))
            server.listen()
            server.settimeout(4)

            def invoke(op, subject):
                with subprocess.Popen([sys.executable,'bin/pantheon-connection',op,json.dumps(subject)],
                                      stdout=subprocess.PIPE,env=dict(PANTHEON_PROFILE_FILE=str(profiles),
                                      PANTHEON_CONNECTION_SOCKET=str(sock))) as client:
                    with server.accept()[0] as channel:
                        subprocess.run([sys.executable,'-I','deploy/connections.py',str(policy_file)],
                                       stdin=channel,stdout=channel,timeout=4)
                    return client.communicate(timeout=4)[0]==b'ok\n'

            for attempt in range(40):
                if invoke('verify',models[0]):
                    break
                time.sleep(.05)
            else:
                raise AssertionError('no verified Team route')
            assert invoke('verify',models[1])
            for model in models:
                target = {k:model[k] for k in ('connectionId','generation')}
                state.update(removing=target,tracking={target['connectionId']:'stopped'})
                profiles.write_text(json.dumps(state))
                assert invoke('remove',target) == (model is models[1])
            assert not invoke('remove',target)
            assert invoke('inventory',{})
            inventory=(root/'connections.json').read_text()
            assert [r['id'] for r in json.loads(inventory)]==['team']
            assert key not in inventory and 'access_token' not in inventory
            assert invoke('verify',models[0])
            print('PASS: isolated CLIProxyAPI verify, active refusal, removal, replay and readback')
    finally:
        proc.terminate()
        proc.wait(timeout=5)
