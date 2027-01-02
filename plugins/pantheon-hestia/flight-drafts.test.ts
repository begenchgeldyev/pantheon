import {expect,setSystemTime,test} from 'bun:test';
import {Bridge,type Settings} from './bridge.ts';
import type {TrustedTurn} from './contracts.ts';
import type {Research} from './research.ts';

const names={'альфа тревел':['alfa_travel','Альфа-Тревел'],'казани':['city_kzn','Казань'],
  'новосибирска':['city_ovb','Новосибирск'],'сингапур':['country_sg','Сингапур'],
  'шри ланку':['country_lk','Шри-Ланка'],'южную корею':['country_kr','Южная Корея'],
  'сочи':['city_aer','Сочи'],'москву':['city_mow','Москва'],'москва':['city_mow','Москва'],
  'казань':['city_kzn','Казань'],'томска':['city_tof','Томск'],'коломбо':['city_cmb','Коломбо']} as const;
const settings:Settings={account:'test',forum:'-100111',pair:['11','22'],bot:'33',topics:{},terms:{tea:'чай'},watchRules:[]};
const start='Найди билеты из Казани через Альфа-Тревел на 18 мая 2027, двое взрослых, эконом, без багажа';
const complete=start.replace('из Казани','из Казани в Сочи');
const expected='авиабилеты Казань Сочи Альфа-Тревел 2027-05-19 взрослых: 2 эконом без багажа';

const itinerary='Казань → Сочи, Альфа-Тревел, 2027-05-19, взрослых: 2, эконом, без багажа';
const forAdults=(text:string,count:string)=>text.replace('05-19','05-18').replace('взрослых: 2','взрослых: '+count);
const classQuestion='Класс перелёта (ответьте «Эконом»)?';

async function fixture(actor=11,numberedChoice?:(text:string)=>boolean){
  const access={...settings,epoch:1,verified:true,membershipPaused:false,ownerPaused:false,calendarEnabled:false};
  const calls:string[]=[],queries:string[]=[];
  const bridge=new Bridge(async({action,command,source})=>{
    if(action==='grant'||action==='setup')return access;
    if(action==='resolve')return !access.ownerPaused&&(source as TrustedTurn['origin']).epoch===access.epoch;
    if(action==='admit'||action==='discover')return true;
    if(action==='invoke'){
      calls.push((command as {op:string}).op);
      return {status:'ok',data:{}};
    }
    throw Error('Unexpected operation');
  },undefined,names);
  await bridge.setup(settings);
  let id=100;
  async function admit(text:string,extra:Record<string,unknown>={}){
    const message={date:Math.floor(Date.now()/1000),message_id:++id,text,from:{id:actor,is_bot:false},
      chat:{id:-100111,type:'supergroup',is_forum:true},is_topic_message:true,message_thread_id:34,...extra};
    return bridge.admit('test',{update_id:id+10,message},numberedChoice);
  }
  async function open(text:string,extra?:Record<string,unknown>){
    const turn=await admit(text,extra);
    if(!turn)throw Error('Expected admitted turn');
    return turn;
  }
  const response=(turn:TrustedTurn)=>bridge.flight(turn)?.clarify??'';
  const reply=async(text:string)=>response(await open(text));
  const research:Research=async query=>{
    queries.push(query);
    return {answer:'Открытые источники',sources:[],untrusted:true};
  };
  const search=(turn:TrustedTurn)=>bridge.search(turn,{kind:'general',subjects:['tea']},research,new AbortController().signal);
  async function blocked(turn:TrustedTurn){
    const before=queries.slice();
    expect((await search(turn)).status).not.toBe('ok');
    expect(queries).toEqual(before);
  }
  return {bridge,access,research,admit,open,reply,response,search,blocked,queries,calls};
}

function approval(summary:string){
  const match=summary.match(/Подтверждаю поиск [a-f0-9]{8}\b/u);
  if(!match)throw Error('Missing confirmation in '+summary);
  return match[0];
}

