// Entire production launchers with I/O seams; no fixture process/timer/control.
'use strict';
const {compile,SCRATCH,substrate,ROOT}=require('./test-2026-10-06-round7-worker-settlement.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
async function exercise(relative,name,kind,earlyControl=false){
 const dir=path.join(SCRATCH,name+'-'+kind+(earlyControl?'-early-control':''));fs.mkdirSync(dir);const file=path.join(dir,'phase.result.json');
 const child=new EventEmitter(),reader=new EventEmitter();child.pid=44002;child.stdout=new EventEmitter();child.stderr=new EventEmitter();reader.close=()=>{};
 let readyResolve,spawnResolve;
 const ready=new Promise(resolve=>readyResolve=resolve),spawned=new Promise(resolve=>spawnResolve=resolve),inert={unref(){}};
 const dependencies={
  WorkerTerminalState:substrate.WorkerTerminalState,IncompleteWorkerReportError:substrate.IncompleteWorkerReportError,
  allocatePhaseEvidence:()=>({resultFile:file}),appendSubagentPhaseLog(){},rejectLocalModelIfNeeded(){},formatRoutedModel:()=> 'offline-route',
  workerExecutionConstraintContext:{getStore(){}},subagentPhaseLogContext:{getStore(){}},
  resolveCompleteWorkerLaunchPrompt:async()=>({provider:'offline',model:'worker',modelArgument:'worker:high',systemPrompt:'binding',toolSchemas:[],contextWindow:10000,maxOutputTokens:1000}),assertWorkerPromptFitsCapacity(){},
  mkTempDir:async()=>dir,materializeFrozenTestAuthorizationPolicy:()=>({file:path.join(dir,'policy'),sha256:'a'.repeat(64)}),safeFileName:v=>v,writeFile:async()=>{},rm:async()=>{},
  resolvePiCommand:()=>({command:'injected-only',argsPrefix:[],env:{}}),WORKER_MONITOR_BOOTSTRAP_EXTENSION:'bootstrap',WORKER_NO_OUTPUT_MONITOR_EXTENSION:'monitor',WORKER_EXECUTION_CONSTRAINTS_EXTENSION:'guard',
  buildWindowsEpermSpawnAttempts:(command,args,options)=>[{command,args,options}],emptyToolCallSummary:()=>({total:0,mutating:0,byTool:{}}),recordToolCall:(v,n)=>{v.total++;v.mutating++;v.byTool[n]=1;},ActionEvidenceCollector:class{observe(){}finalize(){return {entries:[]};}},
  spawn:()=>{spawnResolve();return child;},activateOwnedWorker:()=>readyResolve(),setTimeout:()=>inert,setInterval:()=>inert,clearTimeout(){},clearInterval(){},getPiChildFirstJsonTimeoutMs:()=>0,createInterface:()=>reader,isPiJsonProtocolEvent:()=>true,acknowledgeNoOutputAlarm(){},optionalString:v=>typeof v==='string'?v:undefined,
  NO_OUTPUT_MONITOR_READY_MARKER:'FIXTURE_MONITOR_READY',NO_FORCE_KILL_GUARD_READY_MARKER:'FIXTURE_GUARD_READY',classifyProviderRefusal:()=>undefined,
  isWindowsSpawnEperm:()=>false,SubagentDetachedError:class extends Error{},SubagentTerminalAmbiguousError:class extends Error{},formatSpawnFailure:e=>e.message,buildWindowsEpermEvidence:()=>({}),writeWindowsEpermEvidence:async()=>{},
 };
 const ctx=compile(relative,name,dependencies),pending=ctx.launch('coder','Create a useful artifact.',{cwd:dir,phaseResultFile:file,agents:new Map([['coder',{name:'coder',provider:'offline',model:'worker:high'}]])}).then(value=>({value}),error=>({error}));
 const assertListeners=()=>assert.ok(reader.listenerCount('line')>0 && child.listenerCount('close')>0,'TERMINAL_EVENTS_BEFORE_LISTENERS');
 if(earlyControl){
  // The original spawn-readiness + one microtask resumes before the async
  // creation seam returns and production registers settlement/listeners.
  await spawned;await Promise.resolve();
  assert.throws(assertListeners,/TERMINAL_EVENTS_BEFORE_LISTENERS/);
  assert.equal(child.emit('close',0),false,'original close would be lost');
 }
 const readiness=await Promise.race([ready.then(()=> 'activated'),pending.then(()=> 'settled-before-ready')]);
 assert.equal(readiness,'activated','launch rejected before activation');
 assertListeners();
 child.stderr.emit('data',Buffer.from('FIXTURE_MONITOR_READY FIXTURE_GUARD_READY'));
 const emit=e=>reader.emit('line',JSON.stringify(e)),assistant=(stopReason,text,extra={})=>emit({type:'message_end',message:{role:'assistant',stopReason,content:[{type:'text',text}],...extra}});
 emit({type:'agent_start'});emit({type:'tool_execution_start',toolName:'write',toolCallId:'useful',args:{path:'artifact.txt'}});emit({type:'tool_execution_end',toolName:'write',toolCallId:'useful',result:{content:[]}});
 if(kind==='stale'||kind==='stale-message-start'){assistant('stop','earlier result');emit(kind==='stale'?{type:'agent_start'}:{type:'message_start',message:{role:'assistant'}});}
 if(kind==='user-only')emit({type:'message_end',message:{role:'user',content:'not a report'}});
 else if(!['stale','stale-message-start'].includes(kind))assistant(kind==='reported'||kind==='empty'||kind==='whitespace'?'stop':kind==='unknown'?'synthetic-private-stop':kind,kind==='empty'?'':kind==='whitespace'?' \n ':kind==='reported'?'Built artifact.':'partial artifact text');
 emit({type:'agent_end'});emit({type:'agent_settled'});child.emit('close',0);
 const outcome=await pending,publication=JSON.parse(fs.readFileSync(file)),terminal=publication.terminal;
 assert.ok(terminal,'terminal metadata persisted even without a successful result');
 assert.equal(terminal.stopCategory,['reported','empty','whitespace'].includes(kind)?'stop':['length','error','aborted'].includes(kind)?kind:kind==='toolUse'?'tool_use':'unknown');
 assert.equal(terminal.reportPresent,!['empty','whitespace','user-only','stale','stale-message-start'].includes(kind));
 assert.ok(!JSON.stringify(publication).includes('synthetic-private-stop'),'whitelist only, never raw stop text');
 if(kind==='reported'){assert.equal(publication.status,'complete');assert.equal(outcome.error,undefined);assert.equal(outcome.value.terminal.finalState,'reported');}
 else{assert.equal(publication.status,'incomplete');assert.match(publication.incompleteReason,/INCOMPLETE.*stop=/);assert.ok(outcome.error,'missing/unsafe report cannot return success after useful mutation');assert.equal(terminal.finalState,'incomplete');if(kind==='stale-message-start')assert.equal(outcome.error.name,'IncompleteWorkerReportError','new assistant invalidates text cache as well as terminal metadata');}
}
async function recorderIntegrity(){
 const ctx=compile('src/substrate.ts','spawnSubagent',{}),task='Record an honest terminal outcome.';
 const result={agentName:'coder',task,text:'useful report',stderr:'',exitCode:0,events:1,toolCalls:0,durationMs:0};
 let serial=0;
 for(const supplied of [{stopCategory:'stop',reportPresent:false,finalState:'reported'},{stopCategory:'synthetic-private-stop',reportPresent:true,finalState:'reported'},{stopCategory:'length',reportPresent:true,finalState:'reported'}]){
  const file=path.join(SCRATCH,'invalid-'+(++serial)+'.json'),rec=new ctx.Recorder(file,'coder',task,Date.now());
  rec.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:'useful report'}});
  rec.complete({...result,terminal:supplied});assert.equal(rec.readComplete(),undefined,'supplied contradictory terminal cannot promote success');
  assert.notEqual(JSON.parse(fs.readFileSync(file)).status,'complete');
 }
 const file=path.join(SCRATCH,'tampered-terminal.json'),rec=new ctx.Recorder(file,'coder',task,Date.now());
 rec.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:'useful report'}});rec.complete(result);assert.ok(rec.readComplete());
 const saved=JSON.parse(fs.readFileSync(file));saved.terminal={stopCategory:'length',reportPresent:true,finalState:'reported'};fs.writeFileSync(file,JSON.stringify(saved));assert.equal(rec.readComplete(),undefined,'contradictory saved terminal cannot promote success');
 console.log('PASS recorder terminal integrity');
}
let completed=false,active='recorder',caseCount=0,controlCount=0;
process.once('beforeExit',()=>{if(!completed)console.error('TERMINAL_EXECUTION_INCOMPLETE case='+active+' completed='+caseCount+'/22');});
(async()=>{const failures=[];try{
 try{await recorderIntegrity();}catch(error){failures.push('recorder');console.error('TERMINAL_REGRESSION recorder '+error.name);}
 for(const [relative,name]of [['src/index.ts','runSubagent'],['src/substrate.ts','spawnSubagent']]){
  active=name+'/early-control';
  await exercise(relative,name,'reported',true);controlCount++;console.log('PASS terminal early-delivery refusal '+name);
  for(const kind of ['reported','empty','whitespace','length','error','aborted','unknown','user-only','stale','stale-message-start','toolUse']){
   active=name+'/'+kind;
   try{await exercise(relative,name,kind);caseCount++;console.log('PASS terminal '+active);}
   catch(error){failures.push(active);console.error('TERMINAL_REGRESSION '+active+' '+error.name);}
  }
 }
 assert.equal(failures.length,0);assert.equal(caseCount,22);assert.equal(controlCount,2);
 completed=true;console.log('PASS terminal coverage 22/22 plus recorder integrity and 2 early-delivery controls');process.exitCode=0;
}finally{fs.rmSync(SCRATCH,{recursive:true,force:true});}})().catch(()=>{console.error('ROUND10_WRITER_TERMINAL_FAILED (safe categories only)');process.exitCode=1;});
