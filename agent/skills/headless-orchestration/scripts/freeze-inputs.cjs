'use strict';
// Read literal checkout bytes validated against a revision's Git blob. Never
// archive/normalize them: a prebuilt observer is named by the literal CS hash.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),{createHash}=require('node:crypto');
const inside=(root,file)=>{const r=path.relative(root,file);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const errorCode=error=>typeof error?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:error?'SPAWN_FAILED':null;
// No captured output pipes (including stderr), buffer limit, cancellation or
// alternate process engine. The caller's existing ownership covers Git and any
// clean-filter descendants. These retained files are private diagnostic evidence,
// not model-facing output; completion here does NOT assert whole-job closure.
// Fresh non-auth environment, not a copy of PI/provider/Node lineage. Git's
// normal SYSTEM and repository config remain enabled (including clean/CRLF).
function gitEnvironment(scratch,parent){
 const env={HOME:scratch,USERPROFILE:scratch,TEMP:parent,TMP:parent,PSModuleAnalysisCachePath:path.join(scratch,'ps-module-cache')};
 if(process.platform==='win32'){
  for(const key of ['SystemRoot','WINDIR','COMSPEC','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','ProgramW6432'])if(process.env[key])env[key]=process.env[key];
  const windows=env.SystemRoot||'C:\\Windows',programs=env.ProgramFiles||'C:\\Program Files';
  env.PATH=[path.join(programs,'Git','bin'),path.join(programs,'Git','cmd'),path.join(programs,'nodejs'),path.join(windows,'System32'),windows].join(path.delimiter);
 }else env.PATH='/usr/local/bin:/usr/bin:/bin';
 return env;
}
function gitFiles(root,args,input){return gitOperation(root,args,input,false);}
function gitFilesAsync(root,args,input){return gitOperation(root,args,input,true);}
function gitOperation(root,args,input,asynchronous){
 root=physical(root);
 const parent=physical(os.tmpdir());
 if(inside(root,parent)||inside(parent,root))throw Error('PINNED_SOURCE_EXTERNAL_TEMP_REQUIRED');
 const scratch=fs.mkdtempSync(path.join(parent,'coordinator-git-'));physical(scratch);fs.chmodSync(scratch,0o700);
 const stdout=path.join(scratch,'stdout'),stderr=path.join(scratch,'stderr'),fds=[];
 let out,err,stdin='ignore',resultFile,errorFile,options,argv;
 const close=()=>{let failure;for(const fd of fds.splice(0)){try{fs.closeSync(fd);}catch(error){failure??=error;}}if(failure)throw failure;};
 try{
  out=fs.openSync(stdout,'wx',0o600);fds.push(out);
  err=fs.openSync(stderr,'wx',0o600);fds.push(err);
  resultFile=fs.openSync(path.join(scratch,'result.json'),'wx',0o600);fds.push(resultFile);
  errorFile=fs.openSync(path.join(scratch,'spawn-error.json'),'wx',0o600);fds.push(errorFile);
  if(input!==undefined){const file=path.join(scratch,'stdin');fs.writeFileSync(file,input,{flag:'wx',mode:0o600});stdin=fs.openSync(file,'r');fds.push(stdin);}
  options={stdio:[stdin,out,err],windowsHide:true,env:gitEnvironment(scratch,parent)};
  argv=['--literal-pathspecs','-C',root,...args];
 }catch(error){close();throw error;}
 const finish=result=>{try{
 const completion={evidenceDirectory:scratch,stage:typeof args[0]==='string'&&/^[a-z-]+$/.test(args[0])?args[0]:'git',
  error:errorCode(result.error),status:Number.isInteger(result.status)?result.status:null,
  signal:typeof result.signal==='string'&&/^[A-Z0-9]+$/.test(result.signal)?result.signal:null,
  pid:Number.isInteger(result.pid)&&result.pid>0?result.pid:null,
  stdoutBytes:fs.statSync(stdout).size,stderrBytes:fs.statSync(stderr).size,wholeClosure:'not-assessed'};
 // Retain original spawn diagnostics privately as well as the allowlisted
 // publication facts. Never attach this raw record to a thrown/model result.
 if(result.error){const error=result.error;fs.writeFileSync(errorFile,JSON.stringify({name:error.name,message:error.message,code:error.code,errno:error.errno,syscall:error.syscall,path:error.path,spawnargs:error.spawnargs}));}
 fs.writeFileSync(resultFile,JSON.stringify(completion));
 if(result.error||result.status!==0||result.signal!=null){const error=Error('PINNED_SOURCE_GIT_FAILED');error.code=completion.error;error.gitTransport=completion;throw error;}
 return {stdout,stderr,completion};
 }finally{close();}};
 if(!asynchronous){let result;try{result=cp.spawnSync('git',argv,options);}catch(error){result={error,status:null,signal:null};}return finish(result);}
 return new Promise((resolve,reject)=>{
  let child,error;
  try{child=cp.spawn('git',argv,options);}catch(cause){try{resolve(finish({error:cause,status:null,signal:null}));}catch(failure){reject(failure);}return;}
  // An error event alone is NOT completion. Keep every owned fd until close.
  child.once('error',cause=>{error=cause;});
  child.once('close',(status,signal)=>{try{resolve(finish({error,status,signal,pid:child.pid}));}catch(failure){reject(failure);}});
 });
}
async function gitAsync(root,args,input){return fs.readFileSync((await gitFilesAsync(root,args,input)).stdout,'utf8');}
function* nulRecords(file){
 const fd=fs.openSync(physical(file),'r'),chunk=Buffer.alloc(64*1024);let pending=Buffer.alloc(0);
 try{for(let n;(n=fs.readSync(fd,chunk,0,chunk.length,null))!==0;){
  const bytes=pending.length?Buffer.concat([pending,chunk.subarray(0,n)]):chunk.subarray(0,n);let start=0;
  for(let end;(end=bytes.indexOf(0,start))!==-1;start=end+1)yield bytes.subarray(start,end).toString('utf8');
  pending=Buffer.from(bytes.subarray(start));
 }if(pending.length)throw Error('PINNED_SOURCE_NUL_REQUIRED');}finally{fs.closeSync(fd);}
}
function git(root,args,input){
 return fs.readFileSync(gitFiles(root,args,input).stdout,'utf8');
}
function physical(file,filesystem=fs){
 if(typeof file!=='string'||!path.isAbsolute(file))throw Error('PINNED_SOURCE_ABSOLUTE_REQUIRED');
 const resolved=path.resolve(file);
 for(let p=resolved;;p=path.dirname(p)){
  const stat=filesystem.lstatSync(p);
  if(stat.isSymbolicLink()||stat.isFile()&&stat.nlink!==1)throw Error('PINNED_SOURCE_PHYSICAL_REQUIRED');
  if(path.dirname(p)===p)break;
 }
 if(filesystem.realpathSync.native(resolved)!==resolved)throw Error('PINNED_SOURCE_CANONICAL_REQUIRED');
 return resolved;
}
function scope(revision,relative){
 if(!/^[a-f0-9]{40,64}$/.test(revision)||typeof relative!=='string'||!relative||relative.includes('\\')||relative.includes('\0')||path.posix.isAbsolute(relative)||relative.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('PINNED_SOURCE_SCOPE_REQUIRED');
}
function treeRow(row){return /^(100644|100755) blob ([a-f0-9]{40,64})\t([^\0]+)$/.exec(row);}
function captureBytes(root,revision,relative,row,filesystem){
 scope(revision,relative);
 const file=physical(path.join(root,relative),filesystem);
 if(!row||row[3]!==relative||!filesystem.lstatSync(file).isFile())throw Error('PINNED_SOURCE_BLOB_REQUIRED');
 return filesystem.readFileSync(file);
}
function observation(relative,row,bytes,clean){
 clean=clean.trim();
 if(clean!==row[2])throw Error('PINNED_SOURCE_DRIFT');
 return {relative,gitBlob:clean,sha256:createHash('sha256').update(bytes).digest('hex'),bytes};
}
function capturePinnedFile(root,revision,relative,row,filesystem,runGit){
 const bytes=captureBytes(root,revision,relative,row,filesystem);
 // Git's path-specific clean conversion MUST see the captured literal bytes,
 // not the mutable checkout path, a raw-blob comparison or guessed CRLF rules.
 return observation(relative,row,bytes,runGit(root,['hash-object','--path='+relative,'--stdin'],bytes));
}
function readPinnedCheckoutFile(root,revision,relative,{filesystem=fs,runGit=git}={}){
 root=physical(root,filesystem);
 if(!/^[a-f0-9]{40,64}$/.test(revision)||typeof relative!=='string'||!relative||relative.includes('\\')||relative.includes('\0')||path.posix.isAbsolute(relative)||relative.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('PINNED_SOURCE_SCOPE_REQUIRED');
 const file=physical(path.join(root,relative),filesystem);
 const rows=runGit(root,['ls-tree','-z',revision,'--',relative]).split('\0').filter(Boolean);
 const row=rows.length===1?/^(100644|100755) blob ([a-f0-9]{40,64})\t([^\0]+)$/.exec(rows[0]):null;
 if(!row||row[3]!==relative)throw Error('PINNED_SOURCE_BLOB_REQUIRED');
 const bytes=filesystem.readFileSync(file);
 const clean=runGit(root,['hash-object','--path='+relative,'--stdin'],bytes).trim();
 if(clean!==row[2])throw Error('PINNED_SOURCE_DRIFT');
 return {relative,gitBlob:clean,sha256:createHash('sha256').update(bytes).digest('hex'),bytes};
}
// One invocation-local, exact pinned tree. Callers select paths, NEVER blobs or
// cached metadata authority. The default transport streams NUL records, including
// large histories/unusual names. No metadata survives this call.
function pinnedRows(root,revision,selection,runGit){
 // root has been physically admitted by the caller.
 if(!/^[a-f0-9]{40,64}$/.test(revision))throw Error('PINNED_SOURCE_SCOPE_REQUIRED');
 let requested;
 if(Array.isArray(selection)){
  requested=new Set();for(const relative of selection){scope(revision,relative);if(requested.has(relative))throw Error('PINNED_SOURCE_DUPLICATE');requested.add(relative);}
 }else if(typeof selection!=='function')throw Error('PINNED_SOURCE_SCOPE_REQUIRED');
 const args=['ls-tree','-r','-z',revision];
 const records=runGit===git?nulRecords(gitFiles(root,args).stdout):runGit(root,args).split('\0').filter(Boolean);
 const rows=new Map();
 for(const record of records){
  const tab=record.indexOf('\t'),relative=record.slice(tab+1);
  if(tab<0)throw Error('PINNED_SOURCE_BLOB_REQUIRED');
  if(!(requested?requested.has(relative):selection(relative)))continue;
  scope(revision,relative);
  const row=treeRow(record);
  if(!row)throw Error('PINNED_SOURCE_BLOB_REQUIRED');
  if(rows.has(relative))throw Error('PINNED_SOURCE_DUPLICATE');
  rows.set(relative,row);
 }
 if(requested&&[...requested].some(relative=>!rows.has(relative)))throw Error('PINNED_SOURCE_BLOB_REQUIRED');
 return [...rows];
}
function readPinnedCheckoutFiles(root,revision,selection,{filesystem=fs,runGit=git}={}){
 root=physical(root,filesystem);
 return pinnedRows(root,revision,selection,runGit).map(([relative,row])=>capturePinnedFile(root,revision,relative,row,filesystem,runGit));
}
// Ordinary production uses a fixed, small window, not one process per member
// at once. No reusable metadata/blob authority and no change to sync APIs.
const CLEAN_CONCURRENCY=4;
async function readPinnedCheckoutFilesAsync(root,revision,selection,{filesystem=fs,runGit=git,runClean=gitAsync}={}){
 root=physical(root,filesystem);
 const rows=pinnedRows(root,revision,selection,runGit),results=new Array(rows.length),failures=new Map();
 let next=0,failed=false;
 async function worker(){
  while(!failed&&next<rows.length){
   const index=next++,[relative,row]=rows[index];
   try{
    const bytes=captureBytes(root,revision,relative,row,filesystem);
    results[index]=observation(relative,row,bytes,await runClean(root,['hash-object','--path='+relative,'--stdin'],bytes));
   }catch(error){failures.set(index,error);failed=true;}
  }
 }
 await Promise.all(Array.from({length:Math.min(CLEAN_CONCURRENCY,rows.length)},()=>worker()));
 // Every admitted Git operation has naturally closed before any refusal escapes.
 if(failures.size)throw failures.get(Math.min(...failures.keys()));
 return results;
}
function readPinnedObserver(root,revision,options={}){
 const filesystem=options.filesystem??fs;
 const source=readPinnedCheckoutFile(root,revision,'pi-orchestrator-extension/native/windows-job-observer.cs',options);
 const relative='pi-orchestrator-extension/native/.build/windows-job-observer-'+source.sha256+'.exe';
 const file=physical(path.join(root,relative),filesystem);
 if(!filesystem.lstatSync(file).isFile())throw Error('MATCHING_PREBUILT_OBSERVER_REQUIRED');
 const bytes=filesystem.readFileSync(file);
 return {source,helper:{relative,bytes,sha256:createHash('sha256').update(bytes).digest('hex')}};
}
module.exports={readPinnedCheckoutFile,readPinnedCheckoutFiles,readPinnedCheckoutFilesAsync,readPinnedObserver,gitFiles,gitFilesAsync,nulRecords};
