'use strict';
// Full existing scheduler registration/storage. Causal lock contention and failed
// atomic replacement; captured existing timers never run on a wall clock.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
(async()=>{
 const root=process.env.ITEMS23_SCRATCH,source=process.env.ITEMS23_SOURCE,load=createRequire(path.join(process.env.ITEMS23_FROZEN,'package.json')),ts=load('typescript');
 const dir=path.join(root,'scheduler');fs.mkdirSync(dir);const file=path.join(dir,'scheduler.json'),lock=path.join(dir,'scheduler.lock');
 let fail=false,held=false,waiting=[],writes=0;
 const io={...fsp,async open(p,...args){if(p===lock){if(held)await new Promise(resolve=>waiting.push(resolve));held=true;}return fsp.open(p,...args);},async unlink(p){await fsp.unlink(p);if(p===lock){held=false;waiting.shift()?.();}},async rename(a,b){if(b===file){writes++;if(fail)throw Object.assign(Error('private diagnostic must not escape'),{code:'EIO'});}return fsp.rename(a,b);}};
 const inert=()=>({unref(){}}),events={},handlers={},tools=[];
 const context=vm.createContext({exports:{},require:name=>name==='node:fs/promises'?io:name==='node:fs'?{...fs,promises:io}:name==='@earendil-works/pi-ai'?{StringEnum:()=>({})}:name==='@earendil-works/pi-coding-agent'?{getAgentDir:()=>dir}:load(name),process,console,setTimeout:inert,clearTimeout(){}});
 vm.runInContext(ts.transpileModule(fs.readFileSync(path.join(source,'agent/extensions/agent-scheduler/index.ts'),'utf8')+'\nglobalThis.register=registerAgentScheduler;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 context.register({events:{on(n,fn){events[n]=fn;}},on(n,fn){handlers[n]=fn;},registerTool(t){tools.push(t);},registerCommand(){},sendUserMessage(){}},{probeSessionFile:async()=> 'present',observeSessionProcesses:async()=>({certainty:'complete',observations:[]})});
 const session=path.join(dir,'owner.jsonl');fs.writeFileSync(session,'');const ctx={cwd:dir,sessionManager:{getSessionFile:()=>session},isIdle:()=>false,hasUI:false};
 const launchId='12345678-1234-1234-1234-123456789abc';
 const wake=()=>new Promise((resolve,reject)=>events['headless-coordinator:wake']({ctx,launchId,reply:p=>Promise.resolve(p).then(resolve,reject)}));
 try{
  await Promise.all([wake(),wake()]);
  const read=()=>JSON.parse(fs.readFileSync(file,'utf8'));
  let pending=Object.values(read().schedules).filter(r=>r.status==='pending');assert.equal(pending.length,1,'concurrent same-launch check-ins leave exactly one wake');
  assert.equal(pending[0].targetSessionFile,session);assert.equal(pending[0].successorInMinutes,10);
  assert.match(pending[0].message,/^FIRST read owner messages, URGENT first/);
  const before=fs.readFileSync(file,'utf8');fail=true;await assert.rejects(wake());fail=false;
  assert.equal(fs.readFileSync(file,'utf8'),before,'failed replacement must preserve prior pending wake bytes');
  const backupSource=fs.readFileSync(path.join(source,'agent/extensions/agent-scheduler/index.ts'),'utf8');
  assert.ok(!backupSource.includes('message: `FIRST book the next check-in.'),'backup must also read owner input before booking');
  assert.ok(writes>=2);console.log('PASS atomic concurrent registered wake replenishment, replacement failure preserves wake, both owner-first');
 }finally{await handlers.session_shutdown({},ctx);}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
