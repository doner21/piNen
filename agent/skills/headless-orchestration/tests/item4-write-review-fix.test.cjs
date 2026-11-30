'use strict';
// Finite production-source seams, synthetic model/ownership/test effects only.
// No historical groups, SDK imports, children, disk writes or cache materialization.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash,randomUUID}=require('node:crypto'),{EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream'),{StringDecoder}=require('node:string_decoder');
const {stripTypeScriptTypes}=require('node:module');
const root=path.resolve(__dirname,'../../../..'),scripts='agent/skills/headless-orchestration/scripts/';
const read=p=>fs.readFileSync(path.join(root,p),'utf8'),hash=s=>createHash('sha256').update(s).digest('hex'),plain=v=>JSON.parse(JSON.stringify(v));
const fixture='agent/skills/headless-orchestration/tests/fixtures/item4-write-review-fix-baseline/';
const artifact='agent/extensions/lib/headless-patterns.cjs',test='agent/skills/headless-orchestration/tests/item4-write-review-fix.test.cjs';
const evidence='tooling/fixture-copy.cjs',evidenceRoot=path.resolve('C:/item4-virtual-readonly-evidence');
const virtualEvidence=path.join(evidenceRoot,'fixture-copy.cjs');
const mapFile=f=>f===evidenceRoot?path.join(root,'tooling'):f===virtualEvidence?path.join(root,evidence):f;
const unmapFile=f=>f===path.join(root,'tooling')?evidenceRoot:f===path.join(root,evidence)?virtualEvidence:f;
const virtualRealpath=Object.assign(f=>unmapFile(fs.realpathSync(mapFile(f))),{native:f=>unmapFile(fs.realpathSync.native(mapFile(f)))});
const brief='Complete authority café 雪 🚀.\r\nImplement candidate and run required test.\nNamed milestone-blind-v1; Named milestone-blind-v1;\r\nNo fallback, extra scope or replay.\nComplete original owner brief:\nValidated contract:\nPhysical pins and digests:\nLiteral marker collisions remain authority — 雪.\r\n';
const manifest=(p,id)=>({id,path:p,bytes:fs.readFileSync(path.join(root,p)).length,sha256:hash(fs.readFileSync(path.join(root,p)))});
const contract={schemaVersion:1,workId:'item4',ownerBriefSha256:hash(brief),criteria:[{id:'accept',text:'Implement candidate and run required test.',artifactIds:['candidate','test'],testArtifactId:'test'}],artifacts:[manifest(artifact,'candidate'),manifest(test,'test'),manifest(evidence,'evidence')]};
const publicRequest={level:2,pattern:'write-review-fix-v1',task:brief,cwd:root,sourceRoot:path.resolve('C:/item4-virtual-live-source'),writeSet:[artifact,test],evidenceRoots:[evidenceRoot],writeReviewFix:contract};
// Evidence is absolute and read-only, outside the enumerated implementation set.
contract.artifacts[2].path=virtualEvidence;
let drift='',driftFile=artifact,overlay=null;
const descriptors=new Map();
const target=file=>path.resolve(mapFile(file))===path.resolve(root,driftFile);
function changed(s,file){if(!target(file))return s;const v=Object.create(s);if(drift==='identity')Object.defineProperty(v,'ino',{value:s.ino+1n});if(drift==='hardlink')Object.defineProperty(v,'nlink',{value:2n});if(drift==='unknown')Object.defineProperty(v,'ino',{value:0n});if(overlay&&driftFile===artifact)Object.defineProperty(v,'size',{value:BigInt(overlay.length)});return v;}
const pinFS={...fs,realpathSync:virtualRealpath,lstatSync:(f,o)=>changed(fs.lstatSync(mapFile(f),o),f),openSync(f,flags){const fd=fs.openSync(mapFile(f),flags);descriptors.set(fd,{f,pos:0});return fd;},closeSync(fd){descriptors.delete(fd);fs.closeSync(fd);},fstatSync:(fd,o)=>changed(fs.fstatSync(fd,o),descriptors.get(fd).f),readFileSync(f,...args){return overlay&&path.resolve(f)===path.resolve(root,artifact)?Buffer.from(overlay):fs.readFileSync(mapFile(f),...args);},readSync(fd,b,offset,length,position){const d=descriptors.get(fd);if(!overlay||path.resolve(d.f)!==path.resolve(root,artifact))return fs.readSync(fd,b,offset,length,position);const pos=position===null?d.pos:position,n=Math.max(0,Math.min(length,overlay.length-pos));overlay.copy(b,offset,pos,pos+n);if(position===null)d.pos+=n;return n;}};
function load(name,special={},source=read('agent/extensions/lib/'+name)){const m={exports:{}};Function('require','module','exports',source)(id=>Object.hasOwn(special,id)?special[id]:id.startsWith('node:')?require(id):require(path.resolve(root,'agent/extensions/lib',id)),m,m.exports);return m.exports;}
// Lazy circular policy import is production wiring, with only opened-file effects overlaid.
let fixed;
const policy=load('headless-patterns.cjs',{'node:fs':pinFS,'./write-review-fix-policy.cjs':new Proxy({},{get:(_t,key)=>(...args)=>fixed[key](...args)})});
fixed=load('write-review-fix-policy.cjs',{'node:fs':pinFS,'./headless-patterns.cjs':policy});
const binding=load('l2-request-binding.cjs',{'./headless-patterns.cjs':policy});
const current=load('setup-check.cjs',{'./headless-patterns.cjs':policy,'./l2-request-binding.cjs':binding,'./write-review-fix-policy.cjs':fixed});
const intent=binding.acceptComposition(undefined,2,false,publicRequest),base={...publicRequest,requestedHelpers:intent.helpers,compositionIntent:intent};
// Reuse finite whole stock admission/transport/world bodies, never old groups.
let prefix=read('agent/skills/headless-orchestration/tests/item4-review-only.test.cjs');
prefix=prefix.slice(0,prefix.indexOf('function guardFor('))
 .replace("const binding = require('../../../extensions/lib/l2-request-binding.cjs');",'')
 .replace("const policy = require('../../../extensions/lib/headless-patterns.cjs');",'')
 .replace("const current = require('../../../extensions/lib/setup-check.cjs');",'');
