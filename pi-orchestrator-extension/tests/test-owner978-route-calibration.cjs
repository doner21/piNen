'use strict';
// Current-source, provider-free causal test. Logical clocks and promise gates ONLY.
// Worker boundary is explicitly an effect-denied double, NOT observed route need.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createRequire}=require('node:module'),{pathToFileURL}=require('node:url');
const source=path.resolve(process.argv[2]||'C:/Users/you/.pi');
const root=path.resolve(__dirname,'..'), src=path.join(root,'src');
const baseline=path.resolve(process.argv[3]||source);
const installed=createRequire(path.join(source,'pi-orchestrator-extension/package.json'));
const ts=installed('typescript');
const read=n=>fs.readFileSync(path.join(src,n),'utf8');
const deny=()=>{throw Error('EFFECT_DENIED');};
function evaluate(text,file,imports,globals={}){
 const js=file.endsWith('.ts')?ts.transpileModule(text,{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText:text;
 const context=vm.createContext({structuredClone,AbortController,...globals},{codeGeneration:{strings:false,wasm:false}}),m={exports:{}};
 new vm.Script('(function(require,module,exports){'+js+'\n})',{filename:file}).runInContext(context)(n=>Object.hasOwn(imports,n)?imports[n]:deny(),m,m.exports);return m.exports;
}
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const ticks=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
const routes=[{roles:['planner','verifier'],provider:'openai-codex',model:'gpt-6-astra:high'},{roles:['executor'],provider:'openai-codex',model:'gpt-6.1-sol:high'}];
const results=[];
async function exercise(label,{allowance=88000,finish=60000,firstFinish=32000,pongAt=30000,total=300000,ordinarySource=false,abort=false,bad,unknown=false,releaseCross=false,publicationLate=false,preAborted=false,prepAt=23000,baselineSource=false,omitTimeout=false,coldElapsed=0,acquireAt=prepAt}={}){
 let wall=1000+coldElapsed,mono=coldElapsed;const clock=class extends Date{static now(){return wall;}};
 const advance=n=>{wall=1000+coldElapsed+n;mono=coldElapsed+n;};
 const admission=evaluate(read('run-admission.ts'),'run-admission.ts',{'node:fs':new Proxy({},{get:()=>deny}),'node:path':path,'node:crypto':require('node:crypto'),'node:async_hooks':require('node:async_hooks'),'./legacy-admission':{readLegacyAdmission:deny},'./host-publications':{observeHostPublication:deny}},{Date:clock});
 let state={schemaVersion:1,revision:0,runId:label,owner:'finite',policy:{cap:12,automaticCeiling:false,retries:0,continuations:7,healthRequired:true,binding:'finite'},batches:[],attempts:[],facts:[],health:{state:'pending',batches:[]}};
 const store=Object.create(admission.RunAdmissionStore.prototype);
 Object.assign(store,{read:()=>structuredClone(state),transact(e){state=admission.reduceAdmission(state,e);return structuredClone(state);},outcome:()=>admission.projectAdmissionOutcome(state,'available')});
 let creations=0;const calls=[],timers=new Set(),controller=new AbortController();if(preAborted)controller.abort();
 async function spawnSubagent(name,task,options){
  const c={options,prep:gate(),acquire:gate(),pong:gate(),cleanup:gate(),returned:false};calls.push(c);
  assert.equal(name,'preflight');assert.equal(task,'Reply with the single word: pong');assert.equal(options.disableProviderRefusalRetry,true);assert.equal(options.waitForSettlement,true);assert.equal(options.phaseMutates,false);assert.equal(options.allowLocalModel,false);assert.deepEqual([...options.agents.get('preflight').tools],[]);assert.equal(options.admission.entitlement,undefined);
  const a=store.prepare(options.admission,{role:'health',operation:options.admission.operation});c.id=a.id;
  const model=options.modelOverride.model.replace(':high','');
  store.transact({type:'route',id:a.id,provider:'openai-codex',model,thinkingLevel:'high'});
  const check=()=>{if(options.signal.aborted||wall>=options.admission.deadline)throw Error('BOUND_REFUSED');};
  try{
   await c.prep.promise;check();store.transact({type:'attach',id:a.id});await c.acquire.promise;
   store.authorize(options.admission,a.id,()=>{if(releaseCross)advance(300000);},()=>{creations++;},options.signal);
   await c.pong.promise;store.transact({type:'model',id:a.id,outcome:'success'});
   await c.cleanup.promise;
   store.transact({type:'observe',id:a.id,tree:{launchId:a.id,phaseId:'finite',rootPid:calls.indexOf(c)+10,rootBorn:'finite',status:unknown?'unknown':'clean',unknown:unknown?['unproven']:[],survivors:[],nativeJob:{empty:true,rootClosed:true,observerEnded:true}}});
   store.transact({type:'stream',id:a.id,complete:true});store.transact({type:'settle',id:a.id,transportDrained:true,cleanupComplete:true});check();
   return {admissionAttemptId:a.id,text:bad==='text'?'not-pong':'pong',toolTelemetryComplete:bad!=='missing',toolCalls:bad==='absent'?undefined:{total:bad==='tools'?1:0,mutating:0,byTool:bad==='byTool'?{read:0}:{}}};
  }catch(e){store.transact({type:'refuse',id:a.id,code:'FINITE_REFUSAL'});store.transact({type:'settle',id:a.id,transportDrained:true,cleanupComplete:true});throw e;}
  finally{c.returned=true;}
 }
 const health=evaluate(baselineSource?fs.readFileSync(path.join(baseline,'pi-orchestrator-extension/src/startup-health.ts'),'utf8'):read('startup-health.ts'),'startup-health.ts',{'node:crypto':require('node:crypto'),'./worker-launch':{spawnSubagent,projectLaunchHostFailure:()=>({category:'finite-refusal'})},'./run-admission':admission},{Date:clock,performance:{now:()=>mono},setTimeout(fn,ms){const timer={fn,ms,unref(){}};timers.add(timer);return timer;},clearTimeout(t){timers.delete(t);}});
 let settled=false;const options={admission:store.batch('health'),cwd:'finite',allowLocalModel:false,absoluteDeadline:1000+total,totalTimeoutMs:total,maxRetries:0,requirePong:true,signal:controller.signal,onProgress(text){if(publicationLate&&text.startsWith('Preflight:'))advance(300000);},...(omitTimeout?{}:{timeoutMs:allowance})};
 if(ordinarySource){
  const callerText=baselineSource?fs.readFileSync(path.join(baseline,'pi-orchestrator-extension/src/ordinary-registration.ts'),'utf8'):read('ordinary-registration.ts');
  const callerCode=callerText.slice(callerText.indexOf('const PREFLIGHT_PING_TIMEOUT_MS ='),callerText.indexOf('\ninterface PersistedPreflightAbort'));
  let captured;
  const caller=evaluate(callerCode+'\nexports.run=runProviderPreflight;','measured-ordinary-caller.ts',{}, {Date:clock,process:{env:{}},resolveNamedRoleRoute:()=>({provider:'openai-codex',model:'gpt-6-astra:high'}),admissionForRun:()=>({}),preflightProviderHealth:async(_rs,o)=>{captured=o;return [{ok:true}];},RunAdmissionStore:{open:()=>({})},runDirFor:()=> 'finite'}).run;
  await caller({cwd:'finite',allowLocalModel:false,maxRetries:0},new Map(),undefined,undefined,()=>{},'finite');
  assert.equal(captured.timeoutMs,allowance);assert.equal(captured.totalTimeoutMs,total);assert.equal(captured.absoluteDeadline,1000+total);
  Object.assign(options,{timeoutMs:captured.timeoutMs,totalTimeoutMs:captured.totalTimeoutMs,absoluteDeadline:captured.absoluteDeadline});
 }
 const decision=health.preflightProviderHealth(routes,options).then(routes=>({ok:true,routes}),error=>({ok:false,routes:error.routes,error})).then(r=>{settled=true;return r;});
 await ticks();
 if(!preAborted){assert.equal(calls.length,2);assert(calls.every(c=>c.options.admission.deadline===Math.min(1000+total,1000+coldElapsed+allowance)));
  advance(prepAt);for(const c of calls)c.prep.resolve();await ticks();
  advance(acquireAt);for(const c of calls)c.acquire.resolve();await ticks();
  if(!calls.every(c=>c.returned)){
   advance(pongAt);for(const c of calls)c.pong.resolve();await ticks();assert(!settled,'pong without cleanup must not finish measurement');assert(calls.every(c=>!c.returned));
   if(abort)controller.abort();
   const fast=firstFinish<=finish?0:1,slow=1-fast;
   advance(Math.min(firstFinish,finish));calls[fast].cleanup.resolve();await ticks();assert(calls[fast].returned);assert(!settled,'fast route must still join slow peer');
   advance(Math.max(firstFinish,finish));calls[slow].cleanup.resolve();
  }
 }
 const r=await decision;assert.equal(timers.size,0);assert.equal(calls.length,preAborted?0:2,'zero retries/fallback');
 assert(!state.facts.some(f=>/TIMING/.test(f.code)),'timings must not become misleading host causes');
 if(r.ok){assert.equal(creations,2);assert.equal(r.routes[0].routeTiming.elapsedMs,firstFinish);assert.equal(r.routes[1].routeTiming.elapsedMs,finish);assert.equal(r.routes[0].durationMs,Math.max(firstFinish,finish),'legacy duration still includes pair wait');assert(r.routes.every(x=>x.routeTiming.status==='success'));}
 results.push({label,accepted:r.ok,creations,timings:r.routes.map(r=>({model:r.model,attemptIds:r.attemptIds,routeTiming:r.routeTiming})),finiteOnly:true});return r;
}
async function localPublication(){
 // Run the complete CURRENT local health path with inert owned-root/admission,
 // real startup-health refusal class, and descriptor-only in-memory publication.
 let now=1000,closed=false,written,published,refuse=false;
 const H=evaluate(read('startup-health.ts'),'startup-health.ts',{'node:crypto':require('node:crypto'),'./worker-launch':{},'./run-admission':{}}).StartupHealthRefusal;
 const sample=routes.map((r,i)=>({...r,ok:true,cleanup:{status:'clean'},attemptIds:['a'+i],routeTiming:{operation:'op'+i,allowanceMs:88000,status:i?'prefix':'success',elapsedMs:100+i}}));
 const owner={directory:'finite',batch:()=>({}),read:()=>({attempts:[{role:'health',route:{thinkingLevel:'high'}},{role:'health',route:{thinkingLevel:'high'}}],health:{state:'accepted'}}),outcome:()=>({}),fact(){},transact(){}};
 const fakeFs={constants:{O_RDWR:2},lstatSync:()=>({isFile:()=>true,nlink:1,size:0,dev:1,ino:1}),openSync:()=>7,fstatSync:()=>({nlink:1,size:0,dev:1,ino:1}),writeFileSync(fd,text){assert.equal(fd,7);written=JSON.parse(text);},ftruncateSync(){},writeSync(fd,text){written=JSON.parse(text);},closeSync(){closed=true;}};
 const local=evaluate(read('health-only.ts'),'health-only.ts',{'node:fs':fakeFs,'node:path':path,'node:crypto':require('node:crypto'),'./run-state':{runsRootDir:()=> 'finite',createFreshRunAdmission:()=>owner},'./startup-health':{StartupHealthRefusal:H,async preflightProviderHealth(rs,o){assert.equal(o.timeoutMs,88000);assert.equal(o.totalTimeoutMs,300000);assert.equal(o.absoluteDeadline,301000);assert.equal(o.maxRetries,0);assert.equal(o.requirePong,true);assert.deepEqual(JSON.parse(JSON.stringify(rs)),routes);if(refuse)throw new H({},sample);return sample.map(r=>({...r,routeTiming:{...r.routeTiming,status:'success'}}));}},'./worker-launch':{withSubagentPhaseLogging:(_id,op)=>op(),withWorkerExecutionConstraints:(_c,op)=>op()},'./health-only-fence.cjs':{async withHealthOnlyFence(op){return {value:await op(),facts:{requests:2,admittedHealthRequests:2,realRoleRequests:0}};}},'./health-only-owned-root':{checkHealthOnlyOwnedRoot:async()=>({accepted:true})},'./health-only-binding.cjs':{checkBound(b){assert.equal(b.deadline,b.started+300000);assert(now<b.deadline);},physical:()=>{},diagnostic:stage=>({stage})}},{Date:class extends Date{static now(){return now;}}});
 for(refuse of [false,true]){closed=false;const result=await local.runHealthOnly({bound:{started:1000,deadline:301000},runsRoot:'finite',runDir:'finite',launchId:'finite',workspace:'finite'},undefined,x=>{published=x;});assert(closed);assert.equal(result.localHealthSettled,!refuse);assert.deepEqual(JSON.parse(JSON.stringify(result.routes)),JSON.parse(JSON.stringify(published.routes)));assert.equal(JSON.stringify(written.routes),JSON.stringify(published.routes));assert.equal(result.routes[0].routeTiming.status,'success');assert.equal(result.routes[1].routeTiming.status,refuse?'prefix':'success');assert(!JSON.stringify(result).includes('payload'));}
 results.push({label:'local-success-and-refusal-retain-sanitized-route-association',passed:true});
}
async function ordinaryCaller(){
 const text=read('ordinary-registration.ts');
 const code=text.slice(text.indexOf('const PREFLIGHT_PING_TIMEOUT_MS ='),text.indexOf('\ninterface PersistedPreflightAbort'));
 for(const [override,totalOverride,late] of [[undefined,undefined,false],['31000',undefined,false],['120000','100000',false],['invalid','invalid',false],[undefined,undefined,true]]){
  let now=1000,captured,refused=false;
  const store={fact(){},transact(e){if(e.type==='health'&&!e.accept)refused=true;},outcome:()=>({})};
  const globals={Date:class extends Date{static now(){return now;}},process:{env:{...(override?{ORCHESTRATE_PREFLIGHT_TIMEOUT_MS:override}:{}),...(totalOverride?{ORCHESTRATE_PREFLIGHT_TOTAL_TIMEOUT_MS:totalOverride}:{})}},resolveNamedRoleRoute:()=>({provider:'openai-codex',model:'gpt-6-astra:high'}),admissionForRun:()=>({}),preflightProviderHealth:async(rs,opts)=>{captured=opts;return [{ok:true}];},RunAdmissionStore:{open:()=>store},runDirFor:()=> 'finite',StartupHealthRefusal:class extends Error{}};
  const caller=evaluate(code+'\nexports.run=runProviderPreflight;','caller.ts',{},globals).run;
  const promise=caller({cwd:'finite',allowLocalModel:false,maxRetries:0},new Map(),undefined,undefined,()=>{if(late)now=76000;},'finite');
  if(late){await assert.rejects(promise);assert(refused);}else await promise;
  assert.equal(captured.timeoutMs,override==='31000'?31000:override==='120000'?120000:88000);assert.equal(captured.totalTimeoutMs,totalOverride==='100000'?100000:75000);assert.equal(captured.absoluteDeadline,totalOverride==='100000'?101000:76000);assert.equal(captured.requirePong,undefined);
 }
 results.push({label:'complete-current-ordinary-caller-default88-override-origin75-latepublication',passed:true});
}
async function main(){
 const actualBaseline=await exercise('captured-ACTUAL-default20-red',{allowance:20000,baselineSource:true,omitTimeout:true});assert(!actualBaseline.ok);assert.equal(results.at(-1).creations,0);
 const prefixControl=await exercise('candidate20-prefix-control',{allowance:20000});assert(!prefixControl.ok);assert(prefixControl.routes.every(r=>r.routeTiming.status==='prefix'));assert.equal(results.at(-1).creations,0);
 const green=await exercise('candidate88-green');assert(green.ok);
 const acquisitionRed=await exercise('acquisition20-red',{allowance:20000,prepAt:15000,acquireAt:23000});assert(!acquisitionRed.ok);assert.equal(results.at(-1).creations,0);
 const acquisitionGreen=await exercise('acquisition88-green',{prepAt:15000,acquireAt:23000});assert(acquisitionGreen.ok);
 const clipped=await exercise('cold-origin240-clips-route88',{coldElapsed:240000});assert(!clipped.ok);assert.equal(clipped.routes[0].routeTiming.status,'success');assert.equal(clipped.routes[1].routeTiming.status,'prefix');
 const ordinary=await exercise('startup-default88',{omitTimeout:true});assert(ordinary.ok);
 // Named measured successful-own durations are inputs here, NOT fresh actual success.
 const measured={firstFinish:69242.02549999999,finish:63743.3364,pongAt:60000,prepAt:1000,acquireAt:6157,omitTimeout:true};
 const measuredRed=await exercise('captured-actual-default20-measured-duration-refused',{...measured,ordinarySource:true,baselineSource:true,allowance:20000,total:75000});assert(!measuredRed.ok);
 const measuredGreen=await exercise('candidate-default88-measured-duration-ordinary75-allows',{...measured,ordinarySource:true,total:75000});assert(measuredGreen.ok);
 const routeExpiry=await exercise('route88-exact-expiry',{finish:88000});assert(!routeExpiry.ok);
 const ordinaryExpiry=await exercise('ordinary75-still-clips-route88',{finish:75000,total:75000});assert(!ordinaryExpiry.ok);
 const clippedMeasured=await exercise('cold-original-clips-measured-duration',{...measured,coldElapsed:240000});assert(!clippedMeasured.ok);
 for(const bad of ['text','missing','absent','tools','byTool']){const r=await exercise('pong-'+bad,{bad});assert(!r.ok);assert(r.routes.every(r=>r.routeTiming.status==='prefix'));}
 for(const [label,opts]of [['unknown-ownership',{unknown:true}],['abort-withheld-cleanup',{abort:true}],['total300-boundary',{finish:300000}],['prep300-boundary',{prepAt:300000}],['final-release-revalidation',{releaseCross:true}],['late-final-publication',{publicationLate:true}],['unadmitted-abort',{preAborted:true}]]){
  const r=await exercise(label,opts);assert(!r.ok,label);
  if(label==='total300-boundary'){assert.equal(r.routes[0].routeTiming.status,'success');assert.equal(r.routes[1].routeTiming.status,'prefix');}
  if(label==='late-final-publication')assert(r.routes.every(x=>x.routeTiming.status==='success'),'individual success is not health PASS');
  if(label==='unadmitted-abort')assert(r.routes.every(x=>x.routeTiming.status==='unadmitted'&&!Object.hasOwn(x.routeTiming,'elapsedMs')));
 }
 await localPublication();await ordinaryCaller();
 const ordinaryText=read('ordinary-registration.ts'),baselineOrdinary=fs.readFileSync(path.join(baseline,'pi-orchestrator-extension/src/ordinary-registration.ts'),'utf8');assert.equal(ordinaryText,baselineOrdinary.replace('const PREFLIGHT_PING_TIMEOUT_MS = 20_000;','const PREFLIGHT_PING_TIMEOUT_MS = 88_000;'));
 assert(read('startup-health.ts').includes('options.timeoutMs ?? 88_000'));assert(ordinaryText.includes('const PREFLIGHT_PING_TIMEOUT_MS = 88_000;'));assert(ordinaryText.includes('const PREFLIGHT_TOTAL_TIMEOUT_MS = 75_000;'));
 assert.equal(read('substrate.ts'),fs.readFileSync(path.join(source,'pi-orchestrator-extension/src/substrate.ts'),'utf8'));
 // Exercise complete ordinary bound selector, not just a token assertion.
 const selector=ordinaryText.slice(ordinaryText.indexOf('function preflightBoundFromEnv('),ordinaryText.indexOf('\nasync function runProviderPreflight('));
 for(const value of [undefined,'31000','-1','invalid','0','0.5','31000.9','Infinity','']){const env=value===undefined?{}:{ORCHESTRATE_PREFLIGHT_TIMEOUT_MS:value};const fn=evaluate(selector+'\nexports.select=preflightBoundFromEnv;','selector.ts',{}, {process:{env}}).select;assert.equal(fn('ORCHESTRATE_PREFLIGHT_TIMEOUT_MS',88000),value==='31000'||value==='31000.9'?31000:value==='0.5'?0:88000);}
 const baselineCode=baselineOrdinary.slice(baselineOrdinary.indexOf('const PREFLIGHT_PING_TIMEOUT_MS ='),baselineOrdinary.indexOf('\ninterface PersistedPreflightAbort'));
 let baselineOptions;
 const baselineCaller=evaluate(baselineCode+'\nexports.run=runProviderPreflight;','baseline-caller.ts',{}, {Date:class extends Date{static now(){return 1000;}},process:{env:{}},resolveNamedRoleRoute:()=>({provider:'openai-codex',model:'gpt-6-astra:high'}),admissionForRun:()=>({}),preflightProviderHealth:async(_r,o)=>{baselineOptions=o;return [{ok:true}];},RunAdmissionStore:{open:()=>({})},runDirFor:()=> 'finite'}).run;
 await baselineCaller({cwd:'finite',allowLocalModel:false,maxRetries:0},new Map(),undefined,undefined,()=>{},'finite');assert.equal(baselineOptions.timeoutMs,20000);assert.equal(baselineOptions.totalTimeoutMs,75000);assert.equal(baselineOptions.absoluteDeadline,76000);
 results.push({label:'captured-actual-ordinary-default20-origin75',passed:true});
 const profiles=new Map([['p',{provider:'openai-codex',model:'gpt-6-astra',providerIsPiDefault:true,modelIsPiDefault:true}]]);
 const discovered=evaluate(read('startup-health.ts'),'startup-health.ts',{'node:crypto':require('node:crypto'),'./worker-launch':{},'./run-admission':{}}).discoverHealthRoutes([{role:'planner',agentName:'p'},{role:'verifier',agentName:'p',modelOverride:{model:'gpt-6-astra'}}],profiles);assert.equal(discovered[0].modelIsPiDefault,true);assert.equal(discovered[1].modelIsPiDefault,false);
 const cancelled=new AbortController();cancelled.abort();let requested=0;
 const store={read:()=>({policy:{retries:0}}),fact(_kind,code){if(code==='HEALTH_ROUTE_REQUESTED')requested++;},outcome:()=>({attempts:[],facts:[],health:{state:'refused'}}),transact(){}};
 const health=evaluate(read('startup-health.ts'),'startup-health.ts',{'node:crypto':require('node:crypto'),'./worker-launch':{spawnSubagent:deny},'./run-admission':{}},{Date,performance:{now:deny}});
 const same={provider:'openai-codex',model:'gpt-6-astra',roles:['planner']};
 await assert.rejects(health.preflightProviderHealth([same,{...same,roles:['verifier']},{...same,modelIsPiDefault:true}],{admission:{store},signal:cancelled.signal,allowLocalModel:false,cwd:'finite'}),error=>{assert.equal(error.routes.length,2);assert.equal(error.routes[0].roles.join(','),'planner,verifier');assert.equal(error.routes[1].modelIsPiDefault,true);return true;});assert.equal(requested,2);
 results.push({label:'route-dedup-retains-default-provenance-and-role-coverage',passed:true});
 console.log(JSON.stringify({passed:true,actualRouteNeed:false,actualHealthPASS:false,results},null,2));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