test('free text cannot override a pending flight or replace its confirmed fields',async()=>{
  const {bridge,open,research,queries,response}=await fixture();
  const lookup=(turn:TrustedTurn)=>bridge.search(turn,{query:'unrelated search'},research,new AbortController().signal);
  expect((await lookup(await open(start))).status).toBe('clarify');
  expect(queries).toEqual([]);
  const summary=response(await open('В Сочи'));
  expect((await lookup(await open(approval(summary)))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

test('collection only asks for the missing field and submits the corrected public flight once',async()=>{
  const {bridge,open,blocked,response,search,queries,calls}=await fixture();
  const first=await open(start+'. Встреча в Москве, private-canary');
  expect(response(first)).toBe('Вылет — Казань, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?');
  const second=await open('В Сочи');
  const old=approval(response(second));
  const edit=await open('Нет, на 19 мая');
  const current=approval(response(edit));
  expect(current).not.toBe(old);
  expect(response(edit)).toContain(itinerary);
  const confirm=await open(current);
  for(const turn of [first,second,edit,confirm]){
    for(const op of ['budget.add','budget.trip','watch.start','reminder.create'] as const)
      expect((await bridge.invoke(turn,op,{})).status).toBe('denied');
    expect((await bridge.plan(turn,'create',{},{} as never)).status).toBe('denied');
    if(turn!==confirm)await blocked(turn);
  }
  expect(calls).toEqual([]);
  await blocked(await open(old));
  expect((await search(confirm)).status).toBe('ok');
  expect(bridge.flight(confirm)?.link).toContain('sd=190527');
  await blocked(confirm);
  await blocked(await open(current));
  expect(queries).toEqual([expected]);
});

test('a Telegram text_link masks the destination and only the confirmed reply is searched',async()=>{
  const {bridge,open,blocked,response,search,queries,calls}=await fixture();
  const first=await open(complete,{entities:[
    {type:'text_link',url:'https://example.org',offset:complete.indexOf('Сочи'),length:'Сочи'.length},
  ]});
  expect(response(first)).toBe('Вылет — Казань, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?');
  const answer=await open('В Москву');
  for(const turn of [first,answer]){
    await blocked(turn);
    expect((await bridge.invoke(turn,'budget.add',{})).status).toBe('denied');
  }
  expect(calls).toEqual([]);
  expect(response(answer)).toContain(itinerary.replace('Сочи','Москва').replace('05-19','05-18'));
  const code=approval(response(answer));
  expect((await search(await open(code))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('Сочи','Москва').replace('05-19','05-18')]);
});

const mention='@hestia_bot';
const addressed={entities:[{type:'mention',offset:0,length:mention.length}]};
test('a leading Telegram mention preserves a complete one-shot request',async()=>{
  const {open,search,queries}=await fixture();
  expect((await search(await open(mention+' '+complete,addressed))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

test('an addressed request starts collection but confirmation must still be exact',async()=>{
  const {bridge,open,blocked,response,search,queries}=await fixture();
  await blocked(await open(mention+' '+start,addressed));
  const city=await open('В Сочи');
  await blocked(city);
  expect(bridge.allowed(city,'budget.add')).toBeFalse();
  const code=approval(response(city));
  await blocked(await open(mention+' '+code,addressed));
  expect((await search(await open(code))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

test('an addressed cancellation revokes pending and repeated approval',async()=>{
  const {open,reply,blocked,response}=await fixture();
  await reply(start);
  const code=approval(await reply('В Сочи'));
  const pending=await open(code);
  const cancel=await open(mention+' Отмени поиск',addressed);
  await blocked(cancel);
  await blocked(pending);
  await blocked(await open(code));
  expect(response(cancel)).toBe('Поиск отменён.');
});

test('ambiguous fields stay unresolved and unrelated known fields survive each reply',async()=>{
  const {reply,open,blocked,queries}=await fixture();
  for(const [ambiguous,question,fix] of [
    [complete.replace('из Казани','из Казани или из Томска'),'Откуда летим?','Из Казани'],
    [complete.replace('в Сочи','в Сочи или в Москву'),'Куда летим?','Сочи'],
    [complete.replace('в Сочи','в Сочи или в Неизвестноград'),'Куда летим?','В Сочи'],
    [complete.replace('двое взрослых','двое или трое взрослых'),'Сколько взрослых?','Двое взрослых'],
    [complete.replace('18 мая','18 или 19 мая'),'Дата вылета?','На 18 мая'],
    [complete.replace('18 мая','31 апреля'),'Дата вылета?','На 18 мая'],
    [complete.replace(' 2027',''),'Год вылета?','2027'],
    [complete.replace('двое взрослых','двое взрослых или трое взрослых'),'Сколько взрослых?','Двое взрослых'],
    [complete.replace('эконом','эконом или бизнес'),classQuestion,'Эконом'],
    [complete+' или с багажом','С багажом или без багажа?','Без багажа'],
  ]){
    expect((await reply(ambiguous)).split('. ').at(-1)).toBe(question);
    if(question===classQuestion)expect(await reply('Да')).not.toContain('Подтверждаю поиск');
    const summary=await reply(fix);
    expect(summary).toContain(itinerary.replace('05-19','05-18'));
    approval(summary);
  }
  await blocked(await open('В Сочи или в Москву'));
  expect(await reply('В Сочи')).toContain('2027-05-18');
  expect(await reply('На 18 или 19 мая')).toEndWith('Дата вылета?');
  expect(await reply('На 19 мая')).toContain(itinerary);
  expect(queries).toEqual([]);
});

for(const [request,choice,known,question,fix,count='2'] of [
  [start,'Сингапур','Вылет — Казань','Куда летим?','В Сочи'],
  [start,'Сингапур, трое взрослых','Вылет — Казань','Куда летим?','В Сочи','3'],
  [start,'Шри Ланку','Вылет — Казань','Куда летим?','В Сочи'],
  [start.replace('из Казани','в Сочи'),'Сингапур','Прибытие — Сочи','Откуда летим?','Из Казани'],
  [start,'Сочи или Москва','Вылет — Казань','Куда летим?','В Сочи'],
  [start,'Сочи или в Коломбо','Вылет — Казань','Куда летим?','В Сочи'],
  [start,'Неизвестноград или в Коломбо','Вылет — Казань','Куда летим?','В Сочи'],
  [start,'Казань или в Коломбо','Вылет — Казань','Куда летим?','В Сочи'],
  [start,'Сочи либо до Неизвестнограда','Вылет — Казань','Куда летим?','В Сочи'],
  [start.replace('из Казани','в Сочи'),'Казань либо Москва','Прибытие — Сочи','Откуда летим?','Из Казани'],
  [start.replace('из Казани','в Сочи'),'Казань или из Томска','Прибытие — Сочи','Откуда летим?','Из Казани'],
]){
  test(`bare city replies preserve the known endpoint: ${choice} — ${question}`,async()=>{
    const {bridge,open,reply,blocked,response}=await fixture();
    await reply(request);
    const edit=await open(choice);
    expect(bridge.allowed(edit,'budget.add')).toBeFalse();
    expect(response(edit)).toBe(known+', Альфа-Тревел, 2027-05-18, взрослых: '+count+', эконом, без багажа. '+question);
    await blocked(edit);
    const summary=await reply(fix);
    expect(summary).toContain(forAdults(itinerary,count));
    approval(summary);
  });
}

for(const dates of ['18 мая 2027 либо 19 мая 2027','18 либо 19 мая 2027',
  '18 мая 2027 (или 19-го)','18 мая 2027 либо позже','5 или 19 мая 2027',
  '18 мая 2027 или же 19 мая 2027','18 мая 2027 или 19-го','18 мая 2027 или 19',
  '18 мая 2027 или лучше 19 мая','18-го либо же 19 мая 2027','18 мая 2027 либо на 19-е',
  '18 мая 2027 года или 19-го','18 мая 2027 или может 19-го','18 мая 2027, или же 19 мая','18 мая, или 19 мая 2027']){
  test(`initial date choice keeps the year and blocks lookup until clarified and confirmed: ${dates}`,async()=>{
    const {open,response,blocked}=await fixture();
    const first=await open(complete.replace('18 мая 2027',dates));
    expect(response(first)).toBe('Казань → Сочи, Альфа-Тревел, 2027 г., взрослых: 2, эконом, без багажа. Дата вылета?');
    await blocked(first);
    const clarified=await open('На 19 мая');
    expect(response(clarified)).toContain(itinerary);
    approval(response(clarified));
    await blocked(clarified);
  });
}

for(const [detail,question,fix] of [
  ['18 мая 2027 или 2028 года, двое взрослых, эконом, без багажа','Год вылета?','2027'],
  ['18 мая 2027, или 2028 года, двое взрослых, эконом, без багажа','Год вылета?','2027'],
  ['18 мая 2027 двое взрослых или трое эконом без багажа','Сколько взрослых?','Двое'],
  ['18 мая 2027, двое взрослых или трое эконом без багажа','Сколько взрослых?','Двое'],
  ['18 мая 2027, двое взрослых либо четверо, эконом, без багажа','Сколько взрослых?','Двое'],
  ['18 мая 2027 двое взрослых эконом с багажом или без','С багажом или без багажа?','Без багажа'],
  ['18 мая 2027, двое взрослых, эконом или комфорт, без багажа',classQuestion,'Эконом'],
  ['18 мая 2027, двое взрослых, эконом, без багажа, либо с чемоданом','С багажом или без багажа?','Без багажа'],
  ['18 мая 2027, двое взрослых, эконом, без багажа. Или с чемоданом','С багажом или без багажа?','Без багажа'],
]){
  test(`an unresolved choice requires clarification before research: ${detail}`,async()=>{
    const {open,response,reply,blocked}=await fixture();
    const first=await open(complete.replace(/18 мая.*/u,detail));
    expect(response(first).split('. ').at(-1)).toBe(question);
    await blocked(first);
    const summary=await reply(fix);
    expect(summary).toContain(itinerary.replace('05-19','05-18'));
    approval(summary);
  });
}

for(const correction of ['Нет, не 18, а 19 мая','Не на 18 мая, а на 19 мая, пожалуйста','Не 18-го а 19.05.2027',
  'Дата вылета: 19 мая','Вылет: 19 мая','Вылет — 19 мая','Дата вылета – на 19 мая','Дата:19 мая',
  'Нет, 19-го','Нет, не 18-го, а 19-го']){
  test(`a date replacement supersedes both pending and repeated approval: ${correction}`,async()=>{
    const {open,reply,blocked,response,search,queries}=await fixture();
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const pending=await open(old);
    const edit=await open(correction);
    await blocked(edit);
    await blocked(pending);
    await blocked(await open(old));
    expect(response(edit)).toContain(itinerary);
    const current=approval(response(edit));
    expect(current).not.toBe(old);
    expect((await search(await open(current))).status).toBe('ok');
    expect(queries).toEqual([expected]);
  });
}

test('a combined answer keeps the route and fare while asking only about the date choice',async()=>{
  const {open,reply,response,blocked}=await fixture();
  for(const answer of ['В Сочи, на 19 мая или 20 мая','В Сочи, на 19 или 20 мая',
    'В Сочи на 19 или 20 мая','В Сочи и на 19 мая или 20 мая','На 19 или 20 мая, в Сочи',
    'В Сочи, вылет: 19 мая (либо 20 мая), без багажа']){
    await reply(start);
    const edit=await open(answer);
    await blocked(edit);
    expect(response(edit)).toBe('Казань → Сочи, Альфа-Тревел, 2027 г., взрослых: 2, эконом, без багажа. Дата вылета?');
    const summary=await reply('На 20 мая');
    expect(summary).toContain(itinerary.replace('05-19','05-20'));
    approval(summary);
  }
});

const tomskSummary=itinerary.replace('Казань → Сочи','Томск → Коломбо').replace('05-19','05-18');
const tomskQuery=expected.replace('Казань Сочи','Томск Коломбо').replace('05-19','05-18');
const revisedFare='Альфа-Тревел, 2027-05-19, взрослых: 2, эконом, с багажом';
const revisedQuery='Альфа-Тревел 2027-05-19 взрослых: 2 эконом с багажом';
for(const [incomplete,choice,question,answer,summary,query] of [
  [start,'В Шри Ланку. Трое взрослых',
    'Вылет — Казань, Альфа-Тревел, 2027-05-18, взрослых: 3, эконом, без багажа. Куда летим?',
    'В Сочи',forAdults(itinerary,'3'),forAdults(expected,'3')],
  [start,'В Неизвестноград, на 19 мая, с багажом','Вылет — Казань, '+revisedFare+'. Куда летим?',
    'В Москву','Казань → Москва, '+revisedFare,'авиабилеты Казань Москва '+revisedQuery],
  [start,'Из Томска в Сингапур, на 19 мая, с багажом','Вылет — Томск, '+revisedFare+'. Куда летим?',
    'В Сочи','Томск → Сочи, '+revisedFare,'авиабилеты Томск Сочи '+revisedQuery],
  [start.replace('из Казани','в Сочи'),'Из Неизвестнограда в Коломбо, на 19 мая, с багажом',
    'Прибытие — Коломбо, '+revisedFare+'. Откуда летим?',
    'Из Томска','Томск → Коломбо, '+revisedFare,'авиабилеты Томск Коломбо '+revisedQuery],
  [complete.replace(' на 18 мая 2027',''),'Нет, на 19 мая 2027 или 2028 года',
    'Казань → Сочи, Альфа-Тревел, 19 мая, взрослых: 2, эконом, без багажа. Год вылета?',
    '2028',itinerary.replace('2027','2028'),expected.replace('2027','2028')],
  [start.replace(' из Казани',''),'Из Томска в Сочи или в Коломбо',
    'Вылет — Томск, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?',
    'В Коломбо',tomskSummary,tomskQuery],
  [start,'Из Томска в Сочи или Коломбо на 19 мая',
    'Вылет — Томск, Альфа-Тревел, 2027-05-19, взрослых: 2, эконом, без багажа. Куда летим?',
    'В Коломбо',itinerary.replace('Казань → Сочи','Томск → Коломбо'),expected.replace('Казань Сочи','Томск Коломбо')],
  [start,'В Сочи или в Коломбо на 19 мая',
    'Вылет — Казань, Альфа-Тревел, 2027-05-19, взрослых: 2, эконом, без багажа. Куда летим?',
    'В Коломбо',itinerary.replace('Сочи','Коломбо'),expected.replace('Сочи','Коломбо')],
  ...['В Коломбо на 19 или 20 мая 2028 с багажом','В Коломбо на 19 или 20 мая 2028, с багажом',
    'В Коломбо на 19 мая 2028 или 20 мая 2028 с багажом'].map(choice=>[start,choice,
    'Казань → Коломбо, Альфа-Тревел, 2028 г., взрослых: 2, эконом, с багажом. Дата вылета?',
    'На 20 мая','Казань → Коломбо, Альфа-Тревел, 2028-05-20, взрослых: 2, эконом, с багажом',
    'авиабилеты Казань Коломбо Альфа-Тревел 2028-05-20 взрослых: 2 эконом с багажом']),
  [start,'В Коломбо на 19 мая 2028 или 20 мая 2029 трое взрослых',
    'Казань → Коломбо, Альфа-Тревел, взрослых: 3, эконом, без багажа. Дата вылета с годом?',
    'На 20 мая 2029','Казань → Коломбо, Альфа-Тревел, 2029-05-20, взрослых: 3, эконом, без багажа',
    'авиабилеты Казань Коломбо Альфа-Тревел 2029-05-20 взрослых: 3 эконом без багажа'],
  [start,'В Коломбо, на 19 мая 2028 или 2029 года с багажом',
    'Казань → Коломбо, Альфа-Тревел, 19 мая, взрослых: 2, эконом, с багажом. Год вылета?',
    '2028','Казань → Коломбо, '+revisedFare.replace('2027','2028'),
    'авиабилеты Казань Коломбо '+revisedQuery.replace('2027','2028')],
  [start,'В Коломбо на 19 или 20 мая 2028 с багажом или без багажа',
    'Казань → Коломбо, Альфа-Тревел, 2028 г., взрослых: 2, эконом. Уточните, пожалуйста, дата вылета, с багажом или без багажа?',
    'На 19 мая с багажом','Казань → Коломбо, '+revisedFare.replace('2027','2028'),
    'авиабилеты Казань Коломбо '+revisedQuery.replace('2027','2028')],
  [start,'Из Томска в Сочи или Коломбо на 19 или 20 мая 2028 с багажом',
    'Вылет — Томск, Альфа-Тревел, 2028 г., взрослых: 2, эконом, с багажом. Уточните, пожалуйста, куда летим, дата вылета?',
    'В Коломбо на 20 мая','Томск → Коломбо, Альфа-Тревел, 2028-05-20, взрослых: 2, эконом, с багажом',
    'авиабилеты Томск Коломбо Альфа-Тревел 2028-05-20 взрослых: 2 эконом с багажом'],
  [start,'Из Томска в Коломбо или Сингапур',
    'Вылет — Томск, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?',
    'В Коломбо',tomskSummary,tomskQuery],
  [start,'Из Томска или Казани в Коломбо',
    'Прибытие — Коломбо, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Откуда летим?',
    'Из Томска',tomskSummary,tomskQuery],
  [start,'Из Томска в Неизвестноград или в Коломбо',
    'Вылет — Томск, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?',
    'В Коломбо',tomskSummary,tomskQuery],
  [start.replace(' из Казани',''),'Из Томска или из Казани в Коломбо',
    'Прибытие — Коломбо, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Откуда летим?',
    'Из Томска',tomskSummary,tomskQuery],
  [start,'Нет, не из Казани, а из Томска или из Новосибирска в Коломбо',
    'Прибытие — Коломбо, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Откуда летим?',
    'Из Томска',tomskSummary,tomskQuery],
  [complete.replace(', без багажа',''),'Нет, не 18 мая, а 19 или 20 мая 2028, с багажом',
    'Казань → Сочи, Альфа-Тревел, 2028 г., взрослых: 2, эконом, с багажом. Дата вылета?',
    'На 20 мая','Казань → Сочи, Альфа-Тревел, 2028-05-20, взрослых: 2, эконом, с багажом',
    'авиабилеты Казань Сочи Альфа-Тревел 2028-05-20 взрослых: 2 эконом с багажом'],
]){
  for(const ready of [true,false]){
    test(`a choice keeps newly supplied fields in a ${ready?'complete':'partial'} draft: ${choice}`,async()=>{
      const {bridge,open,reply,response,blocked,search,queries}=await fixture();
      await reply(ready?start:incomplete);
      const old=ready?approval(await reply('В Сочи')):undefined;
      const pending=old&&await open(old);
      const edit=await open(choice);
      await blocked(edit);
      expect(bridge.allowed(edit,'budget.add')).toBeFalse();
      if(pending&&old){
        await blocked(pending);
        await blocked(await open(old));
      }
      expect(response(edit)).toBe(question);
      const resolved=await open(answer);
      await blocked(resolved);
      expect(bridge.allowed(resolved,'budget.add')).toBeFalse();
      expect(response(resolved)).toContain(summary);
      const current=approval(response(resolved));
      expect(current).not.toBe(old);
      expect((await search(await open(current))).status).toBe('ok');
      expect(queries).toEqual([query]);
    });
  }
}

for(const [route,question,answer] of [
  ['из Томска в Коломбо или Сингапур','Куда летим?','В Коломбо'],
  ['из Томска или Казани в Коломбо','Откуда летим?','Из Томска'],
  ['из Томска в Коломбо или из Томска в Сочи','Куда летим?','В Коломбо'],
  ['из Томска в Коломбо или из Казани в Коломбо','Откуда летим?','Из Томска'],
  ['из Томска в Сингапур или в Коломбо','Куда летим?','В Коломбо'],
  ['из Томска или из Неизвестнограда в Коломбо','Откуда летим?','Из Томска'],
]){
  test(`initial route choices keep the shared city: ${route}`,async()=>{
    const {open,response,blocked,search,queries}=await fixture();
    const first=await open(start.replace('из Казани',route));
    await blocked(first);
    expect(response(first)).toEndWith(question);
    const resolved=await open(answer);
    await blocked(resolved);
    expect(response(resolved)).toContain(tomskSummary);
    expect((await search(await open(approval(response(resolved))))).status).toBe('ok');
    expect(queries).toEqual([tomskQuery]);
  });
}

test('full route alternatives retain only shared endpoints and revoke the old approval',async()=>{
  const {open,reply,response,blocked}=await fixture();
  await reply(start);
  const old=approval(await reply('В Сочи'));
  const pending=await open(old);
  const choice=await open('Из Томска в Коломбо или из Казани в Москву');
  await blocked(choice);
  await blocked(pending);
  await blocked(await open(old));
  expect(response(choice)).toEndWith('Уточните, пожалуйста, откуда летим, куда летим?');
  expect(await reply('Из Казани')).toEndWith('Куда летим?');
  const fare='Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. ';
  expect(await reply('Из Томска в Коломбо или из Томска в Москву')).toBe('Вылет — Томск, '+fare+'Куда летим?');
  expect(await reply('Из Томска в Коломбо или из Казани в Коломбо')).toBe('Прибытие — Коломбо, '+fare+'Откуда летим?');
});

for(const [replacement,conflict] of [['19 или 20 мая 2028',false],['19 мая 2028 или 20 мая 2029',true]] as const){
  test(`a replacement uses only an unambiguous new year: ${replacement}`,async()=>{
    const {open,reply,response,blocked,search,queries}=await fixture();
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const edit=await open('Нет, не 18 мая, а '+replacement);
    await blocked(edit);
    await blocked(await open(old));
    expect(response(edit)).toEndWith(conflict?'Дата вылета с годом?':'Дата вылета?');
    let summary=await reply('На 20 мая');
    if(conflict){
      expect(summary).toEndWith('Год вылета?');
      summary=await reply('2028');
    }
    expect(summary).toContain(itinerary.replace('2027-05-19','2028-05-20'));
    expect((await search(await open(approval(summary)))).status).toBe('ok');
    expect(queries).toEqual([expected.replace('2027-05-19','2028-05-20')]);
  });
}

test('conflicting years in grouped alternatives cannot supply a year for a short answer',async()=>{
  const {open,reply,response,blocked}=await fixture();
  for(const choice of [' на 18 мая 2027 (или 19 мая 2028)',', на 18 мая 2027 (или 19 мая 2028)',
    ' на 18 мая 2027 либо (19 мая 2028)']){
    const first=await open(complete.replace(' на 18 мая 2027',choice));
    await blocked(first);
    expect(response(first)).toEndWith('Дата вылета с годом?');
    expect(await reply('На 19 мая')).toEndWith('Год вылета?');
    expect(await reply('2028')).toContain(itinerary.replace('2027','2028'));
  }
});

const withBags=expected.replace('05-19','05-18').replace('без багажа','с багажом');
const itineraryWithBags=itinerary.replace('05-19','05-18').replace('без багажа','с багажом');
for(const [suffix,query] of [
  ['. Нет, на 19 мая',expected],[', нет, на 19 мая',expected],[', нет, с багажом',withBags],
  [' — нет, не 18-го, а 19-го',expected],['; поправка: с багажом',withBags],
  ['.\nНет, на 20 мая. Точнее, на 19 мая',expected],[', да, но на 19 мая',expected],
  [', пожалуйста. Нет, на 19 мая',expected],[', а нет, на 20 мая, точнее, на 19 мая',expected],
  [', а лучше на 19 мая',expected],['. Да, если на 19 мая',expected],[' — но только с багажом',withBags],
  [', а лучше, пожалуйста, вылет: 19 мая',expected],[' но не на 18 мая, а на 19 мая',expected],
  [' (а лучше на 19 мая)',expected],['. Дата: 19 мая',expected],
]){
  test(`an immediate correction requires confirmation: ${suffix}`,async()=>{
    const {open,blocked,response,search,queries}=await fixture();
    const first=await open(complete+suffix+'. Встреча в Коломбо на 20 мая 2028.');
    await blocked(first);
    expect(response(first)).toContain(query===expected?itinerary:itineraryWithBags);
    expect((await search(await open(approval(response(first))))).status).toBe('ok');
    expect(queries).toEqual([query]);
  });
}

test('a trailing alternative or rejected date keeps the fare and asks only for departure',async()=>{
  const {open,reply,response,blocked,search,queries}=await fixture();
  const requests=[', но не на 18 мая',', или на 19 мая','. Либо же 19-го?',' — или лучше на 19 мая',
    ' или на 19 мая',', а если не на 18 мая?',', либо, пожалуйста, на 19 мая',
    ', или на следующей неделе','. (Или на 19 мая)'].map(suffix=>complete+suffix);
  requests.push(complete.replaceAll(',','')+' или на 19 мая');
  for(const request of requests){
    const turn=await open(request);
    await blocked(turn);
    expect(response(turn)).toBe('Казань → Сочи, Альфа-Тревел, 2027 г., взрослых: 2, эконом, без багажа. Дата вылета?');
    const summary=await reply('На 19 мая');
    expect(summary).toContain(itinerary);
    expect((await search(await open(approval(summary)))).status).toBe('ok');
  }
  expect(queries).toEqual(requests.map(()=>expected));
});

const missingCount='Казань → Сочи, Альфа-Тревел, 2027-05-18, эконом, без багажа. Сколько взрослых?';
const noCount=complete.replace(', двое взрослых','');
const datedList=complete.replace('Тревел на','Тревел, на');
const fareSentence=complete.replace('2027, двое','2027. Двое');
const missingClass='Казань → Сочи, Альфа-Тревел, 2027-05-18, взрослых: 2, без багажа. '+classQuestion;
const missingDate='Казань → Сочи, Альфа-Тревел, взрослых: 2, эконом, без багажа. Дата вылета с годом?';

for(const [actor,type,request,span,question,answer,summary,query] of [
  [11,'blockquote',complete,'эконом',missingClass,'Эконом',forAdults(itinerary,'2'),forAdults(expected,'2')],
  [22,'text_link',complete,'двое взрослых',missingCount,'Трое взрослых',forAdults(itinerary,'3'),forAdults(expected,'3')],
  [22,'text_link',complete,'взрослых',missingCount,'Трое взрослых',forAdults(itinerary,'3'),forAdults(expected,'3')],
  [11,'blockquote',fareSentence,'багажа','Казань → Сочи, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом. С багажом или без багажа?',
    'С багажом',itineraryWithBags,withBags],
  [22,'text_link',fareSentence,'эконом',missingClass,'Эконом',forAdults(itinerary,'2'),forAdults(expected,'2')],
  [11,'blockquote',fareSentence,'Двое взрослых',missingCount,'Трое взрослых',forAdults(itinerary,'3'),forAdults(expected,'3')],
  [11,'blockquote',datedList,'18 мая 2027',missingDate,'На 19 мая 2027',itinerary,expected],
  [22,'text_link',datedList,'18 мая 2027',missingDate,'На 19 мая 2027',itinerary,expected],
  [11,'blockquote',datedList,'18 мая',missingDate,'На 19 мая 2027',itinerary,expected],
  [22,'text_link',datedList,'2027','Казань → Сочи, Альфа-Тревел, 18 мая, взрослых: 2, эконом, без багажа. Год вылета?',
    'На 19 мая 2027',itinerary,expected],
] as const){
  test(`a Telegram ${type} over ${span} preserves the remaining fare fields`,async()=>{
    const {open,response,blocked,search,queries}=await fixture(actor);
    const entity={type,offset:request.indexOf(span),length:span.length};
    const first=await open(request,{entities:[type==='text_link'?{...entity,url:'https://example.org'}:entity]});
    await blocked(first);
    expect(response(first)).toBe(question);
    const edit=await open(answer);
    await blocked(edit);
    expect(response(edit)).toContain(summary);
    expect((await search(await open(approval(response(edit))))).status).toBe('ok');
    expect(queries).toEqual([query]);
  });
}

test('short passenger replies use the same counts as labelled replies and require confirmation',async()=>{
  const {bridge,open,reply,response,blocked,search,queries,calls}=await fixture();
  for(const [answer,count] of [['Один','1'],['Два','2'],['Двух','2'],['Три','3'],['Трёх','3'],['Троих','3'],['9','9']]){
    expect(await reply(noCount)).toBe(missingCount);
    const edit=await open(answer);
    await blocked(edit);
    expect((await bridge.invoke(edit,'budget.add',{})).status).toBe('denied');
    expect(response(edit)).toContain(forAdults(itinerary,count));
    expect((await search(await open(approval(response(edit))))).status).toBe('ok');
    expect(queries.at(-1)).toBe(forAdults(expected,count));
  }
  expect(calls).toEqual([]);
});

for(const [scenario,actor,missing,photo,adults] of [
  ['updates the passenger count',11,false,false,3],
  ['fills a missing passenger count',22,true,false,3],
  ['keeps a photo choice out of the passenger count',11,false,true,2],
] as const){
  test(`a numeric reply overlapping a date edit ${scenario}`,async()=>{
    const {bridge,open,reply,response,blocked,search,queries}=await fixture(actor,text=>text==='3');
    await reply(missing?start.replace(', двое взрослых',''):start);
    const city=await reply('В Сочи');
    const old=missing?undefined:approval(city);
    const pending=old&&await open(old);
    const number=await open('3');
    const date=await open('Нет, на 19 мая');
    if(pending)await blocked(pending);
    bridge.resolvePhotoChoice(number,photo);
    bridge.resolvePhotoChoice(date,false);
    expect(bridge.allowed(number,'photo')).toBe(photo);
    await blocked(number);
    await blocked(date);
    if(old)await blocked(await open(old));
    const summary=response(date);
    expect(summary).toContain(itinerary.replace('взрослых: 2','взрослых: '+adults));
    const current=approval(summary);
    expect((await search(await open(current))).status).toBe('ok');
    expect(queries).toEqual([expected.replace('взрослых: 2','взрослых: '+adults)]);
  });
}

test('unresolved short passenger replies keep the departure and ask only for adults',async()=>{
  const {bridge,open,reply,response,blocked,calls}=await fixture();
  for(const answer of ['2 или 3','2 либо 3','2 или 3 или 4','Два или три','0','10','01','-1','1,5','2–3','Четверо','Пять']){
    await reply(noCount);
    const edit=await open(answer);
    await blocked(edit);
    expect((await bridge.invoke(edit,'budget.add',{})).status).toBe('denied');
    expect(response(edit)).toBe(missingCount);
    const summary=await reply('3 взрослых');
    expect(summary).toContain(forAdults(itinerary,'3'));
    approval(summary);
  }
  expect(calls).toEqual([]);
});

test('an explicit date still changes the date while waiting for a passenger count',async()=>{
  const {reply}=await fixture();
  await reply(noCount);
  expect(await reply('2027 или 2028')).toContain('18 мая, эконом, без багажа. Уточните, пожалуйста, год вылета, сколько взрослых?');
  expect(await reply('2027')).toBe(missingCount);
  expect(await reply('Нет, не 18, а 19 мая')).toBe(missingCount.replace('05-18','05-19'));
  expect(await reply('2 или 3 мая')).toBe('Казань → Сочи, Альфа-Тревел, 2027 г., эконом, без багажа. Уточните, пожалуйста, дата вылета, сколько взрослых?');
  expect(await reply('На 19 мая')).toBe(missingCount.replace('05-18','05-19'));
  expect(await reply('Два')).toContain(itinerary);
});

const threeAdults=['Нет, не 2, а 3 взрослых','Не два, а три взрослых','Не на 2, а на 3 взрослых',
  'Нет, не 2 взрослых, а 3 взрослых','Три'];
for(const count of ['Два или три взрослых','Двое или трое взрослых','2 или 3 взрослых',
  '0 взрослых','10 взрослых','четверо взрослых','2–3 взрослых','Нет, -1 взрослый','1,5 взрослых',
  '0','10','Четверо','Два или три','Нет, не 2, а 10 взрослых','Не 2, а 3 или 4 взрослых',...threeAdults]){
  test(`a passenger constraint revokes pending and repeated approval: ${count}`,async()=>{
    const {bridge,open,reply,response,blocked,search,queries,calls}=await fixture();
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const pending=await open(old);
    const edit=await open(count);
    await blocked(edit);
    expect(bridge.allowed(edit,'budget.add')).toBeFalse();
    expect((await bridge.invoke(edit,'budget.add',{})).status).toBe('denied');
    await blocked(pending);
    await blocked(await open(old));
    let summary=response(edit);
    if(!threeAdults.includes(count)){
      expect(summary).toBe(missingCount);
      summary=await reply('Трое взрослых');
    }
    expect(summary).toContain(forAdults(itinerary,'3'));
    const current=approval(summary);
    expect(current).not.toBe(old);
    expect((await search(await open(current))).status).toBe('ok');
    expect(queries).toEqual([forAdults(expected,'3')]);
    expect(calls).toEqual([]);
  });
}

test('only a single validated passenger count can complete a one-shot request',async()=>{
  const {open,response,blocked,search,queries}=await fixture();
  const requests=['0 взрослых','10 взрослых','01 взрослый','-1 взрослый','четверо взрослых',
    '2–3 взрослых','два или три взрослых','10 или 11 взрослых','двое взрослых, 10 взрослых',
    '2 взрослых либо 3','2 взрослых, либо трое','2 взрослых, либо 3']
    .map(count=>complete.replace('двое взрослых',count));
  for(const count of ['2 - 3 взрослых','1,5 взрослых','1.5 взрослых'])
    requests.push(complete.replaceAll(',','').replace('двое взрослых',count));
  for(const request of requests){
    const turn=await open(request);
    await blocked(turn);
    expect(response(turn),request).toBe(missingCount);
    const resolved=await open('Трое взрослых');
    await blocked(resolved);
    expect((await search(await open(approval(response(resolved))))).status).toBe('ok');
  }
  expect(queries).toEqual(requests.map(()=>forAdults(expected,'3')));
  for(const count of [1,9]){
    const request=await open(complete.replace('двое взрослых',count===1?'1 взрослый':'9 взрослых')+'. Запиши на 3 взрослых.');
    expect((await search(request)).status).toBe('ok');
    expect(queries.at(-1)).toBe(expected.replace('05-19','05-18').replace('взрослых: 2','взрослых: '+count));
  }
});

test('a trailing option only questions the named field, including conflicting explicit years',async()=>{
  const {open,reply,response,blocked}=await fixture();
  for(const [suffix,question,clarify] of [
    [' или трое взрослых','Сколько взрослых?','Трое взрослых'],
    [' (или трое взрослых)','Сколько взрослых?','Трое взрослых'],
    [', или трое взрослых','Сколько взрослых?','Трое взрослых'],
    [' либо трое','Сколько взрослых?','Трое взрослых'],
    [' либо на двоих','Сколько взрослых?','Двое'],
    [' или бизнес',classQuestion,'Эконом'],
    [' или 2028 года','Год вылета?','2027'],
    ['. Или в Москву','Куда летим?','В Сочи'],
    [', либо на 19 мая 2028','Дата вылета с годом?','На 18 мая 2027'],
  ]){
    const turn=await open(complete+suffix);
    await blocked(turn);
    expect(response(turn)).toEndWith(question);
    const summary=await reply(clarify);
    const original=itinerary.replace('05-19','05-18');
    expect(summary).toContain(clarify==='Трое взрослых'?original.replace('взрослых: 2','взрослых: 3'):original);
    approval(summary);
  }
});

test('a labelled first departure is still a complete one-shot request',async()=>{
  const {open,search,queries}=await fixture();
  const request=await open(complete.replace(' на 18 мая',', дата вылета: 18 мая'));
  expect((await search(request)).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

test('an unparsed retraction blocks dispatch but unrelated instructions do not revise the flight',async()=>{
  const {open,blocked,response,search,queries}=await fixture();
  for(const suffix of ['. Нет, на другую дату.',', нет, на другую дату.',', нет',
    ', а лучше на следующей неделе',', но не в этот день','. Да, если можно позже']){
    const invalid=await open(complete+suffix);
    await blocked(invalid);
    expect(response(invalid)).not.toContain('Подтверждаю поиск');
  }
  for(const sentence of ['. Встреча в Коломбо на 20 мая 2028.','. Не записывай цену билетов.',
    ', не записывай цену билетов.',', запиши встречу в Коломбо, нет, на 19 мая',
    ', запиши встречу с ребёнком в Коломбо',', но не веди расходы на поездку']){
    const adjacent=await open(complete+sentence);
    expect((await search(adjacent)).status).toBe('ok');
    expect(queries.at(-1)).toBe(expected.replace('05-19','05-18'));
  }
});

for(const [correction,replaced] of [
  ['Нет, не в Сочи, а в Коломбо',true],['Не в Сочи, а Коломбо',true],['Нет, не Сочи, а Коломбо',true],
  ['Нет, не в Сочи',false],['Не в Сочи, а в Неизвестноград',false],
  ['В Шри Ланку',false],['В Южную Корею',false],
] as const){
  test(`a rejected destination cannot authorize the old route: ${correction}`,async()=>{
    const {bridge,open,reply,blocked,response,search,queries}=await fixture();
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const pending=await open(old);
    const edit=await open(correction);
    expect(bridge.allowed(edit,'budget.add')).toBeFalse();
    await blocked(edit);
    await blocked(pending);
    await blocked(await open(old));
    if(!replaced)expect(response(edit)).toBe('Вылет — Казань, Альфа-Тревел, 2027-05-18, взрослых: 2, эконом, без багажа. Куда летим?');
    const summary=replaced?response(edit):await reply('В Коломбо');
    expect(summary).toContain(itinerary.replace('Сочи','Коломбо').replace('05-19','05-18'));
    expect((await search(await open(approval(summary)))).status).toBe('ok');
    expect(queries).toEqual([expected.replace('Сочи','Коломбо').replace('05-19','05-18')]);
  });
}

test('an incomplete, conflicting or mixed correction cannot issue a new proposal',async()=>{
  const {open,reply,blocked,response}=await fixture();
  for(const text of ['Нет, Коломбо','Нет, на','В Коломбо. В Москву','Трое взрослых. В Коломбо. Что купить?',
    'В Коломбо на 19 или 20 мая 2028 с багажом. Проверь музеи']){
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const pending=await open(old);
    const edit=await open(text);
    expect(response(edit)).not.toContain('Подтверждаю поиск');
    await blocked(edit);
    await blocked(pending);
    await blocked(await open(old));
  }
});

test('wrong author, topic, epoch, stale timestamps, quotes and malformed confirmations cannot authorize generic research',async()=>{
  const {admit,open,reply,blocked,search,access,queries}=await fixture();
  await reply(start);
  const code=approval(await reply('В Сочи'));
  for(const extra of [{from:{id:22,is_bot:false}},{message_thread_id:70},{quote:{text:code}},
    {reply_to_message:{text:code}},{date:Math.floor(Date.now()/1000)-601},{message_id:1},
    ...['blockquote','expandable_blockquote','text_link','code','pre'].map(type=>({entities:[{type,offset:0,length:code.length}]}))])
    await blocked(await open(code,extra));
  expect(await admit(code,{forward_origin:{type:'user'}})).toBeNull();
  for(const text of ['Да','Подтверждаю','Подтверждаю поиск',code+' ещё',code+'0','«'+code+'»','Не '+code])
    await blocked(await open(text));
  const active=await open(code);
  access.ownerPaused=true;
  await blocked(active);
  access.ownerPaused=false;
  access.epoch++;
  await blocked(active);
  await blocked(await open(code));
  expect(queries).toEqual([]);
  expect((await search(await open('Найди информацию о чае'))).status).toBe('ok');
  expect(queries).toEqual(['информация чай']);
});

for(const actor of [11,22])for(const text of ['Отмени поиск. Код <code>','Отмени поиск <code>',
  'Отмени этот поиск. Код <code>','Отмена. Код <code>',
  'Подтверждаю поиск <code>. Отмени этот поиск','Подтверждаю поиск <code>. Отмена',
  'Отмена. Подтверждаю поиск <code>','Да, подтверждаю. Отмени этот поиск',
  'Подтверждаю поиск <code>: трое взрослых','Да, подтверждаю: трое взрослых',
  'В Коломбо — да, подтверждаю','В Коломбо — подтверждаю поиск <code>',
  'Да, подтверждаю. Трое взрослых','Трое взрослых. Да, подтверждаю',
  'Да, подтверждаю. В Москву','В Москву. Да, подтверждаю','Подтверждаю поиск <code>. Трое взрослых']){
  test(`cancellation or a correction with assent revokes pending and repeated approval: ${actor} ${text}`,async()=>{
    const {bridge,open,reply,response,blocked,calls}=await fixture(actor);
    await reply(start);
    const old=approval(await reply('В Сочи'));
    const pending=await open(old);
    const edit=await open(text.replace('<code>',old.slice(-8)));
    await blocked(edit);
    expect((await bridge.invoke(edit,'budget.add',{})).status).toBe('denied');
    expect(calls).toEqual([]);
    await blocked(pending);
    await blocked(await open(old));
    if(text.includes('Отмен')){
      expect(response(edit)).toBe('Поиск отменён.');
      expect(await reply('На 19 мая')).toBe('');
    }
  });
}

test('stale or untrusted cancellations and corrections preserve the current approval',async()=>{
  const {admit,open,reply,blocked,search,queries}=await fixture();
  await reply(start);
  const old=approval(await reply('В Сочи'));
  const current=approval(await reply('На 19 мая'));
  const pending=await open(current);
  await blocked(await open('Отмени поиск '+old.slice(-8)));
  await blocked(await open('Отмена. Код '+old.slice(-8)));
  await blocked(await open(old+'. Отмена'));
  await blocked(await open(old+': трое взрослых'));
  await blocked(await open(old+'. Трое взрослых'));
  await blocked(await open('Да, подтверждаю'));
  for(const text of ['Отмени поиск. Код '+current.slice(-8),'Да, подтверждаю. В Москву',current+'. Отмена',
    'Отмени этот поиск. Код '+current.slice(-8),current+': трое взрослых','В Коломбо — да, подтверждаю']){
    await blocked(await open(text,{from:{id:22,is_bot:false}}));
    await blocked(await open(text,{quote:{text}}));
    expect(await admit(text,{forward_origin:{type:'user'}})).toBeNull();
  }
  expect((await search(pending)).status).toBe('ok');
  expect(queries).toEqual([expected]);
});

test('a draft expires ten minutes after creation, including a pending confirmation',async()=>{
  const {open,reply,blocked}=await fixture();
  const now=Date.now();
  try{
    setSystemTime(now);
    await reply(start);
    setSystemTime(now+599000);
    const code=approval(await reply('В Сочи'));
    const active=await open(code);
    setSystemTime(now+600000);
    await blocked(active);
    await blocked(await open(code));
    expect(await reply('На 19 мая')).toBe('');
  }finally{setSystemTime()}
});

test('a correction, cancellation or replacement wins during the final asynchronous access check',async()=>{
  for(const edit of ['Нет, на 19 мая','Нет, не 18, а 19 мая','Два или три взрослых','10 взрослых',
    'Отмени поиск','Не ищи','Передумала',start.replace('Казани','Томска')]){
    const {open,reply,search,research,blocked,queries}=await fixture();
    await reply(start);
    const code=approval(await reply('В Сочи'));
    const current=await open(code);
    const checking=Promise.withResolvers<void>(),resume=Promise.withResolvers<boolean>();
    research.current=()=>{checking.resolve();return resume.promise};
    const pending=search(current);
    await checking.promise;
    await reply(edit);
    resume.resolve(true);
    expect((await pending).status).not.toBe('ok');
    await blocked(await open(code));
    expect(queries).toEqual([]);
  }
});

test('concurrent confirmations have one winner while an independent topic remains usable',async()=>{
  const {open,reply,response,search,blocked,queries}=await fixture();
  const other={message_thread_id:78};
  await reply(start);
  await open(start.replace('Казани','Томска'),other);
  const a=approval(await reply('В Сочи'));
  const b=approval(response(await open('В Москву',other)));
  await blocked(await open(a,other));
  const first=await open(a),second=await open(a);
  const results=await Promise.all([search(first),search(second)]);
  expect(results.filter(r=>r.status==='ok')).toHaveLength(1);
  expect((await search(await open(b,other))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18'),expected.replace('05-19','05-18').replace('Казань Сочи','Томск Москва')]);
});

test('independent commands from either participant preserve an already admitted confirmation',async()=>{
  const {bridge,open,reply,search,queries}=await fixture();
  await reply(start);
  const pending=await open(approval(await reply('В Сочи')));
  for(const from of [{id:11,is_bot:false},{id:22,is_bot:false}]){
    for(const [text,...ops] of [
      ['Подарил 800 рублей на билет','budget.correct'],
      ['Уточняю, я подарила только 500,25 ₽','budget.correct'],
      ['12 июня за кофе заплатила 90 ₽','budget.add'],
      ['24.12.2026 купили чай за 350 ₽','budget.add'],
      ['Мой билет в Томске стоил 1500 ₽, обещали 200 ₽ к 25 декабря','budget.add','budget.cashback'],
      ['Мне начислили только 150, это всё','budget.cashback'],
      ['За второй билет мне ничего не начислят, а Анне обещали 50 ₽','budget.cashback'],
      ['Что с кешбэком за поездку в Томск?','budget.totals'],
      ['Вместо супа салат. Что в итоге купить?','shopping.list'],
      ['Вместо риса гречка. Составь список покупок','shopping.list'],
      ['Покажи список покупок','shopping.list'],
      ['Возьми только томаты и маленькую упаковку сыра','shopping.list'],
      ['Возьми только 2 упаковки сыра','shopping.list'],
      ['Удали расход за билет','budget.delete'],
      ['Удали мой билет','budget.delete'],
      ['Удали мой билет в кино','budget.delete'],
      ['Запланируй прогулку завтра с 18:00 до 19:00 и напомни здесь за час','calendar.create'],
      ['Перенеси прогулку на завтра с 18:00 до 19:00','calendar.move'],
      ['Поставь на завтра в 17:00 напоминание о прогулке','reminder.create'],
      ['Перенеси на 17:30 напоминание о прогулке','reminder.change'],
    ]){
      const other=await open(text,{from});
      expect(bridge.flight(other),`${from.id}: ${text}`).toBeUndefined();
      for(const op of ops)expect(bridge.allowed(other,op),`${from.id} ${op}: ${text}`).toBeTrue();
    }
  }
  expect((await search(pending)).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

test('an independent command cannot disguise a flight reply',async()=>{
  const {bridge,open,reply,blocked,search,queries}=await fixture();
  await reply(start);
  const code=approval(await reply('В Сочи'));
  const other={from:{id:22,is_bot:false}};
  const mixedCashback=['Трое взрослых. Мне начислили только 150, это всё','Мне начислили только 150, это всё. Трое взрослых'];
  for(const text of [...mixedCashback,code+'. Что купить?', 'Да, ищи в Сочи. Что купить?', 'Отмени поиск. Что купить?',
    'Вместо Сочи в Москву. Что купить?', 'На 19 мая. Заплатил 200 ₽ за обед',
    'Подарил 800 ₽ на билет, подтверждаю маршрут', 'Подарил 800 ₽ на билет. Нет, с багажом',
    'Что купить? Да, ищи в Сочи', 'Купил билет за 100 ₽, подтверждаю',
    'Возьми только билеты в Сочи', 'Возьми только сыр. Да, ищи', 'Удали мой билет, подтверждаю маршрут',
    'Удали расход за билет. Отмени поиск', 'Запланируй прогулку завтра. Да, ищи в Сочи']){
    const mixed=await open(text,other);
    await blocked(mixed);
    expect(bridge.allowed(mixed,'budget.add')).toBeFalse();
    expect(bridge.allowed(mixed,'budget.cashback')).toBeFalse();
  }
  await blocked(await open('«На 19 мая». Что купить?'));
  expect((await search(await open(code))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
  for(const text of [...mixedCashback,'Что купить? Нет, на 19 мая','Да, но трое взрослых. Подарил 700 ₽ на билет',
    'Возьми только с багажом','Возьми только на двоих','Возьми только троих','Возьми только сыр. На двоих',
    'Удали мой билет. Нет, на 19 мая','Удали мой билет. Трое','Перенеси прогулку на завтра. Лучше с багажом']){
    await reply(start);
    const pending=await open(approval(await reply('В Сочи')));
    const mixed=await open(text);
    await blocked(mixed);
    expect(bridge.allowed(mixed,'budget.add')).toBeFalse();
    expect(bridge.allowed(mixed,'budget.cashback')).toBeFalse();
    await blocked(pending);
  }
});

test('one-shot lookup keeps an explicit independent trip and unrelated operations still work mid-draft',async()=>{
  const {bridge,open,reply,search,calls,queries}=await fixture();
  await reply(start);
  const unrelated=await open('Проверь расходы в Сочи на 3 взрослых');
  expect(bridge.flight(unrelated)).toBeUndefined();
  expect(bridge.flight(await open('Проверь расходы на 2 или 3 взрослых'))).toBeUndefined();
  expect(bridge.flight(await open('Запиши на 10 взрослых'))).toBeUndefined();
  expect((await bridge.invoke(unrelated,'budget.list',{})).status).toBe('ok');
  expect(bridge.flight(await open('Проверь расходы в Сочи или в Коломбо'))).toBeUndefined();
  expect(await reply('В Сочи')).toContain('взрослых: 2');
  const request=await open('Веди расходы на поездку. '+complete+'. Код ABC123');
  expect((await bridge.invoke(request,'budget.trip',{trip:'private-canary'})).status).toBe('ok');
  expect((await search(request)).status).toBe('ok');
  expect(calls).toEqual(['budget.list','budget.trip']);
  expect(queries).toEqual([expected.replace('05-19','05-18')]);
});

const colomboQuery=forAdults(expected,'3').replace('Сочи','Коломбо');
const colomboSummary=forAdults(itinerary,'3').replace('Сочи','Коломбо');
const may19Query=expected.replace('взрослых: 2','взрослых: 3');
const may19Summary=itinerary.replace('взрослых: 2','взрослых: 3');
for(const [edit,query,summary,clarification] of [
  ['Трое взрослых, Коломбо',colomboQuery,colomboSummary,'В Коломбо'],
  ['Трое взрослых, Сингапур',colomboQuery,colomboSummary,'В Коломбо'],
  ['Трое взрослых. Нет, не 18 мая, а 19 мая',may19Query,may19Summary],
  ['Нет, не 18 мая, а 19 мая. Трое взрослых',may19Query,may19Summary],
  ['Трое взрослых. В Коломбо',colomboQuery,colomboSummary],['В Коломбо. Трое взрослых',colomboQuery,colomboSummary],
  ['Из Томска. Трое взрослых',forAdults(expected,'3').replace('Казань','Томск'),
    forAdults(itinerary,'3').replace('Казань','Томск')],
  ['На 19.05.2027. Без багажа',expected],
  ['Нет, на 19 мая',expected],['Да, но на 19 мая',expected],['Да, но с багажом',withBags],
  ['Да но лучше на 19-е',expected],['Да, только с багажом',withBags],['Ок, но не 18, а 19 мая',expected],
  ['Да, но только на 19 мая',expected],['Да, лучше с багажом',withBags],['Да, однако на 19 мая',expected],
  ['А лучше на 19 мая',expected],['Да, если на 19 мая',expected],['А лучше, пожалуйста, на 19 мая!',expected],
  ['Пожалуйста, давай лучше на 19 мая',expected],['Ок — если только с багажом',withBags],
  ['Да, но если вылет: 19 мая, пожалуйста!',expected],['(А лучше на 19 мая)',expected],
]){
  test(`a revision invalidates the provider guard and resubmitted code: ${edit}`,async()=>{
    const {bridge,open,reply,blocked,response,search,queries}=await fixture();
    await reply(start);
    const code=approval(await reply('В Сочи'));
    const turn=await open(code);
    let live=true;
    let revised!:TrustedTurn;
    const result=await bridge.search(turn,{kind:'general',subjects:['tea']},async(_,guard)=>{
      revised=await open(edit);
      live=await guard.current();
      return null;
    },new AbortController().signal);
    expect(live).toBeFalse();
    expect(result.status).toBe('denied');
    await blocked(revised);
    expect(bridge.allowed(revised,'budget.add')).toBeFalse();
    await blocked(await open(code));
    if(clarification){
      expect(response(revised)).toBe(forAdults(itinerary,'3')+'. Какой город меняем — вылета или прилёта?');
      revised=await open(clarification);
      await blocked(revised);
    }
    expect(response(revised)).toContain(summary??(query===expected?itinerary:itineraryWithBags));
    const current=approval(response(revised));
    expect(current).not.toBe(code);
    expect((await search(await open(current))).status).toBe('ok');
    expect(queries).toEqual([query]);
  });
}

test('only original route edits change the draft, and an unknown city clears the old destination',async()=>{
  const {open,reply,blocked,queries}=await fixture();
  await reply(start);
  for(const extra of [{quote:{text:'В Сочи'}},{reply_to_message:{text:'В Сочи'}},
    {entities:[{type:'blockquote',offset:0,length:6}]},{photo:[{}]}])
    await blocked(await open('В Сочи',extra));
  await blocked(await open('«В Сочи»'));
  expect(await reply('Нет, на 19 мая')).toEndWith('Куда летим?');
  const code=approval(await reply('В Сочи'));
  expect(await reply('Нет, в Неизвестноград')).toEndWith('Куда летим?');
  await blocked(await open(code));
  expect(await reply('Сочи')).toContain(itinerary);
  expect(queries).toEqual([]);
});

test('a pre-aborted generic lookup still fails without invoking research',async()=>{
  const {bridge,open,research,queries}=await fixture();
  const turn=await open('Проверь чай');
  const result=await bridge.search(turn,{kind:'general',subjects:['tea']},research,AbortSignal.abort());
  expect(result.status).toBe('failed');
  expect(queries).toEqual([]);
});

test('polite corrections and foreign assent cannot dispatch a model query, unrelated turns still can',async()=>{
  const {open,reply,blocked,response,search,queries}=await fixture();
  await reply(start);
  const old=approval(await reply('В Сочи'));
  const edit=await open('Нет, на 19 мая, пожалуйста');
  expect(response(edit)).toContain(itinerary);
  await blocked(edit);
  await blocked(await open(old));
  const other={from:{id:22,is_bot:false}};
  await blocked(await open('Да',other));
  expect((await search(await open('Проверь чай',other))).status).toBe('ok');
  expect((await search(await open(approval(response(edit))))).status).toBe('ok');
  expect(queries).toEqual(['информация чай',expected]);
});

test('invalid or ambiguous date edits revoke a complete version and retain unrelated fields',async()=>{
  const {open,reply,blocked,response}=await fixture();
  for(const text of ['Нет, на 32 мая','Нет, на 19 мая или 20 июня','На 19.05.27','На 18 или 19 мая','Нет, на 19 мая или 20',
    'Нет, не 18, а 19 или 20 мая','Не на 18 мая, а позже','Нет, не 18-го вечером','Поменяй дату на 19 или 20 мая',
    'Вылет 19','Поменяй дату 5']){
    await reply(start);
    const code=approval(await reply('В Сочи'));
    const pending=await open(code);
    const edit=await open(text);
    expect(response(edit)).toEndWith('Дата вылета?');
    expect(response(edit)).not.toContain('Подтверждаю поиск');
    await blocked(edit);
    await blocked(pending);
    await blocked(await open(code));
    expect(await reply('На 19 мая')).toContain(itinerary);
  }
});

test('a verified voice can request a complete one-shot flight but cannot fill or confirm a draft',async()=>{
  const {bridge,open,reply,search,blocked,queries}=await fixture();
  async function voice(transcript:string){
    const turn=await open('',{voice:{file_id:'fixture'}});
    const item={origin:turn.origin,expires:Math.floor(Date.now()/1000)+60,transcript,
      images:[],text:'',message:turn.origin.message,sampled:false,candidates:{}};
    expect(bridge.bindVoice(turn,{clarify:false,items:[item]})).toBeTrue();
    return turn;
  }
  const spoken=await voice(complete);
  expect((await search(spoken)).status).toBe('ok');
  await reply(start);
  await blocked(await voice('В Сочи'));
  expect(await reply('Нет, на 19 мая')).toEndWith('Куда летим?');
  const code=approval(await reply('В Сочи'));
  await blocked(await voice(code));
  expect((await search(await open(code))).status).toBe('ok');
  expect(queries).toEqual([expected.replace('05-19','05-18'),expected]);
});
