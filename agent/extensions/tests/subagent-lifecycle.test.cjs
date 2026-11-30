'use strict';
// Model-free causal tests of the actual registered helper, with no OS children
// or real clock. Protocol/closure gates are explicit EventEmitter events.
const assert = require('node:assert/strict');
const { EventEmitter, getEventListeners } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { test } = require('node:test');
const { StringDecoder } = require('node:string_decoder');
const { sanitizeWorkerValue, sanitizeWorkerText } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const helperPath = process.env.L2_SOURCE_UNDER_TEST || path.resolve(__dirname, '../subagent.ts');
const launchPath = path.resolve(__dirname, '../lib/pi-child-launch.ts');

function compile(file, bindings, tail) {
  const source = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'transform' })
    .replace(/^import .*;\r?$/gm, '')
    .replace(/^const (?:publicRequire = createRequire|\{[^\n]+\} = (?:createRequire|publicRequire))[^\n]*;\r?$/gm, '')
    .replace('export default function subagentExtension', 'function subagentExtension')
    .replace(/^export /gm, '')
    .replaceAll('import.meta.url', JSON.stringify(require('node:url').pathToFileURL(file).href));
  const freshness = { state: 'live', observedAt: 'fixture-observation', piVersion: '0.87.1', orchestratorVersion: null, revision: null, cli: '/installed/cli.js' };
  const { withFreshness, freshnessLine, toolBoundary, sameRuntime } = require('../lib/runtime-freshness.cjs');
  const injected = { process: undefined, require: undefined, setTimeout: undefined, clearTimeout: undefined,
    childBinding: () => undefined,
    observeRuntime: () => ({ ...freshness }), resolveRuntime: () => ({ ...freshness }),
    withFreshness, freshnessLine, toolBoundary, sameRuntime,
    scrubWindowsKeys: require('../lib/windows-environment.cjs').scrubWindowsKeys,
    windowsValue: require('../lib/windows-environment.cjs').windowsValue,
    getAgentDir: () => '/private/home/.pi/agent',
    sanitizeWorkerValue, sanitizeWorkerText, StringDecoder, createCapture: require('../lib/helper-diagnostics.cjs').createCapture,
    randomUUID: require('node:crypto').randomUUID,
    ...bindings };
  // Keep production values and the actual sanitizer in one realm. A foreign
  // Object.prototype is private metadata to the real privacy projector.
  return vm.runInThisContext('(function({' + Object.keys(injected).join(',') + '}) {\n' + source + '\nreturn ' + tail + '\n})', { filename: file })(injected);
}

function clock() {
  const pending = new Set();
  const scheduled = [];
  return {
    pending, scheduled,
    setTimeout(fn, ms) { const h = { fn, ms, unref() {} }; pending.add(h); scheduled.push(h); return h; },
    clearTimeout(h) { pending.delete(h); },
  };
}
function harness({ spawnError, prepareError, runtimeError, tools = [], owned, commandSelection, decoderTrace,
  source = helperPath, captureApi = require('../lib/helper-diagnostics.cjs'), hostDiagnostics = false, envelopeHost = false, agentName = 'probe' } = {}) {
  const time = clock(), children = [], treeActions = [], launches = [];
  // Optional observation only: decoding still uses the real Node implementation.
  const Decoder = decoderTrace ? class extends StringDecoder {
    constructor(encoding) { super(encoding); this.record = { text: '', ends: 0 }; decoderTrace.push(this.record); }
    write(bytes) { const text = super.write(bytes); this.record.text += text; return text; }
    end() { const text = super.end(); this.record.text += text; this.record.ends++; return text; }
  } : StringDecoder;
  const agent = { name: agentName, description: 'fixture', systemPrompt: 'read only', tools };
  const extension = compile(source, {
    createCapture: captureApi.createCapture,
    Buffer, console, AbortSignal, StringDecoder: Decoder, NO_FORCE_KILL_GUARD_READY_MARKER: 'NO_FORCE_KILL_GUARD_READY:v1',
    process: { env: { ...process.env, PI_CLI_PATH: '/installed/cli.js', ...(owned ? { PI_HEADLESS_COORDINATOR_NO_FORCE_KILL: '1' } : {}) }, platform: 'win32' },
    createRequire: () => name => { assert.equal(name, 'jiti'); return () => ({ import: async file => { assert.match(file, /worker-ownership\.ts$/); return owned.api; } }); },
    existsSync: () => true, readdirSync: () => ['probe.json'], readFileSync: () => JSON.stringify(agent), writeFileSync() { throw Error('unexpected write'); },
    homedir: () => '/private/home', join: path.join, basename: path.basename,
    Type: new Proxy({}, { get: () => (...args) => args }),
    resolveRuntime: () => { if (runtimeError) throw runtimeError; return { cli: '/installed/cli.js', state: 'live', observedAt: 'fixture-observation', piVersion: '0.87.1', revision: null }; },
    resolvePiChildCommand: () => { if (prepareError) throw prepareError; return commandSelection ? commandSelection() : { command: '/node.exe', argsPrefix: ['/installed/cli.js'], launchRuntime: 'node', runtimeFreshness: { sourceRoot: '/inert-public-source' } }; },
    getPiChildFirstJsonTimeoutMs: () => 60000,
    isPiJsonProtocolEvent: e => ['session', 'message_end', 'agent_end'].includes(e?.type),
    killOwnedProcessTree: (...args) => treeActions.push(args),
    setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    spawn(command, args, options) {
      assert.equal(Boolean(owned), false, 'noForceKill must not raw-spawn');
      if (spawnError) throw spawnError;
      const c = new EventEmitter();
      Object.assign(c, { pid: 123, stdout: new EventEmitter(), stderr: new EventEmitter(), actions: [], input: [],
        stdin: Object.assign(new EventEmitter(), { write: task => c.input.push(task), end: () => c.input.push('EOF') }),
        kill: (...args) => { c.actions.push(args); return true; } });
      children.push(c); launches.push({ command, args: Array.from(args), options }); return c;
    },
  }, '({ subagentExtension, createSubagentExtension });');
  let tool, command; const slashResults = [], publications = [], callbacks = {}, hostCallbacks = {}, durable = [];
  const pi = { on(name, callback) { callbacks[name] = callback; }, registerTool(t) { tool = t; }, registerCommand(_name, c) { command = c; }, sendMessage: result => slashResults.push(result), events: { emit(name, value) { publications.push({ name, value }); } } };
  if (hostDiagnostics) {
    const publish = (name, value) => durable.push({ name, value: sanitizeWorkerValue(value) });
    const host = diagnosticHost(captureApi, envelopeHost ? realHostPut(publish) : publish);
    host.factory({ on(name, callback) { hostCallbacks[name] = callback; } });
    host.compose(extension.createSubagentExtension)(pi);
  } else extension.subagentExtension(pi);
  const invoke = (signal, overrides = {}, context = {}, callId = 'call') => {
    const input = { agent: agentName, task: 'no tools', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high', ...overrides };
    hostCallbacks.tool_call?.({ toolName: 'subagent', toolCallId: callId, input });
    return tool.execute(callId, input, signal, undefined, { cwd: '/private/project', ...context }).catch(error => error.toolResult ?? Promise.reject(error));
  };
  const finishDiagnostics = restored => hostCallbacks.message_end?.({ message: { role: 'toolResult', toolName: 'subagent', toolCallId: 'call', ...restored } });
  return { time, children, launches, treeActions, invoke, command, slashResults, publications, callbacks, durable, finishDiagnostics };
}
const data = (child, text) => child.stdout.emit('data', Buffer.from(text));
const assistant = (text = 'OK', stopReason = 'stop') => JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], stopReason } });
const content = r => r.content[0].text;
async function microtasks() { await Promise.resolve(); await Promise.resolve(); }

test('withheld first protocol stays pending with zero watchdog scheduling, then fragmented/noise-prefixed completion', async () => {
  const h = harness(), controller = new AbortController(); let settled = false;
  const p = h.invoke(controller.signal).then(r => { settled = true; return r; });
  const child = h.children[0];
  try {
    data(child, 'startup diagnostic\n{"type":"noise"}\n{malformed}\n');
    await microtasks(); assert.equal(settled, false);
    assert.equal(h.time.scheduled.length, 0, 'startup delay must never schedule a watchdog');
    assert.equal(child.actions.length, 0); assert.equal(h.treeActions.length, 0);
    const wire = '{"type":"session"}\n' + assistant() + '\n{"type":"agent_end"}';
    data(child, wire.slice(0, 9)); await microtasks(); assert.equal(settled, false);
    data(child, wire.slice(9, 40)); data(child, wire.slice(40));
    child.emit('exit', 0); child.emit('close', 0);
    const r = await p; assert.equal(r.isError, undefined); assert.equal(content(r), 'OK');
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    const { args, options } = h.launches[0];
    assert.equal(options.windowsHide, true); assert.equal(options.shell, false);
    assert.equal(options.env.PSModuleAnalysisCachePath, process.env.PSModuleAnalysisCachePath);
    for (const flag of ['--no-extensions', '--no-context-files', '--no-tools']) assert.equal(args.includes(flag), false);
    for (const [flag, value] of [['--provider', 'openai-codex'], ['--model', 'gpt-6.1-sol'], ['--thinking', 'high']]) assert.equal(args[args.indexOf(flag) + 1], value);
    assert.equal(args.includes('--tools'), false); assert.equal(child.input[0], 'no tools');
  } finally { child.emit('close', 0); await p; }
});

test('pre-aborted calls do not spawn or deliver stdin', async () => {
  const h = harness(), c = new AbortController(); c.abort();
  // Release an accidentally launched fake even on RED; never leave pending work.
  const p = h.invoke(c.signal); h.children.forEach(child => child.emit('close', 0));
  const r = await p; assert.equal(r.isError, true); assert.match(content(r), /aborted/);
  assert.equal(h.children.length, 0); assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
});

test('spawn failure and emitted spawn error detach cancellation', async () => {
  const failed = harness({ spawnError: Error('spawn fixture failure') });
  assert.match(content(await failed.invoke()), /spawn fixture failure/);
  const h = harness(), c = new AbortController(), p = h.invoke(c.signal), child = h.children[0];
  child.emit('error', Error('emitted spawn error')); const r = await p;
  assert.equal(r.isError, true); assert.match(content(r), /emitted spawn error/);
  assert.equal(getEventListeners(c.signal, 'abort').length, 0);
  c.abort(); assert.equal(child.actions.length, 0); assert.equal(h.treeActions.length, 0); child.emit('close', -1);
});

test('empty natural close preserves useful no-output error and detaches cancellation', async () => {
  const empty = harness(), ec = new AbortController(), ep = empty.invoke(ec.signal);
  empty.children[0].emit('close', 0); const er = await ep;
  assert.equal(er.isError, true); assert.match(content(er), /produced no output/);
  assert.equal(getEventListeners(ec.signal, 'abort').length, 0); assert.equal(empty.time.scheduled.length, 0);
});

test('stderr-only exit zero is failure, never a fabricated assistant result', async () => {
  const h = harness(), p = h.invoke();
  h.children[0].stderr.emit('data', Buffer.from('extension readiness marker only'));
  h.children[0].emit('close', 0);
  const result = await p;
  assert.equal(result.isError, true);
  assert.match(content(result), /produced no output/);
  assert.ok(result.details.runtimeFreshness);
});

test('abort after closure or root exit cannot act on a stale PID', async () => {
  for (const exitBeforeClose of [false, true]) {
    const h = harness(), c = new AbortController(), p = h.invoke(c.signal), child = h.children[0];
    data(child, assistant() + '\n');
    if (exitBeforeClose) child.emit('exit', 0); else child.emit('close', 0);
    c.abort(); child.emit('close', 0);
    const r = await p; assert.equal(r.isError, undefined);
    assert.equal(child.actions.length, 0); assert.equal(h.treeActions.length, 0);
    assert.equal(h.time.scheduled.length, 0); assert.equal(getEventListeners(c.signal, 'abort').length, 0);
  }
});

