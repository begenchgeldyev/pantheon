import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {active,admit,membershipChange} from './admission.ts';
import {command,result,type Access,type Data,type JobRef,type Origin,type Result,type Scope,type TrustedTurn} from './contracts.ts';
import {topicContext} from './context.ts';
import {Availability,cancelOccurrence,firstGap,participantLabels} from './availability.ts';
import {calendarIntent,Plans,type Message} from './plans.ts';
import type {MediaContext} from './media.ts';
import {deliver,type DeliveryIO} from './outbound.ts';
import {historicalRate} from './rates.ts';
import {publicQuery,freeQuery,citedAnswer,sourcesFor,loadPublicNames,matchedNames,questionTerms,type Guard,type PublicCriteria,type SearchCriteria,type Research,type Source as ResearchSource} from './research.ts';
import {filmEvidence} from './films.ts';
import {priceOffer,type WatchRow,type PriceResearch} from './offers.ts';
import {FlightDrafts} from './flight-drafts.ts';
import type {Providers,Rule} from './providers.ts';

export type Settings=Scope & {pair:[string,string];participantNames?:[string,string];bot:string;topics:Record<string,string>;terms:Record<string,string>;
  watchRules:WatchRow[]};
type PollProvider=Pick<Providers,'observe'> & {research?:()=>PriceResearch|undefined;signal?:AbortSignal;live?:()=>boolean};
type RPC=(request:Record<string,unknown>,confirm?:()=>boolean)=>Promise<any>;
type Source=Origin|JobRef;
const denied:Result={status:'denied',data:{}};
const now=()=>Math.floor(Date.now()/1000);
export const operations=['context','clock','memory.add','memory.correct','memory.forget','calendar.busy',
  'calendar.list','budget.list','budget.trip','watch.list',
  'reminder.create','reminder.change','reminder.list','reminder.cancel','reminder.rules',
  'watch.start','watch.stop','watch.change','budget.add','budget.correct','budget.cashback','budget.delete','budget.totals'] as const;
type Operation=typeof operations[number];
const writes=['calendar.create','calendar.move','calendar.cancel'] as const;
const reserved=['actor','account','forum','topic','source','update','epoch','message','grant','policy','scope',
  'path','helper','worker','capability','sessionKey','item','job','approved','evidence','target','booking','quote','originalAt','effectiveReminder'];

function words(text:string):string[]{
  return text.toLowerCase().replaceAll('ё','е').match(/[\p{L}\p{N}]+/gu)??[];
}

// By default one message has one slot per creation operation. A separator
// alone is not a second instruction. Recognize only explicit source lists:
// separately priced purchases, or repeated action verbs with named objects.
function sourceItems(text:string,op:string){
  if(op!=='budget.add' && op!=='reminder.create')return [];
  const parts=text.toLowerCase().split(/(?:[;\n]+|,\s+|\s+и\s+)/u).map(s=>s.trim()).filter(Boolean);
  if(parts.length<2)return [];
  const both=op==='reminder.create' && /^напомни (?:про |об )?(?:оба|обе|обоих|все|кажд\p{L}*)[.!]?$/u.test(parts.at(-1)!);
  if(op==='budget.add'||both){
    const items=[];
    for(const part of parts){
      const priced=part.match(/^(.+?)\s+(?:за\s+)?\d+(?:[.,]\d+)?(?:\s*(?:₽|руб\p{L}*|[a-z]{3}))?[.!]?$/u);
      if(!priced)continue;
      const name=priced[1].replace(/^купил[аи]?\s+/u,'');
      if(/^[\p{L}-]+(?:\s+[\p{L}-]+){0,3}$/u.test(name))items.push(words(name));
    }
    return items;
  }
  const items=[];
  for(const part of parts){
    const action=part.match(/^(?:напомни\s+)?(купить|забрать|оплатить|позвонить|заказать|проверить)\s+([\p{L}-]+(?:\s+[\p{L}-]+){0,3})[.!]?$/u);
    if(!action)return [];
    items.push(words(action[2]));
  }
  return items;
}

