'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire, stripTypeScriptTypes } = require('node:module');
const { compileFunction } = require('node:vm');

function load(relative, imports = {}, globals = {}) {
 const filename = path.resolve(__dirname, relative), native = createRequire(filename), module = { exports: {} };
 let source = fs.readFileSync(filename, 'utf8');
 if (filename.endsWith('.ts')) {
  // TopicSession's local imports only; the Pi SDK imports are type-only.
  source = stripTypeScriptTypes(source, { mode: 'transform' })
   .replace(/^import \{ (.+?) \} from '(.+?)';$/gm, (_, names, id) => `const { ${names.replaceAll(' as ', ': ')} } = require(${JSON.stringify(id)});`)
   .replace(/^export /gm, '') + '\nmodule.exports = { TopicSession };';
 }
 const requireFixture = id => Object.hasOwn(imports, id) ? imports[id] : native(id);
 compileFunction(source, ['module', 'require', '__dirname', '__filename', ...Object.keys(globals)], { filename })(
  module, requireFixture, path.dirname(filename), filename, ...Object.values(globals));
 return module.exports;
}

async function bootstrapFailure(error, { unreadable = false, handover } = {}) {
 const reports = [], ready = [], transfers = [];
 const request = { folder: 'fixture', launchDir: 'fixture', agentDir: 'fixture', handover };
 const { main } = load('bootstrap.cjs', {
  'node:fs/promises': { readFile: async () => { if (unreadable) throw error; return JSON.stringify(request); } },
  '../shared-login/selector.cjs': { selection() {} },
  './handover.cjs': { launchEnv: () => ({}), publish: async (...args) => transfers.push(args) },
  './window.cjs': { cleanEnv: () => ({}), checkedDirectory: async () => { throw error; }, publishReady: async (_, frame) => ready.push(frame) },
 }, { process: { env: {} }, console: { error: text => reports.push(text) } });
 await main('fixture');
 return { reports, ready, transfers };
}

test('bootstrap presents bounded nested diagnoses, never arbitrary thrown text or traps', async () => {
 let traps = 0;
 const bad = new Error('fixture-private');
 for (const key of ['name', 'message', 'code', 'cause', 'errors']) Object.defineProperty(bad, key, { get() { traps++; throw Error('fixture-private'); } });
 const proxy = new Proxy(new Error(), { getOwnPropertyDescriptor() { traps++; throw Error('fixture-private'); }, get() { traps++; throw Error('fixture-private'); }, getPrototypeOf() { traps++; throw Error('fixture-private'); } });
 const missing = Object.assign(new Error('fixture-private missing file'), { code: 'ERR_MODULE_NOT_FOUND' });
 const denied = Object.assign(new Error('fixture-private denied path'), { code: 'EACCES' });
 const group = new AggregateError([bad, proxy, 'fixture-private', new Error('fixture-private arbitrary', { cause: missing }), denied], 'Resource preparation and disposal failed');
 group.cause = group;
 const outer = new AggregateError([group, new Error('Required window package unavailable: fixture-private')], 'Window construction/runtime/owner close failed');
 const hidden = Object.assign(new Error('fixture-private'), { code: 'ENOSPC' });
 outer.errors.length = 1000000; outer.errors[999999] = hidden;
 Object.defineProperty(outer.errors, '2', { get() { traps++; throw Error('fixture-private'); } });
 const { reports, ready } = await bootstrapFailure(outer);
 assert.equal(traps, 0);
 assert.equal(reports.length, 1);
 assert.deepEqual(ready, [{ error: reports[0] }]);
 assert.match(reports[0], /resource preparation/i);
 assert.match(reports[0], /ERR_MODULE_NOT_FOUND/);
 assert.match(reports[0], /EACCES/);
 assert.match(reports[0], /required window package unavailable/i);
 assert.doesNotMatch(reports[0], /fixture-private|ENOSPC|\n/);
 assert.ok(reports[0].length < 700);
});

