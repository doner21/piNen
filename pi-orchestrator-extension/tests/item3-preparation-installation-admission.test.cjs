'use strict';
// One dependency-free, process-free causal check. Only synthetic public data is
// written, exclusively below the standard adapter's new external TEMP.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const crypto = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const { pathToFileURL } = require('node:url');
const ROOT = path.resolve(__dirname, '../..');
const CHILD = path.join(ROOT, 'pi-orchestrator-extension/src/child-launch.ts');
const WORKER = path.join(ROOT, 'pi-orchestrator-extension/src/worker-launch.ts');
const deny = () => { throw Error('CAPABILITY_DENIED'); };
const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const childSource = read(CHILD), workerSource = read(WORKER);
const helperSource = read(path.join(ROOT, 'pi-orchestrator-extension/src/preparation-installation-admission.cjs'));
const validatorSource = read(path.join(ROOT, 'agent/shared-login/runtime-binding.cjs'));
const selectorSource = read(path.join(ROOT, 'agent/shared-login/selector.cjs'));
const blob = text => crypto.createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0').update(text).digest('hex');

// Reverse ONLY the authorized delta, then pin both COMPLETE original files to
// Git blob identities from exact installed e94d647adb73c70dfcfce623e4a6bfaca2b612ae.
// This checks all untouched post-await/final-release and role/candidate code,
// and executes the original production sequence, not a parallel baseline model.
const helperImport = 'const { bindPreparationInstallations } = sharedRequire("./preparation-installation-admission.cjs");\n';
const addedStart = childSource.indexOf('  return resolveBoundPiChildCommand(');
const addedEnd = childSource.indexOf('  if (!existsSync(cliPath)) {', addedStart);
assert(addedStart > 0 && addedEnd > addedStart);
const baselineChild = (childSource.slice(0, addedStart) + childSource.slice(addedEnd))
  .replace(helperImport, '')
  .replace('  const env = options.env ?? process.env;\n', '  const env = options.env ?? process.env;\n  const platform = options.platform ?? process.platform;\n');
const currentInitial = '  const runtime = resolveRuntime({ cli: process.env.PI_CLI_PATH ?? process.env.PI_CLI, sourceRoot: process.env.PI_RUNTIME_SOURCE_ROOT, reason: process.env.PI_RUNTIME_FREEZE_REASON });\n  const command = resolvePiChildPreparationCommand(runtime.cli, "public live Pi runtime", { observedRuntime: runtime });';
const originalInitial = '  const command = resolvePiCommand();\n  admitSharedPreparationRuntime(command);';
assert(workerSource.includes(currentInitial));
const baselineWorker = workerSource
  .replace('revalidatePiChildCommand, resolvePiChildPreparationCommand } from "./child-launch.ts";', 'revalidatePiChildCommand, admitSharedPreparationRuntime } from "./child-launch.ts";')
  .replace(currentInitial, originalInitial);
assert.equal(blob(baselineChild), 'ab3bd8500575b5bc1bf81c358da01b2b9cba3bd9');
assert.equal(blob(baselineWorker), 'c4d9f0465b572837343d1fb5b07fc1fccad9b532');
assert.equal(blob(validatorSource), '47b5dda6c1df74c768319d4df7f56a25de2b6a9a');
assert.equal(blob(selectorSource), '77915b655a8b651f41259e1dd1131fbc934e7ea9');
assert.equal(blob(read(path.join(ROOT, 'pi-orchestrator-extension/src/ordinary-registration.ts'))),
  'dc335d2e97fcea716dda9321c1ebcb53be1f616a', 'candidate/evidence snapshots and read-only role protection unchanged');

