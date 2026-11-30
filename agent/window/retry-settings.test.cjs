'use strict';
// Process-free: real openWindow, injected directory holders/Terminal/shared-login
// transport only. Foreign live source is a declared external fixture, never product.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const base=process.env.ITEM7_SCRATCH;
assert.ok(base&&path.isAbsolute(base)&&fs.realpathSync.native(base)===base);
const helperPath=path.join(__dirname,'retry-settings.cjs');
const safe={retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}}};
let seq=0;
function fresh(){const launchDir=fs.mkdtempSync(path.join(base,'launch-'));const claim=helper.claimFreshLaunch(launchDir);const agentDir=path.join(launchDir,'agent');fs.mkdirSync(agentDir);return {request:{nonce:'fixture-'+(++seq),launchDir,agentDir,readyFile:path.join(launchDir,'ready.json'),folder:base},claim};}
let helper;
async function run(options={}){
 helper=require(helperPath);
 for(const input of [undefined,{},safe,{retry:{enabled:true,maxRetries:8,provider:{maxRetries:4}}},{theme:'dark',retry:{delay:5,provider:{jitter:{x:1}},extra:{x:[1,2]}}},'BOM']){
  const {request,claim}=fresh(),file=path.join(request.agentDir,'settings.json');
  const value=input==='BOM'?{theme:'bom',retry:{provider:{extra:1}}}:input;
  if(value!==undefined)fs.writeFileSync(file,(input==='BOM'?'\ufeff':'')+JSON.stringify(value));
  const result=helper.prepareWindowRetrySettings(request,claim);assert.equal(result,'PRIVATE_SETTINGS_PREPARED');
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));assert.deepEqual(saved,{...value,retry:{...value?.retry,enabled:false,maxRetries:0,provider:{...value?.retry?.provider,maxRetries:0}}});
  assert.equal(fs.statSync(file).nlink,1);assert.throws(()=>helper.prepareWindowRetrySettings(request,claim));
 }
 for(const text of ['{bad','null','[]','42','{"retry":null}','{"retry":[]}','{"retry":{"provider":3}}']){
  const {request,claim}=fresh(),file=path.join(request.agentDir,'settings.json');fs.writeFileSync(file,text);
  assert.throws(()=>helper.prepareWindowRetrySettings(request,claim),/WINDOW_RETRY_SETTINGS_REFUSED/);assert.equal(fs.readFileSync(file,'utf8'),text);
 }
 const owner=path.join(base,'owner');fs.mkdirSync(owner);const ownerFile=path.join(owner,'settings.json');fs.writeFileSync(ownerFile,'{"owner":true}');
 const savedWindow=fresh();fs.writeFileSync(path.join(savedWindow.request.agentDir,'settings.json'),'{}');fs.writeFileSync(path.join(savedWindow.request.launchDir,'request.json'),'{}');
 assert.throws(()=>helper.prepareWindowRetrySettings(savedWindow.request,savedWindow.claim));
 const outside=fresh();outside.request.agentDir=owner;assert.equal(helper.prepareWindowRetrySettings(outside.request,outside.claim),'UNMIGRATED_NO_PRIVATE_SETTINGS_TARGET');assert.equal(fs.readFileSync(ownerFile,'utf8'),'{"owner":true}');
 const wrong=fresh();wrong.request.agentDir=path.join(wrong.request.launchDir,'other');fs.mkdirSync(wrong.request.agentDir);assert.throws(()=>helper.prepareWindowRetrySettings(wrong.request,wrong.claim));
 const linked=fresh();const linkedFile=path.join(linked.request.agentDir,'settings.json');fs.linkSync(ownerFile,linkedFile);assert.throws(()=>helper.prepareWindowRetrySettings(linked.request,linked.claim));assert.equal(fs.readFileSync(ownerFile,'utf8'),'{"owner":true}');fs.unlinkSync(linkedFile);
 const alias=fresh();fs.rmdirSync(alias.request.agentDir);fs.symlinkSync(owner,alias.request.agentDir,'junction');assert.throws(()=>helper.prepareWindowRetrySettings(alias.request,alias.claim));fs.rmdirSync(alias.request.agentDir);
 const lexical=fresh();lexical.request.agentDir=path.join(lexical.request.agentDir,'..','agent')+path.sep;assert.throws(()=>helper.prepareWindowRetrySettings(lexical.request,lexical.claim));
 // Atomic publication fails without truncating the previous file or leaking temp.
 const fault=fresh(),faultFile=path.join(fault.request.agentDir,'settings.json');fs.writeFileSync(faultFile,'{"unrelated":1}');
 const rename=fs.renameSync;fs.renameSync=()=>{throw Error('synthetic-publication-failure');};try{assert.throws(()=>helper.prepareWindowRetrySettings(fault.request,fault.claim),/WINDOW_RETRY_SETTINGS_REFUSED/);}finally{fs.renameSync=rename;}
 assert.equal(fs.readFileSync(faultFile,'utf8'),'{"unrelated":1}');assert.deepEqual(fs.readdirSync(fault.request.agentDir),['settings.json']);
 assert.deepEqual(fs.readdirSync(savedWindow.request.agentDir),['settings.json']);assert.equal(fs.readFileSync(path.join(savedWindow.request.agentDir,'settings.json'),'utf8'),'{}');
 console.log('PASS writer: missing/enabled/safe/BOM/nested/malformed/outside/alias/hardlink/one-use/publication/preservation');
 await wiring(options);
}
async function wiring(options){
 const foreign=process.env.ITEM7_LIVE_WINDOW_FIXTURE;assert.ok(foreign,'declared external live-window fixture required');
 for(const [shape,file]of [['old',path.join(__dirname,'window.cjs')],['private',foreign]]){
  for(const fault of [undefined,'missing','safe','bom','settings','request']){
   const home=fs.mkdtempSync(path.join(base,'home-')),folder=path.join(home,'project'),owner=path.join(home,'owner'),runtimeRoot=path.join(home,'runtime');for(const dir of [folder,owner,runtimeRoot])fs.mkdirSync(dir);
   fs.writeFileSync(path.join(folder,'saved-state'),'unchanged');const input=fault==='missing'?{}:fault==='safe'?safe:{theme:'canary',retry:{enabled:true,provider:{maxRetries:2,extra:9}}};const original=(fault==='bom'?'\ufeff':'')+JSON.stringify(input);if(fault!=='missing')fs.writeFileSync(path.join(owner,'settings.json'),fault==='settings'?'{bad':original);
   let source=fs.readFileSync(file,'utf8');
   if(shape==='private'&&process.env.ITEM7_UNPREPARED_FIXTURE!=='1'){
    // Negative control leaves the declared deployed fixture unmodified.
    // Apply exactly the candidate's four common-anchor hunks to public fixture.
    const candidate=fs.readFileSync(path.join(__dirname,'window.cjs'),'utf8');
    const hooks=candidate.match(/^.*(?:require\('\.\/retry-settings\.cjs'\)|const retryLaunch =|const retrySettings =|resolve\(\{ label:).*$/gm)||[];
    assert.equal(hooks.length,4,'four narrow common-anchor hook lines');
    source=source.replace("const { watch } = require('node:fs');","const { watch } = require('node:fs');\n"+hooks[0].trim());
    source=source.replace("const launchDir = await fs.mkdtemp(path.join(runtime, 'launch-'));","const launchDir = await fs.mkdtemp(path.join(runtime, 'launch-'));\n"+hooks[1].trim());
    source=source.replace("  await fs.writeFile(requestFile, JSON.stringify(request), { flag: 'wx', mode: 0o600 });",hooks[2]+'\n  await fs.writeFile(requestFile, JSON.stringify(request), { flag: \'wx\', mode: 0o600 });');
    source=source.replace('     resolve({ label: value.label, topic: value.topic, folder });',hooks[3]);
   }
   source=source.replace("import('../shared-login/client.mjs')","Promise.resolve(__sharedClient)");
   const real=require('node:fs/promises'),io={...real,async writeFile(file,...args){if(fault==='request'&&path.basename(file)==='request.json')throw Error('request-publication-failure');return real.writeFile(file,...args);}};
   const mod={exports:{}},native=createRequire(path.join(__dirname,'window.cjs')),shared=path.join(home,'fake-shared');
   vm.runInNewContext(source+'\nwithPinned=async (dir,fn)=>fn(await checkedDirectory(dir),async()=>{});',{
    module:mod,exports:mod.exports,__dirname:path.dirname(file),Buffer,console,process,__sharedClient:{async sharedPreflight(){}},require(id){
     if(id==='node:fs/promises')return io;if(id==='node:child_process')return {spawn(){throw Error('CHILD_DENIED');}};
     if(id==='./retry-settings.cjs')return helper;
     if(id==='../shared-login/selector.cjs')return {selection:()=>shared};
     if(id==='../shared-login/runtime-binding.cjs')return {validateInstallation(){}};
     return native(id);
    }});
   let dispatches=0;
   const operation=mod.exports.openWindow({mode:'open',target:folder,instruction:'literal ; $ data'},{home,agentDir:owner,resourceAgentDir:owner,projectsRoot:home,runtimeRoot,telegramRuntime:path.join(home,'telegram'),piCli:'synthetic-cli'}, {async launch(spec){
    dispatches++;const request=JSON.parse(fs.readFileSync(spec.requestFile));assert.equal(request.instruction,'literal ; $ data');assert.equal(spec.env.PI_SHARED_LOGIN_DIR,shared);
    if(shape==='private'){assert.equal(request.resourceAgentDir,owner);assert.equal(request.agentDir,path.join(request.launchDir,'agent'));assert.deepEqual(JSON.parse(fs.readFileSync(path.join(request.agentDir,'settings.json'))),{...input,retry:{...input.retry,enabled:false,maxRetries:0,provider:{...input.retry?.provider,maxRetries:0}}});}
    else assert.equal(request.agentDir,owner);
    if(shape==='private')await options.onPrivateRequest?.(request);
    else await options.onOldRequest?.(request,{safe:fault==='safe'});
    await mod.exports.publishReady(request,{label:request.label,topic:22});
   }});
   if(fault==='request'||fault==='settings'&&shape==='private'){await assert.rejects(operation);assert.equal(dispatches,0);for(const launch of fs.readdirSync(runtimeRoot)){assert.ok(!fs.existsSync(path.join(runtimeRoot,launch,'request.json')));}}
   else{const result=await operation;assert.equal(dispatches,1);assert.equal(result.retrySettings,shape==='old'?'UNMIGRATED_NO_PRIVATE_SETTINGS_TARGET':'PRIVATE_SETTINGS_PREPARED');}
   if(fault==='missing')assert.ok(!fs.existsSync(path.join(owner,'settings.json')));else assert.equal(fs.readFileSync(path.join(owner,'settings.json'),'utf8'),fault==='settings'?'{bad':original);assert.deepEqual(fs.readdirSync(folder),['saved-state']);assert.equal(fs.readFileSync(path.join(folder,'saved-state'),'utf8'),'unchanged');
  }
 }
 console.log('PASS actual openWindow both shapes: request-selected file, before publication, no child, unchanged owner/project/resources/login/instruction');
}
module.exports={run,safe};
if(require.main===module){process.exitCode=1;run().then(()=>{process.exitCode=0;}).catch(e=>{console.error(e);});}
