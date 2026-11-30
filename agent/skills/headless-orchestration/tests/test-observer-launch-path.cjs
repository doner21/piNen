'use strict';
// Finite production mapping/capture only. No native/source bytes, sockets,
// processes, SDK, hello, admission or configuration release are permitted.
// Run: node --experimental-vm-modules test-observer-launch-path.cjs [source-root]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { AsyncResource } = require('node:async_hooks');
const { pathToFileURL } = require('node:url');
const root = path.resolve(process.argv[2] || path.join(__dirname, '../../../..'));
let source = fs.readFileSync(path.join(root, 'pi-orchestrator-extension/src/worker-ownership.ts'), 'utf8');
// Deliberately synthetic selected-identity DATA. Not a native hash validation.
const hash = '0123456789abcdef'.repeat(4);
const basename = `windows-job-observer-${hash}.exe`;
const win = path.win32;
const suffix = win.join('native', '.build', basename);
const deepRoot = 'C:\\' + 'r'.repeat(262 - 3 - 1 - suffix.length);
assert.equal(win.join(deepRoot, suffix).length, 262);

async function capture(platform, moduleFile, fixture = false, inherited = false) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const nativeRoot = paths.resolve(paths.dirname(moduleFile), '../native');
  const selected = paths.join(nativeRoot, '.build', `windows-job-observer-${hash}${fixture ? '-acquisition-test' : ''}.exe`);
  const expected = selected; // Owner751: exact pre-926 invocation, not a long-path workaround.
  const cwd = platform === 'win32' ? 'C:\\owned\\unchanged-cwd' : '/owned/unchanged-cwd';
  const environment = { PATH: 'unchanged-path', HOME: 'unchanged-home', SAMPLE: 'keep', OMIT: undefined };
  const command = platform === 'win32' ? 'C:\\model\\node.exe' : '/model/node';
  const args = ['model-command-is-not-observer-argv', '--model', 'separate-model'];
  const options = { cwd, env: inherited ? undefined : environment, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true };
  const original = { ...environment };
  const refusal = new Error('CAPTURE_REFUSED_BEFORE_PROCESS_CREATION');
  const opaqueSelectionInput = Symbol('NO_NATIVE_SOURCE_BYTES');
  let launch, reads = 0, hashSelections = 0, beforeCreate = 0, trackerCreates = 0, attached = 0, acquiring = 0, serverCloses = 0;
  const context = vm.createContext({
    process: { platform, env: environment, cwd: () => cwd },
    queueMicrotask, Buffer,
  });
  const captureSpawn = (executable, argv, spawnOptions) => {
    assert.equal(launch, undefined, 'one spawn boundary only');
    launch = { executable, argv, options: spawnOptions };
    throw refusal; // Never returns a child or ownership authority.
  };
  const synthetic = values => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context });
  const modules = {
    'node:child_process': synthetic({ spawn: captureSpawn }),
    'node:events': synthetic({ EventEmitter }),
    'node:async_hooks': synthetic({ AsyncResource }),
    'node:stream': synthetic({ PassThrough }),
    'node:path': synthetic({ default: paths }),
    'node:url': synthetic({ fileURLToPath: () => moduleFile }),
    'node:fs': synthetic({ readFileSync(file) {
      assert.equal(file, paths.join(nativeRoot, 'windows-job-observer.cs'));
      reads++; return opaqueSelectionInput; // No filesystem access, not source bytes.
    } }),
    'node:crypto': synthetic({ randomUUID: () => 'capture-token-not-authentication', createHash(algorithm) {
      assert.equal(algorithm, 'sha256');
      return { update(value) { assert.equal(value, opaqueSelectionInput); return this; }, digest(encoding) {
        assert.equal(encoding, 'hex'); hashSelections++; return hash;
      } };
    } }),
    'node:net': synthetic({ createServer() {
      // Only the pre-spawn transport shell. Never binds an OS pipe or emits a
      // connection/hello; no protocol or admission success is fabricated.
      const server = new EventEmitter(); server.listening = false;
      server.listen = (_name, ready) => { server.listening = true; queueMicrotask(ready); };
      server.close = () => { server.listening = false; serverCloses++; };
      return server;
    } }),
    './process-generation': synthetic({ NativeJobTracker: class {
      constructor() { trackerCreates++; throw Error('OWNERSHIP_MUST_NOT_BE_INITIALIZED'); }
    } }),
  };
  const leafFile = path.join(root, 'pi-orchestrator-extension/src/observer-launch-inputs.cjs');
  // The exact beforeimage has no leaf. Candidate loads the actual production
  // CJS body with only built-ins substituted at the capture boundary.
  if (fs.existsSync(leafFile)) {
    const module = { exports: {} };
    const leafContext = vm.createContext({ module, exports: module.exports, process: { platform }, require(name) {
      if (name === 'node:path') return paths;
      if (name === 'node:child_process') return { spawn: captureSpawn };
      throw Error('UNEXPECTED_LEAF_IMPORT: ' + name);
    } });
    new vm.Script(fs.readFileSync(leafFile, 'utf8'), { filename: leafFile }).runInContext(leafContext);
    modules['./observer-launch-inputs.cjs'] = synthetic(module.exports);
  }
  const product = new vm.SourceTextModule(stripTypeScriptTypes(source), {
    context, identifier: pathToFileURL(path.join(root, 'pi-orchestrator-extension/src/worker-ownership.ts')).href,
    initializeImportMeta(meta) { meta.url = 'file:///capture-only/worker-ownership.ts'; },
  });
  await product.link(name => {
    assert.ok(modules[name], 'unexpected product import: ' + name); return modules[name];
  });
  await product.evaluate();
  const recorder = { launchId: 'capture-attempt', attachOwnership() { attached++; }, observerAcquiring() { acquiring++; } };
  const handle = product.namespace.prepareOwnedWorker(command, args, options, recorder, () => { beforeCreate++; }, fixture);
  assert.ok(handle.worker && handle.started && handle.ended, 'real production handle returned');
  handle.worker.stdout.resume(); handle.worker.stderr.resume();
  product.namespace.activateOwnedWorker(handle.worker);
  await assert.rejects(handle.started, error => error === refusal);
  await handle.ended; // Real refusal/stream closure, not a synthetic native close.
  assert.ok(launch, 'actual caller must reach spawn capture');
  assert.equal(reads, 1); assert.equal(hashSelections, 1);
  assert.equal(beforeCreate, 0); assert.equal(trackerCreates, 0); assert.equal(attached, 0); assert.equal(acquiring, 0);
  assert.equal(serverCloses, 1);
  assert.equal(launch.options.cwd, cwd);
  assert.equal(launch.options.windowsHide, true);
  assert.deepEqual(Array.from(launch.options.stdio), ['pipe', 'pipe', 'pipe']);
  assert.deepEqual({ ...launch.options.env }, { PATH: environment.PATH, HOME: environment.HOME, SAMPLE: 'keep' });
  assert.deepEqual(environment, original);
  assert.deepEqual(Array.from(launch.argv), ['pi-worker-job-capture-attempt', 'capture-token-not-authentication']);
  assert.ok(!launch.argv.includes(command) && !launch.argv.some(value => args.includes(value)));
  assert.equal(paths.basename(launch.executable), paths.basename(selected), 'same default/fixture asset basename');
  assert.equal(launch.executable, expected, `actual production observer launch representation (${platform}, selected length ${selected.length})`);
  return { platform, fixture, inherited, selectedLength: selected.length, captureRefused: true, ended: true,
    invocation: { executable: launch.executable, argv: Array.from(launch.argv), cwd: launch.options.cwd, env: { ...launch.options.env },
      stdio: Array.from(launch.options.stdio), windowsHide: launch.options.windowsHide } }; 
}
async function main() {
  assert.equal(typeof vm.SourceTextModule, 'function', 'use --experimental-vm-modules');
  const results = [];
  // Actual short live-install module LOCATION as data; never open native IO.
  const liveModuleFile = 'C:\\Users\\you\\.pi\\pi-orchestrator-extension\\src\\worker-ownership.ts';
  results.push(await capture('win32', liveModuleFile));
  results.push(await capture('win32', 'C:\\owned\\src\\worker-ownership.ts'));
  results.push(await capture('win32', win.join(deepRoot, 'src', 'worker-ownership.ts')));
  results.push(await capture('win32', '\\\\?\\C:\\owned\\src\\worker-ownership.ts'));
  results.push(await capture('win32', 'C:\\owned\\src\\worker-ownership.ts', true, true));
  if (process.argv[3]) {
    source = fs.readFileSync(process.argv[3], 'utf8'); // Read-only Git 1effc474 ordinary source image.
    const previous = [];
    previous.push(await capture('win32', liveModuleFile));
    previous.push(await capture('win32', 'C:\\owned\\src\\worker-ownership.ts'));
    previous.push(await capture('win32', win.join(deepRoot, 'src', 'worker-ownership.ts')));
    previous.push(await capture('win32', '\\\\?\\C:\\owned\\src\\worker-ownership.ts'));
    previous.push(await capture('win32', 'C:\\owned\\src\\worker-ownership.ts', true, true));
    assert.deepEqual(results, previous, 'EXACT_PRE_926_PRODUCTION_INVOCATION');
  }
  // prepareOwnedWorker intentionally rejects non-Windows ownership. Exercise
  // the production-used leaf alone for its non-Windows representation contract.
  const leafFile = path.join(root, 'pi-orchestrator-extension/src/observer-launch-inputs.cjs');
  const module = { exports: {} }; let posix;
  const context = vm.createContext({ module, exports: module.exports, process: { platform: 'linux' }, require(name) {
    if (name === 'node:path') return path.posix;
    if (name === 'node:child_process') return { spawn(...values) { posix = values; throw Error('POSIX_CAPTURE_REFUSED'); } };
    throw Error('UNEXPECTED_IMPORT');
  } });
  new vm.Script(fs.readFileSync(leafFile, 'utf8')).runInContext(context);
  const env = { SAMPLE: 'unchanged' };
  assert.throws(() => module.exports.spawnObserver('/owned/native', hash, false, 'pipe', 'token', { cwd: '/owned/cwd', env }), /POSIX_CAPTURE_REFUSED/);
  assert.equal(posix[0], '/owned/native/.build/' + basename);
  assert.equal(posix[2].cwd, '/owned/cwd'); assert.equal(posix[2].env, env);
  console.log(JSON.stringify({ pass: true, productionCallerCaptures: results, nonWindowsLeafCapture: true, actualProcesses: 0, actualSockets: 0, nativeReads: 0, configurationReleases: 0 }));
}
void main();
