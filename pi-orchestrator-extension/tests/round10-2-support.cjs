'use strict';
// Focused model-free checks: physical external scratch and read-only frozen TS.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const FROZEN=path.resolve(process.env.ROUND10_2_FROZEN||'C:/Users/you/pi-orch-round10.2-l3-01/frozen');
function physical(value){
 if(!value||!path.isAbsolute(value)||path.resolve(value)!==value)throw Error('CANONICAL_ABSOLUTE_REQUIRED');
 for(let p=value;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())throw Error('LINK_REFUSED');if(p===path.dirname(p))break;}
 if(fs.realpathSync.native(value)!==value)throw Error('PHYSICAL_REQUIRED');return value;
}
const within=(a,b)=>{const r=path.relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
function scratch(){
 // Caller TEMP/TMP may point into immutable evidence/runtime. Never inherit it.
 const parent=physical(path.resolve('C:/Users/you/AppData/Local/Temp'));
 const parentStat=fs.lstatSync(parent),owned=path.join(parent,'round10-2-'+crypto.randomUUID());
 if(!parentStat.isDirectory()||!parentStat.ino||!parentStat.birthtimeMs)throw Error('SCRATCH_IDENTITY_UNKNOWN');
 for(const p of [ROOT,path.resolve(ROOT,'..'),physical(FROZEN),path.resolve(FROZEN,'..'),...['inputs-run4','inputs-run5','inputs-run6','inputs-run7','inputs-run8','inputs/approved','inputs/settled-evidence','private','run','run2','run3','run4','run5','run6','run7','run8'].map(n=>path.resolve(FROZEN,'..',n)),path.resolve(os.homedir(),'.pi'),path.resolve(os.homedir(),'pi-orch-urgent')]){if(fs.existsSync(p))physical(p);if(within(p,owned)||within(owned,p))throw Error('SCRATCH_OVERLAP');}
 if(fs.existsSync(owned)||!path.isAbsolute(owned))throw Error('NEW_OWNERSHIP_REQUIRED');
 const recheck=fs.lstatSync(physical(parent));
 if(recheck.dev!==parentStat.dev||recheck.ino!==parentStat.ino||recheck.birthtimeMs!==parentStat.birthtimeMs)throw Error('SCRATCH_PARENT_CHANGED');
 fs.mkdirSync(owned);physical(owned);
 const child=fs.lstatSync(owned),after=fs.lstatSync(physical(parent));
 if(!child.isDirectory()||!child.ino||!child.birthtimeMs||after.dev!==parentStat.dev||after.ino!==parentStat.ino||after.birthtimeMs!==parentStat.birthtimeMs)throw Error('SCRATCH_IDENTITY_CHANGED');
 return owned;
}
const ts=require(physical(path.join(FROZEN,'node_modules/typescript/lib/typescript.js')));
function loader(overrides={},globals={}){
 // TypeScript's substrate/run-state cycle does not need any SDK I/O in these
 // model-free tests. Explicit test SDK seams still take precedence.
 overrides={'@earendil-works/pi-coding-agent':{},...overrides};
 const cache=new Map();
 const denied=()=>{throw Error('CHILD_OR_PROCESS_CONTROL_CAPABILITY_DENIED');};
 const childProcess=Object.fromEntries(['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'].map(name=>[name,denied]));
 const safeProcess=Object.create(process);safeProcess.kill=denied;
 function load(file){
  file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;
  const mod={exports:{}};cache.set(file,mod);
  const source=fs.readFileSync(file,'utf8').replaceAll('import.meta.url',JSON.stringify(require('node:url').pathToFileURL(file).href));
  const js=file.endsWith('.ts')?ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText:source;
  const local=id=>{
   if(Object.hasOwn(overrides,id))return overrides[id];
   if(id==='node:child_process')return childProcess;
   if(id==='node:process')return safeProcess;
   if(id.startsWith('node:'))return require(id);
   if(id.startsWith('.')){let p=path.resolve(path.dirname(file),id);if(!fs.existsSync(p))p+='.ts';return load(p);}
   throw Error('UNDECLARED_DEPENDENCY: '+id);
  };
  vm.runInThisContext('(function(require,module,exports,__filename,__dirname,process,setTimeout,clearTimeout,setInterval,clearInterval){'+js+'\n})',{filename:file})(local,mod,mod.exports,file,path.dirname(file),safeProcess,...['setTimeout','clearTimeout','setInterval','clearInterval'].map(name=>globals[name]??denied));return mod.exports;
 }
 return name=>load(path.join(ROOT,'src',name));
}
module.exports={ROOT,FROZEN,physical,scratch,loader,ts};
