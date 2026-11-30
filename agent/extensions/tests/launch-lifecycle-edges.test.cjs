'use strict';
// Supplementary inert EventEmitter ordering/failure checks only. These are NOT
// native/process/ownership success evidence. Causal proof is the genuine test.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),{test}=require('node:test');
const cp=require('node:child_process');
for(const n of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[n]=()=>{throw Error('NO_CHILD_EFFECT');};
globalThis.fetch=()=>{throw Error('NO_NETWORK');};
const source=process.env.SOURCE_UNDER_TEST,root=process.env.CHECK_ROOT;
const launch=require(path.join(source,'agent/extensions/headless-coordinator/launch.cjs'));
const rows=[];
const original={open:fs.openSync,write:fs.writeFileSync,close:fs.closeSync};
const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:1000,maxTokens:100}));
const read=(dir,name)=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
const turn=()=>new Promise(setImmediate);
const unknownTree={status:'unknown',survivors:[],unknown:['unproven']};
const privateText='UNPUBLISHED_OWN_TEST_ERROR_TEXT';
let getterCalls=0;
function opaqueError(){const e=Error(privateText);Object.defineProperty(e,'code',{get(){getterCalls++;throw Error(privateText);}});return e;}
async function scenario(mode){
 let worker,handle,acquired=false,activated=false,releases=0,refusals=0,decision='pending',finishEnd,rejectStart,resolveStart,closed=false,stdoutEnded=false,stderrEnded=false,allowClose=false,currentCalls=0,callback=0;
 let admission,failedWrites=0,logCloses=0;
 const logFds=new Set();
 fs.openSync=function(file,...args){if(mode==='open-stderr'&&String(file).endsWith('prepare-bridge.stderr.log'))throw Object.assign(Error(privateText),{code:'EACCES'});const fd=original.open.call(this,file,...args);if(/prepare-bridge\.(stdout|stderr)\.log$/.test(String(file)))logFds.add(fd);return fd;};
 fs.closeSync=function(fd,...args){if(logFds.has(fd)){logCloses++;logFds.delete(fd);}return original.close.call(this,fd,...args);};
 fs.writeFileSync=function(file,...args){
  if(mode==='start-publication'&&String(file).endsWith('launch-tree-started.json'))throw Object.assign(Error(privateText),{code:'EIO'});
  if(mode==='failure-publication'&&String(file).endsWith('launch-failed.json')&&failedWrites++===0)throw Object.assign(Error(privateText),{code:'EACCES'});
  return original.write.call(this,file,...args);
 };
 try{
  admission=launch.launchRequest({level:2,task:'Inert public launch ordering check only.',cwd:process.env.CHECK_WORKSPACE,sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],publicModels:models,ownerSessionFile:path.join(root,'own-session.jsonl')},{onClosure(){callback++;},loadOwnership:async()=>({
   prepareOwnedWorker(command,args,options,recorder,beforeCreate){
    assert.equal(options.windowsHide,true);assert.deepEqual(options.stdio,['ignore','pipe','pipe']);
    worker=new EventEmitter();worker.stdout=new PassThrough();worker.stderr=new PassThrough();
    Object.defineProperty(worker,'pid',{get(){assert.equal(acquired,true,'NO_PRE_PUBLIC_PID_ACCESS');return undefined;}});
    const started=new Promise((resolve,reject)=>{resolveStart=resolve;rejectStart=reject;});
    const ended=new Promise(resolve=>{finishEnd=resolve;});
    handle={worker,started,ended,refuseCreation(){refusals++;if(decision==='released')return 'too-late';decision='refused';return 'accepted';}};
    const maybeClose=()=>{if(activated&&allowClose&&stdoutEnded&&stderrEnded&&!closed){closed=true;worker.emit('close',0,null);finishEnd();}};
    worker.stdout.once('end',()=>{stdoutEnded=true;maybeClose();});worker.stderr.once('end',()=>{stderrEnded=true;maybeClose();});
    const tracker={current(){assert.equal(acquired,true,'NO_PRE_PUBLIC_TRACKER_READ');currentCalls++;if(mode==='snapshot'&&currentCalls>1)throw Object.assign(Error(privateText),{code:'EIO'});return structuredClone(unknownTree);}};
    const release=()=>{if(decision==='refused')return;decision='released';releases++;assert.equal(activated,true);assert.ok(worker.listenerCount('close')>0);assert.ok(worker.stdout.listenerCount('data')>0);assert.ok(worker.stderr.listenerCount('data')>0);acquired=true;resolveStart(worker);};
    recorder.observerAcquiring();
    if(mode==='callback-reverse'){beforeCreate(release);recorder.attachOwnership(tracker);}else{recorder.attachOwnership(tracker);beforeCreate(release);}
    if(mode==='listener'){const on=worker.stdout.on;worker.stdout.on=function(event,...rest){if(event==='data')throw opaqueError();return on.call(this,event,...rest);};}
    if(mode==='close-listener'){const once=worker.once;worker.once=function(event,...rest){if(event==='close')throw opaqueError();return once.call(this,event,...rest);};}
    worker.complete=()=>{allowClose=true;worker.stdout.end();worker.stderr.end();maybeClose();};
    return handle;
   },
   activateOwnedWorker(child){assert.equal(child,worker);activated=true;if(['unknown-rejection','failure-publication'].includes(mode))rejectStart(opaqueError());}
  })});
  // Suppress only the downstream startup check: no fake context/model/API.
  fs.mkdirSync(path.join(admission.runDir,'run'));fs.writeFileSync(path.join(admission.runDir,'run/started.json'),'{}');
  await turn();await turn();
  if(mode==='open-stderr'){
   const failure=read(admission.runDir,'launch-failed.json');assert.equal(failure.stage,'open-stderr');assert.equal(failure.ownedHandleReturned,false);assert.equal(logCloses,1);assert.equal(logFds.size,0);rows.push({mode,pass:true,failure});return;
  }
  assert.equal(activated,true);
  assert.equal(releases,['listener','close-listener'].includes(mode)?0:1);
  if(['listener','close-listener'].includes(mode)){
   // Signaling only: never manufacture start rejection, close or ended for a
   // withheld acquisition. A refusal request alone must NOT publish settlement.
   assert.equal(refusals,1);assert.equal(decision,'refused');assert.equal(closed,false);
   assert.equal(fs.existsSync(path.join(admission.runDir,'launch-lifecycle.json')),false);
   assert.equal(logCloses,0);assert.equal(logFds.size,2);
   const failure=read(admission.runDir,'launch-failed.json');
   assert.equal(failure.stage,mode==='listener'?'attach-stdout':'observe-completion');
   assert.equal(failure.rejectionCategory,'UNKNOWN');
   assert.ok(!JSON.stringify(failure).includes(privateText));
   rows.push({mode,pass:true,kind:'refusal-signaling-only-unsettled',refusals,releases,failure});return;
  }
  worker.emit('exit',0,null);
  assert.equal(logCloses,0,'ROOT_EXIT_MUST_NOT_CLOSE_LOGS');
  worker.stdout.write('late stdout tail');worker.stderr.write('late stderr tail');
  worker.complete();
  await turn();await turn();await turn();
  const lifecycle=read(admission.runDir,'launch-lifecycle.json');
  assert.equal(lifecycle.handleSettled,true);assert.equal(lifecycle.resourcesReleased,true);assert.equal(lifecycle.closure,'UNKNOWN');assert.equal(callback,0);assert.equal(logCloses,2);assert.equal(logFds.size,0);
  assert.equal(worker.stdout.listenerCount('data'),0);assert.equal(worker.stderr.listenerCount('data'),0);assert.equal(worker.listenerCount('error'),0);
  if(mode!=='listener')assert.equal(fs.readFileSync(path.join(admission.runDir,'prepare-bridge.stdout.log'),'utf8'),'late stdout tail');
  assert.equal(fs.readFileSync(path.join(admission.runDir,'prepare-bridge.stderr.log'),'utf8'),'late stderr tail');
  if(['normal','callback-reverse'].includes(mode)){assert.equal(lifecycle.firstFailure,undefined);assert.ok(fs.existsSync(path.join(admission.runDir,'launch-tree-started.json')));}
  if(mode==='snapshot'){assert.equal(lifecycle.snapshotState,'FAILED');assert.equal(lifecycle.snapshotFailed,true);assert.deepEqual(read(admission.runDir,'launch-tree-closed.json').processTree,unknownTree);assert.equal(lifecycle.firstFailure.stage,'closure-snapshot');}
  if(mode==='start-publication')assert.equal(lifecycle.firstFailure.stage,'start-receipt');
  if(['unknown-rejection','failure-publication'].includes(mode)){assert.equal(lifecycle.firstFailure.stage,'owned-start');assert.equal(lifecycle.firstFailure.errorCode,'UNKNOWN');assert.equal(lifecycle.firstFailure.rejectionMetadata,'NO_ALLOWLISTED_REJECTION_METADATA');assert.equal(lifecycle.firstFailure.milestones.startSucceeded,false);assert.deepEqual(read(admission.runDir,'launch-failed.json'),lifecycle.firstFailure);}
  if(mode==='failure-publication')assert.equal(lifecycle.publicationFailed,true);
  if(lifecycle.firstFailure){assert.equal(refusals,1);assert.equal(lifecycle.refusalDecision,'TOO_LATE');}
  const status=await launch.status(admission.runDir,admission.launchId,path.join(root,'own-session.jsonl'));
  assert.match(status.cleanup.wholeLaunch,/unknown/);assert.equal(status.lifecycle.handleSettled,true);assert.equal(status.startup,'not-confirmed');
  assert.ok(!JSON.stringify(lifecycle).includes(privateText));assert.ok(!JSON.stringify(status).includes(privateText));
  rows.push({mode,pass:true,releases,logCloses,lifecycle});
 }finally{fs.openSync=original.open;fs.writeFileSync=original.write;fs.closeSync=original.close;}
}
test('inert ordering guards and bounded publication failures',async()=>{
 try{await scenario('normal');await scenario('callback-reverse');await scenario('snapshot');await scenario('start-publication');await scenario('unknown-rejection');await scenario('failure-publication');await scenario('listener');await scenario('close-listener');await scenario('open-stderr');assert.equal(getterCalls,0);}
 finally{fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({kind:'supplementary-inert-ordering-only',rows,getterCalls},null,2),{flag:'wx'});}
});
process.once('beforeExit',()=>fs.writeFileSync(path.join(root,'natural.json'),JSON.stringify({argv:process.argv,pid:process.pid,resources:process.getActiveResourcesInfo()},null,2),{flag:'wx'}));
