import {test, expect} from 'bun:test';
import {deliver, nativeOutbound, type Part, type DeliveryIO} from './outbound';
import type {Access, Origin, Result} from './contracts';
import {Providers} from './providers';

const origin:Origin = {account:'fixture',forum:'-1001234567',topic:'34',actor:'123',message:'101',update:'47',epoch:7};
const text:Part = {kind:'text',text:'Привет'};
function fixture() {
  const grant:Access = {account:origin.account,forum:origin.forum,pair:['123','456'],bot:'789',epoch:7,
    verified:true,membershipPaused:false,ownerPaused:false,calendarEnabled:true};
  const route = {account:grant.account,forum:grant.forum,topic:'34',open:true,current:true,epoch:7};
  const calls:unknown[] = [];
  const receipts = new Map<number,Result>();
  const io:DeliveryIO = {
    grant:async()=>({...grant}),resolve:async()=>({...route}),
    claim:async(_,index)=>receipts.get(index) ?? 'claimed',
    submit:async(_,index)=>{receipts.set(index,{status:'unknown',data:{}});return true;},
    settle:async(_,index,outcome)=>{receipts.set(index,outcome);},
    send:async(target,part)=>{calls.push({target,part});return 'sent';},
  };
  return {grant,route,calls,receipts,io};
}

async function telegramRequests(...texts:string[]) {
  const {grant,io} = fixture();
  const requests:{method:string;body:{text:string}}[] = [];
  const provider = new Providers({
    account:grant.account,forum:grant.forum,pair:[...grant.pair],bot:grant.bot,
    terms:{tea:'чай'},topics:{general:'General'},watchRules:[],
  },{
    telegram:'789:fixture',service:'https://127.0.0.1:8443',token:'a'.repeat(64),
    voice:'fixture',ca:'-----BEGIN CERTIFICATE-----',
  },async(url,options)=>{
    requests.push({method:String(url).split('/').pop()!,body:JSON.parse(String(options?.body))});
    return Response.json({ok:true,result:{chat:{id:Number(origin.forum)},message_thread_id:34,message_id:100+requests.length}});
  });
  io.send = (target,part)=>provider.send(target,part);
  const claimed:Part[] = [], submitted:Part[] = [];
  const {claim,submit} = io;
  io.claim = async(...args)=>{claimed[args[1]]=structuredClone(args[2]);return claim(...args);};
  io.submit = async(...args)=>{submitted[args[1]]=structuredClone(args[2]);return submit(...args);};
  const parts = texts.map(text=>({kind:'text' as const,text}));
  expect(await deliver(origin,parts,io)).toMatchObject({status:'ok',data:{sent:texts.length}});
  expect(parts.map(part=>part.text)).toEqual(texts);
  const replies = requests.map(({body})=>body.text);
  expect(replies).toHaveLength(texts.length);
  expect(claimed).toEqual(replies.map(text=>({kind:'text',text})));
  expect(submitted).toEqual(claimed);
  return requests;
}

async function telegramReplies(...texts:string[]) {
  const requests=await telegramRequests(...texts);
  const replies=requests.map(({body})=>body.text);
  expect(requests).toEqual(replies.map(text=>({method:'sendMessage',body:{chat_id:origin.forum,message_thread_id:34,text}})));
  return replies;
}

test('Telegram gets bold spans in the final trip summary, including emoji and table cells',async()=>{
  const reply = [
    '😊 Курс **85 ₽**.', '', '🇱🇰 **Шри-Ланка — апрель**', '',
    '|Расход|Стоимость|','|---|---|','|**Итого**|**97 608,55 ₽**|',
    '', '**Вклад каждого:**', '- Анна < 5 & Иван > 3',
  ].join('\n');
  const text = [
    '😊 Курс 85 ₽.', '', '🇱🇰 Шри-Ланка — апрель', '',
    'Расход — Стоимость','Итого — 97 608,55 ₽', '', 'Вклад каждого:', '• Анна < 5 & Иван > 3',
  ].join('\n');
  const entities=['85 ₽','Шри-Ланка — апрель','Итого','97 608,55 ₽','Вклад каждого:'].map(label=>({
    type:'bold',offset:text.indexOf(label),length:label.length,
  }));
  expect(await telegramRequests(reply,'**✈️ Билеты**')).toEqual([
    {method:'sendMessage',body:{chat_id:origin.forum,message_thread_id:34,text,entities}},
    {method:'sendMessage',body:{chat_id:origin.forum,message_thread_id:34,text:'✈️ Билеты',
      entities:[{type:'bold',offset:0,length:'✈️ Билеты'.length}]}},
  ]);
});

