#!/usr/bin/env node
'use strict';
// Focused, nonrecursive causal checks. Every subprocess boundary is a double.
// This is NOT a substitute for actual npm/pretest/full-suite qualification.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRunner } = require('./run-isolated.cjs');
const { selectedEntries, verifyCoverage, verifyCompiler } = require('./fixtures/round10-npm-contract.cjs');
const { ManualClock, ProcessModel } = require('./fixtures/round10-ordinary-safety.cjs');
const ROOT = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json')));
const entries = selectedEntries(manifest);
function memoryFilesystem({ dropPrivateSettings = false, linkedTemporary = false } = {}) {
  const base = path.resolve(path.parse(ROOT).root, 'round10-synthetic-only');
  const ambient = path.join(base, 'ambient'), files = new Map(), removed = [], directories = new Set();
  const settings = Buffer.from('{"retry":{"enabled":true,"provider":{"maxRetries":2}}}\n');
  const auth = Buffer.from('{"sentinel":"synthetic-auth-must-remain-byte-identical"}\n');
  files.set(path.join(ambient, 'settings.json'), settings);
  files.set(path.join(ambient, 'auth.json'), auth);
  let sequence = 0, writes = 0;
  const stat = file => ({ nlink: 1, isSymbolicLink: () => linkedTemporary && file === base,
    isFile: () => path.extname(file) === '.cjs', isDirectory: () => path.extname(file) !== '.cjs' });
  const realpathSync = file => path.resolve(file); realpathSync.native = realpathSync;
  return { base, ambient, files, removed, directories, settings, auth, get writes() { return writes; }, api: {
    lstatSync: stat, statSync: stat, realpathSync,
    mkdtempSync(prefix) { writes++; return prefix + (++sequence); }, mkdirSync(directory) { writes++; directories.add(directory); },
    writeFileSync(file, bytes) { writes++; if (!dropPrivateSettings || path.basename(file) !== 'settings.json') files.set(file, Buffer.from(bytes)); },
    rmSync(root) { removed.push(root); for (const file of files.keys()) if (file.startsWith(root + path.sep)) files.delete(file); },
  } };
}
async function isolationCase({ cleanup = 'qualified', dropPrivateSettings = false, code = 0, linkedTemporary = false, accountant = true, inheritedPrivatePaths = true } = {}) {
  const memory = memoryFilesystem({ dropPrivateSettings, linkedTemporary }), records = [], launches = [];
  const parentEnv = Object.freeze({ PI_CODING_AGENT_DIR: memory.ambient, npm_config_ignore_scripts: 'true',
    ...(inheritedPrivatePaths ? { HOME: memory.ambient, USERPROFILE: memory.ambient, APPDATA: memory.ambient, LOCALAPPDATA: memory.ambient,
      PSModuleAnalysisCachePath: path.join(memory.ambient, 'ModuleAnalysisCache') } : {}),
    SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', PATH: 'synthetic-real-system-path' });
  const runner = createRunner({ filesystem: memory.api, temporary: () => memory.base, environment: parentEnv,
    spawn() { throw Error('UNEXPECTED_ACTUAL_SPAWN'); }, record: record => records.push(record),
    accountant: accountant ? { async launch(request) {
      launches.push(request);
      assert.equal(request.evidenceOwner, memory.base, 'journal is outside disposable private settings');
      memory.api.writeFileSync(path.join(request.evidenceOwner, 'ordinary-attempt-' + launches.length + '.jsonl'), '{"cleanup":"unqualified"}\n');
      const bytes = memory.files.get(path.join(request.options.env.PI_CODING_AGENT_DIR, 'settings.json'));
      assert.ok(bytes, 'private settings required before launch');
      const settings = JSON.parse(bytes);
      assert.equal(settings.retry.enabled, false);
      assert.equal(settings.retry.provider.maxRetries, 0);
      assert.notEqual(request.options.env.PI_CODING_AGENT_DIR, memory.ambient);
      const env = request.options.env, home = path.join(request.owner, 'home');
      const privatePaths = { HOME: home, USERPROFILE: home,
        APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
        PSModuleAnalysisCachePath: path.join(request.owner, 'cache', 'ModuleAnalysisCache') };
      for (const [key, expected] of Object.entries(privatePaths)) {
        assert.equal(env[key], expected, key + ': inherited ambient/previous-owner path must be replaced');
        assert.ok(memory.directories.has(key === 'PSModuleAnalysisCachePath' ? path.dirname(expected) : expected), key + ': private directory exists before launch');
      }
      for (const key of ['SystemRoot', 'WINDIR', 'PATH']) assert.equal(env[key], parentEnv[key], key + ': real system environment preserved');
      assert.equal(request.options.windowsHide, true);
      return { code, signal: null, cleanup };
    } } : undefined,
  });
  let error, status;
  try { status = await runner.run(entries.slice(0, 2)); } catch (caught) { error = caught; }
  assert.ok(memory.files.get(path.join(memory.ambient, 'settings.json')).equals(memory.settings));
  assert.ok(memory.files.get(path.join(memory.ambient, 'auth.json')).equals(memory.auth));
  assert.equal(parentEnv.npm_config_ignore_scripts, 'true', 'parent lifecycle policy unchanged');
  assert.equal(parentEnv.PI_CODING_AGENT_DIR, memory.ambient);
  return { memory, records, launches, error, status };
}
function assertAttemptHistory(result, count) {
  const journals = Array.from(result.memory.files.keys()).filter(file => path.basename(file).startsWith('ordinary-attempt-'));
  assert.deepEqual(journals, Array.from({ length: count }, (_, index) => path.join(result.memory.base, 'ordinary-attempt-' + (index + 1) + '.jsonl')));
  for (const journal of journals) assert.equal(result.memory.files.get(journal).toString(), '{"cleanup":"unqualified"}\n', 'pessimistic attempt bytes must survive unchanged');
}
function assertStoppedWithEvidence(result, kind) {
  assert.equal(result.status, undefined, 'unsafe attempt must throw, not return ordinary status');
  assert.equal(result.launches.length, 1, 'unsafe attempt must not launch successor');
  assert.deepEqual(result.launches[0].args, [path.resolve(ROOT, entries[0])]);
  const start = result.records[0];
  assert.equal(start.kind, 'test-entry'); assert.equal(start.file, entries[0]);
  assert.equal(start.owner, result.launches[0].owner);
  assert.deepEqual(result.records, [start, kind === 'test-launch-failed'
    ? { kind, file: entries[0], owner: start.owner, cleanup: 'unqualified' }
    : { kind, file: entries[0], owner: start.owner, code: 0, signal: null, cleanup: 'unqualified', rootPid: undefined }]);
  assert.deepEqual(result.memory.removed, [], 'unsafe owner and evidence must never be deleted');
  assertAttemptHistory(result, 1);
}
const cli = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const compiler = path.resolve(ROOT, '../../../frozen/node_modules/typescript/lib/tsc.js');
const compilerArgs = ['-p', path.resolve(ROOT, '../../product-typecheck.json'), '--typeRoots', path.resolve(compiler, '../../../@types')];
// Logical producer-shaped status telemetry; no journal is created and these
// synthetic PIDs/attempts confer no creation-bound ownership.
const rawReturns = (callerPid = 1) => [{ kind: 'raw-return', pid: 2, status: 0, failed: false, cleanup: 'unqualified',
  journal: path.join(ROOT, 'synthetic-accounting', `raw-${callerPid}-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl`), attemptId: 'raw-status-1',
  attempt: { kind: 'raw-attempt', attemptId: 'raw-status-1', api: 'spawnSync', callerPid, cleanup: 'unqualified', authority: 'observation-only' } }];
function completeRecords() {
  const records = [
    { kind: 'process-entry', file: path.relative(ROOT, cli), entry: cli, executable: process.execPath, role: 'npm', pid: 99, args: ['test'] },
    { kind: 'process-entry', file: 'tests/typecheck-next.cjs', pid: 1, lifecycle: 'typecheck:next' },
    { kind: 'spawn-attempt', pid: 1, attemptId: 'status-1', executable: process.execPath, args: [compiler, ...compilerArgs], cwd: ROOT },
    { kind: 'process-entry', role: 'typescript', file: path.relative(ROOT, compiler), pid: 2, ppid: 1, entry: compiler, executable: process.execPath, args: compilerArgs },
    { kind: 'spawn-return', pid: 1, attemptId: 'status-1', childPid: 2, status: 0, signal: null, failed: false },
    { kind: 'process-complete', file: 'tests/typecheck-next.cjs', pid: 1, code: 0 },
    { kind: 'process-entry', file: 'tests/run-isolated.cjs', pid: 3, lifecycle: 'test', args: entries },
  ];
  entries.forEach((file, index) => {
    const owner = path.resolve(path.parse(ROOT).root, 'synthetic-owned-' + index), agent = path.join(owner, 'agent'), pid = index + 10;
    records.push({ kind: 'test-entry', pid: 3, file, owner, agent, retry: { enabled: false, provider: { maxRetries: 0 } } },
      { kind: 'process-entry', file, pid, agent }, { kind: 'process-complete', file, pid, code: 0 },
      { kind: 'test-complete', pid: 3, rootPid: pid, file, code: 0, signal: null, cleanup: 'qualified' }, { kind: 'root-removed', owner });
  });
  records.push({ kind: 'process-complete', file: 'tests/run-isolated.cjs', pid: 3, code: 0 });
  return records;
}
function checkCompilerBinding(result) {
  const expected = { ...result.compiler, executable: result.launch.executable, cwd: result.launch.cwd };
  const check = (raw, records = completeRecords()) => verifyCompiler(records, expected, raw);
  const genuine = rawReturns(), unrelated = rawReturns(999);
  // The original PID-only contract accepts the genuine control, then fails
  // here with 2 != 1. Keep both raw rows, including unrelated failure status.
  assert.equal(check(genuine).raw, genuine[0]);
  unrelated[0].status = 7; unrelated[0].failed = true;
  const collision = [...genuine, ...unrelated];
  assert.equal(check(collision).raw, genuine[0], 'different caller must not contaminate compiler status');
  assert.equal(verifyCoverage(manifest, completeRecords(), result, collision).selected, entries.length);
  const logical = { ...genuine[0], cleanup: undefined,
    attempt: { ...genuine[0].attempt, authority: undefined, cleanup: undefined } };
  assert.equal(check([logical]).raw, logical, 'descriptive markers are not identity or ownership');
  const negatives = [
    ['wrong caller only', () => unrelated],
    ['missing raw return', () => []],
    ['duplicate genuine return', () => [...genuine, ...genuine]],
    ['contradictory genuine return', () => [...genuine, { ...genuine[0], status: 7 }]],
    ['second genuine attempt', () => [...genuine, { ...genuine[0], attemptId: 'raw-status-2', attempt: { ...genuine[0].attempt, attemptId: 'raw-status-2' } }]],
    ['nonzero genuine with unrelated success', () => [{ ...genuine[0], status: 7 }, ...rawReturns(999)]],
    ['incomplete genuine status', () => [{ ...genuine[0], status: null }]],
    ['failed genuine API', () => [{ ...genuine[0], failed: true }]],
    ['missing raw attempt', () => [{ ...genuine[0], attempt: undefined }]],
    ['forged return attempt', () => [{ ...genuine[0], attemptId: 'forged' }]],
    ['forged attempt ID', () => [{ ...genuine[0], attempt: { ...genuine[0].attempt, attemptId: 'forged' } }]],
    ['missing both raw IDs', () => [{ ...genuine[0], attemptId: undefined, attempt: { ...genuine[0].attempt, attemptId: undefined } }]],
    ['forged journal caller', () => [{ ...genuine[0], journal: unrelated[0].journal }]],
    ['missing journal', () => [{ ...genuine[0], journal: undefined }]],
    ['wrong raw API', () => [{ ...genuine[0], attempt: { ...genuine[0].attempt, api: 'execFileSync' } }]],
    ['wrong attempt kind', () => [{ ...genuine[0], attempt: { ...genuine[0].attempt, kind: 'raw-return' } }]],
    ['wrong return kind', () => [{ ...genuine[0], kind: 'raw-close' }]],
    ['forged ownership authority', () => [{ ...genuine[0], attempt: { ...genuine[0].attempt, authority: 'owned' } }]],
    ['ambiguous unbound extra row', () => [...genuine, { ...unrelated[0], attempt: undefined }]],
    ['forged foreign caller hiding contradiction', () => [...genuine, { ...genuine[0], status: 7, attempt: { ...genuine[0].attempt, callerPid: 999 } }]],
    ['same raw attempt different child', () => [...genuine, { ...genuine[0], pid: 999 }]],
  ];
  for (const [name, mutate] of negatives) assert.throws(() => check(mutate()), undefined, name);
  const traceNegatives = [
    ['missing both trace IDs', r => r.map(row => ['spawn-attempt', 'spawn-return'].includes(row.kind) ? { ...row, attemptId: undefined } : row)],
    ['forged trace attempt', r => r.map(row => row.kind === 'spawn-return' ? { ...row, attemptId: 'forged' } : row)],
    ['duplicate trace attempt', r => r.concat(r.find(row => row.kind === 'spawn-attempt'))],
    ['wrong attempt caller', r => r.map(row => row.kind === 'spawn-attempt' ? { ...row, pid: 999 } : row)],
    ['wrong attempt cwd', r => r.map(row => row.kind === 'spawn-attempt' ? { ...row, cwd: path.dirname(ROOT) } : row)],
  ];
  for (const [name, mutate] of traceNegatives) assert.throws(() => check(genuine, mutate(completeRecords())), undefined, name);
  console.log(`PASS LOGICAL compiler binding: genuine control + same-child/different-caller collision; ${negatives.length} raw + ${traceNegatives.length} trace refusals; independent ID namespaces, status only, no ownership`);
}
function checkTypecheckBoundary() {
  const source = fs.readFileSync(path.join(__dirname, 'typecheck-next.cjs'), 'utf8');
  function execute({ status = 0, missingInclude = false, missingCompiler = false } = {}) {
    const fixtureProcess = { env: {}, execPath: process.execPath, platform: process.platform, exit() { throw Error('FORCED_EXIT_CAPABILITY_DENIED'); } };
    const calls = [];
    const fakeRequire = name => {
      if (name === 'node:fs') return { ...fs,
        existsSync: () => false,
        readFileSync(file, encoding) {
          if (missingInclude && path.basename(file) === 'tsconfig.next.json') {
            const config = JSON.parse(fs.readFileSync(file)); config.include = config.include.filter(item => item !== 'src/substrate.ts');
            return JSON.stringify(config);
          }
          return fs.readFileSync(file, encoding);
        },
      };
      if (name === 'node:child_process') return { spawnSync(command, args, options) {
        calls.push({ command, args, options }); return { status, signal: null };
      } };
      return require(name);
    };
    fakeRequire.resolve = name => {
      if (missingCompiler && name === 'typescript/lib/tsc.js') throw Error('MODULE_NOT_FOUND');
      return path.join(ROOT, 'node_modules', name);
    };
    vm.runInNewContext(source, { __dirname, process: fixtureProcess, require: fakeRequire, console: { error() {} } });
    return { code: fixtureProcess.exitCode, calls };
  }
  const passed = execute(); assert.equal(passed.code, 0); assert.equal(passed.calls.length, 1);
  assert.equal(passed.calls[0].command, process.execPath);
  assert.ok(passed.calls[0].args[0].endsWith('typescript' + path.sep + 'lib' + path.sep + 'tsc.js'));
  assert.ok(passed.calls[0].args.includes('-p'));
  assert.equal(execute({ status: 7 }).code, 7, 'real compiler status must propagate naturally');
  for (const control of [{ missingInclude: true }, { missingCompiler: true }]) {
    const result = execute(control); assert.notEqual(result.code, 0); assert.equal(result.calls.length, 0, 'admission failure precedes compiler launch');
  }
}
async function checkNaturalFailureHandlers() {
  const ts = require('typescript');
  let checked = 0;
  for (const file of entries) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const handlers = [];
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'catch') {
        const handler = node.arguments[0];
        if (handler && ts.isArrowFunction(handler) && /process\.exitCode\s*=\s*1\s*;/.test(handler.getText(ast))) handlers.push(handler.getText(ast));
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    for (const handler of handlers) {
      const fakeProcess = { exitCode: 0, exit() { throw Error('FORCED_EXIT_CAPABILITY_DENIED'); } };
      const context = vm.createContext({ process: fakeProcess, console: { error() {}, log() {} } });
      const negative = handler.replace(/process\.exitCode\s*=\s*1\s*;/g, 'process.exit(1);');
      await assert.rejects(async () => vm.runInContext('(' + negative + ')', context)(Error('synthetic assertion failure')), /FORCED_EXIT_CAPABILITY_DENIED/, file);
      await vm.runInContext('(' + handler + ')', context)(Error('synthetic assertion failure'));
      assert.equal(fakeProcess.exitCode, 1, file + ': natural assertion failure status preserved');
      checked++;
    }
  }
  assert.ok(checked >= 37, 'ordinary failure-reporting paths remain covered');
  return checked;
}
async function checkAdmissionRefusal() {
  // Execute the unchanged production declaration with deterministic configuration
  // observations. Model/runtime/process capabilities must never be reached.
  const ts = require('typescript'), text = fs.readFileSync(path.join(ROOT, 'src/substrate.ts'), 'utf8');
  const ast = ts.createSourceFile('substrate.ts', text, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find(node => node.name?.text === 'resolveCompleteWorkerLaunchPrompt').getText(ast).replace(/^export\s+/, '');
  const context = vm.createContext({
    getAgentDir: () => 'synthetic-ordinary-ambient',
    SettingsManager: { create: () => ({ getGlobalSettings: () => ({ retry: { enabled: true, provider: { maxRetries: 2 } } }),
      getRetryEnabled: () => true, getProviderRetrySettings: () => ({ maxRetries: 2 }) }) },
    ModelRuntime: { create() { throw Error('FORBIDDEN_MODEL_RUNTIME'); } },
  });
  vm.runInContext(ts.transpileModule(declaration + ';globalThis.admit=resolveCompleteWorkerLaunchPrompt;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  await assert.rejects(context.admit({ cwd: ROOT, profile: {}, appendedSystemPrompt: '' }), /WORKER_RETRY_CONFIGURATION_REQUIRED/);
}
function checkNpmResolution() {
  // Deterministic filesystem/loader doubles; no installation mutation or child.
  const { pathToFileURL } = require('node:url');
  const frozen = path.resolve(path.parse(ROOT).root, 'synthetic-frozen');
  const executable = path.join(path.parse(ROOT).root, 'synthetic-node', 'node.exe');
  const cli = path.join(path.dirname(executable), 'node_modules/npm/bin/npm-cli.js');
  const npmRoot = path.resolve(cli, '../..'), lib = path.join(npmRoot, 'lib/cli.js');
  let linked, hardlinked, noncanonical, hook, treeLink, activeImport = false;
  const realpathSync = value => value === noncanonical ? value + '-different' : value;
  realpathSync.native = realpathSync;
  const filesystem = { lstatSync: value => ({ isSymbolicLink: () => value === linked,
    isFile: () => /\.(?:js|json|exe)$/.test(value), isDirectory: () => !/\.(?:js|json|exe)$/.test(value), nlink: value === hardlinked ? 2 : 1 }),
    readdirSync: value => treeLink && value === npmRoot ? ['linked-dependency'] : [], realpathSync };
  const fakeModule = { ...require('node:module'), registerHooks: value => { hook = value; },
    createRequire: () => ({ resolve(value) {
      if (value === 'missing-frozen') throw Object.assign(Error('missing frozen'), { code: 'MODULE_NOT_FOUND' });
      if (value === 'import-only') throw Object.assign(Error('import condition required'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
      return path.isAbsolute(value) ? value : path.join(frozen, 'node_modules', value);
    } }) };
  const fixtureModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'tools/round9-runtime.cjs'), 'utf8'), {
    module: fixtureModule, Buffer, process: { env: {}, argv: [], execPath: executable },
    require(name) {
      if (name === 'node:fs') return filesystem;
      if (name === 'node:module') return fakeModule;
      if (name === './qualification-roots.cjs') return { frozen };
      return require(name);
    },
  });
  // The ordinary (unbound) hook preserves pinning, including the causal old
  // CLI redirect shape. A missing frozen import never falls through externally.
  const unexpected = () => { throw Error('EXTERNAL_LOOKUP_REACHED'); };
  const redirected = hook.resolve(cli, {}, unexpected);
  assert.equal(redirected.url, pathToFileURL(path.join(frozen, 'node_modules/npm/bin/npm-cli.js')).href);
  assert.throws(() => hook.resolve('missing-frozen', {}, unexpected), /missing frozen/);
  assert.equal(hook.resolve('typescript', {}, unexpected).url, pathToFileURL(path.join(frozen, 'node_modules/typescript')).href);
  const ordinaryParent = { filename: path.join(ROOT, 'ordinary.cjs') };
  assert.equal(fakeModule._resolveFilename('typescript/lib/tsc.js', ordinaryParent, false), path.join(frozen, 'node_modules/typescript/lib/tsc.js'), 'require.resolve shares frozen pinning');
  assert.equal(fakeModule._resolveFilename('@types/node/package.json', ordinaryParent, false), path.join(frozen, 'node_modules/@types/node/package.json'));
  assert.throws(() => fakeModule._resolveFilename('missing-frozen', ordinaryParent, false), /missing frozen/, 'require.resolve has no external fallback');
  const importOnly = path.join(frozen, 'node_modules/import-only/index.js');
  assert.equal(hook.resolve('import-only', {}, (specifier, context) => {
    assert.equal(context.parentURL, pathToFileURL(path.join(frozen, 'package.json')).href);
    return { url: pathToFileURL(importOnly).href };
  }).url, pathToFileURL(importOnly).href);
  assert.throws(() => hook.resolve('import-only', {}, () => ({ url: pathToFileURL(cli).href })), /TEST_EXTERNAL_DEPENDENCY_REFUSED/);
  const frozenParent = path.join(frozen, 'node_modules/chalk/source/index.js');
  const frozenPrivate = path.join(frozen, 'node_modules/chalk/source/vendor/ansi-styles/index.js');
  const privateContext = { parentURL: pathToFileURL(frozenParent).href };
  assert.equal(hook.resolve('#ansi-styles', privateContext, () => ({ url: pathToFileURL(frozenPrivate).href })).url, pathToFileURL(frozenPrivate).href);
  assert.throws(() => hook.resolve('#ansi-styles', {}, unexpected), /TEST_PRIVATE_IMPORT_PARENT_REQUIRED/);
  assert.throws(() => hook.resolve('#ansi-styles', privateContext, () => ({ url: pathToFileURL(cli).href })), /TEST_EXTERNAL_DEPENDENCY_REFUSED/);
  const { createNpmAdmission, validateNpmCli, validateLifecycleLaunch, validateLifecycleTicket } = fixtureModule.exports;
  const cache = new Map(), options = { cli, entry: cli, executable, filesystem,
    cached: file => cache.get(file), authenticatedImport: () => activeImport };
  const policy = createNpmAdmission(options);
  const result = file => ({ url: pathToFileURL(file).href, shortCircuit: true });
  assert.equal(policy.resolve(cli, {}, () => result(cli), { parent: null, isMain: true }).url, result(cli).url);
  const parent = { filename: cli }; cache.set(cli, parent);
  const context = { parentURL: pathToFileURL(cli).href };
  assert.equal(policy.resolve('../lib/cli.js', context, () => result(lib), { parent }).url, result(lib).url);
  const dependency = path.join(npmRoot, 'node_modules/semver/functions/satisfies.js');
  const libParent = { filename: lib }; cache.set(lib, libParent);
  const libContext = { parentURL: pathToFileURL(lib).href };
  assert.equal(policy.resolve('semver/functions/satisfies', libContext, () => result(dependency), { parent: libParent }).url, result(dependency).url);
  assert.throws(() => policy.resolve('chalk', libContext, unexpected), /NPM_UNTRUSTED_PARENT/, 'forged loaded parentURL alone cannot authorize import');
  activeImport = true;
  const chalk = path.join(npmRoot, 'node_modules/chalk/source/index.js');
  assert.equal(policy.resolve('chalk', libContext, () => result(chalk)).url, result(chalk).url);
  const styles = path.join(npmRoot, 'node_modules/chalk/source/vendor/ansi-styles/index.js');
  assert.equal(policy.resolve('#ansi-styles', { parentURL: pathToFileURL(chalk).href }, () => result(styles)).url, result(styles).url);
  activeImport = false;
  assert.throws(() => policy.resolve('#ansi-styles', { parentURL: pathToFileURL(chalk).href }, unexpected), /NPM_UNTRUSTED_PARENT/);
  assert.throws(() => policy.guard('semver', context, { parent: { filename: cli } }), /NPM_UNTRUSTED_PARENT/, 'warm cache is guarded before resolution');
  assert.throws(() => policy.resolve(cli, context, unexpected, { parent: { filename: cli } }), /NPM_UNTRUSTED_PARENT/, 'createRequire parentURL spoof is not cache identity');
  assert.throws(() => policy.resolve(cli, context, unexpected, { parent: { filename: path.join(ROOT, 'ordinary.cjs') } }), /NPM_UNTRUSTED_PARENT/);
  assert.throws(() => policy.resolve(cli, {}, unexpected, { parent: null, isMain: false }), /NPM_UNTRUSTED_PARENT/);
  assert.throws(() => policy.resolve('../../../outside.js', libContext, unexpected, { parent: libParent }), /NPM_DEPENDENCY_ESCAPE/);
  assert.throws(() => policy.resolve('escaped-package', libContext, () => result(path.join(ROOT, 'outside.js')), { parent: libParent }), /NPM_DEPENDENCY_ESCAPE/);
  linked = path.dirname(dependency);
  assert.throws(() => policy.resolve('semver', libContext, () => result(dependency), { parent: libParent }), /NPM_PHYSICAL_PATH_REQUIRED/);
  linked = undefined; hardlinked = dependency;
  assert.throws(() => policy.resolve('semver', libContext, () => result(dependency), { parent: libParent }), /NPM_PHYSICAL_PATH_REQUIRED/);
  hardlinked = undefined; noncanonical = dependency;
  assert.throws(() => policy.resolve('semver', libContext, () => result(dependency), { parent: libParent }), /NPM_CANONICAL_PATH_REQUIRED/);
  noncanonical = undefined;
  assert.throws(() => createNpmAdmission({ ...options, entry: lib }), /NPM_ENTRY_BINDING_REQUIRED/);
  // A forged package named npm at another physical pathname grants nothing.
  assert.throws(() => validateNpmCli(path.join(ROOT, 'node_modules/npm/bin/npm-cli.js'), options), /NPM_INSTALLATION_BINDING_REQUIRED/);
  linked = npmRoot;
  assert.throws(() => createNpmAdmission(options), /NPM_PHYSICAL_PATH_REQUIRED/);
  linked = path.join(npmRoot, 'linked-dependency'); treeLink = true;
  assert.throws(() => createNpmAdmission(options), /NPM_PHYSICAL_PATH_REQUIRED/, 'same-root link refused before canonicalizing resolution');
  linked = undefined; treeLink = false;
  // The lifecycle grant is minted only by signature + exact launch/package +
  // live shell ancestry validation, not an environment value or npm-like path.
  const crypto = require('node:crypto'), keys = crypto.generateKeyPairSync('ed25519');
  const cwd = path.join(path.parse(ROOT).root, 'synthetic-prepared/copy/pi-orchestrator-extension');
  const shell = path.join(path.parse(ROOT).root, 'Windows/System32/cmd.exe');
  const authority = { owner: path.join(path.parse(ROOT).root, 'synthetic-prepared/runs/ordinary-npm-1'),
    cli, cwd, executable, shell, runtime: path.join(cwd, 'tools/round9-runtime.cjs'),
    package: path.join(cwd, 'package.json'), publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }) };
  const shim = path.join(path.dirname(executable), 'npm.cmd');
  const lifecycleFs = { ...filesystem, existsSync: file => file === shim,
    lstatSync: file => ({ ...filesystem.lstatSync(file), isFile: () => file === shim || filesystem.lstatSync(file).isFile() }),
    readFileSync: file => { assert.equal(file, authority.package); return JSON.stringify(manifest); } };
  const env = { npm_lifecycle_event: 'pretest', npm_lifecycle_script: 'npm run typecheck:next',
    npm_package_json: authority.package, npm_execpath: cli, PATH: path.dirname(executable), PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const launchOptions = { cwd, shell: false, windowsVerbatimArguments: true, env };
  const launchArgs = ['/d', '/s', '/c', 'npm run typecheck:next'];
  assert.equal(validateLifecycleLaunch(authority, shell, launchArgs, launchOptions, { filesystem: lifecycleFs }), true);
  for (const [command, args, opts] of [
    [shell, ['/d', '/s', '/c', 'npm test'], launchOptions],
    [shell, [...launchArgs, 'extra'], launchOptions],
    [path.join(cwd, 'cmd.exe'), launchArgs, launchOptions],
    [shell, launchArgs, { ...launchOptions, cwd: ROOT }],
    [shell, launchArgs, { ...launchOptions, env: { ...env, npm_package_json: path.join(ROOT, 'package.json') } }],
    [shell, launchArgs, { ...launchOptions, env: { ...env, npm_lifecycle_event: 'test' } }],
    [shell, launchArgs, { ...launchOptions, env: { ...env, npm_execpath: lib } }],
  ]) assert.throws(() => validateLifecycleLaunch(authority, command, args, opts, { filesystem: lifecycleFs }), /NPM_LIFECYCLE_LAUNCH_REQUIRED/);
  assert.throws(() => validateLifecycleLaunch(authority, shell, launchArgs, launchOptions,
    { filesystem: { ...lifecycleFs, existsSync: () => false } }), /NPM_LIFECYCLE_SHIM_REQUIRED/);
  const shadow = path.join(cwd, 'npm.cmd');
  assert.throws(() => validateLifecycleLaunch(authority, shell, launchArgs, launchOptions,
    { filesystem: { ...lifecycleFs, existsSync: file => file === shadow || file === shim,
      lstatSync: file => ({ ...lifecycleFs.lstatSync(file), isFile: () => true }) } }), /NPM_LIFECYCLE_SHIM_REQUIRED/, 'cwd/PATH npm-looking shadow never gains authority');
  const payload = { owner: authority.owner, cli, cwd, runtime: authority.runtime, issuerPid: 101, issuerBorn: '2026-10-20T01:00:00.0000000Z', shellPid: 102 };
  const sign = (value, key = keys.privateKey) => ({ payload: value,
    signature: crypto.sign(null, Buffer.from(JSON.stringify(value)), key).toString('base64') });
  const rows = [
    { pid: 101, parentPid: 100, born: payload.issuerBorn, exe: executable },
    { pid: 102, parentPid: 101, born: '2026-10-20T01:00:01.0000000Z', exe: shell },
    { pid: 103, parentPid: 102, born: '2026-10-20T01:00:02.0000000Z', exe: shell },
    { pid: 104, parentPid: 103, born: '2026-10-20T01:00:03.0000000Z', exe: executable },
  ];
  const prefix = path.join(path.dirname(cli), 'npm-prefix.js');
  const observation = { entry: prefix, args: [], cwd, env, pid: 104, ppid: 103, rows, filesystem: lifecycleFs };
  const grant = validateLifecycleTicket(authority, sign(payload), observation);
  assert.throws(() => createNpmAdmission({ ...options, entry: prefix, lifecycle: { entry: prefix } }), /NPM_ENTRY_BINDING_REQUIRED/);
  const prefixPolicy = createNpmAdmission({ ...options, entry: prefix, lifecycle: grant });
  assert.equal(prefixPolicy.resolve(prefix, {}, () => result(prefix), { isMain: true, parent: null }).url, result(prefix).url);
  assert.throws(() => prefixPolicy.resolve(prefix, {}, unexpected, { isMain: false, parent: null }), /NPM_UNTRUSTED_PARENT/);
  assert.throws(() => validateLifecycleTicket(authority, sign(payload, crypto.generateKeyPairSync('ed25519').privateKey), observation), /NPM_LIFECYCLE_SIGNATURE_REQUIRED/, 'forged environment/capsule cannot choose its own verification key');
  assert.throws(() => validateLifecycleTicket(authority, { ...sign(payload), payload: { ...payload, shellPid: 103 } }, observation), /NPM_LIFECYCLE_SIGNATURE_REQUIRED/);
  for (const change of [
    { entry: lib }, { entry: path.join(ROOT, 'node_modules/npm/bin/npm-cli.js') },
    { entry: cli, args: ['test'] }, { entry: cli, args: ['run', 'typecheck:next', '--forged'] },
    { cwd: ROOT }, { env: { ...env, npm_lifecycle_event: 'test' } },
    { env: { ...env, npm_package_json: path.join(ROOT, 'package.json') } },
  ]) assert.throws(() => validateLifecycleTicket(authority, sign(payload), { ...observation, ...change }), /NPM_LIFECYCLE_ENTRY_REQUIRED/);
  for (const change of [
    { ppid: 101 }, { rows: rows.filter(row => row.pid !== 103) },
    { rows: rows.map(row => row.pid === 103 ? { ...row, exe: executable } : row) },
    { rows: rows.map(row => row.pid === 102 ? { ...row, parentPid: 999 } : row) },
    { rows: rows.map(row => row.pid === 101 ? { ...row, born: '2026-10-20T00:00:00.0000000Z' } : row) },
  ]) assert.throws(() => validateLifecycleTicket(authority, sign(payload), { ...observation, ...change }), /NPM_LIFECYCLE_PARENT_REQUIRED/);
  assert.throws(() => validateLifecycleTicket(authority, sign(payload), { ...observation,
    filesystem: { ...lifecycleFs, readFileSync: () => JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, pretest: 'npm test' } }) } }), /NPM_LIFECYCLE_PACKAGE_REQUIRED/);
  const cliGrant = validateLifecycleTicket(authority, sign(payload), { ...observation, entry: cli, args: ['run', 'typecheck:next'], ppid: 102,
    rows: rows.map(row => row.pid === 104 ? { ...row, parentPid: 102 } : row) });
  assert.equal(cliGrant.entry, cli);
  assert.equal(policy.trustedParent(parent), true); assert.equal(policy.trustedParent({ filename: cli }), false);
  console.log('PASS simulated lifecycle: signed launch, exact shell/shim/package/entry/args, private grant, kernel-parent/generation and forgery refusals; no actual child');
  console.log('PASS simulated npm resolver: explicit installation/entry binding; authenticated transitive parent; mismatched/linked/hardlinked/forged/escaping/untrusted-parent refusals; frozen missing-dependency refusal');
}
async function run() {
  checkNpmResolution();
  const clock = new ManualClock(), ordering = [];
  const cancelled = clock.setTimeout(() => ordering.push('cancelled'), 1); clock.clearTimeout(cancelled);
  clock.setTimeout(() => ordering.push('first'), 2); clock.setTimeout(() => ordering.push('second'), 2);
  clock.advance(1); assert.deepEqual(ordering, []); clock.advance(1); assert.deepEqual(ordering, ['first', 'second']); assert.equal(clock.pending, 0);
  const tree = new ProcessModel(), parent = tree.create(), grandchild = tree.create(parent.pid);
  assert.throws(() => tree.assertSettled(), /SIMULATED_TREE_SURVIVOR/);
  tree.terminateTree(parent.pid); tree.assertSettled(); assert.equal(tree.inspect(grandchild.pid).alive, false);

  // Safe RED controls: missing private settings and unqualified tree settlement.
  const missing = await isolationCase({ dropPrivateSettings: true });
  assert.match(missing.error?.message, /private settings required/); assert.equal(missing.memory.removed.length, 0);
  assertStoppedWithEvidence(missing, 'test-launch-failed');
  const unqualified = await isolationCase({ cleanup: 'unqualified' });
  assert.match(unqualified.error?.message, /TEST_TREE_SETTLEMENT_UNQUALIFIED/); assert.equal(unqualified.memory.removed.length, 0);
  assertStoppedWithEvidence(unqualified, 'test-complete');
  assert.deepEqual(JSON.parse(unqualified.memory.files.get(path.join(unqualified.records[0].agent, 'settings.json'))).retry,
    { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } }, 'unqualified owner retains private settings evidence');
  const noAccountant = await isolationCase({ accountant: false });
  assert.match(noAccountant.error?.message, /TEST_TREE_ACCOUNTANT_REQUIRED/); assert.equal(noAccountant.memory.writes, 0);
  const linked = await isolationCase({ linkedTemporary: true });
  assert.match(linked.error?.message, /TEST_ISOLATION_PHYSICAL_ROOT_REQUIRED/); assert.equal(linked.memory.writes, 0);
  const failed = await isolationCase({ code: 7 });
  assert.equal(failed.status, 7); assert.equal(failed.error, undefined);
  const requested = entries.slice(0, 2), starts = failed.records.filter(record => record.kind === 'test-entry');
  assert.equal(failed.launches.length, requested.length, 'ordinary failure must not truncate requested suite');
  assert.deepEqual(failed.launches.map(request => request.args), requested.map(file => [path.resolve(ROOT, file)]), 'all requested files launch in exact order');
  assert.deepEqual(starts.map(record => record.file), requested);
  assert.equal(new Set(starts.map(record => record.owner)).size, requested.length, 'each attempt has its own private owner');
  assert.deepEqual(failed.records, starts.flatMap((start, index) => {
    const request = failed.launches[index];
    assert.equal(request.executable, process.execPath); assert.equal(request.options.cwd, ROOT);
    assert.equal(request.owner, start.owner); assert.equal(request.options.env.PI_CODING_AGENT_DIR, start.agent);
    assert.equal(path.dirname(start.agent), start.owner);
    return [start, { kind: 'test-complete', file: requested[index], owner: start.owner, code: 7, signal: null, cleanup: 'qualified', rootPid: undefined },
      { kind: 'root-removed', owner: start.owner }];
  }), 'each failed completion and qualified removal must precede the next entry');
  assert.equal(failed.memory.removed.length, requested.length, 'every qualified failed attempt cleans its private root');
  assert.deepEqual(failed.memory.removed, starts.map(record => record.owner));
  for (const owner of failed.memory.removed) assert.ok(!Array.from(failed.memory.files.keys()).some(file => file.startsWith(owner + path.sep)), 'no private-owner files remain');
  assertAttemptHistory(failed, requested.length);
  assert.ok(failed.memory.files.has(path.join(failed.memory.base, 'ordinary-attempt-1.jsonl')), 'failed attempt history survives settings deletion');
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PSModuleAnalysisCachePath'])
    assert.equal(new Set(failed.launches.map(request => request.options.env[key])).size, requested.length, key + ': fresh per-test ownership');
  console.log('PASS LOGICAL private Windows environment: home/appdata/cache paths created before launch, inherited paths replaced per owner, SystemRoot/WINDIR/PATH intact, hidden launch');
  console.log('PASS LOGICAL npm continuation: both requested files in exact order, each code7/qualified/removal, final status7, every pessimistic journal retained; unsafe launch/cleanup stop with evidence and no successor');
  const green = await isolationCase();
  assert.equal(green.error, undefined); assert.equal(green.status, 0); assert.equal(green.launches.length, 2); assert.equal(green.memory.removed.length, 2);
  const absentPaths = await isolationCase({ inheritedPrivatePaths: false });
  assert.equal(absentPaths.error, undefined); assert.equal(absentPaths.status, 0); assert.equal(absentPaths.launches.length, 2);
  assert.ok(green.memory.files.has(path.join(green.memory.base, 'ordinary-attempt-2.jsonl')), 'success never erases pessimistic history');

  const result = { code: 0, signal: null, npmPid: 99, cleanup: 'qualified', ambientAgent: 'synthetic-ambient', ambientSettingsUnchanged: true, ambientAuthUnchanged: true,
    launch: { executable: process.execPath, args: [cli, 'test'], cwd: ROOT, callerPid: process.pid }, compiler: { entry: compiler, args: compilerArgs } };
  checkCompilerBinding(result);
  assert.equal(verifyCoverage(manifest, completeRecords(), result, rawReturns()).selected, entries.length);
  const controls = [
    ['mocked npm absent', records => records.filter(record => record.role !== 'npm')],
    ['pretest disabled', records => records.filter(record => record.file !== 'tests/typecheck-next.cjs')],
    ['compiler absent', records => records.filter(record => record.role !== 'typescript')],
    ['status missing', records => records.filter(record => record.kind !== 'spawn-return')],
    ['attempt missing', records => records.filter(record => record.kind !== 'spawn-attempt')],
    ['forged return order', records => [records.find(record => record.kind === 'spawn-return'), ...records.filter(record => record.kind !== 'spawn-return')]],
    ['mismatched child PID', records => records.map(record => record.kind === 'spawn-return' ? { ...record, childPid: 999 } : record)],
    ['wrong compiler parent', records => records.map(record => record.role === 'typescript' ? { ...record, ppid: 999 } : record)],
    ['failed API', records => records.map(record => record.kind === 'spawn-return' ? { ...record, failed: true } : record)],
    ['wrong caller', records => records.map(record => record.kind === 'spawn-return' ? { ...record, pid: 999 } : record)],
    ['forged compiler role', records => records.map(record => record.role === 'typescript' ? { ...record, entry: cli } : record)],
    ['wrong executable', records => records.map(record => record.kind === 'spawn-attempt' ? { ...record, executable: cli } : record)],
    ['mismatched arguments', records => records.map(record => record.kind === 'spawn-attempt' ? { ...record, args: [compiler] } : record)],
    ['nonzero status', records => records.map(record => record.kind === 'spawn-return' ? { ...record, status: 7 } : record)],
    ['incomplete status', records => records.map(record => record.kind === 'spawn-return' ? { ...record, status: null } : record)],
    ['duplicate status', records => records.concat(records.find(record => record.kind === 'spawn-return'))],
    ['contradictory completion', records => records.concat({ kind: 'process-complete', pid: 2, code: 1 })],
    ['nested fixture cannot fill coverage', records => records.map(record => record.kind === 'test-entry' && record.file === entries[0] ? { ...record, pid: 999 } : record)],
    ['short probe only', records => records.filter(record => record.file !== entries.at(-1))],
    ['failed selected test', records => records.map(record => record.kind === 'test-complete' && record.file === entries[0] ? { ...record, code: 1 } : record)],
    ['settings absent', records => records.map(record => record.kind === 'test-entry' ? { ...record, retry: { enabled: true, provider: { maxRetries: 2 } } } : record)],
    ['cleanup absent', records => records.filter(record => record.kind !== 'root-removed')],
  ];
  for (const [name, mutate] of controls) assert.throws(() => verifyCoverage(manifest, mutate(completeRecords()), result, rawReturns()), undefined, name);
  console.log(`PASS LOGICAL npm coverage mutations: ${controls.length}/${controls.length} reached`);
  for (const field of ['ambientSettingsUnchanged', 'ambientAuthUnchanged']) assert.throws(() => verifyCoverage(manifest, completeRecords(), { ...result, [field]: false }, rawReturns()));
  assert.throws(() => verifyCoverage(manifest, completeRecords(), { ...result, cleanup: 'unqualified' }, rawReturns()));
  for (const raw of [[], [{ ...rawReturns()[0], status: 1 }], [{ ...rawReturns()[0], attempt: { api: 'spawnSync', callerPid: 999 } }], [...rawReturns(), ...rawReturns()]])
    assert.throws(() => verifyCoverage(manifest, completeRecords(), result, raw));
  assert.throws(() => verifyCoverage(manifest, completeRecords(), { ...result, launch: { ...result.launch, args: [cli, '--version'] } }, rawReturns()));
  await checkAdmissionRefusal();
  checkTypecheckBoundary();
  const failureHandlers = await checkNaturalFailureHandlers();
  console.log(`PASS focused causal npm contract: ${entries.length} manifest entries retained; ${failureHandlers} natural failure handlers RED/GREEN; synthetic retry/auth isolation, missing-settings RED, cleanup retention RED, lifecycle/tsc/full-coverage/ambient-mutation negative controls, unchanged production refusal; no actual npm/pretest/test subprocess executed`);
}
module.exports = { run, checkNpmResolution };
if (require.main === module) run().catch(error => { console.error(error?.stack || error); process.exitCode = 1; });
