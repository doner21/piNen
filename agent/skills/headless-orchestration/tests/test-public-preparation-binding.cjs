'use strict';
// Finite SOURCE component only. No SDK import, admission success, model/session
// fixture, service, native executable or child process. Actual public source
// seams stop at SDK/package boundaries; they cannot certify launch success.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createHash, randomUUID } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const [sourceRoot, beforeRoot, scratch] = process.argv.slice(2).map(p => path.resolve(p));
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const workerPath = 'pi-orchestrator-extension/src/worker-launch.ts';
const runtimePath = 'agent/extensions/lib/runtime-freshness.cjs';
const launchPath = 'agent/extensions/headless-coordinator/launch.cjs';
const preparePath = 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs';
const worker = read(sourceRoot, workerPath), before = read(beforeRoot, workerPath);
const preparer = read(sourceRoot, preparePath);
const deny = () => { throw Error('COMPONENT_CAPABILITY_DENIED'); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function physical(p) {
  assert.ok(path.isAbsolute(p));
  for (let q = p;; q = path.dirname(q)) {
    const s = fs.lstatSync(q); assert.ok(!s.isSymbolicLink() && (!s.isFile() || s.nlink === 1));
    if (path.dirname(q) === q) break;
  }
  assert.equal(fs.realpathSync.native(p), p); return p;
}
physical(sourceRoot); physical(beforeRoot); physical(scratch);
for (const p of [process.env.HOME, process.env.USERPROFILE, process.env.APPDATA, process.env.TEMP, process.env.TMP, process.env.TMPDIR, path.dirname(process.env.PSModuleAnalysisCachePath)]) physical(p);
assert.ok(path.isAbsolute(process.env.PSModuleAnalysisCachePath));
function runtimeModule(filesystem = fs) {
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, process, Buffer,
    require(id) {
      if (id === 'node:fs') return filesystem;
      if (id.startsWith('node:')) return require(id);
      if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue: deny };
      return deny();
    } });
  vm.runInContext(read(sourceRoot, runtimePath), context, { filename: runtimePath });
  return { runtime: module.exports, context };
}
const { runtime, context: runtimeContext } = runtimeModule();
const root = path.join(scratch, 'pi-headless-' + randomUUID());
fs.mkdirSync(root);
for (const rel of ['home/roaming', 'home/config', 'home/data', 'cache', 'run/runtime/agent']) fs.mkdirSync(path.join(root, rel), { recursive: true });
const agentDir = path.join(root, 'run/runtime/agent');
fs.writeFileSync(path.join(agentDir, 'settings.json'), '{"retry":{"enabled":false}}');
fs.writeFileSync(path.join(agentDir, 'models.json'), '{}');
const ambientCache = path.join(scratch, 'UNKNOWN-INHERITED-CACHE-NOT-TO-BE-INSPECTED');
const ambient = { ...process.env, PI_CODING_AGENT_DIR: path.join(scratch, 'NOT-TO-BE-READ'), PSModuleAnalysisCachePath: ambientCache };
function outerEnvironment(selectedRoot = root) {
  const module = { exports: {} };
  vm.runInNewContext(read(sourceRoot, launchPath), { module, exports: module.exports, __dirname: path.join(sourceRoot, path.dirname(launchPath)),
    process: { ...process, env: ambient }, Buffer,
    require(id) {
      if (id.endsWith('runtime-freshness.cjs')) return runtime;
      if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue: deny };
      if (id === 'node:child_process') return { spawn: deny };
      if (id === 'node:worker_threads') return { Worker: deny };
      return id.startsWith('node:') ? require(id) : deny();
    } }, { filename: launchPath });
  return module.exports.outerEnvironment(selectedRoot);
}
let failures = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => console.log('PASS ' + name), error => {
    failures.push(name + ': ' + error.message); console.log('FAIL ' + name + ': ' + error.message);
  });
}
(async () => {
  const selected = { ...outerEnvironment(), PI_CODING_AGENT_DIR: agentDir,
    PSModuleAnalysisCachePath: path.join(physical(path.join(root, 'cache')), 'ModuleAnalysisCache') };
  await check('owned cache ignores unknown ambient path; explicit generated selection', () => {
    const produced = outerEnvironment();
    assert.equal(produced.PI_CODING_AGENT_DIR, agentDir);
    assert.equal(produced.PSModuleAnalysisCachePath, path.join(physical(path.join(root, 'cache')), 'ModuleAnalysisCache'));
    assert.ok(!fs.existsSync(ambientCache)); // OWN nonexistent sentinel, never a private inherited path.
  });
  // Actual exported boundaries, with every filesystem method traced. Delegate
  // only to fresh OWN fixtures (plus ancestor metadata required by physical).
  const inspections = [];
  function trace(method, args) {
    inspections.push({ method, file: args[0] });
    const file = path.resolve(args[0]);
    const relative = path.relative(scratch, file);
    const inside = !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
    const ancestor = path.relative(file, scratch);
    assert.ok(inside || (['lstatSync', 'realpathSync', 'realpathSync.native'].includes(method)
      && !ancestor.startsWith('..' + path.sep) && ancestor !== '..' && !path.isAbsolute(ancestor)), 'fixture-only filesystem delegation');
  }
  const tracedFs = new Proxy(fs, { get(target, key) {
    const value = target[key];
    if (typeof value !== 'function') return value;
    const wrapped = (...args) => { trace(key, args); return value(...args); };
    if (key === 'realpathSync') wrapped.native = (...args) => { trace('realpathSync.native', args); return value.native(...args); };
    return wrapped;
  } });
  const traced = runtimeModule(tracedFs).runtime;
  function fixture(omit, linked) {
    const base = path.join(scratch, 'pi-headless-' + randomUUID());
    for (const rel of ['home/roaming', 'cache', 'run/runtime/agent']) fs.mkdirSync(path.join(base, rel), { recursive: true });
    const dir = path.join(base, 'run/runtime/agent');
    for (const name of ['settings.json', 'models.json']) if (name !== omit) {
      fs.writeFileSync(path.join(dir, name), '{}');
      if (name === linked) fs.linkSync(path.join(dir, name), path.join(base, 'owned-link-' + name));
    }
    return { base, dir, env: { PI_CODING_AGENT_DIR: dir, PI_OFFLINE: '1', HOME: path.join(base, 'home'),
      USERPROFILE: path.join(base, 'home'), PSModuleAnalysisCachePath: path.join(base, 'cache/ModuleAnalysisCache') } };
  }
  const fixtures = [fixture(), fixture('settings.json'), fixture('models.json')];
  const mappingFailures = [];
  let refusedMappings = 0;
  for (const f of fixtures) for (const key of ['PI_CODING_AGENT_DIR', 'PI_OFFLINE', 'HOME', 'USERPROFILE', 'PSModuleAnalysisCachePath']) {
    const contradictory = key === 'PI_OFFLINE' ? '0' : key === 'PI_CODING_AGENT_DIR'
      ? path.join(scratch, 'pi-headless-' + randomUUID(), 'run/runtime/agent') : path.join(f.base, 'contradictory');
    for (const [variant, value] of [['missing', undefined], ['malformed', 1], ['contradictory', contradictory]]) {
      const env = { ...f.env }; if (variant === 'missing') delete env[key]; else env[key] = value;
      for (const boundary of ['validator', 'worker']) {
        inspections.length = 0;
        let caught;
        try {
          if (boundary === 'validator') traced.validateCoordinatorEnvironment(f.base, env);
          else traced.workerPreparationInputs(env, deny, ambient);
        } catch (error) { caught = error; }
        const label = [path.basename(f.base), key, variant, boundary].join('/');
        if (!caught || !/PUBLIC_(PREPARATION_ENVIRONMENT_DIVERGED|AGENT_DIRECTORY_MAPPING_REQUIRED)/.test(caught.message) || inspections.length) {
          mappingFailures.push(label + ': ' + (caught?.message || 'DID_NOT_REFUSE') + '; inspections=' + inspections.length);
        } else refusedMappings++;
      }
    }
  }
  await check('complete generated mapping refuses BEFORE ALL filesystem inspection (90 actual boundary cases)', () => {
    assert.deepEqual(mappingFailures, [], mappingFailures.join('\n'));
    assert.equal(refusedMappings, 90);
  });
  await check('pure root/type refusal and all generated nonstring types precede IO', () => {
    const f = fixtures[0];
    for (const badRoot of [undefined, null, 1, {}, '', 'relative-root', f.base + '\0']) {
      inspections.length = 0;
      assert.throws(() => traced.validateCoordinatorEnvironment(badRoot, f.env), /RUNTIME_ABSOLUTE_PATH_REQUIRED/);
      assert.equal(inspections.length, 0);
    }
    for (const key of Object.keys(f.env)) for (const value of [null, false, [], {}, new String(f.env[key])]) {
      inspections.length = 0;
      assert.throws(() => traced.validateCoordinatorEnvironment(f.base, { ...f.env, [key]: value }), /PUBLIC_PREPARATION_ENVIRONMENT_DIVERGED/);
      assert.equal(inspections.length, 0);
    }
  });
  await check('matching generated mapping preserves paths/options; missing and linked inputs retain physical errors', () => {
    const f = fixtures[0];
    inspections.length = 0;
    const accepted = traced.validateCoordinatorEnvironment(f.base, f.env);
    assert.ok(inspections.length > 0);
    assert.equal(accepted.agentDir, f.dir);
    assert.equal(accepted.settingsPath, path.join(f.dir, 'settings.json'));
    assert.equal(accepted.modelsPath, path.join(f.dir, 'models.json'));
    assert.equal(accepted.authPath, path.join(f.dir, 'auth.json'));
    assert.equal(accepted.modelsStorePath, path.join(f.dir, 'public-models-store.json'));
    assert.equal(accepted.allowModelNetwork, false); assert.equal(accepted.refreshOnCreate, false);
    assert.equal(JSON.stringify(traced.workerPreparationInputs(f.env, deny, ambient)), JSON.stringify(accepted));
    assert.equal(JSON.stringify(traced.coordinatorPreparationInputs(f.base)), JSON.stringify(accepted));
    for (const broken of [...fixtures.slice(1), fixture(undefined, 'settings.json'), fixture(undefined, 'models.json')]) {
      for (const call of [() => traced.validateCoordinatorEnvironment(broken.base, broken.env),
        () => traced.workerPreparationInputs(broken.env, deny, ambient), () => traced.coordinatorPreparationInputs(broken.base)]) {
        inspections.length = 0;
        assert.throws(call, broken === fixtures[1] || broken === fixtures[2] ? /ENOENT/ : /RUNTIME_LINK_REFUSED/);
        assert.ok(inspections.length > 0);
      }
    }
    // A junction is entirely OWN and never followed by the validator. Cache
    // physical validation must survive the new pure mapping boundary too.
    const linkedCache = fixture();
    fs.renameSync(path.join(linkedCache.base, 'cache'), path.join(linkedCache.base, 'owned-cache-target'));
    fs.symlinkSync(path.join(linkedCache.base, 'owned-cache-target'), path.join(linkedCache.base, 'cache'), process.platform === 'win32' ? 'junction' : 'dir');
    inspections.length = 0;
    assert.throws(() => traced.validateCoordinatorEnvironment(linkedCache.base, linkedCache.env), /RUNTIME_LINK_REFUSED/);
    assert.ok(inspections.some(i => i.file === path.join(linkedCache.base, 'cache')));
  });
  await check('outer environment remains usable BEFORE settings/models creation', () => {
    const produced = outerEnvironment(fixtures[1].base);
    assert.equal(produced.PI_CODING_AGENT_DIR, fixtures[1].dir);
    assert.equal(produced.PSModuleAnalysisCachePath, fixtures[1].env.PSModuleAnalysisCachePath);
  });
  await check('ordinary four-field comparison, identical string expansion, absolute overrides and nonstring refusal', () => {
    const ordinaryDir = physical(path.join(root, 'home'));
    const defaults = { HOME: path.join(root, 'ordinary-home'), USERPROFILE: path.join(root, 'ordinary-profile'), APPDATA: path.join(root, 'ordinary-roaming') };
    let lookups = 0;
    const getOrdinary = () => { lookups++; return ordinaryDir; };
    function ordinary(env, inherited) {
      const result = traced.workerPreparationInputs(env, getOrdinary, inherited);
      assert.equal(result.agentDir, ordinaryDir); assert.equal(result.allowModelNetwork, false);
      assert.equal(result.authPath, path.join(ordinaryDir, 'auth.json')); assert.equal(result.modelsPath, path.join(ordinaryDir, 'models.json'));
      assert.equal(result.refreshOnCreate, undefined); assert.equal(result.modelsStorePath, undefined); assert.equal(result.settingsPath, undefined);
    }
    ordinary({ ...defaults }, defaults); assert.equal(lookups, 1);
    for (const value of ['', 'relative-agent', '~/agent']) {
      const env = { ...defaults, PI_CODING_AGENT_DIR: value };
      ordinary(env, { ...env });
    }
    assert.equal(lookups, 4);
    // HOME alone does not establish generated intent.
    const homeOnly = { ...defaults, HOME: selected.HOME };
    ordinary(homeOnly, { ...homeOnly }); assert.equal(lookups, 5);
    ordinary({ PI_CODING_AGENT_DIR: ordinaryDir, HOME: selected.HOME }, defaults); assert.equal(lookups, 5);
    const divergent = [];
    for (const key of ['PI_CODING_AGENT_DIR', 'HOME', 'USERPROFILE', 'APPDATA']) {
      divergent.push({ ...defaults, [key]: 'unsupported-different-default' });
      const withRelative = { ...defaults, PI_CODING_AGENT_DIR: '~/agent' };
      divergent.push([{ ...withRelative, [key]: 'divergent' }, withRelative]);
      if (key !== 'PI_CODING_AGENT_DIR') { const missing = { ...defaults }; delete missing[key]; divergent.push(missing); }
    }
    for (const entry of divergent) {
      const [env, inherited] = Array.isArray(entry) ? entry : [entry, defaults];
      inspections.length = 0; const count = lookups;
      assert.throws(() => traced.workerPreparationInputs(env, getOrdinary, inherited), /PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED/);
      assert.equal(inspections.length, 0); assert.equal(lookups, count);
    }
    for (const value of [null, false, 1, [], {}, new String(ordinaryDir)]) for (const identical of [true, false]) {
      const env = { ...defaults, PI_CODING_AGENT_DIR: value };
      inspections.length = 0; const count = lookups;
      assert.throws(() => traced.workerPreparationInputs(env, getOrdinary, identical ? { ...env } : defaults), /PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED/);
      assert.equal(inspections.length, 0); assert.equal(lookups, count);
    }
  });
  let inputs;
  await check('actual worker settings boundary uses selected canonical directory without ambient getAgentDir', async () => {
    // Exact preparation statements AFTER shared admission and BEFORE the first
    // SDK input boundary. Admission itself is neither invoked nor fabricated.
    const start = worker.indexOf('  // Snapshot the selected command environment once,');
    const oldStart = worker.indexOf("  // Use Pi's own effective launcher configuration root.");
    const end = worker.indexOf('  assertWorkerRetryDisabled(settingsManager);', start < 0 ? oldStart : start);
    assert.ok(end > 0 && (start >= 0 || oldStart >= 0));
    const code = worker.slice(start < 0 ? oldStart : start, end);
    const stop = Error('INERT_SETTINGS_BOUNDARY'); let captured;
    const command = { command: process.execPath, argsPrefix: ['public-cli-not-executed'], env: { ...selected } };
    const run = vm.runInNewContext('(async () => {' + stripTypeScriptTypes(code) + '})', {
      command, input: { cwd: root }, process: { env: ambient },
      workerPreparationInputs: runtime.workerPreparationInputs,
      getAgentDir() { throw Error('AMBIENT_SDK_DIRECTORY_LOOKUP_ATTEMPTED'); },
      SettingsManager: { create(cwd, dir) { captured = { cwd, dir }; throw stop; } }
    });
    await assert.rejects(run(), e => e === stop);
    assert.deepEqual(captured, { cwd: root, dir: agentDir });
    assert.equal(JSON.stringify(command.env), JSON.stringify(selected));
    inputs = runtime.workerPreparationInputs(command.env, deny, ambient);
    assert.equal(inputs.settingsPath, path.join(agentDir, 'settings.json'));
  });
  await check('actual worker/preparer ModelRuntime call arguments identical; inert capture only', async () => {
    // Independent argument seam: the beforeimage's inline options need no
    // successful SettingsManager return. Candidate inputs use the real helper.
    const prepared = runtime.coordinatorPreparationInputs?.(root) || {};
    const { agentDir: _dir, settingsPath: _settings, ...modelInputs } = prepared;
    const captured = [];
    const ModelRuntime = { create(options) { captured.push(options); throw stop; } };
    const stop = Error('INERT_MODEL_RUNTIME_BOUNDARY');
    // Evaluate the exact production call statement, not a successful SDK stand-in.
    for (const [text, name] of [[worker, 'modelRuntime'], [preparer, 'metadataRuntime']]) {
      const match = text.match(new RegExp('const ' + name + ' = await (?:sdk\\.)?ModelRuntime\\.create\\([\\s\\S]*?\\);'));
      assert.ok(match);
      const run = vm.runInNewContext('(async()=>{' + match[0] + '})', { ModelRuntime, sdk: { ModelRuntime }, modelInputs, agentDir, runDir: path.join(root, 'run'), path });
      await assert.rejects(run(), e => e === stop);
    }
    assert.deepEqual(captured[0], captured[1]);
    assert.deepEqual(captured[0], { authPath: path.join(agentDir, 'auth.json'), modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'public-models-store.json'), allowModelNetwork: false, refreshOnCreate: false });
    assert.equal(fs.existsSync(path.join(agentDir, 'auth.json')), false);
    assert.equal(fs.existsSync(path.join(agentDir, 'public-models-store.json')), false);
    assert.match(preparer, /coordinatorPreparationInputs\(root\)/);
    assert.match(preparer, /validateCoordinatorEnvironment\(root, env\)/);
    assert.match(preparer, /env: selectedEnvironment\(\)/);
  });
  await check('final actual worker environment expression preserves selected cache, not ambient overlay', () => {
    const start = worker.indexOf('    const baseSpawnOptions: SpawnOptions = {');
    const envStart = worker.indexOf('      env: {', start) + '      env: '.length;
    const envEnd = worker.indexOf('\n      stdio:', envStart);
    const literal = worker.slice(envStart, envEnd).replace(/,\s*$/, '');
    const result = vm.runInNewContext('(' + literal + ')', { command: { env: selected }, process: { env: ambient },
      workerRunId: 'identity-only', phaseResult: { launchId: 'identity-only' }, confinedCheck: undefined,
      testPolicy: { file: path.join(scratch, 'unexecuted-policy'), sha256: 'identity-only' }, noOutputPhaseRoot: scratch, noOutputAlarmAckRoot: scratch, path });
    assert.equal(result.PI_CODING_AGENT_DIR, agentDir);
    assert.equal(result.PSModuleAnalysisCachePath, selected.PSModuleAnalysisCachePath);
    assert.equal(result.HOME, selected.HOME);
    for (const key of ['PI_SESSION_ID', 'PI_SESSION_FILE', 'NODE_OPTIONS']) assert.equal(result[key], undefined);
  });
  await check('unsupported selection refuses; ordinary explicit policy retains catalogue restoration', () => {
    assert.throws(() => runtime.workerPreparationInputs({ HOME: root }, deny, { HOME: 'different' }), /PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED/);
    assert.throws(() => runtime.workerPreparationInputs({ ...selected, PSModuleAnalysisCachePath: ambientCache }, deny, ambient), /PUBLIC_PREPARATION_ENVIRONMENT_DIVERGED/);
    const ordinary = runtime.workerPreparationInputs({ PI_CODING_AGENT_DIR: physical(path.join(root, 'home')) }, deny, ambient);
    assert.equal(ordinary.refreshOnCreate, undefined); assert.equal(ordinary.modelsStorePath, undefined);
    assert.equal(ordinary.allowModelNetwork, false);
  });
  await check('actual freeze copy seam preserves selected opaque bytes/destination; existing freshness covers selected identity', () => {
    const bytes = Buffer.from('opaque NONEXECUTABLE component asset bytes');
    const sourceSha256 = digest(Buffer.from('opaque literal-source identity A'));
    const relative = 'pi-orchestrator-extension/native/.build/windows-job-observer-' + sourceSha256 + '.exe';
    const observer = { source: { sha256: sourceSha256 }, helper: { relative, bytes, sha256: digest(bytes) } };
    const frozenRoot = path.join(root, 'frozen');
    const begin = preparer.indexOf('  const revision = runGit(');
    const end = preparer.indexOf('  const sdkRequire = createRequire(', begin);
    assert.ok(begin > 0 && end > begin);
    vm.runInNewContext(preparer.slice(begin, end), { request: { sourceRoot }, runtime: {}, frozenRoot, fs, path,
      runGit: (_root, args) => args[0] === 'rev-parse' ? 'a'.repeat(40) : ['agent/shared-login/patches/runtime-policy.json'],
      pinnedFile: (_root, _revision, relative) => ({ relative, bytes: Buffer.from('{}') }), pinnedObserver: () => observer });
    assert.deepEqual(fs.readFileSync(path.join(frozenRoot, relative)), bytes);
    // Isolate only the new asset contribution to sourceIdentity. The existing
    // broad source hash is opaque and unchanged: never inspect held bodies.
    vm.runInContext('artifactHash = () => "opaque-existing-source-hash";', runtimeContext);
    const sourceFile = path.join(frozenRoot, 'pi-orchestrator-extension/native/windows-job-observer.cs');
    fs.mkdirSync(path.dirname(sourceFile), { recursive: true });
    const literal = Buffer.from('opaque literal-source identity A'); fs.writeFileSync(sourceFile, literal);
    const first = runtime.sourceIdentity(frozenRoot);
    fs.writeFileSync(path.join(frozenRoot, relative), Buffer.from('opaque changed asset bytes'));
    assert.notEqual(runtime.sourceIdentity(frozenRoot), first, 'selected observer byte drift must change existing sourceSha256');
    fs.writeFileSync(path.join(frozenRoot, relative), bytes);
    const identity = runtime.observerIdentity(frozenRoot);
    assert.equal(identity.sourceSha256, sourceSha256); assert.equal(identity.relative, relative); assert.equal(identity.sha256, digest(bytes));
    assert.equal(runtime.sourceIdentity(frozenRoot), first);
    fs.writeFileSync(sourceFile, Buffer.from('opaque literal-source identity B'));
    assert.throws(() => runtime.sourceIdentity(frozenRoot), /ENOENT/);
    assert.match(preparer, /sourceSha256: observer\.source\.sha256/);
    assert.match(preparer, /observer: observerIdentity/);
  });
  await check('full awaited prep, startup deadline references, ownership/drain/publication source unchanged', () => {
    // Exact unchanged public caller seams, not simulated admission/native success.
    const same = (start, end) => {
      const a = worker.indexOf(start), b = end ? worker.indexOf(end, a) : worker.length;
      const c = before.indexOf(start), d = end ? before.indexOf(end, c) : before.length;
      assert.ok(a >= 0 && c >= 0 && b > a && d > c); assert.equal(worker.slice(a, b), before.slice(c, d));
    };
    same('    const launchPrompt = await resolveCompleteWorkerLaunchPrompt({', '    const capacityBudget = assertWorkerPromptFitsCapacity({');
    same('      const handle = ownershipHandle = prepareOwnedWorker(', '\nexport { preflightProviderHealth,');
    same('export class SubagentPhaseResultRecorder {', '/** Canonical Pi JSONL:');
    assert.match(worker, /context\.deadline, context\.admissionDeadline/);
    assert.match(worker, /await ownershipHandle\.ended/);
  });
  console.log('SOURCE COMPONENT ONLY: no SDK/admission/provider/native initialization or runtime qualification.');
  assert.deepEqual(failures, [], failures.join('\n'));
})().catch(error => { console.error(error.message); throw error; });