function physicalScratch(p) {
  assert(path.isAbsolute(p)); assert.equal(path.resolve(p), p);
  for (let a = p;; a = path.dirname(a)) {
    assert.equal(fs.lstatSync(a).isSymbolicLink(), false);
    if (a === path.dirname(a)) break;
  }
  assert.equal(fs.realpathSync.native(p), p);
  return p;
}
const temp = physicalScratch(process.env.TEMP);
const within = (a, b) => { const r = path.relative(a, b); return !r || !r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r); };
assert(!within(ROOT, temp) && !within(temp, ROOT), 'scratch must be external');
const scratch = path.join(temp, 'item3-public-fixtures');
fs.mkdirSync(scratch); physicalScratch(scratch); // Exclusive, no reuse.
const control = path.join(scratch, 'public-control'); fs.mkdirSync(control);
const publicFiles = new Set(), pinned = new Set();
function put(file, bytes, isPin = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { flag: 'wx' });
  publicFiles.add(file); if (isPin) pinned.add(file);
}
const supportNames = ['client.mjs', 'protocol.mjs', 'private-state.mjs', 'selector.cjs', 'presentation.cjs'];
for (const name of supportNames) put(path.join(control, name), '// inert public support: ' + name + '\n', true);
const pins = {
  'dist/cli.js': '// inert public CLI\n',
  'dist/index.js': '// inert public SDK; never imported\n',
  'node_modules/@earendil-works/pi-ai/dist/index.js': '// inert public AI; never imported\n',
};
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
const policy = { targets: { 'dist/cli.js': digest(pins['dist/cli.js']) },
  diagnosticTargets: { 'dist/index.js': digest(pins['dist/index.js']) },
  unchangedTargets: { 'node_modules/@earendil-works/pi-ai/dist/index.js': digest(pins['node_modules/@earendil-works/pi-ai/dist/index.js']) } };
