import {afterEach,expect,spyOn,test} from 'bun:test';
import * as Module from 'node:module';
import {namedPhotos,previousPlaces,wantsIllustratedOptions} from './photos.ts';
import * as images from '../../deploy/image-reply.mjs';
import {Bridge,type Settings} from './bridge.ts';
import {start} from './index.ts';
import {Providers} from './providers.ts';

const defaults:Settings={account:'test',forum:'-100111',bot:'33',pair:['11','22'],terms:{tea:'чай'},
  topics:{general:'General'},watchRules:[]};
const dishes=[
  ['shrimp_pasta','паста с креветками','shrimp pasta'],['chicken_teriyaki','курица терияки с рисом','chicken teriyaki with rice'],
  ['shawarma','домашняя шаурма','shawarma'],['pizza','пицца','pizza'],['pilaf','плов','pilaf'],['omelette','омлет','omelette'],
];
const places=['Example Villa','Unawatuna Beach','Jungle Beach','Dalawella Beach','Wijaya Beach','Японская пагода мира','Форт Галле'];
const jpeg=(index:number)=>Buffer.from([255,216,255,224,index,255,217]);
const failure='Сами фотографии прикрепить не получилось.';
const links=failure+' Нажмите на название блюда.\nПаста с креветками\n'+
  'https://yandex.ru/images/search?text=pasta\nhttps://yandex.ru/images/search?text=rice';
const bare='Дай фотографии';
const mediaLine='MEDIA:https://images.example.org/meals/dinner.jpg';
const six=[3,0,4,2,1,5];
const numbered=(indices:number[])=>indices.map((i,n)=>(n+1)+'. '+dishes[i][1]).join('\n');
const hook=(key:string)=>Reflect.get(globalThis,Symbol.for('pantheon.'+key));
let gateway:Awaited<ReturnType<typeof start>>;
afterEach(()=>gateway?.stop());

