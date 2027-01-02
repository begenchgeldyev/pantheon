import {albumLimit} from './photos.ts';
import {participantLabels} from './availability.ts';
import {existsSync,openSync,closeSync,constants,fstatSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {request as httpsRequest} from 'node:https';
import type {Settings} from './bridge.ts';
import type {DeliveryIO,OutgoingPart} from './outbound.ts';
import {mapRequests,placePins,route} from './maps.ts';
import type {PublicCriteria} from './research.ts';

export type Rule={subject:string;unit:'flight'|'ticket'|'night'|'stay'|'episode';currency:'RUB'|null;
  party:number;terms:string;host:string;maxAge:number;offerDigest?:string};
export type Observation={rule:Rule;url:string;asOf:number;available:true;value:number;
  proof:'price'|'free'|'released';releasedAt?:number};

type Secrets={telegram:string;service:string;token:string;voice:string;ca?:string};
export type Photo={caption:string;data:Buffer};
const loopback='https://127.0.0.1:8443';
function unavailable():never{throw Error('Shared provider unavailable')}
export function privateText(file:string){
  if(realpathSync(file)!==file)return unavailable();
  const fd=openSync(file,constants.O_NOFOLLOW|constants.O_NONBLOCK|constants.O_RDONLY);
  try {
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.uid!==process.getuid!()||stat.nlink!==1||(stat.mode&0o777)!==0o600||stat.size>65536)return unavailable();
    return readFileSync(fd,'utf8').trim();
  } finally {closeSync(fd)}
}

async function bytes(response:Response,limit:number) {
  if(!response.ok||!response.body)return unavailable();
  const reader=response.body.getReader(),chunks:Buffer[]=[];
  let length=0;
  try {
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;
      if(length>limit)return unavailable();
      chunks.push(Buffer.from(value));
    }
  } finally {await reader.cancel()}
  return Buffer.concat(chunks);
}

// Dedicated trust root and no shared agent, proxy dispatcher or redirects.
async function localService(name:string,body:object,ca:string,token:string){
  const data=Buffer.from(JSON.stringify(body));
  if(data.length>32*1024**2+128)return unavailable();
  return new Promise<unknown>((resolve,reject)=>{
    const fail=()=>reject(Error('Shared provider unavailable'));
    const req=httpsRequest(`${loopback}/v1/${name}`,{agent:false,ca,rejectUnauthorized:true,
      method:'POST',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json',
        'Content-Length':data.length,Authorization:`Bearer ${token}`}},res=>{
      const chunks:Buffer[]=[];
      let size=0;
      res.on('error',fail);
      res.on('aborted',fail);
      if(res.statusCode!==200){res.destroy();fail();return;}
      res.on('data',(chunk:Buffer)=>{
        size+=chunk.length;
        if(size>12*1024**2){res.destroy();fail();return;}
        chunks.push(chunk);
      });
      res.on('end',()=>{
        try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}
        catch{fail();}
      });
    });
    req.on('error',fail);
    req.end(data);
  });
}

