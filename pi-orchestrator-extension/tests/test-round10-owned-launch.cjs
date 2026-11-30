'use strict';
// Full public preflight and full normal-worker module, all services real. The
// spawn spy delegates to production and only observes its events/handles.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {ipc,once,settleFixture,fixtureOwner}=require('./test-round10-native-job.cjs'),{physical}=require('../tools/build-windows-job-observer.cjs');
async function production(kind,owned,scenario='ordinary',{releaseAt,omit,late=false,assertion=false,response}={}){
 const channel=await ipc(),gate=await ipc({attempt:channel.attempt}),owner=await fixtureOwner(channel,'production-'+kind+'-'+owned+'-'+scenario,{releaseAt}),workers=[],previousEnv=new Map(['PI_CLI_PATH','ROUND10_NATIVE_PIPE','ROUND10_FIXTURE_ATTEMPT','ROUND10_FIXTURE_MODE','ROUND10_RETAIN_OUTPUT','ROUND10_NATIVE_REFUSE','ROUND10_LATE_PIPE'].map(k=>[k,process.env[k]]));
 channel.onRelease(()=>gate.release());
 let external,externalChannel,externalOwner,failure,pending,observeLaunch,gen,dir,retryPrototype,originalRetryEvidence;const pins=[];
 try{
 const services=await require('../tools/test-windows-job-observer.cjs').runtime();
 const {sub,ownership,normalLauncher,originalSpawn:original}=services;({gen,observeLaunch}=services);
 const normal=kind==='normal'?await normalLauncher():undefined;
 if(scenario==='retry-survivor'){
  retryPrototype=sub.SubagentPhaseResultRecorder.prototype;originalRetryEvidence=retryPrototype.retryEvidence;
  retryPrototype.retryEvidence=function(...args){const pin=originalRetryEvidence.apply(this,args);pins.push(structuredClone(pin));return pin;};
 }
 const runId='orc-round10-native-'+crypto.randomBytes(6).toString('hex');dir=physical(path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT,runId));fs.mkdirSync(dir);
 const fixture=path.join(__dirname,'fixtures/round10-native-job-child.cjs');
 let resolveCreated;const created=new Promise(resolve=>resolveCreated=resolve);
 observeLaunch(child=>{
  workers.push(child);
  const rootDone=new Promise(resolve=>child.ownership.onChange(()=>{if(child.ownership.current().nativeJob.rootClosed)resolve();}));
  const outputDone=Promise.all([once(child.stdout,'end'),once(child.stderr,'end')]);
  // Never put cooperative release behind EOF: a surviving console helper
  // can itself retain that pipe. Inspect at root completion, then release in
  // finally before awaiting output drainage/observer settlement.
  resolveCreated({child,boundary:rootDone,outputDone});
 });
 process.env.PI_CLI_PATH=fixture;process.env.ROUND10_NATIVE_PIPE=channel.pipe;process.env.ROUND10_FIXTURE_ATTEMPT=channel.attempt;
 process.env.ROUND10_LATE_PIPE=gate.pipe;
 if(response)process.env.ROUND10_FIXTURE_MODE=response;else if(omit==='worker-readiness')process.env.ROUND10_FIXTURE_MODE='missing-readiness';else if(scenario==='readiness-error')process.env.ROUND10_FIXTURE_MODE='readiness-error';else if(scenario==='stall')process.env.ROUND10_FIXTURE_MODE='blocked-result';else delete process.env.ROUND10_FIXTURE_MODE;
 if(scenario==='retained-output')process.env.ROUND10_RETAIN_OUTPUT='1';else delete process.env.ROUND10_RETAIN_OUTPUT;
 if(scenario==='retry-survivor')process.env.ROUND10_NATIVE_REFUSE='1';else delete process.env.ROUND10_NATIVE_REFUSE;
 const updates=[],options={agents:new Map([['worker',{name:'worker',tools:[],provider:'openai-codex',model:'gpt-6-astra:high'}]]),cwd:dir,allowLocalModel:false,readOnly:true,workerExecutionConstraints:{noForceKill:true},phaseResultFile:path.join(dir,'phase-0-worker.result.json')};
 pending=sub.withWorkerExecutionConstraints({noForceKill:true},()=>sub.withSubagentPhaseLogging(runId,()=>kind==='preflight'?sub.preflightProviderHealth([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd:dir,allowLocalModel:false,onProgress:text=>updates.push(text)}):normal('worker','Reply pong',options))).then(value=>({value}),error=>({error}));
  if(scenario==='error'){await created;throw Error('injected production error');}
  const root=await owner.wait('worker-readiness',Promise.race([channel.ready('worker'),pending.then(r=>{throw r.error??Error('completed before readiness');})])),captured=await owner.wait('launch-notification',created);
  if(late){root.socket.write('late-child\n');await gate.ready('late-held');}
  if(assertion){owner.enter('assertion');assert.fail('injected boundary assertion');}
  if(scenario==='stall'){
   await channel.ready('blocked-result');assert.equal(channel.released,false);
   const result=await settleFixture(channel,pending,()=>owner.release());if(result.error)throw result.error;
   assert.equal(workers.length,1);console.log('PASS production stall '+kind);return;
  }
  if(owned){root.socket.write('descendant\n');await channel.ready('middle');await channel.ready('leaf');}
  else{
   externalChannel=await ipc();externalOwner=await fixtureOwner(externalChannel,'unrelated-'+kind);external=await original(process.execPath,[fixture],{cwd:dir,env:{...process.env,ROUND10_NATIVE_PIPE:externalChannel.pipe,ROUND10_FIXTURE_ATTEMPT:externalChannel.attempt},stdio:['pipe','pipe','pipe'],windowsHide:true});external.stdout.resume();external.stderr.resume();external.stdin.end();ownership.activateOwnedWorker(external);
   const unrelated=await externalChannel.ready('worker');unrelated.socket.write('descendant\n');await externalChannel.ready('middle');await externalChannel.ready('leaf');unrelated.socket.end('finish\n');
  }
  if(omit==='root-completion')root.socket.write('hold-root\n');else root.socket.end('finish\n');
  await owner.wait('root-completion',captured.boundary);
  // Root completion while a real owned leaf still lives. EOF is explicitly
  // NOT a prerequisite for reaching the unconditional cooperative release.
  const names=fs.readdirSync(dir).filter(n=>/^phase-.*\.result\.json$/.test(n));assert.equal(names.length,1);
  const file=path.join(dir,names[0]);let publication,live,beforeRelease;
  // The independent release command is already on its way before inspecting
  // completion. A failed/missing publication cannot gate release: this owner
  // runs the synchronous assertion in try/finally, then releases every peer.
  // No pending result, stream EOF or observer event is awaited here.
  owner.beforeRelease(()=>{
   publication=JSON.parse(fs.readFileSync(file,'utf8'));
   live=gen.readRunProcessTrees(dir,undefined,{preDispatch:true});beforeRelease=captured.child.ownership.current();
   if(scenario==='retry-survivor'){
    assert.equal(workers.length,1,'no retry while the real owned leaf survives');
    assert.equal(pins.length,0,'no immutable predecessor pin before transport/job settlement');
    assert.notEqual(beforeRelease.status,'clean');
   }
   if(owned&&scenario!=='retry-survivor'){
    assert.equal(publication.status,'running','model report is not transport/job settlement');
    assert.equal(publication.result?.text,'pong','successful model outcome must be published before whole-job cleanup');
    assert.equal(publication.result.terminal.finalState,'reported');
    assert.equal(gen.phaseSettlement(publication),'ambiguous','unread terminal bytes prevent acceptance and retry authority');
   }
  });
  const result=await settleFixture(channel,pending,()=>owner.release());
  if(scenario==='retry-survivor'){
   assert.equal(workers.length,2,'only authoritative settlement permits the one same-route policy retry');
   assert.equal(result.error?.name,'ProviderRefusalError','second refusal is reported honestly, not model success');
   assert.equal(pins.length,1);assert.equal(gen.assessRetryPredecessors(pins)[0].status,'clean','original immutable pin remains valid and terminal');
   assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).settlement,'provider_refused_read_only');
   assert.ok(workers.every(w=>w.ownership.current().ownership==='windows-job-v1'),'retry uses the identical creation-bound mechanism, never fallback');
   console.log('PASS production retry-after-settlement '+kind);return;
  }
  if(result.error)throw result.error;
  assert.equal(workers.length,1,'no redispatch while settlement is unproven');
  if(scenario==='retained-output'){
   assert.equal(result.value.text??'pong','pong');assert.equal(workers.length,1);
   await captured.child.ownership.ended;
   const complete=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(complete.status,'complete');assert.equal(complete.terminal.finalState,'reported','final unterminated agent_end survives retained EOF');assert.match(complete.result.stderr,/RETAINED_LEAF_TAIL/,'late inherited stderr remains readable');
  }else if(owned){
   assert.notEqual(live.status,'clean','root close does not prove descendant cleanup');assert.equal(beforeRelease.nativeJob.observerEnded,false);
   if(kind==='preflight'){assert.equal(result.value[0].modelOutcome,'success');assert.equal(result.value[0].ok,false);assert.equal(result.value[0].error.type,'cleanup');assert.equal(result.value[0].attempts,1);assert.ok(updates.some(t=>t.includes('MODEL SUCCESS')));}
   else{assert.equal(result.value.text,'pong');assert.equal(result.value.terminal.finalState,'reported');assert.notEqual(publication.result.processTree.status,'clean');}
   assert.throws(()=>gen.assessRetryPredecessors([{file,launchId:publication.launchId,agentName:publication.agentName,taskSha256:publication.taskSha256,pid:publication.pid,settlement:'provider_refused_read_only',treesSha256:gen.processTreesDigest([publication.processTree])}]),gen.RetryCleanupError,'a dirty predecessor pin cannot gain dispatch authority through late evidence');
  }else{
   // Wait for actual observation too: output completion alone isn't a clean pin.
   await captured.child.ownership.ended;
   assert.equal(gen.readRunProcessTrees(dir,undefined,{preDispatch:true}).status,'clean','unrelated live parent/leaf cannot block the job');
   if(kind==='preflight')assert.equal(result.value[0].ok,true);
  }
  console.log('PASS production '+JSON.stringify({kind,owned,scenario,output:'reported',live:live.status,launches:workers.length}));
 }catch(error){
  if(releaseAt&&owner.triggered&&/fixture.*released/.test(error.message)||assertion&&error.message==='injected boundary assertion')console.log('PASS finite production boundary '+kind+' '+(releaseAt??'assertion'));
  else if(scenario==='error'&&error.message==='injected production error'||scenario==='readiness-error'&&error.message==='readiness-error')console.log('PASS production '+scenario+' '+kind);else failure=error;
 }finally{
  // No result, EOF, ready, root or observer wait can gate this release.
  await owner.release();channel.release();if(externalOwner)await externalOwner.release();externalChannel?.release();
  if(pending)await pending;await Promise.all(workers.map(w=>w.ownership.ended));if(external)await external.ownership.ended;
  await channel.finish();await gate.finish();await owner.finish();
  if(releaseAt)assert.equal(owner.triggered,true,'the pre-birth release controller actually entered the selected window');
  if(late)assert.ok(channel.peers.has('late-leaf'),'late peer connects after release and ends naturally');if(externalChannel)await externalChannel.finish();if(externalOwner)await externalOwner.finish();observeLaunch?.(undefined);
  if(retryPrototype)retryPrototype.retryEvidence=originalRetryEvidence;
  for(const [key,value] of previousEnv)if(value===undefined)delete process.env[key];else process.env[key]=value;
  if(gen&&dir){
   const final=gen.readRunProcessTrees(dir,undefined,{preDispatch:true});console.log('NATURAL_PRODUCTION_CLOSURE '+JSON.stringify({kind,owned,scenario,status:final.status,proofs:workers.map(w=>w.ownership.current().nativeJob),unrelated:external?.ownership.current().nativeJob}));
   assert.equal(final.status,'clean','recorder/reloaded assessment settles only after every owned observer and member naturally ends');if(external)assert.equal(external.ownership.current().status,'clean');
   if(!releaseAt&&!assertion&&(scenario==='ordinary'||scenario==='retained-output'))for(const name of fs.readdirSync(dir).filter(n=>/^phase-.*\.result\.json$/.test(n))){
    const ended=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
    assert.equal(ended.status,'complete');assert.equal(ended.result.events,3,'collectors consume the final unterminated agent_end after early model delivery');assert.equal(ended.result.terminal.finalState,'reported');
   }
  }
 }
 if(failure)throw failure;
}
async function run(){const failures=[];for(const kind of ['preflight','normal'])for(const [owned,scenario] of [[false,'ordinary'],[true,'ordinary'],[true,'retained-output'],[false,'error'],[false,'readiness-error'],[false,'stall'],...(kind==='normal'?[[true,'retry-survivor']]:[])])try{await production(kind,owned,scenario);}catch(error){failures.push({kind,owned,scenario,error:error.name,message:error.message});console.error('COMPLETION_CAUSAL_FAIL '+JSON.stringify(failures.at(-1)));}assert.equal(failures.length,0,'actual production completion/settlement cases');}
module.exports={run,production};if(require.main===module)run().catch(e=>{console.error(e.name+' '+e.message);process.exitCode=1;});
