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
import { applyInstallation } from '../patches/install.mjs';
import { validateInstallation, childBinding } from '../runtime-binding.cjs';
import { validateHostSdk, admitSharedSelection, validateSharedSelection, childEnvironment } from '../../skills/headless-orchestration/scripts/launch.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT, red = process.env.SHARED_LOGIN_RED === '1';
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
 const graphs = await prepareGraphs(path.join(root,'sdk'),!red);
 await check('both actual installed bridge imports and complete dependency closure',async()=>{
  for(const dir of ['dist/shared-login','node_modules/@earendil-works/pi-ai/dist/shared-login']) {
   const bridge = await import(pathToFileURL(path.join(graphs.root,dir,'client.mjs')).href);
   assert.equal(bridge.selection(),directory);
  }
 });
 const preload=path.join(root,'credential-trap.cjs');
 fs.writeFileSync(preload,`const fs=require('node:fs'),fsp=require('node:fs/promises');const log=fs.appendFileSync.bind(fs);for(const obj of [fs,fsp])for(const name of ['existsSync','statSync','lstatSync','openSync','readFileSync','writeFileSync','copyFileSync','renameSync','stat','lstat','open','readFile','writeFile','copyFile','rename','access','accessSync']){const fn=obj[name];if(typeof fn!=='function')continue;obj[name]=function(...args){if(args.slice(0,/copy|rename/.test(name)?2:1).some(v=>typeof v==='string'&&/(?:^|[\\\\/])(?:auth|oauth)\\.json(?:$|\\.)/.test(v))){log(process.env.FIXTURE_TOUCHES,name+'\\n');throw Error('FIXTURE_CREDENTIAL_TOUCH');}return fn.apply(this,args);};}require('node:module').syncBuiltinESMExports();`);
 const launch=async(cli,args)=>{
  const log=path.join(root,'touches-'+Math.random()+'.txt');
  const child=spawn(process.execPath,['--require',preload,cli,...args],{windowsHide:true,cwd:root,env:{...process.env,FIXTURE_TOUCHES:log,NODE_DISABLE_COMPILE_CACHE:'1'},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,pid:child.pid}));});
  assert.equal(result.signal,null);assert.equal(fs.existsSync(log),false,'startup credential trap fired');
  assert.doesNotMatch(output,/fake-(?:local|service|access)|refresh-canary/);
  return {...result,output};
 };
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
 await check('actual Level2 resolver binds supported installation and propagates discovered default',async()=>{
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
 await check('actual copied headless host command admission and fresh helper CLI; no model request',async()=>{
  const {ModelRuntime}=await import(graphs.sdk);
  const catalog=await ModelRuntime.create({modelsPath:null,refreshOnCreate:false});
  await checkHostFixture(graphs,root,local,directory,catalog.getModels('openai-codex')[0],preload);
 });
 await check('finite installer diagnostics preservation, drift refusal and exact code-only undo',async()=>{
  for(const[rel,expected]of Object.entries(diagnosticTargets))assert.equal(hash(fs.readFileSync(path.join(graphs.root,rel))),expected);
  assert.ok(graphs.manifest);assert.equal(graphs.manifest.entries.filter(e=>e.rel.endsWith('/selector.cjs')).length,2);
  const changed=path.join(graphs.root,'dist/migrations.js'),bytes=fs.readFileSync(changed);fs.appendFileSync(changed,'\n// drift');
  try{await assert.rejects(applyInstallation(graphs.root,graphs.stage,{undo:true}),/TARGET_CHANGED/);}finally{fs.writeFileSync(changed,bytes);}
  await applyInstallation(graphs.root,graphs.stage,{undo:true});
  for(const entry of graphs.manifest.entries)if(entry.before===null)assert.equal(fs.existsSync(path.join(graphs.root,entry.rel)),false);else assert.equal(hash(fs.readFileSync(path.join(graphs.root,entry.rel))),entry.before);
 });
 assert.equal(touches,0);assert.equal(refreshes,0);
} finally {for(const[object,name,fn]of originals)object[name]=fn;syncBuiltinESMExports();await service.close();}
assert.deepEqual(failures,[]);
console.log('PASS full installed layout, modular+bundled CLI and SDK-generated session request; zero credential touches/client refresh');