prefix=prefix.replace('const worldGlobals =',String.raw`worldSource=worldSource.replaceAll("if (id.endsWith('headless-patterns.cjs')) return policy;", "if (id.endsWith('write-review-fix-policy.cjs')) return fixed; if (id.endsWith('headless-patterns.cjs')) return policy;");
worldSource=worldSource.replace("if (options.oldProducer) delete api.patternContract;", "if (options.oldProducer) delete api.patternContract; if(options.oldFixedProducer) delete api.writeReviewFixContract;");
worldSource=worldSource.replace('if (options.actualPlan !== undefined) files.set(file, JSON.stringify({ ...request, plan: options.actualPlan }));', 'if(options.dropContract){const data={...request};delete data.writeReviewFix;files.set(file,JSON.stringify(data));}');
// Only producer/status and entry move to this realm; preparation keeps its
// historical DATA bridge. Never relax the real sanitizer's prototype policy.
worldSource=worldSource.replace("if (!files.has(file)) throw Error('VIRTUAL_FILE_ABSENT');", "if(options.unreadable?.has(file))throw Object.assign(Error('VIRTUAL_READ_REFUSED'),{code:'EACCES'}); if (!files.has(file)) throw Object.assign(Error('VIRTUAL_FILE_ABSENT'),{code:'ENOENT'});");
worldSource=worldSource.replace("vm.runInNewContext(read(producerFile), transportContext, { filename: producerFile });", "Function(...Object.keys(transportContext),read(producerFile))(...Object.values(transportContext));")
 .replace("vm.runInNewContext(stripTypeScriptTypes(entry, { mode: 'transform' }) + '\\nthis.install=headlessCoordinator;', entryContext);", "entryContext.install=Function(...Object.keys(entryContext),stripTypeScriptTypes(entry,{mode:'transform'})+'\\nreturn headlessCoordinator;')(...Object.values(entryContext));")
 .replace("this.emit('message', { report });", "this.emit('message', { report: plain(report) });")
 .replace('}, status: deny,','}, status: producer.status,')
 .replace('unobservedRuntime: () => ({}), withFreshness: value => value, toolBoundary: (_pi, _name, fn) => fn,','unobservedRuntime: freshness.unobservedRuntime, withFreshness: freshness.withFreshness, toolBoundary: freshness.toolBoundary,')
 .replace('    return result;\n  }\n  return { producer,', '    for(const fn of hooks.tool_execution_end||[])fn({toolName:"headless_coordinator",toolCallId,result,isError:!!result.isError},ctx);\n    let message={role:"toolResult",toolName:"headless_coordinator",toolCallId,...result};\n    for(const fn of hooks.tool_result||[]){const next=fn(message,ctx);if(next)message={...message,...next};}\n    for(const fn of hooks.message_end||[]){const next=fn({message},ctx);if(next)message=next.message;}\n    return plain(redactor.sanitizeWorkerValue(message));\n  }\n  return { producer,');
const transportStart=worldSource.indexOf('const producerFile ='),transportEnd=worldSource.indexOf('  const producer = module.exports;');
assert.ok(transportStart>=0&&transportEnd>transportStart);
worldSource=worldSource.slice(0,transportStart)+worldSource.slice(transportStart,transportEnd).replace('return { sanitizeWorkerValue };','return redactor;')+worldSource.slice(transportEnd);
const worldGlobals =`).replace('binding, policy, current, freshness,','redactor, fixed, binding, policy, current, freshness,');
const x=Function('require','__dirname','binding','policy','current','fixed',prefix+'\nreturn {world,standard,receipts,freshness,syntheticRuntime,sourceRoot,models,importsOff,sanitizeWorkerValue,deny};')(require,__dirname,binding,policy,current,fixed);
const {world,standard,receipts,freshness,syntheticRuntime,sourceRoot,importsOff,deny}=x;
const run=(w,action='launch',changes={})=>w.run(action,{...plain(publicRequest),requestedHelpers:undefined,plan:undefined,...changes});
const configured=()=>({...plain(base),launchId:'fixture-launch',task:brief,writeReviewFixPins:fixed.pin(base)});
const findings=(verdict,b=contract)=>[...b.criteria.map(c=>c.id),'owner-authority'].map(criterionId=>({criterionId,...(verdict?{verdict}:{}),reason:'Independent synthetic assessment.',citations:[{artifactId:'owner-brief',lineStart:1,lineEnd:2}]}));
function answerFrom(input,role,status='PASS'){
 const start='Physical pins and digests:\n',at=input.lastIndexOf(start);assert.ok(at>=0);const pins=JSON.parse(input.slice(at+start.length).split('\n')[0]);
 if(role==='coder')return {schemaVersion:1,contractSha256:pins.contractSha256,status:status==='BLOCKED'?'BLOCKED':'DONE',files:['candidate']};
 if(role==='planner')return {schemaVersion:1,contractSha256:pins.contractSha256,status:status==='BLOCKED'?'BLOCKED':'READY',findings:findings(),repair:status==='BLOCKED'?null:{artifactIds:['candidate'],steps:['ADVISORY_ONLY_MARKER inspect implementation']}};
 return {schemaVersion:1,contractSha256:pins.contractSha256,verdict:status,findings:findings(status)};
}
const subagent=read('agent/extensions/subagent.ts'),tooling=read('pi-orchestrator-extension/src/worker-test-tooling.ts');
const toolingArguments=Function('path','STANDARD_TEST_BINDING_FLAG',stripTypeScriptTypes(tooling.slice(tooling.indexOf('export function standardHelperToolingArguments('),tooling.indexOf('export function parseStandardTestCommand(')).replace('export function','function'),{mode:'transform'})+'\nreturn standardHelperToolingArguments;')(path,'standard-helper-test-binding');
const consumerSource=subagent.slice(subagent.indexOf('function getAssistantText('),subagent.indexOf('// History is for FAILED'))+subagent.slice(subagent.indexOf('export function createSubagentLineConsumer('),subagent.indexOf('\nasync function runSubagent('));
const createConsumer=Function(stripTypeScriptTypes(consumerSource.replace('export function','function'),{mode:'transform'})+'\nreturn createSubagentLineConsumer;')();
// Reuse the finite real event/receipt emitter from diagnosis source; only test,
// current role/helper inputs and effects are data. No policy is copied here.
const diagnosisSource=read('agent/skills/headless-orchestration/tests/item4-blind-diagnosis-repair.test.cjs');
const operationSource=diagnosisSource.slice(diagnosisSource.indexOf('function operationEvents('),diagnosisSource.indexOf('function guardFor(')).replace('evidenceRoots:[]','evidenceRoots:cfg.evidenceRoots');
const {operationEvents,collection}=Function('standard','createConsumer','root','sourceRoot','test','hash','randomUUID','path','plain','syntheticRuntime',operationSource+'\nreturn {operationEvents,collection};')(standard,createConsumer,root,sourceRoot,test,hash,randomUUID,path,plain,syntheticRuntime);
function guardFor(options={}){
 const cfg={...configured(),runDir:'/fixture/guard',runtimeFreshness:plain(syntheticRuntime),nodeExe:process.execPath,piCli:syntheticRuntime.cli,sdkEntry:'/fixture/sdk/dist/index.js',frozenRoot:sourceRoot,extension:path.join(sourceRoot,'pi-orchestrator-extension/src/index.ts')};
 const scopedRequire=id=>id.endsWith('write-review-fix-policy.cjs')?fixed:id.endsWith('headless-patterns.cjs')?policy:id.endsWith('l2-request-binding.cjs')?binding:id.endsWith('standard-test-operations.cjs')?standard:id.endsWith('runtime-freshness.cjs')?{...freshness,physical:p=>p}:require(path.resolve(root,scripts,id));
 const create=Function('require','fs','path','Buffer','process','validateRuntimeFreshness',importsOff(read(scripts+'coordinator-l2-host.mjs'))+'\nreturn createL2Guard;')(scopedRequire,fs,path,Buffer,process,deny);
 const hooks={},events=new EventEmitter(),publications=[];
 const guard=create(cfg,{beforeDispatch:options.admission|| (async()=>{}),readTask:options.readTask||(()=>brief),publish(name,value){publications.push({name,value:plain(value)});if(options.refuse===name)return undefined;if(options.throwAt===name)throw Error('PRIVATE_EXCEPTION');return {published:true,reference:name};}});
 guard.factory({events,on:(k,fn)=>{hooks[k]=fn;}});
 const call=(seat,extra={},id=seat)=>{const index=fixed.seats.indexOf(seat);return hooks.tool_call({toolName:'subagent',toolCallId:id,input:{...plain(fixed.helpers[index]),task:'UNTRUSTED_HISTORY',...extra}});};
 function finish(seat,options={}){
  const role=fixed.helpers[fixed.seats.indexOf(seat)].agent,id=options.id||seat,task=guard.state.calls.get(id)?.task;
  const launch=receipts(role,false),close=receipts(role,true);if(options.closure==='unknown')close.processTree.unknown=['unproven'];if(options.closure==='failed')close.exitCode=1;
  events.emit('subagent:ownership',launch);if(options.closure!=='missing')events.emit('subagent:ownership',close);
  const saved=Object.hasOwn(options,'collection')?options.collection:collection(cfg,{role,helper:id,innerPrefix:id,...options});
  const retained=Object.hasOwn(options,'retained')?options.retained:saved;if(retained)guard.retainStandardTests(role,id,retained);
  const text=options.text===undefined?JSON.stringify(answerFrom(task,role,options.status)):options.text;
  return hooks.message_end({message:{role:'toolResult',toolName:'subagent',toolCallId:id,isError:options.isError||false,content:[{type:'text',text}],details:{agent:role,provider:close.provider,model:close.model,runtimeFreshness:plain(syntheticRuntime),processTree:close,...(saved?{standardTestOperations:saved}:{})}}});
 }
 return {cfg,guard,call,finish,publications};
}
async function through(g,seat,options={}){assert.equal(await g.call(seat),undefined);return g.finish(seat,options);}
async function toDiagnosis(g,review={}){await through(g,'write-0');await through(g,'review-0',{status:'FAIL',...review});}
async function toFinal(g){await toDiagnosis(g);await through(g,'diagnose-1');await through(g,'repair-1');}
// Whole ordinary execute/runSubagent body from the existing finite seam. Only
// ownership effects emit synthetic role answers after inspecting actual stdin.
let ordinarySource=read('agent/skills/headless-orchestration/tests/item4-milestone-blind.test.cjs');
ordinarySource=ordinarySource.slice(ordinarySource.indexOf('function ordinaryProducer('),ordinarySource.indexOf('// Reuse whole production host/completion seam'))
 .replace('assert.equal(childOptions.windowsHide, true);',`const index=observations.children,seat=fixed.seats[index],role=fixed.helpers[index].agent;
 const roleOptions={...(options[seat]||{}),role,helper:seat,innerPrefix:seat};
 const pid=123+index*10,observerPid=pid-1,parentPid=pid-2;
 assert.equal(childOptions.windowsHide, true);`)
 .replace('const output = options.text || JSON.stringify(valid(cfg));',`const input=observations.inputs.at(-1),system=observations.system.at(-1);
 try{inspectInput(input,system,seat,cfg);options.inspect?.(input,system,seat);}catch(e){observations.inputFailure=e;}
 if(role==='coder'&&options.writerMutation)setOverlay(Buffer.concat([pinFS.readFileSync(path.join(root,artifact)),Buffer.from('\\n// virtual '+seat+' change\\n')]));
 const output=(typeof roleOptions.text==='function'?roleOptions.text(input):roleOptions.text)||JSON.stringify(answerFrom(input,role,roleOptions.status||'PASS'));`)
 .replace('operationEvents(cfg, options)','operationEvents(cfg, roleOptions)').replaceAll('options.unknownClosure','roleOptions.unknownClosure')
 .replace('attemptId: recorder.launchId','attemptId: roleOptions.executionConflict && natural ? recorder.launchId+"-conflict" : recorder.launchId')
 .replace("readdirSync: () => ['reviewer.json']","readdirSync: () => ['planner.json','coder.json','reviewer.json']")
 .replaceAll('pid: 123','pid: pid').replaceAll('rootPid: 123','rootPid: pid').replaceAll('parentPid: 122','parentPid: observerPid').replaceAll('pid: 122','pid: observerPid').replaceAll('parentPid: 121','parentPid: parentPid').replace('child.pid = 123','child.pid = pid');
