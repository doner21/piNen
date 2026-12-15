'use strict';
// Isolated process: candidate SDK modules are loaded in memory; the clock and
// extension registration surface are captured, but the session, host owner,
// restricted filesystem, scheduler runtime and terminal observer are real.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=fs.promises,os=require('node:os'),p=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const {registerHooks}=require('node:module'),{pathToFileURL,fileURLToPath}=require('node:url'),{createHash}=require('node:crypto');
const S=require('../agent-scheduler/store-owner.cjs'), {bindTerminalCheckin}=require('../../window/terminal-checkin.cjs');
const sdkRoot=process.env.PI_WINDOW_SDK_ROOT || p.resolve(__dirname,'../../runtime/node_modules/@earendil-works/pi-coding-agent');
const url=name=>pathToFileURL(p.join(sdkRoot,'dist/core',name)).href;
async function load(){const {withTerminalHost,withTerminalRun}=await import('../../pi-overlay/terminal-outcome.mjs');
 const hook=registerHooks({load(spec,context,next){const fn=spec===url('host-work.js')?withTerminalHost:spec===url('agent-session.js')?withTerminalRun:null;return fn?{format:'module',source:fn(fs.readFileSync(fileURLToPath(spec),'utf8')),shortCircuit:true}:next(spec,context);}});
 try{return [await import(pathToFileURL(p.join(sdkRoot,'dist/index.js')).href),await import(url('host-work.js'))];}finally{hook.deregister();}}
