'use strict';
// REAL complete collector + real public binding, EXPLICIT MODEL-FREE failed-ownership
// double. No native/observer/host/pong/provider proof. New Output required each run.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const vm=require('node:vm'),{createRequire}=require('node:module'),{randomUUID}=require('node:crypto');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),{finished}=require('node:stream/promises');
async function main(source,candidate,output,baseline){
 const binding=require('../src/health-only-binding.cjs');
 [source,candidate,path.dirname(output),...(baseline?[baseline]:[])].forEach(binding.physical);
 assert.equal(path.resolve(output),output);assert(!fs.existsSync(output));
 binding.separate([source,candidate,path.dirname(output),...(baseline?[baseline]:[])]);
 const ts=createRequire(path.join(source,'pi-orchestrator-extension/package.json'))('typescript');
 // Only selected PUBLIC source is loaded, before installing each VM's I/O boundary.
 function load(root){const file=path.join(root,'pi-orchestrator-extension/src/health-only-collector.ts');
  binding.physical(file);const text=fs.readFileSync(file,'utf8').replace('fileURLToPath(import.meta.url)',JSON.stringify(file));
  return {root,file,js:ts.transpileModule(text,{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,
   bindingText:fs.readFileSync(path.join(root,'pi-orchestrator-extension/src/health-only-binding.cjs'),'utf8')};}
 const green=load(candidate),red=baseline&&load(baseline);
 fs.mkdirSync(output);binding.physical(output);
 const results=[];
 async function exercise(loaded,label,{code='ENOENT',order='close-first',late=false,cancel=false,unknown=false,missing=false}={},expectLoss=false){
  const root=path.join(output,label);fs.mkdirSync(root);binding.physical(root);
  for(const n of ['request-root','workspace','evidence'])fs.mkdirSync(path.join(root,n));
  const requestRoot=path.join(root,'request-root');for(const n of ['home','cache'])fs.mkdirSync(path.join(requestRoot,n));
  const requestFile=path.join(requestRoot,'request.json');
  const request={launchId:randomUUID(),runDir:requestRoot,sourceRoot:loaded.root,cwd:path.join(root,'workspace'),evidenceRoots:[path.join(root,'evidence')],rehearsal:'health-only',level:3};
  binding.validatePreparationRoots(request,requestRoot);fs.writeFileSync(requestFile,JSON.stringify(request),{flag:'wx',encoding:'utf8'});
  const acquisitionPath=path.join(loaded.root,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs');
  const executable=path.resolve('C:/Program Files/nodejs/node.exe');
  const meta=new Set();for(const p of [requestFile,path.join(requestRoot,'home'),path.join(requestRoot,'cache'),request.cwd,...request.evidenceRoots,loaded.root,acquisitionPath,executable]){
   for(let a=p;;a=path.dirname(a)){meta.add(a);if(path.dirname(a)===a)break;}}
  const inside=p=>typeof p==='string'&&(p===requestRoot||p.startsWith(requestRoot+path.sep));
  let denied=0,created=0,clock=Date.now(),settled=false,closedFd=false;
  const orderFacts=[],fds=new Set();const controller=new AbortController();
  function deny(){denied++;throw Error('TEST_ACCESS_DENIED_BEFORE_ACCESS');}
  // Strict per-case FS surface: fresh owned public files; metadata of exact public
  // source/executable callsites + ancestors only. No native/private/provider/network
  // module is admitted. Neither raw errors nor arbitrary error.path are inspected.
  const safeFs={
   lstatSync(p){if(!inside(p)&&!meta.has(p))return deny();return fs.lstatSync(p);},
   realpathSync:Object.assign(p=>{if(!inside(p)&&!meta.has(p))return deny();return fs.realpathSync(p);},{native(p){if(!inside(p)&&!meta.has(p))return deny();return fs.realpathSync.native(p);}}),
   readFileSync(p,...a){if(p!==requestFile)return deny();return fs.readFileSync(p,...a);},
   mkdirSync(p,...a){if(!inside(p))return deny();return fs.mkdirSync(p,...a);},
   openSync(p,flags,...a){if(p!==path.join(requestRoot,'aggregate-evidence.json')||flags!=='wx')return deny();const fd=fs.openSync(p,flags,...a);fds.add(fd);return fd;},
   closeSync(fd){if(!fds.has(fd))return deny();fs.closeSync(fd);fds.delete(fd);closedFd=true;orderFacts.push('publication-fd-closed');},
   existsSync(p){if(!inside(p))return deny();return fs.existsSync(p);},
   writeFileSync(){return deny();}
  };
  const context=vm.createContext({Date:class extends Date{static now(){return clock;}}},{codeGeneration:{strings:false,wasm:false}});
  function evaluate(text,file,require){const m={exports:{}};new vm.Script('(function(require,module,exports){'+text+'\n})',{filename:file}).runInContext(context)(require,m,m.exports);return m.exports;}
  function builtin(n){if(n==='node:fs')return safeFs;if(['node:path','node:url','node:crypto'].includes(n))return require(n);return deny();}
  const realBinding=evaluate(loaded.bindingText,path.join(loaded.root,'pi-orchestrator-extension/src/health-only-binding.cjs'),builtin);
  let finishOwnership,resolveStarted,rejectStarted,worker;
  const ownership={prepareOwnedWorker(exe,argv,options,attachment){
   created++;assert.equal(exe,executable);assert.equal(argv[0],acquisitionPath);assert.equal(argv[1],requestFile);
   assert.equal(options.windowsHide,true);assert.equal(options.stdio.join(','),'ignore,pipe,pipe');assert.equal(options.cwd,requestRoot);
   assert.equal(options.env.PSModuleAnalysisCachePath,path.join(requestRoot,'cache','ModuleAnalysisCache'));
   assert(!Object.keys(options.env).some(k=>/TOKEN|SECRET|AUTH|NODE_OPTIONS|NODE_PATH|^PI_(?!OFFLINE|SKIP_VERSION_CHECK|TELEMETRY|OWNER917_HEALTH_ORIGIN)/i.test(k)));
   worker=new EventEmitter();worker.stdout=new PassThrough();worker.stderr=new PassThrough();worker.stdin=new PassThrough();worker.stdin.resume();
   attachment.attachOwnership({current(){orderFacts.push('tree-read');return {status:'clean',unknown:[],survivors:[],nativeJob:{empty:true,rootClosed:true,observerEnded:true}};}});
   return {worker,started:new Promise((r,j)=>{resolveStarted=r;rejectStarted=j;}),ended:new Promise(r=>{finishOwnership=r;}),
    monitorSnapshot(){orderFacts.push('monitor-read');return {acceptedHello:false,exitObserved:false,exitCode:null,signal:null};}};
  },activateOwnedWorker(w){assert.equal(w,worker);orderFacts.push(missing?'acquisition-unproven':'acquisition-rejected');
   if(missing)resolveStarted();else rejectStarted(unknown?'PRIVATE_RAW_SENTINEL':Object.assign(Error('PRIVATE_RAW_SENTINEL'),{code,path:'PRIVATE_RAW_SENTINEL',stack:'PRIVATE_RAW_SENTINEL'}));}};
  const collector=evaluate(loaded.js,loaded.file,n=>n==='./worker-ownership'?ownership:n==='./health-only-binding.cjs'?realBinding:n==='./health-only-owned-root'?{releaseHealthOnlyRoot:realBinding.releaseHealthOnlyRoot}:builtin(n));
  const decision=collector.collectHealthOnlyRehearsal(requestFile,controller.signal).then(r=>{settled=true;orderFacts.push('decision');return r;});
  // Attach a handler immediately so an unexpected fixture refusal is reported by
  // this check, not as an unhandled rejection while checking join gates.
  void decision.catch(()=>{});
  const tick=async()=>{await Promise.resolve();await Promise.resolve();};await tick();if(!worker)await decision;assert.equal(settled,false);
  async function close(){worker.stdout.end();worker.stderr.end();await Promise.all([finished(worker.stdout),finished(worker.stderr),finished(worker.stdin)]);
   orderFacts.push('pipes-drained');worker.emit('close',null,null);orderFacts.push('worker-close');}
  function end(){orderFacts.push('ownership-ended');finishOwnership();}
  if(late)clock+=75000;if(cancel)controller.abort();
  if(order==='close-first'){await close();await tick();assert.equal(settled,false,'must await ownership end');end();}
  else{end();await tick();assert.equal(settled,false,'must await worker close/drain');await close();}
  const result=await decision;
  assert.equal(created,1);assert.equal(result.accepted,false);assert.equal(result.closure,'joined');assert(closedFd&&fds.size===0);assert.equal(denied,0);
  assert.equal(fs.readFileSync(path.join(requestRoot,'aggregate-evidence.json'),'utf8'),'','no accepted evidence on failure');
  assert(orderFacts.indexOf('decision')>orderFacts.indexOf('worker-close'));assert(orderFacts.indexOf('decision')>orderFacts.indexOf('ownership-ended'));
  assert(orderFacts.indexOf('tree-read')>orderFacts.indexOf('worker-close'));assert(orderFacts.indexOf('tree-read')>orderFacts.indexOf('ownership-ended'));
  assert(!JSON.stringify(result).includes('PRIVATE_RAW_SENTINEL'));
  const allowed=['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EIO','ENOSPC'];
  if(expectLoss||missing){assert.equal(result.refusal.stage,'aggregate-evaluation');assert.equal(result.refusal.systemCode,null);assert.equal(result.refusal.publicPath,path.join(requestRoot,'aggregate-evidence.json'));}
  else{assert.equal(result.refusal.stage,'outer-acquisition');assert.equal(result.refusal.systemCode,!unknown&&allowed.includes(code)?code:null);assert.equal(result.refusal.publicPath,acquisitionPath);
   assert.equal(Object.keys(result.refusal).sort().join(','),'publicPath,stage,systemCode');}
  return {label,scope:'MODEL-FREE ownership double; real complete collector/binding SOURCE',created,denied,order:orderFacts,closedFd,result,diagnosticLossReproduced:expectLoss};
 }
 if(red)results.push(await exercise(red,'baseline-RED',{},true));
 for(const code of ['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EIO','ENOSPC','PRIVATE_RAW_SENTINEL'])results.push(await exercise(green,'code-'+(code==='PRIVATE_RAW_SENTINEL'?'unknown':code),{code}));
 for(const [label,opts]of [['end-first',{order:'end-first'}],['late-after-rejection',{late:true}],['cancel-after-rejection',{cancel:true}],['unknown-thrown-value',{unknown:true}],['missing-acquisition',{missing:true}]])results.push(await exercise(green,label,opts));
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed:true,modelFree:true,actualRehearsal:false,pid:process.pid,birth:new Date(performance.timeOrigin).toISOString(),baseline:baseline||null,results},null,2)+'\n',{flag:'wx',encoding:'utf8'});
}
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={main};
