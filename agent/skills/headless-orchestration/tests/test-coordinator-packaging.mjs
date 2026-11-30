// Actual freezePublic dependency packaging and SDK-bound ordinary child/L2 guard.
// Model-free: no provider/service calls; admission is explicitly denied/stubbed
// only at the shared service seam, never at the resolver/launcher/SDK boundary.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
// Sequencing adds nesting only. Keep exact options/admission/error checks.
const unindent = text => text.replaceAll('\r\n','\n').replace(/^[ \t]+/gm,'');
// One real physical qualification, using ONLY the normal preparation handoff.
// Neither branch launches a host or accepts a successful command/session.
function qualificationPhysical(input) {
  const p = path.resolve(input);
  for (let a = p;; a = path.dirname(a)) {
    const s = fs.lstatSync(a);
    assert.ok(!s.isSymbolicLink() && (!s.isFile() || s.nlink === 1));
    if (path.dirname(a) === a) break;
  }
  assert.equal(fs.realpathSync.native(p), p);
  return p;
}
async function normalRealBinding() {
  const source = qualificationPhysical(process.argv[3]);
  const requestFile = qualificationPhysical(process.argv[4]);
  const root = qualificationPhysical(process.argv[5]);
  const request = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
  const preparationRoot = qualificationPhysical(path.dirname(requestFile));
  const initialEnvironment = JSON.parse(fs.readFileSync(path.join(root, 'preparer-environment.json'), 'utf8'));
  assert.equal(request.runDir, preparationRoot);
  assert.equal(request.sourceRoot, source);
  assert.equal(request.rehearsal, 'health-only');
  assert.equal(process.env.PI_OWNER917_HEALTH_ORIGIN, undefined);
  assert.equal(process.env.PI_OWNER917_HEALTH_BINDING, undefined);
  for (const [key, value] of Object.entries(initialEnvironment)) assert.equal(process.env[key], value);
  const reserved = ['normal-real-binding.json','qualification.stdout','qualification.stderr','qualification.completion.json','physical-binding.json']
    .map(name => fs.openSync(path.join(root, name), 'wx', 0o600));
  const result = { boundary: 'normal preparation / no-host launchPrepared handoff', seamReached: false,
    childJoined: false, deliberateRefusal: false, actualhealth: false, productionRepair: false };
  try {
    const { prepareCoordinator } = await import(pathToFileURL(path.join(source, 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
    const { spawn } = await import('node:child_process');
    await prepareCoordinator(requestFile, { launchPrepared: async configPath => {
      result.seamReached = true;
      const cfg = JSON.parse(fs.readFileSync(qualificationPhysical(configPath), 'utf8'));
      const { childEnvironment } = await import(pathToFileURL(path.join(cfg.frozenRoot, 'agent/skills/headless-orchestration/scripts/launch.mjs')).href);
      // Initial process was literal NONAUTH. This adds only unchanged normal
      // generated mappings/authority; no runtime/source/model/clock override.
      const env = childEnvironment(cfg);
      const completion = await new Promise(resolve => {
        let child, spawnError = false;
        try {
          child = spawn(process.execPath, [process.argv[1], '--normal-real-binding-child', configPath, root], {
            windowsHide: true, shell: false, detached: false, cwd: cfg.cwd, env,
            stdio: ['ignore', reserved[1], reserved[2]],
          });
        } catch { resolve({ code: null, signal: null, spawnError: true, naturalCloseJoined: false }); return; }
        child.once('error', () => { spawnError = true; });
        child.once('close', (code, signal) => resolve({ pid: child.pid, code,
          signal: signal == null ? null : 'present', spawnError, naturalCloseJoined: true }));
      });
      fs.writeFileSync(reserved[3], JSON.stringify(completion, null, 2) + '\n');
      result.childJoined = completion.naturalCloseJoined;
      result.childCodeZero = completion.code === 0 && completion.signal === null && !completion.spawnError;
      result.deliberateRefusal = true;
      throw Error('OWNER929_NO_HOST_QUALIFICATION_COMPLETE');
    } });
    const failed = JSON.parse(fs.readFileSync(path.join(preparationRoot, 'failed.json'), 'utf8'));
    result.preparerFailure = { stage: failed.stage, code: failed.code, systemCode: failed.systemCode };
    result.noLaunchSuccess = !fs.existsSync(path.join(preparationRoot, 'launch-admission-completed.json')) &&
      !fs.existsSync(path.join(preparationRoot, 'run/dispatch.json')) && !fs.existsSync(path.join(preparationRoot, 'run/host-launch.json'));
    result.preparerSettled = JSON.parse(fs.readFileSync(path.join(preparationRoot, 'preparer-completed.json'), 'utf8')).preparationSettled === true;
    result.outcome = result.seamReached && result.childJoined && result.childCodeZero && result.deliberateRefusal &&
      failed.stage === 'host-launch' && failed.code === 'HOST_START_FAILED' && result.noLaunchSuccess && result.preparerSettled
      ? 'real-binding-qualified-no-host-refusal' : 'retained-refusal-or-setup-failure';
    if (result.outcome !== 'real-binding-qualified-no-host-refusal') process.exitCode = 1;
  } catch { result.outcome = 'test-setup-failure'; process.exitCode = 1; }
  finally {
    try { fs.writeFileSync(reserved[0], JSON.stringify(result, null, 2) + '\n'); }
    finally { for (const fd of reserved) fs.closeSync(fd); }
  }
}
async function normalRealBindingChild() {
  let outputFd, stage = 'child-setup', originalBound;
  const predicates = { sdkColdImport: false, directRealBinding: false, exactNormalMembership: false,
    fourStockCopies: false, originalBoundAfterStock: false, loaderSoleFixedRefusal: false,
    noRegistrations: false, realInputsUnchanged: false, noClaimOrHost: false, postLoaderWithinBound: false,
    deliberateNonHostArgv: false };
  const result = { qualification: 'real-physical-binding-and-own-SDK', outcome: 'test-setup-failure',
    predicates, actualhealth: false, hostAccepted: false, productionRepair: false,
    loaderRefusalCause: 'not-discriminated: fixed refusal may be argv identity or an earlier binding/bound check' };
  try {
    const configPath = qualificationPhysical(process.argv[3]), root = qualificationPhysical(process.argv[4]);
    const output = qualificationPhysical(path.join(root, 'physical-binding.json'));
    assert.equal(fs.statSync(output).size, 0); // reserved by the sole owning parent before preparation
    outputFd = fs.openSync(output, 'r+');
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const b0 = JSON.parse(fs.readFileSync(qualificationPhysical(cfg.healthOnlyBinding), 'utf8'));
    originalBound = b0.bound;
    predicates.deliberateNonHostArgv = process.argv.length !== 3 || process.argv[1] !== path.join(cfg.runDir, 'host/orchestrate-host.mjs') || process.argv[2] !== configPath;
    const cwd = process.cwd(), argv = process.argv, argvBytes = JSON.stringify(argv), now = Date.now;
    const fsInputs = Object.fromEntries(['lstatSync','readFileSync','existsSync','openSync','realpathSync'].map(n => [n, fs[n]]));
    const realpath = fs.realpathSync.native;
    const require = createRequire(import.meta.url);
    const { syncBuiltinESMExports } = await import('node:module');
    const deny = () => { throw Error('NO_HOST_QUALIFICATION_EFFECT_DENIED'); };
    globalThis.fetch = deny;
    const cp = require('node:child_process');
    for (const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) cp[name] = deny;
    for (const name of ['node:net','node:tls','node:http','node:https']) {
      const api = require(name);
      for (const n of ['connect','createConnection','request','get']) if (n in api) api[n] = deny;
    }
    syncBuiltinESMExports();
    // SDK is cold in THIS child, using the NEW frozen package, not the warm
    // preparer's metadata import. No binding/factory/jiti preload precedes it.
    stage = 'own-sdk-cold-import';
    const sdk = await import(pathToFileURL(qualificationPhysical(cfg.sdkEntry)).href);
    predicates.sdkColdImport = true;
    const binding = require(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/health-only-binding.cjs'));
    stage = 'direct-real-validateBinding';
    const validated = binding.validateBinding(cfg.healthOnlyBinding);
    predicates.directRealBinding = true; // complete unmodified member loop AND final checkBound returned
    result.publicMembers = validated.files.length;
    result.bound = { started: originalBound.started, deadline: originalBound.deadline };
    const prepared = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.runDir), 'prepared.json'), 'utf8'));
    predicates.exactNormalMembership = JSON.stringify(validated.files) === JSON.stringify(prepared.freeze.files.filter(f => !/(?:^|\/)native\//.test(f.relative))) &&
      JSON.stringify(validated.bound) === JSON.stringify(originalBound) && originalBound.deadline === originalBound.started + 300000;
    stage = 'stock-four-copies';
    const { validateStockHostScripts } = await import(pathToFileURL(path.join(cfg.frozenRoot, 'agent/skills/headless-orchestration/scripts/launch.mjs')).href);
    binding.checkBound(originalBound);
    predicates.fourStockCopies = validateStockHostScripts(cfg).stockHostScripts === true;
    binding.checkBound(originalBound);
    predicates.originalBoundAfterStock = true;
    stage = 'own-sdk-direct-index-factory';
    const packageFile = path.join(cfg.frozenRoot, 'pi-orchestrator-extension/package.json');
    const declared = JSON.parse(fs.readFileSync(packageFile, 'utf8')).pi.extensions;
    assert.deepEqual(declared, ['./src/index.ts']);
    assert.equal(cfg.extension, path.resolve(path.dirname(packageFile), declared[0]));
    const loader = new sdk.DefaultResourceLoader({ cwd, agentDir: path.join(cfg.runDir, 'runtime/agent'),
      settingsManager: sdk.SettingsManager.inMemory({}), noExtensions: true, noSkills: true,
      noPromptTemplates: true, noThemes: true, noContextFiles: true,
      additionalExtensionPaths: [cfg.extension], systemPrompt: 'No-host physical binding qualification; never dispatch.' });
    await loader.reload();
    const loaded = loader.getExtensions();
    // Inspect only internally; publish no exception/message/path/payload.
    predicates.loaderSoleFixedRefusal = loaded.errors.length === 1 && loaded.errors[0].path === cfg.extension &&
      loaded.errors[0].error === 'Failed to load extension: HEALTH_ONLY_PREPARATION_BINDING_REFUSED';
    predicates.noRegistrations = loaded.extensions.length === 0 && loaded.runtime.pendingProviderRegistrations.length === 0 &&
      loaded.runtime.pendingNativeProviderRegistrations.length === 0;
    try { binding.checkBound(originalBound); predicates.postLoaderWithinBound = true; } catch { /* not retroactive causal evidence */ }
    predicates.realInputsUnchanged = Object.entries(fsInputs).every(([n,f]) => fs[n] === f) && fs.realpathSync.native === realpath &&
      Date.now === now && process.cwd() === cwd && process.argv === argv && JSON.stringify(argv) === argvBytes;
    predicates.noClaimOrHost = !fs.existsSync(path.join(cfg.runDir, 'health-only-consumed.json')) &&
      fs.readdirSync(path.join(cfg.runDir, 'runtime/runs')).length === 0 && !fs.existsSync(path.join(cfg.runDir, 'started.json'));
    result.outcome = Object.values(predicates).every(Boolean) ? 'real-binding-qualified-fixed-sdk-refusal' : 'retained-refusal-or-setup-failure';
    if (result.outcome !== 'real-binding-qualified-fixed-sdk-refusal') process.exitCode = 1;
  } catch (error) {
    result.outcome = stage === 'direct-real-validateBinding' ? 'real-binding-refused-unclassified' : 'retained-refusal-or-setup-failure';
    result.fixedBindingRefusal = error?.message === 'HEALTH_ONLY_PREPARATION_BINDING_REFUSED';
    result.systemCode = ['ENOENT','EACCES','EPERM','EIO'].includes(error?.code) ? error.code : null;
    // A late clock check cannot identify the causal failure of an earlier call.
    result.clockAtCatchWithinOriginalBound = !!originalBound && Date.now() >= originalBound.started && Date.now() < originalBound.deadline;
    process.exitCode = 1;
  } finally {
    result.lastStage = stage;
    try { if (outputFd !== undefined) fs.writeFileSync(outputFd, JSON.stringify(result, null, 2) + '\n'); }
    finally { if (outputFd !== undefined) fs.closeSync(outputFd); }
  }
}
// SOURCE14 cutoff: ONE stock ModelRuntime initialization, not a host/health run.
// Shared SDK publication/ACL/readiness/credential-availability mediation stays
// unchanged. This is NOT an OS-wide no-network or no-auth-lookup assertion.
async function stockModelRuntimeCreation() {
  let outputFd;
  const predicates = { sourceContracts: false, declaredSdk: false, freshOwnInputs: false,
    exactStockOptions: false, sdkImported: false, createReturned: false,
    exactAstra: false, publicHighMetadata: false, realBoundaryInputs: false };
  const result = { qualification: 'stock-ModelRuntime-create-only', outcome: 'setup-refused',
    predicates, createCalls: 0, modelLookups: 0, actualhealth: false, productionRepair: false,
    sharedMediation: 'unchanged-SDK-normal-consumer', retainedRuntimeIssues: 'not-inspected' };
  let stage = 'setup';
  try {
    const source = qualificationPhysical(process.argv[3]);
    const sdkEntry = qualificationPhysical(process.argv[4]);
    const checks = qualificationPhysical(process.argv[5]);
    const producer = qualificationPhysical(process.argv[6]);
    // Caller owns the fresh allocations; validate their physical layout, not a prior mission identity.
    assert.ok(path.isAbsolute(process.argv[5]) && path.isAbsolute(process.argv[6]));
    const inside = (a, b) => { const r = path.relative(a, b); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
    const roots = [source, path.resolve(path.dirname(sdkEntry), '..'), checks, producer];
    for (let i = 0; i < roots.length; i++) {
      assert.ok(fs.lstatSync(qualificationPhysical(roots[i])).isDirectory());
      for (let j = 0; j < i; j++) assert.ok(!inside(roots[i], roots[j]) && !inside(roots[j], roots[i]));
    }
    assert.equal(path.dirname(producer), path.join(process.env.LOCALAPPDATA, 'Temp'));
    assert.match(path.basename(producer), /^pi-headless-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    for (const relative of ['home', 'home/AppData/Roaming', 'cache', 'tmp']) {
      assert.ok(fs.lstatSync(qualificationPhysical(path.join(producer, relative))).isDirectory());
    }
    assert.equal(fs.existsSync(path.join(producer, 'run')), false);
    assert.equal(sdkEntry, path.resolve('C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/index.js'));
    // Caller reserves this sole fixed-predicate publication before child creation.
    const output = qualificationPhysical(path.join(checks, 'stock-model-runtime.json'));
    assert.equal(fs.statSync(output).size, 0);
    outputFd = fs.openSync(output, 'r+');
    const agentDir = path.join(producer, 'run/runtime/agent');
    assert.equal(process.env.PI_CODING_AGENT_DIR, agentDir);
    assert.equal(process.env.PI_OFFLINE, '1');
    assert.equal(process.env.HOME, path.join(producer, 'home'));
    assert.equal(process.env.USERPROFILE, path.join(producer, 'home'));
    assert.equal(process.env.APPDATA, path.join(producer, 'home/AppData/Roaming'));
    assert.equal(process.env.LOCALAPPDATA, 'C:\\Users\\you\\AppData\\Local');
    assert.equal(process.env.PSModuleAnalysisCachePath, path.join(producer, 'cache/ModuleAnalysisCache'));
    for (const key of ['NODE_OPTIONS','NODE_PATH','PI_OWNER917_HEALTH_BINDING','PI_OWNER917_HEALTH_ORIGIN','PI_SHARED_LOGIN_DIR']) assert.equal(process.env[key], undefined);
    const scripts = path.join(source, 'agent/skills/headless-orchestration/scripts');
    const host = fs.readFileSync(qualificationPhysical(path.join(scripts, 'orchestrate-host.mjs')), 'utf8');
    const preparation = fs.readFileSync(qualificationPhysical(path.join(scripts, 'prepare-coordinator.mjs')), 'utf8');
    const freshness = fs.readFileSync(qualificationPhysical(path.join(source, 'agent/extensions/lib/runtime-freshness.cjs')), 'utf8');
    assert.ok(unindent(host).includes(unindent("const modelRuntime = await ModelRuntime.create({\n    allowModelNetwork: false, authPath: path.join(agentDir, 'auth.json'),\n    modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'models-store.json'),\n  });".replaceAll('\n', host.includes('\r\n') ? '\r\n' : '\n'))));
    const begin = freshness.indexOf('function coordinatorPreparationInputs(root) {');
    const end = freshness.indexOf('\nfunction coordinatorCache(', begin);
    assert.ok(begin >= 0 && end > begin);
    const preparationContract = freshness.slice(begin, end);
    assert.ok(preparationContract.includes("modelsStorePath: path.join(agentDir, 'public-models-store.json'), allowModelNetwork: false, refreshOnCreate: false"));
    assert.ok(preparation.includes('const metadataRuntime = await sdk.ModelRuntime.create(modelInputs);'));
    assert.ok(preparation.includes("write('runtime/agent/models.json', { providers: { 'openai-codex': { models: publicModels } } });"));
    const publicDefinition = "const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}));";
    assert.ok(fs.readFileSync(qualificationPhysical(path.join(scripts, '../tests/repair05-startup.test.mjs')), 'utf8').includes(publicDefinition));
    predicates.sourceContracts = true;
    const pkgRoot = path.resolve(path.dirname(sdkEntry), '..');
    const pkg = JSON.parse(fs.readFileSync(qualificationPhysical(path.join(pkgRoot, 'package.json')), 'utf8'));
    assert.equal(pkg.name, '@earendil-works/pi-coding-agent');
    assert.equal(pkg.version, '0.87.1');
    assert.equal(path.resolve(pkgRoot, pkg.exports['.'].import), sdkEntry);
    assert.equal(path.resolve(pkgRoot, pkg.main), sdkEntry);
    predicates.declaredSdk = true;
    // Public declarations authored from current existing test CODE; never read
    // any prior models/config/store/auth input or manually inspect selection.
    const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}));
    for (const relative of ['run','run/runtime','run/runtime/agent','run/runtime/runs']) {
      const dir = path.join(producer, relative);
      qualificationPhysical(path.dirname(dir)); fs.mkdirSync(dir); qualificationPhysical(dir);
    }
    const options = {
      allowModelNetwork: false, authPath: path.join(agentDir, 'auth.json'),
      modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'models-store.json'),
    };
    assert.equal(fs.existsSync(options.authPath), false);
    assert.equal(fs.existsSync(options.modelsStorePath), false);
    assert.equal(fs.existsSync(path.join(agentDir, 'public-models-store.json')), false);
    const fd = fs.openSync(options.modelsPath, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({providers:{'openai-codex':{models}}}, null, 2)); }
    finally { fs.closeSync(fd); }
    qualificationPhysical(options.modelsPath);
    predicates.freshOwnInputs = true;
    assert.deepEqual(Object.keys(options), ['allowModelNetwork','authPath','modelsPath','modelsStorePath']);
    predicates.exactStockOptions = true;
    const fsInputs = Object.fromEntries(['lstatSync','readFileSync','existsSync','openSync','realpathSync'].map(n => [n, fs[n]]));
    const realpath = fs.realpathSync.native, now = Date.now, cwd = process.cwd();
    const argv = process.argv, argvBytes = JSON.stringify(argv);
    // Same withheld-output convention as stock host; no raw SDK stream/errors.
    // NO child/fetch/FS/clock/selector/registry substitution or blanket denial.
    const stdout = process.stdout.write, stderr = process.stderr.write;
    process.stdout.write = (_chunk, encoding, callback) => { stdout.call(process.stdout, '[headless stdout withheld]\n'); (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
    process.stderr.write = (_chunk, encoding, callback) => { stderr.call(process.stderr, '[headless stderr withheld]\n'); (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
    stage = 'sdk-import';
    const sdk = await import(pathToFileURL(sdkEntry).href);
    predicates.sdkImported = true;
    stage = 'model-runtime-create';
    result.createCalls++;
    const modelRuntime = await sdk.ModelRuntime.create(options);
    predicates.createReturned = true;
    stage = 'exact-astra-metadata';
    result.modelLookups++;
    const model = modelRuntime.getModel('openai-codex', 'gpt-6-astra');
    predicates.exactAstra = model?.provider === 'openai-codex' && model?.id === 'gpt-6-astra';
    const endpoint = model && new URL(model.baseUrl);
    predicates.publicHighMetadata = predicates.exactAstra && model.api === 'openai-codex-responses' && model.reasoning === true &&
      (model.thinkingLevelMap?.high === undefined || model.thinkingLevelMap.high === 'high') &&
      Array.isArray(model.input) && model.input.length > 0 && model.input.every(v => ['text','image'].includes(v)) &&
      Number.isFinite(model.contextWindow) && model.contextWindow > 0 && Number.isFinite(model.maxTokens) && model.maxTokens > 0 &&
      model.apiKey === undefined && (!model.headers || Object.keys(model.headers).length === 0) &&
      endpoint.protocol === 'https:' && endpoint.hostname === 'chatgpt.com' && !endpoint.port &&
      ['/backend-api','/backend-api/'].includes(endpoint.pathname) && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash;
    predicates.realBoundaryInputs = Object.entries(fsInputs).every(([n,f]) => fs[n] === f) && fs.realpathSync.native === realpath &&
      Date.now === now && process.cwd() === cwd && process.argv === argv && JSON.stringify(argv) === argvBytes;
    // Only fixed metadata predicates are published. No catalog, credentials,
    // availability list, error list, store contents, session or request follows.
    result.outcome = Object.values(predicates).every(Boolean) ? 'narrow-initialization-qualified' : 'metadata-or-input-predicate-refused';
    if (result.outcome !== 'narrow-initialization-qualified') process.exitCode = 1;
  } catch {
    result.outcome = stage === 'model-runtime-create' ? 'initialization-threw-unclassified' : 'setup-or-metadata-refused';
    process.exitCode = 1;
  } finally {
    result.lastStage = stage;
    try { if (outputFd !== undefined) fs.writeFileSync(outputFd, JSON.stringify(result, null, 2) + '\n'); }
    finally { if (outputFd !== undefined) fs.closeSync(outputFd); }
  }
}
// ONE integrated stock-host pre-session boundary; no launched host or session.
// Only validate/config, installed (not frozen) SDK/CLI, and synthetic argv are
// finite seams. Real ordinary non-native files and four stock inputs are checked
// afresh. No native/physical-freeze/bridge/elapsed-production claim is made.
async function integratedStockHostBoundary() {
  let outputFd, invoked = false, sdk, loader, loaderOptions;
  const predicates = { currentMembership: false, stockCallSites: false, declaredSdk: false,
    realChildEnvironment: false, loaderConstructed: false, reloadReturned: false,
    hostGetExtensions: false, errorsEmpty: false, directAndInline: false,
    preparedSurface: false, noPendingProviders: false, sessionSentinel: false,
    sameStockObjects: false, exactAstraHigh: false, memoryOnly: false,
    normalSessionRefusal: false, noLaterEffects: false, originalBound: false,
    unchangedBoundaryInputs: false, stockFinallyClosed: false };
  const counts = { hostInvocations: 0, sdkLoads: 0, loaderConstructions: 0,
    reloadCalls: 0, reloadRejections: 0, postReloadGetExtensions: 0, terminalSessionCalls: 0 };
  const result = { qualification: 'integrated-stock-host-pre-session', outcome: 'inconclusive',
    predicates, counts, actualhealth: false, productionRepair: false,
    observationScope: 'call-site predicates, not proof of SDK internals',
    seams: ['finite validate/config', 'installed SDK/CLI, not frozen', 'synthetic host argv',
      'fresh fixture binding/non-native membership/stock siblings', 'terminal session sentinel'],
    physicalFreeze: false, creationObserver: false, elapsedProduction: false };
  const sentinel = Error('INTEGRATED_PRE_SESSION_CREATE_REFUSAL');
  const savedArgv = process.argv, savedNow = Date.now;
  const savedStdout = process.stdout.write, savedStderr = process.stderr.write;
  let savedFs, savedRealpath;
  const boundaryInputComponents = result.boundaryInputComponents = {
    lstatSync: false, readFileSync: false, existsSync: false, openSync: false,
    closeSync: false, writeFileSync: false, realpathNative: false, clock: false, cwd: false };
  let run, cfg, binding, bound;
  try {
    const source = qualificationPhysical(process.argv[3]);
    const sdkEntry = qualificationPhysical(process.argv[4]);
    const checks = qualificationPhysical(process.argv[5]);
    const producer = qualificationPhysical(process.argv[6]);
    const inside = (a,b) => { const r=path.relative(a,b);return !r || r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r); };
    const pkgRoot = qualificationPhysical(path.resolve(path.dirname(sdkEntry),'..'));
    const roots = [source,pkgRoot,checks,producer];
    for (let i=0;i<roots.length;i++) for (let j=0;j<i;j++) assert.ok(!inside(roots[i],roots[j])&&!inside(roots[j],roots[i]));
    assert.equal(path.dirname(producer),path.join(process.env.LOCALAPPDATA,'Temp'));
    assert.match(path.basename(producer),/^pi-headless-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    for (const relative of ['home','home/AppData/Roaming','cache','tmp']) qualificationPhysical(path.join(producer,relative));
    const cwd = qualificationPhysical(path.join(checks,'workspace'));
    assert.equal(process.cwd(),cwd);
    assert.ok(fs.lstatSync(qualificationPhysical(path.join(cwd,'.git'))).isDirectory());
    const original = qualificationPhysical(path.join(checks,'original'));
    assert.deepEqual(fs.readdirSync(original),[]);
    assert.deepEqual(fs.readdirSync(cwd),['.git']);
    assert.equal(process.env.HOME,path.join(producer,'home'));
    assert.equal(process.env.USERPROFILE,path.join(producer,'home'));
    assert.equal(process.env.APPDATA,path.join(producer,'home/AppData/Roaming'));
    assert.equal(process.env.LOCALAPPDATA,'C:\\Users\\you\\AppData\\Local');
    assert.equal(process.env.PSModuleAnalysisCachePath,path.join(producer,'cache/ModuleAnalysisCache'));
    for (const key of ['NODE_OPTIONS','NODE_PATH','PI_SESSION_ID','PI_SESSION_FILE','PI_SHARED_LOGIN_DIR','PI_OWNER917_HEALTH_BINDING','PI_OWNER917_HEALTH_ORIGIN']) assert.equal(process.env[key],undefined);
    assert.equal(process.env.PI_OFFLINE,'1');
    assert.equal(process.env.JITI_FS_CACHE,'0');
    const output=qualificationPhysical(path.join(checks,'integrated-stock-host.json'));
    assert.equal(fs.statSync(output).size,0);
    outputFd=fs.openSync(output,'r+'); // sole caller-reserved fixed publication
    const capture=qualificationPhysical(process.env.OWNER929_PUBLIC_LITERALS);
    assert.ok(inside(checks,capture));
    const captured=JSON.parse(fs.readFileSync(capture,'utf8'));
    assert.match(captured.head,/^[a-f0-9]{40}$/);
    const allowed = r => r==='pi-orchestrator-extension/package.json' || r.startsWith('pi-orchestrator-extension/src/')
      || ['runtime-binding.cjs','client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','patches/runtime-policy.json'].some(n=>r==='agent/shared-login/'+n)
      || /^agent\/extensions\/(?:subagent\.ts|lib\/[^/]+\.(?:ts|cjs))$/.test(r)
      || r.startsWith('agent/skills/headless-orchestration/scripts/');
    const selected=captured.headTree.split('\0').filter(Boolean).map(row=>{
      const m=/^(\d+) blob ([a-f0-9]{40})\t(.*)$/.exec(row);
      return m?{mode:m[1],gitBlob:m[2],relative:m[3]}:undefined;
    }).filter(f=>f&&allowed(f.relative)&&!/(?:^|\/)native\//.test(f.relative));
    assert.ok(selected.length>100);
    assert.deepEqual(captured.literals.map(({mode,gitBlob,relative})=>({mode,gitBlob,relative})),selected);
    const {createHash}=await import('node:crypto');
    const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
    const publicBytes=new Map();
    for (const f of captured.literals) {
      assert.ok(allowed(f.relative)&&!f.relative.includes('..')&&!/(?:^|[\\/])(?:native|node_modules)(?:[\\/]|$)/.test(f.relative));
      assert.ok(['100644','100755'].includes(f.mode)&&!publicBytes.has(f.relative));
      const bytes=Buffer.from(f.base64,'base64');
      assert.ok(fs.readFileSync(qualificationPhysical(path.join(source,f.relative))).equals(bytes),'stale ordinary membership');
      publicBytes.set(f.relative,bytes);
    }
    predicates.currentMembership=true; result.publicMembers=publicBytes.size;
    const scripts='agent/skills/headless-orchestration/scripts/';
    const hostText=publicBytes.get(scripts+'orchestrate-host.mjs').toString().replaceAll('\r\n','\n');
    assert.equal((hostText.match(/ModelRuntime\.create\(/g)||[]).length,1);
    assert.ok(unindent(hostText).includes(unindent("const modelRuntime = await ModelRuntime.create({\n    allowModelNetwork: false, authPath: path.join(agentDir, 'auth.json'),\n    modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'models-store.json'),\n  });")));
    assert.equal((hostText.match(/modelRuntime\.getModel\(/g)||[]).length,1);
    assert.ok(hostText.includes('const model = modelRuntime.getModel(cfg.provider, cfg.model);'));
    assert.ok(hostText.includes('cwd: cfg.cwd, agentDir, modelRuntime, model, thinkingLevel: cfg.thinkingLevel ?? \'high\', resourceLoader, settingsManager,'));
    assert.ok(hostText.includes("const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } }, cacheWarming: 'off' });"));
    assert.ok(unindent(hostText).includes(unindent('await resourceLoader.reload();\n  await admitSharedSelection(cfg);\n  if (resourceLoader.getExtensions().errors.length)')));
    assert.equal((hostText.match(/resourceLoader\.getExtensions\(/g)||[]).length,1);
    assert.ok(hostText.includes('privateContext?.close(); if (events !== undefined) fs.closeSync(events);'));
    const contextText=publicBytes.get(scripts+'host-context.cjs').toString();
    assert.ok(contextText.includes('close() { if (!closed) { closed = true; fs.closeSync(fd); } }'));
    predicates.stockCallSites=true;
    const pkg=JSON.parse(fs.readFileSync(qualificationPhysical(path.join(pkgRoot,'package.json')),'utf8'));
    assert.equal(pkg.name,'@earendil-works/pi-coding-agent'); assert.equal(pkg.version,'0.87.1');
    assert.equal(path.resolve(pkgRoot,pkg.exports['.'].import),sdkEntry);
    assert.equal(path.resolve(pkgRoot,pkg.main),sdkEntry);
    const piCli=qualificationPhysical(path.resolve(pkgRoot,pkg.bin.pi));
    assert.ok(inside(pkgRoot,piCli));
    assert.deepEqual(JSON.parse(publicBytes.get('pi-orchestrator-extension/package.json')).pi.extensions,['./src/index.ts']);
    predicates.declaredSdk=true;
    run=path.join(producer,'run'); assert.equal(fs.existsSync(run),false);
    for (const relative of ['run','run/host','run/sessions','run/runtime','run/runtime/agent','run/runtime/runs','run/runtime/next-runs','run/runtime/user-workflows','run/runtime/project-workflows','run/runtime/tmp','run/runtime/cache']) {
      const p=path.join(producer,relative); qualificationPhysical(path.dirname(p));fs.mkdirSync(p);qualificationPhysical(p);
    }
    const write=(p,b)=>{qualificationPhysical(path.dirname(p));const fd=fs.openSync(p,'wx',0o600);try{fs.writeFileSync(fd,b);}finally{fs.closeSync(fd);}qualificationPhysical(p);};
    for (const name of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs']) write(path.join(run,'host',name),publicBytes.get(scripts+name));
    const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}));
    write(path.join(run,'runtime/agent/models.json'),JSON.stringify({providers:{'openai-codex':{models}}}));
    write(path.join(run,'runtime/agent/settings.json'),JSON.stringify({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'}));
    cfg={launchId:randomUUID(),runDir:run,frozenRoot:source,cwd,evidenceRoots:[],level:2,nodeExe:process.execPath,
      healthOnlyBinding:path.join(run,'health-only-binding.json'),commandFile:path.join(run,'command.txt'),
      systemFile:path.join(run,'system.md'),supervisorFile:path.join(run,'supervisor.md'),sdkEntry,piCli,
      extension:path.join(source,'pi-orchestrator-extension/src/index.ts'),runtimeFreshness:{revision:captured.head},
      provider:'openai-codex',model:'gpt-6-astra',verifierModel:'gpt-6.1-sol',thinkingLevel:'high',
      budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true},protected:[],noForceKill:true};
    const command='/orchestrate run --supervision visible-main --adaptive-supervision off --planner-provider openai-codex --planner-model gpt-6-astra:high --executor-provider openai-codex --executor-model gpt-6.1-sol:high --verifier-provider openai-codex --verifier-model gpt-6.1-sol:high --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --paradigm native --no-force-kill -- Integrated pre-session fixture; never dispatch.';
    const configPath=path.join(run,'config.json');
    write(configPath,JSON.stringify(cfg));write(cfg.commandFile,command);
    write(cfg.systemFile,'Integrated pre-session boundary fixture. Never dispatch or request.');
    write(cfg.supervisorFile,'Never supervise in this pre-session fixture.');
    // Names remain absent for unchanged stock exclusive opens. The fresh,
    // physical run directory exclusively owns all host output capabilities.
    for (const n of ['events.jsonl','host-diagnostic-only.jsonl','failed.json','launch-failed.json','started.json','health-only-consumed.json']) assert.equal(fs.existsSync(path.join(run,n)),false);
    const {runStockHost}=await import(pathToFileURL(path.join(source,scripts+'orchestrate-host.mjs')).href);
    const {validateStockHostScripts}=await import(pathToFileURL(path.join(source,scripts+'launch.mjs')).href);
    assert.equal(validateStockHostScripts(cfg).stockHostScripts,true);
    binding=createRequire(import.meta.url)(path.join(source,'pi-orchestrator-extension/src/health-only-binding.cjs'));
    // No standalone runtime/loader initialization, warm-up, or bound reset.
    const started=Date.now();bound={started,deadline:started+300000};
    binding.createBinding(cfg,{sourceRoot:original,cwd,evidenceRoots:[],runDir:producer,launchId:cfg.launchId},bound,
      [...publicBytes].map(([relative,bytes])=>({relative,sha256:sha(bytes)})));
    process.argv=[process.execPath,path.join(run,'host/orchestrate-host.mjs'),configPath];
    process.env.PI_OWNER917_HEALTH_BINDING=cfg.healthOnlyBinding;
    invoked=true;counts.hostInvocations++;
    await runStockHost(configPath,{
      validate: p=>{assert.equal(p,configPath);return {cfgPath:configPath,cfg};},
      loadSdk: async entry=>{
        counts.sdkLoads++;assert.equal(entry,sdkEntry);
        predicates.realChildEnvironment=process.env.PI_CODING_AGENT_DIR===path.join(run,'runtime/agent') &&
          process.env.PI_RUNTIME_SOURCE_ROOT===source && process.env.PI_ORCHESTRATOR_RUNS_ROOT===path.join(run,'runtime/runs') &&
          process.env.HOME===path.join(producer,'home') && process.env.LOCALAPPDATA==='C:\\Users\\you\\AppData\\Local' &&
          process.env.TEMP===path.join(run,'runtime/tmp') && process.env.JITI_FS_CACHE==='0' && process.env.NODE_OPTIONS===undefined;
        sdk=await import(pathToFileURL(entry).href);
        // Allowed cold initialization (including graceful-fs) precedes this
        // identity baseline; transparent loader forwarding starts below.
        savedFs=Object.fromEntries(['lstatSync','readFileSync','existsSync','openSync','closeSync','writeFileSync'].map(n=>[n,fs[n]]));
        savedRealpath=fs.realpathSync.native;
        // Real exports untouched except these two documented seam values. The
        // constructor forwards the SAME options object and returns the actual
        // SDK instance; reload/getExtensions preserve this/args/results/errors.
        function ObservedLoader(...args) {
          counts.loaderConstructions++;loaderOptions=args[0];
          loader=new sdk.DefaultResourceLoader(...args);predicates.loaderConstructed=true;
          const reload=loader.reload,getExtensions=loader.getExtensions;
          loader.reload=async function(...a){counts.reloadCalls++;try{const v=await reload.apply(this,a);predicates.reloadReturned=true;return v;}catch(e){counts.reloadRejections++;throw e;}};
          loader.getExtensions=function(...a){
            const v=getExtensions.apply(this,a);
            if (predicates.reloadReturned) {
              counts.postReloadGetExtensions++;predicates.hostGetExtensions=true;
              // No extra fixture getExtensions read and NO inspection of raw
              // errors/strings/stacks/issues/context/catalogs/service identity.
              try {
              predicates.errorsEmpty=v.errors.length===0;
              const direct=v.extensions[0],inline=v.extensions[1];
              predicates.directAndInline=v.extensions.length===2 && direct?.path===cfg.extension && direct?.resolvedPath===cfg.extension && inline?.path==='<inline:1>' && inline?.resolvedPath==='<inline:1>';
              predicates.preparedSurface=predicates.directAndInline &&
                JSON.stringify([...direct.commands.keys()])==='["orchestrate"]' && JSON.stringify([...direct.tools.keys()])==='["orchestrate"]' &&
                JSON.stringify([...direct.handlers.keys()])==='["input","tool_call","user_bash","session_start"]' && [...direct.handlers.values()].every(h=>h.length===1) &&
                inline.commands.size===0 && inline.tools.size===0 && inline.handlers.size===1 && inline.handlers.get('input')?.length===1;
              predicates.noPendingProviders=v.runtime.pendingProviderRegistrations.length===0&&v.runtime.pendingNativeProviderRegistrations.length===0;
              } catch { /* Observation must not alter the SDK return/error. */ }
            }
            return v;
          };
          return loader;
        }
        return {...sdk,DefaultResourceLoader:ObservedLoader,createAgentSession:async options=>{
          counts.terminalSessionCalls++;predicates.sessionSentinel=true;
          predicates.sameStockObjects=options.resourceLoader===loader && options.settingsManager===loaderOptions.settingsManager &&
            loader.settingsManager===options.settingsManager && options.modelRuntime instanceof sdk.ModelRuntime &&
            options.cwd===cwd && options.agentDir===loaderOptions.agentDir && loaderOptions.cwd===cwd &&
            loaderOptions.additionalExtensionPaths.length===1 && loaderOptions.additionalExtensionPaths[0]===cfg.extension &&
            loaderOptions.extensionFactories.length===1 && typeof loaderOptions.extensionsOverride==='function' &&
            JSON.stringify(options.tools)==='["orchestrate","read","grep","find","ls"]';
          predicates.exactAstraHigh=options.model?.provider==='openai-codex'&&options.model?.id==='gpt-6-astra'&&options.thinkingLevel==='high';
          predicates.memoryOnly=options.sessionManager.isPersisted()===false&&options.sessionManager.getSessionFile()===undefined&&Object.isFrozen(options.sessionManager);
          // DO NOT call a session factory, handler, dispatch or context getter.
          throw sentinel;
        }};
      },
    });
    const failed=JSON.parse(fs.readFileSync(path.join(run,'failed.json'),'utf8'));
    const launchFailed=JSON.parse(fs.readFileSync(path.join(run,'launch-failed.json'),'utf8'));
    predicates.normalSessionRefusal=failed.stage==='session-create'&&failed.code==='HOST_SESSION_CREATE_FAILED'&&failed.systemCode===null&&launchFailed.stage===failed.stage&&launchFailed.code===failed.code;
    predicates.noLaterEffects=!['started.json','command-result.json','latest-orchestrate-result.json','command-returned.json','completion.json','health-only-consumed.json'].some(n=>fs.existsSync(path.join(run,n)))&&fs.readdirSync(path.join(run,'runtime/runs')).length===0;
    binding.checkBound(bound);predicates.originalBound=true;
    for (const [n,f] of Object.entries(savedFs)) boundaryInputComponents[n]=fs[n]===f;
    boundaryInputComponents.realpathNative=fs.realpathSync.native===savedRealpath;
    boundaryInputComponents.clock=Date.now===savedNow;
    boundaryInputComponents.cwd=process.cwd()===cwd;
    predicates.unchangedBoundaryInputs=Object.values(boundaryInputComponents).every(Boolean);
    // Unchanged catch/finally closed stock event/mirror descriptors; no facade
    // write occurred before sentinel. Never open/read/capture mirror contents.
    predicates.stockFinallyClosed=process.stdout.write===savedStdout&&process.stderr.write===savedStderr&&predicates.normalSessionRefusal;
    result.stockRuntimeCreateCallSitesReached=predicates.loaderConstructed&&predicates.stockCallSites?1:0;
    result.stockRuntimeOptions='exact four keys (checked unchanged call site)';
    result.descriptorClosureEvidence='stock finally returned after mirror/event close; own publication closes in finally; carrier natural close';
    result.runtimeIdentity='same stock local by unchanged dataflow; no runtime/registry wrapper';
    result.noSessionDispatchHealthRequest='terminal sentinel before real session factory; no registered callback invoked';
    result.boundary=counts.reloadRejections?'loader-rejected':!predicates.reloadReturned?'before-reload-return':!predicates.hostGetExtensions?'post-reload-admission':!predicates.errorsEmpty?'returned-registration-errors':!predicates.sessionSentinel?'mirror-boundary':'terminal-session-sentinel';
    result.outcome=Object.values(predicates).every(Boolean)&&counts.hostInvocations===1&&counts.sdkLoads===1&&counts.loaderConstructions===1&&counts.reloadCalls===1&&counts.reloadRejections===0&&counts.postReloadGetExtensions===1&&counts.terminalSessionCalls===1
      ?'integrated pre-session boundary qualified under stated seams':'inconclusive retained refusal or predicate failure';
  } catch {
    // Setup/bound failures are inconclusive, never product RED or a retry cue.
    result.outcome='inconclusive setup/bound/boundary refusal';
    result.boundary=counts.reloadRejections?'loader-rejected':!predicates.reloadReturned?'before-reload-return':!predicates.hostGetExtensions?'post-reload-admission':!predicates.errorsEmpty?'returned-registration-errors':!predicates.sessionSentinel?'mirror-boundary':'after-sentinel-check';
  } finally {
    process.argv=savedArgv;
    result.integratedInvocationAttempted=invoked;
    if (result.outcome!=='integrated pre-session boundary qualified under stated seams') process.exitCode=1;
    try {if(outputFd!==undefined)fs.writeFileSync(outputFd,JSON.stringify(result,null,2)+'\n');}
    finally {if(outputFd!==undefined)fs.closeSync(outputFd);}
  }
}
if (process.argv[2] === '--normalprepare-pre-session') {
  await normalPreparationPreSession();
} else
if (process.argv[2] === '--integrated-stock-host') {
  await integratedStockHostBoundary();
} else
if (process.argv[2] === '--stock-model-runtime-create') {
  await stockModelRuntimeCreation();
} else
if (process.argv[2] === '--normal-real-binding') {
  await normalRealBinding();
} else if (process.argv[2] === '--normal-real-binding-child') {
  await normalRealBindingChild();
} else // Selected FIRST-load qualification. Invoke this existing test in a fresh process;
// no ordinary extension, binding, fence or jiti initialization precedes it.
if (process.argv[2] === '--cold-binding-refusal') {
  let outputFd, outcome = 'test-setup-failure';
  const predicates = { ownMissingBindingENOENT: false, soleExternalEntryError: false,
    stockDispatchOnly: false, noProductOrProviderRegistration: false,
    realBoundaryInputs: false, noAuthorityOrSession: false };
  try {
    const physical = input => {
      const p = path.resolve(input);
      for (let a = p;; a = path.dirname(a)) {
        assert.ok(!fs.lstatSync(a).isSymbolicLink(), 'canonical ancestor required');
        if (path.dirname(a) === a) break;
      }
      assert.equal(fs.realpathSync.native(p), p, 'canonical physical path required');
      return p;
    };
    const source = physical(process.argv[3]), sdkEntry = physical(process.argv[4]);
    const root = physical(process.argv[5]); // freshly allocated caller-owned root
    const inside = (a, b) => { const r = path.relative(a, b); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
    assert.ok(!inside(source, root) && !inside(root, source), 'external test root required');
    outputFd = fs.openSync(path.join(root, 'cold-binding-refusal.json'), 'wx', 0o600);
    const cwd = physical(process.cwd()), agentDir = path.join(root, 'agent'), runs = path.join(root, 'runs');
    assert.equal(cwd, path.join(root, 'workspace'), 'caller supplies real fresh cwd');
    for (const dir of [agentDir, runs]) { fs.mkdirSync(dir); physical(dir); }
    assert.equal(process.env.PI_OWNER917_HEALTH_BINDING, undefined);
    assert.equal(process.env.PI_OWNER917_HEALTH_ORIGIN, undefined);
    assert.equal(process.env.JITI_FS_CACHE, '0');
    const sdkPackage = JSON.parse(fs.readFileSync(path.resolve(path.dirname(sdkEntry), '../package.json'), 'utf8'));
    assert.equal(sdkPackage.name, '@earendil-works/pi-coding-agent');
    assert.equal(sdkPackage.version, '0.87.1');
    const missing = path.join(root, 'deliberately-absent-' + randomUUID() + '.json');
    assert.equal(fs.existsSync(missing), false);
    // Intent BEFORE SDK initialization; NEVER create the file or accept authority.
    process.env.PI_OWNER917_HEALTH_BINDING = missing;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    process.env.PI_ORCHESTRATOR_RUNS_ROOT = runs;
    const fsInputs = Object.fromEntries(['lstatSync', 'readFileSync', 'existsSync', 'openSync', 'realpathSync'].map(n => [n, fs[n]]));
    const realpath = fs.realpathSync.native, now = Date.now, realCwd = process.cwd, argv = process.argv, argvBytes = [...process.argv];
    const { syncBuiltinESMExports } = await import('node:module');
    const deny = () => { throw Error('OFFLINE_RELOAD_EFFECT_DENIED'); };
    globalThis.fetch = deny;
    const require = createRequire(import.meta.url), cp = require('node:child_process');
    for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[name] = deny;
    for (const mod of ['node:net', 'node:tls', 'node:http', 'node:https']) {
      const api = require(mod);
      for (const name of ['connect', 'createConnection', 'request', 'get']) if (name in api) api[name] = deny;
    }
    syncBuiltinESMExports();
    outcome = 'discriminating-red';
    const sdk = await import(pathToFileURL(sdkEntry).href);
    const { createHostDispatch } = await import(pathToFileURL(path.join(source, 'agent/skills/headless-orchestration/scripts/host-dispatch.mjs')).href);
    const dispatch = createHostDispatch('/orchestrate run -- Deliberate offline refusal.', { continuing: false, runId: undefined });
    const entry = path.join(source, 'pi-orchestrator-extension/src/index.ts');
    const loader = new sdk.DefaultResourceLoader({ cwd, agentDir, settingsManager: sdk.SettingsManager.inMemory({}),
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      additionalExtensionPaths: [entry], systemPrompt: 'Offline import-to-refusal only.',
      extensionsOverride: dispatch.extensionsOverride, extensionFactories: [dispatch.extension] });
    await loader.reload();
    const loaded = loader.getExtensions();
    // Inspect privately: never pass an SDK error/path to assert or publication.
    predicates.soleExternalEntryError = loaded.errors.length === 1 && loaded.errors[0].path === entry;
    predicates.ownMissingBindingENOENT = predicates.soleExternalEntryError &&
      loaded.errors[0].error === `Failed to load extension: ENOENT: no such file or directory, lstat '${missing}'`;
    const inline = loaded.extensions[0];
    predicates.stockDispatchOnly = loaded.extensions.length === 1 && inline.path === '<inline:1>' &&
      inline.resolvedPath === '<inline:1>' && inline.handlers.size === 1 && inline.handlers.get('input')?.length === 1;
    predicates.noProductOrProviderRegistration = loaded.extensions.every(e => e.commands.size === 0 && e.tools.size === 0) &&
      loaded.runtime.pendingProviderRegistrations.length === 0 && loaded.runtime.pendingNativeProviderRegistrations.length === 0;
    // SDK dependency graceful-fs wraps process.cwd itself. Do not replace or
    // undo its stock wrapper: compare both it and the saved OS-backed function
    // to the real launch cwd, not function identity. The test changes neither.
    predicates.realBoundaryInputs = Object.entries(fsInputs).every(([n, f]) => fs[n] === f) &&
      fs.realpathSync.native === realpath && Date.now === now && realCwd() === cwd && process.cwd() === cwd &&
      process.argv === argv && JSON.stringify(process.argv) === JSON.stringify(argvBytes);
    // Source-order guards complement discarded-extension results: real validation
    // precedes ALL registration; health/admission stays in the uncalled handler.
    const registration = fs.readFileSync(path.join(source, 'pi-orchestrator-extension/src/health-only-session.ts'), 'utf8');
    const validation = registration.indexOf('const session = preparedSession(sourceRoot);');
    const handler = registration.indexOf("pi.registerCommand('orchestrate'");
    const health = registration.indexOf("await import('./health-only')");
    predicates.noAuthorityOrSession = !fs.existsSync(missing) && fs.readdirSync(runs).length === 0 &&
      validation >= 0 && /^const session = preparedSession\(sourceRoot\);\s*if \(!session\) return false;/.test(registration.slice(validation)) &&
      ['pi.on(', 'pi.registerTool(', 'pi.registerCommand('].every(effect => registration.indexOf(effect) > validation) &&
      handler > validation && health > handler && registration.indexOf("import('./health-only')") === health + 'await '.length;
    if (!predicates.realBoundaryInputs || !predicates.noAuthorityOrSession) outcome = 'test-setup-failure';
    assert.ok(Object.values(predicates).every(Boolean), 'cold real binding refusal predicate failed');
    outcome = 'expected-refusal';
  } catch {
    // No arbitrary SDK exception, private pathname or error logging escapes.
    process.exitCode = 1; // natural close, never process.exit/kill/deadline
  } finally {
    const result = { qualification: 'cold-real-import-to-refusal', outcome, predicates, actualhealth: false, productionRepair: false };
    try { if (outputFd !== undefined) fs.writeFileSync(outputFd, JSON.stringify(result, null, 2) + '\n'); }
    finally { if (outputFd !== undefined) fs.closeSync(outputFd); }
    console.log(JSON.stringify(result));
  }
} else // Current-source SDK qualification: ordinary control plus real prepared factory
// and complete binding/claim checks with finite FS/clock/host-identity fixtures.
// No actual freeze, host, observer, session, model runtime, provider or health.
if (process.argv[2] === '--current-reload') {
  const { physical } = createRequire(import.meta.url)(path.resolve(process.argv[3], 'agent/extensions/lib/runtime-freshness.cjs'));
  const source = physical(path.resolve(process.argv[3]));
  const sdkEntry = physical(path.resolve(process.argv[4]));
  const root = physical(path.resolve(process.argv[5] || process.env.OWNER929_CHECK_ROOT)); // new caller-owned external root
  const inside = (a,b) => { const r=path.relative(a,b);return !r || r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r); };
  assert.ok(!inside(source,root)&&!inside(root,source));
  // Reserve the sole fixture publication capability before test effects.
  const outputFd=fs.openSync(path.join(root,'prepared-registration-PASS.json'),'wx',0o600);
  try {
  const cwd=path.join(root,'reload-workspace'),agentDir=path.join(root,'reload-agent'),runs=path.join(root,'reload-runs');
  for(const dir of [cwd,agentDir,runs]) { fs.mkdirSync(dir); physical(dir); }
  assert.equal(process.env.PI_OWNER917_HEALTH_BINDING,undefined);
  assert.equal(process.env.PI_OWNER917_HEALTH_ORIGIN,undefined);
  assert.equal(process.env.JITI_FS_CACHE,'0');
  process.env.PI_CODING_AGENT_DIR=agentDir;process.env.PI_ORCHESTRATOR_RUNS_ROOT=runs;
  process.chdir(cwd);
  const { syncBuiltinESMExports } = await import('node:module');
  const deny=()=>{throw Error('OFFLINE_RELOAD_EFFECT_DENIED');};
  globalThis.fetch=deny;
  // These guards are negative seams only. The SDK loader/aliases and extension
  // factory are real; no session or synthetic health extension substitutes them.
  const cp=createRequire(import.meta.url)('node:child_process');
  for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=deny;
  for(const mod of ['node:net','node:tls','node:http','node:https']) {
    const api=createRequire(import.meta.url)(mod);
    for(const name of ['connect','createConnection','request','get'])if(name in api)api[name]=deny;
  }
  syncBuiltinESMExports();
  const sdk=await import(pathToFileURL(sdkEntry).href);
  const loader=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager:sdk.SettingsManager.inMemory({}),
    noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
    additionalExtensionPaths:[path.join(source,'pi-orchestrator-extension/src/index.ts')],systemPrompt:'Offline import only.'});
  await loader.reload();
  const result=loader.getExtensions();
  // Never serialize raw loader errors (which may include arbitrary context).
  console.log(JSON.stringify({boundary:'installed-public-SDK/current-source ordinary registration; not frozen or actualhealth',errors:result.errors.length,extensions:result.extensions.length,orchestrate:result.extensions[0]?.commands.has('orchestrate')===true}));
  assert.equal(result.errors.length,0,'current SDK ordinary reload refused');
  assert.equal(result.extensions.length,1);
  assert.equal(result.extensions[0].commands.has('orchestrate'),true);
  assert.equal(result.runtime.pendingProviderRegistrations.length,0);
  assert.equal(result.runtime.pendingNativeProviderRegistrations.length,0);
  assert.deepEqual(fs.readdirSync(runs),[]);
  console.log('PASS current ordinary extension imports/registers with selected installed SDK own loader/aliases; no model/session/observer');

  // Compose the installed resource loader/extensions loader/jiti with the REAL
  // package entry, default factory, registration, preparedSession and binding.
  // Only finite filesystem, clock and stock-host identity inputs are synthetic.
  // This is not a freeze, host/session launch, elapsed-time claim or actualhealth.
  const { createHash } = await import('node:crypto');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const requireSource = createRequire(path.join(source, 'pi-orchestrator-extension/package.json'));
  const binding = requireSource('./src/health-only-binding.cjs');
  const fence = requireSource('./src/health-only-fence.cjs');
  const packageFile = path.join(source, 'pi-orchestrator-extension/package.json');
  const declared = JSON.parse(fs.readFileSync(packageFile, 'utf8')).pi.extensions;
  assert.deepEqual(declared, ['./src/index.ts']);
  const entry = path.resolve(path.dirname(packageFile), declared[0]);
  const { clearExtensionCache } = await import(pathToFileURL(path.join(path.dirname(sdkEntry), 'core/extensions/loader.js')).href);
  // Caller captures the complete selected current non-native public membership
  // from HEAD's tree, with literal working-tree bytes, outside all source roots.
  // Reject stale captures; never reduce membership to the entry/binding alone.
  const capture = physical(path.resolve(process.env.OWNER929_PUBLIC_LITERALS));
  assert.ok(inside(root, capture) || inside(path.dirname(root), capture));
  const captured = JSON.parse(fs.readFileSync(capture, 'utf8'));
  assert.match(captured.head,/^[a-f0-9]{40}$/);
  const literals = captured.literals;
  assert.ok(literals.length > 100, 'complete public membership required');
  const allowed = r => r === 'pi-orchestrator-extension/package.json' || r.startsWith('pi-orchestrator-extension/src/')
    || ['runtime-binding.cjs','client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','patches/runtime-policy.json'].some(n => r === 'agent/shared-login/' + n)
    || /^agent\/extensions\/(?:subagent\.ts|lib\/[^/]+\.(?:ts|cjs))$/.test(r)
    || r.startsWith('agent/skills/headless-orchestration/scripts/');
  const selectedTree=captured.headTree.split('\0').filter(Boolean).map(row=>{
    const m=/^(\d+) blob ([a-f0-9]{40})\t(.*)$/.exec(row);
    return m?{mode:m[1],gitBlob:m[2],relative:m[3]}:undefined;
  }).filter(f=>f&&allowed(f.relative)&&!/(?:^|\/)native\//.test(f.relative));
  assert.deepEqual(literals.map(({relative,gitBlob,mode})=>({mode,gitBlob,relative})),selectedTree,'exact HEAD-tree non-native membership, not a selected subset');
  const publicBytes = new Map();
  for (const f of literals) {
    assert.ok(allowed(f.relative) && !f.relative.includes('..') && !/(?:^|[\\/])(?:native|node_modules)(?:[\\/]|$)/.test(f.relative));
    assert.match(f.gitBlob, /^[a-f0-9]{40}$/);
    assert.ok(!publicBytes.has(f.relative));
    const bytes = Buffer.from(f.base64, 'base64');
    assert.deepEqual(fs.readFileSync(physical(path.join(source, f.relative))), bytes, 'stale literal capture: ' + f.relative);
    publicBytes.set(f.relative, bytes);
  }
  const members = [...publicBytes].map(([relative, bytes]) => ({relative, sha256: sha(bytes)}));
  const member = 'pi-orchestrator-extension/src/model-aliases.ts';
  assert.ok(publicBytes.has(member));
  const scripts = 'agent/skills/headless-orchestration/scripts/';
  const siblings = ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'];
  const savedFs = Object.fromEntries(['lstatSync','readFileSync','existsSync','openSync','closeSync','writeFileSync'].map(n => [n, fs[n]]));
  const savedRealpath = fs.realpathSync.native, savedNow = Date.now, savedCwd = process.cwd, savedArgv = process.argv;
  const savedEnv = Object.fromEntries(['PI_OWNER917_HEALTH_BINDING','PI_ORCHESTRATOR_RUNS_ROOT','PI_RUNTIME_SOURCE_ROOT'].map(n => [n, process.env[n]]));
  // The SDK discards failed extensions. Also guard production ordering so a
  // discarded result cannot conceal command/tool registration before validation.
  const registrationSource=publicBytes.get('pi-orchestrator-extension/src/health-only-session.ts').toString();
  const validateAt=registrationSource.indexOf('const session = preparedSession(sourceRoot);');
  assert.ok(validateAt>=0);
  assert.match(registrationSource.slice(validateAt),/^const session = preparedSession\(sourceRoot\);\s*if \(!session\) return false;/);
  for(const effect of ['pi.on(', 'pi.registerTool(', 'pi.registerCommand(']) assert.ok(registrationSource.indexOf(effect)>validateAt,effect+' must follow complete validation');
  const observations = [];
  const refusal = /HEALTH_ONLY_PREPARATION_BINDING_REFUSED/;
  const command = '/orchestrate run --fixture true -- Explicitly synthetic registration only.';
  const cases = [
    ['valid', () => {}],
    ['expiry-at-entry', s => { s.now = s.bound.deadline; }],
    ['expiry-after-file-validation', s => { s.expireAfterFiles = true; }],
    ['mutated-public-file', s => { s.changedPublic = member; }],
    ['wrong-frozen-source', s => {
      // Keep config/hash/environment internally coherent; reject the REAL
      // factory's sourceRoot, not an earlier malformed-config predicate.
      s.cfg.frozenRoot=s.otherFrozen;s.put(s.cfgPath,JSON.stringify(s.cfg));
      process.env.PI_RUNTIME_SOURCE_ROOT=s.otherFrozen;
      s.rewriteBinding(b=>{b.sourceRoot=s.otherFrozen;b.configSha256=sha(s.bytes(s.cfgPath));});
    }],
    ['wrong-source-env', s => { process.env.PI_RUNTIME_SOURCE_ROOT = s.original; }],
    ['wrong-binding-env', s => { process.env.PI_OWNER917_HEALTH_BINDING = path.join(s.run, 'missing.json'); }],
    ['wrong-runs-env', s => { process.env.PI_ORCHESTRATOR_RUNS_ROOT = s.original; }],
    ['wrong-host-argv', () => { process.argv[1] += '.changed'; }],
    ['wrong-config-argv', () => { process.argv[2] += '.changed'; }],
    ['wrong-host-cwd', s => { s.hostCwd = s.original; }],
    ...siblings.map(n => ['changed-stock-' + n, s => { s.put(path.join(s.run, 'host', n), 'changed synthetic stock sibling'); }]),
    ['consumed-binding', s => { binding.preparedSession(source).claim(command, cwd); assert.ok(s.consumed()); }],
    ['linked-public-file', s => { s.linked = member; }],
    ['hardlinked-public-file', s => { s.hardlinked = member; }],
    ['noncanonical-public-file', s => { s.noncanonical = member; }],
    ['changed-command-file', s => { s.put(s.cfg.commandFile, command + ' changed'); }],
    ['changed-config-hash', s => { s.put(s.cfgPath, JSON.stringify({...s.cfg, model:'other'})); }],
  ];
  // Each negative is tested both at registration and at a fresh command claim.
  // No valid command dispatch is made: that would import/run actual health.
  for (const [name, mutate] of cases) for (const phase of name === 'valid' ? ['registration'] : ['registration','claim']) {
    const virtual = path.join(root, 'synthetic-' + name + '-' + phase);
    const run = path.join(virtual, 'preparation/run'), original = path.join(virtual, 'original');
    const map = new Map(), dirs = new Set(), reads = new Map(), effects = [];
    const s = {run, original, otherFrozen:path.join(virtual,'other-frozen'),
      // Fixed synthetic elapsed preparation beyond 150s; NEVER restart the original 300s.
      now:1_228_569, bound:{started:1_000_000,deadline:1_300_000}, hostCwd:cwd,
      expireAfterFiles:false, changedPublic:undefined, linked:undefined, hardlinked:undefined, noncanonical:undefined};
    const addDir = p => { for (let a=p;;a=path.dirname(a)) { dirs.add(a); if (path.dirname(a)===a) break; } };
    s.put = (p, bytes) => { map.set(p, Buffer.from(bytes)); addDir(path.dirname(p)); };
    s.bytes = p => Buffer.from(map.get(p));
    const consumedPath = path.join(run, 'health-only-consumed.json');
    s.consumed = () => map.has(consumedPath);
    s.cfgPath = path.join(run, 'config.json');
    s.cfg = {launchId:'92900000-0000-4000-8000-000000000009',runDir:run,frozenRoot:source,cwd,evidenceRoots:[],
      healthOnlyBinding:path.join(run,'health-only-binding.json'),commandFile:path.join(run,'command.txt'),
      runtimeFreshness:{revision:captured.head},provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',
      budget:{minimum:5,ceiling:12,sameRoleContinuationSlots:7,maxRetries:0,preflight:true}};
    addDir(original); addDir(s.otherFrozen); addDir(run); addDir(path.join(run,'runtime/runs'));
    s.put(s.cfgPath, JSON.stringify(s.cfg)); s.put(s.cfg.commandFile, command);
    for (const n of siblings) s.put(path.join(run, 'host', n), publicBytes.get(scripts+n));
    const virtualPath = p => typeof p === 'string' && (map.has(p) || inside(virtual,p));
    const publicRelative = p => typeof p === 'string' && inside(source,p) ? path.relative(source,p).replaceAll('\\','/') : undefined;
    const missing = () => { const e=Error('FINITE_SYNTHETIC_FILE_ABSENT');e.code='ENOENT';throw e; };
    const fakeFd = 929009; let fdOpen = false;
    try {
      fs.lstatSync = (p,...args) => {
        if (virtualPath(p)) { if (!map.has(p) && !dirs.has(p)) return missing(); return {isSymbolicLink:()=>false,isFile:()=>map.has(p),nlink:1}; }
        const r=publicRelative(p);
        if (r!==undefined && (r===s.linked || r===s.hardlinked)) return {isSymbolicLink:()=>r===s.linked,isFile:()=>true,nlink:r===s.hardlinked?2:1};
        return savedFs.lstatSync(p,...args);
      };
      fs.realpathSync.native = (p,...args) => virtualPath(p) ? (map.has(p)||dirs.has(p)?p:missing())
        : s.noncanonical!==undefined && publicRelative(p)===s.noncanonical ? p+'.noncanonical' : savedRealpath(p,...args);
      fs.existsSync = p => virtualPath(p) ? map.has(p)||dirs.has(p) : savedFs.existsSync(p);
      fs.readFileSync = (p,...args) => {
        if (virtualPath(p)) { if (!map.has(p)) return missing();const b=map.get(p);return typeof args[0]==='string'?b.toString(args[0]):Buffer.from(b); }
        const r=publicRelative(p);
        if (r==='pi-orchestrator-extension/src/health-only.ts' && args.length!==0) {
          effects.push('health-implementation-import');throw Error('HEALTH_IMPLEMENTATION_IMPORT_DENIED');
        }
        // Binding's file() uses Buffer reads; jiti/module imports retain their
        // normal disk resolution and source reads. No loader/module substitutes.
        if (args.length===0 && publicBytes.has(r)) {
          reads.set(r,(reads.get(r)||0)+1);
          if (s.expireAfterFiles && members.every(f=>reads.has(f.relative))) s.now=s.bound.deadline;
          return Buffer.from(r===s.changedPublic?'changed synthetic public member':publicBytes.get(r));
        }
        return savedFs.readFileSync(p,...args);
      };
      fs.openSync = (p,flag,...args) => {
        if (virtualPath(p)) { assert.equal(p,path.join(run,'health-only-local.json'));assert.equal(flag,'wx');assert.ok(!fdOpen&&!map.has(p));s.put(p,'');fdOpen=true;return fakeFd; }
        return savedFs.openSync(p,flag,...args);
      };
      fs.closeSync = fd => { if(fd===fakeFd){assert.ok(fdOpen);fdOpen=false;return;}return savedFs.closeSync(fd); };
      fs.writeFileSync = (p,bytes,options) => {
        if(virtualPath(p)) { assert.equal(options?.flag,'wx');assert.ok(!map.has(p));assert.ok([s.cfg.healthOnlyBinding,consumedPath].includes(p));s.put(p,bytes);effects.push(path.basename(p));return; }
        throw Error('PREPARED_FIXTURE_DISK_WRITE_DENIED');
      };
      Date.now=()=>s.now; process.cwd=()=>s.hostCwd;
      process.argv=['synthetic-node',path.join(run,'host/orchestrate-host.mjs'),s.cfgPath];
      process.env.PI_OWNER917_HEALTH_BINDING=s.cfg.healthOnlyBinding;
      process.env.PI_ORCHESTRATOR_RUNS_ROOT=path.join(run,'runtime/runs');process.env.PI_RUNTIME_SOURCE_ROOT=source;
      syncBuiltinESMExports();
      binding.createBinding(s.cfg,{sourceRoot:original,cwd,evidenceRoots:[],runDir:path.dirname(run),launchId:s.cfg.launchId},s.bound,members);
      assert.ok(!fdOpen);
      s.rewriteBinding = fn => {const b=JSON.parse(map.get(s.cfg.healthOnlyBinding));fn(b);s.put(s.cfg.healthOnlyBinding,JSON.stringify(b));};
      const makeLoader = () => new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager:sdk.SettingsManager.inMemory({}),
        noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
        additionalExtensionPaths:[path.dirname(packageFile)],systemPrompt:'Synthetic prepared registration only.'});
      clearExtensionCache();
      if (phase==='registration') mutate(s);
      const resource=makeLoader();await resource.reload();const loaded=resource.getExtensions();
      if (name!=='valid' && phase==='registration') {
        assert.equal(loaded.errors.length,1,name);assert.equal(loaded.extensions.length,0,name);
        assert.match(loaded.errors[0].error, name==='wrong-binding-env' ? /FINITE_SYNTHETIC_FILE_ABSENT/ : refusal);
      } else {
        assert.equal(loaded.errors.length,0,name+' '+phase+' real prepared factory');assert.equal(loaded.extensions.length,1);
        const ext=loaded.extensions[0];assert.equal(path.resolve(ext.resolvedPath),entry,'SDK resolves package-declared current index');assert.deepEqual([...ext.commands.keys()],['orchestrate']);assert.deepEqual([...ext.tools.keys()],['orchestrate']);
        assert.deepEqual([...ext.handlers.keys()],['input','tool_call','user_bash','session_start']);
        for (const f of members) assert.equal(reads.get(f.relative), siblings.some(n=>f.relative===scripts+n)?2:1,'full registration file loop: '+f.relative);
        assert.deepEqual(ext.handlers.get('input')[0]({text:'/unknown'}),{action:'handled'});
        assert.deepEqual(ext.handlers.get('tool_call')[0]({toolName:'read'}),{block:true,reason:'HEALTH_ONLY_SESSION_PRODUCT_WORK_REFUSED'});
        assert.throws(ext.handlers.get('user_bash')[0],/PRODUCT_WORK_REFUSED/);
        let active;loaded.runtime.setActiveTools=names=>{active=names;};ext.handlers.get('session_start')[0]();assert.deepEqual(active,['orchestrate']);
        await assert.rejects(ext.tools.get('orchestrate').definition.execute(),/PRODUCT_WORK_REFUSED/);
        const ctx={cwd,model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high'};
        for(const change of [c=>c.model.provider='fallback',c=>c.model.id='other',c=>c.thinkingLevel='low']) {
          const bad=structuredClone(ctx);change(bad);await assert.rejects(ext.commands.get('orchestrate').handler('invalid',bad),/EXACT_ASTRA_HIGH/);
        }
        await assert.rejects(ext.commands.get('orchestrate').handler('invalid',ctx),refusal);
        assert.ok(!s.consumed());
        reads.clear();
        if (phase==='claim') {
          mutate(s);
          await assert.rejects(ext.commands.get('orchestrate').handler(command.slice('/orchestrate '.length),ctx),
            refusal,name+' fresh command claim');
        } else {
          // A successful real claim is tested directly, WITHOUT importing health.
          const session=binding.preparedSession(source);assert.equal(session.claim(command,cwd).launchId,s.cfg.launchId);
          assert.ok(s.consumed());assert.throws(()=>session.claim(command,cwd),refusal);
          clearExtensionCache();await resource.reload();assert.equal(resource.getExtensions().errors.length,1,'spent binding fresh registration');
        }
      }
      if (name==='expiry-after-file-validation') {
        for(const f of members) assert.ok(reads.has(f.relative),'late expiry must follow COMPLETE public-file validation');
        assert.equal(s.now,s.bound.deadline);
      }
      if (name!=='valid') assert.equal(s.consumed(),name==='consumed-binding','refusal before new claim effect');
      assert.equal(loaded.runtime.pendingProviderRegistrations.length,0);assert.equal(loaded.runtime.pendingNativeProviderRegistrations.length,0);
      assert.ok(!effects.includes('health-implementation-import'),'no health/admission implementation import');
      assert.deepEqual(effects.filter(n=>n==='health-only-consumed.json'),name==='valid'||name==='consumed-binding'?['health-only-consumed.json']:[]);
      observations.push({name,phase,passed:true,publicMembers:members.length,syntheticOnly:true});
    } finally {
      assert.equal(fdOpen,false);
      Object.assign(fs,savedFs);fs.realpathSync.native=savedRealpath;Date.now=savedNow;process.cwd=savedCwd;process.argv=savedArgv;
      for(const [n,v]of Object.entries(savedEnv))if(v===undefined)delete process.env[n];else process.env[n]=v;
      syncBuiltinESMExports();clearExtensionCache();
    }
  }
  // Retain request/role/creation fences: no spawn or admission is attempted.
  const validRequest = (model='gpt-6-astra:high') => ({optionKeys:['admission','agents','cwd','allowLocalModel','signal','modelOverride','disableProviderRefusalRetry','waitForSettlement','phaseMutates'],allowLocalModel:false,
    agentName:'preflight',task:'Reply with the single word: pong',profile:{name:'preflight',tools:[]},route:{provider:'openai-codex',model},role:'health',batchKind:'health',phaseMutates:false,waitForSettlement:true,disableProviderRefusalRetry:true});
  for(const mutate of [r=>r.profile.tools.push('read'),r=>r.profile.skills=['x'],r=>r.profile.systemPrompt='product',r=>r.agentName='coder',r=>r.role='writer',r=>r.batchKind='product',r=>r.task='product',r=>r.route.provider='fallback',r=>r.route.model='gpt-6-astra:low',r=>r.phaseMutates=true,r=>r.waitForSettlement=false,r=>r.disableProviderRefusalRetry=false,r=>r.optionKeys.push('readOnly')]) {
    await fence.withHealthOnlyFence(async()=>{const r=validRequest();mutate(r);assert.throws(()=>fence.assertHealthOnlyRequest(r),/ROLE_REQUEST_REFUSED/);});
  }
  const facts=await fence.withHealthOnlyFence(async()=>{fence.assertHealthOnlyRequest(validRequest());fence.assertHealthOnlyRequest(validRequest('gpt-6.1-sol:high'));assert.throws(()=>fence.assertHealthOnlyRequest(validRequest()),/ROLE_REQUEST_REFUSED/);});
  assert.equal(facts.facts.admittedHealthRequests,2);assert.equal(facts.facts.realRoleRequests,0);
  // Async freeze regression: exercise the exact current freezePublic body with
  // finite production-boundary seams. No Git, native/prebuilt IO or dependency
  // copying occurs here. This does not replace the historical packaging proof.
  const preparation=fs.readFileSync(path.join(source,scripts+'prepare-coordinator.mjs'),'utf8');
  const begin=preparation.indexOf('export async function freezePublic('),end=preparation.indexOf('\nexport function literalCommand(',begin);
  assert.ok(begin>=0&&end>begin);
  const freezeWrites=new Map(),copies=[];let identityCalls=0,pinnedFinished=false;
  const freezeFs={mkdirSync:()=>{},writeFileSync:(p,b)=>{assert.ok(!freezeWrites.has(p));freezeWrites.set(p,Buffer.from(b));}};
  const syntheticFreeze=Function('fs','path','createRequire','publicPackage','copyPublicPackage','sourceIdentity',
    'return ('+preparation.slice(begin,end).replace('export async function','async function')+');')(
    freezeFs,path,()=>({}),name=>'/synthetic-packages/'+name,(from,to)=>copies.push({from,to}),()=>{identityCalls++;return 'synthetic-source-identity';});
  const syntheticRoot=path.join(root,'synthetic-freeze-not-materialized');
  const pending=syntheticFreeze({sourceRoot:source,frozenReason:'finite synthetic freeze regression'},{packageRoot:'/synthetic-sdk'},syntheticRoot,{
    runGit:()=> captured.head,
    pinnedFiles:async(_root,_revision,allowed)=>{assert.equal(allowed('agent/shared-login/patches/runtime-policy.json'),true);await Promise.resolve();pinnedFinished=true;return [{relative:'agent/shared-login/patches/runtime-policy.json',bytes:Buffer.from('synthetic policy'),gitBlob:'a'.repeat(40),sha256:'b'.repeat(64)}];},
    pinnedObserver:()=>({source:{sha256:'c'.repeat(64)},helper:{relative:'synthetic-prebuilt-placeholder.txt',bytes:Buffer.from('synthetic only; not native'),sha256:'d'.repeat(64)}})});
  assert.equal(pending.revision,undefined,'old missing-await access is a Promise, not an observation');
  assert.equal(pinnedFinished,false);assert.equal(freezeWrites.size,0);
  const observation=await pending;
  assert.equal(pinnedFinished,true);assert.equal(observation.files.length,1);assert.equal(observation.revision,captured.head);assert.equal(identityCalls,1);
  assert.deepEqual(copies.map(c=>c.from),['@earendil-works/pi-coding-agent','@earendil-works/pi-ai','@earendil-works/pi-agent-core','@earendil-works/pi-tui','typebox','jiti'].map(n=>'/synthetic-packages/'+n));
  assert.match(fs.readFileSync(new URL(import.meta.url),'utf8'),/const observation = await freezePublic\(request,/,'historical branch must await the async production contract');
  assert.deepEqual(fs.readdirSync(runs),[]);
  fs.writeFileSync(outputFd,JSON.stringify({boundary:'installed SDK + real current prepared registration/claim; finite synthetic FS/clock/host identity; NOT actualhealth',observations,requestFences:true,asyncFreezeSeam:true},null,2)+'\n');
  console.log(JSON.stringify({preparedRegistration:'PASS',cases:observations.length,publicMembers:members.length,asyncFreezeSeam:'PASS',productionRepair:'none demonstrated',actualhealth:false}));
  } finally { fs.closeSync(outputFd); }
} else {
const { freezePublic, literalCommand, physicalBudget } = await import('../scripts/prepare-coordinator.mjs');
const { createL2Guard } = await import('../scripts/coordinator-l2-host.mjs');
const { validateRuntimeFreshness } = await import('../scripts/launch.mjs');
const { realCheckout, baseline } = await import('./fixtures/coordinator-git-real.mjs');
const require = createRequire(import.meta.url);
const runtime = require('../../../extensions/lib/runtime-freshness.cjs');
const source = runtime.physical(process.env.ITEMS23_SOURCE);
const input = runtime.physical(process.env.ITEMS23_FROZEN || process.argv[2]);
const parent = runtime.physical(process.env.ITEMS23_SCRATCH);
const root = path.join(parent, 'p'); // parent is already a fresh UUID-owned external tree; keep native paths bounded
for (const p of [source, input, path.dirname(input)]) { const r = path.relative(p, root); assert.ok(r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r)); }
assert.equal(fs.existsSync(root), false); fs.mkdirSync(root); runtime.physical(root);
const packaged = path.join(root, 'frozen'), cwd = path.join(root, 'workspace'), agentDir = path.join(root, 'agent');
fs.mkdirSync(cwd); fs.mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
globalThis.fetch = () => { throw Error('PROVIDER_SERVICE_ACCESS_DENIED'); };
const checkout = realCheckout('history-packaging');
const request = { sourceRoot: checkout.root, cwd, writeSet: ['allowed.txt'], evidenceRoots: [], task: 'Full owner task.', frozenReason: 'Pinned public baseline packaging; UNCOMMITTED repair07 transport under test; not a model route' };
// No Git/listing/pinned-byte seams: actual full-history production enumeration,
// pinned validation and package-copy from the declared physical installation.
const observation = await freezePublic(request, { packageRoot: path.join(input, 'node_modules/@earendil-works/pi-coding-agent') }, packaged);
assert.equal(observation.revision, baseline);
assert.deepEqual(observation.files.map(f => f.relative), checkout.publicFiles);
assert.ok(observation.files.every(f => /^[a-f0-9]{40}$/.test(f.gitBlob)));
assert.ok(fs.existsSync(path.join(packaged, 'agent/shared-login/patches/runtime-policy.json')));
assert.equal(fs.existsSync(path.join(packaged, 'node_modules/@sinclair/typebox')), false);
const sdkEntry = path.join(packaged, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js');
const sdk = await import(pathToFileURL(sdkEntry).href);
assert.equal(typeof sdk.createAgentSession, 'function');
const makeJiti = createRequire(sdkEntry)('jiti');
const jiti = makeJiti(sdkEntry, { interopDefault: true, moduleCache: false, fsCache: false });
// Use the real generated SDK loader and its documented typebox/pi-ai aliases,
// not an ambient raw-jiti import with a different package-resolution contract.
const publicLoader = new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager:sdk.SettingsManager.inMemory({}),
  noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
  additionalExtensionPaths:[path.join(packaged,'pi-orchestrator-extension/src/index.ts')],systemPrompt:'Offline import only.'});
await publicLoader.reload();
assert.equal(publicLoader.getExtensions().errors.length,0,'generated SDK must import its extension using OWN dependencies/aliases');
assert.equal(publicLoader.getExtensions().extensions.length,1);
assert.equal(typeof (await jiti.import(path.join(packaged, 'pi-orchestrator-extension/src/worker-ownership.ts'))).spawnOwnedWorker, 'function');
const cliEntry = path.join(path.dirname(sdkEntry), 'cli.js');
const provenance = runtime.resolveRuntime({ cli: cliEntry, sourceRoot: packaged, reason: request.frozenReason });
let stockFreshness;
try {
  validateRuntimeFreshness({ frozenRoot: packaged, piCli: cliEntry, sdkEntry, extension: path.join(packaged, 'pi-orchestrator-extension/src/index.ts'), runtimeFreshness: provenance });
  stockFreshness = {status:'verified'};
} catch(error) {
  // This disposable checkout is the exact preserved public HEAD, not a commit
  // of the 49-path uncommitted candidate. Do not invent a tracked helper or
  // bypass its admission: retain this separate installation refusal honestly.
  assert.equal(fs.existsSync(path.join(packaged,'agent/extensions/lib/runtime-freshness.cjs')),false);
  assert.equal(error.code,'MODULE_NOT_FOUND');
  stockFreshness = {status:'refused',code:'MODULE_NOT_FOUND',missingPinnedArtifact:'agent/extensions/lib/runtime-freshness.cjs',qualification:'uncommitted candidate is not an installable pinned revision'};
}
const budget = physicalBudget({ healthRoutes: ['openai-codex/gpt-6-astra','openai-codex/gpt-6.1-sol'] });
assert.equal(budget.minimum, 5); assert.equal(budget.sameRoleContinuationSlots, 7);
assert.match(literalCommand(request, budget), /--automatic-plan-approval on/);
fs.writeFileSync(path.join(parent,'real-packaging.json'),JSON.stringify({ pinnedPublicBaseline: baseline, candidate: 'UNCOMMITTED repair07 transport/functions, NOT baseline code', enumeration: checkout.facts, files: observation.files.length, ownSdkImport: true, ownExtensionImport: true, runtimeFreshness: provenance, stockFreshness },null,2));
console.log('PASS actual current-sized freezePublic: real Git/pinned bytes/package-copy, policy/typebox layout, own SDK/extension imports and actual resolver; pinned baseline 5c8c979, transport UNCOMMITTED candidate; stock freshness '+stockFreshness.status+' (see real-packaging.json; not production qualification)');

// Separate candidate helper-boundary fixture, NOT the pinned packaging proof.
// Source adaptations only in new external scratch; dependencies resolve to the
// freshly packaged OWN node_modules above, never ambient source dependencies.
const frozen = path.join(packaged, 'helper-candidate'); fs.mkdirSync(frozen);
const copy = relative => { const from = runtime.physical(path.join(source,relative)), to = path.join(frozen,relative); fs.mkdirSync(path.dirname(to),{recursive:true}); fs.cpSync(from,to,{recursive:true,errorOnExist:true,force:false,filter(file){runtime.physical(file);return true;}}); };
for(const relative of ['pi-orchestrator-extension/package.json','pi-orchestrator-extension/src','agent/extensions/lib','agent/extensions/subagent.ts','agent/skills/headless-orchestration/scripts',...['runtime-binding.cjs','client.mjs','selector.cjs','private-state.mjs','protocol.mjs','presentation.cjs','patches/runtime-policy.json'].map(n=>'agent/shared-login/'+n)])copy(relative);
const helper = observation.observer.relative;
for(const relative of ['pi-orchestrator-extension/native/windows-job-observer.cs',helper]){const to=path.join(frozen,relative);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(packaged,relative),to,fs.constants.COPYFILE_EXCL);}
fs.writeFileSync(path.join(frozen,'public-runtime.json'),JSON.stringify({revision:baseline,sourceSha256:runtime.sourceIdentity(frozen),uncommittedCandidate:true,pinnedHistoryOnly:baseline}));

// Deterministic CLI fixture admitted by the ACTUAL resolver. It produces text
// AND a nonzero exit, plus a naturally completing descendant under the existing
// creation-bound observer. It never imports a provider or contacts a service.
const cli = path.join(path.dirname(sdkEntry), 'coordinator-git-helper-cli.js');
fs.copyFileSync(new URL('./fixtures/repair05-helper-cli.mjs', import.meta.url), cli);
process.env.PI_LIVE_SOURCE_ROOT = frozen; process.env.PI_LIVE_CLI_PATH = cli; process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL = '1';
// No test can admit/contact the real service. The production helper, resolver,
// native ownership, SDK loop and L2 guard themselves are not replaced.
require(path.join(source, 'agent/shared-login/runtime-binding.cjs')).childBinding = () => undefined;
const selected = runtime.resolveRuntime(); assert.equal(selected.state, 'live'); assert.ok(selected.sdkSha256 && selected.sourceSha256 && selected.revision);
const freshnessCfg={frozenRoot:frozen,piCli:cli,sdkEntry,extension:path.join(frozen,'pi-orchestrator-extension/src/index.ts'),runtimeFreshness:selected};
validateRuntimeFreshness(freshnessCfg);
assert.throws(()=>validateRuntimeFreshness({...freshnessCfg,sdkEntry:path.join(path.dirname(sdkEntry),'other-sdk.js')}),/RUNTIME_IMPORTED_SOURCE_CHANGED/);
assert.throws(()=>validateRuntimeFreshness({...freshnessCfg,extension:path.join(frozen,'other-orchestrator.ts')}),/RUNTIME_IMPORTED_SOURCE_CHANGED/);
for (const [name, model] of [['coder','gpt-6.1-sol'],['reviewer','gpt-6-astra']]) fs.writeFileSync(path.join(agentDir,'agents',name+'.json'), JSON.stringify({name,model,provider:'openai-codex',description:'offline fixture',systemPrompt:'Do not call providers.',tools:['read']}));
const cfg = { cwd, writeSet: ['allowed.txt'], evidenceRoots: [] };
const statusRun=path.join(root,'run');fs.mkdirSync(statusRun);
const guard = createL2Guard(cfg, { beforeDispatch: async () => {}, readTask: () => 'Complete original task.', publish:(name,value)=>fs.writeFileSync(path.join(statusRun,name),JSON.stringify(value)) });
const originalNode=process.env.PI_NODE_PATH,badNode=path.join(root,'invalid/node.exe');
fs.mkdirSync(path.dirname(badNode));fs.writeFileSync(badNode,'not an executable image');
let helperPath = path.join(source,'agent/extensions/subagent.ts');
if(process.env.REPAIR05_HELPER_RED==='1') {
 const baseline=path.join(root,'baseline');
 const copy=(relative,bytes)=>{const p=path.join(baseline,relative);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,bytes);};
 copy('agent/extensions/subagent.ts',fs.readFileSync('C:/Users/you/pi-orch-round10.3-items23-03/agent/extensions/subagent.ts'));
 for(const p of ['agent/extensions/lib/runtime-freshness.cjs','agent/extensions/lib/pi-child-launch.ts','pi-orchestrator-extension/src/streaming-redactor.cjs',...['runtime-binding.cjs','selector.cjs','patches/runtime-policy.json'].map(p=>'agent/shared-login/'+p)])copy(p,fs.readFileSync(path.join(source,p)));
 require(path.join(baseline,'agent/shared-login/runtime-binding.cjs')).childBinding=()=>undefined;
 helperPath=path.join(baseline,'agent/extensions/subagent.ts');
}
const settingsManager = sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
const model = {provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:10000,maxTokens:1000};
const modelRuntime = new Proxy({}, {get(_t,key){if(key==='getModel')return()=>model;if(key==='getAll'||key==='getAvailable')return()=>[];return()=>{throw Error('MODEL_PROVIDER_SERVICE_DENIED:'+String(key));};}});
const loader = new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
 additionalExtensionPaths:[helperPath],extensionFactories:[guard.factory],systemPrompt:'Offline fixture.'});
await loader.reload(); assert.deepEqual(loader.getExtensions().errors,[]);
let session;
try {
 ({session}=await sdk.createAgentSession({cwd,agentDir,settingsManager,modelRuntime,model,resourceLoader:loader,tools:['subagent'],sessionManager:sdk.SessionManager.inMemory(cwd)}));
 await session.bindExtensions({mode:'json'});
 const role = agent => ({agent,task:'Inspect fixture only.',provider:'openai-codex',model:agent==='coder'?'gpt-6.1-sol':'gpt-6-astra',thinkingLevel:'high'});
 let next = role('coder');
 async function drive(args,id){let turn=0;session.agent.streamFunction=()=>{const message={role:'assistant',api:'offline',provider:'fixture',model:'offline',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:turn++===0?'toolUse':'stop',content:[]};if(message.stopReason==='toolUse')message.content=[{type:'toolCall',id,name:'subagent',arguments:args}];return{async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};};await session.agent.prompt('Offline tool call.');return session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId===id);}
 const failed=await drive(next,'writer-nonzero');
 assert.equal(failed.isError,true);assert.match(failed.content[0].text,/exited with code 7/);assert.match(failed.content[0].text,/partial assistant text/);
 assert.equal(guard.state.helperFailure,true);assert.ok(failed.details.runtimeFreshness.sdkSha256);
 assert.equal(path.resolve(failed.details.runtimeFreshness.executable),process.execPath);
 const inventories=guard.state.helpers.map(h=>h.processTree).filter(t=>t&&typeof t==='object');
 assert.ok(inventories.length>=2);const tree=inventories.at(-1);
 assert.equal(tree.status,'clean');assert.ok(tree.nativeJob.empty&&tree.nativeJob.observerEnded);
 assert.equal(guard.state.helpers.at(-1).exitCode,7);assert.equal(guard.state.results[0].isError,true);
 const launchId=randomUUID(),owner='fixture-owner';
 fs.writeFileSync(path.join(root,'launch.json'),JSON.stringify({launchId,level:2,ownerSessionFile:owner}));
 fs.writeFileSync(path.join(root,'prepared.json'),JSON.stringify({level:2,runDir:statusRun,runtimeFreshness:selected}));
 const status=await require('../../../extensions/headless-coordinator/launch.cjs').status(root,launchId,owner);
 assert.equal(status.failures.helperTool.agent,'coder');assert.equal(status.helpers.helpers.at(-1).exitCode,7);assert.equal(status.helpers.results[0].code,'HELPER_FAILED');
 assert.ok(tree.nativeJob.total>=2,'descendant is counted, not just root close');
 assert.equal((await drive(role('reviewer'),'after-failed-writer')).isError,true);
 assert.equal((await drive(role('planner'),'after-failed-writer-planner')).isError,true);
 assert.deepEqual([...guard.state.launched],['coder']);
 // Preserve inner inventories for the outside exact PID+creation reconciler.
 fs.writeFileSync(path.join(parent,'inner-trees.json'),JSON.stringify(inventories));
 console.log('PASS real SDK -> actual L2 guard -> ordinary child: nonzero WITH assistant text, naturally closed descendant/observer, every later role blocked');
 const failures=[];
 for (const mode of ['success','abort','scope','later-agent','later-message','missing-guard','unloadable-guard','terminal','admission','spawn','stdin','active']) {
  session.dispose();session=undefined;
  const localCfg={cwd,writeSet:['allowed.txt'],evidenceRoots:[]};
  let server,socket,ready,writerPending;
  const activityRoot=path.join(root,'active-status'),activityRun=path.join(activityRoot,'run'),activityId=randomUUID();
  try {
  if(mode==='active') {
   fs.mkdirSync(activityRun,{recursive:true});
   fs.writeFileSync(path.join(activityRoot,'launch.json'),JSON.stringify({launchId:activityId,level:2,ownerSessionFile:'active-owner'}));
   fs.writeFileSync(path.join(activityRun,'config.json'),JSON.stringify({sdkEntry,frozenRoot:frozen}));
   fs.writeFileSync(path.join(activityRoot,'prepared.json'),JSON.stringify({level:2,runDir:activityRun,configPath:path.join(activityRun,'config.json'),runtimeFreshness:selected}));
   process.env.REPAIR05_GATE='\\\\.\\pipe\\repair05-active-'+randomUUID();server=createServer(s=>{socket=s;s.on('error',()=>{});s.on('end',()=>s.end());});
   ready=new Promise(resolve=>server.on('connection',s=>s.once('data',resolve)));
   await new Promise(resolve=>server.listen(process.env.REPAIR05_GATE,resolve));
  }
  const local=createL2Guard(localCfg,{beforeDispatch:async()=>{if(mode==='admission')throw Error('PRIVATE_ADMISSION_DIAGNOSTIC');},readTask:()=> 'Complete original task.',
   publish:(name,value)=>{if(mode==='active')fs.writeFileSync(path.join(activityRun,name),JSON.stringify(value));}});
  process.env.REPAIR05_CHILD_MODE=mode;
  process.env.PI_NODE_PATH=mode==='spawn'?badNode:originalNode;
  if(mode==='stdin')delete process.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL;
  else process.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL='1';
  let abortFirst=mode==='abort';
  const resources=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
   additionalExtensionPaths:[helperPath],extensionFactories:[local.factory,pi=>pi.events.on('subagent:ownership',()=>{if(abortFirst){abortFirst=false;session.agent.abort();}})],systemPrompt:'Offline fixture.'});
  await resources.reload();assert.deepEqual(resources.getExtensions().errors,[]);
  ({session}=await sdk.createAgentSession({cwd,agentDir,settingsManager,modelRuntime,model,resourceLoader:resources,tools:['subagent'],sessionManager:sdk.SessionManager.inMemory(cwd)}));
  await session.bindExtensions({mode:'json'});process.env.ITEMS23_CHILD_CODE='0';
  if(mode==='scope') {
   assert.match((await drive({...role('coder'),cwd:root},'wrong-cwd')).content[0].text,/substitution/);
   assert.match((await drive({...role('coder'),writeSet:['not-authorized']},'wrong-write-set')).content[0].text,/substitution/);
   assert.match((await drive({...role('coder'),evidenceRoots:[source]},'wrong-evidence')).content[0].text,/substitution/);
   localCfg.writeSet.push('changed');assert.match((await drive(role('coder'),'changed-config')).content[0].text,/boundary changed/);
   assert.equal(local.state.launched.size,0);
  } else {
   const args=role('coder');if(mode==='stdin')args.task='x'.repeat(8*1024*1024);
   writerPending=drive(args,'writer-'+mode);
   if(mode==='active') {
    await Promise.race([ready,writerPending.then(()=>{throw Error('HELPER_CLOSED_BEFORE_ACTIVE_GATE');})]);
    const env=JSON.stringify(process.env),observed=await require('../../../extensions/headless-coordinator/launch.cjs').status(activityRoot,activityId,'active-owner');
    assert.equal(observed.helpers.activeRole,'coder');
    assert.equal(observed.l2Observation.activeWorkers[0].pid,local.state.helpers[0].pid);
    if(observed.going==='going')assert.equal(observed.l2Observation.activeWorkers[0].liveness,'alive');
    else {assert.equal(observed.going,'unknown');assert.ok(observed.l2Observation.activeWorkers[0].reason,'unproven generation must remain explicitly unknown');}
    assert.equal(JSON.stringify(process.env),env);
    socket.end('release');
   }
   const writer=await writerPending;
   const tree=local.state.helpers.at(-1)?.processTree;
   if(!['admission','spawn','stdin'].includes(mode)){assert.equal(tree.status,'clean');assert.ok(tree.nativeJob.empty&&tree.nativeJob.observerEnded);}
   if(!['success','abort','active'].includes(mode)) {
    assert.equal(writer.isError,true,mode+' must fail through registered SDK result');assert.equal(local.state.helperFailure,true);
    assert.ok(writer.details.runtimeFreshness);assert.ok(writer.content.some(c=>/Runtime freshness:/.test(c.text)));
    if(mode.startsWith('later-'))assert.match(writer.content[0].text,/incomplete/);
    if(mode.includes('guard'))assert.match(writer.content[0].text,/NO_FORCE_KILL_GUARD_UNATTESTED/);
    if(!['admission','spawn'].includes(mode))assert.match(writer.content[0].text,/partial assistant text/);
    if(mode==='stdin')assert.match(writer.content[0].text,/SUBAGENT_STDIN_FAILED/);
    if(mode==='spawn')assert.match(writer.content[0].text,/NATIVE_OWNERSHIP_REFUSED/);
    assert.equal((await drive(role('reviewer'),'reviewer-'+mode)).isError,true);
    assert.equal((await drive(role('planner'),'planner-'+mode)).isError,true);
    assert.ok(!local.state.succeeded.has('coder'));assert.ok(!local.state.launched.has('reviewer'));
   }
   else if(mode==='abort') {assert.equal(writer.isError,true);assert.match(writer.content[0].text,/aborted/);assert.equal(local.state.helperFailure,true);}
   else {
    assert.equal(writer.isError,false);assert.match(writer.content[0].text,/scope-bound/);assert.ok(writer.details.runtimeFreshness.sdkSha256);
    assert.equal(path.resolve(writer.details.runtimeFreshness.executable),process.execPath);assert.equal(writer.details.runtimeFreshness.launchRuntime,'node');
    assert.ok(local.state.succeeded.has('coder'));
    if(mode==='active')process.env.REPAIR05_CHILD_MODE='success';
    const review=await drive(role('reviewer'),'reviewer-success');assert.equal(review.isError,false);assert.match(review.content[0].text,/scope-bound/);
    assert.ok(local.state.succeeded.has('reviewer'));assert.equal(local.state.reviewerVerdict,'unknown','unstructured text is never a PASS');
   }
  }
  } catch(error){failures.push(mode+': '+error.message.slice(0,180));}
  finally {if(socket&&!socket.writableEnded)socket.end('release');if(writerPending)await writerPending;if(server)await new Promise(resolve=>server.close(resolve));}
 }
 assert.deepEqual(failures,[]);
 console.log('PASS registered SDK helper/result/L2: later-incomplete turns, missing/unloadable guard, valid guard, terminal/admission failures, scope and natural cancellation');
} finally {session?.dispose();if(originalNode===undefined)delete process.env.PI_NODE_PATH;else process.env.PI_NODE_PATH=originalNode;}

}

