'use strict';
// One finite causal source operation. Historical suites supply finite SOURCE
// seams only, never their groups. No disk writes, OS children, SDK or services.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { PassThrough } = require('node:stream');
const { StringDecoder } = require('node:string_decoder');
const { EventEmitter } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-blind-diagnosis-repair-baseline/';
const dispatchFixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-diagnosis-dispatch-baseline/';
const finalFixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-final-review-baseline/';
const helperContractFrom = source => Function(importsOff(source) + '\nreturn {L2_HELPER_REQUEST_CONTRACT};')();
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const hash = s => createHash('sha256').update(s).digest('hex');
const plain = v => JSON.parse(JSON.stringify(v));
const test = 'agent/skills/headless-orchestration/tests/item4-blind-diagnosis-repair.test.cjs';
const artifact = 'agent/extensions/lib/headless-patterns.cjs';
const brief = 'Complete original owner authority — café 雪 🚀.\r\nSymptom: candidate fails the causal check.\nRepair existing candidate; preserve scope and run the required test.\nSafety/exclusions: no services, fallback, replay, extra files or terminal repair loop.\nOwner theory deliberately retained: suspect the parser.\n';
const manifest = (p, id) => ({ id, path:p, bytes:fs.readFileSync(path.join(root,p)).length, sha256:hash(fs.readFileSync(path.join(root,p))) });
const contract = { schemaVersion:1, diagnosisId:'item4', ownerBriefSha256:hash(brief), symptom:'Symptom: candidate fails the causal check.',
  criteria:[{ id:'repair', text:'Repair existing candidate; preserve scope and run the required test.', artifactIds:['candidate','regression'], testArtifactId:'regression' }],
  artifacts:[manifest(artifact,'candidate'),manifest(test,'regression')] };
const publicRequest = { level:2, pattern:'blind-diagnosis-repair-v1', task:brief, cwd:root,
  sourceRoot:path.resolve('C:/item4-virtual-live-source'), writeSet:[artifact,test], evidenceRoots:[], diagnosisRepair:contract };
// Real opened source reads; only explicit endpoint/content drift effect inputs
// are substituted. The overlay never writes the actual candidate or evidence.
let drift = '', overlay = null;
const descriptors = new Map();
function changed(s, file) {
  if (path.resolve(file) !== path.resolve(root,artifact)) return s;
  const value = Object.create(s);
  if (drift === 'identity') Object.defineProperty(value,'ino',{ value:s.ino+1n });
  if (drift === 'hardlink') Object.defineProperty(value,'nlink',{ value:2n });
  if (drift === 'unknown') Object.defineProperty(value,'ino',{ value:0n });
  if (overlay) Object.defineProperty(value,'size',{ value:BigInt(overlay.length) });
  return value;
}
const pinFS = { ...fs,
  lstatSync:(p,o) => changed(fs.lstatSync(p,o),p),
  openSync(p,f) { const fd=fs.openSync(p,f); descriptors.set(fd,{p,position:0}); return fd; },
  closeSync(fd) { descriptors.delete(fd); fs.closeSync(fd); },
  fstatSync:(fd,o) => changed(fs.fstatSync(fd,o),descriptors.get(fd).p),
  readFileSync(p,...args) { return overlay && path.resolve(p)===path.resolve(root,artifact) ? Buffer.from(overlay) : fs.readFileSync(p,...args); },
  readSync(fd,buffer,offset,length,position) {
    const d=descriptors.get(fd);
    if (!overlay || path.resolve(d.p)!==path.resolve(root,artifact)) return fs.readSync(fd,buffer,offset,length,position);
    const pos=position===null?d.position:position,n=Math.max(0,Math.min(length,overlay.length-pos));
    overlay.copy(buffer,offset,pos,pos+n); if(position===null)d.position+=n; return n;
  },
};
function load(name,special={},source=read('agent/extensions/lib/'+name)) {
  const module={exports:{}};
  Function('require','module','exports',source)(id => Object.hasOwn(special,id)?special[id]
    :id.startsWith('node:')?require(id):require(path.resolve(root,'agent/extensions/lib',id)),module,module.exports);
  return module.exports;
}
const policy=load('headless-patterns.cjs',{'node:fs':pinFS});
const binding=load('l2-request-binding.cjs',{'./headless-patterns.cjs':policy});
const current=load('setup-check.cjs',{'./headless-patterns.cjs':policy,'./l2-request-binding.cjs':binding});
const intent=binding.acceptComposition(undefined,2,false,publicRequest);
const base={...publicRequest,requestedHelpers:intent.helpers,compositionIntent:intent};
// Whole world/config admission from the old finite seam; only import/effect
// boundaries and caller DATA differ. Stock command validation is unchanged.
let prefix=read('agent/skills/headless-orchestration/tests/item4-review-only.test.cjs');
prefix=prefix.slice(0,prefix.indexOf('function testCollection('))
  .replace("const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-review-only-baseline/';",'')
  .replace("const binding = require('../../../extensions/lib/l2-request-binding.cjs');",'')
  .replace("const policy = require('../../../extensions/lib/headless-patterns.cjs');",'')
  .replace("const current = require('../../../extensions/lib/setup-check.cjs');",'')
  .replace(/^const brief = .*;$/m,'').replace(/^const artifact = .*;$/m,'').replace(/^const test = .*;$/m,'')
  .replace(/^const publicRequest = .*;$/m,'').replace(/^const intent = .*;$/m,'').replace(/^const base = .*;$/m,'')
  .replace('const worldGlobals =',`worldSource = worldSource
    .replace('if (options.actualPlan !== undefined) files.set(file, JSON.stringify({ ...request, plan: options.actualPlan }));', 'if (options.dropContract) { const dropped={...request}; delete dropped.diagnosisRepair; files.set(file,JSON.stringify(dropped)); }')
    .replace('if (options.oldProducer) delete api.patternContract;', 'if (options.oldProducer) delete api.patternContract; if (options.oldDiagnosisProducer) delete api.diagnosisContract;')
    .replace('const { L2_HELPER_REQUEST_CONTRACT } = await import(', 'const { L2_HELPER_REQUEST_CONTRACT } = options.helperContract || await import(');
assert.ok(worldSource.includes('options.helperContract || await import('));
const worldGlobals =`);
const x=Function('require','__dirname','binding','policy','current','brief','artifact','test','publicRequest','intent','base',prefix
  +'\nreturn {world,standard,receipts,freshness,syntheticRuntime,sourceRoot,models,importsOff,sanitizeWorkerValue,deny};')
  (require,__dirname,binding,policy,current,brief,artifact,test,publicRequest,intent,base);
const {world,standard,receipts,freshness,syntheticRuntime,sourceRoot,models,importsOff,deny}=x;
const run=(w,action='launch',overrides={})=>w.run(action,{...plain(publicRequest),requestedHelpers:undefined,plan:undefined,...overrides});
const configured=()=>({...plain(base),diagnosisPins:policy.pinDiagnosis(base)});
const findings=(verdict,checkedContract=contract)=>[...checkedContract.criteria.map(c=>c.id),'owner-authority'].map(criterionId=>({criterionId,...(verdict?{verdict}:{}),reason:'Synthetic assessment, not model-quality evidence.',citations:[{artifactId:'owner-brief',lineStart:1,lineEnd:2}]}));
const diagnosis=(cfg,status='READY')=>({schemaVersion:1,contractSha256:cfg.diagnosisPins.contractSha256,status,findings:findings(undefined,cfg.diagnosisRepair),repair:status==='READY'?{artifactIds:['candidate'],steps:['ADVISORY_REPAIR_ONLY_MARKER inspect and repair the candidate.']}:null});
const ack=(cfg,status='DONE')=>({schemaVersion:1,contractSha256:cfg.diagnosisPins.contractSha256,status,files:['candidate']});
const verdict=(candidate,status='PASS')=>({schemaVersion:1,contractSha256:candidate.pins.contractSha256,verdict:status,findings:findings(status,candidate.contract)});
const subagent=read('agent/extensions/subagent.ts');
const tooling=read('pi-orchestrator-extension/src/worker-test-tooling.ts');
const toolingArguments=Function('path','STANDARD_TEST_BINDING_FLAG',stripTypeScriptTypes(tooling.slice(tooling.indexOf('export function standardHelperToolingArguments('),tooling.indexOf('export function parseStandardTestCommand(')).replace('export function','function'),{mode:'transform'})+'\nreturn standardHelperToolingArguments;')(path,'standard-helper-test-binding');
const consumerSource=subagent.slice(subagent.indexOf('function getAssistantText('),subagent.indexOf('// History is for FAILED'))
  +subagent.slice(subagent.indexOf('export function createSubagentLineConsumer('),subagent.indexOf('\nasync function runSubagent('));