test('explicit active cancellation remains distinct, waits for close, and has no redundant delayed escalation', async () => {
  const h = harness(), c = new AbortController(); let settled = false;
  const p = h.invoke(c.signal).then(r => { settled = true; return r; }), child = h.children[0];
  c.abort(); await microtasks(); assert.equal(settled, false);
  child.emit('exit', 0); child.emit('close', 0); const r = await p;
  assert.equal(r.isError, true); assert.match(content(r), /aborted/);
  assert.equal(child.actions.length, 1); assert.equal(h.treeActions.length, 1);
  assert.equal(h.time.scheduled.length, 0); assert.equal(getEventListeners(c.signal, 'abort').length, 0);
  const active = h.treeActions[0][2]; assert.equal(typeof active, 'function'); assert.equal(active(), false);
});

test('terminal assistant errors still fail and auto-recovered failures remain successful', async () => {
  for (const recovered of [false, true]) {
    const h = harness({ tools: ['read', 'grep', 'find', 'ls'] }), p = h.invoke(), child = h.children[0];
    data(child, assistant('partial', 'error') + '\n');
    if (recovered) data(child, '{"type":"agent_end","willRetry":true}\n' + assistant('recovered') + '\n');
    child.emit('close', 0); const r = await p;
    if (recovered) { assert.equal(r.isError, undefined); assert.match(content(r), /recovered/); }
    else { assert.equal(r.isError, true); assert.match(content(r), /artifacts_may_exist/); }
    const args = h.launches[0].args; assert.equal(args[args.indexOf('--tools') + 1], 'read,grep,find,ls');
  }
});

test('truncated or unknown assistant completion is not writer success', async () => {
  for (const reason of ['length', 'toolUse', 'unknown']) {
    const h=harness(),p=h.invoke();data(h.children[0],assistant('partial',reason)+'\n');h.children[0].emit('close',0);
    const r=await p;assert.equal(r.isError,true);assert.ok(r.details.runtimeFreshness);
  }
});

test('later agent or assistant start invalidates an older terminal answer', async () => {
  for (const next of [{ type: 'agent_start' }, { type: 'message_start', message: { role: 'assistant', content: [] } }]) {
    const h = harness(), p = h.invoke(), child = h.children[0];
    data(child, assistant('retained partial work') + '\n{"type":"agent_end"}\n' + JSON.stringify(next) + '\n');
    child.emit('close', 0);
    const r = await p; assert.equal(r.isError, true); assert.match(content(r), /incomplete/);
    assert.match(content(r), /retained partial work/); assert.ok(r.details.runtimeFreshness);
  }
});

test('early stdin stream error is a failed result after natural closure', async () => {
  const h = harness(), p = h.invoke(), child = h.children[0];
  let emitted;
  try { child.stdin.emit('error', Object.assign(Error('fixture pipe'), { code: 'EPIPE' })); }
  catch (error) { emitted = error; }
  data(child, assistant('partial work') + '\n'); child.emit('close', 0);
  const r = await p; assert.equal(emitted, undefined, 'stdin errors must be handled');
  assert.equal(r.isError, true); assert.match(content(r), /SUBAGENT_STDIN_FAILED/); assert.ok(r.details.runtimeFreshness);
});

test('launch resolution and protocol recognition remain unchanged', () => {
  const launch = compile(launchPath, {
    process: { env: { PSModuleAnalysisCachePath: process.env.PSModuleAnalysisCachePath }, platform: 'win32', execPath: '/runtime/node.exe' },
    spawn() { throw Error('resolution must not spawn'); },
    existsSync: file => file !== '/missing/cli.js', os: { homedir: () => '/private/home' }, path,
  }, '({ resolvePiChildCommand, isPiJsonProtocolEvent });');
  const node = launch.resolvePiChildCommand('/installed/cli.js');
  assert.equal(node.command, '/runtime/node.exe'); assert.deepEqual(Array.from(node.argsPrefix), ['/installed/cli.js']);
  const electron = launch.resolvePiChildCommand('/installed/cli.js', 'PI_CLI_PATH', { hostExecPath: '/runtime/electron.exe', env: { PSModuleAnalysisCachePath: process.env.PSModuleAnalysisCachePath }, platform: 'linux' });
  assert.equal(electron.launchRuntime, 'electron-as-node'); assert.equal(electron.env.ELECTRON_RUN_AS_NODE, '1');
  assert.throws(() => launch.resolvePiChildCommand('/missing/cli.js'), /missing Pi CLI path/);
  assert.equal(launch.isPiJsonProtocolEvent({ type: 'session' }), true);
  for (const event of [{ type: 'noise' }, {}, null]) assert.equal(launch.isPiJsonProtocolEvent(event), false);
});

test('existing non-Windows tree escalation checks caller lifecycle before any stale action', () => {
  const time = clock(), actions = []; let active = true;
  const killTree = compile(launchPath, {
    process: { env: { PSModuleAnalysisCachePath: process.env.PSModuleAnalysisCachePath }, platform: 'linux', kill: (...args) => actions.push(['root', ...args]) },
    spawn: (...args) => { actions.push(['spawn', ...args]); return { unref() {} }; },
    existsSync: () => true, os: { homedir: () => '/private/home' }, path,
    setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
  }, 'killOwnedProcessTree;');
  killTree(123, 'abort', () => active);
  const initial = actions.length; assert.ok(initial > 0);
  active = false;
  // Invoke the already-existing callback causally, not by elapsed wall time.
  for (const timer of time.scheduled) timer.fn();
  assert.equal(actions.length, initial, 'no escalation after root exit/close');
  killTree(123, 'abort', () => active); assert.equal(actions.length, initial);
});

