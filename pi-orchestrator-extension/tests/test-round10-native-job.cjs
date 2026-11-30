'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto'),cp=require('node:child_process');
const ROOT=path.resolve(__dirname,'..'),FIXTURE=path.join(__dirname,'fixtures/round10-native-job-child.cjs');
const {physical}=require('../tools/build-windows-job-observer.cjs');
async function ipc({attempt=crypto.randomUUID()}={}){
 const pipe='\\\\.\\pipe\\round10-fixture-'+attempt+'-'+crypto.randomUUID();
 const peers=new Map(),waiting=new Map(),sockets=new Set(),hooks=[];let finishing=false,readinessError;
 let released;const releaseNotice=new Promise(resolve=>released=resolve);
 const rejectWaiting=error=>{for(const list of waiting.values())for(const waiter of list)waiter.reject(error);waiting.clear();};
 const server=net.createServer(s=>{
  sockets.add(s);s.on('error',()=>{});s.on('close',()=>sockets.delete(s));let text='';
  // Do not require a ready record before finishing a late connection.
  if(finishing)s.end('finish\n');
  s.on('data',chunk=>{text+=chunk;let n;while((n=text.indexOf('\n'))>=0){
   let record;try{record=JSON.parse(text.slice(0,n));}catch{readinessError=Error('fixture protocol error');rejectWaiting(readinessError);s.end('finish\n');text=text.slice(n+1);continue;}text=text.slice(n+1);
   if(record.attempt!==undefined&&record.attempt!==attempt){s.end('finish\n');continue;}
   const peer={...record,socket:s};peers.set(record.role,peer);
   if(record.role==='readiness-error'||record.role==='fixture-error'){readinessError=Error(record.message);rejectWaiting(readinessError);}
   for(const waiter of waiting.get(record.role)??[])waiter.resolve(peer);waiting.delete(record.role);
  }});
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
 return {pipe,attempt,peers,releaseNotice,get released(){return finishing;},onRelease(fn){if(finishing)fn();else hooks.push(fn);},
  ready(role){if(peers.has(role))return Promise.resolve(peers.get(role));if(readinessError)return Promise.reject(readinessError);if(finishing)return Promise.reject(Error('fixture released before '+role));return new Promise((resolve,reject)=>{const list=waiting.get(role)??[];list.push({resolve,reject});waiting.set(role,list);});},
  release(){if(finishing)return;finishing=true;released();for(const s of sockets)if(!s.writableEnded)s.end('finish\n');for(const fn of hooks)fn();rejectWaiting(Error('fixture released'));},
  async finish(){this.release();if(server.listening)await new Promise(resolve=>server.close(resolve));}
 };
}
// Same independent, attempt-bound purpose-test release as the READ-ONLY
// lifecycle proof. Publish it BEFORE birth, usable without readiness/result/EOF.
async function fixtureOwner(channel,label,{releaseAt}={}){
 const token=crypto.randomUUID(),pipe='\\\\.\\pipe\\round10-owner-release-'+crypto.randomUUID();let beforeRelease,releaseError;
 const server=net.createServer(s=>{let text='';s.on('error',()=>{});s.on('data',chunk=>{text+=chunk;if(!text.includes('\n'))return;let command;try{command=JSON.parse(text);}catch{s.end('refused\n');return;}if(command.attempt!==channel.attempt||command.token!==token){s.end('refused\n');return;}try{const check=beforeRelease;beforeRelease=undefined;check?.();}catch(error){releaseError=error;}finally{channel.release();s.end('released\n');}});});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
 const address={pipe,attempt:channel.attempt,token};
 const file=physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,label+'-'+channel.attempt+'-birth-plan.json'));
 fs.writeFileSync(file,JSON.stringify({label,attempt:channel.attempt,release:address}));
 // Arm the finite-fault controller BEFORE worker birth. Entering a selected
 // window (not completing its disputed promise) delivers its release command.
 // The release notice also unwinds a deliberately omitted notification. This
 // models only the named finite fixture faults, not arbitrary native hangs.
 let enter,stop;const entered=new Promise(resolve=>enter=resolve),stopped=new Promise(resolve=>stop=resolve);
 const request=async()=>{await require('./test-round10-fixture-cleanup.cjs').requestRelease(address);if(releaseError){const error=releaseError;releaseError=undefined;throw error;}};
 const driver=Promise.race([entered,stopped]).then(async active=>{if(active)await request();});
 let triggered=false;
 const owner={address,driver,get triggered(){return triggered;},beforeRelease(fn){beforeRelease=fn;},
  enter(window){if(window===releaseAt){triggered=true;enter(true);}},
  async wait(window,pending,{enterWindow=true}={}){
   // Attach both continuations before waking the independent controller.
   const observed=Promise.race([pending,channel.releaseNotice.then(()=>{throw Error('fixture boundary released: '+window);})]);
   if(enterWindow)owner.enter(window);
   return observed;
  },release:request,async finish(){stop(false);await driver;if(server.listening)await new Promise(resolve=>server.close(resolve));}};
 return owner;
}
// This is the actual pending-result boundary used by the owned-launch test.
// Release cooperatively before awaiting the contested result/EOF boundary.
async function settleFixture(channel,pending,release=()=>channel.release()){await release();const result=await pending;return result;}
async function usingFixture(channel,body,settle=async()=>{}){
 try{return await body();}finally{channel.release();try{await settle();}finally{await channel.finish();}}
}
function once(emitter,event){return new Promise(resolve=>emitter.once(event,(...args)=>resolve(args)));}
async function acquisition(kind,{releaseAt,omit}={}){
 const channel=await ipc(),owner=await fixtureOwner(channel,'acquisition-'+kind,{releaseAt}),gate='round10-acquire-'+crypto.randomUUID(),gateSockets=new Set();
 let child,closed,outsider,outsiderClosed,failure,server,releaseGate=false,gateSocket,resolveBoundary;
 const boundary=new Promise(resolve=>resolveBoundary=resolve);
 channel.onRelease(()=>{releaseGate=true;for(const s of gateSockets)if(!s.writableEnded)s.end('\n');});
 try{
  const {ownership,gen,sub}=await require('../tools/test-windows-job-observer.cjs').runtime();
  const dir=physical(path.join(process.env.TEMP,'acquisition-'+kind+'-'+crypto.randomUUID()));fs.mkdirSync(dir);
  const file=path.join(dir,'phase-0-worker.result.json');
  server=net.createServer(s=>{gateSockets.add(s);s.on('close',()=>gateSockets.delete(s));s.on('error',()=>{});let text='';s.on('data',async chunk=>{text+=chunk;if(text.includes('\n')){const pid=Number(text.trim());if(releaseGate){s.end('\n');return;}let member;try{member=await owner.wait('member-readiness',channel.ready('member'));}catch{if(!s.writableEnded)s.end('\n');return;}if(releaseGate){if(!s.writableEnded)s.end('\n');return;}if(pid!==member.pid){s.end('skip\n');return;}gateSocket=s;owner.enter('acquisition-boundary');if(omit!=='acquisition-boundary')resolveBoundary(pid);}});if(releaseGate)s.end('\n');});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen('\\\\.\\pipe\\'+gate,resolve);});
  const recorder=new sub.SubagentPhaseResultRecorder(file,'worker','acquisition fixture',Date.now());
  child=await ownership.spawnOwnedWorker(process.execPath,[FIXTURE],{cwd:dir,env:{...process.env,ROUND10_NATIVE_PIPE:channel.pipe,ROUND10_FIXTURE_ATTEMPT:channel.attempt,ROUND10_ACQUISITION_PIPE:gate,ROUND10_FIXTURE_MODE:omit==='worker-readiness'?'missing-readiness':omit==='member-readiness'?'missing-member':undefined},stdio:['pipe','pipe','pipe'],windowsHide:true},recorder,undefined,true);
  closed=once(child,'close');const rootOutput=[];child.stdout.on('data',chunk=>rootOutput.push(chunk));child.stderr.resume();child.stdin.end('fixture');recorder.heartbeat(0,child.pid);ownership.activateOwnedWorker(child);
  const root=await owner.wait('worker-readiness',channel.ready('worker'));
  outsider=cp.spawn(process.execPath,[FIXTURE,'--outsider'],{cwd:dir,env:{...process.env,ROUND10_NATIVE_PIPE:channel.pipe,ROUND10_FIXTURE_ATTEMPT:channel.attempt},stdio:'ignore',windowsHide:true});outsiderClosed=once(outsider,'close');const unrelated=await channel.ready('outsider');
  root.socket.write('member\n');const enumerated=await owner.wait('acquisition-boundary',boundary,{enterWindow:false}),member=await owner.wait('member-readiness',channel.ready('member'));assert.equal(enumerated,member.pid,'gate is the actual enumerated owned generation');
  if(kind!=='denied'){member.socket.end('finish\n');await channel.ready('member-closed');}
  gateSocket.end(kind==='replacement'?String(unrelated.pid)+'\n':kind==='denied'?'denied\n':'\n');
  // Resume the ACTUAL Members/OpenProcess path, not a test tracker injection.
  if(kind==='denied'){if(!child.ownership.current().unknown.length)await new Promise(resolve=>child.ownership.onChange(()=>{if(child.ownership.current().unknown.length)resolve();}));member.socket.end('finish\n');await channel.ready('member-closed');}
  root.socket.end('finish\n');await closed;await child.ownership.ended;
  const bytes=Buffer.concat(rootOutput).toString();for(const line of bytes.split('\n').filter(Boolean))recorder.observeEvent(JSON.parse(line));
  recorder.processClosed(child.pid);recorder.complete({agentName:'worker',task:'acquisition fixture',text:'pong',stderr:'',exitCode:0,durationMs:0,events:3,toolCalls:{total:0,mutating:0,byTool:{}}});
  const publication=JSON.parse(fs.readFileSync(file,'utf8')),tree=publication.processTree,assessment=gen.readRunProcessTrees(dir,undefined,{preDispatch:true});
  assert.equal(publication.status,'complete','real recorder consumes final unterminated protocol line');
  assert.ok(!tree.members.some(m=>m.pid===unrelated.pid),'an opened unrelated replacement generation is NEVER attributed');
  assert.equal(assessment.status,kind==='denied'?'unknown':'clean',kind==='denied'?'inaccessible identity remains fail closed':'proven natural disappearance does not poison accounting');
  if(kind==='denied')assert.ok(tree.unknown.length,'real identity failures are sticky');
  // Additional fail-closed checks use copies of this real terminal inventory;
  // never edit the actual recorder history or substitute them for causal proof.
  for(const field of ['attemptId','launchId','phaseId','root','observer','membersSha256']){
   const invalid=structuredClone(tree);delete invalid.nativeJob[field];
   assert.equal(gen.assessResultProcessTrees([{processTree:invalid}])[0].status,'unknown','missing native binding '+field+' remains uncertain');
  }
  console.log('PASS acquisition '+kind+' '+JSON.stringify({status:assessment.status,unknown:tree.unknown,total:tree.nativeJob.total,members:tree.members}));
 }catch(error){if(releaseAt&&owner.triggered&&/fixture.*released/.test(error.message))console.log('PASS finite acquisition boundary '+releaseAt);else failure=error;}finally{
  // Also release a gate/peer arriving after an assertion failed. No owner or
  // watchdog is needed, including on RED or before fixture readiness.
  await owner.release();channel.release();
  if(closed)await closed;if(child)await child.ownership.ended;if(outsiderClosed)await outsiderClosed;
  await channel.finish();await owner.finish();if(server?.listening)await new Promise(resolve=>server.close(resolve));
  console.log('NATURAL_ACQUISITION_CLOSURE '+kind+' '+JSON.stringify(child?.ownership.current().nativeJob));
 }
 if(failure)throw failure;
}
async function run(){
 require('./fixtures/round8-models.cjs')(process.env.PI_CODING_AGENT_DIR);
 const failures=[];for(const kind of ['disappearance','replacement','denied']){try{await acquisition(kind);}catch(error){failures.push('acquisition-'+kind);console.error('CAUSAL_FAIL '+kind+' '+error.name+' '+error.message);}}
 try{await require('./test-round10-owned-launch.cjs').run();}catch(error){failures.push('production');console.error('PRODUCTION_FAIL '+error.name+' '+error.message);}
 console.log('NATIVE_INNER_RESULT '+JSON.stringify({failures}));assert.equal(failures.length,0,'causal native and production cases');
}
module.exports={run,ipc,once,acquisition,settleFixture,usingFixture,fixtureOwner};
