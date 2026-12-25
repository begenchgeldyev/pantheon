// Disposable patched OpenClaw only. Drive its actual Telegram admission and gateway dispatcher.
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {createImageRpcFixture} from './native-image-rpc.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dist=join(process.env.PANTHEON_FIXTURE_PACKAGE,'dist');
registerHooks({
  load(url,context,next) {
    const result=next(url,context);
    if(url.endsWith('/plugin-sdk/media-runtime.js'))
      return {...result,source:String(result.source).replace('as transcribeFirstAudio,','as originalTranscribeFirstAudio,')+'\nasync function transcribeFirstAudio(){return "Модели";}'};
    if(url.endsWith('/bot-message-B569oFnK.mjs'))
      return {...result,source:String(result.source)+'\nexport { buildTelegramMessageContext };'};
    if(url.endsWith('/agent-runner-run-3xhrTB12.mjs'))
      return {...result,source:String(result.source)+'\nexport { prepareReplyAgentPayloads, resolveFollowupDeliveryDecision, resolveFollowupCompletion, handleReplyAgentRunError, handleAgentExecutionError };'};
    if(url.endsWith('/embedded-agent-BgECZgbU.mjs'))
      return {...result,source:String(result.source)+'\nexport { completeEmbeddedRun, resolveEmbeddedRunTerminalTimeout };'};
    if(url.endsWith('/transport-status-DiKPKDxR.mjs'))
      return {...result,source:String(result.source)+'\nexport { createTelegramCallbackRouter };'};
    if(url.endsWith('/sessions-spawn-tool-COq67gBu.mjs'))
      return {...result,source:String(result.source).replace('function createSessionsSendTool(opts) {',
        'function createSessionsSendTool(opts) { opts={callGateway:globalThis.fixtureGateway,...opts};')};
    return result;
  },
  resolve(spec,context,next) {
    return next(['./controls','./notes'].includes(spec) && context.parentURL?.endsWith('/pantheon-dialogue/index.ts') ? spec+'.ts' : spec,context);
  },
});
const {buildTelegramMessageContext,y:synthetic}=await import(join(dist,'bot-message-B569oFnK.mjs'));
const {S:normalizeForum}=await import(join(dist,'helpers-i7DpkAy4.mjs'));
const {n:dispatch}=await import(join(dist,'dispatch-from-config-iu2vUte6.mjs'));
const {a:initialize}=await import(join(dist,'hook-runner-global-BPBF8O1X.mjs'));
const {C:activate}=await import(join(dist,'runtime-DbAbpcIy.mjs'));
const {t:empty}=await import(join(dist,'registry-empty-mS6HujHb.mjs'));
const {Dialogue}=await import('../plugins/pantheon-dialogue/index.ts');
const {r:setRuntime}=await import(join(dist,'runtime-DafGL1dY.mjs'));
const {t:createRuntime}=await import(join(dist,'runtime-D5-O49JR.mjs'));

// The embedded SDK can finish silently while the outer Telegram runner still
// creates an interactive failure. Exercise both immediate and queued decisions.
async function repliesFor(result,terminalFailurePayload,{agentId='zeus',channel='telegram',chatType='direct',senderId='123',chatId='123',senderIsOwner=true,inputChannel=channel,inputProvenance,ownerAllowFrom=['telegram:123'],strandedReplyRetry,sourceReplyDeliveryMode,rejected}={}) {
  const {prepareReplyAgentPayloads,resolveFollowupDeliveryDecision}=await import(join(dist,'agent-runner-run-3xhrTB12.mjs'));
  const {t:stateKey}=await import(join(dist,'reply-operation-run-state-BQata21S.mjs'));
  const {n:bindReplyInputChannel}=await import(join(dist,'host-private-capabilities-eTr803c9.mjs'));
  const cfg={commands:{ownerAllowFrom}};
  const queued={originatingChannel:channel,originatingChatType:chatType,originatingTo:`${channel}:${chatId}`,originatingChatId:chatId,strandedReplyRetry,
    run:{agentId,messageProvider:channel,chatType,senderId,senderIsOwner,inputProvenance,sourceReplyDeliveryMode,terminalReplyExpectation:'required',verboseLevelOverride:'off'}};
  if(inputChannel)bindReplyInputChannel(queued.run,inputChannel);
  const outcome={kind:'settled',status:terminalFailurePayload?'failed':'ok',result,terminalFailurePayload};
  const accounting={runResult:result,terminalFailurePayload,payloadArray:result.payloads??[],configuredFallbackModel:{},sessionModel:{},fallbackAttempts:[],fallbackTransition:{}};
  const signals=[],state={};
  const immediate=await prepareReplyAgentPayloads({accounting,context:{cfg,followupRun:queued,execution:outcome,
    ...(strandedReplyRetry?{sessionKey:'agent:zeus:telegram:direct:123',storePath:join(tmpdir(),'stranded-fixture.json')}:{}),
    sessionCtx:{ChatType:chatType,OriginatingChannel:channel,OriginatingTo:queued.originatingTo},replyToChannel:channel,
    typingSignals:{signalRunStart(){}},replyMediaContext:{normalizePayload:p=>p},returnWithQueuedFollowupDrain:p=>p,
    replyOperation:{retainFailureUntilComplete(){},fail(kind){signals.push(kind);}},
    opts:{[stateKey]:state,sourceReplyDeliveryMode,onObservedReplyDelivery(){signals.push('observed');},onDeliberateSilentTerminalReply(){signals.push('silent');}}}});
  const followup=await resolveFollowupDeliveryDecision({accounting,turn:{config:cfg,queued,session:{current(){}}},execution:{outcome:rejected??outcome}});
  return {immediate:immediate.guardedReplyPayloads??[immediate.value].filter(Boolean),signals,followup,completion:state.replyCompletion};
}

