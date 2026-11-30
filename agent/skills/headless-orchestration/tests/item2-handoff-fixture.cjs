'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { EventEmitter } = require('node:events');
module.exports = async function checkHandoff(root) {
  const launchFile = path.join(root, 'agent/skills/headless-orchestration/scripts/launch.mjs');
  const launchText = fs.readFileSync(launchFile, 'utf8');
  const launch = launchText.slice(launchText.indexOf('export function startPreparedHost('), launchText.indexOf('\n// Refresh the exported projection')).replace('export function', 'function');
  for (const [code, identity, expected] of [[1, false, true], [0, false, true], [0, true, false]]) {
    const files = new Map(), child = new EventEmitter(); child.pid = 42; let fds = 0, closed = 0;
    const filesystem = { writeFileSync(file, bytes, options) { assert.equal(options.flag, 'wx'); assert.ok(!files.has(file)); files.set(file, bytes); },
      openSync(_file, flags) { assert.equal(flags, 'wx'); return ++fds; }, closeSync() { closed++; }, readFileSync(file) { if (!files.has(file)) throw Error('absent'); return files.get(file); } };
    const context = { fs: filesystem, path, os: {}, fileURLToPath, pathToFileURL, Buffer, URL,
      process: { platform: 'win32', env: { SystemRoot: 'C:/Windows' }, argv: [] }, moduleURL: pathToFileURL(launchFile).href,
      validateRuntimeFreshness() {}, validateSharedSelection() {}, validateSharedRuntime() {}, childEnvironment: () => ({}), safeHostFailure: () => 'fixture',
      console: { error() {}, log() {} }, spawn() { throw Error('REAL_CHILD_DENIED'); } };
    vm.runInNewContext(launch + '\nthis.start=startPreparedHost;', context, { filename: launchFile });
    context.start('/external/config', { runDir: '/external/run', cwd: '/fixture/work', nodeExe: '/fixture/node' }, '/fixture/host', {
      filesystem, platform: 'win32', report() {}, spawnChild(command, args, options) {
        assert.match(command, /powershell\.exe$/); assert.equal(options.windowsHide, true); assert.equal(options.detached, false);
        assert.deepEqual(Array.from(options.stdio), ['ignore', 1, 2]);
        const script = Buffer.from(args.at(-1), 'base64').toString('utf16le'); assert.match(script, /Start-Process/); assert.match(script, /-WindowStyle Hidden/);
        return child;
      },
    });
    child.emit('spawn');
    if (identity) files.set(path.join('/external/run', 'host-launch.json'), JSON.stringify({ pid: 77, route: 'Start-Process Hidden' }));
    child.emit('close', code, null);
    assert.equal(closed, 2);
    assert.equal(files.has(path.join('/external/run', 'launch-failed.json')), expected);
    if (expected) assert.equal(JSON.parse(files.get(path.join('/external/run', 'launch-failed.json'))).code, 'HOST_BRIDGE_HANDOFF_FAILED');
    assert.equal(files.has(path.join('/external/run', 'started.json')), false); // Bridge success never invents host startup.
  }
};
module.exports.producer = async function producer(root) {
  const file = path.join(root, 'agent/extensions/headless-coordinator/launch.cjs');
  const realSetup = require('../../../extensions/lib/setup-check.cjs');
  const binding = require('../../../extensions/lib/l2-request-binding.cjs');
  for (const status of ['ready', 'unknown']) {
    const files = new Map(); let workers = 0;
    const sourceRoot = path.resolve('C:/fixture/public-source'), cwd = path.resolve('C:/fixture/workspace'), cli = path.resolve('C:/fixture/cli.js');
    const module = { exports: {} };
    const report = { schemaVersion: 1, status, checks: [], modelRequests: 0 };
    class Worker extends EventEmitter {
      constructor(_file, options) {
        super(); workers++; this.stdout = new EventEmitter(); this.stderr = new EventEmitter();
        assert.equal(options.workerData.kind, 'setup'); assert.equal(options.env.PI_LIVE_SOURCE_ROOT, sourceRoot); assert.equal(options.env.PI_LIVE_CLI_PATH, cli);
        assert.ok(path.isAbsolute(options.env.PSModuleAnalysisCachePath));
        assert.equal(options.env.PI_OFFLINE, '1');
        const request = JSON.parse(files.get(options.workerData.requestFile)); assert.equal(request.dryRun, true);
        assert.equal([...files.keys()].some(file => path.basename(file) === 'launch.json'), false);
        queueMicrotask(() => { this.emit('message', { report }); this.emit('exit', 0); });
      }
    }
    const metadata = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true, input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
    const context = { module, exports: module.exports, __dirname: path.dirname(file), process, Buffer, performance,
      require(id) {
        if (id === 'node:fs') return { existsSync: () => false, mkdirSync() {}, writeFileSync(file, text, options) { assert.equal(options.flag, 'wx'); assert.ok(!files.has(file)); files.set(file, text); } };
        if (id === 'node:worker_threads') return { Worker };
        if (id === 'node:child_process') return { spawn() { throw Error('LAUNCH_DENIED'); } };
        if (id.endsWith('runtime-freshness.cjs')) return { physical: value => value, publicLiveRoot: () => sourceRoot, liveCli: () => cli,
          publicModelMetadata: value => value, unobservedRuntime: () => ({}), coordinatorCache: root => path.join(root, 'cache/ModuleAnalysisCache') };
        if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue: value => value };
        if (id.endsWith('l2-request-binding.cjs')) return binding;
        if (id.endsWith('setup-check.cjs')) return { ...realSetup, directory: value => value, checkRequest: (input, c) => realSetup.checkRequest(input, c, { directory: value => value, writable: () => true }) };
        if (id.startsWith('node:')) return require(id);
        throw Error('DEPENDENCY_DENIED');
      } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    const result = await module.exports.dryRunRequest({ level: 3, task: 'owner', cwd, writeSet: ['src/'], evidenceRoots: [], publicModels: metadata,
      compositionIntent: binding.acceptComposition(undefined, 3, false), ownerSessionFile: '/owner/session' });
    assert.equal(workers, 1); assert.equal(result.status, status === 'ready' ? 'ready' : 'refused');
  }
};
// Real filesystem, physical/directory/model/composition checks and allocation.
// Only installation selection, the producer temp parent/platform, setup-worker
// completion and child/host effects are inert seams; no validator is replaced.
module.exports.allocation = async function allocation(root) {
  const freshness = require('../../../extensions/lib/runtime-freshness.cjs');
  const binding = require('../../../extensions/lib/l2-request-binding.cjs');
  const { stripTypeScriptTypes } = require('node:module');
  const parent = process.env.TEMP || process.env.TMPDIR;
  assert.ok(path.isAbsolute(parent)); freshness.physical(parent);
  const inside = (a, b) => { const r = path.relative(a, b); return !r || !r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r); };
  assert.equal(inside(root, parent) || inside(parent, root), false);
  const scratch = fs.mkdtempSync(path.join(parent, 'item2-allocation-'));
  freshness.physical(scratch);
  const sourceRoot = path.join(scratch, 'source'), cwd = path.join(scratch, 'workspace');
  for (const dir of [sourceRoot, cwd]) fs.mkdirSync(dir);
  const cli = path.join(sourceRoot, 'inert-cli.cjs'); fs.writeFileSync(cli, '// never executed\n', { flag: 'wx' });
  const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
    input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
  let workerStatus = 'ready', workerCount = 0, spawnCount = 0, forcedUUID;
  const requests = [], order = [];
  class Worker extends EventEmitter {
    constructor(_file, options) {
      super(); workerCount++; this.stdout = new EventEmitter(); this.stderr = new EventEmitter();
      assert.equal(options.workerData.kind, 'setup');
      const request = JSON.parse(fs.readFileSync(options.workerData.requestFile, 'utf8'));
      assert.equal(request.dryRun, true); assert.equal(fs.existsSync(path.join(request.runDir, 'launch.json')), false);
      assert.equal(options.env.PI_OFFLINE, '1'); assert.ok(path.isAbsolute(options.env.PSModuleAnalysisCachePath));
      requests.push(request);
      queueMicrotask(() => { this.emit('message', { report: { schemaVersion: 1, status: workerStatus, checks: [], modelRequests: 0, sourceRuntime: { revision: 'stable' } } }); this.emit('exit', 0); });
    }
  }
  const file = path.join(root, 'agent/extensions/headless-coordinator/launch.cjs'), module = { exports: {} };
  const context = { module, exports: module.exports, __dirname: path.dirname(file), Buffer, performance,
    // Redirect only the fixed producer Temp choice to owned external scratch.
    process: { platform: 'fixture', env: {}, execPath: process.execPath },
    require(id) {
      if (id === 'node:worker_threads') return { Worker };
      if (id === 'node:os') return { tmpdir: () => scratch };
      if (id === 'node:crypto') return { randomUUID: () => forcedUUID || require('node:crypto').randomUUID() };
      if (id.endsWith('runtime-freshness.cjs')) return { ...freshness, publicLiveRoot: () => sourceRoot, liveCli: () => cli };
      // Preserve the real sanitizer, but bridge VM data into its realm rather
      // than presenting foreign Object.prototype as inherited private input.
      if (id.endsWith('streaming-redactor.cjs')) return { sanitizeWorkerValue: value => require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs').sanitizeWorkerValue(JSON.parse(JSON.stringify(value))) };
      if (id === 'node:child_process') return { spawn() { throw Error('REAL_CHILD_DENIED'); } };
      if (id.startsWith('node:')) return require(id);
      return require(path.resolve(path.dirname(file), id));
    } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const producer = module.exports;
  const input = Object.freeze({ level: 3, task: 'owner', cwd, sourceRoot, writeSet: ['out.txt'], evidenceRoots: [], publicModels: models,
    compositionIntent: binding.acceptComposition(undefined, 3, false), ownerSessionFile: '/owner/session', launchId: require('node:crypto').randomUUID() });
  const setup = await producer.dryRunRequest(input);
  assert.equal(setup.status, 'ready', 'real setup must be ready: ' + setup.checks.filter(c => c.status === 'error' || c.status === 'blocked').map(c => c.id + ':' + c.code).join(',')); assert.ok(fs.existsSync(setup.runDir));
  const admitted = producer.validateLaunchInput(input); // Exact previous bug: existing setup root refused here.
  assert.notEqual(setup.launchId, input.launchId); assert.equal(admitted.launchId, input.launchId);
  assert.notEqual(admitted.root, setup.runDir); assert.equal(fs.existsSync(admitted.root), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(setup.runDir, 'request.json'), 'utf8')).launchId, setup.launchId);
  assert.equal(input.launchId, admitted.launchId);
  forcedUUID = input.launchId;
  const identityCollision = await producer.dryRunRequest(input);
  assert.equal(identityCollision.status, 'refused'); assert.equal(workerCount, 1);
  assert.equal(fs.existsSync(admitted.root), false); // Do not consume even a not-yet-created launch root.
  forcedUUID = undefined;

  let entry = fs.readFileSync(path.join(root, 'agent/extensions/headless-coordinator/index.ts'), 'utf8');
  entry = entry.replace(/^import .*?;\r?\n/gm, '').replaceAll('import.meta.url', 'moduleURL').replace('export default function', 'function');
  const Type = new Proxy({}, { get: (_t, name) => name === 'Object' ? properties => ({ properties }) : (...args) => ({ args }) });
  async function run(action, status, overrides = {}, wakeEffect = () => {}) {
    workerStatus = status; order.length = 0;
    let wakes = 0, launches = 0, captured, setupResult;
    const hooks = {}, tool = {};
    const api = { ...producer, status() { throw Error('STATUS_DENIED'); },
      dryRunRequest: async value => { captured = value; order.push('setup'); setupResult = await producer.dryRunRequest(value); return setupResult; },
      validateLaunchInput: value => { assert.equal(value, captured); order.push('validate'); return producer.validateLaunchInput(value); },
      launchRequest: value => {
        assert.equal(value, captured); order.push('launch'); launches++;
        return producer.launchRequest(value, { ownLaunch: false, spawnChild(_cmd, _args, options) {
          spawnCount++; assert.equal(options.windowsHide, true); assert.equal(options.env.PI_OFFLINE, '1');
          const child = new EventEmitter(); child.pid = 42; child.unref = () => {};
          queueMicrotask(() => child.emit('close', 0, null)); return child;
        } });
      } };
    const runtimeApi = { unobservedRuntime: () => ({}), withFreshness: value => value, toolBoundary: (_pi, _name, fn) => fn,
      resolveRuntime: () => ({ revision: 'stable' }), sameRuntime: (a, b) => a.revision === b.revision };
    const entryContext = { Type, randomUUID: require('node:crypto').randomUUID, isDeepStrictEqual: require('node:util').isDeepStrictEqual, structuredClone,
      moduleURL: pathToFileURL(path.join(root, 'agent/extensions/headless-coordinator/index.ts')).href,
      validateToolArguments: (_schema, call) => call.arguments,
      createRequire: () => id => id === './launch.cjs' ? api : id.endsWith('l2-request-binding.cjs') ? binding : runtimeApi };
    vm.runInNewContext(stripTypeScriptTypes(entry, { mode: 'transform' }) + '\nthis.install=headlessCoordinator;', entryContext);
    entryContext.install({ on: (name, fn) => { (hooks[name] ||= []).push(fn); }, registerTool: value => Object.assign(tool, value),
      events: { emit: (_name, payload) => { wakes++; order.push('wake'); assert.equal(payload.launchId, captured.launchId); wakeEffect(captured); payload.reply(Promise.resolve({ details: { id: 'wake' } })); } } });
    const ctx = { cwd, sessionManager: { getSessionFile: () => '/owner/session' }, modelRegistry: { find: (_p, id) => models.find(m => m.id === id) } };
    const args = { action, level: 3, task: 'owner', cwd, sourceRoot, writeSet: ['out.txt'], ...overrides };
    for (const fn of hooks.tool_execution_start) fn({ toolName: 'headless_coordinator', toolCallId: 'allocation', args }, ctx);
    const canonical = tool.prepareArguments(args);
    for (const fn of hooks.tool_call) assert.equal(fn({ toolName: 'headless_coordinator', toolCallId: 'allocation', input: canonical }, ctx), undefined);
    const result = await tool.execute('allocation', canonical, undefined, undefined, ctx);
    return { result, wakes, launches, captured, setupResult };
  }
  const good = await run('launch', 'ready', { launchId: input.launchId, runDir: setup.runDir });
  assert.equal(good.result.isError, undefined); assert.equal(good.wakes, 1); assert.equal(good.launches, 1);
  assert.deepEqual(order, ['setup', 'validate', 'wake', 'launch']);
  assert.ok(Object.isFrozen(good.captured)); assert.ok(Object.isFrozen(good.captured.writeSet));
  assert.equal(good.result.details.launchId, good.captured.launchId);
  assert.notEqual(good.captured.launchId, input.launchId); // Caller identity/path never selects either allocation.
  assert.notEqual(good.result.details.runDir, good.setupResult.runDir);
  assert.ok(fs.existsSync(path.join(good.result.details.runDir, 'launch.json')));
  assert.ok(fs.existsSync(path.join(good.setupResult.runDir, 'request.json')));
  const independent = await run('dry-run', 'ready');
  assert.equal(independent.result.details.status, 'ready'); assert.equal(independent.wakes, 0); assert.equal(independent.launches, 0);
  assert.equal(fs.existsSync(producer.validateLaunchInput(independent.captured).root), false);
  const refused = await run('launch', 'refused');
  assert.equal(refused.result.details.status, 'refused'); assert.equal(refused.wakes, 0); assert.equal(refused.launches, 0);
  const overlapWorkers = workerCount;
  const overlap = await run('launch', 'ready', { cwd: scratch });
  assert.equal(overlap.result.details.status, 'refused'); assert.equal(overlap.wakes, 0); assert.equal(overlap.launches, 0); assert.equal(workerCount, overlapWorkers);
  const existingId = path.basename(good.result.details.runDir).slice('pi-headless-'.length);
  assert.throws(() => producer.validateLaunchInput({ ...input, launchId: existingId }), /NEW_EXTERNAL_SCRATCH_REQUIRED/);
  assert.throws(() => producer.validateLaunchInput({ ...input, evidenceRoots: [scratch] }), /EXTERNAL_SCRATCH_OVERLAP/);
  forcedUUID = existingId;
  const collision = await run('launch', 'ready');
  assert.equal(collision.result.details.status, 'refused'); assert.equal(collision.wakes, 0); assert.equal(collision.launches, 0); assert.equal(workerCount, overlapWorkers);
  forcedUUID = undefined;
  const raced = await run('launch', 'ready', {}, captured => fs.mkdirSync(producer.validateLaunchInput(captured).root));
  assert.equal(raced.result.isError, true); assert.equal(raced.wakes, 1); // Final launch revalidates, never adopts the raced root.
  assert.equal(spawnCount, 1);
  assert.ok(requests.every(request => request.dryRun === true));
  console.log(JSON.stringify({ allocationFixtureScratch: scratch, actualChildrenStarted: 0 }));
};
// Full producer output, real preparation/final config/runtime validators and
// physical synthetic installations. Only finite tool/Git, shared-service IO,
// metadata SDK and Temp-parent seams are inert; no config validator is mocked.
module.exports.runtimeLayouts = async function runtimeLayouts(root) {
  const freshness = require('../../../extensions/lib/runtime-freshness.cjs');
  const binding = require('../../../extensions/lib/l2-request-binding.cjs');
  // Match the original caller's explicit ordered composition, as transported
  // by the producer; compositionIntent alone is not a complete L2 request.
  const requestedHelpers = [
    { agent: 'coder', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high' },
    { agent: 'reviewer', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high' },
  ];
  const compositionIntent = binding.acceptComposition(requestedHelpers, 2, true);
  const peers = ['@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-tui', 'typebox', 'jiti'];
  const { collector } = require('../../../extensions/lib/setup-check.cjs');
  const { createRequire } = require('node:module');
  const { randomUUID, createHash } = require('node:crypto');
  const scriptsRelative = 'agent/skills/headless-orchestration/scripts';
  const setup = await import(pathToFileURL(path.join(root, scriptsRelative, 'setup-check.mjs')).href);
  const prepared = await import(pathToFileURL(path.join(root, scriptsRelative, 'prepared-setup.mjs')).href);
  const layout = await import(pathToFileURL(path.join(root, scriptsRelative, 'frozen-runtime-layout.mjs')).href);
  const parent = process.env.TEMP || process.env.TMPDIR;
  assert.ok(path.isAbsolute(parent)); freshness.physical(parent);
  assert.ok(path.relative(root, parent).startsWith('..'));
  const scratch = fs.mkdtempSync(path.join(parent, 'item2-runtime-'));
  freshness.physical(scratch);
  const sourceRoot = path.join(scratch, 'source'), cwd = path.join(scratch, 'workspace'), evidence = path.join(scratch, 'evidence');
  const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { flag: 'wx' }); };
  const copies = require('../../../../tooling/fixture-copy.cjs').copier();
  const copy = (relative, target = path.join(sourceRoot, relative)) => {
    fs.mkdirSync(path.dirname(target), { recursive: true }); copies.file(path.join(root, relative), target);
  };
  for (const dir of [sourceRoot, cwd, evidence]) fs.mkdirSync(dir);
  copy('agent/extensions/lib/runtime-freshness.cjs');
  for (const name of ['launch.mjs', 'orchestrate-host.mjs', 'host-context.cjs', 'host-dispatch.mjs']) copy(scriptsRelative + '/' + name);
  copy('pi-orchestrator-extension/src/streaming-redactor.cjs');
  // Sparse candidate deliberately has no installed subagent entry. Identity
  // needs a public leaf, not its implementation; never load this inert file.
  write(path.join(sourceRoot, 'agent/extensions/subagent.ts'), '// inert synthetic subagent identity\n');
  for (const name of ['runtime-binding.cjs', 'client.mjs', 'selector.cjs', 'private-state.mjs', 'protocol.mjs', 'presentation.cjs', 'patches/runtime-policy.json']) copy('agent/shared-login/' + name);
  write(path.join(sourceRoot, 'pi-orchestrator-extension/package.json'), JSON.stringify({ version: '1.0.0' }));
  write(path.join(sourceRoot, 'pi-orchestrator-extension/src/index.ts'), '// inert public source fixture\n');
  const revision = 'a'.repeat(40);
  write(path.join(sourceRoot, '.git/HEAD'), revision + '\n');
  const observerSource = Buffer.from('// inert synthetic observer identity; never compiled\n');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const observerRelative = 'pi-orchestrator-extension/native/.build/windows-job-observer-' + hash(observerSource) + '.exe';
  write(path.join(sourceRoot, 'pi-orchestrator-extension/native/windows-job-observer.cs'), observerSource);
  write(path.join(sourceRoot, observerRelative), 'inert synthetic prebuilt identity; never executed');
  const installed = path.join(scratch, 'installed/node_modules');
  for (const name of peers) {
    const pkg = path.join(installed, name);
    write(path.join(pkg, 'package.json'), JSON.stringify({ name, version: '0.87.1', ...(name.endsWith('pi-coding-agent') ? { bin: { pi: 'dist/cli.js' } } : {}) }));
    write(path.join(pkg, 'dist/index.js'), '// inert synthetic public SDK/dependency\n');
  }
  const packageRoot = path.join(installed, '@earendil-works/pi-coding-agent');
  const cli = path.join(packageRoot, 'dist/cli.js'); write(cli, '// inert synthetic CLI; never executed\n');
  const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
    input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
  const savedEnvironment = { ...process.env };
  let serviceChecks = 0, sdkLoads = 0;
  // VM loads unchanged whole production modules, redirecting ONLY shared IO
  // modules and the fixed Temp parent. Runtime/config/physical gates stay real.
  const shared = {
    selection: (_env, cfg = {}) => cfg.sharedLoginDir,
    validateInstallations: entries => { serviceChecks++; assert.equal(entries.length, 2); },
    sharedPreflight: async (_cfg, _env, selected) => { serviceChecks++; return selected; },
  };
  const launchFile = path.join(sourceRoot, scriptsRelative, 'launch.mjs');
  const sourceRequire = createRequire(launchFile);
  const loadLaunch = (priorContainment = false) => {
    const context = { fs, path, os: { tmpdir: () => scratch }, fileURLToPath, pathToFileURL, URL, Buffer, randomUUID, JSON,
      moduleURL: pathToFileURL(launchFile).href,
      process: { env: process.env, platform: 'fixture', execPath: process.execPath, argv: [] }, console,
      spawn() { throw Error('REAL_HOST_DENIED'); }, probeMemorySessionApi: require('../scripts/host-context.cjs').probeMemorySessionApi,
      createRequire: () => id => /shared-login[\\/](?:selector|runtime-binding)\.cjs$/.test(id) ? shared : sourceRequire(id),
      offlineImport: async url => { assert.ok(url.endsWith('/agent/shared-login/client.mjs')); return shared; } };
    let text = fs.readFileSync(launchFile, 'utf8');
    if (priorContainment) {
      // Exact deficient production block, not a mock config/validator. The
      // complete prior launch module runs through the SAME producer callback.
      const start = text.indexOf('  // L2 consumes the producer-selected live source');
      const end = text.indexOf('\n  for (const file of [cfgPath', start);
      assert.ok(start > 0 && end > start);
      text = text.slice(0, start) + "  for (const key of ['extension', 'sdkEntry', 'piCli']) {\n    if (!inside(cfg.frozenRoot, cfg[key]) || !fs.statSync(cfg[key]).isFile()) throw new Error('FROZEN_HOST_INPUT_REQUIRED');\n  }" + text.slice(end);
    }
    vm.runInNewContext(text.slice(0, text.lastIndexOf('\nif (process.argv[1]')).replace(/^import .*?;\r?\n/gm, '').replaceAll('import.meta.url', 'moduleURL')
      .replace(/\bexport /g, '').replace(/\bimport\(/g, 'offlineImport(')
      + '\nthis.api={startupOutput,startupFailure,validateConfig,childEnvironment,validateStockHostScripts,validateHostSdk,admitSharedSelection,validateSharedRuntime,validateRuntimeFreshness,startPreparedHost,launch};', context, { filename: launchFile });
    return context.api;
  };
  try {
    process.env.PI_LIVE_SOURCE_ROOT = sourceRoot; process.env.PI_LIVE_CLI_PATH = cli;
    const live = freshness.resolveRuntime({ sourceRoot }); assert.equal(live.state, 'live');
    const launch = loadLaunch(); let selectedLaunch = loadLaunch(true);
    const prepFile = path.join(root, scriptsRelative, 'prepare-coordinator.mjs');
    const prepContext = { fs, path, fileURLToPath, pathToFileURL, URL, process, performance, console, JSON, ...launch,
      inspectSetup: setup.inspectSetup, ...prepared, ...layout,
      ...(await import(pathToFileURL(path.join(root, scriptsRelative, 'l2-helper-request-contract.mjs')).href)), moduleURL: pathToFileURL(prepFile).href,
      createRequire: location => {
        const resolver = createRequire(location);
        const wrapped = id => id.endsWith('streaming-redactor.cjs')
          ? { sanitizeWorkerValue: value => resolver(id).sanitizeWorkerValue(JSON.parse(JSON.stringify(value))) } : resolver(id);
        wrapped.resolve = resolver.resolve; return wrapped;
      },
      offlineImport: async url => { assert.equal(url, pathToFileURL(launchFile).href); return selectedLaunch; } };
    // Preserve every producer function and branch, including actual writes and
    // checkPreparedSetup's real validateConfig callback, not a fabricated cfg.
    const prepText = fs.readFileSync(prepFile, 'utf8');
    vm.runInNewContext(prepText.slice(0, prepText.lastIndexOf('\nif (process.argv[1]')).replace(/^import .*?;\r?\n/gm, '').replaceAll('import.meta.url', 'moduleURL')
      .replace(/\bexport /g, '').replace(/\bimport\(/g, 'offlineImport(')
      + '\nthis.api={prepareCoordinator,freezePublic};', prepContext, { filename: prepFile });
    const sdk = { ModelRuntime: { create: async () => ({ getModel: (_provider, id) => models.find(m => m.id === id) }) },
      createAgentSession() { throw Error('MODEL_SESSION_DENIED'); }, DefaultResourceLoader() {}, SettingsManager() {},
      SessionManager: { inMemory: () => new Proxy({}, { get: (_target, key) => () => key === 'isPersisted' ? false : undefined }) } };
    async function prepareWith(api) {
      selectedLaunch = api;
      const launchId = randomUUID(), runDir = path.join(scratch, 'pi-headless-' + launchId);
      for (const name of ['home', 'cache']) fs.mkdirSync(path.join(runDir, name), { recursive: true });
      // The ordinary producer enters preparation with this exact environment.
      Object.assign(process.env, require('../../../extensions/headless-coordinator/launch.cjs').outerEnvironment(runDir));
      const request = { level: 2, launchId, runDir, sourceRoot, cwd, evidenceRoots: [evidence], writeSet: ['out.txt'], task: 'Only out.txt', publicModels: models,
        requestedHelpers, compositionIntent, dryRun: true };
      assert.deepEqual(binding.assertComposition(request), requestedHelpers);
      const requestFile = path.join(runDir, 'request.json'); write(requestFile, JSON.stringify(request));
      const report = await prepContext.api.prepareCoordinator(requestFile, { setup: {
        probeTool: () => ({ fixtureOnly: true }), gitFiles: () => ({ stdout: 'offline' }), readGitOutput: () => revision,
        selection: () => evidence, validateInstallations: shared.validateInstallations, sharedPreflight: shared.sharedPreflight,
      }, admit: () => shared.validateInstallations([{ entry: cli }, { entry: path.join(packageRoot, 'dist/index.js') }]),
      loadMetadataSdk: async () => { sdkLoads++; return sdk; }, startHost() { throw Error('REAL_HOST_DENIED'); } });
      assert.ok(report, 'real preparation must return its setup report');
      return { report, request, runDir };
    }
    const prior = await prepareWith(selectedLaunch);
    assert.equal(prior.report.status, 'refused');
    assert.equal(prior.report.checks.find(row => row.id === 'request.composition')?.status, 'ok');
    assert.equal(prior.report.checks.find(row => row.id === 'prepared.config')?.status, 'error');
    assert.ok(prior.report.checks.filter(row => row.id !== 'prepared.config').every(row => ['ok', 'not-applicable'].includes(row.status)));
    const priorConfig = path.join(prior.runDir, 'run/config.json');
    assert.throws(() => selectedLaunch.validateConfig(priorConfig, { requireLogin: false }), /FROZEN_HOST_INPUT_REQUIRED/);
    const { report, request, runDir } = await prepareWith(launch);
    const configRow = report.checks.find(row => row.id === 'prepared.config');
    assert.equal(configRow?.status, 'ok', 'valid production L2 split layout: ' + configRow?.code);
    assert.equal(report.status, 'ready', 'all production preparation checks must succeed');
    assert.equal(fs.existsSync(path.join(runDir, 'prepared.json')), false); // Dry-run never dispatches.
    assert.ok(serviceChecks > 0 && sdkLoads > 0);
    const configPath = path.join(runDir, 'run/config.json'), cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(cfg.sdkEntry, path.join(packageRoot, 'dist/index.js')); assert.equal(cfg.frozenRoot, sourceRoot);
    assert.deepEqual(cfg.writeSet, request.writeSet);
    assert.deepEqual(cfg.requestedHelpers, requestedHelpers);
    assert.deepEqual(cfg.compositionIntent, compositionIntent);
    const checkConfig = async (value, accepted) => {
      fs.writeFileSync(configPath, JSON.stringify(value));
      const c = collector(); await prepared.checkPreparedSetup(c, { config: () => launch.validateConfig(configPath, { requireLogin: false }),
        environment: () => launch.childEnvironment(value),
        admission: async () => { await launch.admitSharedSelection(value); launch.validateSharedRuntime(value); },
        scripts: () => launch.validateStockHostScripts(value), sdk: () => launch.validateHostSdk(value, { loadSdk: async () => sdk }),
        metadata: () => freshness.publicModelMetadata(models) });
      assert.equal(c.checks.find(row => row.id === 'prepared.config').status, accepted ? 'ok' : 'error');
      if (accepted) assert.equal(c.report().status, 'ready');
    };
    for (const key of ['sdkEntry', 'piCli', 'extension']) {
      const substitute = path.join(scratch, 'substitute-' + key + '.js'); write(substitute, fs.readFileSync(cfg[key]));
      await checkConfig({ ...cfg, [key]: substitute }, false);
    }
    await checkConfig({ ...cfg, runtimeFreshness: undefined }, false);
    await checkConfig({ ...cfg, runtimeFreshness: { ...cfg.runtimeFreshness, cliSha256: '0'.repeat(64) } }, false);
    await checkConfig({ ...cfg, sdkEntry: packageRoot }, false);
    await checkConfig({ ...cfg, evidenceRoots: [cwd] }, false);
    await checkConfig({ ...cfg, model: 'gpt-6.1-sol' }, false);
    await checkConfig(cfg, true);
    // Real existing freeze producer relocates the SAME complete prepared output;
    // no kit acquisition repair/authority or replacement config object here.
    const observations = [];
    function visit(dir, allowed, prefix = '') {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const relative = prefix + entry.name;
        if (entry.isDirectory()) visit(path.join(dir, entry.name), allowed, relative + '/');
        else if (allowed(relative)) { const bytes = fs.readFileSync(path.join(dir, entry.name)); observations.push({ relative, bytes, sha256: hash(bytes), gitBlob: 'b'.repeat(40) }); }
      }
    }
    const observerBytes = fs.readFileSync(path.join(sourceRoot, observerRelative));
    const frozenRoot = path.join(scratch, 'frozen');
    await prepContext.api.freezePublic({ ...request, frozenReason: 'offline L3 fixture' }, live, frozenRoot, {
      runGit: () => revision, pinnedFiles: async (selectedSource, selectedRevision, allowed) => {
        assert.equal(selectedSource, sourceRoot); assert.equal(selectedRevision, revision);
        assert.equal(typeof allowed, 'function'); visit(sourceRoot, allowed); return observations;
      },
      pinnedObserver: () => ({ source: { sha256: hash(observerSource) }, helper: { relative: observerRelative, bytes: observerBytes, sha256: hash(observerBytes) } }),
    });
    const frozenCli = path.join(frozenRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
    const frozenRuntime = freshness.resolveRuntime({ cli: frozenCli, sourceRoot: frozenRoot, reason: 'offline L3 fixture' });
    assert.equal(frozenRuntime.state, 'intentional-freeze');
    const frozenCfg = { ...cfg, level: 3, frozenRoot, runtimeFreshness: frozenRuntime, piCli: frozenCli,
      sdkEntry: path.join(path.dirname(frozenCli), 'index.js'), extension: path.join(frozenRoot, 'pi-orchestrator-extension/src/index.ts') };
    await checkConfig(frozenCfg, true);
    assert.equal(launch.validateRuntimeFreshness(frozenCfg).state, 'intentional-freeze');
    for (const key of ['sdkEntry', 'piCli', 'extension']) {
      const escaped = { ...frozenCfg, [key]: cfg[key] };
      await checkConfig(escaped, false);
      assert.throws(() => launch.validateConfig(configPath, { requireLogin: false }), /FROZEN_HOST_INPUT_REQUIRED/);
      assert.throws(() => launch.validateRuntimeFreshness(escaped), /RUNTIME_IMPORTED_SOURCE_CHANGED|RUNTIME_SELECTION_CHANGED/);
    }
    for (const key of ['cliSha256', 'sdkSha256', 'sourceSha256', 'revision']) {
      assert.throws(() => launch.validateRuntimeFreshness({ ...frozenCfg,
        runtimeFreshness: { ...frozenRuntime, [key]: '0'.repeat(key === 'revision' ? 40 : 64) } }), /RUNTIME_SELECTION_CHANGED/);
    }
    assert.throws(() => launch.validateRuntimeFreshness({ ...frozenCfg,
      runtimeFreshness: { ...frozenRuntime, frozenReason: undefined } }), /RUNTIME_SELECTION_REFUSED/);
    await checkConfig({ ...frozenCfg, level: 2 }, false); // A level flag is not live admission authority.
    await checkConfig(cfg, true);
    copies.verify();
    console.log(JSON.stringify({ runtimeFixtureScratch: scratch, actualChildrenStarted: 0, l3Freeze: 'real freezePublic on synthetic independent inputs',
      oldContainment: 'FROZEN_HOST_INPUT_REQUIRED', repairedLiveL2: 'ready', frozenL3Controls: 'passed' }));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in savedEnvironment)) delete process.env[key];
    Object.assign(process.env, savedEnvironment);
  }
};
module.exports.generatedWindow = async function generatedWindow(root) {
  const { transformWindowFeature } = await import(pathToFileURL(path.join(root, 'agent/shared-login/patches/window-feature.mjs')).href);
  // Adapter-owned NONAUTH external scratch only. Real independent public CODE
  // copies; no live SDK, credentials, service publication or window is used.
  const parent = process.env.TEMP || process.env.TMPDIR;
  assert.ok(path.isAbsolute(parent));
  assert.ok(path.relative(root, parent).startsWith('..'));
  const scratch = fs.mkdtempSync(path.join(parent, 'item2-window-code-'));
  assert.equal(path.relative(fs.realpathSync.native(scratch), scratch), '');
  const generated = {};
  for (const name of ['window.cjs', 'bootstrap.cjs']) {
    const target = path.join(scratch, name);
    const copy = require('../../../../tooling/fixture-copy.cjs').copier();
    copy.file(path.join(root, 'agent/window', name), target); copy.verify();
    // Recover only the public reviewed generator input, excluding the known
    // pre-existing retry/switch additions. The unchanged generator's exact
    // hashes MUST admit these bytes; no hash override or arbitrary template.
    let text = fs.readFileSync(target, 'utf8');
    if (name === 'window.cjs') text = text
      .replace(/const \{ claimFreshLaunch, prepareWindowRetrySettings \} = require\('\.\/retry-settings\.cjs'\);\r?\n/, '')
      // Recover the generator's reviewed input only in this disposable copy.
      // Current fresh-window prerequisite stays untouched in product source.
      .replaceAll('validateFreshWindowTarget', 'validateInstallation')
      .replace(/   \/\/ This admits only a fresh child target, never this caller's imported SDK\.\r?\n/, '')
      .replace(/  const retryLaunch = claimFreshLaunch\(launchDir\);\r?\n/, '')
      .replace(/  const retrySettings = prepareWindowRetrySettings\(request, retryLaunch\);\r?\n/, '')
      .replace('folder, retrySettings });', 'folder });');
    else {
      const start = text.indexOf('// Run on the SDK\'s cancellable admission events,');
      assert.ok(start > 0);
      const end = text.indexOf('async function createRuntime(request)', start);
      text = text.slice(0, start) + text.slice(end);
      text = text.replace(' const admission = switchAdmission(request, selections.get(request));\n', '')
        .replace('extensionFactories: [admission], ', '').replace('main, createRuntime, switchAdmission', 'main, createRuntime');
    }
    const relative = 'agent/window/' + name;
    let after = Buffer.from(text), baseline;
    if (name === 'window.cjs') {
      // This staged public file is all CRLF, unlike the reviewed generator's
      // mixed-newline output. Recover only its public pre-feature CODE shape;
      // the unchanged generator must hash-admit that complete input itself.
      const edits = JSON.parse(fs.readFileSync(path.join(root, 'agent/shared-login/patches/window-feature.json'), 'utf8')).baselines.live.files[relative].edits;
      let before = text.replaceAll('\r\n', '\n');
      for (const op of [...edits].reverse()) {
        const old = op.newText.replaceAll('\r\n', '\n');
        assert.equal(before.split(old).length, 2, 'unique public generator anchor');
        before = before.replace(old, op.oldText.replaceAll('\r\n', '\n'));
      }
      baseline = Buffer.from(before.replaceAll('\n', '\r\n'));
      after = transformWindowFeature(relative, baseline); // Exact before/after hashes stay active.
    } else baseline = transformWindowFeature(relative, after, { undo: true });
    const actual = transformWindowFeature(relative, baseline);
    assert.deepEqual(actual, after); fs.writeFileSync(target, actual);
    generated[name] = fs.readFileSync(target, 'utf8');
  }
  let capabilities = 0, filesystemTouches = 0, launches = 0;
  const request = { piCli: '/synthetic/unsupported/cli.js', agentDir: '/must-not-read', folder: '/fixture/work', readyFile: '/fixture/ready' };
  const fakeFs = new Proxy({}, { get: (_target, name) => async () => { filesystemTouches++; if (name === 'readFile') return JSON.stringify(request); throw Error('CREDENTIAL_PROJECT_IO_DENIED'); } });
  const unsupported = () => { throw Error('SHARED_LOGIN_RUNTIME_UNSUPPORTED'); };
  const shared = { selection: () => '/synthetic/shared', validateInstallation: unsupported,
    sharedPreflight: async () => { capabilities++; throw Error('CAPABILITY_IO_DENIED'); }, sharedFailure: () => 'SHARED_LOGIN_RUNTIME_UNSUPPORTED' };
  const modules = {};
  function load(name) {
    const module = { exports: {} };
    const context = { module, exports: module.exports, __dirname: scratch, pathToFileURL,
      process: { env: {}, argv: [] }, console: { error() {} },
      offlineImport: async () => shared,
      require(id) {
        if (id === './window.cjs') return modules.window;
        if (/shared-login\/(?:selector|runtime-binding|presentation)\.cjs$/.test(id)) return shared;
        if (id === './retry-settings.cjs') return { claimFreshLaunch() { launches++; }, prepareWindowRetrySettings() { launches++; } };
        if (id === 'node:fs/promises') return fakeFs;
        if (id === 'node:fs') return { watch() { launches++; throw Error('WATCH_DENIED'); } };
        if (id === 'node:child_process') return { spawn() { launches++; throw Error('PROCESS_DENIED'); } };
        if (id.startsWith('node:')) return require(id);
        throw Error('DEPENDENCY_DENIED');
      } };
    vm.runInNewContext(generated[name].replace(/\bimport\(/g, 'offlineImport('), context, { filename: path.join(scratch, name) });
    return module.exports;
  }
  modules.window = load('window.cjs');
  const bootstrap = load('bootstrap.cjs');
  await assert.rejects(modules.window.openWindow({ mode: 'new', target: 'must-not-create' }, request, { launch() { launches++; } }), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  await assert.rejects(bootstrap.createRuntime({ ...request }), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  assert.equal(capabilities, 0); assert.equal(filesystemTouches, 0); assert.equal(launches, 0);
  let published;
  modules.window.publishReady = async (_request, result) => { published = result; };
  await bootstrap.main('/synthetic/request.json', { present() { launches++; } });
  assert.equal(published.error, 'SHARED_LOGIN_RUNTIME_UNSUPPORTED'); assert.equal(filesystemTouches, 1); // Sole synthetic request read.
  assert.equal(capabilities, 0); assert.equal(launches, 0);
  return scratch;
};
