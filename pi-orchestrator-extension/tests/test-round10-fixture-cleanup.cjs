'use strict';
// Lifecycle ONLY. No provider, acquisition seam, ownership/race assertion or
// existing suite entry point is invoked here. Kernel facts are observation.
// Importing the audit predicate grants no subprocess/runtime capability.
// Validated UTC ISO births only: FILETIME has seven fractional digits; CIM
// supplies microseconds (six digits, or seven with a trailing zero). Compare
// the whole microsecond bucket, never JS millisecond rounding or raw strings.
// Unsupported/invalid dates cannot establish a replacement generation.
function birthBucket(born){
 if(typeof born!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6,7}Z$/.test(born)||Number(born.slice(0,4))<1601)return;
 const millis=born.slice(0,23)+'Z',time=Date.parse(millis);
 if(Number.isFinite(time)&&new Date(time).toISOString()===millis)return born.slice(0,26);
}
const validPid=p=>Number.isSafeInteger(p?.pid)&&p.pid>0;
// rows must be the complete, error-checked snapshot (snapshot() throws above
// the callers). Missing/ambiguous observations and unknown births fail closed.
function absent(identities,rows){
 if(!Array.isArray(rows)||rows.error||!rows.every(validPid))return [];
 return identities.filter(p=>{
  const born=birthBucket(p?.born);if(!validPid(p)||!born)return false;
  const current=rows.filter(r=>r.pid===p.pid);
  return current.length===0||current.length===1&&!!birthBucket(current[0].born)&&born!==birthBucket(current[0].born);
 });
}
function lifecycle(){
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),cp=require('node:child_process'),crypto=require('node:crypto');
const {ROOT,physical,environment}=require('../tools/build-windows-job-observer.cjs');
const {runtime}=require('../tools/test-windows-job-observer.cjs');
const {ipc,once,settleFixture,usingFixture}=require('./test-round10-native-job.cjs');
const childFile=path.join(__dirname,'fixtures/round10-fixture-cleanup-child.cjs');
const key=p=>p.pid+':'+p.born;
function snapshot(gen){const s=gen.snapshotProcesses();if(s.error)throw Error(s.error);return s.rows;}
function family(rows,seeds){const found=new Map(seeds.map(p=>[key(p),p]));let added=true;while(added){added=false;for(const row of rows)if(!found.has(key(row))&&[...found.values()].some(p=>row.parentPid===p.pid&&row.born>=p.born)){found.set(key(row),row);added=true;}}return [...found.values()];}
function save(name,value){fs.writeFileSync(physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,name)),JSON.stringify(value,null,2));}
async function control(channel){
 const token=crypto.randomUUID(),pipe='\\\\.\\pipe\\round10-owner-release-'+crypto.randomUUID();
 const server=net.createServer(s=>{let text='';s.on('error',()=>{});s.on('data',chunk=>{text+=chunk;if(!text.includes('\n'))return;let command;try{command=JSON.parse(text);}catch{s.end('refused\n');return;}if(command.attempt!==channel.attempt||command.token!==token){s.end('refused\n');return;}channel.release();s.end('released\n');});});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
 const address={pipe,attempt:channel.attempt,token};
 return {address,async finish(){if(server.listening)await new Promise(resolve=>server.close(resolve));}};
}
// A purpose-owned command usable without root/result/EOF/readiness. The token
// and pipe are created before birth and never read from an old run.
async function requestRelease(address){
 return new Promise((resolve,reject)=>{const s=net.connect(address.pipe);let text='';s.on('error',reject);s.on('connect',()=>s.write(JSON.stringify(address)+'\n'));s.on('data',chunk=>text+=chunk);s.on('end',()=>{s.end();text==='released\n'?resolve():reject(Error('release refused'));});});
}
async function caseRun(kind,worker){
 const {ownership,gen}=await runtime(),channel=await ipc(),gate=await ipc({attempt:channel.attempt});
 // main finishing is latched before the late gate is opened.
 channel.onRelease(()=>gate.release());
 const owner=await control(channel),label=worker+'-'+kind;
 const descriptor={label,attempt:channel.attempt,release:owner.address};save(label+'-birth-plan.json',descriptor);
 let child,closed,pending,settlement,known=[],expected,orderSafe=true,completed=false,blockedBeforeRelease=false,bodyError;
 try{
  const env={...process.env,ROUND10_NATIVE_PIPE:channel.pipe,ROUND10_LATE_PIPE:gate.pipe,ROUND10_FIXTURE_ATTEMPT:channel.attempt,ROUND10_FIXTURE_MODE:kind==='stall'?'blocked-result':kind};
  let fixture=path.join(__dirname,'fixtures/round10-native-job-child.cjs');
  if(worker==='ownership'){
   fixture=path.join(__dirname,'fixtures/round10-ownership-worker.cjs');
   const config=physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,label+'-config.json'));fs.writeFileSync(config,JSON.stringify({pipe:channel.pipe}));env.ROUND10_OWNERSHIP_CONFIG=config;
  }
  child=await ownership.spawnOwnedWorker(process.execPath,[fixture],{cwd:process.env.ROUND10_NATIVE_TEST_STATE,env,stdio:['pipe','pipe','pipe'],windowsHide:true});
  // Retain the kernel root/attempt BEFORE waiting on any fixture condition.
  descriptor.native=child.ownership.current().nativeJob;save(label+'-birth-plan.json',descriptor);
  closed=once(child,'close');child.stdout.resume();child.stderr.resume();ownership.activateOwnedWorker(child);
  pending=closed.then(([code,signal])=>{completed=true;assert.equal(code,0);assert.equal(signal,null);return 'naturally complete';});
  if(kind!=='before-readiness')child.stdin.end('fixture');
  await channel.ready('connected');
  const body=async()=>{
   if(kind==='before-readiness'){expected='released before stdin EOF/readiness';return;}
   if(kind==='refusal'||kind==='readiness-error'){
    await assert.rejects(channel.ready('worker'),new RegExp(kind));expected='readiness rejected: '+kind;return;
   }
   const root=await channel.ready('worker');
   if(kind==='assertion'){expected='injected assertion';assert.fail(expected);}
   if(kind==='rejection'){expected='injected rejection';return Promise.reject(Error(expected));}
   if(kind==='error'){expected='injected error';throw Error(expected);}
   if(kind==='late-peer'){
    root.socket.write('late-child\n');await gate.ready('late-held');expected='late peer after release';
   }else if(kind==='stall'){
    await channel.ready('blocked-result');expected='blocked-result announced';
   }else{
    root.socket.write('member\n');await channel.ready('member');expected='success with child';
   }
   // Real owned-launch boundary, not a model of its release implementation.
   // Synchronous observation is a deterministic causal checkpoint, not time.
   blockedBeforeRelease=!completed;
   settlement=settleFixture(channel,pending);
   orderSafe=channel.released;
   assert.equal(orderSafe,true,'release must precede the contested result/EOF');
  };
  // Capture root, native helper, and their actual console generations while
  // they are held by the protocol. No printed fixture marker proves closure.
  known=family(snapshot(gen),[descriptor.native.root,descriptor.native.observer]);
  try{await usingFixture(channel,body,async()=>{await requestRelease(owner.address);if(pending)await pending;});}catch(error){bodyError=error;}
  if(['assertion','rejection','error'].includes(kind))assert.equal(bodyError?.message,expected);
  else if(orderSafe&&bodyError)throw bodyError;
 }finally{
  // Independent safety owner, including RED. It never awaits ready/result,
  // child/observer completion or EOF before requesting cooperative finish.
  await requestRelease(owner.address);channel.release();gate.release();
  if(settlement)await settlement;if(pending)await pending;if(child)await child.ownership.ended;
  await channel.finish();await gate.finish();await owner.finish();
 }
 const tree=child.ownership.current(),rows=snapshot(gen);
 known=[...new Map([...known,...tree.members,tree.nativeJob.observer].map(p=>[key(p),p])).values()];
 const independent=absent(known,rows);
 const proof={label,attempt:channel.attempt,expected,orderSafe,blockedBeforeRelease,completed,cleanupAssertion:bodyError?.message,tree,known,independentlyAbsent:independent};
 save(label+'-proof.json',proof);
 assert.equal(tree.status,'clean',JSON.stringify(tree));assert.equal(tree.unknown.length,0);assert.equal(independent.length,known.length,'fresh root/helper/console/member generations all absent');
 if(kind==='late-peer')assert.ok(channel.peers.has('late-leaf'),'late peer actually connected after release');
 console.log('FIXTURE_CASE '+JSON.stringify({label,expected,orderSafe,blockedBeforeRelease,attempt:channel.attempt,identities:known,absent:independent.length}));
 return proof;
}
async function runCases(){
 const guard=await ipc();try{
 const results=[];
 for(const worker of ['native','ownership'])for(const kind of ['success','assertion','rejection','error','refusal','readiness-error','before-readiness','stall','late-peer'])results.push(await caseRun(kind,worker));
 const unsafe=results.filter(r=>!r.orderSafe).map(r=>r.label),report={unsafe,results};save('cases.json',report);
 console.log('FIXTURE_LIFECYCLE '+JSON.stringify({unsafe,cases:results.length}));
 // RED is a failing cleanup-order assertion, not an expected stimulus promoted
 // to a failed test. All families have already independently settled naturally.
 if(unsafe.length)process.exitCode=1;
 }finally{await guard.finish();}
}
async function audit(mode){
 save('audit-entry.json',{pid:process.pid,parentPid:process.ppid,mode});
 const guard=await ipc();try{
 const {ownership,gen}=await runtime(),before=snapshot(gen),self=before.find(p=>p.pid===process.pid);
 const launch=JSON.parse(fs.readFileSync(path.join(process.env.ROUND10_NATIVE_TEST_STATE,'launch.json'),'utf8')),launcher=launch.launcher;
 assert.ok(self&&launcher,'retain outer harness and launcher birth identities');
 const own=[...launch.own,...family(before,[self]).filter(p=>p.pid!==process.pid)];
 save('launch.json',{...launch,self,own});save('audit-birth.json',{self,launcher,own});
 const child=await ownership.spawnOwnedWorker(process.execPath,[childFile],{cwd:ROOT,env:process.env,stdio:['ignore','pipe','pipe'],windowsHide:true});
 child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);const closed=once(child,'close');ownership.activateOwnedWorker(child);
 const initial=child.ownership.current().nativeJob,known=family(snapshot(gen),[initial.root,initial.observer]);
 const [code,signal]=await closed;await child.ownership.ended;
 const tree=child.ownership.current(),after=snapshot(gen);
 const identities=[...new Map([...known,...tree.members,tree.nativeJob.observer,launcher].map(p=>[key(p),p])).values()];
 const proof={mode,code,signal,self,launcher,own,tree,identities,independentlyAbsent:absent(identities,after)};save('outside-proof.json',proof);
 assert.equal(tree.status,'clean',JSON.stringify(tree));assert.equal(proof.independentlyAbsent.length,identities.length,'outside whole fresh family including launcher');assert.equal(signal,null);
 console.log('OUTSIDE_FIXTURE_FAMILY '+JSON.stringify(proof));
 assert.equal(code,mode==='red'?1:0,'causal fixture-safety result');
 console.log(mode==='red'?'EXPECTED_FIXTURE_SAFETY_RED; all fresh programs naturally completed':'FIXTURE_SAFETY_GREEN; all fresh programs naturally completed');
 }finally{await guard.finish();}
}
function ownedState(){
 const env=environment('.test'),base=physical(path.join(ROOT,'.test','fixture-safety-'+crypto.randomUUID()));fs.mkdirSync(base);physical(base);
 for(const name of ['temp','agent','runs','cache','config'])fs.mkdirSync(physical(path.join(base,name)));
 return {base,env:{...env,TEMP:path.join(base,'temp'),TMP:path.join(base,'temp'),HOME:base,USERPROFILE:base,APPDATA:base,LOCALAPPDATA:base,XDG_CACHE_HOME:path.join(base,'cache'),XDG_CONFIG_HOME:path.join(base,'config'),DOTNET_CLI_HOME:base,NUGET_PACKAGES:base,PI_CODING_AGENT_DIR:path.join(base,'agent'),PI_ORCHESTRATOR_RUNS_ROOT:path.join(base,'runs'),ROUND10_NATIVE_TEST_STATE:base}};
}
async function launch(mode){
 const {base,env}=ownedState();for(const k of Object.keys(process.env))delete process.env[k];Object.assign(process.env,env);
 const {gen}=await runtime(),before=snapshot(gen),launcher=before.find(p=>p.pid===process.pid);assert.ok(launcher);
 const own=family(before,[launcher]).filter(p=>p.pid!==process.pid);save('launch.json',{base,mode,launcher,own});
 const log=fs.openSync(physical(path.join(base,'lifecycle.log')),'wx');
 const child=cp.spawn(process.execPath,[__filename,'--audit',mode],{cwd:ROOT,env,detached:true,stdio:['ignore',log,log],windowsHide:true});child.on('error',error=>console.error(error.stack));child.unref();fs.closeSync(log);
 console.log('FIXTURE_SAFETY_STATE '+base+' auditPid='+child.pid);
}
async function check(base){
 base=physical(path.resolve(base));assert.equal(path.dirname(base),path.join(ROOT,'.test'));assert.ok(path.basename(base).startsWith('fixture-safety-'));
 const launch=JSON.parse(fs.readFileSync(path.join(base,'launch.json'),'utf8')),proofFile=path.join(base,'outside-proof.json'),proof=fs.existsSync(proofFile)?JSON.parse(fs.readFileSync(proofFile,'utf8')):{identities:[],incomplete:true};
 // No ambient settings/cache/login for even the independent observer.
 const env=environment('.test');for(const k of Object.keys(process.env))delete process.env[k];Object.assign(process.env,env,{ROUND10_NATIVE_TEST_STATE:base,TEMP:path.join(base,'temp'),TMP:path.join(base,'temp')});
 const {gen}=await runtime(),rows=snapshot(gen),identities=[launch.self,launch.launcher,...launch.own,...proof.identities];
 const unique=[...new Map(identities.filter(Boolean).map(p=>[key(p),p])).values()],gone=absent(unique,rows);
 const report={mode:launch.mode,incomplete:!!proof.incomplete||!launch.self,identities:unique,independentlyAbsent:gone,outerHarness:launch.self,outerHarnessEnded:!!launch.self&&gone.some(p=>key(p)===key(launch.self))};save('external-proof.json',report);
 assert.equal(gone.length,unique.length,'outer audit, launcher, observers, consoles, roots and descendants naturally absent');
 console.log((report.incomplete?'INCOMPLETE_ATTEMPT_OS_ABSENCE ':'EXTERNAL_NATURAL_CLOSURE ')+JSON.stringify(report));
}
return {runCases,requestRelease,audit,check,launch,save};
}
module.exports={absent,runCases:(...args)=>lifecycle().runCases(...args),requestRelease:(...args)=>lifecycle().requestRelease(...args)};
if(require.main===module){const {audit,check,launch,save}=lifecycle();const [flag,arg]=process.argv.slice(2);(flag==='--audit'?audit(arg):flag==='--check'?check(arg):launch(flag==='--red'?'red':'green')).catch(error=>{console.error(error.stack);if(flag==='--audit')save('audit-error.json',{error:error.stack});process.exitCode=1;});}
