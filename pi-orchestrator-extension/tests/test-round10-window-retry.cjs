'use strict';
// Narrow, model-free production closure. TS AST extraction injects I/O only;
// no substituted admission, retry wrapper, preflight policy, or recorder.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),scratch=process.env.ITEM7_SCRATCH;
assert.ok(scratch&&path.isAbsolute(scratch)&&fs.realpathSync.native(scratch)===scratch);
const ts=require('C:/Users/you/.pi/node_modules/typescript');assert.equal(ts.version,'6.0.3');
const sdkRoot='C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent';assert.equal(JSON.parse(fs.readFileSync(path.join(sdkRoot,'package.json'))).version,'0.87.1');
const deny=()=>{throw Error('FORBIDDEN_CHILD_OR_NETWORK');};
for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])require('node:child_process')[key]=deny;
for(const name of ['node:http','node:https']){require(name).request=deny;require(name).get=deny;}require('node:net').connect=deny;require('node:net').createConnection=deny;globalThis.fetch=deny;require('node:module').syncBuiltinESMExports();
function declarations(file,names){const source=fs.readFileSync(file==='src/judgment.ts'&&process.env.ITEM7_JUDGMENT_FIXTURE||path.join(root,file),'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);return names.map(name=>{const node=ast.statements.find(n=>n.name?.text===name||n.declarationList?.declarations.some(d=>d.name?.text===name));assert.ok(node,'production declaration '+name);return node.getText(ast).replace(/^export\s+/,'');}).join('\n');}
function compile(parts,bindings,exports){const context=vm.createContext({Error,Date,Number,Object,Array,Map,Set,WeakMap,Math,JSON,Buffer,structuredClone,process,console,path,...bindings});vm.runInContext(ts.transpileModule(parts+'\nglobalThis.api={'+exports.join(',')+'};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);return context.api;}
const judgment=compile(declarations('src/judgment.ts',['parseProviderError','formatProviderError']),{},['parseProviderError','formatProviderError']);
const raw='WORKER_RETRY_CONFIGURATION_REQUIRED: synthetic-private-body network 401 timeout model not found';
async function main(){
 const failures=[];async function check(label,fn){try{await fn();console.log('PASS '+label);}catch(e){failures.push(label);console.error('FAIL '+label,e);}}
 await check('exact refusal classification before generic diagnostics',()=>{assert.equal(judgment.parseProviderError(raw).type,'setting_refusal');assert.equal(judgment.parseProviderError(raw).message,'SETTING REFUSAL');for(const text of ['XWORKER_RETRY_CONFIGURATION_REQUIRED','WORKER_RETRY_CONFIGURATION_REQUIRED_EXTRA','worker_retry_configuration_required'])assert.equal(judgment.parseProviderError(text).type,'unknown');});
 const {SettingsManager}=await import(pathToFileURL(path.join(sdkRoot,'dist/core/settings-manager.js')).href);
 const helperFile=path.resolve(root,'../agent/window/retry-settings.cjs');
 let helper;try{helper=require(helperFile);}catch(e){console.error('FAIL helper unavailable');failures.push('helper');}
 if(helper)await check('actual openWindow-selected file -> real SDK production admission sentinel',async()=>{
  let reached=0,oldRefused=0,oldSafe=0;
  await require(path.resolve(root,'../agent/window/retry-settings.test.cjs')).run({async onOldRequest(request,{safe}){
   const selected=compile(declarations('src/substrate.ts',['resolveCompleteWorkerLaunchPrompt']),{SettingsManager,getAgentDir:()=>request.agentDir,resolvePiCommand:()=>({command:'inert'}),admitSharedPreparationRuntime(){},ModelRuntime:{async create(){oldSafe++;throw Error('OLD_SAFE_SENTINEL');}}},['resolveCompleteWorkerLaunchPrompt']).resolveCompleteWorkerLaunchPrompt;
   await assert.rejects(selected({cwd:request.folder,profile:{name:'coder'},appendedSystemPrompt:''}),safe?/OLD_SAFE_SENTINEL/:/WORKER_RETRY_CONFIGURATION_REQUIRED/);if(!safe)oldRefused++;
  },async onPrivateRequest(request){
   const selected=compile(declarations('src/substrate.ts',['resolveCompleteWorkerLaunchPrompt']),{SettingsManager,getAgentDir:()=>request.agentDir,resolvePiCommand:()=>({command:'inert'}),admitSharedPreparationRuntime(){},ModelRuntime:{async create(){reached++;throw Error('SELECTED_FILE_SENTINEL');}}},['resolveCompleteWorkerLaunchPrompt']).resolveCompleteWorkerLaunchPrompt;
   await assert.rejects(selected({cwd:request.folder,profile:{name:'coder'},appendedSystemPrompt:''}),/SELECTED_FILE_SENTINEL/);
  }});
  assert.equal(reached,4);assert.equal(oldRefused,4);assert.equal(oldSafe,1);
 });
 const agent=path.join(scratch,'admission-agent'),cwd=path.join(scratch,'admission-project');fs.mkdirSync(agent);fs.mkdirSync(cwd);fs.mkdirSync(path.join(cwd,'.pi'));
 const globalFile=path.join(agent,'settings.json'),projectFile=path.join(cwd,'.pi/settings.json');
 let runtimeCalls=0,admissions=0;
 const sentinel=Error('MODEL_RUNTIME_SENTINEL_NO_AUTH_OR_CATALOG');
 const admission=compile(declarations('src/substrate.ts',['resolveCompleteWorkerLaunchPrompt']),{SettingsManager,getAgentDir:()=>agent,resolvePiCommand:()=>({command:'inert'}),admitSharedPreparationRuntime(){},ModelRuntime:{async create(){runtimeCalls++;throw sentinel;}}},['resolveCompleteWorkerLaunchPrompt']).resolveCompleteWorkerLaunchPrompt;
 const invoke=async()=>{admissions++;return admission({cwd,profile:{name:'preflight',provider:'openai-codex',model:'gpt-6-astra:high'},appendedSystemPrompt:''});};
 const safe={retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}}},unsafe={retry:{enabled:true,provider:{maxRetries:2}}};
 await check('file-backed production admission: unsafe global cannot be masked, unsafe project refuses, memory alone insufficient',async()=>{
  for(const [global,project]of [[unsafe,safe],[safe,unsafe],[{},safe]]){fs.writeFileSync(globalFile,JSON.stringify(global));fs.writeFileSync(projectFile,JSON.stringify(project));const before=runtimeCalls;await assert.rejects(invoke(),/WORKER_RETRY_CONFIGURATION_REQUIRED/);assert.equal(runtimeCalls,before);}
  fs.writeFileSync(globalFile,JSON.stringify(unsafe));fs.writeFileSync(projectFile,'{}');const memory=SettingsManager.inMemory(safe);assert.equal(memory.getRetryEnabled(),false);await assert.rejects(invoke(),/WORKER_RETRY_CONFIGURATION_REQUIRED/);assert.equal(runtimeCalls,0);
 });
 if(helper)await check('generated settings admitted from disk to ModelRuntime sentinel, inspection snapshot-only',async()=>{
  const launchDir=fs.mkdtempSync(path.join(scratch,'launch-')),claim=helper.claimFreshLaunch(launchDir),privateDir=path.join(launchDir,'agent');fs.mkdirSync(privateDir);fs.writeFileSync(path.join(privateDir,'settings.json'),JSON.stringify(unsafe));
  const request={nonce:'bound-inspection',launchDir,agentDir:privateDir,folder:cwd,readyFile:path.join(launchDir,'ready.json')};helper.prepareWindowRetrySettings(request,claim);
  fs.copyFileSync(path.join(privateDir,'settings.json'),globalFile);fs.writeFileSync(projectFile,'{}');await assert.rejects(invoke(),e=>e===sentinel);assert.equal(runtimeCalls,1);
  // Also consume exactly the request-selected private file, not just copied bytes.
  const selected=compile(declarations('src/substrate.ts',['resolveCompleteWorkerLaunchPrompt']),{SettingsManager,getAgentDir:()=>privateDir,resolvePiCommand:()=>({command:'inert'}),admitSharedPreparationRuntime(){},ModelRuntime:{async create(){throw sentinel;}}},['resolveCompleteWorkerLaunchPrompt']).resolveCompleteWorkerLaunchPrompt;
  await assert.rejects(selected({cwd,profile:{name:'coder'},appendedSystemPrompt:''}),e=>e===sentinel);
  fs.writeFileSync(path.join(launchDir,'request.json'),JSON.stringify(request));
  const before=fs.readFileSync(path.join(privateDir,'settings.json'));const expected=result=>assert.deepEqual(helper.inspectWindowRetrySettings([request],{SettingsManager}),[{nonce:request.nonce,status:result}]);
  const storageCreate=SettingsManager.create;SettingsManager.create=deny;
  const writes=['writeFileSync','mkdirSync','renameSync','linkSync','unlinkSync','rmSync'],originals=Object.fromEntries(writes.map(k=>[k,fs[k]]));for(const k of writes)fs[k]=deny;
  try{expected('FILE_POLICY_OK');assert.deepEqual(helper.inspectWindowRetrySettings([{...request,nonce:'wrong'}],{SettingsManager}),[{nonce:'wrong',status:'UNKNOWN'}]);assert.throws(()=>helper.inspectWindowRetrySettings(Array(65).fill(request),{SettingsManager}));}
  finally{Object.assign(fs,originals);SettingsManager.create=storageCreate;}
  assert.ok(before.equals(fs.readFileSync(path.join(privateDir,'settings.json'))));
  fs.writeFileSync(projectFile,JSON.stringify(unsafe));expected('SETTING_REFUSAL');fs.writeFileSync(projectFile,'{bad');expected('SETTING_REFUSAL');fs.writeFileSync(projectFile,'{}');
  fs.writeFileSync(path.join(privateDir,'settings.json'),JSON.stringify(unsafe));fs.writeFileSync(projectFile,JSON.stringify(safe));expected('SETTING_REFUSAL');
  fs.writeFileSync(path.join(privateDir,'settings.json'),'{bad');expected('SETTING_REFUSAL');
  fs.unlinkSync(path.join(privateDir,'settings.json'));expected('SETTING_REFUSAL');
  fs.writeFileSync(path.join(privateDir,'settings.json'),'\ufeff'+JSON.stringify(safe));fs.unlinkSync(projectFile);expected('FILE_POLICY_OK');
  fs.linkSync(globalFile,projectFile);expected('UNKNOWN');fs.unlinkSync(projectFile);
  fs.writeFileSync(path.join(launchDir,'request.json'),JSON.stringify({...request,agentDir:agent}));
  const read=fs.readFileSync;fs.readFileSync=function(file,...args){if(String(file)===globalFile)throw Error('OWNER_SNAPSHOT_FORBIDDEN');return read.call(this,file,...args);};
  try{assert.deepEqual(helper.inspectWindowRetrySettings([{...request,agentDir:agent}],{SettingsManager}),[{nonce:request.nonce,status:'UNMIGRATED'}]);}finally{fs.readFileSync=read;}
 });
 for(const relative of ['src/substrate.ts','src/index.ts'])for(const publicRoute of [false,true])await check('real disk admission -> '+relative+' wrapper/preflight'+(publicRoute?'/public fallback refusal':''),async()=>{
  fs.writeFileSync(globalFile,JSON.stringify(unsafe));fs.writeFileSync(projectFile,'{}');runtimeCalls=0;admissions=0;
  const dir=fs.mkdtempSync(path.join(scratch,'preflight-'));let ordinal=0,children=0;const updates=[];
  const redactor=require(path.join(root,'src/streaming-redactor.cjs'));
  const parts=[declarations('src/worker-terminal.ts',['WorkerTerminalState']),declarations('src/process-generation.ts',['RetryCleanupError','processTreesDigest','phaseSettlement']),declarations('src/infrastructure-retry.ts',['withInfrastructureRetry']),declarations('src/substrate.ts',['SubagentInfrastructureError','SubagentPhaseResultRecorder','PreflightOwnershipFence','deepFreezeValue','providerHealthErrors','classifyProviderHealthError','withProviderHealthError','retryInfrastructureSubagent',...(relative==='src/substrate.ts'?['spawnSubagent']:[]),'preflightProviderHealth']),declarations(relative,[relative==='src/substrate.ts'?'spawnSubagentAttempt':'runSubagentAttempt','buildSubagentSystemPrompt']),...(relative==='src/index.ts'?[declarations(relative,['runSubagent'])]:[]),declarations('src/index.ts',['runProviderPreflight']),relative==='src/index.ts'?'var spawnSubagent=(name,task,options)=>runSubagent(name,task,{...options,phaseResultFile:allocatePhaseEvidence(name).resultFile});':''].join('\n');
  const evidence=()=>({resultFile:path.join(dir,'phase-'+(ordinal++)+'.result.json')});
  const api=compile(parts,{...judgment,...redactor,createHash:crypto.createHash,randomBytes:crypto.randomBytes,existsSync:fs.existsSync,readFileSync:fs.readFileSync,
   atomicWriteJsonSync:(file,value)=>fs.writeFileSync(file,JSON.stringify(value)),registerPhysicalPhaseAttempt(){},requestLiveStatusRefresh(){},refreshLiveStatus(){},
   resolveCompleteWorkerLaunchPrompt:invoke,allocatePhaseEvidence:(_name,log,result)=>result?{logFile:log,resultFile:result}:evidence(),appendSubagentPhaseLog(){},
   workerExecutionConstraintContext:{getStore(){}},runDirFor:()=>path.join(dir,'not-a-run'),isProvablyReadOnlySubagent:()=>true,rejectLocalModelIfNeeded(){},formatRoutedModel:(p,m)=>p+'/'+m,
   READ_ONLY_EVIDENCE_TOOLS:['read','ls'],VERIFIER_EVIDENCE_TOOLS:['read','ls'],assessRetryPredecessors(){throw Error('NO_PREDECESSOR_MAY_EXIST');},assessResultProcessTrees(){throw Error('NO_TREE_MAY_EXIST');},
   spawnOwnedWorker(){children++;throw Error('CHILD_DENIED');},spawn(){children++;throw Error('CHILD_DENIED');},
   setTimeout:()=>({unref(){}}),clearTimeout(){},AbortController:class{signal={aborted:false};},
   preflightBoundFromEnv:(_key,value)=>value,PREFLIGHT_PING_TIMEOUT_MS:20000,PREFLIGHT_TOTAL_TIMEOUT_MS:60000,
  },[relative==='src/substrate.ts'?'spawnSubagent':'runSubagent','preflightProviderHealth','runProviderPreflight']);
  if(publicRoute){const params={cwd,allowLocalModel:false,plannerAgent:'planner',executorAgent:'coder',verifierAgent:'reviewer'};for(const role of ['planner','executor','verifier']){params[role+'FallbackProvider']='offline';params[role+'FallbackModel']='must-not-use';}
   await assert.rejects(api.runProviderPreflight(params,new Map(['planner','coder','reviewer'].map(name=>[name,{name,provider:'openai-codex',model:'gpt-6-astra:high'}])),undefined,undefined,text=>updates.push(text)),e=>e.providerError?.type==='setting_refusal'&&/SETTING REFUSAL/.test(e.message));
  }else{const [result]=await api.preflightProviderHealth([{roles:['planner'],provider:'openai-codex',model:'gpt-6-astra:high'}],{cwd,allowLocalModel:false,onProgress:text=>updates.push(text)});assert.equal(result.modelOutcome,'setting_refusal');assert.equal(result.error.type,'setting_refusal');assert.equal(result.attempts,1);}
  console.log('CHAIN_FACT '+relative+' public='+publicRoute+' admissions='+admissions+' children='+children+' runtime='+runtimeCalls);
  assert.equal(admissions,1);assert.equal(children,0);assert.equal(runtimeCalls,0);assert.ok(!/advisory recovery|trying fallback|re-routed|synthetic-private-body/.test(updates.join('\n')));
  const files=fs.readdirSync(dir);assert.equal(files.length,1);const saved=JSON.parse(fs.readFileSync(path.join(dir,files[0])));assert.equal(saved.eventCount,0);assert.equal(saved.status,'incomplete');assert.equal(saved.settlement,'never_dispatched');assert.equal(saved.providerAttemptEvidence.agentStarts,0);assert.equal(saved.providerAttemptEvidence.automaticRetries,0);assert.equal(saved.pid,undefined);
 });
 assert.equal(failures.length,0,'failed: '+failures.join(', '));console.log('PASS item7 narrow admission/preflight/inspection checks; zero actual test children/provider dispatches');
}
process.exitCode=1;
main().then(()=>{process.exitCode=0;}).catch(e=>{console.error(e);});
