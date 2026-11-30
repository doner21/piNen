'use strict';
// Finite production functions + physical scratch. Process/provider/git and
// scheduling are not invoked. This is routing qualification, not model proof.
const {scratch,loader,ROOT,ts}=require('./round10-2-support.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=scratch(),oldRoot=process.env.PI_ORCHESTRATOR_RUNS_ROOT;
const api=loader()('executor-recovery/contract-types.ts');
function declarations(file,names){const text=fs.readFileSync(path.join(ROOT,'src',file),'utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);return names.map(name=>{const n=ast.statements.find(n=>n.name?.text===name);assert.ok(n,name);return n.getText(ast).replace(/^export\s+/,'');}).join('\n');}
function compile(file,names,deps={}){const ctx=vm.createContext({exports:{},console,...api,...deps});vm.runInContext(ts.transpileModule(declarations(file,names)+'\nglobalThis.api={'+names.join(',')+'};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,ctx);return ctx.api;}
const workspace=path.join(root,'workspace'),runs=path.join(root,'runs'),evidence=path.join(root,'evidence');
for(const p of [workspace,runs,evidence])fs.mkdirSync(p);
process.env.PI_ORCHESTRATOR_RUNS_ROOT=runs;
let count=0;
function run(id='run-'+(++count)){const dir=path.join(runs,id);fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify({runId:id,createdAt:'2026-10-23T00:00:00.000Z',params:{cwd:workspace}}));return id;}
function route(id=run(),task='task-1',roots=[evidence]){return api.prepareContinuationRoute(id,task,workspace,roots);}
function contract(r,changes={}){return {artifactType:'EXECUTOR_CONTINUATION_CONTRACT',taskId:r.taskId,runId:r.runId,handoffId:r.handoffId,timestamp:'2026-10-23T00:00:00.000Z',contextSaturation:85,completed:['ROUTED-SENTINEL'],remaining:['bounded work'],filesTouched:[],decisions:[],notes:'retained for consumer',...changes};}
function save(r,changes={}){fs.writeFileSync(r.file,JSON.stringify(contract(r,changes)));}
function refused(r,task='task-1'){assert.match(api.injectContinuationGuardrail(task,r),/CONTINUATION_FILE_OUTPUT_REFUSED/);assert.equal(api.readContinuationContract(task,r),null);}
(async()=>{try{
 const missing=api.injectContinuationGuardrail('task-1');
 assert.ok(!missing.includes('Write it to: `continuation-task-1.md`'),'old production default reproduces unauthorized product-root destination');
 assert.match(missing,/CONTINUATION_FILE_OUTPUT_REFUSED/);
 refused(undefined);refused(runs);refused({runId:'fake',taskId:'task-1',file:path.join(workspace,'fake.md')});
 assert.ok(!api.injectContinuationGuardrailSystemPrompt('task-1').includes('continuation-{taskId}.md'));
 console.log('PASS missing/unowned authority refusal (old production default was RED)');
 const id=run(),r=route(id);assert.ok(r);save(r);
 assert.equal(api.readContinuationContract('task-1',r).notes,'retained for consumer');
 assert.ok(fs.existsSync(r.file),'readback retains record');
 refused(r,'wrong-task');refused({...r});
 assert.ok(api.injectContinuationGuardrailSystemPrompt('task-1',r).includes(r.file));
 const again=route(id);assert.notEqual(again.handoffId,r.handoffId);assert.notEqual(again.file,r.file);
 const other=route();save(other,{runId:r.runId});assert.equal(api.readContinuationContract('task-1',other),null);
 for(const bad of [{taskId:'other'},{handoffId:'wrong'},{completed:'not-array'},{decisions:[{}]},{contextSaturation:101},{timestamp:'bad'}]){save(again,bad);assert.equal(api.readContinuationContract('task-1',again),null);}
 fs.writeFileSync(again.file,'{malformed');assert.equal(api.readContinuationContract('task-1',again),null);
 // A stale workspace note is a fixture in the private synthetic workspace,
 // never a recreated product artifact and never a fallback read candidate.
 fs.writeFileSync(path.join(workspace,'continuation-task-1.md'),JSON.stringify(contract(r)));
 const empty=route();assert.equal(api.readContinuationContract('task-1',empty),null);
 assert.equal(fs.existsSync(path.resolve(ROOT,'../continuation-task-1.md')),false);
 for(const bad of [undefined,'relative',runs+path.sep+'..'+path.sep+'runs',workspace,evidence]){
  if(bad===undefined)delete process.env.PI_ORCHESTRATOR_RUNS_ROOT;else process.env.PI_ORCHESTRATOR_RUNS_ROOT=bad;
  assert.equal(route(id),undefined);
 }
 process.env.PI_ORCHESTRATOR_RUNS_ROOT=runs;
 assert.equal(route(id,'../escape'),undefined);assert.equal(route('../escape'),undefined);
 assert.equal(api.prepareContinuationRoute(id,'task-1',workspace,[runs]),undefined);
 assert.equal(api.prepareContinuationRoute(id,'task-1',workspace,[root]),undefined);
 assert.equal(api.prepareContinuationRoute(id,'task-1',workspace,[path.join(root,'nonexistent')]),undefined);
 // Physical links/hardlinks use only owned fixture targets, no admin/probe.
 const linked=path.join(root,'linked-runs');fs.symlinkSync(runs,linked,process.platform==='win32'?'junction':'dir');process.env.PI_ORCHESTRATOR_RUNS_ROOT=linked;assert.equal(route(id),undefined);process.env.PI_ORCHESTRATOR_RUNS_ROOT=runs;
 const linkRecord=route();fs.symlinkSync(path.dirname(r.file),linkRecord.file,process.platform==='win32'?'junction':'dir');refused(linkRecord);
 const hard=route();fs.linkSync(r.file,hard.file);refused(hard);fs.unlinkSync(hard.file);
 const swap=route();save(swap);assert.ok(api.readContinuationContract('task-1',swap));fs.renameSync(swap.file,swap.file+'.old');save(swap);refused(swap);
 const dirSwap=route(),dir=path.dirname(dirSwap.file);fs.renameSync(dir,dir+'.old');fs.mkdirSync(dir);refused(dirSwap);
 const binding=route(),stateFile=path.join(runs,binding.runId,'state.json');const state=JSON.parse(fs.readFileSync(stateFile));fs.writeFileSync(stateFile,JSON.stringify({...state,runId:'another-run'}));refused(binding);
 console.log('PASS physical task/run/attempt, traversal, overlap, link, hardlink, substitution and malformed-contract seams');
 const task={id:'task-1',description:'Inspect bounded fixture.',dependsOn:[]},plan={tasks:[task],notes:''};
 const deps={bindingPromptPreamble:()=> 'owner binding',promptMinification:()=> '{}',formatIntakeForPrompt:()=> '{}',MAX_PHASE_CHARS:4000,classifyTaskOutputType:()=> 'validation',buildStructuredOutputSuffix:()=>'',scanEscapeClauses:()=>[],rewriteEscapeClauses:x=>x,truncateWithNotice:x=>x};
 for(const file of ['index.ts','shapes/plan-execute-verify.ts','shapes/composable-pipeline.ts']){
  const build=compile(file,['buildExecutorPrompt'],deps).buildExecutorPrompt,owned=route();
  const prompt=file==='shapes/composable-pipeline.ts'?build('task',plan,task,owned):file.includes('/plan-')?build({},plan,task,'',owned):build({},plan,task,owned);
  assert.ok(prompt.includes('Write it to: `'+owned.file+'`'),file);save(owned);assert.ok(api.readContinuationContract(task.id,owned));
 }
 // Real initial -> context-exhausted -> readback -> continuation controllers.
 // The only dispatch is a finite in-memory seam, never a process or model.
 for(const file of ['index.ts','shapes/plan-execute-verify.ts']){
  const shape=file.startsWith('shapes/'),snapshot={files:{},omitted:[],truncated:false,contentSnapshot:{},success:true};let launches=0;const routes=[];
  const deps2={...deps,prepareContinuationRoute:(...args)=>{const r=api.prepareContinuationRoute(...args);routes.push(r);return r;},tryReadContinuationContract:api.readContinuationContract,
   resolveTaskAgent:()=> 'coder',mergeModelOverrides:()=>undefined,toModelOverride:()=>undefined,inferredRuntimeModelForTask:()=>undefined,
   buildSubagentSystemPrompt:()=> 'system',resolveCompleteWorkerLaunchPrompt:async()=>({}),assertWorkerPromptFitsCapacity:()=>({}),estimateExecutorContextBudget:()=>({}),
   captureGitStatusEntries:()=>snapshot,diffGitStatusEntries:()=>[],capturePreExecutionGitSnapshot:()=>snapshot,assertCompleteContentObservation(){},buildGitDiffForcingBlock:()=>'',
   parseExecutorOutputSuffix:()=>undefined,classifyTaskOutputType:()=> 'validation',isImplementationTask:()=>false,computePostExecutionDiff:()=>({filesChanged:0,newFiles:[],modifiedFiles:[],deletedFiles:[],effectObservation:{status:'complete'}}),
   formatToolCallSummary:()=> 'unknown',checkContextExhaustion:r=>r.truncated===true,mergeExecutorOutputs:(a,b)=>({...a,...b}),
   spawnChecked:async(...args)=>{launches++;const prompt=args[shape?5:4];assert.ok(prompt.includes(routes.at(-1).file));if(launches===1){save(routes[0]);return {agentName:'coder',text:'partial',stderr:'',exitCode:0,durationMs:0,truncated:true};}assert.ok(prompt.includes('ROUTED-SENTINEL'),'bound producer metadata reaches recovery consumer');assert.ok(fs.existsSync(routes[0].file),'producer record survives settlement');return {agentName:'coder',text:'complete',stderr:'',exitCode:0,durationMs:0};},
  };
  const fns=compile(file,['buildExecutorPrompt','executeExecutorTaskWithRecovery'],deps2);
  const state={runId:run(),intake:{},taskLedger:new Map(),spawnedCount:0,recoveryDepth:0,maxRecoveryDepth:1,recoveryLog:[],spawnGuard:{wouldFit:()=>true}};
  await fns.executeExecutorTaskWithRecovery(state,{cwd:workspace,externalEvidenceRoots:[evidence],executorAgent:'coder',maxSubagents:3},new Map([['coder',{name:'coder'}]]),task,plan,undefined,()=>{},undefined,{});
  assert.equal(launches,2);assert.notEqual(routes[0].file,routes[1].file);assert.ok(fs.existsSync(routes[0].file));
  console.log('PASS actual '+file+' prompt/readback/recovery plumbing, records retained');
 }
 const comp=compile('shapes/composable-pipeline.ts',['runExecutePhase','buildExecutorPrompt','buildExecutionTasks'],{...deps,
  MAX_TASK_WORDS:200,DEFAULT_EXEC_CONCURRENCY:1,buildExecutionWaves:tasks=>[tasks],runWorkGraph:async(waves,n,signal,fn)=>Promise.all(waves.flat().map((t,i)=>fn(t,i,signal))),
  normalizePlannerRouteHint:()=>false,estimateExecutorContextBudget:()=>({}),detectExhaustion:()=>true,spawnSync:()=>({status:0,stdout:''}),
  spawnChecked:async(...args)=>{const prompt=args[4],file=prompt.match(/Write it to: `([^`]+)`/)[1],r={taskId:task.id,runId:compRun,handoffId:path.basename(path.dirname(file)).slice(8),file};save(r);return {agentName:'coder',text:'truncated',exitCode:0,durationMs:0};},
 });
 const compRun=run();const results=await comp.runExecutePhase({cwd:workspace,task:'Inspect fixture',executorAgent:'coder'},new Map(),{},undefined,()=>{},undefined,{provider:'fixed',model:'fixed'},[],plan,{count:1},compRun);
 assert.equal(results[0].continuationContract.completed[0],'ROUTED-SENTINEL');assert.ok(fs.existsSync(path.join(runs,compRun, 'handoff-'+results[0].continuationContract.handoffId,'continuation-task-1.md')));
 console.log('PASS actual composable prompt/readback retains inspection-only contract, no recovery grant');
 console.log('PASS continuation routing; no workspace product artifact, real children/models/scheduling: zero');
}finally{if(oldRoot===undefined)delete process.env.PI_ORCHESTRATOR_RUNS_ROOT;else process.env.PI_ORCHESTRATOR_RUNS_ROOT=oldRoot;fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
