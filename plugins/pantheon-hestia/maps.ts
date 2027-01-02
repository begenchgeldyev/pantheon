import {setTimeout as delay} from 'node:timers/promises';
import {freeQuery} from './research.ts';
import type {Result} from './contracts.ts';

type Point={lat:number;lon:number};
type Place=Point & {label:string};
type Guard={current:()=>Promise<boolean>;signal:AbortSignal};
type Read=(url:string,signal:AbortSignal)=>Promise<any>;
type Mode='walking'|'driving';
const key=(name:string)=>name.toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
const coords=({lat,lon}:Point)=>lat+','+lon;
const point=(lat:number,lon:number)=>Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lon)&&Math.abs(lon)<=180;
const namePattern=/^[\p{L}\p{M}\d][\p{L}\p{M}\d ’'.,()-]{0,119}$/u;
const denied:Result={status:'denied',data:{}};
const failed:Result={status:'failed',data:{}};
const clarify=(question:string):Result=>({status:'clarify',data:{question}});

// Optional operator-verified landmarks cover places missing from the public index.
// Only an exact alias can select a pin. Never send the list to a model or provider.
export function placePins(rows:unknown){
  if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid map pins');
  const pins=new Map<string,Place>();
  for(const row of rows){
    if(!row||!point(row.lat,row.lon)||typeof row.label!=='string'||!namePattern.test(row.label)||
       !Array.isArray(row.aliases)||row.aliases.length>40)throw Error('Invalid map pin');
    const place={label:row.label,lat:row.lat,lon:row.lon};
    for(const alias of [row.label,...row.aliases]){
      if(typeof alias!=='string'||!namePattern.test(alias)||!key(alias)||pins.has(key(alias)))throw Error('Invalid map alias');
      pins.set(key(alias),place);
    }
  }
  return pins;
}

function exactPlace(features:unknown,label:string):Place|undefined{
  if(!Array.isArray(features))return;
  const [name,...area]=label.split(',').map(key);
  const hits:Place[]=[];
  for(const feature of features){
    const p=feature?.properties;
    const c=feature?.geometry?.coordinates;
    if(!p||typeof p.name!=='string'||key(p.name)!==name||feature.geometry?.type!=='Point'||
        !Array.isArray(c)||!point(c[1],c[0]))continue;
    const regions=[p.city,p.district,p.county,p.state,p.country,p.countrycode]
      .filter(x=>typeof x==='string').map(key);
    if(area.every(part=>regions.includes(part)))hits.push({label,lat:c[1],lon:c[0]});
  }
  return hits.length===1?hits[0]:undefined;
}

function endpoint(value:unknown,original:string,privateLabels:string[],pins:Map<string,Place>){
  if(typeof value!=='string')return;
  const raw=value.trim();
  const pair=raw.match(/^(-?\d{1,2}\.\d{3,8}), *(-?\d{1,3}\.\d{3,8})$/);
  if(pair){
    const lat=Number(pair[1]),lon=Number(pair[2]);
    const matches=original.match(/(?<![\d.-])-?\d{1,2}\.\d{3,8}, *-?\d{1,3}\.\d{3,8}(?!\d)/g);
    if(point(lat,lon)&&matches?.includes(raw))return {place:{label:raw,lat,lon}};
    return;
  }
  const label=freeQuery({query:raw},privateLabels);
  if(!label||!namePattern.test(label)||label.split(',').some(s=>!key(s))||
    /(?:^| )(?:дом|квартира|мой|моя|наш|адрес|секрет|пароль|паспорт|брони|телефон|home|password|booking|phone|private)(?: |$)/u.test(key(label)))return;
  return {label,place:pins.get(key(label))};
}

// Serialize starts across topics, including simultaneous calls after a wait.
export function mapRequests(read:Read){
  let next=0;
  return async(url:string,guard:Guard)=>{
    for(;;){
      guard.signal.throwIfAborted();
      if(!await guard.current())throw Error('Revoked');
      guard.signal.throwIfAborted();
      const now=performance.now();
      if(now>=next){next=now+1100;break}
      await delay(Math.ceil(next-now),undefined,{signal:guard.signal});
    }
    return read(url,guard.signal);
  };
}

export async function route(args:Record<string,unknown>,original:string,privateLabels:string[],pins:Map<string,Place>,
    request:ReturnType<typeof mapRequests>,guard:Guard):Promise<Result>{
  const {mode}=args;
  if((mode!=='walking'&&mode!=='driving')||Object.keys(args).some(k=>!['mode','from','to'].includes(k)))return denied;
  const endpoints=[args.from,args.to].map(value=>endpoint(value,original,privateLabels,pins));
  if(endpoints.some(e=>!e))return clarify('Уточните две общедоступные точки маршрута и город или пришлите координаты.');
  try{
    const places:Place[]=[];
    for(const entry of endpoints){
      let place=entry!.place;
      if(!place){
        const label=entry!.label!;
        const url=new URL('https://photon.komoot.io/api/');
        url.searchParams.set('q',label);
        url.searchParams.set('limit','8');
        url.searchParams.set('lang',/[а-яё]/iu.test(label)?'ru':'en');
        const result=await request(url.href,guard);
        if(!await guard.current())return denied;
        if(!Array.isArray(result?.features))return failed;
        place=exactPlace(result.features,label);
        if(!place)return clarify('Не удалось однозначно определить «'+label+'». Уточните название и город или пришлите координаты этой точки.');
      }
      places.push(place);
    }
    const [from,to]=places;
    if(coords(from)===coords(to))return clarify('Обе точки совпадают. Уточните начало и конец маршрута.');
    const profile=mode==='walking'?'foot':'car';
    const path=places.map(p=>p.lon+','+p.lat).join(';');
    const result=await request('https://routing.openstreetmap.de/routed-'+profile+'/route/v1/'+profile+'/'+path+
      '?overview=false&steps=false&alternatives=false&generate_hints=false',guard);
    if(!await guard.current())return denied;
    const best=result?.routes?.[0],snaps=result?.waypoints;
    if(result?.code!=='Ok'||!Array.isArray(snaps)||snaps.length!==2||
       !snaps.every(p=>Number.isFinite(p?.distance)&&p.distance>=0&&p.distance<=100)||
       !Number.isFinite(best?.distance)||best.distance<1||!Number.isFinite(best.duration)||best.duration<=0)return failed;
    const meters=Math.round(best.distance),minutes=Math.max(1,Math.ceil(best.duration/60));
    const reply=routeReply(from,to,mode,meters,minutes,snaps.map(p=>Math.ceil(p.distance)));
    return {status:'ok',data:{meters,minutes,mode,reply}};
  }catch{return failed}
}

function routeReply(from:Place,to:Place,mode:Mode,meters:number,minutes:number,offsets:number[]){
  const walk=mode==='walking';
  const distance=meters<1000?Math.max(1,Math.round(meters/10))*10+' м':(meters/1000).toLocaleString('ru-RU',{maximumFractionDigits:1})+' км';
  const time=minutes<60?minutes+' мин':Math.floor(minutes/60)+' ч'+(minutes%60?' '+minutes%60+' мин':'');
  const url='https://www.openstreetmap.org/directions?engine=fossgis_osrm_'+(walk?'foot':'car')+'&route='+coords(from)+'%3B'+coords(to);
  const google='https://www.google.com/maps/dir/?api=1&origin='+coords(from)+'&destination='+coords(to)+'&travelmode='+mode;
  const details=offsets.flatMap((m,i)=>m>15?[(i?'От конца пути до цели':'От старта до дороги')+' ещё около '+m+' м по прямой.']:[]);
  return [from.label+' → '+to.label,(walk?'Пешком':'На машине без учёта пробок')+' около **'+distance+'**, примерно **'+time+'**.',
    ...details,'[Маршрут OSRM]('+url+') · [Открыть в Google Maps]('+google+')',
    '© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [Исправить карту](https://www.openstreetmap.org/fixthemap)'].join('\n');
}
