'use strict';
// node --experimental-vm-modules this-file <current-source> <candidate> <NEW-external-output>
// Production modules evaluated unchanged with explicit filesystem/runtime boundary
// doubles. No native lookup, SDK import, provider, socket, observer or host child.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const P=path.win32,T='C:\\Users\\you\\AppData\\Local\\Temp',ID='12345678-1234-4234-8234-123456789abc';
const scripts='agent/skills/headless-orchestration/scripts',observer='pi-orchestrator-extension/native/.build/windows-job-observer-'+'a'.repeat(64)+'.exe';
function memory(){
 const nodes=new Map(),fds=new Map();let effects=0,next=100;
 const key=p=>P.resolve(p);const eno=p=>Object.assign(Error('ENOENT '+p),{code:'ENOENT'});
 const stat=p=>{p=key(p);if(/[\\/]native(?:[\\/]|$)/i.test(p))throw Error('NATIVE_IO_DENIED');const n=nodes.get(p);if(!n)throw eno(p);return {isSymbolicLink:()=>!!n.link,isDirectory:()=>n.dir===true,isFile:()=>n.dir!==true,nlink:1};};
 function directory(p){p=key(p);if(nodes.has(p))return;const par=P.dirname(p);if(par!==p)directory(par);nodes.set(p,{dir:true});}
 function seed(p,bytes){directory(P.dirname(p));nodes.set(key(p),{bytes:Buffer.from(bytes)});}
 function bytes(p){const n=nodes.get(key(p));if(!n||n.dir)throw eno(p);return n.bytes;}
 const api={lstatSync:stat,statSync:stat,existsSync:p=>nodes.has(key(p)),realpathSync:Object.assign(p=>key(p),{native:p=>{stat(p);return nodes.get(key(p)).canonical||key(p);}}),
 mkdirSync(p,opts){effects++;p=key(p);if(opts?.recursive){directory(p);return;}if(nodes.has(p))throw Object.assign(Error('EEXIST'),{code:'EEXIST'});stat(P.dirname(p));nodes.set(p,{dir:true});},
 readFileSync(p,encoding){const b=bytes(p);return encoding?b.toString(encoding):b;},
 writeFileSync(p,value,opts){effects++;if(typeof p==='number')p=fds.get(p);if(opts?.flag==='wx'&&nodes.has(key(p)))throw Error('EEXIST');stat(P.dirname(p));nodes.set(key(p),{bytes:Buffer.from(value)});},
 copyFileSync(from,to){api.writeFileSync(to,bytes(from),{flag:'wx'});},
 openSync(p){api.writeFileSync(p,'',{flag:'wx'});const fd=next++;fds.set(fd,p);return fd;},closeSync(fd){assert(fds.delete(fd));},constants:{COPYFILE_EXCL:1}};
 return {api,nodes,directory,seed,bytes,get effects(){return effects;},get fds(){return fds.size;}};
}
function physical(p){assert.equal(path.resolve(p),p);for(let a=p;;a=path.dirname(a)){assert(!fs.lstatSync(a).isSymbolicLink());if(path.dirname(a)===a)break;}assert.equal(fs.realpathSync.native(p),p);}
async function world(source,candidate,requestRoot,{baseline=false,health=false,badFreeze=false}={}){
 const m=memory();for(const p of [T,requestRoot,'C:\\public-source','C:\\workspace','C:\\evidence','C:\\sdk\\dist','C:\\Program Files\\nodejs'])m.directory(p);
 for(const p of [P.join(requestRoot,'home'),P.join(requestRoot,'cache')])m.directory(p);
 m.seed('C:\\Program Files\\nodejs\\node.exe','not an executable; virtual path only');
 const request={launchId:ID,runDir:requestRoot,sourceRoot:'C:\\public-source',cwd:'C:\\workspace',evidenceRoots:['C:\\evidence'],level:3,task:'Finite source check',writeSet:['allowed.cjs'],publicModels:[],frozenReason:'SOURCE DOUBLE',...(health?{rehearsal:'health-only'}:{})};
 const requestFile=P.join(requestRoot,'request.json');m.seed(requestFile,JSON.stringify(request));
 const proc={platform:'win32',execPath:'C:\\Program Files\\nodejs\\node.exe',argv:[],env:{SystemRoot:'C:\\Windows',HOME:P.join(requestRoot,'home'),USERPROFILE:P.join(requestRoot,'home'),PSModuleAnalysisCachePath:P.join(requestRoot,'cache','ModuleAnalysisCache')},stdout:{write(){}},stderr:{write(){}}};
 let selectedFreeze,launched,freezeCalls=0;
 const context=vm.createContext({process:proc,Buffer,console,Date,performance:{timeOrigin:Date.now()}});
 function cjs(relative,deps){const module={exports:{}};vm.runInContext('(function(require,module,exports){'+fs.readFileSync(path.join(source,relative),'utf8')+'\n})',context)((n)=>{if(Object.hasOwn(deps,n))return deps[n];throw Error('CJS_IMPORT_DENIED '+n);},module,module.exports);return module.exports;}
 const healthBinding=cjs('pi-orchestrator-extension/src/health-only-binding.cjs',{'node:fs':m.api,'node:path':P,'node:crypto':crypto});
 const runtime={physical:p=>{for(let a=p;;a=P.dirname(a)){assert(!m.api.lstatSync(a).isSymbolicLink());if(P.dirname(a)===a)break;}return p;},resolveRuntime:({cli,sourceRoot,reason})=>({packageRoot:cli?P.resolve(P.dirname(cli),'..'):'C:\\sdk',cli:cli||'C:\\sdk\\dist\\cli.js',sourceRoot,revision:'b'.repeat(40),frozenReason:reason||null}),unobservedRuntime:()=>({state:'unknown'}),sourceIdentity:()=>{throw Error('NATIVE_IDENTITY_DENIED');},packageRoot:()=>{throw Error('DEPENDENCIES_DENIED');},publicModelMetadata:()=>[],coordinatorPreparationInputs:r=>({agentDir:P.join(r,'run/runtime/agent'),settingsPath:P.join(r,'run/runtime/agent/settings.json')}),validateCoordinatorEnvironment:(r,e)=>{assert.equal(e.HOME,P.join(r,'home'));assert.equal(e.USERPROFILE,P.join(r,'home'));assert.equal(e.PSModuleAnalysisCachePath,P.join(r,'cache/ModuleAnalysisCache'));assert.equal(e.PI_CODING_AGENT_DIR,P.join(r,'run/runtime/agent'));}};
 const requireAt=()=>name=>{if(name.endsWith('runtime-freshness.cjs'))return runtime;if(name.endsWith('freeze-inputs.cjs'))return {readPinnedCheckoutFile(){throw Error('FREEZE_DENIED');},readPinnedObserver(){throw Error('NATIVE_DENIED');},gitFiles(){throw Error('GIT_DENIED');},nulRecords(){throw Error('GIT_DENIED');}};if(name.endsWith('helper-diagnostics.cjs'))return {createDiagnosticAuthority:()=>undefined,createCapture:()=>({fail(){},snapshot:()=>({})})};if(name.endsWith('streaming-redactor.cjs'))return {sanitizeWorkerValue:v=>v};if(name.endsWith('health-only-binding.cjs'))return healthBinding;if(/shared-login[\\/]selector.cjs$/.test(name))return {selection:()=>undefined};throw Error('REQUIRE_DENIED '+name);};
 const cache=new Map();function synthetic(values){return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context});}
 const url=require('node:url');
 const builtin={'node:fs':{default:m.api},'node:path':{default:P},'node:os':{default:{tmpdir:()=>T}},'node:module':{createRequire:requireAt},'node:child_process':{spawn:()=>{throw Error('CHILD_DENIED');}},'node:url':url,'node:crypto':{randomUUID:()=>ID}};
 async function moduleFor(name){
  if(cache.has(name))return cache.get(name);
  if(Object.hasOwn(builtin,name)){const x=synthetic(builtin[name]);cache.set(name,x);return x;}
  if(name==='host-context.cjs'){const x=synthetic({probeMemorySessionApi(){throw Error('SDK_DENIED');}});cache.set(name,x);return x;}
  if(name==='l2-helper-request-contract.mjs'){const x=synthetic({L2_HELPER_REQUEST_CONTRACT:'UNCHANGED contract boundary double'});cache.set(name,x);return x;}
  const file=path.join(name==='launch.mjs'||baseline?source:candidate,scripts,name);
  const x=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file,initializeImportMeta(meta){meta.url=url.pathToFileURL(file).href;},importModuleDynamically:async spec=>{assert(spec.endsWith('/launch.mjs')||spec.endsWith('\\launch.mjs'));return launch;}});cache.set(name,x);
  await x.link(spec=>moduleFor(spec.startsWith('.')?P.basename(spec):spec));return x;
 }
 const launch=await moduleFor('launch.mjs');await launch.evaluate();
 const prep=await moduleFor('prepare-coordinator.mjs');await prep.evaluate();
 const selector=baseline?null:cache.get('frozen-runtime-layout.mjs').namespace;
 async function run(){await prep.namespace.prepareCoordinator(requestFile,{selection:()=> 'SOURCE-ONLY-NO-SERVICE',admit:async()=>{},loadMetadataSdk:async()=>({ModelRuntime:{create:async()=>({getModel:(_p,id)=>({id})})}}),freezePublic(_request,_runtime,frozenRoot){freezeCalls++;selectedFreeze=frozenRoot;m.directory(frozenRoot);
  const names=['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'];for(const n of names)m.seed(P.join(frozenRoot,scripts,n),'same stock source double '+n);
  for(const n of ['index.js','cli.js'])m.seed(P.join(frozenRoot,'node_modules/@earendil-works/pi-coding-agent/dist',n),'path double, not SDK');
  m.seed(P.join(frozenRoot,'pi-orchestrator-extension/src/index.ts'),'source path double');
  m.seed(P.join(frozenRoot,'pi-orchestrator-extension/src/health-only-binding.cjs'),'bound public source double');
  if(badFreeze)m.nodes.get(frozenRoot).link=true;
  return {revision:'b'.repeat(40),files:[{relative:'pi-orchestrator-extension/src/health-only-binding.cjs',sha256:crypto.createHash('sha256').update('bound public source double').digest('hex')}]};},launchPrepared:async p=>{launched=p;}});
 }
 return {m,request,requestFile,proc,run,selector,launch:launch.namespace,prep:prep.namespace,healthBinding,get selectedFreeze(){return selectedFreeze;},get launched(){return launched;},get freezeCalls(){return freezeCalls;}};
}
async function main(source,candidate,output){
 [source,candidate,path.dirname(output)].forEach(physical);assert(!fs.existsSync(output));for(const p of [source,candidate])assert(path.relative(p,output).startsWith('..'+path.sep));fs.mkdirSync(output);physical(output);
 const rows=[];
 // Real physical ancestor checks through the unmodified production selector.
 // Selection is read-only: NEVER allocate its default Temp destination here.
 const realSelector=await import(require('node:url').pathToFileURL(path.join(candidate,scripts,'frozen-runtime-layout.mjs')).href);
 const realRequest={runDir:output,launchId:crypto.randomUUID(),sourceRoot:candidate,cwd:source,evidenceRoots:[]};
 const realSelected=realSelector.selectFrozenRoot(realRequest,output);
 assert.equal(realSelected,path.join(T,'pi-fr-'+realRequest.launchId));assert(path.join(realSelected,observer).length<=realSelector.PLAIN_OBSERVER_MAX);
 assert.equal(fs.existsSync(realSelected),false);rows.push({realPhysicalSelection:true,destinationNotCreated:true,selectedLength:path.join(realSelected,observer).length});
 const short=P.join(T,'pi-headless-'+ID),length262=262-P.join(T,'frozen',observer).length-1;
 const former=P.join(T,'r'.repeat(length262)),deep=P.join(former,'supported-deeper-request-nesting');
 assert.equal(P.join(former,'frozen',observer).length,262);
 let compact;
 for(const root of [short,former,deep]){
  const old=await world(source,candidate,root,{baseline:true});await old.run();assert(old.launched);assert.equal(old.selectedFreeze,P.join(root,'frozen'));
  const w=await world(source,candidate,root,{health:true});await w.run();
  if(!w.launched)throw Error('PREP_FAILED '+w.m.bytes(P.join(root,'failed.json')));
  const cfg=JSON.parse(w.m.bytes(w.launched));assert.equal(cfg.frozenRoot,w.selectedFreeze);
  assert.notEqual(cfg.frozenRoot,P.join(root,'frozen'));assert.equal(cfg.frozenRoot,P.join(T,'pi-fr-'+ID));
  const projected=P.join(cfg.frozenRoot,observer);assert(projected.length<=w.selector.PLAIN_OBSERVER_MAX);compact??=projected;assert.equal(projected,compact);
  assert.equal(cfg.runtimeFreshness.sourceRoot,cfg.frozenRoot);assert.equal(cfg.extension,P.join(cfg.frozenRoot,'pi-orchestrator-extension/src/index.ts'));
  assert.equal(cfg.piCli,P.join(cfg.frozenRoot,'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'));
  w.launch.validateConfig(w.launched,{requireLogin:false});w.launch.validateRuntimeFreshness(cfg);w.launch.validateStockHostScripts(cfg);
  const env=w.launch.childEnvironment(cfg);assert.equal(env.PI_RUNTIME_SOURCE_ROOT,cfg.frozenRoot);assert.equal(env.HOME,P.join(root,'home'));assert.equal(env.PSModuleAnalysisCachePath,P.join(root,'cache/ModuleAnalysisCache'));
  const binding=w.healthBinding.validateBinding(cfg.healthOnlyBinding,{environment:env,sourceRoot:cfg.frozenRoot,cwd:cfg.cwd});assert.equal(binding.originalSource,w.request.sourceRoot);assert.equal(binding.sourceRoot,cfg.frozenRoot);assert.equal(binding.runDir,P.join(root,'run'));
  assert.equal(cfg.budget.minimum,5);assert.equal(cfg.budget.ceiling,12);assert.equal(cfg.budget.sameRoleContinuationSlots,7);assert.equal(cfg.budget.maxRetries,0);assert.equal(cfg.budget.preflight,true);assert.deepEqual(Array.from(cfg.budget.protectedAreasNeeded),[]);
  const cmd=w.m.bytes(cfg.commandFile).toString();for(const s of ['--planner-model gpt-6-astra:high','--executor-model gpt-6.1-sol:high','--verifier-model gpt-6-astra:high','--max-retries 0','--no-force-kill'])assert(cmd.includes(s));
  assert.equal(w.m.fds,0);rows.push({oldLength:P.join(root,'frozen',observer).length,newLength:projected.length,healthBinding:true,stockConfig:true});
 }
 const w=await world(source,candidate,deep);const sel=w.selector,dep={filesystem:w.m.api,paths:P,tempRoot:T};
 assert.equal(sel.selectFrozenRoot(w.request,deep,dep),P.join(T,'pi-fr-'+ID));assert.equal(w.m.effects,0);
 function refuses(label,mutate,dependencies=dep){const before=w.m.effects,undo=mutate();assert.throws(()=>sel.selectFrozenRoot(w.request,deep,dependencies),undefined,label);assert.equal(w.m.effects,before,label+' effects');undo?.();rows.push({refusal:label,beforeEffects:true});}
 const dest=P.join(T,'pi-fr-'+ID);
 refuses('collision',()=>{w.m.directory(dest);return()=>w.m.nodes.delete(dest);});
 refuses('linked ancestor',()=>{w.m.nodes.get(T).link=true;return()=>delete w.m.nodes.get(T).link;});
 refuses('noncanonical physical ancestor',()=>{w.m.nodes.get(T).canonical=T.toLowerCase();return()=>delete w.m.nodes.get(T).canonical;});
 refuses('noncanonical spelling',()=>{const old=w.request.cwd;w.request.cwd='C:\\workspace\\..\\workspace';return()=>w.request.cwd=old;});
 for(const k of ['cwd','sourceRoot','evidenceRoots'])refuses('overlap '+k,()=>{const old=w.request[k];w.request[k]=k==='evidenceRoots'?[dest]:dest;w.m.directory(dest);return()=>{w.request[k]=old;w.m.nodes.delete(dest);};});
 const longTemp=P.join(T,'unsupported-parent-'.repeat(8));w.m.directory(longTemp);refuses('unsupported projected plain length',()=>{}, {...dep,tempRoot:longTemp});
 refuses('missing physical ancestor',()=>{}, {...dep,tempRoot:P.join(T,'missing')});
 const invalid=await world(source,candidate,deep);invalid.m.directory(dest);await invalid.run();assert.equal(invalid.freezeCalls,0);assert(!invalid.launched);assert(!invalid.m.nodes.has(P.join(deep,'run')));rows.push({refusal:'ordinary producer collision before freeze/run allocation',beforeFreeze:true});
 // A freeze result may not replace the fresh physical directory with a link.
 w.m.directory(dest);w.m.nodes.get(dest).link=true;assert.throws(()=>sel.validateFrozenRoot(w.request,deep,dest,dep));w.m.nodes.get(dest).link=false;assert.equal(sel.validateFrozenRoot(w.request,deep,dest,dep),dest);assert.throws(()=>sel.validateFrozenRoot(w.request,deep,deep,dep));
 const bad=await world(source,candidate,deep,{badFreeze:true});await bad.run();assert.equal(bad.freezeCalls,1);assert(!bad.launched);assert(!bad.m.nodes.has(P.join(deep,'run/config.json')));rows.push({refusal:'nonphysical freeze result before config/host',revalidated:true});
 // Explicitly exercise ordinary non-health preparation, not just health opt-in.
 const ordinary=await world(source,candidate,deep);await ordinary.run();assert(ordinary.launched);const cfg=JSON.parse(ordinary.m.bytes(ordinary.launched));assert.equal(cfg.frozenRoot,dest);assert.equal(cfg.runtimeFreshness.sourceRoot,dest);assert.equal(cfg.healthOnlyBinding,undefined);
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({pass:true,sourceOnly:true,notNativeOrFullHealthProof:true,rows,revalidatedPhysicalResult:true,ordinaryAndHealthUseSameSelectedRoot:true},null,2)+'\n',{flag:'wx',encoding:'utf8'});
 console.log('PASS production selector/preparer/config/runtime/health-binding causal source checks',JSON.stringify(rows));
}
module.exports={main};
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{throw e;});