test('trip headings and the budget note become Telegram styles, with or without other bold text',async()=>{
  const heading='🏨 Проживание';
  const note='Бюджет предварительный: оплата отелей и начисление кэшбэка пока не подтверждены.';
  const [title,footer,summary]=await telegramRequests('### '+heading,'*'+note+'*',
    '### **'+heading+'**\n\n**Итого**\n\n*'+note+'*');
  expect(title.body).toMatchObject({text:heading,entities:[{type:'bold',offset:0,length:heading.length}]});
  expect(footer.body).toMatchObject({text:note,entities:[{type:'italic',offset:0,length:note.length}]});
  const text=heading+'\n\nИтого\n\n'+note;
  expect(summary.body).toMatchObject({text,entities:[
    {type:'bold',offset:0,length:heading.length},
    {type:'bold',offset:text.indexOf('Итого'),length:5},
    {type:'italic',offset:text.indexOf(note),length:note.length},
  ]});
});

test('headings, nested styles, lists, checks, rules and quotes use final UTF-16 offsets',async()=>{
  const [request]=await telegramRequests([
    'План','====','','* __Цена _отеля___','* ~~раньше~~','* [x] оплачено','* [ ] проверить','',
    '---','','> 😊 **Важно**','> ||секрет||','','3. один','   + два','4. три',
  ].join('\n'));
  const text='План\n\n• Цена отеля\n• раньше\n☑ оплачено\n☐ проверить\n\n───\n\n😊 Важно\nсекрет\n\n3. один\n  • два\n4. три';
  const entities=[['bold','План'],['bold','Цена отеля'],['italic','отеля'],['strikethrough','раньше'],
    ['blockquote','😊 Важно\nсекрет'],['bold','Важно'],['spoiler','секрет']].map(([type,label])=>
    ({type,offset:text.indexOf(label),length:label.length}));
  expect(request.body).toMatchObject({text,entities});
});

test('links and image labels use safe web targets without sending media or trusting raw HTML',async()=>{
  const [request]=await telegramRequests('📍 [**карта**](https://example.org/a_(b)) и ![фото][1]\n\n[1]: https://example.org/p');
  expect(request.body).toMatchObject({text:'📍 карта и фото',entities:[
    {type:'text_link',url:'https://example.org/a_(b)',offset:3,length:5},
    {type:'bold',offset:3,length:5},
    {type:'text_link',url:'https://example.org/p',offset:11,length:4},
  ]});
  expect(await telegramReplies('[файл](file:///etc/hosts) [нет](javascript:alert(1)) [ещё](tg://user?id=1)',
    '<b>текст</b> & 2 < 3', '<https://example.org>')).toEqual(['файл нет ещё','<b>текст</b> & 2 < 3','https://example.org']);
});

test('escapes, literal asterisks, URLs, ordinary underscores and unfinished emphasis',async()=>{
  const literal=['2 ** 3 = 8, 3 ** 2 = 9','**не закрыто','https://example.org/a**b**','room_id_1','C# и #тег'];
  expect(await telegramReplies(...literal,'\\*пример\\*')).toEqual([...literal,'*пример*']);
});

test('code protects literal Markdown, including tables, and splits enclosing style ranges',async()=>{
  const [request]=await telegramRequests('**до `*код*` после**\n\n```ts\n### x\n```\n*конец*');
  const text='до *код* после\n\n### x\nконец';
  expect(request.body).toMatchObject({text,entities:[
    {type:'bold',offset:0,length:2},
    {type:'code',offset:3,length:5},
    {type:'bold',offset:9,length:5},
    {type:'pre',language:'ts',offset:text.indexOf('#'),length:5},
    {type:'italic',offset:text.indexOf('конец'),length:5},
  ]});
});

