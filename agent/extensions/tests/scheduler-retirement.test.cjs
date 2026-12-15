'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const ts = require('typescript');

const file = path.resolve(__dirname, '../agent-scheduler/index.ts');
const from = createRequire(file);
const source = ts.transpileModule(fs.readFileSync(file, 'utf8') + '\nglobalThis.Runtime = SchedulerRuntime;', {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

for (const lifecycle of [false, true]) {
  test(`scheduler retirement via ${lifecycle ? 'live shutdown then native join' : 'native cleanup without a live invocation'}`, async () => {
    let active = lifecycle, nativeCleanup, disposed = 0, leasesReleased = 0;
    const notifications = [], cleared = [];
    const native = {
      guardedSchedulerFileSystem: fsp => fsp,
      registerSettleReceiver() {},
      registerSchedulerCleanup(_capability, cleanup) { nativeCleanup = cleanup; },
    };
    const context = vm.createContext({
      exports: {}, __filename: file,
      require: name => {
        if (name === 'node:module') return { createRequire: () => () => native };
        if (name === '@earendil-works/pi-ai') return { StringEnum: () => ({}) };
        if (name === '@earendil-works/pi-coding-agent') return {};
        if (name === 'typebox') return { Type: new Proxy({}, { get: () => () => ({}) }) };
        return from(name);
      },
      clearTimeout: timer => cleared.push(timer),
    });
    vm.runInContext(source, context);
    const runtime = new context.Runtime({ events: { emit(channel, data) {
      if (!active) throw Error('No live extension invocation');
      notifications.push([channel, data.suppress]);
    } } }, {}, __dirname, {});
    const ctx = { cwd: __dirname, sessionManager: { getSessionId: () => 'fixture' } };
    let finishOwned;
    const owned = new Promise(resolve => { finishOwned = resolve; });
    const generation = { ctx, manager: ctx.sessionManager, id: 'fixture', file: undefined, known: true,
      lease: { dispose() { disposed++; } }, owned: new Set([owned]) };
    Object.assign(runtime, { participation: generation, cwd: __dirname, timer: 101, drainTimer: 202,
      leaseCleanup: async () => { leasesReleased++; } });
    runtime.operations.set('pending', {});
    const revision = runtime.watchdogRevision;

    const joined = lifecycle ? runtime.onSessionShutdown(ctx) : nativeCleanup();
    active = false;
    assert.equal(nativeCleanup(), joined, 'native retirement joins the same in-flight cleanup');
    assert.equal(leasesReleased, 0, 'release awaits owned work');
    finishOwned();
    await joined;
    assert.equal(nativeCleanup(), joined, 'native retirement does not replay completed lifecycle cleanup');

    assert.equal(generation.retiring, true);
    assert.equal(runtime.watchdogSuppressed, true);
    assert.equal(runtime.watchdogRevision, revision + 1);
    assert.equal(runtime.operations.size, 0);
    assert.equal(disposed, 1);
    assert.equal(leasesReleased, 1);
    assert.deepEqual(cleared, [101, 202]);
    assert.deepEqual(notifications, lifecycle ? [['item15:invalidate', true]] : []);
  });
}
