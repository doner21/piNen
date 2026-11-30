'use strict';
async function main(){
// Run with node --experimental-vm-modules (actual ESM producer seam).
// Default: in-memory filesystem, no source/helper copies/builds/children.
// Optional --real-git: new external non-native Git clean-path fixture only.
const assert=require('node:assert/strict'),path=require('node:path'),{createHash}=require('node:crypto');
const implementation=process.argv[2]||'../../agent/skills/headless-orchestration/scripts/freeze-inputs.cjs';
const {readPinnedCheckoutFile,readPinnedCheckoutFiles,readPinnedCheckoutFilesAsync,readPinnedObserver}=require(implementation);
const root=path.resolve('fixture-root'),pin='a'.repeat(40),relative='pi-orchestrator-extension/native/windows-job-observer.cs';
const literal=Buffer.from('line1\r\nline2\r\n'),normalized=Buffer.from('line1\nline2\n');
const digest=b=>createHash('sha256').update(b).digest('hex');
const blob=b=>createHash('sha1').update(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])).digest('hex');
const helper='pi-orchestrator-extension/native/.build/windows-job-observer-'+digest(literal)+'.exe';
const files=new Map([[path.join(root,relative),literal],[path.join(root,helper),Buffer.from('opaque-prebuilt-fixture')]]);
let linked=false,dirty=false,calls=0;
const filesystem={lstatSync(file){if(file.endsWith('.exe')&&!files.has(file))throw Error('ENOENT');return {isSymbolicLink:()=>linked&&file===root,isFile:()=>files.has(file),nlink:1};},realpathSync:{native:file=>file},readFileSync(file){assert(files.has(file));return files.get(file);}};
function runGit(_root,args,input){calls++;if(args[0]==='ls-tree')return '100644 blob '+blob(normalized)+'\t'+relative+'\0';assert.equal(args[0],'hash-object');assert.equal(args[1],'--path='+relative);assert.deepEqual(input,literal,'Git clean-filter validation receives literal checkout bytes');return dirty?'b'.repeat(40):blob(Buffer.from(input.toString().replaceAll('\r\n','\n')));}
const options={filesystem,runGit};
const source=readPinnedCheckoutFile(root,pin,relative,options);
assert.deepEqual(source.bytes,literal);assert.notEqual(source.sha256,digest(normalized));assert.equal(source.gitBlob,blob(normalized));
const binding=readPinnedObserver(root,pin,options);assert.deepEqual(binding.source.bytes,literal);assert.equal(binding.helper.relative,helper);assert.equal(binding.helper.sha256,digest(files.get(path.join(root,helper))));
dirty=true;assert.throws(()=>readPinnedCheckoutFile(root,pin,relative,options),/DRIFT/);dirty=false;
linked=true;assert.throws(()=>readPinnedCheckoutFile(root,pin,relative,options),/PHYSICAL/);linked=false;
for(const name of ['../escape','/absolute','a/../escape','a\\escape','a//escape'])assert.throws(()=>readPinnedCheckoutFile(root,pin,name,options),/SCOPE/);
files.delete(path.join(root,helper));assert.throws(()=>readPinnedObserver(root,pin,options),/ENOENT/);
assert(calls>0);console.log('PASS literal CRLF checkout bytes + filtered pinned Git blob + matching prebuilt binding; drift/link/escape/missing helper refused; no processes or native writes');

// Operation-count contract: baseline's ordinary files.map(singleFile) requires
// N tree queries. Candidate must obtain its OWN single tree, never supplied blobs.
const names=['first [x] ü.cjs','nested/second.cjs','line\nname.cjs'];
const literals=new Map(names.map((n,i)=>[path.join(root,n),Buffer.from('value'+i+'\r\n')]));
const cleanBytes=b=>Buffer.from(b.toString().replaceAll('\r\n','\n'));
const blobs=new Map(names.map(n=>[n,blob(cleanBytes(literals.get(path.join(root,n))))]));
let metadata=names.map(n=>'100644 blob '+blobs.get(n)+'\t'+n+'\0').join('');
let trees=0,cleans=0,hard=false,symlink=false,canonical=true,mutate=false,drift=false;
const memory={lstatSync(file){if(file.startsWith(root+path.sep)&&!literals.has(file)&&!names.some(n=>path.join(root,n).startsWith(file+path.sep)))throw Error('ENOENT');return {isSymbolicLink:()=>symlink&&file===root,isFile:()=>literals.has(file),nlink:hard?2:1};},realpathSync:{native:file=>canonical?file:file+'-other'},readFileSync(file){if(!literals.has(file))throw Error('ENOENT');return literals.get(file);}};
function treeGit(r,args,input){
 assert.equal(r,root);assert.equal(args.includes(pin),args[0]==='ls-tree');
 if(args[0]==='ls-tree'){trees++;return args.includes('--')?metadata.split('\0').filter(row=>row.endsWith('\t'+args.at(-1))).join('\0')+'\0':metadata;}
 cleans++;assert.equal(args[0],'hash-object');assert.equal(args[2],'--stdin');
 const name=args[1].slice('--path='.length),before=literals.get(path.join(root,name));assert.deepEqual(input,before);
 if(mutate)literals.set(path.join(root,name),Buffer.from('changed checkout AFTER capture'));
 return drift?'f'.repeat(40):blob(cleanBytes(input));
}
const bulkOptions={filesystem:memory,runGit:treeGit};
// Use the old real algorithm for RED when the baseline has no batch API.
const batch=(selection=names,options=bulkOptions)=>readPinnedCheckoutFiles?readPinnedCheckoutFiles(root,pin,selection,options):selection.map(n=>readPinnedCheckoutFile(root,pin,n,options));
const individual=names.map(n=>readPinnedCheckoutFile(root,pin,n,bulkOptions));
assert.equal(trees,names.length);assert.equal(cleans,names.length);
trees=cleans=0;const grouped=batch();assert.deepEqual(grouped,individual);
console.log(JSON.stringify({contract:'exact redundant tree operations',treeQueries:trees,cleanChecks:cleans,files:names.length}));
assert.equal(trees,1,'one pinned-tree query for all selected files (baseline RED)');
assert.equal(cleans,names.length,'per-path captured-byte Git clean validation is NOT batched away');
assert.deepEqual(batch(n=>names.includes(n)),individual,'predicate selection equals exact membership selection');
assert.throws(()=>batch([names[0],names[0]]),/DUPLICATE/);
assert.throws(()=>batch(['missing.cjs']),/BLOB_REQUIRED/);
assert.throws(()=>batch(['../escape']),/SCOPE/);
assert.throws(()=>readPinnedCheckoutFiles(root,'HEAD',names,bulkOptions),/SCOPE/);
assert.throws(()=>readPinnedCheckoutFiles(root,pin,{blobs},bulkOptions),/SCOPE/,'caller metadata is not authority');
const savedMetadata=metadata;
metadata+=metadata.split('\0')[0]+'\0';assert.throws(()=>batch(),/DUPLICATE/);metadata=savedMetadata;
for(const prefix of ['120000 blob ','160000 commit ','040000 tree ']){metadata=savedMetadata.replace('100644 blob ',prefix);assert.throws(()=>batch(),/BLOB_REQUIRED/);}metadata=savedMetadata;
metadata=savedMetadata.replace('100644','100755');assert.deepEqual(batch(),individual,'both tracked regular modes admitted');metadata=savedMetadata;
for(const name of ['a\\escape','a//escape','/absolute','a/./escape','a/../escape','a\0escape'])assert.throws(()=>batch([name]),/SCOPE/);
drift=true;assert.throws(()=>batch(),/DRIFT/);drift=false;
hard=true;assert.throws(()=>batch(),/PHYSICAL/);hard=false;
symlink=true;assert.throws(()=>batch(),/PHYSICAL/);symlink=false;
canonical=false;assert.throws(()=>batch(),/CANONICAL/);canonical=true;
const removed=literals.get(path.join(root,names[0]));literals.delete(path.join(root,names[0]));assert.throws(()=>batch(),/ENOENT/);literals.set(path.join(root,names[0]),removed);
mutate=true;const captured=batch();assert.deepEqual(captured,individual,'capture survives path mutation during Git clean validation');mutate=false;
for(const item of individual)literals.set(path.join(root,item.relative),item.bytes);
metadata=savedMetadata.replace(blobs.get(names[0]),'e'.repeat(40));assert.throws(()=>batch(),/DRIFT/,'a fresh call cannot reuse metadata authority');metadata=savedMetadata;
console.log('PASS batch output equivalence; exact N clean checks + one tree; captured bytes; CRLF/path/drift/missing/duplicate/mode/link/revision/scope/canonical refusals; unchanged single-file and prebuilt fixture');