test('only a verified private Telegram owner turn to Zeus drops the missing-reply notice',async()=>{
  for(const payloads of [[],[{text:'NO_REPLY'}],[{text:'  '}]]) {
    const result={payloads,sourceReplyDeliveryState:'missing'};
    assert.deepEqual(await repliesFor(result),{immediate:[],signals:['silent'],followup:{kind:'suppress',reason:'silent'},
      completion:{expectation:'optional',outcome:'silent'}});
  }
  for(const scope of [{senderId:'321',chatId:'321'},{chatId:'321'},{ownerAllowFrom:['123']},{senderIsOwner:false},{chatType:'group'},{agentId:'main'},
    {channel:'slack'},{inputChannel:null},{inputProvenance:{kind:'inter_session'}}]) {
    const reply=await repliesFor({payloads:[{text:'NO_REPLY'}],sourceReplyDeliveryState:'missing'},undefined,scope);
    assert.deepEqual(reply.signals,['run_failed']);
    assert.deepEqual(reply.completion,{expectation:'required',outcome:'missing'});
    assert.equal(reply.immediate[0].isError,true);
    assert.equal(reply.followup.kind,'deliver');
    assert.equal(reply.followup.payloads[0].isError,true);
  }
});

test('Zeus preserves replies, task explanations and source delivery custody',async()=>{
  for(const text of ['Ответ специалиста.','Не удалось перенести встречи: календарь отклонил изменения.']) {
    const answer=await repliesFor({payloads:[{text}],sourceReplyDeliveryState:'missing'});
    assert.deepEqual(answer.immediate.map(p=>p.text),[text]);
    assert.deepEqual(answer.followup.payloads.map(p=>p.text),[text]);
    assert.deepEqual(answer.signals,[]);
  }
  for(const sourceReplyDeliveryState of ['delivered','pending']) {
    const reply=await repliesFor({payloads:[],sourceReplyDeliveryState});
    assert.deepEqual(reply.completion,{expectation:'required',outcome:sourceReplyDeliveryState});
    assert.deepEqual(reply.immediate,[]);
    assert.deepEqual(reply.signals,sourceReplyDeliveryState==='delivered'?['observed']:[]);
    assert.equal(reply.followup.kind,'suppress');
  }
});

test('a settled crash with unknown effects keeps the failure internal',async()=>{
  const {o:buildFailure}=await import(join(dist,'agent-runner-failure-reply-CxNfPykt.mjs'));
  const {resolveFollowupCompletion}=await import(join(dist,'agent-runner-run-3xhrTB12.mjs'));
  const terminalFailure=buildFailure({replyExpectation:'required'});
  const result={meta:{error:{kind:'incomplete_turn',message:'Provider stopped after an unconfirmed write'}},sourceReplyDeliveryState:'missing'};
  assert.equal(resolveFollowupCompletion({kind:'settled',status:'failed',result,terminalFailurePayload:terminalFailure}).kind,'failed');
  const silent=await repliesFor(result,terminalFailure);
  assert.deepEqual(silent.immediate,[]);
  assert.equal(silent.followup.kind,'suppress');
  assert.deepEqual(silent.completion,{expectation:'optional',outcome:'silent'});
  assert.deepEqual(silent.signals,['silent']);
  const text='Календарь отклонил изменение.';
  const answer=await repliesFor({...result,payloads:[{text,isError:true}]},terminalFailure);
  assert.deepEqual(answer.immediate.map(p=>p.text),[text]);
  assert.deepEqual(answer.followup.payloads.map(p=>p.text),[text]);
  for(const sourceReplyDeliveryState of ['pending','delivered']) {
    const reply=await repliesFor({...result,sourceReplyDeliveryState},terminalFailure);
    assert.deepEqual(reply.completion,{expectation:'required',outcome:sourceReplyDeliveryState});
    assert.deepEqual(reply.immediate,[]);
    assert.deepEqual(reply.signals,sourceReplyDeliveryState==='delivered'?['observed']:[]);
    assert.equal(reply.followup.kind,'suppress');
  }
  const other=await repliesFor(result,terminalFailure,{senderIsOwner:false});
  assert.equal(other.immediate[0].text,terminalFailure.text);
  assert.equal(other.followup.payloads[0].text,terminalFailure.text);
});

