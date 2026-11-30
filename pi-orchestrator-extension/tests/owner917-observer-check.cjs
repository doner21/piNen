'use strict';
// SOURCE causal check only. No native assets, executable copies or children.
// Node this-file <current-source> <candidate-source> <NEW-external-output>.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
function check(file) {
 const calls=[],env=Object.freeze({PURPOSE:'NONAUTH source stub'}),cwd='C:\\scope space\\workspace';
 const sentinel=Object.freeze({notAChild:true}),module={exports:{}};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,require(name){if(name==='node:path')return path.win32;if(name==='node:child_process')return {spawn(...args){calls.push(args);return sentinel;}};throw Error('IMPORT_DENIED');},process:{platform:'win32'}});
 const hash='a'.repeat(64),nativeRoot='C:\\selected runtime\\pi-orchestrator-extension\\native';
 for(const fixture of [false,true]){
  const options=Object.freeze({cwd,env,windowsHide:false,stdio:['ignore'],argv0:'must-not-propagate'});
  assert.equal(module.exports.spawnObserver(nativeRoot,hash,fixture,'\\\\.\\pipe\\fresh-pipe','fresh-NONAUTH-token',options),sentinel);
  const [exe,args,opts]=calls.at(-1);
  assert.equal(exe,path.win32.join(nativeRoot,'.build',`windows-job-observer-${hash}${fixture?'-acquisition-test':''}.exe`));
  assert.deepEqual(Array.from(args),['\\\\.\\pipe\\fresh-pipe','fresh-NONAUTH-token']);
  assert.equal(opts.cwd,cwd);assert.equal(opts.env,env);assert.equal(opts.windowsHide,true);
  assert.deepEqual(Array.from(opts.stdio),['pipe','pipe','pipe']);assert.deepEqual(Object.keys(opts).sort(),['cwd','env','stdio','windowsHide']);
  assert.equal(options.windowsHide,false);assert.deepEqual(options.stdio,['ignore']);
 }
 return {calls:calls.length,plainExact:true,scope:'spawn boundary stub; no handshake/native authority'};
}
function physical(p){assert.equal(path.resolve(p),p);for(let a=p;;a=path.dirname(a)){assert(!fs.lstatSync(a).isSymbolicLink());if(path.dirname(a)===a)break;}assert.equal(fs.realpathSync.native(p),p);return p;}
function main(source,candidate,output){
 [source,candidate,path.dirname(output)].forEach(physical);assert(!fs.existsSync(output));
 for(const p of [source,candidate]){const r=path.relative(p,output);assert(r==='..'||r.startsWith('..'+path.sep));}
 fs.mkdirSync(output);physical(output);
 const rel='pi-orchestrator-extension/src/observer-launch-inputs.cjs';
 assert.throws(()=>check(path.join(source,rel)),/AssertionError|Expected values/,'old namespace spelling must be RED');
 const green=check(path.join(candidate,rel));
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({baselineRED:true,candidateGREEN:true,...green},null,2)+'\n',{flag:'wx',encoding:'utf8'});
 console.log('PASS old namespace RED / plain exact executable GREEN (SOURCE only)');
}
module.exports={main,check};
if(require.main===module)main(...process.argv.slice(2));
