'use strict';
// Genuine PRE-NATIVE errors through launchRequest first. Supplementary negative
// event captures below are NOT real observer startup/ownership/closure proof.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const {createRequire,syncBuiltinESMExports,stripTypeScriptTypes}=require('node:module');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),{AsyncResource}=require('node:async_hooks');
const cp=require('node:child_process'),net=require('node:net');
let effects=0,getters=0;
for(const n of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[n]=()=>{effects++;throw Error('CHILD_DENIED');};
net.createServer=()=>{effects++;throw Error('REAL_SOCKET_DENIED');};
for(const n of ['readFileSync','statSync','lstatSync','openSync','existsSync','accessSync','realpathSync']){
 const original=fs[n];const guarded=function(file,...args){if(/[\\/]native(?:[\\/]|$)/i.test(String(file))){effects++;throw Error('NATIVE_IO_DENIED');}return original.call(this,file,...args);};
 if(original.native)guarded.native=function(file,...args){if(/[\\/]native(?:[\\/]|$)/i.test(String(file))){effects++;throw Error('NATIVE_IO_DENIED');}return original.native.call(this,file,...args);};fs[n]=guarded;
}
syncBuiltinESMExports();globalThis.fetch=()=>{effects++;throw Error('NETWORK_DENIED');};
const source=process.env.SOURCE_UNDER_TEST,root=process.env.CHECK_ROOT,rows=[];
const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:1000,maxTokens:100}));
const turn=()=>new Promise(setImmediate),secret='PRIVATE_CAUSE_MUST_NOT_APPEAR';
async function genuine(){
 const cli='C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js';
 const own=await createRequire(cli)('jiti')(cli,{interopDefault:true,fsCache:false,moduleCache:false}).import(path.join(source,'pi-orchestrator-extension/src/worker-ownership.ts'));
 const launch=require(path.join(source,'agent/extensions/headless-coordinator/launch.cjs'));
 for(const kind of ['foreign-code','accessor-code','errno']){
  const error=Object.assign(Error(secret),{cause:{token:secret},errno:-13});
  if(kind==='accessor-code')Object.defineProperty(error,'code',{get(){getters++;throw Error(secret);}});
  else error.code=kind==='foreign-code'?'OWNERSHIP_UNSUPPORTED_LAUNCH':'EACCES';
  let handle,rejection,closed;
  const admitted=launch.launchRequest({level:2,task:'Offline genuine pre-native acquisition error only.',cwd:process.env.CHECK_WORKSPACE,sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],ownerSessionFile:path.join(root,'own-session.jsonl'),publicModels:models},{loadOwnership:async()=>({
   prepareOwnedWorker(command,args,options,recorder,beforeCreate){
    // Throw the original Error from ordinary launch-input evaluation, before
    // source selection/listen/spawn. Never wrap, rewrite errno, or forge hello.
    Object.defineProperty(options,'shell',{get(){throw error;}});
    handle=own.prepareOwnedWorker(command,args,options,recorder,beforeCreate);
    handle.started.catch(e=>{rejection=e;});handle.worker.once('close',(code,signal)=>{closed={code,signal};});return handle;
   },activateOwnedWorker:own.activateOwnedWorker
  })});
  await turn();await turn();await turn();
  const read=name=>JSON.parse(fs.readFileSync(path.join(admitted.runDir,name),'utf8'));
  const first=read('launch-failed.json'),lifecycle=read('launch-lifecycle.json');
  assert.equal(rejection,error);assert.equal(error.errno,-13);assert.equal(error.cause.token,secret);
  assert.equal(first.rejectionOrigin,'UNKNOWN');assert.equal(first.rejectionCategory,'UNKNOWN');
  assert.equal(first.errorCode,kind==='accessor-code'?'UNKNOWN':error.code);
  assert.equal(first.monitorStartup.validation,'UNKNOWN');assert.equal(first.monitorStartup.acceptedConnection,false);
  assert.equal(first.monitorStartup.acceptedHello,false);assert.equal(first.monitorStartup.exitObserved,false);
  assert.equal(first.monitorStartup.exitCode,null);assert.equal(first.closure,'UNKNOWN');
  assert.deepEqual(lifecycle.firstFailure,first);assert.equal(lifecycle.resourcesReleased,true);assert.equal(lifecycle.closure,'UNKNOWN');
  assert.equal(first.monitorStartup.reason,'UNKNOWN');assert.equal(lifecycle.monitorStartup.reason,'local-refusal');
  assert.deepEqual(closed,{code:null,signal:null});assert.equal(Object.isFrozen(handle.monitorSnapshot()),true);
  const status=await launch.status(admitted.runDir,admitted.launchId,path.join(root,'own-session.jsonl'));
  assert.deepEqual(status.monitorStartup,lifecycle.monitorStartup);
  assert.ok(!JSON.stringify({first,lifecycle,status}).includes(secret));
  rows.push({kind,genuinePreNative:true,originalErrorIdentity:true,originalErrno:true,first,lifecycle});
 }
}
async function negativeEvents(label,injectedCode){
 const refused=label.startsWith('refused-'),kind=label.replace(/^refused-/,'');
 const code=fs.readFileSync(path.join(source,'pi-orchestrator-extension/src/worker-ownership.ts'),'utf8');
 const context=vm.createContext({process:{platform:'win32',env:{},cwd:()=> 'C:\\inert'},queueMicrotask,Buffer});
 const synthetic=values=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context});
 const server=new EventEmitter();server.listening=false;server.listen=(_name,ready)=>{server.listening=true;queueMicrotask(ready);};server.close=()=>{server.listening=false;};
 const helper=Object.assign(new EventEmitter(),{pid:77,stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough()});
 let ready;const acquired=new Promise(r=>{ready=r;});const opaque=Symbol('NO_NATIVE_BYTES');
 const modules={
  'node:events':synthetic({EventEmitter}),'node:async_hooks':synthetic({AsyncResource}),'node:stream':synthetic({PassThrough}),
  'node:path':synthetic({default:path.win32}),'node:url':synthetic({fileURLToPath:()=> 'C:\\inert\\src\\worker-ownership.ts'}),
  'node:fs':synthetic({readFileSync:()=>opaque}),
  'node:crypto':synthetic({randomUUID:()=> 'NOT_AUTH',createHash:()=>({update(v){assert.equal(v,opaque);return this;},digest:()=> '0'.repeat(64)})}),
  'node:net':synthetic({createServer:()=>server}),
  './observer-launch-inputs.cjs':synthetic({spawnObserver:()=>{queueMicrotask(ready);return helper;}}),
  './process-generation':synthetic({NativeJobTracker:class {constructor(){throw Error('NO_POSITIVE_OWNERSHIP_ALLOWED');}}})
 };
 const product=new vm.SourceTextModule(stripTypeScriptTypes(code),{context,initializeImportMeta(m){m.url='file:///inert/worker-ownership.ts';}});
 await product.link(name=>{assert.ok(modules[name],name);return modules[name];});await product.evaluate();
 const launch=require(path.join(source,'agent/extensions/headless-coordinator/launch.cjs'));let h;
 const admitted=launch.launchRequest({level:2,task:'Supplementary negative monitor event capture only.',cwd:process.env.CHECK_WORKSPACE,sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],ownerSessionFile:path.join(root,'own-session.jsonl'),publicModels:models},{loadOwnership:async()=>({
  prepareOwnedWorker(...args){h=product.namespace.prepareOwnedWorker(...args);return h;},activateOwnedWorker:product.namespace.activateOwnedWorker
 })});
 await acquired;
 if(refused)assert.equal(h.refuseCreation(),'accepted');
 const first=h.monitorSnapshot();let atFailure;
 if(kind==='transport-error'){
  helper.stdout.emit('error',Object.assign(Error(secret),{code:'OWNERSHIP_UNSUPPORTED_LAUNCH',cause:{token:secret}}));atFailure=h.monitorSnapshot();
 }else if(kind!=='no-connection'&&kind!=='closed-before-connection'){
  const socket=new EventEmitter();socket.setEncoding=()=>{};socket.end=()=>queueMicrotask(()=>socket.emit('close'));socket.write=()=>{throw Error('NO_RELEASE');};
  server.emit('connection',socket);
  if(kind==='invalid-json')socket.emit('data','not JSON '+secret+'\n');
  else if(kind==='invalid-hello')socket.emit('data',JSON.stringify({type:'hello',token:secret,observer:{pid:77},cause:secret})+'\n');
  else if(kind==='incomplete-hello'){socket.emit('data','{"type":');socket.emit('end');}
  else if(kind==='pipe-error')socket.emit('error',Object.assign(Error(secret),{code:'OWNERSHIP_INVALID_ARGUMENT'}));
  atFailure=h.monitorSnapshot();socket.end();
 }else{if(kind==='no-connection')helper.emit('error',Object.assign(Error(secret),{code:'OWNERSHIP_UNSUPPORTED_LAUNCH'}));atFailure=h.monitorSnapshot();}
 const actualCode=injectedCode===undefined?(kind==='invalid-json'?NaN:17):injectedCode;
 helper.stdin.end();helper.emit('close',actualCode,kind==='invalid-hello'?secret:null);
 await h.started.catch(()=>{});await h.ended;
 const later=h.monitorSnapshot();
 assert.equal(first.exitObserved,false);assert.equal(first.reason,refused?'local-refusal':'UNKNOWN');assert.equal(later.exitObserved,true);
 assert.equal(later.acceptedConnection,!['no-connection','closed-before-connection','transport-error'].includes(kind));assert.equal(later.acceptedHello,false);
 assert.equal(later.reason,kind==='no-connection'?'observer-error':kind);
 assert.equal(later.exitCode,Number.isSafeInteger(actualCode)&&actualCode>=0&&actualCode<=0xFFFFFFFF?actualCode:null);assert.equal(later.signal,kind==='invalid-hello'?'UNKNOWN':null);
 assert.equal(atFailure.exitObserved,false);assert.equal(first.exitObserved,false,'immutable earlier snapshot');
 await turn();await turn();await turn();
 const read=name=>JSON.parse(fs.readFileSync(path.join(admitted.runDir,name),'utf8'));
 const failure=read('launch-failed.json'),lifecycle=read('launch-lifecycle.json');
 const status=await launch.status(admitted.runDir,admitted.launchId,path.join(root,'own-session.jsonl'));
 assert.deepEqual(lifecycle.firstFailure,failure);assert.equal(lifecycle.monitorStartup.exitObserved,true);
 assert.equal(lifecycle.monitorStartup.exitCode,later.exitCode);assert.equal(status.monitorStartup.reason,later.reason);
 assert.equal(lifecycle.closure,'UNKNOWN');assert.equal(lifecycle.processTree,null);
 assert.equal(failure.rejectionOrigin,'UNKNOWN');assert.equal(failure.rejectionCategory,'UNKNOWN');
 if(kind==='transport-error'){assert.equal(failure.monitorStartup.exitObserved,false);assert.equal(lifecycle.monitorStartup.exitObserved,true);}
 assert.ok(!JSON.stringify({first,atFailure,later,failure,lifecycle,status}).includes(secret));
 rows.push({kind:label,supplementaryNegativeCaptureOnly:true,first,atFailure,later,failure,lifecycle});
}
async function snapshotFaults(){
 const cli='C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js';
 const own=await createRequire(cli)('jiti')(cli,{interopDefault:true,fsCache:false,moduleCache:false}).import(path.join(source,'pi-orchestrator-extension/src/worker-ownership.ts'));
 const launch=require(path.join(source,'agent/extensions/headless-coordinator/launch.cjs'));
 for(const kind of ['unavailable','throws','method-getter','non-callable','null','primitive','error-object','field-getter','invalid-field','invalid-exit','invalid-signal','proxy','extra-fields','normal']){
  const sentinel=Object.assign(Error(secret),{code:secret,cause:{message:secret}});
  const session=path.join(root,'own-session.jsonl');let h,pending,expected,closed,ended=false,fieldGetters=0;
  const admitted=launch.launchRequest({level:2,task:'Offline optional snapshot containment only.',cwd:process.env.CHECK_WORKSPACE,sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],ownerSessionFile:session,publicModels:models},{loadOwnership:async()=>({
   prepareOwnedWorker(command,args,options,recorder,beforeCreate){
    h=own.prepareOwnedWorker(command,args,{...options,shell:true},recorder,beforeCreate);
    h.ended.then(()=>{ended=true;});h.worker.once('close',(code,signal)=>{closed={code,signal};});
    const original=h.monitorSnapshot;
    if(kind==='unavailable')h.monitorSnapshot=undefined;
    else if(kind==='throws')h.monitorSnapshot=()=>{throw sentinel;};
    else if(kind==='method-getter')Object.defineProperty(h,'monitorSnapshot',{get(){throw sentinel;}});
    else if(kind==='non-callable')h.monitorSnapshot={message:secret};
    else if(kind==='null')h.monitorSnapshot=()=>null;
    else if(kind==='primitive')h.monitorSnapshot=()=>secret;
    else if(kind==='error-object')h.monitorSnapshot=()=>sentinel;
    else if(kind==='proxy')h.monitorSnapshot=()=>new Proxy({},{getOwnPropertyDescriptor(){throw sentinel;}});
    else if(kind!=='normal')h.monitorSnapshot=()=>{
     const value={...original(),message:secret,cause:sentinel,code:secret};
     if(kind==='field-getter')Object.defineProperty(value,'reason',{get(){fieldGetters++;throw sentinel;}});
     if(kind==='invalid-field')value.reason=secret;
     if(kind==='invalid-exit')value.exitCode=0x100000000;
     if(kind==='invalid-signal')value.signal=secret;
     return value;
    };
    expected=kind==='normal'||kind==='extra-fields'?original():null;
    return h;
   },
   activateOwnedWorker(worker){
    // Same genuine pre-acquisition callback as the reviewer counterexample.
    pending=launch.status(admitted.runDir,admitted.launchId,session).then(value=>({ok:true,value}),error=>({ok:false,sameError:error===sentinel}));
    own.activateOwnedWorker(worker);
   }
  })});
  await turn();await turn();await turn();const observed=await pending;await h.ended;
  const read=name=>JSON.parse(fs.readFileSync(path.join(admitted.runDir,name),'utf8'));
  const failure=read('launch-failed.json'),lifecycle=read('launch-lifecycle.json');
  const after=await launch.status(admitted.runDir,admitted.launchId,session);
  assert.equal(observed.ok,true,'OPTIONAL_SNAPSHOT_MUST_NOT_REJECT_STATUS: '+kind);
  assert.deepEqual(observed.value.monitorStartup,expected);assert.equal(observed.value.startup,'not-confirmed');
  assert.equal(observed.value.cleanup.wholeLaunch.startsWith('unknown'),true);
  assert.equal(ended,true);assert.deepEqual(closed,{code:null,signal:null});assert.equal(fieldGetters,0);
  assert.equal(lifecycle.resourcesReleased,true);assert.equal(lifecycle.closure,'UNKNOWN');assert.equal(lifecycle.creationReleased,false);
  assert.deepEqual(lifecycle.firstFailure,failure);assert.deepEqual(after.failure,failure);assert.deepEqual(after.lifecycle,lifecycle);
  if(expected){assert.equal(failure.monitorStartup.validation,'unsupported-launch');assert.equal(lifecycle.monitorStartup.reason,'local-refusal');}
  else {assert.equal(failure.monitorStartup,null);assert.equal(lifecycle.monitorStartup,null);}
  assert.deepEqual(after.monitorStartup,lifecycle.monitorStartup);
  assert.ok(!JSON.stringify({observed,failure,lifecycle,after}).includes(secret));
  await assert.rejects(launch.status(admitted.runDir,admitted.launchId,'wrong-session'),/OWNED_LAUNCH_AND_SESSION_ID_REQUIRED/);
  rows.push({kind,genuinePreNative:true,inFlightStatusResolved:observed.ok,realHandleEnded:ended,resourcesReleased:lifecycle.resourcesReleased,closure:lifecycle.closure,firstFailureUnchanged:true,fieldGetters});
 }
}
(async()=>{
 if(process.env.CHECK_CASE!=='facts')await snapshotFaults();
 if(process.env.CHECK_CASE!=='snapshot'){
 await genuine();for(const kind of ['no-connection','closed-before-connection','invalid-json','invalid-hello','refused-invalid-hello','incomplete-hello','pipe-error','transport-error'])await negativeEvents(kind);
 for(const code of [-1,0.5,0x100000000,null,{get valueOf(){getters++;throw Error(secret);}}])await negativeEvents('invalid-json',code);
 }
 assert.equal(effects,0);assert.equal(getters,0);
 fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({pass:true,rows,effects,getters,realObserverProof:false},null,2),{flag:'wx'});
 console.log('PASS focused optional snapshot containment / genuine acquisition facts / negative captures as selected; NOT real observer proof');
})().catch(error=>{console.error(error);process.exitCode=1;});
process.once('beforeExit',()=>fs.writeFileSync(path.join(root,'natural.json'),JSON.stringify({pid:process.pid,resources:process.getActiveResourcesInfo(),effects,getters,rows:rows.length}),{flag:'wx'}));
