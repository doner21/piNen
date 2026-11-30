'use strict';
// Reuse ONLY Item4's finite SOURCE seams, never its groups or historical runs.
// All filesystem mutations below are memory only; all model/native effects synthetic.
const fs=require('node:fs'),path=require('node:path');
let source=fs.readFileSync(path.join(__dirname,'item4-write-review-fix.test.cjs'),'utf8');
source=source.slice(0,source.indexOf('const groups=[],failures=[];'));
source=source.replace("const artifact='agent/extensions/lib/headless-patterns.cjs',test='agent/skills/headless-orchestration/tests/item4-write-review-fix.test.cjs';","const artifact='agent/extensions/lib/headless-patterns.cjs',test='agent/skills/headless-orchestration/tests/item6-completed-step-relaunch.test.cjs';");
// One shared virtual-file effect used by the unchanged openedArtifact machinery.
const virtualEffects=String.raw`
const virtualWorlds=[],virtualFD=new Map();let nextFD=-1000,publicDrift='',roleDrift='',publicationDrift='';
const virtualSource=path.resolve('C:/item4-virtual-live-source');
const originalPinFS={...pinFS};
const virtualValue=file=>{for(let i=virtualWorlds.length-1;i>=0;i--){const w=virtualWorlds[i];if(w.files.has(file))return Buffer.from(w.files.get(file));}if(file===virtualSource||file.startsWith(virtualSource+path.sep)){const real=path.join(root,path.relative(virtualSource,file));if(fs.existsSync(real)&&fs.lstatSync(real).isFile())return fs.readFileSync(real);}return null;};
const isVirtual=file=>virtualValue(file)!==null||file===virtualSource||file.startsWith(virtualSource+path.sep)||virtualWorlds.some(w=>w.directories.has(file)||file===w.temp||file.startsWith(w.temp+path.sep));
const virtualStat=file=>{const b=virtualValue(file),n=BigInt('0x'+hash(file).slice(0,12));return {dev:1n,ino:n+((publicDrift==='identity'&&file.startsWith(virtualSource)||publicationDrift===file)?1n:0n),size:BigInt(b?.length||0),nlink:1n,mtimeNs:1n,ctimeNs:1n,birthtimeNs:1n,isFile:()=>b!==null,isDirectory:()=>b===null,isSymbolicLink:()=>false};};
Object.assign(pinFS,{
 readFileSync(file,enc){const b=virtualValue(file);return b!==null?(enc?b.toString(enc):b):originalPinFS.readFileSync(file,enc);},
 lstatSync(file,o){return isVirtual(file)?virtualStat(file):originalPinFS.lstatSync(file,o);},
 existsSync:file=>isVirtual(file)||fs.existsSync(file),
 readdirSync(dir){for(let i=virtualWorlds.length-1;i>=0;i--){const names=[...virtualWorlds[i].files.keys()].filter(f=>path.dirname(f)===dir).map(f=>path.basename(f));if(names.length)return roleDrift?names.concat('reviewer.md'):names;}return fs.readdirSync(dir);},
 openSync(file,flags){if(!isVirtual(file))return originalPinFS.openSync(file,flags);const fd=nextFD--;virtualFD.set(fd,{file,pos:0});return fd;},
 fstatSync(fd,o){return virtualFD.has(fd)?virtualStat(virtualFD.get(fd).file):originalPinFS.fstatSync(fd,o);},
 closeSync(fd){if(virtualFD.has(fd))virtualFD.delete(fd);else originalPinFS.closeSync(fd);},
 readSync(fd,b,offset,length,position){if(!virtualFD.has(fd))return originalPinFS.readSync(fd,b,offset,length,position);const d=virtualFD.get(fd),v=virtualValue(d.file),pos=position===null?d.pos:position,n=Math.max(0,Math.min(length,v.length-pos));v.copy(b,offset,pos,pos+n);if(position===null)d.pos+=n;return n;},
 realpathSync:Object.assign(file=>isVirtual(file)?file:originalPinFS.realpathSync(file),{native:file=>isVirtual(file)?file:originalPinFS.realpathSync.native(file)})
});
let handoff;let lastBlind;const handoffTrace=[];
`;
source=source.replace('let fixed;',virtualEffects+'\nlet fixed;');
source=source.replace("const current=load('setup-check.cjs',{",String.raw`const scopeFreshness=load('runtime-freshness.cjs',{'node:fs':pinFS});
// Real directory/physical admission; only the existing mapped filesystem effects
// are synthetic. Neither path semantics nor successful pin results are replaced.
pinFS.accessSync=(file,mode)=>isVirtual(file)?undefined:originalPinFS.accessSync(mapFile(file),mode);
handoff=load('completed-writer-handoff.cjs',{'node:fs':pinFS,'./headless-patterns.cjs':policy,'./runtime-freshness.cjs':{...require('../../../extensions/lib/runtime-freshness.cjs'),resolveRuntime:()=>({...syntheticRuntimeForHandoff,sourceSha256:publicDrift==='runtime'?'drift':syntheticRuntimeForHandoff.sourceSha256})}});
handoff=new Proxy(handoff,{get(v,k){const f=v[k];return typeof f==='function'?(...args)=>{try{const result=f(...args.map(a=>a&&typeof a==='object'?plain(a):a));if(k==='toBlind')lastBlind=result;if(['inputMatches','qualify','checkResolved','toBlind'].includes(k)){handoffTrace.push({operation:k,result:typeof result==='boolean'?result:'returned'});}return result;}catch(error){handoffTrace.push({operation:k,code:/^[A-Z_]+$/.test(error?.message||'')?error.message:'UNKNOWN'});throw error;}}:f;}});
const current=load('setup-check.cjs',{'node:fs':pinFS,'./runtime-freshness.cjs':scopeFreshness,`);
// Runtime is DATA: the public metadata validator and identity projection remain production.
source=source.replace('let handoff;','let handoff;\nconst syntheticRuntimeForHandoff='+JSON.stringify({state:'live',selection:'default-live',observedAt:'2026-11-08T00:00:05Z',cli:'/fixture/cli.js',sourceRoot:path.resolve('C:/item4-virtual-live-source'),packageRoot:'/fixture/sdk',piVersion:'0.87.1',orchestratorVersion:'10.4',revision:'8'.repeat(40),cliSha256:'a'.repeat(64),sdkSha256:'b'.repeat(64),sourceSha256:'c'.repeat(64),dependencies:{'pi-ai':{version:'0.87.1',sha256:'d'.repeat(64)}},frozenReason:null,errors:[]})+';');
source=source.replace("'./write-review-fix-policy.cjs':fixed});","'./write-review-fix-policy.cjs':fixed,'./completed-writer-handoff.cjs':new Proxy({},{get:(_t,k)=>(...a)=>handoff[k](...a)})});");
// Add dependencies and synthetic owned-creation effects to the existing world,
// before its existing whole-function evaluation. No policy predicate is replaced.
const worldChanges=String.raw`
worldSource=worldSource.replace('const files = new Map(), directories = new Set();', 'const lifecycleEvents=new EventEmitter();const files = new Map(), directories = new Set();');
worldSource=worldSource.replace('files.set(file, String(bytes));', "files.set(file,String(bytes));if(path.basename(file)==='launch-lifecycle.json')lifecycleEvents.emit(path.dirname(file));");
worldSource=worldSource.replaceAll('directory: value => value','directory: value => library.directory(value)');
worldSource=worldSource.replace('const environment =', 'virtualWorlds.push({files,directories,temp}); const environment =');
worldSource=worldSource.replaceAll("if (id.endsWith('write-review-fix-policy.cjs')) return fixed;", "if (id.endsWith('completed-writer-handoff.cjs')) return handoff; if (id.endsWith('write-review-fix-policy.cjs')) return fixed;");
worldSource=worldSource.replaceAll("resolveRuntime: deny,", "resolveRuntime:()=>({...syntheticRuntime,sourceSha256:publicDrift==='runtime'?'drift':syntheticRuntime.sourceSha256}),");
worldSource=worldSource.replace("physical: value => value, publicLiveRoot:", "resolveRuntime:()=>({...syntheticRuntime,sourceSha256:publicDrift==='runtime'?'drift':syntheticRuntime.sourceSha256}), physical: value => value, publicLiveRoot:");
worldSource=worldSource.replace('read(producerFile))(...Object.values(transportContext))', '(options.producerSource || read(producerFile)))(...Object.values(transportContext))');
worldSource=worldSource.replace('let pendingPreparation;', 'let pendingPreparation;const outers=[];');
worldSource=worldSource.replace('const result = await tool.execute(toolCallId, canonical, undefined, undefined, ctx);', 'let result;try{result=await tool.execute(toolCallId,canonical,undefined,undefined,ctx);}catch(error){if(!error.toolResult)throw error;result=error.toolResult;}');
const begin=worldSource.indexOf('return producer.launchRequest(input, { ownLaunch: false,');
const end=worldSource.indexOf('}, status: producer.status,',begin);
assert.ok(begin>=0&&end>begin);
worldSource=worldSource.slice(0,begin)+String.raw\`return producer.launchRequest(input,{ownLaunch:true,loadOwnership:async()=>({
 prepareOwnedWorker(_command,args,opts,recorder,beforeCreate){
  virtualChildren++;assert.equal(opts.windowsHide,true);
  const child=new EventEmitter();child.pid=124;child.stdout=new EventEmitter();child.stderr=new EventEmitter();
  let start,end;const started=new Promise(r=>start=r),ended=new Promise(r=>end=r);
  const attemptId=randomUUID(),born='2026-11-08T00:00:01.0000000Z';let closed=false,unknown=false;
  const tree=()=>({rootPid:124,rootBorn:born,status:closed?'clean':'running',survivors:closed?[]:[{pid:124,born}],unknown:unknown?['uncertain']:[],nativeJob:{attemptId,empty:closed,observerEnded:closed,rootClosed:closed,active:closed?0:1}});
  const handle={worker:child,started,ended,refuseCreation:()=> 'too-late'};
  recorder.observerAcquiring();recorder.attachOwnership({current:tree});
  beforeCreate(()=>{start();const file=args.at(-1),request=JSON.parse(files.get(file));launchedRequests.push(plain(request));pendingPreparation=prepare(file);});
  outers.push(async(fault={})=>{await pendingPreparation;
   const outer=path.dirname(args.at(-1)),id=JSON.parse(files.get(args.at(-1))).launchId;
   const put=(name,value)=>files.set(path.join(outer,name),JSON.stringify(value));
   put('prepare-identity.json',{launchId:id,pid:123,birth:born});put('prepare-bridge-started.json',{launchId:id,pid:124,birth:born});
   if(cfg){put('run/host-launch.json',{pid:123,birth:born});put('run/launch-bridge-started.json',{pid:126,birth:born});put('run/launch-bridge-closed.json',{pid:126,code:0,signal:null,hostIdentityRecorded:true});}
   const lifecyclePublished=new Promise(resolve=>lifecycleEvents.once(outer,resolve));
   closed=true;unknown=!!fault.unknown;
   if(fault.lifecycle)child.emit('error',Object.assign(Error('SYNTHETIC_STREAM_FAILURE'),{code:'EIO'}));
   child.emit('close',fault.code||0,null);end();
   // The existing final lifecycle publication wakes this join. Its synchronous
   // finally block also seals/refuses the handoff before this await resumes.
   await lifecyclePublished;
  });return handle;
 },activateOwnedWorker(){}
 })});
 \`+worldSource.slice(end);
worldSource=worldSource.replace('return { producer, admissions,', 'return { closeOuter:async(fault)=>{await outers.at(-1)(fault);}, producer, admissions,');
worldSource=worldSource.replace("assert.equal(workerOptions.workerData.kind, 'setup');", "if(workerOptions.workerData.kind==='closure'){queueMicrotask(()=>{this.emit('message',{tree:workerOptions.workerData.tree});this.emit('exit',0);});return;}assert.equal(workerOptions.workerData.kind,'setup');");
worldSource=worldSource.replace("this.emit('message', { report: plain(report) });", "this.emit('message', { report: plain(report || JSON.parse(files.get(path.join(path.dirname(requestFile),'setup-check.json')) || '{\\\"schemaVersion\\\":1,\\\"status\\\":\\\"refused\\\",\\\"checks\\\":[]}')) });");
worldSource=worldSource.replace("startupFailure: () => ({ code: 'FIXTURE_PREPARATION_FAILURE' })", "startupFailure: (stage,error) => ({code: /^[A-Z_]+$/.test(error?.message||'')?error.message:'UNKNOWN',stage})");
worldSource=worldSource.replace("/(?:setup-check|preparation-diagnostics)\\\\.json$/", "/(?:setup-check|preparation-diagnostics|failed)\\\\.json$/");
// Existing setup diagnostics, not another harness, explain a refused preparation.
worldSource=worldSource.replace("status: value.status, findings:","status:value.status, boundedStage:value.stage, findings:");
worldSource=worldSource.replace('constants: fs.constants, openSync: () => ++serial, closeSync() {},','constants:fs.constants,openSync:()=>++serial,closeSync(){},writeSync(){},readdirSync:pinFS.readdirSync,');
`;
// Nested String.raw source uses escaped delimiters only while constructing this file.
const ownedStart=worldChanges.indexOf('String.raw\\`'),ownedEnd=worldChanges.indexOf('\\`+worldSource.slice(end)',ownedStart);
const changes=worldChanges.slice(0,ownedStart)+JSON.stringify(worldChanges.slice(ownedStart+'String.raw\\`'.length,ownedEnd))+worldChanges.slice(ownedEnd+2);
const worldAt=source.lastIndexOf('const worldGlobals =');
source=source.slice(0,worldAt)+changes+'\n'+source.slice(worldAt);
source=source.replace('redactor, fixed, binding, policy, current, freshness,','virtualWorlds,pinFS,handoff,publicDrift,redactor, fixed, binding, policy, current, freshness,');
source=source.replace("Function('require','__dirname','binding','policy','current','fixed',prefix", "Function('require','__dirname','binding','policy','current','fixed','virtualWorlds','pinFS','handoff','publicDrift',prefix")
 .replace('(require,__dirname,binding,policy,current,fixed);','(require,__dirname,binding,policy,current,fixed,virtualWorlds,pinFS,handoff,publicDrift);');