// Telegram embeds quotes and link labels in text. Mask their UTF-16 ranges
// before normalization; keep a phrase boundary even for overlapping entities.
function participantText({text='',entities=[]}:Message & {entities?:unknown}){
  if(!Array.isArray(entities))return '';
  const chars=text.split('');
  for(const entity of entities){
    if(!['blockquote','expandable_blockquote','text_link','text_mention','url','email','mention'].includes(entity?.type))continue;
    const {offset,length}=entity;
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<1||offset+length>chars.length)return '';
    // Break catalogue phrases without creating a new instruction line.
    chars.fill('|',offset,offset+length);
  }
  return chars.join('');
}

function logicalItem(msg:Message,op:string,args:Data){
  if(op==='calendar.busy')return `range:${args.start}:${args.end}`;
  if(op==='budget.cashback')return `${args.ref}:${args.recipient}`;
  if(typeof args.ref==='string')return args.ref;
  const items=sourceItems(msg.text??msg.caption??'',op);
  if(items.length<=1)return 'first';
  const description=op==='budget.add'?args.purpose:args.text;
  const tokens=new Set(words(typeof description==='string'?description:''));
  const matches=items.flatMap((item,i)=>item.every(word=>tokens.has(word))?[i]:[]);
  return matches.length===1?`item:${matches[0]}`:null;
}

export function helper(home:string,key:string,path='/usr/bin:/bin'):RPC {
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('Missing private key');
  return (request,confirm)=>new Promise((resolve,reject)=>{
    const data=JSON.stringify(request);
    const media=request.action==='decode';
    const fail=()=>reject(Error('Shared helper unavailable'));
    if(Buffer.byteLength(data)>(media?46*1024**2:65536))return fail();
    const child=execFile(join(home,'hestia/pantheon-hestia'),[],{cwd:home,env:{HOME:home,PATH:path,PYTHONDONTWRITEBYTECODE:'1'},
      timeout:media?70000:50000,maxBuffer:media?64*1024**2:1024**2,encoding:'utf8'},(error,stdout)=>{
      if(error)return fail();
      try {resolve(JSON.parse(stdout.replace(/^ready\n/,'')))} catch {fail()}
    });
    const input=child.stdin!.on('error',fail);
    if(!confirm){input.end(key+'\n'+data);return;}
    // No second RPC: the helper asks for a synchronous decision while its
    // write transaction is still invisible to competing due() readers.
    let prefix='';
    const ready=(chunk:string)=>{
      prefix+=chunk;
      if(!prefix.includes('\n'))return;
      child.stdout!.off('data',ready);
      let accepted=false;
      try {accepted=prefix==='ready\n'&&confirm()===true} catch { /* roll back */ }
      input.end(accepted?'commit\n':'');
    };
    child.stdout!.on('data',ready);
    input.write(key+'\n'+data+'\n');
  });
}

