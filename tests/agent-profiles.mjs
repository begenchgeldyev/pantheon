import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, writeFileSync, chmodSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {profileFor, pinRun, verifyAttempt, profileOptions} from '../deploy/agent-profiles.mjs';

test('outgoing projection omits unrelated history and denies tools on incomplete media',async()=>{
  const image={type:'input_image',image_url:'data:image/png;base64,fixture'};
  const body={input:[{role:'user',content:[image]}, {role:'user',content:[image]},
    {role:'user',content:[{type:'input_text',text:'runtime context'}]},
    {type:'function_call_output',output:[image,{type:'input_text',text:'kept'}]}],tools:[{}]};
  const project = handoff => profileOptions({pantheonPhotoHandoff:handoff,pantheonImages:[{mimeType:'image/png',data:'fixture'}]},'zeus',{},{}).onPayload(structuredClone(body));
  const ok=await project({photoUnavailable:false,readOnly:false});
  assert.deepEqual(ok.input[0].content,[]);
  assert.deepEqual(ok.input[1].content,[image]);
  assert.deepEqual(ok.input[3].output,[{type:'input_text',text:'kept'}]);
  const missing=await project({photoUnavailable:true,readOnly:true});
  assert.deepEqual(missing.input[1].content,[]);
  assert.deepEqual(missing.tools,[]);
});

test('existing session and fork use the verified route, even with stale session overrides', t => {
  const dir = mkdtempSync(join(tmpdir(),'profiles-'));
  t.after(() => { delete process.env.PANTHEON_PROFILE_FILE; rmSync(dir,{recursive:true}); });
  const file = process.env.PANTHEON_PROFILE_FILE = join(dir,'profiles.json');
  const p = {connectionId:'team', generation:'v1', model:'gpt-6.3-astra', route:'pantheon-team-astra',provider:'cliproxy-gpt',effort:'high'};
  const state = {version:1, revision:1, profiles:{zeus:p,main:p,seneca:p}};
  const save = () => writeFileSync(file, JSON.stringify(state), {mode:0o600});
  const inventory = (generation) => writeFileSync(join(dir,'connections.json'), JSON.stringify([
    {id:'team',generation,models:[{...p,tools:true,images:true,efforts:['high']}]}
  ]), {mode:0o600});
  inventory('v1');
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
  inventory('v2');
  assert.throws(()=>pinRun({agentId:'zeus'},cfg));
  assert.throws(()=>verifyAttempt(profile,model,body));
  inventory('v1');
  state.switching=true; save();
  assert.throws(()=>pinRun({agentId:'zeus'},cfg));
  delete state.switching; save();
  for(const request of [{...body,model:'other'}, {...body,reasoning:{effort:'low'}}])
    assert.throws(()=>verifyAttempt(profile, model, request));
  state.revision++; save();
  assert.throws(()=>verifyAttempt(profile, model, body));
  delete state.profiles.main; save();
  assert.throws(()=>profileFor('zeus',cfg));
  state.profiles.main=p; save(); chmodSync(file,0o644);
  assert.throws(()=>profileFor('zeus',cfg));
});
