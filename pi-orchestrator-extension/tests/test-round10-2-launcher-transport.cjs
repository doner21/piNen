'use strict';
// Complete production controllers + launchers + recorder; only process/provider
// and pre-existing scheduling I/O are substituted. No child/model is started.
const {scratch,loader,ROOT,ts}=require('./round10-2-support.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const root=scratch();let complete=false;process.exitCode=1;
let publicationInjection,providerMessage;
async function providerFixture(scenario){
 const fixture='C:/Users/you/pi-orch-round10.2-l3-01/inputs-run11/provider-source/openai-codex-responses.js';
 const text=fs.readFileSync(fixture,'utf8'),patch=require('../tools/patch-codex-diagnostics-v1.cjs');
 assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(fixture),'source-version.json'))).version,'0.87.1');
 const context=vm.createContext({exports:{},vm,ts,assert,Buffer,Date,Error,TypeError,SyntaxError,Headers,Response,TextEncoder,TextDecoder,URL,Uint8Array,ArrayBuffer,atob,queueMicrotask,inert:()=>({unref(){}})});
 vm.runInContext(declarations('tests/test-round10-2-provider-diagnostics.cjs',['secret','model','epoch','provider'])+';globalThis.make=provider;',context);
 const before=context.make(text,scenario),after=context.make(patch.transform(text,'0.87.1'),scenario);
 const first=await before.run(),message=await after.run();
 assert.equal(message.stopReason,first.stopReason);assert.equal(message.errorMessage,first.errorMessage);assert.deepEqual(after.counts,before.counts);
 assert.equal(after.counts.closed,after.counts.sockets);
 return message;
}
const load=loader({'node:fs':{...fs,renameSync(from,to){publicationInjection?.(from,to);return fs.renameSync(from,to);}},'@earendil-works/pi-coding-agent':{ModelRuntime:{create(){throw Error('MODEL_PROBE_FORBIDDEN');}}}});
const guardApi=load('role-recovery.ts'),confinedApi=load('confined-check.ts'),publication=load('host-publications.ts');
const generation=load('process-generation.ts'),live=load('live-status.ts'),retry=load('infrastructure-retry.ts'),terminal=load('worker-terminal.ts'),timing=load('command-times.ts'),judgment=load('judgment.ts');
function declarations(relative,names){const file=path.join(ROOT,relative),source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);return names.map(name=>{const node=ast.statements.find(n=>n.name?.text===name||n.declarationList?.declarations.some(d=>d.name?.text===name));assert.ok(node,name);return node.getText(ast).replace(/^export\s+/,'');}).join('\n');}
async function exercise(relative,name,mode,controller='direct',window='failure'){
 const label=name+'-'+controller+'-'+mode+'-'+window;
 const dir=path.join(root,label);fs.mkdirSync(dir);
 const publicationCase=mode.startsWith('publication-'),providerCase=mode.startsWith('provider-');
 const inTargetFailure=publicationCase&&window==='failure'&&!['publication-outside-control','publication-equal'].includes(mode);
 const artifacts=inTargetFailure||mode.endsWith('-writer')||mode==='host-publication-conflict'?dir:path.join(root,label+'-artifacts');if(artifacts!==dir)fs.mkdirSync(artifacts);
 const file=path.join(artifacts,'phase-0-review.result.json');
 const input=path.join(dir,'input.json');fs.writeFileSync(input,'{"valid":true}');
 const evidence=path.join(root,label+'-evidence');fs.mkdirSync(evidence);const external=path.join(evidence,'external.json');fs.writeFileSync(external,'{}');
 const directoryCase=mode.startsWith('directory-');
 const target=mode.includes('-external-')?evidence:dir,nested=path.join(target,'nested');
 if(directoryCase)fs.mkdirSync(nested);
 let mutated=false,injected=0;
 // Same finite filesystem seam as the independent counterexample: no guard,
 // eligibility, retry, route, recorder or beforeCreate decision is replaced.
 publicationInjection=publicationCase&&!['publication-control','publication-outside-control'].includes(mode)?(from,to)=>{
  if(injected||path.resolve(to)!==file||JSON.parse(fs.readFileSync(from,'utf8')).settlement!=='transport_read_only')return;
  if(window!=='failure')return;
  if(mode==='publication-equal')publication.observeHostPublication([input],()=>{});
  else {const sibling=path.join(artifacts,'unattributed-transient-sibling');fs.mkdirSync(sibling);fs.rmdirSync(sibling);}
  injected++;
 }:undefined;
 function publishAtBoundary(){
  if(!publicationCase||window==='failure'||injected)return;
  if(mode==='publication-equal'){publication.observeHostPublication([input],()=>{});injected++;return;}
  const status=path.join(mode==='publication-outside-control'?artifacts:dir,'boundary-status.json');
  publicationInjection=(from,to)=>{
   if(injected||path.resolve(to)!==status)return;
   if(mode==='publication-transient'){const sibling=path.join(dir,'unattributed-transient-sibling');fs.mkdirSync(sibling);fs.rmdirSync(sibling);}
   injected++;
  };
  load('run-state.ts').atomicWriteJsonSync(status,{host:true});
 }
 function mutateTarget(){
  if(mutated)return;mutated=true;
  if(mode==='external-change'){fs.writeFileSync(external,'{"changed":true}');return;}
  const mutation=mode.split('-').at(-1);
  if(mutation==='add')fs.mkdirSync(path.join(nested,'empty'));
  if(mutation==='remove')fs.rmdirSync(nested);
  if(mutation==='replace'){fs.renameSync(nested,nested+'-old');fs.mkdirSync(nested);fs.rmdirSync(nested+'-old');}
  if(mutation==='transient'||mutation==='roottransient'){const p=path.join(mutation==='roottransient'?target:nested,'gone');fs.writeFileSync(p,'finite transient');fs.unlinkSync(p);}
 }
 // Substitute unavailable/unsupported I/O facts, never guard decisions.
 const facts=loader({'node:fs':{...fs,lstatSync(p,options){
  if(mutated&&path.resolve(p)===path.resolve(nested)&&mode.endsWith('-unobservable'))throw Object.assign(Error('finite unreadable entry'),{code:'EACCES'});
  const stat=fs.lstatSync(p,options);
  if(mutated&&path.resolve(p)===path.resolve(nested)&&mode.endsWith('-unsupported'))return new Proxy(stat,{get(s,k){if(['isDirectory','isFile','isSymbolicLink'].includes(k))return ()=>false;return s[k];}});
  return stat;
 }}});
 const roleApi=directoryCase&&/-(?:unobservable|unsupported)$/.test(mode)?facts('role-recovery.ts'):guardApi;
 const managed=['production-verifier','long-read','confined','product-change','transient','external-change','dispatch-change','auth-structured','rate-structured','policy-structured','conflicting-history','second-failure','transport-refusal','length-writer','unknown-writer','missing-writer','exit0-writer','monitor-writer','collector-writer','authorization-change','identity-replaced','host-publication-conflict','auth-direct','refusal-transport'].includes(mode);
 const writer=mode.endsWith('-writer');
 let freshStore;
 if(writer){process.env.PI_ORCHESTRATOR_RUNS_ROOT=root;freshStore=load('run-state.ts').RunStateStore.create(path.basename(dir),'plan-execute-verify','fresh writer fixture',{},[]);assert.equal(load('run-state.ts').RunStateStore.load(freshStore.runId).state.phases.length,0);}
 let starts=0,charges=0,retryCharges=0,admissions=0,active,workerEnv,helpers=0,closedHelpers=0;let waiting=[];const ready=[];
 const next=()=>ready.length?Promise.resolve(ready.shift()):new Promise(resolve=>waiting.push(resolve));
 const route={provider:'openai-codex',model:'gpt-6-astra',modelArgument:'gpt-6-astra:high',api:'finite-test-api',baseUrl:'https://finite.invalid',systemPrompt:'binding',toolSchemas:[],contextWindow:100000,maxOutputTokens:1000};
 const deps={exports:{},Error,process,Date,Buffer,AbortController,path,os:require('node:os'),structuredClone,queueMicrotask,console,createHash:crypto.createHash,randomBytes:crypto.randomBytes,
  existsSync:fs.existsSync,readFileSync:fs.readFileSync,...roleApi,...confinedApi,...publication,...generation,...live,...retry,...terminal,...timing,...judgment,...require('../src/streaming-redactor.cjs'),...load('run-state.ts'),...load('action-evidence.ts'),
  READ_ONLY_EVIDENCE_TOOLS:['read','grep','find','ls'],VERIFIER_EVIDENCE_TOOLS:['read','grep','find','ls','bash'],
  allocatePhaseEvidence:(_agent,logFile,resultFile)=>({logFile,resultFile:resultFile??file}),appendSubagentPhaseLog(){},rejectLocalModelIfNeeded(){},formatRoutedModel:()=> 'fixed',
  workerExecutionConstraintContext:{getStore(){}},subagentPhaseLogContext:{getStore(){}},
  resolveCompleteWorkerLaunchPrompt:async()=>{
   if(starts===1&&controller!=='direct'&&window==='prepare'){
    if(directoryCase||mode==='external-change'){await Promise.resolve();mutateTarget();}
    if(publicationCase){await Promise.resolve();publishAtBoundary();}
   }
   if(starts===1&&mode==='authorization-change')fs.writeFileSync(input,'{"changedBetweenAuthorizationAndDispatch":true}');
   if(starts===1&&mode==='missing-predecessor')fs.rmSync(file,{force:true});
   if(starts===1&&mode==='replaced-predecessor'){const prior=JSON.parse(fs.readFileSync(file));fs.writeFileSync(file,JSON.stringify({...prior,taskSha256:'0'.repeat(64)}));}
   return {...route,...(starts===1&&mode==='route-change'?{modelArgument:'gpt-6-astra:low'}:{})};
  },
  assertWorkerPromptFitsCapacity(){admissions++;},mkTempDir:async()=>{const d=path.join(root,label+'-tmp-'+starts);fs.mkdirSync(d);return d;},materializeFrozenTestAuthorizationPolicy:()=>({file:path.join(dir,'policy'),sha256:'a'.repeat(64)}),safeFileName:v=>v,writeFile:fs.promises.writeFile,rm:mode==='cleanup-writer'?async()=>{throw Error('finite postdispatch temp cleanup failure');}:fs.promises.rm,
  resolvePiCommand:()=>({command:process.execPath,argsPrefix:[],env:{}}),WORKER_MONITOR_BOOTSTRAP_EXTENSION:'bootstrap',WORKER_NO_OUTPUT_MONITOR_EXTENSION:'monitor',WORKER_EXECUTION_CONSTRAINTS_EXTENSION:'guard',
  buildWindowsEpermSpawnAttempts:(command,args,options)=>[{command,args,options}],
  spawnOwnedWorker:async(command,args,options,recorder,before)=>{
   before?.();workerEnv=options.env;starts++;assert.equal(options.windowsHide,true);const child=new EventEmitter();child.pid=44123+starts;child.stdout=providerCase?new (require('node:stream').PassThrough)():new EventEmitter();child.stderr=new EventEmitter();
   child.reader=providerCase?require('node:readline').createInterface({input:child.stdout}):new EventEmitter();
   if(!providerCase)child.reader.close=()=>{};active=child;
   // Real stream callbacks inherit the creation context. Preserve that causal
   // host-publication attribution when this finite driver emits synthetic I/O.
   const scope=new (require('node:async_hooks').AsyncResource)('injected-worker-stream');
   for(const emitter of [child,child.reader,child.stderr])emitter.emit=scope.bind(emitter.emit,emitter);
   child.scope=scope;
   const born=new Date().toISOString(),observer={pid:44000+starts,parentPid:1,born},member={pid:child.pid,parentPid:observer.pid,born};
   const tracker=new generation.NativeJobTracker({launchId:recorder.launchId,phaseId:recorder.file},name+'-'+mode+'-'+starts,observer);recorder.attachOwnership(tracker);tracker.started(member);tracker.observe({type:'sample',sequence:1,active:1,total:1,rootClosed:false,empty:false,uncertain:false,members:[member]});child.tracker=tracker;
   return child;
  },activateOwnedWorker(child){assert.ok(child.reader.listenerCount('line')&&child.listenerCount('close'));if(waiting.length)waiting.shift()(child);else ready.push(child);},
  // Inert seams for existing production timers; no timer is created or fired.
  setTimeout:()=>({unref(){}}),setInterval:()=>({unref(){}}),clearTimeout(){},clearInterval(){},getPiChildFirstJsonTimeoutMs:()=>0,createInterface:()=>active.reader,isPiJsonProtocolEvent:()=>true,acknowledgeNoOutputAlarm(){},optionalString:v=>typeof v==='string'?v:undefined,
  NO_OUTPUT_MONITOR_READY_MARKER:'FIXTURE_MONITOR_READY',NO_FORCE_KILL_GUARD_READY_MARKER:'FIXTURE_GUARD_READY',isWindowsSpawnEperm:()=>false,formatSpawnFailure:e=>e.message,buildWindowsEpermEvidence:()=>({}),writeWindowsEpermEvidence:async()=>{},
 };
 deps.UnobservedActionEvidenceCollector=deps.ActionEvidenceCollector;
 const common=['ActionEvidenceCollector','SubagentPhaseResultRecorder','isValidBoundPhaseResult','deepFreezeValue','SubagentInfrastructureError','SubagentTerminalAmbiguousError','SubagentDetachedError','isInfrastructureFailure','isNoToolInfrastructureFailure','isProvablyReadOnlySubagent','retryInfrastructureSubagent','sanitizeSubagentResult','providerHealthErrors','classifyProviderHealthError','withProviderHealthError','ProviderRefusalError','classifyProviderRefusal','providerRefusalMessageCandidates','isProviderRefusalMessage','buildProviderRefusalRetryPrompt'];
 const src=declarations('src/substrate.ts',common)+'\n'+(relative==='src/index.ts'?declarations(relative,['ConfirmedSupervisedAbandonError']):'')+'\n'+declarations(relative,[name,name+'Attempt','buildSubagentSystemPrompt','describeJsonEvent','extractMessageText','truncateWithNotice'])+'\n'+declarations('src/substrate.ts',['SUBSTRATE_CAPS','clampSpawnCeiling','SpawnGuard','runBoundedPool','throwIfAborted'])+'\nglobalThis.SpawnGuard=SpawnGuard;globalThis.launch='+name+';';
 const context=vm.createContext(deps);vm.runInContext(ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 const opts={cwd:dir,verifier:(managed||controller!=='direct')&&!writer,externalEvidenceRoots:[evidence],readOnly:!writer&&!['mutation','bash'].includes(mode),phaseMutates:writer||mode==='mutation',agents:new Map([['review',{name:'review',provider:'openai-codex',model:'gpt-6-astra:high',tools:mode==='bash'?['read','bash']:mode==='mutation'?['read','write']:['read','bash']}]]),phaseResultFile:file,
 reserveSpawn(){charges++;if(starts===1&&mode==='dispatch-change')fs.writeFileSync(input,'{"changed":true}');},infrastructureRetry:{file:path.join(artifacts,'claim.retry.json'),reserve(){if(mode==='cap')throw Error('CAP_REFUSED');retryCharges++;}}};
 let invoke=()=>context.launch('review','Review this unchanged product.',opts);
 if(controller!=='direct'){
  // REAL worker-ownership handshake and beforeCreate -> socket.write boundary.
  // Only finite helper/socket I/O is replaced. A rejected second create still
  // closes its helper, and an unexpectedly unsafe RED is driven to completion.
  let server,session;
  const {PassThrough}=require('node:stream'),{AsyncResource}=require('node:async_hooks');
  const ownership=loader({
   // The finite helper has no executable/source artifact; substitute its hash
   // input as I/O too. No physical native file/build is touched or required.
   'node:fs':{...fs,readFileSync(p,...args){return path.basename(p)==='windows-job-observer.cs'?Buffer.from('finite-helper-io'):fs.readFileSync(p,...args);}},
   'node:net':{createServer(){server=new EventEmitter();server.listening=false;server.listen=(_pipe,ready)=>{server.listening=true;queueMicrotask(ready);};server.close=()=>{server.listening=false;};return server;}},
   'node:child_process':{spawn(_command,args,options){
    helpers++;assert.equal(options.windowsHide,true);
    const helper=new EventEmitter(),socket=new EventEmitter(),scope=new AsyncResource('finite-native-helper');
    helper.pid=44000+helpers;helper.stdin=new PassThrough();helper.stdout=new PassThrough();helper.stderr=new PassThrough();
    helper.emit=scope.bind(helper.emit,helper);socket.emit=scope.bind(socket.emit,socket);socket.setEncoding=()=>{};
    let ended=false;
    socket.end=()=>{if(ended)return;ended=true;queueMicrotask(()=>{if(!helper.stdin.writableEnded)helper.stdin.end();helper.stdout.end();helper.stderr.end();socket.emit('end');socket.emit('close');closedHelpers++;helper.emit('close',0,null);});};
    socket.write=text=>{
     const request=JSON.parse(text);assert.equal(request.command,process.execPath);
     assert.ok(request.args.includes('gpt-6-astra:high'),'same explicit Astra HIGH route at actual create request');
     starts++;workerEnv=request.env;
     const born=new Date().toISOString(),member={pid:44123+starts,parentPid:helper.pid,born};
     session={socket,member,finish(code){socket.emit('data',JSON.stringify({type:'sample',sequence:2,active:0,total:1,rootClosed:true,empty:true,uncertain:false,members:[],exitCode:code})+'\n');socket.end();}};
     socket.emit('data',JSON.stringify({type:'started',root:member})+'\n'+JSON.stringify({type:'sample',sequence:1,active:1,total:1,rootClosed:false,empty:false,uncertain:false,members:[member]})+'\n');
    };
    queueMicrotask(()=>{
     server.emit('connection',socket);
     if(starts===1&&window==='hello'){
      if(directoryCase||mode==='external-change')mutateTarget();
      if(publicationCase)publishAtBoundary();
     }
     socket.emit('data',JSON.stringify({type:'hello',token:args[1],observer:{pid:helper.pid,parentPid:1,born:new Date().toISOString()}})+'\n');
    });return helper;
   }},
  })('worker-ownership.ts');
  deps.spawnOwnedWorker=async(...args)=>{
   const child=await ownership.spawnOwnedWorker(...args),scope=new AsyncResource('finite-worker-stream');
   child.reader=new EventEmitter();child.reader.close=()=>{};child.reader.emit=scope.bind(child.reader.emit,child.reader);
   child.stderr.emit=scope.bind(child.stderr.emit,child.stderr);child.scope=scope;child.finish=session.finish;
   child.stdout.resume();child.stderr.resume();active=child;return child;
  };
  deps.activateOwnedWorker=child=>{ownership.activateOwnedWorker(child);assert.ok(child.reader.listenerCount('line')&&child.listenerCount('close'));if(waiting.length)waiting.shift()(child);else ready.push(child);};
  const state={runId:label,intake:{},routingEvidence:[],recoveryLog:[],spawnGuard:new context.SpawnGuard(5)};
  const params={cwd:dir,externalEvidenceRoots:[evidence],task:'Review unchanged evidence',paradigm:'plan-execute-verify',protectedAreasNeeded:[],workerExecutionConstraints:{},maxSubagents:5,maxSubagentsExplicit:true,plannerAgent:'review',plannerModel:'gpt-6-astra:high',plannerProvider:'openai-codex',verifierAgent:'review',verifierModel:'gpt-6-astra:high',verifierProvider:'openai-codex'};
  const forwarded=[];
  const physical=async(agent,prompt,options)=>{
   forwarded.push(options);assert.deepEqual(options.externalEvidenceRoots,[evidence],'caller scope forwarded to inner transport and confined-check authorities');
   // Evidence allocation is I/O; admission, role, route, guard and retry
   // decisions are untouched. Keep artifacts outside observed product roots.
   return context.launch(agent,prompt,{...opts,...options,phaseResultFile:file,infrastructureRetry:{...options.infrastructureRetry,file:opts.infrastructureRetry.file}});
  };
  if(controller==='registered'){
   const native=vm.createContext({exports:{},...roleApi,...load('routes.ts'),spawnSubagent:physical,getCommandTimesForRun:()=>({}),retainFailedWriterHandoff(){},formatRoutedModel:()=> 'openai-codex/gpt-6-astra:high'});
   vm.runInContext(ts.transpileModule(declarations('src/shapes/plan-execute-verify.ts',['spawnChecked','toModelOverride'])+';globalThis.call=spawnChecked;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,native);
   invoke=()=>native.call(state,params,opts.agents,'review','verifier','Review this unchanged product.');
  }else if(controller==='inline'){
   const native=vm.createContext({exports:{},...roleApi,...load('routes.ts'),...load('spawn-budget.ts'),path,createHash:crypto.createHash,existsSync:fs.existsSync,runSubagent:physical,
    runDirFor:()=>artifacts,phaseLogPathFor:()=>file.replace('.result.json','.log'),phaseResultPathFor:()=>file,getCommandTimesForRun:()=>({}),retainFailedWriterHandoff(){},retainTerminalWriterFailure(){},formatRoutedModel:()=> 'openai-codex/gpt-6-astra:high'});
   vm.runInContext(ts.transpileModule(declarations('src/index.ts',['spawnChecked','toModelOverride'])+';globalThis.call=spawnChecked;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,native);
   invoke=()=>native.call(state,params,opts.agents,'review','Review this unchanged product.',undefined,undefined,undefined,undefined,undefined,false,true,'verifier');
  }else{
   const shape=loader({'../substrate':{SpawnGuard:context.SpawnGuard,runBoundedPool:context.runBoundedPool,throwIfAborted:context.throwIfAborted,spawnSubagent:physical,READ_ONLY_EVIDENCE_TOOLS:deps.READ_ONLY_EVIDENCE_TOOLS,getRunProcessTrees:()=>undefined,formatRoutedModel:()=> 'openai-codex/gpt-6-astra:high',truncateWithNotice:context.truncateWithNotice},'../role-recovery':roleApi,'../host-publications':publication,'../write-set':load('write-set.ts'),'../process-generation':generation,'../run-state':load('run-state.ts'),'../supervision':load('supervision.ts')})('shapes/verify-only.ts');
   invoke=async()=>{const result=await shape.verifyOnlyShape.run({params:{...params,paradigm:'verify-only'},agents:opts.agents});return {...result,transportReplacement:result.details.verifierRuns[0].transportReplacement};};
  }
 }
 const pending=invoke().then(value=>({value}),error=>({error}));
 async function drive(second=false){
  const child=await Promise.race([next(),pending.then(()=>undefined)]);if(!child)return;
  if(mode!=='monitor-writer')child.stderr.emit('data',Buffer.from('FIXTURE_MONITOR_READY FIXTURE_GUARD_READY'));
  const emit=e=>providerCase?child.stdout.write(JSON.stringify(e)+'\n'):child.reader.emit('line',JSON.stringify(e));emit({type:'agent_start'});
  const tool=writer||mode==='mutation'?'write':mode==='bash'||mode==='confined'?'bash':'read';
  const command='pi-host-check '+JSON.stringify({operation:'json-sha256',inputs:[input,external],output:'summary.json'});
  for(let i=0;i<(mode==='long-read'?225:1);i++){
   const toolCallId='tool-'+i;emit({type:'tool_execution_start',toolName:tool,toolCallId,args:tool==='bash'?{command:mode==='confined'?command:'arbitrary shell'}:{path:input}});
   if(mode==='confined'){
    // The real registered bash handler's reserved branch, not a driver write.
    let registered;const monitorContext=vm.createContext({process:{env:workerEnv,cwd:()=>dir,stderr:{write(){}}},createBashToolDefinition:()=>({name:'bash'}),NO_OUTPUT_MONITOR_READY_MARKER:'ready',runConfinedCheckFromEnvironment:(id,cmd)=>confinedApi.runConfinedCheckFromEnvironment(id,cmd,workerEnv)});
    vm.runInContext(ts.transpileModule(declarations('src/worker-no-output-monitor.ts',['workerNoOutputMonitor'])+'\nglobalThis.install=workerNoOutputMonitor;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,monitorContext);
    monitorContext.install({registerTool:tool=>{registered=tool;},on(){},events:{emit(){}}});await registered.execute(toolCallId,{command});
   }
   if(mode!=='incomplete-telemetry')emit({type:'tool_execution_end',toolName:tool,toolCallId,result:{content:[]}});
  }
  if(['product-change','transient'].includes(mode)){fs.writeFileSync(input,'{"changed":true}');if(mode==='transient')fs.writeFileSync(input,'{"valid":true}');}
  if(mode==='external-change'&&controller==='direct')fs.writeFileSync(external,'{"changed":true}');
  if(mode==='identity-replaced'){const replacement=input+'.new';fs.writeFileSync(replacement,fs.readFileSync(input));fs.renameSync(replacement,input);}
  if(mode==='host-publication-conflict'){const status=path.join(artifacts,'live-status.json'),bytes=fs.readFileSync(status);fs.writeFileSync(status,'unattributed change');fs.writeFileSync(status,bytes);}
  if(writer)fs.writeFileSync(input,'{"writerPartial":true}');
  if(mode==='external-scratch')fs.writeFileSync(path.join(root,'permitted-private-scratch.txt'),'scratch only, outside synthetic product');
  const reported=second&&!['second-failure','transport-refusal'].includes(mode)||mode==='semantic-fail'||mode==='cleanup-writer';
  if(providerCase){
   if(mode==='provider-late-writer'){
    child.emit('error',new Error('finite child transport failure'));
    const failed=await pending;assert.ok(failed.error,'original generic error settles before late terminal receipt');
    assert.equal(starts,1,'generic error never creates replacement authority');
   }
   const eof=child.reader.closed?Promise.resolve():new Promise(resolve=>child.reader.once('close',resolve));
   // Real readline final unterminated line: close() genuinely disables this.
   child.stdout.end(JSON.stringify({type:'message_end',message:providerMessage}));await eof;
  }
  else if(mode!=='missing-writer')emit({type:'message_end',message:{role:'assistant',stopReason:writer?(mode==='length-writer'?'length':['exit0-writer','cleanup-writer'].includes(mode)?'stop':'unknown'):reported?'stop':'error',content:reported?(controller==='verify-only'?JSON.stringify({overall:'pass',reasons:[],checks:[{id:'check-1',description:'unchanged',status:'pass',citations:['finite safe read']}] }):'FAIL: semantic finding'):'',errorMessage:writer?undefined:reported?undefined:mode==='auth'?'authentication token expired':mode==='rate'?'rate limit exceeded':mode==='refusal'||mode==='refusal-transport'||second&&mode==='transport-refusal'?'provider policy refused; try rephrasing':'network provider failed',
   errorName:mode==='auth-direct'?'AuthenticationError':undefined,
   error:mode==='auth-structured'?{name:'AuthenticationError'}:mode==='rate-structured'?{code:'rate_limit_exceeded'}:mode==='policy-structured'?{code:'content_policy_violation'}:undefined,
   diagnostics:[...(mode==='conflicting-history'?[{type:'provider_transport_failure',error:{code:'invalid_api_key'}}]:[]),{type:'provider_transport_failure',details:{eventsEmitted:true}}]}});
  if(!second&&controller!=='direct'&&window==='failure'&&(directoryCase||mode==='external-change'))mutateTarget();
  if(mode==='collector-writer'){
   const journal=fs.readdirSync(dir).filter(name=>name.endsWith('.cancellations.jsonl'))[0];assert.ok(journal);fs.appendFileSync(path.join(dir,journal),'corrupted-owned-fixture');
  }
  if(!providerCase)emit({type:'agent_end'});
  if(controller!=='direct')child.finish(reported?0:1);
  else {
   child.scope.runInAsyncScope(()=>{child.tracker.observe({type:'sample',sequence:2,active:mode==='survivor'?1:0,total:1,rootClosed:true,empty:mode!=='survivor',uncertain:mode==='unknown',members:[]});child.tracker.observerClosed(mode!=='survivor');});
   child.emit('close',reported||writer?0:1);
  }
 }
 const replaced=['eligible','external-scratch','refusal','production-verifier','long-read','confined','second-failure','transport-refusal'];
 await drive();await drive(true);
 const outcome=await pending;
 publicationInjection=undefined;
 if(controller!=='direct'){
  console.log('COUNTS '+JSON.stringify({controller,mode,window,injected,helpers,closedHelpers,createRequests:starts,replacementCreates:Math.max(0,starts-1),firstFailure:fs.existsSync(file)?JSON.parse(fs.readFileSync(file)).settlement:'unavailable',error:outcome.error?.message}));
  assert.equal(closedHelpers,helpers,'every finite native helper/channel ended naturally');
 }
 if(['eligible','external-scratch','production-verifier','long-read','confined','publication-outside-control'].includes(mode)){assert.equal(outcome.error,undefined,outcome.error?.stack);assert.equal(starts,2);if(controller==='direct'){assert.equal(charges,2);assert.equal(retryCharges,1);}assert.equal(admissions,2);assert.ok(fs.existsSync(file.replace('.result.json','-transport-replacement.result.json')));assert.equal(JSON.parse(fs.readFileSync(file)).settlement,'transport_read_only');
  const first=JSON.parse(fs.readFileSync(file)),claim=JSON.parse(fs.readFileSync(path.join(artifacts,'claim.retry.json')));assert.match(first.actionEvidence.replacementSafety.targetBinding,/^[a-f0-9]{64}$/);assert.equal(first.actionEvidence.replacementSafety.targetBinding,claim.targetBinding);
  assert.equal(claim.transportReplacementConsumed,true);assert.ok(first.failureDiagnostics.diagnostics.some(d=>d.type==='provider_transport_failure'));
  assert.ok(claim.predecessors.length);assert.ok(generation.assessRetryPredecessors(claim.predecessors).every(tree=>tree.status==='clean'),'whole-job closure is separate from SDK settlement');
  if(controller!=='direct'){assert.equal(first.processTree.nativeJob.rootClosed,true);assert.equal(first.processTree.nativeJob.empty,true);assert.equal(first.processTree.nativeJob.observerEnded,true);}
  if(controller==='verify-only')assert.equal(outcome.value.details.status,'pass');
  assert.equal(outcome.value.transportReplacement.firstFailureResult,file);assert.ok(outcome.value.transportReplacement.replacementResult.endsWith('-transport-replacement.result.json'));
 }
 else if(mode==='refusal'){assert.equal(outcome.error,undefined,outcome.error?.stack);assert.equal(starts,2);assert.equal(JSON.parse(fs.readFileSync(file)).settlement,'provider_refused_read_only');assert.notEqual(JSON.parse(fs.readFileSync(path.join(artifacts,'claim.retry.json'))).transportReplacement,true);}
 else if(mode==='second-failure'||mode==='transport-refusal'){assert.ok(outcome.error);assert.equal(starts,2);assert.equal(retryCharges,1);}
 else if(writer){assert.ok(outcome.error?.name==='SubagentTerminalAmbiguousError',outcome.error?.stack);assert.equal(starts,1);assert.equal(fs.readFileSync(input,'utf8'),'{"writerPartial":true}');
  const runApi=load('run-state.ts'),owned=runApi.RunStateStore.load(freshStore.runId).state;assert.equal(owned.phases[0].status,'pending');assert.equal(owned.physicalAttempts.length,1);
  freshStore.markTerminalNoRetry(0,'review',{...outcome.error.info,phaseIndex:0,phaseName:'review',recordedAt:new Date().toISOString(),observed:['input.json'],unobservableScopes:['lost tool report']});
  const partial=runApi.inspectRetainedPartials(freshStore.runId).partials[0];
  if(providerCase){
   const expected=JSON.parse(JSON.stringify(require('../src/streaming-redactor.cjs').projectWorkerFailureDiagnostics(providerMessage)));
   const sidecar=JSON.parse(fs.readFileSync(file));
   assert.deepEqual(sidecar.failureDiagnostics,expected,'provider-generated JSONL survives actual launcher, recorder and EOF');
   assert.deepEqual(partial.failureDiagnostics,expected);assert.equal(partial.retryAllowed,false);
   assert.ok(!JSON.stringify(partial).includes('PRIVATE_CANARY_468'));
   const status=live.refreshLiveStatus(path.dirname(freshStore.terminalStatePath(0,'review')),{publish:false,observeProcess:()=>({status:'dead',evidence:'ESRCH'})});
   assert.ok(JSON.stringify(status).includes(JSON.stringify(expected.terminalObservation)));
   if(mode==='provider-late-writer')assert.ok(outcome.error.info.errorMessage.includes('finite child transport failure'),'late observation never redefines original error outcome');
  }
  assert.equal(partial.launchId,owned.physicalAttempts[0].launchId);assert.equal(partial.taskSha256,owned.physicalAttempts[0].taskSha256);assert.equal(partial.artifacts.result.status,'available');assert.equal(partial.continuation,undefined);assert.equal(runApi.inspectRetainedPartials(freshStore.runId).continuation.supported,false);
 }
 else if(mode==='semantic-fail'){assert.equal(starts,1);assert.equal(outcome.value.text,'FAIL: semantic finding');}
 else {
  if(publicationCase){if(mode!=='publication-control'||window!=='failure')assert.equal(injected,1,'adverse publication interval exercised');assert.equal(starts,1,'in-target interval must prevent second native create');}
  assert.ok(outcome.error,mode);assert.equal(starts,1,'unsafe replacement forbidden '+mode);
  if(controller!=='direct'){
   const first=JSON.parse(fs.readFileSync(file));assert.equal(first.settlement,'transport_read_only');
   assert.ok(first.failureDiagnostics.diagnostics.some(d=>d.type==='provider_transport_failure'));
   assert.equal(first.processTree.nativeJob.observerEnded,true);assert.equal(first.processTree.nativeJob.empty,true);
  }
 }
 if(controller==='direct'){await assert.rejects(invoke());assert.equal(starts,replaced.includes(mode)?2:1);}
 console.log('PASS complete '+label);
}
// Scope-only recovery check: finite settled worker reports trigger the REAL
// recovery planner callback. This is forwarding coverage, not replacement or
// physical closure proof (the matrix above supplies those separately).
async function recoveryPlannerScope(){
 const cwd=path.join(root,'recovery-scope'),evidence=cwd+'-evidence';fs.mkdirSync(cwd);fs.mkdirSync(evidence);
 const launches=[];
 const native=vm.createContext({exports:{},...guardApi,...load('routes.ts'),getCommandTimesForRun:()=>({}),retainFailedWriterHandoff(){},formatRoutedModel:()=> 'openai-codex/gpt-6-astra:high',
  spawnSubagent:async(agent,task,options)=>{launches.push(options);options.reserveSpawn();return {agentName:agent,provider:'openai-codex',model:'gpt-6-astra:high',exitCode:0,text:launches.length<=2?'{}':'{"groups":[["RC-1"]]}',...(launches.length<=2?{contextExhaustionSignal:true}:{} )};},
 });
 vm.runInContext(ts.transpileModule(declarations('src/substrate.ts',['SUBSTRATE_CAPS','clampSpawnCeiling','SpawnGuard'])+'\n'+declarations('src/shapes/plan-execute-verify.ts',['spawnChecked','toModelOverride'])+';globalThis.call=spawnChecked;globalThis.Guard=SpawnGuard;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,native);
 const state={spawnGuard:new native.Guard(5),intake:{},routingEvidence:[]},params={cwd,externalEvidenceRoots:[evidence],task:'inspect',plannerAgent:'review',protectedAreasNeeded:[]};
 await assert.rejects(native.call(state,params,new Map(),'review','verifier','Inspect all evidence.'),/ROLE_RECOVERY_EXHAUSTED/);
 assert.equal(launches.length,4);for(const options of launches)assert.deepEqual(options.externalEvidenceRoots,[evidence]);
 assert.equal(launches[2].readOnly,true);assert.equal(launches[2].verifier,false);assert.equal(launches[2].recoverableRole,'planner');
 launches.length=2;
 await native.call({...state,spawnGuard:new native.Guard(5)},params,new Map(),'review','planner','Plan from declared evidence.');
 assert.equal(launches[2].readOnly,true);assert.equal(launches[2].recoverableRole,'planner');assert.deepEqual(launches[2].externalEvidenceRoots,[evidence]);
 console.log('PASS registered initial/recovery planner scope forwarding (finite role facts only)');
}
(async()=>{try{
 for(const scenario of ['ws-decode','http-name','eof','envelope-response.done']){
  providerMessage=await providerFixture(scenario);
  for(const [relative,name] of [['src/substrate.ts','spawnSubagent'],['src/index.ts','runSubagent']]){
   await exercise(relative,name,'provider-source-writer','direct',scenario);
   if(scenario==='ws-decode')await exercise(relative,name,'provider-late-writer','direct',scenario);
  }
 }
 if(process.argv.includes('--diagnostic-only')){complete=true;process.exitCode=0;console.log('PASS provider-to-both-launchers diagnostic EOF checks; zero children/models');return;}
 await recoveryPlannerScope();for(const [relative,name]of (process.argv.includes('--publication-only')?[]:[['src/substrate.ts','spawnSubagent'],['src/index.ts','runSubagent']]))for(const mode of ['eligible','external-scratch','mutation','bash','incomplete-telemetry','survivor','unknown','missing-predecessor','replaced-predecessor','auth','rate','refusal','semantic-fail','route-change','cap','production-verifier','long-read','confined','product-change','transient','external-change','dispatch-change','auth-structured','rate-structured','policy-structured','conflicting-history','second-failure','transport-refusal','length-writer','unknown-writer','missing-writer','exit0-writer','monitor-writer','collector-writer','authorization-change','identity-replaced','host-publication-conflict','auth-direct','refusal-transport','cleanup-writer'])await exercise(relative,name,mode);for(const controller of (process.argv.includes('--publication-only')?[]:['registered','inline','verify-only'])){
 for(const window of ['failure','prepare']){
  await exercise(controller==='inline'?'src/index.ts':'src/substrate.ts',controller==='inline'?'runSubagent':'spawnSubagent','external-change',controller,window);
  for(const scope of ['workspace','external'])for(const mutation of ['add','remove','replace','transient','roottransient','unobservable','unsupported'])await exercise(controller==='inline'?'src/index.ts':'src/substrate.ts',controller==='inline'?'runSubagent':'spawnSubagent','directory-'+scope+'-'+mutation,controller,window);
 }
 await exercise(controller==='inline'?'src/index.ts':'src/substrate.ts',controller==='inline'?'runSubagent':'spawnSubagent','directory-external-transient',controller,'hello');
 for(const mode of ['production-verifier','confined'])await exercise(controller==='inline'?'src/index.ts':'src/substrate.ts',controller==='inline'?'runSubagent':'spawnSubagent',mode,controller);
}
// Owner468 supersedes the old in-target positive. Retain every adverse result
// and outside-root positive across all three physical create boundaries, even
// when a counterexample fails. Each exercise drives any unsafe request2 to
// natural closure before asserting; helper startup is not a worker create.
const publicationFailures=[];
for(const controller of ['registered','inline','verify-only']){
 const relative=controller==='inline'?'src/index.ts':'src/substrate.ts',name=controller==='inline'?'runSubagent':'spawnSubagent';
 for(const mode of ['publication-control','publication-transient','publication-equal','publication-outside-control'])for(const window of ['failure','prepare','hello']){
  try{await exercise(relative,name,mode,controller,window);}catch(error){publicationFailures.push(error);console.error('PUBLICATION_REGRESSION '+controller+'/'+mode+'/'+window+': '+error.message);}
 }
}
if(publicationFailures.length)throw new AggregateError(publicationFailures,'publication attribution regressions remain unresolved');
complete=true;process.exitCode=0;console.log('PASS focused complete launcher/controller/recorder cases and real native-create boundary with finite I/O; zero real children/models');}finally{await Promise.resolve();fs.rmSync(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
process.once('beforeExit',()=>{if(!complete)console.error('INCOMPLETE launcher transport cases');});
