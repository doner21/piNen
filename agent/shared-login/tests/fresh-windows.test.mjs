import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { randomUUID } from 'node:crypto';
import { prepareGraphs } from './graphs.mjs';
import { prepareSelection } from '../migration.mjs';
import { startService } from '../service.mjs';
import { installFixtureTransport } from './fixture-transport.mjs';
import { applyWindowFeature, transformWindowFeature } from '../patches/window-feature.mjs';
import { hash } from '../patches/transform.mjs';
import { checkWindowAdmission } from './selection-window-admission.test.mjs';
const root=process.env.SHARED_LOGIN_TEST_ROOT,red=process.env.SHARED_LOGIN_RED==='1';
const source=path.resolve(fileURLToPath(new URL('../../../',import.meta.url)));
const evidence='C:/Users/you/pi-orch-round10.3-item1-repair-l3-06/evidence';
const mkdir=p=>{fs.mkdirSync(p,{recursive:true,mode:0o700});return p;};
const local=mkdir(path.join(root,'local'));mkdir(path.join(local,'Temp'));mkdir(path.join(local,'PiSharedLogin'));
process.env.LOCALAPPDATA=local;delete process.env.PI_SHARED_LOGIN_DIR;
const directory=mkdir(path.join(root,'service')),file=path.join(local,'PiSharedLogin/selection.json');
prepareSelection(file,directory,{allLegacyConsumersNaturallyDrained:true,hostClosed:true,oldRouteRetired:true});
const access=['fixture',Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'fake-account'}})).toString('base64url'),'fixture-signature'].join('.');
const service=await startService({directory,fixture:true,initialCredential:{type:'oauth',access,refresh:'fake-window-refresh',accountId:'fake-account',expires:Date.now()+3600000},adapter:{refresh(){throw Error('NO_CLIENT_REFRESH');}}});
const telegramServers=[];
const restoreTransport=installFixtureTransport(async(url)=>{if(!String(url).startsWith('https://chatgpt.com/backend-api/'))throw Error('FORBIDDEN_FIXTURE_NETWORK');return new Response(JSON.stringify({error:{message:'fixture provider error',code:'invalid_request_error'}}),{status:400,headers:{'content-type':'application/json'}});});
const errors=[];let touches=0;
const originals=[];
async function check(name,fn){try{await fn();console.log('PASS '+name);}catch(e){errors.push(name);console.error('FAIL '+name+': '+e.message);}}
try{
 const graphs=await prepareGraphs(path.join(root,'sdk'));
 const sdk=await import(graphs.sdk),catalog=await sdk.ModelRuntime.create({modelsPath:null,refreshOnCreate:false});
 const model=catalog.getModels('openai-codex')[0];assert.ok(model);
 for(const shape of ['head','live']){
  const material=mkdir(path.join(root,shape)),windowDir=mkdir(path.join(material,'agent/window'));
  const baseline=path.join(evidence,shape==='head'?'candidate-head':'live-window');
  for(const name of ['window.cjs','bootstrap.cjs','pin.cjs',...(shape==='live'?['resources.cjs']:[])]){
   const relative='agent/window/'+name,bytes=fs.readFileSync(path.join(baseline,relative));
   if(shape==='live'){
    const entry=JSON.parse(fs.readFileSync(path.join(evidence,'live-window-snapshot.json'),'utf8')).files.find(f=>f.relative===relative);
    assert.equal(hash(bytes),entry.sha256);
   }
   fs.writeFileSync(path.join(windowDir,name),bytes);
  }
  if(!red){
   const names=['window.cjs','bootstrap.cjs'];
   const before=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(windowDir,name))]));
   // All-file preflight: a drifted second file must not partially patch the first.
   fs.appendFileSync(path.join(windowDir,'bootstrap.cjs'),'\n// drift fixture');
   assert.throws(()=>applyWindowFeature(material),/WINDOW_FEATURE_BASELINE_DRIFT/);
   assert.deepEqual(fs.readFileSync(path.join(windowDir,'window.cjs')),before['window.cjs']);
   fs.writeFileSync(path.join(windowDir,'bootstrap.cjs'),fs.readFileSync(path.join(evidence,shape==='head'?'live-window':'candidate-head','agent/window/bootstrap.cjs')));
   assert.throws(()=>applyWindowFeature(material),/WINDOW_FEATURE_BASELINE_DRIFT/,'mixed reviewed shapes are not an installation');
   assert.deepEqual(fs.readFileSync(path.join(windowDir,'window.cjs')),before['window.cjs']);
   fs.writeFileSync(path.join(windowDir,'bootstrap.cjs'),before['bootstrap.cjs']);
   assert.equal(applyWindowFeature(material).baseline,shape);
   const after=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(windowDir,name))]));
   if(shape==='head')for(const name of names)assert.equal(after[name].toString('utf8'),fs.readFileSync(path.join(source,'agent/window',name),'utf8').replace(/\r\n/g,'\n'),'HEAD generator stays consistent with current source');
   for(const name of names)assert.deepEqual(transformWindowFeature('agent/window/'+name,after[name],{undo:true}),before[name]);
   // Undo is code-only and refuses drift before changing any other file too.
   fs.appendFileSync(path.join(windowDir,'bootstrap.cjs'),'\n// drift fixture');
   assert.throws(()=>applyWindowFeature(material,{undo:true}),/WINDOW_FEATURE_BASELINE_DRIFT/);
   assert.deepEqual(fs.readFileSync(path.join(windowDir,'window.cjs')),after['window.cjs']);
   fs.writeFileSync(path.join(windowDir,'bootstrap.cjs'),after['bootstrap.cjs']);
   assert.equal(applyWindowFeature(material,{undo:true}).baseline,shape);
   for(const name of names)assert.deepEqual(fs.readFileSync(path.join(windowDir,name)),before[name]);
   applyWindowFeature(material);
   for(const name of names)assert.deepEqual(fs.readFileSync(path.join(windowDir,name)),after[name]);
  }
  const shared=mkdir(path.join(material,'agent/shared-login'));for(const name of ['client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','runtime-binding.cjs'])fs.copyFileSync(path.join(source,'agent/shared-login',name),path.join(shared,name));
  mkdir(path.join(shared,'patches'));fs.copyFileSync(path.join(source,'agent/shared-login/patches/runtime-policy.json'),path.join(shared,'patches/runtime-policy.json'));
  // Preserve the supplied REAL extension graphs; replace only external
  // transport and terminal presentation, never production launchers.
  for(const relative of ['agent/extensions/window','agent/extensions/telegram-pi','agent/telegram-pi'])fs.cpSync(path.join(evidence,'live-public-source',relative),path.join(material,relative),{recursive:true,force:false,errorOnExist:true,filter(p){if(fs.lstatSync(p).isSymbolicLink())throw Error('LINK_REFUSED');return true;}});
  const agent=mkdir(path.join(material,'source-agent')),home=mkdir(path.join(material,'home')),projects=mkdir(path.join(home,'projects')),folder=mkdir(path.join(projects,'project')),telegram=mkdir(path.join(material,'telegram'));
  const adapter=path.join(material,'agent/extensions/telegram-pi/index.ts');
  const fixtureRequire=createRequire(adapter),core=fixtureRequire('./multi-session.cjs');
  const botApi=new core.BotApi('123456789:'+randomUUID(),async url=>{const method=new URL(url).pathname.split('/').at(-1);if(!['createForumTopic','editForumTopic','sendMessage','closeForumTopic','reopenForumTopic'].includes(method))throw Error('UNEXPECTED_TELEGRAM_TRANSPORT');return new Response(JSON.stringify({ok:true,result:method==='createForumTopic'?{message_thread_id:42}:method==='sendMessage'?{message_id:1}:true}),{headers:{'content-type':'application/json'}});});
  const router=new core.Router({dir:telegram,api:botApi,chatId:-100123,allowlist:[1]});
  const telegramServer=await core.serve({router,token:'fixture-'+randomUUID(),poll:false});telegramServers.push(telegramServer);
  fs.writeFileSync(path.join(agent,'auth.json'),JSON.stringify({'openai-codex':{type:'oauth',access:'fake-private-access',refresh:'fake-private-refresh',expires:1,accountId:'fake-private'}}));
  fs.writeFileSync(path.join(agent,'oauth.json'),'{}');
  const resourceExtension=path.join(material,'fixture-resource.ts'),skill=path.join(material,'fixture-skill.md'),prompt=path.join(material,'fixture-prompt.md');
  fs.writeFileSync(resourceExtension,'export default function(pi) { pi.registerCommand("fixture-resource", { handler: async () => {} }); }');
  fs.writeFileSync(skill,'---\nname: fixture-skill\ndescription: Fixture resource preservation.\n---\nFixture only.');
  fs.writeFileSync(prompt,'---\ndescription: Fixture prompt preservation.\n---\nFixture only.');
  fs.writeFileSync(path.join(agent,'settings.json'),JSON.stringify({extensions:[resourceExtension],skills:[skill],prompts:[prompt],defaultProvider:'openai-codex',defaultModel:model.id,transport:'sse',cacheWarming:'off',retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false}}));
  fs.writeFileSync(path.join(agent,'mcp.json'),'{"fixtureNonAuth":true}');
  const require=createRequire(path.join(windowDir,'window.cjs')),windows=require('./window.cjs'),bootstrap=require('./bootstrap.cjs');
  if(!red)await checkWindowAdmission(windows,bootstrap,path.join(material,'unsupported-admission'));
  const cfg={home,projectsRoot:projects,runtimeRoot:path.join(local,'Temp',shape+'-windows'),agentDir:agent,resourceAgentDir:agent,telegramRuntime:telegram,telegramExtension:adapter,piCli:graphs.cli};
  for(const object of [fs,fsp])for(const name of ['existsSync','statSync','lstatSync','openSync','readFileSync','writeFileSync','copyFileSync','renameSync','stat','lstat','open','readFile','writeFile','copyFile','rename','access','accessSync']){
   const fn=object[name];if(typeof fn!=='function')continue;originals.push([object,name,fn]);object[name]=function(...args){if(args.slice(0,/copy|rename/.test(name)?2:1).some(v=>typeof v==='string'&&/(?:^|[\\/])(?:auth|oauth)\.json(?:$|\.)/.test(v))){touches++;throw Error('FORBIDDEN_FIXTURE_CREDENTIAL_TOUCH');}return fn.apply(this,args);};
  }
  syncBuiltinESMExports();
  await check(shape+' actual openWindow/privateAgent/bootstrap/services/runtimefactory lifecycle',async()=>{
   delete process.env.PI_SHARED_LOGIN_DIR;process.env.PI_CODING_AGENT_DIR=agent;
   const result=await windows.openWindow({mode:'open',target:folder,instruction:'fixture no model'},cfg,{launch:async spec=>{
    assert.equal(spec.env.PI_SHARED_LOGIN_DIR,directory);
    const request=JSON.parse(await fsp.readFile(spec.requestFile,'utf8'));
    assert.equal(request.sharedLoginDir,directory);assert.equal(request.folder,folder);assert.equal(request.piCli,graphs.cli);
    if(shape==='live'){
     assert.notEqual(request.agentDir,agent);assert.equal(request.resourceAgentDir,agent);
     assert.equal(JSON.parse(await fsp.readFile(path.join(request.agentDir,'mcp.json'),'utf8')).fixtureNonAuth,true);
    }else assert.equal(request.agentDir,agent);
    const conflict=mkdir(path.join(material,'conflicting-service'));
    await assert.rejects(bootstrap.createRuntime({...request,sharedLoginDir:conflict}),/SHARED_LOGIN_/);
    // An old request/parent has no shared field/environment: bootstrap must
    // discover publication, not refuse omission or reopen local auth.
    const legacyRequest={...request};delete legacyRequest.sharedLoginDir;
    await fsp.writeFile(spec.requestFile,JSON.stringify(legacyRequest));delete process.env.PI_SHARED_LOGIN_DIR;
    const oldCwd=process.cwd();
    try{await bootstrap.main(spec.requestFile,{present:async runtime=>{
     try {
     await runtime.session.bindExtensions({mode:'tui',uiContext:{notify(){},setStatus(){},setWidget(){},setEditorComponent(){}}});
     await runtime.session.waitForIdle();
     const ready=JSON.parse(await fsp.readFile(request.readyFile,'utf8'));
     assert.equal(ready.error,undefined);assert.equal(ready.topic,42);
     assert.ok(runtime.session.messages.some(m=>m.role==='user'&&(typeof m.content==='string'?m.content:m.content.map(p=>p.text??'').join(''))===request.instruction));
     assert.equal(runtime.session.model.id,model.id);assert.equal(runtime.session.model.provider,'openai-codex');
     assert.ok(runtime.session.getActiveToolNames());
     const resources=runtime.services.resourceLoader;
     assert.equal(resources.getExtensions().extensions.some(e=>e.path===resourceExtension),shape==='live');
     assert.equal(resources.getSkills().skills.some(s=>s.name==='fixture-skill'),shape==='live');
     assert.equal(resources.getPrompts().prompts.some(p=>p.name==='fixture-prompt'),shape==='live');
     } finally { await runtime.dispose(); }
     assert.equal(router.state.bindings.length,1,'real topic adapter registered one owned session');
    }});}finally{process.chdir(oldCwd);}
   }});
   assert.deepEqual(result,{label:'project',topic:42,folder});
  });
  await check(shape+' malformed/paused/conflicting selection refuses before effects and launch',async()=>{
   const before=fs.readFileSync(file,'utf8');let launches=0;
   try{
    fs.writeFileSync(file,JSON.stringify({...JSON.parse(before),state:'paused',sharedLoginDisabled:true}));
    await assert.rejects(windows.openWindow({mode:'new',target:'must-not-create'},cfg,{launch(){launches++;}}),/SHARED_LOGIN_/);
    assert.equal(fs.existsSync(path.join(projects,'must-not-create')),false);assert.equal(launches,0);
   }finally{fs.writeFileSync(file,before);}
   await assert.rejects(windows.openWindow({mode:'open',target:folder},{...cfg,sharedLoginDisabled:true}),/SHARED_LOGIN_/);
   await assert.rejects(windows.openWindow({mode:'open',target:folder},{...cfg,credentialRenewalOwner:'independent-runtime-login'}),/SHARED_LOGIN_/);
   await assert.rejects(windows.openWindow({mode:'open',target:folder},cfg,{afterResolve(){fs.writeFileSync(file,JSON.stringify({...JSON.parse(before),state:'paused',sharedLoginDisabled:true}));},launch(){launches++;}}),/SHARED_LOGIN_/);
   fs.writeFileSync(file,before);assert.equal(launches,0);
  });
  await telegramServer.close();await telegramServer.closed;
  for(const[object,name,fn]of originals.splice(0).reverse())object[name]=fn;syncBuiltinESMExports();
  delete process.env.PI_SHARED_LOGIN_DIR;
 }
 assert.equal(touches,0);
}finally{for(const server of telegramServers){await server.close();await server.closed;}for(const[object,name,fn]of originals.reverse())object[name]=fn;syncBuiltinESMExports();await service.close();restoreTransport();}
assert.deepEqual(errors,[]);
console.log('PASS both finite installer shapes: admission ordering, exact apply/undo, drift preflight, private nonauth/resources/default model/lifecycle and zero credential operations');
