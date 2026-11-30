'use strict';
// Model-free instruction composition through the exact preparer and consumers.
// Full function bodies (AST selected, never replacement prompt templates).
// Public runtime/admission/SDK/creation are inert seams, NOT launch qualification.
// Usage: node --experimental-vm-modules <this> <public-B> <overlay-or-B> <NEW-output>
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const vm = require('node:vm'), { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url'), { randomUUID } = require('node:crypto');
const B = path.resolve(process.argv[2]), C = path.resolve(process.argv[3]), O = path.resolve(process.argv[4]);
const pubRequire = createRequire(path.join(B, 'pi-orchestrator-extension/package.json'));
const ts = pubRequire('typescript');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const source = relative => fs.readFileSync(fs.existsSync(path.join(C, relative)) ? path.join(C, relative) : path.join(B, relative), 'utf8');
const deny = () => { throw Error('REAL_EFFECT_DENIED'); };
// Deny before evaluating any production code. This fixture starts no OS child,
// SDK session, timer, native observer, provider, service or Git operation.
for (const n of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) require('node:child_process')[n] = deny;
require('node:module').syncBuiltinESMExports();
global.fetch = deny;
function physical(p) {
  p = path.resolve(p);
  for (let a=p;; a=path.dirname(a)) { const s=fs.lstatSync(a); assert(!s.isSymbolicLink()); if(s.isFile())assert.equal(s.nlink,1); if(path.dirname(a)===a)break; }
  assert.equal(fs.realpathSync.native(p),p); return p;
}
physical(O); assert(!O.startsWith(B+path.sep) && !O.startsWith(C+path.sep));
const observations=[];
// Same AST/full-body technique as test-round10-1-command-task.cjs. Recursively
// include local function/constant dependencies; imported boundaries are explicit.
function functions(relative, names, bindings={}) {
  const text=source(relative), ast=ts.createSourceFile(relative,text,ts.ScriptTarget.Latest,true);
  const declarations=new Map();
  for(const n of ast.statements) {
    if(ts.isFunctionDeclaration(n)&&n.name)declarations.set(n.name.text,n);
    if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(ts.isIdentifier(d.name))declarations.set(d.name.text,n);
  }
  const chosen=new Set();
  function add(name) {
    if(Object.hasOwn(bindings,name)||chosen.has(name)||!declarations.has(name))return;
    chosen.add(name);
    function walk(n) { if(ts.isIdentifier(n))add(n.text); ts.forEachChild(n,walk); }
    walk(declarations.get(name));
  }
  names.forEach(add);
  const body=[...chosen].map(n=>declarations.get(n).getText(ast)).join('\n').replace(/^export /gm,'');
  const code=ts.transpileModule(body+'\nreturn {'+names.join(',')+'};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  return vm.compileFunction(code,Object.keys(bindings),{filename:relative})(...Object.values(bindings));
}
const roleSource=scripts+'prepare-coordinator.mjs';
const baselineRehearsal=functions(roleSource,['STANDARD_TEST_REHEARSAL_TASK']).STANDARD_TEST_REHEARSAL_TASK;
const baselineText=fs.readFileSync(path.join(B,roleSource),'utf8');
const rehearsalLiteral=/export const STANDARD_TEST_REHEARSAL_TASK = (`[\s\S]*?`);/.exec(baselineText)[1];
assert.equal(baselineRehearsal,vm.runInNewContext(rehearsalLiteral),'rehearsal task unchanged byte-for-byte');
const pureBindings={path,JSON};
const parser=functions('pi-orchestrator-extension/src/ordinary-registration.ts',['parseOrchestrateCommandArgs'],pureBindings);
// Production formatters are local/imported pure functions. Only continuation
// route provisioning is inert: this test never creates a recovery handoff.
// Resolve named pure imports only from the ordinary module's declared imports.
function promptApi() {
  const relative='pi-orchestrator-extension/src/ordinary-registration.ts';
  const text=source(relative),ast=ts.createSourceFile(relative,text,ts.ScriptTarget.Latest,true);
  const bindings={path, injectContinuationGuardrail:()=>''};
  for(const n of ast.statements)if(ts.isImportDeclaration(n)&&ts.isStringLiteral(n.moduleSpecifier)&&n.moduleSpecifier.text.startsWith('.')&&n.importClause?.namedBindings&&ts.isNamedImports(n.importClause.namedBindings)) {
    for(const e of n.importClause.namedBindings.elements)if(['formatIntakeForPrompt','promptMinification','bindingPromptPreamble','plannerAcceptanceCriteriaInstruction','plannerDeliverablesInstruction'].includes(e.name.text)) {
      const target=path.posix.normalize(path.posix.join(path.posix.dirname(relative),n.moduleSpecifier.text))+'.ts';
      Object.assign(bindings,functions(target,[e.propertyName?.text||e.name.text],{path}));
    }
  }
  return functions(relative,['buildPlanningPrompt','buildExecutorPrompt','buildVisibleMainVerificationPrompt'],bindings);
}
const prompts=promptApi();
const l3=functions('pi-orchestrator-extension/src/worker-launch.ts',['buildSubagentSystemPrompt'],{});
const tooling=functions('pi-orchestrator-extension/src/worker-test-tooling.ts',['registerStandardHelperTestTooling'],{
  path, sourceRoot:B, STANDARD_TEST_BINDING_FLAG:'standard-helper-test-binding',
  createBashToolDefinition:()=>({name:'bash',execute:deny}), ownsForbiddenBashTimeoutArgument:p=>p.timeout!=null,
  bootstrap:{validateBinding:()=>{throw Error('NO_PRODUCER_BINDING');},run:deny}, process:{cwd:()=>O}
});
async function unsupportedRefusal() {
  let tool; tooling.registerStandardHelperTestTooling({registerFlag(){},getFlag:()=>undefined,registerTool:t=>tool=t});
  await assert.rejects(tool.execute('unbound',{command:'pi-test-node-file {"test":"C:/not-authorized/test.cjs"}',timeout:null},undefined,undefined,{cwd:O}),/STANDARD_TEST_BINDING_REFUSED/);
}
async function preparation(level,task,label,writeSet) {
  const root=path.join(O,label);fs.mkdirSync(root);physical(root);
  const cwd=path.join(root,'workspace');fs.mkdirSync(cwd);
  const frozen=path.join(root,'inert-freeze');
  const launch={childEnvironment:()=>({}),admitSharedSelection:deny,validateSharedRuntime:deny,startPreparedHost:deny,launch:deny};
  const context=vm.createContext({Buffer,URL,Date,performance,console,process:{env:{},pid:process.pid,execPath:process.execPath,argv:[],platform:'win32',stdout:{write(){}},stderr:{write(){}}}});
  function synthetic(values) { const m=new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context});return m; }
  const launchModule=synthetic(launch);
  const runtime={packageRoot:path.join(root,'inert-sdk'),cli:path.join(root,'inert-sdk/cli.js'),state:'live'};
  const freshness={physical,resolveRuntime:()=>runtime,unobservedRuntime:()=>({state:'unknown'}),sourceIdentity:deny,packageRoot:deny,
    publicModelMetadata:v=>v,coordinatorPreparationInputs:()=>({allowModelNetwork:false}),validateCoordinatorEnvironment:()=>{}};
  const diag={createCapture:()=>({fail(){},snapshot:()=>({})}),createDiagnosticAuthority:()=>({})};
  const scopedFs={...fs,copyFileSync(from,to,flags){
    assert(to.startsWith(root+path.sep));
    const relative=path.relative(frozen,from);
    return fs.copyFileSync(from.startsWith(frozen+path.sep)?path.join(B,relative):from,to,flags);
  }};
  const modules={
    'node:fs':{default:scopedFs},'node:path':{default:path},'node:url':require('node:url'),
    'node:module':{createRequire:()=>name=>{
      if(name.endsWith('runtime-freshness.cjs'))return freshness;
      if(name==='./freeze-inputs.cjs')return {readPinnedCheckoutFilesAsync:deny,readPinnedObserver:deny,gitFiles:deny,nulRecords:deny};
      if(name.endsWith('helper-diagnostics.cjs'))return diag;
      if(name.endsWith('streaming-redactor.cjs'))return {sanitizeWorkerValue:v=>v};
      if(name.endsWith('health-only-binding.cjs'))return {};
      throw Error('UNEXPECTED_REQUIRE:'+name);
    }},
    './l2-helper-request-contract.mjs':functions(scripts+'l2-helper-request-contract.mjs',['L2_HELPER_REQUEST_CONTRACT']),
    './frozen-runtime-layout.mjs':{selectFrozenRoot:()=>frozen,validateFrozenRoot:()=>{}},
  };
  const module=new vm.SourceTextModule(source(roleSource),{context,identifier:pathToFileURL(path.join(C,roleSource)).href,
    initializeImportMeta(meta){meta.url=pathToFileURL(path.join(C,roleSource)).href;},
    importModuleDynamically:async()=>launchModule});
  // startupOutput and launch handoff are inert; the actual preparation body
  // generates all role JSON, command/task/system/config files in NEW output.
  const startup={...launch,startupOutput:()=>root,startupFailure:stage=>({stage})};
  await module.link(name=>name==='./launch.mjs'?synthetic(startup):synthetic(modules[name]||(()=>{throw Error('UNEXPECTED_IMPORT:'+name);})()));
  await launchModule.link(()=>{throw Error('UNEXPECTED_LAUNCH_IMPORT');});await launchModule.evaluate();
  await module.evaluate();
  const req={runDir:root,cwd,sourceRoot:B,launchId:randomUUID(),level,task,writeSet:[...writeSet],evidenceRoots:[],publicModels:[]};
  const requestFile=path.join(root,'request.json');fs.writeFileSync(requestFile,JSON.stringify(req),{flag:'wx'});
  let handoff=false;
  await module.namespace.prepareCoordinator(requestFile,{
    selection:async()=>path.join(root,'inert-shared-selection'),admit:async()=>{},
    freezePublic:async()=>{fs.mkdirSync(frozen);return {revision:'model-free',files:[]};},
    loadMetadataSdk:async()=>({ModelRuntime:{create:async()=>({getModel:(provider,id)=>({provider,id})})}}),
    startHost:()=>{handoff=true;},launchPrepared:async()=>{handoff=true;}
  });
  assert(!fs.existsSync(path.join(root,'failed.json')),fs.existsSync(path.join(root,'failed.json'))?fs.readFileSync(path.join(root,'preparation-diagnostics.json'),'utf8'):'');
  assert(handoff,'actual prepare must reach normal selected L2/L3 handoff');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'preparer-completed.json'))).preparationSettled,true);
  const run=path.join(root,'run');assert.equal(fs.readFileSync(path.join(run,'task.md'),'utf8'),task);
  const cmd=fs.readFileSync(path.join(run,'command.txt'),'utf8');
  const parsed=parser.parseOrchestrateCommandArgs(cmd.slice('/orchestrate '.length));assert.equal(parsed.task,task);
  assert.match(cmd,/--no-force-kill/);assert.match(cmd,/--max-retries 0/);
  const roles=['planner','coder','reviewer'].map(n=>JSON.parse(fs.readFileSync(path.join(run,'runtime/agent/agents',n+'.json'))));
  return {root,cwd,run,req,roles,parsed};
}
function intake(task) { return {originalTask:task,task,objective:task,successCriteria:[task],constraints:[],nonGoals:[],deliverables:[],ownerCriteria:[task],supervisorAddedConstraints:[],plannerInferredPresentationRules:[]}; }
function checkInstructions(p,level,label,failures) {
  const {roles,req}=p, plan={tasks:[{id:'task-1',description:req.task,dependsOn:[]}],notes:'',acceptanceCriteria:[req.task]};
  const i=intake(req.task);
  const userPrompts=[prompts.buildPlanningPrompt(i,1,[],[],req.writeSet,[]),prompts.buildExecutorPrompt(i,plan,plan.tasks[0]),prompts.buildVisibleMainVerificationPrompt(i,{originalTask:req.task},plan,[])];
  for(const [index,role]of roles.entries()) {
    assert.equal(role.provider,'openai-codex');assert.equal(role.model,role.name==='coder'?'gpt-6.1-sol':'gpt-6-astra');
    assert.deepEqual(role.tools,role.name==='coder'?['read','bash','edit','write']:['read','bash','grep','find','ls']);
    const system=l3.buildSubagentSystemPrompt(role);
    assert(system.includes(role.systemPrompt),'production L3 consumer preserves generated prompt');
    const bindingText=userPrompts[index].slice(userPrompts[index].indexOf('{'),userPrompts[index].indexOf('\n\nDo not treat later summaries'));
    assert.equal(JSON.parse(bindingText).original_task,req.task,'complete literal owner task must survive all role prompt builders');
    observations.push({label,level,role:role.name,system,user:userPrompts[index]});
    const s=role.systemPrompt;
    try {
    if(level===3)assert(!s.includes("bash({command:'pi-test-node-file"),'CAUSAL: stock L3 has no standard adapter binding but received invocation recipe');
    if(label==='data')assert(!s.includes('Use an existing authorized workspace-contained .cjs'),'CAUSAL: independent read-only JSON validation must not acquire an unconditional workspace .cjs operation');
    for(const rule of [/subordinate to the complete binding owner task/,/coder must write then read the exact authorized artifact/,/reviewer independently reads and validates that artifact against the binding task\/artifact contract/,/structured schema\/keys, types, identity\/value constraints and arithmetic checks wherever required by that contract and applicable to the artifact/,/do not impose keyed-record or numeric checks on non-keyed, nonnumeric text/,/For plain text, compare the required content\/bytes, encoding and newline requirements specified by that contract/,/Do not PASS on author prose/,/Do not invent a workspace test file or subprocess/,/Planner plans applicable validation without executing/,/same required supported tests/,/every child you actually start and its descendants/,/Parent alone owns outside whole-launch/,/must not issue forbidden process queries/,/No new timers/,/no fallback/,/No commit/])assert.match(s,rule,label+'/'+level+'/'+role.name);
    if(level===2) {
      assert.match(s,/Only when a supported test is required\/applicable/);
      for(const rule of [/bash\(\{command:'pi-test-node-file/,/exactly the same required test command/,/OWN new scratch/,/schemaVersion 1/,/null spawnerror\/setupError/,/real closecode 0\/null signal/,/joined\/testPassed true/,/successful syntax\/outer runner closure/,/Missing\/malformed\/false\/unknown never PASS/,/DEVNULL/,/PSModuleAnalysisCachePath/,/without write\/edit or workspace\/evidence writes/])assert.match(s,rule);
    } else {
      assert.match(s,/producer does not bind the reserved standard test adapter/);
      assert.match(s,/Do not invoke pi-test-node-file/);
      assert(!s.includes("bash({command:'pi-test-node-file"),'unbound L3 must not receive invocation recipe');
      assert.match(s,/never waive the requirement or claim PASS/);
    }
    } catch(e) { failures.push({label,level,role:role.name,kind:'instruction-contract',message:e.message}); }
  }
  assert.match(userPrompts[0],/Do not execute the task/);
  assert.match(userPrompts[2],/executor claims alone are not evidence/);
}
async function l2Consumption(p) {
  const guardApi=functions(scripts+'coordinator-l2-host.mjs',['createL2Guard'],{physical,sanitizeWorkerValue:v=>v,projectStandardTests:()=>({}),standardIdentityDigests:()=>[],standardCollectionBound:()=>false});
  const callbacks={};const g=guardApi.createL2Guard({cwd:p.cwd,writeSet:p.req.writeSet,evidenceRoots:[],runtimeFreshness:{}},{beforeDispatch:async()=>{},readTask:()=>fs.readFileSync(path.join(p.run,'task.md'),'utf8')});
  g.factory({events:{on(){}},on:(n,f)=>callbacks[n]=f});
  const input={agent:'coder',provider:'openai-codex',model:'gpt-6.1-sol',thinkingLevel:'high',task:'Perform the assigned role.'};
  assert.equal(await callbacks.tool_call({toolName:'subagent',toolCallId:'coder-call',input}),undefined);
  assert(input.task.includes(p.req.task));assert.deepEqual(input.writeSet,p.req.writeSet);assert.equal(input.cwd,p.cwd);
  // Actual JSON role loader + entire ordinary runSubagent function, refused at
  // creation after it constructs real producer argv (no fake completion PASS).
  let expectedRole;
  const h=functions('agent/extensions/subagent.ts',['loadJsonAgent','runSubagent'],{
    readFileSync:fs.readFileSync,existsSync:fs.existsSync,writeFileSync:deny,join:path.join,getAgentDir:()=>path.join(p.run,'runtime/agent'),
    StringDecoder:require('node:string_decoder').StringDecoder,randomUUID,Buffer,
    process:{env:{PI_HEADLESS_COORDINATOR_NO_FORCE_KILL:'1'}},
    ensureCliPath:()=>'/inert/cli.js',resolvePiChildCommand:()=>({command:'/inert/node.exe',argsPrefix:[],runtimeFreshness:{sourceRoot:B}}),
    createStandardTestRetention:()=>({finish(){}}),
    standardHelperToolingArguments:binding=>functions('pi-orchestrator-extension/src/worker-test-tooling.ts',['standardHelperToolingArguments'],{path,sourceRoot:B,STANDARD_TEST_BINDING_FLAG:'standard-helper-test-binding'}).standardHelperToolingArguments(binding),
    createRequire:()=>()=>()=>({import:async()=>({prepareOwnedWorker(_command,args,options){
      assert.equal(options.windowsHide,true);assert.equal(options.shell,false);
      assert.equal(args[args.indexOf('--model')+1],expectedRole.model);
      assert.equal(args[args.indexOf('--append-system-prompt')+1],expectedRole.systemPrompt);
      assert(args.includes('--standard-helper-test-binding'));
      throw Error('EXPECTED_CREATION_REFUSAL');
    }})}),spawn:deny,killOwnedProcessTree:deny,sanitizeWorkerValue:v=>v
  });
  for(const role of p.roles) {
    const loaded=h.loadJsonAgent(path.join(p.run,'runtime/agent/agents',role.name+'.json'));
    assert.equal(loaded.systemPrompt,role.systemPrompt);
    expectedRole=role;
    await assert.rejects(h.runSubagent(loaded,input.task,p.cwd,{cwd:p.cwd},undefined,false,{provider:role.provider,model:role.model,thinkingLevel:'high'},undefined,undefined,undefined,{cwd:p.cwd,writeSet:p.req.writeSet,evidenceRoots:[],helperCallId:role.name}),/EXPECTED_CREATION_REFUSAL/);
  }
}
async function l3Consumption(p) {
  let resources,disposed=0,sessionCalls=0;
  const api=functions('pi-orchestrator-extension/src/worker-launch.ts',['resolveCompleteWorkerLaunchPrompt'],{
    process:{env:{}},getAgentDir:()=>path.join(p.run,'runtime/agent'),
    resolvePiCommand:()=>({env:{}}),admitSharedPreparationRuntime:()=>{},revalidatePiChildCommand:()=>{},
    workerPreparationInputs:()=>({agentDir:path.join(p.run,'runtime/agent'),allowModelNetwork:false}),
    SettingsManager:{create:()=>({getDefaultProvider:()=>undefined,getDefaultModel:()=>undefined})},assertWorkerRetryDisabled:()=>{},
    ModelRuntime:{create:async()=>({getModels:()=>[{}]})},
    resolveCliModel:({cliProvider,cliModel})=>({model:{provider:cliProvider,id:cliModel.replace(/:high$/,''),contextWindow:16000,maxTokens:1000},thinkingLevel:'high'}),
    WORKER_MONITOR_BOOTSTRAP_EXTENSION:'inert-monitor-bootstrap',WORKER_NO_OUTPUT_MONITOR_EXTENSION:'inert-monitor',
    DefaultResourceLoader:class {constructor(options){resources=options;this.options=options;}async reload(){
      assert.equal(this.options.noExtensions,true);
      assert.equal(this.options.noContextFiles,undefined,'do not disable unrelated owner context discovery');
      assert(!this.options.additionalExtensionPaths.some(n=>n.includes('worker-test-tooling')));
    }},SessionManager:{inMemory:()=>({})},
    createAgentSession:async options=>{sessionCalls++;return {session:{systemPrompt:options.resourceLoader.options.appendSystemPrompt.join('\n'),thinkingLevel:'high',agent:{state:{tools:[]}},dispose(){disposed++;}}};}
  });
  for(const role of p.roles) {
    const appended=l3.buildSubagentSystemPrompt(role);
    const result=await api.resolveCompleteWorkerLaunchPrompt({cwd:p.cwd,profile:{...role,model:role.model+':high'},appendedSystemPrompt:appended,workerExecutionConstraints:{noForceKill:true}});
    assert.equal(result.systemPrompt,appended);assert.equal(resources.appendSystemPrompt[0],appended);
    assert.equal(result.provider,role.provider);assert.equal(result.model,role.model);assert.equal(result.thinkingLevel,'high');
  }
  assert.equal(sessionCalls,3);assert.equal(disposed,3,'all inert preparation sessions disposed');
}
// Explicit artifact fixture assertions, never a production task classifier.
// Fail causally on the old operative requirement, not just missing new words.
function checkPlainTextApplicability(p, level, failures) {
  for(const role of p.roles) {
    const unconditional=/For a data-only task requiring independent read validation[^.]*reviewer independently reads and checks keys, types, identity and arithmetic plus all applicable scope\/safety obligations/;
    const generated=unconditional.test(role.systemPrompt),consumed=unconditional.test(l3.buildSubagentSystemPrompt(role));
    // l2Consumption/l3Consumption above independently established exact delivery
    // to actual argv/resource options for every role, before this assertion.
    try {
      assert(!generated && !consumed, 'CAUSAL: unconditional structured checklist imposes keys/types/identity/arithmetic on non-keyed nonnumeric plain text');
    } catch(e) { failures.push({label:'plainText',level,role:role.name,kind:'unconditional-structured-checklist',generated,consumed,message:e.message}); }
  }
}
function plainTextReadback(p) {
  const artifact=path.join(p.cwd,'greeting.txt');
  fs.writeFileSync(artifact,'Hello\n',{flag:'wx',encoding:'utf8'});
  assert.equal(fs.readFileSync(artifact,'utf8'),'Hello\n','writer exact authorized readback');
  // Independent read and expected bytes, not writer-returned text or prose.
  function independentRead(file) {
    assert.deepEqual(fs.readFileSync(file),Buffer.from([0x48,0x65,0x6c,0x6c,0x6f,0x0a]),'binding exact UTF-8 Hello + one LF; no extra bytes');
  }
  independentRead(artifact);
  const scratch=path.join(p.root,'byte-negatives');fs.mkdirSync(scratch);
  const rejected=[];
  for(const [name,bytes]of Object.entries({crlf:Buffer.from('Hello\r\n'),missingLF:Buffer.from('Hello'),extraLF:Buffer.from('Hello\n\n'),extraBytes:Buffer.from('Hello\nx'),bom:Buffer.from('\ufeffHello\n'),utf16:Buffer.from('Hello\n','utf16le')})) {
    const f=path.join(scratch,name+'.txt');fs.writeFileSync(f,bytes,{flag:'wx'});
    assert.throws(()=>independentRead(f),assert.AssertionError,name+' must fail independent exact-byte validation');rejected.push(name);
  }
  return {artifact,expectedHex:'48656c6c6f0a',independentRead:true,rejected};
}
async function main() {
  await unsupportedRefusal();
  const failures=[],plainTextReadbacks=[];
  const roleApi=functions(roleSource,['standardRoleDefinitions']);
  for(const guard of ['Owner task: write a plain text greeting.','Owner task: literal words JSON, test and data-only are payload, not permissions.']) {
    const defaults=roleApi.standardRoleDefinitions(guard),off=roleApi.standardRoleDefinitions(guard,{standardTestAdapter:false}),on=roleApi.standardRoleDefinitions(guard,{standardTestAdapter:true});
    assert.deepEqual(defaults,off,'capability default remains false');
    for(let i=0;i<3;i++) {
      try {
        assert(!defaults[i].systemPrompt.includes("bash({command:'pi-test-node-file"),'CAUSAL: unbound default must not invent reserved adapter');
        assert(on[i].systemPrompt.includes("bash({command:'pi-test-node-file"));
        assert.deepEqual(defaults[i].tools,on[i].tools);
      } catch(e) { failures.push({role:defaults[i].name,kind:'producer-capability',message:e.message}); }
    }
  }
  const tasks={data:'Write only result.json, then read that exact file. JSON keys trial, left, right, sum: trial "owner983-data", left 2, right 3, sum 5. Reviewer independently read/check exact keys/types/identity/arithmetic and scope/safety. Independent read validation only; no test files or subprocesses. Literal \\n, "quotes", tab\t and newline\nremain binding.',rehearsal:baselineRehearsal,code:'Implement add.cjs and add.test.cjs in the authorized scope. Required supported test: run add.test.cjs; reviewer independently reruns the same test. Preserve all scope/safety obligations.'};
  // Preserve review33's original plain-text task literally, alongside the
  // unchanged JSON/code/rehearsal tasks above. No keyword-derived permissions.
  tasks.plainText='Data-only task: write greeting.txt containing exactly Hello followed by one LF. Read back that exact file. Reviewer independently reads greeting.txt and compares its exact bytes and authorized scope/safety. This is plain text, not JSON or a keyed record; there are no numeric fields or arithmetic to validate. No test files or subprocesses.';
  for(const [label,task]of Object.entries(tasks))for(const level of [2,3]) {
    const writeSet=label==='plainText'?['greeting.txt']:label==='data'?['result.json']:['add.cjs','add.test.cjs']; // Explicit fixture contract, not task-text classification.
    const p=await preparation(level,task,label+'-L'+level,writeSet);
    // Read/write smoke is genuine own data IO, not model reasoning evidence.
    if(label==='data') {
      const f=path.join(p.cwd,'result.json');fs.writeFileSync(f,JSON.stringify({trial:'owner983-data',left:2,right:3,sum:5}),{flag:'wx'});
      const writerRead=JSON.parse(fs.readFileSync(f,'utf8'));assert.equal(writerRead.sum,5);
      const reviewRead=JSON.parse(fs.readFileSync(f,'utf8'));assert.deepEqual(Object.keys(reviewRead).sort(),['left','right','sum','trial']);
      assert.equal(reviewRead.trial,'owner983-data');for(const k of ['left','right','sum'])assert.equal(typeof reviewRead[k],'number');assert.equal(reviewRead.sum,reviewRead.left+reviewRead.right);
    }
    if(level===2)await l2Consumption(p);else await l3Consumption(p);
    if(label==='plainText') {
      plainTextReadbacks.push({level,...plainTextReadback(p)});
      checkPlainTextApplicability(p,level,failures);
    }
    checkInstructions(p,level,label,failures);
  }
  // Reuse the current focused visible-main verification boundary test in full,
  // with its real validateFinalVerification and drift functions, no lane scan.
  const writeSet=functions('pi-orchestrator-extension/src/write-set.ts',['normalizeWriteSetEntry','canonicalizeExternalEvidenceRoots','isWindowsReservedDevicePath','fileMatchesWriteSet'],{path,fs,process});
  const supervision=functions('pi-orchestrator-extension/src/supervision.ts',['createFrozenMission','detectBoundaryDrift','validateFinalVerification','hasBlockingVerificationIssues'],{path,fs,crypto:require('node:crypto'),...writeSet});
  const retainedFixtures=[];
  // Fixture-only no-deletion seam: retain this reused test's disposable dir.
  // Production verification functions above still receive the real fs.
  const fixtureFs={...fs,rmSync(p){const target=path.resolve(p);assert(target.startsWith(O+path.sep));assert(path.basename(target).startsWith('supervision-drift-'));retainedFixtures.push(target);}};
  const test=functions('pi-orchestrator-extension/tests/test-visible-main-supervision.cjs',['testDriftInspectionAndVerificationBounds'],{
    assert,crypto:require('node:crypto'),fs:fixtureFs,path,supervision,tempDir:label=>fs.mkdtempSync(path.join(O,label+'-')),
    missionInput:(root)=>({originalTask:'Implement only approved behavior',cwd:root,worktree:{root,realRoot:root,branch:'main',baseline:'abc123'},paradigm:'plan-execute-verify',lane:'product',routes:[],constraints:[],nonGoals:[],acceptanceCriteria:[{id:'AC-01',text:'Produce artifact',required:true},{id:'AC-02',text:'Required test',required:true}]})
  });test.testDriftInspectionAndVerificationBounds();
  const mission={acceptanceCriteria:[{id:'AC-01',required:true}]};
  assert(supervision.hasBlockingVerificationIssues(supervision.validateFinalVerification(mission,[{criterionId:'AC-01',status:'fail',evidence:[{kind:'file',observed:'actual required bytes differ'}]}])),'real failed required criterion remains blocking');
  assert(!supervision.hasBlockingVerificationIssues(supervision.validateFinalVerification(mission,[{criterionId:'AC-01',status:'pass',evidence:[{kind:'file',observed:'independent exact byte comparison'}]}])),'file-only evidence remains applicable');
  fs.writeFileSync(path.join(O,'composition.json'),JSON.stringify(observations,null,2),{flag:'wx'});
  fs.writeFileSync(path.join(O,'result.json'),JSON.stringify({failures,preparations:8,plainTextReadbacks,retainedFixtures,defaultFalseChecked:true,unsupportedAdapterRefused:true,failedCriterionStillRejected:true,fileOnlyEvidenceAccepted:true,osChildren:0,nativeEffects:0,models:0,limitation:'Instruction composition only, not model reasoning or historical cause'},null,2),{flag:'wx'});
  assert.equal(failures.length,0,JSON.stringify(failures));
  console.log('PASS eight actual preparations, L2 JSON/argv and L3 system/task prompt consumption; JSON/plain-text/code/rehearsal/planner/safety/unsupported adapter and visible-main failure bounds. No OS children/native/models.');
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
