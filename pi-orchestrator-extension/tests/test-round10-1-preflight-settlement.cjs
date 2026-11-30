'use strict';
// Model-free production health function: PONG precedes transport settlement.
// Promise gates are explicit observations, not elapsed-time scheduling.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('typescript');
const file=path.resolve(__dirname,'../src/substrate.ts');
const ast=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
const source=ast.statements.find(n=>n.name?.text==='preflightProviderHealth').getText(ast).replace(/^export\s+/,'');
async function check(explicit){
 let release,entered,transportSettled=false,assessments=0,launches=0;
 const closed=new Promise(resolve=>{release=()=>{transportSettled=true;resolve();};});
 const launched=new Promise(resolve=>{entered=resolve;});
 const context=vm.createContext({Date,Map,Math,Number,Error,AbortController,
  PreflightOwnershipFence:class{assertClean(){}},SubagentInfrastructureError:class extends Error{},RetryCleanupError:class extends Error{},
  formatRoutedModel:()=> 'offline/model',providerHealthErrors:new WeakMap(),
  // Existing production scheduling is inert; no timer is installed by this test.
  setTimeout:()=>({unref(){}}),clearTimeout(){},
  spawnSubagent:async(_agent,_task,options)=>{launches++;entered();if(options.waitForSettlement)await closed;return {text:'pong',events:3,processTree:{status:transportSettled?'clean':'survivors'}};},
  assessResultProcessTrees:([ping])=>{assessments++;return [ping.processTree];},
 });
 vm.runInContext(ts.transpileModule(source+';globalThis.health=preflightProviderHealth;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 const pending=context.health([{roles:['planner'],provider:'offline',model:'model'}],{cwd:__dirname,allowLocalModel:false,...explicit});
 try{
  await launched;
  assert.equal(assessments,0,'PONG must not be assessed while its transport/observer is still settling');
 }finally{release();}
 const [result]=await pending;
 assert.equal(launches,1,'settlement must not trigger another model ping');
 assert.equal(assessments,1);assert.equal(result.modelOutcome,'success');assert.equal(result.cleanup.status,'clean');assert.equal(result.ok,true);
}
(async()=>{await check({});await check({waitForSettlement:false});await check({waitForSettlement:true});console.log('PASS preflight settlement: default, legacy false and explicit true await clean closure; one ping each');})().catch(error=>{console.error(error);process.exitCode=1;});
