// Provider-free causal fixture: REAL SDK tool registration, binding and loop.
// NOT normal-model qualification. No provider/services, runtime resolver,
// native inputs, process census, model rehearsal or trial is invoked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const candidate = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const baseline = process.env.OWNER879_BASELINE === '1';
// Narrow current-candidate01 SOURCE seam, not historical runtime authority.
// No arbitrary source override and no mutation of the frozen beforeimage.
const candidate01Red = process.env.OWNER879_CANDIDATE01_RED === '1';
assert.ok(!(baseline && candidate01Red));
const source = baseline ? 'C:\\Users\\you\\.pi' : candidate01Red
  ? 'C:\\Users\\you\\round10.3-owner879-tooling-candidate-01' : candidate;
const boot = require(path.join(baseline ? candidate : source,'agent/skills/headless-orchestration/scripts/node-test-bootstrap.cjs'));
const checked = require(path.join(candidate,'agent/skills/headless-orchestration/scripts/run-node-file.cjs'));
const parent = boot.physical(process.env.OWNER879_CHECKS_ROOT,'dir');
assert.equal(fs.readdirSync(parent).length,0,'fixture needs NEW empty own external checks');
for(const boundary of [source,candidate]) assert.equal(checked.overlaps(parent,boundary),false);
const root = path.join(parent,'fixture'); fs.mkdirSync(root); boot.physical(root,'dir');
const cwd = path.join(root,'workspace'); fs.mkdirSync(cwd);
const evidence = path.join(root,'evidence'); fs.mkdirSync(evidence);
const agentDir = path.join(root,'agent'); fs.mkdirSync(agentDir);
// Literal deterministic two-file fixture; no interpolated executable code.
fs.writeFileSync(path.join(cwd,'add.cjs'),"'use strict'; module.exports = (a,b) => a+b;\n",{flag:'wx'});
const test = path.join(cwd,'add.test.cjs');
fs.writeFileSync(test,"'use strict'; require('node:assert/strict').equal(require('./add.cjs')(2,3),5);\n",{flag:'wx'});
const recipe = await import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
const sdkEntry = 'C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\index.js';
const sdk = await import(pathToFileURL(sdkEntry).href);
const sdkRequire = createRequire(sdkEntry);
const jiti = sdkRequire('jiti').createJiti(sdkEntry,{fsCache:false,moduleCache:false,
  alias:{'@earendil-works/pi-coding-agent':sdkEntry}});
