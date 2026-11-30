'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {scratch,loader,ROOT,ts}=require('./round10-2-support.cjs');
const root=scratch();process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(root,'runs');
try{
 const load=loader(),api=load('run-state.ts'),supervision=load('supervision.ts');
 const store=api.RunStateStore.create('fresh-reportless','plan-execute-verify','synthetic only',{},[]);
 assert.equal(api.RunStateStore.load(store.runId).state.phases.length,0);
 const phase=api.phaseResultPathFor(store.runId,0,'writer');
 api.registerPhysicalPhaseAttempt(phase,{agentName:'coder',launchId:'fresh-launch',taskSha256:'a'.repeat(64)});
 assert.equal(api.RunStateStore.load(store.runId).state.phases[0].status,'pending');
 assert.throws(()=>api.registerPhysicalPhaseAttempt(phase,{agentName:'coder',launchId:'fresh-launch',taskSha256:'a'.repeat(64)}),/ALREADY_OWNED/);
 const diagnostics={schemaVersion:1,stage:'assistant_terminal',structuredMetadata:'unavailable',diagnostics:[]};
 fs.writeFileSync(phase,JSON.stringify({schemaVersion:1,kind:'subagent-phase-result',agentName:'coder',launchId:'fresh-launch',taskSha256:'a'.repeat(64),status:'incomplete',terminal:{stopCategory:'error',reportPresent:false,finalState:'incomplete'},failureDiagnostics:diagnostics}));
 const artifact=path.join(store.runDir,'phase-0-writer.log');fs.writeFileSync(artifact,'preserved partial evidence');
 store.markTerminalNoRetry(0,'writer',{code:'RESULT_LOST_AFTER_MUTATION',retryAllowed:false,resultLost:true,phaseName:'writer',phaseIndex:0,recordedAt:new Date().toISOString(),errorMessage:'Report lost',agentName:'coder',observed:['source.ts'],unobservableScopes:['unobserved/']});
 const mission=supervision.createFrozenMission({originalTask:'synthetic retained handoff',cwd:root,worktree:{root,realRoot:root,branch:'private',baseline:'fixture'},paradigm:'plan-execute-verify',lane:'product',routes:[],constraints:[],nonGoals:[],acceptanceCriteria:[{id:'AC-01',text:'Preserve work',required:true}]});
 const superState=supervision.createInitialSupervisionState({runId:store.runId,mission,tasks:[]});
 const superStore=new supervision.SupervisionStateStore(store.runId);superStore.save(superState);
 const before=new Map(fs.readdirSync(store.runDir).map(n=>[n,fs.readFileSync(path.join(store.runDir,n))]));
 for(let i=0;i<2;i++){
  const inspected=supervision.buildInspectionSnapshot(superState,{readOnly:true,now:new Date('2026-10-22T19:00:00.000Z')});
  const handoff=inspected.retainedPartial;
  assert.equal(inspected.liveStatus.observedAt,'2026-10-22T19:00:00.000Z');
  assert.equal(inspected.allowedNextActions.includes('continue'),false);
  assert.throws(()=>superStore.assertLifecycleAuthority('new-host'),/NEW disposable run state/);
  assert.equal(handoff.continuation.supported,false);assert.equal(handoff.continuation.code,'RETAINED_PARTIAL_CONTINUATION_REFUSED');
  assert.match(handoff.continuation.reason,/NEW disposable run state/);
  assert.equal(handoff.partials.length,1);const p=handoff.partials[0];
  assert.equal(p.retryAllowed,false);assert.equal(p.providerTrigger,'UNPROVEN');assert.equal(p.taskSha256,'a'.repeat(64));assert.equal(p.launchId,'fresh-launch');
  assert.deepEqual(p.failureDiagnostics,diagnostics);assert.deepEqual(p.observed,['source.ts']);assert.equal(p.observationCompleteness,'unknown');
  assert.equal(p.artifacts.result.status,'available');assert.equal(p.artifacts.log.status,'available');
  assert.equal(supervision.retainedPartialContinuationRefusal(store.runId),handoff.continuation.reason);
 }
 for(const [n,bytes]of before)assert.ok(fs.readFileSync(path.join(store.runDir,n)).equals(bytes),'inspection/refusal does not rewrite predecessor');
 const phaseBytes=fs.readFileSync(phase);fs.writeFileSync(phase,'{malformed');assert.equal(api.inspectRetainedPartials(store.runId).partials[0].artifacts.result.status,'unavailable');fs.writeFileSync(phase,phaseBytes);
 const terminal=store.terminalStatePath(0,'writer'),raw=JSON.parse(fs.readFileSync(terminal));
 raw.candidateResultFile=path.join(root,'escape.json');fs.writeFileSync(terminal,JSON.stringify(raw));
 assert.equal(api.inspectRetainedPartials(store.runId).partials[0].artifacts.candidate.status,'unavailable');
 raw.candidateResultFile=store.terminalCandidatePath(0,'writer');fs.writeFileSync(raw.candidateResultFile,'{malformed');fs.writeFileSync(terminal,JSON.stringify(raw));assert.equal(api.inspectRetainedPartials(store.runId).partials[0].artifacts.candidate.status,'unavailable');
 raw.runId='foreign';fs.writeFileSync(terminal,JSON.stringify(raw));
 assert.equal(api.inspectRetainedPartials(store.runId).partials[0].observationCompleteness,'unknown');
 assert.equal(api.inspectRetainedPartials(store.runId).partials[0].artifacts.result.status,'unavailable');
 // A synthetic terminal phase retains the actual earlier physical attempt.
 const synthetic=api.RunStateStore.create('fresh-synthetic-terminal','plan-execute-verify','synthetic',{},[]);
 const origin=api.phaseResultPathFor(synthetic.runId,0,'writer');api.registerPhysicalPhaseAttempt(origin,{agentName:'coder',launchId:'origin',taskSha256:'b'.repeat(64)});fs.writeFileSync(origin,JSON.stringify({schemaVersion:1,kind:'subagent-phase-result',agentName:'coder',launchId:'origin',taskSha256:'b'.repeat(64),failureDiagnostics:diagnostics}));
 synthetic.markTerminalNoRetry(1,'terminal',{code:'RESULT_LOST_AFTER_MUTATION',retryAllowed:false,resultLost:true,phaseName:'terminal',phaseIndex:1,phaseResultFile:origin,agentName:'coder',recordedAt:new Date().toISOString(),errorMessage:'report lost'});
 const partial=api.inspectRetainedPartials(synthetic.runId).partials[0];assert.equal(partial.artifacts.result.path,origin);assert.equal(partial.sourcePhase.index,0);assert.deepEqual(partial.failureDiagnostics,diagnostics);
 console.log('PASS retained terminal -> inspection -> repeated explicit refusal; predecessor unchanged; zero redispatch/children');
}finally{fs.rmSync(root,{recursive:true,force:true});}

