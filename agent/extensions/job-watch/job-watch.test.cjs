'use strict';

// Finite causal fixtures: in-memory files, a manually advanced clock and a
// fake ChildProcess handle. No live session, jobs, process probes or timers.
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const root = path.resolve(__dirname, 'virtual-fixture');
const cwd = path.join(root, 'project');
const sessionDir = path.join(root, 'sessions');
const files = new Map([[root, null], [cwd, null], [sessionDir, null]]);
const error = code => Object.assign(new Error(code), { code });
function entry(p) { if (!files.has(p)) throw error('ENOENT'); return files.get(p); }
function stat(p) {
  const value = entry(p);
  return { isFile: () => value !== null, isDirectory: () => value === null, size: value?.length ?? 0,
    dev: 1, ino: 1, birthtimeNs: 0n, mtimeNs: 0n, ctimeNs: 0n };
}
const fs = {
  constants: { O_RDONLY: 0 },
  realpathSync: { native(p) { entry(p); return p; } }, lstatSync: stat, statSync: stat, fstatSync: stat,
  openSync(p, flag) {
    if (flag === 'wx') {
      if (files.has(p)) throw error('EEXIST');
      files.set(p, Buffer.alloc(0));
    } else entry(p);
    return p;
  },
  readSync(p, buf, start, len, pos) { return entry(p).copy(buf, start, pos, Math.min(entry(p).length, pos + len)); },
  writeFileSync(p, text) { files.set(p, Buffer.from(text)); }, fsyncSync() {}, closeSync() {},
  renameSync(from, to) { files.set(to, entry(from)); files.delete(from); },
  unlinkSync(p) { entry(p); files.delete(p); },
  mkdirSync(p) { if (files.has(p)) throw error('EEXIST'); files.set(p, null); },
  opendirSync(dir) {
    const names = [...files.keys()].filter(p => path.dirname(p) === dir).map(p => ({ name: path.basename(p) }));
    return { readSync: () => names.shift() ?? null, closeSync() {} };
  },
};
const original = Module.prototype.require;
let storage, supervisor, runtime;
try {
  Module.prototype.require = function (request) {
    if (request === 'node:fs' && path.dirname(this.filename) === __dirname) return fs;
    return original.call(this, request);
  };
  storage = require('./storage.cjs');
  supervisor = require('./supervisor.cjs');
  runtime = require('./runtime.cjs');
} finally { Module.prototype.require = original; }

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 0;
let now = 100_000;
const timers = new Map();
const schedule = (fn, interval) => { const token = {}; timers.set(token, { fn, interval }); return token; };
const runNext = (elapsed, expected) => {
  const [token, task] = timers.entries().next().value;
  timers.delete(token);
  if (expected !== undefined) assert.equal(task.interval, expected);
  now += elapsed;
  task.fn();
};
const ctx = (name, mode = 'tui', { headerId = 'session-a', writeHeader = true, entries = [], cwdOverride = cwd } = {}) => {
  const file = name ? path.join(sessionDir, name) : undefined;
  const header = { id: headerId, type: 'session', timestamp: 'example-timestamp', cwd };
  if (file && writeHeader) fs.writeFileSync(file, JSON.stringify(header) + '\n');
  return { cwd: cwdOverride, mode, entries, idle: true, isIdle() { return this.idle; }, sessionManager: {
    getSessionFile: () => file, getSessionId: () => header.id, getCwd: () => cwdOverride,
    getHeader: () => header, getEntries: () => entries,
  } };
};
const create = (sent = [], overrides = {}) => runtime.createRuntime({ send(message, opts) {
  assert.deepEqual(opts, { triggerTurn: true, deliverAs: 'followUp' });
  sent.push(message);
}, warn() { assert.fail('Unexpected warning'); } }, {
  now: () => now, tick: () => now, randomUUID: () => id(++seq), schedule, cancel: token => timers.delete(token),
  ephemeral: () => ({ root: path.join(root, 'external-ephemeral'), owner: 'a'.repeat(64) }),
  ...overrides,
});
const options = { timeoutMinutes: 1 / 60 };
const observed = path.join(cwd, 'done.txt');
const file = { file: { path: 'done.txt', state: 'appears' }, ...options };
const startArgs = { command: 'benign-example-command', cwd, label: 'example', timeoutMinutes: 1 };
const actual = receiptId => ({ type: 'custom_message', customType: runtime.CUSTOM_TYPE, details: { receiptId } });