const feature = baseline ? null : await jiti.import(path.join(source,'pi-orchestrator-extension/src/worker-test-tooling.ts'));
globalThis.fetch = () => { throw Error('PROVIDER_SERVICE_ACCESS_DENIED'); };
const model = {provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:16000,maxTokens:1000};
const modelRuntime = new Proxy({}, {get(_t,key){
  if(key==='getModel')return()=>model;
  if(key==='getAll'||key==='getAvailable')return()=>[];
  return()=>{throw Error('MODEL_PROVIDER_SERVICE_ACCESS_DENIED:'+String(key));};
}});
const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
const refs=[];let session,unsubscribe,activeRole;
async function roleSession(role){
  unsubscribe?.();session?.dispose();activeRole=role;
  const binding={cwd,writeSet:['add.cjs','add.test.cjs'],evidenceRoots:[evidence],sourceRoot:source,role,helperCallId:role+'-ordinary-helper-call'};
  let systemPrompt;
  if(feature){
    const argv=feature.standardHelperToolingArguments(binding);
    assert.equal(argv[0],'--extension');assert.equal(argv[1],path.join(source,'pi-orchestrator-extension/src/worker-test-tooling.ts'));
    assert.deepEqual(JSON.parse(argv[3]),binding,'exact producer nonsecret binding, not bash input');
    const definitions=recipe.standardRoleDefinitions('Full binding guard.');
    const definition=definitions.find(d=>d.name===role);systemPrompt=definition.systemPrompt;
    assert.ok(definition.tools.includes('bash'));
    if(role==='reviewer')assert.deepEqual(definition.tools,['read','bash','grep','find','ls']);
    assert.match(systemPrompt,/pi-test-node-file/);assert.doesNotMatch(systemPrompt,/normal approved hidden bootstrap/);
    assert.match(recipe.STANDARD_TEST_REHEARSAL_TASK,/one built-in assertion/i);
    // Assert this exported generator is the one actual preparation writes.
    assert.match(fs.readFileSync(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs'),'utf8'),/for \(const role of standardRoleDefinitions\(guard\)\) write/);
  } else {
    // Current beforeimage automatically generated tooling paragraph lacks an
    // invokable operation. Do not invent a historical role wrapper/generator.
    const original=fs.readFileSync(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs'),'utf8');
    assert.match(original,/normal approved hidden bootstrap/);
    assert.doesNotMatch(original,/pi-test-node-file/);
    systemPrompt='Provider-free beforeimage bash invocation; no model request.';
  }
  const loader=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,
    noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt,
    additionalExtensionPaths:[path.join(source,'pi-orchestrator-extension/src/worker-execution-constraints.ts'),
      ...(feature?[feature.standardHelperToolingArguments(binding)[1]]:[])],
    // Public ResourceLoader override supplies declared extension flag values,
    // exactly the producer's serialized CLI DATA; the REAL default extension
    // still calls pi.getFlag. No fake context or direct tool dispatch.
    extensionsOverride:loaded=>{
      if(feature)loaded.runtime.flagValues.set(feature.STANDARD_TEST_BINDING_FLAG,feature.standardHelperToolingArguments(binding)[3]);
      return loaded;
    }});
  await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
  if(feature){
    const loaded=loader.getExtensions();
    const extension=loaded.extensions.find(e=>e.path===feature.standardHelperToolingArguments(binding)[1]);
    assert.ok(extension?.flags.has(feature.STANDARD_TEST_BINDING_FLAG));
    assert.ok(extension?.tools.has('bash'),'real default file extension registration');
    // These are current production delivery checks, NOT proof CLI/producer ran.
    const producer=fs.readFileSync(path.join(source,'agent/extensions/subagent.ts'),'utf8');
    assert.match(producer,/if \(standardScope\) args\.push\(\.\.\.standardHelperToolingArguments\(\{ \.\.\.standardScope,/);
    assert.match(producer,/role: agent\.name, sourceRoot: String\(command\.runtimeFreshness\?\.sourceRoot\) \}\)\)/);
    assert.match(producer,/helperCallId: _toolCallId/);
    assert.match(producer,/args\.push\("--append-system-prompt", agent\.systemPrompt\)/);
  }
  ({session}=await sdk.createAgentSession({cwd,agentDir,modelRuntime,model,settingsManager,resourceLoader:loader,
    tools:role==='coder'?['read','bash','edit','write']:['read','bash','grep','find','ls'],sessionManager:sdk.SessionManager.inMemory(cwd)}));
  unsubscribe=session.subscribe(()=>{});
  await session.bindExtensions({mode:'json',onError:()=>{throw Error('EXTENSION_ERROR');}});
  assert.ok(session.getActiveToolNames().includes('bash'));
  if(role==='reviewer'){assert.ok(!session.getActiveToolNames().includes('write'));assert.ok(!session.getActiveToolNames().includes('edit'));}
}
async function drive(args,id=randomUUID()){
  let calls=0;
  session.agent.streamFunction=()=>{
    const message={role:'assistant',api:'offline',provider:'fixture',model:'offline',timestamp:Date.now(),
      usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
      stopReason:calls++===0?'toolUse':'stop',content:[]};
    if(message.stopReason==='toolUse')message.content=[{type:'toolCall',id,name:'bash',arguments:args}];
    return {async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};
  };
  // Existing finite SDK fixture seam: deterministic in-memory toolCall stream,
  // no provider lookup/request, fake ExtensionContext or internal dispatch.
  await session.agent.prompt('Exercise only the registered bash operation.');
  const result=session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId===id);
  assert.ok(result);return result;
}
const command=file=>'pi-test-node-file '+JSON.stringify({test:file});
const snapshot=()=>fs.readdirSync(cwd).sort().map(n=>[n,fs.readFileSync(path.join(cwd,n),'utf8')]);
const spellings=file=>[
  ['forwardslash',file.replaceAll('\\','/')],
  ['JSONescaped-backslash',file],
  ['mixed',file.replace('\\Users\\','/Users\\').replace('\\workspace\\','/workspace\\')],
];
const scratches=new Set();
function qualified(tool,file,requested,id,status){
  assert.equal(tool.isError,false);
  const ref=JSON.parse(tool.content[0].text);assert.deepEqual(tool.details,ref);
  assert.equal(ref.operation,'pi-test-node-file');assert.equal(ref.status,status);
  assert.equal(ref.role,activeRole);assert.equal(ref.helperCallId,activeRole+'-ordinary-helper-call');
  assert.equal(ref.toolCallId,id);assert.equal(ref.test,file);assert.equal(ref.requestedTest,requested);
  assert.equal(ref.stage,'test-result');assert.equal(ref.testPassed,status==='PASS');
  assert.equal(ref.code,status==='PASS'?null:'TEST_NOT_PASSED');
  for(const facts of [ref.syntax,ref.bootstrapSyntax,ref.runner])assert.equal(boot.closedOK(facts),true);
  const actual=JSON.parse(fs.readFileSync(ref.resultPath,'utf8'));
  assert.equal(actual.schemaVersion,1);assert.equal(actual.launchId,ref.launchId);
  assert.equal(actual.started,true);assert.ok(Number.isSafeInteger(actual.pid)&&actual.pid>0);
  assert.equal(actual.spawnerror,null);assert.equal(actual.setupError,null);assert.equal(actual.joined,true);assert.equal(actual.signal,null);
  assert.equal(actual.testPassed,status==='PASS');assert.equal(actual.closecode===0,status==='PASS');
  assert.equal(checked.accepted(actual,ref.launchId),status==='PASS');assert.equal(checked.consume(ref.resultPath,ref.launchId),status==='PASS');
  const admission=JSON.parse(fs.readFileSync(path.join(ref.scratch,'runner/test-admission.json'),'utf8'));
  assert.equal(admission.test,file);assert.equal(admission.launchId,ref.launchId);assert.equal(admission.accepted,status==='PASS');assert.deepEqual(admission.result,actual);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ref.scratch,'reference.json'),'utf8')),ref);
  assert.equal(checked.overlaps(ref.scratch,cwd),false);assert.equal(checked.overlaps(ref.scratch,evidence),false);
  assert.equal(path.dirname(ref.scratch),root);assert.ok(!scratches.has(ref.scratch));scratches.add(ref.scratch);
  refs.push(ref);return ref;
}
async function matrix(file,status){
  for(const [spelling,requested]of spellings(file))for(const nullable of [true,false]){
    const id=activeRole+'-'+status+'-'+spelling+'-'+(nullable?'null':'absent');
    const before=snapshot(),evidenceBefore=fs.readdirSync(evidence);
    const open=fs.openSync,fds=[];
    fs.openSync=function(...a){const fd=open.apply(this,a);if(a[1]==='wx')fds.push(fd);return fd;};
    let tool;
    try{tool=await drive({command:command(requested),...(nullable?{timeout:null}:{})},id);}finally{fs.openSync=open;}
    for(const fd of fds)assert.throws(()=>fs.fstatSync(fd),'outer descriptors closed after actual tool return');
    qualified(tool,file,requested,id,status);
    assert.deepEqual(snapshot(),before,'operation did not write workspace');assert.deepEqual(fs.readdirSync(evidence),evidenceBefore);
  }
}
try{
  if(candidate01Red){
    for(const role of ['reviewer','coder']){
      await roleSession(role);
      const requested=test.replaceAll('\\','/'),id=role+'-causal-forwardslash';
      const before=snapshot();const tool=await drive({command:command(requested),...(role==='reviewer'?{timeout:null}:{})},id);
      assert.equal(tool.isError,false);const ref=JSON.parse(tool.content[0].text);
      assert.equal(ref.status,'UNKNOWN');assert.equal(ref.code,'TEST_RESULT_UNQUALIFIED');assert.equal(ref.test,requested);
      assert.equal(ref.role,role);assert.equal(ref.toolCallId,id);assert.equal(ref.helperCallId,role+'-ordinary-helper-call');
      for(const facts of [ref.syntax,ref.bootstrapSyntax,ref.runner])assert.ok(boot.closedOK(facts));
      const actual=JSON.parse(fs.readFileSync(ref.resultPath,'utf8'));
      assert.equal(checked.accepted(actual,ref.launchId),true);assert.equal(checked.consume(ref.resultPath,ref.launchId),true);
      const admission=JSON.parse(fs.readFileSync(path.join(ref.scratch,'runner/test-admission.json'),'utf8'));
      assert.equal(admission.test,test);assert.notEqual(admission.test,ref.test);assert.equal(admission.accepted,true);assert.deepEqual(admission.result,actual);
      assert.deepEqual(snapshot(),before);refs.push(ref);
    }
    fs.writeFileSync(path.join(parent,'candidate01-causal-red.json'),JSON.stringify({source,refs,strictChildPASS:true,operationUNKNOWN:true,
      delivery:'real SDK/default extension/getFlag/generated roles; injected flag seam, NOT ordinary CLI delivery or model qualification'},null,2)+'\n',{flag:'wx'});
    assert.equal(refs[0].status,'PASS','causal RED: actual strict childPASS is lost at canonical identity comparison');
  }
  await roleSession('reviewer');
  const before=snapshot();
  const first=await drive({command:command(test),timeout:null},'standard-call');
  if(baseline){
    fs.writeFileSync(path.join(parent,'red.json'),JSON.stringify({beforeimage:source,boundSdkBash:true,standardCall:first.isError?'REFUSED':'UNQUALIFIED',preparationRecipeMissingOperation:true})+'\n',{flag:'wx'});
    assert.equal(first.isError,false,'RED: current public bash cannot invoke the missing standard operation');
    assert.equal(JSON.parse(first.content[0].text).status,'PASS');
  }
  assert.equal(first.isError,false);const r=JSON.parse(first.content[0].text);refs.push(r);
  assert.equal(r.status,'PASS');assert.equal(r.role,'reviewer');assert.equal(r.toolCallId,'standard-call');assert.equal(r.test,test);
  assert.equal(r.helperCallId,'reviewer-ordinary-helper-call');
  await matrix(test,'PASS');
  assert.equal(checked.consume(r.resultPath,r.launchId),true);assert.ok(boot.closedOK(r.syntax)&&boot.closedOK(r.bootstrapSyntax)&&boot.closedOK(r.runner));
  assert.equal(checked.overlaps(r.scratch,cwd),false);assert.equal(path.dirname(r.scratch),root);
  assert.deepEqual(snapshot(),before,'reviewer made no workspace writes');
  const ordinary=await drive({command:"printf 'ordinary-delegation'"});assert.equal(ordinary.isError,false);assert.match(ordinary.content[0].text,/ordinary-delegation/);
  for(const timeout of [0,1,'0',false]){
    const bad=await drive({command:command(test),timeout});assert.equal(bad.isError,true);assert.match(bad.content[0].text,/NO_FORCE_KILL_CONSTRAINT/);
  }
  const nested=await drive({command:command(test),extra:{timeout:0}});assert.equal(nested.isError,true);assert.match(nested.content[0].text,/NO_FORCE_KILL_CONSTRAINT/);
  const malformed=['pi-test-node-file',' pi-test-node-file {}','pi-test-node-file []','pi-test-node-file {"test":"a","test":"b"}',
    'pi-test-node-file {"test":"a","cwd":"b"}','pi-test-node-file {"test":"a"} && echo bad',
    'pi-test-node-file {"test":"$(node bad)"}','pi-test-node-file {"test":"`node bad`"}',
    'pi-test-node-file {"test":"%TEMP%/a.cjs"}','pi-test-node-file {"test":5}'];
  for(const text of malformed){const names=fs.readdirSync(root);const bad=await drive({command:text,timeout:null});assert.equal(bad.isError,true,text);assert.deepEqual(fs.readdirSync(root),names);}
  const outside=path.join(evidence,'outside.cjs');fs.writeFileSync(outside,"require('node:assert/strict').equal(1,1);\n",{flag:'wx'});
  const linked=path.join(root,'linked');fs.symlinkSync(cwd,linked,'junction');
  const hardTarget=path.join(cwd,'hard-target.cjs');fs.writeFileSync(hardTarget,"require('node:assert/strict').equal(1,1);\n",{flag:'wx'});
  const hard=path.join(cwd,'hard.cjs');fs.linkSync(hardTarget,hard);
  const invalidExtension=path.join(cwd,'invalid.txt');fs.writeFileSync(invalidExtension,'not executable',{flag:'wx'});
  for(const file of [test+'\\..\\add.test.cjs','relative.cjs',outside,path.join(linked,'add.test.cjs'),hard,invalidExtension]){
    const names=fs.readdirSync(root);const bad=await drive({command:command(file)});assert.equal(bad.isError,false);
    const ref=JSON.parse(bad.content[0].text);assert.notEqual(ref.status,'PASS');assert.equal(ref.scratch,null);assert.deepEqual(fs.readdirSync(root),names);
  }
  // Only fixture author writes the assertion-failure file; never the reviewer.
  const fail=path.join(cwd,'failure.cjs');fs.writeFileSync(fail,"require('node:assert/strict').equal(1,2);\n",{flag:'wx'});
  await matrix(fail,'FAIL');
  // Consumer negatives are derived from ACTUAL success, never seeded passing
  // PID/launch/close facts. Reference JSON by itself is never qualifying proof.
  const result=JSON.parse(fs.readFileSync(r.resultPath,'utf8'));
  assert.equal(checked.consume(r.resultPath,'wrong-launch'),false);
  assert.equal(checked.consume(path.join(root,'missing.json'),r.launchId),false);
  const invalid=path.join(root,'malformed.json');fs.writeFileSync(invalid,'{',{flag:'wx'});assert.equal(checked.consume(invalid,r.launchId),false);
  for(const change of [{testPassed:false},{pid:null},{started:false},{schemaVersion:2},{joined:false},{closecode:null},{spawnerror:'ENOENT'},{setupError:'TOOLING_ERROR'},{signal:'unknown'}])assert.equal(checked.accepted({...result,...change},r.launchId),false);
  // Parent qualification negatives: intercept only own readback AFTER a real
  // checked child has closed. Mutations derive from its actual receipt/result;
  // no fabricated positive PID, launch/start/close facts or production seam.
  const qualificationNegatives=[];
  for(const kind of ['missing-admission','malformed-admission','foreign-test','caller-spelling-test','wrong-admission-launch',
    'accepted-type','accepted-mismatch','result-launch','return-file-mismatch','missing-result','malformed-result',
    'unstarted','pid','spawnerror','setupError','unjoined','closecode','signal']){
    const read=fs.readFileSync;let observed,mutated=false;
    const resultChange={unstarted:{started:false},pid:{pid:null},spawnerror:{spawnerror:'ENOENT'},setupError:{setupError:'TOOLING_ERROR'},
      unjoined:{joined:false},closecode:{closecode:null},signal:{signal:'unknown'}}[kind];
    fs.readFileSync=function(p,...rest){
      const raw=read.call(this,p,...rest),name=String(p);
      if(name.endsWith('\\runner\\test-admission.json')){
        const admission=JSON.parse(String(raw));observed=structuredClone(admission);mutated=true;
        assert.equal(checked.accepted(admission.result,admission.launchId),true,'negative derives from real strict childPASS');
        if(kind==='missing-admission')throw Object.assign(new Error('fixture absent'),{code:'ENOENT'});
        if(kind==='malformed-admission')return '{';
        if(kind==='foreign-test')admission.test=outside;
        if(kind==='caller-spelling-test')admission.test=admission.test.replaceAll('\\','/');
        if(kind==='wrong-admission-launch')admission.launchId='wrong-launch';
        if(kind==='accepted-type')admission.accepted='true';
        if(kind==='accepted-mismatch')admission.accepted=false;
        if(kind==='result-launch')admission.result.launchId='wrong-launch';
        if(kind==='return-file-mismatch')admission.result.testPassed=false;
        if(resultChange){Object.assign(admission.result,resultChange);admission.accepted=false;}
        return JSON.stringify(admission);
      }
      if(name.endsWith('\\result.json')){
        if(kind==='missing-result')throw Object.assign(new Error('fixture absent'),{code:'ENOENT'});
        if(kind==='malformed-result')return '{';
        if(resultChange)return JSON.stringify({...JSON.parse(String(raw)),...resultChange});
      }
      return raw;
    };
    let negative;
    try{negative=await drive({command:command(test.replaceAll('\\','/'))},'negative-'+kind);}finally{fs.readFileSync=read;}
    assert.equal(negative.isError,false);assert.ok(mutated);assert.ok(observed);
    const ref=JSON.parse(negative.content[0].text);assert.equal(ref.status,'UNKNOWN',kind);assert.equal(ref.testPassed,false);
    assert.equal(ref.code,resultChange?'TEST_EXECUTION_UNQUALIFIED':'TEST_RESULT_UNQUALIFIED');
    assert.ok(boot.closedOK(ref.runner));assert.equal(checked.consume(ref.resultPath,ref.launchId),true,'untouched actual child file still PASS');
    qualificationNegatives.push({kind,reference:ref,actualChild:observed.result});
  }
  for(const change of [{started:false},{pid:null},{spawnerror:'ENOENT'},{setupError:'TOOLING_ERROR'},{closecode:1},{closecode:null},{signal:'unknown'},{joined:false}])assert.equal(boot.closedOK({...r.runner,...change}),false);
  // A preexisting receipt may never turn bootstrap failure into wrapper0/PASS.
  const originalOpen=fs.openSync;let collision=false,collisionTool;
  fs.openSync=function(p,...a){
    if(String(p).endsWith('\\runner\\stdout.txt')){
      fs.writeFileSync(path.join(path.dirname(String(p)),'test-admission.json'),JSON.stringify({result})+'\n',{flag:'wx'});collision=true;
    }
    return originalOpen.call(this,p,...a);
  };
  try{collisionTool=await drive({command:command(test)},'receipt-collision');}finally{fs.openSync=originalOpen;}
  assert.ok(collision);const collisionRef=JSON.parse(collisionTool.content[0].text);
  assert.equal(collisionRef.status,'UNKNOWN');assert.equal(collisionRef.code,'BOOTSTRAP_FAILED');
  assert.equal(collisionRef.runner.started,true);assert.equal(collisionRef.runner.joined,true);assert.notEqual(collisionRef.runner.closecode,0);
  assert.equal(checked.consume(collisionRef.resultPath,collisionRef.launchId),true,'even actual childPASS does not waive bootstrap failure');
  // Reused output, overlap, link and substitution refused before effects by
  // the unchanged checked planner / immutable binding validation.
  const args=[cwd,source,test,path.dirname(r.resultPath),r.launchId,evidence];
  await assert.rejects(checked.run(args));
  await assert.rejects(checked.run([cwd,source,test,path.join(cwd,'overlap'),'overlap',evidence]));
  const immutable={cwd,writeSet:['add.cjs','add.test.cjs'],evidenceRoots:[evidence],sourceRoot:source,role:'reviewer',helperCallId:'id'};
  for(const extra of ['scratch','env','runtime','output','cwdOverride'])assert.throws(()=>boot.validateBinding({...immutable,[extra]:root}));
  assert.throws(()=>boot.validateBinding({...immutable,sourceRoot:'C:\\Users\\you\\.pi'}));
  const namesBeforeOverlap=fs.readdirSync(root);
  const overlap=await boot.run({...immutable,evidenceRoots:[root]},test,'overlap-negative');
  assert.equal(overlap.status,'UNKNOWN');assert.equal(overlap.code,'OUTPUT_OVERLAP');assert.equal(overlap.scratch,null);
  assert.deepEqual(fs.readdirSync(root),namesBeforeOverlap);
  // Finite real syntax failure, setup refusal, natural close and fd-finally.
  const syntaxBad=path.join(cwd,'syntax.cjs');fs.writeFileSync(syntaxBad,'const = ;\n',{flag:'wx'});
  const fds=[];const open=fs.openSync;
  fs.openSync=function(...a){const fd=open.apply(this,a);if(a[1]==='wx')fds.push(fd);return fd;};
  let syntax;
  try{syntax=await boot.launch(path.join(root,'syntax-negative'),cwd,['--check',syntaxBad]);}finally{fs.openSync=open;}
  assert.equal(syntax.started,true);assert.equal(syntax.joined,true);assert.notEqual(syntax.closecode,0);assert.equal(boot.closedOK(syntax),false);
  for(const fd of fds)assert.throws(()=>fs.fstatSync(fd));
  const setup=await boot.launch(path.join(root,'syntax-negative'),cwd,['--check',test]);assert.equal(setup.started,false);assert.equal(setup.setupError,'EEXIST');
  await roleSession('coder');
  await matrix(test,'PASS');await matrix(fail,'FAIL');
  // Run the existing focused checked-launcher safety fixture unchanged. This
  // uses its documented one-root argv and real spawn/setup failure seams.
  const safetyRoot=path.join(root,'checked-safety');fs.mkdirSync(safetyRoot);
  const safety=await boot.launch(path.join(root,'checked-safety-launch'),cwd,[path.join(candidate,'agent/skills/headless-orchestration/tests/run-node-file.test.cjs'),safetyRoot]);
  assert.equal(boot.closedOK(safety),true,'unchanged checked-runner safety fixture');
  // Reuse its literal environment assertion CODE to prove the OUTER launch
  // path too, not just the checked launcher's test-child environment.
  process.env.INERT_SECRET='inert-test-only';process.env.PI_SESSION_ID='inert-lineage';
  process.env.NODE_OPTIONS='--no-warnings';process.env.NODE_PATH='inert-injection';
  let outerEnvironment;
  try { outerEnvironment=await boot.launch(path.join(root,'outer-environment'),cwd,[path.join(safetyRoot,'fixtures','success.cjs')]); }
  finally { for(const key of ['INERT_SECRET','PI_SESSION_ID','NODE_OPTIONS','NODE_PATH'])delete process.env[key]; }
  assert.equal(boot.closedOK(outerEnvironment),true);
  assert.match(fs.readFileSync(path.join(root,'outer-environment','stdout.txt'),'utf8'),/UTF-8: ✓/);
  fs.writeFileSync(path.join(parent,'summary.json'),JSON.stringify({qualification:'provider-free SDK prerequisites only; NOT normal-model rehearsal',
    refs,qualificationNegatives,receiptCollision:collisionRef,safety,outerEnvironment,syntaxNegative:syntax,setupNegative:setup,descriptorClosure:true,ordinaryDelegation:true,rawTimeoutGuard:true,
    noWorkspaceWritesByReviewer:true,naturalDirectChildrenClosed:true,wholeLaunchClosure:'not inferred; existing observer/outside reconciliation remains parent-owned'},null,2)+'\n',{flag:'wx'});
  console.log('PASS real bound SDK bash; generated reviewer recipe; independent role references; strict consumer and unchanged checked-runner safety fixture');
}finally{unsubscribe?.();session?.dispose();}
