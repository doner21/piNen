'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ManualClock, ProcessModel, scopedLoader, deny } = require('./round10-ordinary-safety.cjs');
const clock = new ManualClock(), model = new ProcessModel();
const identities = new Map([[process.pid, '2026-09-02T00:00:00.000Z']]);
const PENDING_VALIDATOR = '// ROUND10_DEFERRED_VALIDATOR_IO\n';
function spawnSync(command, args, options) {
  assert.equal(command, 'powershell.exe', 'only the real inspector boundary is modeled');
  if (options.env?.PATH === '') return { status: 4, signal: null, stdout: '', stderr: 'simulated CIM transport failure' };
  const pid = Number(/ProcessId=(\d+)/.exec(args.at(-1))?.[1]);
  const start = identities.get(pid);
  return { status: start ? 0 : 3, signal: null, stdout: start || '', stderr: '' };
}
function spawn(command, args, options) {
  if (command === 'taskkill.exe') {
    assert.deepEqual(Array.from(args).filter((_, i) => i !== 1), ['/PID', '/T', '/F']);
    const helper = model.create();
    model.terminateTree(Number(args[1]));
    queueMicrotask(() => model.end(helper.pid));
    return helper;
  }
  assert.equal(command, process.execPath);
  assert.deepEqual(Array.from(args), ['-']);
  const child = model.create();
  child.stdin.end = bytes => queueMicrotask(() => {
    if (String(bytes) === PENDING_VALIDATOR) {
      clock.advance(100); // Invoke the unchanged validator timeout handler.
      return;
    }
    const fakeProcess = { argv: [process.execPath, '-'], env: options.env, cwd: () => options.cwd, exitCode: 0, exit: deny('validator forced exit') };
    const fakeFs = { readFileSync: (file, ...rest) => fs.readFileSync(path.resolve(options.cwd, file), ...rest) };
    try {
      vm.runInNewContext(String(bytes), { Buffer, process: fakeProcess,
        require: name => { if (name === 'node:fs') return fakeFs; if (name === 'node:assert/strict') return assert; throw Error('VALIDATOR_CAPABILITY_DENIED'); },
        console: { log: value => child.stdout.emit('data', Buffer.from(String(value) + '\n')),
          error: value => child.stderr.emit('data', Buffer.from(String(value) + '\n')) },
      });
    } catch (error) { fakeProcess.exitCode = 1; child.stderr.emit('data', Buffer.from(error.message)); }
    model.end(child.pid, fakeProcess.exitCode);
  });
  return child;
}
const boundaries = { beforeClaimPublication: undefined };
const scopedFs = { ...fs, linkSync(from, to) {
  if (boundaries.beforeClaimPublication && path.basename(from).startsWith('.claim-')) {
    const callback = boundaries.beforeClaimPublication;
    boundaries.beforeClaimPublication = undefined;
    callback();
  }
  return fs.linkSync(from, to);
} };
function createMission(pid = process.pid) {
  identities.set(pid, identities.get(pid) || new Date(pid * 1000).toISOString());
  return scopedLoader({ globals: clock.globals(), process: { pid }, mocks: {
    'node:child_process': { spawn, spawnSync }, 'node:fs': scopedFs,
    '@earendil-works/pi-coding-agent': { getPackageDir: deny('mission package discovery') },
  } }).load(path.resolve(__dirname, '../../src/mission/index.ts'));
}
Object.assign(boundaries, { mission: createMission(), createMission, clock, model, PENDING_VALIDATOR,
  assertSettled: () => { model.assertSettled(); assert.equal(clock.pending, 0, 'no retained logical timer'); } });
module.exports = boundaries;
