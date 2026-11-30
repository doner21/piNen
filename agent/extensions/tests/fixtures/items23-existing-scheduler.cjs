'use strict';
// Reuse the existing production scheduler tests with independently owned public
// TypeScript/typebox dependencies. No install, source cache or actual timers.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),moduleApi=require('node:module');
module.exports=function run(name){
 if(!['test-round9-wake-successor.cjs','test-round9-scheduler-delivery.cjs'].includes(name))throw Error('EXACT_SCHEDULER_CHECK_REQUIRED');
 const root=process.env.ITEMS23_SOURCE,frozen=process.env.ITEMS23_FROZEN,scratch=process.env.ITEMS23_SCRATCH;
 const {physical}=require('../../lib/runtime-freshness.cjs');physical(root);physical(frozen);physical(scratch);
 process.env.ROUND9_OWNED_RUNTIME=scratch;
 globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_DENIED');};
 const file=path.join(root,'pi-orchestrator-extension/tests',name),from=moduleApi.createRequire(file),publicRequire=moduleApi.createRequire(path.join(frozen,'package.json'));
 const denied=()=>{throw Error('PROCESS_PROVIDER_SERVICE_CAPABILITY_DENIED');};
 const safeProcess=new Proxy(process,{get(target,key){return key==='kill'?denied:Reflect.get(target,key,target);},set(target,key,value){return Reflect.set(target,key,value,target);}});
 function load(id){
  if(id==='node:child_process')return new Proxy({}, {get:()=>denied});
  if(id==='node:module')return {...moduleApi,createRequire:base=>id=>id.startsWith('node:')?load(id):id.startsWith('.')?moduleApi.createRequire(base)(id):publicRequire(id)};
  if(id==='typescript'||id===path.join(root,'pi-orchestrator-extension/node_modules/typescript'))return publicRequire('typescript');
  return from(id);
 }
 vm.runInThisContext('(function(require,__dirname,process){'+fs.readFileSync(file,'utf8').replace(/^#![^\n]*\n/,'')+'\n})',{filename:file})(load,path.dirname(file),safeProcess);
};
