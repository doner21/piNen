'use strict';
// Item6 v1: same living outer owner only. No disk adoption or replay API.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const p=require('./headless-patterns.cjs');
const {runtimeIdentity,resolveRuntime,publicModelMetadata}=require('./runtime-freshness.cjs');
const {sanitizeWorkerValue}=require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const {isRoute}=require('./model-routes.cjs');
const CONTRACT='l2-completed-writer-v1';
const fail=()=>{throw Error('COMPLETED_WRITER_REFUSED');};
const digest=v=>createHash('sha256').update(typeof v==='string'||Buffer.isBuffer(v)?v:p.canonicalJSON(v)).digest('hex');
const equal=(a,b)=>p.canonicalJSON(a)===p.canonicalJSON(b);
function safe(v,max=262144){const s=p.canonicalJSON(v);if(typeof s!=='string'||Buffer.byteLength(s)>max||!equal(sanitizeWorkerValue(v),v))fail();return v;}
const clone=v=>JSON.parse(p.canonicalJSON(safe(v)));
// Versioned, code-owned public inputs beyond sourceIdentity's existing domain.
const FILES=Object.freeze([
 'agent/extensions/headless-coordinator/index.ts','agent/extensions/headless-coordinator/launch.cjs',
 ...['model-routes.cjs','completed-writer-handoff.cjs','write-review-fix-policy.cjs','l2-request-binding.cjs','headless-patterns.cjs','setup-check.cjs','runtime-freshness.cjs','standard-test-operations.cjs','l2-ownership-receipt.cjs'].map(n=>'agent/extensions/lib/'+n),
 'agent/extensions/subagent.ts',
 ...['prepare-coordinator.mjs','preparation-release.cjs','coordinator-l2-host.mjs','launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs','setup-check.mjs','prepared-setup.mjs','l2-helper-request-contract.mjs','frozen-runtime-layout.mjs','freeze-inputs.cjs'].map(n=>'agent/skills/headless-orchestration/scripts/'+n)
]);
function filePin(file){
 const bytes=fs.readFileSync(file),a={bytes:bytes.length,sha256:digest(bytes)},pin=p.openedArtifact(file,a);
 return {...a,canonicalPath:pin.canonicalPath,identity:pin.identity,ancestrySha256:digest(pin.ancestry)};
}
function publicCode(root){return safe({version:1,files:FILES.map(relative=>({relative,...filePin(path.join(root,relative))}))});}
function roles(runDir,expected){
 const dir=path.join(runDir,'runtime/agent/agents'),names=fs.readdirSync(dir).sort();
 if(!Array.isArray(expected)||!expected.length||!equal(names,expected.map(r=>r.name+'.json').sort())||new Set(expected.map(r=>r.name)).size!==expected.length)fail();
 return safe(expected.map(role=>{
  if(!['planner','coder','reviewer'].includes(role.name)||!isRoute(role.name,role.provider,role.model,'high')||role.skills?.length)fail();
  const file=path.join(dir,role.name+'.json'),actual=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!equal(actual,role))fail();
  return {definition:actual,pin:filePin(file)};
 }));
}
function endpoint(cfg){
 const e=cfg.completedWriterEndpoint;
 if(!e||e.schemaVersion!==1||!equal(cfg.budget,e.budget)||!equal(Object.fromEntries(['nodeExe','piCli','sdkEntry','frozenRoot','extension'].map(k=>[k,cfg[k]])),e.launchTuple)||!equal(publicCode(cfg.frozenRoot),e.publicCode)||!equal(runtimeIdentity(cfg.runtimeFreshness),e.runtime)
  ||!equal(roles(cfg.runDir,e.roles.map(r=>r.definition)),e.roles))fail();
 if(cfg.resolvedCompletedWriter)checkResolved({...cfg,sourceRoot:cfg.frozenRoot,publicModels:cfg.resolvedCompletedWriter.publicModels});
 return true;
}
function originalRequest(request){
 if(request?.action!=='launch'||request.level!==2||request.pattern!=='write-review-fix-v1'||request.returnAfter!=='writer'
  ||Object.hasOwn(request,'completedWriterRef')||['launchId','runDir','requestedHelpers','blindReview'].some(k=>Object.hasOwn(request,k)))fail();
 return clone(request);
}
function inputMatches(original,consumer){const {action,completedWriterRef,...rest}=consumer;const {action:_,...wanted}=original;return action==='review-completed-writer'&&typeof completedWriterRef==='string'&&equal(rest,wanted);}
function toBlind(input,candidate){
 // New public milestone admission must derive its own composition, not inherit
 // the original entry's internally resolved routes or fixed-pattern intent.
 const {requestedHelpers,compositionIntent,writeReviewFix,returnAfter,completedWriterRef,resolvedCompletedWriter,completedWriterOriginal,completedWriterEndpoint,...rest}=input;
 const {workId,...b}=candidate.contract;
 return {...rest,action:'launch',pattern:'milestone-blind-v1',blindReview:{...b,milestoneId:workId}};
}
function current(input,candidate){const blind=toBlind(input,candidate);p.recheckBlind(blind,candidate.pins);return true;}
function checkResolved(input){
 const r=input.resolvedCompletedWriter;if(!r)return;
 safe(r);if(r.schemaVersion!==1||r.protocol!==CONTRACT||r.originLaunchId===input.launchId||r.reservation!==10||r.ceiling!==12
  ||digest(r.original)!==r.originalInputSha256||!equal(runtimeIdentity(resolveRuntime({sourceRoot:input.sourceRoot})),r.runtime)
  ||!equal(publicCode(input.sourceRoot),r.publicCode)||!equal(publicModelMetadata(input.publicModels),r.publicModels))fail();
 originalRequest(r.original);
 const expected=toBlind({...r.original,cwd:input.cwd,evidenceRoots:input.evidenceRoots},r.candidate);
 if(input.task!==r.original.task||!equal(input.blindReview,expected.blindReview)||!equal(input.writeSet,r.original.writeSet)
  ||!equal(input.evidenceRoots,r.evidenceRoots)||input.cwd!==r.cwd||!equal(input.blindPins||r.candidate.pins,r.candidate.pins))fail();
 current(input,r.candidate);
 // Recheck original generated public definitions; historical authority is never rebased.
 if(!equal(roles(r.writerRunDir,r.writerRoles.map(x=>x.definition)),r.writerRoles))fail();
}
function operationIdentities(collection){
 if(!collection||collection.code||collection.omitted!==0||collection.overflow!==0||collection.invalidEvents!==0||collection.invocationCount!==collection.operations?.length||collection.invocationCount<1||collection.invocationCount>4)fail();
 return collection.operations.flatMap(op=>['helperCallId','toolCallId','launchId','scratch','resultPath'].map(k=>digest([k,op[k]])));
}
function freshOperations(lineage,collection){
 try{return !operationIdentities(collection).some(id=>lineage.historicalIdentities.includes(id));}catch{return false;}
}
// Validate complete publications at closure; retained original and C0 come from
// launch admission, NOT from these files. Every file is opened and pinned.
function qualify(binding,read,launchId){
 const cfg=read('run/config.json'),proposal=read('run/completed-writer-proposal.json'),summary=read('run/write-review-fix-result.json'),writer=read('run/write-0-result.json'),completion=read('run/completion.json'),helpers=read('run/helpers.json'),started=read('run/started.json'),host=read('run/host-launch.json'),prepared=read('prepared.json');
 const strip=({pid,birth,...v})=>v;
 if(![cfg,proposal,summary,writer,completion,helpers,started,host,prepared].every(Boolean))fail();
 for(const name of ['failed.json','launch-failed.json','run/failed.json','run/launch-failed.json','run/reviewer-verdict.json',...['review-0','diagnose-1','repair-1','review-1'].map(s=>'run/'+s+'-result.json')])if(read(name,false)!==null)fail();
 if(!equal(cfg.completedWriterOriginal,binding.original)||!equal(cfg.writeReviewFixPins,binding.c0)||!equal(cfg.writeReviewFix,binding.original.writeReviewFix)
  ||cfg.budget?.minimum!==7||cfg.budget.ceiling!==12||cfg.budget.maxRetries!==0||!equal(cfg.budget.logical,{planner:1,writer:2,reviewer:2})
  ||!equal(cfg.completedWriterEndpoint.publicCode,binding.publicCode)||!equal(cfg.completedWriterEndpoint.runtime,binding.runtime))fail();
 endpoint(cfg);
 const identity=v=>v.launchId===launchId&&v.pid===started.pid&&v.birth===started.birth;
 if(!Number.isSafeInteger(started.pid)||started.pid<=0||![proposal,summary,writer,completion,helpers].every(identity)||host.pid!==started.pid||typeof host.birth!=='string'
  ||summary.status!=='handoff'||summary.verdict!=='UNKNOWN'||summary.history?.length!==1||summary.stage!=='write-0'
  ||writer.decision!=='WRITER_HANDOFF_COMPLETE'||writer.executionQualified!==true||!equal(strip(writer),summary.history[0])
  ||!equal(summary.candidate,writer.candidate)||writer.inputCandidate.id!=='C0'||!equal(writer.inputCandidate.pins,binding.c0)
  ||!equal(writer.inputCandidate.contract,binding.original.writeReviewFix)||summary.candidate.id!=='C1'
  ||!p.diagnosisTests(summary.candidate.contract,writer.standardTestOperations,{cwd:cfg.cwd,helperCallId:writer.helperCallId,role:'coder'})
  ||completion.sdkSettled!==true||completion.helperPlanComplete!==true||completion.helperFailure!==false||completion.durableVerdict!=='UNKNOWN'||completion.completionKind!=='writer-handoff'
  ||!equal(completion.writeReviewFix,strip(summary))||!equal(completion.dispatch,proposal.dispatch)
  ||!Array.isArray(proposal.producerIdentities)||!proposal.producerIdentities.length||proposal.producerIdentities.length>256||new Set(proposal.producerIdentities).size!==proposal.producerIdentities.length
  ||!proposal.producerIdentities.every(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id))||!equal(proposal.producerIdentities,completion.producerIdentities)
  ||!equal(proposal.dispatch,{closed:true,active:null,reservations:1,reviewerReservations:0,seats:['write-0']})
  ||helpers.active!==null||helpers.lastFailure||helpers.results?.length!==1||helpers.results[0].decision!=='WRITER_HANDOFF_COMPLETE'
  ||!equal(helpers.results[0].standardTestOperations,writer.standardTestOperations)||helpers.helpers?.some(h=>h.agent!=='coder')
  ||proposal.summary!=='write-review-fix-result.json'||proposal.writer!=='write-0-result.json'||proposal.completion!=='completion.json'
  ||proposal.candidateSha256!==summary.candidate.pins.artifactManifestSha256||proposal.inputSha256!==digest(binding.original)
  ||!equal(proposal.endpoint,cfg.completedWriterEndpoint)||prepared.runDir!==cfg.runDir||cfg.launchId!==launchId)fail();
 current(cfg,summary.candidate);
 return {cfg,candidate:clone(summary.candidate),history:clone(writer.standardTestOperations),producerIdentities:clone(proposal.producerIdentities)};
}
module.exports={CONTRACT,FILES,digest,equal,safe,clone,publicCode,filePin,roles,endpoint,originalRequest,inputMatches,toBlind,current,checkResolved,operationIdentities,freshOperations,qualify};
