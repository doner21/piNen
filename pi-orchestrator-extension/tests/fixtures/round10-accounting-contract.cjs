'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
const { createAccountant, loadProduction, physical, evidenceRoot } = require('./round10-ordinary-accounting.cjs');
async function run() {
  const actual = loadProduction(); // interface/prebuilt-path read only
  for (const key of ['spawnOwnedWorker', 'activateOwnedWorker', 'assessProcessTree']) assert.equal(typeof actual[key], 'function');
  const parent = physical(evidenceRoot() || os.tmpdir());
  const owner = fs.mkdtempSync(path.join(parent, 'accounting-contract-'));
  const events = [];
  // Retain all interface failures/UNKNOWN journals, including on assertion failure.
  for (const control of ['clean', 'observer-running', 'unknown', 'wrong-binding', 'survivor', 'wrong-generation']) {
    let attached = false, activated = false, release, waited = false;
    const ended = new Promise(resolve => { release = () => { waited = true; resolve(); }; });
    const accounting = createAccountant({ record: value => events.push(value), production: () => ({
      async spawnOwnedWorker(executable, args, options, recorder) {
        assert.ok(fs.readdirSync(owner).some(name => name.includes(recorder.launchId)), 'attempt BEFORE simulated creation');
        assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
        assert.ok(options.env.NODE_OPTIONS.includes('round10-ordinary-accounting.cjs'));
        const tree = { status: control === 'survivor' ? 'survivors' : 'clean', ownership: 'windows-job-v1', rootPid: 74001,
          launchId: control === 'wrong-binding' ? 'not-this-launch' : recorder.launchId, phaseId: recorder.file,
          unknown: control === 'unknown' ? ['invalid_native_protocol'] : [],
          nativeJob: { observerEnded: control !== 'observer-running', rootClosed: true, empty: control !== 'survivor', active: control === 'survivor' ? 1 : 0 } };
        const tracker = { current: () => tree, onChange() {} };
        recorder.attachOwnership(tracker); attached = true;
        const child = new EventEmitter(); child.pid = control === 'wrong-generation' ? 74002 : 74001;
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        child.ownership = { ...tracker, ended }; return child;
      },
      activateOwnedWorker(child) {
        assert.equal(attached, true); assert.equal(child.listenerCount('close'), 1); assert.equal(child.stdout.listenerCount('data'), 1);
        activated = true;
        queueMicrotask(() => { child.emit('close', 7, null); queueMicrotask(release); });
      },
      assessProcessTree: tree => { assert.equal(waited, true, 'root close never bypasses observer wait'); return tree; },
    }) });
    const result = await accounting.launch({ executable: process.execPath, args: ['simulated-only'], owner, options: { env: {}, stdio: 'inherit' } });
    assert.equal(activated, true); assert.equal(result.code, 7); assert.equal(result.signal, null);
    assert.equal(result.cleanup, control === 'clean' ? 'qualified' : 'unqualified', control);
    assert.equal(result.outside.wrapper, 'unqualified', 'never adopts pre-adapter wrapper');
  }
  const refusing = createAccountant({ production() { throw Error('SIMULATED_NATIVE_REFUSAL'); } });
  await assert.rejects(refusing.launch({ executable: process.execPath, args: [], owner }), /SIMULATED_NATIVE_REFUSAL/);
  await assert.rejects(refusing.launch({ executable: path.join(owner, 'missing.exe'), args: [], owner }), /ENOENT/);
  await assert.rejects(refusing.launch({ executable: process.execPath, args: [null], owner }), /ACCOUNTING_ARGUMENTS_REQUIRED/);
  const records = fs.readdirSync(owner).flatMap(name => fs.readFileSync(path.join(owner, name), 'utf8').trim().split('\n').map(JSON.parse));
  assert.equal(records.filter(value => value.kind === 'launch-attempt').length, 9);
  assert.equal(records.filter(value => value.kind === 'launch-failed' && value.cleanup === 'unqualified').length, 3);
  // Observe ordinary raw calls without swallowing Node's unhandled errors or
  // changing returned objects. This double never creates an actual process.
  const vm = require('node:vm'), mod = { exports: {} }, rawChild = new EventEmitter();
  const rawOwner = fs.mkdtempSync(path.join(owner, 'raw-contract-'));
  const mock = Object.fromEntries(['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'].map(name => [name, () => {
    const journal = fs.readdirSync(rawOwner).find(file => file.startsWith('raw-'));
    assert.ok(journal && fs.readFileSync(path.join(rawOwner, journal), 'utf8').includes('raw-attempt'), 'raw attempt BEFORE delegate');
    return rawChild;
  }]));
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'round10-ordinary-accounting.cjs'), 'utf8'), {
    module: mod, __dirname, __filename: path.join(__dirname, 'round10-ordinary-accounting.cjs'),
    process: { env: {}, execArgv: [], pid: process.pid },
    require(name) { if (name === 'node:child_process') return mock; if (name === 'node:module') return { syncBuiltinESMExports() {} }; return require(name); },
  });
  mod.exports.observeRawCalls(rawOwner);
  assert.equal(mock.spawn('synthetic-only', []), rawChild);
  const unhandled = Error('EXPECTED_UNHANDLED_RAW_ERROR');
  assert.throws(() => rawChild.emit('error', unhandled), error => error === unhandled, 'journal monitor must not consume original error');
  assert.ok(fs.readFileSync(path.join(rawOwner, fs.readdirSync(rawOwner)[0]), 'utf8').includes('raw-error'));
  console.log('PASS accounting interface: attempt-before-validation/creation; root-close cannot skip observer; bad binding/generation/UNKNOWN/survivor/refusal retained; raw observation preserves unhandled errors. SIMULATED ONLY ' + owner);
}
function actualRoot() {
  const cp = require('node:child_process');
  const fixture = path.join(__dirname, 'round10-native-job-child.cjs');
  const member = cp.spawn(process.execPath, [fixture, '--member'], { env: process.env, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  member.unref();
  const forked = cp.fork(fixture, ['--member'], { env: process.env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  forked.disconnect(); forked.unref();
  // Real failed raw APIs, not ownership doubles. Each is journaled before call.
  const missing = path.join(__dirname, 'ordinary-intentionally-missing.exe');
  cp.spawn(missing, []).on('error', () => {});
  cp.execFile(missing, [], () => {});
  assert.ok(cp.spawnSync(missing, []).error);
  assert.throws(() => cp.spawn(process.execPath, [], { cwd: 42 }), /cwd/);
  process.exitCode = Number(process.argv[3]); // natural root return, members still cooperative
  // Existing worker protocol gates root return on actual member readiness.
  // This avoids mistaking a short-lived console helper for a ready fixture.
  require(fixture).fixtureMain({ ownership: true });
}
async function runActual() {
  const net = require('node:net'), { randomUUID } = require('node:crypto');
  const journalRoot = physical(evidenceRoot());
  const owner = fs.mkdtempSync(path.join(journalRoot, 'actual-'));
  const runtime = physical(path.resolve(__dirname, '../../tools/round9-runtime.cjs'));
  const preload = physical(path.join(__dirname, 'round10-ordinary-accounting.cjs'));
  const outcomes = [];
  for (const code of [0, 7]) {
    const pipe = `\\\\.\\pipe\\ordinary-accounting-${randomUUID()}`;
    const server = net.createServer(), peers = new Set();
    let released = false, sawRootClosedWithMembers = false, members = 0, rootSocket;
    const finish = socket => { if (!socket.writableEnded) socket.end('finish\n'); };
    const releaseReadyRoot = () => { if (rootSocket && members === 2) finish(rootSocket); };
    server.on('connection', socket => {
      peers.add(socket); let text = '';
      socket.on('error', () => {}); socket.on('close', () => peers.delete(socket));
      socket.on('data', bytes => {
        text += bytes.toString(); let n;
        while ((n = text.indexOf('\n')) >= 0) {
          const message = JSON.parse(text.slice(0, n)); text = text.slice(n + 1);
          if (message.role === 'member') members++;
          else if (message.role === 'worker') rootSocket = socket;
          else assert.equal(message.role, 'connected');
          releaseReadyRoot();
          if (released) finish(socket);
        }
      });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve); });
    const accountant = createAccountant({ journalRoot, record(event) {
      if (event.tree?.nativeJob?.rootClosed && event.tree.nativeJob.active > 0) {
        sawRootClosedWithMembers = true; released = true;
        for (const socket of peers) finish(socket);
      }
    } });
    let result;
    try {
      result = await accountant.launch({ executable: process.execPath,
        args: ['--require', runtime, '--require', preload, __filename, '--actual-root', String(code)], owner,
        options: { cwd: path.resolve(__dirname, '../..'), env: { ...process.env, ROUND10_NATIVE_PIPE: pipe }, stdio: 'inherit' } });
    } finally {
      // Also cooperative on failure; never leave protocol peers waiting for UI.
      released = true; for (const socket of peers) finish(socket);
      await new Promise(resolve => server.close(resolve));
    }
    assert.equal(result.code, code); assert.equal(result.signal, null); assert.equal(result.cleanup, 'qualified');
    assert.equal(sawRootClosedWithMembers, true, 'real raw descendants outlive successful AND failing roots');
    assert.equal(members, 2, 'spawn/fork fixture peers both naturally ended');
    const rawFiles = fs.readdirSync(journalRoot).filter(name => name.startsWith(`raw-${result.pid}-`));
    assert.equal(rawFiles.length, 1);
    const raw = fs.readFileSync(path.join(journalRoot, rawFiles[0]), 'utf8').trim().split('\n').map(JSON.parse);
    for (const api of ['spawn', 'fork', 'execFile', 'spawnSync']) assert.ok(raw.some(record => record.kind === 'raw-attempt' && record.api === api));
    for (const record of raw.filter(value => ['raw-error', 'raw-threw', 'raw-return'].includes(value.kind))) {
      assert.ok(raw.findIndex(value => value.kind === 'raw-attempt' && value.attemptId === record.attemptId) < raw.indexOf(record));
      assert.equal(record.cleanup, 'unqualified', 'raw observations never become authority');
    }
    assert.ok(raw.some(record => record.kind === 'raw-error'));
    assert.ok(raw.some(record => record.kind === 'raw-threw'));
    outcomes.push({ code, pid: result.pid, cleanup: result.cleanup, sawRootClosedWithMembers, members, rawFiles });
  }
  // Validation failure is retained even when no executable/observer was born.
  await assert.rejects(createAccountant({ journalRoot }).launch({ executable: path.join(owner, 'missing.exe'), args: [], owner }), /ENOENT/);
  fs.writeFileSync(path.join(owner, 'focused-result.json'), JSON.stringify({ outcomes, coverage: 'actual ordinary cooperative accounting only; NOT npm/all98/native requalification' }, null, 2), { flag: 'wx' });
  console.log('PASS actual ordinary accounting success/failing roots, retained failed raw attempts and original job generations; cooperative descendants naturally ended ' + owner);
}
module.exports = { run, runActual };
if (require.main === module) {
  if (process.argv[2] === '--actual-root') actualRoot();
  else (process.argv[2] === '--actual' ? runActual() : run()).catch(error => { console.error(error?.stack || error); process.exitCode = 1; });
}
