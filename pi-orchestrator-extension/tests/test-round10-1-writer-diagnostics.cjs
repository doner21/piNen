'use strict';
// Complete real launch functions, injected observation/creation seams. The shared
// harness denies all child capabilities before imports; no model or OS helper.
const {compile,SCRATCH,substrate,ROOT,ts}=require('./test-2026-10-06-round7-worker-settlement.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
const redactor=require('../src/streaming-redactor.cjs');
const privateMarker='SYNTHETIC_PRIVATE_DIAGNOSTIC';
const message={role:'assistant',stopReason:'error',content:[],errorMessage:privateMarker,
 error:{name:'APIError',code:'rate_limit_exceeded',status:429,message:privateMarker,body:privateMarker},sdkVersion:'0.73.1',
 diagnostics:[{type:'provider_transport_failure',error:{name:'TypeError',code:'ECONNRESET',message:privateMarker,stack:privateMarker},
 details:{configuredTransport:'auto',fallbackTransport:'sse',eventsEmitted:true,body:privateMarker,signature:privateMarker}}]};
const expected={schemaVersion:1,stage:'assistant_terminal',structuredMetadata:'present',errorName:'APIError',errorCode:'rate_limit_exceeded',httpStatus:429,sdkVersion:'0.73.1',
 diagnostics:[{type:'provider_transport_failure',errorName:'TypeError',errorCode:'ECONNRESET',configuredTransport:'auto',fallbackTransport:'sse',eventsEmitted:true}]};
const equal=(actual,want,label)=>assert.equal(JSON.stringify(actual),JSON.stringify(want),label);
async function launcher(relative,name){
 const dir=path.join(SCRATCH,name+'-diagnostics');fs.mkdirSync(dir);const file=path.join(dir,'phase-0-writer.result.json');
 const child=new EventEmitter(),reader=new EventEmitter();child.pid=44002;child.stdout=new EventEmitter();child.stderr=new EventEmitter();reader.close=()=>{};
 let readyResolve,spawns=0;const ready=new Promise(resolve=>readyResolve=resolve),inert={unref(){}};
 const ctx=compile(relative,name,{
  allocatePhaseEvidence:()=>({resultFile:file}),appendSubagentPhaseLog(){},rejectLocalModelIfNeeded(){},formatRoutedModel:()=> 'offline-route',
  workerExecutionConstraintContext:{getStore(){}},subagentPhaseLogContext:{getStore(){}},
  resolveCompleteWorkerLaunchPrompt:async()=>({provider:'offline',model:'worker',modelArgument:'worker:high',systemPrompt:'binding',toolSchemas:[],contextWindow:10000,maxOutputTokens:1000}),assertWorkerPromptFitsCapacity(){},
  mkTempDir:async()=>dir,materializeFrozenTestAuthorizationPolicy:()=>({file:path.join(dir,'policy'),sha256:'a'.repeat(64)}),safeFileName:v=>v,writeFile:async()=>{},rm:async()=>{},
  resolvePiCommand:()=>({command:'injected-only',argsPrefix:[],env:{}}),WORKER_MONITOR_BOOTSTRAP_EXTENSION:'bootstrap',WORKER_NO_OUTPUT_MONITOR_EXTENSION:'monitor',WORKER_EXECUTION_CONSTRAINTS_EXTENSION:'guard',
  buildWindowsEpermSpawnAttempts:(command,args,options)=>[{command,args,options}],emptyToolCallSummary:()=>({total:0,mutating:0,byTool:{}}),recordToolCall:(v,n)=>{v.total++;v.mutating++;v.byTool[n]=1;},ActionEvidenceCollector:class{observe(){}finalize(){return {entries:[]};}},
  spawn:()=>{spawns++;return child;},activateOwnedWorker:()=>readyResolve(),setTimeout:()=>inert,setInterval:()=>inert,clearTimeout(){},clearInterval(){},getPiChildFirstJsonTimeoutMs:()=>0,createInterface:()=>reader,isPiJsonProtocolEvent:()=>true,acknowledgeNoOutputAlarm(){},optionalString:v=>typeof v==='string'?v:undefined,
  NO_OUTPUT_MONITOR_READY_MARKER:'FIXTURE_MONITOR_READY',NO_FORCE_KILL_GUARD_READY_MARKER:'FIXTURE_GUARD_READY',classifyProviderRefusal:()=>undefined,
  isWindowsSpawnEperm:()=>false,SubagentDetachedError:class extends Error{},SubagentTerminalAmbiguousError:substrate.SubagentTerminalAmbiguousError,formatSpawnFailure:e=>e.message,buildWindowsEpermEvidence:()=>({}),writeWindowsEpermEvidence:async()=>{},
 });
 // Coordinator's concurrent health-classifier extraction is not among the old
 // harness declarations. Execute its actual source too, not a replacement.
 if(name==='spawnSubagent'){
  const source=fs.readFileSync(path.join(ROOT,relative),'utf8'),ast=ts.createSourceFile(relative,source,ts.ScriptTarget.Latest,true);
  const declaration=ast.statements.find(item=>item.name?.text==='classifyProviderHealthError');
  require('node:vm').runInContext(ts.transpileModule(declaration.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,ctx);
 }
 const pending=ctx.launch('coder','Create a useful artifact.',{cwd:dir,phaseResultFile:file,agents:new Map([['coder',{name:'coder'}]])}).then(value=>({value}),error=>({error}));
 assert.equal(await Promise.race([ready.then(()=>true),pending.then(()=>false)]),true,'activated before injecting events');
 child.stderr.emit('data',Buffer.from('FIXTURE_MONITOR_READY FIXTURE_GUARD_READY'));
 const emit=e=>reader.emit('line',JSON.stringify(e));
 emit({type:'agent_start'});emit({type:'tool_execution_start',toolName:'write',toolCallId:'useful',args:{path:'artifact.txt'}});emit({type:'tool_execution_end',toolName:'write',toolCallId:'useful',result:{content:[]}});
 emit({type:'message_end',message});
 const running=JSON.parse(fs.readFileSync(file));
 emit({type:'agent_end'});child.emit('close',0);const outcome=await pending,publication=JSON.parse(fs.readFileSync(file));
 assert.ok(outcome.error,'exit0 assistant error after mutation must reject');assert.equal(outcome.error.info?.code,'RESULT_LOST_AFTER_MUTATION','terminal no-replay category retained');assert.equal(outcome.error.info?.retryAllowed,false);assert.equal(spawns,1,'no replay');assert.equal(publication.status,'incomplete');assert.equal(publication.terminal.finalState,'incomplete');
 equal(running.failureDiagnostics,expected,'diagnostics captured from raw protocol before redaction');equal(publication.failureDiagnostics,expected,'terminal phase retains safe metadata');
 assert.ok(!JSON.stringify(publication).includes(privateMarker),'no private diagnostic prose retained');
 const rec=new ctx.Recorder(undefined,'coder','fixture',Date.now());rec.observeEvent({type:'message_end',message});equal(rec.workerFailureDiagnostics,expected,'shared recorder projection');
 rec.observeEvent({type:'message_start',message:{role:'assistant'}});assert.equal(rec.workerFailureDiagnostics,undefined,'new assistant clears stale terminal failure');
 rec.observeEvent({type:'message_end',message});rec.retry();assert.equal(rec.workerFailureDiagnostics,undefined,'explicit retry clears only metadata, not retry authority');
 console.log('PASS '+name+' raw->phase diagnostics; exit0/error rejects, one creation, stale metadata reset');
}
function sanitation(){
 const safe=redactor.sanitizeWorkerValue({type:'message_end',message});equal(safe.message.failureDiagnostics,expected,'safe protocol/log projection');
 equal(redactor.sanitizeWorkerValue(safe).message.failureDiagnostics,expected,'repeated sanitation preserves metadata');assert.ok(!JSON.stringify(safe).includes(privateMarker));
 const log=path.join(SCRATCH,'safe-diagnostics.log');substrate.appendSubagentPhaseLog(log,'stdout',JSON.stringify({type:'message_end',message}));
 const logged=fs.readFileSync(log,'utf8');equal(JSON.parse(logged.trim().slice('[stdout] '.length)).message.failureDiagnostics,expected,'actual phase-log sink keeps allowlisted facts');assert.ok(!logged.includes(privateMarker));
 const result=substrate.sanitizeSubagentResult({text:'partial',stderr:'',failureDiagnostics:{...expected,body:privateMarker}});equal(result.failureDiagnostics,expected,'result publication revalidates metadata');
 const bad={...message,error:{name:privateMarker,code:privateMarker,status:900},sdkVersion:privateMarker,diagnostics:[{type:privateMarker,error:{name:privateMarker,code:privateMarker},details:{configuredTransport:privateMarker}}]};
 const projected=redactor.sanitizeWorkerValue({type:'message_end',message:bad}).message.failureDiagnostics;
 assert.ok(projected,'unknown failure still carries explicit unavailable metadata');assert.ok(!JSON.stringify(projected).includes(privateMarker));assert.equal(projected.structuredMetadata,'unavailable');
 const noMetadata=redactor.sanitizeWorkerValue({type:'message_end',message:{role:'assistant',stopReason:'error',content:[]}}).message.failureDiagnostics;
 assert.equal(noMetadata.structuredMetadata,'unavailable','do not invent causes from missing data');
 assert.equal(redactor.sanitizeWorkerValue({type:'message_end',message:{role:'assistant',stopReason:'stop',content:'report'}}).message.failureDiagnostics,undefined,'not a failure');
 const many={...message,diagnostics:Array.from({length:100},()=>message.diagnostics[0])};assert.equal(redactor.sanitizeWorkerValue({message:many}).message.failureDiagnostics.diagnostics.length,8,'bounded evidence');
 console.log('PASS safe protocol diagnostics, idempotence, hostile values, absent metadata, bounded history');
}
function live(){
 const dir=path.join(SCRATCH,'live-diagnostics');fs.mkdirSync(dir);const stamp='2026-10-21T11:01:24.592Z';
 fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify({runId:path.basename(dir),phases:[]}));
 fs.writeFileSync(path.join(dir,'phase-0-writer.result.json'),JSON.stringify({kind:'subagent-phase-result',status:'incomplete',completedAt:stamp,terminal:{stopCategory:'error',reportPresent:false,finalState:'incomplete'},incompleteReason:'INCOMPLETE',failureDiagnostics:{...expected,body:privateMarker}}));
 const jiti=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false});
 const {refreshLiveStatus}=jiti(path.join(ROOT,'src/live-status.ts'));
 const result=refreshLiveStatus(dir,{now:new Date(stamp),observeProcess:()=>({status:'dead',evidence:'ESRCH'})});
 equal(result.workerFailures?.[0]?.failureDiagnostics,expected,'live status exposes allowlisted phase failure even with no active workers');assert.ok(!JSON.stringify(result).includes(privateMarker));
 console.log('PASS live status terminal diagnostic projection without process observation helpers');
}
(async()=>{const failures=[];try{
 for(const [label,body] of [['sanitation',sanitation],['substrate',()=>launcher('src/substrate.ts','spawnSubagent')],['public index',()=>launcher('src/index.ts','runSubagent')],['live',live]]){
  try{await body();}catch(error){failures.push(label);console.log('RED '+label+' '+error.name);}
 }
 assert.equal(failures.length,0);process.exitCode=0;console.log('PASS writer diagnostics 4/4; child capabilities denied, zero OS helpers started');
}finally{fs.rmSync(SCRATCH,{recursive:true,force:true});}})().catch(()=>{process.exitCode=1;console.error('WRITER_DIAGNOSTICS_FAILED (safe assertions only)');});