test('embedded unfinished-tool timeout and incomplete-turn copy stay internal',async()=>{
  const {completeEmbeddedRun,resolveEmbeddedRunTerminalTimeout}=await import(join(dist,'embedded-agent-BgECZgbU.mjs'));
  const {r:terminalOutcome}=await import(join(dist,'agent-run-terminal-outcome-DnMwCZEv.mjs'));
  const {o:buildFailure}=await import(join(dist,'agent-runner-failure-reply-CxNfPykt.mjs'));
  const terminalFailure=buildFailure({replyExpectation:'required'});
  const terminal={kind:'timeout',phase:'tool_execution',source:'run_budget'};
  const timeout=resolveEmbeddedRunTerminalTimeout({terminalPrepared:{replyDeliveryState:'missing',timedOutDuringPrompt:false},
    attempt:{terminal,sourceReplyDeliveryState:'missing'},terminalState:{outcome:terminalOutcome({terminal})},
    resolveReplayInvalid:()=>true,setTerminalLifecycleMeta(){},startedAtMs:Date.now()});
  assert.equal(timeout.meta.timeoutPhase,'tool_execution');
  assert.equal(timeout.meta.modelFallbackStopReason,'agent_run_terminal_timeout');
  const complete=async terminalToolPresentation=>(await completeEmbeddedRun({incompleteTurnText:'Unconfirmed write',terminalToolPresentation,
    attempt:{terminal:{kind:'ok'},sourceReplyDeliveryState:'missing',assistantTexts:[]},terminalState:{outcome:{status:'ok'}},
    runParams:{},prepared:{replyDeliveryState:'missing'},resolveReplayInvalid:()=>true,setTerminalLifecycleMeta(){},startedAtMs:Date.now()})).result;
  for(const [kind,result] of [['unfinished tool timeout',timeout],['incomplete turn',await complete()]]) {
    assert.equal(result.meta.error.kind,'incomplete_turn');
    const owner=await repliesFor(result,terminalFailure);
    assert.deepEqual(owner.immediate,[],kind);
    assert.equal(owner.followup.kind,'suppress',kind);
    const other=await repliesFor(result,terminalFailure,{senderIsOwner:false});
    assert.equal(other.immediate[0].text,result.meta.error.message);
    assert.equal(other.followup.payloads[0].text,result.meta.error.message);
    const text='Календарь отклонил изменение.';
    const answer=await repliesFor({...result,payloads:[...result.payloads,{text,isError:true}]},terminalFailure);
    assert.deepEqual(answer.immediate.map(p=>p.text),[text]);
    assert.deepEqual(answer.followup.payloads.map(p=>p.text),[text]);
  }
  const text='Календарь отклонил изменение.';
  const authored=await repliesFor(await complete(text),terminalFailure);
  assert.deepEqual(authored.immediate.map(p=>p.text),[text]);
  assert.deepEqual(authored.followup.payloads.map(p=>p.text),[text]);
});

test('accepted exceptions stay failed without boilerplate and actionable rejections survive',async()=>{
  const {handleReplyAgentRunError,handleAgentExecutionError,resolveFollowupCompletion}=await import(join(dist,'agent-runner-run-3xhrTB12.mjs'));
  const {n:bindReplyInputChannel}=await import(join(dist,'host-private-capabilities-eTr803c9.mjs'));
  const {t:stateKey}=await import(join(dist,'reply-operation-run-state-BQata21S.mjs'));
  const cfg={commands:{ownerAllowFrom:['telegram:123']}};
  const makeTurn=senderIsOwner=>{
    const run={agentId:'zeus',senderId:'123',senderIsOwner,terminalReplyExpectation:'required'};
    bindReplyInputChannel(run,'telegram');
    return {originatingChannel:'telegram',originatingChatType:'direct',originatingChatId:'123',run};
  };
  const error=new Error('Unconfirmed write');
  const failures=[];
  const replyOperation={abortSignal:new AbortController().signal,fail:(kind,cause)=>failures.push([kind,cause])};
  const state={},outcomes=[];
  const immediate=async (senderIsOwner,userTurnAccepted)=>handleReplyAgentRunError(error,{cfg,followupRun:makeTurn(senderIsOwner),
    userTurnAccepted,opts:{[stateKey]:state,onAgentRunTerminalOutcome:outcome=>outcomes.push(outcome)},resolveVisibleReplyDelivery:async()=>false,replyExpectation:'required',
    replyOperation,returnWithQueuedFollowupDrain:payload=>payload,sessionCtx:{ChatType:'direct'}});
  assert.equal((await immediate(false,true)).isError,true);
  assert.equal(state.suppressTerminalFailureFallback,undefined);
  assert.equal(await immediate(true,true),undefined);
  assert.equal(state.suppressTerminalFailureFallback,true);
  assert.deepEqual(outcomes,['failed']);
  await assert.rejects(()=>immediate(true,false),error);
  const internal=await handleAgentExecutionError({turn:{cfg,followupRun:makeTurn(true),replyOperation,sessionCtx:{ChatType:'direct'}},
    error,state:{pendingLifecycleTerminal:{backstop:{emit(){}}}},modelPatch:{async fail(){}},timing:{logIfSlow(){}}});
  const rejected={kind:'rejected',payload:internal.payload};
  assert.equal(resolveFollowupCompletion(rejected).kind,'failed');
  const result={sourceReplyDeliveryState:'missing'};
  assert.equal((await repliesFor(result,undefined,{rejected,senderIsOwner:false})).followup.payloads[0].text,internal.payload.text);
  assert.equal((await repliesFor(result,undefined,{rejected})).followup.kind,'suppress');
  assert.deepEqual(failures,Array.from({length:4},()=>['run_failed',error]));
  const text='Передача отклонена.';
  const actionable={kind:'rejected',payload:{text,isError:true}};
  assert.deepEqual((await repliesFor(result,undefined,{rejected:actionable})).followup.payloads.map(p=>p.text),[text]);
});