// The real production adapter is evaluated with refusal-only OS boundaries.
// No native file IO, binary, SDK, provider, real socket or child is available.
function ownedRefusal(mode = 'sync-acquisition', { withholdPeerEOF = false } = {}) {
  const { PassThrough } = require('node:stream');
  const crypto = require('node:crypto');
  const root = process.env.L2_OWNERSHIP_SOURCE || path.resolve(__dirname, '../../../pi-orchestrator-extension/src');
  const inventory = require(path.join(root, 'process-inventory.cjs'));
  const NativeJobTracker = compile(path.join(root, 'process-generation.ts'), {
    fs: {}, path, createHash: crypto.createHash, randomUUID: crypto.randomUUID,
    validMember: inventory.validProcessGeneration, processInventoryRows: inventory.processInventoryRows,
    structuredClone, RunAdmissionStore: {},
    spawnSync() { throw Error('NO_NATIVE_OR_INVENTORY_EXECUTION'); },
  }, 'NativeJobTracker;');
  const state = { handles: [], activations: 0, nativeReads: 0, boundary: 0, writes: [], recorders: [], callbacks: [], controls: [] };
  let server, observer, pipeToken, socket;
  let observerClosed = false, peerTerminal = false;
  Object.assign(state, { peerEnds: 0, peerCloses: 0, localEnds: 0, observerCloses: 0, stdioCloses: 0 });
  let observerReady;
  state.observerReady = new Promise(resolve => { observerReady = resolve; });
  const actual = compile(path.join(root, 'worker-ownership.ts'), {
    EventEmitter, PassThrough, AsyncResource: require('node:async_hooks').AsyncResource,
    randomUUID: crypto.randomUUID, createHash: crypto.createHash, path,
    fileURLToPath: require('node:url').fileURLToPath,
    process: { platform: mode === 'platform' ? 'linux' : 'win32', env: {}, cwd: () => '/inert' },
    queueMicrotask, NativeJobTracker,
    readFileSync() {
      // Interception BEFORE native source IO; no native read/stat/hash occurs.
      state.nativeReads++;
      if (mode === 'sync-acquisition') throw Error('INERT_SOURCE_BOUNDARY_REFUSED');
      return Buffer.from('INERT-NOT-NATIVE-SOURCE');
    },
    createServer() {
      server = new EventEmitter(); server.listening = false;
      server.listen = (_name, resolve) => queueMicrotask(() => {
        if (mode === 'async-acquisition') server.emit('error', Error('INERT_LISTEN_REFUSED'));
        else { server.listening = true; resolve(); }
      });
      server.close = () => { server.listening = false; };
      return server;
    },
    spawnObserver(_root, _hash, fixture, _pipe, token) {
      assert.equal(fixture, false, 'production mode, not native success fixture');
      if (mode === 'spawn-refusal') throw Error('INERT_OBSERVER_SPAWN_REFUSED');
      pipeToken = token;
      observer = Object.assign(new EventEmitter(), { pid: 991, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
      state.observerDrained = Promise.all([observer.stdin, observer.stdout, observer.stderr].map(stream =>
        new Promise(resolve => stream.once('close', () => { state.stdioCloses++; resolve(); }))));
      observer.stdin.resume();
      observerReady(); return observer;
    },
  }, '({ prepareOwnedWorker, activateOwnedWorker });');
  state.api = {
    prepareOwnedWorker(command, args, options, recorder, beforeCreate) {
      state.recorders.push(recorder); state.callbacks.push(beforeCreate);
      assert.match(recorder.launchId, /^[a-f0-9-]{36}$/);
      assert.equal(options.windowsHide, true); assert.equal(options.shell, false);
      assert.equal(options.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL, '1');
      for (const key of ['PI_SESSION_FILE', 'PI_SESSION_ID', 'PI_PROVIDER', 'PI_MODEL', 'PI_REASONING_LEVEL', 'PI_CLI', 'NODE_OPTIONS', 'NODE_PATH']) assert.equal(options.env[key], undefined);
      assert.ok(args.includes('--extension')); assert.ok(args.includes('--no-session'));
      state.writes.push({ command, args: Array.from(args), options });
      if (mode === 'factory-refusal') throw Error('INERT_FACTORY_REFUSED');
      const h = actual.prepareOwnedWorker(command, args, mode === 'launch' ? { ...options, shell: true } : options, recorder, beforeCreate);
      state.handles.push(h);
      assert.equal(h.worker.pid, undefined, 'handle is not creation');
      state.ended = h.ended.then(() => { state.didEnd = true; });
      return h;
    },
    activateOwnedWorker(worker) {
      state.activations++;
      for (const event of ['close', 'error', 'exit']) assert.ok(worker.listenerCount(event), event + ' listener before activation');
      assert.ok(worker.stdout.listenerCount('data')); assert.ok(worker.stderr.listenerCount('data')); assert.ok(worker.stdin.listenerCount('error'));
      return actual.activateOwnedWorker(worker);
    },
  };
  state.releasePeerEOF = () => {
    if (!socket || peerTerminal) return;
    peerTerminal = true;
    queueMicrotask(() => { socket.emit('end'); socket.emit('close'); });
  };
  state.closeObserver = () => {
    if (observerClosed) return;
    observerClosed = true; state.observerCloses++;
    observer.stdout.end(); observer.stderr.end(); observer.stdin.end(); observer.emit('close', 0, null);
    // The observer peer terminates independently of the adapter's local end.
    if (!withholdPeerEOF) state.releasePeerEOF();
  };
  state.helloRefusal = () => {
    // Inert transport at the real beforeCreate boundary. No started/sample,
    // root/job-empty evidence, successful native ownership or model exists.
    assert.equal(socket, undefined, 'one accepted fake peer per fixture');
    socket = new EventEmitter();
    socket.on('end', () => { state.peerEnds++; });
    socket.on('close', () => { state.peerCloses++; });
    socket.setEncoding = () => {};
    socket.write = () => { state.boundary++; throw Error('INERT_CREATION_BOUNDARY_REFUSED'); };
    socket.end = () => { state.localEnds++; if (!withholdPeerEOF) state.releasePeerEOF(); };
    server.emit('connection', socket);
    socket.emit('data', JSON.stringify({ type: 'hello', token: pipeToken, observer: { pid: 991, parentPid: 990, born: '2026-10-28T00:00:00.0000000Z' } }) + '\n');
  };
  return state;
}

for (const [mode, expected] of [
  ['factory-refusal', /INERT_FACTORY_REFUSED/],
  ['platform', /NATIVE_OWNERSHIP_UNSUPPORTED_PLATFORM/],
  ['launch', /NATIVE_OWNERSHIP_UNSUPPORTED_LAUNCH/],
  ['sync-acquisition', /INERT_SOURCE_BOUNDARY_REFUSED/],
  ['async-acquisition', /INERT_LISTEN_REFUSED/],
  ['spawn-refusal', /INERT_OBSERVER_SPAWN_REFUSED/],
]) test('actual noForceKill + current ownership refusal: ' + mode, async () => {
  const owned = ownedRefusal(mode), h = harness({ owned }), c = new AbortController();
  const result = await h.invoke(c.signal);
  assert.match(content(result), expected, 'causal boundary, not removed-symbol text assertion');
  assert.equal(result.isError, true); assert.equal(h.children.length, 0);
  assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
  assert.equal(getEventListeners(c.signal, 'abort').length, 0);
  assert.equal(owned.boundary, 0);
  assert.equal(owned.handles.length, mode === 'factory-refusal' ? 0 : 1);
  if (owned.handles.length) { await owned.ended; assert.equal(owned.didEnd, true); assert.equal(owned.activations, 1); }
});

test('actual noForceKill pre-hello cancellation retains listeners, drains bytes and awaits natural end', async () => {
  const owned = ownedRefusal('rootless'), h = harness({ owned }), c = new AbortController(); let settled = false;
  const p = h.invoke(c.signal).then(r => { settled = true; return r; });
  await microtasks();
  assert.equal(owned.handles.length, 1, 'real prepare must be reached');
  await owned.observerReady;
  await microtasks();
  const worker = owned.handles[0].worker;
  c.abort(); worker.emit('error', Error('INERT_TRANSPORT_ERROR'));
  data(worker, assistant('partial-only, never startup proof') + '\n');
  worker.stderr.write('NO_FORCE_KILL_GUARD_READY:v1\n');
  await microtasks(); assert.equal(settled, false); assert.equal(owned.didEnd, undefined);
  assert.equal(worker.pid, undefined); assert.equal(worker.listenerCount('error'), 1);
  assert.equal(h.treeActions.length, 0); assert.equal(owned.boundary, 0);
  owned.closeObserver();
  const r = await p; await owned.ended;
  assert.equal(r.isError, true); assert.match(content(r), /NATIVE_OWNERSHIP_REFUSED/);
  assert.equal(owned.didEnd, true); assert.equal(owned.activations, 1);
  assert.equal(getEventListeners(c.signal, 'abort').length, 0);
});

for (const [refusal, order] of [
  ['boundary', 'observer-first'], ['runtime-drift', 'observer-first'], ['cancel', 'observer-first'],
  ['boundary', 'withheld-peer'], ['boundary', 'peer-first'],
]) test('actual beforeCreate recording/revalidation/release refusal: ' + refusal + '/' + order, async () => {
  const owned = ownedRefusal('rootless', { withholdPeerEOF: order === 'withheld-peer' }); let selections = 0;
  const h = harness({ owned, commandSelection: () => ({ command: '/node.exe', argsPrefix: ['/installed/cli.js'], launchRuntime: 'node',
    runtimeFreshness: { sourceRoot: '/inert-public-source', revision: refusal === 'runtime-drift' && selections++ ? 'drift' : 'initial' } }) });
  const c = new AbortController(); let settled = false;
  const p = h.invoke(c.signal).then(r => { settled = true; return r; });
  await microtasks(); assert.equal(owned.handles.length, 1, 'real prepare must be reached');
  await owned.observerReady; await microtasks();
  if (refusal === 'cancel') c.abort();
  owned.helloRefusal();
  try {
    if (refusal === 'boundary') assert.equal(owned.localEnds, 0, 'released write failure does not locally end the peer');
    if (order === 'peer-first') {
      owned.releasePeerEOF(); await microtasks();
      assert.equal(owned.peerCloses, 1);
      assert.equal(owned.observerCloses, 0); assert.equal(owned.stdioCloses, 0);
      assert.equal(settled, false); assert.equal(owned.didEnd, undefined);
    }
    owned.closeObserver();
    if (order === 'withheld-peer') {
      await owned.observerDrained; await microtasks();
      assert.equal(owned.observerCloses, 1); assert.equal(owned.stdioCloses, 3);
      assert.equal(owned.peerEnds, 0); assert.equal(owned.peerCloses, 0);
      assert.equal(settled, false); assert.equal(owned.didEnd, undefined);
      owned.releasePeerEOF();
    }
    await microtasks();
    assert.equal(owned.peerCloses, 1, 'observer closure must close accepted fake peer exactly once before result await');
    assert.equal(owned.peerEnds, 1);
  } finally {
    // Even assertion REDs release only inert resources, then join both outcomes.
    owned.closeObserver(); owned.releasePeerEOF();
    await p; await owned.ended; await owned.observerDrained;
  }
  const r = await p; await owned.ended;
  owned.closeObserver(); owned.releasePeerEOF(); await microtasks();
  assert.equal(owned.peerEnds, 1); assert.equal(owned.peerCloses, 1);
  assert.equal(owned.observerCloses, 1); assert.equal(owned.stdioCloses, 3);
  assert.equal(owned.didEnd, true); assert.equal(settled, true);
  assert.equal(h.time.scheduled.length, 0); assert.equal(owned.controls.length, 0);
  assert.equal(r.isError, true);
  assert.match(content(r), refusal === 'cancel' ? /SUBAGENT_ABORTED_BEFORE_CREATION/ : refusal === 'runtime-drift' ? /SUBAGENT_RUNTIME_DRIFT/ : /INERT_CREATION_BOUNDARY_REFUSED/);
  assert.equal(owned.boundary, refusal === 'boundary' ? 1 : 0);
  assert.equal(owned.handles[0].worker.pid, undefined);
  const record = r.details.processTree;
  assert.equal(record.stage, 'closure'); assert.equal(record.launchId, owned.recorders[0].launchId);
  assert.equal(record.processTree.launchId, record.launchId); assert.equal(record.processTree.rootPid, 0);
  assert.equal(record.processTree.status, 'unknown', 'rootless end is never native success');
  assert.equal(getEventListeners(c.signal, 'abort').length, 0);
  assert.equal(h.treeActions.length, 0); assert.equal(h.children.length, 0); assert.equal(owned.activations, 1);
});

test('normal command runtime/shared admission refusal precedes any creation mapping', () => {
  for (const stage of ['runtime', 'shared']) {
    const calls = [];
    const command = compile(launchPath, {
      process: { env: {}, platform: 'win32', execPath: '/node.exe' }, path,
      existsSync() { calls.push('exists'); throw Error('no path IO after refusal'); },
      resolveRuntime() { calls.push('runtime'); if (stage === 'runtime') throw Error('INERT_RUNTIME_ADMISSION_REFUSED'); return { state: 'unknown' }; },
      childBinding() { calls.push('shared'); throw Error('INERT_SHARED_ADMISSION_REFUSED'); },
      spawn() { throw Error('unexpected creation'); },
    }, 'resolvePiChildCommand;');
    assert.throws(() => command('/installed/cli.js'), stage === 'runtime' ? /INERT_RUNTIME_ADMISSION_REFUSED/ : /INERT_SHARED_ADMISSION_REFUSED/);
    assert.deepEqual(calls, stage === 'runtime' ? ['runtime'] : ['runtime', 'shared']);
  }
});

// Current guard dependencies are real pure project policies. Physical/runtime
// admission endpoints are inert; neither native ownership nor successful role
// qualification is synthesized by these refusal-only controls.
function guardFixture(options = {}) {
  const file = process.env.L2_HOST_SOURCE || path.resolve(__dirname, '../../skills/headless-orchestration/scripts/coordinator-l2-host.mjs');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('export function createL2Guard('), stop = source.indexOf('\nexport function createL2Diagnostics(', start);
  assert.ok(start >= 0 && stop > start);
  const bindings = require('../lib/l2-request-binding.cjs');
  const standard = require('../lib/standard-test-operations.cjs');
  const ownership = require('../lib/l2-ownership-receipt.cjs');
  const injected = { ...require('../lib/runtime-freshness.cjs'), ...bindings, ...require('../lib/headless-patterns.cjs'),
    sanitizeWorkerValue, sanitizeWorkerText, Buffer, path,
    physical: value => value,
    fs: { readFileSync() { throw Error('NO_REAL_GUARD_INPUT_IO'); } },
    require(name) { assert.match(name, /^\.\.\/\.\.\/\.\.\/extensions\/lib\/[a-z-]+\.cjs$/); return require(path.resolve(path.dirname(file), name)); },
    projectStandardTests: standard.project, standardIdentityDigests: standard.identityDigests, standardCollectionBound: standard.collectionBound,
    decodeOwnership: ownership.decode, historyAgrees: ownership.historyAgrees,
    admitSharedSelection() { throw Error('NO_SHARED_ADMISSION'); }, validateRuntimeFreshness() { throw Error('NO_RUNTIME_ADMISSION'); },
  };
  const create = vm.runInThisContext('(function({' + Object.keys(injected).join(',') + '}) {\n' + source.slice(start, stop).replaceAll('export function', 'function') + '\nreturn createL2Guard;\n})', { filename: file })(injected);
  const runtimeFreshness = { state: 'live', piVersion: '0.87.1', orchestratorVersion: 'fixture', revision: 'fixture',
    cli: '/inert/cli.js', sourceRoot: '/inert/source', cliSha256: 'fixture', sdkSha256: 'fixture', sourceSha256: 'fixture', dependencies: {}, errors: [] };
  const cfg = { cwd: '/inert/work', writeSet: ['candidate.ts'], evidenceRoots: [], level: 2,
    requestedHelpers: bindings.requestedHelpers(undefined), compositionIntent: bindings.acceptComposition(undefined, 2, false),
    runtimeFreshness, nodeExe: '/inert/node.exe', piCli: runtimeFreshness.cli, sdkEntry: '/inert/sdk.js', frozenRoot: runtimeFreshness.sourceRoot, extension: '/inert/subagent.ts' };
  return create(cfg, { readTask: () => 'binding original brief', ...options });
}

test('normal registered L2 guard preserves exact role/scope reservation and asynchronous admission refusal', async () => {
  let rejectAdmission, attempts = 0;
  const guard = guardFixture({ beforeDispatch: () => { attempts++; return new Promise((_resolve, reject) => { rejectAdmission = reject; }); } });
  const callbacks = {};
  guard.factory({ events: new EventEmitter(), on: (name, fn) => { callbacks[name] = fn; } });
  const call = (id, input = {}) => callbacks.tool_call({ toolName: 'subagent', toolCallId: id, input: { agent: 'planner', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high', task: 'role task', ...input } });
  for (const input of [{ agent: 'reviewer' }, { thinkingLevel: 'low' }, { runtime: {} }, { cwd: '/other' }, { writeSet: ['other'] }, { provider: 'fallback' }]) {
    const result = await call('refused', input); assert.equal(result.block, true);
  }
  assert.equal(attempts, 0); assert.equal(guard.state.launched.size, 0);
  const pending = call('reserved'); assert.equal(guard.state.active, 'reserved'); assert.equal(attempts, 1);
  assert.equal((await call('parallel')).block, true);
  rejectAdmission(Error('INERT_NORMAL_SHARED_ADMISSION_REFUSED'));
  assert.equal((await pending).block, true); assert.equal(guard.state.helperFailure, true); assert.equal(guard.state.active, null);
  assert.equal(guard.state.launched.size, 0); assert.equal(guard.state.succeeded.size, 0); assert.equal(guard.state.reviewerVerdict, 'unknown');
  assert.equal((await call('no-replay')).block, true); assert.equal(attempts, 1);
});

// Same registered consumer/parser, inert NON-owned child. Never native/SDK success.
function publication(h, r, failed = false) {
  assert.equal(r.isError === true, failed);
  assert.ok(r.details.runtimeFreshness);
  const exits = h.publications.filter(e => e.name === 'subagent:exit');
  assert.equal(exits.length, 1); assert.equal(exits[0].value.exitCode, failed ? 1 : 0);
  const restored = h.callbacks.tool_result({ toolName: 'subagent', toolCallId: 'call', content: [], details: {}, isError: failed });
  assert.equal(restored.isError, failed); assert.equal(restored.content[0].text, content(r));
  assert.ok(restored.details.runtimeFreshness);
  assert.deepEqual(restored.content, r.content);
  assert.deepEqual(restored.details.runtimeFreshness, r.details.runtimeFreshness);
  assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
}
async function streamResult(wire) {
  const h = harness(), p = h.invoke(), child = h.children[0];
  data(child, wire); child.emit('exit', 0); child.emit('close', 0);
  return { h, r: await p };
}
const end = JSON.stringify({ type: 'agent_end' }) + '\n';
const retry = JSON.stringify({ type: 'agent_end', willRetry: true }) + '\n';
const recovered = JSON.stringify({ type: 'auto_retry_end', success: true }) + '\n';
const completion = (message, envelope = {}) => JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'SELECTED' }], ...message }, ...envelope }) + '\n';

