'use strict';
// Ordinary dependencies stay frozen. Only the explicitly bound installed npm
// entry and its authenticated CJS/async-import chain use installation files.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {registerHooks,createRequire,isBuiltin}=Module,{pathToFileURL,fileURLToPath}=require('node:url');
const {frozen}=require('./qualification-roots.cjs');
const modules=path.join(frozen,'node_modules');
for(let p=frozen;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())throw Error('TEST_DEPENDENCY_LINK');if(p===path.dirname(p))break;}
if(fs.realpathSync.native(frozen)!==path.resolve(frozen))throw Error('TEST_DEPENDENCY_NONCANONICAL');
const nativeRequire=createRequire(path.join(frozen,'package.json'));
process.env.JITI_ALIAS=JSON.stringify(Object.fromEntries([['@earendil-works/pi-coding-agent','@earendil-works/pi-coding-agent/dist/index.js'],['@earendil-works/pi-ai','@earendil-works/pi-ai/dist/compat.js'],['typebox','typebox/build/index.mjs']].map(([name,file])=>[name,path.join(modules,file)])));
process.env.JITI_NATIVE_MODULES=JSON.stringify(['@earendil-works/pi-coding-agent','@earendil-works/pi-ai','@earendil-works/pi-agent-core','@earendil-works/pi-tui','typebox','chalk']);
function physical(value,filesystem=fs){
 if(typeof value!=='string'||!path.isAbsolute(value)||value!==path.resolve(value))throw Error('NPM_CANONICAL_PATH_REQUIRED');
 for(let p=value;;p=path.dirname(p)){const s=filesystem.lstatSync(p);if(s.isSymbolicLink()||s.isFile()&&s.nlink!==1)throw Error('NPM_PHYSICAL_PATH_REQUIRED');if(p===path.dirname(p))break;}
 if(filesystem.realpathSync.native(value)!==value)throw Error('NPM_CANONICAL_PATH_REQUIRED');
 return value;
}
const within=(root,file)=>{const r=path.relative(root,file);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
function validateNpmCli(cli,{executable=process.execPath,filesystem=fs}={}){
 executable=physical(executable,filesystem);cli=physical(cli,filesystem);
 // Authority is the explicit path AND this physical Node installation, not a
 // package name, npm-looking string, ambient root, or missing-frozen fallback.
 if(cli!==path.join(path.dirname(executable),'node_modules/npm/bin/npm-cli.js'))throw Error('NPM_INSTALLATION_BINDING_REQUIRED');
 if(!filesystem.lstatSync(cli).isFile())throw Error('NPM_CLI_FILE_REQUIRED');
 // Node canonicalizes links during resolution. Inspect the physical package
 // tree first, including unused main/exports/imports paths, so a link pointing
 // back inside npm cannot disappear behind the resolver's canonical result.
 function inspect(directory){for(const name of filesystem.readdirSync(directory)){
  const file=physical(path.join(directory,name),filesystem);
  if(filesystem.lstatSync(file).isDirectory())inspect(file);
 }}
 inspect(physical(path.resolve(cli,'../..'),filesystem));
 return cli;
}
const lifecycleGrants=new WeakSet();
function createNpmAdmission({cli,entry,executable=process.execPath,filesystem=fs,cached=file=>require.cache[file],authenticatedImport=()=>false,lifecycle}){
 cli=validateNpmCli(cli,{executable,filesystem});
 if(entry!==cli&&!(lifecycleGrants.has(lifecycle)&&lifecycle.entry===entry))throw Error('NPM_ENTRY_BINDING_REQUIRED');
 const root=physical(path.resolve(cli,'../..'),filesystem),admitted=new Set();
 function authorize(specifier,context,frame){
  const file=specifier.startsWith('file:')?fileURLToPath(specifier):specifier;
  const parent=frame?.parent;
  // A parentURL alone is forgeable with createRequire(). The actual CommonJS
  // parent object must be the module loaded by this chain, in Node's cache.
  const parentFile=context.parentURL?.startsWith('file:')?fileURLToPath(context.parentURL):undefined;
  const trusted=frame
    ? parent&&admitted.has(parent.filename)&&cached(parent.filename)===parent&&parentFile===parent.filename
    : authenticatedImport()&&admitted.has(parentFile);
  const main=frame?.isMain===true&&!parent&&!context.parentURL&&file===entry;
  const absolute=path.isAbsolute(file)?path.resolve(file):undefined;
  if(!trusted&&!main){if(absolute&&within(root,absolute)||parentFile&&within(root,parentFile))throw Error('NPM_UNTRUSTED_PARENT');return null;}
  if(absolute&&!within(root,absolute))throw Error('NPM_DEPENDENCY_ESCAPE');
  if(file.startsWith('.')&&parentFile&&!within(root,path.resolve(path.dirname(parentFile),file)))throw Error('NPM_DEPENDENCY_ESCAPE');
  return true;
 }
 return {root,trustedParent(parent){return !!parent&&admitted.has(parent.filename)&&cached(parent.filename)===parent;},
 guard(specifier,context,frame){if(!isBuiltin(specifier))authorize(specifier,context,frame);},
 resolve(specifier,context,next,frame){
  if(!authorize(specifier,context,frame))return null;
  const result=next(specifier,context);
  if(!result.url?.startsWith('file:'))throw Error('NPM_DEPENDENCY_FILE_REQUIRED');
  const target=fileURLToPath(result.url);
  if(!within(root,target))throw Error('NPM_DEPENDENCY_ESCAPE');
  physical(target,filesystem);
  if(!filesystem.lstatSync(target).isFile())throw Error('NPM_DEPENDENCY_FILE_REQUIRED');
  admitted.add(target);
  return result;
 }};
}
// The fixed prepared-root public anchor is independent of inherited strings.
// The private signing key is consumed in the authenticated main only. Children
// receive a signed, one-launch descriptor, never that key or main-entry binding.
const crypto=require('node:crypto');
const lifecycleAnchor=()=>path.resolve(__dirname,'../../../npm-lifecycle-authority.json');
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function systemExecutable(file){
 // Windows servicing hardlinks these OS binaries to WinSxS. This exception is
 // ONLY for these two fixed OS paths, never Node, npm, shims or dependencies.
 if(!['C:\\Windows\\System32\\cmd.exe','C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'].includes(file))throw Error('NPM_LIFECYCLE_SYSTEM_EXECUTABLE_REQUIRED');
 for(let p=file;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())throw Error('NPM_PHYSICAL_PATH_REQUIRED');if(p===path.dirname(p))break;}
 if(fs.realpathSync.native(file)!==file||!fs.lstatSync(file).isFile())throw Error('NPM_CANONICAL_PATH_REQUIRED');return file;
}
function lifecyclePackage(cwd,filesystem=fs){
 const file=physical(path.join(cwd,'package.json'),filesystem),pkg=JSON.parse(filesystem.readFileSync(file,'utf8'));
 if(crypto.createHash('sha256').update(JSON.stringify([pkg.scripts.test,pkg.scripts.pretest])).digest('hex')!=='389d87c07e47d9e30b1aba80af21a52cb77b10f187650c6d269b963cd4946571'
   ||pkg.scripts.pretest!=='npm run typecheck:next'||pkg.scripts['typecheck:next']!=='node tests/typecheck-next.cjs')throw Error('NPM_LIFECYCLE_PACKAGE_REQUIRED');
 return file;
}
function createLifecycleAuthority({scratch,owner,cli,cwd}){
 scratch=physical(scratch);owner=physical(owner);cwd=physical(cwd);cli=validateNpmCli(cli);
 if(path.resolve(__dirname,'../../..')!==scratch||cwd!==path.join(scratch,'copy/pi-orchestrator-extension')
   ||path.dirname(owner)!==path.join(scratch,'runs')||!/^ordinary-npm-/.test(path.basename(owner)))throw Error('NPM_LIFECYCLE_OWNER_REQUIRED');
 const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
 const authority={schemaVersion:1,owner,cli,cwd,executable:physical(process.execPath),runtime:physical(__filename),
   package:lifecyclePackage(cwd),shell:systemExecutable(path.resolve('C:/Windows/System32/cmd.exe')),
   publicKey:publicKey.export({type:'spki',format:'pem'})};
 const anchor=lifecycleAnchor();physical(path.dirname(anchor));
 fs.writeFileSync(anchor,JSON.stringify(authority),{flag:'wx',mode:0o600});
 fs.writeFileSync(path.join(owner,'lifecycle-authority.json'),JSON.stringify(authority),{flag:'wx',mode:0o600});
 return {privateKey:privateKey.export({type:'pkcs8',format:'pem'}),
   close(){physical(anchor);if(!exact(JSON.parse(fs.readFileSync(anchor)),authority))throw Error('NPM_LIFECYCLE_ANCHOR_CHANGED');fs.unlinkSync(anchor);}};
}
function readLifecycleAuthority(){
 const a=JSON.parse(fs.readFileSync(physical(lifecycleAnchor()),'utf8'));
 const scratch=physical(path.resolve(__dirname,'../../..'));
 if(a.schemaVersion!==1||a.runtime!==physical(__filename)||a.cwd!==path.join(scratch,'copy/pi-orchestrator-extension')
   ||path.dirname(physical(a.owner))!==path.join(scratch,'runs')||!/^ordinary-npm-/.test(path.basename(a.owner))
   ||a.executable!==physical(process.execPath)||a.cli!==validateNpmCli(a.cli)||a.package!==lifecyclePackage(a.cwd)
   ||a.shell!==systemExecutable(path.resolve('C:/Windows/System32/cmd.exe')))throw Error('NPM_LIFECYCLE_AUTHORITY_REQUIRED');
 return a;
}
// This read-only CIM query is not an ownership/cleanup claim. It runs inside
// the existing creation-bound npm job and returns naturally. It binds the
// signed shell launch to live kernel generations, including npm.cmd's FOR /F
// intermediary; a caller-supplied ppid or lifecycle string cannot do that.
function lifecycleProcesses(){
 const cp=require('node:child_process');
 const result=cp.spawnSync(systemExecutable(path.resolve('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe')),
  ['-NoProfile','-NonInteractive','-Command',"$r=@(Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object @{n='pid';e={[int]$_.ProcessId}},@{n='parentPid';e={[int]$_.ParentProcessId}},@{n='born';e={$_.CreationDate.ToUniversalTime().ToString('o')}},@{n='exe';e={$_.ExecutablePath}}); ConvertTo-Json -Compress -InputObject $r"],
  {encoding:'utf8',windowsHide:true});
 if(result.error||result.status!==0||result.signal!==null)throw Error('NPM_LIFECYCLE_LINEAGE_UNAVAILABLE');
 const rows=JSON.parse(result.stdout);if(!Array.isArray(rows))throw Error('NPM_LIFECYCLE_LINEAGE_UNAVAILABLE');return rows;
}
function validateLifecycleLaunch(a,command,args,options,{filesystem=fs}={}){
 if(typeof command!=='string'||command.toLowerCase()!==a.shell.toLowerCase()||!exact(args,['/d','/s','/c','npm run typecheck:next'])||options?.cwd!==a.cwd
   ||options.shell!==false||options.windowsVerbatimArguments!==true||options.env?.npm_lifecycle_event!=='pretest'
   ||options.env.npm_lifecycle_script!=='npm run typecheck:next'||options.env.npm_package_json!==a.package
   ||options.env.npm_execpath!==a.cli)throw Error('NPM_LIFECYCLE_LAUNCH_REQUIRED');
 if(lifecyclePackage(a.cwd,filesystem)!==a.package)throw Error('NPM_LIFECYCLE_PACKAGE_REQUIRED');
 // Use exactly the shim that the actual PATH search will select. A new npm
 // name, local .bin shim, prefix installation or copied package is not trusted.
 const env=options.env,lookup=name=>Object.keys(env).filter(k=>k.toLowerCase()===name.toLowerCase()).map(k=>env[k]);
 const paths=lookup('PATH'),exts=lookup('PATHEXT');if(paths.length!==1||exts.length!==1)throw Error('NPM_LIFECYCLE_PATH_REQUIRED');
 let found;
 // cmd.exe searches cwd and PATHEXT, not the POSIX extensionless npm file.
 outer:for(const directory of [a.cwd,...paths[0].split(path.delimiter)])for(const ext of exts[0].split(';')){
  const file=path.resolve(directory,'npm'+ext.toLowerCase());
  if(filesystem.existsSync(file)&&filesystem.lstatSync(file).isFile()){found=physical(file,filesystem);break outer;}
 }
 if(found!==path.join(path.dirname(a.executable),'npm.cmd'))throw Error('NPM_LIFECYCLE_SHIM_REQUIRED');
 return true;
}
function validateLifecycleTicket(a,envelope,{entry,args,cwd,env,pid,ppid,rows,filesystem=fs}){
 const text=JSON.stringify(envelope.payload);
 if(!crypto.verify(null,Buffer.from(text),a.publicKey,Buffer.from(envelope.signature,'base64')))throw Error('NPM_LIFECYCLE_SIGNATURE_REQUIRED');
 const p=envelope.payload,prefix=path.join(path.dirname(a.cli),'npm-prefix.js');
 if(p.owner!==a.owner||p.cli!==a.cli||p.cwd!==a.cwd||cwd!==a.cwd||p.runtime!==a.runtime
   ||env.npm_lifecycle_event!=='pretest'||env.npm_lifecycle_script!=='npm run typecheck:next'||env.npm_package_json!==a.package
   ||env.npm_execpath!==a.cli||!(entry===prefix&&exact(args,[])||entry===a.cli&&exact(args,['run','typecheck:next'])))throw Error('NPM_LIFECYCLE_ENTRY_REQUIRED');
 if(lifecyclePackage(cwd,filesystem)!==a.package)throw Error('NPM_LIFECYCLE_PACKAGE_REQUIRED');
 const own=rows.find(r=>r.pid===pid),issuer=rows.find(r=>r.pid===p.issuerPid),shell=rows.find(r=>r.pid===p.shellPid);
 const sameExe=(actual,expected)=>typeof actual==='string'&&actual.toLowerCase()===expected.toLowerCase();
 if(!own||own.parentPid!==ppid||!sameExe(own.exe,a.executable)||!issuer||issuer.born!==p.issuerBorn
   ||!sameExe(issuer.exe,a.executable)||!shell||shell.parentPid!==issuer.pid||!sameExe(shell.exe,a.shell)
   ||shell.born<issuer.born||own.born<shell.born)throw Error('NPM_LIFECYCLE_PARENT_REQUIRED');
 let parent=ppid,depth=0;
 while(parent!==shell.pid){
  const row=rows.find(r=>r.pid===parent);
  if(++depth>3||!row||!sameExe(row.exe,a.shell)||row.born<shell.born||row.born>own.born)throw Error('NPM_LIFECYCLE_PARENT_REQUIRED');
  parent=row.parentPid;
 }
 const grant={cli:a.cli,entry,prefix:entry===prefix};lifecycleGrants.add(grant);return grant;
}
function consumeLifecycleTicket(ticket){
 const a=readLifecycleAuthority();ticket=physical(ticket);
 if(path.dirname(path.dirname(ticket))!==a.owner||!/^lifecycle-[A-Za-z0-9]+$/.test(path.basename(path.dirname(ticket)))||path.basename(ticket)!=='launch.json')throw Error('NPM_LIFECYCLE_TICKET_REQUIRED');
 const grant=validateLifecycleTicket(a,JSON.parse(fs.readFileSync(ticket,'utf8')),{entry:process.argv[1],args:process.argv.slice(2),cwd:process.cwd(),env:process.env,pid:process.pid,ppid:process.ppid,rows:lifecycleProcesses()});
 const directory=path.dirname(ticket);
 if(!grant.prefix)physical(path.join(directory,'prefix.claim.json'));
 fs.writeFileSync(path.join(directory,grant.prefix?'prefix.claim.json':'cli.claim.json'),JSON.stringify({pid:process.pid,ppid:process.ppid}),{flag:'wx',mode:0o600});
 return grant;
}
function lifecycleSpawn(a,key,spawn,receiver,command,args,options){
 // Other lifecycle commands get no npm authority. In particular the original
 // full-test launch remains an ordinary frozen-resolution descendant.
 if(options?.env?.npm_lifecycle_event!=='pretest')return Reflect.apply(spawn,receiver,[command,args,options]);
 validateLifecycleLaunch(a,command,args,options);
 const issuer=lifecycleProcesses().find(row=>row.pid===process.pid);
 if(!issuer)throw Error('NPM_LIFECYCLE_PARENT_REQUIRED');
 const directory=fs.mkdtempSync(path.join(physical(a.owner),'lifecycle-'));
 const ticket=path.join(directory,'launch.json');
 const child=Reflect.apply(spawn,receiver,[command,args,{...options,env:{...options.env,ROUND10_NPM_LIFECYCLE_TICKET:ticket}}]);
 // Publish only after creation. A startup race fails closed; no waits/retries.
 if(Number.isSafeInteger(child.pid)){
  const payload={owner:a.owner,cli:a.cli,cwd:a.cwd,runtime:a.runtime,issuerPid:process.pid,issuerBorn:issuer.born,shellPid:child.pid};
  const pending=path.join(directory,'pending.json');
  fs.writeFileSync(pending,JSON.stringify({payload,signature:crypto.sign(null,Buffer.from(JSON.stringify(payload)),key).toString('base64')}),{flag:'wx',mode:0o600});
  fs.renameSync(pending,ticket);
 }
 return child;
}
const binding=process.env.ROUND10_NPM_CLI,key=process.env.ROUND10_NPM_LIFECYCLE_KEY,ticket=process.env.ROUND10_NPM_LIFECYCLE_TICKET;
for(const name of ['ROUND10_NPM_CLI','ROUND10_NPM_LIFECYCLE_KEY','ROUND10_NPM_LIFECYCLE_TICKET'])delete process.env[name];
const lifecycle=ticket?consumeLifecycleTicket(ticket):undefined;
if(binding&&lifecycle)throw Error('NPM_LIFECYCLE_BINDING_CONFLICT');
const mainEntry=lifecycle?.entry||binding;
const execution=new (require('node:async_hooks').AsyncLocalStorage)(),token={};
const npm=mainEntry?createNpmAdmission({cli:lifecycle?.cli||binding,entry:process.argv[1],lifecycle,authenticatedImport:()=>execution.getStore()===token}):undefined;
let authority;
if(key){
 if(!binding||!npm||!exact(process.argv.slice(2),['test'])&&!exact(process.argv.slice(2),['run','pretest']))throw Error('NPM_LIFECYCLE_MAIN_REQUIRED');
 authority=readLifecycleAuthority();
 if(authority.cli!==binding||process.cwd()!==authority.cwd||crypto.createPublicKey(key).export({type:'spki',format:'pem'})!==authority.publicKey)throw Error('NPM_LIFECYCLE_KEY_REQUIRED');
}
let frame;
if(npm){
 for(const name of ['_load']){
  const original=Module[name];
  Module[name]=function(request,parent,isMain,...rest){
   const invoke=()=>{
    const previous=frame;frame={parent,isMain};
    try{
     // Guard before Node's fast cache return as well as in the resolve hook.
     // A createRequire() synthetic parent must not borrow a warm npm cache.
     if(!resolving)npm.guard(request,{parentURL:parent?.filename?pathToFileURL(parent.filename).href:undefined},frame);
     const value=Reflect.apply(original,this,[request,parent,isMain,...rest]);
     // Only npm's already-authenticated promise-spawn module receives this
     // delegate. Unrelated built-in callers, even in the same async lineage,
     // keep the original spawn and cannot issue lifecycle descriptors.
     if(name==='_load'&&authority&&isBuiltin(request)&&['child_process','node:child_process'].includes(request)
       &&npm.trustedParent(parent)&&parent.filename===path.join(npm.root,'node_modules/@npmcli/promise-spawn/lib/index.js')){
      return {...value,spawn:function(command,args,options){return lifecycleSpawn(authority,key,value.spawn,this,command,args,options);}};
     }
     return value;
    }finally{frame=previous;}
   };
   // Async import() has no CommonJS parent object. It additionally needs the
   // private async lineage established at the actual bound main invocation.
   return name==='_load'&&isMain===true&&!parent&&request===mainEntry?execution.run(token,invoke):invoke();
  };
 }
}
let resolving=false;
function resolveNative(specifier){
 resolving=true;
 try{const file=nativeRequire.resolve(specifier);if(!within(modules,file))throw Error('TEST_EXTERNAL_DEPENDENCY_REFUSED');return physical(file);}
 finally{resolving=false;}
}
function resolveDependency(specifier,context,next){
 if(resolving)return next(specifier,context);
 if(isBuiltin(specifier))return next(specifier,context);
 const owner=ownershipRequest(specifier,context.parentURL);
 if(owner){owner.authenticateURL(context.parentURL);return {url:pathToFileURL(owner.file).href,shortCircuit:true};}
 if(npm){
  const result=npm.resolve(specifier,context,next,frame);if(result)return result;
 }
 let file=specifier.startsWith('file:')?fileURLToPath(specifier):specifier;
 const normalized=file.replaceAll('\\','/'),marker='/node_modules/';
 if(normalized.includes(marker)&&!normalized.startsWith(modules.replaceAll('\\','/')+'/')){
  let relative=normalized.slice(normalized.indexOf(marker)+marker.length);
  if(relative==='@earendil-works/pi-coding-agent/node_modules/jiti/lib/jiti.cjs')relative='jiti/lib/jiti.cjs';
  file=resolveNative(path.join(modules,relative));return {url:pathToFileURL(file).href,shortCircuit:true};
 }
 if(specifier.startsWith('#')){
  // Package-private imports resolve in the physical frozen parent's package,
  // not against frozen/package.json and never by an external fallback.
  const parent=context.parentURL?.startsWith('file:')?fileURLToPath(context.parentURL):undefined;
  if(!parent||!within(modules,parent))throw Error('TEST_PRIVATE_IMPORT_PARENT_REQUIRED');
  physical(parent);
  const result=next(specifier,context);
  if(isBuiltin(result.url))return result;
  const target=result.url?.startsWith('file:')?fileURLToPath(result.url):undefined;
  if(!target||!within(modules,target))throw Error('TEST_EXTERNAL_DEPENDENCY_REFUSED');
  physical(target);return result;
 }
 if(!specifier.startsWith('.')&&!specifier.startsWith('node:')&&!specifier.startsWith('file:')&&!path.isAbsolute(specifier)){
  // Missing frozen dependencies are refusals, never external lookup authority.
  try{return {url:pathToFileURL(resolveNative(specifier)).href,shortCircuit:true};}
  catch(error){
   if(error.code!=='ERR_PACKAGE_PATH_NOT_EXPORTED')throw error;
   // Import-only export maps need the real hook conditions, but resolution
   // remains anchored at frozen, never at the external requesting module.
   const result=next(specifier,{...context,parentURL:pathToFileURL(path.join(frozen,'package.json')).href});
   const target=result.url?.startsWith('file:')?fileURLToPath(result.url):undefined;
   if(!target||!within(modules,target))throw Error('TEST_EXTERNAL_DEPENDENCY_REFUSED');
   physical(target);return result;
  }
 }
 const result=next(specifier,context);
 // A relative request must not sneak into an external node_modules tree.
 if(result.url?.startsWith('file:')){
  const target=fileURLToPath(result.url).replaceAll('\\','/');
  if(target.includes(marker)&&!target.startsWith(modules.replaceAll('\\','/')+'/'))throw Error('TEST_EXTERNAL_DEPENDENCY_REFUSED');
 }
 return result;
}
// Node's require.resolve() bypasses registerHooks. Route it through the SAME
// policy rather than teaching typecheck a new path or using an external fallback.
// next() inside a registered hook still uses Node's untouched native resolver.
let hookDepth=0;
const originalFilename=Module._resolveFilename;
Module._resolveFilename=function(request,parent,isMain,...rest){
 if(resolving||hookDepth||isBuiltin(request))return Reflect.apply(originalFilename,this,[request,parent,isMain,...rest]);
 const previous=frame;frame={parent,isMain};
 try{
  const context={parentURL:parent?.filename?pathToFileURL(parent.filename).href:undefined};
  const result=resolveDependency(request,context,(specifier)=>{
   const target=Reflect.apply(originalFilename,this,[specifier,parent,isMain,...rest]);
   return {url:isBuiltin(target)?target:pathToFileURL(target).href};
  });
  return result.url.startsWith('file:')?fileURLToPath(result.url):result.url;
 }finally{frame=previous;}
};
// Jiti resolves TypeScript with its own filesystem resolver, before Node's
// hooks. Bind its *resolved parent cache*, not a global relative-name alias or
// replacement source. Both Node and Jiti receive the very same unchanged API.
// Nothing inherited from the environment supplies ownership authority.
function createPreparedOwnershipBinding({runtime,config,filesystem=fs,accounting}){
 const read=file=>filesystem.readFileSync(physical(file,filesystem));
 const json=file=>JSON.parse(read(file));
 const scratch=physical(path.resolve(runtime,'../../../..'),filesystem);
 const root=path.join(scratch,'copy/pi-orchestrator-extension');
 if(runtime!==path.join(root,'tools/round9-runtime.cjs')||path.dirname(scratch)!==config.parent)throw Error('OWNERSHIP_PREPARED_RUNTIME_REQUIRED');
 const prepared=json(path.join(scratch,'prepared.json'));
 const candidate=physical(prepared.candidate,filesystem);
 if(prepared.copy!==path.join(scratch,'copy'))throw Error('OWNERSHIP_PREPARED_COPY_REQUIRED');
 for(const protectedRoot of [candidate,config.frozen,config.inputs]){
  physical(protectedRoot,filesystem);
  if(within(protectedRoot,scratch)||within(scratch,protectedRoot))throw Error('OWNERSHIP_ROOT_OVERLAP');
 }
 const baseline=json(path.join(config.inputs,'source-baseline.json'));
 const actualBaseline=json(path.join(config.inputs,'actual-workspace-baseline.json'));
 const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 function authenticate(file){
  file=physical(path.resolve(file),filesystem);
  if(!within(path.join(scratch,'copy'),file))throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');
  const relative=path.relative(path.join(scratch,'copy'),file).replaceAll('\\','/');
  // Preparation already has this one explicit read-only frozen fallback.
  const shared=relative==='agent/extensions/lib/pi-child-launch.ts'&&!filesystem.existsSync(path.join(candidate,relative));
  if(!shared&&!Object.hasOwn(baseline,relative)||!read(file).equals(read(path.join(shared?config.frozen:candidate,relative))))throw Error('OWNERSHIP_SOURCE_DRIFT');
  return file;
 }
 authenticate(runtime);
 const fixture=path.join(root,'tests/fixtures/round10-ordinary-accounting.cjs');
 authenticate(fixture);
 if(digest(read(fixture))!==baseline['pi-orchestrator-extension/tests/fixtures/round10-ordinary-accounting.cjs'])throw Error('OWNERSHIP_ACCOUNTING_SOURCE_REQUIRED');
 accounting??=require(fixture);
 // The authority is the fixed ACTUAL root in the source-matched accountant,
 // never a copied API, caller-supplied path, JITI_ALIAS or native telemetry.
 const actual=physical(path.resolve(accounting.ACTUAL),filesystem);
 if(actual!==path.resolve('C:/Users/you/pi-orch-round10/pi-orchestrator-extension'))throw Error('OWNERSHIP_ACTUAL_ROOT_REQUIRED');
 if(within(actual,scratch)||within(scratch,actual))throw Error('OWNERSHIP_ROOT_OVERLAP');
 function validate(){
  const current=json(path.join(scratch,'prepared.json'));
  if(current.candidate!==candidate||current.copy!==prepared.copy)throw Error('OWNERSHIP_PREPARED_COPY_REQUIRED');
  authenticate(runtime);authenticate(fixture);
  if(digest(read(fixture))!==baseline['pi-orchestrator-extension/tests/fixtures/round10-ordinary-accounting.cjs'])throw Error('OWNERSHIP_ACCOUNTING_SOURCE_REQUIRED');
  for(const name of ['worker-ownership.ts','process-generation.ts','process-inventory.cjs']){
   const relative='pi-orchestrator-extension/src/'+name;
   const bytes=read(path.join(root,'src',name));
   if(digest(bytes)!==baseline[relative]||digest(bytes)!==actualBaseline[relative]
     ||!bytes.equals(read(path.join(candidate,relative)))||!bytes.equals(read(path.join(actual,'src',name))))throw Error('OWNERSHIP_SOURCE_DRIFT');
  }
 }
 validate();
 const file=path.join(root,'src/worker-ownership.ts');let api;
 return {file,actual,fixture,authenticate,authenticateURL(url){
  if(!url?.startsWith('file:'))throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');authenticate(fileURLToPath(url));
 },get(){
  validate(); // Also refuse drift after a warm cache, before native acquisition.
  api??=accounting.loadProduction();
  if(typeof api.spawnOwnedWorker!=='function'||typeof api.activateOwnedWorker!=='function')throw Error('OWNERSHIP_API_REQUIRED');
  return api;
 },cache(parentCache){
  const cache=Object.assign(Object.create(null),parentCache);
  for(const key of new Set([file,file.replaceAll('\\','/')]))Object.defineProperty(cache,key,{enumerable:true,get(){return {exports:thisBinding.get()};}});
  const thisBinding=this;return cache;
 }};
}
// Only this installed SDK creator is outside the prepared source tree. Bind
// its executing V8 script bytes as well as its physical path: stack filenames,
// createRequire parents and import.meta-looking strings alone are forgeable.
const sdkJitiPins={
 '@earendil-works/pi-coding-agent/dist/core/extensions/loader.js':'81106b07522aaf9197858c4679fecd7fbd23c346376d6e1f2cc3dd5294d543f4',
 '@earendil-works/pi-coding-agent/dist/core/extensions/jiti-loader.js':'6b788f3d3f567f7f76f68c21c9327147572402452470fc22a8d89542ecaf57b0',
 'jiti/lib/jiti.cjs':'a80e7f04d21d4ef5c540287e41d6ab36dbff73132620e1894cd83425bb1e62a7',
 'jiti/dist/jiti.cjs':'a0b3b8d5e06a0519c66b62179e29200533057920f6f11370546e979dacd24c49'
};
function createSdkJitiAdmission({root=modules,filesystem=fs,cached=file=>require.cache[file]}={}){
 const entries=Object.entries(sdkJitiPins).map(([name,hash])=>({file:path.join(root,name),hash})),loaded=new Set();
 const [creator,,bridge]=entries;
 const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 function validate(entry){
  const bytes=filesystem.readFileSync(physical(entry.file,filesystem));
  if(digest(bytes)!==entry.hash)throw Error('OWNERSHIP_SDK_SOURCE_DRIFT');
  return bytes.toString('utf8');
 }
 return {creator:creator.file,observe(url){
  if(!url.startsWith('file:'))return;
  const entry=entries.find(e=>e.file===fileURLToPath(url));
  if(entry){validate(entry);loaded.add(entry.file);}
 },authenticate(source,sites,parent){
  if(source!==creator.file)throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');
  for(const entry of entries){validate(entry);if(!loaded.has(entry.file))throw Error('OWNERSHIP_SDK_LOAD_REQUIRED');}
  if(!parent||parent.filename!==bridge.file||cached(bridge.file)!==parent)throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');
  // The bridge and its immediate caller must both be the supported executing
  // scripts, not eval/sourceURL, vm.Script filename spoofing, or copied code.
  for(const [site,entry]of [[sites[0],bridge],[sites[1],creator]]){
   const name=site?.file?.startsWith('file:')?fileURLToPath(site.file):site?.file;
   const text=validate(entry);
   if(!site||site.eval||name!==entry.file||![entry.hash,digest(Module.wrap(text))].includes(site.hash))throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');
  }
 }};
}
const sdkJiti=createSdkJitiAdmission();
// Capture structured CallSites ourselves; never consume caller-formatted stack
// text. getScriptHash binds the executing source, including vm filename spoofs.
const StackError=Error,captureStack=Error.captureStackTrace;
function structuredSites(skip){
 const descriptor=Object.getOwnPropertyDescriptor(StackError,'prepareStackTrace'),limit=StackError.stackTraceLimit;
 try{
  StackError.stackTraceLimit=8;Object.defineProperty(StackError,'prepareStackTrace',{configurable:true,writable:true,value:(_,sites)=>sites});
  const holder={};captureStack(holder,skip);return holder.stack;
 }finally{
  if(descriptor)Object.defineProperty(StackError,'prepareStackTrace',descriptor);else delete StackError.prepareStackTrace;
  StackError.stackTraceLimit=limit;
 }
}
// Save V8's readers before loading any callers. A caller's stack formatter or
// monkeypatched CallSite prototype cannot manufacture executing-source hashes.
const sitePrototype=Object.getPrototypeOf(structuredSites(structuredSites)[0]);
const siteReaders=['getFileName','getScriptHash','isEval'].map(name=>sitePrototype[name]);
function jitiCreatorSites(){
 return structuredSites(jitiCreatorSites).slice(1,3).map(site=>{
  const [file,hash,evaluated]=siteReaders.map(read=>Reflect.apply(read,site,[]));
  return {file,hash,eval:evaluated};
 });
}
let preparedOwnership;
function ownershipBinding(){return preparedOwnership??=createPreparedOwnershipBinding({runtime:__filename,config:require('./qualification-roots.cjs')});}
function ownershipRequest(specifier,parentURL){
 const value=specifier.startsWith('file:')?fileURLToPath(specifier):specifier;
 if(!/(?:^|[/\\])worker-ownership(?:\.ts)?$/.test(value))return null;
 const binding=ownershipBinding();
 const parent=parentURL?.startsWith('file:')?fileURLToPath(parentURL):undefined;
 const target=path.isAbsolute(value)?path.resolve(value):parent?path.resolve(path.dirname(parent),value):undefined;
 if(target!==binding.file&&target!==binding.file.slice(0,-3))throw Error('OWNERSHIP_BINDING_TARGET_REQUIRED');
 return binding;
}
const ordinaryLoad=Module._load;
Module._load=function(request,parent,isMain,...rest){
 if(!isBuiltin(request)){
  const url=parent?.filename?pathToFileURL(parent.filename).href:undefined;
  const binding=ownershipRequest(request,url);
  if(binding){
   if(!parent||require.cache[parent.filename]!==parent)throw Error('OWNERSHIP_UNTRUSTED_IMPORTER');
   binding.authenticateURL(url);return binding.get();
  }
 }
 const value=Reflect.apply(ordinaryLoad,this,[request,parent,isMain,...rest]);
 // Only the physical frozen Jiti implementation gets the cache delegate.
 // Each descendant evaluation calls createRequire before executing its bytes;
 // authenticate that source too. No transpiler or dependency is replaced.
 if(/(?:^|[/\\])jiti\.cjs$/.test(request)&&typeof value==='function'
   &&Module._resolveFilename(request,parent,isMain)===path.join(modules,'jiti/dist/jiti.cjs')){
  return function(id,options,context){
   const binding=ownershipBinding();
   const source=typeof id==='string'&&id.startsWith('file:')?fileURLToPath(id):id;
   if(source===sdkJiti.creator)sdkJiti.authenticate(source,jitiCreatorSites(),parent);
   else binding.authenticate(source);
   // Do not let a caller's resolver/virtual-module options bypass the bound
   // resolved cache. The ordinary frozen package aliases remain untouched.
   for(const entries of [options?.alias,options?.virtualModules])for(const [key,target]of Object.entries(entries||{})){
    if(/worker-ownership|process-generation/.test(key)||typeof target==='string'&&/worker-ownership|process-generation/.test(target))throw Error('OWNERSHIP_BINDING_OVERRIDE_REFUSED');
   }
   const accountant=path.resolve(source)===binding.fixture;
   const create=context.createRequire;
   const actualSources=['worker-ownership.ts','process-generation.ts','process-inventory.cjs'].map(name=>path.join(binding.actual,'src',name));
   return Reflect.apply(value,this,[id,options,{...context,parentCache:binding.cache(context.parentCache),createRequire(file){
    const normalized=path.resolve(file);
    if(within(modules,normalized))physical(normalized);
    else if(!(accountant&&actualSources.includes(normalized)))binding.authenticate(normalized);
    return create(file);
   }}]);
  };
 }
 return value;
};
registerHooks({resolve(specifier,context,next){
 hookDepth++;try{return resolveDependency(specifier,context,next);}finally{hookDepth--;}
},load(url,context,next){
 // Node import() does not use Module._load. Keep its exports on the same API,
 // with explicit names for CJS named-export discovery; never execute copied TS.
 if(preparedOwnership&&url===pathToFileURL(preparedOwnership.file).href){
  return {format:'commonjs',source:'const api=require('+JSON.stringify(__filename)+').preparedOwnershipAPI();exports.spawnOwnedWorker=api.spawnOwnedWorker;exports.activateOwnedWorker=api.activateOwnedWorker;',shortCircuit:true};
 }
 sdkJiti.observe(url);
 return next(url,context);
}});
module.exports={createSdkJitiAdmission,frozen,modules,validateNpmCli,createNpmAdmission,createLifecycleAuthority,validateLifecycleLaunch,validateLifecycleTicket,createPreparedOwnershipBinding,preparedOwnershipAPI:()=>ownershipBinding().get()};