test('literal pipes in code survive both formatted tables and indented examples',async()=>{
  const [table,example]=await telegramRequests('A|B\n---|---\n`a|b`|*цена*','    A|B\n    ---|---\n    x|y');
  expect(table.body).toMatchObject({text:'A — B\na|b — цена',entities:[
    {type:'code',offset:6,length:3},{type:'italic',offset:12,length:4},
  ]});
  expect(example.body).toMatchObject({text:'A|B\n---|---\nx|y',entities:[{type:'pre',offset:0,length:15}]});
});

test('overlapping styles are nested and a link in a quote keeps its clickable label',async()=>{
  const [heading,quote]=await telegramRequests('### *до **и** после*','> *до [`тут`](https://example.org/a) после*');
  expect(heading.body).toMatchObject({text:'до и после',entities:[
    {type:'italic',offset:0,length:10},{type:'bold',offset:0,length:10},
  ]});
  expect(quote.body).toMatchObject({text:'до тут после',entities:[
    {type:'italic',offset:0,length:12},{type:'text_link',offset:3,length:3,url:'https://example.org/a'},
  ]});
  expect(await telegramReplies('- a\n\n- b\n\nc','***','****')).toEqual(['• a\n\n• b\n\nc','───','───']);
});

test('formatting cannot expose a silence token or partially send the batch',async()=>{
  const {io,calls}=fixture();
  expect((await deliver(origin,[text,{kind:'text',text:'**NO_REPLY**'}],io)).status).toBe('denied');
  expect(calls).toHaveLength(0);
});

test.each(['|---|---:|','---|---:'])('Telegram trip summary with %s keeps every contribution and separates the surrounding paragraphs',async separator=>{
  const reply = [
    'Поездка в Казань','',
    '| Участник | Личный вклад |',separator,
    '| Анна | 12 345,67 ₽ |','| Иван | 0 ₽ |','| Общие расходы | 12 345,67 ₽ |',
    'Дальше — билеты | отели.',
  ].join('\n');
  expect(await telegramReplies(reply)).toEqual([[
    'Поездка в Казань','',
    'Участник — Личный вклад','Анна — 12 345,67 ₽','Иван — 0 ₽','Общие расходы — 12 345,67 ₽',
    '','Дальше — билеты | отели.',
  ].join('\n')]);
});

test('wider tables without outer pipes label every field and separate rows and adjacent prose',async()=>{
  const reply = [
    'Бронирования',
    'Пассажир | Маршрут | Цена',':--- | :---: | ---:',
    'Александра Константиновна Смирнова | Томск \\| Москва | 1 234 567,89 ₽',
    'Иван | Ереван | 75,00 €',
    'Проверить даты.',
  ].join('\n');
  expect(await telegramReplies(reply)).toEqual([[
    'Бронирования','',
    'Пассажир: Александра Константиновна Смирнова','Маршрут: Томск | Москва','Цена: 1 234 567,89 ₽','',
    'Пассажир: Иван','Маршрут: Ереван','Цена: 75,00 €','',
    'Проверить даты.',
  ].join('\n')]);
});

test('single dashes inside a table remain data under the original headers',async()=>{
  const reply = '|Кто|Сумма|Валюта|\n|---|---|---|\n|А|1|€|\n|Б|2|₽|\n|-|-|-|\n|В|0|₽|';
  expect(await telegramReplies(reply)).toEqual([[
    'Кто: А\nСумма: 1\nВалюта: €','Кто: Б\nСумма: 2\nВалюта: ₽',
    'Кто: -\nСумма: -\nВалюта: -','Кто: В\nСумма: 0\nВалюта: ₽',
  ].join('\n\n')]);
});

test('short opening separators and conventional adjacent tables keep independent headers',async()=>{
  const reply = 'Кто|Сумма\n-|-\nА|1 €\nГород|Цена\n---|:---:\nТомск|0 ₽';
  expect(await telegramReplies(reply)).toEqual(['Кто — Сумма\nА — 1 €\n\nГород — Цена\nТомск — 0 ₽']);
});