export class Bridge {
  private rpc:RPC;
  private settings!:Settings;
  private turns=new WeakMap<TrustedTurn,Message & {entities?:unknown}>();
  private availability=new Availability();
  private voices=new WeakSet<TrustedTurn>();
  private plans=new Plans();
  private decisions=new WeakMap<TrustedTurn,{op:string;args:Data;result:Promise<Result>}>();
  private flights=new FlightDrafts();
  private rate:ReturnType<typeof historicalRate>;
  scope!:Scope;
  private readonly names:ReturnType<typeof loadPublicNames>;
  constructor(rpc:RPC,rate:Parameters<typeof historicalRate>[0]=async()=>null,names=loadPublicNames()){
    this.names=names;
    this.rpc=rpc;this.rate=historicalRate(rate);
  }
  private call(action:string,params:object={}) {return this.rpc({...params,action,scope:this.scope})}
  async setup(settings:Settings):Promise<Access> {
    this.settings=structuredClone(settings);
    this.scope=Object.freeze({account:settings.account,forum:settings.forum});
    // Use the same unique match and seller digest as watch.start and poll.
    const prices=this.settings.watchRules.flatMap(({criteria})=>{
      const price=this.watch(criteria)?.price;
      return price?[{criteria,rule:price.rule}]:[];
    });
    return this.call('setup',{pair:settings.pair,bot:settings.bot,prices});
  }
  grant():Promise<Access>{return this.call('grant')}
  async check(observe:()=>Promise<{count:number;members:string[]}>):Promise<Access>{
    const ticket=await this.call('begin');
    const data=await observe().catch(()=>null);
    const grant=await this.call('observe',{evidence:data?{...data,kind:'snapshot',ticket}:{kind:'unavailable',ticket}});
    if(active(grant))for(const [topic,name] of Object.entries(this.settings.topics))
      await this.call('topic',{topic,name,sequence:0,opened:true});
    return grant;
  }
  async controls(change:{paused:boolean;calendarEnabled:boolean}) {
    const {paused,calendarEnabled}=change;
    const saved=await this.call('controls',{paused,calendarEnabled});
    return saved.ownerPaused===paused && saved.calendarEnabled===calendarEnabled;
  }
  async admit(account:string,update:Record<string,unknown>,numberedChoice?:(text:string)=>boolean):Promise<TrustedTurn|null> {
    const input={account,update};
    const evidence=membershipChange(input,this.scope);
    if(evidence){await this.call('observe',{evidence});return null}
    const grant=await this.grant();
    const msg=update.message as Message & Record<string,any>;
    const closure=msg?.forum_topic_closed||msg?.general_forum_topic_hidden;
    const origin=admit(input,closure?{...grant,membershipPaused:false,ownerPaused:false}:grant);
    if(!origin || !Number.isSafeInteger(msg.date))return null;
    const {topic}=origin;
    const sequence=Number(origin.message);
    const name=msg.forum_topic_created?.name??msg.forum_topic_edited?.name;
    const reopened=msg.forum_topic_reopened||msg.general_forum_topic_unhidden;
    if(closure||name||reopened){
      this.plans.observe(origin,msg);
      await this.call('topic',{topic,sequence,name,opened:closure?false:reopened||msg.forum_topic_created?true:undefined});
      return null;
    }
    if(topic!=='general')await this.call('discover',{topic,sequence});
    if(await this.call('admit',{source:origin})!==true)return null;
    this.plans.observe(origin,msg,!!msg.voice);
    const sessionKey=`agent:hestia:telegram:group:${origin.forum}:topic:${topic==='general'?'1':topic}`;
    const turn=Object.freeze({origin:Object.freeze(origin),sessionKey});
    const original=structuredClone(msg);
    // Telegram can attach the topic creation service message to ordinary posts.
    // Never strip a participant reply, a quote, or another topic's root.
    const root=original.reply_to_message as Record<string,any>|undefined;
    if(topic!=='general'&&!original.quote&&root?.message_id===Number(topic)&&
       root.chat?.id===Number(origin.forum)&&typeof root.forum_topic_created?.name==='string'&&
       !root.text&&!root.caption)delete original.reply_to_message;
    this.turns.set(turn,original);
    this.availability.admit(turn);
    this.flights.observe(turn,msg,participantText(msg),this.names,{numberedChoice});
    return turn;
  }
  bindVoice(turn:TrustedTurn,media:MediaContext){
    const msg=this.turns.get(turn);
    const item=media.items[0];
    if(!msg?.voice || msg.text || msg.caption || msg.document || msg.photo || msg.video || msg.media_group_id ||
       msg.quote || msg.reply_to_message || media.clarify || media.items.length!==1 || item.expires<=now() ||
       !item.transcript.trim() || Object.entries(turn.origin).some(([k,v])=>item.origin[k as keyof Origin]!==v))return false;
    msg.text=item.transcript;
    this.voices.add(turn);
    this.flights.observe(turn,msg,participantText(msg),this.names,{verifiedVoice:true});
    this.plans.observe(turn.origin,msg);
    return true;
  }
  resolvePhotoChoice(turn:TrustedTurn,selected:boolean){
    if(this.turns.has(turn))this.flights.resolveChoice(turn,selected);
  }
  close(turn:TrustedTurn){
    this.resolvePhotoChoice(turn,false);
    this.flights.deferReply(turn,true);
    this.turns.delete(turn);
  }
  async ownerCancellation(turn:TrustedTurn):Promise<string|undefined>{
    const msg=this.turns.get(turn);
    if(!msg?.text||turn.origin.actor!==this.settings.pair[0]||msg.voice&&!this.voices.has(turn)||
       msg.quote||msg.reply_to_message||'external_reply' in msg||msg.document||msg.photo||msg.video||msg.caption||
       msg.media_group_id||participantText(msg)!==msg.text)return;
    try {
      return await cancelOccurrence(msg,async(op,args)=>{
        const grant=await this.grant();
        if(!active(grant)||!grant.calendarEnabled||grant.epoch!==turn.origin.epoch||grant.pair[0]!==turn.origin.actor||
           !this.availability.latestTurn(turn)||Math.abs(Date.now()-msg.date*1000)>600000)return denied;
        return this.execute(turn,op,args);
      });
    } catch {return 'Не удалось подтвердить удаление. Проверь календарь перед новой командой.'}
  }
  async observeAvailability(turn:TrustedTurn):Promise<Result|undefined>{
    const msg=this.turns.get(turn);
    if(!msg||msg.voice&&!this.voices.has(turn)||participantText(msg)!==(msg.text??''))return;
    try {return await this.availability.observe(turn,msg,(op,args)=>this.execute(turn,op,args))}
    catch {return {status:'unknown',data:{}}}
  }
  async current(turn:TrustedTurn,research?:Research){
    try {
      if(!this.turns.has(turn)||research?.current && await research.current()!==true)return false;
      return !!await this.call('resolve',{source:turn.origin})&&this.turns.has(turn)&&
        (!research?.current||await research.current()===true);
    } catch {return false;}
  }
  private watch(criteria:PublicCriteria){
    if(!publicQuery(criteria,new Map(Object.entries(this.settings.terms))))return;
    const matches=this.settings.watchRules.filter(row=>isDeepStrictEqual(row.criteria,criteria));
    if(matches.length!==1)return;
    if(criteria.kind==='series')return {rule:matches[0].rule,price:undefined};
    const price=priceOffer(matches[0],this.settings.terms);
    if(price)return {rule:price.rule,price};
  }
  private async execute(turn:TrustedTurn,op:string,input:Data,rule?:Rule,originalAt?:number):Promise<Result>{
    if(!this.turns.has(turn)||!input || Object.getPrototypeOf(input)!==Object.prototype ||
       Object.keys(input).some(k=>reserved.includes(k)))return denied;
    const {revision=0,...args}=structuredClone(input);
    if(originalAt!==undefined)args.originalAt=originalAt;
    const item=logicalItem(this.turns.get(turn)!,op,args);
    if(item===null)return {status:'clarify',data:{}};
    const cmd=command({v:1,source:turn.origin,op,item,revision,args});
    if(!await this.current(turn))return denied;
    if(op==='calendar.remove'&&!this.availability.latestTurn(turn))return denied;
    const quote=(op==='budget.add'||op==='budget.correct')&&!args.rate?
      await this.rate(args.currency as string,args.date as string):undefined;
    if(!this.turns.has(turn)||writes.some(write=>write===op) && !this.plans.current(turn.origin))return denied;
    const outcome=result(await this.call('invoke',{command:cmd,quote,rule}));
    if(op==='calendar.busy')this.availability.checked(turn,args,outcome);
    if(op==='context' && outcome.status==='ok') {
      const {facts}=topicContext(turn.origin,outcome.data.facts as Parameters<typeof topicContext>[1]);
      return {status:'ok',data:{facts,trip:outcome.data.trip??null,...this.plans.context(turn.origin)}};
    }
    return outcome;
  }
  async invoke(ctx:TrustedTurn|JobRef,op:Operation,args:Data):Promise<Result>{
    if(!operations.includes(op)||!('origin' in ctx)||!this.turns.has(ctx)||!this.allowed(ctx,op))return denied;
    try {
      const msg=this.turns.get(ctx)!;
      if(op.startsWith('reminder.') && op!=='reminder.list' &&
         (this.decisions.has(ctx)||this.plans.blocksReminder(ctx.origin,msg)))return denied;
      if(op==='calendar.busy'){
        const {start,end,duration}=args;
        if(Object.keys(args).some(key=>!['start','end','duration'].includes(key))||
           typeof start!=='number'||typeof end!=='number'||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=end||
           duration!==undefined&&(typeof duration!=='number'||!Number.isSafeInteger(duration)||duration<=0))return denied;
        const outcome=await this.execute(ctx,op,{start,end}).catch(():Result=>({status:'unknown',data:{}}));
        if(!this.decisions.has(ctx))this.plans.busy(ctx.origin,msg,args,outcome);
        if(outcome.status!=='ok')return outcome;
        const {busy,ownerCalendar,shared,reported}=outcome.data;
        const labels=participantLabels(this.settings.participantNames);
        const rows=(reported as {actor:string;start:number;end:number}[]).map(({actor,start,end})=>{
          const index=this.settings.pair.indexOf(actor);
          if(index<0)throw Error('Unknown speaker');
          return {name:labels[index],start,end};
        });
        return {status:'ok',data:{calendarOwner:labels[0],ownerCalendar,shared,reported:rows,busy,
          ...duration===undefined?{}:{firstGap:firstGap(start,end,duration,busy as number[][])}}};
      }
      if(op==='watch.start') {
        if(msg.quote || !/^(?:гестия[, ]+)?(?:следи|отслеживай|проверяй|сообщи когда|уведоми)\s/iu.test(msg.text?.trim()??''))return denied;
        if('rule' in args||msg.reply_to_message||msg.document||msg.video||msg.photo)return denied;
        const rule=this.watch(args.criteria as PublicCriteria)?.rule;
        if(!rule)return {status:'clarify',data:{}};
        return await this.execute(ctx,op,args,rule);
      }
      return await this.execute(ctx,op,args);
    } catch {return {status:'unknown',data:{}}}
  }
  calendarReply(turn:TrustedTurn){
    const reply=this.plans.reply(turn.origin)??(this.decisions.has(turn)?
      'Не удалось проверить результат записи события и напоминания.':undefined);
    // A flight edit can also withdraw a calendar offer. The calendar reply
    // owns the output, so include the revised summary and confirmation here.
    const clarification=reply&&this.flight(turn)?.clarify;
    return clarification?reply+'\n\n'+clarification:reply;
  }
  blocksReaction(turn:TrustedTurn):boolean{
    const msg=this.turns.get(turn);
    return this.calendarReply(turn)!==undefined||!!msg&&calendarIntent(msg)==='schedule';
  }
  async plan(turn:TrustedTurn,op:typeof writes[number],args:Data,io:DeliveryIO):Promise<Result>{
    const msg=this.turns.get(turn);
    if(!writes.includes(op)||!msg||!args||Object.getPrototypeOf(args)!==Object.prototype||!this.allowed(turn,op,args))return denied;
    // A discarded proposal must not claim the reminder's decision or reply.
    if(calendarIntent(msg)==='reminder')return denied;
    const previous=this.decisions.get(turn);
    if(previous)return previous.op===op && isDeepStrictEqual(previous.args,args) && await this.current(turn)?previous.result:denied;
    const input=structuredClone(args);
    const result=this.decide(turn,op,input,io).catch(():Result=>({status:'unknown',data:{}}));
    this.decisions.set(turn,{op,args:input,result});
    return result;
  }
  private async decide(turn:TrustedTurn,op:typeof writes[number],args:Data,io:DeliveryIO):Promise<Result>{
    if(!await this.current(turn))return denied;
    const grant=await this.grant();
    const msg=this.turns.get(turn);
    if(!msg)return denied;
    return this.plans.decide(turn.origin,msg,grant,op.split('.')[1] as 'create'|'move'|'cancel',args,{
      question:text=>deliver(turn.origin,[{kind:'text',text}],io,'question'),
      describe:ref=>this.call('event',{source:turn.origin,ref}),
      reminders:()=>this.invoke(turn,'reminder.list',{}),
      write:originalAt=>this.execute(turn,op,args,undefined,originalAt),
    });
  }
  participantText(turn:TrustedTurn){
    const msg=this.turns.get(turn);
    return msg?participantText(msg):'';
  }
  searchTerms(turn:TrustedTurn){
    return questionTerms(this.settings.terms,this.names,this.participantText(turn));
  }
  allowed(turn:TrustedTurn,op:string,args?:Data){
    if(this.flights.allows(turn,op))return true;
    if(op!=='reminder.list'&&!writes.some(write=>write===op))return false;
    const msg=this.turns.get(turn);
    if(!msg?.text||msg.quote||msg.reply_to_message||msg.caption||msg.document||msg.photo||msg.video||msg.media_group_id||
       participantText(msg)!==msg.text||Array.isArray(msg.entities)&&msg.entities.some(e=>e?.type==='code'||e?.type==='pre')||
       !this.plans.current(turn.origin))return false;
    // Plans retains a proposal only for assent. Once consumed, its decision
    // still needs the reminder read and may answer the same call again.
    const proposal=this.decisions.get(turn)??this.plans.context(turn.origin).proposal;
    return !!proposal&&typeof proposal==='object'&&'op' in proposal&&
      (op==='reminder.list'||op===proposal.op&&(!args||isDeepStrictEqual(args,proposal.args)));
  }
  flight(turn:TrustedTurn,ending=false){
    if(!this.turns.has(turn))return;
    if(ending)this.flights.deferReply(turn);
    return this.flights.flight(turn);
  }
  private filmCity(turn:TrustedTurn,term:string){
    // Catalogue keys can also name genres and rejected films. Apart from
    // the local city, require a verified place in the participant's question.
    if(term==='Томск')return true;
    for(const city of matchedNames(this.names,this.participantText(turn)))
      if(/^city_[a-z]{3}$/.test(city.key)&&city.term===term&&['в','во'].includes(city.previous))return true;
    return false;
  }
  private searchQuery(turn:TrustedTurn,criteria:SearchCriteria){
    if(!criteria||typeof criteria!=='object')return null;
    if('query' in criteria)
      return freeQuery(criteria,[...this.settings.pair,...(this.settings.participantNames??[])]);
    const terms=new Map(Object.entries(this.searchTerms(turn)));
    const query=publicQuery(criteria,terms);
    if(query&&criteria.kind==='film'&&(criteria.subjects.length!==1||criteria.month!==undefined||
      !this.filmCity(turn,terms.get(criteria.subjects[0])!)))return null;
    return query;
  }
  async search(turn:TrustedTurn,criteria:SearchCriteria,research:Research|undefined,signal:AbortSignal):Promise<Result>{
    if(!await this.current(turn,research))return denied;
    const flight=this.flights.flight(turn,!signal.aborted);
    // A pending flight owns the turn even when its query is still incomplete.
    const query=flight?flight.query:this.searchQuery(turn,criteria);
    if(!query)return {status:'clarify',data:{}};
    if(signal.aborted)return {status:'failed',data:{}};
    const current=async()=>!signal.aborted&&await this.current(turn,research)&&!signal.aborted&&this.flights.current(turn);
    let evidence=null;
    if(research&&!signal.aborted){
      const deadline=Promise.withResolvers<null>();
      const cancel=()=>deadline.resolve(null);
      signal.addEventListener('abort',cancel,{once:true});
      // Link ranking and search snippets also use sourcesFor. Only the page
      // readers mark opened sources, and citations retain their object identity.
      const guard:Guard={current,signal,citedAnswer,sourcesFor};
      const opened=!flight&&criteria.kind==='film'?new Set<ResearchSource>():undefined;
      if(opened)guard.sourcesFor=(rows,provenance)=>{
        const sources=sourcesFor(rows);
        // Deduplication or source limits can hide a cancellation. Skip holes
        // left by unreachable DuckDuckGo results when counting opened pages.
        if(provenance==='opened'&&Array.isArray(rows)&&rows.filter(Boolean).length===sources.length)
          for(const source of sources)opened.add(source);
        return sources;
      };
      try {
        const found=await Promise.race([research(query,guard),deadline.promise]);
        if(!opened)evidence=found;
        else if(found?.sources.length&&found.sources.every(source=>opened.has(source)))
          evidence=filmEvidence(found,opened);
      }
      catch { /* No fallback, even for a transient provider failure. */ }
      finally {signal.removeEventListener('abort',cancel)}
    }
    if(!this.flights.finish(turn)||!await this.current(turn,research))return denied;
    return evidence&&!signal.aborted?{status:'ok',data:evidence}:{status:'failed',data:{}};
  }
  async poll(provider:PollProvider,dispatch?:()=>Promise<void>){
    for(const {criteria,source,rule} of await this.call('polls')){
      try {
        let observation:unknown={};
        const watch=this.watch(criteria);
        const live=()=>!provider.signal?.aborted&&(!provider.live||provider.live());
        const current=async()=>live()&&await this.call('pollCurrent',{source})===true&&live();
        let research:PriceResearch|undefined,signal:AbortSignal|undefined;
        if(watch&&isDeepStrictEqual(watch.rule,rule)&&await current()){
          try {
            let raw:unknown;
            const price=watch.price;
            if(price){
              research=provider.research?.();
              const timeout=AbortSignal.timeout(30000);
              signal=provider.signal?AbortSignal.any([provider.signal,timeout]):timeout;
              raw=await research?.(price.query,{current,signal,sourcesFor:price.sourcesFor,
                citedAnswer:(raw,pages)=>price.observation(raw,pages,now())});
            } else raw=await provider.observe(criteria,rule);
            if(raw&&typeof raw==='object'&&'rule' in raw&&isDeepStrictEqual(raw.rule,rule)&&
                Buffer.byteLength(JSON.stringify(raw))<=8192)observation=raw;
          } catch { /* Missing evidence backs off without replacing a reliable quote. */ }
        }
        if(await current()){
          const authority=research?.authority?.();
          const valid=()=>live()&&!signal?.aborted&&(!watch?.price||
            (!!authority&&research?.current?.()===true&&research.authority()===authority));
          if(!valid())observation={};
          const report=await this.call('report',{source,observation});
          if(!report.data?.comparable||!valid())continue;
          const outcome=await this.rpc({action:'acceptReport',scope:this.scope,source,observation,authority},valid);
          if(outcome.data?.queued&&valid())await dispatch?.();
        }
      } catch { /* An unresolved lease can expire independently of later polls. */ }
    }
  }
  due():Promise<{source:JobRef;text:string;authority?:string}[]>{return this.call('due')}
  reconcile(){return this.call('reconcile')}
  suggest(epoch:number,idea:Data){return this.call('suggest',{epoch,idea})}
  decode(source:Origin,mime:string,data:string){return this.call('decode',{source,mime,data})}
  delivery(send:DeliveryIO['send']):DeliveryIO {
    const pending=new WeakMap<Source,object>();
    return {send,grant:()=>this.grant(),resolve:source=>this.call('resolve',{source}),
      claim:async(source,index,part,target,slot)=>{
        const packet={worker:randomBytes(32).toString('hex'),command:command({v:1,source,op:'output',item:`${slot}:${index}`,
          revision:0,args:{part,topic:target.topic}})};
        const claim=await this.call('claim',packet);
        if(claim!=='claimed')return result(claim);
        pending.set(source,packet);return 'claimed';
      },
      submit:async source=>await this.call('submit',pending.get(source))===true,
      settle:async(source,_,outcome)=>{await this.call('settle',{...pending.get(source),outcome});pending.delete(source)},
    };
  }
}
