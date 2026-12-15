'use strict';
// Isolated process with the installed piNen SDK; the scheduler clock and
// extension registration surface are captured, but the session, host owner,
// restricted filesystem, scheduler runtime and terminal observer are real.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=fs.promises,os=require('node:os'),p=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto');
const {createWindowSettingsManager,guardWindowRetry}=require('../../window/retry-settings.cjs');
const S=require('../agent-scheduler/store-owner.cjs'), {bindTerminalCheckin}=require('../../window/terminal-checkin.cjs');
const sdkRoot=process.env.PI_WINDOW_SDK_ROOT || p.resolve(__dirname,'../../runtime/node_modules/@earendil-works/pi-coding-agent');
const url=name=>pathToFileURL(p.join(sdkRoot,'dist/core',name)).href;
async function load(){
 const host=await import(url('host-work.js'));
 if(typeof host.registerTerminalObserver==='function')return [await import(pathToFileURL(p.join(sdkRoot,'dist/index.js')).href),host];
 throw Error('Use the installed piNen SDK with the terminal overlay applied');
}
for(const scenario of ['available','provider-sse-before-settle','provider-sse-watchdog','provider-sse-twice','provider-sse-switch-route','provider-sse-after-refresh','provider-sse-exhausted','provider-sse-old-route','late-settle-failure','retry-success','retry-abort','refresh-refused','refresh-refused-watchdog','unavailable','unavailable-dispose','unavailable-prequarantined','scheduled-active','scheduled-paused','scheduled-stopped','scheduled-success-last-wake','scheduled-success-last-wake-watchdog','scheduled-success-receipt','scheduled-success-native','scheduled-success-uncovered','scheduled-success-default-target','scheduled-success-wrong-entry','scheduled-success-exhausted','scheduled-success-changed-route','scheduled-success-auto-exhausted','scheduled-success-auto-no-receipt'])test(`offline SDK terminal event, restricted scheduler ${scenario}`,async()=>{
 const late=scenario==='late-settle-failure',sse=scenario.startsWith('provider-sse-'), retry=sse||scenario.startsWith('retry-');
 const switchRoute=scenario==='provider-sse-switch-route', afterRefresh=scenario==='provider-sse-after-refresh';
 const refresh=scenario.startsWith('refresh-refused'),watchdog=scenario.endsWith('-watchdog'),lastWake=scenario.startsWith('scheduled-success-last-wake'), twice=scenario==='provider-sse-twice'||switchRoute, runs=twice?2:1, incidents=runs+Number(afterRefresh), delays=[];
 const unavailable=scenario.startsWith('unavailable'),scheduled=scenario.startsWith('scheduled-'),success=scenario.startsWith('scheduled-success-');
 const [sdk,host]=await load(),root=fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(),'offline-terminal-')));let session,owner,unbind,expectQuarantine=false,disposed=false;
 const previousHome=process.env.PI_HOME;process.env.PI_HOME=root;
 const refreshId='new-1-refused', outcomeFile=p.join(root,'agent','agent-new-session-outcomes',`${refreshId}.json`), shared=p.join(root,'agent','agent-new-session-diagnostics.json');
 try{if(refresh){
  const {createJiti}=require(require.resolve('jiti',{paths:[sdkRoot]}));
  const {createReplacementObservation,writeDiagnostics}=await createJiti(__filename,{fsCache:false}).import('../agent-new-session/diagnostics.ts');
  const {onProgress}=createReplacementObservation(refreshId,true);
  for(const stage of ['host','guard','before-switch']) onProgress({stage,outcome:'pending'});
  onProgress({stage:'before-switch',outcome:'cancelled',veto:{extension:'fixture/veto',handler:2}});
  onProgress({stage:'host',outcome:'cancelled',failure:{code:'veto',committed:false}});
  await writeDiagnostics({requestId:'new-2-other',phase:'done',newSessionConfirmed:true,confirmedBy:'session_shutdown:new',confirmedAt:2},root,{resetForRequest:true});
  assert.equal(JSON.parse(fs.readFileSync(shared)).requestId,'new-2-other');
 }
 const launch=await S.createFreshSchedulerLaunch(root),dir=S.createFreshSchedulerNamespace(launch.capability),req=p.join(launch.directory,'request.json');
 fs.writeFileSync(req,JSON.stringify({folder:root,launchDir:launch.directory,agentDir:dir,nonce:'fixture'}));S.sealSchedulerLaunch(launch.capability,req,__filename);owner=S.claimSchedulerHost(req);
 const adapter=S.createSchedulerHostAdapter(owner),entry=fs.realpathSync(require.resolve('../agent-scheduler/index.ts')),stat=fs.statSync(entry,{bigint:true}),src=fs.readFileSync(entry,'utf8'),sha256=createHash('sha256').update(src).digest('hex'),pin={entry,sha256};
 const grant=adapter.beforeLoad({entry,kind:'file',sha256,physical:{dev:String(stat.dev),ino:String(stat.ino)},dependencies:JSON.stringify({mode:'source',loader:pin,jiti:pin,aliases:[]})},{});
 const manager=sdk.SessionManager.create(root,p.join(root,'sessions'));manager.appendMessage({role:'user',content:[{type:'text',text:'fixture task'}],timestamp:Date.now()});
 const offline=await require('./fixture-terminal-sdk.cjs')(sdkRoot,manager,root,{
  terminalFailures:scenario==='retry-success'?1:!success&&!late&&!refresh?Infinity:0,
  stopReason:scenario==='retry-abort'?'aborted':'error', errorMessage:retry?'Codex SSE response headers timed out after 30000ms':undefined,
  ...(retry?{settingsManager:createWindowSettingsManager(sdk.SettingsManager,{cacheWarming:'off',compaction:{keepRecentTokens:1000}})}:{})});session=offline.session;
 if(retry)guardWindowRetry(session);
 const runner=session.extensionRunner,view=runner.createContext().sessionManager,ctx={sessionManager:view,cwd:root,mode:'tui',hasUI:true,get model(){return session.model;},get thinkingLevel(){return session.thinkingLevel;},isIdle:()=>session.isIdle,hasPendingMessages:()=>false};
 const timers=new Map(),fallback=[],logs=[],notices=[],handlers={},store=p.join(dir,'scheduler.json');let tool,deny=false,writes=0,submits=0,reads=0;const cleared=[],captured=[];let clockShift=0;
 const io={...fsp,async readFile(file,...args){if(deny && file===store)throw Object.assign(Error('fixture storage unavailable'),{code:'EIO'});return fsp.readFile(file,...args);},async rename(...args){if(args[1]===store)writes++;return fsp.rename(...args);}};
 const env=vm.createContext({Date:class extends Date{static now(){return Date.now()+clockShift;}},exports:{},__filename:entry,process,console,require(name){if(name==='node:fs')return {...fs,promises:io};if(name==='typebox')return {Type:new Proxy({},{get:()=>()=>({})})};if(name==='@earendil-works/pi-ai')return {StringEnum:()=>({})};if(name==='@earendil-works/pi-coding-agent')return {getAgentDir:()=>dir};return require(name);},setTimeout(fn,ms){const h={};timers.set(h,{fn,ms});return h;},clearTimeout(h){timers.delete(h);}});
 vm.runInContext(ts.transpileModule(src+'\nglobalThis.register=registerAgentScheduler;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,env);
 env.register({sendUserMessage(text){captured.push(text);},on(n,fn){handlers[n]=fn;},registerTool(t){tool=t;},registerCommand(){},events:{on(){},emit(){}},appendEntry(){}},{},dir,grant);
 S.attachSchedulerRuntime(owner,{session});adapter.bindGeneration(grant,{id:session.sessionId,file:session.sessionFile,manager,extensionManager:view,runner,session});
 fs.writeFileSync(store,JSON.stringify({version:1,nextSeq:1,schedules:{}}));await handlers.session_start({reason:'startup'},ctx);
 const exec=params=>tool.execute('fixture',params,undefined,undefined,ctx);
 const later=await exec({action:'schedule',message:'preserved',delayMinutes:9,targetSessionFile:'current'});await handlers.context({},ctx);if(!late&&(!refresh||watchdog))await exec({action:'work',workState:'active',nextTask:'fixture',worker:'none',mutation:'clear'});
 unbind=bindTerminalCheckin({session,owner,currentSession:()=>session,register:host.registerTerminalObserver,native:{bindTerminalObserverOwner:S.bindTerminalObserverOwner,submitTerminalCheck(...a){submits++;return S.submitTerminalCheck(...a);},readTerminalCoverage(...a){reads++;return S.readTerminalCoverage(...a);}},record:r=>logs.push(r),notifyUnavailable:r=>notices.push(r),setTimer:(cb)=>{fallback.push(cb);return cb;},clearTimer(h){cleared.push(h);}});
 // Keep direct native contract tests independent of the automatic caller.
 if(success && !lastWake && !['scheduled-success-uncovered','scheduled-success-default-target'].includes(scenario) && !scenario.includes('-auto-'))unbind();
 const lateError=Error('fixture later settle handler');
 if(late||sse){
  const events=new Map(['context','message_end','agent_before_settle','agent_settled'].map(n=>[n,[e=>handlers[n](e,ctx)]]));
  if(late)events.get('agent_settled').push(()=>{if(!captured.length)throw lateError;});
  runner.extensions.push({path:'fixture-registered-boundaries',handlers:events,tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
 }
 if(twice||afterRefresh)runner.extensions.push({path:'fixture-route-and-input',handlers:new Map(['input','model_select'].map(n=>[n,[e=>handlers[n](e,ctx)]])),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
 let prompt='Offline terminal validation.';
 if(scheduled){
  // Historical ordinary delivery in this disposable store, not a live claim or a new grant.
  const data=JSON.parse(fs.readFileSync(store,'utf8')), prior={...data.schedules[later.details.id],id:'sched-origin-abcdef',message:'Check progress on fixture only.',status:'delivered',claimToken:'fixture-prior',triggeredAt:Date.now()-2000,dueAt:Date.now()-2000,deliveredAt:Date.now()-1900};
  if(lastWake){
   data.schedules[later.details.id].status='cancelled';
   runner.extensions.push({path:'fixture-before-settle',handlers:new Map(['context','message_end','agent_before_settle'].map(n=>[n,[e=>handlers[n](e,ctx)]])),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  }
  if(scenario==='scheduled-success-default-target')delete prior.targetSessionFile;
  if(scenario==='scheduled-success-auto-exhausted')Object.values(data.recovery.works)[0].consumed=1;
  if(success && scenario!=='scheduled-success-auto-no-receipt'){
   prior.status='delivering';delete prior.deliveredAt;
   // Exercise the normal confirmation boundary against the SDK's actual user entry.
   runner.extensions.push({path:'fixture-scheduler-settle',handlers:new Map([['agent_settled',[()=>handlers.agent_settled({},ctx)]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  }
  data.schedules[prior.id]=prior;fs.writeFileSync(store,JSON.stringify(data));prompt=env.exports.buildWakeEnvelope(prior,prior.triggeredAt);
  if(['scheduled-paused','scheduled-stopped'].includes(scenario))await exec({action:'work',workState:scenario.split('-')[1]});
 }
 if(sse){const d=JSON.parse(fs.readFileSync(store,'utf8')),w=Object.values(d.recovery.works)[0];if(scenario.endsWith('exhausted'))w.consumed=1;if(scenario.endsWith('old-route'))w.route='prior-route';fs.writeFileSync(store,JSON.stringify(d));}
 const watchdogId='sched-watchdog-abcdef';
 if(watchdog){
  const data=JSON.parse(fs.readFileSync(store,'utf8')),w=Object.values(data.recovery.works)[0];
  w.watchdog={version:1,enabled:true,suppressed:false,controlRevision:1,epoch:0,slots:[]};
  data.schedules[watchdogId]={...data.schedules[later.details.id],id:watchdogId,kind:'watchdog-v1',status:'pending',message:'',dueAt:Date.now()+120000,
   watchdogOwner:{sessionKey:w.sessionKey,sessionId:w.sessionId,workId:w.workId}};
  fs.writeFileSync(store,JSON.stringify(data));
 }
 const before=fs.readFileSync(store,'utf8');writes=0;deny=unavailable;
 if(scenario==='unavailable-prequarantined'){
  // A real restricted read failed BEFORE this run; leave quarantine in place.
  assert.equal(await S.readTerminalCoverage(owner,session,'prior-read'),undefined);
  expectQuarantine=true;
  assert.equal(await S.submitTerminalCheck(owner,{}, {run:'foreign',reason:'provider-error'}),'ineligible');
 }
 const realTimer=global.setTimeout;
 if(retry)global.setTimeout=(fn,ms,...args)=>{if([2000,4000,8000].includes(ms)){delays.push(ms);return realTimer(fn,0,...args);}return realTimer(fn,ms,...args);};
 try {
  if(refresh||afterRefresh) await Promise.all([unbind.notify({run:refreshId,reason:'refresh-error'}),unbind.notify({run:refreshId,reason:'refresh-error'})]);
  else if(late)await assert.rejects(session.sendUserMessage(prompt),e=>e===lateError);
  else await session.sendUserMessage(prompt);
  if(twice||afterRefresh){
   const snap=JSON.parse(fs.readFileSync(store,'utf8'));
   const first=Object.values(snap.schedules).find(r=>r.status==='pending'&&r.kind==='settle-inspection-v1');
   assert.equal(first.incident.branchEntry,manager.getLeafId());
   assert.equal(!!first.incident.refresh,afterRefresh);
   if(switchRoute) await session.setModel({...session.model,id:'offline-switched'});
   await session.sendUserMessage(afterRefresh?'Exhaust retries after a refused refresh.':'Second offline timeout.');
   const after=JSON.parse(fs.readFileSync(store,'utf8'));
   assert.equal(after.schedules[first.id].status,'cancelled');
   assert.equal(await S.readTerminalCoverage(owner,session,first.incident.run),undefined);
   assert.deepEqual(after.recovery.works,snap.recovery.works,'replacing status coverage does not mutate work authority or budget');
   if(switchRoute) assert.match(Object.values(after.schedules).find(r=>r.status==='pending'&&r.incident).incident.statusRoute,/offline-switched/);
   assert.deepEqual(logs.map(r=>r.status),['durable','durable']);
   assert.equal(fallback.length+notices.length,0);
  }
 } finally {global.setTimeout=realTimer;}
 if(sse)assert.deepEqual(delays,Array.from({length:runs},()=>[2000,4000,8000]).flat());
 if(scenario.startsWith('retry-')){
  assert.deepEqual(delays,scenario==='retry-success'?[2000]:[]);
  assert.equal(offline.calls(),scenario==='retry-success'?2:1);
  assert.equal(submits+logs.length+fallback.length+notices.length,0);return;
 }
 if(sse){const current=Object.values(JSON.parse(fs.readFileSync(store,'utf8')).recovery.works)[0],prior=Object.values(JSON.parse(before).recovery.works)[0];assert.equal(current.consumed,prior.consumed);assert.equal(current.route,prior.route);}
 if(late){const work=Object.values(JSON.parse(fs.readFileSync(store,'utf8')).recovery.works)[0];assert.equal(work.state,'done','a status notice cannot revive completed work');}
 assert.equal(offline.calls(),refresh?0:sse?4*runs:1);
 if(!refresh)assert.equal(manager.getBranch().findLast(e=>e.message?.role==='assistant')?.message.stopReason,success||late?'stop':'error');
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
 assert.equal(submits,incidents,'one decision per incident for eligible uncovered work');assert.equal(logs.length,incidents);assert.equal(logs[0].reason,refresh||afterRefresh?'refresh-error':late?'settle-error':success?'uncovered-work':'provider-error');
 const pending=Object.values(JSON.parse(fs.readFileSync(store,'utf8')).schedules).filter(r=>r.status==='pending');if(lastWake){
  const wakes=pending.filter(r=>r.kind!=='watchdog-v1');assert.equal(wakes.length,1);assert.equal(wakes[0].kind,'settle-inspection-v1');assert.ok(wakes[0].dueAt-Date.now()>240000);
 }
 else assert.ok(pending.some(r=>r.id===later.details.id));
 if(!unavailable){assert.equal(logs[0].status,'durable');const incident=pending.filter(r=>r.kind==='settle-inspection-v1');assert.equal(incident.length,1);const r=incident[0];assert.equal(r.targetSessionFile,session.sessionFile);assert.equal(r.incident.branchEntry,manager.getLeafId());assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1);assert.equal(fallback.length,0);
  if(sse||late||refresh||scenario==='scheduled-success-default-target'||lastWake){
   const work=JSON.parse(fs.readFileSync(store,'utf8')).recovery?.works;
   if(watchdog){
    const [handle,head]=[...timers].find(([,timer])=>timer.ms>5000);
    assert.ok(head.ms>60000 && head.ms<=120000,`watchdog owns the earliest timer, got ${head.ms} ms`);
    const prior=JSON.parse(before).recovery.works;
    const authority=rows=>Object.values(rows).map(({status,...rest})=>rest);
    assert.deepEqual(authority(work),authority(prior),'before-settle may record pending coverage but not change work or budget');
    clockShift=120001;timers.delete(handle);await head.fn();
    const after=JSON.parse(fs.readFileSync(store,'utf8'));assert.equal(after.schedules[watchdogId].status,'pending');
    assert.ok(after.schedules[watchdogId].dueAt>r.dueAt,'watchdog retains its independent cadence');
    assert.equal(after.schedules[r.id].status,'pending');assert.equal(captured.length,0);assert.deepEqual(after.recovery.works,work);
   }
   assert.ok(r.dueAt-Date.now()<=300000,'the read-only check-in was booked within five minutes');
   clockShift=r.dueAt-Date.now();await [...timers.values()].find(t=>t.ms>5000).fn();
   const d=JSON.parse(fs.readFileSync(store,'utf8'));assert.equal(d.schedules[r.id].status,'delivering');assert.equal(captured.length,1);assert.deepEqual(d.recovery?.works,work);
   if(refresh){
    const text=captured[0];assert.match(text,new RegExp(`Refresh request: ${refreshId}`));
    const lookup=JSON.parse(/Read this exact outcome first: (.+?)\. Verify/.exec(text)[1]);
    assert.equal(lookup,outcomeFile);assert.doesNotMatch(text,/new-2-other/);
    const observed=JSON.parse(fs.readFileSync(lookup));assert.equal(observed.requestId,refreshId);assert.equal(observed.failureCode,'veto');
    assert.equal(observed.committed,false);assert.equal(observed.kickoff,'unobserved');assert.match(text,/Shutdown does not establish kickoff or resumed work/);
   }
   assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);
   offline.allowSuccess();
   await session.sendUserMessage(captured[0],{deliverAs:'followUp'});
   await handlers.context({},ctx);await handlers.agent_settled({},ctx);
   const confirmed=JSON.parse(fs.readFileSync(store,'utf8'));assert.equal(confirmed.schedules[r.id].status,'delivered');assert.deepEqual(confirmed.recovery?.works,work);
   const reopened=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root);
   assert.equal(reopened.getBranch().filter(e=>e.message?.content?.[0]?.text===captured[0]).length,1);
   assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);assert.equal(offline.calls(),refresh?1:sse?4*runs+1:2);
   assert.equal(submits,incidents);assert.equal(logs.length,incidents);assert.equal(captured.length,1);assert.equal(notices.length,0);
  }
 }
 else if(scenario==='unavailable-dispose'){
  expectQuarantine=true;assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);const beforeReads=reads;
  session.dispose();disposed=true;
  assert.deepEqual(cleared,[fallback[0]],'session disposal clears the exact pending fallback');
  await fallback[0]();assert.equal(reads,beforeReads);assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,0);assert.equal(fs.readFileSync(store,'utf8'),before);
 }
 else{assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);await fallback[0]();await fallback[0]();assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,1);assert.equal(fs.readFileSync(store,'utf8'),before);expectQuarantine=true;}
 }finally{if(previousHome===undefined)delete process.env.PI_HOME;else process.env.PI_HOME=previousHome;unbind?.();if(!disposed)session?.dispose();try{if(owner){if(expectQuarantine) await assert.rejects(S.closeSchedulerHost(owner),e=>e instanceof AggregateError && e.message==='Scheduler owner cleanup unavailable' && e.errors.length===1 && e.errors[0].message==='Scheduler storage unavailable; automatic recovery disabled.');else await S.closeSchedulerHost(owner);}}finally{fs.rmSync(root,{recursive:true,force:true});}}
});
