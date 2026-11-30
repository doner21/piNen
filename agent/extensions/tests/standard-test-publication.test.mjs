// Finite provider-free production-seam check, not a normal-model rehearsal.
// Fixed child mode runs generated roles through real SDK/bash and fixed Node.
// Parent consumes ONLY the real SDK events through ordinary producer retention,
// then the production L2 guard via a real SDK tool loop. No fake ctx/dispatch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
const require=createRequire(import.meta.url),self=fileURLToPath(import.meta.url);
const candidate=path.resolve(path.dirname(self),'../../..'),live=path.resolve('C:/Users/you/.pi');
const roleBindingIndex=process.argv.indexOf('--standard-helper-test-binding');
// Fixed candidate04 SOURCE only, never old runtime state or earlier-source RED.
const candidate04=path.resolve('C:/Users/you/round10.3-owner879-tooling-candidate-04');
const red=process.argv.includes('--candidate04-red'),ambiguous=process.argv.includes('--ambiguous-ids');
const contamination=['before-false','before-true','after-false','after-true'].find(v=>process.argv.includes('--malformed-'+v));
const cross=process.argv.includes('--cross-role-test-first')?'test-first':process.argv.includes('--cross-role-read-first')?'read-first':null;
const summaryChange=['missing','contradictory','oversized'].find(v=>process.argv.includes('--summary-'+v));
if(process.argv[2]!=='--sdk-role'){
  assert.ok(process.argv.slice(2).every(v=>['--candidate04-red','--malformed-before-false','--malformed-before-true','--malformed-after-false','--malformed-after-true','--ambiguous-ids','--cross-role-test-first','--cross-role-read-first','--summary-missing','--summary-contradictory','--summary-oversized'].includes(v)),'explicit finite fixture flags only; only fixed candidate04 SOURCE qualifies this causal RED');
  assert.ok(!red || contamination && !ambiguous && !cross && !summaryChange,'candidate04 RED requires ONLY the malformed observational negative');
}
const source=process.argv[2]==='--sdk-role' ? JSON.parse(process.argv[roleBindingIndex+1]).sourceRoot : red?candidate04:candidate;
assert.ok(source===candidate04 || source===candidate,'only fixed candidate04 source or this candidate');
const sdkEntry='C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const sdk=await import(pathToFileURL(sdkEntry));
const sr=createRequire(sdkEntry),jiti=sr('jiti').createJiti(sdkEntry,{fsCache:false,moduleCache:false,alias:{'@earendil-works/pi-coding-agent':sdkEntry,'@sinclair/typebox':sr.resolve('typebox')}});
const boot=require(path.join(candidate,'agent/skills/headless-orchestration/scripts/node-test-bootstrap.cjs'));
const ops=require(path.join(candidate,'agent/extensions/lib/standard-test-operations.cjs'));
const recipe=await import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')));
const feature=await jiti.import(path.join(source,'pi-orchestrator-extension/src/worker-test-tooling.ts'));
const producer=await jiti.import(path.join(source,'agent/extensions/subagent.ts'));
const {parseArgs}=await import(pathToFileURL(path.join(path.dirname(sdkEntry),'cli/args.js')));
const {toJsonEvent}=await import(pathToFileURL(path.join(path.dirname(sdkEntry),'modes/json-event.js')));
const {createCapture}=require(path.join(source,'agent/extensions/lib/helper-diagnostics.cjs'));
// Candidate04 predates the exported seam. Extract its EXACT full production
// parser and its own state/helper declarations; only wrap/export, never replace
// or reorder its statements. GREEN calls the actual exported producer function.
function candidate04LineConsumer(){
  const text=fs.readFileSync(path.join(candidate04,'agent/extensions/subagent.ts'),'utf8');
  const from=text.indexOf('\t\tconst parseLine = (line: string) => {');
  const to=text.indexOf('\n\n\t\tchild.stdout.on',from);assert.ok(from>0 && to>from);
  const declarations=['const messages: JsonEventMessage[] = [];','let agentEnded = false;','let terminalAssistant: { text: string; stopReason?: string; errorMessage?: string } | undefined;','const assistantFailures: string[] = [];','const recoveredFailures: string[] = [];'];
  for(const line of declarations)assert.ok(text.includes(line));
  const helper=text.slice(text.indexOf('function getAssistantText('),text.indexOf('// History is for FAILED/partial-work'));
  const code=helper+'\nreturn function(diagnostic,standardTests){\n'+declarations.join('\n')+'\n'+text.slice(from,to)+'\nreturn {parseLine,messages,assistantFailures,recoveredFailures,get terminalAssistant(){return terminalAssistant;},get agentEnded(){return agentEnded;}};};';
  const ts=require('C:/Users/you/.pi/node_modules/typescript/lib/typescript.js');
  return Function(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText)();
}
const consumeLines=red?candidate04LineConsumer():producer.createSubagentLineConsumer;
if(process.argv[2]!=='--sdk-role')assert.equal(typeof consumeLines,'function');
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_ACCESS_DENIED');};
const model={provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:16000,maxTokens:1000};
const modelRuntime=new Proxy({}, {get(_t,key){if(key==='getModel')return()=>model;if(key==='getAll'||key==='getAvailable')return()=>[];if(key==='refresh')return async options=>{assert.equal(options.allowNetwork,false);};return()=>{throw Error('PROVIDER_SERVICE_ACCESS_DENIED:'+String(key));};}});
const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
function sequence(calls){let index=0;return()=>{const call=calls[index++];const message={role:'assistant',api:'offline',provider:'fixture',model:'offline',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:call?'toolUse':'stop',content:call?[{type:'toolCall',id:call.id,name:call.tool,arguments:call.args}]:[{type:'text',text:'{"verdict":"PASS"}'}]};return{async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};};}
const stream=(tool,args,id)=>sequence(tool?[{tool,args,id}]:[]);
async function newSession(cwd,agentDir,loader,tools){await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);const {session}=await sdk.createAgentSession({cwd,agentDir,modelRuntime,model,settingsManager,resourceLoader:loader,tools,sessionManager:sdk.SessionManager.inMemory(cwd)});await session.bindExtensions({mode:'json',onError:()=>{throw Error('EXTENSION_ERROR');}});return session;}
if(process.argv[2]==='--sdk-role'){
  // ACTUAL OS argv, standard producer generator, SDK CLI parser, loader flag
  // delivery and default file extension/getFlag; no injected runtime flag map.
  const parsed=parseArgs(process.argv.slice(3));assert.deepEqual(parsed.diagnostics,[]);
  const binding=JSON.parse(parsed.unknownFlags.get(feature.STANDARD_TEST_BINDING_FLAG));
  const definition=recipe.standardRoleDefinitions('Binding provider-free fixture.', { standardTestAdapter: true }).find(r=>r.name===binding.role);
  assert.ok(definition.tools.includes('bash'));assert.match(definition.systemPrompt,/pi-test-node-file/);
  if(binding.role==='reviewer')assert.deepEqual(definition.tools,['read','bash','grep','find','ls']);
  const test=path.join(binding.cwd,'add.test.cjs');
  const agentDir=boot.physical(process.env.APPDATA,'dir');
  const services=await sdk.createAgentSessionServices({cwd:binding.cwd,agentDir,settingsManager,modelRuntime,extensionFlagValues:parsed.unknownFlags,resourceLoaderOptions:{noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt:definition.systemPrompt,
    additionalExtensionPaths:[path.join(binding.sourceRoot,'pi-orchestrator-extension/src/worker-execution-constraints.ts'),...parsed.extensions]}});
  assert.deepEqual(services.diagnostics,[]);assert.deepEqual(services.resourceLoader.getExtensions().errors,[]);
  const {session}=await sdk.createAgentSessionFromServices({services,model,tools:definition.tools,sessionManager:sdk.SessionManager.inMemory(binding.cwd)});
  await session.bindExtensions({mode:'json',onError:()=>{throw Error('EXTENSION_ERROR');}});
  const unsub=session.subscribe(e=>process.stdout.write(JSON.stringify(toJsonEvent(e))+'\n'));
  try{
    const testID=process.env.OWNER879_TEST_ID,readID=process.env.OWNER879_READ_ID;
    assert.ok(testID && readID);
    session.agent.streamFunction=sequence([{tool:'read',args:{path:test},id:readID},{tool:'bash',args:{command:'pi-test-node-file '+JSON.stringify({test:test.replaceAll('\\','/')}),timeout:null},id:testID}]);
    await session.agent.prompt('Read the test THEN run the standard operation in successive turns of this ONE prompt; completion deliberately contains no references.');await session.waitForIdle();
  }
  finally{unsub();session.dispose();}
}else{
  const root=boot.physical(process.env.OWNER879_CHECKS_ROOT,'dir');
  assert.equal(require(path.join(candidate,'agent/skills/headless-orchestration/scripts/run-node-file.cjs')).overlaps(root,candidate),false);
  const cwd=path.join(root,'workspace');fs.mkdirSync(cwd);boot.physical(cwd,'dir');
  const evidence=path.join(root,'evidence');fs.mkdirSync(evidence);
  fs.writeFileSync(path.join(cwd,'add.cjs'),"'use strict'; module.exports=(a,b)=>a+b;\n",{flag:'wx',encoding:'utf8'});
  const test=path.join(cwd,'add.test.cjs');fs.writeFileSync(test,"'use strict'; require('node:assert/strict').equal(require('./add.cjs')(2,3),5);\n",{flag:'wx',encoding:'utf8'});
  const hostAgent=path.join(root,'host-agent');fs.mkdirSync(hostAgent);
  const {createL2Guard}=await import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/coordinator-l2-host.mjs')));
  const ownership=await jiti.import(path.join(live,'pi-orchestrator-extension/src/worker-ownership.ts'));
  // Explicit model-free admission seam; real public bytes identify these
  // finite inputs. This is NOT normal runtime/shared-service admission.
  const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const runtime={state:'live',cli:path.join(path.dirname(sdkEntry),'cli.js'),sourceRoot:source,piVersion:'provider-free-fixture',orchestratorVersion:'provider-free-fixture',revision:'cb6fce97ebaa53e456bc82dbc07b26f99e0a655b',cliSha256:digest(path.join(path.dirname(sdkEntry),'cli.js')),sdkSha256:digest(sdkEntry),sourceSha256:digest(path.join(source,'agent/extensions/subagent.ts')),dependencies:{fixture:'public-source-only'},frozenReason:null,errors:[]};
  const snapshots={},publications={},inventories=[],directReceipts=[],directJoins=[],actualEvents=new Map();
  const cfg={cwd,writeSet:['add.cjs','add.test.cjs'],evidenceRoots:[evidence],runtimeFreshness:runtime};
  const guard=createL2Guard(cfg,{beforeDispatch:async()=>{},readTask:()=>recipe.STANDARD_TEST_REHEARSAL_TASK,publish:(name,v)=>{publications[name]=structuredClone(v);fs.writeFileSync(path.join(root,name),JSON.stringify(v,null,2)+'\n',{encoding:'utf8'});}});
  async function runRole(role,outerId,pi,activeGuard=guard){
    const binding={cwd,writeSet:[...cfg.writeSet],evidenceRoots:[evidence],sourceRoot:source,role,helperCallId:outerId};
    const retained=producer.createStandardTestRetention?.(binding,runtime,v=>{snapshots[role]=v;activeGuard.retainStandardTests?.(role,outerId,v);});
    const argv=feature.standardHelperToolingArguments(binding),parsed=parseArgs(argv);
    assert.deepEqual(parsed.extensions,[path.join(source,'pi-orchestrator-extension/src/worker-test-tooling.ts')]);assert.deepEqual(JSON.parse(parsed.unknownFlags.get(feature.STANDARD_TEST_BINDING_FLAG)),binding);
    const envRoot=path.join(root,'role-env-'+randomUUID());fs.mkdirSync(envRoot);const baseEnv=boot.freshEnvironment(envRoot);
    const previous=actualEvents.get('coder')?.events;
    const testID=cross==='read-first' && role==='reviewer'?previous.find(e=>e.type==='tool_execution_start' && e.toolName==='read').toolCallId:role+'-tool|'+randomUUID();
    const readID=ambiguous?testID:cross==='test-first' && role==='reviewer'?previous.find(e=>e.type==='tool_execution_start' && e.toolName==='bash').toolCallId:role+'-read|'+randomUUID();
    const env={...baseEnv,OWNER879_TEST_ID:testID,OWNER879_READ_ID:readID};
    const launchId=randomUUID();let tracker,release,ready=false,out,err,handle;
    try{
    out=fs.openSync(path.join(envRoot,'sdk-stdout.jsonl'),'wx');err=fs.openSync(path.join(envRoot,'sdk-stderr.txt'),'wx');
    handle=ownership.prepareOwnedWorker('C:/Program Files/nodejs/node.exe',[self,'--sdk-role',...argv],{cwd,env,windowsHide:true,shell:false,detached:false,stdio:['ignore','pipe','pipe']},{launchId,attachOwnership(v){tracker=v;}},r=>{release=r;if(ready)r();});
    const child=handle.worker;const events=[],wireEvents=[];let buffer='',stderr='',parseError,transportError;
    const capture=createCapture({agent:role,toolCallId:outerId});let observationThrows=0;
    const diagnostic={event(e){try{capture.event(e);}catch(error){observationThrows++;throw error;}}};
    const consumer=consumeLines(diagnostic,retained);
    const malformed=JSON.stringify({type:'tool_execution_end',toolName:'read',toolCallId:{toString:0},isError:contamination?.endsWith('true')??false,result:{content:[]}});
    if(contamination?.startsWith('before'))consumer.parseLine(malformed);
    const started=handle.started.then(child=>({child}),error=>({error}));
    const parse=line=>{if(!line.trim())return;consumer.parseLine(line);const e=JSON.parse(line);wireEvents.push(e);if(e.type==='tool_execution_start'||e.type==='tool_execution_end'||e.type==='message_end'&&e.message?.role==='toolResult')events.push(e);if(e.type==='message_end'&&e.message?.role==='toolResult'&&e.message.toolName==='bash'){assert.equal(e.message.isError,false);directReceipts.push(e.message.details);}if(e.type==='message_end'&&e.message?.role==='assistant'&&e.message.stopReason==='stop')assert.equal(e.message.content[0].text,'{"verdict":"PASS"}');};
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{try{fs.writeSync(out,chunk,null,'utf8');}catch(e){transportError ||= e;}buffer+=chunk;const lines=buffer.split('\n');buffer=lines.pop();for(const line of lines){try{parse(line);}catch(e){parseError ||= e;}}});
    child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{try{fs.writeSync(err,chunk,null,'utf8');}catch(e){transportError ||= e;}stderr+=chunk;});
    const close=new Promise(resolve=>{child.once('error',error=>{transportError=error;});child.once('close',(code,signal)=>resolve({code,signal}));});
    ownership.activateOwnedWorker(child);ready=true;if(release)release();
    const start=await started,launched=start.child;
    const receipt=stage=>({agent:role,launchId,pid:launched.pid,observedAt:new Date().toISOString(),stage,provider:'openai-codex',model:role==='coder'?'gpt-6.1-sol':'gpt-6-astra',thinkingLevel:'high',runtimeFreshness:runtime,exitCode:stage==='closure'?child.exitCode:null,signal:null,processTree:tracker.current()});
    if(launched)pi?.events.emit('subagent:ownership',receipt('launch'));
    const closed=await close;await handle.ended;if(buffer.trim()){try{parse(buffer);}catch(e){parseError ||= e;}}
    if(contamination?.startsWith('after'))consumer.parseLine(malformed);
    const tree=tracker?.current() || {status:'unknown',reason:'no creation-bound inventory'};inventories.push(tree);
    const roleReceipts=events.filter(e=>e.type==='message_end'&&e.message?.toolName==='bash').map(e=>e.message.details);
    for(const r of roleReceipts)directJoins.push({role,launchId:r.launchId,children:[r.syntax,r.bootstrapSyntax,r.runner,r.strictResult].map(f=>{const members=tree.members?.filter(m=>m.pid===f?.pid)||[];return{pid:f?.pid??null,identity:members.length===1?members[0]:null,status:members.length===1?'BOUND':'UNKNOWN'};})});
    fs.writeFileSync(path.join(root,'direct-pid-joins.json'),JSON.stringify(directJoins,null,2)+'\n',{encoding:'utf8'});
    fs.writeFileSync(path.join(root,'natural-inventories.json'),JSON.stringify(inventories,null,2)+'\n',{encoding:'utf8'});
    // Own failure streams only; never used as qualification or diagnostics.
    if(closed.code!==0)fs.writeFileSync(path.join(envRoot,'failure-stderr.txt'),stderr,{flag:'wx',encoding:'utf8'});
    if(start.error || transportError || parseError)throw start.error || transportError || parseError;
    assert.deepEqual(closed,{code:0,signal:null});assert.match(stderr,/NO_FORCE_KILL_GUARD_READY:v1/);
    assert.equal(tree.status,'clean');assert.equal(tree.nativeJob.empty,true);assert.equal(tree.nativeJob.observerEnded,true);
    assert.equal(observationThrows,contamination?1:0,'REAL diagnostic coercion exception counted, not substituted');
    assert.equal(consumer.terminalAssistant?.text,'{"verdict":"PASS"}');assert.equal(consumer.terminalAssistant?.stopReason,'stop');assert.equal(consumer.agentEnded,true);
    assert.deepEqual(consumer.assistantFailures,[]);
    const closure=receipt('closure');pi?.events.emit('subagent:ownership',closure);
    const retainedValue=retained?.finish();actualEvents.set(role,{binding,events,wireEvents,retainedValue,terminal:consumer.terminalAssistant,observationThrows});
    fs.writeFileSync(path.join(root,'natural-inventories.json'),JSON.stringify(inventories,null,2)+'\n',{encoding:'utf8'});
    // Actual-derived negative: composition keeps its original snapshot; only
    // returned final details are changed, never process/start/close facts.
    const finalValue=structuredClone(retainedValue);
    if(summaryChange && role==='reviewer'){
      if(summaryChange==='missing')delete finalValue.identities;
      if(summaryChange==='contradictory')finalValue.identities.entries[0].phases=1;
      if(summaryChange==='oversized')finalValue.identities.entries[0].id='x'.repeat(131073);
    }
    return {content:[{type:'text',text:'{"verdict":"PASS"}'}],details:{agent:role,provider:'openai-codex',model:role==='coder'?'gpt-6.1-sol':'gpt-6-astra',processTree:closure,runtimeFreshness:runtime,...(finalValue?{standardTestOperations:finalValue}:{})}};
    }finally{
      if(handle)await handle.ended;
      const lastTree=tracker?.current();if(lastTree && !inventories.includes(lastTree) && !inventories.some(t=>t.launchId===lastTree.launchId))inventories.push(lastTree);
      fs.writeFileSync(path.join(root,'natural-inventories.json'),JSON.stringify(inventories,null,2)+'\n',{encoding:'utf8'});
      for(const fd of [out,err])if(fd!==undefined)fs.closeSync(fd);
    }
  }
  const loader=new sdk.DefaultResourceLoader({cwd,agentDir:hostAgent,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt:'Provider-free finite L2 public projection seam.',extensionFactories:[guard.factory,pi=>{pi.registerTool({name:'subagent',label:'finite ordinary child event source',description:'Provider-free child/event-source seam only',parameters:sr('typebox').Type.Object({agent:sr('typebox').Type.String(),provider:sr('typebox').Type.String(),model:sr('typebox').Type.String(),thinkingLevel:sr('typebox').Type.String(),task:sr('typebox').Type.String()}),execute:async(id,p)=>runRole(p.agent,id,pi)});} ]});
  const host=await newSession(cwd,hostAgent,loader,['subagent']);
  try{for(const role of ['coder','reviewer']){host.agent.streamFunction=stream('subagent',{agent:role,provider:'openai-codex',model:role==='coder'?'gpt-6.1-sol':'gpt-6-astra',thinkingLevel:'high',task:recipe.STANDARD_TEST_REHEARSAL_TASK},role+'-outer|'+randomUUID());await host.agent.prompt('Use exactly this role.');await host.waitForIdle();}}
  finally{host.dispose();}
  assert.equal(directReceipts.length,2);assert.ok(directReceipts.every(r=>r.status==='PASS'));
  const rows=publications['helpers.json'].results;
  assert.deepEqual(rows.map(r=>r.agent),['coder','reviewer']);assert.ok(rows.every(r=>r.reason==='ACCEPTED'));
  const survive=rows.every(r=>ops.exactlyOnePASS(r.standardTestOperations));
  assert.ok([...actualEvents.values()].every(v=>v.events.filter(e=>e.type==='tool_execution_start').map(e=>e.toolName).join(',')==='read,bash'),'actual read THEN bash in one SDK prompt');
  if(contamination || ambiguous || cross || summaryChange){
    assert.equal(survive,red,'candidate04 loses malformed JSON end before collector; GREEN refuses identical actual passing test flow');
    if(!red)assert.ok(rows.every(r=>!ops.exactlyOnePASS(r.standardTestOperations)),'both affected collections fenced');
    if(ambiguous && !red)assert.ok(rows.every(r=>r.standardTestOperations.invocationCount===1 && r.standardTestOperations.invalidEvents>0),'one actual test per role; ambiguity is not an unrun test');
    if(cross)assert.ok(rows.every(r=>r.standardTestOperations.code==='INNER_CALL_ID_REUSED'),'both affected cross-role collections fenced');
    fs.writeFileSync(path.join(root,red?'causal-red.json':'causal-refusal.json'),JSON.stringify({source,contamination,ambiguous,cross,summaryChange,observationalExceptions:[...actualEvents.values()].map(v=>v.observationThrows),terminals:[...actualEvents.values()].map(v=>v.terminal),directJoins,publishedReceiptsSurvive:survive,actualTests:directReceipts.map(r=>({role:r.role,status:r.status,syntax:r.syntax,bootstrapSyntax:r.bootstrapSyntax,runner:r.runner,strictResult:r.strictResult,resultPath:r.resultPath})),collections:rows.map(r=>r.standardTestOperations),closure:'creation-bound natural jobs only; outside reconciliation UNKNOWN'},null,2)+'\n',{flag:'wx',encoding:'utf8'});
    fs.writeFileSync(path.join(root,'all-natural-inventories.json'),JSON.stringify(inventories,null,2)+'\n',{flag:'wx',encoding:'utf8'});
    console.log(red?'RED reproduced: real tests PASS/close, candidate04 loses malformed end in real diagnostic and incorrectly qualifies':'GREEN: real tests PASS/close, contaminated or ambiguous collection refused');
    assert.equal(survive,false,'causal qualification: malformed JSON event must reach collector (candidate04 RED)');
  }else{
  assert.equal(survive,true);assert.equal(publications['reviewer-verdict.json'].verdict,'PASS');
  const receipts=rows.map(r=>r.standardTestOperations.operations[0]);assert.equal(receipts[0].test,test);assert.equal(receipts[1].test,test);assert.notEqual(receipts[0].launchId,receipts[1].launchId);assert.notEqual(receipts[0].scratch,receipts[1].scratch);
  const negatives=[];
  const lifecycle=actualEvents.get('coder').wireEvents;
  const expected=consumeLines(createCapture({agent:'coder',toolCallId:'terminal-control'}));
  for(const e of lifecycle)expected.parseLine(JSON.stringify(e));
  const realCapture=createCapture({agent:'coder',toolCallId:'terminal-throw-control'});let terminalThrows=0;
  const throwing=consumeLines({event(e){realCapture.event(e);if(e.type==='agent_end'||e.type==='message_end'&&e.message?.role==='assistant'){terminalThrows++;throw Error('FINITE_OBSERVER_EXCEPTION');}}});
  for(const e of lifecycle)throwing.parseLine(JSON.stringify(e));
  assert.ok(terminalThrows>0);assert.deepEqual(throwing.terminalAssistant,expected.terminalAssistant);assert.equal(throwing.agentEnded,true);assert.deepEqual(throwing.messages,expected.messages);assert.deepEqual(throwing.assistantFailures,expected.assistantFailures);
  negatives.push({name:'real diagnostic plus local observational throw cannot skip actual-derived terminal/message bookkeeping',terminalThrows});
  // Successful/error ordinary read retains unchanged real diagnostic behavior.
  const readEvents=lifecycle.filter(e=>e.toolName==='read'||e.message?.toolName==='read');
  const errorCapture=createCapture({agent:'coder',toolCallId:'ordinary-error-control'}),errorConsumer=consumeLines(errorCapture);
  for(const e of structuredClone(readEvents)){if(e.type==='tool_execution_end'){e.isError=true;e.result={content:[{type:'text',text:'ENOENT: no such file or directory'}]};}if(e.type==='message_end')e.message.isError=true;errorConsumer.parseLine(JSON.stringify(e));}
  assert.equal(errorCapture.snapshot().count,1);assert.equal(errorCapture.snapshot().records[0].code,'ENOENT');
  negatives.push({name:'ordinary error still reaches unchanged real diagnostic capture'});
  // Readback itself remains strict, not merely a status/counts check.
  for(const change of [{strictResult:null},{syntax:null},{bootstrapSyntax:null},{runner:null},{testPassed:false},{code:'TEST_NOT_PASSED'}]){
    const collection=structuredClone(rows[0].standardTestOperations);Object.assign(collection.operations[0],change);
    assert.equal(ops.exactlyOnePASS(collection),false);negatives.push({name:'actual-derived incomplete public readback '+Object.keys(change)[0]});
  }
  function checkNegative(name,events,binding=actualEvents.get('coder').binding){const c=producer.createStandardTestRetention(binding,runtime,()=>{}),lines=consumeLines(createCapture({agent:binding.role,toolCallId:binding.helperCallId}),c);for(const e of events)lines.parseLine(JSON.stringify(e));const out=ops.project(c.finish(),binding,runtime);assert.equal(ops.exactlyOnePASS(out),false,name);if(name==='bounded operation overflow'){assert.equal(out.invocationCount,5);assert.equal(out.omitted,1);assert.equal(out.operations.length,4);assert.ok(out.overflow>0);}negatives.push({name,readback:out});}
  const original=actualEvents.get('coder').events;
  const clone=()=>structuredClone(original);
  checkNegative('no invocation',[]);
  checkNegative('missing start',clone().filter(e=>e.type!=='tool_execution_start'));
  checkNegative('missing end',clone().filter(e=>e.type!=='tool_execution_end'));
  checkNegative('missing finalized result',clone().filter(e=>e.type!=='message_end'));
  checkNegative('duplicate start',[...clone(),...clone()]);
  checkNegative('cross-role IDs/details',actualEvents.get('reviewer').events);
  function mutate(name,fn){const events=clone();for(const e of events){const r=e.type==='tool_execution_end'?e.result:e.type==='message_end'?e.message:null;if(r && r.details?.operation==='pi-test-node-file'){fn(r.details);r.content=[{type:'text',text:JSON.stringify(r.details)}];}}checkNegative(name,events);}
  const foreign=path.join(evidence,'foreign.cjs');fs.writeFileSync(foreign,"require('node:assert/strict').equal(1,1);\n",{flag:'wx',encoding:'utf8'});
  mutate('foreign test',r=>{r.test=foreign;r.requestedTest=foreign;});
  mutate('foreign output',r=>{r.resultPath=path.join(evidence,'planted-result.json');});
  mutate('redacted binding echo',r=>{r.secret=r.test;});
  mutate('forged source details',r=>{r.sourceRoot=live;});
  for(const [key,value]of Object.entries({schemaVersion:2,launchId:'foreign',started:false,pid:null,spawnerror:'ENOENT',setupError:'TOOLING_ERROR',closecode:null,signal:'SIGTERM',joined:false,testPassed:false}))mutate('actual-derived malformed strict '+key,r=>{r.strictResult[key]=value;});
  for(const stage of ['syntax','bootstrapSyntax','runner'])mutate('incomplete '+stage,r=>{r[stage].joined=false;});
  mutate('forged role',r=>{r.role='reviewer';});
  mutate('forged helper call',r=>{r.helperCallId='foreign';});
  mutate('forged inner call',r=>{r.toolCallId='foreign';});
  const contradiction=clone();const final=contradiction.find(e=>e.type==='message_end' && e.message.toolName==='bash');final.message.details.status='UNKNOWN';final.message.details.testPassed=false;final.message.content=[{type:'text',text:JSON.stringify(final.message.details)}];checkNegative('contradictory final',contradiction);
  const forged=clone();forged.find(e=>e.type==='message_end' && e.message.toolName==='bash').message.content=[{type:'text',text:'{"status":"PASS"}'}];checkNegative('forged prose',forged);
  const over=clone();for(const e of over)if(e.type==='tool_execution_end')e.result.content[0].text+='x'.repeat(20000);checkNegative('oversized end',over);
  checkNegative('bounded operation overflow',[...clone(),...clone(),...clone(),...clone(),...clone()]);
  for(const [name,b,r]of [['changed original scope',{...actualEvents.get('coder').binding,writeSet:['foreign.cjs']},runtime],['changed admitted source',actualEvents.get('coder').binding,{...runtime,sourceRoot:live}],['changed admitted runtime',actualEvents.get('coder').binding,{...runtime,sdkSha256:'foreign'}]]){
    assert.equal(ops.exactlyOnePASS(ops.project(snapshots.coder,b,r)),false,name);negatives.push({name});
  }
  const ordinary=original.filter(e=>e.toolName==='read' || e.message?.toolName==='read');
  const testEvents=original.filter(e=>e.toolName==='bash' || e.message?.toolName==='bash');
  const rename=(events,id,name)=>structuredClone(events).map(e=>{const m=e.type==='message_end'?e.message:e;if(id!==undefined)m.toolCallId=id;if(name!==undefined)m.toolName=name;return e;});
  const testID=testEvents[0].toolCallId;
  checkNegative('prior ordinary/test reuse',[...rename(ordinary,testID),...structuredClone(testEvents)]);
  checkNegative('later ordinary/test reuse',[...structuredClone(testEvents),...rename(ordinary,testID)]);
  checkNegative('unsupported prior tool',[...rename(ordinary,'unsupported-id','not_registered'),...structuredClone(testEvents)]);
  checkNegative('unsupported later tool',[...structuredClone(testEvents),...rename(ordinary,'unsupported-id','not_registered')]);
  for(const [label,index] of [['start',0],['end',1],['final',2]]){
    checkNegative('ordinary missing '+label,[...ordinary.filter((_,i)=>i!==index),...structuredClone(testEvents)]);
    checkNegative('ordinary duplicate '+label,[...ordinary.slice(0,index+1),...structuredClone([ordinary[index]]),...ordinary.slice(index+1),...structuredClone(testEvents)]);
  }
  for(const index of [0,1,2])checkNegative('test duplicate phase '+index,[...testEvents.slice(0,index+1),...structuredClone([testEvents[index]]),...testEvents.slice(index+1)]);
  checkNegative('test final before end',[testEvents[0],testEvents[2],testEvents[1]]);
  checkNegative('test end before start',[testEvents[1],testEvents[0],testEvents[2]]);
  checkNegative('ordinary final before end',[ordinary[0],ordinary[2],ordinary[1],...structuredClone(testEvents)]);
  checkNegative('ordinary orphan before test',[ordinary[1],ordinary[2],...structuredClone(testEvents)]);
  const renamed=structuredClone(ordinary);renamed[1].toolName='bash';checkNegative('ordinary tool name change',[...renamed,...structuredClone(testEvents)]);
  for(const id of ['',null,42,'has space','x'.repeat(257),'x'.repeat(20000),'control\u0000id','\ud800','\ud801'])checkNegative('ordinary malformed ID '+String(id).length,[...rename(ordinary,id),...structuredClone(testEvents)]);
  const filled=[];for(let i=0;i<256;i++)filled.push(...rename(ordinary,'cap-'+i));
  checkNegative('identity cap overflow then real test',[...filled,...structuredClone(testEvents)]);
  checkNegative('test then identity cap overflow',[...structuredClone(testEvents),...filled]);
  const incomplete=producer.createStandardTestRetention(actualEvents.get('coder').binding,runtime,()=>{});
  incomplete.event(testEvents[0]);incomplete.finish();for(const e of testEvents.slice(1))incomplete.event(e);
  assert.equal(ops.exactlyOnePASS(ops.project(incomplete.finish(),actualEvents.get('coder').binding,runtime)),false,'incomplete close snapshot cannot requalify');negatives.push({name:'incomplete snapshot is sticky; no requalification'});
  const errorOrdinary=structuredClone(ordinary);errorOrdinary[1].isError=true;errorOrdinary[2].message.isError=true;
  const control=(name,events)=>{const c=producer.createStandardTestRetention(actualEvents.get('coder').binding,runtime,()=>{});for(const e of events)c.event(e);assert.equal(ops.exactlyOnePASS(ops.project(c.finish(),actualEvents.get('coder').binding,runtime)),true,name);};
  control('ordinary errors are not malformed',[...errorOrdinary,...structuredClone(testEvents)]);
  control('per-ID interleaving',[ordinary[0],testEvents[0],ordinary[1],testEvents[1],ordinary[2],testEvents[2]]);
  control('exact 256 identity boundary',[...filled.slice(0,255*3),...structuredClone(testEvents)]);
  const opaque=structuredClone(ordinary);for(const [i,k]of [[0,'args'],[1,'result']])Object.defineProperty(opaque[i],k,{get(){throw Error('ORDINARY_PAYLOAD_READ');}});
  Object.defineProperty(opaque[2].message,'details',{get(){throw Error('ORDINARY_PAYLOAD_READ');}});
  control('ordinary arguments/results never inspected',[...opaque,...structuredClone(testEvents)]);
  for(const index of [1,2]){const events=structuredClone(ordinary);delete (index===2?events[index].message:events[index]).isError;checkNegative('ordinary malformed error phase '+index,[...events,...structuredClone(testEvents)]);}
  const dataOnly=rename(ordinary,'ordinary-receipt-id');dataOnly[1].result=testEvents[1].result;Object.assign(dataOnly[2].message,{content:testEvents[2].message.content,details:testEvents[2].message.details});
  const noCall=producer.createStandardTestRetention(actualEvents.get('coder').binding,runtime,()=>{});for(const e of dataOnly)noCall.event(e);assert.equal(noCall.finish().invocationCount,0,'ordinary details cannot invent a test');
  const longCommand=structuredClone(testEvents);longCommand[0].args.command+=' '.repeat(4097);checkNegative('command bound before copying',longCommand);
  const badPath=structuredClone(testEvents);const rejected=path.join(evidence,'never-retain-rejected.cjs');badPath[0].args.command='pi-test-node-file '+JSON.stringify({test:rejected});
  const rejectCollector=producer.createStandardTestRetention(actualEvents.get('coder').binding,runtime,()=>{});for(const e of badPath)rejectCollector.event(e);const rejectedSnapshot=rejectCollector.finish();assert.ok(!JSON.stringify(rejectedSnapshot).includes(rejected),'rejected paths not retained');assert.equal(ops.exactlyOnePASS(ops.project(rejectedSnapshot,actualEvents.get('coder').binding,runtime)),false);negatives.push({name:'rejected path absent from retention'});
  assert.ok(rows.every(r=>!Object.hasOwn(r.standardTestOperations,'identities')),'no public raw-tool ledger');
  for(const change of [v=>delete v.identities,v=>v.identities.entries.push(v.identities.entries[0]),v=>v.identities.entries[0].phases=1,v=>v.identities.entries[0].id='x'.repeat(20000),v=>v.identities.entries[0].reserved=true]){
    const v=structuredClone(snapshots.coder);change(v);assert.equal(ops.exactlyOnePASS(ops.project(v,actualEvents.get('coder').binding,runtime)),false);negatives.push({name:'missing/contradictory/oversized saved identity summary'});
  }
  // A collector exception is latched, even if the surrounding parser swallows it.
  const bad=producer.createStandardTestRetention(actualEvents.get('coder').binding,runtime,()=>{});
  bad.event(Object.defineProperty({},'type',{get(){throw Error('fixture collector exception');}}));for(const e of original)bad.event(e);
  assert.equal(ops.exactlyOnePASS(ops.project(bad.finish(),actualEvents.get('coder').binding,runtime)),false);negatives.push({name:'collector exception latch'});
  // Real assertion failure, not a seeded nonzero/start/PID/close fixture.
  fs.writeFileSync(path.join(cwd,'add.cjs'),"'use strict'; module.exports=()=>0;\n",{encoding:'utf8'});
  const {toolBoundary}=require(path.join(source,'agent/extensions/lib/runtime-freshness.cjs'));
  let failedPublication;
  const failGuard=createL2Guard(cfg,{beforeDispatch:async()=>{},readTask:()=>'',publish:(name,v)=>{if(name==='helpers.json'){failedPublication=structuredClone(v);fs.writeFileSync(path.join(root,'failed-helper-publication.json'),JSON.stringify(v,null,2)+'\n',{encoding:'utf8'});}}});
  const failLoader=new sdk.DefaultResourceLoader({cwd,agentDir:hostAgent,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,extensionFactories:[failGuard.factory,pi=>pi.registerTool({name:'subagent',label:'unsuccessful helper',description:'real assertion failure retention',parameters:sr('typebox').Type.Object({agent:sr('typebox').Type.String(),provider:sr('typebox').Type.String(),model:sr('typebox').Type.String(),thinkingLevel:sr('typebox').Type.String(),task:sr('typebox').Type.String()}),execute:toolBoundary(pi,'subagent',async(id,p)=>({...await runRole(p.agent,id,pi,failGuard),isError:true}),()=>runtime)})]});
  const failHost=await newSession(cwd,hostAgent,failLoader,['subagent']);try{failHost.agent.streamFunction=stream('subagent',{agent:'coder',provider:'openai-codex',model:'gpt-6.1-sol',thinkingLevel:'high',task:'real assertion failure'},'coder-failure-outer');await failHost.agent.prompt('negative');await failHost.waitForIdle();}finally{failHost.dispose();}
  const failed=failedPublication.results[0].standardTestOperations;
  assert.equal(failedPublication.results[0].isError,true);
  assert.equal(failed.operations[0].status,'FAIL');assert.equal(ops.exactlyOnePASS(failed),false);negatives.push({name:'real assertion failure retained on unsuccessful helper through saved-result restoration',readback:failed});
  // A standalone planted/forged details object is not host producer authority.
  const forgedGuard=createL2Guard(cfg,{beforeDispatch:async()=>{},readTask:()=>'',publish:(name,v)=>{if(name==='helpers.json')publications.forged=v;}});
  const forgerLoader=new sdk.DefaultResourceLoader({cwd,agentDir:hostAgent,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,extensionFactories:[forgedGuard.factory,pi=>pi.registerTool({name:'subagent',label:'forged',description:'negative',parameters:sr('typebox').Type.Object({agent:sr('typebox').Type.String(),provider:sr('typebox').Type.String(),model:sr('typebox').Type.String(),thinkingLevel:sr('typebox').Type.String(),task:sr('typebox').Type.String()}),execute:async()=>({content:[{type:'text',text:'{"verdict":"PASS"}'}],details:{standardTestOperations:snapshots.reviewer,runtimeFreshness:runtime}})})]});
  const forger=await newSession(cwd,hostAgent,forgerLoader,['subagent']);try{forger.agent.streamFunction=stream('subagent',{agent:'coder',provider:'openai-codex',model:'gpt-6.1-sol',thinkingLevel:'high',task:'negative'},'forged-outer');await forger.agent.prompt('negative');await forger.waitForIdle();}finally{forger.dispose();}
  assert.equal(ops.exactlyOnePASS(publications.forged.results[0].standardTestOperations),false);
  // Reconcile direct PID references ONLY to the already-created inventories.
  // Missing/ambiguous membership remains UNKNOWN; no second census or births.
  const joins=receipts.map((r,i)=>({role:r.role,children:[r.syntax,r.bootstrapSyntax,r.runner,r.strictResult].map(f=>{const members=inventories[i].members.filter(m=>m.pid===f.pid);return {pid:f.pid,identity:members.length===1?members[0]:null,status:members.length===1?'BOUND':'UNKNOWN'};})}));
  fs.writeFileSync(path.join(root,'summary.json'),JSON.stringify({causalGreen:true,normalModelRehearsal:false,delivery:'actual OS argv + standard generator + SDK CLI parser/extensionFlagValues/getFlag; finite event-source seam, NOT full ordinary CLI main/runtime admission',negatives,joins,closure:'actual creation-bound jobs clean, empty and observer-ended; outside reconciliation UNKNOWN (writer no query authority)'},null,2)+'\n',{flag:'wx',encoding:'utf8'});
  // Include the real failure child job as well, after all natural joins.
  fs.writeFileSync(path.join(root,'all-natural-inventories.json'),JSON.stringify(inventories,null,2)+'\n',{flag:'wx',encoding:'utf8'});
  console.log('PASS causal publication: both actual per-role receipts survive prose omission; '+negatives.length+' negatives; natural observer closure');
}
}
