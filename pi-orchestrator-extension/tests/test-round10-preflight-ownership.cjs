'use strict';
// Complete current substrate + public index wrapper; no extracted bodies or
// invented process trees. The only transport fault is an ordinary error event
// on a real owned launch; UNKNOWN comes from the native acquisition seam.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {ipc,once,fixtureOwner}=require('./test-round10-native-job.cjs');
const {physical}=require('../tools/build-windows-job-observer.cjs');
const plan=(response='pong',ownership='clean')=>({response,ownership});
async function causal(label,plans,{publicRoute=false,expectedLaunches=1,blocked=true}={}){
 const services=await require('../tools/test-windows-job-observer.cjs').runtime(),{sub,gen}=services;
 const wrapper=publicRoute?await services.normalLauncher(true):undefined;
 const runId='orc-round10-preflight-'+crypto.randomUUID(),dir=physical(path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT,runId));fs.mkdirSync(dir);
 const slots=[];let pending,result,failure;const updates=[],dispatches=[],drivers=[];
 const oldCli=process.env.PI_CLI_PATH;process.env.PI_CLI_PATH=path.join(__dirname,'fixtures/round10-native-job-child.cjs');
 // Every possible attempt has an independently armed release BEFORE birth.
 // A retry on broken production is finite too; it uses its own fixture plan.
 for(let i=0;i<8;i++){
  const channel=await ipc(),owner=await fixtureOwner(channel,label+'-'+i,{releaseAt:'case-settled'});
  const slot={channel,owner,plan:plans[i]??plan(),sockets:new Set(),gate:'round10-preflight-acquire-'+crypto.randomUUID()};slots.push(slot);
  channel.onRelease(()=>{for(const s of slot.sockets)if(!s.writableEnded)s.end('\n');});
  slot.server=net.createServer(s=>{slot.sockets.add(s);s.on('error',()=>{});s.on('close',()=>slot.sockets.delete(s));let text='';s.on('data',async chunk=>{text+=chunk;if(!text.includes('\n'))return;if(channel.released){s.end('\n');return;}const pid=Number(text.trim());let member;try{member=await owner.wait('member-readiness',channel.ready('member'));}catch{if(!s.writableEnded)s.end('\n');return;}if(!s.writableEnded)s.end(pid===member.pid?'denied\n':'skip\n');});if(channel.released)s.end('\n');});
  await new Promise((resolve,reject)=>{slot.server.once('error',reject);slot.server.listen('\\\\.\\pipe\\'+slot.gate,resolve);});
 }
 const save=(name,value)=>fs.writeFileSync(physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,label+'-'+name+'.json')),JSON.stringify(value,null,2));
 try{
  services.configureLaunch(args=>{
   const slot=slots[dispatches.length];assert.ok(slot,'bounded physical attempt count');
   const predecessors=slots.filter(s=>s.child).map(s=>({tree:s.child.ownership.current(),publications:fs.readdirSync(dir).filter(n=>/^phase-.*\.result\.json$/.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8')))}));
   dispatches.push({index:dispatches.length,predecessors});
   args[2]={...args[2],env:{...args[2].env,ROUND10_NATIVE_PIPE:slot.channel.pipe,ROUND10_FIXTURE_ATTEMPT:slot.channel.attempt,ROUND10_FIXTURE_MODE:['pong','policy-error'].includes(slot.plan.response)?undefined:slot.plan.response,ROUND10_NATIVE_REFUSE:slot.plan.response==='policy-error'?'1':undefined,ROUND10_ACQUISITION_PIPE:slot.gate}};
   if(slot.plan.ownership==='unknown')args[5]=true;
   const before=args[4];args[4]=()=>{dispatches.at(-1).atNativeCreate=slots.filter(s=>s.child).map(s=>s.child.ownership.current());before?.();};
  });
  services.observeLaunch(child=>{
   const slot=slots[dispatches.length-1];slot.child=child;
   // Independent release is entered at the unsafe physical-birth boundary,
   // not behind that attempt's result/readiness/EOF. The fixed path instead
   // enters it on the refusal outcome, before the test awaits that outcome.
   if(dispatches.length>expectedLaunches)for(const owned of slots)owned.owner.enter('case-settled');
   const driver=(async()=>{
    const root=await slot.owner.wait('worker-readiness',slot.channel.ready('worker'));
    if(slot.plan.ownership==='alive'){
     root.socket.write('descendant\n');await slot.channel.ready('middle');await slot.channel.ready('leaf');
     if(slot.plan.response==='transport-error'){
      // Real worker/observer/descendant are still alive. Production's real
      // error listener receives the generic transport failure, not a fake tree.
      child.emit('error',Error('purpose-owned generic transport failure'));
      return;
     }
    }
    if(slot.plan.ownership==='unknown'){
     root.socket.write('member\n');await slot.channel.ready('member');
     if(!child.ownership.current().unknown.length)await new Promise(resolve=>child.ownership.onChange(()=>{if(child.ownership.current().unknown.length)resolve();}));
     slot.channel.peers.get('member').socket.end('finish\n');await slot.channel.ready('member-closed');
    }
    root.socket.end('finish\n');
   })();drivers.push(driver);driver.catch(()=>{});
  });
  const route={provider:'openai-codex',model:'gpt-6-astra:high'},agents=new Map(['planner'].map(name=>[name,{name,...route,tools:[]}]));
  const params={cwd:dir,allowLocalModel:false,plannerAgent:'planner',executorAgent:'coder',verifierAgent:'reviewer',plannerFallbackProvider:'openai-codex,openai-codex',plannerFallbackModel:'gpt-6.1-sol:high,gpt-6-astra:high',executorFallbackProvider:'openai-codex',executorFallbackModel:'gpt-6.1-sol:high',verifierFallbackProvider:'openai-codex',verifierFallbackModel:'gpt-6.1-sol:high'};
  pending=sub.withWorkerExecutionConstraints({noForceKill:true},()=>sub.withSubagentPhaseLogging(runId,()=>publicRoute?wrapper(params,agents,undefined,undefined,text=>updates.push(text)):sub.preflightProviderHealth([{roles:['planner'],...route}],{cwd:dir,allowLocalModel:false,onProgress:text=>updates.push(text)}))).then(value=>{for(const slot of slots)slot.owner.enter('case-settled');return {value};},error=>{for(const slot of slots)slot.owner.enter('case-settled');return {error};});
  result=await pending;
  const boundary={launches:dispatches.length,result:result.error?{error:result.error.name,message:result.error.message}:result.value,updates,dispatches,trees:slots.filter(s=>s.child).map(s=>s.child.ownership.current()),params};save('dispatch',boundary);
  // The pre-birth controllers have already entered release independently.
  // These assertions cannot gate it, even on intentional RED.
  const assertBoundary=()=>{
   assert.equal(dispatches.length,expectedLaunches,'dirty predecessor must not authorize another physical attempt');
   if(blocked){
    if(publicRoute)assert.ok(result.error,'public routing must refuse cleanup loss');
    else if(plans[0].response==='pong'){
     assert.equal(result.value[0].modelOutcome,'success');assert.equal(result.value[0].error.type,'cleanup');assert.equal(result.value[0].attempts,1);
    }else assert.equal(result.error?.name,'RetryCleanupError','generic dirty error is a cleanup-bound refusal');
    assert.ok(!updates.some(t=>/re-routed|all .*healthy/.test(t)),'cleanup failure cannot report routing recovery');
    if(expectedLaunches===1)assert.ok(!updates.some(t=>t.includes('trying fallback')),'no fallback on primary cleanup loss');
   }else if(publicRoute){assert.equal(result.error,undefined);assert.equal(params.plannerModel,'gpt-6.1-sol:high');assert.ok(updates.some(t=>t.includes('re-routed')));}
   else{assert.equal(result.error,undefined);assert.equal(result.value[0].ok,true);assert.equal(result.value[0].attempts,2);assert.equal(result.value[0].recoveredAfterRetry,true);}
  };
  assertBoundary();
  await slots[0].owner.release();
 }catch(error){failure=error;}finally{
  // Always release every pre-birth owner, even intentional RED/unused plans.
  for(const slot of slots)try{await slot.owner.release();}catch(error){failure??=error;}
  for(const slot of slots)slot.channel.release();
  if(pending)await pending;await Promise.allSettled(drivers);
  for(const slot of slots)if(slot.child)await slot.child.ownership.ended;
  for(const slot of slots){await slot.channel.finish();await slot.owner.finish();if(slot.server.listening)await new Promise(resolve=>slot.server.close(resolve));}
  services.observeLaunch(undefined);services.configureLaunch(undefined);if(oldCli===undefined)delete process.env.PI_CLI_PATH;else process.env.PI_CLI_PATH=oldCli;
  const reloaded=gen.readRunProcessTrees(dir,undefined,{preDispatch:true}),publications=fs.readdirSync(dir).filter(n=>/^phase-.*\.result\.json$/.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8')));
  const closure={label,trees:slots.filter(s=>s.child).map(s=>s.child.ownership.current()),reloaded,publications};save('closure',closure);
  console.log('PREFLIGHT_NATURAL_CLOSURE '+JSON.stringify({label,reloaded:reloaded.status,proofs:closure.trees.map(t=>t.nativeJob)}));
  try{
   for(const tree of closure.trees){assert.equal(tree.nativeJob.active,0);assert.equal(tree.nativeJob.empty,true);assert.equal(tree.nativeJob.rootClosed,true);assert.equal(tree.nativeJob.observerEnded,true);}
   assert.equal(reloaded.status,plans.some(p=>p.ownership==='unknown')?'unknown':'clean','reload retains sticky native uncertainty');
   for(const pub of publications)if(pub.result){assert.equal(pub.result.events,3,'final unterminated agent_end is retained');assert.equal(pub.result.terminal.finalState,'reported');}
   if(plans[0].response==='transport-error')assert.equal(publications[0].result?.events,3,'transport error cannot discard later terminal bytes');
  }catch(error){failure??=error;}
 }
 if(failure)throw failure;console.log('PASS preflight ownership '+label);
}
async function run(){
 require('./fixtures/round8-models.cjs')(process.env.PI_CODING_AGENT_DIR);
 const failures=[],cases=[
  ['generic-alive',[plan('transport-error','alive')],{}],
  ['generic-unknown',[plan('generic-error','unknown')],{}],
  ['public-generic-alive',[plan('transport-error','alive')],{publicRoute:true}],
  ['public-generic-unknown',[plan('generic-error','unknown')],{publicRoute:true}],
  ['success-alive',[plan('pong','alive')],{publicRoute:true}],
  ['success-unknown',[plan('pong','unknown')],{publicRoute:true}],
  ['mid-chain-cleanup',[plan('policy-error'),plan('pong','alive')],{publicRoute:true,expectedLaunches:2}],
  ['clean-retry',[plan('generic-error'),plan()],{expectedLaunches:2,blocked:false}],
  ['clean-fallback',[plan('policy-error'),plan()],{publicRoute:true,expectedLaunches:2,blocked:false}],
 ];
 for(const [label,plans,options] of cases)try{await causal(label,plans,options);}catch(error){failures.push({label,name:error.name,message:error.message});console.error('PREFLIGHT_OWNERSHIP_FAIL '+JSON.stringify(failures.at(-1)));}
 fs.writeFileSync(physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,'preflight-ownership-result.json')),JSON.stringify({cases:cases.length,failures},null,2));
 console.log('PREFLIGHT_OWNERSHIP_RESULT '+JSON.stringify({cases:cases.length,failures}));assert.equal(failures.length,0,'production preflight ownership regression');
}
module.exports={run};
if(require.main===module){process.argv.push('--prebuilt','--preflight-ownership');require('../tools/test-windows-job-observer.cjs').main().catch(error=>{console.error(error.stack);process.exitCode=1;});}
