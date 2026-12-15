'use strict';
// Production tool_call hook with an injected storage admission refusal. No live session/store.
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('typescript'),file=path.resolve(__dirname,'../agent-scheduler/index.ts');
function fixture(){
 const handlers={}, native={guardedSchedulerFileSystem:x=>x,registerSchedulerCleanup(){},registerSettleReceiver(){}};
 const context=vm.createContext({exports:{},__filename:file,require(name){
  if(name==='node:module')return {createRequire:()=>()=>native};
  if(name==='@earendil-works/pi-ai')return {StringEnum:()=>({})};
  if(name==='@earendil-works/pi-coding-agent')return {};
  if(name==='typebox')return {Type:new Proxy({},{get:()=>()=>({})})};
  return require(name);
 }});
 vm.runInContext(ts.transpileModule(fs.readFileSync(file,'utf8')+'\nglobalThis.register=registerAgentScheduler;globalThis.Runtime=SchedulerRuntime;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 let guard=false, guardAtFailure=false, attempts=0;
 const proto=context.Runtime.prototype;
 proto.track=function(){attempts++; if(guardAtFailure)guard=true;return Promise.reject(Error('injected scheduler storage refusal'));};
 proto.guardTool=function(e){if(guard && e.toolName!=='read')return {block:true,terminate:true};};
 context.register({events:{on(){}},on(n,fn){handlers[n]=fn;},registerTool(){},registerCommand(){}},{},__dirname,{});
 return {call:(name,input={})=>handlers.tool_call({toolName:name,input},{hasUI:false}),guard:()=>{guard=true;},change:()=>{guardAtFailure=true;},attempts:()=>attempts};
}
test('optional scheduler bookkeeping rejection does not reject an ordinary call',async()=>{
 const f=fixture(); assert.equal(await f.call('write'),undefined);assert.equal(f.attempts(),1);
});
test('context usage skips mutation bookkeeping, not the recovery guard',async()=>{
 const f=fixture();assert.equal(await f.call('context_usage'),undefined);assert.equal(f.attempts(),0);
 f.guard();assert.equal((await f.call('context_usage')).block,true);assert.equal(f.attempts(),0);
});
test('recovery restrictions precede bookkeeping and are checked again after asynchronous refusal',async()=>{
 const f=fixture();f.guard();assert.equal((await f.call('write')).block,true);assert.equal(f.attempts(),0);
 const g=fixture();g.change();assert.equal((await g.call('write')).block,true);
});