// Full registered public admission, real plan approval and first writer. Only
// model/process I/O and existing scheduling are replaced; no physical worker.
(async()=>{
 process.exitCode=1;
 const owned=scratch(),{EventEmitter}=require('node:events');
 for(const key of ['TEMP','TMP','TMPDIR'])process.env[key]=owned;
 process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(owned,'runs');process.env.PI_CODING_AGENT_DIR=path.join(owned,'agent');
 let cwd=path.join(owned,'workspace');fs.mkdirSync(cwd);fs.mkdirSync(process.env.PI_CODING_AGENT_DIR);
 let load,starts=[],writerOutcome='missing',reviewerAttempts=0,commands=new Map(),messages=[];
 const Type=new Proxy({},{get:()=>()=>({})}),inert=()=>({unref(){}});
 const sdk={estimateTokens:message=>Math.ceil(message.content.length/4),getAgentDir:()=>process.env.PI_CODING_AGENT_DIR,SettingsManager:{create:()=>({getDefaultProvider:()=> 'openai-codex',getDefaultModel:()=> 'fixed'})}};
 const ownership={
  async spawnOwnedWorker(command,args,options,recorder,before){
   before?.();assert.equal(options.windowsHide,true);
   const child=new EventEmitter();child.pid=47000+starts.length;child.stdout=new (require('node:stream').PassThrough)();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.stdin.end=()=>{};child.stdin.write=()=>true;
   const gen=load('process-generation.ts'),born=new Date().toISOString(),observer={pid:46999,parentPid:1,born},member={pid:child.pid,parentPid:observer.pid,born};
   const tracker=new gen.NativeJobTracker({launchId:recorder.launchId,phaseId:recorder.file},recorder.launchId,observer);recorder.attachOwnership(tracker);tracker.started(member);tracker.observe({type:'sample',sequence:1,active:1,total:1,rootClosed:false,empty:false,uncertain:false,members:[member]});
   child.fixture={recorder,tracker};starts.push(recorder.agentName);return child;
  },
  activateOwnedWorker(child){queueMicrotask(()=>{
   const {recorder,tracker}=child.fixture,role=recorder.agentName;
   const emit=event=>child.stdout.write(JSON.stringify(event)+'\n');
   child.stderr.emit('data',Buffer.from('NO_OUTPUT_MONITOR_READY:v1\nNO_FORCE_KILL_GUARD_READY:v1\n'));emit({type:'agent_start'});
   if(role==='planner')emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:JSON.stringify({tasks:[{id:'task-1',description:'Implement artifact.txt only.',dependsOn:[],expectsFileChange:true,predictedWriteSet:['artifact.txt']}],notes:'bounded fixture',protected_areas_needed:[],predictedWriteSet:['artifact.txt']})}});
   else if(role==='coder'){
    emit({type:'tool_execution_start',toolName:'write',toolCallId:'writer',args:{path:'artifact.txt'}});fs.writeFileSync(path.join(cwd,'artifact.txt'),'retained useful bytes');emit({type:'tool_execution_end',toolName:'write',toolCallId:'writer',result:{content:[]}});
    if(writerOutcome==='reported')emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:'Implemented artifact.txt.'}});
   } else if(role==='reviewer'){
    reviewerAttempts++;emit({type:'tool_execution_start',toolName:'read',toolCallId:'review',args:{path:path.join(cwd,'artifact.txt')}});emit({type:'tool_execution_end',toolName:'read',toolCallId:'review',result:{content:[]}});
    if(reviewerAttempts%2===1)emit({type:'message_end',message:{role:'assistant',stopReason:'error',content:'',errorMessage:'network provider failed',diagnostics:[{type:'provider_transport_failure',details:{eventsEmitted:true}}]}});
    else {
     const verifyOnly=recorder.task.includes('VERIFICATION-ONLY'),request=load('role-recovery.ts').createRoleRecoveryRequest({role:'verifier',prompt:recorder.task,verifyOnly});
     const result=verifyOnly?{overall:'pass',reasons:[],checks:request.criteria.map(c=>({id:c.id,status:'pass',citations:['artifact.txt: inspected fixture bytes']}))}:{status:'pass',reasons:[],criterionFindings:request.criteria.map(c=>({criterionId:c.id,status:'pass',evidence:[{kind:'test',observed:'artifact.txt bytes inspected'}]}))};
     emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:JSON.stringify(result)}});
    }
   } else throw Error('UNEXPECTED_ROLE');
   // Real readline EOF must consume an unterminated final JSONL record before
   // the finite native-close event, just as real stdio EOF precedes job close.
   child.stdout.once('end',()=>{tracker.observe({type:'sample',sequence:2,active:0,total:1,rootClosed:true,empty:true,uncertain:false,members:[]});tracker.observerClosed(true);child.emit('close',0);});
   child.stdout.end(JSON.stringify({type:'agent_end'}));
  });},
 };
 load=loader({'@earendil-works/pi-coding-agent':sdk,'@earendil-works/pi-ai':{StringEnum:()=>({})},typebox:{Type},'./worker-ownership':ownership,
  './child-launch.ts':{resolvePiChildCommand:()=>({command:process.execPath,argsPrefix:[],env:{}}),getPiChildFirstJsonTimeoutMs:()=>0,isPiJsonProtocolEvent:()=>true},
  'node:child_process':{...Object.fromEntries(['spawn','exec','execSync','execFile','execFileSync','fork'].map(name=>[name,()=>{throw Error('CHILD_CAPABILITY_DENIED');}])),spawnSync(command,args,options){
   assert.equal(command,'git');assert.equal(options.windowsHide,true);
   if(args.includes('status'))return {status:0,stdout:fs.existsSync(path.join(args[1],'artifact.txt'))?'?? artifact.txt\n':''};
   if(args.includes('rev-parse'))return {status:0,stdout:args.includes('--show-toplevel')?args[1]:args.includes('--abbrev-ref')?'fixture':'a'.repeat(40)};
   throw Error('UNSUPPORTED_GIT_FIXTURE_IO');
  }},
 },{setTimeout:inert,clearTimeout(){},setInterval:inert,clearInterval(){}});
 try{
  const substrate=load('substrate.ts');
  // Route/model resolution is an I/O seam, never a provider/auth probe.
  substrate.resolveCompleteWorkerLaunchPrompt=async()=>({provider:'openai-codex',model:'fixed',modelArgument:'fixed:high',api:'fixed',baseUrl:'https://fixture.invalid',systemPrompt:'fixture binding',toolSchemas:[],contextWindow:100000,maxOutputTokens:1000});
  const sourceFile=path.join(ROOT,'src/substrate.ts'),source=fs.readFileSync(sourceFile,'utf8'),ast=ts.createSourceFile(sourceFile,source,ts.ScriptTarget.Latest,true);
  const node=ast.statements.find(node=>node.name?.text==='retryInfrastructureSubagent');assert.ok(node);
  const context=require('node:vm').createContext({exports:{},path,JSON,readFileSync:fs.readFileSync,...substrate,...load('infrastructure-retry.ts'),...load('role-recovery.ts'),...load('process-generation.ts'),...require('../src/streaming-redactor.cjs'),providerHealthErrors:new WeakMap(),withProviderHealthError:error=>error});
  require('node:vm').runInContext(ts.transpileModule(node.getText(ast)+'\nglobalThis.retry=retryInfrastructureSubagent;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
  substrate.retryInfrastructureSubagent=context.retry;
  // The native shape uses the complete substrate launcher, with the same
  // external route/process I/O seams as the inline production path above.
  const names=['spawnSubagent','spawnSubagentAttempt','allocatePhaseEvidence','buildSubagentSystemPrompt','describeJsonEvent','extractMessageText','truncateWithNotice','classifyProviderHealthError'];
  const selected=names.map(name=>{const declaration=ast.statements.find(node=>node.name?.text===name);assert.ok(declaration,name);return declaration.getText(ast);}).join('\n');
  const deniedProcess=Object.create(process);deniedProcess.kill=()=>{throw Error('PROCESS_CONTROL_DENIED');};
  const substrateContext=require('node:vm').createContext({exports:{},process:deniedProcess,Date,Buffer,structuredClone,queueMicrotask,path,os:require('node:os'),createHash:require('node:crypto').createHash,
   existsSync:fs.existsSync,readFileSync:fs.readFileSync,writeFile:fs.promises.writeFile,rm:fs.promises.rm,...substrate,...load('run-state.ts'),...load('role-recovery.ts'),...load('process-generation.ts'),...load('judgment.ts'),...load('command-times.ts'),...load('executor-recovery/budget-estimator.ts'),...load('confined-check.ts'),...require('../src/streaming-redactor.cjs'),...ownership,
   subagentPhaseLogContext:new (require('node:async_hooks').AsyncLocalStorage)(),workerExecutionConstraintContext:new (require('node:async_hooks').AsyncLocalStorage)(),providerHealthErrors:new WeakMap(),withProviderHealthError:error=>error,
   mkTempDir:()=>fs.promises.mkdtemp(path.join(owned,'substrate-temp-')),safeFileName:value=>value,rejectLocalModelIfNeeded(){},formatRoutedModel:()=> 'openai-codex/fixed:high',resolvePiCommand:()=>({command:process.execPath,argsPrefix:[],env:{}}),createInterface:require('node:readline').createInterface,
   setTimeout:inert,clearTimeout(){},setInterval:inert,clearInterval(){},getPiChildFirstJsonTimeoutMs:()=>0,isPiJsonProtocolEvent:()=>true,optionalString:value=>typeof value==='string'?value:undefined,
   NO_OUTPUT_MONITOR_READY_MARKER:'NO_OUTPUT_MONITOR_READY:v1',NO_FORCE_KILL_GUARD_READY_MARKER:'NO_FORCE_KILL_GUARD_READY:v1',
  });
  require('node:vm').runInContext(ts.transpileModule(selected+'\nglobalThis.launch=spawnSubagent;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,substrateContext);substrate.spawnSubagent=substrateContext.launch;
  let tool;load('index.ts').default({registerTool:value=>{if(value.name==='orchestrate')tool=value;},registerCommand:(name,value)=>commands.set(name,value),sendMessage:message=>messages.push(message),sendUserMessage(){throw Error('UNEXPECTED_FOLLOWUP');},on(){}});assert.ok(tool);
  const call=params=>tool.execute('fresh-public',params,undefined,()=>{},{cwd});
  const planned=await call({task:'Implement artifact.txt. Preserve partial work if its report is missing.',cwd,paradigm:'plan-execute-verify',preflight:false,maxRetries:0,maxSubagents:3,predictedWriteSet:['artifact.txt'],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
  assert.equal(planned.details.checkpoint?.kind,'plan',JSON.stringify(planned.details));assert.deepEqual(starts,['planner']);
  const runId=planned.details.runId,api=load('run-state.ts');
  const approved=await call({action:'continue',runId,approvalToken:planned.details.approvalToken});
  assert.deepEqual(starts,['planner','coder'],'no verifier or semantic retry after report loss');
  const state=api.RunStateStore.load(runId);assert.ok(state.terminalStates.size);assert.equal(state.state.phases.some(p=>p.name==='supervised-task-1'&&p.status==='done'),false);
  const superFile=path.join(state.runDir,'supervision.json'),superState=JSON.parse(fs.readFileSync(superFile));assert.deepEqual(superState.runtime.cursor.completedTaskIds,[]);
  const entries=fs.readdirSync(state.runDir,{recursive:true,withFileTypes:true});
  assert.ok(entries.every(entry=>!entry.isSymbolicLink()),'owned run has no linked artifacts');
  const directories=entries.filter(entry=>entry.isDirectory()).map(entry=>path.join(entry.parentPath,entry.name));
  const before=new Map(entries.filter(entry=>entry.isFile()).map(entry=>{const file=path.join(entry.parentPath,entry.name);return [path.relative(state.runDir,file),fs.readFileSync(file)];}));
  for(let i=0;i<2;i++){
   const inspected=await call({action:'inspect',runId});assert.equal(inspected.details.retainedPartial.partials.length,1);assert.equal(inspected.details.allowedNextActions.includes('continue'),false);
   await assert.rejects(call({action:'continue',runId}),/retained|terminal|NEW disposable/i);await assert.rejects(call({action:'accept',runId,reason:'not authority'}),/retained|terminal|NEW disposable/i);
  }
  const commandCtx={cwd,hasUI:false,ui:{notify(){}}};
  await commands.get('orchestrate').handler('inspect --run-id '+runId,commandCtx);assert.equal(messages.at(-1).details.retainedPartial.partials.length,1);
  await assert.rejects(commands.get('orchestrate').handler('continue --run-id '+runId,commandCtx),/retained|terminal|NEW disposable/i);assert.deepEqual(starts,['planner','coder']);
  for(const dir of directories)assert.ok(fs.lstatSync(dir).isDirectory(),'public refusal retains handoff directories');
  for(const [name,bytes]of before)assert.ok(fs.readFileSync(path.join(state.runDir,name)).equals(bytes),'public inspection/refusal preserves bytes');
  assert.equal(fs.readFileSync(path.join(cwd,'artifact.txt'),'utf8'),'retained useful bytes');assert.ok(commands.has('orchestrate'));
  console.log('PASS registered fresh admission -> plan approval -> first reportless writer -> inspect/continue/accept refusal; no verifier/replay');
  // A distinct fresh synthetic mission, never continuation of the terminal one.
  cwd=path.join(owned,'visible-review-workspace');fs.mkdirSync(cwd);starts=[];writerOutcome='reported';reviewerAttempts=0;
  const reviewPlan=await call({task:'Implement artifact.txt only.',cwd,paradigm:'plan-execute-verify',preflight:false,maxRetries:0,maxSubagents:4,predictedWriteSet:['artifact.txt'],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
  assert.equal(reviewPlan.details.checkpoint?.kind,'plan',JSON.stringify(reviewPlan.details));
  const written=await call({action:'continue',runId:reviewPlan.details.runId,approvalToken:reviewPlan.details.approvalToken});assert.equal(written.details.checkpoint?.kind,'executor',JSON.stringify(written.details));
  const verified=await call({action:'continue',runId:reviewPlan.details.runId,approvalToken:written.details.approvalToken});
  assert.deepEqual(starts,['planner','coder','reviewer','reviewer'],JSON.stringify(verified.details));
  const reviewDir=api.runDirFor(reviewPlan.details.runId),first=fs.readdirSync(reviewDir).filter(name=>name.endsWith('.result.json')).map(name=>JSON.parse(fs.readFileSync(path.join(reviewDir,name)))).find(value=>value.settlement==='transport_read_only');assert.ok(first);
  assert.ok(fs.readdirSync(reviewDir).some(name=>name.endsWith('-transport-replacement.result.json')));
  console.log('PASS registered visible-main -> writer checkpoint -> actual spawnChecked verifier/inline transport replacement');
  cwd=path.join(owned,'legacy-writer-workspace');fs.mkdirSync(cwd);starts=[];writerOutcome='missing';
  const legacy=await call({task:'Implement artifact.txt only.',cwd,paradigm:'plan-execute-verify',supervision:'off',preflight:false,maxRetries:0,maxSubagents:3,predictedWriteSet:['artifact.txt'],protected_areas_needed:[],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
  assert.deepEqual(starts,['planner','coder'],JSON.stringify(legacy.details));assert.equal(legacy.details.retryAllowed,false);assert.ok(legacy.details.retainedPartial.partials.length);
  const legacyRefusal=await call({resume:legacy.details.runId,cwd,supervision:'off',preflight:false});assert.equal(legacyRefusal.details.retryAllowed,false);assert.equal(legacyRefusal.details.code,legacy.details.code);assert.deepEqual(starts,['planner','coder']);
  console.log('PASS registered supervision-off PEV terminal handoff and legacy resume refusal');
  // Distinct fresh finite missions exercise both adaptive public controller
  // boundaries, never a continuation of a terminal fixture above.
  for(const adaptiveSupervision of ['adaptive-v1','enforce-canary-v1']){
   cwd=path.join(owned,adaptiveSupervision);fs.mkdirSync(cwd);starts=[];writerOutcome='missing';
   const adaptivePlan=await call({task:'Implement artifact.txt only.',cwd,paradigm:'plan-execute-verify',adaptiveSupervision,preflight:false,maxRetries:0,maxSubagents:7,predictedWriteSet:['artifact.txt'],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
   assert.equal(adaptivePlan.details.checkpoint?.kind,'plan',JSON.stringify(adaptivePlan.details));
   await call({action:'continue',runId:adaptivePlan.details.runId,approvalToken:adaptivePlan.details.approvalToken});
   assert.deepEqual(starts,['planner','coder'],'adaptive report loss must not replan/retry/verify');
   const restored=api.RunStateStore.load(adaptivePlan.details.runId,{publish:false,skipLiveStatus:true});
   assert.ok(restored.terminalStates.size,'adaptive terminal ambiguity is durably retained');
   const adaptiveState=JSON.parse(fs.readFileSync(path.join(restored.runDir,'supervision.json')));assert.deepEqual(adaptiveState.runtime.cursor.completedTaskIds,[]);
   const handoff=api.inspectRetainedPartials(adaptivePlan.details.runId);assert.equal(handoff.continuation.supported,false);assert.ok(handoff.partials.some(partial=>partial.artifacts.result.status==='available'));
   for(let i=0;i<2;i++){await call({action:'inspect',runId:adaptivePlan.details.runId});await assert.rejects(call({action:'continue',runId:adaptivePlan.details.runId}),/retained|terminal|NEW disposable/i);await assert.rejects(call({action:'accept',runId:adaptivePlan.details.runId,reason:'not authority'}),/retained|terminal|NEW disposable/i);}
   assert.deepEqual(starts,['planner','coder']);console.log('PASS actual '+adaptiveSupervision+' public controller: writer=1, no next strategy/verifier, durable physical inspection/refusal');
  }
  // A reported split child is not lost evidence: preserve its physical raw
  // checkpoint while the logical host aggregate has no additional dispatch.
  cwd=path.join(owned,'reported-split-workspace');fs.mkdirSync(cwd);starts=[];writerOutcome='reported';
  const budgets=load('executor-recovery/budget-estimator.ts'),estimate=budgets.estimateExecutorContextBudget;
  budgets.estimateExecutorContextBudget=(...args)=>({...estimate(...args),recommendation:'SPLIT_BEFORE_SPAWN'});
  try{
   const splitPlan=await call({task:'Implement artifact.txt only.',cwd,paradigm:'plan-execute-verify',preflight:false,maxRetries:0,maxSubagents:4,predictedWriteSet:['artifact.txt'],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
   const splitDone=await call({action:'continue',runId:splitPlan.details.runId,approvalToken:splitPlan.details.approvalToken});assert.equal(splitDone.details.checkpoint?.kind,'executor',JSON.stringify(splitDone.details));
   const splitState=api.RunStateStore.load(splitPlan.details.runId,{publish:false,skipLiveStatus:true});api.assertLegacyWriterResumeSafety(splitState);
   assert.equal(api.inspectRetainedPartials(splitState.state.runId).partials.length,0);assert.deepEqual(starts,['planner','coder']);
   console.log('PASS reported split child + host-only logical checkpoint; distinct physical report preserved, no false terminal ambiguity');
  }finally{budgets.estimateExecutorContextBudget=estimate;}
  // Pure historical projection from freshly production-generated authority.
  // Existing finite kernel-I/O fixture facts are NOT real OS closure evidence.
  cwd=path.join(owned,'migration-workspace');fs.mkdirSync(cwd);starts=[];writerOutcome='reported';
  const migrationPlan=await call({task:'Implement artifact.txt only.',cwd,paradigm:'plan-execute-verify',preflight:false,maxRetries:0,maxSubagents:4,predictedWriteSet:['artifact.txt'],plannerModel:'fixed:high',executorModel:'fixed:high',verifierModel:'fixed:high'});
  await call({action:'continue',runId:migrationPlan.details.runId,approvalToken:migrationPlan.details.approvalToken});
  const migrationLoaded=api.RunStateStore.load(migrationPlan.details.runId,{publish:false,skipLiveStatus:true}),physical=migrationLoaded.state.physicalAttempts.find(attempt=>attempt.phaseMutates===true);
  const failedPublication=JSON.parse(fs.readFileSync(physical.resultFile));failedPublication.status='incomplete';failedPublication.settlement='closed';delete failedPublication.result;failedPublication.terminal={stopCategory:'unknown',reportPresent:false,finalState:'incomplete'};fs.writeFileSync(physical.resultFile,JSON.stringify(failedPublication));
  const superApi=load('supervision.ts'),historical=JSON.parse(fs.readFileSync(path.join(migrationLoaded.runDir,'supervision.json')));historical.runtime.kind='legacy-pev';
  const migrated=superApi.migrateLegacyPevSupervisionState(historical,{restartRequired:false,readCheckpointPayload:checkpoint=>checkpoint.kind==='executor'?{output:historical.runtime.executorOutputs[0]}:undefined});assert.equal(migrated.migrated,true);
  assert.match(superApi.lifecycleAuthorityIneligibility(migrated.state,migrationLoaded.runDir,historical.runtime.hostInstanceId),/RESTORED_WRITER_UNRESOLVED/);
  await assert.rejects(call({action:'continue',runId:migrationPlan.details.runId}),/RESTORED_WRITER_UNRESOLVED/);assert.deepEqual(starts,['planner','coder']);
  console.log('PASS reachable legacy PEV migration cannot use verification-only projection as authority for an unresolved writer; subsequent dispatch=0');
  cwd=path.join(owned,'verify-only-workspace');fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'artifact.txt'),'existing evidence');starts=[];reviewerAttempts=0;
  const only=await call({task:'1. Inspect artifact.txt.',cwd,paradigm:'verify-only',preflight:false,maxRetries:0,maxSubagents:2,verifierModel:'fixed:high'});
  assert.deepEqual(starts,['reviewer','reviewer'],JSON.stringify(only.details));assert.equal(only.details.status,'pass',JSON.stringify(only.details));assert.equal(only.details.executorSpawns,0);assert.ok(only.details.verifierRuns[0].transportReplacement.firstFailureResult);assert.ok(only.details.verifierRuns[0].transportReplacement.replacementResult);
  console.log('PASS registered verify-only/native shape -> actual substrate replacement; first failure refs; real unterminated JSONL EOF');
  // Small causal seams for the two recovery catches: a reported/truncated
  // predecessor does not permit a lost continuation/split report to be hidden.
  const indexFile=path.join(ROOT,'src/index.ts'),indexAst=ts.createSourceFile(indexFile,fs.readFileSync(indexFile,'utf8'),ts.ScriptTarget.Latest,true);
  const recoveryNames=['executeExecutorTaskWithRecovery','trySplitAndExecute','splitAndExecuteTask'];
  const recoverySource=recoveryNames.map(name=>indexAst.statements.find(node=>node.name?.text===name).getText(indexAst)).join('\n');
  for(const mode of ['continuation','split']){
   let calls=0;const lost=new substrate.SubagentTerminalAmbiguousError('coder',{code:'RESULT_LOST_AFTER_MUTATION',resultLost:true,errorMessage:'lost recovery report',exitCode:0,stderr:'UNKNOWN',assistantFailures:[]});
   const snapshot={files:{},omitted:[],truncated:false};
   const recoveryContext=require('node:vm').createContext({exports:{},...substrate,...load('process-generation.ts'),...load('judgment.ts'),ConfirmedSupervisedAbandonError:class extends Error{},...load('executor-recovery/budget-estimator.ts'),...load('executor-recovery/splitter.ts'),...load('executor-recovery/contract-types.ts'),
    buildExecutorPrompt:()=> 'complete fixture binding',buildSubagentSystemPrompt:()=> 'system',resolveCompleteWorkerLaunchPrompt:substrate.resolveCompleteWorkerLaunchPrompt,toModelOverride:()=>undefined,
    captureGitStatusEntries:()=>snapshot,diffGitStatusEntries:()=>[],formatToolCallSummary:()=> 'unknown',checkContextExhaustion:result=>result.truncated===true,
    tryReadContinuationContract:()=>undefined,bindingPromptPreamble:()=> 'binding',buildExecutorContinuationPrompt:()=> 'continuation',
    spawnChecked:async(state)=>{state.spawnedCount++;calls++;if(calls===1)return {agentName:'coder',text:'reported truncated predecessor',stderr:'',exitCode:0,durationMs:0,truncated:true};if(mode==='split'&&calls===2)throw Error('safe predispatch refusal');throw lost;},
    mergeExecutorOutputs:(first,second)=>({...first,...second}),escalateToReplan:()=>{throw Error('REPLAN_AFTER_LOST_REPORT_FORBIDDEN');},
   });
   require('node:vm').runInContext(ts.transpileModule(recoverySource+'\nglobalThis.execute=executeExecutorTaskWithRecovery;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,recoveryContext);
   await assert.rejects(recoveryContext.execute({intake:{},taskLedger:new Map(),spawnedCount:0,recoveryDepth:0,maxRecoveryDepth:3,recoveryLog:[]},{cwd,executorAgent:'coder',maxSubagents:6},new Map([['coder',{name:'coder'}]]),{id:'recovery',description:'First bounded unit. Second bounded unit.',dependsOn:[]},{tasks:[]},undefined,()=>{},undefined),error=>error===lost);
   assert.equal(calls,mode==='continuation'?2:3,'terminal recovery report loss stops every later subtask/replan');
  }
  console.log('PASS actual continuation/split recovery catches propagate terminal ambiguity, no later task/replan');process.exitCode=0;
 }finally{fs.rmSync(owned,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
