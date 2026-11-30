'use strict';
// Finite model-I/O fixtures, actual legacy .run() consumers + recorder/store.
// No OS child or closure proof is fabricated: report validation != job closure.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {scratch,loader}=require('./round10-2-support.cjs');
(async()=>{
 const root=scratch();process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(root,'runs');
 let starts=0;
 const Type=new Proxy({},{get:()=>()=>({})});
 const load=loader({'@earendil-works/pi-coding-agent':{getAgentDir:()=>path.join(root,'agent')},'@earendil-works/pi-ai':{StringEnum:()=>({})},typebox:{Type}}),api=load('run-state.ts'),substrate=load('substrate.ts');
 substrate.spawnSubagent=async()=>{starts++;throw Error('FINITE_DOWNSTREAM_DISPATCH');};
 const doc=path.join(root,'frozen.txt');fs.writeFileSync(doc,'Frozen fixture only.');
 const digest=crypto.createHash('sha256').update(fs.readFileSync(doc)).digest('hex');
 const params={cwd:root,task:`Bounded restoration fixture\nFROZEN_DOC_PATH: ${doc}\nFROZEN_DOC_SHA256: ${digest}\nBASE_CWD: ${root}`,executorAgent:'coder',plannerAgent:'planner',verifierAgent:'reviewer',executorProvider:'fixture',executorModel:'fixture',plannerProvider:'fixture',plannerModel:'fixture',verifierProvider:'fixture',verifierModel:'fixture',maxSubagents:8,verifierCount:1,maxRetries:0,maxRetriesExplicit:true,concurrency:1,allowLocalModel:false,protectedAreasNeeded:[],workerExecutionConstraints:{},orchestrationControls:{runtimeRoles:[]}};
 const dynamic=load('dynamic-workflow.ts'),workflowFile=path.join(root,'resume-flow.workflow.json');
 fs.writeFileSync(workflowFile,JSON.stringify({schemaVersion:1,name:'resume-flow',description:'Bounded restoration fixture',phases:[{id:'writer',role:'executor',agentName:'coder',prompt:'Bounded writer',dependsOn:[],route:{role:'executor'}},{id:'later',role:'executor',agentName:'coder',prompt:'Must not run after unknown writer',dependsOn:['writer'],route:{role:'executor'}}],maxSubagents:2,maxConcurrency:1,maxIterations:1,continueOnFailure:true}));
 const resolved=dynamic.loadDynamicWorkflowArtifact(workflowFile,root,'project','resume-flow');
 const consumers=[
  {name:'spike',paradigm:'preregistered-concurrency-spike',phase:'implement',index:0,run:context=>load('shapes/preregistered-concurrency-spike.ts').preregisteredConcurrencySpikeShape.run(context)},
  {name:'dual',paradigm:'dual-plan-synthesis-execute-verify',phase:'executor-1',index:3,run:context=>load('shapes/dual-plan-synthesis-execute-verify.ts').dualPlanSynthesisExecuteVerifyShape.run(context),prepare(store){for(const [index,name]of ['planA','planB','synthesis'].entries())store.checkpointPhase(index,name,{agentName:'planner',task:'Read-only fixture',text:'Read-only planning fixture',stderr:'',exitCode:0,durationMs:0,events:1});}},
  {name:'replication',paradigm:'independent-replication',phase:'implement-A',index:1,run:context=>load('shapes/independent-replication.ts').independentReplicationShape.run(context)},
  {name:'frozen',paradigm:'frozen-gate-fix-loop',phase:'bounded-fix-1',index:1,run:context=>load('shapes/frozen-gate-fix-loop.ts').frozenGateFixLoopShape.run(context)},
  {name:'dynamic-continueOnFailure',paradigm:'resume-flow',phase:'iteration-1-writer',index:0,phaseNames:['iteration-1-writer','iteration-1-later'],provenance:resolved.provenance,run:context=>dynamic.runDynamicWorkflow(resolved,context)},
 ];
 function fixture(id,consumer,mode){
  const {phase:name,index,paradigm}=consumer;
  const store=api.RunStateStore.create(id,paradigm,params.task,{...params},consumer.phaseNames??[],consumer.provenance);
  consumer.prepare?.(store);
  const file=api.phaseResultPathFor(id,index,name),task='Exact original physical writer prompt';
  const recorder=new substrate.SubagentPhaseResultRecorder(file,'coder',task,Date.now(),undefined,undefined,true);
  const result={agentName:'coder',task,text:mode==='reported-failure'?'Reported semantic FAIL: bounded validation failed':'Reported writer',stderr:'',exitCode:0,durationMs:1,events:1};
  recorder.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:result.text}});recorder.complete(result);
  const done=['saved-done','checkpoint-absent','checkpoint-malformed','checkpoint-content','historical-done','reported','reported-failure','terminal-conflict','task-conflict'].includes(mode);
  if(done)store.checkpointPhase(index,name,result);
  else store.markDetached(index,name,{pid:undefined,agentName:'coder',phaseIndex:index,phaseName:name,startedAt:Date.now(),detachedAt:new Date().toISOString(),resultFile:store.survivorResultPath(index,name)});
  if(!done&&mode!=='absent')fs.writeFileSync(store.survivorResultPath(index,name),JSON.stringify(mode==='contradictory'?{...result,exitCode:1}:result));
  if(mode==='checkpoint-content'){
   const checkpoint=file.replace('.result.json','.json'),value=JSON.parse(fs.readFileSync(checkpoint));value.text='Contradictory saved output';fs.writeFileSync(checkpoint,JSON.stringify(value));
  } else if(mode==='historical-done'){
   const manifest=path.join(store.runDir,'state.json'),value=JSON.parse(fs.readFileSync(manifest));delete value.physicalAttempts;fs.writeFileSync(manifest,JSON.stringify(value));
  } else if(mode==='terminal-conflict'||mode==='task-conflict'){
   const value=JSON.parse(fs.readFileSync(file));if(mode==='terminal-conflict')value.result.terminal={stopCategory:'stop',reportPresent:false,finalState:'incomplete'};else value.result.task='A different writer prompt';fs.writeFileSync(file,JSON.stringify(value));
  } else if(mode==='checkpoint-absent')fs.unlinkSync(file.replace('.result.json','.json'));
  else if(mode==='checkpoint-malformed')fs.writeFileSync(file.replace('.result.json','.json'),'{malformed');
  else if(mode==='malformed')fs.writeFileSync(file,'{malformed');
  else if(mode==='absent')fs.unlinkSync(file);
  else if(!['reported','reported-failure','contradictory'].includes(mode)){
   const value=JSON.parse(fs.readFileSync(file));value.status='incomplete';delete value.result;value.terminal={stopCategory:'error',reportPresent:false,finalState:'incomplete'};fs.writeFileSync(file,JSON.stringify(value));
  }
  return {store,result,file};
 }
 const context=store=>({params,agents:new Map(),inferredModelRouting:{},runId:store.runId,resumeState:api.RunStateStore.load(store.runId,{publish:false,skipLiveStatus:true})});
 try{
  for(const consumer of consumers){
   // Causal source seam: disabling only the new common resume guard leaves
   // the actual saved-done controller path able to dispatch subsequent work.
   const causal=fixture('causal-'+consumer.name,consumer,'saved-done');starts=0;
   const guard=api.assertLegacyWriterResumeSafety;api.assertLegacyWriterResumeSafety=()=>{};
   let causalError;try{await consumer.run(context(causal.store));}catch(error){causalError=error;}finally{api.assertLegacyWriterResumeSafety=guard;}
   assert.equal(starts,1,consumer.name+': reachable pre-repair saved-done bypass '+String(causalError));
   console.log('RED control '+consumer.name+': downstream dispatches=1 with only new guard disabled (finite model I/O)');
   for(const mode of ['incomplete','absent','malformed','contradictory','saved-done','checkpoint-absent','checkpoint-malformed','checkpoint-content','historical-done','terminal-conflict','task-conflict']){
    const {store,file}=fixture(consumer.name+'-'+mode,consumer,mode);starts=0;
    const before=fs.existsSync(file)?fs.readFileSync(file):undefined;
    let failure;try{await consumer.run(context(store));}catch(error){failure=error;}
    assert.equal(starts,0,consumer.name+'/'+mode+': unresolved writer stops all later phases');
    assert.ok(failure instanceof substrate.SubagentTerminalAmbiguousError,consumer.name+'/'+mode+': exact terminal classification '+String(failure));
    const retained=api.inspectRetainedPartials(store.runId);assert.ok(retained.partials.length);assert.equal(retained.continuation.supported,false);
    assert.equal(api.RunStateStore.load(store.runId,{publish:false,skipLiveStatus:true}).state.phases.find(p=>p.name===consumer.phase).status,'ambiguous-completion');
    if(before)assert.ok(fs.readFileSync(file).equals(before));
    for(let n=0;n<2;n++)assert.throws(()=>api.assertLegacyWriterResumeSafety(api.RunStateStore.load(store.runId,{publish:false,skipLiveStatus:true})),error=>error instanceof substrate.SubagentTerminalAmbiguousError);
    assert.equal(starts,0);console.log('PASS '+consumer.name+' '+mode+'; downstream=0; durable repeated refusal');
   }
   for(const mode of ['reported','reported-failure']){
    const {store}=fixture(consumer.name+'-'+mode,consumer,mode);starts=0;
    api.assertLegacyWriterResumeSafety(context(store).resumeState);
    try{await consumer.run(context(store));}catch{}
    assert.equal(starts,1,consumer.name+': genuinely reported writer remains distinct from lost report');
   }
  }
  // Public resume admission executes before preflight/routing/any worker.
  let tool;load('index.ts').default({registerTool:value=>{if(value.name==='orchestrate')tool=value;},registerCommand(){},on(){}});assert.ok(tool);
  for(const phase of ['attempt-1-executor-task-1','supervised-task-1']){
   for(const mode of ['incomplete','absent','malformed','contradictory','saved-done']){
    const {store}=fixture('public-'+phase+'-'+mode,{paradigm:'plan-execute-verify',phase,index:0},mode);starts=0;
    await assert.rejects(tool.execute('restoration',{resume:store.runId,preflight:false,supervision:'off'},undefined,()=>{},{cwd:root}),error=>error instanceof substrate.SubagentTerminalAmbiguousError);
    assert.equal(starts,0);console.log('PASS public resume '+phase+' '+mode+'; workers/preflight=0');
   }
  }
  // Production recorder proof of the existing no-tool infrastructure policy
  // is distinct from unknown writer termination. A reported bound replacement
  // is a result, never authority to repeat the predecessor again.
  const infrastructure=api.RunStateStore.create('infrastructure-control','preregistered-concurrency-spike',params.task,params,[]),initial=api.phaseResultPathFor('infrastructure-control',0,'implement');
  new substrate.SubagentPhaseResultRecorder(initial,'coder','fixed prompt',Date.now(),undefined,undefined,true).infrastructureFailure();
  const replacement=initial.replace('.result.json','-infrastructure-retry.result.json'),replacementRecorder=new substrate.SubagentPhaseResultRecorder(replacement,'coder','fixed prompt',Date.now(),undefined,undefined,true),reported={agentName:'coder',task:'fixed prompt',text:'Genuinely reported replacement',stderr:'',exitCode:0,durationMs:0,events:1};
  replacementRecorder.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:reported.text}});replacementRecorder.complete(reported);
  api.checkpointReportedWriterAttempt(infrastructure.runId,reported,replacement);infrastructure.checkpointPhase(0,'implement',reported);
  api.assertLegacyWriterResumeSafety(api.RunStateStore.load(infrastructure.runId,{publish:false,skipLiveStatus:true}));
  const lost=api.RunStateStore.create('postreport-lost','preregistered-concurrency-spike',params.task,params,[]),lostFile=api.phaseResultPathFor(lost.runId,0,'implement'),lostRecorder=new substrate.SubagentPhaseResultRecorder(lostFile,'coder','fixed prompt',Date.now(),undefined,undefined,true);
  lostRecorder.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:reported.text}});lostRecorder.complete({...reported});fs.unlinkSync(lostFile);
  assert.throws(()=>api.checkpointReportedWriterAttempt(lost.runId,reported,lostFile),error=>error instanceof substrate.SubagentTerminalAmbiguousError);
  assert.ok(api.RunStateStore.load(lost.runId,{publish:false,skipLiveStatus:true}).terminalStates.size);
  console.log('PASS reported replacement control; postreport publication loss remains terminal, not silent success');
  // Explicit recorder pre-dispatch facts survive; missing PID is never used
  // as no-dispatch evidence. No actual process is created by either control.
  const never=api.RunStateStore.create('never-dispatched','preregistered-concurrency-spike',params.task,params,[]);
  const neverFile=api.phaseResultPathFor(never.runId,0,'implement'),neverRecorder=new substrate.SubagentPhaseResultRecorder(neverFile,'coder','never launched',Date.now(),undefined,undefined,true);
  neverRecorder.incomplete('pre-dispatch refusal',undefined,'never_dispatched');
  api.assertLegacyWriterResumeSafety(api.RunStateStore.load(never.runId,{publish:false,skipLiveStatus:true}));
  assert.equal(api.inspectRetainedPartials(never.runId).partials.length,0);
  const readOnly=api.RunStateStore.create('read-only-control','preregistered-concurrency-spike',params.task,params,[]);
  new substrate.SubagentPhaseResultRecorder(api.phaseResultPathFor(readOnly.runId,2,'verify'),'reviewer','read-only fixture',Date.now(),undefined,undefined,false).incomplete('read-only missing report');
  api.assertLegacyWriterResumeSafety(api.RunStateStore.load(readOnly.runId,{publish:false,skipLiveStatus:true}));
  console.log('PASS reported-writer/reported-failure, proven never-dispatched and read-only controls; closure remains separately UNKNOWN');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
