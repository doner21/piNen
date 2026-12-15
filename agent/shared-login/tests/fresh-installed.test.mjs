import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { syncBuiltinESMExports, createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { prepareGraphs } from './graphs.mjs';
import { checkHostFixture } from './host-fixture.mjs';
import { startService } from '../service.mjs';
import { prepareSelection } from '../migration.mjs';
import { hash, diagnosticTargets } from '../patches/transform.mjs';
import { run as overlay } from '../../pi-overlay/install.mjs';
import { bundle, hiddenFd, rawFd, overlayFiles, writePreviousOverlay } from '../../pi-overlay/test-fixtures.mjs';
import { validateInstallation, validateFreshWindowTarget, childBinding } from '../runtime-binding.cjs';
import windows from '../../window/window.cjs';
import { validateHostSdk, admitSharedSelection, validateSharedSelection, childEnvironment } from '../../skills/headless-orchestration/scripts/launch.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT, red = process.env.SHARED_LOGIN_RED === '1';
// These two historical headless launch checks need separately provisioned
// public-source provenance and host fixtures, not just the pinned npm SDK.
const legacyHeadless = process.argv.includes('--legacy-headless');
const mkdir = n => { const p = path.join(root,n); fs.mkdirSync(p,{mode:0o700}); return p; };
const local = mkdir('local'), agent = mkdir('agent'), directory = mkdir('service');
fs.mkdirSync(path.join(local,'PiSharedLogin'),{mode:0o700});
process.env.LOCALAPPDATA = local; process.env.PI_CODING_AGENT_DIR = agent; delete process.env.PI_SHARED_LOGIN_DIR;
// Fake private canaries are deliberately present. Absence is NOT the assertion.
fs.writeFileSync(path.join(agent,'auth.json'),JSON.stringify({'openai-codex':{type:'oauth',access:'fake-local-access',refresh:'fake-local-refresh',expires:1,accountId:'fake-local'}}));
fs.writeFileSync(path.join(agent,'oauth.json'),'{}');
const file = path.join(local,'PiSharedLogin','selection.json');
prepareSelection(file,directory,{allLegacyConsumersNaturallyDrained:true,hostClosed:true,oldRouteRetired:true});
let refreshes = 0;
const service = await startService({directory,fixture:true,initialCredential:{type:'oauth',access:'fake-access-only',refresh:'fake-service-refresh',expires:Date.now()+3600000,accountId:'fake-account'},adapter:{refresh(){refreshes++;throw Error('NO_CLIENT_REFRESH');}}});
const originals = [], failures = [];
let touches=0;
const credential = v => typeof v === 'string' && /(?:^|[\\/])(?:auth|oauth)\.json(?:$|\.)/.test(v);
for(const object of [fs,fsp])for(const name of ['existsSync','statSync','lstatSync','openSync','readFileSync','writeFileSync','copyFileSync','renameSync','stat','lstat','open','readFile','writeFile','copyFile','rename','access','accessSync']) {
 const fn=object[name];if(typeof fn!=='function')continue;originals.push([object,name,fn]);
 object[name]=function(...args){if(args.slice(0,/copy|rename/.test(name)?2:1).some(credential)){touches++;throw Error('FORBIDDEN_FIXTURE_CREDENTIAL_TOUCH');}return fn.apply(this,args);};
}
syncBuiltinESMExports();
async function check(name,fn){try{await fn();console.log('PASS '+name);}catch(e){failures.push(name);console.error('FAIL '+name+': '+e.message);}}
try {
 // SHARED_LOGIN_TEST_SDK is the clean pinned npm package for this suite.
 const graphs = await prepareGraphs(path.join(root,'sdk'),false);
 const sdkEntry = path.join(graphs.root,'dist/index.js');
 const requireAdmission = () => {
  assert.equal(validateInstallation(sdkEntry,{kind:'sdk'}),graphs.root);
  for(const cli of [graphs.cli,graphs.modularCli]) {
   assert.equal(childBinding(cli,{LOCALAPPDATA:local}).PI_SHARED_LOGIN_DIR,directory);
   assert.equal(validateFreshWindowTarget(cli),graphs.root);
  }
 };
 const projects = mkdir('projects'), folder = path.join(projects,'fixture');
 fs.mkdirSync(folder);fs.mkdirSync(path.join(local,'Temp'));
 const adapter = path.join(root,'telegram-fixture.mjs');
 fs.writeFileSync(adapter,'export default function () {}');
 fs.writeFileSync(path.join(agent,'settings.json'),JSON.stringify({defaultProvider:'openai-codex',cacheWarming:'off'}));
 const cfg = {home:root,projectsRoot:projects,runtimeRoot:path.join(local,'Temp','windows'),piCli:graphs.cli,agentDir:agent,
  telegramExtension:adapter,telegramRuntime:mkdir('telegram')};
 const input = {mode:'open',target:folder};
 const rejectAdmission = async () => {
  for(const [entry,kind] of [[graphs.cli,'cli'],[graphs.modularCli,'cli'],[sdkEntry,'sdk']])
   assert.throws(()=>validateInstallation(entry,{kind}),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  await assert.rejects(windows.openWindow(input,cfg,{launch(){assert.fail('unsupported runtime reached launch');}}),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 };
 await check('stock package is refused by CLI, SDK and fresh-window admission',rejectAdmission);
 if(!red)writePreviousOverlay(graphs.root,{hideAutocomplete:true});
 await check('both actual installed bridge imports and complete dependency closure',async()=>{
  for(const dir of ['dist/shared-login','node_modules/@earendil-works/pi-ai/dist/shared-login']) {
   const bridge = await import(pathToFileURL(path.join(graphs.root,dir,'client.mjs')).href);
   assert.equal(bridge.selection(),directory);
  }
 });
 const preload=path.join(root,'credential-trap.cjs');
 fs.writeFileSync(preload,`const fs=require('node:fs'),fsp=require('node:fs/promises');const log=fs.appendFileSync.bind(fs);for(const obj of [fs,fsp])for(const name of ['existsSync','statSync','lstatSync','openSync','readFileSync','writeFileSync','copyFileSync','renameSync','stat','lstat','open','readFile','writeFile','copyFile','rename','access','accessSync']){const fn=obj[name];if(typeof fn!=='function')continue;obj[name]=function(...args){if(args.slice(0,/copy|rename/.test(name)?2:1).some(v=>typeof v==='string'&&/(?:^|[\\\\/])(?:auth|oauth)\\.json(?:$|\\.)/.test(v))){log(process.env.FIXTURE_TOUCHES,name+'\\n');throw Error('FIXTURE_CREDENTIAL_TOUCH');}return fn.apply(this,args);};}require('node:module').syncBuiltinESMExports();`);
 const launch=async(cli,args,{env=process.env,cwd=root}={})=>{
  const log=path.join(root,'touches-'+Math.random()+'.txt');
  const child=spawn(process.execPath,['--require',preload,cli,...args],{windowsHide:true,cwd,env:{...env,FIXTURE_TOUCHES:log,NODE_DISABLE_COMPILE_CACHE:'1'},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,pid:child.pid}));});
  assert.equal(result.signal,null);assert.equal(fs.existsSync(log),false,'startup credential trap fired');
  assert.doesNotMatch(output,/fake-(?:local|service|access)|refresh-canary/);
  return {...result,output};
 };
 const windowChild=path.join(root,'fresh-window.cjs');
 const bootstrap=JSON.stringify(fileURLToPath(new URL('../../window/bootstrap.cjs',import.meta.url)));
 fs.writeFileSync(windowChild,`const assert=require('node:assert/strict'),fs=require('node:fs');
 const file=process.argv[2],request=JSON.parse(fs.readFileSync(file,'utf8'));
 process.env.PI_CODING_AGENT_DIR=request.agentDir;
 (async()=>{const {runtime}=await require(${bootstrap}).createRuntime(request,file);
 try { assert.equal(runtime.session.model.provider,'openai-codex'); } finally { await runtime.dispose(); }
 })().catch(error=>{console.error(error);process.exitCode=1});`);
 const admissionSmoke = async () => {
  requireAdmission();
  // Use the real launcher and bootstrap (including the SDK import), but no
  // physical Terminal, Router, presentation or model request.
  const started=await windows.openWindow(input,cfg,{async launch(spec){
   assert.equal(spec.env.PI_SHARED_LOGIN_DIR,directory);
   const request=JSON.parse(fs.readFileSync(spec.requestFile,'utf8'));
   assert.equal(request.sharedLoginDir,directory);
   const result=await launch(windowChild,[spec.requestFile],{env:spec.env,cwd:folder});
   assert.equal(result.code,0,result.output);
   return windows.publishReady(request,{label:request.label,topic:42});
  }});
  assert.equal(started.folder,folder);assert.equal(started.topic,42);
 };
 await check('reviewed hand patch admits the CLI, SDK and fresh window before recovery',async()=>{
  const chunk=path.join(graphs.root,bundle),current=fs.readFileSync(chunk,'utf8');
  assert.ok(current.includes(hiddenFd));
  fs.writeFileSync(chunk,current.replace(hiddenFd,rawFd));
  try{requireAdmission();}finally{fs.writeFileSync(chunk,current);}
  for(const cli of [graphs.cli,graphs.modularCli]) {
   const listed=await launch(cli,['--list-models','openai-codex']);
   assert.equal(listed.code,0,listed.output);assert.match(listed.output,/openai-codex/);
  }
  await admissionSmoke();
 });
 const changedTarget=path.join(graphs.root,'dist/core/host-work.js');
 const previous=fs.existsSync(changedTarget)?fs.readFileSync(changedTarget):null;
 await check('CLI, SDK and fresh window admit the fully upgraded profile, not a mixed or tampered one',async()=>{
  assert.match(await overlay('apply',graphs.root),/Applied and verified/);
  await admissionSmoke();
  const current=fs.readFileSync(changedTarget);
  fs.writeFileSync(changedTarget,previous);
  try{await rejectAdmission();}finally{fs.writeFileSync(changedTarget,current);}
  const tampered=path.join(graphs.root,'node_modules/@earendil-works/pi-tui/dist/host-ownership.js');
  const original=fs.readFileSync(tampered);
  fs.appendFileSync(tampered,'\n// fixture drift');
  try{await rejectAdmission();}finally{fs.writeFileSync(tampered,original);}
 });
 for(const [shape,url,cli]of [['modular',graphs.sdk,graphs.modularCli],['bundle',pathToFileURL(path.join(graphs.root,'dist/bundle/index.js')).href,graphs.cli]]){
  await check(shape+' actual CLI startup/migration with old-parent default and zero credential operations',async()=>{
   const result=await launch(cli,['--list-models','openai-codex']);assert.equal(result.code,0,result.output);assert.match(result.output,/openai-codex/);
   const printed=await launch(cli,['auth','print-bearer-token','--provider','openai-codex']);assert.notEqual(printed.code,0);assert.doesNotMatch(printed.output,/fake-access-only|fake-local|fake-service-refresh/);
  });
  await check(shape+' runtime binding and stale selected helper refusal',async()=>{
   assert.equal(childBinding(cli,{LOCALAPPDATA:local}).PI_SHARED_LOGIN_DIR,directory);
   validateInstallation(cli);
   const target=path.join(graphs.root,'dist/main.js'),bytes=fs.readFileSync(target);
   fs.appendFileSync(target,'\n// stale fixture');
   try{assert.throws(()=>childBinding(cli,{LOCALAPPDATA:local}),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);}finally{fs.writeFileSync(target,bytes);}
   assert.throws(()=>childBinding(path.join(root,'unsupported.exe'),{LOCALAPPDATA:local}),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  });
  await check(shape+' SDK session/services normal prompt and generated transformHeaders, safe and forbidden outputs',async()=>{
   const sdk=await import(url);
   const runtime=await sdk.ModelRuntime.create({modelsPath:null,allowModelNetwork:false});
   const model=runtime.getModels('openai-codex')[0];assert.ok(model);
   let injected=0;
   const lookalike=await sdk.ModelRuntime.create({modelsPath:null,refreshOnCreate:false,credentials:{sharedLogin:{directory,borrow(){injected++;throw Error('UNTRUSTED_BORROW');}},read(){injected++;throw Error('UNTRUSTED_STORE');}}});
   assert.equal((await lookalike.prepareRequest(model,{})).options.apiKey,'fake-access-only');assert.equal(injected,0);
   let boundary=0,headersSeen=0,bad=false;
   const provider=runtime.getProvider('openai-codex');
   const {AssistantMessageEventStream}=await import(pathToFileURL(path.join(graphs.root,'node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js')).href);
   provider.streamSimple=(requestModel,context,options)=>{
    boundary++;assert.equal(options.apiKey,'fake-access-only');assert.equal(options.headers['x-fixture-safe'],'retained');assert.equal(requestModel.baseUrl,'https://chatgpt.com/backend-api');assert.equal(options.transformHeaders,undefined);
    const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'stop',content:[{type:'text',text:'fixture response'}],usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
    const stream=new AssistantMessageEventStream();stream.push({type:'start',partial:message});stream.push({type:'done',reason:'stop',message});stream.end();return stream;
   };
   const settings=sdk.SettingsManager.inMemory({cacheWarming:'off',compaction:{enabled:false},retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}}});
   const services=await sdk.createAgentSessionServices({cwd:root,agentDir:agent,modelRuntime:runtime,settingsManager:settings,resourceLoaderOptions:{noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,extensionFactories:[pi=>{pi.on('before_provider_headers',event=>{headersSeen++;assert.doesNotMatch(JSON.stringify(event),/fake-access|fake-service|refresh/);Object.assign(event.headers,bad?{Authorization:'forbidden'}:{'x-fixture-safe':'retained'});});}]}});
   const made=await sdk.createAgentSessionFromServices({services,sessionManager:sdk.SessionManager.inMemory(root),model,noTools:'all'});
   try{
    await made.session.bindExtensions({mode:'json'});
    await made.session.prompt('fixture only');assert.equal(boundary,1);assert.equal(headersSeen,1);assert.equal(made.session.getLastAssistantText(),'fixture response',JSON.stringify(made.session.messages.map(m=>({role:m.role,stopReason:m.stopReason,errorMessage:m.errorMessage}))));
    bad=true;await made.session.prompt('forbidden fixture headers');assert.equal(boundary,1);assert.equal(headersSeen,2);
    assert.ok(made.session.messages.some(m=>m.role==='assistant'&&m.stopReason==='error'));
   }finally{made.session.dispose();}
   for(const headers of [{Authorization:'x'},{'x-api-key':'x'},{'ChatGPT-Account-ID':'x'},{cookie:'x'},{endpoint:'https://invalid'},{host:'invalid'}])
    await assert.rejects(runtime.prepareRequest(model,{transformHeaders:()=>headers}),/SHARED_LOGIN_CONFLICT/);
   for(const opts of [{apiKey:'x'},{env:{}},{baseUrl:'https://invalid'}])await assert.rejects(runtime.prepareRequest(model,opts),/SHARED_LOGIN_CONFLICT/);
   // Deterministic async callback mutation: no timers or polling.
   const mutated={...model};await assert.rejects(runtime.prepareRequest(mutated,{transformHeaders:async()=>{mutated.baseUrl='https://invalid';return {};}}),/SHARED_LOGIN_CONFLICT/);
   const text=fs.readFileSync(file,'utf8');
   try{await assert.rejects(runtime.prepareRequest(model,{transformHeaders:async()=>{fs.writeFileSync(file,JSON.stringify({...JSON.parse(text),state:'paused',sharedLoginDisabled:true}));return {};}}),/SHARED_LOGIN_CONFLICT/);}finally{fs.writeFileSync(file,text);}
   const ai=await import(graphs.ai),direct=ai.createModels();direct.setProvider(provider);
   assert.equal((await direct.applyAuth(model,{transformHeaders:()=>({'x-safe':'ok'})})).requestOptions.apiKey,'fake-access-only');
   await assert.rejects(direct.applyAuth(model,{transformHeaders:()=>({Cookie:'forbidden'})}),/SHARED_LOGIN_CONFLICT/);
  });
 }
 await check('actual modular async credential export APIs refuse before storage or auth resolution',async()=>{
  const print=await import(pathToFileURL(path.join(graphs.root,'dist/cli/credential-print.js')).href);
  const auth=await import(pathToFileURL(path.join(graphs.root,'dist/cli/auth-check.js')).href);
  await assert.rejects(print.resolveCredentialForPrint({},undefined,'bearer_token'),/SHARED_LOGIN_CONFLICT/);
  await assert.rejects(auth.getProviderCredential('openai-codex',undefined,undefined,{}),/SHARED_LOGIN_CONFLICT/);
 });
 if(legacyHeadless) await check('actual Level2 resolver binds supported installation and propagates discovered default',async()=>{
  const require=createRequire(path.join(graphs.root,'package.json'));
  const jiti=require('jiti')(fileURLToPath(import.meta.url),{fsCache:false,moduleCache:false});
  const test=await jiti.import(fileURLToPath(new URL('../../extensions/tests/test-selector-pi-child-launch.ts',import.meta.url)));
  test.checkSelectorChild(graphs.cli,local,directory);
 });
 await check('direct headless preimport admission plus copied runDir/host dependency resolution',async()=>{
  const cfg={runDir:root,cwd:root,piCli:graphs.cli,sdkEntry:path.join(graphs.root,'dist/index.js')};
  assert.equal(validateSharedSelection(cfg),directory);assert.equal(childEnvironment(cfg).PI_SHARED_LOGIN_DIR,directory);
  await validateHostSdk(cfg);await admitSharedSelection(cfg);
  const hostRoot=mkdir('frozen-host'),source=path.resolve(fileURLToPath(new URL('../../',import.meta.url)));
  fs.mkdirSync(path.join(hostRoot,'agent/shared-login'),{recursive:true});
  for(const name of ['client.mjs','protocol.mjs','private-state.mjs','selector.cjs','presentation.cjs','runtime-binding.cjs'])fs.copyFileSync(path.join(source,'shared-login',name),path.join(hostRoot,'agent/shared-login',name));
  fs.mkdirSync(path.join(hostRoot,'agent/shared-login/patches'));fs.copyFileSync(path.join(source,'shared-login/patches/runtime-policy.json'),path.join(hostRoot,'agent/shared-login/patches/runtime-policy.json'));
  const copied=mkdir('host');for(const name of ['launch.mjs','host-context.cjs'])fs.copyFileSync(path.join(source,'skills/headless-orchestration/scripts',name),path.join(copied,name));
  const launch=await import(pathToFileURL(path.join(copied,'launch.mjs')).href);const copiedCfg={...cfg,frozenRoot:hostRoot};
  assert.equal(launch.validateSharedSelection(copiedCfg),directory);await launch.validateHostSdk(copiedCfg);
 });
 if(legacyHeadless) await check('actual copied headless host command admission and fresh helper CLI; no model request',async()=>{
  const {ModelRuntime}=await import(graphs.sdk);
  const catalog=await ModelRuntime.create({modelsPath:null,refreshOnCreate:false});
  await checkHostFixture(graphs,root,local,directory,catalog.getModels('openai-codex')[0],preload);
 });
 await check('overlay diagnostics preservation, drift refusal and exact code-only undo',async()=>{
  for(const[rel,expected]of Object.entries(diagnosticTargets))assert.equal(hash(fs.readFileSync(path.join(graphs.root,rel))),expected);
  const changed=path.join(graphs.root,'dist/migrations.js'),bytes=fs.readFileSync(changed);fs.appendFileSync(changed,'\n// drift');
  try{await assert.rejects(overlay('undo',graphs.root),/unknown bytes/);}finally{fs.writeFileSync(changed,bytes);}
  await overlay('undo',graphs.root);
  for(const {file:rel,before} of overlayFiles)if(before===null)assert.equal(fs.existsSync(path.join(graphs.root,rel)),false);else assert.equal(hash(fs.readFileSync(path.join(graphs.root,rel))),before);
 });
 assert.equal(touches,0);assert.equal(refreshes,0);
} finally {for(const[object,name,fn]of originals)object[name]=fn;syncBuiltinESMExports();await service.close();}
assert.deepEqual(failures,[]);
console.log('PASS full installed layout, modular+bundled CLI and SDK-generated session request; zero credential touches/client refresh');
