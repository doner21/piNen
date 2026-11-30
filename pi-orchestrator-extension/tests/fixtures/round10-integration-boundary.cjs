'use strict';
// Ordinary integration capability seam. Production modules/handlers are loaded
// unchanged. All process identities and job samples here are MODELED, not proof
// of native ownership. No OS subprocess, process control or wall clock is used.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { scopedLoader, ManualClock, ProcessModel, deny } = require('./round10-ordinary-safety.cjs');
const { GitBoundary } = require('./round10-git-boundary.cjs');
const { fakePiBoundary } = require('./round10-fake-pi-boundary.cjs');
const ROOT = path.resolve(__dirname, '../..');
function createIntegrationBoundary({ env = process.env, pid = 71001, git = new GitBoundary() } = {}) {
  const clock = new ManualClock(); clock.now = Date.now();
  const model = new ProcessModel(), reserved = new Map(), sessions = new Map(), responseDue = new Map();
  const io = { ...fs,
    readdirSync(file, options) {
      const entries = fs.readdirSync(file, options);
      for (const name of reserved.get(path.resolve(file)) || []) entries.push(options?.withFileTypes
        ? { name, isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false } : name);
      return entries;
    },
    writeFileSync(file, bytes, ...args) {
      if (/^(?:NUL|CON|PRN|AUX)(?:\.|$)/i.test(path.basename(String(file)))) {
        const directory = path.dirname(path.resolve(file));
        if (!reserved.has(directory)) reserved.set(directory, new Set());
        reserved.get(directory).add(path.basename(file)); return;
      }
      return fs.writeFileSync(file, bytes, ...args);
    },
  };
  const isReserved = file => reserved.get(path.dirname(path.resolve(String(file))))?.has(path.basename(String(file)));
  for (const name of ['existsSync', 'statSync', 'lstatSync', 'readFileSync', 'realpathSync']) {
    const original = io[name];
    io[name] = (file, ...args) => {
      if (!isReserved(file)) return original(file, ...args);
      if (name === 'existsSync') return true;
      if (name === 'realpathSync') return path.resolve(file);
      if (name === 'readFileSync') return args[0] ? 'simulated diagnostic' : Buffer.from('simulated diagnostic');
      return { size: 20, nlink: 1, dev: 1, ino: 1, mtimeMs: 1, mode: 0o100600,
        isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false };
    };
  }
  io.realpathSync.native = io.realpathSync;
  const promises = {};
  for (const [name, sync] of Object.entries({ readFile: 'readFileSync', writeFile: 'writeFileSync', mkdir: 'mkdirSync',
    readdir: 'readdirSync', rm: 'rmSync', rename: 'renameSync', unlink: 'unlinkSync', stat: 'statSync', lstat: 'lstatSync', realpath: 'realpathSync' })) {
    promises[name] = async (...args) => io[sync](...args);
  }
  io.promises = promises;
  const processScope = { env, pid, platform: process.platform, execPath: process.execPath, cwd: () => ROOT,
    kill(target, signal) {
      if (signal !== 0) return deny('integration signal')();
      if (target === pid || model.inspect(target).alive) return true;
      throw Object.assign(Error('modeled absent process'), { code: 'ESRCH' });
    } };
  const cwdIo = (cwd, input = '') => {
    const local = { ...io };
    for (const name of ['readFileSync', 'writeFileSync', 'appendFileSync', 'statSync', 'lstatSync', 'existsSync', 'mkdirSync', 'readdirSync', 'unlinkSync', 'rmSync']) {
      local[name] = (file, ...args) => name === 'readFileSync' && file === 0 ? input : io[name](typeof file === 'number' ? file : path.resolve(cwd, file), ...args);
    }
    return local;
  };
  function spawnSync(command, args, options = {}) {
    if (command === 'git') {
      try { return { status: 0, signal: null, stdout: git.run(options.cwd || ROOT, ...args), stderr: '' }; }
      catch (error) { return { status: 1, signal: null, stdout: '', stderr: error.message, error }; }
    }
    if (/powershell(?:\.exe)?$/i.test(command) && args.some(arg => /Get-CimInstance Win32_Process/.test(arg))) {
      const rows = [{ pid, parentPid: 1, born: new Date(clock.now - 1000).toISOString() },
        ...[...model.members.values()].filter(m => m.alive).map(m => ({ pid: m.child.pid, parentPid: pid, born: m.startedAt }))];
      return { status: 0, signal: null, stdout: JSON.stringify(rows), stderr: '' };
    }
    throw Error('INTEGRATION_EXECUTABLE_DENIED:' + command);
  }
  function createInterface({ input }) {
    const reader = new EventEmitter(); let text = '';
    const data = bytes => { text += bytes.toString(); let index; while ((index = text.indexOf('\n')) >= 0) { const line = text.slice(0, index); text = text.slice(index + 1); reader.emit('line', line); } };
    input.on('data', data);
    input.once('end', () => { if (text) reader.emit('line', text); reader.emit('close'); });
    reader.close = () => { input.off('data', data); }; return reader;
  }
  let loader;
  function end(child, tracker, code) {
    if (tracker) {
      tracker.observe({ type: 'sample', sequence: 2, active: 0, total: 1, rootClosed: true, empty: true, uncertain: false, members: [] });
      tracker.observerClosed(true);
    }
    model.end(child.pid, code);
  }
  function execute(child, args, options, tracker, prompt) {
    const output = bytes => child.stdout.emit('data', Buffer.from(String(bytes)));
    const error = bytes => child.stderr.emit('data', Buffer.from(String(bytes)));
    const file = args.find(arg => /\.cjs$/.test(arg) && io.existsSync(arg));
    if (file && path.basename(file) === 'fake-pi.cjs') {
      const before = clock.schedules.length;
      const session = fakePiBoundary({ args: args.slice(args.indexOf(file) + 1), prompt, env: options.env || env,
        cwd: options.cwd, filesystem: cwdIo(options.cwd), clock, onOutput: output, onError: error, pid: child.pid });
      sessions.set(child.pid, session);
      // Delayed fake-Pi output closes naturally only after its logical callback.
      const finish = () => { responseDue.delete(child.pid); end(child, tracker, session.process.exitCode || 0); };
      if (session.pendingProviders.length) return;
      const delay = Math.max(0, ...clock.schedules.slice(before).map(job => job.delay));
      if (delay > 0) { responseDue.set(child.pid, clock.now + delay); clock.setTimeout(finish, delay); } else finish();
      return;
    }
    const sandboxProcess = { ...processScope, env: options.env || env, pid: child.pid,
      argv: [process.execPath, ...args], cwd: () => options.cwd, exitCode: 0,
      stdin: new EventEmitter(), stdout: { write: output }, stderr: { write: error }, exit: deny('generated worker forced exit') };
    sandboxProcess.stdin.setEncoding = () => {};
    const source = args.includes('-') ? String(prompt) : io.readFileSync(file || path.resolve(options.cwd, args[0]), 'utf8');
    const before = clock.schedules.length;
    let held = false;
    try {
      vm.runInNewContext(`(function () {\n${source.replace(/^#![^\n]*\n/, '')}\n})()`, { process: sandboxProcess, Buffer, __filename: file, __dirname: file ? path.dirname(file) : options.cwd, ...clock.globals(),
        ROUND10_GENERATED_BOUNDARY: { hold() { held = true; } },
        console: { log: value => output(String(value) + '\n'), error: value => error(String(value) + '\n') },
        require(name) {
          if (['node:fs', 'fs'].includes(name)) return cwdIo(options.cwd, prompt);
          if (['node:path', 'path'].includes(name)) return path;
          if (name === 'node:assert/strict') return require('node:assert/strict');
          if (name === 'node:child_process') return { execFileSync(command, args, config = {}) {
            if (command !== 'git') throw Error('GENERATED_EXECUTABLE_DENIED:' + command);
            return git.run(config.cwd || options.cwd, ...args);
          } };
          throw Error('GENERATED_REQUIRE_DENIED:' + name);
        } }, { filename: file || 'pinned-validator.cjs' });
      sandboxProcess.stdin.emit('data', prompt); sandboxProcess.stdin.emit('end');
    } catch (err) { error(err.stack); sandboxProcess.exitCode = 1; }
    if (held || clock.schedules.length > before) {
      sessions.set(child.pid, { process: sandboxProcess });
      child.completeLogical = () => end(child, tracker, sandboxProcess.exitCode || 0);
    } else end(child, tracker, sandboxProcess.exitCode || 0);
  }
  function makeChild(command, args, options, trackerFactory) {
    if (path.resolve(command) !== path.resolve(process.execPath)) throw Error('INTEGRATION_SPAWN_DENIED:' + command);
    const child = model.create(pid), tracker = trackerFactory?.(child);
    let prompt = '', dispatched = false;
    child.stdin.end = bytes => { prompt = String(bytes || ''); dispatched = true; };
    child.activate = () => {
      child.stderr.emit('data', Buffer.from('NO_FORCE_KILL_GUARD_READY:v1\nNO_OUTPUT_MONITOR_READY:v1\n'));
      queueMicrotask(() => execute(child, args, options, tracker, prompt));
    };
    if (!trackerFactory) { child.stdin.end = bytes => { prompt = String(bytes || ''); queueMicrotask(() => execute(child, args, options, undefined, prompt)); }; if (options.stdio?.[0] === 'ignore') child.activate(); }
    return child;
  }
  const ownership = {
    async spawnOwnedWorker(command, args, options, recorder, before) {
      before?.();
      clock.advance(1); // distinct causal launch turns, never wall-clock delay
      return makeChild(command, args, options, child => {
        const { NativeJobTracker } = loader.load(path.join(ROOT, 'src/process-generation.ts'));
        const observer = { pid: child.pid + 100000, parentPid: pid, born: new Date(clock.now).toISOString() };
        const tracker = new NativeJobTracker({ launchId: recorder.launchId, phaseId: recorder.file || `in_memory:${recorder.launchId}` }, `simulated-${child.pid}`, observer);
        const root = { pid: child.pid, parentPid: observer.pid, born: new Date(clock.now).toISOString() };
        tracker.started(root); tracker.observe({ type: 'sample', sequence: 1, active: 1, total: 1, rootClosed: false, empty: false, uncertain: false, members: [root] });
        recorder.attachOwnership(tracker); return tracker;
      });
    },
    activateOwnedWorker(child) { child.activate(); },
  };
  const sdk = require('jiti').createJiti(__filename, { interopDefault: false, fsCache: false })('@earendil-works/pi-coding-agent');
  const sdkRoot = path.dirname(JSON.parse(process.env.JITI_ALIAS || '{}')['@earendil-works/pi-coding-agent'] || require.resolve('@earendil-works/pi-coding-agent'));
  const { AuthStorage } = require(path.join(sdkRoot, 'core/auth-storage.js'));
  class ScopedModelRuntime extends sdk.ModelRuntime {
    static create(options) {
      const entries = new Map();
      return sdk.ModelRuntime.create({ ...options, credentials: AuthStorage.inMemory(), modelsStore: {
        async read(provider) { return entries.get(provider); }, async write(provider, entry) { entries.set(provider, structuredClone(entry)); },
      } });
    }
  }
  class ScopedSettingsManager extends sdk.SettingsManager {
    static create(cwd, agentDir = env.PI_CODING_AGENT_DIR, options = {}) {
      // Keep the SDK parser/trust/retry semantics; only replace its lock/clock
      // storage with synchronous private fixture I/O. No real settings store.
      return sdk.SettingsManager.fromStorage({ withLock(scope, fn) {
        const file = scope === 'global' ? path.join(agentDir, 'settings.json') : path.join(cwd, '.pi/settings.json');
        const before = io.existsSync(file) ? io.readFileSync(file, 'utf8') : undefined;
        const after = fn(before); if (after !== undefined) throw Error('SCOPED_SETTINGS_READ_ONLY');
      } }, options);
    }
  }
  loader = scopedLoader({ globals: clock.globals(), process: processScope,
    dependencies: ['@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', 'typebox', 'typescript'],
    mocks: { '@earendil-works/pi-coding-agent': { ...sdk, getAgentDir: () => env.PI_CODING_AGENT_DIR, SettingsManager: ScopedSettingsManager, ModelRuntime: ScopedModelRuntime }, 'node:fs': io, 'node:fs/promises': promises, 'node:readline': { createInterface },
      'node:child_process': { spawn: (command, args, options) => makeChild(command, args, options), spawnSync, execFile: git.execFile },
      './worker-ownership': ownership, '../worker-ownership': ownership } });
  async function turns(count = 100) { for (let i = 0; i < count; i++) await Promise.resolve(); }
  async function until(predicate, label) {
    for (let i = 0; i < 300; i++) { if (predicate()) return; await turns(10); await fs.promises.stat(__filename); }
    throw Error('LOGICAL_EVENT_NOT_OBSERVED:' + label);
  }
  async function advance(amount) { clock.advance(amount); await turns(); }
  async function settle(promise) {
    let done = false, value, failure;
    promise.then(result => { value = result; done = true; }, error => { failure = error; done = true; });
    for (let i = 0; i < 4000; i++) {
      await turns(); await fs.promises.stat(__filename); if (done) { if (failure) throw failure; return value; }
      const due = Math.min(...responseDue.values());
      if (Number.isFinite(due)) clock.advance(Math.max(0, due - clock.now));
    }
    throw Error('LOGICAL_PROMISE_INCOMPLETE');
  }
  function seedSettledPhase(directory, name, text, initial = {}) {
    const { SubagentPhaseResultRecorder } = loader.load(path.join(ROOT, 'src/substrate.ts'));
    const { NativeJobTracker } = loader.load(path.join(ROOT, 'src/process-generation.ts'));
    const child = model.create(pid), task = 'modeled settled fixture prefix';
    const recorder = new SubagentPhaseResultRecorder(path.join(directory, `phase-0-${name}.result.json`), name, task, clock.now);
    const observer = { pid: child.pid + 100000, parentPid: pid, born: new Date(clock.now).toISOString() };
    const tracker = new NativeJobTracker({ launchId: recorder.launchId, phaseId: recorder.file }, `seed-simulated-${child.pid}`, observer);
    const root = { pid: child.pid, parentPid: observer.pid, born: new Date(clock.now).toISOString() };
    tracker.started(root); tracker.observe({ type: 'sample', sequence: 1, active: 1, total: 1, rootClosed: false, empty: false, uncertain: false, members: [root] });
    recorder.attachOwnership(tracker); recorder.heartbeat(0, child.pid);
    for (const event of [{ type: 'agent_start' }, { type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] } }, { type: 'agent_end' }]) recorder.observeEvent(event);
    end(child, tracker, 0); recorder.processClosed(child.pid);
    recorder.complete({ agentName: name, task, text, stderr: '', exitCode: 0, durationMs: 0, events: 3 });
    const result = recorder.readComplete();
    if (!result) throw Error('SEEDED_PREFIX_NOT_SETTLED');
    const { RunStateStore } = loader.load(path.join(ROOT, 'src/run-state.ts'));
    const manifest = RunStateStore.create(path.basename(directory), initial.paradigm || 'plan-execute-verify', initial.task || task, initial.params || {}, initial.phaseNames || [name]);
    manifest.checkpointPhase(0, name, result);
    return manifest;
  }
  function addRoutes(routes) {
    const directory = path.resolve(env.PI_CODING_AGENT_DIR);
    const owner = path.resolve(env.PI_ORCHESTRATOR_TEST_RUNS_OWNER || os.tmpdir());
    const relative = path.relative(owner, directory);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('PRIVATE_MODEL_CATALOG_REQUIRED');
    const file = path.join(directory, 'models.json');
    const catalog = io.existsSync(file) ? JSON.parse(io.readFileSync(file, 'utf8')) : { providers: {} };
    for (const [provider, model] of routes) {
      catalog.providers[provider] = { baseUrl: 'https://invalid.example', api: 'openai-completions', apiKey: 'offline',
        models: [{ id: model, name: model, reasoning: false, input: ['text'], contextWindow: 1000000, maxTokens: 8192 }] };
    }
    io.writeFileSync(file, JSON.stringify(catalog));
  }
  return { loader, load: file => loader.load(file), spawnSync, clock, model, git, io, env, turns, until, advance, settle, sessions, addRoutes, seedSettledPhase,
    clearReserved(directory) { reserved.delete(path.resolve(directory)); },
    register(api) { return loader.load(path.join(ROOT, 'src/index.ts')).default(api); } };
}
module.exports = { createIntegrationBoundary };
