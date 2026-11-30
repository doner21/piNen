'use strict';
// Causal seam: exported production launchRequest + genuine prepareOwnedWorker.
// Unsupported shell is rejected BEFORE native path IO, listen or spawn.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createRequire, syncBuiltinESMExports } = require('node:module');
const { test } = require('node:test');
const cp = require('node:child_process'), net = require('node:net');
let forbiddenEffects = 0;
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[name] = () => { forbiddenEffects++; throw Error('CHILD_EFFECT_DENIED'); };
net.createServer = () => { forbiddenEffects++; throw Error('SERVER_EFFECT_DENIED'); };
for (const name of ['readFileSync', 'lstatSync', 'statSync', 'openSync', 'realpathSync', 'accessSync', 'existsSync']) {
  const original = fs[name];
  const checked = function(file, ...args) {
    if (typeof file === 'string' && /[\\/]native(?:[\\/]|$)/i.test(file)) { forbiddenEffects++; throw Error('NATIVE_IO_DENIED'); }
    return original.call(this, file, ...args);
  };
  if (original.native) checked.native = function(file, ...args) {
    if (/[\\/]native(?:[\\/]|$)/i.test(String(file))) { forbiddenEffects++; throw Error('NATIVE_IO_DENIED'); }
    return original.native.call(this, file, ...args);
  };
  fs[name] = checked;
}
syncBuiltinESMExports();
globalThis.fetch = () => { forbiddenEffects++; throw Error('NETWORK_DENIED'); };
const root = process.env.CHECK_ROOT, source = process.env.SOURCE_UNDER_TEST;
const result = { kind: 'genuine-pre-native-causal', source, forbiddenEffects: 0 };
process.once('beforeExit', () => fs.writeFileSync(path.join(root, 'natural.json'), JSON.stringify({ argv: process.argv, pid: process.pid, resources: process.getActiveResourcesInfo(), resultWritten: fs.existsSync(path.join(root, 'result.json')) }, null, 2), { flag: 'wx' }));
test('returned genuine handle drains, activates and ends even when start rejects', { skip: process.env.CHECK_CASE === 'local' }, async () => {
  try {
    const cli = 'C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js';
    const own = await createRequire(cli)('jiti')(cli, { interopDefault: true, fsCache: false, moduleCache: false }).import(path.join(source, 'pi-orchestrator-extension/src/worker-ownership.ts'));
    const launch = require(path.join(source, 'agent/extensions/headless-coordinator/launch.cjs'));
    let handle, closed = false, ended = false, startRejected = false, activations = 0, cleanCallbacks = 0;
    let stdoutEnded = false, stderrEnded = false, preparedOptions;
    const admitted = launch.launchRequest({ level: 2, task: 'Offline returned-handle lifecycle validation only.', cwd: process.env.CHECK_WORKSPACE, sourceRoot: source,
      writeSet: ['allowed.txt'], evidenceRoots: [], ownerSessionFile: path.join(root, 'own-session.jsonl'),
      publicModels: ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ provider: 'openai-codex', id, api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', reasoning: true, input: ['text'], contextWindow: 1000, maxTokens: 100 })) }, {
      onClosure: () => { cleanCallbacks++; },
      loadOwnership: async () => ({
        prepareOwnedWorker(command, args, options, recorder, beforeCreate) {
          preparedOptions = options;
          handle = own.prepareOwnedWorker(command, args, { ...options, shell: true }, recorder, beforeCreate);
          handle.started.then(() => {}, () => { startRejected = true; });
          handle.ended.then(() => { ended = true; });
          handle.worker.once('close', () => { closed = true; });
          handle.worker.stdout.once('end', () => { stdoutEnded = true; });
          handle.worker.stderr.once('end', () => { stderrEnded = true; });
          return handle; // Never replace worker/promises/recorder with a positive API.
        },
        activateOwnedWorker(worker) { activations++; return own.activateOwnedWorker(worker); }
      })
    });
    // Finite event barriers, not a timeout/poll or wait on the broken promise.
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    const failure = JSON.parse(fs.readFileSync(path.join(admitted.runDir, 'launch-failed.json'), 'utf8'));
    const lifecyclePath = path.join(admitted.runDir, 'launch-lifecycle.json');
    const lifecycle = fs.existsSync(lifecyclePath) ? JSON.parse(fs.readFileSync(lifecyclePath, 'utf8')) : null;
    Object.assign(result, { admitted, genuineHandleReturned: Boolean(handle), startRejected, activations, stdoutEnded, stderrEnded, closed, ended, cleanCallbacks, failure, lifecycle, forbiddenEffects });
    assert.equal(preparedOptions.windowsHide, true);
    assert.equal(startRejected, true);
    assert.equal(failure.stage, 'owned-start');
    assert.equal(failure.ownedHandleReturned, true);
    assert.equal(failure.closure, 'UNKNOWN');
    assert.equal(failure.processTree, null);
    assert.equal(cleanCallbacks, 0);
    assert.equal(forbiddenEffects, 0);
    // This is the causal RED assertion on exact27f, not a setup/import failure.
    assert.equal(ended && closed && stdoutEnded && stderrEnded && activations === 1, true, 'RETURNED_HANDLE_START_REJECTED_BUT_LIFECYCLE_NOT_DRAINED');
    assert.equal(lifecycle.handleSettled, true);
    assert.equal(lifecycle.closure, 'UNKNOWN');
    assert.equal(lifecycle.resourcesReleased, true);
    assert.equal(lifecycle.firstFailure.stage, 'owned-start');
    assert.equal(failure.rejectionOrigin, 'adapter-validation');
    assert.equal(failure.rejectionCategory, 'unsupported-launch');
    assert.equal(failure.milestones.creationReleased, false);
    assert.equal(failure.milestones.trackerAttached, false);
    result.pass = true;
  } finally {
    result.forbiddenEffects = forbiddenEffects;
    fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  }
});

