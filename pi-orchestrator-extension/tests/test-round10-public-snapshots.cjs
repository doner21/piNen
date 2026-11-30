'use strict';
// Public registration/run/continue, real admission, hashing, dispatch, launch,
// recorder and settlement. Only model metadata and worker/kernel I/O are fake.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const ROOT=path.resolve(__dirname,'..'),cp=require('node:child_process');
for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=()=>{throw Error('CHILD_CAPABILITY_DENIED');};require('node:module').syncBuiltinESMExports();process.kill=()=>{throw Error('PROCESS_CONTROL_DENIED');};
const ts=require(path.join(ROOT,'node_modules/typescript')),load=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false});
const sub=load(path.join(ROOT,'src/substrate.ts')),gen=load(path.join(ROOT,'src/process-generation.ts'));
// Pending mock promises carry no handles: incomplete execution must not pass.
process.exitCode=1;
const base=fs.mkdtempSync(path.join(os.tmpdir(),'round10-public-snapshots-'));process.env.PI_CLI_PATH=path.join(__dirname,'fake-pi.cjs');
const inert={unref(){}};let active,serial=0;const attempts=[];
const io={
 async spawnOwnedWorker(command,args,options,recorder,before){
  before?.();if(recorder.file)active.runId=path.basename(path.dirname(recorder.file));const child=new EventEmitter();child.pid=700000+(++serial);child.stdout=new (require('node:stream').PassThrough)();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.stdin.end=()=>{};
  const born='2026-10-19T00:00:00.000Z',observer={pid:600000+serial,parentPid:1,born},root={pid:child.pid,parentPid:observer.pid,born};
  const tracker=new gen.NativeJobTracker({launchId:recorder.launchId,phaseId:recorder.file},crypto.randomUUID(),observer);recorder.attachOwnership(tracker);tracker.started(root);tracker.observe({type:'sample',sequence:1,active:1,total:1,rootClosed:false,empty:false,uncertain:false,members:[root]});
  child.fixture={recorder,tracker,root};attempts.push(child);return child;
 },
 activateOwnedWorker(child){
  const {recorder,tracker}=child.fixture,name=recorder.agentName;
  try {
  child.stderr.emit('data',Buffer.from('NO_OUTPUT_MONITOR_READY:v1\nNO_FORCE_KILL_GUARD_READY:v1\n'));
  const emit=event=>child.stdout.write(JSON.stringify(event)+'\n');
  emit({type:'agent_start'});
  let text;
  if(name==='planner'){active.planners++;text=JSON.stringify({tasks:[{id:'task-1',description:'Write allowed product and build outputs',dependsOn:[],expectsFileChange:true,predictedWriteSet:active.scope}],predicted_write_set:active.scope,protected_areas_needed:[]});}
  else if(name==='coder'){
   active.writers++;assert.equal(active.writers,1,'never replay writer');
   const state=JSON.parse(fs.readFileSync(path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT,active.runId,'supervision.json')));
   const baseline=state.runtime.contentBaseline;assert.equal(baseline.truncated,false);assert.equal(baseline.fileCount,active.initialCount);assert.equal(baseline.limits.mode,'streaming-complete');assert.ok(baseline.totalBytes>64*1024*1024);
   assert.ok(state.runtime.approvedScopeBaseline,'approved scope is observed separately');
   fs.writeFileSync(path.join(active.cwd,'product.txt'),'AFTER!');
   if(active.generated){fs.mkdirSync(path.join(active.cwd,'build'));for(let i=0;i<620;i++)fs.writeFileSync(path.join(active.cwd,'build','generated-'+i+'.txt'),'output');}
   active.mutate?.();text='Completed allowed fixture writes.';
  }else if(name==='reviewer'){active.verifiers++;text=JSON.stringify({status:'pass',reasons:[],criterionFindings:[{criterionId:'AC-01',status:'pass',evidence:[{kind:'test',observed:'Inspected complete product and generated output',exitCode:0}]}]});}
  else throw Error('UNEXPECTED_WORKER');
  emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});emit({type:'agent_end'});
  } finally {
   tracker.observe({type:'sample',sequence:2,active:0,total:1,rootClosed:true,empty:true,uncertain:false,members:[]});tracker.observerClosed(true);
   child.fixture.closed=true;child.stdout.end();child.emit('exit',0);child.emit('close',0);
  }
 }
};
const metadata=async request=>{const profile=request.profile;return {provider:profile.provider,model:profile.model,modelArgument:profile.model,systemPrompt:'Offline metadata I/O fixture',toolSchemas:[],contextWindow:1000000,maxOutputTokens:1000};};
function publicTool(){
 // The actual infrastructure wrapper owns a closed-over model resolver too.
 // Bind that production declaration to the same metadata I/O seam, not a
 // replacement retry decision or a manufactured worker result.
 const substrateSource=fs.readFileSync(path.join(ROOT,'src/substrate.ts'),'utf8'),substrateAst=ts.createSourceFile('substrate.ts',substrateSource,ts.ScriptTarget.Latest,true);
 const retrySource=substrateAst.statements.find(n=>n.name?.text==='retryInfrastructureSubagent').getText(substrateAst).replace(/^export\s+/,'');
 const retryContext=vm.createContext({...gen,...sub,withInfrastructureRetry:load(path.join(ROOT,'src/infrastructure-retry.ts')).withInfrastructureRetry,resolveCompleteWorkerLaunchPrompt:metadata});
 vm.runInContext(ts.transpileModule(retrySource+';globalThis.retry=retryInfrastructureSubagent;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,retryContext);
 const file=path.join(ROOT,'src/index.ts'),module={exports:{}};
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
 const requireModule=id=>id==='./worker-ownership'?io:id==='./substrate'?{...sub,resolveCompleteWorkerLaunchPrompt:metadata,retryInfrastructureSubagent:retryContext.retry}:id.startsWith('.')?load(path.resolve(ROOT,'src',id)):load(id);
 vm.runInNewContext(js,{require:requireModule,module,exports:module.exports,__filename:file,__dirname:path.dirname(file),console,process,Buffer,structuredClone,URL,AbortController,TextDecoder,setTimeout:()=>inert,setInterval:()=>inert,clearTimeout(){},clearInterval(){},performance},{filename:file});
 let tool;module.exports.default({registerTool:def=>{if(def.name==='orchestrate')tool=def;},registerCommand(){}});assert.ok(tool);return tool;
}
function workspace(label,count){
 const cwd=path.join(base,label);fs.mkdirSync(cwd);for(let i=0;i<count-10;i++)fs.writeFileSync(path.join(cwd,'file-'+i+'.txt'),'before');
 fs.writeFileSync(path.join(cwd,'product.txt'),'before');const block=Buffer.alloc(1024*1024,65);
 for(let i=0;i<9;i++){const fd=fs.openSync(path.join(cwd,'large-'+i+'.bin'),'wx');try{for(let j=0;j<9;j++)fs.writeSync(fd,block);}finally{fs.closeSync(fd);}}
 return cwd;
}
async function scenario(label,{count=2002,generated=false,mutate,omission,omittedName=label+'.txt'}={}){
 const cwd=workspace(label,count);if(['dirty','deletion'].includes(label))fs.renameSync(path.join(cwd,'file-0.txt'),path.join(cwd,label+'.txt'));const scope=['product.txt',...(generated?['build/']:[])],updates=[];
 active={cwd,scope,generated,mutate:mutate?()=>mutate(cwd):undefined,initialCount:count,writers:0,planners:0,verifiers:0};
 const restore=omission?.(cwd);let result,inspection,refusal;
 try{
  const tool=publicTool();
  const params={action:'run',cwd,task:'Implement product output. Acceptance criterion: complete authorized product output.',supervision:'visible-main',paradigm:'plan-execute-verify',adaptiveSupervision:'off',plannerProvider:'offline',plannerModel:'planner',executorProvider:'offline',executorModel:'writer',verifierProvider:'offline',verifierModel:'reviewer',plannerCount:1,executorConcurrency:1,verifierCount:1,maxRetries:0,maxSubagents:6,noForceKill:true,preflight:false,automaticPlanApproval:true,predictedWriteSet:scope.join(',')};
  const update=u=>updates.push(JSON.stringify(u));
  try{result=await tool.execute(label,params,undefined,update,{cwd});}catch(error){if(!omission)throw error;refusal=error;}
  if(!omission){
   for(let step=0;['awaiting_supervisor','plan_checkpoint'].includes(result.details?.status)&&step<4;step++)result=await tool.execute(label+'-continue',{action:'continue',runId:result.details.runId,approvalToken:result.details.approvalToken},undefined,update,{cwd});
   if(active.writers!==1)console.log('PUBLIC_SETUP_FACT '+JSON.stringify({label,status:result.details?.status,errors:result.details?.infrastructureFailures}));
   assert.equal(active.writers,1,'feasible public scope reaches one writer');
   inspection=await tool.execute(label+'-inspect',{action:'inspect',runId:result.details.runId??active.runId},undefined,update,{cwd});
   const observed=JSON.stringify({result,inspection,updates});
   assert.doesNotMatch(observed,/CONTENT_OBSERVATION_UNAVAILABLE/,'no post-finished-writer cap pause');
   assert.equal(active.writers,1,'continuation never replays writer');
   const saved=JSON.parse(fs.readFileSync(path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT,active.runId,'supervision.json')));
   if(mutate){assert.equal(active.verifiers,0,'out-of-scope mutations fail deterministically before review');assert.equal(result.details.terminalOutcome,'fail','frozen-scope violation is terminal, not an amendable pause');assert.match(observed,/outside|write.set|scope/i);assert.ok(observed.includes(label+'.txt'),'names actual violating file');assert.equal(saved.audit.scopeAmendments?.length??0,0,'owner scope never silently expands');assert.ok(!inspection.details.allowedNextActions.includes('continue'));try{await tool.execute(label+'-no-replay',{action:'continue',runId:active.runId},undefined,update,{cwd});}catch{}assert.equal(active.writers,1,'terminal scope failure never replays settled output');}
   else {assert.equal(active.verifiers,1,'automatic or eligible public continuation reaches review');assert.equal(result.details.terminalOutcome,'pass');const baseline=saved.runtime.contentBaseline;assert.equal(baseline.truncated,false);assert.equal(baseline.fileCount,count+(generated?620:0));assert.equal(Object.keys(baseline.files).length,baseline.fileCount);assert.equal(saved.runtime.executorOutputs[0].effectObservation.status,'complete');if(generated){for(let i=0;i<620;i++)assert.ok(baseline.files['build/generated-'+i+'.txt'],'all generated output observed');assert.equal(saved.runtime.executorOutputs[0].effectChanges.length,621);}}
  }else{assert.equal(active.writers,0,'admission omission must precede every writer');const observed=JSON.stringify({result,error:refusal?.message,updates});assert.match(observed,/CONTENT_OBSERVATION_UNAVAILABLE/);assert.ok(observed.includes(omittedName),'named omission');}
  console.log('PASS public snapshots '+label+' writers='+active.writers+' verifiers='+active.verifiers);
 }finally{restore?.();}
}
(async()=>{
 const failures=[];const check=async(label,options)=>{try{await scenario(label,options);}catch(error){failures.push(label);console.error('PUBLIC_SNAPSHOT_REGRESSION '+label+' '+error.name+' '+error.message);}};
 try{
  await check('above-all-limits');await check('near-cap-generated',{count:1913,generated:true});
  await check('dirty',{mutate:cwd=>fs.writeFileSync(path.join(cwd,'dirty.txt'),'AFTER!')});
  await check('addition',{mutate:cwd=>fs.writeFileSync(path.join(cwd,'addition.txt'),'new')});
  await check('deletion',{mutate:cwd=>fs.unlinkSync(path.join(cwd,'deletion.txt'))});
  await check('build-output',{mutate:cwd=>{fs.mkdirSync(path.join(cwd,'dist'));fs.writeFileSync(path.join(cwd,'dist/build-output.txt'),'new');}});
  await check('unreadable',{omission:cwd=>{assert.equal(process.platform,'win32');const file=path.join(cwd,'unreadable.txt');fs.writeFileSync(file,'owned unreadable fixture');
   // Numeric fs flags include libuv's Windows UV_FS_O_EXLOCK. Hold only this
   // owned descriptor: actual reads get EBUSY, with no ACL/native-helper/child
   // work and no substituted filesystem/snapshot logic. Always release it.
   const fd=fs.openSync(file,fs.constants.O_RDONLY|0x10000000);return ()=>fs.closeSync(fd);}});
  await check('link',{omission:cwd=>{fs.symlinkSync(base,path.join(cwd,'link.txt'),'junction');return ()=>fs.unlinkSync(path.join(cwd,'link.txt'));}});
  await check('unsupported',{omittedName:'con.txt',omission:cwd=>{assert.equal(process.platform,'win32','physical Windows reserved-name fixture');fs.writeFileSync(path.toNamespacedPath(path.join(cwd,'con.txt')),'unsupported filename');}});
 }finally{for(const child of attempts){assert.equal(child.fixture.closed,true,'every fake I/O attempt closes even on failure');assert.equal(child.fixture.tracker.current().status,'clean');}fs.rmSync(base,{recursive:true,force:true});}
 console.log('PUBLIC_SNAPSHOT_CASES 9 failures='+failures.join(','));assert.equal(failures.length,0);console.log('PASS public snapshot admission/dispatch, complete post-writer observation and natural process-free settlement');process.exitCode=0;
})().catch(error=>{console.error('PUBLIC_SNAPSHOT_SUITE_FAILED '+error.name);process.exitCode=1;});