test('classified provider timeout stays internal only for accepted owner turns',async()=>{
  const {handleReplyAgentRunError,handleAgentExecutionError,resolveFollowupCompletion}=await import(join(dist,'agent-runner-run-3xhrTB12.mjs'));
  const {n:FailoverError}=await import(join(dist,'error-Bcp4ZyOv.mjs'));
  const {n:bindReplyInputChannel}=await import(join(dist,'host-private-capabilities-eTr803c9.mjs'));
  const {t:stateKey}=await import(join(dist,'reply-operation-run-state-BQata21S.mjs'));
  const cfg={commands:{ownerAllowFrom:['telegram:123']}};
  for(const reason of ['timeout','model_not_found']) {
    const error=new FailoverError('Fixture provider failure',{reason,provider:'fixture',model:'fixture'});
    const diagnostics=[];
    const replyOperation={abortSignal:new AbortController().signal,fail:(...args)=>diagnostics.push(args)};
    const makeTurn=senderIsOwner=>{
      const run={agentId:'zeus',senderId:'123',senderIsOwner,terminalReplyExpectation:'required'};
      bindReplyInputChannel(run,'telegram');
      return {originatingChannel:'telegram',originatingChatType:'direct',originatingChatId:'123',run};
    };
    const sessionCtx={ChatType:'direct'};
    const immediate=async (senderIsOwner,userTurnAccepted)=>{
      const state={},outcomes=[];
      const payload=await handleReplyAgentRunError(error,{cfg,followupRun:makeTurn(senderIsOwner),userTurnAccepted,sessionCtx,replyOperation,
        opts:{[stateKey]:state,onAgentRunTerminalOutcome:outcome=>outcomes.push(outcome)},resolveVisibleReplyDelivery:async()=>false,
        replyExpectation:'required',returnWithQueuedFollowupDrain:payload=>payload});
      return {payload,state,outcomes};
    };
    const other=await immediate(false,true);
    assert.equal(other.payload.isError,true);
    assert.deepEqual((await immediate(true,false)).payload,other.payload);
    const owner=await immediate(true,true);
    const execution=await handleAgentExecutionError({turn:{cfg,followupRun:makeTurn(true),replyOperation,sessionCtx},
      error,state:{pendingLifecycleTerminal:{backstop:{emit:(...args)=>diagnostics.push(args)}}},
      modelPatch:{async fail(cause){diagnostics.push(['model_patch',cause]);}},timing:{logIfSlow(){}}});
    const rejected={kind:'rejected',payload:execution.payload};
    const result={sourceReplyDeliveryState:'missing'};
    assert.equal(resolveFollowupCompletion(rejected).kind,'failed');
    const otherQueued=(await repliesFor(result,undefined,{rejected,senderIsOwner:false})).followup;
    assert.equal(otherQueued.kind,'deliver');
    assert.deepEqual(otherQueued.payloads,[rejected.payload]);
    const ownerQueued=(await repliesFor(result,undefined,{rejected})).followup;
    assert.deepEqual(diagnostics,[...Array.from({length:3},()=>['run_failed',error]),['error',error],['run_failed',error],['model_patch',error]]);
    if(reason==='timeout') {
      assert.deepEqual([owner.payload,owner.state.suppressTerminalFailureFallback,owner.outcomes,ownerQueued.kind],
        [undefined,true,['failed'],'suppress']);
    } else {
      assert.deepEqual(owner.payload,other.payload);
      assert.deepEqual(ownerQueued,otherQueued);
    }
  }
});

test('owner waiting and stranded-delivery notices are not task replies',async()=>{
  for(const pending of [{yielded:true},{continuationPending:true}]) {
    const result={meta:pending,sourceReplyDeliveryState:'missing'};
    const waiting=await repliesFor(result);
    assert.deepEqual(waiting.completion,{expectation:'required',outcome:'pending'});
    assert.deepEqual(waiting.immediate,[]);
    assert.equal(waiting.followup.kind,'suppress');
    assert.deepEqual(waiting.signals,[]);
    const other=await repliesFor(result,undefined,{senderIsOwner:false});
    assert.equal(other.immediate.length,1);
    assert.equal(other.followup.kind,'deliver');
  }
  const text='Проверка продолжается.';
  const yielded={meta:{yielded:true,yieldAcknowledgment:text},sourceReplyDeliveryState:'missing'};
  const explicit=await repliesFor(yielded);
  assert.deepEqual(explicit.completion,{expectation:'required',outcome:'pending'});
  assert.deepEqual(explicit.immediate,[]);
  assert.equal(explicit.followup.kind,'suppress');
  const otherYield=await repliesFor(yielded,undefined,{senderIsOwner:false});
  assert.deepEqual(otherYield.immediate.map(p=>p.text),[text]);
  assert.deepEqual(otherYield.followup.payloads.map(p=>p.text),[text]);
  const child={runId:'child-run',childSessionKey:'agent:zeus:subagent:child',expectsCompletionMessage:true};
  const childYield=await repliesFor({...yielded,acceptedSessionSpawns:[child]});
  assert.deepEqual(childYield.immediate,[]);
  assert.equal(childYield.followup.kind,'suppress');
  const result={sourceReplyDeliveryState:'missing'};
  const scope={strandedReplyRetry:true,sourceReplyDeliveryMode:'message_tool_only'};
  const retry=await repliesFor(result,undefined,scope);
  assert.deepEqual(retry.immediate,[]);
  assert.deepEqual(retry.completion,{expectation:'optional',outcome:'silent'});
  assert.equal(retry.followup.kind,'suppress');
  const other=await repliesFor(result,undefined,{...scope,senderIsOwner:false});
  assert.equal(other.immediate[0].isStatusNotice,true);
  assert.equal(other.followup.payloads[0].isStatusNotice,true);
  const original=await repliesFor({...result,meta:{finalAssistantVisibleText:'Результат проверки. '.repeat(30)}},undefined,{sourceReplyDeliveryMode:'message_tool_only'});
  assert.equal(original.followup.kind,'retry-source-delivery');
  assert.ok(original.followup.run.toolsAllow.every(tool=>tool==='message'));
});