test('terminal binding: exact stop A/end/error B/close0 publishes A only', async () => {
  const { h, r } = await streamResult(assistant('A') + '\n' + end + assistant('B', 'error') + '\n');
  console.log('CAUSAL_FINAL_ANSWER', JSON.stringify({ source: helperPath, isError: r.isError === true, text: content(r) }));
  publication(h, r); assert.equal(content(r), 'A');
});

test('terminal binding: split unterminated post-exit tail drains at close without early publication', async () => {
  const h = harness(); let settled = false;
  const p = h.invoke().then(r => { settled = true; return r; }), child = h.children[0];
  data(child, assistant('A') + '\n' + end);
  const tail = assistant('B', 'error'); data(child, tail.slice(0, 21));
  child.emit('exit', 0); await microtasks(); assert.equal(settled, false);
  data(child, tail.slice(21)); await microtasks(); assert.equal(settled, false);
  assert.equal(h.publications.some(e => e.name === 'subagent:exit'), false);
  child.emit('close', 0); const r = await p; publication(h, r); assert.equal(content(r), 'A');
});

test('terminal binding: reviewer-shaped FAIL cannot become post-end error PASS', async () => {
  const { h, r } = await streamResult(assistant('{"verdict":"FAIL"}') + '\n' + end + assistant('{"verdict":"PASS"}', 'error') + '\n');
  publication(h, r); assert.deepEqual(JSON.parse(content(r)), { verdict: 'FAIL' });
});

test('terminal binding: repeated ordinary ends and late duplicate/different completions retain A', async () => {
  for (const reason of ['stop', 'error', 'aborted', 'length']) {
    const { h, r } = await streamResult(assistant('A') + '\n' + end + end + assistant('A') + '\n' + end + assistant('B', reason) + '\n');
    publication(h, r); assert.equal(content(r), 'A');
  }
});

for (const notification of ['', recovered]) test('terminal binding: unfinished announced retry fails' + (notification ? ' even after recovery notification' : ''), async () => {
  const { h, r } = await streamResult(assistant('OLDER') + '\n' + retry + notification);
  console.log('CAUSAL_UNFINISHED_RETRY', JSON.stringify({ source: helperPath, isError: r.isError === true, text: content(r) }));
  publication(h, r, true); assert.match(content(r), /incomplete/); assert.match(content(r), /OLDER/);
});

for (const [label, message, envelope] of [
  ['message.errorMessage', { errorMessage: 'CURRENT_ERROR' }, {}],
  ['event.errorMessage', {}, { errorMessage: 'CURRENT_ERROR' }],
  ['message.error.message', { error: { message: 'CURRENT_ERROR' } }, {}],
  ['event.error.message', {}, { error: { message: 'CURRENT_ERROR' } }],
]) test('terminal binding: retry-success cannot clear selected effective ' + label, async () => {
  const { h, r } = await streamResult(completion({ stopReason: 'stop', ...message }, envelope) + recovered + end);
  publication(h, r, true); assert.match(content(r), /terminal error: CURRENT_ERROR/);
});

test('terminal binding: effective reason uses message then event, including event-only stop', async () => {
  for (const [message, envelope] of [
    [{}, { stopReason: 'stop' }],
    [{ stopReason: null }, { stopReason: 'STOP' }],
    [{ stopReason: 'stop' }, { stopReason: 'error' }],
  ]) {
    const { h, r } = await streamResult(completion(message, envelope) + end);
    publication(h, r); assert.equal(content(r), 'SELECTED');
  }
});

test('terminal binding: effective error precedence is identical in failures and selected validation', async () => {
  for (const [message, envelope, expected] of [
    [{ errorMessage: 'MESSAGE', error: { message: 'NESTED_MESSAGE' } }, { errorMessage: 'EVENT', error: { message: 'NESTED_EVENT' } }, 'MESSAGE'],
    [{ error: { message: 'NESTED_MESSAGE' } }, { errorMessage: 'EVENT', error: { message: 'NESTED_EVENT' } }, 'EVENT'],
    [{ error: { message: 'NESTED_MESSAGE' } }, { error: { message: 'NESTED_EVENT' } }, 'NESTED_MESSAGE'],
  ]) {
    const { h, r } = await streamResult(completion({ stopReason: 'stop', ...message }, envelope) + recovered + end);
    publication(h, r, true); assert.ok(content(r).includes('terminal error: ' + expected));
    assert.ok(content(r).includes('assistant errorMessage=' + expected));
  }
});

for (const start of [{ type: 'agent_start' }, { type: 'message_start', message: { role: 'assistant' } }]) test('terminal binding: later ' + start.type + ' and valid stop selects newer text', async () => {
  const { h, r } = await streamResult(assistant('OLDER') + '\n' + end + JSON.stringify(start) + '\n' + assistant('NEWER') + '\n' + end + assistant('LATE') + '\n');
  publication(h, r); assert.equal(content(r), 'NEWER');
});

test('terminal binding: genuine error/retry/new valid stop recovers with existing note', async () => {
  for (const withStart of [false, true]) {
    const { h, r } = await streamResult(assistant('transient', 'error') + '\n' + retry + (withStart ? '{"type":"agent_start"}\n' : '') + assistant('RECOVERED') + '\n' + end + recovered);
    publication(h, r); assert.ok(content(r).startsWith('RECOVERED\n\n[subagent transport note:'));
    assert.match(content(r), /assistant stopReason=error/);
  }
});

test('terminal binding: recovery notification without any terminal is not success', async () => {
  const { h, r } = await streamResult(recovered + end); publication(h, r, true); assert.match(content(r), /produced no output/);
});

test('terminal binding: latest empty pre-end terminal cannot fall back to older text', async () => {
  for (const latest of [assistant('   '), completion({ stopReason: 'stop', content: [] }), completion({ stopReason: 'stop', content: [{ type: 'thinking', text: 'NOT_ANSWER' }] })]) {
    const { h, r } = await streamResult(assistant('OLDER') + '\n' + latest + '\n' + end);
    publication(h, r, true); assert.match(content(r), /incomplete/); assert.match(content(r), /OLDER/);
  }
});

for (const reason of ['length', 'toolUse', 'pending', 'deferred', 'error', 'aborted', undefined, null, 'unknown', 42]) test('terminal binding: invalid effective reason ' + String(reason) + ' remains failure after recovery', async () => {
  // Envelope-only reasons exercise the same precedence used by failure capture.
  const { h, r } = await streamResult(assistant('OLDER') + '\n' + completion({}, { stopReason: reason }) + recovered + end);
  publication(h, r, true); assert.match(content(r), /incomplete/);
});

test('terminal binding: unrecovered historical error still blocks a newer stop', async () => {
  const { h, r } = await streamResult(assistant('ERROR', 'error') + '\n' + assistant('NEWER') + '\n' + end);
  publication(h, r, true); assert.match(content(r), /final-run failures: assistant stopReason=error/);
});

test('terminal binding: nonzero/unknown close and post-exit EPIPE still fail', async () => {
  for (const code of [1, null, 0]) {
    const h = harness(), p = h.invoke(), child = h.children[0];
    data(child, assistant('A') + '\n' + end); child.emit('exit', code);
    if (code === 0) child.stdin.emit('error', Object.assign(Error('pipe'), { code: 'EPIPE' }));
    child.emit('close', code); const r = await p; publication(h, r, true);
    assert.match(content(r), code === 0 ? /SUBAGENT_STDIN_FAILED/ : /exited with code/);
  }
});

test('normal L2 negative result callbacks cannot grant successful role or reviewer verdict', () => {
  const guard = guardFixture();
  const callbacks = {}; guard.factory({ events: new EventEmitter(), on(name, fn) { callbacks[name] = fn; } });
  callbacks.message_end({ message: { role: 'toolResult', toolName: 'subagent', toolCallId: 'never-admitted', isError: true, content: [{ type: 'text', text: '{"verdict":"PASS"}' }] } });
  assert.equal(guard.state.helperFailure, true); assert.equal(guard.state.succeeded.size, 0); assert.equal(guard.state.launched.size, 0); assert.equal(guard.state.reviewerVerdict, 'unknown');
});

// Encode a complete wire ONCE. All fragmentation below uses Buffer views, never
// string slices re-encoded into individually valid UTF-8 chunks.
const unicodeAnswer = 'review café 漢字 🚀';
const characters = ['é', '漢', '🚀'];
function assertAnswer(h, r, expected) {
  publication(h, r); assert.equal(content(r), expected);
  assert.equal(r.content.filter(c => c.text?.startsWith('Runtime freshness:')).length, 1);
}
for (const character of characters) {
  for (let split = 1; split < Buffer.byteLength(character); split++) {
    test('UTF8 actual byte split ' + character + '/' + split + ' survives root exit before tail', async () => {
      const h = harness(); let settled = false;
      const p = h.invoke().then(r => { settled = true; return r; }), child = h.children[0];
      const bytes = Buffer.from(assistant(unicodeAnswer), 'utf8');
      const cut = bytes.indexOf(Buffer.from(character)) + split;
      child.stdout.emit('data', bytes.subarray(0, cut)); child.emit('exit', 0);
      await microtasks(); assert.equal(settled, false);
      assert.equal(h.publications.filter(e => e.name === 'subagent:exit').length, 0);
      child.stdout.emit('data', bytes.subarray(cut));
      await microtasks(); assert.equal(settled, false);
      assert.equal(h.publications.filter(e => e.name === 'subagent:exit').length, 0);
      child.emit('close', 0); const r = await p;
      console.log('CAUSAL_UTF8', JSON.stringify({ source: helperPath, character, split, text: content(r), isError: r.isError === true }));
      assertAnswer(h, r, unicodeAnswer);
    });
  }
}

test('UTF8 byte-at-a-time, LF, split CRLF, multiple lines, noise and Unicode separators', async () => {
  const answer = unicodeAnswer + ' literal � line\u2028paragraph\u2029end';
  for (const mode of ['one-buffer-LF', 'byte-at-a-time-CRLF', 'split-CRLF', 'no-final-newline']) {
    const h = harness(), p = h.invoke(), child = h.children[0];
    const separator = mode.includes('CRLF') ? '\r\n' : '\n';
    const wire = ['   ', '{malformed}', '{"type":"noise"}', assistant('older'), assistant(answer)].join(separator)
      + (mode === 'no-final-newline' ? '' : separator + '{"type":"agent_end"}' + separator);
    const bytes = Buffer.from(wire, 'utf8');
    if (mode === 'byte-at-a-time-CRLF') {
      for (let i = 0; i < bytes.length; i++) child.stdout.emit('data', bytes.subarray(i, i + 1));
    } else if (mode === 'split-CRLF') {
      let from = 0;
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === 13) {
        child.stdout.emit('data', bytes.subarray(from, i + 1)); from = i + 1;
      }
      child.stdout.emit('data', bytes.subarray(from));
    } else child.stdout.emit('data', bytes);
    child.emit('exit', 0); child.emit('close', 0); assertAnswer(h, await p, answer);
  }
});