const createConsumer=Function(stripTypeScriptTypes(consumerSource.replace('export function','function'),{mode:'transform'})+'\nreturn createSubagentLineConsumer;')();
function operationEvents(cfg,{role='reviewer',helper=role,outcomes=role==='planner'?[]:['PASS'],mutate,innerPrefix=role}={}) {
  const readId=innerPrefix+'-read',readResult={content:[{type:'text',text:'Synthetic scoped read result.'}],details:{}};
  const events=[{type:'tool_execution_start',toolName:'read',toolCallId:readId,args:{}},
    {type:'tool_execution_end',toolName:'read',toolCallId:readId,isError:false,result:readResult},
    {type:'message_end',message:{role:'toolResult',toolName:'read',toolCallId:readId,isError:false,...readResult}}];
  outcomes.forEach((outcome,n)=>{
    const id=innerPrefix+'-inner-'+n,absoluteTest=path.resolve(root,test),launchId=role+'-'+hash(helper+'\0'+id).slice(0,12)+'-'+randomUUID(),scratch=path.join(path.dirname(root),launchId);
    const facts={started:true,pid:234,spawnerror:null,setupError:null,closecode:0,signal:null,joined:true,launchRequestedAt:'2026-11-08T00:00:00.000Z'};
    const ref={operation:'pi-test-node-file',role,helperCallId:helper,toolCallId:id,test:absoluteTest,requestedTest:absoluteTest,status:outcome,stage:'test-result',code:outcome==='PASS'?null:'TEST_NOT_PASSED',scratch,resultPath:path.join(scratch,'test-output',launchId,'result.json'),launchId,
      syntax:{...facts},bootstrapSyntax:{...facts},runner:{...facts},strictResult:{schemaVersion:1,launchId,started:true,pid:235,spawnerror:null,setupError:null,closecode:outcome==='PASS'?0:1,signal:null,joined:true,testPassed:outcome==='PASS'},testPassed:outcome==='PASS'};
    mutate?.(ref,n); const result={content:[{type:'text',text:JSON.stringify(ref)}],details:ref};
    events.push({type:'tool_execution_start',toolName:'bash',toolCallId:id,args:{command:'pi-test-node-file '+JSON.stringify({test:absoluteTest}),timeout:null}},
      {type:'tool_execution_end',toolName:'bash',toolCallId:id,isError:false,result},{type:'message_end',message:{role:'toolResult',toolName:'bash',toolCallId:id,isError:false,...result}});
  }); return events;
}
function collection(cfg,options={}) {
  const c=standard.createCollector({cwd:root,sourceRoot,writeSet:cfg.writeSet,evidenceRoots:[],role:options.role||'reviewer',helperCallId:options.helper||options.role||'reviewer'},syntheticRuntime);
  const consumer=createConsumer(undefined,c); for(const event of operationEvents(cfg,options))consumer.parseLine(JSON.stringify(event)); return c.snapshot();
}
function guardFor(options={}) {
  const cfg={...configured(),runDir:'/fixture/guard',runtimeFreshness:plain(syntheticRuntime),nodeExe:process.execPath,piCli:syntheticRuntime.cli,sdkEntry:'/fixture/sdk/dist/index.js',frozenRoot:sourceRoot,extension:path.join(sourceRoot,'pi-orchestrator-extension/src/index.ts')};
  const scopedRequire=id=>id.endsWith('headless-patterns.cjs')?policy:id.endsWith('l2-request-binding.cjs')?binding:id.endsWith('standard-test-operations.cjs')?standard:require(path.resolve(root,scripts,id));
  const create=Function('require','fs','path','Buffer','process','validateRuntimeFreshness',importsOff(read(scripts+'coordinator-l2-host.mjs'))+'\nreturn createL2Guard;')(scopedRequire,fs,path,Buffer,process,deny);
  const hooks={},events=new EventEmitter(),publications=[];
  const guard=create(cfg,{beforeDispatch:options.admission|| (async()=>{}),readTask:options.readTask||(()=>brief),publish(name,value){
    publications.push({name,value:plain(value)}); if(options.refuse===name)return undefined; return {published:true,reference:name};
  }});
  guard.factory({events,on:(key,fn)=>{hooks[key]=fn;}});
  const call=(role,extra={},id=role)=>hooks.tool_call({toolName:'subagent',toolCallId:id,input:{...plain(intent.helpers.find(r=>r.agent===role)),task:'UNTRUSTED_COORDINATOR_HISTORY',...extra}});
  function finish(role,options={}) {
    const launch=receipts(role,false),close=receipts(role,true);
    if(options.closure==='unknown')close.processTree.unknown=['unproven']; if(options.closure==='failed')close.exitCode=1;
    events.emit('subagent:ownership',launch); if(options.closure!=='missing')events.emit('subagent:ownership',close);
    const saved=Object.hasOwn(options,'collection')?options.collection:collection(cfg,{role,...options});
    const retained=Object.hasOwn(options,'retained')?options.retained:saved; if(retained)guard.retainStandardTests(role,role,retained);
    const text=options.text===undefined?JSON.stringify(role==='planner'?diagnosis(cfg):role==='coder'?ack(cfg):verdict(policy.finalDiagnosisCandidate(cfg,cfg.diagnosisPins))):options.text;
    return hooks.message_end({message:{role:'toolResult',toolName:'subagent',toolCallId:role,isError:options.isError||false,content:[{type:'text',text}],details:{agent:role,provider:close.provider,model:close.model,runtimeFreshness:plain(syntheticRuntime),processTree:close,...(saved?{standardTestOperations:saved}:{})}}});
  }
  return {cfg,guard,call,finish,publications};
}
async function throughDiagnosis(g) { assert.equal(await g.call('planner'),undefined); const result=g.finish('planner'); assert.match(result.message.content.at(-1).text,/ELIGIBLE_FOR_REPAIR/); }
async function throughWriter(g,options={}) { await throughDiagnosis(g); assert.equal(await g.call('coder'),undefined); g.finish('coder',options); }
// Whole ordinary producer function from the finite milestone seam. Preserve
// createSubagentExtension/execute/runSubagent/collector unchanged. Only the
// ownership effect emits role-specific synthetic model/test events. No fake
// success producer or copied SDK/runtime/dependencies.
let ordinarySource=read('agent/skills/headless-orchestration/tests/item4-milestone-blind.test.cjs');
ordinarySource=ordinarySource.slice(ordinarySource.indexOf('function ordinaryProducer('),ordinarySource.indexOf('// Reuse whole production host/completion seam'))
  .replace('assert.equal(childOptions.windowsHide, true);',`const role=intent.helpers[observations.children].agent;
      const roleOptions={...(options[role]||{}),role,helper:role};
      const pid=123+observations.children*10,observerPid=pid-1,parentPid=pid-2;
      assert.equal(childOptions.windowsHide, true);`)
  .replace("const output = options.text || JSON.stringify(valid(cfg));",`if(role==='coder' && options.writerMutation) setOverlay(Buffer.concat([fs.readFileSync(path.join(root,artifact)),Buffer.from('\\n// virtual authorized repair\\n')]));
        const output=(typeof roleOptions.text==='function'?roleOptions.text(cfg):roleOptions.text) || JSON.stringify(role==='planner'?diagnosis(cfg):role==='coder'?ack(cfg):verdict(policy.finalDiagnosisCandidate(cfg,cfg.diagnosisPins),options.reviewFail?'FAIL':'PASS'));`)
  .replace('const output=', `if(role==='reviewer' && options.inspectReviewer) {
          try { options.inspectReviewer(observations.inputs.at(-1),observations.system.at(-1)); }
          catch(error) { observations.inputFailure=error; }
        }
        const output=`)
  .replace('operationEvents(cfg, options)','operationEvents(cfg, roleOptions)')
  .replaceAll('options.unknownClosure','roleOptions.unknownClosure')
  .replace('attemptId: recorder.launchId','attemptId: roleOptions.executionConflict && natural ? recorder.launchId+"-conflict" : recorder.launchId')
  .replace("readdirSync: () => ['reviewer.json']","readdirSync: () => ['planner.json','coder.json','reviewer.json']")
  .replaceAll('pid: 123','pid: pid').replaceAll('rootPid: 123','rootPid: pid')
  .replaceAll('parentPid: 122','parentPid: observerPid').replaceAll('pid: 122','pid: observerPid')
  .replaceAll('parentPid: 121','parentPid: parentPid').replace('child.pid = 123','child.pid = pid');
