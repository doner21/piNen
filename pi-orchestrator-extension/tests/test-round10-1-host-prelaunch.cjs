'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const cp=require('node:child_process');for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=()=>{throw Error('CHILD_CAPABILITY_DENIED');};require('node:module').syncBuiltinESMExports();
const scripts=path.resolve(__dirname,'../../agent/skills/headless-orchestration/scripts');
const methods=['isPersisted','getCwd','getSessionDir','usesDefaultSessionDir','getSessionId','getSessionFile','getSessionName','getLeafId','getLeafEntry','getEntry','getChildren','getLabel','getBranch','buildContextEntries','buildSessionProjection','buildSessionContext','getHeader','getEntries','getTree','appendMessage','appendThinkingLevelChange','appendModelChange','appendUsage','appendCompaction','appendCustomEntry','appendSessionInfo','appendCustomMessageEntry','appendContextEdit','appendLabelChange','branch','resetLeaf','branchWithSummary'];
const manager=()=>Object.fromEntries(methods.map(name=>[name,()=>name==='isPersisted'?false:undefined]));
(async()=>{
 const {validateStockHostScripts}=await import(require('node:url').pathToFileURL(path.join(scripts,'launch.mjs')));
 // Model-free API-body boundary: the current production API also performs real
 // shared admission before loadSdk. Do not let this synthetic SDK fixture probe
 // service ACLs or credentials. Execute its exact public function body with the
 // identity/shared-admission dependencies explicitly seam-supplied; stock script
 // validation below still calls the actual exported production function.
 const production=fs.readFileSync(path.join(scripts,'launch.mjs'),'utf8');
 const begin=production.indexOf('export async function validateHostSdk(');
 const end=production.indexOf('\nexport function validateRuntimeFreshness',begin);
 assert(begin>=0&&end>begin);
 const declaration=production.slice(begin,end).replace('export async function','async function');
 const validateHostSdk=Function('validateRuntimeFreshness','admitSharedSelection','validateSharedRuntime','validateSharedSelection','probeMemorySessionApi','return ('+declaration+');')(
  ()=>{},async()=>{},()=>{},()=>{},require(path.join(scripts,'host-context.cjs')).probeMemorySessionApi);
 console.log('BOUNDARY exact production validateHostSdk body; source-identity/shared-admission dependencies are model-free seams, NOT shared-installation qualification.');
 let agentSessions=0,modelRuntimes=0;
 const sdk={SessionManager:{inMemory:manager},createAgentSession:()=>{agentSessions++;},DefaultResourceLoader:class{},SettingsManager:class{},ModelRuntime:{create(){modelRuntimes++;}}};
 assert.deepEqual(await validateHostSdk({sdkEntry:'injected-only',cwd:__dirname},{loadSdk:async()=>sdk}),{hostSdkCompatible:true,modelSessionCreated:false});
 for(const missing of ['buildSessionProjection','appendUsage','appendContextEdit']){
  const legacy={...sdk,SessionManager:{inMemory:()=>{const raw=manager();delete raw[missing];return raw;}}};
  await assert.rejects(validateHostSdk({cwd:__dirname},{loadSdk:async()=>legacy}),new RegExp(missing));
 }
 assert.equal(agentSessions,0);assert.equal(modelRuntimes,0,'probe creates no AgentSession or ModelRuntime');
 // The old mirror opened its descriptor before discovering a missing API.
 // Run the actual current source against an FS spy: refusal must precede I/O.
 let opens=0;
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(scripts,'host-context.cjs'),'utf8'),{module,exports:module.exports,require:name=>{assert.equal(name,'node:fs');return {openSync(){opens++;return 1;},writeSync(){},closeSync(){}};}});
 const old={inMemory:()=>{const raw=manager();delete raw.buildSessionProjection;return raw;}};
 assert.throws(()=>module.exports.createPrivateContextMirror(old,__dirname,'unused',{learn(){},value:v=>v}),/SUPPORTED_MEMORY_SESSION_API_REQUIRED/);
 assert.equal(opens,0,'incompatible SDK must not leave a mirror descriptor open');
 // Learn the private assistant payload before publishing the worker's safe
 // projection: the real headless boundary must not erase allowlisted facts.
 const redactor=require('../src/streaming-redactor.cjs');
 const {createPublicationSanitizer}=require(path.join(scripts,'host-context.cjs'));
 const privateProse='SYNTHETIC_PRIVATE_HEADLESS_DIAGNOSTIC';
 const message={role:'assistant',stopReason:'error',content:[],errorMessage:privateProse,
  diagnostics:[{type:'provider_transport_failure',error:{name:'TypeError',code:'ECONNRESET',message:privateProse,stack:privateProse},details:{body:privateProse}}]};
 const publication=createPublicationSanitizer(redactor.sanitizeWorkerValue);
 publication.learn(message);
 const safe=redactor.sanitizeWorkerValue({message});
 const published=publication.value({phaseResult:safe.message,echo:privateProse});
 assert.deepEqual(published.phaseResult.failureDiagnostics.diagnostics,[{type:'provider_transport_failure',errorName:'TypeError',errorCode:'ECONNRESET'}], 'headless publication must retain revalidated structured facts after learning raw diagnostics');
 assert.equal(published.phaseResult.failureDiagnostics.structuredMetadata,'present');
 assert(!JSON.stringify(published).includes(privateProse),'raw private diagnostic prose must stay withheld');
 assert.deepEqual(redactor.safeTerminalFacts(message),{stopCategory:'error',reportPresent:false,finalState:'incomplete'},'diagnostics grant no success authority');
 console.log('PASS raw assistant -> safe projection -> real headless publication retains structured failure facts without private prose');
 const cfg={runDir:path.resolve('run-fixture'),frozenRoot:path.resolve('frozen-fixture')};
 const physical={lstatSync:()=>({isSymbolicLink:()=>false}),realpathSync:{native:file=>file}};
 let stale=false;
 const filesystem={...physical,readFileSync:file=>Buffer.from(stale&&file===path.join(cfg.runDir,'host/orchestrate-host.mjs')?'unconditional supervisor':'stock '+path.basename(file))};
 assert.deepEqual(validateStockHostScripts(cfg,{filesystem}),{stockHostScripts:true});
 stale=true;assert.throws(()=>validateStockHostScripts(cfg,{filesystem}),/STOCK_HOST_SCRIPT_MISMATCH: orchestrate-host.mjs/);
 const launchSource=fs.readFileSync(path.join(scripts,'launch.mjs'),'utf8');
 const launch=launchSource.slice(launchSource.indexOf('async function launch('),launchSource.indexOf('export function startPreparedHost('));
 const dispatch=launch.indexOf('return startPreparedHost(');assert(dispatch>=0);
 for(const check of ['validateStockHostScripts(cfg)','await validateHostSdk(cfg)']){const at=launch.indexOf(check);assert(at>=0&&at<dispatch);}
 const creation=launchSource.slice(launchSource.indexOf('export function startPreparedHost('),launchSource.indexOf('// Refresh the exported projection'));
 const spawnAt=creation.indexOf('const child = spawnChild(');assert(spawnAt>=0);assert(creation.indexOf('validateRuntimeFreshness(cfg)')>=0&&creation.indexOf('validateRuntimeFreshness(cfg)')<spawnAt);
 console.log('PASS prelaunch SDK method probe, no model/session creation, no failed mirror fd, stale stock host refused before spawn; no processes/windows');
})().catch(error=>{console.error(error);process.exitCode=1;});
