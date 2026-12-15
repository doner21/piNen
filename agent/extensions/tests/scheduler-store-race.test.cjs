'use strict';
// Two already-admitted cancellation mutations, a changed route epoch and real
// restricted storage. No running window, clock, provider or shared namespace.
const { test } = require('node:test');
const assert=require('node:assert/strict'), fs=require('node:fs'), fsp=require('node:fs/promises');
const os=require('node:os'),p=require('node:path'),{createHash}=require('node:crypto');
const S=require('../agent-scheduler/store-owner.cjs');
async function setup(t, beforeBind){
 const root=fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(),'scheduler-race-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const l=await S.createFreshSchedulerLaunch(root), dir=S.createFreshSchedulerNamespace(l.capability), req=p.join(l.directory,'request.json');
 fs.writeFileSync(req,JSON.stringify({folder:root,launchDir:l.directory,agentDir:dir,nonce:'fixture'}));
 S.sealSchedulerLaunch(l.capability,req,__filename);const owner=S.claimSchedulerHost(req),a=S.createSchedulerHostAdapter(owner);
 const entry=fs.realpathSync(require.resolve('../agent-scheduler/index.ts')), stat=fs.statSync(entry,{bigint:true}), hash=createHash('sha256').update(fs.readFileSync(entry)).digest('hex');
 const pin={entry,sha256:hash},grant=a.beforeLoad({entry,kind:'file',sha256:hash,physical:{dev:String(stat.dev),ino:String(stat.ino)},dependencies:JSON.stringify({mode:'source',loader:pin,jiti:pin,aliases:[]})},{});
 const id='fixture',file=p.join(root,'fixture.jsonl'),manager={getSessionId:()=>id,getSessionFile:()=>file,getCwd:()=>root,getBranch:()=>[]};
 beforeBind?.({grant,dir,entry,manager,root,file});
 const runner={createContext:()=>({cwd:root,sessionManager:manager})},session={sessionManager:manager,extensionRunner:runner,sessionId:id,sessionFile:file};
 S.attachSchedulerRuntime(owner,{session});a.bindGeneration(grant,{id,file,manager,extensionManager:manager,runner,session});
 const io=S.guardedSchedulerFileSystem(fsp),store=p.join(dir,'scheduler.json');fs.writeFileSync(store,JSON.stringify({version:1,nextSeq:3,schedules:{a:{status:'pending'},b:{status:'pending'}}}));
 return {owner,dir,io,store,session,run:(body,forward=()=>{})=>S.runSchedulerStorage(grant,dir,manager,body,forward)};
}
test('private settle notification reaches only its exact active session and discloses no provider error text',async t=>{
 const seen=[];const f=await setup(t,({grant})=>S.registerSettleReceiver(grant,e=>{seen.push(e);return 'accepted';}));
 const event={run:'fixture-run', reason:'settle-error', errorMessage:'private diagnostic'};
 assert.equal(await S.notifySchedulerSettled(f.owner,{},event),'unavailable');
 assert.equal(await S.notifySchedulerSettled(f.owner,f.session,{...event,reason:'intermediate-retry'}),'unavailable');
 assert.equal(await S.notifySchedulerSettled(f.owner,f.session,event),'accepted');assert.equal(await S.readTerminalCoverage(f.owner,f.session,event.run),undefined,'callback acceptance is not proof');assert.deepEqual(seen,[{run:'fixture-run',reason:'settle-error'}]);
 await S.closeSchedulerHost(f.owner);assert.equal(await S.notifySchedulerSettled(f.owner,f.session,event),'unavailable');assert.equal(seen.length,1);
});
function barrier(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
for(const boundary of ['store read','before temp acquisition','committed cancel rearm','schedule publication'])test(`registered model_select at ${boundary} and two tool cancellations leave exactly one armed timer for the surviving schedules`,async t=>{
 const vm=require('node:vm'),ts=require('typescript'),handlers={},timers=new Map(),entered=barrier(),release=barrier();let tool,ctx,stall=false,arms=0,clockOffset=0;const sends=[];let dispatch;
 const clock=class extends Date {static now(){return Date.now()+clockOffset;}};
 const f=await setup(t,({grant,dir,entry,manager,root,file})=>{
  async function pause(){stall=false;entered.resolve();await release.promise;}
  const io={...fsp,async rename(from,to){if(stall && boundary==='schedule publication' && to===p.join(dir,'scheduler.json'))await pause();return fsp.rename(from,to);},async readFile(name,...args){const value=await fsp.readFile(name,...args);if(stall && name===p.join(dir,'scheduler.json') && (boundary==='store read' || (boundary==='committed cancel rearm' && Object.values(JSON.parse(value).schedules).some(r=>r.status==='cancelled'))))await pause();return value;},async mkdir(name,...args){const value=await fsp.mkdir(name,...args);if(stall && boundary==='before temp acquisition' && name===dir && new Error().stack?.includes('writeStoreAtomic'))await pause();return value;}};
  const context=vm.createContext({exports:{},__filename:entry,process,console,Date:clock,require(name){if(name==='node:fs')return {...fs,promises:io};if(name==='@earendil-works/pi-ai')return {StringEnum:()=>({})};if(name==='@earendil-works/pi-coding-agent')return {getAgentDir:()=>dir};if(name==='typebox')return {Type:new Proxy({},{get:()=>()=>({})})};return require(name);},setTimeout(fn,ms){const h={};timers.set(h,{fn,ms});if(ms>5000)arms++;return h;},clearTimeout(h){timers.delete(h);}});
  vm.runInContext(ts.transpileModule(fs.readFileSync(entry,'utf8')+'\nglobalThis.register=registerAgentScheduler;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
  ctx={sessionManager:manager,cwd:root,hasUI:false,isIdle:()=>true,model:{provider:'fixture',id:'first'}};fs.writeFileSync(file,'');
  context.register({events:{on(){},emit(){}},on(n,cb){handlers[n]=cb;},registerTool(t){tool=t;},registerCommand(){},appendEntry(){},sendUserMessage(text,options){sends.push({text,mode:options.deliverAs});dispatch(text,options);}},{},dir,grant);
 });
 fs.writeFileSync(f.store,JSON.stringify({version:1,nextSeq:1,schedules:{}}));
 await handlers.session_start({reason:'startup'},ctx);
 const exec=params=>tool.execute('id',params,undefined,undefined,ctx);
 const ids=[];for(const minutes of [3,6]){const res=await exec({action:'schedule',message:'fixture',delayMinutes:minutes,targetSessionFile:'current'});ids.push(res.details.id);}
 const stored=()=>JSON.parse(fs.readFileSync(f.store,'utf8')).schedules;
 const fireEarliest=async id=>{
  dispatch=()=>{};
  const armed=[...timers.values()].filter(t=>t.ms>5000);
  assert.equal(armed.length,1);
  assert.equal((await exec({action:'get',id})).details.id,id);
  clockOffset=stored()[id].dueAt-Date.now()+1;
  await armed[0].fn();
  assert.equal(sends.length,1);assert.ok(sends[0].text.includes(`Schedule: #${id}`));
  assert.equal(stored()[id].status,'delivering');
 };
 if(boundary==='schedule publication'){
  stall=true;const create=exec({action:'schedule',message:'earliest',delayMinutes:1,targetSessionFile:'current'});
  await entered.promise;ctx.model={provider:'fixture',id:'second'};
  try{await handlers.model_select({},ctx);assert.ok([...timers.values()].some(t=>t.ms>120000));}finally{release.resolve();}
  const created=await create;const records=Object.values(JSON.parse(fs.readFileSync(f.store)).schedules);
  assert.equal(records.filter(r=>r.message==='earliest' && r.id===created.details.id && r.status==='pending').length,1);
  const armed=[...timers.values()].filter(t=>t.ms>5000);assert.equal(armed.length,1);
  assert.ok(armed[0].ms<=60000,'timer must reflect the newly committed one-minute wake');assert.equal(sends.length,0);
  await fireEarliest(created.details.id);assert.ok(ids.every(id=>stored()[id].status==='pending'));
  await handlers.session_shutdown({},ctx);await S.closeSchedulerHost(f.owner);return;
 }
 stall=true;const first=exec({action:'cancel',id:ids[0]});await entered.promise;
 if(boundary==='committed cancel rearm'){
  const joined=Promise.allSettled([first]);ctx.model={provider:'fixture',id:'second'};const change=handlers.model_select({},ctx);release.resolve();await change;
  const [cancel]=await joined;const list=await exec({action:'list',status:'pending'});
  assert.equal(list.details.count,1);assert.equal(cancel.status,'fulfilled');assert.equal(cancel.value.details.id,ids[0]);
  assert.equal(stored()[ids[0]].status,'cancelled');assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1);
  await fireEarliest(ids[1]);
  await handlers.session_shutdown({},ctx);await S.closeSchedulerHost(f.owner);return;
 }
 const second=exec({action:'cancel',id:ids[1]});const both=Promise.allSettled([first,second]);ctx.model={provider:'fixture',id:'second'};
 arms=0;const change=handlers.model_select({},ctx);release.resolve();await change;
 const results=await both;assert.deepEqual(results.map(r=>r.reason?.code),['SCHEDULER_STALE_BEFORE_COMMIT','SCHEDULER_STALE_BEFORE_COMMIT']);
 assert.equal(arms,1);assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1);
 assert.equal((await exec({action:'list',status:'pending'})).details.count,2);assert.equal(fs.existsSync(p.join(f.dir,'scheduler.lock')),false);
 // The private signal may reuse an already armed exact-target wake, but the
 // later schedule alone is outside the five-minute window and cannot verify it.
 const before=fs.readFileSync(f.store,'utf8'),signal={run:'post-run-1',reason:'provider-error'};
 assert.equal(await S.notifySchedulerSettled(f.owner,f.session,signal),'accepted');
 assert.equal(fs.readFileSync(f.store,'utf8'),before);assert.equal(arms,1);
 await exec({action:'cancel',id:ids[0]});
 assert.equal(await S.notifySchedulerSettled(f.owner,f.session,{...signal,run:'post-run-2'}),'unavailable');
 // An established ordinary user turn with eligible outstanding work is different
 // from the empty branch above. Repeated terminal notices must add only one
 // near-term record without cancelling the user's six-minute wake.
 const anchor='fixture-user-entry';const branch=[{type:'message',id:anchor,message:{role:'user',content:[{type:'text',text:'fixture task'}]}}];
 ctx.sessionManager.getBranch=()=>branch;ctx.thinkingLevel='high';ctx.mode='tui';ctx.hasUI=true;ctx.hasPendingMessages=()=>false;
 await handlers.context({},ctx);
 await exec({action:'work',workState:'active',nextTask:'finish fixture task',worker:'none',mutation:'clear'});
 const incident={run:'post-run-3',reason:'provider-error'},start=Date.now();
 const receipts=await Promise.all([S.notifySchedulerSettled(f.owner,f.session,incident),S.notifySchedulerSettled(f.owner,f.session,incident)]);
 const pending=Object.values(JSON.parse(fs.readFileSync(f.store)).schedules).filter(r=>r.status==='pending');
 const bounded=pending.filter(r=>r.id!==ids[1] && r.targetSessionFile===f.session.sessionFile && r.dueAt>=start && r.dueAt<=Date.now()+300000);
 assert.equal(bounded.length,1,'a missing five-minute check-in must be persisted exactly once');
 assert.ok(pending.some(r=>r.id===ids[1]),'existing ordinary wake retained');assert.deepEqual(receipts,['accepted','accepted']);
 const receiptBytes=fs.readFileSync(f.store,'utf8');
 assert.deepEqual(await S.readTerminalCoverage(f.owner,f.session,incident.run),{status:'verified',id:bounded[0].id,dueAt:bounded[0].dueAt});
 assert.equal(await S.readTerminalCoverage(f.owner,f.session,'other-run'),undefined);
 assert.equal(await S.readTerminalCoverage(f.owner,{},incident.run),undefined);
 assert.equal(fs.readFileSync(f.store,'utf8'),receiptBytes,'receipt inspection cannot change the store');
 assert.equal(bounded[0].kind,'settle-inspection-v1');assert.deepEqual(bounded[0].incident,{run:incident.run,sessionId:'fixture',branchEntry:anchor,statusRoute:JSON.stringify(['fixture','second',null,null,'high'])});
 assert.equal([...timers.values()].filter(t=>t.ms>5000).length,1,'single surviving timer');
 // Accepted inspection input must stay read-only even without an in-memory claim.
 branch.push({id:'receipt',type:'message',message:{role:'user',content:[{type:'text',text:`[Agent Scheduler Wake-Up]\nSchedule: #${bounded[0].id} (fixture)`}]}});
 assert.equal((await handlers.tool_call({toolName:'bash',input:{command:'fixture'},toolCallId:'deny'},ctx)).block,true);
 assert.equal(await handlers.tool_call({toolName:'read',input:{},toolCallId:'allow'},ctx),undefined);
 const priorBytes=fs.readFileSync(f.store,'utf8');
 await assert.rejects(exec({action:'cancel',id:ids[1]}),/only read-only scheduler inspect/);
 assert.equal(await S.notifySchedulerSettled(f.owner,f.session,{run:'inspection-run',reason:'settle-error'}),'unavailable');
 assert.equal(fs.readFileSync(f.store,'utf8'),priorBytes,'inspection-only entry neither cancels nor books recursive coverage');
 branch.pop(); // leave the originally authorised branch at the delivery boundary
 // Use the installed SDK, not hand-appended receipt JSON, for persistence and reopen.
 const sdkRoot=process.env.PI_WINDOW_SDK_ROOT || p.resolve(__dirname,'../../runtime/node_modules/@earendil-works/pi-coding-agent');
 const {SessionManager,CURRENT_SESSION_VERSION}=await import(require('node:url').pathToFileURL(p.join(sdkRoot,'dist/core/session-manager.js')).href);
 const file=f.session.sessionFile,sessionDir=p.dirname(file),stamp=new Date().toISOString();
 assert.equal(fs.statSync(file).size,0); // only the disposable fixture file
 fs.writeFileSync(file,[{type:'session',version:CURRENT_SESSION_VERSION,id:f.session.sessionId,cwd:ctx.cwd,timestamp:stamp},
  {...branch[0],parentId:null,timestamp:stamp}].map(x=>JSON.stringify(x)).join('\n')+'\n');
 const writer=SessionManager.open(file,sessionDir,ctx.cwd);
 assert.equal(writer.getSessionId(),f.session.sessionId);assert.equal(writer.getBranch().at(-1).id,anchor);
 const offline=await require('./fixture-terminal-sdk.cjs')(sdkRoot,writer,ctx.cwd);t.after(()=>offline.session.dispose());
 let delivery;dispatch=(text,options)=>{delivery=offline.session.sendUserMessage(text,options);delivery.catch(()=>{});};
 const due=[...timers.values()].find(t=>t.ms>5000);clockOffset=bounded[0].dueAt-Date.now()+1;
 await due.fn();assert.equal(sends.length,1,'timer dispatches a single follow-up');assert.equal(sends[0].mode,'followUp');
 assert.equal(stored()[bounded[0].id].status,'delivering','send callback does not confirm delivery');
 await assert.rejects(exec({action:'cancel',id:ids[1]}),/only read-only scheduler inspect/);
 await delivery;assert.equal(offline.calls(),1,'one offline SDK turn');
 const reopened=SessionManager.open(file,sessionDir,ctx.cwd);assert.equal(reopened.getSessionFile(),file);
 const history=reopened.getBranch();assert.ok(history.some(e=>e.id===anchor));
 const receiptsOnDisk=history.filter(e=>e.type==='message' && e.message.role==='user' && e.message.content[0]?.text===sends[0].text);assert.equal(receiptsOnDisk.length,1);
 assert.equal(history.at(-1).message.stopReason,'stop');
 ctx.sessionManager.getBranch=()=>reopened.getBranch();
 await handlers.agent_settled({},ctx);assert.equal(stored()[bounded[0].id].status,'delivered','exact appended entry confirms claim');
 assert.equal(stored()[ids[1]].status,'pending');assert.equal(sends.length,1);
 await handlers.session_shutdown({},ctx);await S.closeSchedulerHost(f.owner);
});
test('route changes while one cancel holds lock and another is queued: neither commits or quarantines healthy owner',async t=>{
 const f=await setup(t),reached=barrier(),resume=barrier();let epoch=0, commits=0;
 const cancel=(id,held)=>f.run(()=>S.serializeSchedulerMutation(async()=>{
  const lock=p.join(f.dir,'scheduler.lock'), h=await f.io.open(lock,'wx');
  try{const s=JSON.parse(await f.io.readFile(f.store,'utf8'));if(held){reached.resolve();await resume.promise;}S.assertStorage();
   s.schedules[id].status='cancelled'; const tmp=f.store+'.fixture.tmp';await f.io.writeFile(tmp,JSON.stringify(s));await f.io.rename(tmp,f.store);commits++;
  }finally{await h.close();await f.io.unlink(lock);}
 }),()=>epoch===0 ? undefined : false);
 const first=cancel('a',true);await reached.promise;const second=cancel('b',false);const joined=Promise.allSettled([first,second]);epoch++;resume.resolve();
 const results=await joined;assert.deepEqual(results.map(r=>r.status),['rejected','rejected']);assert.equal(commits,0);
 const read=await f.run(()=>f.io.readFile(f.store,'utf8'));assert.deepEqual(Object.values(JSON.parse(read).schedules).map(x=>x.status),['pending','pending']);
 assert.deepEqual(results.map(r=>r.reason.code),['SCHEDULER_STALE_BEFORE_COMMIT','SCHEDULER_STALE_BEFORE_COMMIT']);assert.equal(fs.existsSync(p.join(f.dir,'scheduler.lock')),false);
 await S.closeSchedulerHost(f.owner);
});
test('an epoch change after rename never means that cancellation can be replayed',async t=>{
 const f=await setup(t);let old=false;await assert.rejects(f.run(()=>S.serializeSchedulerMutation(async()=>{
  const lock=p.join(f.dir,'scheduler.lock'),h=await f.io.open(lock,'wx');
  try{const s=JSON.parse(await f.io.readFile(f.store,'utf8'));s.schedules.a.status='cancelled';const tmp=f.store+'.fixture.tmp';await f.io.writeFile(tmp,JSON.stringify(s));await f.io.rename(tmp,f.store);old=true;S.assertStorage();}
  finally{await h.close();await f.io.unlink(lock);}
 }),()=>old?false:undefined),e=>e.code!=='SCHEDULER_STALE_BEFORE_COMMIT');
 assert.equal(JSON.parse(fs.readFileSync(f.store)).schedules.a.status,'cancelled');await assert.rejects(f.run(()=>S.assertStorage()));await assert.rejects(S.closeSchedulerHost(f.owner));
});
test('changed sealed request identity is not a clean epoch refusal',async t=>{
 const f=await setup(t),req=p.join(p.dirname(f.dir),'request.json');await assert.rejects(f.run(()=>S.serializeSchedulerMutation(async()=>{
  fs.renameSync(req,req+'.original');fs.copyFileSync(req+'.original',req);S.assertStorage();
 })),e=>e.code!=='SCHEDULER_STALE_BEFORE_COMMIT');await assert.rejects(f.run(()=>S.assertStorage()));await assert.rejects(S.closeSchedulerHost(f.owner));
});
test('a corrupt store still quarantines the restricted owner',async t=>{
 const f=await setup(t);fs.writeFileSync(f.store,'{');await assert.rejects(f.run(()=>f.io.readFile(f.store,'utf8')));await assert.rejects(f.run(()=>S.assertStorage()));await assert.rejects(S.closeSchedulerHost(f.owner));
});