// Explicit opt-in composition of the existing normalRealBinding request/root
// contract with the real cold frozen stock host, stopping BEFORE any session.
// Only launchPrepared/process handoff, equal-byte frozen module location,
// transparent loader observations and a terminal session sentinel are seams.
async function normalPreparationPreSession() {
  const source = qualificationPhysical(process.argv[3]);
  const requestFile = qualificationPhysical(process.argv[4]);
  const root = qualificationPhysical(process.argv[5]);
  const request = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
  const preparationRoot = qualificationPhysical(path.dirname(requestFile));
  const initialEnvironment = JSON.parse(fs.readFileSync(path.join(root, 'preparer-environment.json'), 'utf8'));
  assert.equal(request.runDir, preparationRoot);
  assert.equal(request.sourceRoot, source);
  assert.equal(request.level, 3);
  assert.equal(request.rehearsal, 'health-only');
  assert.equal(process.env.OWNER929_PRESESSION_CHECKS, root);
  for (const [key, value] of Object.entries(initialEnvironment)) assert.equal(process.env[key], value);
  for (const key of ['PI_OWNER917_HEALTH_ORIGIN', 'PI_OWNER917_HEALTH_BINDING']) assert.equal(process.env[key], undefined);
  const names = ['normalprepare-pre-session.json', 'sentinel.stdout', 'sentinel.stderr',
    'sentinel.completion.json', 'frozen-pre-session.json'];
  const reserved = names.map(name => fs.openSync(path.join(root, name), 'wx', 0o600));
  const result = { outcome: 'UNKNOWN', actualhealth: false, productionRepair: false,
    preparationInvocations: 0, diagnosticChildren: 0, normalPreparationReachedHandoff: false,
    generatedConfigValidated: false, ordinaryPrelaunchChecks: false, originalOriginUnchanged: false,
    naturalChildClose: false, childQualified: false, deliberateNoHostRefusal: false,
    preparerSettled: false, noFalseStart: false,
    seams: ['launchPrepared replaces process handoff; no PS bridge',
      'equal-byte frozen scripts import, not copied CLI module location',
      'transparent DefaultResourceLoader observations; terminal createAgentSession sentinel'],
    wholeTreeClosure: 'not-certified; parent-only external closure gate' };
  let stage = 'setup', configBytes, originText;
  try {
    // Setup/static fixes are allowed before this sole invocation. No SDK or
    // loader warm-up, standalone qualifier, clock override or retry occurs.
    const { prepareCoordinator } = await import(pathToFileURL(path.join(source,
      'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
    const { spawn } = await import('node:child_process');
    const carrier = '(' + normalFrozenPreSessionChild.toString() + ')();';
    const started = Date.now();
    originText = JSON.stringify({ started, deadline: started + 300000 });
    process.env.PI_OWNER917_HEALTH_ORIGIN = originText; // set ONCE, never reset
    result.origin = JSON.parse(originText);
    stage = 'normal-preparation';
    result.preparationInvocations++;
    await prepareCoordinator(requestFile, { launchPrepared: async configPath => {
      result.normalPreparationReachedHandoff = true;
      stage = 'ordinary-prelaunch';
      qualificationPhysical(configPath);
      configBytes = fs.readFileSync(configPath);
      const generated = JSON.parse(configBytes.toString('utf8'));
      const scripts = path.join(generated.frozenRoot, 'agent/skills/headless-orchestration/scripts');
      const launch = await import(pathToFileURL(path.join(scripts, 'launch.mjs')).href);
      // Unchanged preparation's ordinary L3 selectedEnvironment recheck, then
      // launch()'s public checks in their production order, including elapsed
      // SDK/freshness/shared work. Do NOT invoke launch/startPreparedHost.
      Object.assign(process.env, launch.childEnvironment(generated));
      const { cfgPath, cfg } = launch.validateConfig(configPath);
      result.generatedConfigValidated = true;
      launch.validateStockHostScripts(cfg);
      Object.assign(process.env, launch.childEnvironment(cfg));
      await launch.validateHostSdk(cfg);
      await launch.admitSharedSelection(cfg);
      launch.validateSharedRuntime(cfg);
      const argvEntry = qualificationPhysical(path.join(cfg.runDir, 'host/orchestrate-host.mjs'));
      assert.equal(path.dirname(argvEntry), path.join(cfg.runDir, 'host'));
      // startPreparedHost's unchanged final public checks before its process
      // handoff. No normal host/CLI/bridge fallback exists in this test.
      launch.validateRuntimeFreshness(cfg);
      launch.validateSharedSelection(cfg);
      launch.validateSharedRuntime(cfg);
      result.ordinaryPrelaunchChecks = true;
      const implementation = qualificationPhysical(path.join(scripts, 'orchestrate-host.mjs'));
      const hostText = fs.readFileSync(implementation, 'utf8').replaceAll('\r\n', '\n');
      assert.ok(hostText.endsWith('if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runStockHost(process.argv[2]);\n'));
      assert.notEqual(pathToFileURL(implementation).href, pathToFileURL(argvEntry).href);
      // Recheck all FOUR byte-identical siblings before any child effects.
      assert.equal(launch.validateStockHostScripts(cfg).stockHostScripts, true);
      const candidateHost = fs.readFileSync(qualificationPhysical(path.join(source,
        'agent/skills/headless-orchestration/scripts/orchestrate-host.mjs')));
      const frozenHost = fs.readFileSync(implementation);
      assert.ok(candidateHost.equals(frozenHost) && frozenHost.equals(fs.readFileSync(argvEntry)));
      const { createHash } = await import('node:crypto');
      const boundInput = JSON.parse(fs.readFileSync(qualificationPhysical(cfg.healthOnlyBinding), 'utf8'));
      const hostMember = boundInput.files.filter(f => f.relative === 'agent/skills/headless-orchestration/scripts/orchestrate-host.mjs');
      assert.equal(hostMember.length, 1);
      assert.equal(hostMember[0].sha256, createHash('sha256').update(candidateHost).digest('hex'));
      result.candidateInputFrozenArgvBoundMember = true;
      assert.ok(fs.readFileSync(configPath).equals(configBytes));
      const env = launch.childEnvironment(cfg);
      assert.equal(env.PI_OWNER917_HEALTH_ORIGIN, originText);
      result.originalOriginUnchanged = true;
      result.diagnosticChildren++;
      stage = 'diagnostic-child';
      const completion = await new Promise(resolve => {
        let child, spawnError = false;
        try {
          child = spawn(cfg.nodeExe, ['--input-type=module', '--eval', carrier, argvEntry, cfgPath], {
            windowsHide: true, shell: false, detached: false, cwd: cfg.cwd, env,
            stdio: ['ignore', reserved[1], reserved[2]],
          });
        } catch { resolve({ code: null, signal: null, spawnError: true, naturalCloseJoined: false }); return; }
        child.once('error', () => { spawnError = true; });
        child.once('close', (code, signal) => resolve({ pid: child.pid, code,
          signal: signal == null ? null : 'present', spawnError, naturalCloseJoined: true }));
      });
      fs.writeFileSync(reserved[3], JSON.stringify(completion, null, 2) + '\n');
      result.naturalChildClose = completion.naturalCloseJoined && !completion.spawnError && completion.signal === null;
      if (result.naturalChildClose) {
        try {
          const diagnostic = JSON.parse(fs.readFileSync(path.join(root, names[4]), 'utf8'));
          result.childQualified = completion.code === 0 && diagnostic.outcome === 'PASS';
        } catch { /* absent/malformed publication is UNKNOWN, never success */ }
      }
      result.originalOriginUnchanged &&= process.env.PI_OWNER917_HEALTH_ORIGIN === originText && fs.readFileSync(configPath).equals(configBytes);
      result.deliberateNoHostRefusal = true;
      stage = 'enclosing-preparer-settlement';
      throw Error('NORMAL_PRE_SESSION_NO_HOST_HANDOFF');
    } });
    const failed = JSON.parse(fs.readFileSync(path.join(preparationRoot, 'failed.json'), 'utf8'));
    result.preparerFailure = { stage: failed.stage, code: failed.code, systemCode: failed.systemCode };
    result.preparerSettled = JSON.parse(fs.readFileSync(path.join(preparationRoot, 'preparer-completed.json'), 'utf8')).preparationSettled === true;
    result.noFalseStart = !['launch-admission-completed.json', 'run/dispatch.json', 'run/host-launch.json', 'run/started.json']
      .some(n => fs.existsSync(path.join(preparationRoot, n)));
    result.originalOriginUnchanged &&= process.env.PI_OWNER917_HEALTH_ORIGIN === originText;
    result.outcome = result.preparationInvocations === 1 && result.diagnosticChildren === 1 &&
      result.normalPreparationReachedHandoff && result.generatedConfigValidated && result.ordinaryPrelaunchChecks &&
      result.originalOriginUnchanged && result.candidateInputFrozenArgvBoundMember && result.naturalChildClose && result.childQualified &&
      result.deliberateNoHostRefusal && result.preparerSettled && result.noFalseStart &&
      failed.stage === 'host-launch' && failed.code === 'HOST_START_FAILED' && failed.systemCode === null ? 'PASS' : 'UNKNOWN';
  } catch { /* fixed stage only; no retained error text, stack or private data */ }
  finally {
    result.lastStage = stage;
    if (result.outcome !== 'PASS') process.exitCode = 1;
    try { fs.writeFileSync(reserved[0], JSON.stringify(result, null, 2) + '\n'); }
    finally { for (const fd of reserved) fs.closeSync(fd); }
  }
}

// Serialized unchanged as the fixed public --eval carrier. Self-contained:
// actual process.argv is [node, copied stock host, generated config]. Never
// import that argv entry: its CLI guard would run the REAL session factory.
async function normalFrozenPreSessionChild() {
  const { default: assert } = await import('node:assert/strict');
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const { createRequire } = await import('node:module');
  let fd, cfg, binding, originalBound, configBytes, loader, loaderOptions, sdk;
  const predicates = { generatedConfigValidated: false, frozenSdkAndDirectIndex: false,
    actualArgvCwdFourSiblings: false, safeUnequalImportLocation: false,
    realReloadEntered: false, realReloadReturned: false, hostOwnGetExtensions: false,
    returnedErrorsEmpty: false, preparedRegistration: false, inlineRegistration: false,
    stockObjectsAndOptions: false, bothOperationsSettled: false, exactRuntimeOptions: false,
    sentinelOnce: false, originalOriginUnchanged: false,
    boundStillValid: false, normalCatchFinally: false, noLaterEffects: false };
  const counts = { sdkLoads: 0, runtimeEntries: 0, runtimeReturns: 0, runtimeRejections: 0, loaderConstructions: 0, reloadEntries: 0, reloadReturns: 0,
    reloadRejections: 0, hostGetExtensions: 0, returnedErrors: null, sentinel: 0 };
  const result = { outcome: 'UNKNOWN', predicates, counts, actualhealth: false, productionRepair: false,
    excludedByTerminalSentinel: { realSessionFactory: 0, registeredCommand: 0, claim: 0, health: 0, modelDispatch: 0 },
    exclusionEvidence: 'unconditional nondelegating session sentinel; no registered callback invoked',
    mirror: 'not-read; unchanged host may create only fresh empty header before sentinel',
    wholeTreeClosure: 'not-certified; owning parent joins direct child' };
  // Fixed public causal predicates, independent of acceptance predicates.
  const causal = result.causal = {
    loadSdkEntryCaptured: false, afterSdkImportCaptured: false,
    realReloadEntryCaptured: false, realReloadReturnCaptured: false,
    boundValidAtLoadSdkEntry: false, boundValidAfterActualSdkImport: false,
    boundValidAtRealReloadEntry: false, boundValidAtRealReloadReturn: false,
    boundExpiredAtRealReloadEntry: false,
    originalOriginAtLoadSdkEntry: false, originalOriginAfterActualSdkImport: false,
    originalOriginAtRealReloadEntry: false, originalOriginAtRealReloadReturn: false,
    returnedSingleErrorAtDeclaredIndex: false, exactPublicBindingRefusal: false,
    conclusion: 'UNKNOWN' };
  let observedRuntime;
  let stage = 'setup';
  const sentinel = Error('NORMAL_FROZEN_PRE_SESSION_SENTINEL');
  const originText = process.env.PI_OWNER917_HEALTH_ORIGIN;
  const argv = process.argv, argvText = JSON.stringify(argv), cwd = process.cwd(), now = Date.now;
  const stdout = process.stdout.write, stderr = process.stderr.write;
  try {
    const physical = input => {
      const p = path.resolve(input);
      for (let a = p;; a = path.dirname(a)) {
        const s = fs.lstatSync(a);
        assert.ok(!s.isSymbolicLink() && (!s.isFile() || s.nlink === 1));
        if (path.dirname(a) === a) break;
      }
      assert.equal(fs.realpathSync.native(p), p);
      return p;
    };
    const root = physical(process.env.OWNER929_PRESESSION_CHECKS);
    const output = physical(path.join(root, 'frozen-pre-session.json'));
    assert.equal(fs.statSync(output).size, 0); // parent reserved BEFORE preparation
    fd = fs.openSync(output, 'r+');
    assert.equal(argv.length, 3);
    const configPath = physical(argv[2]);
    configBytes = fs.readFileSync(configPath);
    cfg = JSON.parse(configBytes.toString('utf8'));
    const scripts = path.join(cfg.frozenRoot, 'agent/skills/headless-orchestration/scripts');
    const implementation = physical(path.join(scripts, 'orchestrate-host.mjs'));
    assert.equal(argv[1], path.join(cfg.runDir, 'host/orchestrate-host.mjs'));
    assert.equal(cwd, cfg.cwd);
    const hostText = fs.readFileSync(implementation, 'utf8').replaceAll('\r\n', '\n');
    assert.ok(hostText.endsWith('if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runStockHost(process.argv[2]);\n'));
    assert.notEqual(pathToFileURL(implementation).href, pathToFileURL(physical(argv[1])).href);
    predicates.safeUnequalImportLocation = true;
    for (const name of ['launch.mjs', 'orchestrate-host.mjs', 'host-context.cjs', 'host-dispatch.mjs']) {
      assert.ok(fs.readFileSync(physical(path.join(cfg.runDir, 'host', name)))
        .equals(fs.readFileSync(physical(path.join(scripts, name)))));
    }
    predicates.actualArgvCwdFourSiblings = true;
    assert.equal(cfg.sdkEntry, path.join(cfg.frozenRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js'));
    const pkg = JSON.parse(fs.readFileSync(physical(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/package.json')), 'utf8'));
    assert.deepEqual(pkg.pi.extensions, ['./src/index.ts']);
    assert.equal(cfg.extension, path.resolve(cfg.frozenRoot, 'pi-orchestrator-extension', pkg.pi.extensions[0]));
    predicates.frozenSdkAndDirectIndex = true;
    binding = createRequire(pathToFileURL(implementation))(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/health-only-binding.cjs'));
    originalBound = JSON.parse(originText);
    const b = JSON.parse(fs.readFileSync(physical(cfg.healthOnlyBinding), 'utf8'));
    assert.deepEqual(b.bound, originalBound);
    binding.checkBound(originalBound);
    // This import URL is deliberately different from actual argv entry. All
    // equal-byte/guard checks above precede importing ANY host implementation.
    stage = 'stock-host';
    const { runStockHost } = await import(pathToFileURL(implementation).href);
    // DEFAULT validateConfig and all DEFAULT shared admissions retained.
    await runStockHost(configPath, { loadSdk: async entry => {
      causal.loadSdkEntryCaptured = true;
      causal.boundValidAtLoadSdkEntry = Date.now() >= originalBound.started && Date.now() < originalBound.deadline;
      causal.originalOriginAtLoadSdkEntry = process.env.PI_OWNER917_HEALTH_ORIGIN === originText && JSON.stringify(originalBound) === originText;
      counts.sdkLoads++;
      predicates.generatedConfigValidated = true; // default validator returned
      assert.equal(entry, cfg.sdkEntry);
      sdk = await import(pathToFileURL(entry).href); // sole SDK import selection
      causal.afterSdkImportCaptured = true;
      causal.boundValidAfterActualSdkImport = Date.now() >= originalBound.started && Date.now() < originalBound.deadline;
      causal.originalOriginAfterActualSdkImport = process.env.PI_OWNER917_HEALTH_ORIGIN === originText && JSON.stringify(originalBound) === originText;
      function ObservedLoader(...args) {
        counts.loaderConstructions++;
        loaderOptions = args[0];
        loader = new sdk.DefaultResourceLoader(...args);
        const reload = loader.reload, getExtensions = loader.getExtensions;
        loader.reload = async function(...a) {
          causal.realReloadEntryCaptured = true;
          causal.boundValidAtRealReloadEntry = Date.now() >= originalBound.started && Date.now() < originalBound.deadline;
          causal.boundExpiredAtRealReloadEntry = Date.now() >= originalBound.deadline;
          causal.originalOriginAtRealReloadEntry = process.env.PI_OWNER917_HEALTH_ORIGIN === originText && JSON.stringify(originalBound) === originText;
          counts.reloadEntries++; predicates.realReloadEntered = true;
          try {
            const value = await reload.apply(this, a);
            causal.realReloadReturnCaptured = true;
            causal.boundValidAtRealReloadReturn = Date.now() >= originalBound.started && Date.now() < originalBound.deadline;
            causal.originalOriginAtRealReloadReturn = process.env.PI_OWNER917_HEALTH_ORIGIN === originText && JSON.stringify(originalBound) === originText;
            counts.reloadReturns++; predicates.realReloadReturned = true;
            return value;
          } catch (error) { counts.reloadRejections++; throw error; }
        };
        loader.getExtensions = function(...a) {
          const value = getExtensions.apply(this, a);
          if (predicates.realReloadReturned) {
            counts.hostGetExtensions++; predicates.hostOwnGetExtensions = true;
            // Public LoadExtensionsResult.errors[].error is string; SDK loader
            // spells this exact wrapper. Compare ONLY this fixed literal/path;
            // never retain, serialize or inspect any other error content.
            try {
              counts.returnedErrors = value.errors.length;
              causal.returnedSingleErrorAtDeclaredIndex = value.errors.length === 1 && value.errors[0].path === cfg.extension;
              causal.exactPublicBindingRefusal = value.errors.length === 1 &&
                value.errors[0].error === 'Failed to load extension: HEALTH_ONLY_PREPARATION_BINDING_REFUSED';
              predicates.returnedErrorsEmpty = value.errors.length === 0;
              const direct = value.extensions[0], inline = value.extensions[1];
              predicates.preparedRegistration = value.extensions.length === 2 && direct?.path === cfg.extension && direct?.resolvedPath === cfg.extension &&
                JSON.stringify([...direct.commands.keys()]) === '["orchestrate"]' && JSON.stringify([...direct.tools.keys()]) === '["orchestrate"]' &&
                JSON.stringify([...direct.handlers.keys()]) === '["input","tool_call","user_bash","session_start"]' && [...direct.handlers.values()].every(h => h.length === 1) &&
                value.runtime.pendingProviderRegistrations.length === 0 && value.runtime.pendingNativeProviderRegistrations.length === 0;
              predicates.inlineRegistration = value.extensions.length === 2 && inline?.path === '<inline:1>' && inline?.resolvedPath === '<inline:1>' &&
                inline.commands.size === 0 && inline.tools.size === 0 && inline.handlers.size === 1 && inline.handlers.get('input')?.length === 1;
            } catch { /* observation cannot alter actual result/rejection */ }
          }
          return value;
        };
        return loader;
      }
      const ObservedModelRuntime = { create: async function(...args) {
        counts.runtimeEntries++;
        try {
          const o = args[0];
          predicates.exactRuntimeOptions = args.length === 1 &&
            JSON.stringify(Object.keys(o)) === '["allowModelNetwork","authPath","modelsPath","modelsStorePath"]' &&
            o.allowModelNetwork === false && o.authPath === path.join(cfg.runDir, 'runtime/agent/auth.json') &&
            o.modelsPath === path.join(cfg.runDir, 'runtime/agent/models.json') && o.modelsStorePath === path.join(cfg.runDir, 'runtime/agent/models-store.json');
        } catch { /* observations never replace SDK settlement */ }
        try {
          const value = await Reflect.apply(sdk.ModelRuntime.create, sdk.ModelRuntime, args);
          observedRuntime = value; counts.runtimeReturns++; return value;
        } catch (error) { counts.runtimeRejections++; throw error; }
      } };
      return { ...sdk, ModelRuntime: ObservedModelRuntime, DefaultResourceLoader: ObservedLoader, createAgentSession: async options => {
        counts.sentinel++;
        // Observation itself cannot bypass the unconditional sentinel throw.
        try {
          predicates.bothOperationsSettled = counts.runtimeEntries === 1 && counts.runtimeReturns === 1 && counts.runtimeRejections === 0 &&
            counts.reloadEntries === 1 && counts.reloadReturns === 1 && counts.reloadRejections === 0;
          predicates.stockObjectsAndOptions = options.modelRuntime === observedRuntime && options.resourceLoader === loader && options.settingsManager === loaderOptions.settingsManager &&
            options.modelRuntime instanceof sdk.ModelRuntime && options.cwd === cfg.cwd && options.agentDir === loaderOptions.agentDir &&
            loaderOptions.cwd === cfg.cwd && loaderOptions.additionalExtensionPaths.length === 1 && loaderOptions.additionalExtensionPaths[0] === cfg.extension &&
            loaderOptions.extensionFactories.length === 1 && typeof loaderOptions.extensionsOverride === 'function' &&
            options.model?.provider === cfg.provider && options.model?.id === cfg.model && options.thinkingLevel === cfg.thinkingLevel &&
            JSON.stringify(options.tools) === '["orchestrate","read","grep","find","ls"]';
        } catch { /* unconditional terminal refusal, never delegate */ }
        throw sentinel;
      } };
    } });
    stage = 'fixed-results';
    predicates.sentinelOnce = counts.sentinel === 1;
    const failed = JSON.parse(fs.readFileSync(path.join(cfg.runDir, 'failed.json'), 'utf8'));
    const launchFailed = JSON.parse(fs.readFileSync(path.join(cfg.runDir, 'launch-failed.json'), 'utf8'));
    result.startupFailure = { stage: failed.stage, code: failed.code, systemCode: failed.systemCode };
    predicates.normalCatchFinally = failed.stage === 'session-create' && failed.code === 'HOST_SESSION_CREATE_FAILED' && failed.systemCode === null &&
      launchFailed.stage === failed.stage && launchFailed.code === failed.code && launchFailed.systemCode === null &&
      process.stdout.write === stdout && process.stderr.write === stderr;
    predicates.noLaterEffects = !['started.json', 'command-result.json', 'latest-orchestrate-result.json', 'command-returned.json', 'completion.json', 'health-only-consumed.json']
      .some(n => fs.existsSync(path.join(cfg.runDir, n))) && fs.readdirSync(path.join(cfg.runDir, 'runtime/runs')).length === 0;
    predicates.originalOriginUnchanged = process.env.PI_OWNER917_HEALTH_ORIGIN === originText &&
      JSON.stringify(process.argv) === argvText && process.argv === argv && process.cwd() === cwd && Date.now === now && fs.readFileSync(configPath).equals(configBytes);
    // Fresh full-membership production validation, never synthetic authority.
    stage = 'final-original-binding';
    const finalPrepared = binding.preparedSession(cfg.frozenRoot);
    assert.ok(finalPrepared);
    const finalBinding = finalPrepared.initial;
    const prepared = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.runDir), 'prepared.json'), 'utf8'));
    assert.deepEqual(finalBinding.files, prepared.freeze.files.filter(f => !/(?:^|\/)native\//.test(f.relative)));
    assert.equal(finalBinding.files.length, 127);
    assert.deepEqual(finalBinding.bound, originalBound);
    binding.checkBound(originalBound);
    predicates.boundStillValid = true;
    result.outcome = Object.values(predicates).every(Boolean) && counts.sdkLoads === 1 && counts.loaderConstructions === 1 &&
      counts.reloadEntries === 1 && counts.reloadReturns === 1 && counts.reloadRejections === 0 && counts.hostGetExtensions === 1 && counts.sentinel === 1 ? 'PASS' : 'UNKNOWN';
  } catch { /* fixed predicates/stage only; no exception text or invented cause */ }
  finally {
    result.lastStage = stage;
    if (causal.loadSdkEntryCaptured && causal.afterSdkImportCaptured && causal.realReloadEntryCaptured && causal.realReloadReturnCaptured &&
      causal.originalOriginAtLoadSdkEntry && causal.originalOriginAfterActualSdkImport && causal.originalOriginAtRealReloadEntry &&
      causal.originalOriginAtRealReloadReturn && predicates.originalOriginUnchanged && Date.now === now &&
      causal.boundExpiredAtRealReloadEntry && !causal.boundValidAtRealReloadEntry &&
      causal.returnedSingleErrorAtDeclaredIndex && causal.exactPublicBindingRefusal &&
      counts.reloadEntries === 1 && counts.reloadReturns === 1 && counts.reloadRejections === 0 && counts.hostGetExtensions === 1)
      causal.conclusion = 'original-bound-already-expired-at-reload-entry; direct-index-public-binding-refusal';
    result.interval = counts.reloadRejections ? 'reload-rejection' : !predicates.realReloadReturned ? 'before-reload-return' :
      !predicates.hostOwnGetExtensions ? 'post-reload-admission-interval' : !predicates.returnedErrorsEmpty ? 'returned-load-errors' :
      !predicates.sentinelOnce ? 'mirror-or-pre-session-setup-possible' : 'terminal-session-sentinel';
    if (result.outcome !== 'PASS') process.exitCode = 1;
    try { if (fd !== undefined) fs.writeFileSync(fd, JSON.stringify(result, null, 2) + '\n'); }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
}
