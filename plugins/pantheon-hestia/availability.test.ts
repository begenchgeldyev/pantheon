import {expect,test} from 'bun:test';
import {Bridge} from './bridge.ts';
import type {Command} from './contracts.ts';

async function fixture(){
  const settings={account:'test',forum:'-100111',bot:'33',pair:['11','22'] as [string,string],
    participantNames:['Анна','Ольга'] as [string,string],terms:{},topics:{},watchRules:[]};
  const grant={...settings,epoch:1,verified:true,calendarEnabled:true,ownerPaused:false,membershipPaused:false};
  const calls:Command[]=[];
  const bridge=new Bridge(async({action,command})=>{
    if(action==='setup'||action==='grant')return grant;
    if(action==='admit'||action==='resolve'||action==='discover')return true;
    if(action!=='invoke')throw Error(String(action));
    const cmd=command as Command;
    if(cmd.op==='clock')return {status:'ok',data:{instant:Date.parse(cmd.args.local+'+07:00')/1000}};
    calls.push(cmd);
    if(cmd.op==='calendar.busy')return {status:'ok',data:{
      ownerCalendar:[[100,200]],shared:[],reported:[{actor:'22',start:210,end:250}],busy:[[100,200],[210,250]]}};
    if(cmd.op==='calendar.remove')return {status:'unknown',data:{}};
    return {status:'ok',data:{ref:'busy',revision:1}};
  });
  await bridge.setup(settings);
  let id=100;
  const admit=async(text:string,actor=11,extra={})=>{
    const turn=await bridge.admit('test',{update_id:++id,message:{message_id:id,date:Math.floor(Date.now()/1000),
      from:{id:actor,is_bot:false},chat:{id:-100111,type:'supergroup',is_forum:true},text,...extra}});
    if(!turn)throw Error('missing admission');
    return turn;
  };
  return {bridge,admit,calls};
}

test('only the following participant in the same topic can reuse an interval',async()=>{
  const {bridge,admit,calls}=await fixture();
  const turn=await admit('Я занята завтра с 18 до 20');
  expect((await bridge.observeAvailability(turn))?.status).toBe('ok');
  expect((await bridge.observeAvailability(await admit('Я тоже занята',22)))?.status).toBe('ok');
  expect(calls.map(c=>c.op)).toEqual(['availability.report','availability.same']);
  expect(calls[1].source).toMatchObject({actor:'22'});
  expect(calls[1].args).toMatchObject({start:calls[0].args.start,end:calls[0].args.end,ref:'busy'});
  const other=await admit('Я тоже занята',11,{message_thread_id:34,is_topic_message:true});
  expect((await bridge.observeAvailability(other))?.status).toBe('clarify');
  expect(calls).toHaveLength(2);
});

test('busy projection names the sources and finds a complete gap across both',async()=>{
  const {bridge,admit,calls}=await fixture();
  const turn=await admit('Когда есть 30 секунд?');
  const result=await bridge.invoke(turn,'calendar.busy',{start:90,end:300,duration:30});
  expect(result.data).toMatchObject({calendarOwner:'Анна',reported:[{name:'Ольга',start:210,end:250}],firstGap:250});
  expect(calls[0].args).toEqual({start:90,end:300});
});

test('only fresh original owner text can select one occurrence, never an exposed model operation',async()=>{
  const {bridge,admit,calls}=await fixture();
  const text='Удали встречу завтра в 19:00';
  const modelTurn=await admit(text);
  for(const op of ['calendar.remove','calendar.create','calendar.move','calendar.cancel','availability.report','availability.same']){
    expect((await bridge.invoke(modelTurn,op,{})).status).toBe('denied');
  }
  for(const turn of [await admit(text,22),await admit(text,11,{reply_to_message:{message_id:30}}),
     await admit(text,11,{entities:[{type:'blockquote',offset:0,length:text.length}]}),
     await admit(text,11,{date:1}),await admit('Отмени встречу')]){
    expect((await bridge.ownerCancellation(turn))??'').not.toContain('Удалила');
  }
  expect(calls).toHaveLength(0);
  const answer=await bridge.ownerCancellation(await admit(text));
  expect(answer).toContain('Не удалось подтвердить');
  expect(calls.map(c=>c.op)).toEqual(['calendar.remove']);
  expect(calls[0]).toMatchObject({item:'first',revision:0,args:{allDay:false,end:null,zone:'Asia/Tomsk'}});
});

test('new helper operations need no registration in the bridge',async()=>{
  const {bridge,admit,calls}=await fixture();
  const turn=await admit('Проверь');
  expect((await bridge.invoke(turn,'future.operation',{})).status).toBe('ok');
  expect(calls.map(c=>c.op)).toEqual(['future.operation']);
});
