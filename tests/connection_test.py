import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest

from deploy.connections import Authority, authorize, public_inventory


class ConnectionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.generation = 'a' * 32
        self.subject = dict(connectionId='team', generation=self.generation)
        self.model = dict(provider='proxy', model='astra', route='pantheon-astra', tools=True, images=True, efforts=['high'])
        self.profile = dict(**self.subject, provider='proxy', model='astra', route='pantheon-astra', effort='high')
        self.entry = dict(id='team', generation=self.generation, name='GPT Team', models=[self.model], type='codex')
        self.name = f'pantheon-team-{self.generation}.json'
        self.state = dict(version=1, revision=2, profiles={k:dict(connectionId='other', generation='b'*32)
                                                       for k in ('zeus','main','seneca')}, tracking={'team':'stopped'})
        self.policy = dict(accounts=[self.entry], managed=True, authDir=str(self.root))
        self.auth = dict(type='codex',access_token='secret',model_aliases=[dict(name='astra',alias='pantheon-astra',fork=True)])
        self.files = {self.name:['pantheon-astra']}
        self.removed = []
        self.save()
        self.authority = Authority(self.policy, self.api, lambda:self.state)

    def save(self):
        path=self.root/self.name
        path.write_text(json.dumps(self.auth))
        path.chmod(0o600)

    def api(self,method,path):
        if method=='DELETE':
            name=path.split('=')[1]
            self.removed.append(name)
            del self.files[name]
            (self.root/name).unlink()
            return {'status':'ok'}
        if path=='auth-files':
            return {'files':[dict(name=n,type='codex',source='file',disabled=False,unavailable=False) for n in self.files]}
        return {'models':[{'id':i} for i in self.files[path.split('=')[1]]]}

    def test_inventory_and_verified_route(self):
        self.state['tracking']={}
        self.assertEqual(self.authority.run('verify', self.profile),public_inventory([self.entry]))
        self.assertNotIn('secret',json.dumps(self.authority.run('inventory',{})))
        with self.assertRaises(ValueError):
            self.authority.run('verify',dict(self.profile,effort='low'))
        self.files['other.json']=['pantheon-astra']
        with self.assertRaises(ValueError):
            self.authority.run('verify',self.profile)
        del self.files['other.json']
        self.auth['model_aliases'][0]['name']='other'
        self.save()
        with self.assertRaises(ValueError):
            self.authority.run('verify',self.profile)

    def test_remove_requires_consumed_exact_decision_and_idle_profiles(self):
        for change in ({'blocked':True},{'switching':True},{'tracking':{}},{'profiles':{}},{}):
            with self.assertRaises(ValueError):
                authorize(dict(self.state,**change), self.subject)
        self.state['removing']=self.subject
        self.state['profiles']['seneca']=self.profile
        with self.assertRaises(ValueError):
            self.authority.run('remove',self.subject)
        self.state['profiles']['seneca']=self.state['profiles']['main']
        with self.assertRaises(ValueError):
            self.authority.run('remove',dict(self.subject,generation='b'*32))
        self.policy['managed']=False
        with self.assertRaises(ValueError):
            self.authority.run('remove',self.subject)
        self.assertEqual(self.removed,[])

    def test_new_login_has_a_different_address_even_during_delete(self):
        self.state['removing']=self.subject
        fresh=self.name.replace(self.generation,'b'*32)
        def reauthorize(method,path):
            if method=='DELETE':
                self.files[fresh]=[]
                (self.root/fresh).write_text('new login')
            return self.api(method,path)
        authority=Authority(self.policy,reauthorize,lambda:self.state)
        with self.assertRaises(ValueError):
            authority.run('remove',self.subject)
        self.assertEqual(self.removed,[self.name])
        self.assertEqual((self.root/fresh).read_text(),'new login')

    def test_remove_once_and_reconcile(self):
        self.state['removing']=self.subject
        self.assertEqual(self.authority.run('remove',self.subject),[])
        with self.assertRaises(ValueError):
            self.authority.run('remove',self.subject)
        self.assertEqual(self.removed,[self.name])

    def test_gateway_client_publishes_only_a_complete_reply(self):
        sock = self.root/'authority.sock'
        target = self.root/'connections.json'
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(str(sock))
            server.listen()
            server.settimeout(3)
            for reply, success in [(json.dumps(public_inventory([self.entry])), True), ('[', False)]:
                with subprocess.Popen([sys.executable,'bin/pantheon-connection','inventory','{}'],
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                      env=dict(os.environ,PANTHEON_PROFILE_FILE=str(self.root/'profiles.json'),
                                               PANTHEON_CONNECTION_SOCKET=str(sock))) as proc:
                    with server.accept()[0] as client:
                        self.assertEqual(json.loads(client.recv(4096)),{'op':'inventory','subject':{}})
                        client.sendall((reply+'\n').encode())
                    out,err=proc.communicate(timeout=3)
                    self.assertEqual(proc.returncode==0,success,err)
                    self.assertEqual(out,b'ok\n' if success else b'')
                    self.assertEqual(json.loads(target.read_text()),public_inventory([self.entry]))
                    self.assertEqual(target.stat().st_mode & 0o777,0o600)