test('UTF8 separate stdout/stderr decoders preserve interleaved split diagnostics and finalize once at close', async () => {
  const trace = [], h = harness({ decoderTrace: trace }), p = h.invoke(), child = h.children[0];
  const stdout = Buffer.from(assistant(unicodeAnswer)), stderr = Buffer.from('diagnostic café 漢字 🚀');
  const outCut = stdout.indexOf(Buffer.from('é')) + 1, errCut = stderr.indexOf(Buffer.from('🚀')) + 2;
  child.stdout.emit('data', stdout.subarray(0, outCut));
  child.stderr.emit('data', stderr.subarray(0, errCut)); child.emit('exit', 0);
  await microtasks(); const endsAtExit = trace.map(t => t.ends);
  child.stdout.emit('data', stdout.subarray(outCut)); child.stderr.emit('data', stderr.subarray(errCut));
  child.emit('close', 0); const r = await p; assertAnswer(h, r, unicodeAnswer);
  assert.equal(trace.length, 2); assert.deepEqual(endsAtExit, [0, 0]);
  assert.equal(trace[0].text, stdout.toString('utf8')); assert.equal(trace[1].text, stderr.toString('utf8'));
  child.emit('close', 0); await microtasks(); assert.deepEqual(trace.map(t => t.ends), [1, 1]);
  assert.equal(h.publications.filter(e => e.name === 'subagent:exit').length, 1);
});

for (const character of characters) {
  for (let length = 1; length < Buffer.byteLength(character); length++) {
    test('UTF8 proper incomplete prefix ' + character + '/' + length + ' drains normally; malformed terminal never succeeds', async () => {
      // Includes a prior complete answer + malformed trailing noise variant,
      // preserving tolerance without giving a truncated terminal authority.
      for (const prior of [false, true]) {
        const trace = [], h = harness({ decoderTrace: trace }), p = h.invoke(), child = h.children[0];
        const complete = Buffer.from((prior ? assistant('RETAINED') + '\n' : '') + assistant(character));
        const bytes = complete.subarray(0, complete.lastIndexOf(Buffer.from(character)) + length);
        const diagnostic = Buffer.from('diagnostic ' + character);
        const errBytes = diagnostic.subarray(0, diagnostic.length - Buffer.byteLength(character) + length);
        child.stdout.emit('data', bytes); child.stderr.emit('data', errBytes); child.emit('exit', 0);
        await microtasks(); const endsAtExit = trace.map(t => t.ends);
        child.emit('close', 0); const r = await p; publication(h, r, !prior);
        assert.deepEqual(endsAtExit, [0, 0]);
        assert.equal(trace[0].text, bytes.toString('utf8')); assert.equal(trace[1].text, errBytes.toString('utf8'));
        assert.ok(trace[0].text.endsWith('�')); assert.ok(trace[1].text.endsWith('�'));
        assert.deepEqual(trace.map(t => t.ends), [1, 1]);
        if (prior) assert.equal(content(r), 'RETAINED'); else assert.match(content(r), /produced no output/);
      }
    });
  }
}

test('UTF8 invalid bytes retain ordinary replacement semantics, not a reject-all-replacements policy', async () => {
  const h = harness(), p = h.invoke(), child = h.children[0];
  const bytes = Buffer.from(assistant('é'));
  // Invalid continuation inside otherwise well-formed JSON is normal decoder
  // replacement text, as is an explicitly encoded literal U+FFFD above.
  bytes[bytes.indexOf(Buffer.from('é')) + 1] = 0x20;
  child.stdout.emit('data', bytes); child.emit('close', 0);
  assertAnswer(h, await p, '�'); // getAssistantText trims the following space.
});

test('UTF8 stderr-only interleaved incomplete prefixes never become an answer', async () => {
  const trace = [], h = harness({ decoderTrace: trace }), p = h.invoke(), child = h.children[0];
  const bytes = Buffer.from('stderr café 漢字 🚀');
  for (let i = 0; i < bytes.length; i++) child.stderr.emit('data', bytes.subarray(i, i + 1));
  child.emit('exit', 0); child.emit('close', 0); const r = await p;
  publication(h, r, true); assert.match(content(r), /produced no output/);
  assert.equal(trace[1].text, bytes.toString('utf8'));
});

test('UTF8 decoders are per invocation, not shared across concurrent calls', async () => {
  const h = harness(), pa = h.invoke(undefined, {}, {}, 'a'), pb = h.invoke(undefined, {}, {}, 'b');
  const [a, b] = h.children;
  const ba = Buffer.from(assistant('café')), bb = Buffer.from(assistant('漢🚀'));
  const ca = ba.indexOf(Buffer.from('é')) + 1, cb = bb.indexOf(Buffer.from('漢')) + 2;
  a.stdout.emit('data', ba.subarray(0, ca)); b.stdout.emit('data', bb.subarray(0, cb));
  a.emit('exit', 0); b.stdout.emit('data', bb.subarray(cb)); b.emit('close', 0);
  a.stdout.emit('data', ba.subarray(ca)); a.emit('close', 0);
  for (const [id, r, expected] of [['a', await pa, 'café'], ['b', await pb, '漢🚀']]) {
    assert.equal(r.isError, undefined); assert.equal(content(r), expected); assert.ok(r.details.runtimeFreshness);
    const restored = h.callbacks.tool_result({ toolName: 'subagent', toolCallId: id, content: [], details: {} });
    assert.equal(restored.isError, false); assert.deepEqual(restored.content, r.content); assert.ok(restored.details.runtimeFreshness);
  }
  assert.deepEqual(h.publications.filter(e => e.name === 'subagent:exit').map(e => e.value.exitCode), [0, 0]);
  assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
});

