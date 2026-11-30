'use strict';
const {scratch,physical,FROZEN,ROOT,ts}=require('./round10-2-support.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=scratch();
(async()=>{try{
 // Reviewed helper contract only: no process/window experiment or live patch.
 const helper=path.resolve(ROOT,'../agent/core-patch/hidden-console-launch.mjs'),mod={exports:{}};let launch;
 const source=ts.transpileModule(fs.readFileSync(helper,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,allowJs:true}}).outputText;
 vm.runInThisContext('(function(require,module,exports,process,Buffer){'+source+'\n})',{filename:helper})(id=>id==='node:child_process'?{spawn(command,args,options){launch={command,args,options};return {};}}:require(id),mod,mod.exports,process,Buffer);
 mod.exports.launchHiddenConsole({executable:process.execPath,args:['worker.mjs'],cwd:root,env:{},stdout:path.join(root,'out'),stderr:path.join(root,'err'),launchFile:path.join(root,'launch.json')});
 assert.equal(launch.options.windowsHide,true);assert.equal(launch.options.detached,false);
 const script=Buffer.from(launch.args.at(-1),'base64').toString('utf16le');assert.match(script,/-WindowStyle Hidden/);assert.doesNotMatch(script,/DETACHED_PROCESS/);
 console.log('PASS unchanged reviewed hidden-console helper contract (process-free)');
 const sourceBaseline=physical(path.join(FROZEN,'node_modules/@earendil-works/pi-coding-agent'));
 const {pathToFileURL}=require('node:url');
 const {PATCHES}=await import(pathToFileURL(path.resolve(ROOT,'../agent/core-patch/reapply-pi-core-patch.mjs')).href);
 const {activeGraph}=await import(pathToFileURL(path.resolve(ROOT,'../agent/core-patch/active-tool-patches.mjs')).href);
 const baseline=path.join(root,'baseline');fs.mkdirSync(baseline);
 // Frozen inputs have Windows read-only attributes. Create only the narrowly
 // required fixture files from bytes; never alter source attributes/security.
 const files=new Set(['package.json',...PATCHES.map(p=>p.file),...[...activeGraph(sourceBaseline).keys()].map(p=>path.relative(sourceBaseline,p))]);
 for(const relative of files){const source=physical(path.join(sourceBaseline,relative)),target=path.join(baseline,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,fs.readFileSync(source),{flag:'wx'});}
 const env={...process.env,TEMP:root,TMP:root,TMPDIR:root,XDG_CACHE_HOME:root,JITI_FS_CACHE:'0'};
 const result=cp.spawnSync(process.execPath,[path.resolve(ROOT,'../agent/core-patch/rgfd-maintenance.test.mjs'),baseline],{cwd:root,env,windowsHide:true,encoding:'utf8'});
 assert.equal(result.error,undefined);assert.equal(result.signal,null);assert.equal(result.status,0,result.stdout+result.stderr);
 assert.match(result.stdout,/pre-rollback snapshot exact targets/);assert.match(result.stdout,/13-of-13/);
 console.log(result.stdout.trim());
 console.log('PASS urgent integration: private baseline targets only; maintenance runner and synchronous helpers naturally closed; no live installation');
}finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
