import {test, expect} from 'bun:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Controls} from './controls';

function fixture(t:()=>void = ()=>{}) {
  const dir=mkdtempSync(join(tmpdir(),'owner-'));
  const file=join(dir,'profiles.json');
  const rows=['GPT Team','GPT Personal','Kimi Pro','OpenCode Go'].map((name,i)=>({name,id:`id${i}`,generation:'g1',
    models:[{provider:'cliproxy-gpt',route:`pantheon-${i}`,model:'gpt-6.3-astra',efforts:['high','medium'],tools:true,images:true}]}));
  const p={connectionId:'id0',generation:'g1',provider:'cliproxy-gpt',model:'gpt-6.3-astra',route:'pantheon-0',effort:'high'};
  writeFileSync(file,JSON.stringify({version:1,revision:1,profiles:{zeus:p,main:p,seneca:p}}),{mode:0o600});
  const read=()=>JSON.parse(readFileSync(file,'utf8'));
  const make=()=>new Controls(file,()=>rows,async(op,subject)=>{
    t();
    if(op==='remove')rows.splice(rows.findIndex(r=>r.id===subject.connectionId),1);
    return true;
  });
  let controls=make(), seq=0;
  const prompts:any[]=[];
  const owner=()=>true;
  const run=(text:string)=>controls.command(text, String(++seq),owner,async (text,buttons)=>{prompts.push({text,buttons}); return '55';},
    async()=>'**Осталось лимитов · 11:15**\n**GPT Team**\nНеделя — осталось 32%\n**Kimi Pro**\nНедоступно · secret\n**Сбросы**\nKimi Pro — 3\nGPT Team — 1',()=>true);
  return {run,read,rows,prompts,owner,make,file,restart(){controls=make();},cleanup(){rmSync(dir,{recursive:true});}};
}

test('discovery and hiding do not switch models or leak untracked quotas',async()=>{
  let calls=0; const f=fixture(()=>calls++);
  try {
    expect(await f.run('Лимиты')).toContain('Kimi Pro');
    expect(await f.run('Подписки')).toContain('OpenCode Go');
    await f.run('Скрой Kimi из лимитов'); f.restart();
    const report=await f.run('Лимиты');
    expect(report).toContain('32%'); expect(report).toContain('GPT Team — 1');
    expect(report).not.toContain('Kimi'); expect(report).not.toContain('secret');
    expect(calls).toBe(0);
    await f.run('Верни Kimi'); expect(await f.run('Лимиты')).toContain('Kimi Pro');
  } finally {f.cleanup();}
});

test('agent and household switches verify exact connection and roll back failed readback',async()=>{
  let fail=false; const f=fixture(()=>{if(fail && f.read().profiles.main.connectionId==='id0') throw Error('private');});
  try {
    await f.run('Зевс, поставь себе medium');
    expect(f.read().profiles.zeus.effort).toBe('medium'); expect(f.read().profiles.main.effort).toBe('high');
    await f.run('Используй GPT Personal');
    expect(Object.values(f.read().profiles).map((p:any)=>p.connectionId)).toEqual(['id1','id1','id1']);
    fail=true;
    expect(await f.run('Переведи всех на GPT Team')).toContain('не удалось');
    expect(f.read().profiles.main.connectionId).toBe('id1');
    expect(await f.run('Я больше не пользуюсь GPT Personal')).toContain('замен');
    expect(f.prompts).toHaveLength(0);
    f.rows[2].name='GPT Team';
    expect(await f.run('Используй GPT Team')).toContain('Уточни');
  } finally {f.cleanup();}
});

test('only a fresh button for the exact prompt and generation can remove shared authorization',async()=>{
  for(const action of ['delete','cancel','renew','revoked','wrong prompt','timeout']) {
    let attempts=0; const f=fixture(()=>{attempts++; if(action==='timeout')throw Error('timeout');});
    try {
      await f.run('Я больше не пользуюсь Kimi');
      const {buttons,text}=f.prompts[0]; expect(text).toContain('други');
      expect(buttons[0].text).toBe('Удалить полностью');
      const data=buttons[Number(action==='cancel')].callback_data;
      await f.run('да'); expect(attempts).toBe(0);
      if(action==='renew')f.rows[2].generation='g2';
      const click=()=>f.make().click(data,action==='wrong prompt'?'66':'55',()=>action!=='revoked');
      const result=await click(); await click();
      expect(attempts).toBe(['delete','timeout'].includes(action)?1:0);
      if(action==='timeout')expect(result).toContain('не подтверждено');
    } finally {f.cleanup();}
  }
});

test('a concurrent switch and an authorization change cannot race a verified switch',async()=>{
  const f=fixture();
  try {
    let resume!:()=>void;
    const paused=new Promise<void>(resolve=>{resume=resolve;});
    const controls=new Controls(f.file,()=>f.rows,async()=>{await paused;return true;});
    const first=controls.command('Используй GPT Personal','99',f.owner,async()=>'',async()=>'',()=>true);
    expect(await f.run('Зевс, поставь себе medium')).toContain('недоступно');
    f.rows[1].generation='g2';
    resume();
    expect(await first).toContain('не удалось');
    expect(f.read().profiles.zeus.connectionId).toBe('id0');
  } finally {f.cleanup();}
});

test('a proxy alias absent from the gateway registry cannot be reported as effective',async()=>{
  const f=fixture();
  try {
    const controls=new Controls(f.file,()=>f.rows,async()=>true);
    const result=await controls.command('Используй GPT Personal','88',f.owner,async()=>'',async()=>'',()=>false);
    expect(result).toContain('не удалось');
    expect(f.read().profiles.zeus.connectionId).toBe('id0');
  } finally {f.cleanup();}
});

test('a candidate remains fenced until readback; a timed out removal reconciles without retry',async()=>{
  const f=fixture();
  try {
    const observed=[];
    const controls=new Controls(f.file,()=>f.rows,async()=>{observed.push(f.read());return true;});
    await controls.command('Зевс, поставь себе medium','11',f.owner,async()=>'',async()=>'',()=>true);
    expect(observed.at(-1).switching).toBe(true);
    expect(f.read().switching).toBeUndefined();
    await f.run('Я больше не пользуюсь Kimi');
    let reads=0,attempts=0;
    let removing;
    const timedOut=new Controls(f.file,()=>{reads++;return f.rows;},async()=>{attempts++;removing=f.read().removing;throw Error('timeout');});
    const data=f.prompts[0].buttons[0].callback_data;
    expect(await timedOut.click(data,'55',f.owner)).toContain('не подтверждено');
    expect(reads).toBe(2);
    expect(removing).toEqual({connectionId:'id2',generation:'g1'});
    expect(f.read().removing).toBeUndefined();
    await timedOut.click(data,'55',f.owner);
    expect(attempts).toBe(1);
  } finally {f.cleanup();}
});

test('a blocked snapshot cannot report a successful change and a removed account stays visible as unavailable',async()=>{
  const f=fixture();
  try {
    await f.run('Подписки');
    f.rows.splice(2,1);
    expect(await f.run('Лимиты')).toContain('Kimi Pro');
    writeFileSync(f.file,JSON.stringify({...f.read(),blocked:true}));
    expect(await f.run('Используй GPT Personal')).toContain('недоступно');
    expect(f.read().profiles.main.connectionId).toBe('id0');
  } finally {f.cleanup();}
});
