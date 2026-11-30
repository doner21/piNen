'use strict';
// Registered TypeScript PEV .run(), not the public inline PEV implementation.
// Finite model/launch I/O; real controller, recorder, retention and inspection.
// No OS worker/closure is synthesized or claimed by this fixture.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {scratch,loader}=require('./round10-2-support.cjs');
(async()=>{
 const root=scratch();process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(root,'runs');
 const cwd=path.join(root,'workspace');fs.mkdirSync(cwd);
 try{
  for(const mode of ['initial','continuation','split']){
   let calls=0,planners=0,verifiers=0,runId='registered-'+mode,original,failedFile,handoffFile;
   const load=loader({'node:child_process':{spawnSync(command,args,options){
    assert.equal(command,'git');assert.equal(options.windowsHide,true);return {status:0,stdout:args.includes('status')?'':args.includes('--show-toplevel')?cwd:'a'.repeat(40),stderr:''};
   }}}),substrate=load('substrate.ts'),api=load('run-state.ts');
   const budget=load('executor-recovery/budget-estimator.ts');
   budget.estimateExecutorContextBudget=()=>({saturationPercent:10,risk:'low',recommendation:mode==='split'?'SPLIT_BEFORE_SPAWN':'PROCEED'});
   budget.computeAdaptiveTaskSizeCap=()=>1000;
   const description=mode==='split'?('Inspect bounded facts '.repeat(60)+'. Inspect another independent bounded unit '.repeat(30)+'.'):'Inspect the bounded artifact.';
   const split=load('executor-recovery/splitter.ts').splitTaskOnFailure('task-1',description,'',0);
   if(mode==='split')assert.ok(split.subtasks.length>1,'real splitter has later children to stop');
   substrate.spawnSubagent=async(agent,task,options)=>{
    if(agent==='planner'){
     planners++;return {agentName:agent,task,text:JSON.stringify({tasks:[{id:'task-1',description,dependsOn:[],outputType:'validation'},{id:'task-2',description:'Inspect a later task.',dependsOn:['task-1'],outputType:'validation'}],notes:'finite model fixture',protected_areas_needed:[]}),stderr:'',exitCode:0,durationMs:0,events:1};
    }
    if(agent==='reviewer'){verifiers++;throw Error('VERIFIER_AFTER_AMBIGUOUS_WRITER');}
    calls++;assert.equal(options.phaseMutates,true,'actual registered spawnChecked explicitly classifies every executor');
    const file=api.phaseResultPathFor(runId,calls,'physical-writer-'+calls);
    const recorder=new substrate.SubagentPhaseResultRecorder(file,agent,task,Date.now(),undefined,undefined,options.phaseMutates);
    if(mode==='continuation'&&calls===1){
     const result={agentName:agent,task,text:'Reported predecessor with bounded truncation',stderr:'',exitCode:0,durationMs:0,events:1,truncated:true};
     recorder.observeEvent({type:'message_end',message:{role:'assistant',stopReason:'stop',content:result.text}});recorder.complete(result);return result;
    }
    failedFile=file;
    const route=task.match(/Write it to: `([^`]+)`/),field=key=>[...task.matchAll(new RegExp('"'+key+'": "([^"]+)"','g'))].at(-1)?.[1];
    assert.ok(route,'host provided physical external handoff');handoffFile=route[1];
    fs.writeFileSync(handoffFile,JSON.stringify({artifactType:'EXECUTOR_CONTINUATION_CONTRACT',taskId:field('taskId'),runId:field('runId'),handoffId:field('handoffId'),timestamp:new Date().toISOString(),contextSaturation:90,completed:['bounded partial'],remaining:['inspection only'],filesTouched:[],decisions:[],notes:'Finite writer fixture; this is never launch authority.'}));
    recorder.incomplete('Finite fixture: writer report lost');
    original=new substrate.SubagentTerminalAmbiguousError(agent,{code:'RESULT_LOST_AFTER_MUTATION',resultLost:true,phaseResultFile:file,errorMessage:'exact lost writer',exitCode:0,stderr:'UNKNOWN',assistantFailures:[]});throw original;
   };
   const shape=load('shapes/plan-execute-verify.ts').planExecuteVerifyShape;
   const params={cwd,task:'Inspect bounded artifacts; preserve unresolved work.',plannerAgent:'planner',executorAgent:'coder',verifierAgent:'reviewer',maxRetries:0,maxRetriesExplicit:true,maxSubagents:6,concurrency:1,executorConcurrency:1,plannerCount:1,verifierCount:1,orchestrationControls:{runtimeRoles:[]},workerExecutionConstraints:{},protectedAreasNeeded:[],protectedAreaGrants:[]};
   const context={params,agents:new Map(),inferredModelRouting:{},runId};
   await assert.rejects(shape.run(context),error=>error===original,'exact terminal error survives outer registered settlement');
   assert.equal(planners,1);assert.equal(verifiers,0);assert.equal(calls,mode==='continuation'?2:1);
   const bytes=fs.readFileSync(failedFile),handoffBytes=fs.readFileSync(handoffFile);
   const retained=api.inspectRetainedPartials(runId),partial=retained.partials.find(p=>p.artifacts.result.path===failedFile);
   assert.ok(partial);assert.equal(retained.continuation.supported,false);assert.equal(partial.artifacts.handoff.path,handoffFile);assert.equal(partial.artifacts.handoff.status,'available');
   const store=api.RunStateStore.open(runId),saved=new Map(fs.readdirSync(store.runDir,{withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>[entry.name,fs.readFileSync(path.join(store.runDir,entry.name))]));
   const claimed={agentName:'coder',task:'not authority',text:'not a report',stderr:'',exitCode:0,durationMs:0,events:0};
   for(const checkpoint of ['checkpointPhase','checkpointExecutor','checkpointNotDispatched'])assert.throws(()=>store[checkpoint](99,'later-forbidden',claimed),error=>error instanceof substrate.SubagentTerminalAmbiguousError);
   for(let n=0;n<2;n++){
    await assert.rejects(shape.run({...context,resumeState:api.RunStateStore.load(runId,{publish:false,skipLiveStatus:true})}),error=>error instanceof substrate.SubagentTerminalAmbiguousError&&error.info.retryAllowed===false);
    assert.equal(calls,mode==='continuation'?2:1);assert.equal(verifiers,0);
    assert.ok(fs.readFileSync(failedFile).equals(bytes));assert.ok(fs.readFileSync(handoffFile).equals(handoffBytes));
   }
   await assert.rejects(shape.run(context),error=>error instanceof substrate.SubagentTerminalAmbiguousError,'dropping resume cannot replay the same terminal run');
   assert.equal(calls,mode==='continuation'?2:1);
   for(const [name,bytes]of saved)assert.ok(fs.readFileSync(path.join(store.runDir,name)).equals(bytes),'terminal/resume/claimed checkpoint refusal preserves original bytes');
   fs.writeFileSync(handoffFile,'changed inspection evidence');assert.equal(api.inspectRetainedPartials(runId).partials.find(p=>p.artifacts.result.path===failedFile).artifacts.handoff.status,'unavailable');
   console.log(`PASS registered PEV ${mode}: exact error, calls=${calls}, verifier=0, retained physical source/handoff, repeated resume refused`);
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