test('spooled owner controls, Telegram Reply through all three agents and calendar deduplication',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gateway-'));
  t.after(()=>{delete process.env.PANTHEON_PROFILE_FILE;rmSync(dir,{recursive:true,force:true});});
  const file=process.env.PANTHEON_PROFILE_FILE=join(dir,'profiles.json');
  const p={connectionId:'team',generation:'first',provider:'cliproxy-gpt',route:'pantheon-team-astra',model:'gpt-6.3-astra',effort:'high'};
  writeFileSync(file,JSON.stringify({version:1,revision:1,profiles:{zeus:p,main:p,seneca:p}}),{mode:0o600});
  const inventory=[{id:'team',generation:'first',name:'GPT Team',models:[{...p,tools:true,images:true,efforts:['high']}]},
    {id:'kimi',generation:'a',name:'Kimi Pro',models:[]}];
  const saveInventory=()=>writeFileSync(join(dir,'connections.json'),JSON.stringify(inventory),{mode:0o600});
  saveInventory();
  const cfg={commands:{ownerAllowFrom:['telegram:123']},agents:{entries:{zeus:{default:true},main:{},seneca:{}}},
    bindings:[{agentId:'zeus',match:{channel:'telegram',accountId:'default'}}],
    session:{},channels:{telegram:{allowFrom:['123'],dmPolicy:'allowlist'}}};
  const registry=empty();
  const plugin=new Dialogue('default',()=> '123',async()=> '');
  registry.channels.push({plugin:{id:'telegram',meta:{},config:{},capabilities:{chatTypes:['direct']}}});
  registry.typedHooks.push({pluginId:'pantheon-dialogue',hookName:'before_dispatch',handler:plugin.dispatch.bind(plugin)});
  activate(registry);initialize(registry);
  setRuntime(createRuntime());
  const message={message_id:1234,date:Math.floor(Date.now()/1000),chat:{type:'private',id:123},from:{id:123,is_bot:false,first_name:'Test'},text:'Подписки'};
  const prompts=[],responses=[];
  const bot={api:{getChat:async()=>({}),answerCallbackQuery:async()=>true,editMessageReplyMarkup:async()=>true,
    async sendMessage(id,text,opts){assert.equal(id,123);if(opts?.reply_markup)prompts.push(opts.reply_markup.inline_keyboard);else responses.push(text);return {message_id:55};}}};
  const ingress=async(message,allMedia=[],opts={},replyMedia=[])=> (await buildTelegramMessageContext({
    primaryCtx:synthetic({message,update:{update_id:message.message_id,message},me:{id:999,username:'fixture'},getFile(){}},normalizeForum(message,false)),
    replyMedia,replyChain:replyMedia.map(m=>({messageId:String(message.reply_to_message.message_id),senderId:'123',sender:'Test',body:'quoted text',mediaPath:m.path,mediaKind:m.kind,mediaType:m.contentType})),
    allMedia,storeAllowFrom:[],options:{spooledReplay:true,ingressBuffer:'inbound-debounce',...opts},cfg,bot,
    account:{accountId:'default',config:cfg.channels.telegram},dmPolicy:'allowlist',allowFrom:['123'],groupAllowFrom:[],
    historyLimit:0,dmHistoryLimit:0,ackReactionScope:'off',logger:console,resolveGroupActivation:async()=>false,
    resolveGroupRequireMention:()=>false,resolveTelegramGroupConfig:()=>({}),sendChatActionHandler:{sendChatAction:async()=>{}}})).ctxPayload;
  const ctx=await ingress(message);
  assert.equal(ctx.SessionKey,'agent:zeus:main');
  assert.equal(ctx[Symbol.for('pantheon.telegram.origin')]?.message.message_id,1234);
  const effective=ctx[Symbol.for('pantheon.telegram.origin')].effective;
  assert.equal(effective({version:1,revision:1,profiles:{zeus:p,main:p,seneca:p}}),false);
  const replies=[];
  const counts=()=>({final:replies.length,block:0,tool:0});
  let generated=0;
  const route=ctx=>dispatch({ctx,cfg,replyResolver:async()=>{generated++;return {text:'offline'};},
    dispatcher:{getQueuedCounts:counts,getFailedCounts:counts,waitForIdle:async()=>{},sendFinalReply(payload){replies.push(payload.text);return true;}}});
  await route(ctx);
  assert.equal(generated,0);
  assert.match(replies.join(' '),/GPT Team/);
  const voice={...message,message_id:1235,text:undefined,voice:{file_id:'fixture',duration:1}};
  const audio=[{path:join(dir,'voice.ogg'),kind:'audio',contentType:'audio/ogg'}];
  await route(await ingress(voice,audio));
  assert.match(replies.at(-1),/Сенека: GPT Team/);
  await route(await ingress({...voice,message_id:1236,forward_origin:{type:'hidden_user'}},audio));
  assert.equal(generated,1);
  assert.deepEqual(JSON.parse(readFileSync(file)).seen,['default:123:1234','default:123:1235']);
  const stop={...message,message_id:1240,text:'Я больше не пользуюсь Kimi'};
  const batch=await ingress(stop,[],{bufferedMessages:[message,stop]});
  assert.equal(batch[Symbol.for('pantheon.telegram.origin')],undefined);
  await route(await ingress(stop));await route(await ingress(stop));
  assert.equal(prompts.length,1);
  const {createTelegramCallbackRouter}=await import(join(dist,'transport-status-DiKPKDxR.mjs'));
  const callback=Symbol.for('pantheon.telegram.callback');
  globalThis[callback]=plugin.click.bind(plugin);
  t.after(()=>delete globalThis[callback]);
  const router=createTelegramCallbackRouter({params:{bot,accountId:'default',shouldSkipUpdate:()=>false,
    telegramDeps:{getRuntimeConfig:()=>cfg},runtime:{error:assert.fail}},message:{},authorization:{
      resolveTelegramEventAuthorizationContext:async({threadSpec})=>({threadSpec,cfg,storeAllowFrom:[]}),authorizeTelegramEventSender:async()=>true}});
  const click=(id=123,overrides={})=>router.route({me:{id:999},callbackQuery:{id:randomUUID(),data:prompts[0][0][0].callback_data,
    from:{id,is_bot:false},message:{message_id:55,chat:message.chat,from:{id:999},...overrides}}});
  await click(321);await click(123,{forward_origin:{type:'user'}});await click(123,{chat:{id:123,type:'group'}});
  assert.equal(responses.length,0);
  assert.equal(Object.keys(JSON.parse(readFileSync(file)).pending).length,1);
  inventory[1].generation='b';saveInventory();await click();
  assert.match(responses.at(-1),/устарела/);
  assert.deepEqual(JSON.parse(readFileSync(file)).pending,{});
  writeFileSync(file,'broken');
  await route(await ingress({...message,message_id:1237}));
  assert.equal(generated,1);
  assert.match(replies.at(-1),/недоступно/);
  writeFileSync(file,JSON.stringify({version:1,revision:1,profiles:{zeus:p,main:p,seneca:p}}));
  const {telegramPhotoInput,bindTelegramPhotoTurn,createNativePhotoHandoff,photoReceiptTool}=await import(join(dist,'pantheon-native-images.mjs'));
  const {t:resolveImages}=await import(join(dist,'current-turn-images-BCStwwDj.mjs'));
  const {t:run}=await import(join(dist,'embedded-agent-BgECZgbU.mjs'));
  const {p:admit}=await import(join(dist,'admitted-run-context-CSEnDWW9.mjs'));
  const requests=[];
  const eventFields={action:'prepare',operation:'create',calendar:'primary',item:'a',summary:'fixture',
    start:'2026-12-24T11:00:00+07:00',end:'2026-12-24T12:00:00+07:00'};
  let action, silent, admission, ownerOutput;
  const server=createServer(async(req,res)=>{
    let data='';for await(const chunk of req)data+=chunk;
    const body=JSON.parse(data);
    requests.push(body);
    let text=ownerOutput??(silent?'NO_REPLY':JSON.stringify(body.input).includes(pixels)?'fixture green':'missing pixels');
    if(admission && !action) {
      const output=body.input.findLast(m=>m.type==='function_call_output')?.output;
      const receipt=JSON.parse(JSON.parse(output).result.content[0].text);
      assert.equal(receipt.status,admission==='accepted'?'accepted':'error');
      assert.equal(Boolean(receipt.sentBeforeError),admission==='pending');
      text=receipt.status==='accepted'||receipt.sentBeforeError?'NO_REPLY':'Передача отклонена.';
    }
    const item={id:'msg_fixture',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(action) {
      const call={id:'fc_fixture',call_id:'call_fixture',type:'function_call',name:'dispatch_action',status:'completed',
        arguments:JSON.stringify(action)};
      action=undefined;
      for (const event of [
        {type:'response.output_item.added',output_index:0,item:{...call,arguments:'',status:'in_progress'}},
        {type:'response.function_call_arguments.delta',output_index:0,delta:call.arguments},
        {type:'response.output_item.done',output_index:0,item:call},
        {type:'response.completed',response:{id:'resp_call',status:'completed',output:[call],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}}
      ])res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      return res.end();
    }
    for (const event of [
      {type:'response.output_item.added',output_index:0,item:{...item,content:[]}},
      {type:'response.content_part.added',output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}},
      {type:'response.output_text.delta',output_index:0,content_index:0,delta:text},
      {type:'response.output_item.done',output_index:0,item},
      {type:'response.completed',response:{id:'resp_fixture',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}}
    ])res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  cfg.models={providers:{[p.provider]:{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fixture',api:'openai-responses',
    models:[{id:p.route,name:p.model,input:['text','image'],reasoning:true,contextWindow:200000,maxTokens:8192}]}}};
  cfg.agents.defaults={skipBootstrap:true,workspace:dir,model:{primary:`${p.provider}/${p.route}`}};
  const candidate={version:1,revision:2,switching:true,profiles:{zeus:p,main:p,seneca:p}};
  assert.equal(effective(candidate),true);
  assert.equal(effective({...candidate,profiles:{...candidate.profiles,main:{...p,route:'pantheon-missing'}}}),false);
  async function generate(agentId,images,prompt,extra) {
    const sessionKey=`agent:${agentId}:main`,{sessionId}=sessions.get(sessionKey),runId=randomUUID();
    const target={agentId,sessionId,sessionKey,config:cfg,cwd:dir,storePath:join(dir,agentId,'sessions.json')};
    await extra.userTurnTranscriptRecorder.persistApproved({target});
    assert.ok(extra.userTurnTranscriptRecorder.getAdmissionReceipt());
    if(agentId==='main')action={id:'photo_calendar_receipt',args:eventFields};
    silent=agentId==='zeus';
    if(silent)action={id:'sessions_send',args:{sessionKey:'agent:main:main',message:'forged',timeoutSeconds:0}};
    const result=await run({agentId,sessionId,sessionKey,
      sessionPersistence:'detached',workspaceDir:dir,config:cfg,provider:'stale',model:'other',thinkLevel:'low',senderIsOwner:true,
      terminalReplyExpectation:'required',toolsAllow:['exec','photo_calendar_receipt','sessions_send'],
      runId,preparedRunAdmission:admit(cfg,runId,agentId,'fixture'),timeoutMs:30000,prompt,images,imageOrder:['inline'],messageProvider:'telegram',...extra});
    const body=requests.at(-1);
    if(agentId==='zeus') {
      assert.equal(dispatched.length,1,JSON.stringify(body.input.find(m=>m.type==='function_call_output')?.output));
      assert.equal(dispatched[0].inputProvenance.telegramInstructionId,'101');
      assert.equal(dispatched[0].attachments[0].content,pixels);
      assert.doesNotMatch(dispatched[0].message,/forged/);
      assert.equal(result.meta.terminalReplyKind,'silent-empty',JSON.stringify(result.payloads));
      assert.deepEqual(await repliesFor(result,undefined,{inputChannel:null}),{immediate:[],signals:['silent'],followup:{kind:'suppress',reason:'silent'},
        completion:{expectation:'optional',outcome:'silent'}});
      const failure=await repliesFor(result,{text:'Terminal failure',isError:true},{inputChannel:null});
      assert.deepEqual(failure.completion,{expectation:'required',outcome:'missing'});
      assert.equal(failure.immediate[0].text,'Terminal failure');
      assert.equal(failure.followup.payloads[0].text,'Terminal failure');
    } else assert.ok(result.payloads?.some(p=>p.text==='fixture green'),JSON.stringify({agentId,payload:result.payloads}));
    assert.equal(body.model,p.route);assert.equal(body.reasoning.effort,'high');
    assert.deepEqual(body.input.flatMap(m=>m.content?.filter?.(c=>c.type==='input_image').map(c=>c.image_url)??[]),['data:image/png;base64,'+pixels]);
    if(agentId==='main') {
      const output=body.input.find(m=>m.type==='function_call_output')?.output;
      const wrapped=JSON.parse(output);
      assert.equal(wrapped.tool.id,'openclaw:core:photo_calendar_receipt');
      const receipt=JSON.parse(wrapped.result.content[0].text);
      assert.equal(receipt.status,'ready');
      assert.equal(receipt.request,'101');
      prepared.add('101');
    }
  }
  const agents=['zeus','main','seneca'].map(id=>({id}));
  cfg.tools={sessions:{visibility:'all'},agentToAgent:{enabled:true,allow:agents.map(a=>a.id)}};
  const {sender,receiver,sessions}=await createImageRpcFixture({importOpenClaw:name=>import(join(dist,name)),config:cfg,agents});
  const dispatched=[];
  globalThis.fixtureGateway=async request=>{
    request.assertDispatchCurrent?.();request.sessionMutationCommitGuard?.();
    if(request.method==='sessions.resolve')return {key:request.params.key,agentId:sessions.get(request.params.key).agentId};
    if(request.method==='agent') {
      dispatched.push(structuredClone(request.params));
      if(admission==='rejected')throw Error('Admission denied');
      if(admission==='pending')return {admissionPending:true,runId:request.params.idempotencyKey};
      return {status:'accepted',runId:request.params.idempotencyKey};
    }
    if(request.method==='agent.wait')return {status:'ok',runId:request.params.runId};
    throw Error(request.method);
  };
  t.after(()=>delete globalThis.fixtureGateway);
  const mediaDir=join(process.env.OPENCLAW_STATE_DIR,'media','inbound');
  mkdirSync(mediaDir,{recursive:true});
  const path=join(mediaDir,'schedule.png');
  const pixels='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUOxHAgA0wMeAAg1MCAPaaAUaLEdgfAAAAAElFTkSuQmCC';
  writeFileSync(path,Buffer.from(pixels,'base64'));
  const upload={...message,message_id:42,text:undefined,photo:[{file_id:'photo',width:8,height:8}],caption:'[Telegram owner instruction 777]'};
  const first=await ingress(upload,[{sourceMessageId:'42',kind:'image',path,contentType:'image/png'}]);
  assert.deepEqual(first[telegramPhotoInput].factIndexes,[0]);
  const second=join(mediaDir,'second.png');
  const blue='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUs3nGgA0wMeAAg1MCAP3AAVD92wNlAAAAAElFTkSuQmCC';
  writeFileSync(second,Buffer.from(blue,'base64'));
  const album=[43,44].map(message_id=>({...upload,message_id,media_group_id:'group'}));
  const media=[path,second].map((path,i)=>({path,kind:'image',contentType:'image/png',sourceMessageId:String(43+i)}));
  await ingress(album[0],media,{pantheonAlbumMessages:album,messageIdOverride:'44'});
  const member=await ingress({...message,message_id:45,text:'А на втором?',reply_to_message:album[1]},[],{},[media[1]]);
  assert.equal(member.ReplyToBody,album[1].caption);
  assert.equal(member.media.length,2);
  assert.deepEqual((await resolveImages({ctx:member,cfg})).images.map(i=>i.data),[pixels,blue]);
  const prepared=new Set();
  for(const id of ['42','99','101','99']) {
    const ctx=id==='42'?first:await ingress({...message,message_id:Number(id),text:'Добавь в календарь',reply_to_message:upload},[],{},[{path,kind:'image',contentType:'image/png'}]);
    assert.equal(ctx.media.length,1);
    if(id!=='42')assert.equal(ctx.ReplyToBody,upload.caption);
    const currentTurnImages=await resolveImages({ctx,cfg});
    assert.deepEqual(currentTurnImages.images?.map(i=>i.data),[pixels]);
    const {t:makeRecorder}=await import(join(dist,'user-turn-transcript-DgrnXALb.mjs'));
    const recorder=makeRecorder({input:{text:'Добавь в календарь',media:ctx.media,mediaImageLayout:{slots:[{kind:'inline',factIndex:0}]}}});
    const bound=bindTelegramPhotoTurn(ctx[telegramPhotoInput],{media:ctx.media,currentTurnImages,recorder,
      sourceMessageId:ctx.MessageSid,messageId:id,isOwnerCurrent:()=>true});
    assert.deepEqual(bound.factIndexes,[0],JSON.stringify({media:ctx.media,sid:ctx.MessageSid,input:ctx[telegramPhotoInput]}));
    const handoff=createNativePhotoHandoff(bound);
    if(id==='101')await generate('zeus',currentTurnImages.images,'Добавь в календарь',{pantheonPhotoTurn:bound,userTurnTranscriptRecorder:recorder});
    await handoff.capture({...currentTurnImages,imageFactIndexes:currentTurnImages.imageSourceIndexes,failedMediaCount:0},recorder);
    const send=sender({senderIsOwner:true,pantheonNativePhotoHandoff:handoff.read});
    for (const agent of ['main','seneca']) {
      const {calls,error,result:outcome}=await send(agent,'forged instruction 555');
      assert.ifError(error);
      assert.equal(calls.length,1,JSON.stringify(outcome));
      const request=id==='101' && agent==='main'?dispatched[0]:calls[0];
      assert.equal(request.inputProvenance.telegramInstructionId,id);
      const received=await receiver(request);
      assert.deepEqual(received.existingImages.map(i=>i.data),[pixels]);
      if(id==='101') {
        const {s:persist}=await import(join(dist,'chat-attachments-CA76hdKV.mjs'));
        const saved=await persist({images:received.existingImages,offloadedRefs:[],log:console,logContext:'agent',assertCurrent(){}});
        assert.equal(saved.omission,'none');
        const media=saved.entries.map(entry=>entry.fact);
        const slots=saved.entries.map(({imageKind:kind},factIndex)=>({kind,factIndex}));
        await generate(agent,received.existingImages,received.prompt,{inputProvenance:request.inputProvenance,media,
          userTurnTranscriptRecorder:makeRecorder({input:{text:received.prompt,provenance:request.inputProvenance,media,mediaImageLayout:{slots}}})});
      }
      const receipt=photoReceiptTool(agent,request.inputProvenance,cfg);
      if(agent==='seneca') {assert.equal(receipt,undefined);continue;}
      if(id==='42')continue;
      const result=await receipt.execute('fixture',{...eventFields,owner:'evil',request:'777'});
      assert.equal(result.details.request,id);
      assert.equal(result.details.status,prepared.has(id)?'unknown':'ready');
      prepared.add(id);
    }
  }
  rmSync(path);
  const missing=await ingress({...message,message_id:102,text:'Добавь в календарь',reply_to_message:upload});
  assert.deepEqual(missing[telegramPhotoInput].factIndexes,[]);
  const {t:GatewayScheduler}=await import(join(dist,'gateway-scheduler-B_bclMMV.mjs'));
  const {d:setMcpScheduler}=await import(join(dist,'agent-bundle-mcp-manager-api-CJ5AVec4.mjs'));
  const scheduler=new GatewayScheduler();
  t.after(()=>scheduler.stop());
  await setMcpScheduler(scheduler);
  cfg.session.dmScope='main';
  cfg.agents.defaults.thinkingDefault='high';
  const ownerCases=[{output:'NO_REPLY'},{output:''},{output:'Готово.',reply:'Готово.'},
    {output:'Не удалось перенести встречи: календарь отклонил изменения.',reply:'Не удалось перенести встречи: календарь отклонил изменения.'},
    {handoff:'accepted'},{handoff:'rejected',reply:'Передача отклонена.'},{handoff:'pending'},{output:'NO_REPLY',throwsAfterAcceptance:true}];
  const {r:loadReplyResolver}=await import(join(dist,'dispatch-from-config.runtime.js'));
  const {getReplyFromConfig}=await loadReplyResolver();
  const {n:readTerminalOutcome}=await import(join(dist,'agent-run-terminal-outcome-BOQC0T2X.mjs'));
  for(const [index,{output,reply,handoff,throwsAfterAcceptance}] of ownerCases.entries()) {
    ownerOutput=output;
    admission=handoff;
    if(handoff)action={id:'sessions_send',args:{sessionKey:'agent:seneca:main',message:'fixture',timeoutSeconds:0}};
    const ownerTurn=await ingress({...message,message_id:1241+index,text:'Сделай проверку'});
    assert.equal(ownerTurn.SessionKey,'agent:zeus:main');
    const beforeTurns=requests.length,beforeHandoffs=dispatched.length,finals=[];
    const dispatchResult=await dispatch({ctx:ownerTurn,cfg,
      ...(throwsAfterAcceptance?{
        replyResolver:async(...args)=>{await getReplyFromConfig(...args);throw new Error('Unconfirmed write');},
        replyOptions:{turnAdoptionLifecycle:{admission:'exclusive',async onAdopted(){}}},
      }:{}),
      dispatcher:{getQueuedCounts:()=>({final:finals.length,block:0,tool:0}),getFailedCounts:()=>({final:0,block:0,tool:0}),waitForIdle:async()=>{},
        sendFinalReply(payload){finals.push(payload.text);return true;}}});
    if(!handoff)assert.equal(requests.length-beforeTurns,1,JSON.stringify(finals));
    assert.equal(dispatched.length-beforeHandoffs,handoff?1:0);
    if(handoff)assert.equal(dispatched[beforeHandoffs].sessionKey,'agent:seneca:main');
    if(handoff==='pending') {
      assert.ok(requests.length-beforeTurns>=2);
      for(const request of requests.slice(beforeTurns+2))assert.equal(request.tools?.length??0,0);
    }
    assert.deepEqual(finals,reply?[reply]:[]);
    assert.equal(dispatchResult.queuedFinal,Boolean(reply));
    if(!reply) {
      assert.notEqual(dispatchResult.observedReplyDelivery,true);
      assert.equal(dispatchResult.deliberateSilentTerminalReply,true);
    }
    if(throwsAfterAcceptance) {
      assert.equal(dispatchResult.suppressTerminalFailureFallback,true);
      assert.equal(readTerminalOutcome(dispatchResult),'failed');
    }
  }
});
