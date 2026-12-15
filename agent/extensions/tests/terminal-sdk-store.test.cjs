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
const jobWatchRegressions=['job-watch-busy-write','job-watch-busy-error','job-watch-compact-write'].map(s=>'scheduled-success-last-wake-'+s);
const retargetRegressions=['new-session-last-wake','new-session-last-wake-with-backup',
 'new-session-last-wake-length','new-session-last-wake-length-with-backup','new-session-foreign-wake-with-backup'];
const review14Regressions=['scheduled-success-last-wake-switch-status','provider-sse-exhausted-switch-status',
 'refresh-refused-kickoff-rejected-switch-status','scheduled-success-last-wake-tree-label',
 'scheduled-success-last-wake-tree-label-navigate','provider-sse-exhausted-default-backup','scheduled-success-default-backup'];
const review15Regressions=['new-session-last-wake-context-usage','new-session-last-wake-context-usage-with-backup',
 'refresh-refused-near-term-wake','refresh-refused-kickoff-rejected-near-term-wake','refresh-refused-pasted-near-term-wake'];
for(const scenario of [...review15Regressions,...review14Regressions,...retargetRegressions,...jobWatchRegressions, 'scheduled-success-last-wake-job-watch-write', 'scheduled-success-last-wake-job-watch', 'available','provider-sse-before-settle','provider-sse-before-settle-follow-up','provider-sse-watchdog','provider-sse-twice','provider-sse-switch-route','provider-sse-idle-switch','provider-sse-after-refresh','provider-sse-exhausted','provider-sse-exhausted-manual-compact','provider-sse-exhausted-manual-compact-overdue','provider-sse-exhausted-manual-compact-overdue-ordinary','provider-sse-then-refresh','provider-sse-then-refresh-idle-rename','provider-sse-old-route','provider-sse-last-wake-in-turn-switch','late-settle-failure','retry-success','retry-abort','refresh-refused','refresh-refused-idle-switch','refresh-refused-legacy','refresh-refused-two-requests','refresh-refused-watchdog','refresh-refused-kickoff-rejected','refresh-refused-kickoff-rejected-overlap','refresh-refused-kickoff-rejected-checkin-rejected','refresh-refused-kickoff-rejected-checkin-rejected-overlap','refresh-refused-after-checkin','unavailable','unavailable-dispose','unavailable-prequarantined','scheduled-active','scheduled-paused','scheduled-stopped','scheduled-success-last-wake','scheduled-success-last-wake-compact-tool','scheduled-success-last-wake-then-refresh','scheduled-success-last-wake-after-checkin','scheduled-success-last-wake-idle-switch','scheduled-success-last-wake-idle-rename','scheduled-success-last-wake-follow-up','scheduled-success-last-wake-watchdog','scheduled-success-receipt','scheduled-success-native','scheduled-success-uncovered','scheduled-success-default-target','scheduled-success-wrong-entry','scheduled-success-exhausted','scheduled-success-changed-route','scheduled-success-auto-exhausted','scheduled-success-auto-no-receipt'])test(`offline SDK terminal event, restricted scheduler ${scenario}`,async()=>{
 const retarget=scenario.startsWith('new-session-'), foreignWake=scenario.includes('-foreign-'), backupWake=scenario.endsWith('-with-backup');
 const initialLengthLimit=retarget&&scenario.includes('-length'), contextUsage=scenario.includes('-context-usage');
 const nearTermWake=scenario.endsWith('-near-term-wake'), pastedWake=scenario.includes('-pasted-');
 const jobWatchBusy=scenario.includes('-job-watch-busy-'), jobWatchError=scenario.endsWith('-job-watch-busy-error');
 const jobWatchCompact=scenario.endsWith('-job-watch-compact-write'), jobWatchWrite=scenario.endsWith('-job-watch-write')||jobWatchBusy||jobWatchCompact;
 const jobWatch=scenario.endsWith('-job-watch');
 const late=scenario==='late-settle-failure',sse=scenario.startsWith('provider-sse-'), retry=jobWatch||jobWatchError||sse||scenario.startsWith('retry-');
 const switchRoute=scenario==='provider-sse-switch-route', afterRefresh=scenario==='provider-sse-after-refresh';
 const inTurnSwitch=scenario.endsWith('-in-turn-switch'), rejectedKickoff=scenario.includes('-kickoff-rejected'), overlap=scenario.endsWith('-overlap');
 const rejectedCheckin=scenario.includes('-checkin-rejected'), refreshAfter=scenario.endsWith('-after-checkin');
 const refresh=scenario.startsWith('refresh-refused'),watchdog=scenario.endsWith('-watchdog'),lastWake=scenario.startsWith('scheduled-success-last-wake')||inTurnSwitch, twice=scenario==='provider-sse-twice'||switchRoute;
 const idleSwitch=scenario.endsWith('-idle-switch'),legacy=scenario.endsWith('-legacy'),twoRequests=scenario.endsWith('-two-requests');
 const mixed=scenario.includes('-then-refresh'), toolCompact=scenario.endsWith('-compact-tool'), manualCompact=scenario.includes('-manual-compact'), compactOverdue=scenario.includes('-overdue');
 const ordinaryCoverage=compactOverdue&&scenario.endsWith('-ordinary'), followUp=scenario.endsWith('-follow-up'), idleRename=scenario.endsWith('-idle-rename');
 const switchStatus=scenario.endsWith('-switch-status'), treeLabel=scenario.includes('-tree-label'), navigate=scenario.endsWith('-navigate');
 const defaultBackup=scenario.endsWith('-default-backup');
 const runs=twice?2:1, incidents=runs+Number(afterRefresh)+Number(twoRequests)+Number(mixed), delays=[];
 const unavailable=scenario.startsWith('unavailable'),scheduled=scenario.startsWith('scheduled-')||inTurnSwitch,success=scenario.startsWith('scheduled-success-');
 const [sdk,host]=await load(),root=fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(),'offline-terminal-')));let session,owner,unbind,expectQuarantine=false,disposed=false;
 const previousHome=process.env.PI_HOME, wallNow=Date.now;process.env.PI_HOME=root;
 const refreshId='new-1-refused', secondRefreshId='new-2-another', outcomeFile=p.join(root,'agent','agent-new-session-outcomes',`${refreshId}.json`), shared=p.join(root,'agent','agent-new-session-diagnostics.json');
 const secondOutcomeFile=p.join(p.dirname(outcomeFile),`${secondRefreshId}.json`);
 let kickoffObservation;
 try{if(refresh||mixed||refreshAfter){
  const {createJiti}=require(require.resolve('jiti',{paths:[sdkRoot]}));
  const {createReplacementObservation,writeDiagnostics}=await createJiti(__filename,{fsCache:false}).import('../agent-new-session/diagnostics.ts');
  const observation=createReplacementObservation(refreshId,true);
  if(rejectedKickoff){
   kickoffObservation=observation;
   observation.onProgress({stage:'host',outcome:'pending'});
  }else{
   const {onProgress}=observation;
   for(const stage of ['host','guard','before-switch']) onProgress({stage,outcome:'pending'});
   onProgress({stage:'before-switch',outcome:'cancelled',veto:{extension:'fixture/veto',handler:2}});
   onProgress({stage:'host',outcome:'cancelled',failure:{code:'veto',committed:false}});
  }
  if(twoRequests||refreshAfter){
   const observation=createReplacementObservation(secondRefreshId,true);
   observation.onProgress({stage:'host',outcome:'rejected',failure:{code:'topic-refused',committed:false}});
   assert.equal(JSON.parse(fs.readFileSync(secondOutcomeFile)).requestId,secondRefreshId);
  }
  await writeDiagnostics({requestId:'new-2-other',phase:'done',newSessionConfirmed:true,confirmedBy:'session_shutdown:new',confirmedAt:2},root,{resetForRequest:true});
  assert.equal(JSON.parse(fs.readFileSync(shared)).requestId,'new-2-other');
 }
 const launch=await S.createFreshSchedulerLaunch(root),dir=S.createFreshSchedulerNamespace(launch.capability),req=p.join(launch.directory,'request.json');
 fs.writeFileSync(req,JSON.stringify({folder:root,launchDir:launch.directory,agentDir:dir,nonce:'fixture'}));S.sealSchedulerLaunch(launch.capability,req,__filename);owner=S.claimSchedulerHost(req);
 const adapter=S.createSchedulerHostAdapter(owner),entry=fs.realpathSync(require.resolve('../agent-scheduler/index.ts')),stat=fs.statSync(entry,{bigint:true}),src=fs.readFileSync(entry,'utf8'),sha256=createHash('sha256').update(src).digest('hex'),pin={entry,sha256};
 const grant=adapter.beforeLoad({entry,kind:'file',sha256,physical:{dev:String(stat.dev),ino:String(stat.ino)},dependencies:JSON.stringify({mode:'source',loader:pin,jiti:pin,aliases:[]})},{});
 const manager=sdk.SessionManager.create(root,p.join(root,'sessions'));
 if(!rejectedKickoff)manager.appendMessage({role:'user',content:[{type:'text',text:'fixture task'}],timestamp:Date.now()});
 if(toolCompact||manualCompact||jobWatchCompact)manager.appendMessage({role:'user',content:[{type:'text',text:'fixture history '.repeat(200)}],timestamp:Date.now()});
 const offline=await require('./fixture-terminal-sdk.cjs')(sdkRoot,manager,root,{
  initialTool:toolCompact?'agent_compact':inTurnSwitch?'switch_fixture_model':undefined,initialLengthLimit,
  ...(retarget||rejectedCheckin||followUp||jobWatchWrite||nearTermWake?{tools:['write',...(nearTermWake?['read']:[]),...(contextUsage?['context_usage']:[]),...(jobWatchCompact?['agent_compact']:[])]}:{}),
  terminalFailures:scenario==='retry-success'?1:!retarget&&!success&&!late&&!refresh&&!inTurnSwitch?Infinity:0,
  stopReason:scenario==='retry-abort'?'aborted':'error', errorMessage:retry?'Codex SSE response headers timed out after 30000ms':undefined,
  ...(retry?{settingsManager:createWindowSettingsManager(sdk.SettingsManager,{cacheWarming:'off',compaction:{keepRecentTokens:1000}})}:{})});session=offline.session;
 if(retry)guardWindowRetry(session);
 let summaries=0, continuation, startSummary, finishSummary;
 const summaryStarted=new Promise(resolve=>{startSummary=resolve;});
 const summaryHold=new Promise(resolve=>{finishSummary=resolve;});
 if(toolCompact||manualCompact||jobWatchCompact){
  session.settingsManager.applyOverrides({compaction:{keepRecentTokens:100}});
  session._getSummarizationRequestAuth=async model=>({model,apiKey:'offline-fixture'});
  session._runDefaultCompaction=async()=>{
   summaries++;
   if(compactOverdue){startSummary();await summaryHold;}
   return {summary:'One offline summary',details:{readFiles:[],modifiedFiles:[]}};
  };
 }
 const runner=session.extensionRunner,view=runner.createContext().sessionManager,ctx={sessionManager:view,cwd:root,mode:'tui',hasUI:true,get model(){return session.model;},get thinkingLevel(){return session.thinkingLevel;},isIdle:()=>session.isIdle,hasPendingMessages:()=>false};
 const timers=new Map(),fallback=[],logs=[],notices=[],handlers={},store=p.join(dir,'scheduler.json');let tool,deny=false,writes=0,submits=0,reads=0;const cleared=[],captured=[];let clockShift=0;
 const io={...fsp,async readFile(file,...args){if(deny && file===store)throw Object.assign(Error('fixture storage unavailable'),{code:'EIO'});return fsp.readFile(file,...args);},async rename(...args){if(args[1]===store)writes++;return fsp.rename(...args);}};
 const env=vm.createContext({Date:class extends Date{static now(){return Date.now()+clockShift;}},exports:{},__filename:entry,process,console,require(name){if(name==='node:fs')return {...fs,promises:io};if(name==='typebox')return {Type:new Proxy({},{get:()=>()=>({})})};if(name==='@earendil-works/pi-ai')return {StringEnum:()=>({})};if(name==='@earendil-works/pi-coding-agent')return {getAgentDir:()=>dir};return require(name);},setTimeout(fn,ms){const h={};timers.set(h,{fn,ms});return h;},clearTimeout(h){timers.delete(h);}});
 vm.runInContext(ts.transpileModule(src+'\nglobalThis.register=registerAgentScheduler;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,env);
 env.register({sendUserMessage(text){captured.push(text);},on(n,fn){handlers[n]=fn;},registerTool(t){tool=t;},registerCommand(){},events:{on(){},emit(){}},appendEntry(type,data){if(nearTermWake)manager.appendCustomEntry(type,data);}},{},dir,grant);
 S.attachSchedulerRuntime(owner,{session});adapter.bindGeneration(grant,{id:session.sessionId,file:session.sessionFile,manager,extensionManager:view,runner,session});
 const initial={version:1,nextSeq:1,schedules:{}};
 let start={reason:'startup'};
 const inheritedId='sched-origin-abcdef';
 if(retarget){
  const previousSessionFile=sdk.SessionManager.create(root,p.join(root,'sessions')).getSessionFile();
  start={reason:'new',previousSessionFile};
  // Start the scheduler clock earlier, then bring it near the SDK clock at delivery.
  clockShift=-60000;
  initial.schedules[inheritedId]={id:inheritedId,originCwdKey:env.exports.normalizeCwdKey(root),
   originSessionFile:foreignWake?sdk.SessionManager.create(root,p.join(root,'sessions')).getSessionFile():previousSessionFile,
   targetSessionFile:previousSessionFile,createdAt:Date.now()+clockShift,dueAt:Date.now()-1000,status:'pending',message:'Report fixture progress.',
   ...(backupWake?{successorInMinutes:30}:{})};
 }
 fs.writeFileSync(store,JSON.stringify(initial));await handlers.session_start(start,ctx);
 const exec=params=>tool.execute('fixture',params,undefined,undefined,ctx);
 const snapshot=()=>JSON.parse(fs.readFileSync(store,'utf8'));
 const fire=async wake=>{
  const [[handle,timer],...extra]=[...timers].filter(([,t])=>t.ms>250);
  assert.equal(extra.length,0,'one scheduler timer');
  assert.ok(Math.abs(timer.ms-(wake.dueAt-Date.now()-clockShift))<500,'the timer preserves the wake deadline');
  clockShift=wake.dueAt-Date.now()+10;
  const count=captured.length;
  timers.delete(handle);await timer.fn();
  assert.equal(captured.length,count+1,`wake ${wake.id} at its deadline; status ${snapshot().schedules[wake.id].status}`);
  await session.sendUserMessage(captured[count],{deliverAs:'followUp'});
 };
 const compactionTimers=new Map();
 const registerContextAwareness=async()=>{
  const exports={},input=fs.readFileSync(p.resolve(__dirname,'../context-awareness.ts'),'utf8');
  vm.runInNewContext(ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{
   exports,require:id=>id==='@sinclair/typebox'?{Type:require(require.resolve('typebox',{paths:[sdkRoot]})).Type}:require(id),
   setTimeout(fn){const handle={};compactionTimers.set(handle,fn);return handle;},clearTimeout(handle){compactionTimers.delete(handle);},
  });
  const {loadExtensionFromFactory}=await import(url('extensions/loader.js'));
  runner.extensions.push(await loadExtensionFromFactory(pi=>exports.default({...pi,
   sendUserMessage(text,options){return continuation=session.sendUserMessage(text,options);},
   sendMessage(message,options){return continuation=session.sendCustomMessage(message,options);},
  }),root,sdk.createEventBus(),sdk.createExtensionRuntime(),'<inline:context-awareness>'));
  session._refreshToolRegistry();
 };
 if(retarget){
  await exec({action:'work',workState:'active',nextTask:'Finish successor work',worker:'none',mutation:'clear'});
  const {schedules,recovery}=snapshot(), inherited=schedules[inheritedId];
  assert.equal(inherited.targetSessionFile,session.sessionFile);
  assert.equal(inherited.originSessionFile,initial.schedules[inheritedId].originSessionFile);
  assert.equal(Object.values(recovery.works)[0].sessionId,session.sessionId);
  runner.extensions.push({path:'fixture-retarget-boundaries',handlers:new Map(['context','message_end','agent_before_settle','agent_settled','tool_call'].map(n=>[n,[e=>handlers[n](e,ctx)]])),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  unbind=bindTerminalCheckin({session,owner,currentSession:()=>session,register:host.registerTerminalObserver,native:S,
   record:r=>logs.push(r),notifyUnavailable:r=>notices.push(r)});
  if(contextUsage){
   await registerContextAwareness();
   offline.useToolOnce('context_usage',{});
  }
  await fire(inherited);
  const settled=snapshot(), delivered=settled.schedules[inheritedId];
  const savedUsers=()=>sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root).getBranch().filter(e=>e.message?.role==='user');
  assert.equal(captured.length,1);
  assert.equal(offline.calls(),1+Number(contextUsage));
  if(contextUsage){
   const result=manager.getBranch().find(e=>e.message?.role==='toolResult'&&e.message.toolName==='context_usage')?.message;
   assert.equal(result?.isError,false,result?.content[0]?.text??'the context usage tool did not run');
   assert.equal(result.details.contextWindow,session.model.contextWindow);
  }
  if(initialLengthLimit){
   const response=manager.getBranch().at(-1).message;
   assert.equal(response.stopReason,'length');
   assert.equal(response.usage.output,session.model.maxTokens);
  }
  assert.equal(delivered.status,'delivered');assert.equal(delivered.attempt,1);
  assert.deepEqual(savedUsers().filter(e=>e.message.content[0].text===captured[0]).map(e=>e.id),[delivered.deliveryEntryId]);
  const backup=settled.schedules[delivered.successorId];
  assert.equal(!!backup,backupWake);
  if(backup){assert.equal(backup.predecessorId,inheritedId);assert.equal(backup.status,'pending');assert.ok(Math.abs(backup.dueAt-delivered.triggeredAt-1800000)<500);}
  const inspections=Object.values(settled.schedules).filter(r=>r.kind==='settle-inspection-v1');
  if(foreignWake){
   assert.deepEqual(inspections,[],'retargeting a foreign wake does not make it locally originated');
   assert.deepEqual(logs,[]);return;
  }
  assert.equal(inspections.length,1,'an inherited local wake leaves one read-only check-in');
  const [check]=inspections;
  assert.equal(check.incident.sessionId,session.sessionId);
  assert.equal(check.incident.branchEntry,manager.getLeafId());
  assert.ok(check.dueAt-Date.now()-clockShift>299000 && check.dueAt-Date.now()-clockShift<=300000);
  assert.deepEqual(logs,[{key:check.id,reason:'uncovered-work',dueAt:check.dueAt,status:'durable'}]);
  const {status:_beforeStatus,...beforeWork}=Object.values(recovery.works)[0];
  const {status:_settledStatus,...settledWork}=Object.values(settled.recovery.works)[0];
  assert.deepEqual(settledWork,beforeWork,'booking does not change work authority or spend the inspection budget');
  const forbidden=p.join(root,'inspection-must-not-write.txt');
  offline.useToolOnce('write',{path:forbidden,content:'fixture inspection must be read-only'});
  await fire(check);
  const after=snapshot();
  assert.equal(fs.existsSync(forbidden),false);
  assert.equal(captured.length,2);
  assert.equal(after.schedules[check.id].status,'delivered');
  assert.deepEqual(savedUsers().slice(-2).map(e=>e.id),[delivered.deliveryEntryId,after.schedules[check.id].deliveryEntryId]);
  assert.deepEqual(after.schedules[inheritedId],delivered,'the original wake was not replayed');
  assert.deepEqual(after.schedules[delivered.successorId],backup,'the backup was not altered');
  assert.deepEqual(after.recovery,settled.recovery,'delivery does not spend the inspection budget');
  assert.equal(Object.values(after.schedules).filter(r=>r.kind==='settle-inspection-v1').length,1);
  assert.equal(logs.length,1);return;
 }
 const later=await exec({action:'schedule',message:'preserved',delayMinutes:ordinaryCoverage||defaultBackup?2:rejectedKickoff||refreshAfter?30:9,
  ...(defaultBackup?{}:{targetSessionFile:'current'})});await handlers.context({},ctx);if(!late&&(!refresh||watchdog||legacy))await exec({action:'work',workState:'active',nextTask:'fixture',worker:'none',mutation:'clear'});
 const near=nearTermWake?await exec({action:'schedule',message:'Independent ordinary task.',delayMinutes:2,
  ...(rejectedKickoff?{targetSessionFile:'current'}:{})}):undefined;
 let legacyWake;
 if(legacy){
  await exec({action:'cancel',id:later.details.id});
  const pending=Object.values(JSON.parse(fs.readFileSync(store,'utf8')).schedules).filter(r=>r.status==='pending');
  assert.equal(pending.length,1);[legacyWake]=pending;
  assert.ok(legacyWake.recoveryOwner);assert.equal(legacyWake.kind,undefined);
  assert.ok(legacyWake.dueAt-Date.now()<=5000);
 }
 unbind=bindTerminalCheckin({session,owner,currentSession:()=>session,register:host.registerTerminalObserver,startedJobWatchAfter:host.startedJobWatchAfter,native:{bindTerminalObserverOwner:S.bindTerminalObserverOwner,submitTerminalCheck(...a){submits++;return S.submitTerminalCheck(...a);},readTerminalCoverage(...a){reads++;return S.readTerminalCoverage(...a);}},record:r=>logs.push(r),notifyUnavailable:r=>notices.push(r),setTimer:(cb)=>{fallback.push(cb);return cb;},clearTimer(h){cleared.push(h);}});
 // Keep direct native contract tests independent of the automatic caller.
 if(success && !lastWake && !defaultBackup && !['scheduled-success-uncovered','scheduled-success-default-target'].includes(scenario) && !scenario.includes('-auto-'))unbind();
 const lateError=Error('fixture later settle handler');
 if(late||sse){
  const events=new Map(['context','message_end','agent_before_settle','agent_settled'].map(n=>[n,[e=>handlers[n](e,ctx)]]));
  if(late)events.get('agent_settled').push(()=>{if(!captured.length)throw lateError;});
  runner.extensions.push({path:'fixture-registered-boundaries',handlers:events,tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
 }
 if(twice||afterRefresh||idleSwitch||toolCompact||inTurnSwitch||rejectedKickoff||followUp)runner.extensions.push({path:'fixture-route-and-input',handlers:new Map(['input','model_select','thinking_level_select'].map(n=>[n,[e=>handlers[n](e,ctx)]])),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
 let switches=0;
 if(inTurnSwitch){
  const {loadExtensionFromFactory}=await import(url('extensions/loader.js'));
  const ext=await loadExtensionFromFactory(pi=>pi.registerTool({name:'switch_fixture_model',label:'Switch fixture model',description:'Use the second offline model',
   parameters:require(require.resolve('typebox',{paths:[sdkRoot]})).Type.Object({}),
   async execute(){
    switches++;await session.setModel({...session.model,id:'offline-in-turn'});offline.failSubsequent();
    return {content:[{type:'text',text:'Switched once'}],details:undefined};
   }}),root,sdk.createEventBus(),sdk.createExtensionRuntime(),'<inline:switch-during-scheduled-wake>');
  runner.extensions.push(ext);
  session._refreshToolRegistry();
 }
 if(toolCompact||jobWatchCompact){
  await registerContextAwareness();
  if(toolCompact)runner.extensions.push({path:'fixture-compaction-tool-admission',handlers:new Map([['tool_call',[e=>handlers.tool_call(e,ctx)]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  assert.ok(session.getActiveToolNames().includes('agent_compact'));
 }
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
  if((success||inTurnSwitch) && scenario!=='scheduled-success-auto-no-receipt'){
   prior.status='delivering';delete prior.deliveredAt;
   // Exercise the normal confirmation boundary against the SDK's actual user entry.
   runner.extensions.push({path:'fixture-scheduler-settle',handlers:new Map([['agent_settled',[()=>handlers.agent_settled({},ctx)]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  }
  data.schedules[prior.id]=prior;fs.writeFileSync(store,JSON.stringify(data));prompt=env.exports.buildWakeEnvelope(prior,prior.triggeredAt);
  if(['scheduled-paused','scheduled-stopped'].includes(scenario))await exec({action:'work',workState:scenario.split('-')[1]});
 }
 if(sse){const d=JSON.parse(fs.readFileSync(store,'utf8')),w=Object.values(d.recovery.works)[0];if(scenario.startsWith('provider-sse-exhausted')||manualCompact)w.consumed=1;if(scenario.endsWith('old-route'))w.route='prior-route';fs.writeFileSync(store,JSON.stringify(d));}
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
 let finishNewerPreflight;
 const realTimer=global.setTimeout;
 if(retry)global.setTimeout=(fn,ms,...args)=>{if([2000,4000,8000].includes(ms)){delays.push(ms);return realTimer(fn,0,...args);}return realTimer(fn,ms,...args);};
 try {
  if(refresh||afterRefresh){
   const report=run=>unbind.notify({run,reason:'refresh-error'});
   if(twoRequests){
    const first=report(refreshId);
    const firstReceipt=first.then(()=>JSON.parse(fs.readFileSync(store,'utf8')));
    await Promise.all([first,report(refreshId),report(secondRefreshId)]);
    const original=Object.values((await firstReceipt).schedules).find(r=>r.kind==='settle-inspection-v1');
    const receipt=await S.readTerminalCoverage(owner,session,secondRefreshId);
    assert.deepEqual(receipt,{status:'verified',id:original.id,dueAt:original.dueAt});
    assert.deepEqual(await S.readTerminalCoverage(owner,session,refreshId),receipt);
    assert.equal(await S.readTerminalCoverage(owner,session,'new-9-unknown'),undefined);
    assert.deepEqual(logs.map(r=>r.status),['durable','durable']);
   } else if(rejectedKickoff){
    const originalHasAuth=session.modelRuntime.hasConfiguredAuth, originalCheckAuth=session.modelRuntime.checkAuth;
    const authQueue=[];
    let enteredAuth;
    session.modelRuntime.hasConfiguredAuth=()=>false;
    session.modelRuntime.checkAuth=()=>new Promise(resolve=>{authQueue.push(resolve);enteredAuth();});
    const enterPreflight=async send=>{
     const entered=new Promise(resolve=>{enteredAuth=resolve;});
     const rejected=assert.rejects(send(),/No API key/);
     await entered;
     return async()=>{authQueue.shift()(undefined);await rejected;};
    };
    try{
     const rejectKickoff=await enterPreflight(()=>{
      kickoffObservation.kickoff('submitted');
      const pending=session.createReplacedSessionContext().sendUserMessage('Fixture kickoff must not replay.',{deliverAs:'followUp'});
      kickoffObservation.kickoff('accepted');
      return pending;
     });
     kickoffObservation.onProgress({stage:'host',outcome:'fulfilled'});
     if(overlap&&!rejectedCheckin)finishNewerPreflight=await enterPreflight(()=>session.prompt('Newer input still in preflight.'));
     await rejectKickoff();
    }finally{session.modelRuntime.hasConfiguredAuth=originalHasAuth;session.modelRuntime.checkAuth=originalCheckAuth;}
    assert.equal(session.isIdle,true);assert.ok(!manager.getBranch().some(e=>e.message?.role==='user'));
    kickoffObservation.kickoff('failed');
    await report(refreshId);
   } else await Promise.all([report(refreshId),report(refreshId)]);
  }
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
 assert.equal(offline.calls(),refresh?0:sse?4*runs+Number(inTurnSwitch):1+Number(toolCompact));
 if(nearTermWake){
  const original=JSON.parse(before), ordinary=original.schedules[near.details.id], backup=original.schedules[later.details.id];
  const booked=snapshot(), inspections=Object.values(booked.schedules).filter(s=>s.kind==='settle-inspection-v1');
  assert.equal(inspections.length,1,'ordinary work is not coverage for the exact refresh failure');
  const [check]=inspections, receipt={status:'verified',id:check.id,dueAt:check.dueAt};
  assert.ok(check.dueAt>ordinary.dueAt && check.dueAt-Date.now()<=300000);
  // Reading and rewriting the store normalizes absent recoveryConditional to false.
  const normalized=row=>({recoveryConditional:false,...row});
  assert.deepEqual(booked.schedules[ordinary.id],normalized(ordinary));
  assert.deepEqual(booked.schedules[backup.id],normalized(backup));
  assert.deepEqual(await S.readTerminalCoverage(owner,session,refreshId),receipt);
  assert.equal(await S.readTerminalCoverage(owner,session,'new-9-unknown'),undefined);
  runner.extensions.push({path:'fixture-refresh-wake-delivery',handlers:new Map(['context','message_end','agent_before_settle','agent_settled','tool_call'].map(n=>[n,[e=>handlers[n](e,ctx)]])),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
  await fire(ordinary);
  assert.match(captured[0],/Independent ordinary task\./);
  assert.doesNotMatch(captured[0],/Refresh request/);
  const between=snapshot(), deliveredOrdinary=between.schedules[ordinary.id];
  assert.equal(deliveredOrdinary.status,'delivered');assert.equal(deliveredOrdinary.attempt,1);
  assert.equal(deliveredOrdinary.dueAt,ordinary.dueAt);
  assert.deepEqual(between.schedules[check.id],normalized(check),'ordinary delivery preserves the report and its deadline');
  assert.deepEqual(await S.readTerminalCoverage(owner,session,refreshId),receipt);
  if(pastedWake){
   await session.prompt(captured[0]);
   assert.equal(await S.readTerminalCoverage(owner,session,refreshId),undefined,'a copy has no matching delivery entry ID');
   const [handle,timer]=[...timers].find(([,t])=>t.ms>250);
   clockShift=check.dueAt-Date.now()+10;
   timers.delete(handle);await timer.fn();
   assert.equal(snapshot().schedules[check.id].status,'cancelled');
   assert.equal(captured.length,1);
   return;
  }
  offline.useToolOnce('read',{path:outcomeFile});
  await fire(check);
  const after=snapshot(), deliveredCheck=after.schedules[check.id];
  assert.equal(deliveredCheck.status,'delivered');assert.equal(deliveredCheck.attempt,1);
  const branch=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root).getBranch();
  const users=branch.filter(e=>e.message?.role==='user');
  assert.deepEqual(users.slice(-2).map(e=>[e.id,e.message.content[0].text]),
   [[deliveredOrdinary.deliveryEntryId,captured[0]],[deliveredCheck.deliveryEntryId,captured[1]]]);
  assert.equal(users.length,rejectedKickoff?2:3,'the kickoff was not replayed');
  const [,id,lookup]=/^Refresh request: (\S+)\nRead this exact outcome first: (".*?\.json")\./m.exec(captured[1]);
  assert.equal(id,refreshId);assert.equal(JSON.parse(lookup),outcomeFile);
  assert.match(captured[1],/read-only|Read-only/);assert.match(captured[1],/No retry, kickoff or work replay/);
  const result=branch.find(e=>e.message?.role==='toolResult'&&e.message.toolName==='read').message;
  assert.equal(result.isError,false);
  const outcome=JSON.parse(result.content[0].text);
  assert.equal(outcome.requestId,refreshId);
  assert.equal(outcome.kickoff,rejectedKickoff?'failed':'unobserved');
  assert.deepEqual(after.schedules[ordinary.id],deliveredOrdinary);
  assert.deepEqual(after.schedules[backup.id],normalized(backup));
  assert.deepEqual(after.recovery,between.recovery);
  assert.deepEqual(logs.map(({reason,status})=>({reason,status})),[{reason:'refresh-error',status:'durable'}]);
  assert.equal(fallback.length+notices.length,0);
  return;
 }
 if(inTurnSwitch){
  assert.equal(switches,1);
  const result=manager.getBranch().findLast(e=>e.message?.role==='assistant').message;
  assert.equal(result.model,'offline-in-turn');
 }
 if(!refresh)assert.equal(manager.getBranch().findLast(e=>e.message?.role==='assistant')?.message.stopReason,success||late?'stop':'error');
 if(success||inTurnSwitch){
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
 if(defaultBackup){
  const bytes=fs.readFileSync(store,'utf8'), data=JSON.parse(bytes), wake=data.schedules[later.details.id];
  assert.equal(submits,1);
  assert.equal(wake.targetSessionFile,undefined);
  assert.equal(wake.originSessionFile,session.sessionFile);
  assert.deepEqual(wake,JSON.parse(before).schedules[wake.id]);
  assert.deepEqual(Object.values(data.schedules).filter(s=>s.status==='pending').map(s=>s.id),[wake.id]);
  const [[handle,timer],...extra]=[...timers].filter(([,t])=>t.ms>5000);
  assert.equal(extra.length,0,'the existing wake owns the single timer');
  assert.ok(Math.abs(timer.ms-(wake.dueAt-Date.now()))<1000);
  assert.deepEqual(logs.map(({reason,status})=>[reason,status]),[[sse?'provider-error':'uncovered-work','durable']]);
  if(success)assert.deepEqual([logs[0].key,logs[0].dueAt],[wake.id,wake.dueAt]);
  assert.equal(fallback.length+notices.length,0);
  const run='fixture-default-target-backup';
  assert.deepEqual(await S.readTerminalCoverage(owner,session,run),{status:'verified',id:wake.id,dueAt:wake.dueAt});
  if(success){
   // Keep the arm in place; changing its row alone cannot prove coverage.
   const foreign=sdk.SessionManager.create(root,p.join(root,'sessions')).getSessionFile();
   try{
    for(const [fence,description] of [[{originSessionFile:undefined},'cwd-only'],
     [{originSessionFile:foreign},'foreign origin'],[{targetSessionFile:foreign},'foreign target overrides local origin']]){
     data.schedules[wake.id]={...wake,...fence};fs.writeFileSync(store,JSON.stringify(data));
     assert.equal(await S.readTerminalCoverage(owner,session,run),undefined,description);
    }
   }finally{fs.writeFileSync(store,bytes);}
  }
  assert.equal(timers.get(handle),timer,'readback does not re-arm the timer');
  return;
 }
 assert.equal(submits,incidents-Number(mixed),'one decision per incident for eligible uncovered work');assert.equal(logs.length,incidents-Number(mixed));assert.equal(logs[0].reason,refresh||afterRefresh?'refresh-error':late?'settle-error':success?'uncovered-work':'provider-error');
 const savedStore=JSON.parse(fs.readFileSync(store,'utf8'));
 const pending=Object.values(savedStore.schedules).filter(r=>r.status==='pending');if(lastWake||legacy){
  const wakes=pending.filter(r=>r.kind!=='watchdog-v1');assert.equal(wakes.length,1);assert.equal(wakes[0].kind,'settle-inspection-v1');assert.ok(wakes[0].dueAt-Date.now()>240000);
 }
 else assert.ok(pending.some(r=>r.id===later.details.id));
 if(legacy){
  assert.equal(savedStore.schedules[legacyWake.id].status,'cancelled');
  assert.deepEqual(savedStore.recovery.works,JSON.parse(before).recovery.works);
 }
 async function compactAcrossDeadline(wake){
  const compacting=session.compact();
  try {
   await summaryStarted;
   const [handle,timer]=[...timers].find(([,t])=>t.ms>5000);
   clockShift=wake.dueAt-Date.now();timers.delete(handle);await timer.fn();
   assert.equal(captured.length,0,'a due wake waits for the compacting session');
   assert.deepEqual(JSON.parse(fs.readFileSync(store,'utf8')).schedules[wake.id],wake);
  }finally{finishSummary();await compacting;}
 }
 if(ordinaryCoverage){
  const wake=savedStore.schedules[later.details.id];
  assert.equal(logs[0].status,'durable');
  assert.deepEqual(await S.readTerminalCoverage(owner,session,'fixture-existing-ordinary'),{status:'verified',id:wake.id,dueAt:wake.dueAt});
  assert.deepEqual(pending.map(r=>r.id),[wake.id]);
  assert.equal(fallback.length+notices.length,0);
  await compactAcrossDeadline(wake);
  assert.equal(summaries,1);assert.equal(session.isIdle,true);
  const retryTimers=[...timers].filter(([,t])=>t.ms===5000);
  assert.equal(retryTimers.length,1,'the original wake still has a retry timer after standalone compaction');
  const [[handle,timer]]=retryTimers;
  clockShift=wake.dueAt-Date.now()+timer.ms;timers.delete(handle);await timer.fn();
  assert.equal(captured.length,1);assert.match(captured[0],/preserved/);
  offline.allowSuccess();await session.sendUserMessage(captured[0],{deliverAs:'followUp'});
  const after=JSON.parse(fs.readFileSync(store,'utf8')), delivered=after.schedules[wake.id];
  assert.deepEqual(Object.keys(after.schedules),[wake.id],'no second booking');
  assert.equal(delivered.status,'delivered');assert.equal(delivered.attempt,1);assert.equal(delivered.dueAt,wake.dueAt);
  const reopened=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root);
  assert.deepEqual(reopened.getBranch().filter(e=>e.message?.content?.[0]?.text===captured[0]).map(e=>e.id),[delivered.deliveryEntryId]);
  assert.deepEqual(after.recovery.works,savedStore.recovery.works);
  assert.equal(logs.length,1);assert.equal(fallback.length+notices.length,0);
  return;
 }
 if(!unavailable){assert.equal(logs[0].status,'durable');const incident=pending.filter(r=>r.kind==='settle-inspection-v1');assert.equal(incident.length,1);const r=incident[0];assert.equal(r.targetSessionFile,session.sessionFile);assert.equal(r.incident.branchEntry,manager.getLeafId()??'empty');if(inTurnSwitch)assert.match(r.incident.statusRoute,/offline-in-turn/);assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1);assert.equal(fallback.length,0);
  if(sse||late||refresh||scenario==='scheduled-success-default-target'||lastWake){
   const work=JSON.parse(fs.readFileSync(store,'utf8')).recovery?.works;
   if(mixed){
    await unbind.notify({run:refreshId,reason:'refresh-error'});
    const receipt={status:'verified',id:r.id,dueAt:r.dueAt};
    assert.deepEqual(logs.map(({status,reason})=>[status,reason]),[['durable',sse?'provider-error':'uncovered-work'],['durable','refresh-error']]);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,refreshId),receipt);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),receipt);
    assert.equal(await S.readTerminalCoverage(owner,session,'new-9-unknown'),undefined);
    assert.equal(fallback.length,0);
    const after=JSON.parse(fs.readFileSync(store,'utf8'));
    assert.deepEqual(Object.values(after.schedules).filter(s=>s.status==='pending'&&s.incident).map(s=>[s.id,s.dueAt]),[[r.id,r.dueAt]]);
    assert.deepEqual(after.recovery.works,work);
   }
   if(toolCompact||manualCompact){
    const size=manager.getBranch().length;
    if(toolCompact){
     assert.ok(manager.getBranch().some(e=>e.message?.role==='toolResult'&&e.message.toolName==='agent_compact'&&e.message.details?.status==='queued'));
     assert.equal(compactionTimers.size,1);
     const [[handle,run]]=compactionTimers;compactionTimers.delete(handle);run();
     for(let n=0;!continuation&&n<200;n++)await require('node:timers/promises').setTimeout(10);
     assert.ok(continuation,'the tool sent a real continuation');
     await continuation;
    }else if(compactOverdue)await compactAcrossDeadline(r);
    else await session.compact();
    const suffix=manager.getBranch().slice(size);
    assert.equal(summaries,1);
    assert.equal(suffix.filter(e=>e.type==='compaction').length,1);
    if(!compactOverdue)assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});
    if(toolCompact){
     assert.ok(suffix.some(e=>e.type==='custom_message'&&e.customType==='context-awareness-compaction-resume'));
     assert.ok(!suffix.some(e=>e.message?.role==='user'),'compaction does not invent owner input');
    }
    assert.equal(captured.length,0,'compaction does not inject an early wake');
    assert.deepEqual(JSON.parse(fs.readFileSync(store,'utf8')).recovery?.works,work);
   }
   if(idleSwitch){
    const size=manager.getBranch().length;
    await session.setModel({...session.model,id:'offline-idle-switch'});
    assert.deepEqual(manager.getBranch().slice(size).map(e=>e.type),['model_change']);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});
    assert.deepEqual(JSON.parse(fs.readFileSync(store,'utf8')).recovery?.works,work);
    assert.equal(captured.length,0,'switching models does not inject an early wake');
   }
   if(idleRename){
    const size=manager.getBranch().length;
    session.setSessionName('Renamed offline fixture');
    assert.deepEqual(manager.getBranch().slice(size).map(e=>e.type),['session_info']);
    const receipt={status:'verified',id:r.id,dueAt:r.dueAt};
    assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),receipt,'name changes retain the original readback and deadline');
    if(mixed)assert.deepEqual(await S.readTerminalCoverage(owner,session,refreshId),receipt);
    assert.equal(captured.length,0,'renaming does not inject an early wake');
   }
   if(switchStatus||treeLabel){
    const size=manager.getBranch().length, calls=offline.calls(), bytes=fs.readFileSync(store,'utf8');
    const [arm]=[...timers].filter(([,t])=>t.ms>5000);
    if(switchStatus){
     const {loadExtensions}=await import(url('extensions/loader.js'));
     const loaded=await loadExtensions([require.resolve('../agent-reload/index.ts')],root,sdk.createEventBus(),runner.runtime);
     assert.deepEqual(loaded.errors,[]);assert.equal(loaded.extensions.length,1);
     runner.extensions.push(...loaded.extensions);
     await session.prompt('/session-switch-status');
     const [entry,...extra]=manager.getBranch().slice(size);
     assert.equal(extra.length,0);
     assert.equal(entry.type,'custom_message');assert.equal(entry.customType,'session-switch-status');
    }else{
     // /tree's label callback uses this SDK method without navigating.
     manager.appendLabelChange(r.incident.branchEntry,'Fixture tree label');
     assert.deepEqual(manager.getBranch().slice(size).map(e=>e.type),['label']);
    }
    assert.equal(offline.calls(),calls,'passive action does not run the provider');
    assert.equal(captured.length,0);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,r.incident.run),{status:'verified',id:r.id,dueAt:r.dueAt});
    assert.equal(fs.readFileSync(store,'utf8'),bytes,'readback and passive action do not rebook the wake or change work');
    assert.equal(timers.get(arm[0]),arm[1]);
    if(navigate){
     const ancestor=manager.getEntry(r.incident.branchEntry).parentId;
     assert.ok(ancestor);
     manager.branch(ancestor);
     assert.equal(await S.readTerminalCoverage(owner,session,r.incident.run),undefined,'leaving the incident branch invalidates coverage');
     clockShift=r.dueAt-Date.now()+1;timers.delete(arm[0]);await arm[1].fn();
     const after=JSON.parse(fs.readFileSync(store,'utf8'));
     assert.equal(after.schedules[r.id].status,'cancelled');
     assert.equal(captured.length,0);assert.deepEqual(after.recovery.works,work);
     return;
    }
   }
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
   if(legacy){
    clockShift=legacyWake.dueAt-Date.now();
    assert.ok([...timers.values()].every(t=>t.ms>5000 || t.ms===250),'legacy five-second timer was replaced');
    assert.equal(captured.length,0);
   }
   if(refreshAfter||jobWatch||jobWatchError){
    // The second admission needs scheduler and native readback on one clock.
    const offset=r.dueAt-wallNow();Date.now=()=>wallNow()+offset;
   }else clockShift=r.dueAt-Date.now()+(compactOverdue?5000:0);
   const [timerHandle,timer]=[...timers].find(([,t])=>compactOverdue?t.ms===5000:t.ms>5000);
   timers.delete(timerHandle);await timer.fn();
   if(overlap&&!rejectedCheckin){
    assert.equal(captured.length,0,'rejecting the older kickoff must not release a newer preflight');
    await finishNewerPreflight();finishNewerPreflight=undefined;
    for(let n=0;![...timers.values()].some(t=>t.ms===0)&&n<200;n++)await require('node:timers/promises').setTimeout(5);
    const [h,due]=[...timers].find(([,t])=>t.ms===0);
    timers.delete(h);await due.fn();
   }
   const d=JSON.parse(fs.readFileSync(store,'utf8'));assert.equal(d.schedules[r.id].status,'delivering');assert.equal(captured.length,1);assert.deepEqual(d.recovery?.works,work);
   if(refresh||mixed){
    const text=captured[0];assert.doesNotMatch(text,/new-2-other/);
    if(mixed)assert.match(text,/report current status only/);
    const lookups=[...text.matchAll(/Refresh request: (\S+)\nRead this exact outcome first: (.+?)\./g)];
    // Use the complete line: paths may themselves contain dots.
    const pairs=[...text.matchAll(/^Refresh request: (\S+)\nRead this exact outcome first: (".*?\.json")\./gm)].map(([,id,file])=>[id,JSON.parse(file)]);
    assert.equal(lookups.length,twoRequests?2:1);
    assert.deepEqual(pairs,twoRequests?[[refreshId,outcomeFile],[secondRefreshId,secondOutcomeFile]]:[[refreshId,outcomeFile]]);
    for(const [id,lookup] of pairs){
     const observed=JSON.parse(fs.readFileSync(lookup));assert.equal(observed.requestId,id);
     if(rejectedKickoff){assert.equal(observed.host,'fulfilled');assert.equal(observed.failure,'kickoff-rejected');assert.equal(observed.kickoff,'failed');}
     else{assert.equal(observed.failureCode,id===refreshId?'veto':'topic-refused');assert.equal(observed.committed,false);assert.equal(observed.kickoff,'unobserved');}
    }
    assert.match(text,/Shutdown does not establish kickoff or resumed work/);assert.match(text,/No retry, kickoff or work replay/);
   }
   assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);
   assert.equal(await handlers.tool_call({toolName:'read',input:{}},ctx),undefined);
   offline.allowSuccess();
   if(rejectedCheckin){
    const runtime=session.modelRuntime,hasAuth=runtime.hasConfiguredAuth,checkAuth=runtime.checkAuth;
    let rejectWake,restoreNewer, entered;
    const wakeAtAuth=new Promise(resolve=>{entered=resolve;});
    const newerAtAuth=new Promise(resolve=>{restoreNewer=resolve;});
    let releaseNewer;
    runtime.hasConfiguredAuth=()=>false;
    runtime.checkAuth=()=>new Promise(resolve=>{
     if(!rejectWake){rejectWake=()=>resolve(undefined);entered();}
     else {releaseNewer=()=>resolve(true);restoreNewer();}
    });
    const newerText='Newer ordinary input.';
    const delivery=session.sendUserMessage(captured[0],{deliverAs:'followUp'});
    const rejected=assert.rejects(delivery,/No API key/);
    await wakeAtAuth;
    const newer=overlap?session.prompt(newerText):undefined;
    try{
     if(overlap)await newerAtAuth;
     rejectWake();await rejected;
     assert.equal(offline.calls(),0,'neither rejected preflight reached the provider');
     assert.equal(manager.getBranch().filter(e=>e.message?.role==='user').length,0);
     const readStore=()=>JSON.parse(fs.readFileSync(store,'utf8'));
     for(let n=0;(readStore().schedules[r.id].status==='delivering'||![...timers.values()].some(t=>t.ms>5000))&&n<200;n++)
      await require('node:timers/promises').setTimeout(5);
     assert.equal(readStore().schedules[r.id].status,'failed','reconcile the rejected attempt without replay');
     assert.equal(await handlers.tool_call({toolName:'write',input:{}},ctx),undefined,'the failed check-in no longer guards ordinary tools');
     const remaining=readStore().schedules[later.details.id];assert.equal(remaining.status,'pending');
     const [h,wake]=[...timers].find(([,t])=>t.ms>5000);timers.delete(h);
     clockShift=remaining.dueAt-Date.now();await wake.fn();
     if(overlap){
      assert.equal(captured.length,1,'the newer preflight still owns its reservation at the fallback deadline');
      releaseNewer();await newer;await handlers.agent_settled({},ctx);
     }
     assert.equal(captured.length,2);assert.match(captured[1],/preserved/);
    }finally{
     runtime.hasConfiguredAuth=hasAuth;runtime.checkAuth=checkAuth;
     releaseNewer?.();await newer;
    }
    await session.sendUserMessage(captured[1],{deliverAs:'followUp'});
    await handlers.context({},ctx);await handlers.agent_settled({},ctx);
    assert.equal(JSON.parse(fs.readFileSync(store,'utf8')).schedules[later.details.id].status,'delivered');
    runner.extensions.push({path:'fixture-ordinary-tool-admission',handlers:new Map([['tool_call',[e=>handlers.tool_call(e,ctx)]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
    const output=p.join(root,'ordinary-tool-admitted.txt');
    offline.useToolOnce('write',{path:output,content:'Fixture write admitted'});
    await session.prompt('Owner requests an ordinary write.');
    assert.equal(fs.readFileSync(output,'utf8'),'Fixture write admitted');
    assert.deepEqual(manager.getBranch().filter(e=>e.message?.role==='user').map(e=>e.message.content[0].text),
     [...(overlap?[newerText]:[]),captured[1],'Owner requests an ordinary write.']);
    // The successful ordinary fallback is separately checked for uncovered
    // work, but the rejected inspection does not create another incident.
    assert.equal(submits,2);assert.deepEqual(logs.map(l=>l.reason),['refresh-error']);
    assert.equal(fallback.length+notices.length,0);
    return;
   }
   if(followUp){
    const ownerText='Owner requests a write after the check-in.';
    const inspectionOutput=p.join(root,'inspection-write-must-not-run.txt'), ownerOutput=p.join(root,'owner-write.txt');
    const toolCalls=[];
    runner.extensions.push({path:'fixture-follow-up-tool-admission',handlers:new Map([['tool_call',[async e=>{
     if(e.toolName==='write'){
      const latest=manager.getBranch().findLast(row=>row.message?.role==='user');
      toolCalls.push([e.input.path,latest.message.content[0].text]);
      if(e.input.path===inspectionOutput){
       assert.equal(session.isStreaming,true);
       await session.prompt(ownerText,{streamingBehavior:'followUp'});
       assert.ok(!manager.getBranch().some(row=>row.message?.role==='user'&&row.message.content[0].text===ownerText));
       offline.useToolOnce('write',{path:ownerOutput,content:'Owner write admitted'});
      }
     }
     return handlers.tool_call(e,ctx);
    }]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
    offline.useToolOnce('write',{path:inspectionOutput,content:'Inspection must not write'});
    await session.sendUserMessage(captured[0],{deliverAs:'followUp'});
    assert.deepEqual(toolCalls,[[inspectionOutput,captured[0]],[ownerOutput,ownerText]]);
    assert.ok(!fs.existsSync(inspectionOutput),'queuing the owner prompt does not permit the inspection write');
    const reopened=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root), branch=reopened.getBranch();
    const results=branch.filter(e=>e.message?.role==='toolResult').map(e=>e.message);
    assert.match(results[0].content[0].text,/Terminal check-in is read-only/);
    assert.ok(fs.existsSync(ownerOutput),`the accepted follow-up write ran: ${results[1].content[0].text}`);
    assert.equal(fs.readFileSync(ownerOutput,'utf8'),'Owner write admitted');
    const users=branch.filter(e=>e.message?.role==='user');
    assert.deepEqual(users.slice(-2).map(e=>e.message.content[0].text),[captured[0],ownerText]);
    assert.equal(users.filter(e=>e.message.content[0].text===ownerText).length,1);
    const confirmed=JSON.parse(fs.readFileSync(store,'utf8')).schedules[r.id];
    assert.equal(confirmed.status,'delivered');assert.equal(confirmed.deliveryEntryId,users.at(-2).id);
    assert.equal(session.isIdle,true);assert.equal(captured.length,1);assert.equal(logs.length,1);
    assert.equal(fallback.length+notices.length,0);
    return;
   }
   let reportDuring;
   if(refreshAfter){
    reportDuring={run:'new-3-in-inspection',reason:'refresh-error'};
    runner.extensions.push({path:'fixture-report-during-inspection',handlers:new Map([['context',[async()=>{
     await unbind.notify(reportDuring);
     assert.equal(await S.submitTerminalCheck(owner,session,reportDuring),'ineligible');
    }]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
   }
   if(jobWatchWrite){
    const blocked=p.join(root,'inspection-write.txt'), output=p.join(root,'job-watch-write.txt'), watched=p.join(root,'watched.txt');
    const passive='Passive Job Watch receipt during the inspection.';
    let appended=false, guardedWrites=0, sentWhileStreaming=false, delivery, sends=0, deferredCompaction;
    const runCompactionTimer=()=>{
     assert.equal(compactionTimers.size,1);
     const [[handle,resume]]=compactionTimers;compactionTimers.delete(handle);resume();
    };
    const polls=[];
    const jobs=require('../job-watch/runtime.cjs').createRuntime({send(message,options){
     sends++;
     sentWhileStreaming=session.isStreaming;
     if(jobWatchError)offline.failSubsequent();
     else if(jobWatchCompact)offline.useToolOnce('agent_compact',{});
     else offline.useToolOnce('write',{path:output,content:'Authorized Job Watch continuation'});
     delivery=session.sendCustomMessage(message,options);
    }},{schedule(fn){polls.push(fn);return fn;},cancel(){}});
    const ext={path:'fixture-job-watch-tool-admission',handlers:new Map([
     ['agent_before_settle',[async()=>{
      if(appended)return;
      appended=true;
      await session.sendCustomMessage({customType:'job-watch-completion',content:passive,display:true},{triggerTurn:false});
      offline.useToolOnce('write',{path:blocked,content:'Inspection must not write'});
      return {continue:true};
     }]],
     ['agent_settled',[()=>{
      if(!jobWatchCompact || deferredCompaction!==undefined || !compactionTimers.size)return;
      // The extension's earlier settle handler has already woken its timer,
      // but SDK settlement is still in progress when this timer fires.
      runCompactionTimer();
      deferredCompaction=compactionTimers.size===1;
     }]],
     ['tool_call',[e=>{
      if(e.input.path===blocked){
       assert.ok(manager.getBranch().some(row=>row.type==='custom_message' && row.content===passive));
       guardedWrites++;
       if(jobWatchBusy){
        assert.equal(session.isStreaming,true);
        fs.writeFileSync(watched,'Fixture completed during inspection');
        polls.shift()();
       }
      }
      return handlers.tool_call(e,ctx);
     }]],
    ]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()};
    runner.extensions.push(ext);
    jobs.attach(ctx);
    if(jobWatchError)global.setTimeout=(fn,ms,...args)=>{
     if([2000,4000,8000].includes(ms)){delays.push(ms);return realTimer(fn,0,...args);}
     return realTimer(fn,ms,...args);
    };
    try{
     const {details:{receiptId}}=jobs.watch(ctx,{file:{path:watched,state:'appears'},timeoutMinutes:1});
     await session.sendUserMessage(captured[0],{deliverAs:'followUp'});
     const inspection=manager.getBranch().findLast(e=>e.message?.role==='user');
     const afterInspection=JSON.parse(fs.readFileSync(store,'utf8'));
     assert.equal(afterInspection.schedules[r.id].deliveryEntryId,inspection.id);
     assert.deepEqual(afterInspection.recovery.works,work);
     assert.equal(guardedWrites,1);
     assert.ok(!fs.existsSync(blocked));
     assert.match(manager.getBranch().find(e=>e.message?.role==='toolResult').message.content[0].text,/Terminal check-in is read-only/);
     assert.ok(!(await handlers.tool_call({toolName:'read',input:{}},ctx)));
     assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true,'a passive receipt does not change admission after settlement');
     if(!jobWatchBusy)fs.writeFileSync(watched,'Fixture completed');
     if(!sentWhileStreaming){
      jobs.wake(ctx); // Real Job Watch wakes on agent_settled.
      assert.equal(polls.length,1);polls.shift()();
     }
     assert.ok(delivery,'the shipped runtime submitted its matched receipt');
     await delivery;
     if(jobWatchCompact){
      assert.equal(deferredCompaction,true,'compaction waits for SDK settlement');
      offline.useToolOnce('write',{path:output,content:'Authorized Job Watch continuation'});
      runCompactionTimer();
      for(let tries=0;!continuation && tries<200;tries++)await require('node:timers/promises').setTimeout(10);
      assert.ok(continuation,'agent_compact sent its continuation');
      await continuation;
      assert.equal(summaries,1);
     }
     jobs.wake(ctx); // Like the runtime's agent_settled listener.
     assert.equal(polls.length,1);polls.shift()();
     assert.equal(polls.length,0,'delivery reconciliation does not re-arm the completed watch');
     const branch=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root).getBranch();
     if(!jobWatchError){
      const result=branch.findLast(e=>e.message?.role==='toolResult').message;
      assert.ok(fs.existsSync(output),`Job Watch write should run: ${result.content[0].text}`);
      assert.equal(fs.readFileSync(output,'utf8'),'Authorized Job Watch continuation');
      assert.equal(branch.flatMap(e=>e.message?.content??[]).filter(c=>c.type==='toolCall'&&c.arguments.path===output).length,1);
     }
     if(jobWatchCompact){
      const resumes=branch.filter(e=>e.customType==='context-awareness-compaction-resume');
      assert.equal(resumes.length,1);assert.equal(branch.filter(e=>e.type==='compaction').length,1);
      const forged=p.join(root,'unmarked-resume-write.txt');
      offline.useToolOnce('write',{path:forged,content:'A matching message type is not authority'});
      await session.sendCustomMessage({customType:resumes[0].customType,content:resumes[0].content,display:true},{triggerTurn:true,deliverAs:'followUp'});
      assert.ok(!fs.existsSync(forged));
      assert.match(manager.getBranch().findLast(e=>e.message?.role==='toolResult').message.content[0].text,/Terminal check-in is read-only/);
     }
     assert.deepEqual(branch.filter(e=>e.message?.role==='user').slice(-2).map(e=>e.message.content[0].text),[prompt,captured[0]]);
     assert.equal(branch.filter(e=>e.type==='custom_message'&&e.details?.receiptId===receiptId).length,1);
     assert.equal(branch.filter(e=>e.type==='custom_message'&&e.content===passive).length,1);
     assert.equal(sends,1);
     assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true,'the exemption ends with the separate run');
     const after=JSON.parse(fs.readFileSync(store,'utf8'));
     const priorWork=Object.values(work)[0], currentWork=Object.values(after.recovery.works)[0];
     for(const field of ['workId','anchor','nextTask','consumed','state'])assert.equal(currentWork[field],priorWork[field],field);
     const pending=Object.values(after.schedules).filter(s=>s.status==='pending');
     if(jobWatchError){
      assert.deepEqual(delays,[2000,4000,8000]);
      assert.equal(pending.length,1,'failed receipt turn needs a durable wake for the still-active work');
      const [next]=pending;
      assert.equal(next.kind,'settle-inspection-v1');
      assert.deepEqual(await S.readTerminalCoverage(owner,session,next.incident.run),{status:'verified',id:next.id,dueAt:next.dueAt});
      assert.deepEqual(logs.map(({reason,status})=>[reason,status]),[['uncovered-work','durable'],['provider-error','durable']]);
     }else assert.ok(!pending.some(s=>s.kind==='settle-inspection-v1'),'successful continuation does not trigger terminal recovery');
     assert.equal(sentWhileStreaming,false,'a matched receipt starts its own run only after the inspection');
     assert.equal(session.isIdle,true);assert.equal(captured.length,1);assert.equal(submits,jobWatchError?2:1);assert.equal(logs.length,submits);
     assert.equal(fallback.length+notices.length,0);
    }finally{jobs.stop();global.setTimeout=realTimer;}
    return;
   }
   await session.sendUserMessage(captured[0],{deliverAs:'followUp'});
   await handlers.context({},ctx);await handlers.agent_settled({},ctx);
   const confirmed=JSON.parse(fs.readFileSync(store,'utf8'));assert.equal(confirmed.schedules[r.id].status,'delivered');assert.deepEqual(confirmed.recovery?.works,work);
   const reopened=sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root);
   assert.equal(reopened.getBranch().filter(e=>e.message?.content?.[0]?.text===captured[0]).length,1);
   assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);assert.equal(offline.calls(),refresh?1:sse?4*runs+1+Number(inTurnSwitch):2+2*Number(toolCompact));
   if(inTurnSwitch){assert.equal(switches,1);assert.deepEqual(confirmed.recovery.works,JSON.parse(before).recovery.works);}
   assert.equal(submits,incidents);assert.equal(logs.length,incidents);assert.equal(captured.length,1);assert.equal(notices.length,0);
   if(jobWatch){
    const completion={customType:'job-watch-completion',content:'Fixture job finished.',display:true};
    const readStore=()=>JSON.parse(fs.readFileSync(store,'utf8'));
    const pendingChecks=()=>Object.values(readStore().schedules).filter(s=>s.status==='pending');
    const reopen=()=>sdk.SessionManager.open(session.sessionFile,p.join(root,'sessions'),root).getBranch();
    const countCompletion=()=>reopen().filter(e=>e.type==='custom_message' && e.customType===completion.customType && e.content===completion.content).length;
    const exhaust=async send=>{
     const n=offline.calls();delays.length=0;offline.failSubsequent();
     global.setTimeout=(fn,ms,...args)=>{if([2000,4000,8000].includes(ms)){delays.push(ms);return realTimer(fn,0,...args);}return realTimer(fn,ms,...args);};
     try{await send();}finally{global.setTimeout=realTimer;}
     assert.deepEqual(delays,[2000,4000,8000]);assert.equal(offline.calls()-n,4);
     assert.equal(session.isIdle,true);
    };
    assert.deepEqual(pendingChecks(),[]);
    await exhaust(()=>session.sendCustomMessage(completion,{triggerTurn:true,deliverAs:'followUp'}));
    assert.equal(countCompletion(),1);
    assert.equal(reopen().findLast(e=>e.message?.role==='user').message.content[0].text,captured[0]);
    assert.equal(submits,2,'an independent Job Watch turn reaches scheduler admission even without a new user entry');
    assert.deepEqual(logs.map(({reason,status})=>[reason,status]),[['uncovered-work','durable'],['provider-error','durable']]);
    const checks=pendingChecks();assert.equal(checks.length,1);const [next]=checks;
    assert.equal(next.kind,'settle-inspection-v1');assert.equal(next.incident.branchEntry,manager.getLeafId());
    assert.ok(next.dueAt>Date.now() && next.dueAt<=Date.now()+300000);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,next.incident.run),{status:'verified',id:next.id,dueAt:next.dueAt});
    assert.deepEqual(readStore().recovery.works,work);
    const [h,wake]=[...timers].find(([,t])=>t.ms>5000);timers.delete(h);
    const offset=next.dueAt-wallNow();Date.now=()=>wallNow()+offset;await wake.fn();
    assert.equal(captured.length,2);
    assert.match(captured[1],/report current status only/i);
    assert.ok(!captured[1].includes(completion.content),'the check-in does not replay the receipt');
    let passiveAppended=false;
    runner.extensions.push({path:'fixture-checkin-with-passive-message',handlers:new Map([['context',[async()=>{
     assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);
     assert.equal(await handlers.tool_call({toolName:'read',input:{}},ctx),undefined);
     if(!passiveAppended){
      passiveAppended=true;
      await session.sendCustomMessage({...completion,content:'Passive receipt during inspection.'},{triggerTurn:false});
     }
    }]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()});
    await exhaust(()=>session.sendUserMessage(captured[1],{deliverAs:'followUp'}));
    const branch=reopen();
    assert.deepEqual(branch.filter(e=>e.message?.role==='user').slice(-3).map(e=>e.message.content[0].text),[prompt,...captured]);
    assert.equal(countCompletion(),1);
    assert.equal(branch.filter(e=>e.type==='custom_message'&&e.content==='Passive receipt during inspection.').length,1);
    const delivered=readStore().schedules[next.id];
    assert.equal(delivered.status,'delivered');assert.equal(delivered.deliveryEntryId,branch.findLast(e=>e.message?.role==='user').id);
    assert.deepEqual(readStore().recovery.works,work);
    assert.deepEqual(pendingChecks(),[],'a terminal failure in the check-in does not recurse');
    assert.equal(submits,2);assert.equal(logs.length,2);assert.equal(fallback.length+notices.length,0);
   }
   if(refreshAfter){
    assert.ok(!Object.values(confirmed.schedules).some(s=>s.incident?.run===reportDuring.run));
    const request={run:secondRefreshId,reason:'refresh-error'}, leaf=manager.getLeafId();
    const {loadExtensionFromFactory}=await import(url('extensions/loader.js'));
    let commands=0;
    const ext=await loadExtensionFromFactory(pi=>pi.registerCommand('fixture-refresh',{description:'Report a new host refresh failure',
     async handler(){commands++;await unbind.notify(request);}
    }),root,sdk.createEventBus(),sdk.createExtensionRuntime(),'<inline:refresh-failure-after-settlement>');
    runner.extensions.push(ext);
    await session.prompt('/fixture-refresh');
    await session.prompt('/fixture-refresh'); // Same host request is idempotent.
    assert.equal(commands,2);assert.equal(manager.getLeafId(),leaf,'slash command appends no user turn');
    assert.equal(submits,2,'fresh host failure reaches native admission once');assert.equal(logs.length,2);assert.equal(fallback.length+notices.length,0);
    const after=JSON.parse(fs.readFileSync(store,'utf8'));
    const checks=Object.values(after.schedules).filter(s=>s.status==='pending'&&s.kind==='settle-inspection-v1');
    assert.equal(checks.length,1);const [next]=checks;
    assert.equal(next.incident.run,secondRefreshId);assert.equal(next.incident.branchEntry,leaf);
    assert.ok(next.dueAt>Date.now() && next.dueAt<=Date.now()+300000);
    assert.deepEqual(await S.readTerminalCoverage(owner,session,secondRefreshId),{status:'verified',id:next.id,dueAt:next.dueAt});
    assert.deepEqual(after.schedules[later.details.id],confirmed.schedules[later.details.id],'the prior fallback is untouched');
    const [h,wake]=[...timers].find(([,t])=>t.ms>5000);timers.delete(h);
    const offset=next.dueAt-wallNow();Date.now=()=>wallNow()+offset;await wake.fn();
    assert.equal(captured.length,2);assert.ok(captured[1].includes(JSON.stringify(secondOutcomeFile)));assert.ok(!captured[1].includes(refreshId));
    assert.equal((await handlers.tool_call({toolName:'write',input:{}},ctx))?.block,true);
    await session.sendUserMessage(captured[1],{deliverAs:'followUp'});
    await handlers.context({},ctx);await handlers.agent_settled({},ctx);
    const final=JSON.parse(fs.readFileSync(store,'utf8'));
    assert.equal(final.schedules[next.id].status,'delivered');assert.deepEqual(final.recovery?.works,work);
    assert.equal(submits,2);assert.equal(captured.length,2);
   }
   if(rejectedKickoff){
    const remaining=confirmed.schedules[later.details.id];assert.equal(remaining.status,'pending');
    const [h,wake]=[...timers].find(([,t])=>t.ms>5000);timers.delete(h);
    clockShift=remaining.dueAt-Date.now();await wake.fn();
    assert.equal(captured.length,2);assert.match(captured[1],/preserved/);
    await session.sendUserMessage(captured[1],{deliverAs:'followUp'});
    await handlers.context({},ctx);await handlers.agent_settled({},ctx);
    const final=JSON.parse(fs.readFileSync(store,'utf8'));
    assert.equal(final.schedules[later.details.id].status,'delivered');
    assert.equal(offline.calls(),2);
    assert.deepEqual(manager.getBranch().filter(e=>e.message?.role==='user').map(e=>e.message.content[0].text),captured);
   }
  }
 }
 else if(scenario==='unavailable-dispose'){
  expectQuarantine=true;assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);const beforeReads=reads;
  session.dispose();disposed=true;
  assert.deepEqual(cleared,[fallback[0]],'session disposal clears the exact pending fallback');
  await fallback[0]();assert.equal(reads,beforeReads);assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,0);assert.equal(fs.readFileSync(store,'utf8'),before);
 }
 else{assert.equal(logs[0].status,'temporary');assert.equal(fallback.length,1);await fallback[0]();await fallback[0]();assert.equal(submits,1);assert.equal(writes,0);assert.equal(notices.length,1);assert.equal(fs.readFileSync(store,'utf8'),before);expectQuarantine=true;}
 }finally{Date.now=wallNow;if(previousHome===undefined)delete process.env.PI_HOME;else process.env.PI_HOME=previousHome;unbind?.();if(!disposed)session?.dispose();try{if(owner){if(expectQuarantine) await assert.rejects(S.closeSchedulerHost(owner),e=>e instanceof AggregateError && e.message==='Scheduler owner cleanup unavailable' && e.errors.length===1 && e.errors[0].message==='Scheduler storage unavailable; automatic recovery disabled.');else await S.closeSchedulerHost(owner);}}finally{fs.rmSync(root,{recursive:true,force:true});}}
});
