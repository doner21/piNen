// Whole actual runStockHost; finite explicit gates, no elapsed waits.
// Synthetic SDK/config/admission only: NEVER a real session, claim or provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const source = path.resolve(process.argv[2] === 'baseline' ? process.env.OWNER953_BASELINE : process.env.OWNER953_SOURCE);
const checks = path.resolve(process.env.OWNER953_CHECKS);
const scripts = 'agent/skills/headless-orchestration/scripts';
const { runStockHost } = await import(pathToFileURL(path.join(source, scripts, 'orchestrate-host.mjs')).href);
const binding = require(path.join(source, 'pi-orchestrator-extension/src/health-only-binding.cjs'));
// This is an explicit finite admission-consumer seam, including the host's
// non-injected postreload admitSharedSelection. No service/publication/auth IO.
const selector = require(path.join(source, 'agent/shared-login/selector.cjs'));
const originalSelection = selector.selection;
let selectionCalls = 0, refuseSelection = false;
selector.selection = () => { selectionCalls++; if (refuseSelection) { refuseSelection=false; throw Error('FINITE_SELECTION_DRIFT'); } return undefined; };
const inventory = JSON.parse(fs.readFileSync(path.join(checks, 'source-inventory.json'))).files;
assert.equal(inventory.length, 127);
const members = inventory.map(({relative}) => ({ relative, sha256: createHash('sha256').update(fs.readFileSync(path.join(source, relative))).digest('hex') }));
const siblings = ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'];
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const root = path.join(checks, 'sequence-' + randomUUID());
fs.mkdirSync(root);
// Reserve result before any host/test effects; host's exclusive outputs remain
// absent in each new owned runDir, never precreated or replayed.
const resultFd = fs.openSync(path.join(root, 'result.json'), 'wx', 0o600);
const results = [];
const savedEnv = { ...process.env }, savedArgv = process.argv, savedCwd = process.cwd();
const savedStdout = process.stdout.write, savedStderr = process.stderr.write;
function write(p, b) { fs.writeFileSync(p, b, { flag: 'wx', mode: 0o600 }); }
function expire(cfg) { // Explicit config/binding INPUT mutation, no clock seam.
  const b = JSON.parse(fs.readFileSync(cfg.healthOnlyBinding));
  b.bound = { started: Date.now() - 300000, deadline: Date.now() - 1 };
  b.bound.deadline = b.bound.started + 300000;
  fs.writeFileSync(cfg.healthOnlyBinding, JSON.stringify(b));
}
function memoryApi(cwd) {
  const reads = ['getCwd','getSessionDir','usesDefaultSessionDir','getSessionId','getSessionName','getLeafId','getLeafEntry','getEntry','getChildren','getLabel','getBranch','buildContextEntries','buildSessionProjection','buildSessionContext','getHeader','getEntries','getTree'];
  const writes = ['appendMessage','appendThinkingLevelChange','appendModelChange','appendUsage','appendCompaction','appendCustomEntry','appendSessionInfo','appendCustomMessageEntry','appendContextEdit','appendLabelChange','branch','resetLeaf','branchWithSummary'];
  return Object.assign(Object.fromEntries([...reads,...writes].map(n => [n, () => undefined])), { isPersisted: () => false, getSessionFile: () => undefined, getCwd: () => cwd });
}
async function fixture(name, options = {}) {
  refuseSelection = false;
  const base = path.join(root, name + '-' + randomUUID());
  for (const p of ['','preparation','preparation/run','preparation/run/host','workspace','original','preparation/run/runtime','preparation/run/runtime/runs']) fs.mkdirSync(path.join(base,p));
  const runDir = path.join(base,'preparation/run');
  const cfg = { launchId: randomUUID(), runDir, frozenRoot: source, cwd: path.join(base,'workspace'), evidenceRoots: [],
    nodeExe: process.execPath, sdkEntry: path.join(base,'unused-sdk.mjs'), piCli: path.join(base,'unused-cli.js'),
    extension: path.join(source,'pi-orchestrator-extension/src/index.ts'), healthOnlyBinding: path.join(runDir,'health-only-binding.json'),
    provider:'openai-codex', model:'gpt-6-astra', thinkingLevel:'high', runtimeFreshness: { revision:'7e14b3c07ece8df6c5c5faa8e230ca4cb56a440b' },
    budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true},
    commandFile:path.join(runDir,'command.txt'),systemFile:path.join(runDir,'system.md'),supervisorFile:path.join(runDir,'supervisor.md') };
  if (options.mode === 'ordinary' || options.mode === 'continuation') delete cfg.healthOnlyBinding;
  for (const n of siblings) write(path.join(runDir,'host',n), fs.readFileSync(path.join(source,scripts,n)));
  write(cfg.commandFile,'/orchestrate run -- Synthetic fixture; never dispatch health.');
  write(cfg.systemFile,'Finite test system.'); write(cfg.supervisorFile,'Finite test supervisor.');
  const configPath = path.join(runDir,'config.json'); write(configPath,JSON.stringify(cfg));
  const bound = { started: Date.now(), deadline: 0 }; bound.deadline = bound.started + 300000;
  if (cfg.healthOnlyBinding) binding.createBinding(cfg,{sourceRoot:path.join(base,'original'),cwd:cfg.cwd,evidenceRoots:[],runDir:path.dirname(runDir),launchId:cfg.launchId},bound,members);
  let output = runDir;
  process.argv = [process.execPath,path.join(runDir,'host/orchestrate-host.mjs'),configPath];
  if (options.mode === 'continuation') {
    output = path.join(runDir,'continuation-' + randomUUID()); fs.mkdirSync(output);
    process.argv.push('--continue','finite-run',output);
  }
  process.chdir(cfg.cwd);
  delete process.env.PI_OWNER917_HEALTH_BINDING;
  if (cfg.healthOnlyBinding && !options.noHint) process.env.PI_OWNER917_HEALTH_BINDING = options.mismatchHint ? path.join(runDir,'absent.json') : cfg.healthOnlyBinding;
  if (options.malformedHint) { fs.writeFileSync(cfg.healthOnlyBinding, '{}'); }
  const a = deferred(), b = deferred(), aEntered = deferred(), bEntered = deferred(), aChecked = deferred(), bChecked = deferred();
  const aFinished = deferred(), bFinished = deferred();
  const factoryEntered = deferred(), factoryRelease = deferred(), bindEntered = deferred(), bindRelease = deferred();
  const order = [], counts = { a:0,b:0,lookup:0,memory:0,session:0,subscribe:0,bind:0,prompt:0,idle:0,dispose:0,admit:0 };
  let aSettled = false, bSettled = false, hostReturned = false, runtime, model, settings, loader, loaderOptions, registration, observer;
  const fail = () => { throw Error('FINITE_FAILURE'); };
  const denied = /^(?:a-sync|a-reject|wrong-model|settings|system-file|constructor|reload-sync|reload-reject|errors|postreload-admit|join-admit|join-member|join-consumed|join-command|join-argv|join-cwd|join-sibling|join-expiry|registration-expiry|malformed-hint|missing-hint|mismatch-hint|simultaneous|factory-reject|bind-reject|selection-a|selection-b|selection-b-entry|selection-import|admission1|admission2|sdk-reject)$/.test(options.fault || '');
  const session = { model:{provider:cfg.provider,id:cfg.model}, thinkingLevel:'high', sessionFile:undefined,
    getActiveToolNames: () => ['orchestrate','read'], subscribe: fn => { counts.subscribe++; observer = fn; },
    bindExtensions: async () => { counts.bind++; bindEntered.resolve(); if (options.fault === 'bind-reject') { await bindRelease.promise; fail(); } },
    prompt: async () => { counts.prompt++; }, waitForIdle: async () => { counts.idle++; }, dispose: () => { counts.dispose++; } };
  const sdk = {
    ModelRuntime: { create: opts => {
      counts.a++; order.push('A'); aEntered.resolve();
      assert.deepEqual(opts,{allowModelNetwork:false,authPath:path.join(runDir,'runtime/agent/auth.json'),modelsPath:path.join(runDir,'runtime/agent/models.json'),modelsStorePath:path.join(runDir,'runtime/agent/models-store.json')});
      if (options.fault === 'a-sync') { aSettled = true; aFinished.resolve(); fail(); }
      if (options.fault === 'selection-b-entry') refuseSelection=true;
      return (async () => { try { await a.promise; aSettled = true;
        if (options.fault === 'a-reject' || options.fault === 'simultaneous') fail();
        if (options.fault === 'selection-a') refuseSelection = true;
        runtime = { getModel: (provider,id) => { counts.lookup++; assert.equal(provider,cfg.provider); assert.equal(id,cfg.model); aChecked.resolve(); model = options.fault === 'wrong-model' ? {provider:'wrong',id} : {provider,id}; return model; } };
        return runtime;
      } finally { aFinished.resolve(); } })();
    } },
    SettingsManager: { inMemory: opts => { order.push('settings'); if (options.fault === 'settings') { bFinished.resolve(); fail(); } assert.deepEqual(opts,{compaction:{enabled:false},retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},cacheWarming:'off'}); settings = {}; return settings; } },
    DefaultResourceLoader: class {
      constructor(opts) {
        if (options.fault === 'constructor') { bFinished.resolve(); fail(); } loader = this; loaderOptions = opts;
        assert.equal(opts.settingsManager,settings); assert.equal(opts.cwd,cfg.cwd);
        assert.deepEqual(opts.additionalExtensionPaths,[cfg.extension]); assert.equal(opts.extensionFactories.length,1); assert.equal(typeof opts.extensionsOverride,'function');
        for (const k of ['noExtensions','noSkills','noPromptTemplates','noThemes','noContextFiles']) assert.equal(opts[k],true);
      }
      reload() {
        counts.b++; order.push('B'); bEntered.resolve();
        if (options.fault === 'reload-sync') { bSettled = true; bFinished.resolve(); fail(); }
        return (async () => { try { await b.promise; bSettled = true;
          if (options.fault === 'reload-reject' || options.fault === 'simultaneous') fail();
          // Finite SDK registration seam calls the ACTUAL complete binding API;
          // real SDK/Jiti/default factory integration is the packaging test.
          if (cfg.healthOnlyBinding && !options.skipRegistration) {
            if (options.fault === 'registration-expiry') expire(cfg);
            registration = binding.preparedSession(source);
            if (!registration) fail();
          }
          if (options.fault === 'selection-b' || options.fault === 'postreload-admit') refuseSelection = true;
        } finally { bFinished.resolve(); } })();
      }
      getExtensions() {
        order.push('errors'); bChecked.resolve();
        if (options.fault?.startsWith('join-')) {
          if (options.fault === 'join-admit') refuseSelection = true;
          if (options.fault === 'join-member') { const bb=JSON.parse(fs.readFileSync(cfg.healthOnlyBinding)); bb.files[0].sha256='0'.repeat(64); fs.writeFileSync(cfg.healthOnlyBinding,JSON.stringify(bb)); }
          if (options.fault === 'join-consumed') write(path.join(runDir,'health-only-consumed.json'),'{}');
          if (options.fault === 'join-command') fs.writeFileSync(cfg.commandFile,'changed');
          if (options.fault === 'join-argv') process.argv[1]+='.changed';
          if (options.fault === 'join-cwd') process.chdir(path.join(base,'original'));
          if (options.fault === 'join-sibling') fs.writeFileSync(path.join(runDir,'host/host-dispatch.mjs'),'changed');
          if (options.fault === 'join-expiry') expire(cfg);
        }
        return { errors: options.fault === 'errors' ? [{}] : [] };
      }
    },
    SessionManager: { inMemory: cwd => { counts.memory++; order.push('mirror'); assert.equal(cwd,cfg.cwd); return memoryApi(cwd); } },
    createAgentSession: async opts => {
      counts.session++; order.push('session'); factoryEntered.resolve();
      assert.ok(aSettled && bSettled); assert.equal(opts.modelRuntime,runtime); assert.equal(opts.model,model);
      assert.equal(opts.settingsManager,settings); assert.equal(opts.resourceLoader,loader);
      assert.equal(opts.thinkingLevel,'high'); assert.equal(opts.cwd,cfg.cwd); assert.equal(opts.agentDir,loaderOptions.agentDir);
      assert.deepEqual(opts.tools,['orchestrate','read','grep','find','ls']); assert.ok(Object.isFrozen(opts.sessionManager));
      if (cfg.healthOnlyBinding) { const fresh = binding.preparedSession(source); assert.ok(fresh); assert.notEqual(fresh,registration); binding.checkBound(bound); }
      if (options.fault === 'factory-reject') { await factoryRelease.promise; fail(); }
      return {session};
    },
  };
  if (options.fault === 'system-file') fs.writeFileSync(cfg.systemFile, 'finite');
  const task = runStockHost(configPath, { validate: p => {
      assert.equal(p,configPath);
      if (options.fault === 'system-file') cfg.systemFile=path.join(runDir,'absent-system.md');
      return {cfgPath:p,cfg};
    }, admit: async () => { counts.admit++; order.push('admit');
      if (options.fault === 'admission1' && counts.admit===1 || options.fault === 'admission2' && counts.admit===2) fail();
    }, loadSdk: async entry => { assert.equal(entry,cfg.sdkEntry); if(options.fault==='sdk-reject') fail(); if(options.fault==='selection-import')refuseSelection=true; return sdk; },
  }).then(() => { hostReturned = true; });
  const releaseAll = () => { for(const g of [a,b,factoryRelease,bindRelease]) g.resolve(); };
  const wait = gate => Promise.race([gate.promise, task.then(() => { throw Error('FINITE_HOST_CLOSED_BEFORE_GATE'); })]);
  return {cfg,base,runDir,output,task,a,b,aEntered,bEntered,aChecked,bChecked,aFinished,bFinished,factoryEntered,factoryRelease,bindEntered,bindRelease,counts,order,releaseAll,wait,
    facts: () => ({aSettled,bSettled,hostReturned,denied}),
    failure: () => JSON.parse(fs.readFileSync(path.join(output,'failed.json'),'utf8')),
    after: () => {
      assert.equal(process.stdout.write,savedStdout); assert.equal(process.stderr.write,savedStderr);
      assert.ok(hostReturned); assert.equal(fs.existsSync(path.join(output,'host-diagnostic-only.jsonl')),counts.memory>0);
      // Never read the diagnostic mirror/context/transcript. Output restore,
      // disposal and finally return are checked, not an OS descriptor census.
      if (denied) assert.ok(!fs.existsSync(path.join(output,'started.json')));
      assert.ok(!fs.existsSync(path.join(runDir,'health-only-consumed.json')) || options.fault==='join-consumed');
      if (counts.b) assert.ok(bSettled); if (counts.a) assert.ok(aSettled);
      refuseSelection = false;
    } };
}
async function causal(mode, completionOrder) {
  const f = await fixture('causal-'+mode+'-'+completionOrder,{mode});
  let overlap;
  try {
    await f.wait(f.aEntered);
    overlap = f.counts.b === 1;
    assert.equal(f.counts.memory,0); assert.equal(f.counts.session,0);
    assert.notEqual(process.stdout.write,savedStdout);
    assert.equal(overlap,mode==='health');
    if (overlap) {
      if (completionOrder==='A') { f.a.resolve(); await f.wait(f.aChecked); }
      else { f.b.resolve(); await f.wait(f.bChecked); }
      assert.equal(f.counts.session,0); assert.equal(f.counts.memory,0);
    }
  } finally { f.releaseAll(); await f.task; f.after(); }
  assert.equal(f.counts.session,1); assert.equal(f.counts.lookup,1); assert.equal(f.counts.prompt,1); assert.equal(f.counts.dispose,1); assert.equal(f.counts.bind,1); assert.equal(f.counts.subscribe,1);
  assert.equal(fs.existsSync(path.join(f.output,'completion.json')),true);
  assert.ok(f.order.indexOf('A')<f.order.indexOf('B')); assert.ok(f.order.indexOf('errors')<f.order.indexOf('mirror'));
  results.push({case:mode+'-'+completionOrder,outcome:'GREEN',overlap});
}
try {
  if (process.argv[2]==='baseline') {
    // Run both separate completion-order enclosures; each expected assertion
    // fails before release, and finally drains the entire unchanged host.
    for (const completionOrder of ['A','B']) {
      const f=await fixture('baseline-'+completionOrder); let red=false;
      try { await f.wait(f.aEntered); assert.equal(f.counts.b,1,'CAUSAL_RED_SERIAL_BASELINE'); }
      catch { red=true; }
      finally { f.releaseAll(); await f.task; f.after(); }
      assert.ok(red); assert.equal(f.counts.session,1); assert.equal(f.counts.dispose,1);
      results.push({case:'baseline-'+completionOrder,outcome:'RED-expected-serial',drained:true});
    }
  } else {
    for (const mode of ['health','ordinary','continuation']) for (const order of ['A','B']) await causal(mode,order);
    const faults = ['admission1','admission2','sdk-reject','selection-import','a-sync','a-reject','wrong-model','settings','system-file','constructor','reload-sync','reload-reject','errors','postreload-admit','join-admit','simultaneous','selection-a','selection-b','selection-b-entry','registration-expiry','join-member','join-consumed','join-command','join-argv','join-cwd','join-sibling','join-expiry','malformed-hint','missing-hint','mismatch-hint','factory-reject','bind-reject'];
    for (const fault of faults) {
      const f = await fixture(fault,{fault,noHint:fault==='missing-hint',mismatchHint:fault==='mismatch-hint',malformedHint:fault==='malformed-hint'});
      try {
        if (['a-sync','a-reject','wrong-model','simultaneous','selection-a'].includes(fault)) {
          await f.wait(f.bEntered); assert.equal(f.counts.session,0); assert.equal(f.facts().hostReturned,false);
          f.a.resolve(); await f.wait(f.aFinished);
          assert.equal(fs.existsSync(path.join(f.output,'failed.json')),false);
          assert.notEqual(process.stdout.write,savedStdout);
        } else if (['settings','system-file','constructor','reload-sync','reload-reject','errors','postreload-admit','selection-b'].includes(fault)) {
          await f.wait(f.aEntered); f.b.resolve();
          if (fault !== 'system-file') await f.wait(f.bFinished);
          assert.equal(f.facts().hostReturned,false);
          assert.equal(fs.existsSync(path.join(f.output,'failed.json')),false);
          assert.notEqual(process.stdout.write,savedStdout);
        } else if (fault==='factory-reject') { f.a.resolve();f.b.resolve();await f.wait(f.factoryEntered);assert.equal(f.counts.dispose,0); }
        else if (fault==='bind-reject') { f.a.resolve();f.b.resolve();await f.wait(f.bindEntered);assert.equal(f.counts.dispose,0); }
        assert.equal(fs.existsSync(path.join(f.output,'started.json')),false);
      } finally { f.releaseAll(); await f.task; f.after(); }
      const failed=f.failure();
      const stage = /^(?:admission|join-admit)/.test(fault)?'shared-admission':fault==='sdk-reject'||fault==='selection-import'?'sdk-import': /^(?:a-sync|a-reject|wrong-model|settings|system-file|constructor|selection-a|selection-b-entry|simultaneous)$/.test(fault)?'model-runtime':fault==='factory-reject'?'session-create':fault==='bind-reject'?'extensions-bind':'resource-reload';
      assert.equal(failed.stage,stage,fault);
      assert.equal(f.counts.prompt,0); assert.equal(f.counts.session,['factory-reject','bind-reject'].includes(fault)?1:0);
      assert.equal(f.counts.dispose,fault==='bind-reject'?1:0);
      assert.equal(f.counts.memory,['factory-reject','bind-reject'].includes(fault)?1:0);
      if (['admission1','admission2','sdk-reject','selection-import'].includes(fault)) { assert.equal(f.counts.a,0); assert.equal(f.counts.b,0); }
      if (fault==='selection-b-entry') assert.equal(f.counts.b,0,'B fresh selection precedes settings/reload effects');
      results.push({case:fault,outcome:'GREEN-refusal',stage:failed.stage,drained:true});
    }
    const reverse = await fixture('simultaneous-B-first',{fault:'simultaneous'});
    try {
      await reverse.wait(reverse.bEntered); reverse.b.resolve(); await reverse.wait(reverse.bFinished);
      assert.equal(reverse.facts().hostReturned,false);
      assert.equal(fs.existsSync(path.join(reverse.output,'failed.json')),false);
      assert.notEqual(process.stdout.write,savedStdout);
    } finally { reverse.releaseAll(); await reverse.task; reverse.after(); }
    assert.equal(reverse.failure().stage,'model-runtime');
    assert.equal(reverse.counts.memory,0); assert.equal(reverse.counts.session,0); assert.equal(reverse.counts.prompt,0);
    results.push({case:'simultaneous-B-first',outcome:'GREEN-refusal',stage:'model-runtime',drained:true});
  }
} catch { results.push({case:'test-assertion',outcome:'FAIL'}); process.exitCode=1; }
finally {
  selector.selection=originalSelection;
  process.argv=savedArgv;process.chdir(savedCwd);
  for(const k of Object.keys(process.env)) if(!(k in savedEnv))delete process.env[k]; Object.assign(process.env,savedEnv);
  try { fs.writeFileSync(resultFd,JSON.stringify({mode:process.argv[2],results,actualhealth:false,realSdk:false,seams:['finite validate/config','finite SDK operations','finite admission-consumer selection'],limits:['no real SDK/Jiti in causal fixture','no synthetic-clock late-session/bind expiry test','whole-tree closure parent-only']},null,2)); }
  finally { fs.closeSync(resultFd); }
}
console.log(JSON.stringify({result:path.join(root,'result.json'),cases:results.length,failed:results.some(r=>r.outcome==='FAIL')}));