test('unframed rows between framed rows stay in the same table',async()=>{
  const reply = '|Кто|Сумма|Валюта|\n|---|---|---|\n|А|1|€|\n|Б|2|₽|\nВ|0|₽\n|Г|3|₽|';
  expect(await telegramReplies(reply)).toEqual([[
    'Кто: А\nСумма: 1\nВалюта: €','Кто: Б\nСумма: 2\nВалюта: ₽',
    'Кто: В\nСумма: 0\nВалюта: ₽','Кто: Г\nСумма: 3\nВалюта: ₽',
  ].join('\n\n')]);
});

test.each(['---|---','--- | ---'])('unframed tables with %s end at a blank line or a change from tight to spaced pipes',async separator=>{
  const table = `A|B\n${separator}\nx|y\nчай|кофе`;
  const rendered = 'A — B\nx — y\nчай — кофе';
  expect(await telegramReplies(table+'\n\nвода|сок',table+'\nвода | сок')).toEqual([
    rendered+'\n\nвода|сок',rendered+'\n\nвода | сок',
  ]);
});

const delimiters = ['|',' |','| ',' | '];
test.each(delimiters)('only trailing unframed changes in padding after "1%s2" can be prose',async pipe=>{
  const table = ['A | B','--- | ---','1'+pipe+'2'].join('\n');
  const prose = delimiters.filter(other=>other!==pipe).map(other=>'Дальше — билеты'+other+'отели.');
  expect(await telegramReplies(...prose.map(line=>table+'\n'+line))).toEqual(
    prose.map(line=>'A — B\n1 — 2\n\n'+line));
  expect(await telegramReplies(table+'\n3 | 4\n5'+pipe+'6',table+'\n|7|8|\n| 9 | 0 |')).toEqual([
    'A — B\n1 — 2\n3 — 4\n5 — 6','A — B\n1 — 2\n7 — 8\n9 — 0',
  ]);
});

test('escaped pipes are cell contents when detecting framing and delimiter padding',async()=>{
  expect(await telegramReplies(
    '|A|B\n|---|---\n|1|\\|\n|2|3',
    '|A|B\n|---|---\n|1|\\|\n2|3',
    'A|B\n---|---\n1\\| a|2\n3|4\nбилеты |отели',
    'A|B\n---|---\n1|2\n3\\| a|4\nбилеты | отели\\|',
  )).toEqual([
    'A — B\n1 — |\n2 — 3',
    'A — B\n1 — |\n2 — 3',
    'A — B\n1| a — 2\n3 — 4\n\nбилеты |отели',
    'A — B\n1 — 2\n3| a — 4\n\nбилеты | отели|',
  ]);
});

test('either outer pipe keeps a row with different padding in the table',async()=>{
  expect(await telegramReplies('|A|B\n|---|---\n|1|\\|\n|2 | 3','A|B|\n---|---|\n1|2|\n3 | 4|')).toEqual([
    'A — B\n1 — |\n2 — 3','A — B\n1 — 2\n3 — 4',
  ]);
});

test('empty cells remain in the table even when adjacent pipes change spacing',async()=>{
  expect(await telegramReplies('A | B | C\n--- | --- | ---\n1 | 2 | 3\n4||5')).toEqual([
    'A: 1\nB: 2\nC: 3\n\nA: 4\nB: \nC: 5',
  ]);
});

test.each(['---|---:','|---|---:|','--- | ---:'])('first data row sets the table boundary with mixed framing and %s',async separator=>{
  const framed = `Кто|Вклад\n${separator}\n|Анна|1 ₽|`;
  const tight = `|Кто|Вклад|\n${separator}\nАнна|1 ₽`;
  const prose = 'Дальше — билеты | отели.';
  const rendered = 'Кто — Вклад\nАнна — 1 ₽';
  expect(await telegramReplies(
    framed+'\n'+prose, tight+'\n'+prose,
    framed+'\nИван | 0 ₽\n|Итого|1 ₽|\n'+prose, tight+'\n\nбилеты|отели',
  )).toEqual([
    rendered+'\n\n'+prose, rendered+'\n\n'+prose,
    rendered+'\nИван — 0 ₽\nИтого — 1 ₽\n\n'+prose, rendered+'\n\nбилеты|отели',
  ]);
});