test('genuine local listener refusal precedes native acquisition and keeps the real drain join', { skip: process.env.CHECK_CASE !== 'local' }, async () => {
  let handle, ended = false, closed = false, rejected = false, activations = 0, releases = 0, refusals = 0, clean = 0;
  let stdoutEnded = false, stderrEnded = false;
  const decisions = [], logFds = new Set(); let logCloses = 0;
  const open = fs.openSync, close = fs.closeSync;
  fs.openSync = function(file, ...args) { const fd = open.call(this, file, ...args); if (/prepare-bridge\.(stdout|stderr)\.log$/.test(String(file))) logFds.add(fd); return fd; };
  fs.closeSync = function(fd, ...args) { if (logFds.delete(fd)) logCloses++; return close.call(this, fd, ...args); };
  const row = { kind: 'genuine-local-refusal-pre-native', source };
  try {
    const cli = 'C:/Users/you/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js';
    const own = await createRequire(cli)('jiti')(cli, { interopDefault: true, fsCache: false, moduleCache: false }).import(path.join(source, 'pi-orchestrator-extension/src/worker-ownership.ts'));
    const launch = require(path.join(source, 'agent/extensions/headless-coordinator/launch.cjs'));
    const admitted = launch.launchRequest({ level: 2, task: 'Offline genuine local listener refusal only.', cwd: process.env.CHECK_WORKSPACE, sourceRoot: source,
      writeSet: ['allowed.txt'], evidenceRoots: [], ownerSessionFile: path.join(root, 'own-session.jsonl'),
      publicModels: ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ provider: 'openai-codex', id, api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', reasoning: true, input: ['text'], contextWindow: 1000, maxTokens: 100 })) }, {
      onClosure() { clean++; }, loadOwnership: async () => ({
        prepareOwnedWorker(command, args, options, recorder, beforeCreate) {
          // VALID production arguments. No independent adapter validation fault.
          handle = own.prepareOwnedWorker(command, args, options, recorder, release => beforeCreate(() => { releases++; release(); }));
          if (typeof handle.refuseCreation === 'function') {
            const refuse = handle.refuseCreation.bind(handle);
            handle.refuseCreation = () => { refusals++; const decision = refuse(); decisions.push(decision); return decision; };
          }
          handle.started.then(() => {}, () => { rejected = true; });
          handle.ended.then(() => { ended = true; });
          handle.worker.once('close', () => { closed = true; });
          handle.worker.stdout.once('end', () => { stdoutEnded = true; });
          handle.worker.stderr.once('end', () => { stderrEnded = true; });
          const on = handle.worker.stdout.on;
          handle.worker.stdout.on = function(event, ...args) { if (event === 'data') throw Object.assign(Error('OWN_LOCAL_LISTENER_FAILURE'), { code: 'EIO' }); return on.call(this, event, ...args); };
          return handle;
        },
        activateOwnedWorker(worker) { activations++; return own.activateOwnedWorker(worker); }
      })
    });
    await new Promise(setImmediate); await new Promise(setImmediate); await new Promise(setImmediate);
    const read = name => JSON.parse(fs.readFileSync(path.join(admitted.runDir, name), 'utf8'));
    const failure = read('launch-failed.json');
    const lifecycle = fs.existsSync(path.join(admitted.runDir, 'launch-lifecycle.json')) ? read('launch-lifecycle.json') : null;
    Object.assign(row, { admitted, refusals, decisions: [...decisions], releases, rejected, ended, closed, stdoutEnded, stderrEnded, activations, logCloses, openLogs: logFds.size, forbiddenEffects, failure, lifecycle });
    // FIRST causal assertion. An independent validation/tripwire rejection can
    // drain repair01 too; it must never masquerade as the missing local refusal.
    assert.equal(refusals, 1, 'LOCAL_FAILURE_DID_NOT_SIGNAL_GENUINE_PRECREATION_REFUSAL');
    assert.deepEqual(decisions, ['accepted']); assert.equal(releases, 0); assert.equal(forbiddenEffects, 0);
    assert.equal(rejected && ended && closed && stdoutEnded && stderrEnded, true);
    assert.equal(activations, 1); assert.equal(logCloses, 2); assert.equal(logFds.size, 0); assert.equal(clean, 0);
    assert.equal(failure.stage, 'attach-stdout'); assert.equal(failure.errorCode, 'EIO');
    assert.equal(failure.rejectionOrigin, 'UNKNOWN'); assert.equal(failure.processTree, null); assert.equal(failure.closure, 'UNKNOWN');
    assert.equal(lifecycle.handleSettled, true); assert.equal(lifecycle.endedSucceeded, true); assert.equal(lifecycle.resourcesReleased, true);
    assert.equal(lifecycle.creationReleased, false); assert.equal(lifecycle.refusalDecision, 'ACCEPTED');
    assert.equal(lifecycle.closure, 'UNKNOWN'); assert.deepEqual(lifecycle.firstFailure, failure);
    assert.equal(handle.worker.stdout.listenerCount('data'), 0); assert.equal(handle.worker.listenerCount('error'), 0);
    // Idempotence is a real no-resource API check. No external settlement.
    assert.equal(handle.refuseCreation(), 'accepted');
    row.repeatedLocalRefusalDecision = decisions[1];
    const bare = own.prepareOwnedWorker('C:/own-unused-command', [], { stdio: ['ignore', 'pipe', 'pipe'], env: {} }, { launchId: '00000000-0000-4000-8000-000000000002', attachOwnership() { throw Error('UNEXPECTED_TRACKER'); } }, () => { throw Error('UNEXPECTED_CONFIGURATION'); });
    let bareEnded = false; bare.ended.then(() => { bareEnded = true; });
    assert.equal(bare.refuseCreation(), 'accepted'); assert.equal(bare.refuseCreation(), 'accepted');
    await bare.started.then(() => assert.fail('UNEXPECTED_START'), () => {});
    await new Promise(setImmediate); assert.equal(bareEnded, false, 'REFUSAL_IS_NOT_SETTLEMENT');
    bare.worker.stdout.resume(); bare.worker.stderr.resume(); own.activateOwnedWorker(bare.worker);
    await bare.ended; assert.equal(bareEnded, true); assert.equal(forbiddenEffects, 0);
    row.noResourceIdempotenceAndActivationJoin = true; row.pass = true;
  } finally {
    fs.openSync = open; fs.closeSync = close;
    fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(row, null, 2), { flag: 'wx' });
  }
});
