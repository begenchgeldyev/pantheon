// Disposable, network-disabled namespace. All credentials and serving endpoints are synthetic.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtempSync, writeFileSync, rmSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

test('team unavailable cannot draw on personal even with the same model', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'proxy-fixture-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  mkdirSync(join(dir,'auth'));
  const calls = [];
  let status = 200;
  const upstream = createServer(async (req,res) => {
    let data = ''; for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    calls.push([req.headers.authorization,body.model,body.reasoning?.effort]);
    res.writeHead(status, {'content-type':'text/event-stream'});
    res.end(status === 200 ? 'data: {"type":"response.completed","response":{"id":"resp_test","model":"gpt-6.3-astra","output":[]}}\n\n' : '{"error":{"message":"unavailable"}}');
  });
  upstream.listen(0,'127.0.0.1'); await once(upstream,'listening');
  t.after(() => upstream.close());
  const alias = 'pantheon-team-astra', model='gpt-6.3-astra';
  const headers = {authorization:'Bearer fixture','content-type':'application/json','session_id':'fixed-session'};
  for (const enabled of [true,false]) {
    const port = 18317;
    const base = `http://127.0.0.1:${port}/v1`;
    const config = {'config-version':8, server:{host:'127.0.0.1',port,discovery:{enabled:false}},
      access:{'api-keys':['fixture']}, management:{'disable-control-panel':true}, oauth:{'auth-dir':join(dir,'auth')},
      routing:{'session-affinity':true,retry:{'request-retry':0,'max-retry-interval':0}},
      'api-keys':{codex:(enabled?['team','personal']:['personal']).map(name => ({name,
        'base-url':`http://127.0.0.1:${upstream.address().port}`,keys:[{'api-key':name}],
        models:[{name:model,alias:name==='team'?alias:model,thinking:{levels:['medium','high']}}]}))}};
    writeFileSync(join(dir,'config.yaml'), JSON.stringify(config));
    const proc=spawn(process.env.PANTHEON_FIXTURE_PROXY,['-config',join(dir,'config.yaml')],{cwd:dir,env:{HOME:dir},stdio:'ignore'});
    try {
      for(let i=0;i<80;i++) {
        if(await fetch(base+'/models',{headers}).catch(()=>null)) break;
        await delay(50);
      }
      const request=async id=>{
        const r=await fetch(base+'/responses',{method:'POST',headers,body:JSON.stringify({model:id,input:'fixture',reasoning:{effort:'high'},stream:true}),signal:AbortSignal.timeout(6000)});
        return [r.status,await r.text()];
      };
      status=200; calls.length=0;
      const [code,text]=await request(alias);
      if(enabled){
        assert.equal(code,200,text);
        assert.deepEqual(calls,[['Bearer team',model,'high']]);
        for(status of [503,429]) assert.ok((await request(alias))[0]>=400);
      } else assert.ok(code>=400);
      assert.equal(calls.filter(([id])=>id==='Bearer personal').length,0);
      status=200;
      await request(model);
      assert.equal(calls.at(-1)?.[0],'Bearer personal');
    } finally { if(proc.exitCode===null){proc.kill('SIGKILL');await once(proc,'exit');} }
  }
});
