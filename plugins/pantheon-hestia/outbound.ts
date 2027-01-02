import {active} from './admission.ts';
import {command,type Access,type JobRef,type Origin,type Result,type Scope,type TrustedTurn} from './contracts.ts';
import {formatReply,type ReplyEntity} from './formatting.ts';

export type Part = {kind:'text';text:string} | {kind:'voice'|'photo';ref:string} | {kind:'reaction';emoji:string};
export type OutgoingPart = Part & {entities?:ReplyEntity[]};
type Source = Origin | JobRef;
type Target = Scope & {topic:string;message?:string};
type Route = Scope & {topic:string;epoch:number;open:boolean;current:boolean};
export type DeliveryIO = {
  grant:(source:Source)=>Promise<Access>;
  resolve:(source:Source)=>Promise<Route|null>;
  claim:(source:Source,index:number,part:Part,target:Target,slot:'part'|'question')=>Promise<'claimed'|Result>;
  submit:(source:Source,index:number,part:Part,target:Target)=>Promise<boolean>;
  settle:(source:Source,index:number,outcome:Result)=>Promise<void>;
  send:(target:Target,part:OutgoingPart)=>Promise<'sent'|'failed'|'unknown'|{sent:number}>;
};

const textLimit = 4096;

function validPart(part:Part) {
  if (!part || Object.getPrototypeOf(part) !== Object.prototype || Object.keys(part).length !== 2) return false;
  switch (part.kind) {
    case 'text': return typeof part.text === 'string' && part.text.length <= textLimit && !!part.text.trim() &&
      !['NO_REPLY','REPLY_SKIP'].includes(part.text.trim());
    case 'photo': case 'voice': return typeof part.ref === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(part.ref);
    case 'reaction': return typeof part.emoji === 'string' && ['👍','❤','🔥','👏','😁','🤔','🎉','🤗'].includes(part.emoji);
    default: return false;
  }
}

async function destination(source:Source,io:DeliveryIO):Promise<Target|null> {
  const {account,forum} = 'scope' in source ? source.scope : source;
  const route = await io.resolve(source);
  if (!route || route.current !== true || route.open !== true || route.account !== account || route.forum !== forum ||
      route.epoch !== source.epoch || typeof route.topic !== 'string' || (route.topic !== 'general' && (!/^[1-9][0-9]*$/.test(route.topic) ||
        !Number.isSafeInteger(Number(route.topic)) || Number(route.topic) < 2))) return null;
  const grant = await io.grant(source);
  if (!active(grant) || grant.account !== account || grant.forum !== forum || grant.epoch !== source.epoch) return null;
  if ('actor' in source) {
    if (!grant.pair.includes(source.actor) || route.topic !== source.topic) return null;
    return {account,forum,topic:source.topic,message:source.message};
  }
  return {account,forum,topic:route.topic};
}

const denied:Result = {status:'denied',data:{}};
const unknown:Result = {status:'unknown',data:{}};

export async function deliver(source:Source, parts:Part[], io:DeliveryIO,slot:'part'|'question'='part'):Promise<Result> {
  try { command({v:1,source,op:'output',item:'batch',revision:0,args:{}}); }
  catch { return denied; }
  if (!Array.isArray(parts) || !parts.length || parts.length > 16 || !Array.from(parts).every(validPart) ||
      (parts.some(p=>p.kind==='photo') && ('scope' in source||slot!=='part')) ||
      (parts.some(p=>p.kind==='reaction') && (parts.length !== 1 || 'scope' in source))) return denied;
  const batch = structuredClone(parts);
  const fixed = structuredClone(source);
  // Receipts use the visible text. Only the transport gets derived formatting.
  const formatting = new Map<Part,ReplyEntity[]>();
  if ('actor' in fixed && slot === 'part') {
    for (const part of batch) if (part.kind === 'text') {
      const {text,entities} = formatReply(part.text,textLimit);
      part.text = text;
      if (!validPart(part)) return denied;
      if (entities.length) formatting.set(part,entities);
    }
  }
  try {
    const target = await destination(fixed,io);
    if (!target) return denied;
    let messageId:number|undefined;
    for (const [index,part] of batch.entries()) {
      const claim = await io.claim(fixed,index,part,target,slot);
      if (claim !== 'claimed') {
        if (claim.status !== 'ok') return claim;
        if (claim.data.sent !== 1) return unknown;
        if(typeof claim.data.messageId==='number')messageId=claim.data.messageId;
        continue;
      }
      if ((await destination(fixed,io))?.topic !== target.topic) {
        await io.settle(fixed,index,denied);
        return denied;
      }
      if (await io.submit(fixed,index,part,target) !== true) return denied;
      if ((await destination(fixed,io))?.topic !== target.topic) {
        await io.settle(fixed,index,denied);
        return denied;
      }
      const entities = formatting.get(part);
      const status = await io.send(target,entities ? {...part,entities} : part);
      messageId=typeof status==='object' && Number.isSafeInteger(status.sent) && status.sent>0?status.sent:undefined;
      const outcome:Result = status === 'sent' || messageId ? {status:'ok',data:{sent:1,...(messageId && {messageId})}} :
        status === 'failed' ? {status:'failed',data:{}} : unknown;
      await io.settle(fixed,index,outcome);
      if (outcome.status !== 'ok') return outcome;
    }
    return {status:'ok',data:{sent:batch.length,...(batch.length===1 && messageId && {messageId})}};
  } catch {
    // The durable submitted state already fences retries after a transport exception.
    return unknown;
  }
}

type Native = {accountId?:string;sessionKey?:string;to?:string;threadId?:number|string;kind?:string;
  payload?:Record<string,unknown>;context?:{accountId?:string;conversationId?:string;sessionKey?:string}};

// Consume native text in the same receipted lane as explicit responses. Never
// let the original payload (or subsequent hook rewrites) continue to transport.
export function nativeOutbound(bound:(input:Native)=>Promise<TrustedTurn|null>,io:DeliveryIO) {
  return async (stage:'reply'|'message',input:Native) => {
    const turn = await bound(input);
    if (!turn || !input.payload || (stage==='reply' && input.kind && input.kind !== 'final')) return false;
    const {origin,sessionKey} = turn;
    const ctx = input.context;
    const thread = origin.topic === 'general' ? '1' : origin.topic;
    const to = input.to ?? ctx?.conversationId;
    const addresses = [origin.forum,`${origin.forum}:topic:${thread}`,`telegram:group:${origin.forum}:topic:${thread}`];
    if (sessionKey !== `agent:hestia:telegram:group:${origin.forum}:topic:${thread}` ||
        (input.sessionKey ?? ctx?.sessionKey) !== sessionKey || (input.accountId ?? ctx?.accountId) !== origin.account ||
        (ctx?.sessionKey !== undefined && ctx.sessionKey !== sessionKey) ||
        (ctx?.accountId !== undefined && ctx.accountId !== origin.account) ||
        (ctx?.conversationId !== undefined && !addresses.includes(ctx.conversationId)) || !addresses.includes(to ?? '') ||
        (input.threadId != null && String(input.threadId) !== thread) ||
        (stage === 'message' && input.threadId == null && to === origin.forum && thread !== '1')) return false;
    const {text} = input.payload;
    if (typeof text === 'string' && Object.keys(input.payload).every(k=>k==='text')) {
      await deliver(origin,[{kind:'text',text}],io);
    }
    return false;
  };
}
