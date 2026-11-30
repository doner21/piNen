'use strict';
// Complete current binding/collector source; in-memory FS/ownership only. NO native IO.
// Published installed SDK resource consumer + Jiti fence; no runtime/provider setup.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),{createRequire}=require('node:module'),{pathToFileURL}=require('node:url');
const source=path.resolve(process.argv[2]||'C:/Users/you/.pi'),src=path.resolve(__dirname,'../src');
const installed=createRequire(path.join(source,'pi-orchestrator-extension/package.json')),ts=installed('typescript');
const deny=()=>{throw Error('EFFECT_DENIED');};
function load(name,imports,globals={},text){
 const file=path.join(src,name);text??=fs.readFileSync(file,'utf8');
 const js=name.endsWith('.ts')?ts.transpileModule(text.replaceAll('fileURLToPath(import.meta.url)',JSON.stringify(path.join(source,'pi-orchestrator-extension/src',name))),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText:text;
 const ctx=vm.createContext({...globals},{codeGeneration:{strings:false,wasm:false}}),m={exports:{}};
 new vm.Script('(function(require,module,exports){'+js+'\n})',{filename:file}).runInContext(ctx)(n=>Object.hasOwn(imports,n)?imports[n]:deny(),m,m.exports);return m.exports;
}
const tick=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
const results=[];
async function collectorCase(label,{bad,lateClose=false,latePublication=false,cancel=false,endFirst=false}={}){
 const requestRoot=path.resolve('C:/FINITE/request'),workspace=path.resolve('C:/FINITE/workspace'),evidence=path.resolve('C:/FINITE/evidence');
 const file=path.join(requestRoot,'request.json'),artifact=path.join(requestRoot,'aggregate-evidence.json');let wall=1000,fdOpen=false,fdClosed=false,written,closeJoined=false,endedJoined=false,releases=0;
 const bound={started:1000,deadline:301000},launchId='12345678-1234-1234-1234-123456789abc',pid=41;
 const request={runDir:requestRoot,sourceRoot:source,cwd:workspace,evidenceRoots:[evidence],launchId,level:3,rehearsal:'health-only'};
 const local={rehearsal:'health-only',localHealthSettled:true,aggregateAcceptance:'unknown',launchId,bound,realRoleRequests:0,realRoleStarts:0,productMutation:false,fence:{admittedHealthRequests:2,realRoleRequests:0},benignRoot:{accepted:true},launchOutcome:{attempts:[1,2].map(()=>({role:'health',model:'success',tree:{status:'clean'}})),facts:[1,2].map(()=>({code:'HEALTH_PONG_ACCEPTED',detail:{toolTelemetryComplete:true,totalTools:0}}))},routes:[1,2].map(i=>({provider:'openai-codex',model:i===1?'gpt-6-astra:high':'gpt-6.1-sol:high',ok:true,cleanup:{status:'clean'},routeTiming:{operation:'op'+i,status:'success',allowanceMs:88000,elapsedMs:i*1000}}))};
 const host={pid,provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',extensionsBound:true},identity={pid,birth:'finite'},completion={pid,sdkSettled:true,initialOutcome:'incomplete',orchestrationOutcome:'incomplete'};
 const tree={status:'clean',unknown:[],survivors:[],nativeJob:{empty:true,rootClosed:true,observerEnded:true},members:[{pid,born:'finite'}]};
 const monitor={acquisition:'observer-returned',validation:'UNKNOWN',acceptedConnection:true,acceptedHello:true,reason:'UNKNOWN',exitObserved:true,exitCode:0,signal:null};
 if(bad==='local')local.localHealthSettled=false;if(bad==='route')local.routes[1].ok=false;if(bad==='host')host.model='gpt-6.1-sol';if(bad==='member')tree.members=[];if(bad==='ownership')tree.unknown=['unproven'];if(bad==='pong')local.launchOutcome.facts=[];
 const documents=new Map([[file,request],...Object.entries({'health-only-local.json':local,'started.json':host,'host-launch.json':identity,'completion.json':completion}).map(([n,v])=>[path.join(requestRoot,'run',n),v])]);
 const safeFs={lstatSync:()=>({isSymbolicLink:()=>false}),realpathSync:{native:p=>p},readFileSync(p){if(p===path.join(requestRoot,'run/events.jsonl'))return '';assert(documents.has(p));return JSON.stringify(documents.get(p));},existsSync:()=>false,mkdirSync(){},openSync(p,mode){assert.equal(p,artifact);assert.equal(mode,'wx');fdOpen=true;return 9;},writeFileSync(fd,text){assert.equal(fd,9);assert(fdOpen);written=JSON.parse(text);},closeSync(fd){assert.equal(fd,9);assert(fdOpen);fdOpen=false;fdClosed=true;if(latePublication)wall=301000;}};
 const clock=class extends Date{static now(){return wall;}};
 const binding=load('health-only-binding.cjs',{'node:fs':safeFs,'node:path':path,'node:crypto':require('node:crypto')},{Date:clock});
 const controller=new AbortController();let end,worker,beforeCreate;
 const owned={prepareOwnedWorker(exe,argv,options,recorder,release){assert(fdOpen,'aggregate descriptor reserved before effects');assert.equal(options.windowsHide,true);assert.equal(options.stdio.join(','),'ignore,pipe,pipe');beforeCreate=release;worker=new EventEmitter();worker.stdout=new EventEmitter();worker.stderr=new EventEmitter();worker.stdin={end(){assert(closeJoined&&endedJoined);}};worker.pid=40;recorder.attachOwnership({current:()=>tree});return {worker,started:Promise.resolve(worker),ended:new Promise(r=>{end=()=>{endedJoined=true;r();};}),monitorSnapshot:()=>monitor};},activateOwnedWorker(){beforeCreate(()=>releases++);}};
 const collector=load('health-only-collector.ts',{'node:fs':safeFs,'node:path':path,'node:url':require('node:url'),'node:crypto':require('node:crypto'),'./worker-ownership':owned,'./health-only-binding.cjs':binding,'./health-only-owned-root':{releaseHealthOnlyRoot:binding.releaseHealthOnlyRoot}},{Date:clock});
 let done=false;const promise=collector.collectHealthOnlyRehearsal(file,controller.signal).then(x=>{done=true;return x;});await tick();assert(!done);
 const close=()=>{closeJoined=true;worker.emit('close',0,null);};
 if(cancel)controller.abort();if(lateClose)wall=301000;
 if(endFirst){end();await tick();assert(!done);close();}else{close();await tick();assert(!done);end();}
 const result=await promise;assert(fdClosed&&!fdOpen);assert.equal(releases,1);assert.equal(result.accepted,!(bad||lateClose||latePublication||cancel));
 if(result.accepted){assert.equal(written.local.routes[0].routeTiming.elapsedMs,1000);assert.equal(written.local.routes[1].routeTiming.elapsedMs,2000);assert.equal(written.artifactType,'HEALTH_ONLY_AGGREGATE_EVIDENCE_NOT_VERDICT');assert(!Object.hasOwn(written,'accepted'));}
 if(latePublication){assert(written);assert.equal(result.accepted,false,'evidence file is not afterclose PASS');}
 results.push({label,accepted:result.accepted,closed:fdClosed,modelFree:true});
}
function bindingCorpus(){
 // Production validateBinding/preparedSession with new in-memory public fixtures.
 const run=path.resolve('C:/BIND/run'),frozen=path.resolve('C:/BIND/frozen'),workspace=path.resolve('C:/BIND/workspace'),original=path.resolve('C:/BIND/original'),evidence=path.resolve('C:/BIND/evidence');
 const bp=path.join(run,'health-only-binding.json'),cp=path.join(run,'config.json'),cmd=path.join(run,'command.txt'),pub='pi-orchestrator-extension/src/health-only-binding.cjs';
 const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
 let wall=1000;const files=new Map(),put=(p,s)=>files.set(p,Buffer.from(typeof s==='string'?s:JSON.stringify(s)));
 const cfg={healthOnlyBinding:bp,launchId:'12345678-1234-1234-1234-123456789abc',frozenRoot:frozen,cwd:workspace,runDir:run,evidenceRoots:[evidence],runtimeFreshness:{revision:'finite'},provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true},commandFile:cmd};
 put(cp,cfg);put(cmd,'/orchestrate run -- finite');put(path.join(frozen,pub),'public-test-bytes');
 for(const n of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs']){put(path.join(run,'host',n),'inert-'+n);put(path.join(frozen,'agent/skills/headless-orchestration/scripts',n),'inert-'+n);}
 const b={schemaVersion:1,kind:'owner917-health-only',launchId:cfg.launchId,bound:{started:1000,deadline:301000},configPath:cp,configSha256:hash(files.get(cp)),command:files.get(cmd).toString(),commandSha256:hash(files.get(cmd)),sourceRoot:frozen,originalSource:original,workspace,evidenceRoots:[evidence],runDir:run,runsRoot:path.join(run,'runtime/runs'),revision:'finite',files:[{relative:pub,sha256:hash(files.get(path.join(frozen,pub)))}]};put(bp,b);
 const environment={PI_OWNER917_HEALTH_BINDING:bp,PI_ORCHESTRATOR_RUNS_ROOT:b.runsRoot,PI_RUNTIME_SOURCE_ROOT:frozen};
 const processDouble={env:environment,argv:['node',path.join(run,'host/orchestrate-host.mjs'),cp],cwd:()=>workspace,pid:42};
 const safeFs={lstatSync:()=>({isSymbolicLink:()=>false,isFile:()=>true,nlink:1}),realpathSync:{native:p=>p},readFileSync:p=>{assert(files.has(p));return files.get(p);},existsSync:p=>files.has(p),writeFileSync(p,s,o){assert.equal(o.flag,'wx');assert(!files.has(p));put(p,s);}};
 const binding=load('health-only-binding.cjs',{'node:fs':safeFs,'node:path':path,'node:crypto':require('node:crypto')},{Date:class extends Date{static now(){return wall;}},process:processDouble,performance:{timeOrigin:1000}});
 assert(binding.validateBinding(bp,{environment}));
 for(const [label,mutate,restore]of [
  ['wrongroute',()=>{cfg.model='gpt-6.1-sol';put(cp,cfg);},()=>{cfg.model='gpt-6-astra';put(cp,cfg);}],
  ['changedmember',()=>put(path.join(frozen,pub),'changed'),()=>put(path.join(frozen,pub),'public-test-bytes')],
  ['wrongcommand',()=>put(cmd,'/orchestrate run -- other'),()=>put(cmd,b.command)],
  ['expired',()=>{wall=301000;},()=>{wall=1000;}],
  ['wrongenv',()=>{environment.PI_RUNTIME_SOURCE_ROOT=original;},()=>{environment.PI_RUNTIME_SOURCE_ROOT=frozen;}],
 ]){mutate();assert.throws(()=>binding.validateBinding(bp,{environment}));restore();results.push({label:'binding-'+label,refused:true});}
 const session=binding.preparedSession(frozen,environment);processDouble.argv[1]='wrong-host';assert.throws(()=>session.claim(b.command,workspace));processDouble.argv[1]=path.join(run,'host/orchestrate-host.mjs');
 session.claim(b.command,workspace);assert.throws(()=>session.claim(b.command,workspace));
 const bound={started:1000,deadline:301000};let releases=0;binding.releaseHealthOnlyRoot(()=>releases++,bound,undefined,()=>300999);assert.throws(()=>binding.releaseHealthOnlyRoot(()=>releases++,bound,undefined,()=>301000));assert.equal(releases,1);
 results.push({label:'fresh-revalidation-host-claim-oneuse-release-boundary',passed:true});
}
async function sdkConsumer(){
 // No SDK provisioning or catalogue/auth/session/model runtime creation.
 const sdkPath='C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent';
 const sdkRequire=createRequire(path.join(sdkPath,'package.json'));
 const {createJiti}=sdkRequire('jiti');const jiti=createJiti(__filename,{fsCache:false,moduleCache:false});
 const fence=jiti(path.join(src,'health-only-fence.cjs'));
 const valid=model=>({optionKeys:['admission','agents','cwd','allowLocalModel','signal','modelOverride','disableProviderRefusalRetry','waitForSettlement','phaseMutates'],allowLocalModel:false,agentName:'preflight',task:'Reply with the single word: pong',profile:{name:'preflight',tools:[]},route:{provider:'openai-codex',model},role:'health',batchKind:'health',phaseMutates:false,waitForSettlement:true,disableProviderRefusalRetry:true});
 await fence.withHealthOnlyFence(async()=>{fence.assertHealthOnlyRequest(valid('gpt-6-astra:high'));fence.assertHealthOnlyRequest(valid('gpt-6.1-sol:high'));assert.throws(()=>fence.assertHealthOnlyRequest(valid('gpt-6-astra:high')));});
 for(const mutate of [r=>r.route.model='gpt-6-astra:low',r=>r.route.provider='fallback',r=>r.route.modelIsPiDefault=true,r=>r.entitlement={kind:'retry'},r=>r.profile.tools=['read']])await fence.withHealthOnlyFence(async()=>{const r=valid('gpt-6-astra:high');mutate(r);assert.throws(()=>fence.assertHealthOnlyRequest(r));});
 const sdk=await import(pathToFileURL(path.join(sdkPath,'dist/index.js')).href);
 const session=load('health-only-session.ts',{'typebox':installed('typebox'),'./health-only-binding.cjs':{preparedSession:()=>({claim:deny})},'./health-only-fence.cjs':fence});
 const settingsManager=sdk.SettingsManager.inMemory({retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
 const loader=new sdk.DefaultResourceLoader({cwd:source,agentDir:path.resolve('C:/FINITE/NONAUTH-agent'),settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt:'Finite registration only.',extensionFactories:[pi=>{assert(session.registerPreparedHealthOnly(pi,source));}]});
 await loader.reload();const extensions=loader.getExtensions();assert.equal(extensions.errors.length,0);assert.equal(extensions.extensions.length,1);
 results.push({label:'published-installed-SDK-resource-registration-and-Jiti-fence',modelRequests:0,passed:true});
}
async function main(){
 // Deny subprocess/network capabilities before SDK import; source VM admits ONLY
 // explicit modules. No native/private model/runtime/config IO is performed.
 const guard=p=>{if(typeof p!=='string'&&!Buffer.isBuffer(p))return;const s=String(p),publicModule=s.includes('node_modules')&&/\.(?:js|mjs|cjs)$/.test(s);if(/[\\/]native(?:[\\/]|$)|[\\/]PiSharedLogin(?:[\\/]|$)|[\\/](?:auth|settings|models|models-store|public-models-store)\.json$/i.test(s)||!publicModule&&/[\\/](?:profiles?|sessions?)(?:[\\/]|$)/i.test(s))deny();};
 for(const key of ['readFileSync','statSync','lstatSync','accessSync','existsSync','readdirSync','openSync','realpathSync']){const original=fs[key];const wrapped=(p,...args)=>{guard(p);return original(p,...args);};if(original.native)wrapped.native=(p,...args)=>{guard(p);return original.native(p,...args);};fs[key]=wrapped;}
 for(const key of ['readFile','stat','lstat','access','readdir','open','realpath']){const original=fs.promises[key].bind(fs.promises);fs.promises[key]=async(p,...args)=>{guard(p);return original(p,...args);};}
 for(const key of ['writeFileSync','appendFileSync','mkdirSync','renameSync','unlinkSync','rmSync','copyFileSync'])fs[key]=deny;
 const cp=require('node:child_process');for(const k of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[k]=deny;
 for(const n of ['node:http','node:https']){const h=require(n);h.request=h.get=deny;}const net=require('node:net');net.connect=net.createConnection=net.createServer=deny;global.fetch=deny;require('node:module').syncBuiltinESMExports();
 bindingCorpus();for(const opts of [{},{endFirst:true},{lateClose:true},{latePublication:true},{cancel:true},...['local','route','host','member','ownership','pong'].map(bad=>({bad}))])await collectorCase('collector-'+JSON.stringify(opts),opts);
 await sdkConsumer();console.log(JSON.stringify({passed:true,actualHealthPASS:false,actualNativeProof:false,results},null,2));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
