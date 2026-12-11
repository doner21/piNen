'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

module.exports = async function checkRegisteredSettlement() {
  const source = path.resolve(__dirname, '../extensions/agent-scheduler/index.ts');
  const cwd = path.resolve(__dirname, 'fake-project'); // All paths below are facts in RAM.
  const dir = path.join(cwd, 'store');
  const file = path.join(dir, 'session.jsonl');
  const store = path.join(dir, 'wake.json');
  const resume = path.join(cwd, 'RESUME.md');
  const clock = 1_700_000_000_000;
  const time = class extends Date { static now() { return clock; } };
  const files = new Map();
  const notices = [];
  const events = new Map();
  let unavailable = false, physical = true, bytes = Buffer.alloc(0), timerRequests = 0;
  const missing = () => Object.assign(Error('fixture absence'), { code: 'ENOENT' });
  const fsp = {
    async mkdir() {}, async writeFile(p, v) { files.set(p, v); }, async unlink(p) { files.delete(p); },
    async rename(from, to) { assert.ok(files.has(from)); files.set(to, files.get(from)); files.delete(from); },
    async open() { return { async writeFile() {}, async close() {} }; },
    async readFile(p) {
      assert.equal(p, store, 'scheduler must not read RESUME contents or session bytes');
      if (unavailable) throw Error('synthetic storage unavailable');
      if (!files.has(p)) throw missing();
      return files.get(p);
    },
    captureLease: p => async () => { files.delete(p); },
  };
  let forward;
  const owner = {
    guardedSchedulerFileSystem: () => fsp, storagePaths: () => ({ dir, store, lock: path.join(dir, 'lock'), leases: dir }),
    registerSchedulerCleanup() {}, isRestrictedStorage: () => true, assertStorage() { forward(); },
    async runSchedulerStorage(_capability, _directory, _manager, run, valid) {
      assert.equal(forward, undefined);
      forward = valid;
      try { return await run(); } finally { forward = undefined; }
    },
    serializeSchedulerMutation: run => run(),
    observeSchedulerGenerations: () => ({ certainty: 'complete', observations: [] }),
  };
  const imports = {
    'node:fs': { promises: fsp,
      realpathSync: Object.assign(p => p, { native: p => p === resume && !physical ? file : p }),
      lstatSync: p => { assert.equal(p, resume); return { isFile: () => true, isSymbolicLink: () => !physical, size: bytes.length, nlink: 1 }; },
    },
    'node:path': path, 'node:crypto': { randomBytes: n => Buffer.alloc(n, 1) },
    'node:module': { createRequire: () => p => { assert.equal(p, path.join(path.dirname(source), 'store-owner.cjs')); return owner; } },
    '@earendil-works/pi-ai': { StringEnum: () => ({}) },
    '@earendil-works/pi-coding-agent': { getAgentDir: () => dir },
    typebox: { Type: new Proxy({}, { get: () => () => ({}) }) },
  };
  // Run the actual registered handler, not a reimplementation of its predicates.
  // This narrow import adapter replaces only the explicit module boundaries.
  const js = stripTypeScriptTypes(fs.readFileSync(source, 'utf8'), { mode: 'transform' })
    .replace(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/gm,
      (_declaration, binding, specifier) => `const ${binding.replace(/\s+as\s+/g, ': ')} = load(${JSON.stringify(specifier)});`)
    .replace(/^export default /m, 'module.exports.default = ')
    .replace(/^export /gm, '');
  const mod = {};
  vm.runInNewContext(js, {
    load(id) { assert.ok(Object.hasOwn(imports, id), 'unexpected fixture import'); return imports[id]; },
    module: { exports: mod }, __filename: source, Date: time,
    process: { platform: process.platform, pid: 1 },
    setTimeout() { timerRequests++; return {}; }, clearTimeout() {},
  }, { filename: source });
  const notAllowed = () => assert.fail('unexpected outbound side effect');
  let expectedWake = false, sentWakes = 0;
  const pi = {
    events: { on() {}, emit() {} }, on: (event, handler) => events.set(event, handler),
    registerCommand() {}, registerTool() {}, sendUserMessage(message) {
      assert.ok(expectedWake && message.startsWith('[Agent Scheduler Wake-Up]\n'));
      queued = true;
      sentWakes++;
    }, sendMessage: notAllowed,
    appendEntry: notAllowed, getThinkingLevel: () => 'high',
  };
  mod.default(pi, { source: { kind: 'file' }, capability: {} });
  const sessionId = 'owner';
  const model = { provider: 'fixture', id: 'test', api: 'fixture', baseUrl: 'synthetic' };
  const sessionManager = { getSessionId: () => sessionId, getSessionFile: () => file, getCwd: () => cwd,
    getBranch: () => [{ id: 'anchor', type: 'message', message: { role: 'user', content: 'fixture' } }] };
  const lease = { beginActivity: () => () => {}, dispose() {} };
  const binding = { sessionId, sessionFile: file, register: () => lease };
  let queued = false, idle = true;
  const ctx = { cwd, model, sessionManager, cooperativeParticipation: binding, mode: 'tui', hasUI: true,
    isIdle: () => idle, hasPendingMessages: () => queued, ui: { notify: (text, level) => notices.push({ text, level }) } };
  const key = p => process.platform === 'win32' ? p.toLowerCase() : p;
  const work = { sessionKey: key(file), sessionId, workId: 'work-1', anchor: 'anchor',
    route: JSON.stringify([...Object.values(model), 'high']), state: 'active', nextTask: 'private fixture task',
    question: '', defaultAnswer: '', status: 'active', worker: 'none', mutation: 'clear', consumed: 0, reminders: 0 };
  const rec = { id: 'one', message: 'fixture wake', status: 'pending', originCwdKey: key(cwd),
    targetSessionFile: file, createdAt: clock, dueAt: clock + 60_000 };
  function seed(change = {}, schedules = {}, blocked = false) {
    files.set(store, JSON.stringify({ version: 1, nextSeq: 2, schedules,
      recovery: { version: 1, blocked, works: { [key(file)]: { ...work, ...change } } } }));
  }
  const missingWake = () => notices.filter(n => n.level === 'warning' && n.text.startsWith('Active work has no pending wake'));
  const sizeWarning = () => notices.filter(n => n.level === 'warning' && n.text.startsWith('Project RESUME.md'));
  const emit = (name, event = {}, context = ctx) => events.get(name)(event, context);
  const settle = () => emit('agent_settled');
  seed();
  await emit('session_start', { reason: 'fork' });
  assert.equal(missingWake().length, 0, 'starting is not settled');
  bytes = Buffer.from('é'.repeat(1536));
  assert.equal(bytes.length, 3072);
  const before = files.get(store);
  await settle();
  await settle();
  assert.equal(missingWake().length, 1);
  assert.equal(sizeWarning().length, 0);
  assert.equal(files.get(store), before);
  assert.equal(timerRequests, 0);
  bytes = Buffer.from('é'.repeat(1536) + 'z');
  assert.equal(bytes.length, 3073);
  physical = false;
  await settle();
  assert.equal(sizeWarning().length, 0);
  physical = true;
  seed({ state: 'paused' });
  await settle();
  await settle();
  assert.equal(sizeWarning().length, 1);
  assert.match(sizeWarning()[0].text, /3073 bytes/);
  assert.ok(!JSON.stringify(notices).includes('private fixture task'));
  seed({}, { one: rec });
  await settle();
  assert.equal(missingWake().length, 1, 'same-session wake covers active work');
  for (const change of [{ state: 'done' }, { state: 'stopped' }, { nextTask: '' }, { route: 'old model' },
    { anchor: 'obsolete branch' }, { sessionId: 'foreign' }, { worker: 'live' }, { worker: 'unknown' }, { mutation: 'unknown' }]) {
    seed(change);
    await settle();
  }
  seed({}, {}, true);
  await settle();
  seed();
  for (const mode of ['print', 'json', 'rpc']) await emit('agent_settled', {}, { ...ctx, mode });
  await assert.rejects(emit('agent_settled', {}, { ...ctx, cooperativeParticipation: {} }), /participation unavailable/);
  queued = true;
  await settle();
  queued = false;
  idle = false;
  await settle();
  idle = true;
  assert.equal(missingWake().length, 1, 'stale, unavailable, paused, finished, foreign, headless, and non-idle are not warnings');
  seed({ nextTask: '', remainingObligation: { id: 'ob-1', parentScope: 'authorized', task: 'fixture obligation' } },
    { one: { ...rec, targetSessionFile: path.join(dir, 'another.jsonl') } });
  await settle();
  assert.equal(missingWake().length, 2, 'a foreign wake must not cover this active obligation');
  bytes = Buffer.concat([bytes, Buffer.from('x')]);
  unavailable = true;
  await settle().catch(() => {}); // Existing Scheduler failure does not own the size warning.
  assert.equal(sizeWarning().length, 2);
  assert.equal(missingWake().length, 2);
  unavailable = false;
  await emit('session_shutdown');

  const ordinary = { ...ctx, cooperativeParticipation: undefined };
  seed();
  await emit('session_start', { reason: 'fork' }, ordinary);
  await emit('agent_settled', {}, ordinary);
  assert.equal(missingWake().length, 2, 'ordinary interactive sessions lack managed work coverage');
  assert.equal(sizeWarning().length, 3, 'physical size is independent of cooperative ownership');
  await emit('session_shutdown', {}, ordinary);

  seed({ state: 'paused' });
  await emit('session_start', { reason: 'fork' });
  const older = { ...rec, status: 'delivering', triggeredAt: clock, claimToken: '1'.repeat(16), updatedAt: clock,
    recoveryOwner: { sessionKey: key(file), workId: 'older-work' } };
  seed({}, { one: older });
  await settle();
  assert.equal(missingWake().length, 2, 'older in-flight work in this window defers the diagnostic');
  seed({}, { one: { ...older, targetSessionFile: path.join(dir, 'other.jsonl') } });
  await settle();
  assert.equal(missingWake().length, 3, 'other window delivery does not suppress this window');

  bytes = Buffer.alloc(3075, 'z');
  expectedWake = true;
  seed({ state: 'paused' }, { one: { ...rec, dueAt: clock } });
  await settle();
  assert.equal(sentWakes, 1, 'exercised actual wake send through settled handler');
  assert.match(sizeWarning().at(-1).text, /3075 bytes/, 'successful enqueue cannot hide oversized RESUME');
  const sizeCount = sizeWarning().length;
  await settle();
  assert.equal(sizeWarning().length, sizeCount, 'queued follow-up must not repeat the warning');
  queued = false;
  await emit('session_shutdown');
};
