'use strict';
// Exact admitted provider TEXT, finite linker/network/stream I/O. No SDK install.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {scratch,loader,ts}=require('./round10-2-support.cjs');
const redactor=require('../src/streaming-redactor.cjs');
const fixture='C:/Users/you/pi-orch-round10.2-l3-01/inputs-run11/provider-source/openai-codex-responses.js';
const source=fs.readFileSync(fixture,'utf8'),original=process.argv.includes('--red-original'),root=scratch();
process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(root,'runs');
const inert=()=>({unref(){}}),load=loader({}, {setTimeout:inert,clearTimeout(){},setInterval:inert,clearInterval(){}});
const retry=load('infrastructure-retry.ts'),substrate=load('substrate.ts'),Recorder=substrate.SubagentPhaseResultRecorder;
const secret=['synthetic', 'provider', 'diagnostic', 'sentinel'].join(' '),apiKey='x.'+Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'finite-account'}})).toString('base64')+'.x';
const model={id:'finite',provider:'openai-codex',baseUrl:'https://finite.invalid',compat:{},cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
const epoch=1800000000000;
function provider(text,initial,sessionId){
 let scenario=initial,now=epoch,base=epoch,runIndex=0,getters=0,idleArms=0;
 const signal={aborted:false,addEventListener(){},removeEventListener(){}};
 const events=[],counts={fetch:0,sockets:0,closed:0,send:0,cancel:0,expiry:0},marks={};
 const at=(name,offset)=>{marks[name]=now=Math.max(now,base+offset);return now;};
 class ClockDate extends Date {static now(){return now;}}
 class Stream{
  constructor(){this.promise=new Promise(r=>this.resolve=r);}
  push(e){events.push(e);if(e.type==='done')this.resolve(e.message);if(e.type==='error')this.resolve(e.error);}
  end(){} result(){return this.promise;}
 }
 const structured=()=>({name:'APIConnectionError',code:'ECONNRESET',status:503,message:secret,headers:{Authorization:secret},url:'https://private.invalid/'+secret});
 class Socket{
  constructor(){
   marks.socketStarted=now;counts.sockets++;this.listeners=new Map();
   if(scenario==='fallback'||scenario==='fallback-success'||scenario==='constructor-object'){
    at('constructorFailure',20);throw scenario==='constructor-object'?structured():Object.assign(new Error('network failed'),{code:'ECONNRESET'});
   }
   if(scenario==='ws-connect-timeout')return;
   queueMicrotask(()=>this.emit('open',{}));
  }
  addEventListener(n,fn){const a=this.listeners.get(n)||[];a.push(fn);this.listeners.set(n,a);}
  removeEventListener(n,fn){this.listeners.set(n,(this.listeners.get(n)||[]).filter(f=>f!==fn));}
  emit(n,e){for(const f of [...(this.listeners.get(n)||[])])f(e);}
  send(){
   marks.sendStarted=now;counts.send++;
   if(scenario==='ws-send'){at('sendFailure',20);throw Object.assign(new Error('send failed'),{code:'EPIPE'});}
   queueMicrotask(()=>{
    at('receipt',50);
    const data=scenario==='ws-success'?{type:'response.completed',response:{status:'completed'}}:scenario==='ws-api'?{type:'error',code:'invalid_api_key',message:secret}:{type:'response.created'};
    this.emit('message',{data:JSON.stringify(data)});
   });
   if(!['ws-success','ws-api','ws-idle'].includes(scenario))queueMicrotask(()=>{
    at('receipt',50);
    if(scenario==='ws-close')return this.emit('close',{code:1006,reason:secret,wasClean:false});
    if(scenario==='ws-decode')return this.emit('message',{data:{async arrayBuffer(){throw Object.assign(new Error('finite decode read failure'),{code:'ECONNRESET',status:503});}}});
    if(scenario==='ws-protocol')return this.emit('message',{data:'{invalid '+secret});
    if(scenario==='ws-structured-api')return this.emit('message',{data:JSON.stringify({type:'error',message:secret,error:{name:'AuthenticationError',code:'invalid_api_key',status:401,message:secret,url:secret}})});
    if(scenario==='ws-queued-api')return this.emit('message',{data:JSON.stringify({type:'error',error:{code:'rate_limit_exceeded',message:secret}})});
    const nested=scenario==='ws-object'||scenario==='ws-wrapped'||scenario==='ws-getter'?structured():Object.assign(new Error('network failed'),{code:'ECONNRESET'});
    if(scenario==='ws-getter')Object.defineProperty(nested,'code',{get(){getters++;throw Error(secret);}});
    this.emit('error',{error:nested,...(scenario==='ws-wrapped'?{message:'outer '+secret}:{})});
   });
  }
  close(){at('socketCleanup',100);counts.closed++;}
 }
 const deps={
  '../models.js':{clampThinkingLevel:(_,v)=>v},'../session-resources.js':{registerSessionResourceCleanup(){}},
  '../utils/abort-signals.js':{combineAbortSignals:()=>({cleanup(){at('headerCleanup',30);}})},
  '../utils/diagnostics.js':{formatThrownValue:e=>String(e),createAssistantMessageDiagnostic:(type,e,details)=>({type,timestamp:now,error:{name:e.name,message:e.message,code:e.code},details}),appendAssistantMessageDiagnostic:(m,d)=>{m.diagnostics=[...(m.diagnostics||[]),d];}},
  '../utils/error-body.js':{normalizeProviderError:e=>e,formatProviderError:e=>e.message||String(e)},'../utils/event-stream.js':{AssistantMessageEventStream:Stream},'../utils/headers.js':{headersToRecord:h=>Object.fromEntries(h)},'../utils/node-http-proxy.js':{resolveHttpProxyUrlForTarget(){}},'../utils/pi-user-agent.js':{getPiUserAgent:()=> 'finite'},'../utils/text.js':{getSystemMessageText:()=>''},
  '../utils/transcript.js':{getDeclaredTools:()=>[],getInitialSystemMessage:()=>undefined,normalizeContext:c=>c,resolveTranscript:c=>{if(scenario==='transcript')throw new TypeError('finite transcript rejection');return c;},resolveTranscriptTools:()=>({requestTools:[]})},'../utils/uuid.js':{uuidv7:()=> 'finite'},'./constrained-sampling.js':{createGrammarToolInputProperties:()=>new Map()},'./openai-prompt-cache.js':{clampOpenAIPromptCacheKey:v=>v},'./simple-options.js':{buildBaseOptions:()=>({})},
  './openai-responses-shared.js':{convertResponsesMessages:()=>[],convertResponsesTools:()=>[],async processResponsesStream(input,output){for await(const e of input){
   // Separate physical receipt from consumption without timers or wall-clock waits.
   at('consumption',70);
   if(e.type==='response.completed'){
    // Finite shared-processor seam: real provider normalizes the terminal
    // envelope; exact shared SDK implementation remains an explicit limit.
    output.stopReason=e.response?.status==='failed'||scenario.endsWith('-unknown-status')&&e.response?.error?'error':'stop';
    output.errorMessage=output.stopReason==='error'?secret:undefined;
    output.content=output.stopReason==='error'?[]:[{type:'text',text:'finite report'}];
   }
  }}},
 };
 const context=vm.createContext({exports:{},require:id=>{assert.ok(deps[id],id);return deps[id];},Error,TypeError,SyntaxError,Date:ClockDate,Headers,Response,TextEncoder,TextDecoder,URL,Uint8Array,ArrayBuffer,atob,Buffer,queueMicrotask,WebSocket:Socket,process:{versions:{}},
  // Only the provider's existing cached-socket expiry is replaced, never scheduled.
  setTimeout(fn,ms){
   if(scenario==='ws-connect-timeout'){assert.equal(ms,11);at('connectTimeout',25);fn();return inert();}
   if(scenario==='ws-idle'){assert.equal(ms,12);if(idleArms++>0){at('idleTimeout',75);fn();}return inert();}
   assert.equal(ms,5*60*1000,'no new scheduling');counts.expiry++;return inert();
  },clearTimeout(){}});
 vm.runInContext(ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 const fetch=async()=>{
  marks.fetchStarted=now;counts.fetch++;at('response',20);
  if(scenario.startsWith('cause-')){
   const leaf=structured();let e;
   if(scenario==='cause-cycle'){e=new TypeError(secret);e.cause=e;}
   else if(scenario==='cause-depth'){e=leaf;for(let i=0;i<8;i++)e={cause:e};}
   else if(scenario==='cause-conflict')e=Object.assign(new TypeError(secret),{code:'EPIPE',status:502,cause:leaf});
   else if(scenario==='cause-getters'){e={};for(const k of ['name','code','status','statusCode','cause'])Object.defineProperty(e,k,{get(){getters++;throw Error(secret);}});}
   else if(scenario==='cause-prototype'){let p=leaf;for(let i=0;i<4;i++)p=Object.create(p);e=p;}
   else e=new TypeError(secret,{cause:leaf});
   throw e;
  }
  if(['network','getter','unknown-error','object-error','constructor-object'].includes(scenario)){
   if(scenario==='object-error')throw structured();
   const e=new Error('network failed');if(scenario==='getter')Object.defineProperty(e,'code',{get(){getters++;throw Error(secret);}});else e.code=scenario==='network'?'ECONNRESET':secret;throw e;
  }
  if(scenario==='response-getter')return {ok:false,headers:new Headers(),get status(){getters++;throw Error(secret);}};
  if(scenario==='http-body-error')return new Response(new ReadableStream({start(c){c.error(Object.assign(new Error('body read failed'),{code:'ECONNRESET'}));}}),{status:401});
  if(['http','http-name','fallback','callback401','ws-connect-timeout'].includes(scenario))return new Response(JSON.stringify({error:{name:'AuthenticationError',code:'invalid_api_key',message:secret,headers:{Authorization:secret}}}),{status:401});
  if(scenario.startsWith('envelope-')){
   const type=scenario.slice('envelope-'.length).replace(/-(?:success(?:-error)?|unknown-status)$/,'');
   const success=scenario.includes('-success');
   return {status:200,ok:true,headers:new Headers(),body:{getReader(){let reads=0;return {
    async read(){at('receipt',50);return reads++?{done:true}:{done:false,value:new TextEncoder().encode('data: '+JSON.stringify({type,response:{status:scenario.endsWith('-unknown-status')?undefined:success?'completed':'failed',error:success&&!scenario.endsWith('-success-error')?undefined:{name:'AuthenticationError',code:'invalid_api_key',status:401,message:secret,reasoning:secret,tool:secret}}})+'\n\n')};},
    async cancel(){counts.cancel++;at('readerCleanup',90);},releaseLock(){},
   };}}};
  }
  if(scenario==='reader-acquire')return {status:200,ok:true,headers:new Headers(),body:{getReader(){at('readerFailure',55);throw Object.assign(new TypeError(secret),{cause:structured()});}}};
  if(scenario==='eof')return {status:200,ok:true,headers:new Headers(),body:{getReader:()=>({async read(){at('eof',60);return {done:true};},async cancel(){counts.cancel++;at('readerCleanup',90);},releaseLock(){}})}};
  if(scenario==='missing-body')return new Response(null,{status:204});
  if(scenario==='stream-read'||scenario==='stream-decode'||scenario==='stream-api'||scenario==='stream-protocol'||scenario==='stream-structured-api'){
   let reads=0;
   return {status:200,ok:true,headers:new Headers(),body:{getReader:()=>({
    async read(){at('receipt',50);reads++;if(scenario==='stream-read')throw Object.assign(new Error('reader failed'),{code:'ECONNRESET'});
     if(scenario==='stream-decode')return {done:false,value:{private:secret}};
     return reads>1?{done:true}:{done:false,value:new TextEncoder().encode('data: '+(scenario==='stream-protocol'?'{invalid '+secret:JSON.stringify(scenario==='stream-structured-api'?{type:'error',message:secret,error:{name:'AuthenticationError',code:'invalid_api_key',status:401,message:secret,url:secret}}:{type:'error',code:'rate_limit_exceeded',message:secret}))+'\n\n')};},
    async cancel(){counts.cancel++;at('readerCleanup',90);await Promise.resolve();},releaseLock(){},
   })}};
  }
  if(scenario==='protocol')return new Response('data: {invalid '+secret+'\n\n');
  if(scenario==='sse-api')return new Response('data: '+JSON.stringify({type:'error',code:'rate_limit_exceeded',message:secret,unknown:secret})+'\n\n');
  if(scenario==='pending')return new Response('data: [DONE]\n\n');
  return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed'}})+'\n\n');
 };
 function options(){
  const opts={apiKey,sessionId,transport:scenario==='ws-auto'?'auto':scenario.startsWith('ws-')?'websocket':['fallback','fallback-success','constructor-object'].includes(scenario)?'auto':'sse',fetch,maxRetries:0,websocketConnectTimeoutMs:0,
   onPayload(){at('request',10);},onResponse(){at('callback',40);if(scenario==='callback401'||scenario==='callback200')throw Object.assign(new Error('callback failed'),{code:'EPIPE'});}};
  if(scenario==='ws-connect-timeout')opts.websocketConnectTimeoutMs=11;
  if(scenario==='ws-idle')opts.timeoutMs=12;
  if(scenario==='payload')opts.onPayload=()=>{at('payloadFailure',15);throw Object.assign(new TypeError(secret),{cause:structured()});};
  if(scenario==='serialization')opts.onPayload=()=>{const body={};body.self=body;return body;};
  if(scenario==='invalid-timeout')opts.timeoutMs=-1;
  if(scenario==='ws-abort'){signal.aborted=true;opts.signal=signal;}
  if(scenario==='setup')delete opts.apiKey;
  if(scenario==='aborted')opts.signal={aborted:true}; // pre-existing state; no signal sent
  return opts;
 }
 return {async run(next=scenario){scenario=next;base=epoch+runIndex++*1000;now=base;for(const k of Object.keys(marks))delete marks[k];return context.exports.stream(model,{messages:[]},options()).result();},counts,events,marks,getters:()=>getters,base:()=>base,sync:()=>context.exports[scenario==='transcript'?'stream':'streamSimple'](model,{messages:[]},{}),close:()=>context.exports.closeOpenAICodexWebSocketSessions()};
}
const ledger={schemaVersion:1,source:'host-jsonl-tool-events',totalEntries:1,totalCompletedEntries:1,incompleteEntries:0,omittedEntries:0,omittedCompletedEntries:0,entries:[{toolName:'read',status:'completed'}]};
const eligible=diagnostics=>retry.eligibleToolTransportReplacement({diagnostics,telemetryComplete:true,tools:{total:1,mutating:0},enforcedReadOnly:true,actionEvidence:ledger});
async function policy(message,label){
 const generation=load('process-generation.ts'),file=path.join(root,label+'.policy.result.json');
 const recorder=new Recorder(file,'review','finite retry comparison',Date.now()),born=new Date().toISOString(),observer={pid:44000,parentPid:1,born},member={pid:44001,parentPid:44000,born};
 const tracker=new generation.NativeJobTracker({launchId:recorder.launchId,phaseId:file},label,observer);
 recorder.attachOwnership(tracker);tracker.started(member);recorder.heartbeat(1,member.pid);
 tracker.observe({type:'sample',sequence:1,active:0,total:1,rootClosed:true,empty:true,uncertain:false,members:[]});tracker.observerClosed(true);
 recorder.observeEvent({type:'message_end',message});recorder.transportReadOnlyFailure(ledger);
 const pin=recorder.retryEvidence('transport_read_only');assert.equal(generation.assessRetryPredecessors([pin])[0].status,'clean');
 let creates=0,reserves=0,assessments=0;
 const invoke=()=>retry.withInfrastructureRetry({options:{file:path.join(root,label+'.retry.json'),reserve(){reserves++;}},identity:label,transportManaged:true,
  route:async()=>({provider:'openai-codex',model:'gpt-6-astra',modelArgument:'gpt-6-astra:high',api:'openai-codex-responses',baseUrl:'https://finite.invalid'}),
  eligible:()=>false,replacementEligible:()=>eligible(recorder.workerFailureDiagnostics),blocked:()=>false,refused:()=>Error('refused'),
  assess:pins=>{assessments++;return generation.assessRetryPredecessors(pins);},
  launch:async(replacement,e,budget)=>{if(!replacement){creates++;budget.retain(pin);throw Error('first failure');}budget.beforeDispatch();creates++;return 'replacement';}});
 let outcome;try{outcome=await invoke();}catch{outcome='refused';}
 const expected=eligible(recorder.workerFailureDiagnostics)?2:1;assert.equal(creates,expected);assert.equal(reserves,expected-1);
 await assert.rejects(invoke());assert.equal(creates,expected,'durable allowance cannot replenish');
 assert.ok(fs.existsSync(file),'first-failure physical sidecar remains available');
 return {creates,reserves,assessments,outcome};
}
function persist(message,label,facts){
 const event={type:'message_end',message},safe=new redactor.WorkerProtocolSanitizer().sanitize(event),jsonl=path.join(root,label+'.jsonl');fs.writeFileSync(jsonl,JSON.stringify(safe)+'\n');
 const replay=JSON.parse(fs.readFileSync(jsonl,'utf8').trim());
 assert.deepEqual(new redactor.WorkerProtocolSanitizer().sanitize(new redactor.WorkerProtocolSanitizer().sanitize(replay)),replay,'repeated protocol sanitation retains only safe facts');
 // Actual recorder sidecar is bound to a NEW terminal writer, not invented facts.
 const api=load('run-state.ts'),store=api.RunStateStore.create('diagnostic-'+label,'plan-execute-verify','finite only',{},[]);
 const file=api.phaseResultPathFor(store.runId,0,'writer'),task='finite diagnostic proof',recorder=new Recorder(file,'coder',task,Date.now(),{},undefined,true);
 recorder.observeEvent(replay);recorder.incomplete('finite failure',undefined,'closed');
 assert.equal(recorder.terminalPublicationFailed,false);const bytes=fs.readFileSync(file,'utf8'),sidecar=JSON.parse(bytes);
 assert.deepEqual(redactor.sanitizeWorkerFailureDiagnostics(sidecar.failureDiagnostics),facts);
 assert.equal(recorder.readComplete(),undefined,'failure is never a completed report');
 api.retainTerminalWriterFailure(store.runId,new substrate.SubagentTerminalAmbiguousError('coder',{code:'RESULT_LOST_AFTER_MUTATION',resultLost:true,phaseResultFile:file,errorMessage:'finite failure',exitCode:null,stderr:'',assistantFailures:[]}));
 const terminal=JSON.parse(fs.readFileSync(store.terminalStatePath(0,'writer'),'utf8'));
 assert.equal(terminal.retryAllowed,false);assert.equal(terminal.phaseResultFile,file);assert.deepEqual(terminal.failureDiagnostics,facts);
 const partial=api.inspectRetainedPartials(store.runId).partials[0];assert.deepEqual(partial.failureDiagnostics,facts);assert.equal(partial.artifacts.result.path,file);
 assert.equal(partial.retryAllowed,false);assert.equal(partial.providerTrigger,'UNPROVEN');
 const status=load('live-status.ts').refreshLiveStatus(path.dirname(store.terminalStatePath(0,'writer')),{publish:false,observeProcess:()=>({status:'dead',evidence:'ESRCH'})});
 assert.ok(JSON.stringify(status).includes(JSON.stringify(facts.terminalObservation)),'live-status readback retains observation');
 assert.equal(fs.readFileSync(file,'utf8'),bytes,'retention never rewrites the first failure');
 for(const value of [bytes,fs.readFileSync(jsonl,'utf8'),JSON.stringify(terminal),JSON.stringify(partial)])assert.ok(!value.includes(secret));
}
async function compare(before,after,scenario,label=scenario){
 const first=await before.run(scenario),message=await after.run(scenario);
 assert.equal(message.stopReason,first.stopReason);assert.equal(message.errorMessage,first.errorMessage);assert.deepEqual(after.counts,before.counts,'diagnostics cannot change requests/connections/cleanup');
 assert.equal(before.getters(),scenario==='response-getter'?1:0);assert.equal(after.getters(),before.getters(),'diagnostics add no getter reads to original provider behavior');
 const facts=redactor.projectWorkerFailureDiagnostics(message),prior=redactor.projectWorkerFailureDiagnostics(first);
 assert.equal(eligible(facts),eligible(prior),'no manufactured authority or changed exclusions');assert.equal(retry.transportRetryExcluded(facts),retry.transportRetryExcluded(prior));
 assert.deepEqual(JSON.parse(JSON.stringify(message.diagnostics?.filter(d=>d.type!=='codex_terminal_observation_v1')??[])),JSON.parse(JSON.stringify(first.diagnostics??[])),'eligibility-bearing raw history unchanged, including timestamps');
 if(message.stopReason==='stop'){assert.equal(facts,undefined);assert.equal(message.usage.totalTokens,0);assert.ok(!message.diagnostics?.some(d=>d.type==='codex_terminal_observation_v1'));return;}
 const policyBefore=await policy(first,label+'-before'),policyAfter=await policy(message,label+'-after');assert.deepEqual(policyAfter,policyBefore);
 const observation=facts?.terminalObservation;
 assert.ok(observation,label+': terminal structured observation must survive the real provider catch');
 const rawObservation=message.diagnostics.find(d=>d.type==='codex_terminal_observation_v1').details;
 assert.ok(!JSON.stringify(rawObservation).includes(secret),'provider observation itself must not contain free-form/private payloads');
 assert.ok(Object.keys(rawObservation).every(k=>['origin','errorName','errorCode','httpStatus','actualTransport','requestStartedAtMs','failureReceivedAtMs'].includes(k)));
 if(['setup','aborted','payload','serialization','invalid-timeout'].includes(scenario)){assert.equal(observation.actualTransport,undefined);assert.equal(observation.requestStartedAtMs,undefined);assert.equal(observation.failureReceivedAtMs,scenario==='payload'?after.marks.payloadFailure:scenario==='setup'||scenario==='serialization'?after.base():after.marks.request,'actual pre-request failure boundary');}
 else{
  const sse=!scenario.startsWith('ws-')||['ws-send','ws-connect-timeout'].includes(scenario);assert.equal(observation.actualTransport,sse?'sse':'websocket');
  assert.equal(observation.requestStartedAtMs,sse?after.marks.fetchStarted:scenario==='ws-abort'?after.marks.socketStarted:after.marks.sendStarted);assert.notEqual(observation.requestStartedAtMs,message.timestamp);
  if(observation.failureReceivedAtMs!==undefined)assert.ok(observation.requestStartedAtMs<=observation.failureReceivedAtMs);
 }
 if(['http','fallback','http-body-error','callback401'].includes(scenario)){assert.equal(observation.httpStatus,401);assert.equal(observation.origin,'http');assert.equal(observation.failureReceivedAtMs,after.marks.response,'HTTP failure observed before cleanup/callback/body');}
 if(['http','fallback'].includes(scenario))assert.equal(observation.errorCode,'invalid_api_key');
 if(scenario==='callback200'){assert.equal(observation.httpStatus,200);assert.equal(observation.errorCode,'EPIPE');assert.equal(observation.failureReceivedAtMs,after.marks.callback);}
 if(scenario==='http-body-error')assert.equal(observation.errorCode,'ECONNRESET');
 if(scenario==='network'||scenario==='object-error')assert.equal(observation.errorCode,'ECONNRESET');
 if(scenario==='network'||scenario==='response-getter')assert.equal(observation.httpStatus,undefined,'unknown status is not recovered via getters or borrowed from a previous response');
 if(scenario==='fallback'){
  assert.equal(facts.diagnostics[0].configuredTransport,'auto');assert.equal(facts.diagnostics[0].fallbackTransport,'sse');assert.equal(facts.diagnostics[0].eventsEmitted,false);
 }
 if(scenario==='ws-auto')assert.equal(facts.diagnostics[0].configuredTransport,'auto');
 if(scenario==='object-error'){assert.equal(observation.errorName,'APIConnectionError');assert.equal(observation.httpStatus,503);}
 if(['getter','unknown-error','constructor-object'].includes(scenario))assert.equal(observation.errorCode,undefined);
 if(scenario==='constructor-object')assert.equal(observation.httpStatus,undefined,'failed constructor cannot contaminate current SSE request');
 if(['protocol','stream-protocol','ws-protocol'].includes(scenario))assert.equal(observation.errorName,'CodexProtocolError');
 if(scenario==='ws-close')assert.equal(observation.errorName,'WebSocketCloseError');
 if(['ws-object','ws-wrapped','ws-getter'].includes(scenario)){assert.equal(observation.errorName,'APIConnectionError');assert.equal(observation.httpStatus,503);assert.equal(observation.errorCode,scenario==='ws-getter'?undefined:'ECONNRESET');}
 if(scenario==='ws-send'){assert.equal(observation.errorCode,undefined,'send failed before start, then actual SSE request reset');assert.equal(observation.actualTransport,'sse');}
 if(scenario==='ws-structured-api'||scenario==='stream-structured-api'){
  assert.equal(observation.errorName,'AuthenticationError');assert.equal(observation.errorCode,'invalid_api_key');assert.equal(observation.httpStatus,scenario==='ws-structured-api'?401:200,'actual HTTP status remains independent of nested API status');
 }
 if(['stream-read','stream-api','stream-protocol','stream-structured-api','ws-network','ws-auto','ws-close','ws-object','ws-wrapped','ws-getter','ws-api','ws-queued-api','ws-structured-api','ws-protocol'].includes(scenario)){
  assert.equal(observation.failureReceivedAtMs,after.marks.receipt,'receipt cannot be queue-consumption/cleanup/catch time');
  if(scenario.startsWith('stream-')){assert.equal(observation.httpStatus,200);assert.equal(after.marks.readerCleanup,after.base()+90);}
 }
 if(scenario==='missing-body'||scenario==='pending'){assert.equal(observation.httpStatus,scenario==='missing-body'?204:200);assert.equal(observation.failureReceivedAtMs,after.marks.callback,'actual missing-body/EOF boundary, not successful headers');}
 if(scenario==='ws-idle'){assert.equal(observation.failureReceivedAtMs,after.marks.idleTimeout);assert.equal(observation.actualTransport,'websocket');}
 if(scenario==='ws-abort'){assert.equal(message.stopReason,'aborted');assert.equal(observation.failureReceivedAtMs,after.base()+10);}
 if(scenario==='ws-connect-timeout'){assert.equal(observation.httpStatus,401);assert.equal(observation.errorCode,'invalid_api_key');assert.equal(observation.failureReceivedAtMs,after.marks.response);}
 if(scenario==='stream-decode'){assert.equal(observation.errorName,'TypeError');assert.equal(observation.failureReceivedAtMs,after.marks.receipt);assert.notEqual(observation.failureReceivedAtMs,after.marks.readerCleanup);}
 if(scenario==='ws-decode'){assert.equal(observation.errorName,'CodexProtocolError');assert.equal(observation.errorCode,'ECONNRESET');assert.equal(observation.httpStatus,503);assert.equal(observation.failureReceivedAtMs,after.marks.receipt);}
 if(scenario==='http-name')assert.equal(observation.errorName,'AuthenticationError');
 if(scenario==='cause-nested'||scenario==='cause-conflict'){
  assert.equal(observation.errorName,'TypeError');assert.equal(observation.errorCode,scenario==='cause-conflict'?'EPIPE':'ECONNRESET');assert.equal(observation.httpStatus,scenario==='cause-conflict'?502:503);
 }
 if(['cause-cycle','cause-depth','cause-getters','cause-prototype'].includes(scenario)){assert.equal(observation.errorCode,undefined);assert.equal(observation.httpStatus,undefined);}
 if(scenario==='reader-acquire'){assert.equal(observation.errorCode,'ECONNRESET');assert.equal(observation.httpStatus,200);assert.equal(observation.failureReceivedAtMs,after.marks.readerFailure);}
 if(scenario==='eof'){assert.equal(observation.failureReceivedAtMs,after.marks.eof);assert.notEqual(observation.failureReceivedAtMs,after.marks.readerCleanup);}
 if(scenario.startsWith('envelope-')){assert.equal(observation.errorName,'AuthenticationError');assert.equal(observation.errorCode,'invalid_api_key');assert.equal(observation.httpStatus,200);assert.equal(observation.failureReceivedAtMs,after.marks.receipt);}
 persist(message,label,facts);
 assert.equal(facts.diagnostics.length,prior.diagnostics.length,'observation cannot displace eligibility-bearing history');
 console.log('PASS provider '+label+' '+JSON.stringify(after.counts)+' policy='+JSON.stringify(policyAfter)+' firstFailure=retained predecessorWholeJob=clean');
}
(async()=>{try{
 const tool=require('../tools/patch-codex-diagnostics-v1.cjs');
 assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),tool.SOURCE_SHA256,'original and transformed executions require exact admitted source');
 assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(fixture),'source-version.json'),'utf8')).version,'0.87.1');
 const patch=original?undefined:tool;
 if(patch){assert.throws(()=>patch.transform(source+'\n','0.87.1'),/UNSUPPORTED/);assert.throws(()=>patch.transform(source,'0.87.2'),/UNSUPPORTED/);assert.throws(()=>patch.transform(patch.transform(source,'0.87.1'),'0.87.1'),/UNSUPPORTED/);}
 const transformed=patch?patch.transform(source,'0.87.1'):source;
 const selected=process.argv.find(a=>a.startsWith('--case='))?.slice(7);
 for(const scenario of [...(process.argv.includes('--causal-only')?[]:['http','http-body-error','response-getter','callback401','callback200','stream-read','stream-api','stream-protocol','stream-structured-api','missing-body','pending','network','protocol','sse-api','ws-network','ws-auto','ws-close','ws-api','ws-object','ws-wrapped','ws-getter','ws-queued-api','ws-structured-api','ws-protocol','fallback','fallback-success','constructor-object','setup','aborted','success','getter','unknown-error','object-error']), 'ws-decode','ws-send','ws-connect-timeout','ws-idle','ws-abort','stream-decode','payload','serialization','invalid-timeout','http-name','cause-nested','cause-conflict','cause-cycle','cause-depth','cause-getters','cause-prototype','reader-acquire','eof','envelope-response.done-unknown-status','envelope-response.completed-success-error',...['response.failed','response.done','response.completed','response.incomplete'].flatMap(t=>['envelope-'+t,...(t==='response.failed'?[]:['envelope-'+t+'-success'])])]){
  if(selected&&selected!==scenario)continue;
  const before=provider(source,scenario),after=provider(transformed,scenario);await compare(before,after,scenario);
  assert.equal(after.counts.closed,after.counts.sockets-(['fallback','fallback-success','constructor-object'].includes(scenario)?1:0)+(scenario==='ws-idle'?1:0),'all created socket fixtures close normally (idle timeout also repeats existing release close)');
 }
 if(selected)return;
 for(const scenario of ['transcript','simple-missing-key']){
  for(const text of [source,transformed]){
   const finite=provider(text,scenario);assert.throws(()=>finite.sync(),scenario==='transcript'?/finite transcript rejection/:/No API key/);
   assert.equal(finite.events.length,0,'pre-output synchronous errors must not invent terminal events');
   assert.equal(finite.counts.fetch+finite.counts.sockets,0);
  }
 }
 // Same provider module, successful cached connection, reused request failure,
 // then successful fallback: no status/time/transport leakage across requests.
 const before=provider(source,'ws-success','finite-session'),after=provider(transformed,'ws-success','finite-session');
 await compare(before,after,'ws-success','session-first-success');
 assert.equal(after.counts.sockets,1);assert.equal(after.counts.closed,0);
 await compare(before,after,'ws-wrapped','session-reused-failure');
 assert.equal(after.counts.sockets,1);assert.equal(after.counts.send,2);assert.equal(after.counts.closed,1);
 await compare(before,after,'ws-success','session-success-after-failure');
 assert.equal(after.counts.fetch,1,'fallback history is separate from actual successful SSE transport');
 await compare(before,after,'network','session-fresh-failure-after-success');
 before.close();after.close();assert.deepEqual(after.counts,before.counts);
 // Malicious readback is revalidated, getters are never invoked. The terminal
 // display-only name must NOT relax the shared retry vocabulary.
 let getters=0;const malicious={schemaVersion:1,stage:'assistant_terminal',terminalObservation:{origin:secret,actualTransport:'auto',requestStartedAtMs:-1,failureReceivedAtMs:NaN,errorCode:secret,url:secret}};
 Object.defineProperty(malicious.terminalObservation,'errorName',{enumerable:true,get(){getters++;throw Error(secret);}});
 const item={type:'provider_transport_failure',details:{eventsEmitted:true}};
 Object.defineProperty(item,'status',{enumerable:true,get(){getters++;throw Error(secret);}});
 const hostile=redactor.projectWorkerFailureDiagnostics({role:'assistant',stopReason:'error',diagnostics:[item],error:{name:secret,code:secret,headers:secret}});
 assert.equal(hostile.retryExcluded,true,'unknown structured categories retain prior exclusion');
 const getterError={};Object.defineProperty(getterError,'code',{get(){getters++;throw Error(secret);}});
 const uncertain=redactor.projectWorkerFailureDiagnostics({role:'assistant',stopReason:'error',error:getterError,diagnostics:[{type:'provider_transport_failure',details:{eventsEmitted:true}}]});
 assert.equal(eligible(uncertain),false,'unreadable metadata must never manufacture authority');
 const shared=redactor.projectWorkerFailureDiagnostics({role:'assistant',stopReason:'error',error:{name:'WebSocketCloseError'},diagnostics:[{type:'provider_transport_failure',details:{eventsEmitted:true}}]});
 assert.equal(shared.retryExcluded,true);assert.equal(shared.errorName,undefined);assert.equal(eligible(shared),false);
 const safe=redactor.sanitizeWorkerFailureDiagnostics(malicious);assert.equal(getters,0);assert.ok(!JSON.stringify(safe).includes(secret));assert.equal(safe.terminalObservation,undefined);
 console.log('PASS provider diagnostics: boundary clocks, original/transformed policy parity, protocol JSONL/recorder/sidecar/terminal retention; zero children/models; SDK settlement not exercised');
}finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
