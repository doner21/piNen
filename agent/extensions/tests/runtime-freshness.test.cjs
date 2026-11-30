'use strict';
// No provider/service/process capability. Minimal physical PUBLIC artifacts,
// known revision, actual resolver (not a replacement freshness calculator).
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const runtime = require('../lib/runtime-freshness.cjs');
const parent = runtime.physical(process.env.ITEMS23_SCRATCH || 'C:/Users/you/AppData/Local/Temp');
const source = runtime.physical(path.resolve(__dirname, '../../..'));
const root = path.join(parent, 'freshness-' + randomUUID());
for (const protectedRoot of [source, process.env.ITEMS23_FROZEN].filter(Boolean)) {
 const r = path.relative(protectedRoot, root); assert.ok(r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r));
}
assert.equal(fs.existsSync(root), false); fs.mkdirSync(root); runtime.physical(root);
const put = (base, file, data) => { fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true }); fs.writeFileSync(path.join(base, file), data); };
function publicRuntime(name) {
 const sourceRoot = path.join(root, name), pkg = path.join(sourceRoot, 'sdk');
 put(pkg, 'package.json', JSON.stringify({ name: '@earendil-works/pi-coding-agent', version: '0.87.1' }));
 put(pkg, 'dist/cli.js', '// identical entry'); put(pkg, 'dist/core.js', '// implementation A');
 for (const name of ['@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-tui', 'typebox', 'jiti']) {
  const dependency = path.join(pkg, 'node_modules', name);
  put(dependency, 'package.json', JSON.stringify({ name, version: '0.87.1' }));
  put(dependency, (name === 'typebox' ? 'build' : name === 'jiti' ? 'lib' : 'dist') + '/index.js', '// public runtime code');
 }
 put(sourceRoot, 'pi-orchestrator-extension/package.json', '{"version":"10.3"}');
 put(sourceRoot, 'pi-orchestrator-extension/src/index.ts', '// implementation A');
 put(sourceRoot, 'agent/extensions/subagent.ts', '// helper'); put(sourceRoot, 'agent/extensions/lib/runtime.cjs', '// helper runtime');
 for (const name of ['runtime-binding.cjs','client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','patches/runtime-policy.json']) put(sourceRoot, 'agent/shared-login/' + name, '{}');
 put(sourceRoot, '.git/HEAD', 'a'.repeat(40));
 return { sourceRoot, cli: path.join(pkg, 'dist/cli.js') };
}
try {
 const live = publicRuntime('live'), copy = publicRuntime('copy');
 const env = { PSModuleAnalysisCachePath: process.env.PSModuleAnalysisCachePath, PI_LIVE_CLI_PATH: live.cli, PI_LIVE_SOURCE_ROOT: live.sourceRoot, PI_CLI_PATH: copy.cli, PI_RUNTIME_SOURCE_ROOT: copy.sourceRoot, PI_RUNTIME_FREEZE_REASON: 'inherited-host-only' };
 const fresh = runtime.resolveRuntime({ env });
 assert.equal(fresh.cli, live.cli); assert.equal(fresh.state, 'live'); assert.equal(fresh.frozenReason, null);
 assert.throws(() => runtime.resolveRuntime({ ...copy, env }), /RUNTIME_SELECTION_REFUSED/, 'copies need deliberate reason even if bytes equal');
 const intentional = runtime.resolveRuntime({ ...copy, env, reason: 'Explicit admitted frozen test runtime' });
 assert.equal(intentional.state, 'intentional-freeze'); assert.equal(intentional.cliSha256, fresh.cliSha256);
 assert.equal(intentional.sdkSha256, fresh.sdkSha256); assert.equal(intentional.sourceSha256, fresh.sourceSha256);
 put(path.dirname(copy.cli), 'core.js', '// different imported SDK');
 const changedSdk = runtime.resolveRuntime({ ...copy, env, reason: 'Explicit test runtime' });
 assert.equal(changedSdk.cliSha256, fresh.cliSha256); assert.notEqual(changedSdk.sdkSha256, fresh.sdkSha256);
 put(copy.sourceRoot, 'pi-orchestrator-extension/src/index.ts', '// different orchestrator');
 const changedSource = runtime.resolveRuntime({ ...copy, env, reason: 'Explicit test runtime' });
 assert.notEqual(changedSource.sourceSha256, fresh.sourceSha256);
 fs.renameSync(path.join(copy.sourceRoot, '.git'), path.join(copy.sourceRoot, '.fixture-public-git-retained'));
 assert.throws(() => runtime.resolveRuntime({ ...copy, env, reason: 'unknown revision is not authority' }), /RUNTIME_SELECTION_REFUSED/);
 put(copy.sourceRoot, 'public-runtime.json', JSON.stringify({ revision: 'b'.repeat(40), sourceSha256: runtime.sourceIdentity(copy.sourceRoot) }));
 assert.equal(runtime.resolveRuntime({ ...copy, env, reason: 'Bound public manifest' }).revision, 'b'.repeat(40));
 put(copy.sourceRoot, 'pi-orchestrator-extension/src/index.ts', '// changed since manifest');
 assert.throws(() => runtime.resolveRuntime({ ...copy, env, reason: 'manifest drift' }), /RUNTIME_SELECTION_REFUSED/);
 const failed = runtime.withFreshness({ content: [{ type: 'text', text: 'failed' }], details: { phase: 'admission' } }, runtime.observeRuntime({ cli: '', env }));
 assert.ok(failed.details.runtimeFreshness); assert.equal(failed.details.phase, 'admission'); assert.match(failed.content.at(-1).text, /Runtime freshness:/);
 const publicModels=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000,thinkingLevelMap:{high:'high'}}));
 assert.deepEqual(runtime.publicModelMetadata(publicModels),publicModels);
 assert.throws(()=>runtime.publicModelMetadata([publicModels[0],undefined]),/NAMED_PUBLIC_MODEL_METADATA_REQUIRED/);
 assert.throws(()=>runtime.publicModelMetadata([publicModels[0],{...publicModels[1],headers:{Authorization:'synthetic-only'}}]),/NAMED_PUBLIC_MODEL_METADATA_REQUIRED/);
 assert.throws(()=>runtime.publicModelMetadata([publicModels[0],{...publicModels[1],baseUrl:'https://other.invalid/backend-api'}]),/PUBLIC_MODEL_ENDPOINT_REQUIRED/);
 assert.throws(()=>runtime.publicModelMetadata([publicModels[0],{...publicModels[1],thinkingLevelMap:{high:null}}]),/NAMED_PUBLIC_MODEL_METADATA_REQUIRED/);
 const installedHome=require('node:os').userInfo().homedir;
 assert.ok(runtime.publicLiveRoot({})===path.join(installedHome,'.pi'),'ordinary live source must not follow an isolated host HOME');
 if(process.platform==='win32')assert.ok(runtime.liveCli({APPDATA:root})===path.join(installedHome,'AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js'),'ordinary live CLI must not follow isolated APPDATA');
 process.env.PI_LIVE_SOURCE_ROOT=source;
 const {validateLaunchInput}=require('../headless-coordinator/launch.cjs');
 assert.throws(()=>validateLaunchInput({level:2,task:'public fixture',cwd:root,sourceRoot:runtime.physical(process.env.ITEMS23_FROZEN),ownerSessionFile:path.join(root,'owner.jsonl'),writeSet:['allowed.txt'],evidenceRoots:[],publicModels}),/PUBLIC_LIVE_SOURCE_REQUIRED/,'a source override must not redefine a stale copy as ordinary live');
 const vm=require('node:vm'),ts=require(path.join(runtime.physical(process.env.ITEMS23_FROZEN),'node_modules/typescript/lib/typescript.js'));
 const childFile=path.join(source,'pi-orchestrator-extension/src/child-launch.ts');
 const childSource=fs.readFileSync(childFile,'utf8').replaceAll('import.meta.url',JSON.stringify(require('node:url').pathToFileURL(childFile).href));
 const childJs=ts.transpileModule(childSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
 const denied=()=>{throw Error('PROCESS_PROVIDER_SERVICE_DENIED');};
 const shared=id=>id.endsWith('runtime-freshness.cjs')?runtime:id.endsWith('selector.cjs')?{selection:()=>undefined}:{childBinding:()=>undefined,validateInstallation:denied};
 const module={exports:{}};
 const load=id=>id==='node:module'?{createRequire:()=>shared,findPackageJSON:denied}:id==='node:child_process'?new Proxy({},{get:()=>denied}):require(id);
 vm.runInThisContext('(function(require,module,exports,process){'+childJs+'\n})',{filename:childFile})(load,module,module.exports,{env:{},platform:process.platform,execPath:process.execPath});
 const childEnv={PSModuleAnalysisCachePath:process.env.PSModuleAnalysisCachePath,PI_LIVE_CLI_PATH:live.cli,PI_LIVE_SOURCE_ROOT:live.sourceRoot,PI_NODE_PATH:process.execPath};
 const command=module.exports.resolvePiChildCommand(live.cli,'public fixture',{env:childEnv});
 put(path.dirname(live.cli),'core.js','// changed imported SDK during asynchronous preparation, same CLI/version');
 assert.throws(()=>module.exports.revalidatePiChildCommand(command,()=>module.exports.resolvePiChildCommand(live.cli,'public fixture',{env:childEnv})),/RUNTIME_SELECTION_CHANGED/,'SDK drift must refuse at the actual beforeCreate admission fence');
 const recorderFile=path.join(source,'pi-orchestrator-extension/src/substrate.ts'),recorderSource=fs.readFileSync(recorderFile,'utf8');
 const ast=ts.createSourceFile(recorderFile,recorderSource,ts.ScriptTarget.Latest,true),cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='SubagentPhaseResultRecorder');
 const recordContext=vm.createContext({exports:{},process:{pid:process.pid,env:{}},structuredClone,createHash:require('node:crypto').createHash,randomBytes:require('node:crypto').randomBytes,
  observeRuntime:()=>module.exports.resolvePiChildCommand(live.cli,'public fixture',{env:childEnv}).runtimeFreshness,unobservedRuntime:runtime.unobservedRuntime,freshnessLine:runtime.freshnessLine,
  registerPhysicalPhaseAttempt(){},WorkerTerminalState:class{current(){return {finalState:'reported'};}static isReported(){return true;}},isValidBoundPhaseResult:()=>true,
  atomicWriteJsonSync(file,value){assert.equal(path.dirname(file),root);fs.writeFileSync(file,JSON.stringify(value));},requestLiveStatusRefresh(){},refreshLiveStatus(){},sanitizeSubagentResult:value=>value,sanitizeWorkerValue:value=>value,sanitizeWorkerText:value=>value});
 vm.runInContext(ts.transpileModule(cls.getText(ast)+'\nglobalThis.Recorder=SubagentPhaseResultRecorder;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,recordContext);
 const phaseFile=path.join(root,'phase.result.json'),phase=new recordContext.Recorder(phaseFile,'coder','fixture',Date.now());
 assert.equal(JSON.parse(fs.readFileSync(phaseFile,'utf8')).runtimeFreshness.state,'unknown','pre-admission publication cannot certify the ambient runtime');
 phase.bindRuntime(command.runtimeFreshness);
 const phaseResult={agentName:'coder',task:'fixture',text:'OK',stderr:'',events:1,exitCode:0,durationMs:0,runtimeFreshness:module.exports.resolvePiChildCommand(live.cli,'public fixture',{env:childEnv}).runtimeFreshness};
 phase.complete(phaseResult);
 assert.equal(phaseResult.runtimeFreshness.sdkSha256,command.runtimeFreshness.sdkSha256,'actual phase result retains its admitted command, not a later SDK observation');
 assert.equal(JSON.parse(fs.readFileSync(phaseFile,'utf8')).runtimeFreshness.sdkSha256,command.runtimeFreshness.sdkSha256);
 console.log('PASS actual resolver/admission/publication: OS live default, inherited freeze ignored, explicit reason, same CLI/different SDK/source, unknown revision, NONAUTH HIGH metadata, source refusal, async SDK drift refusal and bound phase provenance');
} finally { /* Retain the owned public fixtures for independent inspection. */ }