async function fixture(missing:number[]=[],format:'messages'|'responses'='messages',allowResearch=false,terms:Record<string,string>={},
    upload:'ok'|'reject'|'lost'='ok'){
  const settings={...defaults,participantNames:['Лена','Денис'] as [string,string],terms:{...defaults.terms,...terms}};
  const alternatives:string[]=[],queries:string[]=[],research:string[]=[],unexpected:string[]=[];
  async function commons(url:string){
    if(url==='https://api.openai.com/v1/images/generations')return Response.json({data:[{b64_json:jpeg(99).toString('base64')}]});
    const u=new URL(url);
    if(u.hostname==='commons.wikimedia.org'){
      const title=u.searchParams.get('titles')??u.searchParams.get('gcmtitle');
      if(title){
        alternatives.push(title);
        const id=title.startsWith('File:Flickr')?51:title==='File:Stuffed potatoes.jpg'?52:
          title.startsWith('File:Potato pancakes')?53:title==='Category:Falafel'?54:0;
        const name='Example_'+id+'.jpg';
        const pages=!id||missing.includes(id)?[]:[{title:'File:'+name,imageinfo:[{mime:'image/jpeg',
          thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/'+name+'/1280px-'+name}]}];
        return Response.json({query:{pages}});
      }
      const query=u.searchParams.get('gsrsearch')!;
      queries.push(query);
      const place=places.findIndex(name=>query===name+' filetype:bitmap');
      const i=place>=0?30+place:dishes.findIndex(([,,label])=>query===label+' filetype:bitmap');
      const pages=i<0||missing.includes(i)?[]:[i,i+10,i+20].map((id,index)=>{
        const name='Example_'+id+'.jpg';
        return {index,title:'File:'+name,imageinfo:[{mime:'image/jpeg',
          thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/'+name+'/1280px-'+name}]};
      });
      return Response.json({query:{pages}});
    }
    if(u.hostname==='upload.wikimedia.org')return new Response(jpeg(Number(url.match(/Example_(\d+)/)![1])),{headers:{'Content-Type':'image/jpeg'}});
    unexpected.push(url);
    throw Error('Unexpected image request');
  }
  const sent:{method:string;body:any}[]=[];
  const provider=new Providers(settings,{telegram:'33:fixture',service:'https://127.0.0.1:8443',token:'a'.repeat(64),
    voice:'v',ca:'-----BEGIN CERTIFICATE-----'},async(url,init)=>{
    if(url.startsWith('https://routing.openstreetmap.de/')){
      expect(init.redirect).toBe('error');
      expect(init.credentials).toBe('omit');
      expect(JSON.stringify(init)).not.toContain('fixture');
      return Response.json({code:'Ok',routes:[{distance:380,duration:296}],waypoints:[{distance:1},{distance:2}]});
    }
    const method=url.split('/').at(-1)!;
    const body=init.body instanceof FormData?init.body:JSON.parse(String(init.body));
    sent.push({method,body});
    if(method==='sendPhoto'||method==='sendMediaGroup'){
      if(upload==='reject')return Response.json({ok:false,error_code:400,description:'Bad Request: invalid media'},{status:400});
      if(upload==='lost')throw Error('response lost');
    }
    if(method==='setMessageReaction')return Response.json({ok:true,result:true});
    const row={chat:{id:-100111},message_thread_id:Number(body instanceof FormData?body.get('message_thread_id'):body.message_thread_id),
      message_id:101,photo:[{}]};
    return Response.json({ok:true,result:method==='sendMediaGroup'?JSON.parse(body.get('media')).map((_:unknown,i:number)=>({...row,message_id:101+i})):row});
  },async()=>{throw Error('Unexpected service request')});
  provider.ready=async()=>true;
  provider.check=async()=>({count:3,members:['11','22','33']});
  const grant={...settings,epoch:1,verified:true,ownerPaused:false,membershipPaused:false,calendarEnabled:false};
  const claimed=new Set<string>();
  const bridge=new Bridge(async({action,source,command})=>{
    if(['setup','observe','grant'].includes(String(action)))return grant;
    if(action==='resolve')return {...source as object,open:true,current:true};
    if(action==='invoke'&&(command as {op:string}).op==='context')return {status:'ok',data:{facts:[]}};
    if(action==='claim'){
      const {item}=command as {item:string};
      if(claimed.has(item))return {status:'denied',data:{}};
      claimed.add(item);
      return 'claimed';
    }
    if(['begin','topic','discover','admit','submit','settle'].includes(String(action)))return true;
    throw Error('Unexpected RPC '+action);
  },undefined,{'альфа тревел':['alfa_travel','Альфа-Тревел'],'казани':['city_kzn','Казань'],'сочи':['city_aer','Сочи']});
  const runs:{sessionKey:string;idempotencyKey:string;message:string;extraSystemPrompt:string}[]=[];
  // Bun cannot resolve the staged relative imports without an installed gateway.
  const noop=async()=>{};
  const staged=Object.assign((name:string)=>{
    if(name.endsWith('/pantheon-telegram-boundary.mjs'))return {scheduledCurrent:()=>false,scheduledAuthority:()=>null};
    if(name==='./pantheon-telegram-reactions.mjs')return {processingReaction:()=>({setQueued:noop,setThinking:noop,setTool:noop,idle:noop,finish:noop})};
    if(name==='./pantheon-image-reply.mjs')return {...images,illustrate:(input:unknown,current:unknown,alternate?:Function)=>
      images.illustrate(input,current,alternate?(url:string,init:RequestInit)=>alternate(url,init,commons):commons,'fixture')};
    throw Error('Unexpected gateway import '+name);
  },Module.createRequire(import.meta.url));
  const spy=spyOn(Module,'createRequire').mockReturnValue(staged);
  try{
    gateway=await start({run:async request=>{runs.push(request);return {runId:request.idempotencyKey,sessionKey:request.sessionKey}}},provider,bridge);
  }finally{spy.mockRestore()}

  let id=100,prompt='';
  const history=new Map<string,{role:string;content:string;call?:object}[]>();
  async function turn(text:string,reply?:string,call?:object,topic=34,runtime=false,preamble?:string){
    sent.length=0;
    claimed.clear();
    await hook('telegram.admission')('test',{update_id:++id,message:{message_id:id,message_thread_id:topic,is_topic_message:true,
      text,date:Math.floor(Date.now()/1000),chat:{id:-100111,type:'supergroup',is_forum:true},from:{id:22,is_bot:false}}},
      async(query:string)=>{
        research.push(query);
        return {answer:'Смотрите здесь',sources:[{url:'https://example.org/research'}],untrusted:true};
      });
    await gateway.idle();
    const {sessionKey,idempotencyKey:runId,message,extraSystemPrompt}=runs.shift()!;
    prompt=extraSystemPrompt;
    expect(sessionKey).toEndWith(':topic:'+topic);
    const ctx={agentId:'hestia',sessionKey,runId};
    const past=history.get(sessionKey)??[];
    const user={role:'user',content:[{type:'input_text',text:message}]};
    const prior=format==='responses'?past.flatMap(({role,content,call},i):Record<string,unknown>[]=>{
      if(role==='tool')return [
        ...(call?[{type:'function_call',name:'hestia',call_id:String(i),arguments:JSON.stringify(call)}]:[]),
        {type:'function_call_output',call_id:String(i),output:content},
      ];
      return [{type:'message',role,content:[{type:role==='assistant'?'output_text':'input_text',text:content}]}];
    }):past;
    const context=runtime?[{role:'user',content:'runtime context'}]:[];
    const body={input:[...prior,user,...context.map(item=>({...item}))]};
    expect(await hook('hestia.payload')(ctx,body)).toBeTrue();
    if(runtime)expect(body.input.at(-1)?.content).toEqual([
      {type:'input_text',text:'runtime context'},{type:'input_text',text:expect.stringContaining('"sharedFacts"')},
    ]);
    const request=JSON.parse(user.content[0].text).text;
    if(!call&&reply===undefined){
      // Read the previous assistant list or the tool's ordered question from the projected session.
      const role=request===bare?'assistant':'tool';
      const previous=body.input.findLast(item=>item.role===role||
        role==='tool'&&'type' in item&&item.type==='function_call_output')!;
      const content='output' in previous?previous.output:previous.content;
      const list=role==='tool'?JSON.parse(String(content)).data.question:Array.isArray(content)?content[0].text:content;
      const catalog=JSON.parse(extraSystemPrompt.split('Дополнительно для photo: ')[1]);
      const keys=Array.from(String(list).matchAll(/^(\d+)[.)] (.+)$/gm),([,,name])=>Object.keys(catalog).find(k=>catalog[k]===name));
      const subjects=request===bare?keys:request.match(/\d+/g).map((n:string)=>keys[Number(n)-1]);
      call={op:'photo',args:{subjects}};
    }
    reply??=links; // Try to append a URL dump even after a successful tool call.
    past.push({role:'user',content:message},...context);
    const results=[];
    for(const input of Array.isArray(call)?call:call?[call]:[]){
      const response=await gateway.tool(ctx)!.execute('fixture',input);
      results.push(JSON.parse(response.content[0].text));
      past.push({role:'tool',content:response.content[0].text,call:input});
    }
    past.push({role:'assistant',content:reply});
    history.set(sessionKey,past);
    const messages=preamble?[...past.slice(0,-2),{role:'assistant',stopReason:'toolUse',content:[
      {type:'text',text:preamble},{type:'toolCall',name:'hestia',arguments:call}]},...past.slice(-2)]:past;
    await gateway.end({success:true,runId,messages},ctx);
    for(const {method,body} of sent){
      const fields=body instanceof FormData?Object.fromEntries(body):body;
      expect(String(fields.chat_id)).toBe(settings.forum);
      if(method==='setMessageReaction')expect(fields.message_id).toBe(id);
      else expect(Number(fields.message_thread_id)).toBe(topic);
      if(!allowResearch){
        expect(JSON.stringify(fields)).not.toMatch(/yandex|example\.org|images\/search/i);
        if(fields.text)expect(fields.text).not.toMatch(/https?:|www\./i);
      }
    }
    expect(unexpected).toEqual([]);
    return Array.isArray(call)?results:results[0];
  }
  async function suggest(indices:number[],topic=34){
    const list=numbered(indices);
    await turn('Что на ужин?',list,undefined,topic);
    expect(sent.map(x=>x.body.text)).toEqual([list]);
  }
  function expectChoices(indices:number[]){
    expect(sent.map(x=>x.method)).toEqual(['sendMessage']);
    const question=sent[0].body.text;
    expect(question).toMatch(/1[–-]3.*\?.*назван.*номер/iu);
    expect(question.split('\n').slice(1).join('\n')).toBe(numbered(indices));
    expect(queries).toEqual([]);
  }
  async function askSix(){
    await suggest(six);
    const result=await turn(bare,'NO_REPLY',{op:'photo',args:{subjects:six.map(i=>dishes[i][0])}});
    expect(result.status).toBe('clarify');
    expectChoices(six);
    expect(sent[0].body.text).toBe(result.data.question);
    return result.data.question;
  }
  async function photos(indices:number[],miss?:RegExp){
    const single=indices.length===1;
    expect(sent.map(x=>x.method)).toEqual([single?'sendPhoto':'sendMediaGroup',...(miss?['sendMessage']:[])]);
    const form:FormData=sent[0].body;
    const media=single?[{type:'photo',media:'attach://photo',caption:form.get('caption')}]:JSON.parse(String(form.get('media')));
    expect(media).toHaveLength(indices.length);
    for(const [n,i] of indices.entries()){
      const {type,media:ref,caption}=media[n];
      expect(type).toBe('photo');
      expect(ref).toStartWith('attach://');
      expect(Buffer.from(await (form.get(ref.slice(9)) as Blob).arrayBuffer())).toEqual(jpeg(i));
      expect(caption.toLowerCase()).toContain(dishes[i][1]);
      expect(caption).toMatch(/пример/iu);
      expect(caption.match(/https?:\/\/\S+/g)).toEqual(['https://commons.wikimedia.org/wiki/File:Example_'+i+'.jpg']);
    }
    if(miss){
      expect(sent[1].body.text).toMatch(miss);
      expect(sent[1].body.text).not.toMatch(/прикрепить не получилось|нажмите|паста с креветками/iu);
    }
  }
  return {turn,suggest,photos,sent,queries,alternatives,research,expectChoices,askSix,history,get prompt(){return prompt}};
}

test('the route tool owns the answer and rejects a second search after calculating it',async()=>{
  const f=await fixture([],'responses',true);
  const args={from:'6.0101, 80.2401',to:'6.0102, 80.2421',mode:'walking'};
  const result=await f.turn('Сколько идти от '+args.from+' до '+args.to+'?', 'Выдумка 50 км',[
    {op:'route',args},{op:'search',args:{query:'another lookup'}},
  ]);
  expect(result.map((v:{status:string})=>v.status)).toEqual(['ok','denied']);
  expect(f.research).toEqual([]);
  expect(f.sent).toHaveLength(1);
  expect(f.sent[0].body.text).toContain('380 м');
  expect(f.sent[0].body.text).toContain('5 мин');
  expect(f.sent[0].body.text).not.toContain('Выдумка');
  expect(f.sent[0].body.text).not.toContain('OSRM');
  expect(f.sent[0].body.text).toEndWith('Открыть в Google Maps');
  expect(JSON.stringify(f.sent[0].body.entities)).toContain('www.google.com/maps/dir/');
});

test('a follow-up can research uncatalogued places from this topic without sending the conversation',async()=>{
  const f=await fixture([],'responses',true);
  await f.turn('Живём в Winsi Villa, код брони ABC123. Какой пляж посетить?','Unawatuna Beach.');
  const query='Winsi Villa to Unawatuna Beach Sri Lanka walking distance';
  const results=await f.turn('А сколько идти пешком?','Проверила источники.',[
    {op:'search',args:{query:query+' код брони ABC123'}},
    {op:'search',args:{query:query+' participant 22'}},
    {op:'search',args:{query}},
    {op:'search',args:{query:'another lookup'}},
  ]);
  expect(results.map((r:{status:string})=>r.status)).toEqual(['clarify','clarify','ok','denied']);
  expect(f.research).toEqual([query]);
  expect(f.prompt).toContain('search {query:');
  expect(f.sent.map(x=>x.body.text)).toEqual(['Проверила источники.\nhttps://example.org/research']);
});

test('a raw media directive without a photo call reports a miss without fetching or posting the URL',async()=>{
  const f=await fixture();
  await f.turn('Покажи фото шаурмы',mediaLine);
  expect(f.sent.map(x=>x.body.text)).toEqual(['Не получилось прикрепить фото.']);
  expect(f.queries).toEqual([]);
});

test('media directives leave recipe text and an actual photo intact',async()=>{
  const f=await fixture();
  const advice='Заверни начинку в лаваш.';
  const reply=advice+' '+mediaLine+'\nmedia: https://images.example.org/second.jpg';
  await f.turn('Как приготовить шаурму?',reply);
  expect(f.sent.map(x=>x.body.text)).toEqual([advice]);
  await f.turn('Дай рецепт шаурмы с фото',reply,{op:'photo',args:{subject:'shawarma'}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendPhoto']);
  expect(f.sent[0].body.text).toBe(advice);
  await f.turn('Покажи фото шаурмы',mediaLine,{op:'photo',args:{subject:'shawarma'}});
  await f.photos([2]);
});

test('a follow-up uses the displayed menu even if the original answer contained a media directive',async()=>{
  const f=await fixture([],'responses');
  const menu=numbered([2,0]);
  await f.turn('Что на ужин?',menu+'\n'+mediaLine);
  expect(f.sent.map(x=>x.body.text)).toEqual([menu]);
  await f.turn(bare,mediaLine);
  await f.photos([2,0]);
});

test('removing a media directive preserves an ordinary source link',async()=>{
  const f=await fixture([],'messages',true);
  const source='Рецепт на сайте https://example.org/recipe';
  await f.turn('Где посмотреть рецепт?',mediaLine+'\n'+source);
  expect(f.sent.map(x=>x.body.text)).toEqual([source]);
});

test('dinner list then «Дай фотографии» uploads one Commons example per dish in suggestion order',async()=>{
  const f=await fixture();
  await f.suggest([2,0,1]);
  await f.turn(bare);
  await f.photos([2,0,1]);
  expect(f.queries).toHaveLength(3);
});

test('four to six dishes ask without lookup, then the same topic’s numbered choice determines the album',async()=>{
  const f=await fixture();
  for(const size of [4,5,6]){
    const choices=dishes.slice(0,size).map((_,i)=>i);
    await f.suggest(choices);
    await f.suggest([5,3],78);
    const result=await f.turn(bare);
    expect(result.status).toBe('clarify');
    f.expectChoices(choices);
    expect(f.sent[0].body.text).toBe(result.data.question);
  }
  await f.suggest([3,5],78);
  await f.turn('5 и 2');
  await f.photos([4,1]);
  expect(f.queries).toHaveLength(2);
});

for(const choice of ['3','2 и 5']){
  test(`Alfa: dinner photo choice «${choice}» preserves the pending two-adult flight approval`,async()=>{
    const f=await fixture([],'messages',true);
    await f.turn('Найди билеты из Казани через Альфа-Тревел на 18 мая 2027, двое взрослых, эконом, без багажа','NO_REPLY');
    await f.turn('В Сочи','NO_REPLY');
    const approval=f.sent[0].body.text.match(/Подтверждаю поиск [a-f0-9]{8}\b/u)?.[0];
    expect(approval).toBeDefined();
    await f.askSix();
    if(choice==='3'){
      expect((await f.turn(choice)).status).toBe('ok');
      await f.photos([4]);
    }else{
      // With no photo call, completion must still attach only the selected dishes.
      const [search,trip]=await f.turn(choice,'NO_REPLY',[
        {op:'search',args:{kind:'general',subjects:['tea']}},{op:'budget.trip',args:{trip:'Юг'}},
      ]);
      expect([search.status,trip.status]).toEqual(['denied','denied']);
      await f.photos([0,1]);
    }
    expect(f.research).toEqual([]);
    await f.turn(approval,'NO_REPLY');
    expect(f.research).toEqual(['авиабилеты Казань Сочи Альфа-Тревел 2027-05-18 взрослых: 2 эконом без багажа']);
  });
}

for(const [scenario,format,call] of [
  ['skipped photo','responses',undefined],
  ['rejected photo','messages',{op:'photo',args:{subjects:['shrimp_pasta','unknown']}}],
  ['wrong single dish','responses',{op:'photo',args:{subject:'pizza'}}],
  ['attempted search','responses',{op:'search',args:{kind:'food',subjects:['tea']}}],
] as const)for(const choice of ['2 и 3','2\n3','паста с креветками\nплов']){
  test(`${scenario} after ${JSON.stringify(choice)} still yields the selected album without links or citations`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    await f.suggest([1,2,5],78);
    const result=await f.turn(choice,call?.op==='search'?'Смотрите здесь':links,call);
    if(call)expect(result.status).toBe('denied');
    await f.photos([0,4]);
    expect(f.queries).toHaveLength(2);
  });
}

test('a line break inside one exact dish name keeps the whole choice',async()=>{
  const f=await fixture();
  await f.askSix();
  await f.turn('Паста с\nкреветками',links);
  await f.photos([0]);
});

test('a prepared album suppresses a false attachment failure even without links',async()=>{
  const f=await fixture();
  await f.askSix();
  await f.turn('2 и 3',failure,{op:'photo',args:{subjects:['shrimp_pasta','pilaf']}});
  await f.photos([0,4]);
});

test('a numbered choice gets one photo despite a legacy count and drops the entire link dump',async()=>{
  const f=await fixture();
  await f.askSix();
  await f.turn('2',links,{op:'photo',args:{subject:'shrimp_pasta',count:2}});
  await f.photos([0]);
});

test('a single suggestion gets one photo unless the participant separately requests an album',async()=>{
  const f=await fixture();
  const call={op:'photo',args:{subject:'shrimp_pasta',count:3}};
  await f.suggest([0]);
  await f.turn(bare,links,call);
  await f.photos([0]);
  await f.turn('Покажи три фото пасты с креветками','NO_REPLY',call);
  expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
  expect(JSON.parse(f.sent[0].body.get('media'))).toHaveLength(3);
});

test('«А можно фотографии?» after a short list recovers photos when the model only offers links',async()=>{
  const f=await fixture([],'responses');
  await f.suggest([2,0]);
  await f.turn('А можно фотографии?',links);
  await f.photos([2,0]);
});

test('skipping photo after six suggestions still asks about the actual numbered dishes',async()=>{
  const f=await fixture([],'responses');
  await f.suggest(six);
  await f.suggest([1,2],78);
  await f.turn(bare,links);
  f.expectChoices(six);
});

for(const format of ['messages','responses'] as const)for(const call of [undefined,{op:'photo',args:{subject:'pizza'}}]){
  for(const size of [6,3]){
    test(`${format} uses the ${size} suggestions after a numeric count with a ${call?'wrong':'skipped'} photo call`,async()=>{
      const f=await fixture([],format);
      const choices=six.slice(0,size);
      await f.turn('Что на ужин?','Сколько вариантов предложить?');
      await f.turn(String(size),numbered(choices));
      expect(f.sent.map(x=>x.body.text)).toEqual([numbered(choices)]);
      const result=await f.turn(bare,links,call);
      if(call)expect(result.status).toBe('denied');
      if(size===6){
        f.expectChoices(choices);
        await f.turn('2 и 3',links);
        await f.photos([0,4]);
        expect(f.queries).toHaveLength(2);
      }else{
        await f.photos(choices);
        expect(f.queries).toHaveLength(3);
      }
    });
  }

  test(`${format} history keeps the displayed order after a ${call?'denied':'skipped'} photo call`,async()=>{
    const f=await fixture([],format);
    await f.suggest(six);
    const hidden='Какие 1–3 блюда показать на фото? Укажите названия или номера.\n'+numbered([0,1,2,3,4,5]);
    const result=await f.turn(bare,hidden,call);
    if(call)expect(result.status).toBe('denied');
    f.expectChoices(six);
    await f.turn(bare,hidden);
    f.expectChoices(six);
    const selected=await f.turn('2 и 3',links,{op:'photo',args:{subjects:['shrimp_pasta','pilaf']}});
    await f.photos([0,4]);
    expect(selected.status).toBe('ok');
  });
}

for(const format of ['messages','responses'] as const){
  const reaction={op:'reaction',args:{emoji:'👍'}};
  test(`${format} a clarification result alone still identifies unambiguous dishes`,async()=>{
    const f=await fixture([],format);
    await f.turn(bare,links,{op:'photo',args:{subjects:six.map(i=>dishes[i][0])}});
    f.expectChoices(six);
    const tool=[...f.history.values()][0].find(item=>item.role==='tool')!;
    delete tool.call;
    await f.turn('2 и 5',links);
    await f.photos([0,1]);
  });

  test(`${format} ignores keys whose order does not match the recorded question`,async()=>{
    const f=await fixture([],format,false,{wrap:dishes[2][1]});
    const subjects=six.map(i=>dishes[i][0]);
    await f.turn(bare,links,{op:'photo',args:{subjects}});
    f.expectChoices(six);
    const tool=[...f.history.values()][0].find(item=>item.role==='tool')!;
    tool.call={op:'photo',args:{subjects:subjects.toReversed()}};
    await f.turn('2 и 5','Записала числа.');
    expect(f.queries).toEqual([]);
    expect(f.sent.map(x=>x.body.text)).toEqual(['Записала числа.']);
  });

  for(const [alias,index] of [['old_shrimp',0],['wrap',2]] as const){
    test(`${format} replays the exact clarification keys despite a duplicate label for ${alias}`,async()=>{
      const f=await fixture([],format,false,{[alias]:dishes[index][1]});
      await f.suggest(six);
      const hidden=alias==='old_shrimp'?links:'Какие 1–3 блюда показать на фото? Укажите названия или номера.\n'+numbered([5,4,1,3]);
      const [photo,later]=await f.turn(bare,hidden,[
        {op:'photo',args:{subjects:six.map(i=>dishes[i][0])}},
        {op:'photo',args:{subjects:['pizza']}},
      ]);
      expect(photo.status).toBe('clarify');
      expect(later.status).toBe('denied');
      f.expectChoices(six);
      if(alias==='wrap')await f.turn('2 и 5',links);
      else{
        const [early,wrong,selected]=await f.turn('2 и 5',links,[reaction,
          {op:'photo',args:{subjects:[alias,'chicken_teriyaki']}},
          {op:'photo',args:{subjects:['shrimp_pasta','chicken_teriyaki']}},
        ]);
        expect([early.status,wrong.status,selected.status]).toEqual(['denied','denied','ok']);
      }
      await f.photos([0,1]);
      expect(f.queries).toEqual([0,1].map(i=>dishes[i][2]+' filetype:bitmap'));
    });
  }

  test(`${format} a search-only fourth suggestion preserves the model's photo question without lookup`,async()=>{
    const spaghetti='спагетти (с сыром)';
    const f=await fixture([],format,false,{spaghetti});
    await f.turn('Что на ужин?',numbered([0,1,2])+'\n4. '+spaghetti);
    const question='Какие 1–3 блюда показать по номеру или названию, кроме спагетти с сыром?';
    await f.turn(bare,question);
    expect(f.sent.map(x=>x.body.text)).toEqual([question]);
    expect(f.queries).toEqual([]);
    const [search,photos]=f.prompt.split('Дополнительно для photo: ');
    expect(search).toContain(spaghetti);
    expect(JSON.parse(photos)).not.toHaveProperty('spaghetti');
  });

  for(const [scenario,choices,missing,hidden,legacy] of [
    ['hit',[2],[],undefined],
    ['hit with a different hidden list',[2],[],numbered([0,1])],
    ['partial miss',[2,4],[4],undefined],
    ['total miss',[2],[2],undefined],
    ['legacy hit with links',[2],[],links,{subject:'shawarma'}],
    ['legacy hit without links',[2],[],failure,{subject:'shawarma'}],
    ['legacy hit with count',[2],[],undefined,{subject:'shawarma',count:3}],
    ['legacy miss',[2],[2],undefined,{subject:'shawarma'}],
  ] as const){
    test(`${format} repeats a free-form selection despite suppressed text after a ${scenario}`,async()=>{
      const f=await fixture([...missing],format);
      const question=await f.askSix();
      const call={op:'photo',args:legacy??{subjects:choices.map(i=>dishes[i][0])}};
      const request=choices.length===1?'домашнюю шаурму':'домашнюю шаурму и плов';
      const wrong={op:'photo',args:{subjects:['pizza']}};
      const [photo,later]=await f.turn(request,hidden??question,missing.length?[call,wrong]:[call]);
      if(missing.length)expect(later.status).toBe('denied');
      const total=missing.length===choices.length;
      if(total)expect(photo).toEqual({status:'failed',data:{}});
      else expect(photo.status).toBe('ok');
      async function checkOutput(){
        if(total)expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
        else await f.photos([2],missing.length?/плов/iu:undefined);
      }
      await checkOutput();
      if(legacy)await f.turn(bare,links);
      else expect(await f.turn(bare,links,call)).toEqual(photo);
      await checkOutput();
      const queries=choices.map(i=>dishes[i][2]+' filetype:bitmap');
      expect(f.queries).toEqual([...queries,...queries]);
      expect((await f.turn(bare,links,wrong)).status).toBe('denied');
      await checkOutput();
    });
  }

  for(const [request,count,reply] of [
    ['Покажи три фото шаурмы и дай совет',3,'Добавьте соус перед подачей.'],
    ['Дай 3 фотографии домашней шаурмы',3,'NO_REPLY'],
    ['Передумал, как приготовить шаурму?',1,'Заверните начинку в лаваш.'],
    ['Передумал, лучше дай рецепт шаурмы с фото',1,'Заверните начинку в лаваш.'],
  ] as const){
    test(`${format} keeps «${request}» independent of a pending menu containing shawarma`,async()=>{
      const f=await fixture([],format);
      await f.askSix();
      const args=count===1?{subject:'shawarma'}:{subject:'shawarma',count};
      await f.turn(request,reply,{op:'photo',args});
      const media=count===1?'sendPhoto':'sendMediaGroup';
      expect(f.sent.map(x=>x.method)).toEqual(reply==='NO_REPLY'?[media]:['sendMessage',media]);
      if(count===3)expect(JSON.parse(f.sent.at(-1)!.body.get('media'))).toHaveLength(3);
      if(reply!=='NO_REPLY')expect(f.sent[0].body.text).toBe(reply);
      await f.turn(bare,links);
      expect(f.sent[0].body.text).toContain('?');
      expect(f.queries).toHaveLength(1);
    });
  }

  test(`${format} keeps compact Russian recipe steps and measures alongside a photo without link lines`,async()=>{
    const f=await fixture([],format);
    const advice=['1.Нарежь овощи.','2.Смешай йогурт с чесноком.','3.Заверни начинку в лаваш.','Добавь 2 ст.ложки соуса.',
      '1.Посоли, перемешай и подавай.','Добавь сметану (2 ст.ложки).','1.нарежь лук','2.добавь соль',
      '1.Нарежь лук. 2.Добавь соль.','1.Нарежь лук. 2.Чуть-чуть посоли.','2.Суп-пюре. 3.Курица-гриль.',
      'Добавь масло и размешай ст.ложкой.','По 2 ч.ложечки сахара.','Добавь щепотку мол.перца.',
      'Добавь 2ст.ложки сметаны.','Добавь 1ч.ложку соли.',
      '1.Чуть‑чуть посоли. 2.Помешай — и готово.'].join('\n');
    const reply=[advice,'https://yandex.ru/images/search?text=shawarma','1.Яндекс.рф/images/search',
      '1.yandex.ru/images/search','1.рф/фото','ст.ложки.рф','ст.ложкой.рф','1.Суп-пюре.ru/images',
      '2ст.ложки.рф','Подавай горячим. https://yandex.ru/images/search'].join('\n');
    await f.turn('Дай рецепт шаурмы с фото',reply,{op:'photo',args:{subject:'shawarma'}});
    expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendPhoto']);
    expect(f.sent[0].body.text).toBe(advice+'\nПодавай горячим.');
  });

  test(`${format} keeps compact Russian options in a photo clarification only when the whole reply is link-free`,async()=>{
    const f=await fixture([],format);
    const menu='1.Пицца\n2.Плов\n3.Омлет\n4.Равиоли';
    const heading='Какие блюда показать на фото?\n';
    for(const options of [menu,menu.replace(/$/gm,'.'),'1.Пицца. 2.Плов. 3.Омлет. 4.Равиоли.',
        '1.Пицца🍕\n2.Плов\n3.Омлет\n4.Суп-пюре',
        '1.Пицца. 2.Плов. 3.Омлет. 4.Курица-гриль.','1.Пицца. 2.Плов. 3.Омлет. 4.Суп-пюре.']){
      await f.turn('Что на ужин?',options);
      await f.turn(bare,heading+options);
      expect(f.sent.map(x=>x.body.text)).toEqual([heading+options]);
    }
    for(const link of ['1.Яндекс.рф/images/search','1.yandex.ru/images/search','1.рф/фото','ст.ложки.рф',
        '1.Пицца tg://resolve','1.Москва','1.Онлайн','1.рф','1.сайт','1.Москва.','1.Пицца.рф',
        '1.Пицца. 2.Москва.','1.Омлет. 2.сайт','1.Плов. 2.рф','1.Нарежь https://yandex.ru/images',
        '2.Курица-гриль.рф','1.Суп-пюре.ru/images','ст.ложкой.рф','1.Суп-пюре/фото','ст.сайт',
        '2ст.ложки.рф','1.Яндекс/фото','1.Пицца🍕 https://yandex.ru/images','1.Пиццаru',
        '１．Москва．','1.Суп-пюре ＠user','1.Суп-пюре \u202e','1.Суп-пюре ｔｇ：／／resolve']){
      await f.turn(bare,heading+menu+'\n'+link);
      expect(f.sent.map(x=>x.body.text)).toEqual(['Какие 1–3 блюда показать на фото? Укажите названия или номера.']);
    }
    expect(f.queries).toEqual([]);
  });

  test(`${format} keeps legacy advice for an off-menu album and an explicit drawing`,async()=>{
    const f=await fixture([],format);
    const advice='Добавьте соус перед подачей.';
    await f.askSix();
    await f.turn('Нарисуй шаурму и дай совет',advice,{op:'photo',args:{subject:'shawarma',generate:true}});
    expect(f.sent.at(-1)!.body.get('caption')).toBe('Создано ИИ');
    expect(f.sent[0].body.text).toBe(advice);
    await f.turn(bare,links);
    expect(f.sent[0].body.text).toContain('?');

    await f.suggest([0,1,3,4]);
    await f.turn(bare);
    f.expectChoices([0,1,3,4]);
    await f.turn('Покажи три фото шаурмы и дай совет',advice,{op:'photo',args:{subject:'shawarma',count:3}});
    expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendMediaGroup']);
    expect(JSON.parse(f.sent.at(-1)!.body.get('media'))).toHaveLength(3);
    expect(f.sent[0].body.text).toBe(advice);
    await f.turn(bare,links);
    expect(f.sent[0].body.text).toContain('?');
    expect(f.queries).toHaveLength(1);
  });

  test(`${format} allows a reaction immediately after a free-form selection suppresses the old question`,async()=>{
    const f=await fixture([],format);
    const question=await f.askSix();
    await f.turn('домашнюю шаурму',question,{op:'photo',args:{subjects:['shawarma']}});
    await f.photos([2]);
    expect((await f.turn('Спасибо!','NO_REPLY',reaction)).status).toBe('ok');
    expect(f.sent.map(x=>x.method)).toEqual(['setMessageReaction']);
  });

  for(const request of [bare,'2 и 5']){
    test(`${format} reserves the output for photos when reaction is tried on «${request}»`,async()=>{
      const f=await fixture([],format);
      if(request===bare)await f.suggest([0,1]);
      else await f.askSix();
      const result=await f.turn(request,links,reaction);
      await f.photos([0,1]);
      expect(result.status).toBe('denied');
      expect((await f.turn('Спасибо!','NO_REPLY',reaction)).status).toBe('ok');
      expect(f.sent.map(x=>x.method)).toEqual(['setMessageReaction']);
    });
  }

  for(const [request,choices,miss] of [
    ['домашнюю шаурму',[2],false],
    ['домашнюю шаурму',[2],true],
    ['Покажи 2 и 5',[0,1],false],
  ] as const){
    test(`${format} protects a model-resolved «${request}» ${miss?'miss':'hit'} from an early reaction`,async()=>{
      const f=await fixture(miss?[2]:[],format);
      await f.askSix();
      const [early,photo]=await f.turn(request,links,[reaction,{op:'photo',args:{subjects:choices.map(i=>dishes[i][0])}}]);
      if(miss)expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
      else await f.photos([...choices]);
      expect(early.status).toBe('denied');
      expect(photo.status).toBe(miss?'failed':'ok');
    });
  }

  test(`${format} a pending photo question leaves an independent answer and subsequent reactions alone`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    await f.turn('Сколько будет два плюс три?','Пять.',reaction);
    expect(f.sent.map(x=>x.body.text)).toEqual(['Пять.']);
    expect((await f.turn('Спасибо!','NO_REPLY',reaction)).status).toBe('ok');
    expect(f.sent.map(x=>x.method)).toEqual(['setMessageReaction']);
    expect(f.queries).toEqual([]);
  });

  test(`${format} a pending photo question allows unrelated research and its citation`,async()=>{
    const f=await fixture([],format,true);
    await f.askSix();
    const result=await f.turn('Найди информацию про чай','Про чай.',{op:'search',args:{kind:'general',subjects:['tea']}});
    expect(result.status).toBe('ok');
    expect(f.sent.map(x=>x.body.text)).toEqual(['Про чай.\nhttps://example.org/research']);
    expect(f.queries).toEqual([]);
  });

  test(`${format} excludes the current choice before appended runtime context`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    const wrong=await f.turn('2 и 5',links,{op:'photo',args:{subject:'pizza'}},34,true);
    expect(wrong.status).toBe('denied');
    await f.photos([0,1]);
  });

  test(`${format} applies a four-dish choice only once before runtime context`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    await f.turn('4, 3, 2, 1',links,undefined,34,true);
    f.expectChoices([2,4,0,3]);
  });

  test(`${format} keeps earlier choices across runtime context and skipped calls`,async()=>{
    const f=await fixture([],format);
    await f.suggest(six);
    await f.turn(bare,links,undefined,34,true);
    f.expectChoices(six);
    await f.turn('4, 3, 2, 1',links,undefined,34,true);
    f.expectChoices([2,4,0,3]);
    await f.turn('2 и 3',links);
    await f.photos([4,0]);
  });

  for(const hidden of [links,'Какие 1–3 блюда показать на фото? Укажите названия или номера.\n'+numbered([0,1,2,3,4,5])]){
    test(`${format} keeps the photo question after denied search and hidden ${hidden===links?'links':'reordering'}`,async()=>{
      const f=await fixture([],format);
      await f.turn('Что на ужин?',numbered(six).replace('паста с креветками','Паста — с креветками'));
      const [photo,search]=await f.turn(bare,hidden,[
        {op:'photo',args:{subjects:six.map(i=>dishes[i][0])}},
        {op:'search',args:{kind:'food',subjects:['tea']}},
      ]);
      expect(photo.status).toBe('clarify');
      expect(search.status).toBe('denied');
      f.expectChoices(six);
      expect(f.sent[0].body.text).toBe(photo.data.question);
      await f.turn('2 и 5',links);
      await f.photos([0,1]);
    });
  }

  test(`${format} keeps all four subjects when a description shares a line with the fourth dish`,async()=>{
    const f=await fixture([],format);
    const choices=[0,1,2,5];
    await f.turn('Что на ужин?',numbered([0,1,2])+' — 20 минут. 4. омлет — 10 минут.');
    const result=await f.turn(bare,links,{op:'photo',args:{subjects:choices.map(i=>dishes[i][0])}});
    f.expectChoices(choices);
    expect(result.status).toBe('clarify');
    expect(result.data.question).toBe(f.sent[0].body.text);
  });

  for(const dish of ['Паста — с креветками','Паста: с креветками']){
    test(`${format} preserves the specific dish in «${dish}» through a numbered choice`,async()=>{
      const f=await fixture([],format);
      await f.turn('Что на ужин?',numbered(six).replace('паста с креветками',dish));
      const result=await f.turn(bare,links,{op:'photo',args:{subjects:six.map(i=>dishes[i][0])}});
      expect(result.status).toBe('clarify');
      f.expectChoices(six);
      expect(result.data.question).toBe(f.sent[0].body.text);
      const selected=await f.turn('2 и 5',links,{op:'photo',args:{subjects:['shrimp_pasta','chicken_teriyaki']}});
      expect(selected.status).toBe('ok');
      await f.photos([0,1]);
      expect(f.queries).toHaveLength(2);
    });
  }

  for(const [choices,last] of [
    [[2,1,0,5],'4.\u00a0омлет'],
    [[2,1,0,5],'**4. омлет**'],
    [[2,5],'**2.** омлет'],
    [[2,1,0,3,4,5],'__6)__\u202fомлет'],
    [[2,1,0,5],'④ омлет'],
  ] as const){
    test(`${format} keeps the complete photo call when the last suggestion is ${JSON.stringify(last)}`,async()=>{
      const f=await fixture([],format);
      await f.turn('Что на ужин?',numbered(choices.slice(0,-1))+'\n'+last);
      const result=await f.turn(bare,links,{op:'photo',args:{subjects:choices.map(i=>dishes[i][0])}});
      if(choices.length>3){
        f.expectChoices([...choices]);
        expect(result.status).toBe('clarify');
        expect(result.data.question).toBe(f.sent[0].body.text);
      }else{
        await f.photos([...choices]);
        expect(result.status).toBe('ok');
      }
    });
  }

  test(`${format} recovers formatted rows even without a photo call`,async()=>{
    const f=await fixture([],format);
    await f.turn('Что на ужин?','На выбор:\n1.\u00a0домашняя шаурма\n**2. курица терияки с рисом**\n\n'+
      '__3__) паста с\u202fкреветками\n**4.** **омлет**');
    await f.turn(bare,links);
    f.expectChoices([2,1,0,5]);
  });

  test(`${format} never looks up just the recognized prefix of an ambiguous menu`,async()=>{
    const f=await fixture([],format);
    await f.turn('Что на ужин?',numbered([2,1,0])+'\n④ омлет или пицца');
    await f.turn(bare,links);
    expect(f.queries).toEqual([]);
    expect(f.sent.map(x=>x.method)).toEqual(['sendMessage']);
    expect(f.sent[0].body.text).toContain('?');
  });

  for(const call of [undefined,{op:'photo',args:{subjects:['pizza']}}]){
    test(`${format} keeps punctuated suggestions with Markdown hard breaks on a ${call?'wrong':'skipped'} call`,async()=>{
      const f=await fixture([],format);
      await f.turn('Что на ужин?','1. паста с креветками.  \n2. домашняя шаурма.');
      const result=await f.turn(bare,links,call);
      if(call)expect(result.status).toBe('denied');
      await f.photos([0,2]);
    });

    for(const miss of [false,true]){
      test(`${format} repeats a selection after a ${miss?'miss':'hit'} with a ${call?'wrong':'skipped'} call`,async()=>{
        const f=await fixture(miss?[1]:[],format);
        await f.suggest([0,1,2,4]);
        await f.turn(bare);
        f.expectChoices([0,1,2,4]);
        const selected=await f.turn('2');
        expect(selected.status).toBe(miss?'failed':'ok');
        const result=await f.turn(bare,links,call);
        if(call)expect(result.status).toBe('denied');
        if(miss)expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
        else await f.photos([1]);
        await f.turn('1','Записала число.');
        expect(f.sent.map(x=>x.body.text)).toEqual(['Записала число.']);
        expect(f.queries).toEqual(Array(2).fill(dishes[1][2]+' filetype:bitmap'));
      });
    }
  }

  test(`${format} repeats the original question across skipped calls, then honors its numbers`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    await f.turn(bare,links);
    f.expectChoices(six);
    await f.turn('2 и 3',links);
    await f.photos([0,4]);
  });

  test(`${format} replays reordered clarifications even when no photo call is recorded`,async()=>{
    const f=await fixture([],format);
    await f.suggest(six);
    await f.turn(bare,links);
    f.expectChoices(six);
    await f.turn('6, 4, 2, 5, 1',links);
    f.expectChoices([5,2,0,1,3]);
    await f.turn('4, 2, 5, 1','Какие 1–3 блюда показать на фото? Укажите названия или номера.\n'+numbered(six));
    f.expectChoices([1,2,3,5]);
    await f.turn(bare,links);
    f.expectChoices([1,2,3,5]);
    const wrong=await f.turn('2 и 3',links,{op:'photo',args:{subjects:['shrimp_pasta','pilaf']}});
    expect(wrong.status).toBe('denied');
    await f.photos([2,3]);
    await f.turn('2 и 3?','Пять.');
    expect(f.sent.map(x=>x.body.text)).toEqual(['Пять.']);
    expect(f.queries).toHaveLength(2);
  });

  test(`${format} recovers a skipped four-dish clarification after a recorded question`,async()=>{
    const f=await fixture([],format);
    await f.askSix();
    await f.turn('1, 2, 3, 4',links);
    f.expectChoices(six.slice(0,4));
    await f.turn('2 и 3',links);
    await f.photos([0,4]);
  });

  for(const choice of ['2 и 3?','2 и 3, пожалуйста','2 и\n3','пасту с креветками и плов']){
    test(`${format} recognizes ${JSON.stringify(choice)} after a skipped photo call`,async()=>{
      const f=await fixture([],format);
      await f.suggest(six);
      await f.turn(bare,links);
      f.expectChoices(six);
      await f.turn(choice,links);
      await f.photos([0,4]);
    });
  }
}

test('a configured built-in query keeps the Russian choice and caption when the model skips photo',async()=>{
  const f=await fixture([],'responses',false,{shawarma:'shawarma'});
  await f.askSix();
  await f.turn('домашнюю шаурму',links);
  await f.photos([2]);
  expect(f.queries).toEqual(['shawarma filetype:bitmap']);
  expect(JSON.parse(f.prompt.split('Дополнительно для photo: ')[1]).shawarma).toBe('домашняя шаурма');
});

test('case and spacing preserve a built-in name while a different query overrides it',async()=>{
  const terms={chicken_teriyaki:'Chicken  Teriyaki with rice ',shawarma:'шаурма с грибами'};
  const f=await fixture([],'messages',false,terms);
  await f.turn('Что на ужин?','1. курица терияки с рисом\n2. шаурма с грибами\n3. плов');
  await f.turn(bare,links);
  expect(f.queries).toEqual([terms.chicken_teriyaki,terms.shawarma,'pilaf'].map(label=>label+' filetype:bitmap'));
  await f.photos([4],/курица терияки с рисом», «шаурма с грибами/u);
});

for(const [scenario,format,shawarma,name,call] of [
  ['skipped photo','messages','домашняя  шаурма','домашняя шаурма',undefined],
  ['wrong photo','responses','домашняя шаурма ','домашняя шаурма',{op:'photo',args:{subject:'pizza'}}],
  ['attempted search','messages','Шаурма  с грибами ','Шаурма с грибами',{op:'search',args:{kind:'food',subjects:['tea']}}],
  ['number','responses','шаурма  с грибами ','шаурма с грибами',undefined],
] as const){
  test(`custom dish spacing preserves the selected query (${scenario})`,async()=>{
    const f=await fixture([],format,false,{shawarma});
    await f.turn('Что на ужин?',`1. ${name}\n2. пицца\n3. плов\n4. омлет`);
    const result=await f.turn(bare,'NO_REPLY',{op:'photo',args:{subjects:['shawarma','pizza','pilaf','omelette']}});
    const question=f.sent[0].body.text;
    expect(question).toBe(result.data.question);
    const choice=question.split('\n')[1].slice(3);
    const selected=await f.turn(scenario==='number'?'1':choice,links,call);
    if(call)expect(selected.status).toBe('denied');
    expect(f.queries).toEqual([shawarma+' filetype:bitmap']);
    expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
    expect(choice).toBe(name);
    expect(JSON.parse(f.prompt.split('Дополнительно для photo: ')[1]).shawarma).toBe(name);
  });
}

for(const format of ['messages','responses'] as const){
  const shawarma='шаурма с курицей и сыром';
  for(const [choice,queries,call] of [
    ['3 и '+shawarma,['pilaf',shawarma],undefined],
    [shawarma+' и 3',[shawarma,'pilaf'],{op:'photo',args:{subject:'pizza'}}],
    ['3 и шаурму с курицей и сыром',['pilaf',shawarma],{op:'search',args:{kind:'food',subjects:['tea']}}],
    ['плов и '+shawarma,['pilaf',shawarma],undefined],
  ] as const){
    test(`${format} keeps the conjunction inside a selected dish in «${choice}» and on replay`,async()=>{
      const f=await fixture([],format,false,{shawarma,combo:'плов и '+shawarma});
      await f.turn('Что на ужин?',`1. пицца\n2. ${shawarma}\n3. плов\n4. омлет`);
      const subjects=['pizza','shawarma','pilaf','omelette'];
      const result=await f.turn(bare,'NO_REPLY',{op:'photo',args:{subjects}});
      expect(result.status).toBe('clarify');
      expect(f.sent[0].body.text).toBe(result.data.question);
      const selected=await f.turn(choice,links,call);
      if(call)expect(selected.status).toBe('denied');
      const expected=queries.map(label=>label+' filetype:bitmap');
      expect(f.queries).toEqual(expected);
      await f.photos([4],/шаурма с курицей и сыром/u);
      await f.turn(bare,links);
      expect(f.queries).toEqual([...expected,...expected]);
      await f.photos([4],/шаурма с курицей и сыром/u);
    });
  }
}

test('overlapping dish names must account for the complete selection and leave recipe requests alone',async()=>{
  const combo='пицца и плов',side='плов и сыр';
  const f=await fixture([],'messages',false,{combo,side});
  const subjects=['pizza','combo','side','omelette','pilaf'];
  async function ask(){
    await f.turn('Что на ужин?',`1. пицца\n2. ${combo}\n3. ${side}\n4. омлет\n5. плов`);
    const result=await f.turn(bare,'NO_REPLY',{op:'photo',args:{subjects}});
    expect(result.status).toBe('clarify');
  }
  await ask();
  await f.turn('пицца и плов и 4 и дай рецепт','Раскатайте тесто.');
  expect(f.sent.map(x=>x.body.text)).toEqual(['Раскатайте тесто.']);
  expect(f.queries).toEqual([]);
  await ask();
  await f.turn('пицца и плов и 4',links);
  await f.photos([5],/пицца и плов/u);
  await ask();
  await f.turn('пицца и плов и сыр',links);
  await f.photos([3],/плов и сыр/u);
  expect(f.queries).toEqual([combo,'omelette','pizza',side].map(label=>label+' filetype:bitmap'));
});

test('a polite mixed selection after a repeated clarification blocks search and its citations',async()=>{
  const f=await fixture([],'responses');
  await f.askSix();
  await f.turn('Пожалуйста, 5, 1, 3, 6!',links);
  f.expectChoices([1,3,4,5]);
  const result=await f.turn('Омлет и 2, пожалуйста?','Смотрите здесь',{op:'search',args:{kind:'food',subjects:['tea']}});
  expect(result.status).toBe('denied');
  await f.photos([5,3]);
});

test.each(['Сколько будет 2 и 3 вместе?','Сколько будет вместе?\n2\n3'])('a photo question ignores another topic and %j',async question=>{
  const f=await fixture();
  await f.askSix();
  await f.turn('2 и 3','Записала числа.',undefined,78);
  expect(f.sent.map(x=>x.body.text)).toEqual(['Записала числа.']);
  await f.turn(question,'Пять.');
  expect(f.sent.map(x=>x.body.text)).toEqual(['Пять.']);
  await f.turn('2 и 3, пожалуйста','Пять.');
  expect(f.sent.map(x=>x.body.text)).toEqual(['Пять.']);
  expect(f.queries).toEqual([]);
});

test('one dish gets a photo, partial misses name the missing dish, total miss stays short',async()=>{
  const f=await fixture([1,2]);
  await f.suggest([0]);
  await f.turn(bare);
  await f.photos([0]);
  await f.suggest([0,1,4]);
  await f.turn(bare);
  await f.photos([0,4],/не нашла.*курица терияки с рисом/iu);
  await f.suggest([1,2]);
  await f.turn(bare);
  expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
  expect(f.queries).toHaveLength(6);
});

test('invalid, skipped and search calls cannot turn a photo follow-up into model links or citations',async()=>{
  const f=await fixture();
  const subjects=['pizza'];
  const fallback=[expect.stringMatching(/фото.*\?|не нашла.*фото/iu)];
  expect(images.imageRequest({subjects},{text:bare})).toBeUndefined();
  for(const args of [{subjects:'pizza'},{subjects:[]},{subjects:[null]},{subjects:['pizza','pizza']},{subjects:['pizza','unknown']},{subjects:[...dishes.map(d=>d[0]),'soup']},
      {subjects,count:1},{subjects,generate:false},{subjects,generate:true},{subjects,subject:'pizza'},{subjects,url:'https://example.org'}]){
    expect((await f.turn(bare,links,{op:'photo',args})).status).toBe('denied');
    expect(f.sent.map(x=>x.body.text)).toEqual(fallback);
  }
  await f.turn(bare,'Вот ссылки:\n'+links);
  expect(f.sent.map(x=>x.body.text)).toEqual(fallback);
  await f.turn(bare,links,{op:'search',args:{kind:'food',subjects:['tea']}});
  expect(f.sent.map(x=>x.body.text)).toEqual(fallback);
  expect(f.queries).toEqual([]);
});

for(const format of ['messages','responses'] as const){
  test(format+' travel follow-up recovers the marked places even when the assistant only offers maps',async()=>{
    const f=await fixture([30],format);
    const previous=['Ваш отель — **Example Villa, Унаватуна (Unawatuna)**',
      ...places.slice(1).map(place=>'- **'+place+'** — описание.'),
      '**Что посмотреть за день**','- **Beach Hotel 79998887766** — телефон.'].join('\n');
    await f.turn('Что посмотреть рядом с отелем?',previous);
    await f.turn('Дай мне фотографии, я хочу сравнить места','Вот карты https://www.google.com/maps/search/?x');
    expect(f.queries).toEqual(places.map(name=>name+' filetype:bitmap'));
    expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup','sendMessage']);
    const album=JSON.parse(f.sent[0].body.get('media'));
    expect(album.map((item:any)=>item.caption.split(' · ')[0])).toEqual(places.slice(1));
    expect(f.sent[1].body.text).toContain('Example Villa');
    expect(f.sent[1].body.text).not.toContain('блюд');
    await f.turn('Дай мне фотографии этих мест',links,undefined,78);
    expect(f.queries).toHaveLength(places.length);
    expect(f.sent[0].body.text).not.toContain('блюд');
  });
}

test('photo names work without a catalogue, including names outside the travel examples',async()=>{
  const f=await fixture();
  const result=await f.turn('Покажи фото этих мест',links,{op:'photo',args:{names:places}});
  expect(result).toEqual({status:'ok',data:{attached:7}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
  expect(JSON.parse(f.sent[0].body.get('media'))).toHaveLength(7);
  expect(f.prompt).toContain('photo {names:');
  await f.turn('Покажи фото рамена',links,{op:'photo',args:{names:['Shoyu ramen']}});
  expect(f.queries.at(-1)).toBe('Shoyu ramen filetype:bitmap');
  expect(f.sent.map(x=>x.body.text)).toEqual(['Не нашла подходящего фото.']);
  await f.turn('Покажи фото Jungle Beach','NO_REPLY',{op:'photo',args:{names:['Jungle Beach']}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendPhoto']);
});

test('reject the whole free-name selection before lookup, including invalid names and meal overrides',async()=>{
  const f=await fixture();
  const names=['Jungle Beach'];
  for(const args of [{names:[]},{names:[...names,'jungle beach']},{names:[...names,null]},
    {names:Array.from({length:11},(_,i)=>'Island '+i)},{names,generate:true},{names,count:3},{names,target:22},
    ...['https://example.org','/tmp/file','@user','Beach\nsecret','код 123456','Hotel 9999999999','мой пароль'].map(s=>({names:[...names,s]}))]){
    expect((await f.turn('Покажи фотографии мест','Уточни название?',{op:'photo',args})).status).toBe('denied');
  }
  expect(f.queries).toEqual([]);
  await f.suggest([0]);
  expect((await f.turn(bare,links,{op:'photo',args:{names}})).status).toBe('denied');
  await f.photos([0]);
});

test('photo names exclude participant labels and map URLs, and bound a single album',()=>{
  const names=Array.from({length:10},(_,i)=>'Island '+i);
  expect(namedPhotos({names})).toHaveLength(10);
  expect(namedPhotos({names:['Лена Beach']},['Лена'])).toBeUndefined();
  expect(previousPlaces('**Лена Beach** и [Galle Fort](https://maps.example.org/private)',['Лена'])).toEqual(['Galle Fort']);
  expect(previousPlaces('**Лена Beach** и уютный отель с видом на океан',['Лена'])).toBeUndefined();
});

const dinnerRequest='Что приготовить на ужин из картошки и курицы? Дай сразу варианты с фотографиями';
const dinnerNames=['Картошка по-деревенски с кусочками курицы','Картофельные лодочки с курицей','Картофельные драники с курицей'];
const recipes='🥔 **1. Картошка по-деревенски с курочкой** — нарежь дольками.\n🧀 **2. Картофельные лодочки с курицей**\nНаполни половинки.\n🥞 **3. Хрустящие драники с курицей**\nНатри картошку.';

test('a single dinner request with photographs preserves recipes and attaches the three Commons examples',async()=>{
  const f=await fixture();
  const result=await f.turn(dinnerRequest,recipes+'\n📷 Фотографии, к сожалению, сейчас не получилось прикрепить.',{op:'photo',args:{names:dinnerNames}});
  expect(result).toEqual({status:'ok',data:{attached:3}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendMediaGroup']);
  expect(f.sent[0].body.text).toBe(recipes.replaceAll('**',''));
  const album=JSON.parse(f.sent.at(-1)!.body.get('media'));
  expect(album.map((item:any)=>item.caption.split(' · ')[0])).toEqual(['Курица с картофелем','Фаршированный картофель','Драники с мясной начинкой']);
  expect(f.alternatives).toHaveLength(3);
  expect(f.prompt).toContain('с фотографиями');
});

test('if the photo tool is skipped only the numbered dish headings become queries',async()=>{
  const f=await fixture();
  await f.turn(dinnerRequest,recipes);
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendMediaGroup']);
  expect(f.queries).toEqual(['Картошка по-деревенски с курочкой','Картофельные лодочки с курицей','Хрустящие драники с курицей'].map(s=>s+' filetype:bitmap'));
  expect(f.sent[0].body.text).toContain('Натри картошку.');
});

for(const missing of [[52],[51,52,53]]){
  test('combined advice survives '+missing.length+' missing photos without search links',async()=>{
    const f=await fixture(missing);
    await f.turn(dinnerRequest,recipes+'\nhttps://example.org/search',{op:'photo',args:{names:dinnerNames}});
    const text=f.sent[0].body.text;
    expect(text).toContain('Натри картошку.');
    expect(text).toContain('Не нашла');
    expect(f.sent.map(x=>x.method)).toEqual(missing.length===1?['sendMessage','sendMediaGroup']:['sendMessage']);
  });
}

test('a category lookup works for other public names when full text search misses',async()=>{
  const f=await fixture();
  await f.turn('Предложи ужин с фотографией','Попробуй фалафель.',{op:'photo',args:{names:['falafel']}});
  expect(f.alternatives).toEqual(['Category:Falafel']);
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendPhoto']);
});

test('recognize Russian photo inflections while respecting refusals',()=>{
  for(const word of ['фотографиями','фотографией','фотками','картинками','иллюстрациями','снимками','фоткой','фото'])
    expect(wantsIllustratedOptions('Варианты с '+word)).toBeTrue();
  for(const text of ['без фотографий','Не присылай мне фотографии','без картинок','фотографировать','Фотограф пришёл'])
    expect(wantsIllustratedOptions(text)).toBeFalse();
});

test('keep the recipes before a tool call when the final answer is silent',async()=>{
  const f=await fixture();
  await f.turn(dinnerRequest,'NO_REPLY',{op:'photo',args:{names:dinnerNames}},34,false,recipes);
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendMediaGroup']);
  expect(f.sent[0].body.text).toBe(recipes.replaceAll('**',''));
});

test('meat-free options do not use a meat illustration',async()=>{
  const f=await fixture();
  await f.turn('Покажи фотографии блюд','NO_REPLY',{op:'photo',args:{names:['Драники без мяса','potato wedges']}});
  expect(f.alternatives).toEqual(['File:Potato pancakes.jpg','File:Grilled potatoes.jpg']);
});

const mealCall={op:'photo',args:{names:['pilaf','pizza']}};
const twoMeals='**1. Плов**\nПромой рис.\n**2. Пицца**\nРаскатай тесто.';

test('photo privacy: decline and storage questions never trigger automatic searches',async()=>{
  const f=await fixture();
  for(const text of ['Дай варианты ужина. Фото не нужны.','Дай варианты. Не добавляй фотографии.',
    'Предложи ужин без фото','Только текст, пожалуйста.','Фотографий не надо','Дай варианты ужина, только не с фотографиями.',
    'Предложи варианты хранения семейных фотографий.','Как лучше хранить фотографии? Дай варианты.',
    'Как работать с фотографиями?','Мне нужна помощь с фото на телефоне.',
    'Фотографии занимают много места. Предложи варианты.','Какие есть варианты для хранения фото?','Что делать с фотографиями на телефоне?']){
    const reply=text.includes('хран')?'**1. Семейный архив**\n**2. Личная папка для Лены**':recipes;
    await f.turn(text,reply);
    expect(f.sent.map(x=>x.method)).toEqual(['sendMessage']);
    expect(f.sent[0].body.text).toBe(reply.replaceAll('**',''));
    expect(f.queries).toEqual([]);
    expect(f.alternatives).toEqual([]);
    expect(f.prompt).toContain('При отказе от фото');
  }
});

test('an explicit drawing request remains separate from a search for existing photos',async()=>{
  const f=await fixture();
  const rejected=await f.turn('Нарисуй плов без фото','Хорошо.',{op:'photo',args:{subject:'pilaf',generate:true}});
  expect(rejected.status).toBe('denied');
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage']);
  await f.turn('Нарисуй картинку с пловом','NO_REPLY',{op:'photo',args:{subject:'pilaf',generate:true}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendPhoto']);
  expect(f.sent[0].body.get('caption')).toBe('Создано ИИ');
  expect(f.queries).toEqual([]);
});

test('photo privacy: participant inflections, rejected calls and nonpublic headings never leave the topic',async()=>{
  const f=await fixture();
  for(const name of ['Лена','Лены','Лене','Леной','Дениса','Денису','Денисом','Папка Лены','Архив семьи Петровых']){
    const r=await f.turn('Покажи варианты с фото',recipes,{op:'photo',args:{names:['pizza',name]}});
    expect(r.status).toBe('denied');
    expect(f.queries).toEqual([]);
  }
  await f.turn('Дай варианты с фотографиями','**1. Папка для Лены**\n**2. Семейный архив**');
  expect(f.queries).toEqual([]);
});

for(const q of ['Что на ужин? Покажи два блюда и приложи фотографии','Хочу меню на вечер и фото блюд',
  'Где погулять в Унаватуне? Приложи фотографии пляжей.','Не нужно долго объяснять, дай варианты с фотографиями',
  'Не надо описывать подробно. Пришли два варианта с фото','Дай два блюда с фото, но не нужно писать долго']){
  test('mixed photo request preserves both parts: '+q,async()=>{
    const f=await fixture();
    const travel=q.startsWith('Где');
    const text=travel?'Утром лучше ехать на Jungle Beach.':twoMeals;
    const r=await f.turn(q,text,travel?{op:'photo',args:{names:['Jungle Beach']}}:mealCall);
    expect(r.status).toBe('ok');
    expect(f.sent.map(x=>x.method)).toEqual(['sendMessage',travel?'sendPhoto':'sendMediaGroup']);
    expect(f.sent[0].body.text).toBe(text.replaceAll('**',''));
  });
}

for(const upload of ['reject','lost'] as const){
  test('mixed text survives a single photo or album upload '+upload,async()=>{
    const f=await fixture([],'responses',false,{},upload);
    for(const call of [mealCall,{op:'photo',args:{subject:'pilaf'}}]){
      await f.turn(dinnerRequest,twoMeals,call);
      expect(f.sent.map(x=>x.method)).toEqual(['sendMessage',call===mealCall?'sendMediaGroup':'sendPhoto']);
      expect(f.sent[0].body.text).toContain('Промой рис.');
    }
    await f.turn('Спасибо','Пожалуйста.');
    expect(f.sent.map(x=>x.body.text)).toEqual(['Пожалуйста.']);
  });
}

test('multipart recipe: boundaries, an emoji across a break, partial misses and an unbroken line',async()=>{
  const f=await fixture();
  for(const length of [4079,4096,4097,8200]){
    const text='Нарежь лук и картофель. '.repeat(400).slice(0,length-1)+'!';
    for(const missing of [false,true]){
      await f.turn(dinnerRequest,text,missing?{op:'photo',args:{names:['pilaf','unknown dish']}}:mealCall);
      expect(f.sent.at(-1)?.method).toBe(missing?'sendPhoto':'sendMediaGroup');
      const chunks=f.sent.slice(0,-1).map(s=>s.body.text);
      expect(chunks.every(s=>s.length>0&&s.length<=4096)).toBeTrue();
      expect(chunks.join('').replace(/\s/g,'')).toBe((text+(missing?'Не нашла фото для «unknown dish».':'')).replace(/\s/g,''));
    }
  }
  const text='я'.repeat(4095)+'🥔Текст';
  await f.turn(dinnerRequest,text,mealCall);
  const chunks=f.sent.slice(0,-1).map(s=>s.body.text);
  expect(chunks.join('')).toBe(text);
  expect(chunks.every(s=>s.isWellFormed())).toBeTrue();
});

test('inline photo links leave instructions and readable labels intact',async()=>{
  const f=await fixture();
  await f.turn('Дай рецепт плова с фотографией',
    'Промой рис, рецепт https://example.org/recipe\nДобавь [специи](https://example.org/spices) по вкусу.\nЗапекай www.example.org 20 минут.\nНарежь овощи.\nhttps://example.org',
    {op:'photo',args:{names:['pilaf']}});
  expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','sendPhoto']);
  expect(f.sent[0].body.text).toBe('Промой рис, рецепт\nДобавь специи по вкусу.\nЗапекай 20 минут.\nНарежь овощи.');
});

const retry='Попробуй фотографии заново';
const retryCall={op:'photo',args:{names:['roast chicken with potato wedges','chicken stuffed potatoes','potato pancakes with chicken']}};
const rejectedReply='Снова не получилось. Сервис отклонил запрос на фотографии всех трёх блюд.';
for(const format of ['messages','responses'] as const){
  test(format+' retry the three dinner photos with the original tool arguments',async()=>{
    const f=await fixture([],format);
    const result=await f.turn(retry,rejectedReply,retryCall);
    expect(result).toEqual({status:'ok',data:{attached:3}});
    expect(f.queries).toEqual(retryCall.args.names.map(name=>name+' filetype:bitmap'));
    expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
    expect(JSON.parse(f.sent[0].body.get('media')).map((row:any)=>row.caption.split(' · ')[0]))
      .toEqual(['Курица с картофелем','Фаршированный картофель','Драники с мясной начинкой']);
  });

  test(format+' retry recovers only the requested headings after an earlier denial in the same topic',async()=>{
    const f=await fixture([],format);
    await f.turn('Предложи ужин',recipes);
    const history=[...f.history.values()][0];
    const user=JSON.parse(history[0].content);
    history[0].content=JSON.stringify({...user,text:dinnerRequest});
    history.push({role:'user',content:JSON.stringify({...user,text:retry})},
      {role:'tool',call:retryCall,content:JSON.stringify({status:'denied',data:{}})},
      {role:'assistant',content:rejectedReply});
    await f.turn(retry,rejectedReply,undefined,78);
    expect(f.queries).toEqual([]);
    await f.turn('Попробуй ещё раз прикрепить фотографии',rejectedReply);
    expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
    expect(f.queries).toEqual(['Картошка по-деревенски с курочкой','Картофельные лодочки с курицей',
      'Хрустящие драники с курицей'].map(name=>name+' filetype:bitmap'));
    await f.turn('Что нового?',recipes);
    await f.turn(retry,rejectedReply);
    expect(f.queries).toHaveLength(3);
  });

  test(format+' retry reuses a catalogue selection without overriding it',async()=>{
    const f=await fixture([],format);
    await f.suggest([3,4]);
    await f.turn('Повтори отправку фотографий',links);
    await f.photos([3,4]);
  });
}

test('automatic retries respect refusals and discussion of existing photos',async()=>{
  const f=await fixture();
  for(const text of ['Не пробуй отправлять фотографии заново','Не повторяй фото','Не надо повторно отправлять фотографии',
    'Попробуй фотографии заново, но без фото','Попробуй восстановить фотографии заново','Попробуй обработать фото ещё раз',
    'Попробуй ещё раз','Попробуй разобраться с фотографиями','Попробуй сохранить семейные фотографии']){
    await f.turn(text,'Хорошо.');
    expect(f.sent.map(x=>x.body.text)).toEqual(['Хорошо.']);
    expect(f.queries).toEqual([]);
  }
  for(const text of ['Попробуй снова отправить фото','Повтори фото','Можешь попробовать ещё раз прикрепить фотографии?',
    'Пришли ещё раз фотографии этих блюд','Давай заново фото','Фотографии ещё раз, пожалуйста','Попробуй с фотографиями ещё раз']){
    expect((await f.turn(text,'NO_REPLY',retryCall)).status).toBe('ok');
    expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
  }
});

for(const format of ['messages','responses'] as const){
  test(format+' the model can attach public photos without trigger words or an approved phrase',async()=>{
    const f=await fixture([],format);
    const phrases=['Ещё разок 🙏','А теперь все три вместе','С фоточками бы!','Попробуй ещё раз',
      'Сможешь их показать?','📷','Как насчёт иллюстраций к каждому?', 'Same again please',
      'Рецепт без фото на обложке, а снимки приложи отдельно.'];
    for(const text of phrases){
      const r=await f.turn(text,text==='Попробуй ещё раз'?rejectedReply:'NO_REPLY',retryCall);
      expect(r).toEqual({status:'ok',data:{attached:3}});
      expect(f.sent.map(x=>x.method)).toEqual(['sendMediaGroup']);
      expect(JSON.parse(f.sent[0].body.get('media'))).toHaveLength(3);
    }
    expect(f.queries).toEqual(phrases.flatMap(()=>retryCall.args.names.map(name=>name+' filetype:bitmap')));
  });

  test(format+' an unrecognized phrase preserves accompanying advice and all three public lookup forms',async()=>{
    const f=await fixture([],format);
    for(const args of [mealCall.args,{subject:'pizza'},{subjects:['pilaf','pizza']}]){
      const answer='Нарежь лук и раскатай тесто.';
      const r=await f.turn('Попробуй с картинками, как вчера, и напомни шаги',answer+'\n\n'+links,{op:'photo',args});
      expect(r.status).toBe('ok');
      expect(f.sent.map(x=>x.method)).toEqual(['sendMessage','subject' in args?'sendPhoto':'sendMediaGroup']);
      expect(f.sent[0].body.text).toBe(answer);
    }
  });
}