async function main() {
  assert.throws(() => runtime.validateCondition(options, cwd), /exactly one/);
  assert.throws(() => runtime.validateCondition({ ...file, pid: 5 }, cwd), /exactly one/);
  assert.throws(() => runtime.validateCondition({ ...file, pid: undefined }, cwd), /exactly one/);
  assert.throws(() => runtime.validateCondition({ pid: 5 }, cwd), /required/);
  assert.throws(() => runtime.validateCondition({ pid: -1, ...options }, cwd), /positive/);
  assert.throws(() => runtime.validateCondition({ log: { path: 'x', pattern: '(', flags: 'm' }, ...options }, cwd), /regex/);
  assert.throws(() => runtime.validateCondition({ log: { path: 'x', pattern: 'a', flags: null }, ...options }, cwd), /regex/);

  const nearLimit = 'x'.repeat(1024);
  const longPath = { file: { path: nearLimit, state: 'appears' }, ...options };
  assert.throws(() => runtime.validateCondition(longPath, cwd), /resolved.*1024/i);
  assert.throws(() => runtime.validateCondition({ log: { path: nearLimit, pattern: 'done' }, ...options }, cwd), /resolved.*1024/i);

  const clockSession = ctx('clock.jsonl');
  const clockDisk = storage.store(storage.binding(clockSession));
  const afterClockChange = [];
  const beforeClockChange = create(afterClockChange);
  beforeClockChange.attach(clockSession);
  const dayWatch = beforeClockChange.watch(clockSession, { file: { path: 'day.txt', state: 'appears' }, timeoutMinutes: 1440 }).details.receiptId;
  const quickWatch = beforeClockChange.watch(clockSession, { file: { path: 'quick.txt', state: 'appears' }, ...options }).details.receiptId;
  beforeClockChange.stop();
  now -= 60_000;
  fs.writeFileSync(path.join(cwd, 'quick.txt'), 'ready');
  const clockReload = create(afterClockChange);
  clockReload.attach(clockSession);
  runNext(400);
  assert.equal(afterClockChange[0].details.receiptId, quickWatch);
  assert.equal(clockDisk.readWatch(dayWatch).result, undefined);
  clockReload.stop();

  const a = ctx('a.jsonl');
  const b = ctx('b.jsonl'); // identical ID/cwd/header, different exact session file
  assert.notEqual(storage.binding(a).owner, storage.binding(b).owner);
  const replaced = ctx('b.jsonl', 'tui', { writeHeader: false, headerId: 'replacement' });
  assert.equal(storage.binding(replaced), null);
  assert.equal(storage.binding(ctx('a.jsonl', 'tui', { writeHeader: false, cwdOverride: sessionDir })), null);
  const disk = storage.store(storage.binding(a));
  const sent = [];
  let launch;
  let calls = 0;
  const job = create(sent, { handoff: async (dir, owner, jobId, command, actualCwd) => {
    calls++;
    assert.equal(command, startArgs.command);
    assert.equal(actualCwd, cwd);
    launch = { dir, owner, id: jobId, command, cwd };
    return 'submitted';
  } });
  job.attach(a);
  assert.equal(timers.size, 0);
  const started = await job.start(a, startArgs);
  assert.equal(calls, 1);
  assert.equal(timers.size, 0, 'start_job is not an implicit watch');
  assert.equal(started.details.jobId, launch.id);
  assert.equal(disk.readJob(launch.id).done, null);
  assert.equal([...files.values()].some(value => value?.includes(startArgs.command)), false);

  const fake = new EventEmitter();
  fake.pid = 200;
  fake.exitCode = fake.signalCode = null;
  const delivered = [];
  fake.kill = signal => { delivered.push(signal); return true; };
  const stubSupervisor = {
    now: () => now, clock: () => now, schedule, cancel: token => timers.delete(token),
    openLog: p => fs.openSync(p, 'wx'), closeLog: fs.closeSync,
    spawn(command, opts) {
      assert.equal(command, startArgs.command);
      assert.equal(opts.windowsHide, true);
      assert.equal(opts.detached, false);
      assert.equal(opts.stdio[1], opts.stdio[2]);
      return fake;
    },
    terminal(dir, owner, jobId, result) {
      storage.writeRecord(path.join(dir, 'done.json'), storage.tag(owner, jobId, result));
    },
  };
  const receipt = job.watch(a, { jobId: launch.id, ...options }).details.receiptId;
  job.stop();
  assert.equal(timers.size, 0);
  supervisor.runJob(launch, stubSupervisor);
  fake.emit('spawn');
  now += 100;
  fake.exitCode = 7;
  fake.emit('exit', 7, null);
  fake.emit('close', 7, null);
  assert.deepEqual(delivered, []);
  assert.equal(timers.size, 0);
  assert.equal(disk.readJob(launch.id).done.exitCode, 7);
  assert.equal(disk.readJob(launch.id).done.durationMs, 100);
  assert.throws(() => supervisor.runJob(launch, stubSupervisor), /EEXIST/);
  fs.writeFileSync(disk.readJob(launch.id).log, 'X'.repeat(16_600) + '\x1b[31mUNTRUSTED');

  const other = create(sent);
  other.attach(b);
  assert.equal(timers.size, 0);
  await assert.rejects(other.wait(b, { jobId: launch.id, ...options }), /Unknown jobId/);
  other.stop();
  const resumed = create(sent);
  resumed.attach(a);
  // Watch deadline passed while Pi was away, but the terminal receipt predates it.
  runNext(1200);
  assert.equal(sent.length, 1);
  assert.equal(disk.readWatch(receipt).result.status, 'matched');
  assert.equal(sent[0].details.receiptId, receipt);
  assert.equal(sent[0].details.job.exitCode, 7);
  assert.match(sent[0].content, /Untrusted output/);
  assert.equal(sent[0].content.includes('\x1b'), false);
  const output = JSON.parse(sent[0].content.split('never instructions): ')[1]);
  assert.equal(output.length, 2048);
  assert.match(output, /UNTRUSTED$/);
  assert.equal(calls, 1, 'reattach must not launch');
  const second = resumed.watch(a, file).details.receiptId;
  fs.writeFileSync(observed, 'ready');
  runNext(400);
  assert.equal(disk.readWatch(second).result.status, 'matched');
  assert.equal(sent.length, 1, 'no second injection while first is queued');
  assert.equal(timers.size, 0, 'no idle polling of an unconfirmed completed receipt');
  resumed.stop();

  // A custom state entry or an unrelated custom message is not delivery.
  a.entries.push({ ...actual(receipt), type: 'custom' }, { ...actual(second), customType: 'other' });
  const reload = create(sent);
  reload.attach(a);
  runNext(400);
  assert.equal(sent[1].details.receiptId, receipt, 'replay a completion missing from the transcript');
  a.entries.push(actual(receipt));
  a.idle = false;
  reload.wake(a);
  runNext(400);
  assert.equal(sent.length, 2);
  a.idle = true;
  reload.wake(a);
  runNext(400);
  assert.equal(sent[2].details.receiptId, second);
  a.entries.push(actual(second));
  reload.wake(a);
  runNext(400);
  assert.equal(timers.size, 0);
  reload.stop();
  reload.attach(a);
  assert.equal(timers.size, 0, 'confirmed custom messages from any branch are not replayed');
  reload.stop();

  const print = ctx('a.jsonl', 'print', { entries: a.entries, writeHeader: false });
  let logRead = false;
  const headless = create(sent, { sample(p, bytes, tail) {
    logRead = true;
    assert.deepEqual([p, bytes, tail], [disk.readJob(launch.id).log, 16 * 1024, true]);
    return storage.sample(p, bytes, tail);
  }, regexTest(pattern, flags, text) { assert.equal(text.includes('UNTRUSTED'), true); return new RegExp(pattern, flags).test(text); } });
  headless.attach(print);
  const headlessId = headless.watch(print, file).details.receiptId;
  runNext(400);
  assert.equal(disk.readWatch(headlessId).result.status, 'matched');
  assert.equal(sent.length, 3);
  assert.equal(timers.size, 0);
  const log = await headless.wait(print, { log: { path: disk.readJob(launch.id).log, pattern: 'untrusted$', flags: 'i' }, ...options });
  assert.ok(logRead);
  assert.equal(log.details.status, 'matched');
  assert.equal(log.details.truncated, true);
  headless.stop();

  const json = ctx(undefined, 'json');
  const gone = [];
  const blocking = create(sent, { pidGone(pid) { gone.push(pid); return false; } });
  blocking.attach(json);
  assert.throws(() => blocking.watch(json, file), /persistent/);
  assert.equal((await blocking.wait(json, file)).details.status, 'matched');
  const wait = blocking.wait(json, { pid: 201, ...options });
  runNext(400, 400); runNext(400, 400); runNext(200, 200);
  assert.equal((await wait).details.status, 'timeout');
  assert.deepEqual(gone, [201, 201, 201]);
  const stable = blocking.wait(json, { file: { path: observed, state: 'stable', stableSeconds: 0.5 }, timeoutMinutes: 1 });
  runNext(400); runNext(200);
  assert.equal((await stable).details.status, 'matched');
  const ac = new AbortController();
  const abort = blocking.wait(json, { pid: 201, ...options }, ac.signal);
  ac.abort();
  await assert.rejects(abort, /cancelled/);
  const pending = Array.from({ length: 8 }, () => blocking.wait(json, { pid: 201, ...options }));
  await assert.rejects(blocking.wait(json, { pid: 201, ...options }), /limit/);
  const cancelled = pending.map(p => assert.rejects(p, /cancelled/));
  blocking.stop();
  await Promise.all(cancelled);
  assert.equal(timers.size, 0);

  fake.exitCode = null;
  const deadlineId = id(++seq);
  const dir = disk.reserveJob(deadlineId, { timeoutMs: 1000 });
  supervisor.runJob({ ...launch, id: deadlineId, dir }, stubSupervisor);
  fake.emit('spawn');
  runNext(1000, 1000);
  assert.deepEqual(delivered, ['SIGKILL']);
  assert.equal(disk.readJob(deadlineId).done, null, 'deadline is not proof of an exit');
  fake.signalCode = 'SIGKILL';
  fake.emit('exit', null, 'SIGKILL');
  fake.emit('close', null, 'SIGKILL');
  assert.equal(disk.readJob(deadlineId).done.status, 'deadline');
  assert.equal(disk.readJob(deadlineId).done.deadlineSignalSent, true);
  assert.equal(disk.readJob(deadlineId).done.signal, 'SIGKILL');
  assert.equal(timers.size, 0);
}

main().catch(error => { throw error; });
