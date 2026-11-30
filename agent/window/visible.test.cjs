'use strict';
// Actual visible Terminal windows with isolated authenticated IPC and a local
// model/Bot API. This is transport/lifecycle proof, NOT usual-model inference.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { watch } = require('node:fs');
const { randomUUID } = require('node:crypto');
const w = require('./window.cjs');
const core = require('../extensions/telegram-pi/multi-session.cjs');
const e2e = require('./e2e.cjs');
const deps = process.env.PI_WINDOW_FROZEN_DEPS;
function publication(dir, name) {
 let watcher;
 const promise = new Promise((resolve, reject) => {
  const check = async () => {
   try { const value = JSON.parse(await fs.readFile(path.join(dir,name),'utf8')); watcher.close(); resolve(value); }
   catch(e) { if(e.code !== 'ENOENT') {watcher.close(); reject(e);} }
  };
  watcher = watch(dir,()=>{void check();}); watcher.on('error',reject); void check();
 });
 return {promise,close:()=>watcher.close()};
}
async function snapshot(dir) {
 const st = await fs.stat(dir); const result = {mtime:st.mtimeMs,ctime:st.ctimeMs,children:{}};
 for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
  const file = path.join(dir,entry.name), stat = await fs.stat(file);
  result.children[entry.name] = entry.isDirectory() ? await snapshot(file) : {text:await fs.readFile(file,'utf8'),mtime:stat.mtimeMs,ctime:stat.ctimeMs};
 }
 return result;
}
test('visible Router.update and open_window use shared production startup, real isolated IPC and normal zero-survivor closure', async () => {
 const root = await w.checkedDirectory(process.env.PI_WINDOW_TEST_ROOT);
 assert.ok(path.isAbsolute(root) && w.inside(await w.checkedDirectory(w.tempRoot()),root));
 const base = await fs.mkdtemp(path.join(root,'visible-'));
 const userAgent = path.join(base,'usual-controlled'), telegramRuntime = path.join(base,'router');
 const sent=[]; let service, nextTopic=41, update=0;
 try {
  await fs.mkdir(userAgent); await fs.mkdir(telegramRuntime);
  await fs.writeFile(path.join(userAgent,'settings.json'),JSON.stringify({defaultProvider:'visible-fixture',defaultModel:'usual',defaultThinkingLevel:'high',retry:{enabled:false}}));
  const router = new core.Router({dir:telegramRuntime,chatId:-100,allowlist:[101],api:{call:async(method,body)=>{sent.push({method,body});return method==='createForumTopic'?{message_thread_id:++nextTopic}:{};}}});
  service=await core.serve({router,token:'fixture-'+randomUUID(),poll:false});
  const {windowLauncher}=await import('../telegram-pi/forum-router.mjs');
  for (const route of ['telegram','tool']) {
   // Exercise the existing staging copier; only the model and remote Bot API
   // boundaries are fixtures. The TUI and authenticated Client are unchanged.
   const output=[], source=(await fs.readFile(path.join(__dirname,'e2e.cjs'),'utf8')).split('const [action, dir] = process.argv.slice(2);')[0];
   const sandbox={module:{exports:{}},__dirname,process:{...process,env:{...process.env,PI_WINDOW_USER_AGENT:userAgent,PI_WINDOW_E2E_ROOT:base,PI_WINDOW_ROUTER_RUNTIME:telegramRuntime,PI_WINDOW_FROZEN_DEPS:deps}},console:{log:value=>output.push(value)},require};
   require('node:vm').runInNewContext(source+'\nmodule.exports={stage};',sandbox); await sandbox.module.exports.stage();
   const info=JSON.parse(await fs.readFile(path.join(output[0],'owned.json'),'utf8'));
   const observed=info.config.telegramExtension, extension=path.join(info.dir,'fixture.ts');
   await fs.writeFile(extension,`import observed from ${JSON.stringify(observed)};
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
export default function(pi) {
 pi.registerProvider('visible-fixture',{baseUrl:'http://unused.invalid',api:'visible-fixture',apiKey:'fixture',models:[{id:'usual',name:'Controlled model',reasoning:true,input:['text'],contextWindow:100000,maxTokens:100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}],streamSimple(model){
  const stream=createAssistantMessageEventStream(); queueMicrotask(()=>{
   const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,content:[{type:'text',text:${JSON.stringify(info.marker)}}],stopReason:'stop',timestamp:Date.now(),usage:{input:0,output:1,cacheRead:0,cacheWrite:0,totalTokens:1,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
   stream.push({type:'start',partial:message}); stream.push({type:'done',reason:'stop',message}); stream.end();
  });return stream;
 }}); observed(pi);
}`);
   info.config.telegramExtension=extension;
   await fs.writeFile(path.join(info.dir,'owned.json'),JSON.stringify(info));
   const folder=path.join(info.config.projectsRoot,info.name);
   let before;
   if(route==='telegram') {
    await fs.mkdir(path.join(folder,'.pi','commands'),{recursive:true});
    await fs.writeFile(path.join(folder,'.pi','settings.json'),'{"packages":["npm:must-not-install"],"sessionDir":"./forbidden"}');
    await fs.writeFile(path.join(folder,'.pi','commands','sentinel.md'),'Never migrate.');
    before=await snapshot(folder);
   }
   const closed=publication(info.dir,'closed.json');
   try {
    let result;
    if(route==='telegram') {
     router.launchWindow=windowLauncher(telegramRuntime,info.config);
     await router.update({update_id:++update,message:{text:'/new "'+folder+'" '+info.instruction,from:{id:101},chat:{id:-100,type:'supergroup'},message_thread_id:1}});
     await router.windowJobs;
     const binding=router.status().sessions.find(s=>s.label===info.name);
     assert.ok(binding,'production General launcher registered the actual session');
     result={topic:binding.topic,label:binding.label,folder};
    } else {
     const configFile=path.join(info.dir,'window.json'); await fs.writeFile(configFile,JSON.stringify(info.config));
     const prior=process.env.PI_WINDOW_CONFIG; process.env.PI_WINDOW_CONFIG=configFile;
     try {
      const packageDir=path.join(deps,'@earendil-works/pi-coding-agent');
      const {createJiti}=require(require.resolve('jiti',{paths:[packageDir]}));
      const jiti=createJiti(__filename,{moduleCache:false,fsCache:false,alias:{'@earendil-works/pi-ai':path.join(packageDir,'node_modules/@earendil-works/pi-ai/dist/index.js'),'@earendil-works/pi-coding-agent':path.join(packageDir,'dist/index.js')}});
      const mod=await jiti.import(path.join(info.candidate,'extensions/window/index.ts')); let tool;
      mod.default({on(){},registerCommand(){},registerTool:value=>{tool=value;}});
      result=(await tool.execute('owned',{mode:'new',target:info.name,instruction:info.instruction})).details;
     } finally { if(prior===undefined)delete process.env.PI_WINDOW_CONFIG;else process.env.PI_WINDOW_CONFIG=prior; }
    }
    await fs.writeFile(path.join(info.dir,'launched.json'),JSON.stringify(result));
    assert.equal((await closed.promise).graceful,true);
    const started=JSON.parse(await fs.readFile(path.join(info.dir,'started.json'),'utf8'));
    const topology=JSON.parse(await fs.readFile(path.join(info.dir,'processes-started.json'),'utf8'));
    const identity=topology.processes.find(p=>p.pid===started.pid); assert.ok(identity?.created);
    // Wait only for our recorded creation identity to finish normally. No
    // deadline, signal, kill, process-name targeting or owner-window action.
    await w.run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$p=Get-CimInstance Win32_Process -Filter "ProcessId=${started.pid}"; if ($p -and $p.CreationDate.ToUniversalTime().ToString('o') -eq '${identity.created}') { Wait-Process -Id ${started.pid} -ErrorAction SilentlyContinue }`]);
    await e2e.observe(info.dir);
    if(before) assert.deepEqual(await snapshot(folder),before,'existing folder content and metadata unchanged');
    console.log('Visible route passed:',route);
   } finally {closed.close();}
  }
  assert.equal(router.status().sessions.length,2);
  assert.equal(new Set(router.status().sessions.map(s=>s.id)).size,2);
  assert.equal(new Set(router.status().sessions.map(s=>s.topic)).size,2);
  assert.ok(router.status().sessions.every(s=>!s.online));
 } finally {
  await service?.close();
  // The observations above positively prove every owned TUI/helper/window is
  // closed before its own scratch state is removed. Preserve failed runs.
 }
 // No credentials were supplied; remove only this test's exclusively created tree.
 await fs.rm(base,{recursive:true});
});