// Only the trusted service, map providers and Telegram are reachable. Search results,
// page URLs, model arguments and upload names cannot change the destination.
export class Providers {
  readonly settings:Settings;
  private secrets:Secrets;
  private request:(url:string,options:RequestInit)=>Promise<Response>;
  private serviceRequest:typeof localService;
  private pins=placePins([]);
  private mapRequest=mapRequests(async(url,signal)=>{
    const response=await this.request(url,{method:'GET',redirect:'error',signal,credentials:'omit',
      headers:{Accept:'application/json','User-Agent':'Pantheon-Hestia/1.0 (personal travel planner)'}});
    return JSON.parse((await bytes(response,128*1024)).toString());
  });
  directions(args:Record<string,unknown>,original:string,current:()=>Promise<boolean>,signal:AbortSignal){
    return route(args,original,[...this.settings.pair,...(this.settings.participantNames??[])],this.pins,this.mapRequest,{current,signal});
  }
  constructor(settings:Settings,secrets:Secrets,request=fetch,serviceRequest=localService){
    if(secrets.service!==loopback||typeof secrets.ca!=='string'||!secrets.ca.startsWith('-----BEGIN CERTIFICATE-----')||
       typeof secrets.token!=='string'||!/^[a-f0-9]{64}$/.test(secrets.token)||!secrets.voice||
       !secrets.telegram.startsWith(settings.bot+':')||!settings.topics.general||!Object.keys(settings.terms).length)unavailable();
    participantLabels(settings.participantNames);
    this.settings=settings;this.secrets={...secrets};this.request=request;this.serviceRequest=serviceRequest;
  }
  static load(){
    const dir=join(homedir(),'.config/pantheon');
    const secrets=JSON.parse(privateText(join(dir,'hestia.providers')));
    secrets.ca=privateText(join(dir,'hestia-service-ca.pem'));
    const provider=new Providers(JSON.parse(privateText(join(dir,'hestia.json'))),secrets);
    const pins=join(dir,'hestia-places.json');
    if(existsSync(pins))provider.pins=placePins(JSON.parse(privateText(pins)));
    return provider;
  }
  private async telegram(method:string,body:object,timeout=30000){
    const multipart=body instanceof FormData;
    const response=await this.request(`https://api.telegram.org/bot${this.secrets.telegram}/${method}`,{
      method:'POST',signal:AbortSignal.timeout(timeout),redirect:'error',
      headers:multipart?{}:{'Content-Type':'application/json'},
      body:multipart?body:JSON.stringify(body)});
    const reply=JSON.parse((await bytes(response,1024**2)).toString());
    if(reply.ok!==true)return unavailable();
    return reply.result;
  }
  private async service(name:string,body:object){
    const {ca,token}=this.secrets;
    return await this.serviceRequest(name,body,ca!,token) as Record<string,any>;
  }
  async ready(){
    const [bot,chat,cap]=await Promise.all([this.telegram('getMe',{}),
      this.telegram('getChat',{chat_id:this.settings.forum}),this.service('capabilities',{})]);
    return String(bot.id)===this.settings.bot && bot.can_read_all_group_messages===true &&
      String(chat.id)===this.settings.forum && chat.type==='supergroup' && chat.is_forum===true &&
       cap.historicalRates===true && cap.transcription===true && Array.isArray(cap.observations) &&
        cap.observations.includes('series') &&
      cap.voices?.some((v:any)=>v.id===this.secrets.voice&&v.gender==='female'&&v.distinct===true)===true;
  }
  async check(){
    const {pair,bot,forum:chat_id}=this.settings;
    const count=await this.telegram('getChatMemberCount',{chat_id});
    const members:string[]=[];
    if(count===3)for(const id of [...pair,bot]){
      const row=await this.telegram('getChatMember',{chat_id,user_id:Number(id)});
      if(String(row.user?.id)===id && row.user.is_bot===(id===bot) &&
          (id===bot?row.status==='administrator':['member','administrator','creator'].includes(row.status)))members.push(id);
      else break;
    }
    return {count,members};
  }
  async read(file_id:string){
    const file=await this.telegram('getFile',{file_id});
    if(file.file_id!==file_id || !/^[\w-]+\/[\w-]+\.[a-z0-9]+$/i.test(file.file_path) || file.file_size>32*1024**2)return unavailable();
    const response=await this.request(`https://api.telegram.org/file/bot${this.secrets.telegram}/${file.file_path}`,
      {redirect:'error',signal:AbortSignal.timeout(30000)});
    return (await bytes(response,32*1024**2)).toString('base64');
  }
  async observe(criteria:PublicCriteria,rule:Rule):Promise<unknown>{
    if(criteria.kind!=='series'||rule.unit!=='episode')return unavailable();
    return this.service('observe',{criteria,rule});
  }
  rate(currency:string,date:string):Promise<unknown>{return this.service('rate',{currency,date})}
  async transcribe(audio:string):Promise<string>{
    const {text}=await this.service('transcribe',{audio});
    return typeof text==='string' && text.length<=32000?text:unavailable();
  }
  async synthesize(text:string){
    const {audio}=await this.service('speech',{text,voice:this.secrets.voice});
    const file=Buffer.from(audio,'base64');
    return file.subarray(0,4).toString()==='OggS'?file:unavailable();
  }
  async status(target:Parameters<DeliveryIO['send']>[0],emoji:string){
    if(target.account!==this.settings.account||target.forum!==this.settings.forum||!target.message||
       !['👀','🤔','⚡','😢',''].includes(emoji))return;
    await this.telegram('setMessageReaction',{chat_id:target.forum,message_id:Number(target.message),
      reaction:emoji?[{type:'emoji',emoji}]:[]},3000);
  }
  async send(target:Parameters<DeliveryIO['send']>[0],part:OutgoingPart,voice?:Buffer,photos?:Photo[]):ReturnType<DeliveryIO['send']>{
    const {account,forum,topic}=target;
    if(account!==this.settings.account||forum!==this.settings.forum)return 'failed';
    const body={chat_id:forum,...(topic!=='general'&&{message_thread_id:Number(topic)})};
    const matches=(row:any)=>String(row?.chat?.id)===forum && Number.isSafeInteger(row.message_id) && row.message_id>0 &&
      String(row.message_thread_id??1)===(topic==='general'?'1':topic);
    if(part.kind==='photo'){
      if(!target.message||!photos?.length||photos.length>albumLimit)return 'failed';
      const form=new FormData(),single=photos.length===1;
      for(const [k,v] of Object.entries(body))form.set(k,String(v));
      const media=photos.map(({data,caption},i)=>{
        const name=single?'photo':`photo${i}`;
        form.set(name,new Blob([new Uint8Array(data)],{type:'image/jpeg'}),name+'.jpg');
        return {type:'photo',media:'attach://'+name,caption};
      });
      if(single)form.set('caption',photos[0].caption);
      else form.set('media',JSON.stringify(media));
      const result=await this.telegram(single?'sendPhoto':'sendMediaGroup',form);
      const rows=single?[result]:result;
      return Array.isArray(rows)&&rows.length===photos.length&&rows.every(row=>matches(row)&&row.photo?.length)&&
        new Set(rows.map(row=>row.message_id)).size===rows.length?{sent:rows[0].message_id}:'unknown';
    }
    if(part.kind==='reaction') {
      if(!target.message)return 'failed';
      return await this.telegram('setMessageReaction',{chat_id:forum,message_id:Number(target.message),
        reaction:[{type:'emoji',emoji:part.emoji}]})===true?'sent':'unknown';
    }
    let response;
    if(part.kind==='voice'){
      if(!voice)return 'failed';
      const form=new FormData();
      for(const [k,v] of Object.entries(body))form.set(k,String(v));
      form.set('voice',new Blob([new Uint8Array(voice)],{type:'audio/ogg'}),'answer.ogg');
      response=await this.telegram('sendVoice',form);
    } else response=await this.telegram('sendMessage',{...body,text:part.text,entities:part.entities});
    return matches(response)?{sent:response.message_id}:'unknown';
  }
}