for(const scenario of ['available','unavailable','unavailable-dispose','scheduled-active','scheduled-paused','scheduled-stopped','scheduled-success-receipt','scheduled-success-native','scheduled-success-uncovered','scheduled-success-wrong-entry','scheduled-success-exhausted','scheduled-success-changed-route','scheduled-success-auto-exhausted','scheduled-success-auto-no-receipt'])test(`offline SDK terminal event, restricted scheduler ${scenario}`,async()=>{
 const unavailable=scenario.startsWith('unavailable'),scheduled=scenario.startsWith('scheduled-'),success=scenario.startsWith('scheduled-success-');
 const [sdk,host]=await load(),root=fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(),'offline-terminal-')));let session,owner,unbind,expectQuarantine=false,disposed=false;
 try{const launch=await S.createFreshSchedulerLaunch(root),dir=S.createFreshSchedulerNamespace(launch.capability),req=p.join(launch.directory,'request.json');
 fs.writeFileSync(req,JSON.stringify({folder:root,launchDir:launch.directory,agentDir:dir,nonce:'fixture'}));S.sealSchedulerLaunch(launch.capability,req,__filename);owner=S.claimSchedulerHost(req);
 const adapter=S.createSchedulerHostAdapter(owner),entry=fs.realpathSync(require.resolve('../agent-scheduler/index.ts')),stat=fs.statSync(entry,{bigint:true}),src=fs.readFileSync(entry,'utf8'),sha256=createHash('sha256').update(src).digest('hex'),pin={entry,sha256};
 const grant=adapter.beforeLoad({entry,kind:'file',sha256,physical:{dev:String(stat.dev),ino:String(stat.ino)},dependencies:JSON.stringify({mode:'source',loader:pin,jiti:pin,aliases:[]})},{});
 const manager=sdk.SessionManager.create(root,p.join(root,'sessions'));manager.appendMessage({role:'user',content:[{type:'text',text:'fixture task'}],timestamp:Date.now()});
 const offline=await require('./fixture-terminal-sdk.cjs')(sdkRoot,manager,root,{terminalError:!success});session=offline.session;
 const runner=session.extensionRunner,view=runner.createContext().sessionManager,ctx={sessionManager:view,cwd:root,mode:'tui',hasUI:true,model:session.model,thinkingLevel:session.thinkingLevel,isIdle:()=>session.isIdle,hasPendingMessages:()=>false};
 const timers=new Map(),fallback=[],logs=[],notices=[],handlers={},store=p.join(dir,'scheduler.json');let tool,deny=false,writes=0,submits=0,reads=0;const cleared=[];
 const io={...fsp,async readFile(file,...args){if(deny && file===store)throw Object.assign(Error('fixture storage unavailable'),{code:'EIO'});return fsp.readFile(file,...args);},async rename(...args){if(args[1]===store)writes++;return fsp.rename(...args);}};
 const env=vm.createContext({exports:{},__filename:entry,process,console,require(name){if(name==='node:fs')return {...fs,promises:io};if(name==='typebox')return {Type:new Proxy({},{get:()=>()=>({})})};if(name==='@earendil-works/pi-ai')return {StringEnum:()=>({})};if(name==='@earendil-works/pi-coding-agent')return {getAgentDir:()=>dir};return require(name);},setTimeout(fn,ms){const h={};timers.set(h,{fn,ms});return h;},clearTimeout(h){timers.delete(h);}});
 vm.runInContext(ts.transpileModule(src+'\nglobalThis.register=registerAgentScheduler;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,env);
 env.register({on(n,fn){handlers[n]=fn;},registerTool(t){tool=t;},registerCommand(){},events:{on(){},emit(){}},appendEntry(){}},{},dir,grant);
 S.attachSchedulerRuntime(owner,{session});adapter.bindGeneration(grant,{id:session.sessionId,file:session.sessionFile,manager,extensionManager:view,runner,session});
 fs.writeFileSync(store,JSON.stringify({version:1,nextSeq:1,schedules:{}}));await handlers.session_start({reason:'startup'},ctx);
 const exec=params=>tool.execute('fixture',params,undefined,undefined,ctx);
 const later=await exec({action:'schedule',message:'preserved',delayMinutes:9,targetSessionFile:'current'});await handlers.context({},ctx);await exec({action:'work',workState:'active',nextTask:'fixture',worker:'none',mutation:'clear'});
 unbind=bindTerminalCheckin({session,owner,currentSession:()=>session,register:host.registerTerminalObserver,native:{submitTerminalCheck(...a){submits++;return S.submitTerminalCheck(...a);},readTerminalCoverage(...a){reads++;return S.readTerminalCoverage(...a);}},record:r=>logs.push(r),notifyUnavailable:r=>notices.push(r),setTimer:(cb)=>{fallback.push(cb);return cb;},clearTimer(h){cleared.push(h);}});
 // Keep direct native contract tests independent of the automatic caller.
 if(success && scenario!=='scheduled-success-uncovered' && !scenario.includes('-auto-'))unbind();
 let prompt='Offline terminal validation.';
 if(scheduled){
  // Historical ordinary delivery in this disposable store, not a live claim or a new grant.
  const data=JSON.parse(fs.readFileSync(store,'utf8')), prior={...data.schedules[later.details.id],id:'sched-origin-abcdef',message:'Check progress on fixture only.',status:'delivered',claimToken:'fixture-prior',triggeredAt:Date.now()-2000,dueAt:Date.now()-2000,deliveredAt:Date.now()-1900};
  if(scenario==='scheduled-success-auto-exhausted')Object.values(data.recovery.works)[0].consumed=1;
  if(success && scenario!=='scheduled-success-auto-no-receipt'){
   prior.status='delivering';delete prior.deliveredAt;
   // Exercise the normal confirmation boundary against the SDK's actual user entry.
   runner.extensions.push({path:'fixture-scheduler-settle',handlers:new Map([['agent_settled',[()=>handlers.agent_settled({},ctx)]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  }
  data.schedules[prior.id]=prior;fs.writeFileSync(store,JSON.stringify(data));prompt=env.exports.buildWakeEnvelope(prior,prior.triggeredAt);
  if(['scheduled-paused','scheduled-stopped'].includes(scenario))await exec({action:'work',workState:scenario.split('-')[1]});
 }
 const before=fs.readFileSync(store,'utf8');writes=0;deny=unavailable;await session.sendUserMessage(prompt);
 assert.equal(offline.calls(),1);assert.equal(manager.getBranch().findLast(e=>e.message?.role==='assistant')?.message.stopReason,success?'stop':'error');
 if(success){
  const saved=JSON.parse(fs.readFileSync(store,'utf8')).schedules['sched-origin-abcdef'];
  const reopened=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root);
  const matches=reopened.getBranch().filter(e=>e.message?.role==='user' && e.message.content?.[0]?.text===prompt);
  assert.equal(matches.length,1);assert.equal(saved.status,'delivered');
  if(scenario==='scheduled-success-auto-no-receipt')assert.equal(saved.deliveryEntryId,undefined);
  else assert.equal(saved.deliveryEntryId,matches[0].id,'durable receipt names the exact persisted user entry');
  if(scenario.includes('-auto-')){
   assert.equal(submits,1);assert.equal(logs.length+notices.length+fallback.length,0);
   const after=JSON.parse(fs.readFileSync(store,'utf8'));assert.ok(!Object.values(after.schedules).some(r=>r.kind==='settle-inspection-v1'));
   assert.equal(after.schedules[later.details.id].status,'pending');return;
  }
  if(scenario==='scheduled-success-receipt')return;
  if(scenario==='scheduled-success-native'){
   const run='fixture-native-positive';assert.equal(await S.submitTerminalCheck(owner,session,{run,reason:'uncovered-work'}),'accepted');
   const receipt=await S.readTerminalCoverage(owner,session,run);assert.equal(receipt?.status,'verified');
   const schedules=JSON.parse(fs.readFileSync(store,'utf8')).schedules;assert.equal(schedules[receipt.id].kind,'settle-inspection-v1');assert.equal(schedules[later.details.id].status,'pending');return;
  }
  if(['scheduled-success-wrong-entry','scheduled-success-exhausted','scheduled-success-changed-route'].includes(scenario)){
   const data=JSON.parse(fs.readFileSync(store,'utf8')),work=Object.values(data.recovery.works)[0];
   if(scenario==='scheduled-success-wrong-entry')data.schedules[saved.id].deliveryEntryId='other-entry';
   if(scenario==='scheduled-success-exhausted')work.consumed=1;
   if(scenario==='scheduled-success-changed-route')work.route='retired-route';
   const bytes=JSON.stringify(data);fs.writeFileSync(store,bytes);writes=0;
   assert.equal(await S.submitTerminalCheck(owner,session,{run:'fixture-check',reason:'uncovered-work'}),'ineligible');
   assert.equal(writes,0);assert.equal(fs.readFileSync(store,'utf8'),bytes);return;
  }
 }
 if(['scheduled-paused','scheduled-stopped'].includes(scenario)){
  const after=JSON.parse(fs.readFileSync(store,'utf8')),old=JSON.parse(before);assert.deepEqual(after.schedules,old.schedules);assert.deepEqual(after.recovery.works,old.recovery.works);assert.equal(fallback.length+logs.length+notices.length,0);return;
 }
 assert.equal(submits,1,'one decision for eligible uncovered work');assert.equal(logs.length,1);assert.equal(logs[0].reason,success?'uncovered-work':'provider-error');
 const pending=Object.values(JSON.parse(fs.readFileSync(store,'utf8')).schedules).filter(r=>r.status==='pending');assert.ok(pending.some(r=>r.id===later.details.id));
 if(!unavailable){assert.equal(logs[0].status,'durable');const incident=pending.filter(r=>r.kind==='settle-inspection-v1');assert.equal(incident.length,1);const r=incident[0];assert.equal(r.targetSessionFile,session.sessionFile);assert.equal(r.incident.branchEntry,manager.getLeafId());assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1);assert.equal(fallback.length,0);}
 else if(scenario==='unavailable-dispose'){
  expectQuarantine=true;assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);const beforeReads=reads;
  session.dispose();disposed=true;
  assert.deepEqual(cleared,[fallback[0]],'session disposal clears the exact pending fallback');
  await fallback[0]();assert.equal(reads,beforeReads);assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,0);assert.equal(fs.readFileSync(store,'utf8'),before);
 }
 else{assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);await fallback[0]();await fallback[0]();assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,1);assert.equal(fs.readFileSync(store,'utf8'),before);expectQuarantine=true;}
 }finally{unbind?.();if(!disposed)session?.dispose();try{if(owner){if(expectQuarantine) await assert.rejects(S.closeSchedulerHost(owner),e=>e instanceof AggregateError && e.message==='Scheduler owner cleanup unavailable' && e.errors.length===1 && e.errors[0].message==='Scheduler storage unavailable; automatic recovery disabled.');else await S.closeSchedulerHost(owner);}}finally{fs.rmSync(root,{recursive:true,force:true});}}
});