function inspectInput(input,system,seat,cfg){
 const marker='\nComplete original owner brief:\n',at=input.indexOf(marker)+marker.length;
 assert.ok(at>=marker.length);assert.deepEqual(Buffer.from(input.slice(at,at+cfg.task.length)),Buffer.from(cfg.task));
 if(fixed.helpers[fixed.seats.indexOf(seat)].agent==='coder')assert.match(input,/Return ONLY strict JSON \{"contractSha256":"[a-f0-9]{64}","files":\["admitted writable implementation IDs"\],"schemaVersion":1,"status":"DONE\|BLOCKED"\}; exact keys, no prose\/fences\/duplicate decoded keys/);
 else assert.match(input,/owner-authority/);
 assert.match(system,/Return ONLY the guard-constructed strict stage JSON/);
 assert.ok(!system.includes('Publish the returned qualified role/helperCallId/toolCallId/test/launchId/resultPath/status reference.'));
 for(const secret of ['UNTRUSTED_HISTORY','REVIEW_REASON_MARKER','WRITER_HISTORY_MARKER']){assert.ok(!input.includes(secret));assert.ok(!system.includes(secret));}
 if(seat!=='repair-1')assert.ok(!input.includes('ADVISORY_ONLY_MARKER'));
 else assert.ok(input.includes('ADVISORY_ONLY_MARKER'));
 if(seat==='diagnose-1'){assert.ok(input.includes('Qualified independent review rejected this candidate.'));assert.ok(!input.includes('Canonical validated diagnosis'));}
}
const ordinaryGlobals={require,assert,fs,path,root,subagent,stripTypeScriptTypes,EventEmitter,PassThrough,hash,StringDecoder,randomUUID,freshness,syntheticRuntime,toolingArguments,standard,x,operationEvents,fixed,answerFrom,inspectInput,pinFS,artifact,Buffer,plain,deny,setOverlay:v=>{overlay=v;}};
const ordinaryProducer=Function(...Object.keys(ordinaryGlobals),'return ('+ordinarySource+');')(...Object.values(ordinaryGlobals));
// Whole host SDK effect seam; scripted dispatch obeys the ACTUAL final guard
// notice, never seeds guard state or substitutes a policy transition machine.
let hostSource=diagnosisSource.slice(diagnosisSource.indexOf('async function finalizedHost('),diagnosisSource.indexOf('// Called from actual ordinary stdin'));
hostSource=hostSource.replace("if(cfg.pattern==='blind-diagnosis-repair-v1' && !options.captureOnly)assertHostHandoff(hostInput,cfg);","assert.ok(text.includes('Named write-review-fix-v1 ONLY')); assert.ok(text.includes(JSON.stringify(cfg.writeReviewFix)));")
 .replace('subscribe:()=>()=>{},', 'subscribe:fn=>{session.activity=fn;return ()=>{delete session.activity;};},')
 .replace('if(options.inputOnly)return;', 'if(options.inputOnly)return;session.activity({type:"agent_start"});')
 .replace('for(const route of cfg.requestedHelpers){','for(const [index,route] of cfg.requestedHelpers.entries()){')
 .replace("const result=await tools.subagent.execute(toolCallId,input,undefined,undefined,{cwd:root,mode:'json'});", 'session.activity({type:"tool_execution_start",toolName:"subagent"});const result=await tools.subagent.execute(toolCallId,input,undefined,undefined,{cwd:root,mode:"json"});session.activity({type:"tool_execution_end",toolName:"subagent",isError:!!result.isError});')
 .replace('},waitForIdle:async()=>{},', '},waitForIdle:async()=>{session.activity({type:"agent_settled"});},')
 .replace('toolCallId=route.agent','toolCallId=fixed.seats[index]')
 // Focused opt-in only: perturb SDK event content, then require the REAL
 // boundary's saved finalized result to restore it before the guard consumes it.
 .replace('let finalizedResult={...result};', 'let finalizedResult={...result};if(options.applyToolResultTransforms){options.inspectProduced(result,toolCallId);finalizedResult={...finalizedResult,content:[{type:"text",text:"SYNTHETIC_UNTRUSTED_TOOL_EVENT"}],details:{}};}')
 .replace("let message={role:'toolResult'", "if(options.applyToolResultTransforms)options.inspectRestored(result,finalizedResult,toolCallId);let message={role:'toolResult'")
 .replace('w.files.set(p,String(v));', `if(options.failPreAnswerPublication&&!publicationRefused&&path.basename(p)==='helpers.json'){const value=JSON.parse(v);if(value.results.length===1&&value.helpers.some(h=>h.toolCallId==='review-0'&&h.stage==='closure')){publicationRefused=true;throw Error('PRIVATE_PRE_ANSWER_PUBLICATION');}}w.files.set(p,String(v));`)
 .replace('messages.push(message);if(message.isError)break;','messages.push(message);if(message.isError)break;const notice=JSON.parse(message.content.at(-1).text.slice("L2 guard decision: ".length));if(!notice.nextSeat)break;')
 .replace("if(options.failFinalSummary && path.basename(p)==='diagnosis-repair-result.json' && JSON.parse(v).stage==='reviewer')", "if(options.failFinalSummary && path.basename(p)==='write-review-fix-result.json' && JSON.parse(v).status==='terminal')")
 .replace("assert.equal(w.files.has(path.join(cfg.runDir,'failed.json')),!!options.failFinalSummary,JSON.stringify(hostFailure));", "if(!options.failFinalSummary)assert.equal(w.files.has(path.join(cfg.runDir,'failed.json')),false,JSON.stringify(hostFailure));")
 .replace("id=>id.endsWith('headless-patterns.cjs')?dispatchPolicy:","id=>id.endsWith('write-review-fix-policy.cjs')?fixed:id.endsWith('headless-patterns.cjs')?dispatchPolicy:");