// Exact immutable baseline SOURCE, evaluated only in the same inert VM seams.
// No old run, SDK implementation, provider or OS child is executed.
function baselineCapture() {
  const file = path.resolve(__dirname, '../../../reference/item8-baseline-helper-diagnostics.cjs');
  const module = { exports: {} };
  const load = name => {
    if (name === './runtime-freshness.cjs') return require('../lib/runtime-freshness.cjs');
    if (name === '../../../pi-orchestrator-extension/src/streaming-redactor.cjs') return require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
    assert.ok(name.startsWith('node:'), 'baseline public built-in import only'); return require(name);
  };
  vm.runInThisContext('(function(require,module){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })(load, module);
  return module.exports;
}
function diagnosticHost(captureApi, publish) {
  const file = path.resolve(__dirname, '../../skills/headless-orchestration/scripts/coordinator-l2-host.mjs');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('export function createL2Diagnostics('), stop = source.indexOf('\n// Existing session notifications', start);
  assert.ok(start >= 0 && stop > start);
  const create = vm.runInThisContext('(function({createCapture,projectSnapshot,hashId}) {\n' + source.slice(start, stop).replace('export function', 'function') + '\nreturn createL2Diagnostics;\n})', { filename: file })(captureApi);
  return create(publish, undefined, []);
}
const observation = details => ({ type: 'codex_terminal_observation_v1', details });
const transportHistory = { type: 'provider_transport_failure', error: { name: 'APIConnectionError', code: 'ECONNRESET' },
  details: { configuredTransport: 'auto', fallbackTransport: 'sse', eventsEmitted: false } };
const failureCases = [
  ['websocket-close', [transportHistory, observation({ origin: 'stream', actualTransport: 'websocket', errorName: 'WebSocketCloseError', requestStartedAtMs: 1000, failureReceivedAtMs: 31000 })]],
  ['http400', [{ type: 'provider_response_failure', error: { name: 'BadRequestError', status: 400 } }, observation({ origin: 'http', actualTransport: 'sse', httpStatus: 400 })]],
  ['http503', [{ type: 'provider_response_failure', error: { name: 'InternalServerError', status: 503 } }, observation({ origin: 'http', httpStatus: 503 })]],
  ['context-limit', [{ type: 'provider_response_failure', error: { code: 'context_length_exceeded' } }]],
  ['absent-metadata', undefined],
  ['fallback-then-distinct-terminal', [transportHistory, observation({ origin: 'http', actualTransport: 'sse', errorName: 'BadRequestError', httpStatus: 400 })]],
];
const diagnosticFailure = diagnostics => completion({ stopReason: 'error', diagnostics, content: [{ type: 'text', text: 'kept partial work' }] });
const plain = value => JSON.parse(JSON.stringify(value));
async function diagnosticResult(wire, options = {}, closeCode = 0, stdin = false) {
  const h = harness({ hostDiagnostics: true, ...options }), p = h.invoke(), child = h.children[0];
  assert.ok(child, 'registered execute must create the inert child');
  data(child, wire); child.emit('exit', closeCode);
  if (stdin) child.stdin.emit('error', Object.assign(Error('fixture pipe'), { code: 'EPIPE' }));
  child.emit('close', closeCode); const r = await p;
  const restored = h.callbacks.tool_result({ toolName: 'subagent', toolCallId: 'call', content: [], details: {}, isError: r.isError === true });
  assert.deepEqual(plain(restored.content), plain(r.content));
  assert.deepEqual(plain(restored.details.helperDiagnostics), plain(r.details.helperDiagnostics));
  h.finishDiagnostics(restored);
  const final = h.durable.at(-1);
  assert.equal(final.name, 'helper-diagnostics.json');
  assert.equal(final.value.schemaVersion, 1); assert.equal(final.value.taskVerdict, 'unknown');
  assert.equal(final.value.invocationCount, 1); assert.equal(final.value.omittedInvocations, 0);
  assert.equal(final.value.invocations.length, 1);
  const row = final.value.invocations[0], snapshot = r.details.helperDiagnostics;
  assert.equal(row.invocation, snapshot.invocation); assert.equal(row.call, snapshot.call);
  assert.match(row.invocation, /^[a-f0-9-]{36}$/); assert.match(row.call, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(row.count)); assert.equal(row.omitted, Math.max(0, row.count - row.records.length));
  assert.ok(row.records.length <= 4);
  assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
  assert.equal(h.publications.filter(e => e.name === 'subagent:exit').length, 1);
  if (row.assistantTerminal) {
    assert.deepEqual(plain(row.assistantTerminal), plain(snapshot.assistantTerminal));
    assert.deepEqual(plain(row.recoveredAssistantFailures), plain(snapshot.recoveredAssistantFailures));
    const history = row.recoveredAssistantFailures;
    assert.ok(Number.isSafeInteger(history.count)); assert.ok(history.records.length <= 4);
    assert.equal(history.omitted, Math.max(0, history.count - history.records.length));
  }
  return { h, r, row };
}

for (const [label, diagnostics] of failureCases) test('item8 exact baseline/current full publication causal control: ' + label, async () => {
  const wire = diagnosticFailure(diagnostics) + end;
  const baseline = await diagnosticResult(wire, {
    source: path.resolve(__dirname, '../../../reference/item8-baseline-subagent.ts'), captureApi: baselineCapture(),
  });
  assert.equal(baseline.r.isError, true);
  assert.equal(baseline.row.assistantTerminal, undefined, 'baseline loses structured terminal facts through real publication');
  assert.equal(baseline.r.details.helperDiagnostics.assistantTerminal, undefined);
  assert.doesNotMatch(content(baseline.r), /WebSocketCloseError|ECONNRESET|httpStatus|context_length_exceeded|Selected assistant diagnostic observation/);
  const current = await diagnosticResult(wire);
  assert.equal(current.r.isError, true); assert.equal(current.row.assistantTerminal.state, 'selected');
  const facts = current.row.assistantTerminal.failureDiagnostics;
  const { projectWorkerFailureDiagnostics } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
  // Expected data uses the shared projector, plus independent fixed assertions
  // below. The entire execute/consumer/close/host/restore chain is exercised.
  assert.deepEqual(plain(facts), plain(projectWorkerFailureDiagnostics(JSON.parse(diagnosticFailure(diagnostics)).message)));
  assert.equal(facts.schemaVersion, 1); assert.equal(facts.stage, 'assistant_terminal');
  assert.equal(facts.structuredMetadata, diagnostics ? 'present' : 'unavailable');
  assert.equal(current.row.recoveredAssistantFailures.count, 0);
  assert.match(content(current.r), /display only; no replacement authority/);
  assert.ok(content(current.r).includes(JSON.stringify(facts)), 'bounded selected facts reach actual returned failure');
  assert.ok(JSON.stringify(facts).length < 6000);
  if (label === 'websocket-close') {
    assert.equal(facts.terminalObservation.errorName, 'WebSocketCloseError');
    assert.equal(facts.terminalObservation.actualTransport, 'websocket');
    assert.equal(facts.terminalObservation.requestStartedAtMs, 1000); assert.equal(facts.terminalObservation.failureReceivedAtMs, 31000);
    assert.equal(facts.diagnostics[0].type, 'provider_transport_failure'); assert.equal(facts.diagnostics[0].errorCode, 'ECONNRESET');
  }
  if (label === 'http400' || label === 'http503') {
    assert.equal(facts.diagnostics[0].httpStatus, label === 'http400' ? 400 : 503);
    assert.equal(facts.diagnostics[0].type, 'provider_response_failure'); assert.equal(facts.retryExcluded, true);
  }
  if (label === 'context-limit') { assert.equal(facts.diagnostics[0].errorCode, 'context_length_exceeded'); assert.equal(facts.retryExcluded, true); }
  if (label === 'fallback-then-distinct-terminal') {
    assert.equal(facts.terminalObservation.httpStatus, 400); assert.equal(facts.terminalObservation.errorName, 'BadRequestError');
    assert.equal(facts.errorCode, undefined, 'fallback is history, not the terminal cause');
    assert.equal(facts.diagnostics[0].fallbackTransport, 'sse'); assert.equal(facts.diagnostics[0].errorCode, 'ECONNRESET');
  }
});

test('item8 diagnostics do not change ordinary success, recovery, tail or reset selection', async () => {
  const failure = diagnosticFailure(failureCases[0][1]);
  for (const [wire, selected, count] of [
    [assistant('UNCHANGED') + '\n' + end, 'selected', 0],
    [failure + retry + assistant('RECOVERED') + '\n' + end + recovered, 'selected', 1],
    [assistant('UNCHANGED') + '\n' + end + failure, 'selected', 0],
  ]) {
    const { r, row } = await diagnosticResult(wire);
    assert.equal(r.isError, undefined); assert.equal(row.assistantTerminal.state, selected);
    assert.equal(row.assistantTerminal.failureDiagnostics, undefined);
    assert.equal(row.recoveredAssistantFailures.count, count);
    if (count) {
      assert.match(content(r), /^RECOVERED\n\n\[subagent transport note:/);
      assert.equal(row.recoveredAssistantFailures.records[0].failureDiagnostics.terminalObservation.errorName, 'WebSocketCloseError');
    } else assert.equal(content(r), 'UNCHANGED');
    assert.doesNotMatch(content(r), /Selected assistant diagnostic observation|WebSocketCloseError/);
  }
  for (const next of [retry, '{"type":"agent_start"}\n', '{"type":"message_start","message":{"role":"assistant"}}\n']) {
    const { r, row } = await diagnosticResult(failure + next);
    assert.equal(r.isError, true); assert.equal(row.assistantTerminal.state, 'unavailable');
    assert.equal(row.assistantTerminal.failureDiagnostics, undefined);
    assert.match(content(r), /unknown; structured metadata unavailable/);
  }
  // Recovery notification cannot erase the selected terminal's own failure.
  const stillFailed = await diagnosticResult(failure + recovered + end);
  assert.equal(stillFailed.r.isError, true);
  assert.equal(stillFailed.row.assistantTerminal.failureDiagnostics.terminalObservation.errorName, 'WebSocketCloseError');
  assert.equal(stillFailed.row.recoveredAssistantFailures.count, 0, 'current failure is not labelled recovered history');
});

test('item8 nonzero, unknown close and stdin failure retain facts but never become success', async () => {
  for (const [code, stdin] of [[1, false], [null, false], [0, true]]) {
    const { r, row } = await diagnosticResult(diagnosticFailure(failureCases[1][1]) + end, {}, code, stdin);
    assert.equal(r.isError, true); assert.equal(row.assistantTerminal.failureDiagnostics.terminalObservation.httpStatus, 400);
    assert.match(content(r), stdin ? /SUBAGENT_STDIN_FAILED/ : /exited with code/);
    if (stdin) assert.ok(row.records.some(record => record.code === 'EPIPE'), 'existing input diagnostics survive');
  }
});

test('item8 existing paired filesystem/tool diagnostic survives alongside terminal facts', async () => {
  const start = JSON.stringify({ type: 'tool_execution_start', toolName: 'read', toolCallId: 'fs-call' }) + '\n';
  const finish = JSON.stringify({ type: 'tool_execution_end', toolName: 'read', toolCallId: 'fs-call', isError: true,
    result: { content: [{ type: 'text', text: 'ENOENT: no such file or directory, open' }] } }) + '\n';
  const { r, row } = await diagnosticResult(start + finish + diagnosticFailure(failureCases[2][1]) + end);
  assert.equal(r.isError, true);
  const record = row.records.find(record => record.step === 'tool-execution');
  assert.equal(record.tool, 'read'); assert.equal(record.code, 'ENOENT'); assert.equal(record.operation, 'open');
  assert.equal(record.error, 'ENOENT: no such file or directory'); assert.equal(record.path, 'unavailable');
  assert.equal(row.assistantTerminal.failureDiagnostics.terminalObservation.httpStatus, 503);
});

test('item8 rootless ownership remains unknown with selected diagnostic facts', async () => {
  const owned = ownedRefusal('rootless'), h = harness({ owned, hostDiagnostics: true }), p = h.invoke();
  await owned.observerReady; await microtasks();
  data(owned.handles[0].worker, diagnosticFailure(failureCases[0][1]) + end);
  owned.closeObserver();
  const r = await p; await owned.ended; await owned.observerDrained;
  const restored = h.callbacks.tool_result({ toolName: 'subagent', toolCallId: 'call', content: [], details: {}, isError: true });
  h.finishDiagnostics(restored);
  assert.equal(r.isError, true); assert.equal(r.details.processTree.processTree, 'unknown; no creation-bound inventory');
  assert.equal(h.durable.at(-1).value.invocations[0].assistantTerminal.failureDiagnostics.terminalObservation.errorName, 'WebSocketCloseError');
  assert.equal(h.children.length, 0); assert.equal(h.treeActions.length, 0); assert.equal(h.time.scheduled.length, 0);
});

test('item8 malformed and secret-bearing metadata is withheld through actual return and host publication', async () => {
  const privateValue = 'DO_NOT_PUBLISH_ITEM8';
  const malicious = [
    { type: 'provider_response_failure', error: { name: privateValue, code: privateValue, status: '503', stack: privateValue, body: privateValue, headers: { secret: privateValue } }, details: { configuredTransport: privateValue, fallbackTransport: privateValue, eventsEmitted: privateValue } },
    { type: privateValue, error: { status: 999, code: privateValue } },
    observation({ origin: privateValue, errorName: privateValue, actualTransport: privateValue, requestStartedAtMs: -1, failureReceivedAtMs: privateValue, url: 'https://invalid/' + privateValue }),
  ];
  const { r, row, h } = await diagnosticResult(diagnosticFailure(malicious) + end);
  assert.equal(r.isError, true);
  const facts = row.assistantTerminal.failureDiagnostics;
  assert.deepEqual(plain(facts.diagnostics), [{ type: 'provider_response_failure' }]);
  assert.equal(facts.terminalObservation, undefined); assert.equal(facts.httpStatus, undefined);
  assert.doesNotMatch(JSON.stringify({ r, durable: h.durable }), /DO_NOT_PUBLISH_ITEM8|https:\/\/invalid/);
  assert.equal(facts.retryExcluded, true, 'malformed diagnostics never confer eligibility');
  const empty = await diagnosticResult('');
  assert.equal(empty.r.isError, true); assert.match(content(empty.r), /Cause unknown/);
  assert.doesNotMatch(content(empty.r), /usually indicates|OAuth|API key/);
});

test('item8 recovered diagnostic retention is bounded first three plus last, with honest counts', async () => {
  const wire = Array.from({ length: 9 }, (_v, i) => diagnosticFailure([
    observation({ origin: 'http', httpStatus: 400 + i }),
  ]) + retry).join('') + assistant('RECOVERED') + '\n' + end;
  const { r, row } = await diagnosticResult(wire);
  assert.equal(r.isError, undefined);
  const history = row.recoveredAssistantFailures;
  assert.equal(history.count, 9); assert.equal(history.omitted, 5); assert.equal(history.records.length, 4);
  assert.deepEqual(plain(history.records.map(record => record.failureDiagnostics.terminalObservation.httpStatus)), [400, 401, 402, 408]);
});

// Item8 usability: execute whole production launch/status and registered entry
// sources in finite, effect-denying seams. No diagnostic-bearing status stub.
const usabilityLaunch = path.resolve(__dirname, '../headless-coordinator/launch.cjs');
const usabilityIndex = path.resolve(__dirname, '../headless-coordinator/index.ts');
const usabilityBaselineLaunch = path.resolve(__dirname, '../../../reference/item8-usability-baseline-launch.cjs');
const usabilityBaselineIndex = path.resolve(__dirname, '../../../reference/item8-usability-baseline-index.ts');
const outerId = '10000000-0000-4000-8000-000000000001';
const hostBirth = '2026-11-09T12:00:00.000Z', hostPid = 9901;
const hostEnvelope = { pid: hostPid, birth: hostBirth, launchId: outerId };
const denyEffect = () => { throw Error('FINITE_SEAM_EFFECT_REFUSED'); };
function realHostPut(publish) {
  const file = path.resolve(__dirname, '../../skills/headless-orchestration/scripts/coordinator-l2-host.mjs');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('  const identity =', source.indexOf('export async function runL2Host('));
  const stop = source.indexOf('\n  let session,', start);
  assert.ok(start > 0 && stop > start);
  // Actual host put, including its identity envelope, sanitizer and fixed
  // refusal. The sole write sink serializes into the in-memory publication.
  return vm.runInThisContext('(function({process,performance,cfg,fs,path,outputDir,sanitizeWorkerValue,canonicalJSON,physical,require}) {\n'
    + source.slice(start, stop) + '\nreturn put;\n})', { filename: file })({
    process: { pid: hostPid }, performance: { timeOrigin: Date.parse(hostBirth) }, cfg: { launchId: outerId },
    fs: { writeFileSync(file, bytes) { publish(path.basename(file), JSON.parse(bytes)); } }, path, outputDir: path.resolve('/inert/run'),
    sanitizeWorkerValue, canonicalJSON: require('../lib/headless-patterns.cjs').canonicalJSON, physical: denyEffect, require: denyEffect,
  });
}
function statusFixture(produced, { level = 2, diagnostic = produced?.h.durable.at(-1).value, resultError = produced?.r.isError === true } = {}) {
  const root = path.resolve('/inert/pi-headless-' + outerId), run = path.join(root, 'run'), files = new Map(), reads = [];
  const put = (name, value) => files.set(path.join(root, name), JSON.stringify(value));
  const host = (name, value) => put('run/' + name, { ...hostEnvelope, ...value });
  put('launch.json', { launchId: outerId, level, ownerSessionFile: '/owner/public.jsonl' });
  put('prepared.json', { level, runDir: run, runtimeFreshness: require('../lib/runtime-freshness.cjs').unobservedRuntime() });
  host('started.json', {}); host('host-launch.json', {});
  const launchRow = { stage: 'launch', agent: 'coder', toolCallId: 'call', pid: 123, launchId: 'helper-one',
    processTree: { rootPid: 123, rootBorn: hostBirth, launchId: 'helper-one', nativeJob: { attemptId: 'job-one' } } };
  const result = { agent: 'coder', toolCallId: 'call', isError: resultError, code: resultError ? 'HELPER_FAILED' : 'HELPER_COMPLETED', decision: resultError ? 'UNKNOWN' : 'ELIGIBLE_FOR_INDEPENDENT_REVIEW' };
  host('helpers.json', { helpers: [launchRow, { ...launchRow, stage: 'closure' }], results: [result], active: null, activeRole: null, lastFailure: null });
  host('completion.json', { sdkSettled: true, helperPlanComplete: !resultError, helperFailure: resultError, durableVerdict: 'UNKNOWN' });
  host('reviewer-verdict.json', { verdict: 'UNKNOWN' });
  if (diagnostic) put('run/helper-diagnostics.json', diagnostic);
  const missing = () => Object.assign(Error('inert missing'), { code: 'ENOENT' });
  const physical = file => { assert.ok(file === root || file.startsWith(root + path.sep), 'finite owned path only'); if (!files.has(file) && file !== root) throw missing(); return file; };
  const filesystem = { readFileSync(file) { reads.push(file); const bytes = files.get(file); if (bytes instanceof Error) throw bytes; if (bytes === undefined) throw missing(); return bytes; } };
  const load = file => {
    const module = { exports: {} };
    const imports = name => {
      if (name === 'node:fs') return new Proxy(filesystem, { get: (v,k) => v[k] || denyEffect });
      if (name === 'node:path') return path;
      if (name === 'node:crypto') return { randomUUID: require('node:crypto').randomUUID };
      if (name === 'node:os') return {};
      if (name === 'node:child_process') return { spawn: denyEffect };
      if (name === 'node:worker_threads') return { Worker: denyEffect };
      if (name === 'node:module') return { createRequire: denyEffect };
      if (name === '../lib/runtime-freshness.cjs') return { ...require('../lib/runtime-freshness.cjs'), physical, liveCli: denyEffect };
      if (name === '../../../pi-orchestrator-extension/src/streaming-redactor.cjs') return require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
      if (name === '../lib/headless-patterns.cjs') return require('../lib/headless-patterns.cjs');
      if (name === '../lib/helper-diagnostics.cjs') return require('../lib/helper-diagnostics.cjs');
      if (name === '../lib/test-progress.cjs') return require('../lib/test-progress.cjs');
      if (name === '../lib/l2-request-binding.cjs') return { COMPOSITION_CONTRACT: 'l2-composition-v1' };
      if (name === '../lib/completed-writer-handoff.cjs') return { CONTRACT: 'l2-completed-writer-v1' };
      if (name === '../lib/setup-check.cjs') return {};
      throw Error('UNEXPECTED_FINITE_IMPORT');
    };
    vm.runInThisContext('(function(require,module,__dirname,process,setTimeout,setInterval,fetch) {\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })(imports, module, path.dirname(usabilityLaunch), undefined, undefined, undefined, undefined);
    return module.exports;
  };
  return { root, run, files, reads, put, host, load, result, launchRow };
}
function registeredStatus(fixture, { launchFile = usabilityLaunch, indexFile = usabilityIndex } = {}) {
  const producer = fixture.load(launchFile), callbacks = new Map(); let tool, wakes = 0, serial = 0;
  const pi = { on(name, fn) { const rows = callbacks.get(name) || []; rows.push(fn); callbacks.set(name, rows); }, registerTool(t) { tool = t; },
    events: { emit(name, value) { assert.equal(name, 'headless-coordinator:wake'); wakes++; value.reply(Promise.resolve({ details: { id: 'existing-wake' } })); } } };
  const Type = new Proxy({}, { get: (_v,k) => k === 'Object' ? properties => ({ properties }) : (...args) => args });
  const requirePublic = name => {
    if (name === './launch.cjs') return producer;
    if (name === '../lib/runtime-freshness.cjs') return require('../lib/runtime-freshness.cjs');
    if (name === '../lib/l2-request-binding.cjs') return { acceptComposition: denyEffect };
    throw Error('UNEXPECTED_ENTRY_IMPORT');
  };
  const source = stripTypeScriptTypes(fs.readFileSync(indexFile, 'utf8'), { mode: 'transform' }).replace(/^import .*;\r?$/gm, '')
    .replace(/^const requirePublic = createRequire\(import.meta.url\);\r?$/m, '').replace('export default function headlessCoordinator', 'function headlessCoordinator');
  const entry = vm.runInThisContext('(function({Type,requirePublic,randomUUID,isDeepStrictEqual,validateToolArguments,process,require,setTimeout,setInterval,fetch}) {\n' + source + '\nreturn headlessCoordinator;\n})', { filename: indexFile })({ Type, requirePublic,
    randomUUID: require('node:crypto').randomUUID, isDeepStrictEqual: require('node:util').isDeepStrictEqual,
    validateToolArguments: (_schema, call) => call.arguments, process: undefined, require: undefined, setTimeout: undefined, setInterval: undefined, fetch: undefined });
  entry(pi);
  const ctx = { cwd: '/public/project', sessionManager: { getSessionFile: () => '/owner/public.jsonl' } };
  const emit = async (name, event, context = ctx) => { let answer; for (const fn of callbacks.get(name) || []) answer = await fn(event, context) || answer; return answer; };
  const invoke = async (action = 'status', { owner = '/owner/public.jsonl', executionOwner = owner, launchId = outerId } = {}) => {
    const context = { ...ctx, sessionManager: { getSessionFile: () => owner } }, id = 'observe-' + ++serial;
    const args = { action, launchId, runDir: fixture.root };
    await emit('tool_execution_start', { toolName: 'headless_coordinator', toolCallId: id, args }, context);
    const params = tool.prepareArguments(args);
    assert.equal(await emit('tool_call', { toolName: 'headless_coordinator', toolCallId: id, input: params }, context), undefined);
    let result;
    try { result = await tool.execute(id, params, undefined, undefined, { ...context, sessionManager: { getSessionFile: () => executionOwner } }); }
    catch (error) { result = error.toolResult; assert.ok(result, 'only ordinary toolBoundary errors'); }
    const restored = await emit('tool_result', { toolName: 'headless_coordinator', toolCallId: id, content: [], details: {}, isError: result.isError === true });
    if (result.isError) {
      // Refusal is deliberately freshly reprojected at every real boundary.
      assert.equal(content(restored), 'HEADLESS_COORDINATOR_REFUSED');
      assert.equal(restored.details.code, result.details.code); assert.equal(restored.details.runtimeFreshness.state, 'unknown');
    } else { assert.deepEqual(restored.content, result.content); assert.deepEqual(restored.details, result.details); }
    await emit('tool_execution_end', { toolName: 'headless_coordinator', toolCallId: id, result, isError: result.isError === true });
    const message = { role: 'toolResult', toolName: 'headless_coordinator', toolCallId: id, ...restored };
    const final = await emit('message_end', { message });
    const serialized = JSON.stringify(final?.message || message);
    assert.deepEqual(plain(sanitizeWorkerValue(JSON.parse(serialized))), JSON.parse(serialized), 'serialized result survives real final sanitation unchanged');
    return JSON.parse(serialized);
  };
  return { invoke, producer, get wakes() { return wakes; } };
}
async function publishedFailure(diagnostics = failureCases[0][1]) {
  return diagnosticResult(diagnosticFailure(diagnostics) + end, { envelopeHost: true, agentName: 'coder' });
}
const readableClose = result => assert.match(content(result), /Selected assistant observation:.*actual transport websocket; error name WebSocketCloseError/);

for (const [label, diagnostics] of failureCases) test('item8 usability real publication -> owned status -> registered restored serialization: ' + label, async () => {
  const produced = await publishedFailure(diagnostics);
  const envelope = produced.h.durable.at(-1).value;
  assert.deepEqual({ pid: envelope.pid, birth: envelope.birth, launchId: envelope.launchId }, hostEnvelope);
  if (label === 'websocket-close') {
    const baselineFixture = statusFixture(produced), baseline = registeredStatus(baselineFixture, { launchFile: usabilityBaselineLaunch, indexFile: usabilityBaselineIndex });
    const old = await baseline.invoke();
    assert.throws(() => readableClose(old), assert.AssertionError, 'new readable assertion causally RED on exact current-baseline sources');
    assert.equal(envelope.invocations[0].assistantTerminal.failureDiagnostics.terminalObservation.errorName, 'WebSocketCloseError', 'publication already works on new causal baseline');
    assert.equal(baselineFixture.reads.includes(path.join(baselineFixture.run, 'helper-diagnostics.json')), false);
  }
  const fixture = statusFixture(produced), entry = registeredStatus(fixture), status = await entry.invoke();
  assert.equal(status.isError, false); assert.equal(status.details.durableVerdict, 'UNKNOWN');
  assert.equal(status.details.modelSettlement.helperFailure, true);
  assert.equal(status.details.cleanup.wholeLaunch.startsWith('unknown'), true);
  assert.equal(status.details.going, 'not going'); assert.equal(entry.wakes, 0);
  assert.deepEqual(status.details.failures, { preparation: null, preparerSpawn: null, hostStartup: null, host: null, helperTool: null });
  assert.match(content(status), /last published observation; freshness\/completeness unproven/);
  assert.match(content(status), /finalized helper outcome failed/); assert.match(content(status), /no replacement authority/);
  assert.equal(status.details.runtimeFreshness.state, 'unknown');
  assert.equal(status.content.filter(c => c.text.startsWith('Runtime freshness:')).length, 1);
  if (label === 'websocket-close') readableClose(status);
  if (label === 'http400' || label === 'http503') {
    assert.match(content(status), new RegExp('HTTP response ' + (label === 'http400' ? 400 : 503)));
    assert.match(content(status), /retryExcluded=true/); assert.doesNotMatch(content(status), /capacity|transient/);
  }
  if (label === 'context-limit') assert.match(content(status), /Diagnostic\/fallback history \(not terminal cause\):.*context_length_exceeded/);
  if (label === 'absent-metadata') assert.match(content(status), /structured reason unavailable/);
  if (label === 'fallback-then-distinct-terminal') {
    assert.match(content(status), /Selected assistant observation: actual transport sse; error name BadRequestError; HTTP response 400/);
    assert.match(content(status), /Diagnostic\/fallback history \(not terminal cause\): provider_transport_failure:.*ECONNRESET/);
    assert.doesNotMatch(content(status), /actual transport auto|fallbackTransport|configuredTransport/);
  }
  const checkIn = await entry.invoke('check-in'); assert.equal(entry.wakes, 1); assert.equal(checkIn.details.checkIn.id, 'existing-wake');
  assert.equal(content(checkIn).slice(content(checkIn).indexOf('Helper diagnostics:')), content(status).slice(content(status).indexOf('Helper diagnostics:')));
});

test('item8 usability ordinary success/recovery/reset/tail and stale publication cannot rewrite final success', async () => {
  const failure = diagnosticFailure(failureCases[0][1]);
  for (const [wire, recoveredCount] of [
    [assistant('OK') + '\n' + end, 0], [failure + retry + assistant('OK') + '\n' + end + recovered, 1],
    [assistant('OK') + '\n' + end + failure, 0],
  ]) {
    const produced = await diagnosticResult(wire, { envelopeHost: true, agentName: 'coder' });
    const fixture = statusFixture(produced), status = await registeredStatus(fixture).invoke();
    assert.match(content(status), /finalized helper outcome succeeded/);
    assert.equal(status.details.modelSettlement.helperFailure, false);
    assert.match(content(status), new RegExp('Recovered assistant failure history ' + recoveredCount));
    assert.equal(status.details.helperObservations.invocations[0].selected, null);
    if (recoveredCount) assert.match(content(status), /not current failure.*WebSocketCloseError/);
  }
  for (const next of [retry, '{"type":"agent_start"}\n', '{"type":"message_start","message":{"role":"assistant"}}\n']) {
    const produced = await diagnosticResult(failure + next, { envelopeHost: true, agentName: 'coder' });
    const status = await registeredStatus(statusFixture(produced)).invoke();
    assert.equal(status.details.helperObservations.invocations[0].selectedState, 'unavailable');
    assert.match(content(status), /finalized helper outcome failed/);
    assert.doesNotMatch(content(status).split('Recovered assistant failure history')[0], /WebSocketCloseError/, 'reset selection never reattaches recovered history as terminal cause');
  }
  const produced = await publishedFailure(), fixture = statusFixture(produced, { resultError: false });
  fixture.host('reviewer-verdict.json', { verdict: 'PASS' });
  const status = await registeredStatus(fixture).invoke();
  assert.match(content(status), /finalized helper outcome succeeded/);
  assert.match(content(status), /historical; finalized success unchanged/);
  assert.equal(status.details.durableVerdict, 'PASS'); assert.equal(status.details.helperObservations.invocations[0].outcome, 'succeeded');
});

test('item8 usability final failure/UNKNOWN/closure facts agree with immutable status baseline', async () => {
  for (const [code, stdin] of [[1, false], [null, false], [0, true]]) {
    const produced = await diagnosticResult(diagnosticFailure(failureCases[1][1]) + end, { envelopeHost: true, agentName: 'coder' }, code, stdin);
    const fixture = statusFixture(produced), current = await registeredStatus(fixture).invoke();
    const old = await registeredStatus(fixture, { launchFile: usabilityBaselineLaunch, indexFile: usabilityBaselineIndex }).invoke();
    for (const key of ['durableVerdict','startup','going','failures','failure','testProgress','cleanup','modelSettlement']) assert.deepEqual(current.details[key], old.details[key], key);
    assert.match(content(current), /finalized helper outcome failed/); assert.equal(current.details.durableVerdict, 'UNKNOWN');
    assert.equal(current.details.helperObservations.invocations[0].selected.observation.httpStatus, 400);
    if (stdin) assert.match(content(current), /input; tool unavailable; code EPIPE/);
  }
});

test('item8 usability paired local errors, provisional observations and test progress stay separate', async () => {
  const wire = '{"type":"tool_execution_start","toolName":"read","toolCallId":"fs-call"}\n'
    + '{"type":"tool_execution_end","toolName":"read","toolCallId":"fs-call","isError":true,"result":{"content":[{"type":"text","text":"ENOENT: no such file or directory, open"}]}}\n'
    + diagnosticFailure(failureCases[2][1]) + end;
  const produced = await diagnosticResult(wire, { envelopeHost: true, agentName: 'coder' });
  const fixture = statusFixture(produced), status = await registeredStatus(fixture).invoke();
  assert.match(content(status), /tool-execution; tool read; code ENOENT; operation open/);
  const progress = { schemaVersion: 1, role: 'coder', helperCallId: 'call', toolCallId: 'inner', test: '/public/test.cjs', launchId: null,
    helperLaunchId: 'helper-one', helperPid: 123, helperBorn: hostBirth, stage: 'runner', childStart: 'requested', pid: null, born: null,
    outputAgeMs: null, observerObservedAt: hostBirth, status: 'observation-unavailable' };
  fixture.host('activity.json', { testProgress: [progress] });
  const withProgress = await registeredStatus(fixture).invoke(); assert.deepEqual(withProgress.details.testProgress, [progress]);
  assert.match(content(withProgress), /observer time 2026-11-09T12:00:00.000Z/);
  fixture.host('helpers.json', { helpers: [fixture.launchRow], results: [], active: 'call', activeRole: 'coder' });
  fixture.files.delete(path.join(fixture.run, 'completion.json'));
  const provisional = await registeredStatus(fixture).invoke();
  assert.match(content(provisional), /active observation provisional/); assert.equal(provisional.details.going, 'unknown');
  assert.equal(provisional.details.durableVerdict, 'UNKNOWN');
});

test('item8 usability original-source sanitation, malformed/unreadable and identity negatives never imply no failure', async () => {
  const produced = await publishedFailure(), original = produced.h.durable.at(-1).value;
  const variants = [
    ['missing', () => undefined], ['truncated', () => '{"schemaVersion":'], ['malformed', () => 'null'],
    ['unreadable', () => Object.assign(Error('denied'), { code: 'EACCES' })],
    ['launch', v => ({ ...v, launchId: '20000000-0000-4000-8000-000000000002' })],
    ['pid', v => ({ ...v, pid: hostPid + 1 })], ['birth', v => ({ ...v, birth: '2026-11-09T12:00:01.000Z' })],
    ['call', v => { v.invocations[0].call = 'a'.repeat(64); return v; }],
    ['role', v => { v.invocations[0].helper = 'reviewer'; return v; }],
    ['count', v => ({ ...v, invocationCount: 3 })], ['omission', v => ({ ...v, omittedInvocations: 9 })],
    ['duplicate', v => { v.invocations.push(plain(v.invocations[0])); v.invocationCount = 2; return v; }],
    ['record arithmetic', v => { v.invocations[0].count++; return v; }],
    ['retention underfill', v => { v.invocations[0].count = 9; v.invocations[0].omitted = 8; return v; }],
    ['nested unknown field', v => { v.invocations[0].assistantTerminal.failureDiagnostics.body = 'DO_NOT_DISCLOSE'; return v; }],
    ['recovery arithmetic', v => { v.invocations[0].recoveredAssistantFailures.omitted++; return v; }],
    ['unknown field', v => ({ ...v, unexpected: 'DO_NOT_DISCLOSE' })],
    ['private sibling/echo', v => { v.secret = 'WebSocketCloseError'; v.echo = 'WebSocketCloseError'; return v; }],
    ['nested private sibling/echo', v => { v.invocations[0].assistantTerminal.secret = 'WebSocketCloseError'; return v; }],
    ['unsafe fact', v => { v.invocations[0].assistantTerminal.failureDiagnostics.terminalObservation.errorName = 'DO_NOT_DISCLOSE'; return v; }],
    ['oversized original', v => ({ ...v, sibling: 'x'.repeat(1048577), secret: 'WebSocketCloseError' })],
    ['incomplete original', v => ({ ...v, sibling: Array.from({ length: 4200 }, () => ({ echo: 'WebSocketCloseError' })) })],
  ];
  for (const [label, mutate] of variants) {
    const fixture = statusFixture(produced), modified = mutate(plain(original));
    if (modified === undefined) fixture.files.delete(path.join(fixture.run, 'helper-diagnostics.json'));
    else fixture.files.set(path.join(fixture.run, 'helper-diagnostics.json'), modified instanceof Error || typeof modified === 'string' ? modified : JSON.stringify(modified));
    const entry = registeredStatus(fixture), status = await entry.invoke();
    assert.equal(status.details.helperObservations.state, 'unavailable', label);
    assert.match(content(status), /Failure observed; structured reason unavailable/, label);
    assert.doesNotMatch(JSON.stringify(status), /WebSocketCloseError|DO_NOT_DISCLOSE/, label);
    assert.equal(status.details.durableVerdict, 'UNKNOWN', label); assert.equal(entry.wakes, 0);
  }
  const fixture = statusFixture(produced); fixture.host('started.json', { launchId: 'wrong' });
  assert.equal((await registeredStatus(fixture).invoke()).details.helperObservations.state, 'unavailable');
  const wrongHelperHost = statusFixture(produced);
  wrongHelperHost.host('helpers.json', { pid: hostPid + 1, helpers: [], results: [wrongHelperHost.result] });
  assert.equal((await registeredStatus(wrongHelperHost).invoke()).details.helperObservations.state, 'unavailable');
});

test('item8 usability wrong owner/session refuses before diagnostic reads or check-in wake; L3 unchanged', async () => {
  const produced = await publishedFailure();
  for (const action of ['status', 'check-in']) for (const options of [{ owner: '/other/public.jsonl' }, { executionOwner: '/other/public.jsonl' }, { launchId: 'wrong' }]) {
    const fixture = statusFixture(produced), entry = registeredStatus(fixture), result = await entry.invoke(action, options);
    assert.equal(result.isError, true); assert.equal(content(result), 'HEADLESS_COORDINATOR_REFUSED'); assert.equal(entry.wakes, 0);
    assert.equal(fixture.reads.includes(path.join(fixture.run, 'helper-diagnostics.json')), false);
    assert.doesNotMatch(JSON.stringify(result), /WebSocketCloseError|helperObservations/);
  }
  const fixture = statusFixture(produced, { level: 3 }), entry = registeredStatus(fixture), result = await entry.invoke();
  assert.equal(result.details.helperObservations, undefined); assert.doesNotMatch(content(result), /Helper diagnostics/);
  assert.equal(fixture.reads.includes(path.join(fixture.run, 'helper-diagnostics.json')), false); assert.equal(entry.wakes, 0);
});

function fixedStatusFixture(produced) {
  const f = statusFixture(produced), pattern = 'write-review-fix-v1', candidate = { id: 'candidate-one' };
  const history = [
    { seat: 'write-0', executionQualified: true, decision: 'ELIGIBLE_FOR_INDEPENDENT_REVIEW', candidate },
    { seat: 'review-0', executionQualified: true, decision: 'TERMINAL_PASS', candidate, answer: { verdict: 'PASS' }, contractSha256: 'a'.repeat(64) },
  ];
  for (const row of history) f.host(row.seat + '-result.json', { launchId: outerId, pattern, ...row });
  const summary = { launchId: outerId, pattern, status: 'terminal', verdict: 'PASS', stage: 'review-0', firstReviewVerdict: 'PASS', candidate,
    history: history.map(row => ({ launchId: outerId, pattern, ...row })) };
  f.put('request.json', { launchId: outerId, pattern });
  f.host('write-review-fix-result.json', summary);
  f.host('completion.json', { sdkSettled: true, helperPlanComplete: true, helperFailure: false, durableVerdict: 'PASS', writeReviewFix: summary });
  f.host('reviewer-verdict.json', { pattern, verdict: 'PASS', seat: 'review-0', contractSha256: 'a'.repeat(64) });
  return f;
}

test('item8 usability fixed-pattern success/refusal, stale verdict and full sanitation remain authoritative', async () => {
  const produced = await publishedFailure(), fixture = fixedStatusFixture(produced), entry = registeredStatus(fixture);
  const good = await entry.invoke(); assert.equal(good.details.durableVerdict, 'PASS'); readableClose(good);
  fixture.host('failed.json', { code: 'HOST_PUBLICATION_FAILED' });
  const stale = await registeredStatus(fixture).invoke(); assert.equal(stale.details.durableVerdict, 'UNKNOWN');
  for (const value of ['{"schemaVersion":', Object.assign(Error('read failure'), { code: 'EIO' }),
    JSON.stringify({ ...produced.h.durable.at(-1).value, secret: 'WebSocketCloseError', echo: 'WebSocketCloseError' }),
    JSON.stringify({ ...produced.h.durable.at(-1).value, sibling: 'x'.repeat(1048577) })]) {
    const f = fixedStatusFixture(produced); f.files.set(path.join(f.run, 'helper-diagnostics.json'), value);
    const result = await registeredStatus(f).invoke();
    assert.equal(result.details.code, 'STATUS_PUBLICATION_REFUSED'); assert.equal(result.details.durableVerdict, 'UNKNOWN');
    assert.doesNotMatch(JSON.stringify(result), /WebSocketCloseError|Selected assistant observation/);
  }
});

test('item8 usability preserves first-three/last retention and honest invocation/record/history omissions', async () => {
  const produced = await publishedFailure(), f = statusFixture(produced), original = produced.h.durable.at(-1).value;
  const rows = Array.from({ length: 4 }, (_v,i) => { const s = plain(original.invocations[0]);
    s.invocation = '10000000-0000-4000-8000-' + String(i + 2).padStart(12, '0');
    s.call = require('../lib/helper-diagnostics.cjs').hashId('call-' + i); return s; });
  // Exercise the real collector's record/recovery bounds, not a larger budget.
  const retained = await diagnosticResult(Array.from({ length: 9 }, () => diagnosticFailure(failureCases[0][1]) + retry).join('') + assistant('OK') + '\n' + end,
    { envelopeHost: true, agentName: 'coder' });
  rows[0].recoveredAssistantFailures = retained.row.recoveredAssistantFailures;
  const capture = require('../lib/helper-diagnostics.cjs').createCapture({ agent: 'coder', toolCallId: 'local' });
  for (let i = 0; i < 9; i++) capture.fail('input', { code: 'EPIPE' });
  const local = require('../lib/helper-diagnostics.cjs').projectSnapshot(capture.snapshot());
  Object.assign(rows[0], { records: local.records, count: local.count, omitted: local.omitted });
  f.host('helper-diagnostics.json', { schemaVersion: 1, taskVerdict: 'unknown', invocationCount: 9, omittedInvocations: 5, invocations: rows });
  f.host('helpers.json', { helpers: [], results: rows.map((_s,i) => ({ ...f.result, toolCallId: 'call-' + i })), active: null, activeRole: null });
  const result = await registeredStatus(f).invoke(), obs = result.details.helperObservations;
  assert.equal(obs.state, 'available'); assert.equal(obs.invocationCount, 9); assert.equal(obs.omittedInvocations, 5);
  assert.deepEqual(obs.invocations[0].local.map(r => r.sequence), [1,2,3,9]);
  assert.equal(obs.invocations[0].omitted, 5); assert.equal(obs.invocations[0].recovered.count, 9); assert.equal(obs.invocations[0].recovered.omitted, 5);
  assert.match(content(result), /Diagnostic invocations 9; omitted 5/);
});
