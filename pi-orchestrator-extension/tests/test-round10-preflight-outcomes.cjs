'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..'),ts=require(path.join(ROOT,'node_modules/typescript'));
const load=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false}),judgment=load(path.join(ROOT,'src/judgment.ts')),sub=load(path.join(ROOT,'src/substrate.ts')),generation=load(path.join(ROOT,'src/process-generation.ts'));
const source=fs.readFileSync(path.join(ROOT,'src/substrate.ts'),'utf8'),ast=ts.createSourceFile('substrate.ts',source,ts.ScriptTarget.Latest,true),declaration=ast.statements.find(n=>n.name?.text==='preflightProviderHealth').getText(ast).replace(/^export\s+/,'');
// The shared settlement compiler deliberately extracts only its own fixture's
// closure. Bind the diagnostic closure locally from unchanged production ASTs,
// including the one WeakMap shared by launcher, retry wrapper and preflight.
function providerHealthBindings(){
 const names=['providerHealthErrors','classifyProviderHealthError','withProviderHealthError'];
 const declarations=names.map(name=>{const node=ast.statements.find(n=>n.name?.text===name||n.declarationList?.declarations.some(d=>d.name?.text===name));assert.ok(node,'production diagnostic declaration '+name);return node.getText(ast).replace(/^export\s+/,'');}).join('\n');
 const context=vm.createContext({...judgment,Error,Date,Number,Object,WeakMap});
 vm.runInContext(ts.transpileModule(declarations+';globalThis.bindings={'+names.join(',')+'};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 return context.bindings;
}
async function check(kind){
 let calls=0,callback;const updates=[];const modelError='synthetic-private-provider-body';
 const context=vm.createContext({...judgment,...providerHealthBindings(),Error,console,process,Date,Map,Math,Number,SubagentInfrastructureError:sub.SubagentInfrastructureError,RetryCleanupError:generation.RetryCleanupError,PreflightOwnershipFence:sub.PreflightOwnershipFence,
  formatRoutedModel:()=> 'owner-route',AbortController:class{signal={aborted:false};abort(){this.signal.aborted=true;}},setTimeout:fn=>{callback=fn;return {unref(){}};},clearTimeout(){},
  assessResultProcessTrees:()=>[{status:kind==='survivors'?'survivors':kind==='unknown'?'unknown':'clean'}],
  spawnSubagent:async()=>{calls++;if(kind==='setting')throw Error('Unsupported thinking level minimal; '+modelError);if(kind==='unavailable')throw Error('model not found; '+modelError);if(kind==='timeout'){callback();throw Error(modelError);}if(kind==='typed')throw new generation.RetryCleanupError();return {text:'pong',events:3};},
 });vm.runInContext(ts.transpileModule(declaration+';globalThis.preflight=preflightProviderHealth;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 if(kind==='typed'){await assert.rejects(context.preflight([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd:ROOT,allowLocalModel:false}),e=>e instanceof generation.RetryCleanupError);return;}
 const [result]=await context.preflight([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd:ROOT,allowLocalModel:false,onProgress:t=>updates.push(t)});
 const outcome=['clean','survivors','unknown'].includes(kind)?'success':kind==='setting'?'setting_refusal':kind==='unavailable'?'unavailable':'timeout';
 assert.equal(result.modelOutcome,outcome);assert.equal(result.ok,kind==='clean');
 if(['survivors','unknown'].includes(kind)){assert.equal(result.cleanup.status,kind);assert.equal(result.error.type,'cleanup');assert.match(updates.join('\n'),/MODEL SUCCESS/);assert.equal(calls,1);}
 if(kind==='setting'){assert.equal(result.error.type,'setting_refusal');assert.match(result.error.message,/SETTING REFUSAL/);assert.equal(calls,1);}
 if(kind==='unavailable'){assert.equal(result.error.type,'not_found');assert.equal(calls,1);}
 if(kind==='timeout'){assert.equal(result.error.type,'timeout');assert.equal(calls,2);}
 assert.ok(!JSON.stringify({result,updates}).includes(modelError),'raw diagnostic is never persisted in structured outcomes/progress');
}
async function productionChain(kind,publicRoute=false,relative='src/substrate.ts',diagnosticShape='assistant',competing={}){
 const fixture=require('./test-2026-10-06-round7-worker-settlement.cjs'),{EventEmitter}=require('node:events');
 const dir=fs.mkdtempSync(path.join(fixture.SCRATCH,'chain-'));let calls=0,timer;
 const requestedRoutes=[],sentinels=['synthetic-private-provider-body','private-reasoning-canary','synthetic-private-stderr-warning','synthetic-private-credential-canary'];
 const updates=[],inert={unref(){}},tree={schemaVersion:1,rootPid:44002,rootBorn:'2026-10-19T00:00:00.000Z',observedAt:'2026-10-19T00:00:00.000Z',members:[{pid:44002,parentPid:1,born:'2026-10-19T00:00:00.000Z'}],status:'clean',survivors:[],unknown:[]};
 const health=providerHealthBindings();
 const dependencies={...judgment,...health,Error,withInfrastructureRetry:load(path.join(ROOT,'src/infrastructure-retry.ts')).withInfrastructureRetry,assessResultProcessTrees:outputs=>outputs.map(output=>generation.assessTreeWithObserver(output.processTree??output.processTrees[0],()=>({status:'dead',evidence:'ESRCH'}))),allocatePhaseEvidence:()=>({logFile:path.join(dir,'phase-'+calls+'.log'),resultFile:path.join(dir,'phase-'+calls+'.result.json')}),appendSubagentPhaseLog:sub.appendSubagentPhaseLog,rejectLocalModelIfNeeded(){},formatRoutedModel:(p,m)=>p+'/'+m,workerExecutionConstraintContext:{getStore:()=>({noForceKill:true})},subagentPhaseLogContext:{getStore(){}},
  resolveCompleteWorkerLaunchPrompt:async()=>{if(kind==='typed')throw new generation.RetryCleanupError();return {provider:'offline',model:'worker',modelArgument:'worker:high',systemPrompt:'binding',toolSchemas:[],contextWindow:10000,maxOutputTokens:1000};},assertWorkerPromptFitsCapacity(){},mkTempDir:async()=>dir,materializeFrozenTestAuthorizationPolicy:()=>({file:'inert',sha256:'a'.repeat(64)}),safeFileName:v=>v,writeFile:async()=>{},rm:async()=>{},resolvePiCommand:()=>({command:'injected-only',argsPrefix:[],env:{}}),WORKER_MONITOR_BOOTSTRAP_EXTENSION:'bootstrap',WORKER_NO_OUTPUT_MONITOR_EXTENSION:'monitor',WORKER_EXECUTION_CONSTRAINTS_EXTENSION:'guard',buildWindowsEpermSpawnAttempts:(command,args,options)=>[{command,args,options}],emptyToolCallSummary:()=>({total:0,mutating:0,byTool:{}}),ActionEvidenceCollector:class{observe(){}finalize(){return {entries:[]};}},ProcessGenerationTracker:class{constructor(pid,_observer,binding){this.tree={...structuredClone(tree),...binding};}sample(){}rootClosed(){}current(){return structuredClone(this.tree);}},
  spawn(){calls++;const child=new EventEmitter(),reader=new EventEmitter();reader.close=()=>{};child.pid=44002;child.stdout=reader;child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.stdin.end=()=>{};child.deliver=()=>{reader.emit('line',JSON.stringify({type:'agent_start'}));if(kind==='timeout'||competing.elapsed)timer();let errorMessage=kind==='setting'?'Unsupported thinking level minimal; synthetic-private-provider-body':kind==='unavailable'?(competing.unsupported?'unsupported model; synthetic-private-provider-body':'model not found; synthetic-private-provider-body'):kind==='timeout'?'synthetic-private-provider-body':undefined;if(competing.warning){errorMessage+='; token=synthetic-private-credential-canary';child.stderr.emit('data',Buffer.from('synthetic-private-stderr-warning'));}if(diagnosticShape==='stderr')child.stderr.emit('data',Buffer.from(errorMessage??'synthetic-private-provider-body'));reader.emit('line',JSON.stringify({type:'message_end',...(errorMessage&&diagnosticShape==='top'?{errorMessage}:{}),message:{role:'assistant',stopReason:errorMessage?'error':'stop',content:[{type:'thinking',thinking:'private-reasoning-canary'},{type:'text',text:errorMessage?'':'pong'}],...(errorMessage&&diagnosticShape==='assistant'?{errorMessage}:{}),...(errorMessage&&diagnosticShape==='nested'?{error:{message:errorMessage}}:{})}}));reader.emit('line',JSON.stringify({type:'agent_end'}));child.emit('close',0);};return child;},
  // Activation is after the async spawn seam and all production readers.
  // No scheduling padding: fail causally if a fixture ever delivers too early.
  activateOwnedWorker:child=>{assert.ok(child.stdout.listenerCount('line')>0,'production stdout reader installed');assert.ok(child.stderr.listenerCount('data')>0,'production stderr reader installed');assert.ok(child.listenerCount('close')>0,'production close observer installed');child.stderr.emit('data',Buffer.from('MONITOR-READY GUARD-READY'));child.deliver();},
  setTimeout:()=>inert,setInterval:()=>inert,clearTimeout(){},clearInterval(){},getPiChildFirstJsonTimeoutMs:()=>0,createInterface:({input})=>input,isPiJsonProtocolEvent:()=>true,acknowledgeNoOutputAlarm(){},optionalString:v=>typeof v==='string'?v:undefined,NO_OUTPUT_MONITOR_READY_MARKER:'MONITOR-READY',NO_FORCE_KILL_GUARD_READY_MARKER:'GUARD-READY',classifyProviderRefusal:sub.classifyProviderRefusal,isWindowsSpawnEperm:()=>false,SubagentDetachedError:class extends Error{},SubagentTerminalAmbiguousError:class extends Error{},formatSpawnFailure:e=>e.message,buildWindowsEpermEvidence:()=>({}),writeWindowsEpermEvidence:async()=>{},
 };
 const launch=fixture.compile(relative,relative==='src/substrate.ts'?'spawnSubagent':'runSubagent',dependencies).launch;
 const assertPublications=()=>{
  const files=fs.readdirSync(dir).filter(name=>name.endsWith('.result.json'));
  assert.equal(files.length,calls,'one actual recorder publication per fixture launch');
  for(const file of files){
   const saved=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
   assert.equal(saved.eventCount,3,'all delivered protocol events reached the production recorder');
   assert.ok(saved.completedAt,'natural fixture close terminalized its production recorder');
   if(['clean','survivors','unknown'].includes(kind)){
    assert.equal(saved.status,'complete');assert.equal(saved.result.text,'pong');assert.equal(saved.result.events,3);
    assert.equal(saved.terminal.finalState,'reported');assert.equal(saved.terminal.reportPresent,true);
   }else{
    assert.equal(saved.status,'incomplete');assert.equal(saved.result,undefined,'provider failure never fabricates a successful report');
    assert.equal(saved.terminal.stopCategory,'error');assert.equal(saved.terminal.reportPresent,false);assert.equal(saved.terminal.finalState,'incomplete');
   }
  }
 };
 const context=vm.createContext({...judgment,...health,Error,console,process,Date,Map,Math,Number,SubagentInfrastructureError:sub.SubagentInfrastructureError,RetryCleanupError:generation.RetryCleanupError,PreflightOwnershipFence:sub.PreflightOwnershipFence,
  formatRoutedModel:(p,m)=>p+'/'+m,AbortController:class{signal={aborted:false,addEventListener(){},removeEventListener(){}};abort(){this.signal.aborted=true;}},setTimeout:fn=>{timer=fn;return inert;},clearTimeout(){},spawnSubagent:async(...args)=>{requestedRoutes.push([args[2].modelOverride.provider,args[2].modelOverride.model]);try{return await launch(args[0],args[1],{...args[2],phaseResultFile:path.join(dir,'phase-'+calls+'.result.json'),phaseLogFile:path.join(dir,'phase-'+calls+'.log'),workerExecutionConstraints:{noForceKill:true}});}catch(error){console.log('LAUNCH_FACT '+kind+' '+error.name+' dependency='+(/^[A-Za-z0-9_]+ is not defined$/.test(error.message)?error.message.split(' ')[0]:'none'));throw error;}}, 
  assessResultProcessTrees:outputs=>outputs.map(output=>generation.assessTreeWithObserver(output.processTree,()=>kind==='unknown'?{status:'unknown'}:kind==='survivors'?{status:'alive',startedAt:Date.parse(tree.rootBorn),birthIdentity:tree.rootBorn}:{status:'dead',evidence:'ESRCH'})),
 });vm.runInContext(ts.transpileModule(declaration+';globalThis.preflight=preflightProviderHealth;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 try{
  if(kind==='typed'){await assert.rejects(context.preflight([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd:dir,allowLocalModel:false}),e=>e instanceof generation.RetryCleanupError);return;}
  if(publicRoute){
   const ast=ts.createSourceFile('index.ts',fs.readFileSync(path.join(ROOT,'src/index.ts'),'utf8'),ts.ScriptTarget.Latest,true),routeSource=ast.statements.find(n=>n.name?.text==='runProviderPreflight').getText(ast);
   const routeContext=vm.createContext({...judgment,Date,Math,Error,PreflightOwnershipFence:sub.PreflightOwnershipFence,preflightProviderHealth:context.preflight,preflightBoundFromEnv:(_key,value)=>value,PREFLIGHT_PING_TIMEOUT_MS:20000,PREFLIGHT_TOTAL_TIMEOUT_MS:60000,formatRoutedModel:(p,m)=>p+'/'+m});vm.runInContext(ts.transpileModule(routeSource+';globalThis.route=runProviderPreflight;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,routeContext);
   const params={cwd:dir,allowLocalModel:false,plannerAgent:'planner',executorAgent:'coder',verifierAgent:'reviewer',plannerFallbackProvider:'offline',plannerFallbackModel:'fallback',executorFallbackProvider:'offline',executorFallbackModel:'fallback',verifierFallbackProvider:'offline',verifierFallbackModel:'fallback'};
   if(competing.noFallback)for(const role of ['planner','executor','verifier']){delete params[role+'FallbackProvider'];delete params[role+'FallbackModel'];}
   const agents=new Map(['planner','coder','reviewer'].map(name=>[name,{name,provider:'openai-codex',model:'gpt-6-astra:high'}]));
   let refusal;await assert.rejects(routeContext.route(params,agents,undefined,undefined,text=>updates.push(text)),error=>{refusal=error;return true;});assert.equal(refusal.providerError?.type,kind==='setting'?'setting_refusal':kind==='unavailable'?'not_found':'cleanup');assert.match(refusal.message,kind==='setting'?/SETTING REFUSAL/:kind==='unavailable'?/MODEL UNAVAILABLE/:/MODEL SUCCESS/);
   assert.equal(refusal.providerError?.provider,'openai-codex');assert.equal(refusal.providerError?.model,'gpt-6-astra:high','public attachment retains the requested primary route');
   const fallbackAllowed=kind==='unavailable'&&!competing.noFallback;
   assert.equal(calls,fallbackAllowed?4:1,'only unavailable can probe each configured role fallback, once');
   assert.deepEqual(requestedRoutes,[['openai-codex','gpt-6-astra:high'],...(fallbackAllowed?Array.from({length:3},()=>['offline','fallback']):[])],'exact primary route, then configured fallbacks without unknown retries');
   assert.equal(updates.filter(text=>text.includes('trying fallback')).length,fallbackAllowed?3:0);assertPublications();
   for(const sentinel of sentinels)assert.ok(!JSON.stringify({message:refusal.message,providerError:refusal.providerError,updates}).includes(sentinel),'safe public refusal/progress');
   const live=load(path.join(ROOT,'src/live-status.ts'));live.refreshLiveStatus(dir,{observeProcess:()=>({status:'dead',evidence:'ESRCH'})});
   for(const file of fs.readdirSync(dir).filter(name=>fs.statSync(path.join(dir,name)).isFile()))for(const sentinel of sentinels)assert.ok(!fs.readFileSync(path.join(dir,file),'utf8').includes(sentinel),'safe route sidecars/logs');return;
  }
  const [result]=await context.preflight([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd:dir,allowLocalModel:false,onProgress:text=>updates.push(text)});
  console.log('CHAIN_FACT '+kind+' outcome='+result.modelOutcome+' cleanup='+result.cleanup?.status+' type='+result.error?.type+' launches='+calls);
  assert.equal(result.modelOutcome,['clean','unknown','survivors'].includes(kind)?'success':kind==='setting'?'setting_refusal':kind==='unavailable'?'unavailable':'timeout');assert.equal(result.ok,kind==='clean');assert.equal(calls,kind==='timeout'?2:1);
  assert.equal(result.attempts,kind==='timeout'?2:1);
  assert.equal(result.provider,'openai-codex');assert.equal(result.model,'gpt-6-astra:high');
  assert.deepEqual(requestedRoutes,Array.from({length:kind==='timeout'?2:1},()=>['openai-codex','gpt-6-astra:high']),'requested route is unchanged by diagnostic selection');
  if(['unknown','survivors'].includes(kind)){assert.equal(result.cleanup.status,kind);assert.equal(result.error.type,'cleanup');assert.match(updates.join('\n'),/MODEL SUCCESS/);}
  if(kind==='setting'){assert.equal(result.error.type,'setting_refusal');assert.match(result.error.message,/SETTING REFUSAL/);}
  if(kind==='unavailable')assert.equal(result.error.type,'not_found');
  if(kind==='timeout')assert.equal(result.error.type,'timeout');
  assertPublications();
  const live=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false})(path.join(ROOT,'src/live-status.ts'));live.refreshLiveStatus(dir,{observeProcess:()=>({status:'dead',evidence:'ESRCH'})});
  for(const file of fs.readdirSync(dir).filter(name=>fs.statSync(path.join(dir,name)).isFile()))for(const sentinel of sentinels)assert.ok(!fs.readFileSync(path.join(dir,file),'utf8').includes(sentinel),'safe actual sidecars/log/projection '+file);
  for(const sentinel of sentinels)assert.ok(!JSON.stringify({result,updates}).includes(sentinel));console.log('PASS production launch/preflight '+kind);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
let completed=false,active='direct',caseCount=0;
process.exitCode=1;
process.once('beforeExit',()=>{if(!completed)console.error('PREFLIGHT_EXECUTION_INCOMPLETE case='+active+' completed='+caseCount+'/47');});
(async()=>{
 const cp=require('node:child_process');for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=()=>{throw Error('CHILD_CAPABILITY_DENIED');};require('node:module').syncBuiltinESMExports();
 const failures=[],counts={direct:0,stderr:0,diagnostic:0,chain:0,route:0,competing:0};
 async function runCase(group,prefix,label,body){
  active=group+'/'+label;
  try{await body();counts[group]++;caseCount++;console.log('PASS preflight case '+active);}
  catch(error){failures.push(active);console.error(prefix+' '+label+' '+error.name);}
 }
 try{
  for(const kind of ['clean','survivors','unknown','setting','unavailable','timeout','typed'])await runCase('direct','PREFLIGHT_OUTCOME_REGRESSION',kind,()=>check(kind));
  for(const relative of ['src/substrate.ts','src/index.ts']){
   for(const kind of ['clean','setting','unavailable'])await runCase('stderr','PREFLIGHT_STDERR_REGRESSION',relative+' '+kind,()=>productionChain(kind,false,relative,'stderr'));
   for(const shape of ['top','nested'])await runCase('diagnostic','PREFLIGHT_DIAGNOSTIC_REGRESSION',relative+' '+shape,()=>productionChain('setting',false,relative,shape));
   for(const kind of ['clean','survivors','unknown','setting','unavailable','timeout','typed'])await runCase('chain','PREFLIGHT_CHAIN_REGRESSION',relative+' '+kind,()=>productionChain(kind,false,relative));
   for(const kind of ['setting','unknown','survivors'])await runCase('route','PREFLIGHT_ROUTE_REGRESSION',relative+' '+kind,()=>productionChain(kind,true,relative));
  }
  // Competing diagnostics traverse the same production launcher/wrapper,
  // recorder, private metadata and public policy as the existing cases.
  // elapsed invokes only the existing inert ping observation, never a timer.
  for(const kind of ['unavailable','setting'])for(const elapsed of [false,true]){
   await runCase('competing','PREFLIGHT_COMPETING_REGRESSION',kind+' elapsed='+elapsed,()=>productionChain(kind,false,'src/substrate.ts','assistant',{warning:true,elapsed}));
   await runCase('competing','PREFLIGHT_COMPETING_REGRESSION','public '+kind+' elapsed='+elapsed,()=>productionChain(kind,true,'src/substrate.ts','assistant',{warning:true,elapsed}));
  }
  await runCase('competing','PREFLIGHT_COMPETING_REGRESSION','unsupported model',()=>productionChain('unavailable',false,'src/substrate.ts','assistant',{warning:true,unsupported:true}));
  await runCase('competing','PREFLIGHT_COMPETING_REGRESSION','public terminal without fallback',()=>productionChain('unavailable',true,'src/substrate.ts','assistant',{warning:true,noFallback:true}));
  assert.equal(failures.length,0);assert.deepEqual(counts,{direct:7,stderr:6,diagnostic:4,chain:14,route:6,competing:10});assert.equal(caseCount,47);
  completed=true;console.log('PASS preflight coverage 47/47: direct7 stderr6 top/nested4 assistant-chain14 public-route6 competing10');
  console.log('PASS complete launch/wrapper/preflight/public routes and safe sidecars/log/projection/progress');process.exitCode=0;
 }finally{fs.rmSync(require('./test-2026-10-06-round7-worker-settlement.cjs').SCRATCH,{recursive:true,force:true});}
})().catch(()=>{console.error('ROUND10_PREFLIGHT_OUTCOMES_FAILED (safe categories only)');process.exitCode=1;});