test('bootstrap safely diagnoses unreadable requests and preserves unknown handover publication', async () => {
 const missing = Object.assign(new Error('fixture-private path'), { code: 'ENOENT' });
 const unreadable = await bootstrapFailure(missing, { unreadable: true });
 assert.match(unreadable.reports[0], /ENOENT/);
 assert.doesNotMatch(unreadable.reports[0], /fixture-private/);
 assert.deepEqual(unreadable.ready, []);
 const shared = new Error('SHARED_LOGIN_CONFLICT: fixture-private');
 const failure = await bootstrapFailure(new AggregateError([new Error('outer', { cause: shared })]), { handover: { operation: 'fixture' } });
 assert.match(failure.reports[0], /SHARED_LOGIN_CONFLICT/);
 assert.doesNotMatch(failure.reports[0], /fixture-private/);
 assert.deepEqual(failure.ready, []);
 assert.deepEqual(failure.transfers, [['fixture', 'handover-complete.json', 'fixture', { status: 'unknown' }]]);
});

test('window config prefers a regular installer CLI, below explicit config and above both existing fallbacks', async () => {
 const base = path.resolve(__dirname, 'fixture'), original = path.join(base, 'agent'), agent = path.join(base, 'selected-agent');
 const installed = path.join(agent, 'runtime', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js');
 const argv = path.join(base, 'current', 'cli.js'), appdata = path.join(base, 'appdata');
 const npm = path.join(appdata, 'npm', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js');
 const absent = () => Object.assign(Error('fixture missing'), { code: 'ENOENT' });
 const files = new Set([argv, npm]);
 let local = { agentDir: agent }, installer = 'file';
 const fake = { argv: ['node', argv], env: {} };
 const { loadConfig } = load('window.cjs', { 'node:fs/promises': {
  readFile: async file => { assert.equal(file, path.join(original, 'window.json')); return JSON.stringify(local); },
  stat: async file => { assert.equal(file, installed); if (installer === 'missing') throw absent(); return { isFile: () => installer === 'file' }; },
  access: async file => { if (!files.has(file)) throw absent(); },
 } }, { process: fake });
 const env = { PI_CODING_AGENT_DIR: original, APPDATA: appdata };
 assert.equal((await loadConfig(env)).piCli, installed);
 local = { agentDir: agent, piCli: 'explicit-value' };
 assert.equal((await loadConfig(env)).piCli, 'explicit-value');
 local = { agentDir: agent }; installer = 'directory';
 assert.equal((await loadConfig(env)).piCli, argv);
 installer = 'missing'; files.delete(argv);
 assert.equal((await loadConfig(env)).piCli, npm);
 files.delete(npm);
 await assert.rejects(loadConfig(env), /Configure piCli/);
});

function topicFixture(t, { env, request } = {}) {
 const actions = [], notices = [], ready = [], state = { offline: false, status: { mode: 'topics', sessions: [] }, mutation: 'ok' };
 const registration = { topic: 7, chatId: -100, label: 'fixture', messageRegistration: 'fixture-registration' };
 let client, renew, intervals = 0, id = 'fixture-session';
 const requireTopic = createRequire(path.resolve(__dirname, '../extensions/telegram-pi/topic-session.ts'));
 const corePath = requireTopic.resolve('./multi-session.cjs');
 class Client {
  constructor(opts) { Object.assign(this, opts); this.socket = null; client = this; }
  async connect() {
   actions.push('connect');
   if (state.offline) { this.socket = { destroyed: true }; throw Error('fixture-private transport'); }
   this.socket = {};
  }
  requestExpectedSocket(socket, action) {
   assert.equal(socket, this.socket); assert.ok(socket && !socket.destroyed);
   actions.push(action);
   if (action === 'status') return typeof state.status === 'function' ? state.status() : Promise.resolve(state.status);
   if (action === 'inherit' && state.mutation === 'ok') return Promise.resolve(null);
   if (action === 'heartbeat') return Promise.resolve({ ok: true });
   if (state.mutation === 'throw') throw Error('fixture-private mutation');
   if (state.mutation === 'reject') return Promise.reject(Error('fixture-private mutation'));
   if (state.mutation === 'disconnect' || state.mutation === 'replace') {
    socket.destroyed = true;
    this.socket = state.mutation === 'replace' ? {} : null;
    return Promise.reject(Error('fixture-private transport'));
   }
   return Promise.resolve(state.mutation === 'ok' ? registration : {});
  }
  close() { actions.push('close'); this.socket = null; }
 }
 const requireCore = id => {
  if (id === corePath) return { Client, redact: String };
  if (id === '../../window/window.cjs') return { publishReady: async (_, frame) => ready.push(frame) };
  return requireTopic(id);
 };
 requireCore.resolve = id => requireTopic.resolve(id);
 requireCore.cache = {};
 const { TopicSession } = load('../extensions/telegram-pi/topic-session.ts', {
  'node:module': { createRequire: () => requireCore },
  'node:fs': { promises: { readFile: async file => { if (request && file === 'fixture-request') return JSON.stringify(request); throw Error('fixture absent'); } } },
  'node:child_process': { spawn() { assert.fail('no child launch in this test'); } },
 }, { process: { env: env || {}, pid: 1 }, setInterval: callback => { intervals++; renew = callback; return {}; }, clearInterval: () => { renew = undefined; } });
 const sm = { getSessionId: () => id, getSessionFile: () => 'fixture.jsonl', getHeader: () => ({}), getSessionName: () => '' };
 const ctx = { mode: 'tui', cwd: request?.folder ?? 'fixture-cwd', sessionManager: sm, hasUI: true, ui: { notify: value => notices.push(value) } };
 const topic = new TopicSession({ events: { on() {} }, on() {}, sendUserMessage() { assert.fail('no launch delivery expected'); } }, 'fixture-runtime', 'unused', () => '', async () => {});
 t.after(() => topic.shutdown());
 return { topic, ctx, actions, notices, state, ready, client: () => client, rebind: () => { id += '-other'; }, intervals: () => intervals, tick: () => renew?.() };
}

test('offline ordinary startup is mutation-free; explicit logon recovers once ready without re-running inheritance', async t => {
 const f = topicFixture(t, { env: { TELEGRAM_PI_AUTO_LOGON: '1' } });
 f.state.offline = true;
 await f.topic.start(f.ctx);
 assert.deepEqual(f.actions, ['connect']);
 assert.match(f.notices.join(' '), /Router.*not ready/i);
 assert.doesNotMatch(f.notices.join(' '), /fixture-private/);
 f.tick();
 assert.deepEqual(f.actions, ['connect']);
 await assert.rejects(f.topic.logon(undefined, f.ctx), /not ready/i);
 assert.deepEqual(f.actions, ['connect', 'connect']);
 f.state.offline = false;
 const result = await f.topic.logon(undefined, f.ctx);
 assert.equal(result.topic, 7);
 assert.deepEqual(f.actions, ['connect', 'connect', 'connect', 'status', 'logon']);
 assert.equal(f.topic.generation.startup, 'completed');
 assert.equal(f.intervals(), 1);
});

test('bad status cannot authorize mutation; ordinary healthy startup probes before registration', async t => {
 const f = topicFixture(t, { env: { TELEGRAM_PI_AUTO_LOGON: '1' } });
 f.state.status = { ok: true, sessions: [] };
 await f.topic.start(f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status']);
 f.state.status = { mode: 'topics', sessions: [] };
 await f.topic.logon(undefined, f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status', 'status', 'logon']);
 const healthy = topicFixture(t, { env: { TELEGRAM_PI_AUTO_LOGON: '1' } });
 await healthy.topic.start(healthy.ctx);
 assert.deepEqual(healthy.actions, ['connect', 'status', 'inherit', 'status', 'logon']);
});

test('probe success on a stale session or replaced socket does not authorize inherit/logon', async t => {
 for (const invalidate of [f => f.rebind(), f => { f.client().socket = {}; }]) {
  const f = topicFixture(t, { env: { TELEGRAM_PI_AUTO_LOGON: '1' } });
  f.state.status = async () => { invalidate(f); return { mode: 'topics', sessions: [] }; };
  await f.topic.start(f.ctx);
  assert.deepEqual(f.actions, ['connect', 'status']);
  assert.equal(f.topic.generation.startup, 'failed');
 }
});

test('uncertain mutation is never followed by another registration, including explicit logon', async t => {
 for (const mutation of ['throw', 'reject', 'malformed']) {
  const f = topicFixture(t, { env: { TELEGRAM_PI_AUTO_LOGON: '1' } });
  f.state.mutation = mutation;
  await f.topic.start(f.ctx);
  assert.deepEqual(f.actions, ['connect', 'status', 'inherit']);
  assert.equal(f.topic.generation.startup, 'unknown');
  assert.match(f.notices.join(' '), /unknown/i);
  assert.doesNotMatch(f.notices.join(' '), /fixture-private/);
  f.state.mutation = 'ok';
  await assert.rejects(f.topic.logon(undefined, f.ctx), /unknown-effect/);
  assert.deepEqual(f.actions, ['connect', 'status', 'inherit']);
 }
});

test('an uncertain explicit recovery mutation cannot be retried', async t => {
 const f = topicFixture(t);
 f.state.offline = true;
 await f.topic.start(f.ctx);
 f.state.offline = false;
 f.state.mutation = 'reject';
 await assert.rejects(f.topic.logon(undefined, f.ctx), /outcome is unknown/i);
 await assert.rejects(f.topic.logon(undefined, f.ctx), /unknown-effect/);
 assert.deepEqual(f.actions, ['connect', 'connect', 'status', 'logon']);
 assert.equal(f.intervals(), 0);
});

test('one-shot window startup reports pre-mutation offline without replaying its instruction at logon', async t => {
 const f = topicFixture(t, { env: { PI_WINDOW_REQUEST: 'fixture-request' }, request: { folder: 'fixture', label: 'fixture', instruction: 'first input' } });
 f.state.status = async () => { f.client().socket.destroyed = true; f.client().socket = null; throw Error('fixture-private transport'); };
 await f.topic.start(f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status']);
 assert.equal(f.ready.length, 1);
 assert.match(f.ready[0].error, /not ready/i);
 assert.doesNotMatch(f.ready[0].error, /fixture-private/);
 f.state.status = { mode: 'topics', sessions: [] };
 await f.topic.logon(undefined, f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status', 'connect', 'status', 'logon']);
 assert.equal(f.topic.generation.startup, 'failed', 'explicit registration did not complete the abandoned launch');
 assert.equal(f.ready.length, 1);
});

test('lost logon acknowledgement publishes unknown and releases local input without retry', async t => {
 const f = topicFixture(t, { env: { PI_WINDOW_REQUEST: 'fixture-request' }, request: { folder: 'fixture', label: 'fixture', instruction: 'first input' } });
 f.state.mutation = 'disconnect';
 await f.topic.start(f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status', 'logon']);
 assert.equal(f.topic.generation.startup, 'unknown');
 assert.equal(f.topic.launchPrompt, undefined);
 assert.equal(f.topic.launchWaiting, false);
 assert.equal(f.ready.length, 1);
 assert.match(f.ready[0].error, /unknown/i);
 assert.doesNotMatch(f.ready[0].error, /fixture-private/);
 assert.match(f.notices.join(' '), /unknown/i);
 await assert.rejects(f.topic.logon(undefined, f.ctx), /unknown-effect/);
 assert.deepEqual(f.actions, ['connect', 'status', 'logon']);
});

test('old launch cannot publish through a replacement transport', async t => {
 const f = topicFixture(t, { env: { PI_WINDOW_REQUEST: 'fixture-request' }, request: { folder: 'fixture', label: 'fixture', instruction: 'first input' } });
 f.state.mutation = 'replace';
 await f.topic.start(f.ctx);
 assert.deepEqual(f.actions, ['connect', 'status', 'logon']);
 assert.equal(f.topic.generation.startup, 'unknown');
 assert.deepEqual(f.ready, []);
});