test('inline backticks and longer fenced examples leave following tables available for formatting',async()=>{
  const table = 'A|B\n---|---\n1|2';
  const inline = '```Сводка```';
  const fenced = '````md\n```\n'+table+'\n````';
  const [span,block]=await telegramRequests(inline+'\n\n'+table,fenced+'\n\n'+table);
  expect(span.body).toMatchObject({text:'Сводка\n\nA — B\n1 — 2',entities:[{type:'code',offset:0,length:6}]});
  const code='```\n'+table;
  expect(block.body).toMatchObject({text:code+'\n\nA — B\n1 — 2',entities:[{type:'pre',language:'md',offset:0,length:code.length}]});
});

test('ordinary pipes and incomplete tables stay verbatim, both types of fences protect their contents',async()=>{
  const example = '| A | B |\n|---|---|\n| 1 | 2 |';
  const unchanged = ['  чай | кофе\nвода | сок  ', 'A | B\n---|---', 'A | B\n---|---|---\n1 | 2'];
  expect(await telegramReplies(...unchanged)).toEqual(unchanged);
  for (const fence of ['```','~~~']) {
    const [request]=await telegramRequests(fence+'\n'+example+'\n'+fence);
    expect(request.body).toMatchObject({text:example,entities:[{type:'pre',offset:0,length:example.length}]});
  }
});

test('repeated labels that would overflow Telegram compact into one intact part in a full batch',async()=>{
  const header = ['Passenger','Currency','Contribution'];
  const rows = Array.from({length:100},(_,i)=>['Passenger'+i,'USD',i+',00']);
  const table = [header.join('|'),'---|---|---',...rows.map(row=>row.join('|'))].join('\n');
  const rest = Array.from({length:15},(_,i)=>'Next '+i);
  const [compact,...following] = await telegramReplies(table,...rest);
  expect(following).toEqual(rest);
  expect(compact.length).toBeLessThanOrEqual(4096);
  expect(compact).not.toMatch(/\||---/);
  // Allow different compact separators while checking every value and its column order.
  expect(compact.split('\n').map(line=>line.match(/[\w,]+/g))).toEqual([header,...rows]);
});

test('table formatting cannot bypass input limits or alter jobs and questions',async()=>{
  const table:Part = {kind:'text',text:'A|B\n---|---\n**1**|2'};
  const job = {scope:{account:origin.account,forum:origin.forum},job:'digest',revision:2,occurrence:1234,epoch:7};
  for (const [source,slot] of [[job,'part'],[origin,'question']] as const) {
    const {io,calls} = fixture();
    expect((await deliver(source,[table],io,slot)).status).toBe('ok');
    expect(calls).toMatchObject([{part:table}]);
  }
  const {io,calls} = fixture();
  expect((await deliver(origin,[{kind:'text',text:table.text.padEnd(4097,'x')}],io)).status).toBe('denied');
  expect((await deliver(origin,Array(17).fill(table),io)).status).toBe('denied');
  expect(calls).toHaveLength(0);
});

test('pause after enqueue, deleted source, stale epoch and closed topic stop output', async () => {
  for (const change of [{membershipPaused:true},{ownerPaused:true},{epoch:8},{verified:false},{pair:['456','999']}]) {
    const {io,grant,calls} = fixture();
    io.claim = async()=>{Object.assign(grant,change);return 'claimed';};
    expect((await deliver(origin,[text],io)).status).toBe('denied');
    expect(calls).toHaveLength(0);
  }
  for (const change of [{open:false},{current:false},{epoch:9}]) {
    const {io,route,calls} = fixture();
    Object.assign(route,change);
    expect((await deliver(origin,[text],io)).status).toBe('denied');
    expect(calls).toHaveLength(0);
  }
});

