import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire,syncBuiltinESMExports} from 'node:module';import {pathToFileURL} from 'node:url';import {createHash,randomUUID} from 'node:crypto';
if(process.argv[4]==='prepared-intent'){await preparedIntentFixture();}else{
const require=createRequire(import.meta.url),source=path.resolve(process.argv[2]),root=path.resolve(process.argv[3]),mode=process.argv[4],baselineSource=path.resolve(process.argv[5]),sdkEntry=path.resolve(process.argv[6]);
function physical(p){assert.equal(path.resolve(p),p);for(let a=p;;a=path.dirname(a)){const s=fs.lstatSync(a);assert(!s.isSymbolicLink());if(s.isFile())assert.equal(s.nlink,1);if(path.dirname(a)===a)break;}assert.equal(fs.realpathSync.native(p),p);return p;}
physical(source);physical(root);
assert(['red','green','api','runtime'].includes(mode));
const inside=(a,b)=>{const r=path.relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
for(const protectedRoot of [source,baselineSource,path.resolve(path.dirname(sdkEntry),'..')])assert(!inside(protectedRoot,root)&&!inside(root,protectedRoot));
function put(p,b){assert(path.relative(root,p)&&!path.relative(root,p).startsWith('..'));physical(path.dirname(p));const fd=fs.openSync(p,'wx');try{fs.writeFileSync(fd,b);}finally{fs.closeSync(fd);}physical(p);}
function dir(p){physical(path.dirname(p));fs.mkdirSync(p);physical(p);return p;}
const deny=()=>{throw Error('OFFLINE_EFFECT_DENIED');};globalThis.fetch=deny;
const cp=require('node:child_process');for(const n of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[n]=deny;
for(const name of ['node:net','node:tls','node:http','node:https']){const m=require(name);for(const n of ['connect','createConnection','request','get'])if(n in m)m[n]=deny;}syncBuiltinESMExports();
physical(baselineSource);physical(sdkEntry);const sdkRequire=createRequire(sdkEntry);
function jiti(){return sdkRequire('jiti')(sdkEntry,{interopDefault:true,moduleCache:false,fsCache:false,alias:{'@earendil-works/pi-coding-agent':sdkEntry,'@earendil-works/pi-ai/compat':path.resolve(path.dirname(sdkEntry),'../node_modules/@earendil-works/pi-ai/dist/compat.js'),'@earendil-works/pi-ai/oauth':path.resolve(path.dirname(sdkEntry),'../node_modules/@earendil-works/pi-ai/dist/oauth.js'),'@earendil-works/pi-ai/providers/all':path.resolve(path.dirname(sdkEntry),'../node_modules/@earendil-works/pi-ai/dist/providers/all.js'),'@earendil-works/pi-ai':path.resolve(path.dirname(sdkEntry),'../node_modules/@earendil-works/pi-ai/dist/compat.js'),'typebox/compile':sdkRequire.resolve('typebox/compile'),'typebox/value':sdkRequire.resolve('typebox/value'),typebox:sdkRequire.resolve('typebox')}});}
const digest=b=>createHash('sha256').update(b).digest('hex');
const cwd=dir(path.join(root,'workspace')),agent=dir(path.join(root,'agent')),runs=dir(path.join(root,'ordinary-runs'));process.env.PI_CODING_AGENT_DIR=agent;process.env.PI_ORCHESTRATOR_RUNS_ROOT=runs;process.chdir(cwd);
if(mode==='red'||mode==='green'){
 const original=dir(path.join(root,'original')),preparation=dir(path.join(root,'preparation')),run=dir(path.join(preparation,'run'));dir(path.join(run,'runtime'));const healthRuns=dir(path.join(run,'runtime/runs')),host=dir(path.join(run,'host'));
 for(const n of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'])put(path.join(host,n),fs.readFileSync(physical(path.join(source,'agent/skills/headless-orchestration/scripts',n))));
 const command='/orchestrate run --fixture true -- Full synthetic authority fixture.';put(path.join(run,'command.txt'),command);
 const cfg={launchId:randomUUID(),runDir:run,frozenRoot:source,cwd,evidenceRoots:[],healthOnlyBinding:path.join(run,'health-only-binding.json'),commandFile:path.join(run,'command.txt'),runtimeFreshness:{revision:'5f1649f3c17c687132e013b67b6d03716f03f83a'},provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true}};
 put(path.join(run,'config.json'),JSON.stringify(cfg));
 const binding=require(path.join(source,'pi-orchestrator-extension/src/health-only-binding.cjs'));const now=Date.now();const bound={started:now,deadline:now+300000};
 const f='pi-orchestrator-extension/src/health-only-binding.cjs';binding.createBinding(cfg,{sourceRoot:original,cwd,evidenceRoots:[],runDir:preparation,launchId:cfg.launchId},bound,[{relative:f,sha256:digest(fs.readFileSync(path.join(source,f)))}]);
 process.env.PI_OWNER917_HEALTH_BINDING=cfg.healthOnlyBinding;process.env.PI_ORCHESTRATOR_RUNS_ROOT=healthRuns;process.env.PI_RUNTIME_SOURCE_ROOT=source;process.argv=[process.execPath,path.join(host,'orchestrate-host.mjs'),path.join(run,'config.json')];
 // Model-free read denial seam. Actual SDK loader, declared index, production binding and registration.
 const read=fs.readFileSync;const denied=[];const banned=p=>{const f=String(p).replaceAll('\\','/');return f.startsWith(source.replaceAll('\\','/')+'/pi-orchestrator-extension/src/')&&/(?:\/shapes\/|\/next\/|\/adaptive[^/]*\.[cm]?ts$|\/ordinary-registration\.ts$|\/worker-no-output-monitor\.ts$)/.test(f);};
 fs.readFileSync=function(p,...args){if(banned(p)){denied.push(String(p));throw Error('PRODUCT_IMPORT_BOUNDARY');}return read.call(this,p,...args);};syncBuiltinESMExports();
 const sdk=await import(pathToFileURL(sdkEntry).href);const loader=new sdk.DefaultResourceLoader({cwd,agentDir:agent,settingsManager:sdk.SettingsManager.inMemory({}),noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,additionalExtensionPaths:[path.join(source,'pi-orchestrator-extension/src/index.ts')],systemPrompt:'No runtime.'});await loader.reload();const result=loader.getExtensions();
 if(mode==='red'){assert(result.errors.length>0);assert(denied.length>0);console.log('RED reproduced: production declared index attempted avoidable product import before prepared health registration (synthetic binding, denied-read seam; not actualhealth).');}
 else{
 assert.equal(result.errors.length,0,'candidate SDK health registration');assert.equal(denied.length,0);const ext=result.extensions[0];assert(ext.commands.has('orchestrate'));assert.equal(ext.tools.size,1);assert.equal(result.runtime.pendingProviderRegistrations.length,0);
 // Invoke real registration on a recording API, not a replacement extension.
 const mod=await jiti().import(path.join(source,'pi-orchestrator-extension/src/index.ts'));const events=new Map(),tools=new Map(),commands=new Map();let active;
 const pi={on:(n,fn)=>events.set(n,fn),registerTool:t=>tools.set(t.name,t),registerCommand:(n,c)=>commands.set(n,c),setActiveTools:t=>active=t,sendMessage:deny};mod.default(pi);
 assert.deepEqual(events.get('input')({text:'/unknown'}),{action:'handled'});assert.deepEqual(events.get('tool_call')({toolName:'read'}),{block:true,reason:'HEALTH_ONLY_SESSION_PRODUCT_WORK_REFUSED'});assert.throws(events.get('user_bash'),/PRODUCT_WORK_REFUSED/);events.get('session_start')();assert.deepEqual(active,['orchestrate']);await assert.rejects(tools.get('orchestrate').execute(),/PRODUCT_WORK_REFUSED/);
 await assert.rejects(commands.get('orchestrate').handler('invalid',{cwd,model:{provider:'fallback',id:'gpt-6-astra'},thinkingLevel:'high'}),/EXACT_ASTRA_HIGH/);
 await assert.rejects(commands.get('orchestrate').handler('invalid',{cwd,model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high'}),/BINDING_REFUSED/);
 assert(!fs.existsSync(path.join(run,'health-only-consumed.json')));
 // Load the entire REQUIRED health implementation now: avoided product reads remain zero.
 await jiti().import(path.join(source,'pi-orchestrator-extension/src/health-only.ts'));assert.equal(denied.length,0);
 // Real spawn request fence, invalid product request rejects before admission/preparation/effects.
 const fence=require(path.join(source,'pi-orchestrator-extension/src/health-only-fence.cjs'));const worker=await jiti().import(path.join(source,'pi-orchestrator-extension/src/worker-launch.ts'));
 await fence.withHealthOnlyFence(async()=>{await assert.rejects(worker.spawnSubagent('coder','product',{agents:new Map([['coder',{name:'coder',tools:[]}]]),cwd,modelOverride:{provider:'openai-codex',model:'gpt-6.1-sol:high'}}),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);});
 // Existing fence corpus; no actual health/provider/observer is called.
 // The current fixture is run separately against the candidate in a fresh child.
 // This fixture's source-only guard-order assertion assumes the former monolithic index.
 // Its dynamic request corpus is repeated independently above/below; do not adapt away the authority checks.
 const valid=(model='gpt-6-astra:high')=>({optionKeys:['admission','agents','cwd','allowLocalModel','signal','modelOverride','disableProviderRefusalRetry','waitForSettlement','phaseMutates'],allowLocalModel:false,agentName:'preflight',task:'Reply with the single word: pong',profile:{name:'preflight',tools:[]},route:{provider:'openai-codex',model},role:'health',batchKind:'health',phaseMutates:false,waitForSettlement:true,disableProviderRefusalRetry:true});
 for(const mutate of [r=>r.profile.tools.push('read'),r=>r.profile.skills=['x'],r=>r.phaseMutates=true,r=>r.waitForSettlement=false,r=>r.disableProviderRefusalRetry=false,r=>r.task='product',r=>r.route.model='gpt-6-astra:low',r=>r.route.provider='fallback',r=>r.optionKeys.push('readOnly')])await fence.withHealthOnlyFence(async()=>{let r=valid();mutate(r);assert.throws(()=>fence.assertHealthOnlyRequest(r),/ROLE_REQUEST_REFUSED/);});
 const facts=await fence.withHealthOnlyFence(async()=>{fence.assertHealthOnlyRequest(valid());fence.assertHealthOnlyRequest(valid('gpt-6.1-sol:high'));assert.throws(()=>fence.assertHealthOnlyRequest(valid()),/ROLE_REQUEST_REFUSED/);});assert.equal(facts.facts.admittedHealthRequests,2);assert.equal(facts.facts.realRoleRequests,0);
 const saved=process.env.PI_OWNER917_HEALTH_BINDING;process.env.PI_OWNER917_HEALTH_BINDING=path.join(root,'missing.json');assert.throws(()=>mod.default(pi));process.env.PI_OWNER917_HEALTH_BINDING=saved;
 const savedBytes=read(cfg.healthOnlyBinding);const b=JSON.parse(savedBytes);b.bound={started:1,deadline:300001};fs.writeFileSync(cfg.healthOnlyBinding,JSON.stringify(b));assert.throws(()=>mod.default(pi),/BINDING_REFUSED/);await loader.reload();assert(loader.getExtensions().errors.length>0);assert.equal(denied.length,0);
 assert.throws(()=>binding.preparedSession(source,{PI_OWNER917_HEALTH_BINDING:''}),/BINDING_REFUSED/);
 assert.throws(()=>binding.preparedSession(source,{PI_ORCHESTRATOR_RUNS_ROOT:healthRuns}),/BINDING_REFUSED/);
 fs.writeFileSync(cfg.healthOnlyBinding,savedBytes);const session=binding.preparedSession(source);assert.equal(session.claim(command,cwd).launchId,cfg.launchId);assert.throws(()=>session.claim(command,cwd),/BINDING_REFUSED/);assert(fs.existsSync(path.join(run,'health-only-consumed.json')));
 assert.equal(denied.length,0);
 console.log('GREEN real SDK health registration + input/tool/bash/request/creation fences + malformed/expired refusal; full required health import avoids product shapes/next/adaptive and monitor implementation. Synthetic authority/read-denial seams, NOT actualhealth or measured savings.');
 }
 fs.readFileSync=read;syncBuiltinESMExports();assert.deepEqual(fs.readdirSync(healthRuns),[]);
}else if(mode==='api'){
 const target=await jiti().import(path.join(source,'pi-orchestrator-extension/src/index.ts'));const baseline=await jiti().import(path.join(baselineSource,'pi-orchestrator-extension/src/index.ts'));assert.deepEqual(Object.keys(target).sort(),Object.keys(baseline).sort());assert.deepEqual([...target.NATIVE_SHAPE_NAMES],[...baseline.NATIVE_SHAPE_NAMES]);
 function register(mod){const tools=[],commands=[],events=[];mod.default({registerTool:t=>tools.push(t),registerCommand:(n,c)=>commands.push([n,c]),on:(n,fn)=>events.push(n)});return {tools:tools.map(t=>({name:t.name,label:t.label,description:t.description,parameters:JSON.parse(JSON.stringify(t.parameters))})),commands:commands.map(([n,c])=>[n,c.description]),events};}assert.deepEqual(register(target),register(baseline));
 for(const [n,args] of [['modelAliasFromText',['Astra high']],['extractTaskDeliverables',['Implement alpha.\nAdd tests.']],['deriveProductAcceptanceCriteria',['Fix startup safely.']],['extractNumericAcceptanceTargets',['under 3 seconds, max 12 workers']],['inferDefaultExpectsFileChange',['inspect behavior']],['parseOrchestrateCommandArgsForTest',['run --max-subagents 12 -- Full task.']],['buildPlanningPromptForTest',['Fix startup safely.',[]]],['checkContextExhaustion',[{stopReason:'stop',output:'done'}]]])assert.deepEqual(target[n](...args),baseline[n](...args),n);
 const builder=fs.readFileSync(path.join(source,'pi-orchestrator-extension/src/shapes/shape-builder.ts'),'utf8');const start=builder.indexOf('const anchoredEdits:');const begin=builder.indexOf('= [',start)+2;const end=builder.indexOf('\n  ];',begin)+4;const edits=vm.runInNewContext('('+builder.slice(begin,end)+')',{targetName:'fixture-native',toIdentifierName:()=> 'fixtureNativeShape',spec:{userFacingExplanation:'fixture'}});const generated=dir(path.join(root,'generated-fixture'));dir(path.join(generated,'src'));
 for(const rel of ['src/ordinary-registration.ts','src/native-shape-names.ts'])put(path.join(generated,rel),fs.readFileSync(path.join(source,'pi-orchestrator-extension',rel)));
 const support=await jiti().import(path.join(source,'pi-orchestrator-extension/src/shape-builder-support.ts'));const registryEdits=edits.filter(e=>e.path.startsWith('src/'));assert.equal(registryEdits.length,4);
 for(const e of registryEdits){assert.equal((await support.applyAnchoredEdit(generated,e)).ok,true);assert.equal((await support.applyAnchoredEdit(generated,e)).ok,true);}
 const registry=fs.readFileSync(path.join(generated,'src/ordinary-registration.ts'),'utf8'),native=fs.readFileSync(path.join(generated,'src/native-shape-names.ts'),'utf8');assert(registry.includes('import { fixtureNativeShape }'));assert(registry.includes('["fixture-native", fixtureNativeShape]'));assert.equal(native.match(/"fixture-native"/g).length,1);assert(native.indexOf('"fixture-native"')<native.indexOf('"shape-builder"'));
 assert.deepEqual(fs.readdirSync(runs),[]);console.log('PASS ordinary production registrations/schema/events/named exports/native-name order/selected synchronous API output equivalence; actual generated registry+pure-name anchored edits apply idempotently in own JS-only fixture.');
}else if(mode==='runtime'){
 const p=path.join(source,'agent/extensions/lib/runtime-freshness.cjs'),text=fs.readFileSync(p,'utf8');const module={exports:{}};let home;
 vm.runInNewContext(text,{module,exports:module.exports,Buffer,process:{platform:'win32',env:{}},require:n=>n==='node:os'?{userInfo:()=>({homedir:home})}:n==='../../../pi-orchestrator-extension/src/streaming-redactor.cjs'?{sanitizeWorkerValue:v=>v}:require(n)});const runtime=module.exports;
 function fixture(label,bin,contents=true){const h=dir(path.join(root,label));let a=h;for(const n of ['AppData','Roaming','npm','node_modules','@earendil-works','pi-coding-agent'])a=dir(path.join(a,n));put(path.join(a,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'1.0.0',bin}));let dist=dir(path.join(a,'dist'));dir(path.join(dist,'bundle'));if(contents)put(path.join(dist,'bundle/cli.js'),'// synthetic public CLI bytes');put(path.join(dist,'cli.js'),'// deliberately distinct legacy CLI');return {home:h,pkg:a,cli:path.join(a,'dist/bundle/cli.js')};}
 let f=fixture('declared',{pi:'dist/bundle/cli.js'});home=f.home;assert.equal(runtime.liveCli({}),f.cli);assert.equal(runtime.declaredPiCli(f.pkg),f.cli);assert.equal(runtime.liveCli({PI_LIVE_CLI_PATH:'explicit-admitted-override'}),'explicit-admitted-override');
 for(const [n,bin] of [['missing',{}],['empty',{pi:''}],['string','dist/bundle/cli.js'],['escape',{pi:'../escape.js'}],['absolute',{pi:path.join(root,'absolute.js')}],['nul',{pi:'dist/\0bad'}]]){f=fixture(n,bin);home=f.home;assert.throws(()=>runtime.liveCli({}));}
 f=fixture('missing-file',{pi:'dist/bundle/cli.js'},false);home=f.home;assert.throws(()=>runtime.liveCli({}));f=fixture('directory',{pi:'dist/bundle'});home=f.home;assert.throws(()=>runtime.liveCli({}));f=fixture('hardlink',{pi:'dist/bundle/cli.js'});fs.linkSync(f.cli,path.join(f.pkg,'link.js'));home=f.home;assert.throws(()=>runtime.liveCli({}));
 const installedRoot=path.resolve(path.dirname(sdkEntry),'..');const declared=JSON.parse(fs.readFileSync(path.join(installedRoot,'package.json'),'utf8')).bin.pi;assert.equal(runtime.declaredPiCli(installedRoot),path.resolve(installedRoot,declared));
 // Exercise actual selected-package hashes/dependency validation on fresh JS-only fixtures.
 const explicit=fixture('explicit-package',{pi:'dist/bundle/cli.js'});const modules=dir(path.join(explicit.pkg,'node_modules'));const scope=dir(path.join(modules,'@earendil-works'));
 for(const n of ['@earendil-works/pi-ai','@earendil-works/pi-agent-core','@earendil-works/pi-tui','typebox','jiti']){const p=dir(path.join(modules,n));put(path.join(p,'package.json'),JSON.stringify({name:n,version:'1.0.0'}));const d=dir(path.join(p,n==='typebox'?'build':n==='jiti'?'lib':'dist'));put(path.join(d,'index.js'),'// fixture public JS bytes');}
 const identity=runtime.packageInfo(explicit.cli);assert(identity.cliSha256&&identity.sdkSha256);assert.equal(Object.keys(identity.dependencies).length,5);
 // Only source identity/revision are seam-supplied to avoid forbidden native identity IO.
 // Default selection and explicit/frozen policy, package physical/hash checks are production.
 vm.runInNewContext(text+"\nsourceIdentity=()=> 'b'.repeat(64);sourceRevision=()=> 'a'.repeat(40);",{module,exports:module.exports,Buffer,process:{platform:'win32',env:{}},require:n=>n==='node:os'?{userInfo:()=>({homedir:home})}:n==='../../../pi-orchestrator-extension/src/streaming-redactor.cjs'?{sanitizeWorkerValue:v=>v}:require(n)});
 const policy=module.exports;const identitySource=dir(path.join(root,'identity-source'));const extension=dir(path.join(identitySource,'pi-orchestrator-extension'));put(path.join(extension,'package.json'),JSON.stringify({version:'1.0.0'}));const options={cli:explicit.cli,sourceRoot:identitySource,env:{PI_LIVE_SOURCE_ROOT:identitySource}};
 assert.equal(policy.observeRuntime({...options,reason:'explicit fixture freeze'}).state,'intentional-freeze');assert.equal(policy.observeRuntime(options).state,'unapproved-copy');assert.equal(policy.observeRuntime({...options,env:{...options.env,PI_LIVE_CLI_PATH:explicit.cli}}).state,'live');assert.equal(policy.observeRuntime({sourceRoot:identitySource,env:options.env}).state,'unknown');
 console.log('PASS actual liveCli/package.bin.pi installed selection and fresh public filesystem negatives; explicit option/env override, captured selected-package hashes/dependencies and frozen admission policy retained. Source identity/revision policy test uses labeled seams; no native IO/full freeze/CLI execution.');
}
put(path.join(root,'PASS.json'),JSON.stringify({mode,source,passed:true,boundary:'model-free public-source check only; no actualhealth'}));

}

// Owner929: finite synthetic filesystem/SDK boundary, actual entry/session/binding.
// Run with --experimental-vm-modules, source root, owned output root,
// prepared-intent, current source root, installed SDK entry. No real host/health.
async function preparedIntentFixture(){
 const require=createRequire(import.meta.url);
 const source=path.resolve(process.argv[2]),root=path.resolve(process.argv[3]),current=path.resolve(process.argv[5]);
 for(const p of [source,root,current]){for(let a=p;;a=path.dirname(a)){assert(!fs.lstatSync(a).isSymbolicLink());if(path.dirname(a)===a)break;}assert.equal(fs.realpathSync.native(p),p);}
 const ts=createRequire(path.join(current,'package.json'))('typescript');
 const rels=['pi-orchestrator-extension/package.json',...['index.ts','health-only-session.ts','health-only-binding.cjs','health-only-fence.cjs','model-aliases.ts','native-shape-names.ts'].map(n=>'pi-orchestrator-extension/src/'+n),...['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'].map(n=>'agent/skills/headless-orchestration/scripts/'+n)];
 const code=new Map(rels.map(r=>[r,fs.readFileSync(path.join(fs.existsSync(path.join(source,r))?source:current,r))]));
 const digest=b=>createHash('sha256').update(b).digest('hex'),prefix='pi-orchestrator-extension/src/',member=prefix+'model-aliases.ts';
 const repaired=code.get(prefix+'index.ts').toString().includes('preparedIntent()');
 let total=0;const observations=[];
 async function fixture(change){
  const frozen=path.join(root,'frozen'),run=path.join(root,'preparation/run'),cwd=path.join(root,'workspace'),original=path.join(root,'original');
  const bindingPath=path.join(run,'health-only-binding.json'),cfgPath=path.join(run,'config.json'),command='/orchestrate run --fixture true -- Full synthetic identity membership.';
  const map=new Map(),dirs=new Set(),reads=new Map();let healthImports=0,ordinaryEvaluations=0,now=1000000;
  function put(p,b){map.set(p,Buffer.from(b));for(let a=path.dirname(p);;a=path.dirname(a)){dirs.add(a);if(path.dirname(a)===a)break;}}
  for(const [r,b]of code)put(path.join(frozen,r),b);
  for(const n of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'])put(path.join(run,'host',n),code.get('agent/skills/headless-orchestration/scripts/'+n));
  for(const p of [cwd,original,path.join(run,'runtime/runs')]){dirs.add(p);for(let a=path.dirname(p);;a=path.dirname(a)){dirs.add(a);if(path.dirname(a)===a)break;}}
  const cfg={launchId:'92900000-0000-4000-8000-000000000007',runDir:run,frozenRoot:frozen,cwd,evidenceRoots:[],healthOnlyBinding:bindingPath,commandFile:path.join(run,'command.txt'),runtimeFreshness:{revision:'806f56ed9a1195d302f3e8dafd85d4c288c7f8ab'},provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true}};
  put(cfgPath,JSON.stringify(cfg));put(cfg.commandFile,command);
  const bound={started:now,deadline:now+300000},publicFiles=rels.map(relative=>({relative,sha256:digest(code.get(relative))}));
  const env={PI_OWNER917_HEALTH_BINDING:bindingPath,PI_ORCHESTRATOR_RUNS_ROOT:path.join(run,'runtime/runs'),PI_RUNTIME_SOURCE_ROOT:frozen};
  const proc={env,argv:['synthetic-node',path.join(run,'host/orchestrate-host.mjs'),cfgPath],cwd:()=>cwd,pid:929};
  let link,noncanonical,canonicalMismatch;const fakeFs={existsSync:p=>map.has(p)||dirs.has(p),lstatSync:p=>{assert(map.has(p)||dirs.has(p),'finite FS missing '+p);return {isSymbolicLink:()=>p===link,isFile:()=>map.has(p),nlink:p===noncanonical?2:1};},realpathSync:{native:p=>p===canonicalMismatch?p+'.different':p},readFileSync:p=>{assert(map.has(p),'finite read '+p);reads.set(p,(reads.get(p)||0)+1);return Buffer.from(map.get(p));},openSync:(p,flag)=>{assert.equal(p,path.join(run,'health-only-local.json'));assert.equal(flag,'wx');assert(!map.has(p));put(p,'');return 17;},closeSync:fd=>assert.equal(fd,17),writeFileSync:(p,bytes,options)=>{assert([bindingPath,path.join(run,'health-only-consumed.json')].includes(p));assert.equal(options.flag,'wx');assert(!map.has(p));put(p,bytes);}};
  const context=vm.createContext({Buffer,URL,console,process:proc,performance:{timeOrigin:0},Date:class extends Date{static now(){return now;}}});
  const cjs=new Map();function common(r){if(cjs.has(r))return cjs.get(r);const m={exports:{}};vm.runInContext('(function(require,module,exports){'+code.get(r).toString()+'\n})',context) (n=>n==='node:fs'?fakeFs:n==='node:path'?path:n==='node:crypto'?{createHash}:n==='node:async_hooks'?require('node:async_hooks'):(()=>{throw Error('CJS dependency '+n);})(),m,m.exports);cjs.set(r,m.exports);return m.exports;}
  const b=common(prefix+'health-only-binding.cjs').createBinding(cfg,{sourceRoot:original,cwd,evidenceRoots:[],runDir:path.dirname(run),launchId:cfg.launchId},bound,publicFiles);
  const mods=new Map();function synthetic(id,exports){return new vm.SyntheticModule(Object.keys(exports),function(){for(const [k,v]of Object.entries(exports))this.setExport(k,v);},{context,identifier:id});}
  function module(r){if(mods.has(r))return mods.get(r);let m;
   if(r==='node:path')m=synthetic(r,{default:path});
   else if(r==='node:url')m=synthetic(r,{fileURLToPath:p=>require('node:url').fileURLToPath(p)});
   else if(r==='typebox')m=synthetic(r,{Type:{Object:v=>({type:'object',properties:v})}});
   else if(r===prefix+'ordinary-registration.ts')m=new vm.SourceTextModule('globalThis.ordinaryEvaluations(); export default function(pi){pi.ordinary();} export function parseOrchestrateCommandArgsForTest(x){return x;}',{context,identifier:r});
   else if(r.endsWith('.cjs'))m=synthetic(r,common(r));
   else {const js=ts.transpileModule(code.get(r).toString(),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
    m=new vm.SourceTextModule(js,{context,identifier:r,initializeImportMeta:meta=>meta.url=pathToFileURL(path.join(frozen,r)).href,importModuleDynamically:async(spec,ref)=>{if(spec==='./health-only'){healthImports++;throw Error('HEALTH_WORK_BOUNDARY');}const d=resolve(spec,ref.identifier);if(d.status==='unlinked')await d.link(linker);if(d.status==='linked')await d.evaluate();return d;}});
   }mods.set(r,m);return m;
  }
  context.ordinaryEvaluations=()=>ordinaryEvaluations++;
  function resolve(spec,parent){return module(spec.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(parent),spec))+(path.posix.extname(spec)?'':'.ts'):spec);}
  const linker=(spec,ref)=>resolve(spec,ref.identifier);
  const events=new Map(),tools=new Map(),commands=new Map();let capabilities=0,ordinaryCalls=0,active;
  const pi={on:(n,f)=>{capabilities++;events.set(n,f);},registerTool:t=>{capabilities++;tools.set(t.name,t);},registerCommand:(n,c)=>{capabilities++;commands.set(n,c);},setActiveTools:t=>active=t,ordinary:()=>ordinaryCalls++,sendMessage:()=>{throw Error('NO_HEALTH_WORK');}};
  const state={map,env,proc,b,put,cfg,reads,entry:module(prefix+'index.ts'),binding:()=>common(prefix+'health-only-binding.cjs'),pi,events,tools,commands,command,cwd,frozen,run,bindingPath,mutateMember:()=>put(path.join(frozen,member),'changed non-entry member'),expired:()=>now=b.bound.deadline,setLink:p=>link=p,setHardlink:p=>noncanonical=p,setCanonicalMismatch:p=>canonicalMismatch=p,get capabilities(){return capabilities;},get ordinary(){return ordinaryEvaluations;},get ordinaryCalls(){return ordinaryCalls;},get healthImports(){return healthImports;},get consumed(){return map.has(path.join(run,'health-only-consumed.json'));},get active(){return active;},count:r=>reads.get(path.join(frozen,r))||0};
  change?.(state);await state.entry.link(linker);return state;
 }
 async function init(s){await s.entry.evaluate();return s;}
 function factory(s){s.entry.namespace.default(s.pi);}
 const host=s=>({cwd:s.cwd,model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high'});
 const refusal=/BINDING_REFUSED/;
 const clean=await init(await fixture());assert.equal(clean.count(member),repaired?0:1);assert.equal(clean.ordinary,0);factory(clean);assert.equal(clean.count(member),repaired?1:2);
 for(const r of rels)assert.equal(clean.count(r),(r.startsWith('agent/')?2:1)*(repaired?1:2),r+' full membership and stock-sibling reads');
 observations.push({repaired,initialPasses:repaired?0:1,beforeClaimPasses:clean.count(member),fixtureMembers:rels.length});
 assert.deepEqual(JSON.parse(JSON.stringify(clean.events.get('input')({text:'/unknown'}))),{action:'handled'});assert.equal(clean.events.get('tool_call')({toolName:'read'}).block,true);assert.throws(clean.events.get('user_bash'),/PRODUCT_WORK_REFUSED/);clean.events.get('session_start')();assert.equal(String(clean.active),'orchestrate');await assert.rejects(clean.tools.get('orchestrate').execute(),/PRODUCT_WORK_REFUSED/);
 assert.throws(()=>clean.entry.namespace.parseOrchestrateCommandArgsForTest('run'),/PRODUCT_WORK_REFUSED/);
 for(const mutate of [c=>c.model.provider='fallback',c=>c.model.id='other',c=>c.thinkingLevel='low']){const ctx=host(clean);mutate(ctx);await assert.rejects(clean.commands.get('orchestrate').handler(clean.command.slice(13),ctx),/EXACT_ASTRA_HIGH/);assert(!clean.consumed);assert.equal(clean.healthImports,0);}
 total+=7;
 const changed=await init(await fixture());changed.mutateMember();assert.throws(()=>factory(changed),refusal);assert.equal(changed.capabilities,0);total++;
 const negatives=[['member',s=>s.mutateMember()],['bound',s=>s.expired()],['command-bytes',s=>s.put(s.cfg.commandFile,s.command+' changed')],['argv',s=>s.proc.argv[1]+='.changed'],['config-argv',s=>s.proc.argv[2]+='.changed'],['cwd',s=>s.proc.cwd=()=>s.run],['stock-sibling',s=>s.put(path.join(s.run,'host/host-dispatch.mjs'),'changed')],['symlink',s=>s.setLink(path.join(s.frozen,member))],['singlelink',s=>s.setHardlink(path.join(s.frozen,member))],['canonical',s=>s.setCanonicalMismatch(path.join(s.frozen,member))],['source-env',s=>s.env.PI_RUNTIME_SOURCE_ROOT=s.run]];
 for(const [name,mutate]of negatives){
  const registration=await init(await fixture());mutate(registration);assert.throws(()=>factory(registration),undefined,name+' fresh registration');assert.equal(registration.capabilities,0);assert(!registration.consumed);assert.equal(registration.healthImports,0);
  const claim=await init(await fixture());factory(claim);mutate(claim);await assert.rejects(claim.commands.get('orchestrate').handler(claim.command.slice('/orchestrate '.length),host(claim)),undefined,name+' fresh claim');assert(!claim.consumed);assert.equal(claim.healthImports,0);total+=2;
 }
 for(const [name,mutate]of [['literal-command',(s,c)=>s.command+' changed'],['literal-cwd',(s,c)=>{c.cwd=s.run;return s.command;}]]){const s=await init(await fixture());factory(s);const c=host(s);const cmd=mutate(s,c);await assert.rejects(s.commands.get('orchestrate').handler(cmd.slice('/orchestrate '.length),c),refusal,name);assert(!s.consumed);assert.equal(s.healthImports,0);total++;}
 for(const value of ['',null,42]){const s=await fixture(s=>s.env.PI_OWNER917_HEALTH_BINDING=value);await assert.rejects(init(s),refusal);assert.equal(s.capabilities,0);assert.equal(s.ordinary,0);total++;}
 const removed=await fixture(s=>delete s.env.PI_OWNER917_HEALTH_BINDING);await assert.rejects(init(removed),refusal);assert.equal(removed.ordinary,0);total++;
 const late=await init(await fixture());delete late.env.PI_OWNER917_HEALTH_BINDING;assert.throws(()=>factory(late),refusal);assert.equal(late.capabilities,0);total++;
 const bogus=await fixture(s=>s.env.PI_OWNER917_HEALTH_BINDING='not-an-absolute-binding');if(repaired){await init(bogus);assert.equal(bogus.ordinary,0);assert.equal(bogus.count(member),0);assert.throws(()=>factory(bogus));assert.equal(bogus.capabilities,0);}else await assert.rejects(init(bogus));total++;
 const ordinary=await init(await fixture(s=>{delete s.env.PI_OWNER917_HEALTH_BINDING;delete s.env.PI_ORCHESTRATOR_RUNS_ROOT;delete s.env.PI_RUNTIME_SOURCE_ROOT;}));assert.equal(ordinary.ordinary,1);factory(ordinary);assert.equal(ordinary.ordinaryCalls,1);assert.equal(ordinary.entry.namespace.parseOrchestrateCommandArgsForTest('ordinary'),'ordinary');assert.equal(ordinary.count(member),0);total++;
 const once=await init(await fixture());factory(once);const session=once.binding().preparedSession(once.frozen);assert.equal(session.claim(once.command,once.cwd).launchId,once.b.launchId);assert(once.consumed);assert.throws(()=>session.claim(once.command,once.cwd),refusal);assert.equal(once.healthImports,0);total++;
 const spent=await init(await fixture());spent.binding().preparedSession(spent.frozen).claim(spent.command,spent.cwd);assert.throws(()=>factory(spent),refusal);assert.equal(spent.capabilities,0);assert.equal(spent.healthImports,0);total++;
 if(process.argv[7]==='require-single-pass'){assert.equal(observations[0].initialPasses,0,'RED/current: discarded initialization pass');assert.equal(observations[0].beforeClaimPasses,1,'exactly one full registration pass');}
 const outcome={passed:true,repaired,cases:total,observations,boundary:'actual transpiled index/session and unmodified binding+fence; finite synthetic FS/package/SDK; no preparedSession stub, real health/host/native/provider/session'};
 const file=path.join(root,'prepared-intent-PASS.json');const fd=fs.openSync(file,'wx');try{fs.writeFileSync(fd,JSON.stringify(outcome,null,2));}finally{fs.closeSync(fd);}console.log(JSON.stringify(outcome));
}