// Explicit named context keeps the finite effect seam auditable and avoids
// parallel positional dependency lists (two earlier qualified fixture FAILs).
const ordinaryGlobals={require,assert,fs,path,root,subagent,stripTypeScriptTypes,EventEmitter,PassThrough,hash,StringDecoder,randomUUID,
  freshness,syntheticRuntime,toolingArguments,standard,x,intent,operationEvents,diagnosis,ack,verdict,policy,artifact,Buffer,plain,deny,
  setOverlay:value=>{overlay=value;}};
const ordinaryProducer=Function(...Object.keys(ordinaryGlobals),'return ('+ordinarySource+');')(...Object.values(ordinaryGlobals));
// Assertions run at the actual SDK effect boundary, BEFORE any scripted role.
// They prove input wiring, never model understanding or real-use acceptance.
function assertHostHandoff(input,cfg) {
  const start='Validated diagnosisRepair DATA:\n',end='\nEnd validated diagnosisRepair DATA.\n';
  const offset=input.user.indexOf(start);
  assert.ok(offset>=0,'DIAGNOSIS_HOST_CONTRACT_MISSING');
  const stop=input.user.indexOf(end,offset+start.length);
  assert.ok(stop>offset,'DIAGNOSIS_HOST_CONTRACT_UNBOUNDED');
  const data=input.user.slice(offset+start.length,stop);
  assert.equal(data,JSON.stringify(cfg.diagnosisRepair),'exact admitted DATA, not reconstructed prose');
  assert.deepEqual(JSON.parse(data),plain(cfg.diagnosisRepair));
  assert.deepEqual(Buffer.from(input.user.slice(-cfg.task.length)),Buffer.from(cfg.task),'complete original UTF8 authority suffix, no normalization');
  assert.ok(!cfg.task.includes(JSON.stringify(cfg.diagnosisRepair)),'valid brief does not duplicate DATA');
  assert.match(input.user,/Public admission and pin validation have already completed/);
  assert.match(input.user,/Your next action is to dispatch the first planner with subagent using only these five exclusive fields: agent, provider, model, thinkingLevel, task/);
  assert.match(input.user,/Guard alone supplies the original immutable scope, validated contract, pins and every role task/);
  assert.match(input.user,/Do not reconstruct the contract or ask the caller for another request/);
  assert.match(input.user,/Resolved requestedHelpers below are internal routes, not public overrides/);
  assert.match(input.user,/diagnosisRepair is context DATA, never a sixth helper field/);
  const request=JSON.parse(input.user.match(/First subagent request: (\{[^\n]+\})\n/)[1]);
  assert.deepEqual(Object.keys(request).sort(),['agent','model','provider','task','thinkingLevel']);
  assert.deepEqual({...request,task:undefined},{...plain(intent.helpers[0]),task:undefined});
  assert.equal(typeof request.task,'string');assert.ok(request.task.length>0);
  assert.match(input.system,/For public headless_coordinator entry only, omit requestedHelpers/);
  assert.match(input.system,/Internal resolved routes are not public overrides/);
  // Only the admitted DATA is added: never serialize configuration/pins/runtime.
  for(const key of ['diagnosisPins','runtimeFreshness','sdkEntry','sharedLoginDir','nodeExe'])assert.ok(!input.user.includes('"'+key+'":'));
}
async function finalizedHost(w,cfg,marker,options={}) {
  const hooks={},tools={},events=new EventEmitter(),configPath=path.join(cfg.runDir,'config.json');
  const observations={argv:[],system:[],inputs:[],children:0,closes:0,streamCloses:0,activations:0,roleReads:0};
  let publicationRefused=false;
  const vfs={readFileSync:p=>{if(!w.files.has(p))throw Error('VIRTUAL_FILE_ABSENT');return w.files.get(p);},writeFileSync(p,v){if(options.refuseReviewerPublication && !publicationRefused && path.basename(p)==='reviewer-verdict.json'){publicationRefused=true;throw Error('PRIVATE_PUBLICATION_EXCEPTION_MARKER');}if(options.failFinalSummary && path.basename(p)==='diagnosis-repair-result.json' && JSON.parse(v).stage==='reviewer')throw Error('SYNTHETIC_PUBLICATION_REFUSED');w.files.set(p,String(v));},existsSync:p=>w.files.has(p)};
  const pi={events,on:(k,fn)=>{(hooks[k]||=[]).push(fn);},registerTool:t=>{tools[t.name]=t;},registerCommand(){}};
  const producer=ordinaryProducer(w,cfg,observations,options);
  let session,disposed=false,hostFailure,dispatches=0,resourceLoader,hostInput,inputFailure;
  const messages=[];
  const ownerTask=w.files.get(path.join(cfg.runDir,'task.md'));
  const sdk={ModelRuntime:{create:async()=>({getModel:()=>({provider:'openai-codex',id:'gpt-6-astra'})})},SettingsManager:{inMemory:()=>({})},SessionManager:{inMemory:()=>({})},
    DefaultResourceLoader:class{constructor(options){this.options=options;resourceLoader=this;}async reload(){for(const f of this.options.extensionFactories)f(pi);}getExtensions(){return {errors:[]};}},
    async createAgentSession(sessionOptions){assert.equal(sessionOptions.resourceLoader,resourceLoader);session={model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high',getActiveToolNames:()=>['subagent'],subscribe:()=>()=>{},bindExtensions:async()=>{},
      async prompt(text){
        hostInput={system:resourceLoader.options.systemPrompt,user:text};
        try {
          assert.equal(observations.children,0);assert.equal(dispatches,0);
          assert.equal(hostInput.system,w.files.get(cfg.systemFile),'actual prepared system prompt reaches SDK loader');
          assert.deepEqual(Buffer.from(text.slice(-ownerTask.length)),Buffer.from(ownerTask));
          assert.ok(text.includes('Immutable original caller requestedHelpers: '+JSON.stringify(cfg.requestedHelpers)));
          if(cfg.pattern==='blind-diagnosis-repair-v1' && !options.captureOnly)assertHostHandoff(hostInput,cfg);
        } catch(error) { inputFailure=error;throw error; }
        if(options.inputOnly)return;
        for(const route of cfg.requestedHelpers){
          const input={...route,task:marker},toolCallId=route.agent;
          let blocked=false;for(const fn of hooks.tool_call)if((await fn({toolName:'subagent',toolCallId,input}))?.block)blocked=true;
          if(blocked)break;dispatches++;
          const result=await tools.subagent.execute(toolCallId,input,undefined,undefined,{cwd:root,mode:'json'});
          let finalizedResult={...result};
          for(const fn of hooks.tool_result||[]){const transformed=fn({toolName:'subagent',toolCallId,...finalizedResult,isError:!!finalizedResult.isError});if(options.applyToolResultTransforms&&transformed)finalizedResult={...finalizedResult,...transformed};}
          let message={role:'toolResult',toolName:'subagent',toolCallId,...finalizedResult,isError:!!finalizedResult.isError};
          for(const fn of hooks.message_end){const transformed=fn({message});if(transformed)message=transformed.message;}
          messages.push(message);if(message.isError)break;
        }
      },waitForIdle:async()=>{},getLastAssistantText:()=>marker,dispose(){disposed=true;}};return {session};},};
  const fakeProcess={pid:123,env:{},stdout:{write(){}},stderr:{write(){}}};
  const dispatchPolicy=options.patternPolicy||policy;
  const scopedRequire=id=>id.endsWith('headless-patterns.cjs')?dispatchPolicy:id.endsWith('l2-request-binding.cjs')?binding:id.endsWith('standard-test-operations.cjs')?standard:id.endsWith('runtime-freshness.cjs')?{...freshness,physical:p=>p}:require(path.resolve(root,scripts,id));
  const createRequire=()=>Object.assign(()=>({createJiti:()=>({import:async p=>p.endsWith('subagent.ts')?{createSubagentExtension:producer}:{default:()=>{}}})}),{resolve:()=>'/fixture/typebox/index.js'});
  const body=importsOff(options.hostSource||read(scripts+'coordinator-l2-host.mjs')).replace('await import(pathToFileURL(cfg.sdkEntry).href)','fixtureSdk');
  const names=['require','fs','path','Buffer','process','performance','createRequire','pathToFileURL','startupOutput','startupFailure','validateRuntimeFreshness','childEnvironment','admitSharedSelection','validateSharedSelection','validateSharedRuntime','assertHostRoute','L2_HELPER_REQUEST_CONTRACT','fixtureSdk'];
  const helperContract=options.helperContract||helperContractFrom(read(scripts+'l2-helper-request-contract.mjs'));
  const fn=Function(...names,body+'\nreturn runL2Host;')(...[scopedRequire,vfs,path,Buffer,fakeProcess,performance,createRequire,require('node:url').pathToFileURL,p=>path.dirname(p),(_stage,error)=>{hostFailure={stage:_stage,code:error.message};return {code:'FIXTURE_FAILURE'};},()=>{},()=>({PI_CODING_AGENT_DIR:path.join(cfg.runDir,'runtime/agent')}),async()=>{},()=>{},()=>{},s=>assert.equal(s,session),helperContract.L2_HELPER_REQUEST_CONTRACT,sdk]);
  await fn(configPath);assert.equal(disposed,true);
  if(inputFailure)throw inputFailure;
  if(observations.inputFailure)throw observations.inputFailure;
  assert.equal(w.files.has(path.join(cfg.runDir,'failed.json')),!!options.failFinalSummary,JSON.stringify(hostFailure));
  assert.equal(observations.children,observations.closes);assert.equal(observations.streamCloses,observations.children*3);assert.equal(observations.activations,observations.children);
  return {completion:w.files.has(path.join(cfg.runDir,'completion.json'))?JSON.parse(w.files.get(path.join(cfg.runDir,'completion.json'))):null,observations,dispatches,messages,hostInput};
}
// Called from actual ordinary stdin finish, before emitting a synthetic answer.
function assertFinalReviewerInput(input,system,cfg,candidate,task=cfg.task) {
  assert.match(input,/complete response <=65536 UTF8 bytes/,'FINAL_REVIEW_OVERALL_BOUND_MISSING');
  assert.match(system,/Return ONLY the guard-constructed final-contract findings JSON/);
  assert.match(system,/Host alone publishes qualified test references; do not add receipt fields, reference prose or fences/);
  assert.ok(!system.includes('Publish the returned qualified role/helperCallId/toolCallId/test/launchId/resultPath/status reference.'));
  const prefix='\nComplete original owner brief:\n',start=input.indexOf(prefix)+prefix.length;
  assert.deepEqual(Buffer.from(input.slice(start,start+task.length)),Buffer.from(task));
  assert.ok(input.includes('Validated contract:\n'+policy.canonicalJSON(candidate.contract)));
  assert.ok(input.includes('Physical pins and digests:\n'+policy.canonicalJSON(candidate.pins)));
  assert.match(input,/Return ONLY strict JSON/);assert.match(input,/Exactly one finding per criterion PLUS owner-authority/);
  assert.match(input,/no extra\/duplicate decoded keys, prose or fences/);
  assert.match(input,/Invoke each DISTINCT testArtifactId once/);
  for(const marker of ['FINAL_BOUNDARY_HISTORY','ADVISORY_REPAIR_ONLY_MARKER','Canonical validated diagnosis','WRITER_REJECTED_SECRET']) {
    assert.ok(!input.includes(marker));assert.ok(!system.includes(marker));
  }
}
const groups=[],failures=[];
async function check(name,fn){try{await fn();groups.push({name,status:'PASS'});}catch(e){failures.push(name);groups.push({name,status:'FAIL',code:e.code||'ASSERTION_FAILED',detail:String(e.message).split('\n')[0].slice(0,200),location:String(e.stack).split('\n').filter(s=>/^\s+at /.test(s)).slice(0,2).map(s=>s.trim())});}finally{drift='';overlay=null;}}
(async()=>{
  assert.equal(process.argv.length,2);
  await check('RED independently copied PRE-EDIT34d0f120 entry/policy/binding unsupported before wake; working review-only control',async()=>{
    const hashes={'index.ts':'cc24a924b70d6ce55035138927e6fd7a5c681b315831edf06b29fb13ec317902','headless-patterns.cjs':'a5e980618d4958365b575ad5f9b462b451be814ac809b8ea3cf10a49f392f383','l2-request-binding.cjs':'7f3e8d72e0cee0742012b44f90cc572185a1a8c20c744bbcb58afa3254d43f26'};
    const records=Object.keys(hashes).map(n=>require('../../../../tooling/fixture-copy.cjs').pair(path.join(root,n==='index.ts'?'agent/extensions/headless-coordinator/index.ts':'agent/extensions/lib/'+n),path.join(root,fixture,n)));
    assert.equal(require('../../../../tooling/fixture-copy.cjs').verify(records).files,3);for(const r of records)assert.equal(hash(fs.readFileSync(r.fixture)),hashes[path.basename(r.fixture)]);
    const baseline=(name,p)=>{const m={exports:{}};Function('require','module','exports',read(fixture+name))(id=>id==='./headless-patterns.cjs'?p:id.startsWith('node:')?require(id):require(path.resolve(root,'agent/extensions/lib',id)),m,m.exports);return m.exports;};
    const oldPolicy=baseline('headless-patterns.cjs'),oldBinding=baseline('l2-request-binding.cjs',oldPolicy);assert.throws(()=>oldPolicy.resolvePattern(publicRequest));
    const w=await world(current,undefined,{entrySource:read(fixture+'index.ts'),entryBinding:oldBinding});
    assert.equal((await w.run('dry-run',{pattern:'review-only-v1',requestedHelpers:undefined,plan:undefined,reviewChecks:[{id:'control',requirement:'Inspect',references:[artifact]}]})).details.status,'ready');
    const before=w.counts();await assert.rejects(()=>run(w),/HEADLESS_COORDINATOR_REFUSED/);assert.deepEqual(w.counts(),before);assert.equal(before.wakes,0);
    // Exact cff622de pre-edit production host + shared contract, real independent
    // files verified BEFORE evaluating either source. No copied runtime/SDK.
    const copy=require('../../../../tooling/fixture-copy.cjs');
    const expected={'coordinator-l2-host.mjs':['32e2365e7a706c607414432c78cde7e68f3a25859bbed8392c4cb5d5eea4aa29',48581],
      'l2-helper-request-contract.mjs':['c54cb739f255dc39295a6e65f9bb874f6cd50f16372a9d14904a46d769df70f2',6022]};
    const pairs=Object.keys(expected).map(n=>copy.pair(path.join(root,scripts,n),path.join(root,dispatchFixture,n)));
    assert.equal(copy.verify(pairs).files,2);
    for(const r of pairs){const bytes=fs.readFileSync(r.fixture),[sha,size]=expected[path.basename(r.fixture)];assert.equal(bytes.length,size);assert.equal(hash(bytes),sha);}
    const helperContract=helperContractFrom(read(dispatchFixture+'l2-helper-request-contract.mjs'));
    const redWorld=await world(current,undefined,{helperContract});await run(redWorld);
    assert.equal(redWorld.counts().hosts,1);assert.deepEqual(redWorld.admissions.map(a=>a.status),['PASS','PASS']);
    const red=await finalizedHost(redWorld,redWorld.cfg(),'NO_SCRIPTED_HELPER',{hostSource:read(dispatchFixture+'coordinator-l2-host.mjs'),helperContract,captureOnly:true,inputOnly:true});
    assert.equal(red.dispatches,0);assert.equal(red.observations.children,0);
    assert.ok(red.hostInput.system.includes(helperContract.L2_HELPER_REQUEST_CONTRACT));
    assert.deepEqual(redWorld.cfg().diagnosisRepair,plain(contract));
    assert.throws(()=>assertHostHandoff(red.hostInput,redWorld.cfg()),error=>error.code==='ERR_ASSERTION' && /DIAGNOSIS_HOST_CONTRACT_MISSING/.test(error.message),'causal RED at actual pre-fix production model input, not module/setup failure');
  });
  await check('final reviewer causal baseline RED / current GREEN at prepared ordinary input BEFORE synthetic answer and durable publication',async()=>{
    const copy=require('../../../../tooling/fixture-copy.cjs');
    const expected={'prepare-coordinator.mjs':[34544,'90cde0461b2b2ee9c52a1a602784539e0217183e757f615e3a297ba55c6a73fb'],
      'coordinator-l2-host.mjs':[49446,'d1871c7946e03342a6f1146f6c1bf751f3c502f0e91af484bb5e090aa6d6ee1a'],
      'headless-patterns.cjs':[40304,'7b74d1686df425e287500d79e529e44854794f83594c1e54bdaf953068a73bef']};
    const pairs=Object.keys(expected).map(n=>copy.pair(path.join(root,n==='headless-patterns.cjs'?artifact:scripts+n),path.join(root,finalFixture,n)));
    assert.equal(copy.verify(pairs).files,3);
    for(const r of pairs){const b=fs.readFileSync(r.fixture),[size,sha]=expected[path.basename(r.fixture)];assert.equal(b.length,size);assert.equal(hash(b),sha);}
    const oldPolicy=load('headless-patterns.cjs',{'node:fs':pinFS},read(finalFixture+'headless-patterns.cjs'));
    const task=brief+'Repeated literal: Named milestone-blind-v1; café 雪 🚀\r\nRepeated literal: Named milestone-blind-v1;\r\n';
    async function exercise(old){
      const w=await world(current,old?read(finalFixture+'prepare-coordinator.mjs'):undefined);
      const launch=await run(w,'launch',{task,diagnosisRepair:{...plain(contract),ownerBriefSha256:hash(task)}});
      let captured=0;
      const result=await finalizedHost(w,w.cfg(),'FINAL_BOUNDARY_HISTORY',{writerMutation:true,coder:{outcomes:['FAIL','PASS']},
        ...(old?{hostSource:read(finalFixture+'coordinator-l2-host.mjs'),patternPolicy:oldPolicy}:{}),
        inspectReviewer(input,system){
          captured++;const candidate=JSON.parse(w.files.get(path.join(w.cfg().runDir,'repair-result.json'))).candidate;
          assert.notEqual(candidate.pins.contractSha256,w.cfg().diagnosisPins.contractSha256);
          assertFinalReviewerInput(input,system,w.cfg(),candidate,task);
        }});
      assert.equal(captured,1);assert.equal(result.dispatches,3);assert.equal(result.completion.durableVerdict,'PASS');
      assert.equal(result.messages[2].isError,false);
      const history=result.completion.diagnosisRepair.history;
      assert.deepEqual(history[1].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);
      assert.equal(history[2].standardTestOperations.invocationCount,1);
      assert.equal(history[2].standardTestOperations.operations[0].status,'PASS');
      assert.equal(JSON.parse(w.files.get(path.join(w.cfg().runDir,'reviewer-verdict.json'))).verdict,'PASS');
      const status=await w.producer.status(launch.details.runDir,launch.details.launchId,'/fixture/owner-session');
      assert.equal(status.durableVerdict,'PASS');assert.equal(status.diagnosisRepair.verdict,'PASS');
    }
    await assert.rejects(()=>exercise(true),e=>e.code==='ERR_ASSERTION' && /FINAL_REVIEW_OVERALL_BOUND_MISSING/.test(e.message));
    overlay=null;
    await exercise(false);
  });
  let green,launched;
  await check('GREEN actual registered entry/BOTH transports/full preparation/unchanged whole stock validator/three generated roles',async()=>{
    green=await world();launched=await run(green);assert.deepEqual(green.counts(),{wakes:1,launches:1,hosts:1,virtualChildren:2},JSON.stringify(green.diagnostics()));
    assert.deepEqual(green.admissions.map(a=>a.status),['PASS','PASS']);
    for(const r of [...green.requests,...green.launchedRequests]){assert.equal(r.task,brief);assert.deepEqual(r.diagnosisRepair,contract);assert.deepEqual(r.requestedHelpers,plain(intent.helpers));assert.deepEqual(r.compositionIntent,plain(intent));assert.deepEqual(r.writeSet,publicRequest.writeSet);assert.deepEqual(r.evidenceRoots,[]);assert.equal(r.cwd,root);}
    const cfg=green.cfg(),stored=JSON.parse(green.files.get(path.join(cfg.runDir,'config.json')));assert.deepEqual(stored,plain(cfg));assert.doesNotThrow(()=>binding.assertComposition(stored));assert.deepEqual(plain(cfg.diagnosisPins),plain(policy.pinDiagnosis(base)));
    assert.deepEqual(plain(cfg.budget.logical),{planner:1,writer:1,reviewer:1});assert.equal(cfg.budget.minimum,5);assert.equal(cfg.budget.ceiling,12);assert.equal(cfg.budget.maxRetries,0);assert.equal(cfg.budget.preflight,true);
    assert.equal(green.files.get(path.join(cfg.runDir,'task.md')),brief);
    assert.equal(green.requests.length,1);assert.equal(green.launchedRequests.length,1);
    for(const request of [...green.requests,...green.launchedRequests]){
      const prepared=JSON.parse(green.files.get(path.join(request.runDir,'run/config.json')));
      const captured=await finalizedHost(green,prepared,'INPUT_BOUNDARY_ONLY',{inputOnly:true});
      assertHostHandoff(captured.hostInput,prepared);
      assert.equal(captured.dispatches,0);assert.equal(captured.observations.children,0);
    }
    for(const role of ['planner','coder','reviewer']){const def=JSON.parse(green.files.get(path.join(cfg.runDir,'runtime/agent/agents/'+role+'.json')));assert.equal(def.provider,'openai-codex');assert.equal(def.model,role==='coder'?'gpt-6.1-sol':'gpt-6-astra');assert.deepEqual(def.tools,role==='coder'?['read','bash','edit','write','grep','find','ls']:['read','bash','grep','find','ls']);}
    const command=green.files.get(cfg.commandFile),file=path.join(cfg.runDir,'config.json');for(const [from,to]of [['--max-retries 0','--max-retries 1'],['--no-force-kill',''],['--planner-count 1','--planner-count 0'],['--verifier-model gpt-6-astra:high','--verifier-model gpt-6.1-sol:high']]){green.files.set(cfg.commandFile,command.replace(from,to));assert.throws(()=>green.validateConfig(file));}green.files.set(cfg.commandFile,command);assert.equal(green.validateConfig(file).cfg.pattern,publicRequest.pattern);
  });
  await check('whole ordinary producer task/system/argv/stdin for THREE distinct roles -> collector/final publication/completion/status; history independent',async()=>{
    assert.ok(green);const first=await finalizedHost(green,green.cfg(),'COORDINATOR_THEORY PRIOR_DIAGNOSIS PRIOR_REPAIR WRITER_PROSE PRIOR_REVIEW');
    const w=await world();await run(w);const second=await finalizedHost(w,w.cfg(),'DIFFERENT_THEORY DIFFERENT_DIAGNOSIS DIFFERENT_REPAIR DIFFERENT_REVIEW');
    const helperRows=JSON.parse(green.files.get(path.join(green.cfg().runDir,'helpers.json'))).helpers.filter(h=>h.stage==='launch');
    assert.equal(new Set(helperRows.map(h=>h.launchId)).size,3);assert.equal(new Set(helperRows.map(h=>h.pid)).size,3);
    assert.equal(first.dispatches,3);assert.equal(first.completion.durableVerdict,'PASS');assert.equal(first.completion.helperPlanComplete,true);assert.equal(first.observations.children,3);
    assert.deepEqual(first.observations.inputs,second.observations.inputs);assert.deepEqual(first.observations.system,second.observations.system);assert.equal(new Set(first.observations.inputs).size,3);
    first.observations.inputs.forEach((input,n)=>{assert.ok(input.includes(brief));assert.ok(input.includes('suspect the parser'));assert.ok(input.includes('owner-authority'));for(const m of ['COORDINATOR_THEORY','PRIOR_DIAGNOSIS','PRIOR_REPAIR','WRITER_PROSE','PRIOR_REVIEW','DIFFERENT_THEORY'])assert.ok(!input.includes(m));if(n!==1)assert.ok(!input.includes('ADVISORY_REPAIR_ONLY_MARKER'));});
    for(const system of first.observations.system)for(const m of ['COORDINATOR_THEORY','PRIOR_DIAGNOSIS','PRIOR_REPAIR','WRITER_PROSE','PRIOR_REVIEW','ADVISORY_REPAIR_ONLY_MARKER'])assert.ok(!system.includes(m));
    assert.ok(first.observations.inputs[1].includes('ADVISORY_REPAIR_ONLY_MARKER'));assert.ok(!first.observations.inputs[2].includes('Canonical validated diagnosis'));
    const collections=first.completion.diagnosisRepair.history.map(h=>h.standardTestOperations);assert.deepEqual(collections.map(c=>c.invocationCount),[0,1,1]);const ops=collections.flatMap(c=>c.operations);assert.equal(new Set(ops.map(o=>o.toolCallId)).size,2);assert.equal(new Set(ops.map(o=>o.launchId)).size,2);assert.equal(new Set(first.observations.argv.map(a=>a[a.indexOf('--append-system-prompt')+1])).size,3);
    const observed=await green.producer.status(launched.details.runDir,launched.details.launchId,'/fixture/owner-session');assert.equal(observed.durableVerdict,'PASS');assert.equal(observed.diagnosisRepair.verdict,'PASS');assert.deepEqual(observed.modelSettlement,first.completion);assert.match(observed.cleanup.wholeLaunch,/unknown/);
  });
  await check('failed01 causal RED / fixed GREEN literal owner bytes through whole ordinary final reviewer dispatch; unchanged ordinary/default milestone controls',async()=>{
    const failedName='headless-patterns.failed01.cjs',copy=require('../../../../tooling/fixture-copy.cjs');
    const record=copy.pair(path.join(root,artifact),path.join(root,fixture,failedName));
    assert.equal(copy.verify([record]).files,1);
    const failedBytes=fs.readFileSync(record.fixture);
    assert.equal(failedBytes.length,40328);
    assert.equal(hash(failedBytes),'9238c9ec5f96747ed550828ff888f739d566f04c7e9a7031a66721a06b8c4fc0');
    const failedPolicy=load('headless-patterns.cjs',{'node:fs':pinFS},failedBytes.toString('utf8'));
    const sourceLabel='Named milestone-blind-v1;',reviewLabel='Named blind-diagnosis-repair-v1 final independent review;';
    const colliding=brief+'Owner literal: '+sourceLabel+' café 雪 🚀\r\nRepeated: '+sourceLabel+' '+sourceLabel+'\r\nEND exact owner authority.\r\n';
    const ownerPrefix='\nComplete original owner brief:\n';
    const generated='\n'+reviewLabel+' blindness:"dispatch-input-only".';
    const runDispatch=async(patternPolicy,task)=>{
      const w=await world();await run(w,'launch',{task,diagnosisRepair:{...plain(contract),ownerBriefSha256:hash(task)}});
      const result=await finalizedHost(w,w.cfg(),'UNTRUSTED_COLLISION_HISTORY',{patternPolicy});
      assert.equal(result.dispatches,3);assert.equal(result.completion.durableVerdict,'PASS');
      for(const input of result.observations.inputs)assert.ok(!input.includes('UNTRUSTED_COLLISION_HISTORY'));
      return result.observations;
    };
    const red=await runDispatch(failedPolicy,colliding),fixed=await runDispatch(policy,colliding);
    const altered=colliding.replace(sourceLabel,reviewLabel);
    assert.notEqual(altered,colliding);
    assert.ok(red.inputs[2].includes(ownerPrefix+altered+'\n'+sourceLabel+' blindness:"dispatch-input-only".'),'RED: exact failed01 corrupts owner authority and leaves the generated default label');
    assert.ok(!red.inputs[2].includes(ownerPrefix+colliding+'\n'),'RED must fail exact original-authority preservation');
    for(let n=0;n<3;n++){
      const input=fixed.inputs[n],start=input.indexOf(ownerPrefix)+ownerPrefix.length;
      assert.ok(input.includes(ownerPrefix+colliding+'\n'));
      assert.deepEqual(Buffer.from(input.slice(start,start+colliding.length),'utf8'),Buffer.from(colliding,'utf8'),'GREEN: exact UTF8 owner bytes, including repeated literals, Unicode and CRLF, for every role');
      if(n<2)assert.equal(red.inputs[n],input,'diagnosis/writer dispatch unchanged');
    }
    assert.ok(fixed.inputs[2].includes(ownerPrefix+colliding+generated),'GREEN: final reviewer gets the correct generated header AFTER intact owner authority');
    assert.deepEqual(red.system,fixed.system);
    const ordinaryOld=await runDispatch(failedPolicy,brief),ordinaryFixed=await runDispatch(policy,brief);
    assert.deepEqual(ordinaryOld.inputs.slice(0,2),ordinaryFixed.inputs.slice(0,2),'noncolliding diagnosis/writer dispatch byte-identical');
    assert.ok(ordinaryFixed.inputs[2].startsWith(ordinaryOld.inputs[2]+'\nFinal-review response contract:'),'only intentional diagnosis-final response suffix differs');
    assert.deepEqual(ordinaryOld.system,ordinaryFixed.system);
    for(const task of [brief,colliding]){
      const {symptom,diagnosisId,...b}=contract;
      const input={...publicRequest,pattern:'milestone-blind-v1',task,diagnosisRepair:undefined,blindReview:{...b,milestoneId:diagnosisId,ownerBriefSha256:hash(task)}};
      delete input.diagnosisRepair;
      const pins=policy.pinBlind(input),boundary={cwd:root,writeSet:input.writeSet,evidenceRoots:[]};
      const oldTask=failedPolicy.blindTask(task,boundary,input.blindReview,pins),newTask=policy.blindTask(task,boundary,input.blindReview,pins);
      assert.equal(newTask,oldTask,'default milestone label and whole task byte-identical');
      assert.ok(newTask.includes(ownerPrefix+task+'\n'+sourceLabel+' blindness:"dispatch-input-only".'));
    }
  });
  await check('strict DATA/keys/controls/IDs/digests/exact existing files/one required test and dropped transport prerequisites',async()=>{
    const alterations=[{requestedHelpers:plain(intent.helpers)},{plan:'{}'},{blindReview:{}},{reviewChecks:[]},{smokeChecks:[]},{fixtureWrites:[]},{testWrites:[]},{runtime:{}},{argv:[]},{diagnosisRepair:{...contract,extra:1}},{diagnosisRepair:{...contract,ownerBriefSha256:'0'.repeat(64)}},{diagnosisRepair:{...contract,symptom:'not in task'}},{diagnosisRepair:{...contract,criteria:[contract.criteria[0],contract.criteria[0]]}},{diagnosisRepair:{...contract,artifacts:[contract.artifacts[0],contract.artifacts[0]]}},{writeSet:['agent/**']},{writeSet:[artifact,test,'missing.cjs']},{diagnosisRepair:{...contract,criteria:[{...contract.criteria[0],testArtifactId:undefined}]}}];
    for(const change of alterations){const w=await world();await assert.rejects(()=>run(w,'launch',change));assert.equal(w.counts().wakes,0);assert.equal(w.counts().virtualChildren,0);}
    const old=await world(current,undefined,{oldDiagnosisProducer:true});await assert.rejects(()=>run(old));assert.equal(old.counts().wakes,0);
    const dropped=await world(current,undefined,{dropContract:true});await run(dropped);assert.equal(dropped.counts().hosts,0);
    const dry=await world();assert.equal((await run(dry,'dry-run')).details.status,'ready');assert.equal(dry.counts().hosts,0);assert.equal(dry.counts().wakes,0);
    const missing=await world(current,undefined,{toolFailure:'python'});assert.equal((await run(missing)).details.status,'refused');assert.equal(missing.counts().wakes,0);
    for(const mode of ['hardlink','unknown']){drift=mode;assert.throws(()=>policy.pinDiagnosis(base));}drift='';
    const b=plain(contract);b.artifacts[0].sha256='0'.repeat(64);const stale=await world();assert.equal((await run(stale,'launch',{diagnosisRepair:b})).details.status,'refused');
  });
  await check('diagnosis malformed/BLOCKED/unqualified/forged/early/publication refusal cannot unlock writer; no role replay',async()=>{
    const good=JSON.stringify(diagnosis(configured()));
    const malformed=['{}','prose '+good,'```json\n'+good+'\n```',good.replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'),good.replace('"status":"READY"','"status":"READY","st\\u0061tus":"READY"'),good.replace('ADVISORY_REPAIR_ONLY_MARKER','x'.repeat(4097))];
    for(const mutate of [v=>v.extra=1,v=>v.contractSha256='0'.repeat(64),v=>v.findings.pop(),v=>v.findings[0].citations[0].lineEnd=999999,v=>v.repair.artifactIds=['missing'],v=>v.repair.steps=Array(17).fill('step')]){const v=diagnosis(configured());mutate(v);malformed.push(JSON.stringify(v));}
    for(const text of malformed){const g=guardFor();assert.equal(await g.call('planner'),undefined);g.finish('planner',{text});assert.equal(g.guard.state.succeeded.size,0);assert.ok((await g.call('coder')).block);assert.ok((await g.call('planner',{},'replay')).block);}
    for(const options of [{text:JSON.stringify(diagnosis(configured(),'BLOCKED'))},{closure:'unknown'},{closure:'missing'},{isError:true},{collection:null},{retained:null},{outcomes:['PASS'] }]){const g=guardFor();await g.call('planner');g.finish('planner',options);assert.ok((await g.call('coder')).block);}
    const early=guardFor();assert.ok((await early.call('coder')).block);assert.ok((await early.call('reviewer')).block);assert.equal(await early.call('planner'),undefined);assert.ok((await early.call('coder')).block);
    const refused=guardFor({refuse:'diagnosis-result.json'});await refused.call('planner');refused.finish('planner');assert.ok((await refused.call('coder')).block);assert.equal(refused.guard.state.succeeded.size,0);
    let release;const gate=new Promise(r=>{release=r;});const racing=guardFor({admission:()=>gate});const pending=racing.call('planner');assert.ok((await racing.call('planner',{},'parallel')).block);release();assert.equal(await pending,undefined);
  });
  await check('writer strict acknowledgement/actual retained authority; preserve FAIL then PASS; UNKNOWN/missing/unauthorized/overflow stop reviewer',async()=>{
    for(const options of [{outcomes:['FAIL']},{outcomes:[]},{outcomes:['PASS'],retained:null},{collection:null},{closure:'unknown'},{closure:'failed'},{isError:true},{text:'{"verdict":"PASS","tests":"PASS"}'},{text:JSON.stringify(ack(configured(),'BLOCKED'))},{outcomes:['PASS'],mutate:r=>{r.runner.joined=false;}},{outcomes:['PASS'],mutate:r=>{r.strictResult.launchId='forged';}},{outcomes:['PASS'],mutate:r=>{r.test=path.resolve(root,'unauthorized.cjs');r.requestedTest=r.test;}},{outcomes:['FAIL','FAIL','FAIL','FAIL','PASS']}]){const g=guardFor();await throughWriter(g,options);assert.ok((await g.call('reviewer')).block);assert.ok(!g.guard.state.succeeded.has('coder'));}
    const g=guardFor();await throughWriter(g,{outcomes:['FAIL','PASS']});assert.equal(g.guard.state.results[1].standardTestOperations.invocationCount,2);assert.deepEqual(g.guard.state.results[1].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);assert.equal(await g.call('reviewer'),undefined);g.finish('reviewer');assert.equal(g.guard.state.reviewerVerdict,'PASS');
    const failedPublish=guardFor({refuse:'repair-result.json'});await throughWriter(failedPublish);assert.ok((await failedPublish.call('reviewer')).block);
    const forged=guardFor();await throughDiagnosis(forged);await forged.call('coder');forged.finish('coder',{collection:collection(forged.cfg,{role:'coder'}),retained:collection(forged.cfg,{role:'coder',outcomes:[]})});assert.ok((await forged.call('reviewer')).block);
  });
  await check('phase-specific content/physical continuity; final candidate pinned ONCE; owner authority never rebased; final drift and identity contradictions retained',async()=>{
    const initial=guardFor();drift='identity';assert.ok((await initial.call('planner')).block);drift='';
    const g=guardFor();await throughDiagnosis(g);await g.call('coder');overlay=Buffer.concat([fs.readFileSync(path.join(root,artifact)),Buffer.from('\n// virtual repair\n')]);drift='identity';g.finish('coder');assert.ok(g.guard.state.succeeded.has('coder'));
    const stage=g.publications.find(p=>p.name==='repair-result.json').value;assert.notEqual(stage.candidate.contract.artifacts[0].sha256,contract.artifacts[0].sha256);assert.notEqual(stage.candidate.pins.artifactManifestSha256,g.cfg.diagnosisPins.artifactManifestSha256);
    assert.equal(await g.call('reviewer'),undefined);const input=g.guard.state.calls.get('reviewer').task;assert.ok(input.includes(stage.candidate.pins.contractSha256));assert.ok(!input.includes('ADVISORY_REPAIR_ONLY_MARKER'));g.finish('reviewer');assert.equal(g.guard.state.reviewerVerdict,'PASS');overlay=Buffer.concat([overlay,Buffer.from('drift')]);g.guard.finalizePublication();assert.equal(g.guard.state.reviewerVerdict,'UNKNOWN');assert.equal(g.guard.state.diagnosisRepair.semanticVerdict,'PASS');overlay=null;drift='';
    const authority=guardFor();await throughDiagnosis(authority);authority.cfg.task+='changed authority';assert.ok((await authority.call('coder')).block);
    const collision=guardFor();await throughWriter(collision,{innerPrefix:'shared'});await collision.call('reviewer');collision.finish('reviewer',{innerPrefix:'shared'});assert.equal(collision.guard.state.reviewerVerdict,'UNKNOWN');assert.equal(collision.guard.state.results[1].standardTestOperations.code,'INNER_CALL_ID_REUSED');assert.equal(collision.guard.state.results[2].standardTestOperations.code,'INNER_CALL_ID_REUSED');
  });
  await check('fresh semantic FAIL terminal; reviewer test exactly ONCE; actual producer repaired bytes final independent review',async()=>{
    const g=guardFor();await throughWriter(g);await g.call('reviewer');g.finish('reviewer',{text:JSON.stringify(verdict(policy.finalDiagnosisCandidate(g.cfg,g.cfg.diagnosisPins),'FAIL'))});assert.equal(g.guard.state.reviewerVerdict,'FAIL');for(const role of ['planner','coder','reviewer'])assert.ok((await g.call(role,{},role+'-again')).block);g.guard.finalizePublication();assert.equal(g.guard.state.reviewerVerdict,'FAIL');
    const extra=guardFor();await throughWriter(extra);await extra.call('reviewer');extra.finish('reviewer',{outcomes:['PASS','PASS']});assert.equal(extra.guard.state.reviewerVerdict,'UNKNOWN');
    const refused=guardFor({refuse:'reviewer-verdict.json'});await throughWriter(refused);await refused.call('reviewer');refused.finish('reviewer');assert.equal(refused.guard.state.reviewerVerdict,'UNKNOWN');
    const failureWorld=await world();const failureLaunch=await run(failureWorld);await finalizedHost(failureWorld,failureWorld.cfg(),'UNTRUSTED_PUBLICATION_HISTORY',{failFinalSummary:true});
    assert.equal(JSON.parse(failureWorld.files.get(path.join(failureWorld.cfg().runDir,'reviewer-verdict.json'))).verdict,'PASS','earlier stage PASS is retained, not silently erased');
    const failedStatus=await failureWorld.producer.status(failureLaunch.details.runDir,failureLaunch.details.launchId,'/fixture/owner-session');assert.equal(failedStatus.durableVerdict,'UNKNOWN');assert.ok(failedStatus.failures.host);
    const failWorld=await world();await run(failWorld);const terminal=await finalizedHost(failWorld,failWorld.cfg(),'UNTRUSTED_FAIL_HISTORY',{reviewFail:true});assert.equal(terminal.dispatches,3);assert.equal(terminal.completion.durableVerdict,'FAIL');
    const w=await world();await run(w);const result=await finalizedHost(w,w.cfg(),'UNTRUSTED_OTHER_HISTORY',{writerMutation:true,coder:{outcomes:['FAIL','PASS']}});assert.equal(result.dispatches,3);assert.equal(result.completion.durableVerdict,'PASS');assert.deepEqual(result.completion.diagnosisRepair.history[1].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);assert.ok(overlay);
  });
  await check('final reviewer safe fixed stages through ordinary terminal/sanitization/guard/publication/status; strict refusals retain history',async()=>{
    async function refusal(options,stage,{semantic,raw}={}){
      const w=await world();const launch=await run(w,'launch',options.contract?{diagnosisRepair:options.contract}:{});
      let captured=0;
      const result=await finalizedHost(w,w.cfg(),'FINAL_BOUNDARY_HISTORY',{coder:{outcomes:['FAIL','PASS']},...options,
        inspectReviewer(input,system){captured++;const candidate=JSON.parse(w.files.get(path.join(w.cfg().runDir,'repair-result.json'))).candidate;
          assertFinalReviewerInput(input,system,w.cfg(),candidate);options.afterInput?.();}});
      assert.equal(captured,1);assert.equal(result.dispatches,3);assert.equal(result.completion.durableVerdict,'UNKNOWN','refusal must survive terminal/sanitization: '+stage);
      const history=result.completion.diagnosisRepair.history,last=history.at(-1),code='DIAGNOSIS_REVIEW_'+stage;
      assert.equal(last.decision,'UNKNOWN');assert.equal(last.reason,'DIAGNOSIS_STAGE_UNQUALIFIED');assert.equal(last.qualificationStage,code);
      assert.deepEqual(history[1].standardTestOperations.operations.map(o=>o.status),['FAIL','PASS']);
      if(semantic)assert.equal(result.completion.diagnosisRepair.semanticVerdict,semantic);
      const helpers=JSON.parse(w.files.get(path.join(w.cfg().runDir,'helpers.json')));
      assert.equal(helpers.results[2].qualificationStage,code);assert.equal(helpers.lastFailure.code,'HELPER_RESULT_UNQUALIFIED');
      const notice=result.messages[2].content.at(-1).text;assert.ok(notice.includes(code));
      // Raw transport text is not a diagnostic/publication input. Check durable
      // projections and guard-owned notice, not the original tool-result block.
      const status=await w.producer.status(launch.details.runDir,launch.details.launchId,'/fixture/owner-session');
      assert.equal(status.durableVerdict,'UNKNOWN');assert.equal(status.diagnosisRepair.history.at(-1).qualificationStage,code);
      for(const marker of [raw,'PRIVATE_PUBLICATION_EXCEPTION_MARKER'].filter(Boolean)){
        assert.ok(!notice.includes(marker));assert.ok(!JSON.stringify(status).includes(marker));
        for(const [file,value] of w.files)if(/(?:helpers|diagnosis-repair-result|reviewer-verdict|completion|host-diagnostics)\.json$/.test(file))assert.ok(!String(value).includes(marker));
      }
      return last;
    }
    const good=cfg=>verdict(policy.finalDiagnosisCandidate(cfg,cfg.diagnosisPins));
    const raw='REJECTED_FINAL_OUTPUT_MARKER';
    const invalid=[cfg=>'prose '+raw+' '+JSON.stringify(good(cfg)),cfg=>'```json\n'+JSON.stringify(good(cfg))+'\n```'];
    for(const mutate of [v=>v.extraReceipt=raw,v=>v.contractSha256='0'.repeat(64),v=>v.findings.pop(),
      v=>v.findings[0].criterionId='owner-authority',v=>v.findings[0].citations[0].lineEnd=999999,
      v=>v.findings[0].citations[0].artifactId='missing',v=>v.verdict='FAIL',v=>v.findings[0].reason='雪'.repeat(1366)]){
      invalid.push(cfg=>{const v=good(cfg);mutate(v);return JSON.stringify(v);});
    }
    for(const text of invalid){const last=await refusal({reviewer:{text}},'ANSWER_VALIDATION',{raw});assert.equal(last.answer,null);}
    // Sanitization canonicalizes valid JSON (including whitespace/duplicate
    // decoded keys). Use actual schema-valid semantic volume for overall RED.
    const rich={...plain(contract),criteria:Array.from({length:16},(_,n)=>({...plain(contract.criteria[0]),id:'repair-'+n}))};
    await refusal({contract:rich,reviewer:{text:cfg=>{const v=good(cfg);for(const f of v.findings)f.reason='雪'.repeat(1365);
      const text=JSON.stringify(v);assert.ok(Buffer.byteLength(text)>65536);return text;}}},'ANSWER_VALIDATION');
    // Duplicates reaching the finalized consumer still refuse. This is a guard
    // test, not a substitute for the production-boundary cases above.
    for(const replace of [s=>s.replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'),
      s=>s.replace('"verdict":"PASS"','"verdict":"PASS","ver\\u0064ict":"PASS"')]){
      const g=guardFor();await throughWriter(g);await g.call('reviewer');
      g.finish('reviewer',{text:replace(JSON.stringify(verdict(policy.finalDiagnosisCandidate(g.cfg,g.cfg.diagnosisPins))))});
      assert.equal(g.guard.state.reviewerVerdict,'UNKNOWN');assert.equal(g.guard.state.results[2].qualificationStage,'DIAGNOSIS_REVIEW_ANSWER_VALIDATION');
    }
    await refusal({reviewer:{executionConflict:true,text:cfg=>JSON.stringify({...good(cfg),verdict:'FAIL',findings:findings('FAIL')})}},'EXECUTION_QUALIFICATION',{semantic:'FAIL'});
    await refusal({afterInput(){drift='identity';}},'CONTINUITY',{semantic:'PASS'});drift='';
    for(const reviewer of [{outcomes:[]},{outcomes:['PASS','PASS']},{outcomes:['FAIL']},{mutate:r=>{r.strictResult.joined=false;}},{innerPrefix:'coder'}]){
      await refusal({reviewer},'PRODUCER_QUALIFICATION',{semantic:'PASS'});
    }
    await refusal({refuseReviewerPublication:true},'PUBLICATION',{semantic:'PASS'});
  });
  await check('narrow default/supplied-plan/review-only/smoke/milestone controls and wrong-role fences',async()=>{
    assert.deepEqual(binding.requestedHelpers().map(r=>r.agent),['planner','coder','reviewer']);assert.equal(binding.requestedHelpers([binding.requestedHelpers()[0]]).length,1);assert.equal(binding.acceptComposition(undefined,3,false,{}).level,3);
    const definitions=source=>Function(importsOff(source.slice(source.indexOf('export function standardRoleDefinitions('),source.indexOf('// Parent uses this same ordinary L2 task')))+'\nreturn standardRoleDefinitions;')();
    const oldDefinitions=definitions(read(finalFixture+'prepare-coordinator.mjs')),newDefinitions=definitions(read(scripts+'prepare-coordinator.mjs'));
    for(const standardTestAdapter of [false,true]){
      const before=oldDefinitions('FIXED_GUARD',{standardTestAdapter}),after=newDefinitions('FIXED_GUARD',{standardTestAdapter});
      assert.deepEqual(after,before,'ordinary/L3/default generated role bytes unchanged');
      const diagnosisRoles=newDefinitions('FIXED_GUARD',{standardTestAdapter,diagnosisFinalReview:true});
      assert.deepEqual(diagnosisRoles.slice(0,2),before.slice(0,2),'planner/coder system bytes unchanged');
    }
    const ordinary=await world();assert.equal((await ordinary.run('dry-run',{pattern:undefined,diagnosisRepair:undefined,plan:undefined})).details.status,'ready');
    // Compare actual host input on all unaffected compositions, without scripted
    // helper success. Only the shared public/internal clarification may differ.
    const oldContract=helperContractFrom(read(dispatchFixture+'l2-helper-request-contract.mjs'));
    const newContract=helperContractFrom(read(scripts+'l2-helper-request-contract.mjs'));
    const pairRoutes=binding.requestedHelpers().slice(1),plan=JSON.stringify({plannerCount:0,tasks:[{id:'one',description:'Repair existing candidate',dependsOn:[]}]});
    const {symptom:unused,diagnosisId:milestoneId,...blindContract}=contract;
    const controls=[{}, {requestedHelpers:[binding.requestedHelpers()[0]]}, {requestedHelpers:pairRoutes,plan},
      {pattern:'review-only-v1',reviewChecks:[{id:'control',requirement:'Inspect',references:[artifact]}]},
      {pattern:'smoke-v1',smokeChecks:['review-only-contract'],writeSet:['agent/skills/headless-orchestration/tests/item4-review-only.test.cjs']},
      {pattern:'milestone-blind-v1',blindReview:{...blindContract,milestoneId}}];
    for(const control of controls){
      const w=await world();await w.run('launch',{pattern:undefined,diagnosisRepair:undefined,requestedHelpers:undefined,plan:undefined,...control});
      assert.equal(w.counts().hosts,1,JSON.stringify(w.diagnostics()));
      const before=await finalizedHost(w,w.cfg(),'CONTROL',{hostSource:read(dispatchFixture+'coordinator-l2-host.mjs'),helperContract:oldContract,inputOnly:true});
      const after=await finalizedHost(w,w.cfg(),'CONTROL',{inputOnly:true});
      assert.equal(after.hostInput.user,before.hostInput.user.replace(oldContract.L2_HELPER_REQUEST_CONTRACT,newContract.L2_HELPER_REQUEST_CONTRACT));
      assert.equal(after.hostInput.system,before.hostInput.system);
      assert.ok(!after.hostInput.user.includes('Validated diagnosisRepair DATA:\n'));
      assert.equal(after.dispatches,0);assert.equal(after.observations.children,0);
    }
    const review=await world();assert.equal((await review.run('dry-run',{pattern:'review-only-v1',requestedHelpers:undefined,plan:undefined,reviewChecks:[{id:'control',requirement:'Inspect',references:[artifact]}]})).details.status,'ready');
    const smoke=await world();assert.equal((await smoke.run('dry-run',{pattern:'smoke-v1',requestedHelpers:undefined,plan:undefined,smokeChecks:['review-only-contract'],writeSet:['agent/skills/headless-orchestration/tests/item4-review-only.test.cjs']})).details.status,'ready');
    const blind=await world();const {symptom,diagnosisId,...b}=contract;assert.equal((await blind.run('dry-run',{pattern:'milestone-blind-v1',requestedHelpers:undefined,plan:undefined,blindReview:{...b,milestoneId:diagnosisId}})).details.status,'ready');
    const pair=binding.requestedHelpers().slice(1),supplied={level:2,task:brief,cwd:root,writeSet:[artifact],evidenceRoots:[],requestedHelpers:pair};supplied.compositionIntent=binding.acceptComposition(pair,2,true,supplied);supplied.plan=JSON.stringify({plannerCount:0,tasks:[{id:'one',description:'Repair existing candidate',dependsOn:[]}]});assert.equal(current.executableSuppliedPlan(supplied),true);assert.ok(current.suppliedPlanTask(supplied).startsWith(brief));
    const wrong=guardFor();assert.ok((await wrong.call('planner',{model:'gpt-6.1-sol'})).block);assert.ok((await wrong.call('planner',{cwd:root})).block);assert.ok((await wrong.call('reviewer')).block);
  });
  console.log(JSON.stringify({schemaVersion:1,groups,failures,limits:'Synthetic model/ownership/test events qualify consumer policy only, not native/model execution, installed acceptance, filesystem locking, impartiality, ambient secrecy or whole-launch closure. No source-test children started.'}));
  assert.equal(failures.length,0,failures.join('; '));
})();
