'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ManualClock, ProcessModel, scopedLoader, deny } = require('./round10-ordinary-safety.cjs');
const { createFakeRpc } = require('./fake-mission-rpc-cli.cjs');
const clock = new ManualClock(), model = new ProcessModel(), controlsByPid = new Map();
const safety = { clock, model, abortOnPrompt: undefined };
function spawn(command, args, options) {
  if (command === 'taskkill.exe') {
    assert.deepEqual(Array.from(args).filter((_, i) => i !== 1), ['/PID', '/T', '/F']);
    assert.equal(options.shell, false);
    const helper = model.create();
    model.terminateTree(Number(args[1]));
    queueMicrotask(() => model.end(helper.pid));
    return helper;
  }
  assert.equal(path.resolve(command), path.resolve(process.execPath));
  assert.equal(path.basename(args[0]), 'fake-mission-rpc-cli.cjs');
  assert.equal(options.windowsHide, true);
  const child = model.create();
  const controls = { simulated: true, onPrompt({ settle }) {
    if (options.env.FAKE_RPC_HANG_PROMPT) {
      assert.ok(safety.abortOnPrompt, 'pending prompt requires an explicit abort barrier');
      safety.abortOnPrompt();
    } else {
      clock.advance(10); // Exercise the production heartbeat callback, not wall time.
      queueMicrotask(() => settle());
    }
  } };
  controlsByPid.set(child.pid, controls);
  let rpc;
  child.stdin.write = (payload, encoding, callback) => {
    queueMicrotask(() => {
      if (model.inspect(child.pid).alive) rpc.handle(JSON.parse(payload));
      callback?.();
    });
    return true;
  };
  child.stdin.end = () => rpc.eof();
  queueMicrotask(() => {
    child.emit('spawn');
    rpc = createFakeRpc({ argv: Array.from(args).slice(1), env: options.env, cwd: options.cwd, pid: child.pid, controls,
      send: value => child.stdout.emit('data', Buffer.from(JSON.stringify(value) + '\n')),
      raw: value => child.stdout.emit('data', Buffer.from(value)), end: code => model.end(child.pid, code) });
    if (options.env.FAKE_RPC_GRANDCHILD_PID_FILE) {
      const grandchild = model.create(child.pid);
      fs.writeFileSync(options.env.FAKE_RPC_GRANDCHILD_PID_FILE, JSON.stringify({ root: child.pid, grandchild: grandchild.pid }));
    }
  });
  return child;
}
const loader = scopedLoader({ globals: clock.globals(), mocks: {
  'node:child_process': { spawn, spawnSync: deny('RPC unexpected sync helper') }, 'node:fs': fs,
  '@earendil-works/pi-coding-agent': { getPackageDir: deny('RPC package discovery') },
} });
const production = loader.load(path.resolve(__dirname, '../../src/mission/rpc-worker.ts'));
class Factory extends production.PiRpcMissionWorkerFactory {
  constructor(options) { super({ ...options, processInspector: { inspect: model.inspect } }); }
}
safety.corruptIdle = pid => {
  assert.ok(controlsByPid.has(pid));
  controlsByPid.get(pid).idleCorruption();
};
safety.flushUntil = async predicate => {
  // Bounded microtask draining detects missing barrier/settlement; no OS wait.
  for (let turn = 0; turn < 256; turn++) {
    if (predicate()) return true;
    await Promise.resolve();
  }
  return predicate();
};
safety.assertSettled = () => model.assertSettled();
module.exports = { mission: { ...production, PiRpcMissionWorkerFactory: Factory }, safety };