test('destination substitution and hidden transport fields never reach Telegram', async () => {
  for (const change of [{topic:'general'},{topic:'78'},{account:'other'},{forum:'123'}]) {
    const {io,route,calls} = fixture();
    Object.assign(route,change);
    await deliver(origin,[text],io);
    expect(calls).toHaveLength(0);
  }
  for (const extra of [{entities:[{type:'bold',offset:0,length:1}]},{to:'123'},{replyTo:'9'},{threadId:44},{mediaUrl:'file:///private'}]) {
    const {io,calls} = fixture();
    await deliver(origin,[text,{...text,...extra}],io);
    expect(calls).toHaveLength(0);
  }
});

test('reply and reaction follow immutable topic id, silence produces no double answer', async () => {
  for (const part of [text,{kind:'reaction' as const,emoji:'👍'}]) {
    const {io,calls,route} = fixture();
    Object.assign(route,{name:'новое название'});
    await deliver(origin,[],io);
    expect(calls).toHaveLength(0);
    expect(await deliver(origin,[part],io)).toEqual({status:'ok',data:{sent:1}});
    await deliver(origin,[part],io);
    expect(calls).toEqual([{target:{account:'fixture',forum:'-1001234567',topic:'34',message:'101'},part}]);
  }
});

test('partial output is durable, unknown submission stops the next part and replay', async () => {
  const {io,calls,receipts} = fixture();
  io.send = async(_,part)=>{calls.push(part);if(calls.length===2) throw Error('timeout');return 'sent';};
  for (let i=0;i<2;i++) expect(await deliver(origin,[text,{kind:'voice',ref:'v1'},text],io))
    .toEqual({status:'unknown',data:{}});
  expect(calls).toHaveLength(2);
  expect(receipts.get(0)?.data).toEqual({sent:1});
  expect(receipts.get(1)?.status).toBe('unknown');
});

test('jobs resolve stored topic and recheck after each part',async()=>{
  const {io,calls,grant,route} = fixture();
  const job = {scope:{account:origin.account,forum:origin.forum},job:'digest',revision:2,occurrence:1234,epoch:7};
  route.topic='general';
  io.send = async target=>{calls.push(target);grant.ownerPaused=true;return 'sent';};
  expect((await deliver(job,[text,text],io)).status).toBe('denied');
  expect(calls).toEqual([{...job.scope,topic:'general'}]);
});

test('native final and queued output use only the trusted delivery lane',async()=>{
  const {io,calls} = fixture();
  const sessionKey='agent:hestia:telegram:group:-1001234567:topic:34';
  const input={sessionKey,accountId:'fixture',to:origin.forum,threadId:34,payload:{text:'Привет'}};
  const guard=nativeOutbound(async()=>({origin,sessionKey}),io);
  for (const stage of ['reply','message'] as const) {
    for (const change of [{threadId:35},{to:'123'},{sessionKey:'agent:zeus:main'},
        {payload:{text:'NO_REPLY'}},{payload:{text:'hello',mediaUrl:'file:///private'}}]) {
      expect(await guard(stage,{...input,...change})).toBe(false);
    }
    expect(calls).toHaveLength(stage==='reply'?0:1);
    expect(await guard(stage,input)).toBe(false);
  }
  expect(calls).toHaveLength(1);
});

test('conflicting native metadata and ambiguous sources do not authorize a send',async()=>{
  const {io,calls}=fixture();
  const sessionKey='agent:hestia:telegram:group:-1001234567:topic:34';
  const guard=nativeOutbound(async()=>({origin,sessionKey}),io);
  for (const context of [{sessionKey:'agent:zeus:main'},{accountId:'other'},{conversationId:'123'}]) {
    await guard('reply',{sessionKey,accountId:'fixture',to:origin.forum,payload:{text:'Привет'},context});
    expect(calls).toHaveLength(0);
  }
  const ambiguous={...origin,scope:{account:origin.account,forum:origin.forum},job:'job',occurrence:4,revision:1};
  await deliver(ambiguous,[text],io);
  expect(calls).toHaveLength(0);
});

test('access lost after a claim releases a definite refusal instead of stranding the claim',async()=>{
  const {io,grant,receipts,calls}=fixture();
  io.claim=async()=>{grant.ownerPaused=true;return 'claimed';};
  expect((await deliver(origin,[text],io)).status).toBe('denied');
  expect(receipts.get(0)?.status).toBe('denied');
  expect(calls).toHaveLength(0);
});
