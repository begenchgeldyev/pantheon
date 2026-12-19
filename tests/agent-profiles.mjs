import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, writeFileSync, chmodSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {profileFor, pinRun, verifyAttempt} from '../deploy/agent-profiles.mjs';

test('existing session and fork use the verified route, even with stale session overrides', t => {
  const dir = mkdtempSync(join(tmpdir(),'profiles-'));
  t.after(() => { delete process.env.PANTHEON_PROFILE_FILE; rmSync(dir,{recursive:true}); });
  const file = process.env.PANTHEON_PROFILE_FILE = join(dir,'profiles.json');
  const p = {connectionId:'team', generation:'v1', model:'gpt-6.3-astra', route:'pantheon-team-astra',provider:'cliproxy-gpt',effort:'high'};
  const state = {version:1, revision:1, profiles:{zeus:p,main:p,seneca:p}};
  const save = () => writeFileSync(file, JSON.stringify(state), {mode:0o600});
  save();
  const model = {id:p.route,provider:p.provider,api:'openai-responses',input:['text','image'],reasoning:true};
  const cfg = {agents:{entries:{zeus:{},main:{},seneca:{}}}, models:{providers:{[p.provider]:{api:model.api,models:[model]}}}};
  for (const agentId of ['main','zeus','seneca',undefined]) {
    const run = pinRun({agentId,sessionKey:`agent:${agentId ?? 'zeus'}:main`,model:'other',thinkLevel:'low'},cfg);
    assert.equal(run.model,p.route);
    assert.equal(run.thinkLevel,'high');
    assert.equal(run.provider,p.provider);
    assert.deepEqual(run.fallbacksOverride,[]);
  }
  assert.equal(profileFor('u_123',cfg),undefined);
  const profile = profileFor('zeus',cfg);
  const body = {model:p.route,reasoning:{effort:'high'}};
  verifyAttempt(profile, model, body);
  for(const request of [{...body,model:'other'}, {...body,reasoning:{effort:'low'}}])
    assert.throws(()=>verifyAttempt(profile, model, request));
  state.revision++; save();
  assert.throws(()=>verifyAttempt(profile, model, body));
  delete state.profiles.main; save();
  assert.throws(()=>profileFor('zeus',cfg));
  state.profiles.main=p; save(); chmodSync(file,0o644);
  assert.throws(()=>profileFor('zeus',cfg));
});