// Dispatch/source/runtime endpoint checks use the SAME virtual file effects.
source=source.replaceAll("id=>id.endsWith('write-review-fix-policy.cjs')?fixed:","id=>id.endsWith('completed-writer-handoff.cjs')?handoff:id.endsWith('write-review-fix-policy.cjs')?fixed:");
source=source.replace('fixed,answerFrom,inspectInput,pinFS,','fixed,answerFrom,inspectInput,pinFS,');
source=source.replace('fixed,helperContractFrom};','fixed,handoff,helperContractFrom};');
// Successor is a real milestone launch, not an old fixed-policy cursor.
source=source.replace('const index=observations.children,seat=fixed.seats[index],role=fixed.helpers[index].agent;',"const index=observations.children,seat=cfg.pattern==='milestone-blind-v1'?'successor-review':fixed.seats[index],role=cfg.pattern==='milestone-blind-v1'?'reviewer':fixed.helpers[index].agent;");
source=source.replace("try{inspectInput(input,system,seat,cfg);options.inspect?.(input,system,seat);}","try{if(cfg.pattern==='write-review-fix-v1')inspectInput(input,system,seat,cfg);else {assert.ok(input.includes(cfg.task));assert.ok(!input.includes('WRITER_HISTORY_MARKER'));}options.inspect?.(input,system,seat);}");
source=source.replace("assert.ok(text.includes('Named write-review-fix-v1 ONLY')); assert.ok(text.includes(JSON.stringify(cfg.writeReviewFix)));","assert.ok(text.includes(cfg.pattern==='write-review-fix-v1'?'Named write-review-fix-v1 ONLY':'Named milestone-blind-v1 ONLY'));");
source=source.replace(".replace('toolCallId=route.agent','toolCallId=fixed.seats[index]')",".replace('toolCallId=route.agent',\"toolCallId=cfg.pattern==='milestone-blind-v1'?'successor-review':fixed.seats[index]\")");
source=source.replace(" .replace(\"id=>id.endsWith('headless-patterns.cjs')?dispatchPolicy:\",", " .replace(\"id=>id.endsWith('headless-patterns.cjs')?dispatchPolicy:\",");
// Actual host readback goes through virtual files; pin helper already uses pinFS.
const tests=String.raw`
const groups=[];
async function check(name,fn){try{await fn();groups.push({name,status:'PASS'});}catch(e){groups.push({name,status:'FAIL',code:e.code||'ASSERTION_FAILED',detail:String(e.message).slice(0,500),location:String(e.stack).split('\n').slice(1,4)});}finally{drift='';driftFile=artifact;overlay=null;roleDrift='';publicDrift='';publicationDrift='';}}
const opt={...plain(publicRequest),returnAfter:'writer'};delete opt.sourceRoot;
const preparedTwice=w=>{assert.deepEqual(w.admissions.slice(-2).map(a=>a.status),['PASS','PASS'],JSON.stringify(w.diagnostics()));assert.equal(w.preparedChecks.filter(n=>n==='metadata').length%2,0);};
const launchOpt=async(w,overrides={})=>{const r=await run(w,'launch',{returnAfter:'writer',sourceRoot:undefined,...overrides});assert.notEqual(r.isError,true,JSON.stringify(w.diagnostics()));assert.ok(w.cfg(),JSON.stringify(w.diagnostics()));preparedTwice(w);return r;};
const consumer=async(w,ref,overrides={})=>{handoffTrace.length=0;lastBlind=null;return w.run('review-completed-writer',{...plain(opt),requestedHelpers:undefined,plan:undefined,completedWriterRef:ref,sourceRoot:undefined,...overrides});};
async function startSuccessor(w,ref,overrides={}){
 const next=await consumer(w,ref,overrides);
 if(next.isError&&lastBlind){
  // Recheck the exact DATA returned at the reached production boundary, not a
  // fabricated reference or a repaired input. This assertion preserves defects.
  assert.doesNotThrow(()=>binding.acceptComposition(undefined,2,false,lastBlind),'consumeCompletedWriter successor acceptComposition rejected toBlind output; requestedHelpers supplied='+Object.hasOwn(lastBlind,'requestedHelpers'));
 }
 assert.notEqual(next.isError,true,JSON.stringify({diagnostics:w.diagnostics(),handoff:handoffTrace.slice(-4)}));
 assert.ok(lastBlind);assert.equal(Object.hasOwn(lastBlind,'requestedHelpers'),false);assert.equal(Object.hasOwn(lastBlind,'compositionIntent'),false);
 assert.throws(()=>binding.acceptComposition(undefined,2,false,{...lastBlind,requestedHelpers:undefined}),/REVIEW_ONLY_CONTRACT_REFUSED/);
 preparedTwice(w);return next;
}
async function successorBaseline(){
 const done=await finished(),next=await startSuccessor(done.w,done.ref);
 const review=await finalizedHost(done.w,done.w.cfg(),'UNTRUSTED_HISTORY');assert.equal(review.dispatches,1);assert.equal(review.completion.durableVerdict,'PASS');
 const operations=sourceRecord(done.w,'helpers.json').results[0].standardTestOperations;assert.equal(operations.invocationCount,1);assert.equal(handoff.freshOperations(done.w.cfg().resolvedCompletedWriter,operations),true);
 await done.w.closeOuter();assert.equal((await publicStatus(done.w,next)).details.durableVerdict,'PASS');return {...done,next,review};
}
async function finished(options={},worldOptions={},requestOptions={}){
 overlay=null;const w=await world(current,undefined,worldOptions),l=await launchOpt(w,requestOptions);
 assert.equal(Object.hasOwn(w.launchedRequests[0].completedWriterOriginal,'sourceRoot'),requestOptions.sourceRoot!==undefined);
 const result=await finalizedHost(w,w.cfg(),'WRITER_HISTORY_MARKER',{writerMutation:true,'write-0':{outcomes:['FAIL','PASS']},...options});
 assert.equal(result.dispatches,1);assert.equal(result.completion.durableVerdict,'UNKNOWN');assert.equal(result.completion.helperPlanComplete,true);assert.equal(result.completion.helperFailure,false);
 assert.deepEqual(result.completion.dispatch,{closed:true,active:null,reservations:1,reviewerReservations:0,seats:['write-0']});
 const before=await publicStatus(w,l);assert.equal(before.details.completedWriterRef,undefined);
 await w.closeOuter();const s=await publicStatus(w,l);
 assert.ok(s.details.completedWriterRef,'no handoff: '+JSON.stringify(s.details));
 return {w,l,result,ref:s.details.completedWriterRef};
}
(async()=>{
 assert.equal(process.argv.length,2);
 await check('default two-seat PASS and capability-mismatch rejection before wake',async()=>{
  const w=await world();const l=await run(w);assert.ok(w.cfg(),JSON.stringify(w.diagnostics()));const control=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY');assert.equal(control.dispatches,2);assert.equal(control.completion.durableVerdict,'PASS');
  const disabled=await world(current,undefined,{entrySource:read('agent/extensions/headless-coordinator/index.ts').replace("const COMPOSITION_CONTRACT =", "delete producer.completedWriterContract; const COMPOSITION_CONTRACT =")});
  await assert.rejects(()=>launchOpt(disabled),/HEADLESS_COORDINATOR_REFUSED/);assert.equal(disabled.counts().wakes,0);
 });
 await check('Windows public spelling stays exact; physical scope precedes real C0 pins and both registered calls',async()=>{
  assert.equal(process.platform,'win32','this causal control requires real Windows path semantics');
  assert.equal(path.resolve(root),path.win32.resolve(root));
  const forward=root.replaceAll('\\','/'),forwardEvidence=evidenceRoot.replaceAll('\\','/');
  assert.notEqual(forward,root);assert.notEqual(forwardEvidence,evidenceRoot);
  const entry=read('agent/extensions/headless-coordinator/index.ts');
  const normalization="const executionInput = snapshot.returnAfter === 'writer' ? producer.normalizeCompletedWriterInput(originalInput) : originalInput;";
  assert.equal(entry.split(normalization).length,2);
  const oldEntry=entry.replace(normalization,'const executionInput = originalInput;');
  const expectedC0=plain(fixed.pin(base));
  assert.doesNotThrow(()=>fixed.pin(base));
  for(const changes of [{cwd:forward},{evidenceRoots:[forwardEvidence]}]){
   assert.throws(()=>fixed.pin({...base,...changes}));
   const red=await world(current,undefined,{entrySource:oldEntry});
   assert.equal((await run(red,'launch',{returnAfter:'writer',sourceRoot:undefined,...changes})).isError,true);
   assert.deepEqual(red.counts(),{wakes:0,launches:0,hosts:0,virtualChildren:0});assert.equal(red.requests.length,0);
  }
  // Working native control on the same causal old-normalization source.
  const native=await finished({}, {entrySource:oldEntry}),nativeNext=await startSuccessor(native.w,native.ref);
  assert.equal((await finalizedHost(native.w,native.w.cfg(),'UNTRUSTED_HISTORY')).completion.durableVerdict,'PASS');
  await native.w.closeOuter();assert.equal((await publicStatus(native.w,nativeNext)).details.durableVerdict,'PASS');
  const spelling={cwd:forward,evidenceRoots:[forwardEvidence]};
  const done=await finished({}, {}, spelling),original=done.w.launchedRequests[0].completedWriterOriginal;
  assert.deepEqual(original,{action:'launch',...plain(opt),...spelling});
  assert.equal(Object.hasOwn(original,'sourceRoot'),false);assert.equal(Object.hasOwn(original,'requestedHelpers'),false);assert.equal(Object.hasOwn(original,'plan'),false);
  assert.equal(original.task,brief);assert.deepEqual(original.writeSet,opt.writeSet);assert.deepEqual(original.writeReviewFix,contract);
  assert.equal(done.w.cfg().cwd,root);assert.deepEqual(plain(done.w.cfg().evidenceRoots),[evidenceRoot]);
  assert.deepEqual(done.w.launchedRequests[0].completedWriterAdmission.c0,expectedC0);
  const before=done.w.counts();
  for(const changes of [{cwd:root},{evidenceRoots:[evidenceRoot]},{writeSet:[...opt.writeSet].reverse()}]){
   assert.equal((await consumer(done.w,done.ref,{...spelling,...changes})).isError,true);assert.deepEqual(done.w.counts(),before);
  }
  const next=await startSuccessor(done.w,done.ref,spelling),cfg=done.w.cfg();
  assert.equal(cfg.cwd,root);assert.deepEqual(plain(cfg.evidenceRoots),[evidenceRoot]);
  assert.deepEqual(plain(cfg.resolvedCompletedWriter.original),original);assert.deepEqual(plain(cfg.resolvedCompletedWriter.c0),expectedC0);
  assert.deepEqual(plain(cfg.blindPins),plain(done.result.completion.writeReviewFix.candidate.pins));
  const retainedEvidence=cfg.blindPins.artifacts.find(a=>a.id==='evidence');
  assert.deepEqual(plain(retainedEvidence),plain(cfg.resolvedCompletedWriter.c0.artifacts.find(a=>a.id==='evidence')));
  const review=await finalizedHost(done.w,cfg,'UNTRUSTED_HISTORY');assert.equal(review.dispatches,1);assert.equal(review.completion.durableVerdict,'PASS');
  assert.equal(sourceRecord(done.w,'helpers.json').results[0].standardTestOperations.invocationCount,1);
  await done.w.closeOuter();assert.equal((await publicStatus(done.w,next)).details.durableVerdict,'PASS');
 });
 await check('behavioral RED disables ONLY handoff policy after successful preparation',async()=>{
  overlay=null;const w=await world(),l=await launchOpt(w),create=fixed.create;
  const policySource=read('agent/extensions/lib/write-review-fix-policy.cjs');
  assert.equal(policySource.split("const handoff=cfg.returnAfter==='writer';").length,2);
  // One causal source mutant at the existing policy boundary; all admission,
  // ordinary producers, collectors and publication/identity gates stay intact.
  fixed.create=load('write-review-fix-policy.cjs',{'node:fs':pinFS,'./headless-patterns.cjs':policy},policySource.replace("const handoff=cfg.returnAfter==='writer';","const handoff=false;")).create;
  try{const red=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY');
   assert.equal(red.dispatches,2);assert.equal(red.completion.dispatch.reviewerReservations,1);
   assert.equal(red.completion.writeReviewFix.history[0].decision,'ELIGIBLE_FOR_INDEPENDENT_REVIEW');
   await w.closeOuter();assert.equal((await publicStatus(w,l)).details.completedWriterRef,undefined);
  }finally{fixed.create=create;}
 });
 await check('one writer, zero original reviewers, one separately requested NEW ordinary fresh reviewer',async()=>{
  // The sole source mutant removes this repair at the actual registered path.
  // Setup still succeeds; the old recheck refuses omission before any wake.
  const producerSource=read('agent/extensions/headless-coordinator/launch.cjs');
  const defaultSource='  input = { ...input, sourceRoot: input.sourceRoot || publicLiveRoot() };\n';
  assert.equal(producerSource.split(defaultSource).length,2);
  const preFix=producerSource.replace(defaultSource,''),red=await world(current,undefined,{producerSource:preFix});
  assert.equal((await run(red,'launch',{returnAfter:'writer',sourceRoot:undefined})).isError,true);
  assert.equal(red.requests.length,1);assert.equal(red.reports.at(-1).status,'ready');
  assert.deepEqual(red.counts(),{wakes:0,launches:0,hosts:0,virtualChildren:1});
  // Explicit live root worked before the repair and must keep working. Changing
  // supplied -> omitted identity refuses without burning the exact consumer.
  const explicit=await finished({}, {producerSource:preFix}, {sourceRoot:publicRequest.sourceRoot}),before=explicit.w.counts();
  assert.equal((await consumer(explicit.w,explicit.ref)).isError,true);assert.deepEqual(explicit.w.counts(),before);
  const explicitNext=await startSuccessor(explicit.w,explicit.ref,{sourceRoot:publicRequest.sourceRoot});
  assert.equal((await finalizedHost(explicit.w,explicit.w.cfg(),'UNTRUSTED_HISTORY')).completion.durableVerdict,'PASS');
  await explicit.w.closeOuter();assert.equal((await publicStatus(explicit.w,explicitNext)).details.durableVerdict,'PASS');
  const {w,l,result,ref}=await finished();const c0=plain(contract),c1=result.completion.writeReviewFix.candidate;
  assert.notEqual(c1.contract.artifacts[0].sha256,c0.artifacts[0].sha256);assert.deepEqual(result.completion.writeReviewFix.history[0].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);
  assert.equal(handoff.inputMatches(w.launchedRequests[0].completedWriterOriginal,{...plain(opt),action:'review-completed-writer',completedWriterRef:ref}),true);
  assert.doesNotThrow(()=>binding.acceptComposition(undefined,2,false,{...plain(opt),action:'launch',completedWriterRef:ref}));
  const next=await startSuccessor(w,ref);assert.notEqual(next.details.launchId,l.details.launchId);const cfg=w.cfg();
  preparedTwice(w);assert.equal(cfg.pattern,'milestone-blind-v1');assert.equal(cfg.task,brief);assert.deepEqual(plain(cfg.resolvedCompletedWriter.original.writeReviewFix),c0);assert.deepEqual(plain(cfg.blindPins),plain(c1.pins));
  assert.equal(cfg.resolvedCompletedWriter.reservation,10);assert.equal(cfg.budget.ceiling,12);
  const review=await finalizedHost(w,cfg,'UNTRUSTED_HISTORY');assert.equal(review.dispatches,1);assert.equal(review.completion.durableVerdict,'PASS');
  const fresh=sourceRecord(w,'helpers.json').results[0].standardTestOperations;assert.equal(fresh.invocationCount,1);assert.equal(handoff.freshOperations(cfg.resolvedCompletedWriter,fresh),true);
  assert.ok(!review.observations.inputs[0].includes('WRITER_HISTORY_MARKER'));assert.ok(!review.observations.system[0].includes('WRITER_HISTORY_MARKER'));
  await w.closeOuter();assert.equal((await publicStatus(w,next)).details.durableVerdict,'PASS');
  assert.equal((await consumer(w,ref)).isError,true);assert.equal(w.counts().hosts,2);
 });
 await check('omission retains five-seat qualified FAIL repair; cold new task runs its writer',async()=>{
  overlay=null;const w=await world();await run(w);const r=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY',{'review-0':{status:'FAIL'}});assert.equal(r.dispatches,5);assert.equal(r.completion.durableVerdict,'PASS');
  const cold=await finished();assert.equal(cold.result.observations.children,1);
 });
 await check('exact original authority, supplied/omitted options, ordering and reference ownership refuse without writer fallback',async()=>{
  await successorBaseline();const {w,ref}=await finished();const before=w.counts();
  for(const changes of [{task:brief+'\n'},{evidenceRoots:[]},{writeSet:[...opt.writeSet].reverse()},{writeReviewFix:{...contract,workId:'changed'}},{sourceRoot:publicRequest.sourceRoot},{returnAfter:undefined}]){let r;try{r=await consumer(w,ref,changes);}catch{r={isError:true};}assert.equal(r.isError,true);}
  assert.equal((await consumer(w,randomUUID())).isError,true);assert.deepEqual(w.counts(),before);
  const foreign=await world();assert.equal((await consumer(foreign,ref)).isError,true);assert.equal(foreign.counts().hosts,0);
  assert.equal(handoff.inputMatches(opt,{...opt,action:'review-completed-writer',completedWriterRef:ref}),true);
 });
 await check('current C1 bytes, same-byte identity, frozen test/evidence and public role/code/runtime drift refuse',async()=>{
  await successorBaseline();
  for(const mode of ['content','identity','test','evidence','roles','code','runtime']){
   const {w,ref}=await finished();
   if(mode==='content')overlay=Buffer.from('changed candidate');
   if(mode==='identity')drift='identity';if(mode==='test'||mode==='evidence'){driftFile=mode==='test'?test:evidence;drift='identity';}
   if(mode==='roles')roleDrift='shadow';if(mode==='code')publicDrift='identity';if(mode==='runtime')publicDrift='runtime';
   const r=await consumer(w,ref);assert.equal(r.isError,true,mode);assert.equal(w.counts().hosts,1);drift='';driftFile=artifact;roleDrift='';publicDrift='';
  }
 });
 await check('partial/final publications, same-byte publication identity, sanitation and overflow refuse',async()=>{
  await successorBaseline();
  for(const mode of ['missing','identity','ancestry','contradiction','sanitation','overflow','reserved']){
   const {w,ref}=await finished(),f=path.join(w.cfg().runDir,mode==='reserved'?'completion.json':'completed-writer-proposal.json');
   const bytes=w.files.get(f),pin=handoff.filePin(f);
   if(mode==='identity'||mode==='ancestry'){
    publicationDrift=mode==='identity'?f:path.dirname(f);
    const changed=handoff.filePin(f);assert.equal(changed.sha256,pin.sha256);assert.equal(w.files.get(f),bytes);
    assert.notDeepEqual(mode==='identity'?changed.identity:changed.ancestrySha256,mode==='identity'?pin.identity:pin.ancestrySha256);
   }else if(mode==='missing')w.files.delete(f);else{const v=JSON.parse(w.files.get(f));if(mode==='contradiction')v.candidateSha256='0'.repeat(64);if(mode==='sanitation')v.apiKey='unsafe';if(mode==='overflow')v.extra=Array(2050).fill('overflow');if(mode==='reserved')v.dispatch.reviewerReservations=1;w.files.set(f,JSON.stringify(v));}
   assert.equal((await consumer(w,ref)).isError,true,mode);assert.equal(w.counts().hosts,1);publicationDrift='';
  }
 });
 await check('no reference from clean helpers alone or outer lifecycle failure; once-only setup failure never restores',async()=>{
  await finished(); // successful closure/reference control for the same effects
  for(const fault of [{code:1},{unknown:true},{lifecycle:true}]){
   overlay=null;const w=await world();const l=await launchOpt(w);const result=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY');assert.equal(result.completion.completionKind,'writer-handoff');assert.equal((await publicStatus(w,l)).details.completedWriterRef,undefined);
   await w.closeOuter(fault);const lifecycle=JSON.parse(w.files.get(path.join(l.details.runDir,'launch-lifecycle.json')));
   if(fault.unknown){assert.equal(lifecycle.closure,'UNKNOWN');assert.equal(lifecycle.processTree.unknownCount,1);}
   if(fault.lifecycle){assert.equal(lifecycle.closure,'CLEAN');assert.equal(lifecycle.firstFailure.stage,'observe-completion');}
   assert.equal((await publicStatus(w,l)).details.completedWriterRef,undefined);
  }
  await successorBaseline();const setupOptions={},done=await finished({},setupOptions);setupOptions.toolFailure='python';
  const failedSetup=await consumer(done.w,done.ref);assert.equal(failedSetup.details.status,'refused');assert.equal((await consumer(done.w,done.ref)).isError,true);
 });
 await check('fresh semantic FAIL defeats old PASS; stale final PASS never hides later failed publication',async()=>{
  const done=await finished(),next=await startSuccessor(done.w,done.ref);const r=await finalizedHost(done.w,done.w.cfg(),'UNTRUSTED_HISTORY',{'successor-review':{status:'FAIL'}});assert.equal(r.completion.durableVerdict,'FAIL');await done.w.closeOuter();assert.equal((await publicStatus(done.w,next)).details.durableVerdict,'FAIL');
  assert.equal((await consumer(done.w,done.ref)).isError,true);
  // Ordinary producer qualifies the failed required test independently of the
  // fresh reviewer's semantic PASS; no final publication is injected or edited.
  const testFail=await finished(),failedNext=await startSuccessor(testFail.w,testFail.ref);
  const failedReview=await finalizedHost(testFail.w,testFail.w.cfg(),'UNTRUSTED_HISTORY',{'successor-review':{status:'PASS',outcomes:['FAIL']}});
  assert.equal(failedReview.dispatches,1);assert.equal(failedReview.completion.blindReview.semanticVerdict,'PASS');
  assert.equal(failedReview.completion.blindReview.tests.coverage.status,'FAIL');assert.equal(failedReview.completion.durableVerdict,'FAIL');
  const failedOperations=sourceRecord(testFail.w,'helpers.json').results[0].standardTestOperations;
  assert.equal(failedOperations.invocationCount,1);assert.deepEqual(failedOperations.operations.map(o=>o.status),['FAIL']);
  const failedVerdict=sourceRecord(testFail.w,'reviewer-verdict.json');
  assert.equal(failedVerdict.blindReview.semanticVerdict,'PASS');assert.equal(failedVerdict.verdict,'FAIL');
  assert.equal(sourceRecord(testFail.w,'completion.json').durableVerdict,'FAIL');
  assert.equal((await publicStatus(testFail.w,failedNext)).details.durableVerdict,'UNKNOWN');
  await testFail.w.closeOuter();assert.equal((await publicStatus(testFail.w,failedNext)).details.durableVerdict,'FAIL');
  const pass=await finished(),successor=await startSuccessor(pass.w,pass.ref);
  const review=await finalizedHost(pass.w,pass.w.cfg(),'UNTRUSTED_HISTORY');assert.equal(review.dispatches,1);assert.equal(review.completion.durableVerdict,'PASS');assert.equal(sourceRecord(pass.w,'helpers.json').results[0].standardTestOperations.invocationCount,1);
  assert.equal((await publicStatus(pass.w,successor)).details.durableVerdict,'UNKNOWN');
  await pass.w.closeOuter();assert.equal((await publicStatus(pass.w,successor)).details.durableVerdict,'PASS');
  const f=path.join(pass.w.cfg().runDir,'failed.json');pass.w.files.set(f,JSON.stringify({code:'FINAL_PUBLICATION_FAILED'}));assert.equal((await publicStatus(pass.w,successor)).details.durableVerdict,'UNKNOWN');
 });
 console.log(JSON.stringify({schemaVersion:1,groups,limits:'Synthetic source/effect proof only: no SDK/provider/native children, installed-use or transient filesystem locking proof. Outer real identity reconciliation remains parent-owned.'}));
 assert.equal(groups.filter(g=>g.status==='FAIL').length,0,'focused regression has failed groups');
})().catch(e=>{console.log(JSON.stringify({schemaVersion:1,groups}));throw e;});
`;
Function('require','__dirname',source+'\n'+tests)(require,__dirname);