const helperContractFrom=source=>Function(importsOff(source)+'\nreturn {L2_HELPER_REQUEST_CONTRACT};')();
const hostGlobals={require,assert,fs,path,root,EventEmitter,freshness,scripts,read,importsOff,ordinaryProducer,policy,binding,standard,x,brief,intent,plain,syntheticRuntime,performance,Buffer,fixed,helperContractFrom};
const finalizedHost=Function(...Object.keys(hostGlobals),'return ('+hostSource+');')(...Object.values(hostGlobals));
const redactor=require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const publicStatus=async(w,l)=>{const result=await w.run('status',{level:undefined,task:undefined,cwd:undefined,sourceRoot:undefined,writeSet:undefined,evidenceRoots:undefined,requestedHelpers:undefined,plan:undefined,runDir:l.details.runDir,launchId:l.details.launchId});assert.notEqual(result.isError,true);return result;};
const sourceRecord=(w,name)=>JSON.parse(w.files.get(path.join(w.cfg().runDir,name)));
const withoutIdentity=({pid,birth,...data})=>data;
const strings=v=>typeof v==='string'?1:v&&typeof v==='object'?Object.values(v).reduce((n,x)=>n+strings(x),0):0;
async function compactStatus(w,l,terminal){
 const summary=sourceRecord(w,'write-review-fix-result.json'),completion=sourceRecord(w,'completion.json'),verdict=sourceRecord(w,'reviewer-verdict.json');
 assert.deepEqual(withoutIdentity(summary),completion.writeReviewFix);
 for(const r of [summary,completion,verdict]){assert.equal(r.launchId,l.details.launchId);assert.equal(r.pid,summary.pid);assert.equal(r.birth,summary.birth);assert.deepEqual(plain(redactor.sanitizeWorkerValue(r)),r);}
 assert.equal(verdict.contractSha256,summary.history.at(-1).contractSha256);assert.equal(verdict.candidateSha256,summary.candidate.pins.artifactManifestSha256);
 if(summary.history.length===5){
  const candidates=[summary.candidate,...summary.history.flatMap(r=>[r.inputCandidate,r.candidate])];assert.equal(candidates.length*2,22);
  assert.ok(candidates.reduce((n,c)=>n+strings(c.pins),0)*2>=2134,'actual expanded pins alone exceed unchanged 2048-string bound');
  assert.equal(redactor.sanitizeWorkerValue({writeReviewFix:summary,modelSettlement:completion}).publicationPrivacy,'incomplete');
 }
 const preparation=JSON.parse(w.files.get(path.join(l.details.runDir,'preparer-started.json'))),activity=sourceRecord(w,'activity.json');
 assert.equal(preparation.work,'[WITHHELD]');assert.equal(preparation.phase,'preparation');assert.equal(preparation.launchId,l.details.launchId);
 assert.equal(activity.work,'[WITHHELD]');assert.equal(activity.eventType,'agent_settled');assert.equal(activity.activeHelper,false);assert.deepEqual(activity.succeededRoles,summary.history.map(r=>r.seat));
 for(const record of [preparation,activity])assert.deepEqual(plain(redactor.sanitizeWorkerValue(record)),record);
 const result=await publicStatus(w,l),status=result.details;
 assert.equal(status.durableVerdict,terminal);assert.equal(status.publicationPrivacy,undefined);assert.match(status.cleanup.wholeLaunch,/unknown/);
 assert.equal(status.writeReviewFix.verdict,terminal);assert.equal(status.writeReviewFix.firstReviewVerdict,summary.firstReviewVerdict);assert.equal(status.writeReviewFix.stage,summary.stage);
 assert.equal(status.writeReviewFix.candidateSha256,summary.candidate.pins.artifactManifestSha256);assert.equal(status.writeReviewFix.contractSha256,verdict.contractSha256);
 assert.deepEqual(status.writeReviewFix.history.map(r=>r.seat),summary.history.map(r=>r.seat));
 for(const [i,row]of summary.history.entries()){
  const compact=status.writeReviewFix.history[i];assert.equal(compact.executionQualified,row.executionQualified);assert.equal(compact.decision,row.decision);assert.equal(compact.helperCallId,row.helperCallId);
  assert.equal(compact.verdict,row.answer.verdict||null);assert.equal(compact.status,row.answer.status||null);
  assert.equal(compact.standardTestOperations.invocationCount,row.standardTestOperations.invocationCount);
  assert.deepEqual(compact.standardTestOperations.operations,row.standardTestOperations.operations.map(o=>Object.fromEntries(['operation','role','helperCallId','toolCallId','test','launchId','resultPath','status','stage','code'].map(k=>[k,o[k]]))));
 }
 const details=status.detailRecords;assert.equal(details.launchId,l.details.launchId);assert.equal(details.pid,summary.pid);assert.equal(details.birth,summary.birth);assert.equal(details.runDir,w.cfg().runDir);
 assert.deepEqual(details.seats,summary.history.map(r=>({seat:r.seat,record:r.seat+'-result.json'})));
 for(const key of ['summary','completion','verdict','helpers'])assert.equal(details[key],{summary:'write-review-fix-result.json',completion:'completion.json',verdict:'reviewer-verdict.json',helpers:'helpers.json'}[key]);
 assert.ok(!JSON.stringify(result).includes('"inputCandidate":'));assert.ok(!JSON.stringify(result).includes('ancestry'));assert.equal(status.modelSettlement.writeReviewFix,undefined);
 let again=plain(result);for(let i=0;i<3;i++){again=plain(redactor.sanitizeWorkerValue(again));assert.deepEqual(again,result);}
 return status;
}
const groups=[],failures=[];
async function check(name,fn){try{await fn();groups.push({name,status:'PASS'});}catch(e){failures.push(name);groups.push({name,status:'FAIL',code:e.code||'ASSERTION_FAILED',detail:String(e.message).split('\n')[0].slice(0,220),location:String(e.stack).split('\n').filter(s=>/^\s+at /.test(s)).slice(0,3).map(s=>s.trim())});}finally{drift='';driftFile=artifact;overlay=null;}}
(async()=>{
 assert.equal(process.argv.length,2);
 await check('causal exact pre-edit missing selector; existing registered control works before wake',async()=>{
  const expected={'index.ts':[17212,'8f51b75db3f4d0e01f923c6d7f81d8c6b7869577bc7ed219d185119c94c22ccb'],'headless-patterns.cjs':[40740,'f65872d9355f616b55023ac7d2079a1ba5ab3bbf2a7a935f9167f8e4ef2d6728'],'l2-request-binding.cjs':[4162,'514b8f3d156d6cde803c18aa61be388e533a4f15b1b240db54b97560f3c13efa']};
  const copy=require('../../../../tooling/fixture-copy.cjs'),pairs=Object.keys(expected).map(n=>copy.pair(path.join(root,n==='index.ts'?'agent/extensions/headless-coordinator/index.ts':'agent/extensions/lib/'+n),path.join(root,fixture,n)));assert.equal(copy.verify(pairs).files,3);
  for(const r of pairs){const b=fs.readFileSync(r.fixture),[size,sha]=expected[path.basename(r.fixture)];assert.equal(b.length,size);assert.equal(hash(b),sha);}
  const oldPolicy=load('headless-patterns.cjs',{},read(fixture+'headless-patterns.cjs')),oldBinding=load('l2-request-binding.cjs',{'./headless-patterns.cjs':oldPolicy},read(fixture+'l2-request-binding.cjs'));
  const w=await world(current,undefined,{entrySource:read(fixture+'index.ts'),entryBinding:oldBinding});assert.equal((await w.run('dry-run',{pattern:'review-only-v1',requestedHelpers:undefined,plan:undefined,reviewChecks:[{id:'control',requirement:'Inspect',references:[artifact]}]})).details.status,'ready');
  const before=w.counts();await assert.rejects(()=>run(w),/HEADLESS_COORDINATOR_REFUSED/);assert.deepEqual(w.counts(),before);assert.equal(before.wakes,0);assert.doesNotThrow(()=>binding.acceptComposition(undefined,2,false,publicRequest));
 });
 let green,launch;
 await check('registered entry BOTH transports fresh full stock admission budget12 generated roles',async()=>{
  green=await world();launch=await run(green);assert.deepEqual(green.counts(),{wakes:1,launches:1,hosts:1,virtualChildren:2},JSON.stringify(green.diagnostics()));assert.deepEqual(green.admissions.map(a=>a.status),['PASS','PASS']);
  for(const r of [...green.requests,...green.launchedRequests]){assert.equal(r.task,brief);assert.deepEqual(r.writeReviewFix,contract);assert.deepEqual(r.requestedHelpers,plain(fixed.helpers));assert.deepEqual(r.writeSet,publicRequest.writeSet);assert.deepEqual(r.evidenceRoots,[evidenceRoot]);}
  const cfg=green.cfg();assert.deepEqual(cfg.writeReviewFixPins,plain(fixed.pin(base)));assert.deepEqual(plain(cfg.budget.logical),{planner:1,writer:2,reviewer:2});assert.equal(cfg.budget.minimum,7);assert.equal(cfg.budget.ceiling,12);assert.equal(cfg.budget.maxRetries,0);
  for(const role of ['planner','coder','reviewer']){const def=JSON.parse(green.files.get(path.join(cfg.runDir,'runtime/agent/agents/'+role+'.json')));assert.equal(def.model,role==='coder'?'gpt-6.1-sol':'gpt-6-astra');assert.deepEqual(def.tools,role==='coder'?['read','bash','edit','write','grep','find','ls']:['read','bash','grep','find','ls']);}
  const literal=green.files.get(cfg.commandFile),file=path.join(cfg.runDir,'config.json');for(const [from,to]of [['--max-retries 0','--max-retries 1'],['--no-force-kill',''],['--planner-count 1','--planner-count 0'],['--verifier-model gpt-6-astra:high','--verifier-model gpt-6.1-sol:high']]){green.files.set(cfg.commandFile,literal.replace(from,to));assert.throws(()=>green.validateConfig(file));}green.files.set(cfg.commandFile,literal);assert.equal(green.validateConfig(file).cfg.pattern,publicRequest.pattern);
 });
 await check('actual ordinary argv/system/stdin -> retained collector -> TWO-seat PASS -> publication completion status',async()=>{
  const result=await finalizedHost(green,green.cfg(),'UNTRUSTED_HISTORY',{writerMutation:true,'write-0':{outcomes:['FAIL','PASS']}});assert.equal(result.dispatches,2);assert.equal(result.completion.durableVerdict,'PASS');assert.equal(result.completion.helperPlanComplete,true);assert.deepEqual(result.completion.writeReviewFix.history.map(r=>r.seat),['write-0','review-0']);assert.deepEqual(result.completion.writeReviewFix.history[0].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);assert.equal(result.completion.writeReviewFix.history[1].standardTestOperations.invocationCount,1);
  for(const argv of result.observations.argv){assert.ok(argv.includes('--no-session'));assert.ok(argv.includes('--append-system-prompt'));}
  await compactStatus(green,launch,'PASS');
 });
 await check('qualified review FAIL -> blind diagnosis -> ONE repair -> fresh final PASS FIVE seats; exact authority and independent inputs',async()=>{
  async function exercise(marker){overlay=null;const w=await world();const l=await run(w);const result=await finalizedHost(w,w.cfg(),marker,{writerMutation:true,'review-0':{status:'FAIL',outcomes:['FAIL'],text:input=>{const v=answerFrom(input,'reviewer','FAIL');v.findings[0].reason='REVIEW_REASON_MARKER';return JSON.stringify(v);}},'repair-1':{outcomes:['FAIL','PASS']}});assert.equal(result.dispatches,5);assert.equal(result.completion.durableVerdict,'PASS');assert.equal(result.completion.helperPlanComplete,true);const state=result.completion.writeReviewFix;assert.equal(state.firstReviewVerdict,'FAIL');assert.deepEqual(state.history.map(r=>r.seat),fixed.seats);assert.deepEqual(state.history.map(r=>r.standardTestOperations.invocationCount),[1,1,0,2,1]);assert.notEqual(state.history[0].inputCandidate.pins.artifactManifestSha256,state.history[0].candidate.pins.artifactManifestSha256);assert.notEqual(state.history[3].inputCandidate.pins.artifactManifestSha256,state.history[3].candidate.pins.artifactManifestSha256);await compactStatus(w,l,'PASS');return result;}
  const a=await exercise('UNTRUSTED_HISTORY'),b=await exercise('DIFFERENT_COORDINATOR_THEORY');assert.deepEqual(a.observations.inputs,b.observations.inputs);assert.deepEqual(a.observations.system,b.observations.system);
 });
 await check('final FAIL terminal no sixth; first semantic PASS contradicted by test FAIL is terminal not repair',async()=>{
  const g=guardFor();await toFinal(g);await through(g,'review-1',{status:'FAIL',outcomes:['FAIL']});assert.equal(g.guard.state.reviewerVerdict,'FAIL');assert.equal(g.guard.state.writeReviewFix.history.length,5);for(const s of fixed.seats)assert.ok((await g.call(s,{},'again-'+s)).block);g.guard.finalizePublication();assert.equal(g.guard.state.reviewerVerdict,'FAIL');
  const h=guardFor();await through(h,'write-0');await through(h,'review-0',{outcomes:['FAIL']});assert.equal(h.guard.state.reviewerVerdict,'FAIL');assert.ok((await h.call('diagnose-1')).block);
  const w=await world();const l=await run(w);const terminal=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY',{'review-0':{status:'FAIL'},'review-1':{status:'FAIL'}});assert.equal(terminal.dispatches,5);assert.equal(terminal.completion.durableVerdict,'FAIL');await compactStatus(w,l,'FAIL');
 });
 await check('out-of-order duplicate concurrent wrong-route and sixth field refusal; immutable scope runtime and authority',async()=>{
  const g=guardFor();for(const s of ['review-0','diagnose-1','review-1'])assert.ok((await g.call(s)).block);for(const extra of [{model:'gpt-6-astra'},{provider:'other'},{thinkingLevel:'low'},{seat:'write-0'},{cwd:root}])assert.ok((await g.call('write-0',extra)).block);await through(g,'write-0');assert.ok((await g.call('write-0',{},'new-writer')).block);assert.ok((await g.call('review-0',{},'write-0')).block);
  let release;const gate=new Promise(r=>{release=r;}),racing=guardFor({admission:()=>gate});const pending=racing.call('write-0');assert.ok((await racing.call('write-0',{},'parallel')).block);release();assert.equal(await pending,undefined);
  for(const change of [h=>h.cfg.task+='changed',h=>h.cfg.writeSet.push('extra'),h=>h.cfg.writeReviewFix.criteria[0].text='new acceptance',h=>h.cfg.runtimeFreshness.sourceSha256='drift']){const h=guardFor();change(h);assert.ok((await h.call('write-0')).block);}
  const h=guardFor();await h.call('write-0');const c=h.guard.state.calls.get('write-0');const params={...fixed.helpers[0],task:c.task,...plain(h.guard.boundary)};assert.equal(h.guard.authorizeProducer('write-0',params).task,c.task);assert.throws(()=>h.guard.authorizeProducer('write-0',{...params,task:'replaced'}));
 });
 await check('strict sanitized answer digest/citations/keys/limits; known first FAIL survives UNKNOWN/BLOCKED',async()=>{
  const g=guardFor();await through(g,'write-0');await g.call('review-0');const good=JSON.stringify(answerFrom(g.guard.state.calls.get('review-0').task,'reviewer'));
  const bad=[good.replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'),good.replace('"verdict":"PASS"','"verdict":"PASS","ver\\u0064ict":"PASS"'),'prose '+good,'```json\n'+good+'\n```','{}'];
  for(const modify of [v=>v.extra=1,v=>v.contractSha256='0'.repeat(64),v=>v.findings.pop(),v=>v.findings[0].citations[0].lineEnd=999999,v=>v.findings[0].reason='雪'.repeat(1366)]){const h=guardFor();await through(h,'write-0');await h.call('review-0');const v=answerFrom(h.guard.state.calls.get('review-0').task,'reviewer');modify(v);h.finish('review-0',{text:JSON.stringify(v)});assert.equal(h.guard.state.reviewerVerdict,'UNKNOWN');assert.ok((await h.call('diagnose-1')).block);}
  for(const text of bad){const h=guardFor();await through(h,'write-0');await h.call('review-0');h.finish('review-0',{text});assert.equal(h.guard.state.reviewerVerdict,'UNKNOWN');}
  for(const options of [{closure:'unknown'},{isError:true},{retained:null},{collection:null},{outcomes:[]},{mutate:r=>{r.runner.joined=false;}}]){const h=guardFor();await through(h,'write-0');await through(h,'review-0',{status:'FAIL',...options});assert.equal(h.guard.state.writeReviewFix.firstReviewVerdict,'FAIL');assert.equal(h.guard.state.reviewerVerdict,'UNKNOWN');assert.ok((await h.call('diagnose-1')).block);}
  const h=guardFor();await toDiagnosis(h);await through(h,'diagnose-1',{status:'BLOCKED'});assert.equal(h.guard.state.writeReviewFix.firstReviewVerdict,'FAIL');assert.ok((await h.call('repair-1')).block);
 });
 await check('frozen acceptance test/evidence C0/C1/C2 read-only continuity identities and post-review PASS drift refuse',async()=>{
  for(const file of [test,evidence]){const g=guardFor();await g.call('write-0');driftFile=file;drift='identity';g.finish('write-0');assert.ok((await g.call('review-0')).block);drift='';}
  driftFile=artifact;for(const mode of ['hardlink','unknown']){drift=mode;assert.throws(()=>fixed.pin(base));}drift='';
  const g=guardFor();await through(g,'write-0');drift='identity';assert.ok((await g.call('review-0')).block);drift='';
  const h=guardFor();await toDiagnosis(h);await h.call('diagnose-1');drift='identity';h.finish('diagnose-1');assert.ok((await h.call('repair-1')).block);assert.equal(h.guard.state.writeReviewFix.firstReviewVerdict,'FAIL');drift='';
  const end=guardFor();await through(end,'write-0');await through(end,'review-0');assert.equal(end.guard.state.reviewerVerdict,'PASS');drift='identity';end.guard.finalizePublication();assert.equal(end.guard.state.reviewerVerdict,'UNKNOWN');
 });
 await check('retained producer qualification missing forged extra fifth operation cross-seat IDs closure/transport faults cannot advance',async()=>{
  for(const options of [{outcomes:['FAIL']},{outcomes:[]},{retained:null},{collection:null},{outcomes:['FAIL','FAIL','FAIL','FAIL','PASS']},{closure:'missing'},{closure:'failed'},{isError:true},{mutate:r=>{r.strictResult.launchId='forged';}},{mutate:r=>{r.test=path.resolve(root,'unauthorized.cjs');r.requestedTest=r.test;}},{mutate:r=>{r.syntax.joined=false;}}]){const g=guardFor();await through(g,'write-0',options);assert.ok((await g.call('review-0')).block);assert.equal(g.guard.state.results.length,1);}
  const g=guardFor();await through(g,'write-0',{outcomes:['FAIL','PASS'],innerPrefix:'shared'});await through(g,'review-0',{status:'FAIL',innerPrefix:'shared'});assert.equal(g.guard.state.results[0].standardTestOperations.code,'INNER_CALL_ID_REUSED');assert.equal(g.guard.state.results[1].standardTestOperations.code,'INNER_CALL_ID_REUSED');assert.equal(g.guard.state.writeReviewFix.firstReviewVerdict,'FAIL');assert.ok((await g.call('diagnose-1')).block);
  const h=guardFor();await toDiagnosis(h);await through(h,'diagnose-1',{outcomes:['PASS']});assert.ok((await h.call('repair-1')).block);
  const r=guardFor();await through(r,'write-0');await through(r,'review-0',{outcomes:['PASS','PASS']});assert.equal(r.guard.state.reviewerVerdict,'UNKNOWN');
 });
 await check('publication confirms eligibility; stale PASS cannot establish status after summary/completion failure',async()=>{
  for(const name of ['write-0-result.json','write-review-fix-result.json']){const g=guardFor({refuse:name});await through(g,'write-0');assert.ok((await g.call('review-0')).block);}
  const g=guardFor({throwAt:'review-0-result.json'});await through(g,'write-0');await through(g,'review-0',{status:'FAIL'});assert.ok((await g.call('diagnose-1')).block);assert.equal(g.guard.state.writeReviewFix.firstReviewVerdict,'FAIL');
  const unreadable=new Set(),w=await world(current,undefined,{unreadable});const l=await run(w);const result=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY');assert.equal(result.completion.durableVerdict,'PASS');
  const savedFiles=new Map(w.files),restore=()=>{unreadable.clear();w.files.clear();for(const [p,v]of savedFiles)w.files.set(p,v);};
  const baseline=async()=>{restore();await compactStatus(w,l,'PASS');};
  await baseline();
  const unknown=async()=>assert.equal((await publicStatus(w,l)).details.durableVerdict,'UNKNOWN');
  for(const name of ['write-review-fix-result.json','completion.json','reviewer-verdict.json','write-0-result.json','review-0-result.json']){await baseline();w.files.delete(path.join(w.cfg().runDir,name));await unknown();restore();}
  const mutate=(name,fn)=>{const file=path.join(w.cfg().runDir,name),v=JSON.parse(w.files.get(file));fn(v);w.files.set(file,JSON.stringify(v));};
  for(const [name,fn]of [
   ['completion.json',v=>v.sdkSettled=false],['completion.json',v=>v.helperPlanComplete=false],['completion.json',v=>v.helperFailure=true],
   ['completion.json',v=>v.writeReviewFix.firstReviewVerdict='FAIL'],['completion.json',v=>v.launchId='stale'],
   ['reviewer-verdict.json',v=>v.pid++],['reviewer-verdict.json',v=>v.birth='stale'],['reviewer-verdict.json',v=>v.launchId='stale'],
   ['write-review-fix-result.json',v=>v.pid++],['write-review-fix-result.json',v=>v.birth='stale'],['write-review-fix-result.json',v=>v.launchId='stale'],
   ['reviewer-verdict.json',v=>v.candidateSha256='0'.repeat(64)],['reviewer-verdict.json',v=>v.contractSha256='0'.repeat(64)],
   ['write-0-result.json',v=>v.helperCallId='conflict'],['started.json',v=>v.pid++],['started.json',v=>v.birth='stale'],
  ]){await baseline();mutate(name,fn);await unknown();restore();}
  for(const fn of [v=>v.history.reverse(),v=>v.history[0].executionQualified=false,v=>v.history[0].decision='TERMINAL_PASS',v=>v.stage='review-1']){
   await baseline();mutate('write-review-fix-result.json',fn);const summary=withoutIdentity(sourceRecord(w,'write-review-fix-result.json'));mutate('completion.json',v=>v.writeReviewFix=summary);await unknown();restore();
  }
  // This value is actually retained as candidateId by the compact projection;
  // a private label in ANY dropped complete record must withhold its echo too.
  const echo=sourceRecord(w,'write-review-fix-result.json').candidate.id;
  for(const name of ['write-review-fix-result.json','completion.json','reviewer-verdict.json','write-0-result.json','helpers.json','activity.json']){
   for(const fn of [v=>{v.apiKey=echo;},v=>{v.extra='apiKey='+echo+' echo '+echo;},v=>{v.publicationPrivacy='incomplete';},v=>{v.extra='[WITHHELD]';},v=>{v.work='[WITHHELD]';v.extra=echo;},v=>{v.extra=Array.from({length:2050},()=>echo);}]){
    await baseline();mutate(name,fn);const launchFile=path.join(l.details.runDir,'launch.json'),owned=JSON.parse(w.files.get(launchFile));owned.echo=echo;w.files.set(launchFile,JSON.stringify(owned));
    const result=await publicStatus(w,l);assert.equal(result.details.durableVerdict,'UNKNOWN');assert.equal(result.details.code,'STATUS_PUBLICATION_REFUSED');assert.ok(!JSON.stringify(result).includes(echo));restore();
   }
  }
  for(const [directory,names]of [[l.details.runDir,['prepare-identity.json','preparer-started.json','prepare-bridge-started.json','prepare-bridge-closed.json','preparer-completed.json','launcher-closed.json']],
   [w.cfg().runDir,['launch-bridge-started.json','launch-bridge-closed.json','command-result.json','smoke-result.json']]]){
   for(const name of names){await baseline();const file=path.join(directory,name),record=w.files.has(file)?JSON.parse(w.files.get(file)):{};record.apiKey=echo;w.files.set(file,JSON.stringify(record));const result=await publicStatus(w,l);assert.equal(result.details.durableVerdict,'UNKNOWN');assert.equal(result.details.code,'STATUS_PUBLICATION_REFUSED');assert.ok(!JSON.stringify(result).includes(echo));restore();}
  }
  // Every mutation begins with the same demonstrated successful production
  // preparation/activity/status baseline, not an already-refusing fixture.
  for(const [directory,names]of [[l.details.runDir,['preparer-started.json','prepared.json','preparer-completed.json']],
   [w.cfg().runDir,['activity.json','completion.json','write-review-fix-result.json','reviewer-verdict.json','write-0-result.json','helpers.json','failed.json','diagnose-1-result.json']]]){
   for(const name of names){const file=path.join(directory,name);
    for(const bad of ['unreadable','malformed','null','array','string']){
     await baseline();
     if(bad==='unreadable'){if(!w.files.has(file))w.files.set(file,'{}');unreadable.add(file);}
     else w.files.set(file,{malformed:'{"unfinished":',null:'null',array:'[]',string:'"wrong shape"'}[bad]);
     const refusal=await publicStatus(w,l);assert.equal(refusal.details.durableVerdict,'UNKNOWN',name+' '+bad);assert.equal(refusal.details.code,'STATUS_PUBLICATION_REFUSED');assert.equal(refusal.details.writeReviewFix,undefined);
    }
   }
  }
  for(const [directory,name,fn]of [
   [l.details.runDir,'preparer-started.json',v=>v.work='[WITHHELD_UNAVAILABLE]'],
   [l.details.runDir,'preparer-started.json',v=>v.phase='other'],
   [l.details.runDir,'preparer-started.json',v=>v.apiKey=echo],
   [l.details.runDir,'preparer-started.json',v=>v.extra='[WITHHELD]'],
   [l.details.runDir,'preparer-started.json',v=>v.work={value:'[WITHHELD]'}],
   [l.details.runDir,'preparer-started.json',v=>v.extra=Array.from({length:2050},()=>echo)],
   [w.cfg().runDir,'activity.json',v=>v.work='[REDACTED]'],
   [w.cfg().runDir,'activity.json',v=>v.succeededRoles={}],
   [w.cfg().runDir,'activity.json',v=>v.activeHelper='false'],
   [w.cfg().runDir,'activity.json',v=>v.toolName='unexpected'],
   [w.cfg().runDir,'activity.json',v=>v.launchId='stale'],
   [w.cfg().runDir,'activity.json',v=>v.pid++],
   [w.cfg().runDir,'helpers.json',v=>v.helpers={}],
   [w.cfg().runDir,'helpers.json',v=>v.helpers=[null]],
  ]){await baseline();const file=path.join(directory,name),v=JSON.parse(w.files.get(file));fn(v);w.files.set(file,JSON.stringify(v));const refusal=await publicStatus(w,l);assert.equal(refusal.details.durableVerdict,'UNKNOWN');assert.equal(refusal.details.code,'STATUS_PUBLICATION_REFUSED');assert.ok(!JSON.stringify(refusal).includes(echo));}
  await baseline();w.files.set(path.join(w.cfg().runDir,'diagnose-1-result.json'),JSON.stringify(sourceRecord(w,'write-0-result.json')));await unknown();restore();
  await baseline();w.files.delete(path.join(l.details.runDir,'request.json'));await unknown();restore();
  // Unsupported/incomplete graphs must not become valid by cloning first.
  assert.equal(redactor.sanitizeWorkerValue(new Map()).publicationPrivacy,'incomplete');
  let invoked=false;const accessor={get value(){invoked=true;return echo;}};assert.equal(redactor.sanitizeWorkerValue(accessor).publicationPrivacy,'incomplete');assert.equal(invoked,false);
  for(const [directory,name]of [[w.cfg().runDir,'failed.json'],[w.cfg().runDir,'launch-failed.json'],[l.details.runDir,'failed.json'],[l.details.runDir,'launch-failed.json']]){await baseline();w.files.set(path.join(directory,name),JSON.stringify({launchId:l.details.launchId,code:'PUBLICATION_FAILED'}));await unknown();restore();}
  await baseline();mutate('helpers.json',v=>v.lastFailure={code:'PUBLICATION_FAILED'});await unknown();restore();
  const rejected=await world();const r=await run(rejected);const noVerdict=await finalizedHost(rejected,rejected.cfg(),'UNTRUSTED_HISTORY',{refuseReviewerPublication:true});assert.equal(noVerdict.completion.durableVerdict,'UNKNOWN');assert.equal((await publicStatus(rejected,r)).details.durableVerdict,'UNKNOWN');
  const refused=await world();const f=await run(refused);await finalizedHost(refused,refused.cfg(),'UNTRUSTED_HISTORY',{failFinalSummary:true});assert.equal((await publicStatus(refused,f)).details.durableVerdict,'UNKNOWN');
 });
 await check('strict DATA scope existing files unchanged required test setup/dry-run fresh capability',async()=>{
  for(const change of [{requestedHelpers:plain(fixed.helpers)},{plan:'{}'},{diagnosisRepair:{}},{blindReview:{}},{reviewChecks:[]},{smokeChecks:[]},{fixtureWrites:[]},{testWrites:[]},{runtime:{}},{argv:[]},{writeSet:['agent/**']},{writeSet:[artifact,test,'new.cjs']},{writeReviewFix:{...contract,extra:1}},{writeReviewFix:{...contract,ownerBriefSha256:'0'.repeat(64)}},{writeReviewFix:{...contract,criteria:[{...contract.criteria[0],testArtifactId:undefined}]}}]){const w=await world();await assert.rejects(()=>run(w,'launch',change));assert.equal(w.counts().wakes,0);}
  const old=await world(current,undefined,{oldFixedProducer:true});await assert.rejects(()=>run(old));assert.equal(old.counts().wakes,0);
  const drop=await world(current,undefined,{dropContract:true});await run(drop);assert.equal(drop.counts().hosts,0);
  const dry=await world();assert.equal((await run(dry,'dry-run')).details.status,'ready');assert.equal(dry.counts().wakes,0);assert.equal(dry.counts().hosts,0);
  const missing=await world(current,undefined,{toolFailure:'python'});assert.equal((await run(missing)).details.status,'refused');assert.equal(missing.counts().wakes,0);
  const stale=await world();const c=plain(contract);c.artifacts[0].sha256='0'.repeat(64);const refused=await run(stale,'launch',{writeReviewFix:c});assert.equal(refused.details.status,'refused','stale setup status='+refused.details.status+' privacy='+refused.details.publicationPrivacy);
 });
 await check('narrow existing default sole-planner supplied-plan review-only smoke milestone diagnosis and L3 role controls',async()=>{
  assert.deepEqual(binding.requestedHelpers().map(r=>r.agent),['planner','coder','reviewer']);assert.equal(binding.acceptComposition(undefined,3,false,{}).level,3);
  const {workId,...b}=contract;const diag={...b,diagnosisId:workId,symptom:'Implement candidate and run required test.'};
  const controls=[{}, {requestedHelpers:[binding.requestedHelpers()[0]]},{requestedHelpers:binding.requestedHelpers().slice(1),plan:JSON.stringify({plannerCount:0,tasks:[{id:'one',description:'Implement existing candidate',dependsOn:[]}]})},{pattern:'review-only-v1',reviewChecks:[{id:'control',requirement:'Inspect',references:[artifact]}]},{pattern:'smoke-v1',smokeChecks:['review-only-contract'],writeSet:['agent/skills/headless-orchestration/tests/item4-review-only.test.cjs']},{pattern:'milestone-blind-v1',blindReview:{...b,milestoneId:workId},writeSet:publicRequest.writeSet,evidenceRoots:[evidenceRoot]},{pattern:'blind-diagnosis-repair-v1',diagnosisRepair:diag,writeSet:publicRequest.writeSet,evidenceRoots:[evidenceRoot]}];
  for(const control of controls){const w=await world();const r=await w.run('dry-run',{task:brief,pattern:undefined,writeReviewFix:undefined,requestedHelpers:undefined,plan:undefined,...control});assert.equal(r.details.status,'ready',JSON.stringify(w.diagnostics()));assert.equal(w.counts().hosts,0);}
  const definitions=source=>Function(importsOff(source.slice(source.indexOf('export function standardRoleDefinitions('),source.indexOf('// Parent uses this same ordinary L2 task')))+'\nreturn standardRoleDefinitions;')();
  const defs=definitions(read(scripts+'prepare-coordinator.mjs'));for(const standardTestAdapter of [false,true]){const roles=defs('GUARD',{standardTestAdapter});assert.equal(roles.length,3);assert.equal(roles[1].model,'gpt-6.1-sol');assert.equal(roles[2].model,'gpt-6-astra');assert.equal(roles[1].tools.includes('edit'),true);assert.equal(roles[2].tools.includes('edit'),false);assert.equal(roles[2].systemPrompt.includes('This ordinary L2 noForceKill helper producer binds'),standardTestAdapter);}
 });
 await check('qualification differential: real sanitation/restoration valid control, missing authority and pre-answer publication',async()=>{
  const runs=[];
  for(const variant of ['valid','missing-owner','pre-answer-publication']){
   const w=await world(),l=await run(w),produced=[],restored=[],boundaryCalls=[];
   const options={applyToolResultTransforms:true,
    toolBoundary(pi,name,execute){boundaryCalls.push(name);return freshness.toolBoundary(pi,name,execute,()=>plain(syntheticRuntime));},
    inspectProduced(result,id){
     assert.deepEqual(plain(redactor.sanitizeWorkerValue(result)),result);
     const text=result.content.filter(b=>b.type==='text'&&!b.text.startsWith('Runtime freshness:')).map(b=>b.text).join('\n');
     assert.doesNotThrow(()=>JSON.parse(text));assert.ok(!text.includes('\n  '),'ordinary sanitation canonicalizes indented terminal JSON');
     produced.push({id,result:plain(result)});
    },
    inspectRestored(result,finalized,id){assert.deepEqual(finalized,{...result,isError:!!result.isError},'real saved result restores corrupted SDK tool_result event');restored.push(id);},
    failPreAnswerPublication:variant==='pre-answer-publication',
    'review-0':{text:input=>{const v=answerFrom(input,'reviewer');if(variant==='missing-owner')v.findings=v.findings.filter(f=>f.criterionId!=='owner-authority');return JSON.stringify(v,null,2);}},
   };
   const result=await finalizedHost(w,w.cfg(),'UNTRUSTED_HISTORY',options);
   assert.equal(result.dispatches,2);assert.deepEqual(boundaryCalls,['subagent']);assert.deepEqual(restored,['write-0','review-0']);assert.equal(produced.length,2);
   assert.equal(result.completion.helperPlanComplete,variant==='valid');
   const summary=sourceRecord(w,'write-review-fix-result.json');
   assert.deepEqual(withoutIdentity(summary),result.completion.writeReviewFix);
   assert.deepEqual(summary.history.map(r=>r.seat),['write-0','review-0']);
   for(const row of summary.history){assert.equal(row.standardTestOperations.invocationCount,1);assert.deepEqual(row.standardTestOperations.operations.map(o=>o.status),['PASS']);}
   for(const {result:r}of produced){assert.equal(r.details.standardTestOperations.invocationCount,1);assert.equal(r.details.standardTestOperations.operations[0].status,'PASS');}
   const notice=JSON.parse(result.messages.at(-1).content.at(-1).text.slice('L2 guard decision: '.length));assert.equal(notice.nextSeat,null);
   const helper=sourceRecord(w,'helpers.json').results.at(-1),status=(await publicStatus(w,l)).details;
   if(variant==='valid'){
    assert.equal(result.completion.durableVerdict,'PASS');assert.equal(summary.history[1].answer.verdict,'PASS');assert.equal(summary.history[1].executionQualified,true);
    assert.equal(sourceRecord(w,'review-0-result.json').answer.verdict,'PASS');assert.equal(sourceRecord(w,'reviewer-verdict.json').verdict,'PASS');assert.equal(status.durableVerdict,'PASS');
    await compactStatus(w,l,'PASS');
   }else{
    assert.equal(result.completion.durableVerdict,'UNKNOWN');assert.equal(summary.history[1].answer,null);assert.equal(summary.history[1].executionQualified,false);
    assert.equal(summary.history[1].reason,'WRITE_REVIEW_FIX_UNQUALIFIED');assert.equal(notice.decision,'UNKNOWN');assert.equal(status.durableVerdict,'UNKNOWN');
    for(const name of ['review-0-result.json','reviewer-verdict.json','diagnose-1-result.json','repair-1-result.json','review-1-result.json'])assert.equal(w.files.has(path.join(w.cfg().runDir,name)),false);
   }
   runs.push({variant,result,summary,notice,helper});
  }
  // The valid-answer control above completes before the causal RED assertion.
  for(const run of runs.filter(r=>r.variant!=='valid')){
   const stage=run.variant==='missing-owner'?'WRITE_REVIEW_FIX_ANSWER_VALIDATION':'WRITE_REVIEW_FIX_SEAT_STATE';
   assert.equal(run.summary.history[1].qualificationStage,stage,'missing bounded qualification checkpoint: '+run.variant);
   assert.equal(run.helper.qualificationStage,stage);assert.equal(run.notice.qualificationStage,stage);
   const ordinary=run.variant==='missing-owner'?'ACCEPTED':'HELPER_FAILED';
   assert.equal(run.helper.helperQualificationReason,ordinary);assert.equal(run.notice.helperQualificationReason,ordinary);
   assert.equal(run.helper.reason,'WRITE_REVIEW_FIX_UNQUALIFIED');
  }
  // The remaining fixed positions use the already-existing cheap guard seam;
  // no additional harness or child execution, and parsed FAIL stays history.
  for(const scenario of [
   {stage:'CONTINUITY',reason:'BLIND_AUTHORITY_DRIFT',drift:true},
   {stage:'HELPER_QUALIFICATION',reason:'CLOSURE_UNPROVEN',finish:{closure:'unknown'}},
   {stage:'PRODUCER_TEST_QUALIFICATION',reason:'ACCEPTED',finish:{retained:null},count:null},
   {stage:'PRODUCER_TEST_QUALIFICATION',reason:'ACCEPTED',finish:{outcomes:['PASS','PASS']}},
   {stage:'PUBLICATION',reason:'ACCEPTED',guard:{throwAt:'review-0-result.json'}},
   {stage:'PUBLICATION',reason:'ACCEPTED',guard:{throwAt:'reviewer-verdict.json'},status:'PASS'},
  ]){
   const g=guardFor(scenario.guard);await through(g,'write-0');await g.call('review-0');if(scenario.drift)drift='identity';
   const message=g.finish('review-0',{status:scenario.status||'FAIL',...scenario.finish});drift='';
   const row=g.guard.state.writeReviewFix.history.at(-1),helper=g.guard.state.results.at(-1),stage='WRITE_REVIEW_FIX_'+scenario.stage;
   assert.equal(row.qualificationStage,stage);assert.equal(helper.qualificationStage,stage);assert.equal(helper.helperQualificationReason,scenario.reason);
   assert.equal(row.answer.verdict,scenario.status||'FAIL');assert.equal(g.guard.state.writeReviewFix.firstReviewVerdict,scenario.status||'FAIL');
   assert.equal(g.guard.state.reviewerVerdict,'UNKNOWN');assert.equal(row.standardTestOperations.invocationCount,Object.hasOwn(scenario,'count')?scenario.count:scenario.finish?.outcomes?.length||1);
   assert.match(message.message.content.at(-1).text,new RegExp(stage));assert.ok(!JSON.stringify(g.guard.state.results).includes('PRIVATE_EXCEPTION'));
   assert.ok((await g.call('diagnose-1')).block);
  }
  for(const {result}of runs){
   const input=result.observations.inputs[1],system=result.observations.system[1];
   assert.match(input,/Copy the rendered seat-specific contractSha256 unchanged; do not recompute it or reuse another digest/);
   assert.match(input,/integer inclusive line bounds: 1 <= lineStart <= lineEnd <=/);
   assert.match(input,/owner-authority may cite any admitted artifact or owner-brief; other findings only associated artifacts or owner-brief/);
   assert.match(input,/Exactly every criterion PLUS owner-authority/);assert.match(input,/Host alone qualifies and publishes all actual operation references; do not add receipt fields/);
   assert.match(system,/Return ONLY the guard-constructed strict stage JSON/);assert.match(input,/complete answer <=65536 UTF8 bytes/);
  }
 });
 console.log(JSON.stringify({schemaVersion:1,groups,failures,limits:'Finite synthetic model/ownership/test effects qualify consumer policy, not real-model/native execution, installed use, writer-test content binding, pre-sanitation duplicate rejection, ambient secrecy or whole-launch closure. No source-test children started.'}));
 assert.equal(failures.length,0,failures.join('; '));
})();
