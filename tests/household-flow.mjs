// Run in a disposable, disconnected install of the pinned runtime, with loopback only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';

const dist=join(process.env.PANTHEON_FIXTURE_PACKAGE,'dist');
const {n:complete}=await import(join(dist,'stream-HAqhplJr.mjs'));
const {profileOptions,pinRun}=await import(join(dist,'pantheon-agent-profiles.mjs'));
const {collectTelegramPhotos,createNativePhotoHandoff}=await import(join(dist,'pantheon-native-images.mjs'));
const {isConfiguredCommandOwner}=await import(join(dist,'command-auth-SAX2LvcA.mjs'));
const {r:agentConfig}=await import(join(dist,'agent-scope-config-fjA2T9Gz.mjs'));
const {C:activate}=await import(join(dist,'runtime-DbAbpcIy.mjs'));
const {t:empty}=await import(join(dist,'registry-empty-mS6HujHb.mjs'));

test('pinned Responses transport sends only current pixels on all three high-effort profiles',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'household-'));
  t.after(()=>{delete process.env.PANTHEON_PROFILE_FILE;rmSync(dir,{recursive:true});});
  const file=process.env.PANTHEON_PROFILE_FILE=join(dir,'profiles.json');
  const p={connectionId:'team',generation:'first',provider:'cliproxy-gpt',route:'pantheon-team-astra',model:'gpt-6.3-astra',effort:'high'};
  writeFileSync(file,JSON.stringify({version:1,revision:1,profiles:{zeus:p,main:p,seneca:p}}),{mode:0o600});
  writeFileSync(join(dir,'connections.json'),JSON.stringify([{id:'team',generation:'first',models:[{...p,tools:true,images:true,efforts:['high']}]}]),{mode:0o600});
  const requests=[];
  const server=createServer(async(req,res)=>{
    let data='';for await(const chunk of req)data+=chunk;
    requests.push(JSON.parse(data));
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_fixture","status":"completed","output":[]}}\n\n');
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const model={provider:p.provider,id:p.route,name:p.model,api:'openai-responses',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,
    input:['text','image'],reasoning:true,contextWindow:200000,maxTokens:8192,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
  const cfg={commands:{ownerAllowFrom:['telegram:123']},agents:{entries:{zeus:{},main:{},seneca:{}}},
    models:{providers:{[p.provider]:{api:model.api,models:[model]}}}};
  const current=senderId=>isConfiguredCommandOwner(cfg,{senderId,channel:'telegram',accountId:'default'});
  // Channel-prefixed grants have no effect before the transport is registered.
  assert.equal(current('123'),false);
  const registry=empty();
  registry.channels.push({plugin:{id:'telegram',meta:{},config:{}}});
  activate(registry);
  assert.equal(current('123'),true);assert.equal(current('456'),false);
  const message={message_id:42,chat:{type:'private',id:123},from:{id:123},photo:[{}],forward_origin:{type:'hidden_user'},caption:'исходный текст'};
  const source=collectTelegramPhotos({message,buffered:[],media:[{messageId:'42',kind:'image',path:'/fixture'}]});
  assert.equal(source.forwarded,true);
  const image={type:'image',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUOxHAgA0wMeAAg1MCAPaaAUaLEdgfAAAAAElFTkSuQmCC'};
  const handoff=createNativePhotoHandoff({...source,instruction:'А что внизу?',instructionId:'99',isOwnerCurrent:()=>current('123')});
  await handoff.capture({failedMediaCount:0,images:[image],imageFactIndexes:[0]});
  for(const id of ['zeus','main','seneca']) {
    const config=agentConfig(cfg,id);
    assert.equal(config.model.primary,`${p.provider}/${p.route}`);
    const run=pinRun({agentId:id,config:cfg,thinkLevel:'low',model:'other'},cfg);
    const {attachments,message:prompt}=handoff.read();
    const content=[{type:'text',text:prompt},...attachments.map(a=>({type:'image',mimeType:a.mimeType,data:a.content}))];
    const options=profileOptions({...run,pantheonImages:[image]},id,model,{apiKey:'fixture',signal:AbortSignal.timeout(10000)});
    const result=await complete(model,{messages:[{role:'user',content,timestamp:1},{role:'user',content,timestamp:2}]},options);
    assert.notEqual(result.stopReason,'error',result.errorMessage);
    const body=requests.at(-1);
    assert.equal(body.model,p.route);assert.equal(body.reasoning.effort,'high');
    assert.deepEqual(body.input.flatMap(m=>m.content.filter(c=>c.type==='input_image').map(c=>c.image_url)),['data:image/png;base64,'+image.data]);
    assert.match(JSON.stringify(body.input),/А что внизу/);
    assert.equal(handoff.read().instructionId,'99');
  }
  assert.equal(requests.length,3);
  writeFileSync(file,'broken');
  assert.doesNotThrow(()=>agentConfig(cfg,'zeus'));
  assert.throws(()=>pinRun({agentId:'zeus'},cfg));
});
