'use strict';
// Finite production-source seams only. No SDK, argv, disk writes, OS children,
// providers or services. Virtual Worker/child/ownership inputs are NOT OS proof.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { stripTypeScriptTypes, syncBuiltinESMExports } = require('node:module');
const { pathToFileURL } = require('node:url');
const { EventEmitter } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const baseline = 'agent/skills/headless-orchestration/tests/fixtures/item4-supplied-plan-baseline/';
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const deny = () => { throw Error('REAL_EFFECT_DENIED'); };
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) require('node:child_process')[key] = deny;
require('node:worker_threads').Worker = class { constructor() { deny(); } };
require('node:net').connect = require('node:net').createConnection = deny;
for (const id of ['node:http', 'node:https']) require(id).get = require(id).request = deny;
globalThis.fetch = deny; syncBuiltinESMExports();
const binding = require('../../../extensions/lib/l2-request-binding.cjs');
const current = require('../../../extensions/lib/setup-check.cjs');
const freshness = require('../../../extensions/lib/runtime-freshness.cjs');
const safety = require('../../../../pi-orchestrator-extension/src/plan-safety.cjs');
const sanitizer = require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const sanitizeWorkerValue = value => sanitizer.sanitizeWorkerValue(plain(value));
const requestedHelpers = binding.requestedHelpers([
  { agent: 'coder', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high' },
  { agent: 'reviewer', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high' },
]);
const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
  input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
const brief = 'Complete owner brief — café 雪 ✓ 🚀.\r\nAcceptance: preserve exactly these bytes.\nOnly src/answer.cjs; no fallback or extra scope.\nEND owner authority.\n';
const requirement = 'ITEM4_ONLY_PLAN_REQUIREMENT_雪_42';
assert.equal(brief.includes(requirement), false);
const plan = { predicted_write_set: ['src/answer.cjs'], tasks: [{ id: 'task-1', description: 'Implement ' + requirement, dependsOn: [],
  agent: 'coder', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high' }] };
const base = { level: 2, task: brief, cwd: root, sourceRoot: root, evidenceRoots: [], writeSet: ['src/answer.cjs'], publicModels: models,
  requestedHelpers, compositionIntent: binding.acceptComposition(requestedHelpers, 2, true), plan: JSON.stringify(plan) };
const syntheticRuntime = { state: 'live', selection: 'default-live', observedAt: '2026-11-08T00:00:05Z', cli: '/fixture/cli.js', sourceRoot: root,
  packageRoot: '/fixture/sdk', piVersion: '0.87.1', orchestratorVersion: '10.4', revision: '8'.repeat(40), cliSha256: 'a'.repeat(64), sdkSha256: 'b'.repeat(64),
  sourceSha256: 'c'.repeat(64), dependencies: { 'pi-ai': { version: '0.87.1', sha256: 'd'.repeat(64) } }, frozenReason: null, errors: [] };
const importsOff = text => text.replace(/^import .*?;\r?\n/gm, '').replace('const require = createRequire(import.meta.url);', '')
  .replace(/^export /gm, '').replace(/^if \(process\.argv\[1\].*$/m, '');
function loadBaseline() {
  const module = { exports: {} }, file = 'agent/extensions/lib/setup-check.cjs';
  vm.runInNewContext(read(baseline + 'setup-check.cjs'), { module, exports: module.exports, performance,
    require: id => id.startsWith('node:') ? require(id) : require(path.resolve(path.dirname(path.join(root, file)), id)) }, { filename: baseline + 'setup-check.cjs' });
  return module.exports;
}
// Evaluate whole unmodified function bodies with only effect/import boundaries
// substituted, as in item2-setup. Publication/validation/ordering are production.
async function world(library = current, preparerSource = read(scripts + 'prepare-coordinator.mjs'), options = {}) {
  const files = new Map(), directories = new Set();
  let serial = 0, wakes = 0, launches = 0, hosts = 0, virtualChildren = 0;
  const requests = [], reports = [], launchedRequests = [], probeNames = [], preparedChecks = [];
  const temp = path.resolve('C:/item4-virtual-external'); // Memory only; never allocated.
  const vfs = {
    existsSync: file => files.has(file) || directories.has(file),
    mkdirSync: file => { directories.add(file); },
    writeFileSync(file, bytes, mode) { if (mode?.flag === 'wx') assert.equal(files.has(file), false, file); files.set(file, String(bytes)); },
    readFileSync(file) { if (!files.has(file)) throw Error('VIRTUAL_FILE_ABSENT'); return files.get(file); },
    copyFileSync(from, to, flags) { assert.equal(flags, fs.constants.COPYFILE_EXCL); assert.equal(files.has(to), false); files.set(to, fs.readFileSync(from, 'utf8')); },
    constants: fs.constants, openSync: () => ++serial, closeSync() {},
  };
  const environment = { PATH: '/fixture/tools', PI_NODE_PATH: '/fixture/node', PSModuleAnalysisCachePath: '/fixture/external/ModuleAnalysisCache' };
  const setupDependencies = {
    directory: value => value, writable: () => true,
    // VM JSON objects have foreign prototypes. Bridge DATA to the validator's
    // realm, without substituting the production public-model validator.
    model: (model, id) => freshness.publicModelDefinition(plain(model), id),
    resolveRuntime: () => plain(syntheticRuntime), outerEnvironment: () => environment,
    admitPreparationNode() {}, probeTool: name => { probeNames.push(name); if (options.toolFailure === name) throw Error('SYNTHETIC_ABSENT_TOOL'); return { name }; },
    gitFiles: async () => ({ stdout: 'in-memory-git' }), readGitOutput: () => 'a'.repeat(40), selection: () => '/fixture/shared',
    validateInstallations() {}, sharedPreflight: async (_cfg, _env, selected) => selected,
  };
  const setupContext = { fs: vfs, path, process, collector: library.collector, checkRequest: library.checkRequest, file: library.file,
    resolveRuntime: deny, gitFilesAsync: deny, spawn: deny, pathToFileURL,
    require(id) {
      if (id.endsWith('setup-check.cjs')) return library;
      if (id.endsWith('runtime-freshness.cjs')) return { resolveRuntime: deny };
      if (id.endsWith('freeze-inputs.cjs')) return { gitFilesAsync: deny };
      // inspectSetup imports the default producer before selecting its injected
      // outerEnvironment; forward the actual virtualized production producer.
      if (id.endsWith('headless-coordinator/launch.cjs')) return producer;
      throw Error('UNEXPECTED_SETUP_DEPENDENCY');
    } };
  vm.runInNewContext(importsOff(read(scripts + 'setup-check.mjs')) + '\nthis.inspect=inspectSetup;', setupContext);
  const prepared = await import(pathToFileURL(path.join(root, scripts, 'prepared-setup.mjs')).href);
  const { L2_HELPER_REQUEST_CONTRACT } = await import(pathToFileURL(path.join(root, scripts, 'l2-helper-request-contract.mjs')).href);
  const launchBoundary = {
    childEnvironment: () => environment, admitSharedSelection: deny, validateSharedRuntime: deny,
    validateConfig: () => { preparedChecks.push('config'); }, validateStockHostScripts: () => { preparedChecks.push('scripts'); },
    validateHostSdk: () => { preparedChecks.push('sdk'); }, startPreparedHost: deny, launch: deny,
  };
  let cfg;
  const context = { fs: vfs, path, performance, Buffer, pathToFileURL, L2_HELPER_REQUEST_CONTRACT,
    process: { pid: 123, execPath: process.execPath, argv: [], env: {}, stdout: { write() {} }, stderr: { write() {} } },
    startupOutput: requestFile => path.dirname(requestFile), startupFailure: () => ({ code: 'FIXTURE_PREPARATION_FAILURE' }),
    inspectSetup: setupContext.inspect, checkPreparedSetup: prepared.checkPreparedSetup, mayDispatchSetup: prepared.mayDispatchSetup,
    selectFrozenRoot: deny, validateFrozenRoot: deny, launchBoundary,
    require(id) {
      if (id.endsWith('setup-check.cjs')) return library;
      if (id.endsWith('l2-request-binding.cjs')) return binding;
      if (id.endsWith('runtime-freshness.cjs')) return { ...freshness, physical: value => value, resolveRuntime: deny,
        publicModelMetadata: value => freshness.publicModelMetadata(plain(value)),
        coordinatorPreparationInputs: () => ({}), validateCoordinatorEnvironment() {} };
      if (id.endsWith('helper-diagnostics.cjs')) return { createDiagnosticAuthority: () => undefined, createCapture: () => ({ fail() {}, snapshot: () => ({}) }) };
      if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue };
      if (id.endsWith('freeze-inputs.cjs')) return { gitFiles: deny };
      if (id.endsWith('health-only-binding.cjs')) return {};
      throw Error('UNEXPECTED_PREPARATION_DEPENDENCY');
    },
  };
  const prepCode = importsOff(preparerSource).replace("await import(pathToFileURL(path.join(scripts, 'launch.mjs')).href)", 'launchBoundary');
  vm.runInNewContext(prepCode + '\nthis.prepare=prepareCoordinator; this.command=literalCommand; this.roles=standardRoleDefinitions; this.budget=physicalBudget;', context);
  const prepare = async requestFile => {
    const result = await context.prepare(requestFile, { setup: setupDependencies, admit: async () => { preparedChecks.push('admission'); },
      loadMetadataSdk: async () => ({ ModelRuntime: { create: async () => { preparedChecks.push('metadata'); return { getModel: (_p, id) => models.find(m => m.id === id) }; } } }),
      startHost: (_file, value) => { hosts++; cfg = value; } });
    if (result) reports.push(plain(result));
    return result;
  };
  let pendingPreparation;
  class Worker extends EventEmitter {
    constructor(_file, workerOptions) {
      super(); this.stdout = new EventEmitter(); this.stderr = new EventEmitter(); virtualChildren++;
      assert.equal(workerOptions.workerData.kind, 'setup');
      const requestFile = workerOptions.workerData.requestFile;
      requests.push(JSON.parse(files.get(requestFile)));
      assert.equal(requests.at(-1).dryRun, true);
      queueMicrotask(() => { prepare(requestFile).then(report => { this.emit('message', { report }); this.emit('exit', 0); }, deny); });
    }
  }
  const producerFile = 'agent/extensions/headless-coordinator/launch.cjs', module = { exports: {} };
  const transportContext = { module, exports: module.exports, __dirname: path.dirname(path.join(root, producerFile)), Buffer, performance,
    process: { platform: 'fixture', execPath: process.execPath, env: {} },
    require(id) {
      if (id === 'node:fs') return vfs;
      if (id === 'node:os') return { tmpdir: () => temp };
      if (id === 'node:worker_threads') return { Worker };
      if (id === 'node:child_process') return { spawn: deny };
      if (id.endsWith('runtime-freshness.cjs')) return { ...freshness, physical: value => value, publicLiveRoot: () => root,
        liveCli: () => '/fixture/cli.js', coordinatorCache: dir => path.join(dir, 'cache/ModuleAnalysisCache') };
      if (id.endsWith('setup-check.cjs')) return { ...library, directory: value => value,
        checkRequest: (input, c) => library.checkRequest(input, c, setupDependencies) };
      if (id.endsWith('l2-request-binding.cjs')) return binding;
      if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue };
      if (id.startsWith('node:')) return require(id);
      throw Error('UNEXPECTED_TRANSPORT_DEPENDENCY');
    },
  };
  vm.runInNewContext(read(producerFile), transportContext, { filename: producerFile });
  const producer = module.exports;
  const api = { ...producer,
    launchRequest(input) {
      launches++;
      return producer.launchRequest(input, { ownLaunch: false, spawnChild(_cmd, args, spawnOptions) {
        virtualChildren++; assert.equal(spawnOptions.windowsHide, true);
        const file = args.at(-1), request = JSON.parse(files.get(file)); launchedRequests.push(plain(request));
        if (options.actualPlan !== undefined) files.set(file, JSON.stringify({ ...request, plan: options.actualPlan }));
        pendingPreparation = prepare(file);
        const child = new EventEmitter(); child.pid = 124; child.unref = () => {};
        pendingPreparation.then(() => child.emit('close', 0, null), deny); return child;
      } });
    }, status: deny,
  };
  const hooks = {}, tool = {};
  const Type = new Proxy({}, { get: (_target, key) => key === 'Object' ? properties => ({ properties }) : (...args) => ({ args }) });
  const entryContext = { Type, randomUUID, isDeepStrictEqual: require('node:util').isDeepStrictEqual, structuredClone,
    moduleURL: pathToFileURL(path.join(root, 'agent/extensions/headless-coordinator/index.ts')).href,
    validateToolArguments: (_schema, call) => call.arguments,
    createRequire: () => id => id === './launch.cjs' ? api : id.endsWith('l2-request-binding.cjs') ? binding : {
      unobservedRuntime: () => ({}), withFreshness: value => value, toolBoundary: (_pi, _name, fn) => fn,
      resolveRuntime: () => ({ ...syntheticRuntime, revision: options.drift ? 'drift' : syntheticRuntime.revision }), sameRuntime: freshness.sameRuntime,
    },
  };
  const entry = read('agent/extensions/headless-coordinator/index.ts').replace(/^import .*?;\r?\n/gm, '')
    .replaceAll('import.meta.url', 'moduleURL').replace('export default function', 'function');
  vm.runInNewContext(stripTypeScriptTypes(entry, { mode: 'transform' }) + '\nthis.install=headlessCoordinator;', entryContext);
  entryContext.install({ on: (key, fn) => { (hooks[key] ||= []).push(fn); }, registerTool: value => Object.assign(tool, value),
    events: { emit(_key, payload) { wakes++; payload.reply(Promise.resolve({ details: { id: 'synthetic-wake' } })); } } });
  async function run(action = 'launch', overrides = {}) {
    const args = { action, level: 2, task: brief, cwd: root, sourceRoot: root, writeSet: base.writeSet, evidenceRoots: [], requestedHelpers: plain(requestedHelpers), plan: base.plan, ...overrides };
    for (const key of Object.keys(args)) if (args[key] === undefined) delete args[key];
    const ctx = { cwd: root, sessionManager: { getSessionFile: () => '/fixture/owner-session' }, modelRegistry: { find: (_p, id) => models.find(m => m.id === id) } };
    const toolCallId = randomUUID();
    for (const fn of hooks.tool_execution_start) fn({ toolName: 'headless_coordinator', toolCallId, args }, ctx);
    const canonical = tool.prepareArguments(args);
    for (const fn of hooks.tool_call) assert.equal(fn({ toolName: 'headless_coordinator', toolCallId, input: canonical }, ctx), undefined);
    const result = await tool.execute(toolCallId, canonical, undefined, undefined, ctx);
    await pendingPreparation;
    return result;
  }
  return { run, files, requests, reports, launchedRequests, probeNames, preparedChecks, context,
    counts: () => ({ wakes, launches, hosts, virtualChildren }), cfg: () => cfg,
    diagnostics: () => [...files.entries()].filter(([file]) => /(?:setup-check|preparation-diagnostics)\.json$/.test(file)).map(([file, bytes]) => {
      const value = JSON.parse(bytes); return { file: path.basename(file), stage: value.stage,
        status: value.status, findings: value.checks?.filter(c => ['error', 'blocked'].includes(c.status)).map(c => ({ id: c.id, code: c.code })) };
    }) };
}
// Synthetic, explicitly typed launch/closure inputs patterned on the existing
// qualification fixture. Real decoder/history/guard decide acceptance; NEVER
// mutate succeeded/launched/calls to seed a successful writer.
function receipts(role, closed = true) {
  const member = { pid: 123, parentPid: 122, born: '2026-11-08T00:00:01.0000000Z' };
  const observer = { pid: 122, parentPid: 121, born: '2026-11-08T00:00:00.0000000Z' };
  const launchId = 'fixture-' + role, phaseId = 'in_memory:' + launchId;
  const processTree = { schemaVersion: 1, ownership: 'windows-job-v1', launchId, phaseId, rootPid: 123, rootBorn: member.born,
    observedAt: '2026-11-08T00:00:05Z', members: [member], survivors: closed ? [] : [member], unknown: [], status: closed ? 'clean' : 'unknown',
    nativeJob: { schemaVersion: 1, launchId, phaseId, attemptId: launchId, root: member, observer, sequence: 1, active: closed ? 0 : 1, total: 1,
      rootClosed: closed, empty: closed, observerEnded: closed, membersSha256: createHash('sha256').update(JSON.stringify([member])).digest('hex') } };
  return { ...requestedHelpers.find(v => v.agent === role), stage: closed ? 'closure' : 'launch', launchId, pid: 123, observedAt: processTree.observedAt,
    exitCode: closed ? 0 : null, signal: null, runtimeFreshness: plain(syntheticRuntime), processTree };
}
async function guardFor(task, preparedCfg) {
  const { createL2Guard } = await import(pathToFileURL(path.join(root, scripts, 'coordinator-l2-host.mjs')).href);
  const cfg = { ...plain(base), ...plain(preparedCfg || {}), runDir: '/fixture/guard', runtimeFreshness: plain(syntheticRuntime), nodeExe: process.execPath,
    piCli: syntheticRuntime.cli, sdkEntry: '/fixture/sdk/dist/index.js', frozenRoot: root, extension: path.join(root, 'pi-orchestrator-extension/src/index.ts') };
  const hooks = {}, events = new EventEmitter(), publications = [];
  const guard = createL2Guard(cfg, { beforeDispatch: async () => {}, readTask: () => task, publish: (name, value) => publications.push({ name, value }) });
  guard.factory({ events, on: (key, fn) => { hooks[key] = fn; } });
  assert.equal(guard.state.succeeded.size, 0);
  const call = (role, id = role, extra = {}) => hooks.tool_call({ toolName: 'subagent', toolCallId: id,
    input: { ...plain(binding.requestedHelpers()[role === 'coder' ? 1 : role === 'reviewer' ? 2 : 0]), task: 'Role input; compact src/answer.cjs reference only.', ...extra } });
  function finish(role, { isError = false, closure = 'clean', text = role === 'coder' ? 'Implemented bounded bytes.' : '{"verdict":"PASS"}', runtimeDrift = false } = {}) {
    const launch = receipts(role, false), close = receipts(role);
    if (closure === 'unknown') { close.processTree.status = 'unknown'; close.processTree.unknown = ['unproven']; }
    if (closure === 'failed') close.exitCode = 1;
    events.emit('subagent:ownership', launch);
    if (closure !== 'missing') events.emit('subagent:ownership', close);
    const runtimeFreshness = plain(syntheticRuntime);
    if (runtimeDrift) runtimeFreshness.sourceSha256 = 'substitution';
    return hooks.message_end({ message: { role: 'toolResult', toolName: 'subagent', toolCallId: role, isError,
      content: [{ type: 'text', text }], details: { agent: role, provider: close.provider, model: close.model, runtimeFreshness, processTree: close } } });
  }
  return { cfg, guard, hooks, events, publications, call, finish };
}
const groups = [], failures = [];
async function check(name, fn) {
  try { await fn(); groups.push({ name, status: 'PASS' }); }
  catch (e) { failures.push(name); groups.push({ name, status: 'FAIL', code: e.code || 'ASSERTION_FAILED', detail: String(e.message).split('\n')[0].slice(0, 200), location: String(e.stack).split('\n').filter(s => /^\s+at /.test(s)).slice(0, 2).map(s => s.trim()) }); }
}
(async () => {
  assert.equal(process.argv.length, 2, 'no test argv');
  await check('retained exact baseline source and dropped-input RED at real task publication', async () => {
    for (const [file, hash] of [['setup-check.cjs', 'cc7667b0767d9136fe24fe75c627656aebad5a08443aac0156c9410f9c806bbf'],
      ['prepare-coordinator.mjs', '9c8cb45de52a929dc4296d26cf7fa85778ad7b18e424d5b3fb70bbd8ef4faa06']]) {
      assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root, baseline, file))).digest('hex'), hash);
    }
    const old = loadBaseline(), w = await world(old, read(baseline + 'prepare-coordinator.mjs'));
    await w.run(); assert.equal(w.counts().hosts, 1, JSON.stringify(w.diagnostics()));
    assert.equal(w.reports[0].status, 'ready');
    const task = w.files.get(path.join(w.cfg().runDir, 'task.md'));
    assert.equal(task, brief); assert.ok(w.launchedRequests[0].plan.includes(requirement));
    const g = await guardFor(task, w.cfg());
    for (const role of ['coder', 'reviewer']) {
      assert.equal(await g.call(role), undefined);
      assert.ok(g.guard.state.calls.get(role).task.includes(brief));
      assert.throws(() => assert.ok(g.guard.state.calls.get(role).task.includes(requirement), 'BASELINE_PLAN_DROPPED'), /BASELINE_PLAN_DROPPED/);
      g.finish(role);
    }
    assert.equal(g.guard.state.reviewerVerdict, 'PASS'); // Baseline controls work; input alone is dropped.
  });
  let green;
  await check('GREEN real entry -> transport -> full preparation -> exact coder and fresh reviewer binding', async () => {
    const w = green = await world(); await w.run();
    assert.deepEqual(w.counts(), { wakes: 1, launches: 1, hosts: 1, virtualChildren: 2 }, JSON.stringify(w.diagnostics()));
    assert.equal(w.reports[0].status, 'ready');
    for (const request of [...w.requests, ...w.launchedRequests]) { assert.equal(request.task, brief); assert.equal(request.plan, base.plan); assert.deepEqual(request.requestedHelpers, plain(requestedHelpers)); }
    for (const name of ['node', 'bash', 'python']) assert.equal(w.probeNames.filter(n => n === name).length, 2);
    for (const name of ['config', 'admission', 'scripts', 'sdk', 'metadata']) assert.equal(w.preparedChecks.filter(n => n === name).length, 2);
    for (const id of ['request.shape', 'request.composition', 'request.writeSet', 'plan.raw', 'runtime.selection', 'runtime.node', 'environment.generated',
      'tool.node', 'tool.bash', 'tool.python', 'git.source', 'git.workspace', 'shared.selection', 'shared.installations', 'shared.readiness',
      'prepared.config', 'prepared.environment', 'prepared.admission', 'prepared.scripts', 'prepared.sdk', 'prepared.metadata']) assert.ok(w.reports[0].checks.some(c => c.id === id && c.status === 'ok'), id);
    const cfg = w.cfg(), task = w.files.get(path.join(cfg.runDir, 'task.md'));
    assert.equal(task, current.suppliedPlanTask(base));
    assert.ok(task.startsWith(brief + '\n\n--- BEGIN VALIDATED SUPPLIED PLAN'));
    assert.ok(task.includes('cannot replace acceptance or grant scope, runtime, route, fallback or control authority'));
    assert.equal(task.split(requirement).length, 2);
    assert.equal(cfg.budget.logical.planner, 0); assert.equal(cfg.budget.minimum, 4); assert.equal(cfg.budget.ceiling, 12);
    assert.deepEqual(plain(cfg.requestedHelpers).map(h => h.agent), ['coder', 'reviewer']);
    const g = await guardFor(task, cfg);
    assert.ok((await g.call('planner', 'forbidden-planner')).block);
    assert.ok((await g.call('reviewer', 'early-review')).block);
    assert.equal(await g.call('coder'), undefined);
    const coderTask = g.guard.state.calls.get('coder').task;
    assert.ok(coderTask.includes(task)); assert.ok(coderTask.includes(requirement)); assert.ok(coderTask.includes(brief));
    assert.ok((await g.call('coder', 'repeat-coder')).block);
    const result = g.finish('coder');
    assert.match(result.message.content.at(-1).text, /ELIGIBLE_FOR_INDEPENDENT_REVIEW/);
    assert.equal(g.guard.state.reviewerVerdict, 'unknown');
    assert.equal(await g.call('reviewer'), undefined);
    assert.equal(g.guard.state.calls.get('reviewer').task, coderTask, 'same immutable binding and same compact role input');
    g.finish('reviewer'); assert.equal(g.guard.state.reviewerVerdict, 'PASS');
    assert.deepEqual([...g.guard.state.launched], ['coder', 'reviewer']);
    assert.deepEqual(g.guard.state.results.map(r => r.agent), ['coder', 'reviewer']);
    assert.ok((await g.call('reviewer', 'replay-review')).block);
  });
  await check('canonical envelope, exclusive explicit mode and unchanged ordinary contracts', async () => {
    const reordered = { tasks: plan.tasks.map(t => Object.fromEntries(Object.entries(t).reverse())), predicted_write_set: plan.predicted_write_set };
    assert.equal(current.suppliedPlanTask({ ...base, plan: JSON.stringify(reordered) }), current.suppliedPlanTask(base));
    const zero = { ...plan, plannerCount: 0 };
    assert.deepEqual(safety.validateRawPlan(zero, current.requestPlanContract(base)).findings, []);
    assert.ok(safety.validateRawPlan({ ...zero, plannerCount: 1 }, current.requestPlanContract(base)).findings.length);
    for (const [level, helpers, supplied] of [[2, undefined, false], [2, binding.requestedHelpers(), true], [2, binding.requestedHelpers([{ agent: 'planner', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high' }]), true], [3, undefined, false]]) {
      const intent = binding.acceptComposition(helpers, level, supplied);
      const input = { ...base, level, requestedHelpers: intent.helpers, compositionIntent: intent };
      if (level === 3) delete input.requestedHelpers;
      assert.equal(current.executableSuppliedPlan(input), false);
      assert.equal(current.suppliedPlanTask(input), brief);
      assert.equal(current.requestPlanContract(input).controls.plannerCount, 1);
      const old = loadBaseline(); assert.deepEqual(plain(current.requestPlanContract(input)), plain(old.requestPlanContract(input)));
    }
    assert.equal(current.executableSuppliedPlan({ ...base, plan: undefined }), false);
    for (const helpers of [undefined, requestedHelpers, binding.requestedHelpers().slice(0, 1)]) {
      const after = await world(), prior = await world(loadBaseline(), read(baseline + 'prepare-coordinator.mjs'));
      for (const candidate of [after, prior]) {
        await candidate.run('launch', { requestedHelpers: helpers, plan: undefined });
        assert.equal(candidate.counts().hosts, 1, JSON.stringify(candidate.diagnostics()));
        assert.equal(candidate.files.get(path.join(candidate.cfg().runDir, 'task.md')), brief);
      }
      assert.deepEqual(plain(after.cfg().requestedHelpers), plain(prior.cfg().requestedHelpers));
      assert.deepEqual(plain(after.cfg().budget), plain(prior.cfg().budget));
    }
    const w = green; assert.ok(w);
    const before = await world(loadBaseline(), read(baseline + 'prepare-coordinator.mjs'));
    const commandRequest = { ...base, level: 3 };
    assert.equal(w.context.command(commandRequest, { ceiling: 12 }), before.context.command(commandRequest, { ceiling: 12 }));
    assert.match(w.context.command(commandRequest, { ceiling: 12 }), /--planner-count 1/);
    assert.deepEqual(plain(w.context.budget({ healthRoutes: ['a', 'b'] })), plain(before.context.budget({ healthRoutes: ['a', 'b'] })));
    assert.throws(() => w.context.budget({ healthRoutes: [], plannerCount: 0 }));
    const roles = plain(w.context.roles('guard', { standardTestAdapter: true }));
    assert.deepEqual(roles, plain(before.context.roles('guard', { standardTestAdapter: true })));
    assert.deepEqual(roles.find(r => r.name === 'reviewer').tools, ['read', 'bash', 'grep', 'find', 'ls']);
  });
  await check('malformed/missing/multiple/duplicate/dependency/cycle/effect/scope/route/control negatives', async () => {
    const task = plan.tasks[0];
    const cases = [ ['{bad', 'PLAN_JSON_REQUIRED'], [{}, 'PLAN_TASKS_REQUIRED'], [{ tasks: [] }, 'PLAN_TASKS_REQUIRED'],
      [{ tasks: [null] }, 'PLAN_TASK_OBJECT_REQUIRED'], [{ tasks: [{ id: 'x' }] }, 'PLAN_TASK_DESCRIPTION_REQUIRED'],
      [{ tasks: [task, { ...task, id: 'b' }] }, 'PLAN_ONE_WRITER_REQUIRED'], [{ tasks: [task, task] }, 'PLAN_DUPLICATE_ID'],
      [{ tasks: [{ ...task, dependsOn: ['absent'] }] }, 'PLAN_UNKNOWN_DEPENDENCY'], [{ tasks: [{ ...task, dependsOn: 'x' }] }, 'PLAN_DEPENDENCIES_TYPE'],
      [{ tasks: [{ ...task, dependsOn: [task.id] }] }, 'PLAN_DEPENDENCY_CYCLE'],
      [{ tasks: [{ ...task, id: 'a', dependsOn: ['b'] }, { ...task, id: 'b', dependsOn: ['a'] }] }, 'PLAN_DEPENDENCY_CYCLE'],
      [{ ...plan, predicted_write_set: ['outside.cjs'] }, 'PLAN_WRITE_OUTSIDE_CONTRACT'],
      [{ tasks: [{ ...task, fixtureWrites: ['outside.fixture'] }] }, 'PLAN_WRITE_OUTSIDE_CONTRACT'],
      [{ tasks: [{ ...task, testWrites: ['outside.test.cjs'] }] }, 'PLAN_WRITE_OUTSIDE_CONTRACT'],
      [{ tasks: [{ ...task, predicted_write_set: ['src/../outside'] }] }, 'PLAN_WRITE_PATH_INVALID'],
      [{ tasks: [{ ...task, expectsFileChange: {} }] }, 'PLAN_EFFECT_TYPE'], [{ tasks: [{ ...task, effect: 'shell' }] }, 'PLAN_EFFECT_TYPE'],
      [{ tasks: [{ ...task, outputType: 'launch' }] }, 'PLAN_OUTPUT_TYPE'],
      [{ tasks: [{ ...task, agent: 'reviewer' }] }, 'PLAN_REVIEWER_AS_WRITER'], [{ tasks: [{ ...task, role: 'reviewer' }] }, 'PLAN_REVIEWER_AS_WRITER'],
      [{ tasks: [{ ...task, model: 'wrong' }] }, 'PLAN_ROUTE_OVERRIDE'], [{ tasks: [{ ...task, provider: 'wrong' }] }, 'PLAN_ROUTE_OVERRIDE'],
      [{ tasks: [{ ...task, thinkingLevel: 'low' }] }, 'PLAN_ROUTE_OVERRIDE'],
      [{ ...plan, controls: { plannerCount: 1 } }, 'PLAN_CONTROL_OVERRIDE'], [{ ...plan, maxRetries: 1 }, 'PLAN_CONTROL_OVERRIDE'],
      [{ ...plan, executorCount: 2 }, 'PLAN_CONTROL_OVERRIDE'], [{ ...plan, verifierCount: 2 }, 'PLAN_CONTROL_OVERRIDE'],
      [{ ...plan, runtime: {} }, 'PLAN_AUTHORITY_OVERRIDE'], [{ ...plan, environment: {} }, 'PLAN_AUTHORITY_OVERRIDE'],
      [{ ...plan, cwd: '/other' }, 'PLAN_AUTHORITY_OVERRIDE'], [{ ...plan, writeSet: ['outside'] }, 'PLAN_AUTHORITY_OVERRIDE'],
      [{ ...plan, sourceRoot: '/other' }, 'PLAN_AUTHORITY_OVERRIDE'],
      [{ ...plan, fallback: 'other' }, 'PLAN_AUTHORITY_OVERRIDE'], [{ ...plan, requestedHelpers: [] }, 'PLAN_AUTHORITY_OVERRIDE'],
      [{ tasks: [{ ...task, runtime: {} }] }, 'PLAN_TASK_AUTHORITY_OVERRIDE'], [{ tasks: [{ ...task, fallbackModel: 'other' }] }, 'PLAN_TASK_AUTHORITY_OVERRIDE'] ];
    for (const [bad, expected] of cases) {
      const input = { ...base, plan: typeof bad === 'string' ? bad : JSON.stringify(bad) };
      assert.ok(safety.validateRawPlan(input.plan, current.requestPlanContract(input)).findings.some(f => f.code === expected), expected);
      const report = (await current.checkRequest(input, current.collector(), { directory: value => value, writable: () => true })).report();
      assert.equal(report.status, 'refused', expected); assert.throws(() => current.suppliedPlanTask(input), /RAW_PLAN_REFUSED/, expected);
    }
    for (const key of ['fixtureWrites', 'testWrites']) assert.equal((await current.checkRequest({ ...base, [key]: ['outside'] }, current.collector(), { directory: v => v, writable: () => true })).report().status, 'refused');
    for (const mutation of [{ model: 'wrong' }, { thinkingLevel: 'low' }, { provider: 'other' }, { runtime: {} }]) {
      assert.throws(() => binding.acceptComposition([{ ...requestedHelpers[0], ...mutation }, requestedHelpers[1]], 2, true));
      assert.equal(current.executableSuppliedPlan({ ...base, requestedHelpers: [{ ...requestedHelpers[0], ...mutation }, requestedHelpers[1]] }), false);
    }
  });
  await check('setup refusal/dryrun zero launch+wake; postwake drift; preparation revalidation', async () => {
    const dry = await world(); const dryResult = await dry.run('dry-run');
    assert.equal(dryResult.details.status, 'ready', JSON.stringify(dry.diagnostics())); assert.equal(dry.counts().wakes, 0); assert.equal(dry.counts().launches, 0); assert.equal(dry.counts().hosts, 0);
    for (const overrides of [{ plan: '{bad' }, { fixtureWrites: ['outside'] }, { testWrites: ['outside'] }]) {
      const w = await world(); const result = await w.run('launch', overrides);
      assert.equal(result.details.status, 'refused'); assert.equal(w.counts().wakes, 0); assert.equal(w.counts().launches, 0); assert.equal(w.counts().hosts, 0);
    }
    const unavailable = await world(current, undefined, { toolFailure: 'bash' });
    const absent = await unavailable.run(); assert.equal(absent.details.status, 'refused'); assert.equal(unavailable.counts().wakes, 0); assert.equal(unavailable.counts().hosts, 0);
    const drift = await world(current, undefined, { drift: true });
    assert.equal((await drift.run()).isError, true); assert.equal(drift.counts().wakes, 1); assert.equal(drift.counts().launches, 0); assert.equal(drift.counts().hosts, 0);
    const changed = await world(current, undefined, { actualPlan: '{bad' }); await changed.run();
    assert.equal(changed.reports[0].status, 'ready'); assert.equal(changed.counts().launches, 1); assert.equal(changed.counts().hosts, 0);
    assert.ok([...changed.files.entries()].some(([name, bytes]) => name.endsWith('setup-check.json') && JSON.parse(bytes).status === 'refused'));
    assert.equal([...changed.files.keys()].filter(name => name.endsWith('task.md')).length, 1, 'invalid actual preparation never publishes a second task');
  });
  await check('real guard refusal, failed/UNKNOWN coder, exact scope/runtime/order; reviewer verdict fences', async () => {
    const task = current.suppliedPlanTask(base);
    for (const extra of [{ cwd: '/other' }, { writeSet: [] }, { evidenceRoots: ['/other'] }, { runtime: {} }, { model: 'other' }, { provider: 'other' }, { thinkingLevel: 'low' }]) {
      const g = await guardFor(task); assert.ok((await g.call('coder', 'substitution', extra)).block); assert.equal(g.guard.state.launched.size, 0);
      assert.ok((await g.call('reviewer')).block);
    }
    const refused = await guardFor(task); refused.cfg.writeSet.push('outside'); assert.ok((await refused.call('coder')).block); assert.ok((await refused.call('reviewer')).block);
    const drift = await guardFor(task); drift.cfg.runtimeFreshness.sourceSha256 = 'substitute'; assert.ok((await drift.call('coder')).block); assert.ok((await drift.call('reviewer')).block);
    for (const failure of [{ isError: true }, { closure: 'failed' }, { closure: 'unknown' }, { closure: 'missing' }, { runtimeDrift: true }]) {
      const g = await guardFor(task); assert.equal(await g.call('coder'), undefined); g.finish('coder', failure);
      assert.equal(g.guard.state.succeeded.has('coder'), false); assert.ok((await g.call('reviewer')).block); assert.notEqual(g.guard.state.reviewerVerdict, 'PASS');
    }
    for (const text of ['not JSON', '{"verdict":"FAIL"}', '{"verdict":"unknown"}', '{}']) {
      const g = await guardFor(task); await g.call('coder'); g.finish('coder'); await g.call('reviewer'); g.finish('reviewer', { text });
      assert.equal(g.guard.state.reviewerVerdict, text.includes('FAIL') ? 'FAIL' : 'unknown');
    }
  });
  await check('applicable item2 final gate aggregates failures; changed whole sources parse', async () => {
    const prepared = await import(pathToFileURL(path.join(root, scripts, 'prepared-setup.mjs')).href);
    const c = current.collector(), calls = [];
    await prepared.checkPreparedSetup(c, Object.fromEntries(['config', 'environment', 'admission', 'scripts', 'sdk', 'metadata'].map(name => [name, () => { calls.push(name); if (['admission', 'scripts', 'metadata'].includes(name)) throw Error('SYNTHETIC_REFUSAL'); }])));
    assert.deepEqual(calls, ['config', 'environment', 'admission', 'scripts', 'metadata']);
    assert.equal(c.checks.find(row => row.id === 'prepared.sdk').status, 'blocked');
    assert.equal(prepared.mayDispatchSetup(c.report(), false), false);
    assert.equal(prepared.mayDispatchSetup({ schemaVersion: 1, status: 'unknown', checks: [] }, false), false);
    assert.ok(stripTypeScriptTypes(read('agent/extensions/headless-coordinator/index.ts'), { mode: 'transform' }).length);
    new vm.Script(read('agent/extensions/lib/setup-check.cjs'));
    const preparer = await import(pathToFileURL(path.join(root, scripts, 'prepare-coordinator.mjs')).href);
    assert.equal(typeof preparer.prepareCoordinator, 'function');
  });
  console.log(JSON.stringify({ groups, baseline: '20b6c5dd exact two-source RED retained', fixtureOnly: true, actualChildrenStarted: 0,
    limitations: 'Virtual filesystem/process/metadata/admission seams; no SDK/provider/model/OS closure qualification.' }));
  assert.deepEqual(failures, [], 'Item4 causal failures: ' + failures.join(', '));
})();
