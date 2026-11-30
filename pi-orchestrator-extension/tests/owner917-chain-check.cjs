'use strict';
// Provider-free REAL SDK/registration/context/held dispatch, fresh production
// preparation generator. Public provenance/freeze/shared-selection are explicitly
// MODEL-FREE I/O doubles (no runnable freeze or observer/host/provider proof).
// Native/provider/network/private boundaries DENY before access, never simulate pongs.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const Module=require('node:module'),{pathToFileURL}=require('node:url'),{randomUUID,createHash}=require('node:crypto');
async function main(source,candidate,output){
 const binding=require('../src/health-only-binding.cjs');
 [source,candidate,path.dirname(output)].forEach(binding.physical);assert(!fs.existsSync(output));
 binding.separate([source,candidate,output===path.dirname(output)?output:path.dirname(output)]);
 fs.mkdirSync(output);const results=[],denials={native:0,provider:0,network:0,private:0,child:0,shared:0};
 const sdkRoot='C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent';
 const installedRequire=Module.createRequire(path.join(sdkRoot,'package.json'));
 const runtimePath=path.join(source,'agent/extensions/lib/runtime-freshness.cjs');
 const realRuntime=require(runtimePath);
 const read=fs.readFileSync.bind(fs),lstat=fs.lstatSync.bind(fs),exists=fs.existsSync.bind(fs);
 const owned=[output],temp=binding.physical('C:\\Users\\you\\AppData\\Local\\Temp');
 const contains=(root,p)=>{const r=path.relative(root,p);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
 function guard(p){if(typeof p!=='string'&&!Buffer.isBuffer(p))return;const s=String(p);
  if(/[\\/]PiSharedLogin(?:[\\/]|$)/i.test(s)){denials.shared++;throw Object.assign(Error('MODEL_FREE_SHARED_LOOKUP_DENIED'),{code:'ENOENT'});}
  if(/[\\/]native(?:[\\/]|$)/i.test(s)){denials.native++;throw Object.assign(Error('MODEL_FREE_NATIVE_ACCESS_DENIED'),{code:'ENOENT'});}
  if(/(?:auth(?:\.json)?|models-store\.json|public-models-store\.json|settings\.json|models\.json|profiles?|sessions?)(?:[\\/]|$)/i.test(s)
   &&!owned.some(r=>contains(r,s))&&!s.includes('node_modules')){denials.private++;throw Error('PRIVATE_ACCESS_DENIED');}
 }
 fs.readFileSync=(p,...a)=>{guard(p);return read(p,...a);};fs.lstatSync=(p,...a)=>{guard(p);return lstat(p,...a);};fs.existsSync=p=>{guard(p);return exists(p);};
 // Cover synchronous AND asynchronous diagnostic/setup IO before access.
 for(const name of ['openSync','statSync','accessSync','readdirSync','realpathSync']){const original=fs[name].bind(fs);const wrapped=(p,...a)=>{guard(p);return original(p,...a);};
  if(fs[name].native){const native=fs[name].native.bind(fs[name]);wrapped.native=(p,...a)=>{guard(p);return native(p,...a);};}fs[name]=wrapped;}
 for(const name of ['open','stat','lstat','access','readdir','readFile','realpath']){const original=fs.promises[name].bind(fs.promises);fs.promises[name]=async(p,...a)=>{guard(p);return original(p,...a);};}
 const cp=require('node:child_process');for(const n of ['spawn','spawnSync','exec','execSync','execFile','execFileSync'])cp[n]=()=>{denials.child++;throw Error('CHILD_CREATION_DENIED');};
 const net=require('node:net');net.connect=net.createConnection=()=>{denials.network++;throw Error('NETWORK_DENIED');};
 for(const n of ['node:http','node:https']){const h=require(n);h.request=h.get=()=>{denials.network++;throw Error('NETWORK_DENIED');};}
 global.fetch=()=>{denials.network++;throw Error('NETWORK_DENIED');};
 Module.syncBuiltinESMExports();
 const load=Module._load,resolve=Module._resolveFilename;
 const provenance={...realRuntime,sourceIdentity:()=>{throw Error('NATIVE_IDENTITY_NOT_AUTHORIZED_IN_TEST');},resolveRuntime:({cli,sourceRoot})=>({
  packageRoot:cli?path.resolve(path.dirname(cli),'..'):sdkRoot,cli:cli||path.join(sdkRoot,'dist/cli.js'),sourceRoot,revision:'a'.repeat(40),frozenReason:'MODEL_FREE_PUBLIC_PROVENANCE_DOUBLE',state:'intentional-freeze'})};
 Module._load=function(request,parent,isMain){if(request.endsWith('runtime-freshness.cjs'))return provenance;
  if(!request.includes('node_modules')&&(request.endsWith('shared-login/selector.cjs')||request.endsWith('shared-login\\selector.cjs')))return {selection:()=>undefined};
  return load.call(this,request,parent,isMain);};
 Module._resolveFilename=function(request,parent,...rest){try{return resolve.call(this,request,parent,...rest);}catch(e){if(!request.startsWith('.')&&!path.isAbsolute(request))return installedRequire.resolve(request);throw e;}};
 // ESM-to-CJS shared selector lookup is stopped before any published/private IO.
 // Actual SDK selectors see a denied-before-access ENOENT for the shared publication;
 // no private directory, publication or service is inspected.
 const sdk=await import(pathToFileURL(path.join(sdkRoot,'dist/index.js')).href);
 const reload=sdk.DefaultResourceLoader.prototype.reload;
 sdk.DefaultResourceLoader.prototype.reload=async function(...a){const r=await reload.apply(this,a);const errors=this.getExtensions().errors;if(errors.length)fs.writeFileSync(path.join(output,'resource-errors-'+randomUUID()+'.json'),JSON.stringify(errors.map(e=>({path:e.path,missingModule:/Cannot find module '([^']+)'/.exec(e.error)?.[1],known:/HEALTH_ONLY_[A-Z_]+/.exec(e.error)?.[0],category:['MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND','PRIVATE_ACCESS_DENIED','HEALTH_ONLY_PREPARATION_BINDING_REFUSED'].find(t=>String(e.error).includes(t)),publicLine:/([^\n]{0,60}\.ts):(\d+)/.exec(e.error)?.[0]}))),{flag:'wx'});return r;};
 const createRuntime=sdk.ModelRuntime.create.bind(sdk.ModelRuntime);
 sdk.ModelRuntime.create=async options=>{try{return await createRuntime(options);}catch(e){fs.writeFileSync(path.join(output,'metadata-refusal-'+randomUUID()+'.json'),JSON.stringify({name:e.name,code:e.code,publicFrames:e.stack?.split('\n').slice(1,9).map(l=>{const m=/((?:file:\/\/\/)?C:[^()]*?):(\d+):(\d+)/.exec(l);return m&&m[1].replaceAll('/',path.sep).includes('node_modules')?{path:m[1],line:+m[2],column:+m[3]}:null;}),denials,knownBoundary:['PRIVATE_ACCESS_DENIED','PROVIDER_OR_AUTH_DENIED_BEFORE_ACCESS','NETWORK_DENIED'].find(t=>e.message===t)||null}),{flag:'wx'});throw e;}};
 for(const name of ['stream','complete','streamSimple','completeSimple','getAuth','checkAuth'])sdk.ModelRuntime.prototype[name]=()=>{denials.provider++;throw Error('PROVIDER_OR_AUTH_DENIED_BEFORE_ACCESS');};
 const scripts='agent/skills/headless-orchestration/scripts';
 function copyDir(from,to){fs.mkdirSync(to,{recursive:true});for(const d of fs.readdirSync(from,{withFileTypes:true})){assert(!d.isSymbolicLink());const a=path.join(from,d.name),b=path.join(to,d.name);if(d.isDirectory())copyDir(a,b);else if(/\.(?:ts|cjs|mjs|json)$/.test(d.name))fs.writeFileSync(b,read(a),{flag:'wx'});}}
 const overlay=path.join(output,'public-source');
 copyDir(path.join(source,'pi-orchestrator-extension/src'),path.join(overlay,'pi-orchestrator-extension/src'));
 copyDir(path.join(source,'agent/extensions/lib'),path.join(overlay,'agent/extensions/lib'));
 for(const n of ['runtime-binding.cjs','client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','patches/runtime-policy.json']){const target=path.join(overlay,'agent/shared-login',n);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,read(path.join(source,'agent/shared-login',n)),{flag:'wx'});}
 fs.mkdirSync(path.join(overlay,scripts),{recursive:true});
 for(const n of ['launch.mjs','host-dispatch.mjs','host-context.cjs','orchestrate-host.mjs','freeze-inputs.cjs','l2-helper-request-contract.mjs'])fs.writeFileSync(path.join(overlay,scripts,n),read(path.join(source,scripts,n)),{flag:'wx'});
 fs.writeFileSync(path.join(overlay,'pi-orchestrator-extension/package.json'),read(path.join(source,'pi-orchestrator-extension/package.json')),{flag:'wx'});
 // Only explicitly selected candidate public source overrides, never dependencies/native.
 for(const n of fs.readdirSync(path.join(candidate,'pi-orchestrator-extension/src')))fs.copyFileSync(path.join(candidate,'pi-orchestrator-extension/src',n),path.join(overlay,'pi-orchestrator-extension/src',n));
 fs.copyFileSync(path.join(candidate,scripts,'prepare-coordinator.mjs'),path.join(overlay,scripts,'prepare-coordinator.mjs'));
 const {prepareCoordinator}=await import(pathToFileURL(path.join(overlay,scripts,'prepare-coordinator.mjs')).href);
 const {validateConfig}=await import(pathToFileURL(path.join(overlay,scripts,'launch.mjs')).href);
 const {runStockHost}=await import(pathToFileURL(path.join(overlay,scripts,'orchestrate-host.mjs')).href);
 const {createHostDispatch}=await import(pathToFileURL(path.join(overlay,scripts,'host-dispatch.mjs')).href);
 const sourceBefore=['launch.mjs','host-dispatch.mjs','host-context.cjs','orchestrate-host.mjs'].map(n=>[n,createHash('sha256').update(read(path.join(source,scripts,n))).digest('hex')]);
 const publicModels=['gpt-6-astra','gpt-6.1-sol'].map(id=>({id,provider:'openai-codex',name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:200000,maxTokens:4096,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}));
 const originalNow=Date.now;let clock=originalNow();Date.now=()=>clock;
 const originalArgv=process.argv.slice(),originalCwd=process.cwd();
 const enter=x=>{process.argv=[process.execPath,path.join(x.cfg.runDir,'host/orchestrate-host.mjs'),x.configPath];process.chdir(x.cfg.cwd);};
 async function sdkPrompt(x,command=x.exact,{cwd=x.cfg.cwd,thinkingLevel='high',probeFallback=true}={}){
  const {createPrivateContextMirror,createPublicationSanitizer}=require(path.join(overlay,scripts,'host-context.cjs'));
  const {sanitizeWorkerValue}=require(path.join(overlay,'pi-orchestrator-extension/src/streaming-redactor.cjs'));
  const dispatch=createHostDispatch(command),settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
  const agentDir=path.join(x.cfg.runDir,'runtime/agent');
  const runtime=await sdk.ModelRuntime.create({authPath:path.join(agentDir,'auth.json'),modelsPath:path.join(agentDir,'models.json'),modelsStorePath:path.join(agentDir,'public-models-store.json'),allowModelNetwork:false,refreshOnCreate:false});
  const resources=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,additionalExtensionPaths:[x.cfg.extension],extensionsOverride:dispatch.extensionsOverride,extensionFactories:[dispatch.extension],systemPrompt:'Model-free command routing, no model turn.'});
  await resources.reload();
  if(resources.getExtensions().errors.length)return {registrationRefused:true};
  const publication=createPublicationSanitizer(sanitizeWorkerValue),mirror=createPrivateContextMirror(sdk.SessionManager,cwd,path.join(x.root,'sdk-mirror-'+randomUUID()+'.jsonl'),publication);
  let session;
  try{({session}=await sdk.createAgentSession({cwd,agentDir,modelRuntime:runtime,model:runtime.getModel('openai-codex','gpt-6-astra'),thinkingLevel,resourceLoader:resources,settingsManager,tools:['orchestrate','read'],sessionManager:mirror.sessionManager}));
   const errors=[];session.subscribe(e=>{if(e.type==='message_end'&&e.message?.customType==='orchestrate-result')dispatch.observe(e.message.details);});
   await session.bindExtensions({mode:'json',onError:e=>{errors.push(e.event);dispatch.refuse();},uiContext:{notify(){},setStatus(){},setWidget(){},setEditorText(){},onTerminalInput:()=>()=>{}}});
   await session.prompt(command);await session.waitForIdle();
   // The opted-in session must swallow unknown/plain/extension product prompts
   // before model/auth, including disabled template expansion.
   if(probeFallback){await session.prompt('Plan and implement product work',{expandPromptTemplates:false});
   await session.prompt('/unknown-product-entry');}
   return {registrationRefused:false,errors,facts:dispatch.facts(),supervise:dispatch.shouldSupervise()};
  }finally{session?.dispose();mirror.close();}
 }
 async function fresh(label,mutate=()=>{},prepare=prepareCoordinator,optIn=true){
  process.chdir(originalCwd);process.argv=originalArgv.slice();
  delete process.env.PI_OWNER917_HEALTH_BINDING;delete process.env.PI_OWNER917_HEALTH_ORIGIN;
  clock=originalNow();const launchId=randomUUID(),root=path.join(temp,'pi-headless-'+launchId);assert(!exists(root));
  binding.separate([temp,source,candidate,output]); // Temp parent is external to SOURCE/outputs.
  fs.mkdirSync(root);owned.push(root);
  for(const n of ['home','cache'])fs.mkdirSync(path.join(root,n));
  process.env.HOME=path.join(root,'home');process.env.USERPROFILE=path.join(root,'home');process.env.PSModuleAnalysisCachePath=path.join(root,'cache','ModuleAnalysisCache');
  const cwd=path.join(output,label+'-workspace'),evidence=path.join(output,label+'-evidence');fs.mkdirSync(cwd);fs.mkdirSync(evidence);
  const request={launchId,runDir:root,sourceRoot:overlay,cwd,evidenceRoots:[evidence],level:3,...(optIn?{rehearsal:'health-only'}:{}),task:'Finite model-free route/refusal check, never product work.',writeSet:['fixture.cjs'],publicModels,frozenReason:'MODEL_FREE_PUBLIC_PROVENANCE_DOUBLE'};
  const requestFile=path.join(root,'request.json');fs.writeFileSync(requestFile,JSON.stringify(request),{flag:'wx'});
  let configPath;
  await prepare(requestFile,{selection:()=> 'MODEL_FREE_NO_SHARED_ACCESS',admit:async()=>{},loadMetadataSdk:async()=>sdk,
   freezePublic(_request,_runtime,frozenRoot){copyDir(overlay,frozenRoot);
    const files=[];function list(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,d.name);if(d.isDirectory())list(p);else files.push({relative:path.relative(frozenRoot,p).split(path.sep).join('/'),sha256:createHash('sha256').update(read(p)).digest('hex')});}}list(frozenRoot);
    const dist=path.join(frozenRoot,'node_modules/@earendil-works/pi-coding-agent/dist');fs.mkdirSync(dist,{recursive:true});
    for(const n of ['index.js','cli.js'])fs.writeFileSync(path.join(dist,n),'// MODEL-FREE path placeholder. NOT SDK; real installed SDK is loaded by test I/O seam.\n',{flag:'wx'});
    return {revision:'a'.repeat(40),files};},
   launchPrepared:async p=>{configPath=p;}});
  // Candidate01 predates the source-only launch seam: its attempted launcher
  // is denied before creation; consume its actually generated config instead.
  if(!configPath&&prepare!==prepareCoordinator)configPath=path.join(root,'run/config.json');
  if(!configPath)throw Error('PREPARATION_FAILED: '+read(path.join(root,'failed.json'),'utf8'));
  fs.writeFileSync(path.join(output,label+'-preparation.json'),JSON.stringify({root,configPath,failure:exists(path.join(root,'failed.json'))?JSON.parse(read(path.join(root,'failed.json'),'utf8')):null}),{flag:'wx'});
  const cfg=JSON.parse(read(configPath,'utf8')),exact=read(cfg.commandFile,'utf8');
  mutate({root,cfg,configPath,exact,request});
  return {root,cfg,configPath,exact,request};
 }
 // Current grammar RED: actual previous generator, not manually rewritten bytes.
 const prior=path.join(output,'prior-grammar-source');fs.mkdirSync(prior);
 // Copy ONLY the original public preparation module into its matching source layout.
 const priorFile=path.join(overlay,scripts,'prior-prepare.mjs');
 fs.writeFileSync(priorFile,read(path.join('C:\\Users\\you\\round10.3-owner917-candidate-01',scripts,'prepare-coordinator.mjs')),{flag:'wx'});
 const priorModule=await import(pathToFileURL(priorFile).href);
 const priorBudget=priorModule.physicalBudget({healthRoutes:['openai-codex/gpt-6-astra','openai-codex/gpt-6.1-sol']});assert.equal(priorBudget.minimum,5);
 // Exercise prior FULL preparation with same fixture I/O by temporarily using its function.
 // It is parameterized below through the same fresh production request interface.
 const red=await fresh('red',()=>{},priorModule.prepareCoordinator);
 assert.throws(()=>validateConfig(red.configPath,{requireLogin:false}),/LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED/);
 results.push({case:'prior-production-generated-grammar-RED',root:red.root,command:read(red.cfg.commandFile,'utf8')});
 // The RED launcher trap is expected; no child was acquired.
 results.push({case:'RED-preparation-boundary',deniedChildAcquisitions:denials.child});denials.child=0;
 const green=await fresh('green');
 assert.equal(read(green.cfg.commandFile,'utf8'),green.exact);
 validateConfig(green.configPath,{requireLogin:false});
 // Held host entry validates AGAIN and uses real SDK resource loader, memory context,
 // held dispatch and exact generated prompt. Native access will be denied before IO.
 enter(green);
 await runStockHost(green.configPath,{admit:async()=>{},loadSdk:async()=>sdk,validate:p=>validateConfig(p,{requireLogin:false})});
 const local=JSON.parse(read(path.join(green.cfg.runDir,'command-result.json'),'utf8'));
 assert.equal(local.rehearsal,'health-only');assert.equal(local.status,'blocked_infrastructure');assert.equal(local.localHealthSettled,false);
 const returned=JSON.parse(read(path.join(green.cfg.runDir,'command-returned.json'),'utf8'));assert.equal(returned.initialOutcome,'blocked_infrastructure');
 results.push({case:'candidate-generated-exact-bytes-real-SDK-refusal',root:green.root,returned,local});
 // Reuse is denied by the persistent single-use claim, not a stale in-memory cache.
 const env={...process.env};assert.throws(()=>binding.validateBinding(green.cfg.healthOnlyBinding,{environment:env}),/BINDING_REFUSED/);
 for(const [label,change] of [
  ['missing-binding',x=>{delete process.env.PI_OWNER917_HEALTH_BINDING;}],
  ['invalid-binding',x=>fs.writeFileSync(x.cfg.healthOnlyBinding,'{}')],
  ['wrong-bytes',x=>fs.appendFileSync(x.cfg.commandFile,' ')],
  ['wrong-root',x=>{process.env.PI_ORCHESTRATOR_RUNS_ROOT=x.request.cwd;}],
  ['expired',x=>{clock+=75000;}],
  ['wrong-host',x=>{x.cfg.model='gpt-6.1-sol';fs.writeFileSync(x.configPath,JSON.stringify(x.cfg));}],
 ]){
  const x=await fresh(label,change);enter(x);let valid=false;
  try{binding.preparedSession(x.cfg.frozenRoot);valid=true;}catch{}
  assert.equal(valid,false,label);assert(!exists(path.join(x.cfg.runDir,'health-only-consumed.json')));
  assert.deepEqual(fs.readdirSync(path.join(x.cfg.runDir,'runtime/runs')),[]);
  const sdkResult=await sdkPrompt(x);assert(sdkResult.registrationRefused||sdkResult.errors?.length,label);
  assert.deepEqual(fs.readdirSync(path.join(x.cfg.runDir,'runtime/runs')),[]);
  results.push({case:label,refusedBeforeAdmission:true,root:x.root,sdkResult});
 }
 for(const [label,command,opts]of [
  ['direct-mismatched-command','/orchestrate run -- product',{}],
  ['wrong-context-host',undefined,{thinkingLevel:'low'}],
  ['wrong-context-workspace',undefined,{cwd:path.join(output,'green-evidence')}],
 ]){const x=await fresh(label);enter(x);const sdkResult=await sdkPrompt(x,command??x.exact,opts);assert(sdkResult.errors?.length);assert(!sdkResult.supervise);assert.deepEqual(fs.readdirSync(path.join(x.cfg.runDir,'runtime/runs')),[]);results.push({case:label,sdkResult,refusedBeforeAdmission:true});}
 const expanded=await fresh('control-expansion');enter(expanded);
 for(const [name,bytes]of [
  ['role-route',expanded.exact.replace('--planner-model gpt-6-astra:high','--planner-model gpt-6.1-sol:high')],
  ['fallback',expanded.exact.replace(' -- ',' --fallback-provider openai-codex -- ')],
  ['retry',expanded.exact.replace('--max-retries 0','--max-retries 1')],
  ['tool-expansion',expanded.exact.replace(' -- ',' --tools read,bash -- ')],
 ]){const sdkResult=await sdkPrompt(expanded,bytes);assert(sdkResult.errors?.length);assert(!sdkResult.supervise);assert(!exists(path.join(expanded.cfg.runDir,'health-only-consumed.json')));assert.deepEqual(fs.readdirSync(path.join(expanded.cfg.runDir,'runtime/runs')),[]);results.push({case:'real-SDK-'+name+'-expansion-refused',sdkResult});}
 // Refuse DIRECT attachment even to otherwise valid fresh preparation.
 const direct=await fresh('direct-host-identity');assert.throws(()=>binding.preparedSession(direct.cfg.frozenRoot),/BINDING_REFUSED/);
 // Same original bound crossing at the production release callback, no timer/sleep.
 const bound={started:1000,deadline:76000};let releases=0;
 binding.releaseHealthOnlyRoot(()=>releases++,bound,undefined,()=>75999);assert.equal(releases,1);
 await Promise.resolve();assert.throws(()=>binding.releaseHealthOnlyRoot(()=>releases++,bound,undefined,()=>76000));
 const controller=new AbortController();controller.abort();assert.throws(()=>binding.releaseHealthOnlyRoot(()=>releases++,bound,controller.signal,()=>1001));assert.equal(releases,1);
 results.push({case:'same-bound-expired-and-cancelled-release',releases,refusedBeforeRootCreation:true});
 const artifact={artifactType:'HEALTH_ONLY_AGGREGATE_EVIDENCE_NOT_VERDICT'};
 const published=path.join(output,'aggregate-publication-clock.json');const pubfd=fs.openSync(published,'wx',0o600);
 const ticks=[1001,1001,76000];assert.throws(()=>binding.publishAggregateEvidence(pubfd,artifact,bound,undefined,()=>ticks.shift()));
 assert(!read(published,'utf8').includes('accepted'));assert.equal(JSON.parse(read(published,'utf8')).artifactType,artifact.artifactType);
 assert.throws(()=>binding.publishAggregateEvidence(-1,artifact,bound,undefined,()=>1001));
 const cancelledFile=path.join(output,'cancelled-publication.json'),cancelFd=fs.openSync(cancelledFile,'wx',0o600);
 assert.throws(()=>binding.publishAggregateEvidence(cancelFd,artifact,bound,controller.signal,()=>1001));fs.closeSync(cancelFd);assert.equal(read(cancelledFile).length,0);
 results.push({case:'aggregate-publication-expired-failed-cancelled-never-accepts',passed:true});
 // Structural overlap negatives are checked independently of checksums.
 for(const roots of [[direct.root,direct.request.cwd,direct.request.cwd],[source,path.join(source,'pi-orchestrator-extension')],[candidate,candidate],[direct.request.evidenceRoots[0],direct.request.evidenceRoots[0]]])assert.throws(()=>binding.separate(roots));
 results.push({case:'workspace-source-candidate-evidence-overlap',refused:true});
 Object.assign(process.env,{PI_OWNER917_HEALTH_BINDING:green.cfg.healthOnlyBinding,PI_RUNTIME_SOURCE_ROOT:green.cfg.frozenRoot,PI_ORCHESTRATOR_RUNS_ROOT:path.join(green.cfg.runDir,'runtime/runs')});enter(green);
 const reused=await sdkPrompt(green);assert(reused.registrationRefused);results.push({case:'reused-binding-real-registration',reused});
 const publication=await fresh('publication-denied');enter(publication);
 const open=fs.openSync;fs.openSync=(p,...a)=>{if(p===path.join(publication.cfg.runDir,'health-only-local.json'))throw Object.assign(Error('MODEL_FREE_PUBLICATION_DENIED'),{code:'EACCES'});return open(p,...a);};
 const publicationResult=await sdkPrompt(publication);fs.openSync=open;
 assert(publicationResult.errors?.length);assert.deepEqual(fs.readdirSync(path.join(publication.cfg.runDir,'runtime/runs')),[]);
 results.push({case:'publication-denied-before-admission',sdkResult:publicationResult});
 const ordinary=await fresh('ordinary-control',()=>{},prepareCoordinator,false);enter(ordinary);
 const ordinaryResult=await sdkPrompt(ordinary,'/orchestrate inspect --run-id finite-unknown',{probeFallback:false});
 assert(!ordinaryResult.registrationRefused);assert.deepEqual(fs.readdirSync(path.join(ordinary.cfg.runDir,'runtime/runs')),[]);
 const ordinaryBaseline=await fresh('ordinary-current-baseline',()=>{},prepareCoordinator,false);
 fs.writeFileSync(ordinaryBaseline.cfg.extension,read(path.join(source,'pi-orchestrator-extension/src/index.ts')));enter(ordinaryBaseline);
 const baselineResult=await sdkPrompt(ordinaryBaseline,'/orchestrate inspect --run-id finite-unknown',{probeFallback:false});
 assert.deepEqual(ordinaryResult,baselineResult);assert.deepEqual(fs.readdirSync(path.join(ordinaryBaseline.cfg.runDir,'runtime/runs')),[]);
 results.push({case:'ordinary-non-opt-in-real-registration-inspect',sdkResult:ordinaryResult,currentBaseline:baselineResult,identical:true});
 const normal=createHostDispatch('/orchestrate run -- finite');normal.observe({status:'incomplete',rehearsal:'health-only',runId:'finite'});assert.equal(normal.facts().initialOutcome,'incomplete');assert(!normal.shouldSupervise());
 for(const [n,h]of sourceBefore)assert.equal(createHash('sha256').update(read(path.join(source,scripts,n))).digest('hex'),h);
 assert.equal(denials.provider,0);assert.equal(denials.network,0);assert.equal(denials.private,0);assert.equal(denials.child,0);assert(denials.native>0);
 Date.now=originalNow;process.chdir(originalCwd);process.argv=originalArgv;
 results.push({case:'explicit-host-entry-argv-cwd-DATA-double',actualHostProcessProof:false});
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({providerFree:true,modelFreeDoubles:['public freshness/freeze path placeholders','shared selection absent'],notActualHostObserverOrHealthProof:true,denials,results,sourceBefore,passed:true},null,2)+'\n',{flag:'wx'});
}
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={main};
