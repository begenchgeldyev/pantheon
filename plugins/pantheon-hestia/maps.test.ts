import {expect,test} from 'bun:test';
import {placePins,route,mapRequests} from './maps.ts';
import {formatReply} from './formatting.ts';

const args={from:'Example Villa, Galle',to:'Example Beach, Galle',mode:'walking'};
const pins=placePins([{label:'Example Villa',aliases:[args.from],lat:6.012,lon:80.251},
  {label:'Beach entrance',aliases:[args.to],lat:6.013,lon:80.252}]);
const guard={current:async()=>true,signal:new AbortController().signal};
const path={code:'Ok',routes:[{distance:91.9,duration:75.6}],waypoints:[{distance:5},{distance:0}]};
const feature=(name:string,city='Galle',lon=80.26)=>({properties:{name,city,country:'Sri Lanka'},
  geometry:{type:'Point',coordinates:[lon,6.011]}});

test('operator pins bypass fuzzy matches and the rendered route uses the walking profile',async()=>{
  const urls:string[]=[];
  const result=await route(args,'',[],pins,async url=>{urls.push(url);return path},guard);
  expect(urls).toHaveLength(1);
  expect(urls[0]).toStartWith('https://routing.openstreetmap.de/routed-foot/route/v1/foot/80.251,6.012;80.252,6.013?');
  expect(result).toMatchObject({status:'ok',data:{mode:'walking',meters:92,minutes:2}});
  const rendered=formatReply(String(result.data.reply),4096);
  expect(rendered.text).toContain('Example Villa → Beach entrance');
  expect(rendered.text).toContain('90 м');
  expect(rendered.text).toContain('2 мин');
  const links=rendered.entities.filter(entity=>entity.type==='text_link');
  expect(links).toHaveLength(1);
  expect(links[0].url).toBe('https://www.google.com/maps/dir/?api=1&origin=6.012,80.251&destination=6.013,80.252&travelmode=walking');
  expect(rendered.text.split('\n').at(-1)).toBe('Открыть в Google Maps');
});

test('both geocodes must match, even if a hotel outranks a beach or another city has a namesake',async()=>{
  const urls:string[]=[];
  const result=await route({...args,mode:'driving'},'private conversation',[],new Map(),async url=>{
    urls.push(url);
    if(urls.length===1)return {features:[feature('Example Villa','Colombo'),feature('Example Villa')]};
    if(urls.length===2)return {features:[feature('Example Beach Hotel'),feature('Example Beach','Galle',80.27)]};
    return {...path,routes:[{distance:2578,duration:4200}],waypoints:[{distance:0},{distance:38.7}]};
  },guard);
  expect(urls.map(url=>new URL(url).searchParams.get('q'))).toEqual([args.from,args.to,null]);
  expect(urls[2]).toContain('/routed-car/route/v1/car/80.26,6.011;80.27,6.011');
  expect(result.data.reply).toContain('2,6 км');
  expect(result.data.reply).toContain('1 ч 10 мин');
  expect(result.data.reply).toContain('без учёта пробок');
  const rendered=formatReply(String(result.data.reply),4096);
  const links=rendered.entities.filter(e=>e.type==='text_link');
  expect(links).toHaveLength(1);
  expect(links[0].url).toContain('travelmode=driving');
  expect(rendered.text.split('\n').slice(-2)).toEqual(['От конца пути до цели ещё около 39 м по прямой.','Открыть в Google Maps']);
});

test('ambiguous and fuzzy guesses do not become waypoints',async()=>{
  for(const features of [[],[feature('Other Villa')],[feature('Example Villa','Colombo')],
    [feature('Example Villa'),feature('Example Villa','Galle',80.29)],[feature('Example Villa','Galle',181)]]){
    let calls=0;
    const result=await route(args,'',[],new Map(),async()=>{calls++;return {features}},guard);
    expect(result.status).toBe('clarify');
    expect(calls).toBe(1);
  }
  expect(()=>placePins([{label:'Villa',aliases:['VILLA'],lat:5,lon:4}])).toThrow();
});

test('validate both endpoints before network access and bind numeric pins to the current message',async()=>{
  let calls=0;
  const read=async()=>{calls++;return path};
  const from='6.012, 80.251';
  for(const input of [{...args,mode:'bike'},{...args,host:'example.org'},{...args,from},
      ...['Лена','https://example.org','private address','дом','код брони ABC123','+7 999 123 4567','Villa\nbye'].map(to=>({...args,to}))])
    expect((await route(input,'', ['Лена'],pins,read,guard)).status).not.toBe('ok');
  expect(calls).toBe(0);
  expect((await route({...args,from},'-'+from,[],pins,read,guard)).status).toBe('clarify');
  expect((await route({...args,from},'От '+from,[],pins,read,guard)).status).toBe('ok');
  expect(calls).toBe(1);
});

test('no invented distance on bad data, distant road snaps, timeout or lost permission',async()=>{
  for(const reply of [null,{code:'NoRoute'},{...path,waypoints:[{distance:180},{distance:1}]},
    ...[{}, {distance:10,duration:-1},{distance:Infinity,duration:1}].map(r=>({...path,routes:[r]}))])
    expect((await route(args,'',[],pins,async()=>reply,guard)).status).toBe('failed');
  let calls=0;
  const request=mapRequests(async()=>{calls++;return path});
  await route(args,'',[],pins,request,{...guard,signal:AbortSignal.abort()});
  await route(args,'',[],pins,request,{...guard,current:async()=>false});
  expect(calls).toBe(0);
  const revoked=await route(args,'',[],pins,async()=>path,{...guard,current:async()=>false});
  expect(revoked.status).toBe('denied');
});