// Optional real Git clean-path fixture; no commits, observers, native IO, models
// or old checkout. The caller supplies a NEW physical external scratch parent.
if(process.argv[3]==='--real-git'){
 const fs=require('node:fs');const {gitFiles,nulRecords}=require(implementation);
 const parent=path.resolve(process.argv[4]||process.env.OWNER929_CHECK_ROOT);
 function physical(p){for(let a=p;;a=path.dirname(a)){const s=fs.lstatSync(a);if(s.isSymbolicLink()||s.isFile()&&s.nlink!==1)throw Error('PHYSICAL');if(path.dirname(a)===a)break;}assert.equal(fs.realpathSync.native(p),p);return p;}
 physical(parent);const checkout=path.join(parent,'clean-path-fixture');fs.mkdirSync(checkout);physical(checkout);
 const text=(args,input)=>fs.readFileSync(gitFiles(checkout,args,input).stdout,'utf8').trim();
 text(['init','--quiet']);
 fs.writeFileSync(path.join(checkout,'.gitattributes'),'*.cjs text eol=crlf\n*.bin -text\n');
 const selected=['literal [x] ü.cjs','literal.bin'];const literalBytes=Buffer.from('one\r\ntwo\r\n');
 for(const name of selected)fs.writeFileSync(path.join(checkout,name),literalBytes);
 const ids=selected.map(name=>text(['hash-object','-w','--path='+name,'--stdin'],literalBytes));
 assert.notEqual(ids[0],ids[1],'Git path attributes, NOT guessed universal CRLF normalization');
 assert.throws(()=>readPinnedCheckoutFiles(checkout,'f'.repeat(40),selected),/PINNED_SOURCE_GIT_FAILED/,'unknown pinned revision refuses');
 const tree=text(['mktree','-z'],Buffer.from(selected.map((name,i)=>'100644 blob '+ids[i]+'\t'+name+'\0').join('')));
 const singles=selected.map(name=>readPinnedCheckoutFile(checkout,tree,name));
 const actual=readPinnedCheckoutFiles(checkout,tree,selected);
 assert.deepEqual(actual,singles);assert(actual.every(item=>item.bytes.equals(literalBytes)));
 assert.deepEqual(await readPinnedCheckoutFilesAsync(checkout,tree,selected),singles,'real asynchronous direct Git clean transport equals synchronous exact semantics');
 assert.deepEqual([...nulRecords(gitFiles(checkout,['ls-tree','-r','--name-only','-z',tree]).stdout)],selected);
 fs.writeFileSync(path.join(checkout,selected[0]),'dirty');assert.throws(()=>readPinnedCheckoutFiles(checkout,tree,selected),/DRIFT/);
 fs.writeFileSync(path.join(checkout,selected[0]),literalBytes);
 assert.throws(()=>readPinnedCheckoutFiles(checkout,tree,['missing.cjs']),/BLOB_REQUIRED/);
 const link=path.join(checkout,'hardlink.cjs');fs.linkSync(path.join(checkout,selected[0]),link);assert.throws(()=>readPinnedCheckoutFiles(checkout,tree,[selected[0]]),/PHYSICAL/);
 console.log('PASS real Git tree objects + per-path --path/--stdin: CRLF attributes vs binary literal, single/batch equivalence, drift/missing/hardlink refusals; no commits or native IO');
}
// Finite deferred completions: no timer, polling, process or cached authority.
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
if(process.argv[3]!=='--await-seam-only'){
assert.equal(typeof readPinnedCheckoutFilesAsync,'function','baseline RED: ordinary batch needs an awaited bounded scheduling API');
const asyncOptions={...bulkOptions,runClean:treeGit};
const asyncBatch=(selection=names)=>readPinnedCheckoutFilesAsync(root,pin,selection,asyncOptions);
assert.deepEqual(await asyncBatch(),individual);
assert.deepEqual(await asyncBatch(n=>names.includes(n)),individual);
await assert.rejects(asyncBatch([names[0],names[0]]),/DUPLICATE/);
await assert.rejects(asyncBatch(['missing.cjs']),/BLOB_REQUIRED/);
await assert.rejects(readPinnedCheckoutFilesAsync(root,'HEAD',names,asyncOptions),/SCOPE/);
await assert.rejects(asyncBatch({blobs}),/SCOPE/);
metadata+=metadata.split('\0')[0]+'\0';await assert.rejects(asyncBatch(),/DUPLICATE/);metadata=savedMetadata;
for(const prefix of ['120000 blob ','160000 commit ','040000 tree ']){metadata=savedMetadata.replace('100644 blob ',prefix);await assert.rejects(asyncBatch(),/BLOB_REQUIRED/);}metadata=savedMetadata;
metadata=savedMetadata.replace('100644','100755');assert.deepEqual(await asyncBatch(),individual);metadata=savedMetadata;
for(const n of ['../escape','/absolute','a\\escape','a//escape','a/./escape','a/../escape','a\0escape'])await assert.rejects(asyncBatch([n]),/SCOPE/);
drift=true;await assert.rejects(asyncBatch(),/DRIFT/);drift=false;
hard=true;await assert.rejects(asyncBatch(),/PHYSICAL/);hard=false;
symlink=true;await assert.rejects(asyncBatch(),/PHYSICAL/);symlink=false;
canonical=false;await assert.rejects(asyncBatch(),/CANONICAL/);canonical=true;
literals.delete(path.join(root,names[0]));await assert.rejects(asyncBatch(),/ENOENT/);literals.set(path.join(root,names[0]),removed);
mutate=true;assert.deepEqual(await asyncBatch(),individual);mutate=false;for(const item of individual)literals.set(path.join(root,item.relative),item.bytes);
metadata=savedMetadata.replace(blobs.get(names[0]),'e'.repeat(40));await assert.rejects(asyncBatch(),/DRIFT/);metadata=savedMetadata;
const many=Array.from({length:11},(_,i)=>'src/file '+i+' ü.cjs');
const manyBytes=new Map(many.map((n,i)=>[path.join(root,n),Buffer.from('literal'+i+'\r\n')]));
const expected=many.map(n=>({relative:n,bytes:manyBytes.get(path.join(root,n))}));
const manyFs={...memory,lstatSync:file=>({isSymbolicLink:()=>false,isFile:()=>manyBytes.has(file),nlink:1}),readFileSync:file=>{assert(manyBytes.has(file));return manyBytes.get(file);}};
const manyTree=many.map(n=>'100644 blob '+blob(cleanBytes(manyBytes.get(path.join(root,n))))+'\t'+n+'\0').join('');
let outstanding=0,maximum=0,started=[],gates=[],wake=deferred(),treeCount=0;
function cleanDeferred(r,args,input){
 assert.equal(r,root);assert.deepEqual(args,['hash-object','--path='+many[started.length],'--stdin']);
 const i=started.length;assert.deepEqual(input,expected[i].bytes);started.push(i);
 // Mutation after capture cannot change returned literal bytes or their SHA.
 manyBytes.set(path.join(root,many[i]),Buffer.from('mutated AFTER capture'));
 outstanding++;maximum=Math.max(maximum,outstanding);const gate=deferred();gates[i]=gate;wake.resolve();
 return gate.promise.finally(()=>{outstanding--;});
}
const manyOptions={filesystem:manyFs,runGit:(_r,args)=>{assert.deepEqual(args,['ls-tree','-r','-z',pin]);treeCount++;return manyTree;},runClean:cleanDeferred};
let settled=false;const pending=readPinnedCheckoutFilesAsync(root,pin,many,manyOptions).then(value=>{settled=true;return value;});
assert.equal(outstanding,4,'fixed cap of four, not serial or unbounded');
for(let i=3;i<many.length;i++){
 wake=deferred();gates[i].resolve(blob(cleanBytes(expected[i].bytes)));
 if(i+1<many.length){await wake.promise;assert.equal(outstanding,4);assert.equal(settled,false);}
}
for(const i of [2,1,0])gates[i].resolve(blob(cleanBytes(expected[i].bytes)));
const concurrent=await pending;
assert.equal(maximum,4);assert.equal(outstanding,0);assert.equal(treeCount,1);assert.equal(started.length,many.length);
assert.deepEqual(concurrent,expected.map(item=>({...item,gitBlob:blob(cleanBytes(item.bytes)),sha256:digest(item.bytes)})),'tree order survives reverse/interleaved completion order');
// Refusal is delayed until EVERY started operation settles; stop further admission.
for(let i=0;i<many.length;i++)manyBytes.set(path.join(root,many[i]),expected[i].bytes);
started=[];gates=[];outstanding=maximum=0;let refused=false;const observed=deferred();
const failing=readPinnedCheckoutFilesAsync(root,pin,many,manyOptions).then(()=>assert.fail('failure required'),error=>{refused=true;observed.resolve(error);});
gates[1].reject(Error('SECOND_ERROR'));await Promise.resolve();await Promise.resolve();
assert.equal(refused,false);assert.equal(started.length,4);assert.equal(outstanding,3);
gates[0].resolve('f'.repeat(40));gates[2].resolve(blob(cleanBytes(expected[2].bytes)));
await Promise.resolve();await Promise.resolve();assert.equal(refused,false);
gates[3].resolve(blob(cleanBytes(expected[3].bytes)));await failing;
assert.match((await observed.promise).message,/DRIFT/,'deterministic earliest tree-index error, not completion-order error');assert.equal(outstanding,0);assert.equal(started.length,4);
// A synchronous capture/setup failure also joins operations already admitted.
for(let i=0;i<many.length;i++)manyBytes.set(path.join(root,many[i]),expected[i].bytes);
started=[];gates=[];outstanding=maximum=0;let setupSettled=false;
const setupFailure=readPinnedCheckoutFilesAsync(root,pin,many,{...manyOptions,filesystem:{...manyFs,readFileSync:file=>{if(file===path.join(root,many[2]))throw Error('CAPTURE_FAILED');return manyFs.readFileSync(file);}}}).catch(error=>{setupSettled=true;return error;});
assert.equal(started.length,2);assert.equal(outstanding,2);assert.equal(setupSettled,false);
gates[1].resolve(blob(cleanBytes(expected[1].bytes)));await Promise.resolve();await Promise.resolve();assert.equal(setupSettled,false);
gates[0].resolve(blob(cleanBytes(expected[0].bytes)));assert.match((await setupFailure).message,/CAPTURE_FAILED/);assert.equal(outstanding,0);
console.log('PASS finite deferred batch: four outstanding, fixed cap, all 11 exact paths/captured literals, deterministic output/error, no publication before all started settle');

const {EventEmitter}=require('node:events');
const implementationPath=require.resolve(implementation);
const fsForSource=require('node:fs'),vm=require('node:vm');
// Execute the actual transport with synthetic file/process boundaries. Error
// alone must not close fds or refuse; only natural close releases every handle.
const transportSource=fsForSource.readFileSync(implementationPath,'utf8');
const transportFiles=new Map(),fds=new Map();let fd=10,lastChild,spawnCount=0;
const temp=path.resolve('external-fixture-temp'),scratch=path.join(temp,'coordinator-git-fixture');
const transportFs={lstatSync:()=>({isSymbolicLink:()=>false,isFile:()=>false,nlink:1}),realpathSync:{native:p=>p},mkdtempSync:()=>scratch,chmodSync(){},
 openSync(p,flags){if(flags==='wx'){assert(!transportFiles.has(p));transportFiles.set(p,Buffer.alloc(0));}assert(transportFiles.has(p));fds.set(++fd,p);return fd;},
 closeSync(n){assert(fds.delete(n));},writeFileSync(p,b){if(typeof p==='number'){assert(fds.has(p));p=fds.get(p);}transportFiles.set(p,Buffer.from(b));},statSync:p=>({size:transportFiles.get(p).length})};
const transportModule={exports:{}};
vm.runInNewContext(transportSource,{module:transportModule,exports:transportModule.exports,Buffer,process:{platform:'win32',env:{SystemRoot:'C:\\Windows',LOCALAPPDATA:'C:\\Users\\synthetic\\AppData\\Local',ProgramFiles:'C:\\Program Files',PI_TEST_LINEAGE:'denied',NODE_OPTIONS:'denied',API_KEY:'denied'}},require:n=>n==='node:fs'?transportFs:n==='node:os'?{tmpdir:()=>temp}:n==='node:child_process'?{spawn(exe,args,options){spawnCount++;assert.equal(exe,'git');assert.equal(options.windowsHide,true);assert.equal(options.env.HOME,scratch);assert.equal(options.env.PI_TEST_LINEAGE,undefined);assert.equal(options.env.NODE_OPTIONS,undefined);assert.equal(options.env.API_KEY,undefined);assert.equal(options.env.GIT_CONFIG_NOSYSTEM,undefined);assert(path.isAbsolute(options.env.PSModuleAnalysisCachePath));assert.equal(fds.size,5);assert(transportFiles.has(path.join(scratch,'result.json')));assert(transportFiles.has(path.join(scratch,'spawn-error.json')));lastChild=new EventEmitter();lastChild.pid=123;return lastChild;}}:require(n)});
let transportSettled=false;const transport=transportModule.exports.gitFilesAsync(root,['hash-object','--path=one.cjs','--stdin'],Buffer.from('literal')).catch(error=>{transportSettled=true;return error;});
lastChild.emit('error',Object.assign(Error('synthetic'),{code:'ENOENT'}));await Promise.resolve();assert.equal(transportSettled,false);assert.equal(fds.size,5);
lastChild.emit('close',null,null);assert.match((await transport).message,/GIT_FAILED/);assert.equal(fds.size,0);assert.equal(spawnCount,1);
transportFiles.clear();const success=transportModule.exports.gitFilesAsync(root,['hash-object','--path=one.cjs','--stdin'],Buffer.from('literal'));
lastChild.emit('close',0,null);await success;assert.equal(fds.size,0);
transportFiles.clear();const nonzero=transportModule.exports.gitFilesAsync(root,['hash-object','--path=one.cjs','--stdin'],Buffer.from('literal'));
lastChild.emit('close',1,null);await assert.rejects(nonzero,/GIT_FAILED/);assert.equal(fds.size,0);
console.log('PASS actual direct Git file transport: hidden NONAUTH, completion paths reserved before spawn, error waits for close, success/failure close all five fds');
}
const fsForSource=require('node:fs'),vm=require('node:vm');
const scripts=path.resolve(process.argv[5]||path.dirname(require.resolve(implementation)));
// Execute BOTH actual exported producers, not a regex or hand-written recipe.
// Entire filesystem/package/admission/SDK/launch boundaries are synthetic; no
// normal freeze, dependency/native reads/copies, provider, auth or host creation.
const prepareSource=fsForSource.readFileSync(path.join(scripts,'prepare-coordinator.mjs'),'utf8');
assert.equal(typeof vm.SourceTextModule,'function','run this fixture with --experimental-vm-modules');
async function preparationSeam(fail){
 const output=path.resolve('synthetic-output'),frozen=path.resolve('synthetic-frozen'),requestFile=path.join(output,'request.json');
 const selected=['agent/shared-login/patches/runtime-policy.json','pi-orchestrator-extension/src/index.ts','agent/skills/headless-orchestration/scripts/launch.mjs'];
 const bytes=selected.map((n,i)=>Buffer.from('public synthetic '+i+'\r\n'));
 const sourceFiles=new Map(selected.map((n,i)=>[path.join(root,n),bytes[i]]));
 const request={runDir:output,sourceRoot:root,launchId:'00000000-0000-0000-0000-000000000001',level:3,rehearsal:'health-only',cwd:root,task:'synthetic',writeSet:[root],evidenceRoots:[],publicModels:[],frozenReason:'synthetic'};
 const outputs=new Map([[requestFile,JSON.stringify(request)]]),dirs=new Set(),held=deferred(),entered=deferred();
 let bindings=0,handoffs=0,provenances=0,cleanCount=0;
 const virtualFs={constants:{COPYFILE_EXCL:1},readFileSync:p=>{assert(outputs.has(p));return outputs.get(p);},writeFileSync(p,value,opts){assert.equal(opts.flag,'wx');assert(!outputs.has(p));outputs.set(p,value);},mkdirSync(p){dirs.add(p);},lstatSync:()=>({isSymbolicLink:()=>false,isFile:()=>false,nlink:1}),cpSync(){},copyFileSync(from,to){assert(!outputs.has(to));outputs.set(to,'synthetic script');},existsSync:p=>outputs.has(p)};
 const health={checkBound(){},validatePreparationRoots(){},createBinding(cfg,_request,_bound,files){bindings++;assert.equal(files.length,selected.length);assert.equal(cleanCount,selected.length);outputs.set(cfg.healthOnlyBinding,'synthetic binding');},validateBinding(){}};
 const freshness={physical:p=>p,resolveRuntime:()=>({packageRoot:path.resolve('synthetic-sdk'),cli:path.resolve('synthetic-sdk/dist/bundle/cli.js')}),unobservedRuntime:()=>({}),sourceIdentity:p=>{assert.equal(p,frozen);provenances++;assert.equal(cleanCount,selected.length);for(let i=0;i<selected.length;i++)assert.deepEqual(outputs.get(path.join(frozen,selected[i])),bytes[i]);return 'synthetic-source-sha';},packageRoot:()=>path.resolve('synthetic-package'),publicModelMetadata:x=>x,coordinatorPreparationInputs:()=>({}),validateCoordinatorEnvironment(){}};
 const fakeProcess={argv:[],env:{},pid:123,execPath:process.execPath,stdout:{write(){}},stderr:{write(){}}};
 const launch={startupOutput:()=>output,startupFailure:()=>({code:'SYNTHETIC_FAILURE'}),childEnvironment:()=>({}),admitSharedSelection:async()=>{},validateSharedRuntime(){},startPreparedHost(){assert.fail('real host forbidden');}};
 const layout={selectFrozenRoot:()=>frozen,validateFrozenRoot(){assert(dirs.has(frozen));}};
 const context=vm.createContext({process:fakeProcess,Date,performance,Buffer,console});
 const cjsRequire=name=>name.includes('runtime-freshness')?freshness:name.includes('freeze-inputs')?require(implementation):name.includes('helper-diagnostics')?{createDiagnosticAuthority:()=>({}),createCapture:()=>({fail(){},snapshot:()=>({})})}:name.includes('streaming-redactor')?{sanitizeWorkerValue:v=>v}:name.includes('health-only-binding')?health:(()=>{throw Error('unexpected require '+name);})();
 const modules=new Map();
 function synthetic(id,obj){if(!modules.has(id))modules.set(id,new vm.SyntheticModule(Object.keys(obj),function(){for(const [k,v] of Object.entries(obj))this.setExport(k,v);},{context}));return modules.get(id);}
 const imports={'node:fs':{default:virtualFs},'node:path':{default:path},'node:module':{createRequire:()=>cjsRequire},'node:child_process':{spawn(){assert.fail('child forbidden');}},'node:url':require('node:url'),'./launch.mjs':launch,'./l2-helper-request-contract.mjs':{L2_HELPER_REQUEST_CONTRACT:'synthetic'},'./frozen-runtime-layout.mjs':layout};
 const launchModule=synthetic('launch',launch);await launchModule.link(()=>assert.fail());await launchModule.evaluate();
 const module=new vm.SourceTextModule(prepareSource,{context,initializeImportMeta:m=>{m.url=require('node:url').pathToFileURL(path.join(scripts,'prepare-coordinator.mjs')).href;},importModuleDynamically:async()=>launchModule});
 await module.link(id=>{assert(imports[id],id);return id==='./launch.mjs'?launchModule:synthetic(id,imports[id]);});await module.evaluate();
 const memoryFs={lstatSync:p=>({isSymbolicLink:()=>false,isFile:()=>sourceFiles.has(p),nlink:1}),realpathSync:{native:p=>p},readFileSync:p=>{assert(sourceFiles.has(p));return sourceFiles.get(p);}};
 const tree=selected.map((n,i)=>'100644 blob '+blob(bytes[i])+'\t'+n+'\0').join('');
 const task=module.namespace.prepareCoordinator(requestFile,{selection:async()=>path.resolve('synthetic-shared'),freezePublic:(...args)=>module.namespace.freezePublic(...args,{runGit:()=>pin,pinnedFiles:(r,rev,allowed)=>{assert(selected.every(allowed));
 // API seam-only baseline runs the real old sync batch after a finite gate;
 // the unawaited old freeze must refuse this Promise before it is released.
 if(!readPinnedCheckoutFilesAsync){entered.resolve();return held.promise.then(()=>readPinnedCheckoutFiles(r,rev,allowed,{filesystem:memoryFs,runGit:(_r,args,input)=>args[0]==='ls-tree'?tree:blob(input)}));}
 return readPinnedCheckoutFilesAsync(r,rev,allowed,{filesystem:memoryFs,runGit:()=>tree,runClean:async(_r,args,input)=>{const index=selected.indexOf(args[1].slice('--path='.length));assert(index>=0);assert.deepEqual(input,bytes[index]);cleanCount++;if(index===0){entered.resolve();await held.promise;}return fail&&index===0?'f'.repeat(40):blob(input);}});},pinnedObserver:()=>({source:{sha256:'synthetic'},helper:{relative:'synthetic-prebuilt',sha256:'synthetic',bytes:Buffer.from('opaque synthetic prebuilt')}})}),admit:async()=>{},loadMetadataSdk:async()=>({ModelRuntime:{create:async()=>({getModel:(_p,id)=>({id})})}}),launchPrepared:async()=>{handoffs++;assert.equal(bindings,1);assert(outputs.has(path.join(output,'prepared.json')));}});
 await entered.promise;assert(!outputs.has(path.join(output,'preparer-completed.json')),'actual prepare must remain pending while its freeze clean batch is held');assert.equal(bindings,0);assert.equal(handoffs,0);assert.equal(provenances,0);assert(!outputs.has(path.join(output,'prepared.json')));assert(!outputs.has(path.join(output,'run/config.json')));assert(!dirs.has(frozen));
 held.resolve();await task;
 assert(outputs.has(path.join(output,'preparer-completed.json')));
 assert.equal(bindings,fail?0:1);assert.equal(handoffs,fail?0:1);assert.equal(provenances,fail?0:1);
 assert.equal(outputs.has(path.join(output,'prepared.json')),!fail);assert.equal(outputs.has(path.join(output,'failed.json')),fail);
 if(!fail){const prepared=JSON.parse(outputs.get(path.join(output,'prepared.json')));assert.equal(prepared.freeze.files.length,selected.length);assert.equal(prepared.freeze.revision,pin);}
 else assert(!dirs.has(frozen),'failed batch cannot partially bless/copy the freeze');
}
await preparationSeam(false);await preparationSeam(true);
console.log('PASS actual freezePublic -> prepareCoordinator await seam: held clean => zero binding/config/provenance/handoff; valid => one complete binding/handoff; dirty => none. Synthetic boundaries only, NOT actual health.');
// Compose the ACTUAL preparation, ordinary launch, SDK compatibility, creation
// and real binding implementations. Only filesystem/process/service/SDK edges
// are finite seams. No accepted prepared session or launch implementation stub.
async function ordinaryLaunchPreparationSeam(refusal, bridgeResult=[0,null]){
 const {EventEmitter}=require('node:events'),{pathToFileURL}=require('node:url');
 const liveScripts=path.dirname(require.resolve(implementation));
 const launchText=fsForSource.readFileSync(path.join(scripts,'launch.mjs'),'utf8');
 const bindingText=fsForSource.readFileSync(path.resolve(liveScripts,'../../../../pi-orchestrator-extension/src/health-only-binding.cjs'),'utf8');
 const contextText=fsForSource.readFileSync(path.join(liveScripts,'host-context.cjs'),'utf8');
 const output=path.resolve(process.platform==='win32'?'C:/Users/you/AppData/Local/Temp/finite-composed-output':'/tmp/finite-composed-output'),frozen=path.resolve('composed-frozen'),workspace=path.resolve('composed-workspace'),original=path.resolve('composed-original'),shared=path.resolve('composed-shared');
 const requestFile=path.join(output,'request.json'),run=path.join(output,'run'),cfgPath=path.join(run,'config.json'),sdkEntry=path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/index.js');
 const selected=['pi-orchestrator-extension/package.json','pi-orchestrator-extension/src/health-only-binding.cjs','pi-orchestrator-extension/src/index.ts','agent/shared-login/patches/runtime-policy.json',...['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'].map(n=>'agent/skills/headless-orchestration/scripts/'+n)];
 const sourceBytes=selected.map(n=>Buffer.from(n.endsWith('/launch.mjs')?launchText:'finite public '+n+'\r\n'));
 const files=new Map(),dirs=new Set(),fds=new Map();let nextFd=10;
 const write=(p,b)=>{files.set(p,Buffer.from(b));for(let a=path.dirname(p);;a=path.dirname(a)){dirs.add(a);if(a===path.dirname(a))break;}};
 const request={runDir:output,sourceRoot:original,launchId:'00000000-0000-0000-0000-000000000929',level:3,rehearsal:'health-only',cwd:workspace,task:'finite composition',writeSet:[workspace],evidenceRoots:[],publicModels:[],frozenReason:'finite'};
 write(requestFile,JSON.stringify(request));for(const d of [workspace,original,shared]){dirs.add(d);for(let a=path.dirname(d);;a=path.dirname(a)){dirs.add(a);if(a===path.dirname(a))break;}}
 const filesystem={constants:{COPYFILE_EXCL:1},realpathSync:{native:p=>p},lstatSync:p=>{assert(files.has(p)||dirs.has(p),'finite lstat '+p);return {isSymbolicLink:()=>false,isFile:()=>files.has(p),nlink:1};},statSync:p=>({isFile:()=>files.has(p)}),readFileSync(p,encoding){assert(files.has(p),'finite read '+p);const b=Buffer.from(files.get(p));return encoding?b.toString(encoding):b;},existsSync:p=>files.has(p)||dirs.has(p),mkdirSync(p){dirs.add(p);},writeFileSync(p,b,opts){if(typeof p==='number'){assert(fds.has(p));p=fds.get(p);}if(opts?.flag==='wx')assert(!files.has(p),'exclusive '+p);write(p,b);},copyFileSync(from,to){assert(files.has(from));assert(!files.has(to));write(to,files.get(from));},openSync(p,flag){if(flag==='wx'){assert(!files.has(p));write(p,'');}fds.set(++nextFd,p);return nextFd;},closeSync(fd){assert(fds.delete(fd));}};
 // node.exe is synthetic here; validateConfig performs no real executable IO.
 const nodeExe=path.resolve('finite-node/node.exe');write(nodeExe,'not executable');
 const provenance={packageRoot:path.dirname(path.dirname(sdkEntry)),cli:path.join(path.dirname(sdkEntry),'bundle/cli.js'),sourceRoot:frozen,revision:pin,sourceSha256:'finite'};
 const trace=[],created=deferred(),closeListenerReady=deferred(),bridgeClosed=deferred();let sdkInitializations=0,metadata=0,compatibility=0,launchers=0,bridge;
 let freshCalls=0;
 const freshness={physical:p=>p,resolveRuntime(){trace.push('fresh');freshCalls++;return {...provenance,...(refusal==='fresh-sdk'&&freshCalls===3||refusal==='fresh-create'&&freshCalls===4?{sourceSha256:'changed'}:{})};},unobservedRuntime:()=>({}),sourceIdentity:()=> 'finite',packageRoot:()=>path.resolve('finite-package'),publicModelMetadata:x=>x,coordinatorPreparationInputs:()=>({}),validateCoordinatorEnvironment(){}};
 freshness.validateCoordinatorEnvironment=()=>{trace.push('environment');if(refusal==='environment'&&trace.filter(t=>t==='environment').length===4)throw Error('FINITE_ENVIRONMENT_REFUSED');};
 const fakeProcess={argv:[],env:{},pid:929,execPath:nodeExe,platform:'win32',stdout:{write(){}},stderr:{write(){}}};
 const finiteDate=class extends Date{static now(){return 1000000;}};
 const diagnostics={createDiagnosticAuthority:()=>({}),createCapture:()=>({fail(){},snapshot:()=>({})})};
 const bodyModule={exports:{}};vm.runInNewContext(contextText,{module:bodyModule,exports:bodyModule.exports,require:n=>{assert.equal(n,'node:fs');return filesystem;}});
 const methods=['isPersisted','getCwd','getSessionDir','usesDefaultSessionDir','getSessionId','getSessionFile','getSessionName','getLeafId','getLeafEntry','getEntry','getChildren','getLabel','getBranch','buildContextEntries','buildSessionProjection','buildSessionContext','getHeader','getEntries','getTree','appendMessage','appendThinkingLevelChange','appendModelChange','appendUsage','appendCompaction','appendCustomEntry','appendSessionInfo','appendCustomMessageEntry','appendContextEdit','appendLabelChange','branch','resetLeaf','branchWithSummary'];
 async function graph(proc,cli){
  const context=vm.createContext({process:proc,Date:finiteDate,performance:{timeOrigin:0},Buffer,console,__initializeSdk(){sdkInitializations++;trace.push('sdk-init');},__metadata(){metadata++;trace.push('metadata');},__compatibility(){compatibility++;trace.push('compatibility');}});
  let binding;const cjsRequire=n=>n.includes('runtime-freshness')?freshness:n.includes('freeze-inputs')?require(implementation):n.includes('helper-diagnostics')?diagnostics:n.includes('streaming-redactor')?{sanitizeWorkerValue:v=>v}:n.endsWith('selector.cjs')?{selection:()=>{trace.push('selection');return shared;}}:n.endsWith('runtime-binding.cjs')?{validateInstallations(){trace.push('shared-runtime');}}:n.includes('health-only-binding')?binding:(()=>{throw Error('unexpected '+n);})();
  const bm={exports:{}};vm.runInContext('(function(require,module,exports){'+bindingText+'\n})',context)(n=>n==='node:fs'?filesystem:require(n),bm,bm.exports);binding=bm.exports;
  const mods=new Map();const synthetic=(id,obj)=>{if(!mods.has(id))mods.set(id,new vm.SyntheticModule(Object.keys(obj),function(){for(const[k,v]of Object.entries(obj))this.setExport(k,v);},{context,identifier:id}));return mods.get(id);};
  const sdk=new vm.SourceTextModule(`globalThis.__initializeSdk();export const ModelRuntime={create:async()=>{globalThis.__metadata();return {getModel:(_p,id)=>({id})};}};export function createAgentSession(){throw Error('NO_SESSION');}export class DefaultResourceLoader{} export class SettingsManager{} export const SessionManager={inMemory(){globalThis.__compatibility();return Object.fromEntries(${JSON.stringify(methods)}.map(n=>[n,()=>n==='isPersisted'?false:undefined]));}};`,{context,identifier:pathToFileURL(sdkEntry).href});
  async function dynamic(spec){let m;if(spec===pathToFileURL(sdkEntry).href)m=sdk;else if(spec.endsWith('/client.mjs'))m=synthetic('client',{sharedPreflight:async()=>{trace.push('admit');if(refusal==='admission'&&metadata===1)throw Error('FINITE_ADMISSION_REFUSED');}});else if(spec.endsWith('/launch.mjs'))m=launch;else throw Error('unexpected dynamic '+spec);if(m.status==='unlinked')await m.link(linker);if(m.status==='linked')await m.evaluate();return m;}
  function spawnChild(exe,args,options){assert.equal(options.windowsHide,true);
   if(exe===nodeExe){assert.equal(options.stdio,'ignore');launchers++;const child=new EventEmitter();child.pid=300;const childProc={...proc,env:{...options.env},argv:[nodeExe,...args]};graph(childProc,true).then(()=>bridgeClosed.promise).then(()=>child.emit('close',0,null),e=>{child.emit('error',e);child.emit('close',1,null);});return child;}
   assert(exe.endsWith('powershell.exe'));assert.equal(options.stdio[0],'ignore');assert.equal(options.detached,false);assert.equal(fds.size,2);trace.push('create');bridge=new EventEmitter();bridge.pid=400;const once=bridge.once.bind(bridge);let closeListeners=0;bridge.once=(event,fn)=>{const value=once(event,fn);if(event==='close'&&++closeListeners===2)closeListenerReady.resolve();return value;};created.resolve();return bridge;
  }
  const imports={'node:fs':{default:filesystem},'node:path':{default:path},'node:os':{default:{tmpdir:()=>path.dirname(output)}},'node:module':{createRequire:()=>cjsRequire},'node:child_process':{spawn:spawnChild},'node:url':require('node:url'),'node:crypto':{randomUUID:()=>assert.fail('no continuation')},'./host-context.cjs':bodyModule.exports,'./l2-helper-request-contract.mjs':{L2_HELPER_REQUEST_CONTRACT:'finite'},'./frozen-runtime-layout.mjs':{selectFrozenRoot:()=>frozen,validateFrozenRoot(){}}};
  const launchUrl=pathToFileURL(cli?path.join(run,'host/launch.mjs'):path.join(frozen,'agent/skills/headless-orchestration/scripts/launch.mjs')).href;
  const launch=new vm.SourceTextModule(launchText,{context,identifier:launchUrl,initializeImportMeta:m=>m.url=launchUrl,importModuleDynamically:dynamic});
  function linker(id){if(id==='./launch.mjs')return launch;assert(imports[id],id);return synthetic(id,imports[id]);}
  await launch.link(linker);await launch.evaluate();if(cli){if(!bridge)throw Error('CLI refused '+JSON.stringify([...files].filter(([p])=>p.endsWith('launch-failed.json')).map(([p,b])=>[p,b.toString()])));closeListenerReady.resolve();return;}
  const prepare=new vm.SourceTextModule(prepareSource,{context,identifier:'prepare',initializeImportMeta:m=>m.url=pathToFileURL(path.join(scripts,'prepare-coordinator.mjs')).href,importModuleDynamically:dynamic});await prepare.link(linker);await prepare.evaluate();
  const frozenFiles=selected.map((relative,i)=>({relative,sha256:digest(sourceBytes[i]),gitBlob:blob(sourceBytes[i])}));
  return prepare.namespace.prepareCoordinator(requestFile,{selection:async()=>shared,freezePublic:async()=>{dirs.add(frozen);for(let i=0;i<selected.length;i++)write(path.join(frozen,selected[i]),sourceBytes[i]);write(sdkEntry,'finite sdk');write(provenance.cli,'finite cli');if(refusal==='dirty')throw Error('PINNED_SOURCE_DRIFT');return {revision:pin,files:frozenFiles};},admit:async()=>{trace.push('prepare-admit');if(refusal==='binding')write(path.join(frozen,selected[2]),'mutated AFTER bound');if(refusal==='stock')write(path.join(run,'host/host-dispatch.mjs'),'stale stock copy');}});
 }
 let settled=false;const task=graph(fakeProcess,false).then(()=>{settled=true;},error=>{created.reject(error);throw error;});
 if(refusal){await task;assert.equal(bridge,undefined);assert.equal(launchers,0);assert(files.has(path.join(output,'failed.json')));assert(files.has(path.join(output,'preparer-completed.json')));assert.equal(fds.size,0);return;}
 await Promise.race([created.promise,task.then(()=>{throw Error('refused before creation '+JSON.stringify(trace));})]);await closeListenerReady.promise;assert.equal(settled,false);assert(!files.has(path.join(output,'preparer-completed.json')));assert(!files.has(path.join(output,'launch-admission-completed.json')));
 bridge.emit('spawn');assert.equal(fds.size,0);assert(!files.has(path.join(output,'preparer-completed.json')));
 write(path.join(run,'host-launch.json'),JSON.stringify({pid:500,route:'Start-Process Hidden'}));bridge.emit('close',...bridgeResult);bridgeClosed.resolve();await task;
 assert.equal(files.has(path.join(output,'failed.json')),bridgeResult[0]!==0||bridgeResult[1]!==null);
 console.log(JSON.stringify({contract:'actual preparation + ordinary launch',sdkInitializations,metadata,compatibility,launchers,trace}));
 assert.equal(metadata,1);assert.equal(compatibility,1);assert.equal(sdkInitializations,1,'RED baseline: disposable launcher cold-initializes SDK a second time');assert.equal(launchers,0,'no disposable Node launcher');
 assert(!files.has(path.join(output,'launcher-closed.json')),'nonexistent launcher cannot be recorded as processclosed');const admission=JSON.parse(filesystem.readFileSync(path.join(output,'launch-admission-completed.json'),'utf8'));assert.equal(admission.disposableLauncher,'not-created');assert.equal(admission.bridge.naturalCloseJoined,true);assert(files.has(path.join(run,'launch-bridge-closed.json')));assert(files.has(path.join(output,'preparer-completed.json')));assert.equal(fds.size,0);
 // Actual ordinary status caller publishes absence, not a closed process.
 const callerPath=path.resolve(scripts,'../../../extensions/headless-coordinator/launch.cjs');
 const caller={exports:{}};vm.runInNewContext(fsForSource.readFileSync(callerPath,'utf8'),{module:caller,exports:caller.exports,__dirname:path.dirname(callerPath),Buffer,process:fakeProcess,require:n=>n==='node:fs'?filesystem:n==='node:child_process'?{spawn:()=>assert.fail('status cannot create')}:n==='node:worker_threads'?{Worker:class{constructor(){assert.fail('status cannot create worker');}}}:n.includes('runtime-freshness')?freshness:n.includes('streaming-redactor')?{sanitizeWorkerValue:v=>v}:require(n)});
 write(path.join(output,'launch.json'),JSON.stringify({launchId:request.launchId,ownerSessionFile:'finite-owner'}));
 const status=await caller.exports.status(output,request.launchId,'finite-owner');assert.equal(status.launcher.disposition,'not-created');assert.equal(status.launcher.pid,undefined);assert.equal(status.launchAdmission.mode,'in-process');assert.equal(status.hostBridge.completion.pid,400);assert.equal(status.cleanup.wholeLaunch,'unknown; creation-bound whole-launch closure not established');
 // Exact fresh admissions/order, not merely a loadSdk call count.
 assert.deepEqual(trace.filter(t=>['fresh','environment','prepare-admit','admit','shared-runtime','sdk-init','metadata','compatibility','create'].includes(t)),['fresh','fresh','environment','environment','prepare-admit','sdk-init','metadata','environment','environment','fresh','admit','shared-runtime','compatibility','admit','shared-runtime','fresh','shared-runtime','create']);
}
await ordinaryLaunchPreparationSeam();for(const reason of ['dirty','binding','admission','stock','fresh-sdk','fresh-create','environment'])await ordinaryLaunchPreparationSeam(reason);
await ordinaryLaunchPreparationSeam(undefined,[1,null]);await ordinaryLaunchPreparationSeam(undefined,[null,'synthetic-signal']);
console.log('PASS composed production launch: one initialized SDK, both operations, fresh checks in order, zero disposable Node; actual bridge close gates completion; dirty/binding/admission stop before creation.');

}
let completed=false;
process.once('beforeExit',()=>{if(!completed){console.error('FAIL finite deferred fixture did not settle');process.exitCode=1;}});
main().then(()=>{completed=true;},error=>{completed=true;console.error(error);process.exitCode=1;});