function installation(name) {
  const root = path.join(scratch, name);
  put(path.join(root, 'package.json'), JSON.stringify({ version: '0.87.1', exports: { '.': { import: './dist/index.js' } } }));
  put(path.join(root, 'node_modules/@earendil-works/pi-ai/package.json'), '{"version":"0.87.1"}');
  for (const [rel, bytes] of Object.entries(pins)) put(path.join(root, rel), bytes, true);
  for (const dir of ['dist/shared-login', 'node_modules/@earendil-works/pi-ai/dist/shared-login']) {
    for (const name of supportNames) put(path.join(root, dir, name), '// inert public support: ' + name + '\n', true);
  }
  return { root, cli: path.join(root, 'dist/cli.js'), sdk: path.join(root, 'dist/index.js'), manifest: path.join(root, 'package.json') };
}
const a = installation('installation-a'), b = installation('installation-b');
const selected = path.join(scratch, 'synthetic-published-identity');
let counts, state;
function reset(overrides = {}) {
  counts = { pinnedReads: 0, pinnedBytes: 0, hashInputBytes: 0, byFile: {}, observations: 0, selections: 0, manifests: 0, settings: 0 };
  state = { cli: a.cli, manifest: a.manifest, publication: selected, ...overrides };
}
reset();
const fakeProcess = { env: { PI_CLI_PATH: a.cli, PI_SHARED_LOGIN_DIR: selected }, execPath: process.execPath, platform: process.platform, kill: deny, exit: deny };
const filesystem = {
  readFileSync(file, encoding) {
    assert(publicFiles.has(file), 'no nonfixture reads: ' + file);
    const bytes = fs.readFileSync(file);
    if (pinned.has(file)) {
      counts.pinnedReads++; counts.pinnedBytes += bytes.length;
      counts.byFile[file] = (counts.byFile[file] ?? 0) + 1;
    }
    return encoding ? bytes.toString(encoding) : bytes;
  },
  lstatSync(file) {
    assert(within(scratch, file) || within(file, scratch), 'no unrelated metadata');
    return fs.lstatSync(file);
  },
  realpathSync: { native(file) {
    assert(within(scratch, file));
    return state.noncanonical === file ? file + '-alias' : fs.realpathSync.native(file);
  } },
};
const measuredCrypto = { createHash(algorithm) {
  const hash = crypto.createHash(algorithm), update = hash.update;
  hash.update = function (bytes, ...args) { counts.hashInputBytes += Buffer.byteLength(bytes); return update.call(this, bytes, ...args); };
  return hash;
} };
function cjs(source, localRequire, dirname = control) {
  const module = { exports: {} };
  vm.runInNewContext(source, { require: localRequire, module, exports: module.exports, __dirname: dirname,
    process: fakeProcess, Buffer, setTimeout: deny, setInterval: deny, console }, { filename: 'public-production-seam.cjs' });
  return module.exports;
}
const selector = cjs(selectorSource, id => {
  if (id === 'node:fs') return filesystem;
  if (id === 'node:path') return path;
  if (id === 'node:child_process') return { spawnSync: deny };
  return deny();
});
const selection = (env = fakeProcess.env) => {
  counts.selections++;
  if (state.selectionFailure || env.PI_SHARED_LOGIN_DISABLED !== undefined
      || env.PI_SHARED_LOGIN_DIR !== undefined && env.PI_SHARED_LOGIN_DIR !== state.publication) throw Error('SHARED_LOGIN_CONFLICT');
  return state.selectionChange && counts.selections === 2 ? path.join(scratch, 'changed-during-admission') : state.publication;
};
const validator = cjs(validatorSource, id => {
  if (id === 'node:fs') return filesystem;
  if (id === 'node:path') return path;
  if (id === 'node:crypto') return measuredCrypto;
  if (id === './selector.cjs') return { physical: selector.physical, selection };
  if (id === './patches/runtime-policy.json') return policy;
  return deny();
});
const helper = cjs(helperSource, id => {
  if (id === '../../agent/shared-login/runtime-binding.cjs') return validator;
  if (id === '../../agent/shared-login/selector.cjs') return { selection };
  return deny();
});
const resolveRuntime = () => { counts.observations++; return { cli: state.cli, source: 'synthetic-public', observedAt: 'fresh-observation', identity: state.identity ?? 'original' }; };
function loadChild(source) {
  const code = stripTypeScriptTypes(source, { mode: 'strip' })
    .replace(/^import .*;\n/gm, '').replace(/\bexport /g, '')
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(CHILD).href));
  const context = {
    path, os: { homedir: deny }, process: fakeProcess, spawn: deny, setTimeout: deny,
    existsSync(file) { assert(within(scratch, file) || file === process.execPath); return fs.existsSync(file); },
    createRequire(base) {
      assert.equal(base, pathToFileURL(CHILD).href);
      return id => {
        if (id === '../../agent/shared-login/runtime-binding.cjs') return validator;
        if (id === '../../agent/shared-login/selector.cjs') return { selection };
        if (id === '../../agent/extensions/lib/runtime-freshness.cjs') return { resolveRuntime };
        if (id === './preparation-installation-admission.cjs') return helper;
        return deny();
      };
    },
    findPackageJSON(specifier, base) {
      assert.equal(specifier, '@earendil-works/pi-coding-agent');
      assert.equal(base, pathToFileURL(CHILD).href); counts.manifests++;
      return state.manifest;
    },
  };
  vm.createContext(context);
  vm.runInContext(code, context, { filename: CHILD });
  return context;
}
const original = loadChild(baselineChild), current = loadChild(childSource);
function declaration(source, name) {
  const start = source.indexOf('export function ' + name + '(');
  const asyncStart = source.indexOf('export async function ' + name + '(');
  const at = start < 0 ? asyncStart : start;
  assert(at >= 0, name);
  const end = source.indexOf('\n}\n', at); assert(end > at);
  return source.slice(at, end + 2).replace(/^export /, '');
}
function worker(source, child) {
  // Execute the complete production preparation function, but stop at the FIRST
  // settings boundary. Provider/resource/session/credential code cannot run.
  const context = { ...child, process: fakeProcess, resolveRuntime,
    workerPreparationInputs() { return { agentDir: 'synthetic-only' }; }, getAgentDir: deny,
    SettingsManager: { create() { counts.settings++; throw Error('SETTINGS_BOUNDARY'); } } };
  vm.createContext(context);
  vm.runInContext(stripTypeScriptTypes(declaration(source, 'resolvePiCommand') + '\n'
    + declaration(source, 'resolveCompleteWorkerLaunchPrompt'), { mode: 'strip' }), context);
  return context;
}
const oldWorker = worker(baselineWorker, original), newWorker = worker(workerSource, current);
const data = value => JSON.parse(JSON.stringify(value));
async function preparation(which, overrides = {}) {
  reset(overrides);
  await assert.rejects(which.resolveCompleteWorkerLaunchPrompt({ cwd: scratch, profile: {} }), /SETTINGS_BOUNDARY/);
  assert.equal(counts.settings, 1); assert.equal(counts.observations, 1); assert.equal(counts.manifests, 1);
  assert.equal(counts.selections, 2);
  return data(counts);
}
function command(which, baseline = false) {
  const result = baseline ? which.resolvePiChildCommand(state.cli) : which.resolvePiChildPreparationCommand(state.cli);
  if (baseline) which.admitSharedPreparationRuntime(result);
  return data(result);
}
async function main() {
  const baseline = await preparation(oldWorker), composed = await preparation(newWorker);
  assert.equal(baseline.pinnedReads, 46); assert.equal(composed.pinnedReads, 23);
  assert.equal(baseline.pinnedBytes, 2 * composed.pinnedBytes);
  assert.equal(baseline.hashInputBytes, 2 * composed.hashInputBytes);
  assert.equal(composed.pinnedBytes, composed.hashInputBytes);
  reset(); const before = command(original, true);
  reset(); const after = command(current);
  assert.deepEqual(after, before, 'ordinary command data and host binding equivalent');
  assert.equal(fakeProcess.env.PI_SHARED_LOGIN_DIR, selected);
  assert.deepEqual(Object.keys(after).sort(), ['argsPrefix', 'command', 'env', 'launchRuntime', 'runtimeFreshness']);

  const distinctBaseline = await preparation(oldWorker, { manifest: b.manifest });
  const distinct = await preparation(newWorker, { manifest: b.manifest });
  assert.equal(distinct.pinnedReads, 46);
  assert.equal(distinct.hashInputBytes, distinctBaseline.hashInputBytes);
  for (const install of [a, b]) for (const file of pinned) {
    if (within(install.root, file)) assert.equal(distinct.byFile[file], 1, 'both installations fully read');
  }
  async function refuses(overrides, pattern = /SHARED_LOGIN_RUNTIME_UNSUPPORTED/) {
    for (const implementation of [oldWorker, newWorker]) {
      reset(overrides);
      await assert.rejects(implementation.resolveCompleteWorkerLaunchPrompt({ cwd: scratch, profile: {} }), pattern);
      assert.equal(counts.settings, 0, 'refuse before settings, without fallback');
    }
  }
  delete fakeProcess.env.PI_SHARED_LOGIN_DIR;
  await refuses({ publication: undefined }, /SHARED_LOGIN_SELECTION_REQUIRED/);
  fakeProcess.env.PI_SHARED_LOGIN_DIR = selected;
  await refuses({ selectionFailure: true }, /SHARED_LOGIN_CONFLICT/);
  await refuses({ selectionChange: true }, /SHARED_LOGIN_CONFLICT/);
  await refuses({ publication: path.join(scratch, 'conflicting-identity') }, /SHARED_LOGIN_CONFLICT/);
  await refuses({ manifest: undefined });
  await refuses({ cli: path.join(a.root, 'dist/missing-cli.js') });
  const unsupported = path.join(a.root, 'dist/not-cli.js'); put(unsupported, '// not a supported entry\n');
  await refuses({ cli: unsupported });
  await refuses({ noncanonical: a.cli });
  await refuses({ noncanonical: b.sdk, manifest: b.manifest });
  await refuses({ manifest: path.join(scratch, 'absent-sdk/package.json') });
  const packageBytes = fs.readFileSync(b.manifest);
  fs.writeFileSync(b.manifest, '{"version":"unsupported"}');
  await refuses({ manifest: b.manifest }); fs.writeFileSync(b.manifest, packageBytes);
  fakeProcess.env.PI_NODE_PATH = path.join(scratch, 'missing-node.exe');
  await refuses({}); delete fakeProcess.env.PI_NODE_PATH;
  const saved = fs.readFileSync(b.sdk);
  fs.writeFileSync(b.sdk, '// changed synthetic SDK\n');
  await refuses({ manifest: b.manifest });
  fs.writeFileSync(b.sdk, saved);
  // Synthetic-only hardlink and directory junction; never link live source.
  const alias = path.join(scratch, 'linked-installation');
  fs.symlinkSync(a.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await refuses({ cli: path.join(alias, 'dist/cli.js') });
  await refuses({ manifest: path.join(alias, 'package.json') });
  const hardlink = path.join(scratch, 'synthetic-cli-hardlink'); fs.linkSync(a.cli, hardlink);
  await refuses({}); fs.unlinkSync(hardlink);
  // A valid first call carries no authority into the next synchronous call.
  reset(); command(current);
  const cliBytes = fs.readFileSync(a.cli); fs.writeFileSync(a.cli, '// changed AFTER admission\n');
  await refuses({}); fs.writeFileSync(a.cli, cliBytes);
  reset(); command(current);
  // Ordinary resolution still validates on EACH call and post-await/final
  // revalidation is production code, not the combined preparation shortcut.
  reset(); const bound = current.resolvePiChildCommand(a.cli);
  assert.equal(counts.pinnedReads, 23);
  current.revalidatePiChildCommand(bound, newWorker.resolvePiCommand);
  assert.equal(counts.pinnedReads, 46);
  current.revalidatePiChildCommand(bound);
  assert.equal(counts.pinnedReads, 69);
  fs.writeFileSync(a.cli, '// changed before release\n');
  assert.throws(() => current.revalidatePiChildCommand(bound, newWorker.resolvePiCommand), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  fs.writeFileSync(a.cli, cliBytes);
  reset({ identity: 'changed-observation' });
  assert.throws(() => current.revalidatePiChildCommand(bound), /RUNTIME_SELECTION_CHANGED/);
  reset(); const fresh = current.resolvePiChildCommand(a.cli);
  state.publication = path.join(scratch, 'changed-publication');
  assert.throws(() => current.revalidatePiChildCommand(fresh), /SHARED_LOGIN_CONFLICT/);

  console.log(JSON.stringify({ baselineCommit: 'e94d647adb73c70dfcfce623e4a6bfaca2b612ae',
    sameInstallation: { baseline: { reads: baseline.pinnedReads, bytes: baseline.pinnedBytes, hashInputBytes: baseline.hashInputBytes },
      current: { reads: composed.pinnedReads, bytes: composed.pinnedBytes, hashInputBytes: composed.hashInputBytes } },
    distinctInstallations: { reads: distinct.pinnedReads, bytes: distinct.pinnedBytes, hashInputBytes: distinct.hashInputBytes },
    testStartedChildren: 0 }));
  console.log('PASS actual worker/child/composition + unchanged public validator; pinned complete baseline files; refusals and fresh revalidation; no SDK import, provider, credential, native or subprocess execution. Not a reviewer-start timing proof.');
}
main().catch(() => { console.error('ITEM3_CAUSAL_ASSERTION_FAILED'); process.exitCode = 1; });
