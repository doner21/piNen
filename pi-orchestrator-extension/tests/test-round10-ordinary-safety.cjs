#!/usr/bin/env node
'use strict';
// Execute complete repaired legacy files against logical process/clock/I/O
// boundaries. This qualification starts no child and writes no actual files.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const ts = require('typescript');
const { scopedLoader } = require('./fixtures/round10-ordinary-safety.cjs');
const { memoryIo } = require('./fixtures/round10-memory-io.cjs');
// Original admission RED, retained verbatim by file/line/reason. These were
// static refusals BEFORE npm/pretest/compiler; never execute unsafe RED bytes.
const retainedAdmissionFindings = [
  ['test-visible-main-legacy-pev-migration.cjs', 31, 'Git mutation boundary'],
  ['test-ssi-ipc-runtime-regressions.cjs', 31, 'generated executable requires explicit logical boundary'],
  ['test-ssi-ipc-runtime-regressions.cjs', 262, 'process-control boundary'],
  ['test-durable-mission-runner.cjs', 35, 'generated executable requires explicit logical boundary'],
  ['test-durable-mission-inspection.cjs', 93, 'generated executable requires explicit logical boundary'],
  ['test-durable-mission-inspection.cjs', 215, 'generated executable requires explicit logical boundary'],
  ['test-durable-mission-tool.cjs', 30, 'generated executable requires explicit logical boundary'],
  ['test-round3-defect-e.cjs', 165, 'OS subprocess deadline'],
  ['test-round3-defect-f.cjs', 42, 'Git mutation boundary'],
  ['test-round3-defect-f.cjs', 152, 'Git mutation boundary'],
  ['test-round3-defect-g.cjs', 39, 'Git mutation boundary'],
  ['test-round3-defect-j.cjs', 44, 'Git mutation boundary'],
  ['test-round3-defect-k.cjs', 42, 'Git mutation boundary'],
  ['test-round3-defect-k.cjs', 44, 'generated executable requires explicit logical boundary'],
  ['test-round4-defect-n.cjs', 47, 'Git mutation boundary'],
  ['test-round4-defect-o.cjs', 90, 'Git mutation boundary'],
  ['test-round4-defect-p.cjs', 42, 'Git mutation boundary'],
  ['test-round5-defect-q.cjs', 101, 'Git mutation boundary'],
  ['test-round5-defect-q.cjs', 150, 'Git mutation boundary'],
  ['test-round5-defect-r.cjs', 64, 'Git mutation boundary'],
  ['test-round6-defect-y.cjs', 145, 'Git mutation boundary'],
  ['test-round7-defect-aa.cjs', 125, 'Git mutation boundary'],
  ['test-round7-defect-ae.cjs', 126, 'Git mutation boundary'],
  ['test-round7-defect-ag.cjs', 55, 'Git mutation boundary'],
  ['test-round7-runtime-state.cjs', 185, 'Git mutation boundary'],
].map(([file, line, reason]) => ({ file: 'tests/' + file, line, reasons: [reason] }));
function checkSafetyAdmission() {
  const fs = require('node:fs'), { createHash } = require('node:crypto');
  const { sourceSafetyBlockers, safetyBlockers } = require('../tools/run-round10-npm.cjs');
  const root = path.resolve(__dirname, '..'), manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
  assert.equal(require('./fixtures/round10-npm-contract.cjs').selectedEntries(manifest).length, 105);
  assert.equal(createHash('sha256').update(JSON.stringify([manifest.scripts.test, manifest.scripts.pretest])).digest('hex'),
    '389d87c07e47d9e30b1aba80af21a52cb77b10f187650c6d269b963cd4946571', 'exact command bytes unchanged');
  assert.equal(retainedAdmissionFindings.length, 25);
  const check = source => sourceSafetyBlockers('tests/arbitrary-renamed-fixture.cjs', source);
  const has = (source, reason) => assert.ok(check(source).some(item => item.reasons.includes(reason)), reason + ': ' + source.slice(-200));
  const integration = "const { createIntegrationBoundary } = require('./fixtures/round10-integration-boundary.cjs'); const boundary = createIntegrationBoundary();";
  const git = "const { GitBoundary } = require('./fixtures/round10-git-boundary.cjs'); const fixture = new GitBoundary(); function git(...args) { return fixture.run(cwd, ...args).trim(); } git('commit');";
  assert.deepEqual(check(git), []);
  for (const source of [
    git.replace('round10-git-boundary.cjs', 'unproven.cjs'),
    git.replace('const fixture', 'let fixture') + 'fixture = nativeGit;',
    git + 'fixture.run = nativeRun;',
    git + 'const alias = fixture; alias.run = nativeRun;',
    git + 'Object.assign(fixture, { run: nativeRun });',
    git.replace("git('commit');", "function scope(fixture) { function git(...args) { return fixture.run(cwd, ...args); } git('commit'); }"),
    git.replace('new GitBoundary()', 'nativeGit'),
    "function require() { return nativeModule; } " + git,
    git.replace("git('commit');", "function scope(git) { git('commit'); }"),
    integration + "const {spawnSync}=require('node:child_process'); const git=(...args)=>spawnSync('git',args);git('commit');",
    integration + "const b=createIntegrationBoundary({git:nativeGit});function git(...args){return b.git.run(cwd,...args);}git('commit');",
    integration + "const cp={spawnSync:boundary.spawnSync};cp.spawnSync=nativeSpawn;const git=(...args)=>cp.spawnSync('git',args);git('commit');",
  ]) has(source, 'Git mutation boundary');
  // Each actual false-positive Git file is admitted structurally; removing its
  // proven fixture import restores every retained mutation refusal in that file.
  for (const file of new Set(retainedAdmissionFindings.filter(item => item.reasons[0] === 'Git mutation boundary').map(item => item.file))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.deepEqual(sourceSafetyBlockers(file, source), [], file);
    const unbound = source.replaceAll('round10-integration-boundary.cjs', 'unproven-integration.cjs').replaceAll('round10-git-boundary.cjs', 'unproven-git.cjs');
    const expected = retainedAdmissionFindings.filter(item => item.file === file && item.reasons[0] === 'Git mutation boundary').length;
    assert.equal(sourceSafetyBlockers(file, unbound).filter(item => item.reasons.includes('Git mutation boundary')).length, expected, file);
  }
  const worker = fs.readFileSync(path.join(__dirname, 'test-round3-defect-k.cjs'), 'utf8');
  assert.deepEqual(check(worker), [], 'existing logical generated timer is not an OS timer');
  for (const source of [worker.replace('boundary.load(', 'nativeLoader('),
    worker.replace('const extension = boundary.load(', 'const ignored = boundary.load(path.join(ROOT, "src", "index.ts")); const extension = jiti('), worker.replace('process.env.PI_CLI_PATH = worker;', 'process.env.PI_CLI_PATH = worker; worker = otherFile;'),
    worker.replace('process.env.PI_CLI_PATH = worker;', 'process.env.PI_CLI_PATH = worker; nativeSpawn(worker);'),
    worker.replace('process.env.PI_CLI_PATH = worker;', 'process.env.PI_CLI_PATH = worker; require("node:child_process").spawn(worker);'),
    worker.replace('setTimeout(() => {', 'process.exit(0); setTimeout(() => {')]) {
    has(source, 'generated executable requires explicit logical boundary');
  }
  // Genuinely unsafe original shapes stay RED without launching them. Their
  // repaired paths are exercised separately under denyRealCapabilities.
  for (const source of ["fs.writeFileSync(worker, 'process.exit(0)');", "fs.writeFileSync(validator, 'process.exit(2)');"])
    has(source, 'generated executable requires explicit logical boundary');
  has('process.exit(1);', 'process-control boundary');
  has('setTimeout(callback, 5);', 'unscoped clock boundary');
  has('cp.spawnSync(node, args, { timeout: 90000 });', 'OS subprocess deadline');
  assert.deepEqual(check('cp.spawnSync(node,args,{timeout:null});'), []);
  assert.deepEqual(safetyBlockers(root, manifest), [], 'all105 reviewed entries admitted; no entry skipped or executed');
  console.log('PASS admission: retained25 RED; scoped Git/generated-worker causal guards; reviewed105/test/pretest; safetyBlockers=[]');
}
async function checkNpmProbeBoundary() {
  const fs = require('node:fs'), vm = require('node:vm');
  const root = path.resolve(__dirname, '..');
  const scratch = path.join(path.parse(root).root, 'synthetic-npm-probe');
  const preparedRoot = path.join(scratch, 'copy/pi-orchestrator-extension');
  const frozen = path.join(path.parse(root).root, 'synthetic-npm-frozen');
  const cli = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const files = new Map(), launches = [], validations = [];
  let cleanup = 'qualified', sequence = 0, pretestRecords = false, corruptPretest, rawCompilerStatus = true, rawCaller = 125, rawStatus = 0;
  const authorities = [];
  const realpathSync = value => value; realpathSync.native = realpathSync;
  const fixtureFs = { ...fs, realpathSync,
    lstatSync: value => ({ isSymbolicLink: () => false, isFile: () => /\.[a-z]+$/.test(value), nlink: 1 }),
    existsSync: () => true, mkdirSync() {}, rmSync() {},
    mkdtempSync: prefix => prefix + (++sequence),
    writeFileSync: (file, bytes) => files.set(file, Buffer.from(bytes)),
    readdirSync: directory => directory.endsWith(path.sep + 'accounting')
      ? (rawCompilerStatus ? ['raw-125-' + launches.length.toString(16).padStart(32, '0') + '.jsonl'] : []) : ['123.jsonl'],
    readFileSync(file, encoding) {
      if (files.has(file)) return encoding ? files.get(file).toString(encoding) : files.get(file);
      if (path.basename(file).startsWith('raw-125-')) return [
        { kind: 'raw-attempt', attemptId: 'synthetic-compiler', api: 'spawnSync', callerPid: rawCaller },
        { kind: 'raw-return', attemptId: 'synthetic-compiler', pid: 126, status: rawStatus, failed: false },
      ].map(event => JSON.stringify(event)).join('\n');
      if (file === path.join(scratch, 'prepared.json')) return JSON.stringify({ copy: path.join(scratch, 'copy') });
      if (file.endsWith(path.sep + '123.jsonl')) {
        if (!pretestRecords) return JSON.stringify({ kind: 'process-entry', role: 'npm', pid: 123, tick: '1', args: ['--version'] });
        let records = [
          { kind: 'process-entry', role: 'npm', pid: 123, args: ['run', 'pretest'] },
          { kind: 'process-entry', role: 'npm', pid: 124, args: ['run', 'typecheck:next'] },
          { kind: 'process-entry', file: 'tests/typecheck-next.cjs', pid: 125 },
          { kind: 'spawn-attempt', pid: 125, attemptId: 'observed-compiler', executable: process.execPath, cwd: preparedRoot,
            args: [path.join(frozen, 'node_modules/typescript/lib/tsc.js'), '-p', path.join(scratch, 'product-typecheck.json'), '--typeRoots', path.join(frozen, 'node_modules/@types')] },
          { kind: 'process-entry', role: 'typescript', pid: 126, ppid: 125,
            executable: process.execPath, entry: path.join(frozen, 'node_modules/typescript/lib/tsc.js'),
            file: path.relative(preparedRoot, path.join(frozen, 'node_modules/typescript/lib/tsc.js')),
            args: ['-p', path.join(scratch, 'product-typecheck.json'), '--typeRoots', path.join(frozen, 'node_modules/@types')] },
          { kind: 'spawn-return', pid: 125, attemptId: 'observed-compiler', childPid: 126, status: 0, signal: null, failed: false },
          { kind: 'process-complete', file: 'tests/typecheck-next.cjs', pid: 125, code: 0 },
          { kind: 'process-complete', role: 'typescript', pid: 126, code: 0 },
        ];
        if (corruptPretest) records = corruptPretest(records);
        return records.map((record, index) => JSON.stringify({ ...record, tick: String(index + 1) })).join('\n');
      }
      if (file.startsWith(preparedRoot + path.sep)) return fs.readFileSync(path.join(root, path.relative(preparedRoot, file)), encoding);
      throw Error('UNEXPECTED_PROBE_READ: ' + file);
    },
  };
  const environment = { npm_config_ignore_scripts: 'true', ROUND9_OWNED_RUNTIME: scratch };
  const fixtureModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'tools/run-round10-npm.cjs'), 'utf8'), {
    __dirname: path.join(preparedRoot, 'tools'), module: fixtureModule, Buffer,
    process: { execPath: process.execPath, env: environment, pid: 100 },
    require(name) {
      if (name === 'node:fs') return fixtureFs;
      if (name === './round9-runtime.cjs') return {
        validateNpmCli(value) { validations.push(value); assert.equal(value, cli, 'NPM_INSTALLATION_BINDING_REQUIRED'); },
        createLifecycleAuthority(request) { authorities.push(request); return { privateKey: 'synthetic-private-key', close() {} }; },
      };
      if (name === './qualification-roots.cjs') return { parent: path.dirname(scratch), frozen, ownedRuntime: value => assert.equal(value, scratch) };
      if (name.startsWith('../tests/')) return require(path.join(root, name.slice(3)));
      return require(name);
    },
  });
  const accountant = { childPreload: path.join(preparedRoot, 'tests/fixtures/round10-ordinary-accounting.cjs'),
    async launch(request) { launches.push(request); return { code: 0, signal: null, pid: 123, cleanup }; } };
  const options = { scratch, npmCli: cli, accountant };
  const probe = await fixtureModule.exports.runNpmVersion(options);
  assert.equal(probe.fullCoverage, false); assert.equal(probe.selectedTests, 0);
  assert.equal(probe.pretest, 'unexecuted'); assert.equal(probe.compiler, 'unexecuted');
  assert.deepEqual(Array.from(launches[0].args), [cli, '--version']);
  assert.equal(launches[0].options.env.ROUND10_NPM_CLI, cli);
  assert.equal(launches[0].options.env.npm_config_ignore_scripts, 'false');
  assert.equal(environment.npm_config_ignore_scripts, 'true');
  assert.equal(environment.ROUND10_NPM_CLI, undefined);
  await assert.rejects(fixtureModule.exports.runOwnedNpm(options), undefined, 'version records cannot qualify real npm test');
  assert.deepEqual(Array.from(launches[1].args), [cli, 'test']);
  cleanup = 'unqualified';
  await assert.rejects(fixtureModule.exports.runNpmVersion(options), /NPM_PROBE_SETTLEMENT_UNQUALIFIED/);
  assert.ok([...files.keys()].some(file => file.endsWith('result.json')), 'failed/unqualified result retained');
  const before = launches.length;
  await assert.rejects(fixtureModule.exports.runNpmVersion({ ...options, npmCli: path.join(scratch, 'forged/npm-cli.js') }), /NPM_INSTALLATION_BINDING_REQUIRED/);
  assert.equal(launches.length, before, 'mismatch refused before creation');
  assert.equal(validations.length, 4, 'probe and full launch share CLI validation');
  cleanup = 'qualified'; pretestRecords = true;
  const pretest = await fixtureModule.exports.runNpmPretest(options);
  assert.equal(pretest.fullCoverage, false); assert.equal(pretest.selectedTests, 0);
  assert.equal(pretest.compiler, 'passed'); assert.equal(pretest.nestedNpmPid, 124);
  assert.deepEqual(Array.from(launches.at(-1).args), [cli, 'run', 'pretest']);
  assert.equal(launches.at(-1).options.env.ROUND10_NPM_LIFECYCLE_KEY, 'synthetic-private-key');
  assert.equal(launches[0].options.env.ROUND10_NPM_LIFECYCLE_KEY, undefined, 'version probe has no lifecycle signing key');
  assert.equal(environment.ROUND10_NPM_LIFECYCLE_KEY, undefined);
  assert.equal(authorities.length, 2, 'full test and bounded pretest share authority setup');
  for (const mutate of [
    records => records.filter(record => record.pid !== 124),
    records => records.filter(record => record.role !== 'typescript'),
    records => records.map(record => record.role === 'typescript' ? { ...record, code: 1 } : record),
    records => records.concat({ kind: 'test-entry', pid: 130 }),
    records => records.map(record => record.kind === 'process-entry' && record.role === 'typescript' ? { ...record, file: 'forged/tsc.js' } : record),
    records => records.map(record => record.kind === 'process-entry' && record.role === 'typescript' ? { ...record, args: [] } : record),
  ]) {
    corruptPretest = mutate;
    await assert.rejects(fixtureModule.exports.runNpmPretest(options));
  }
  rawCompilerStatus = true;
  corruptPretest = records => records.filter(record => !(record.kind === 'process-complete' && record.role === 'typescript'));
  const rawProbe = await fixtureModule.exports.runNpmPretest(options);
  assert.match(rawProbe.compilerStatusEvidence, /raw-125-/);
  rawCaller = 999;
  await assert.rejects(fixtureModule.exports.runNpmPretest(options), /RAW_JOURNAL_CALLER_REQUIRED/);
  rawCaller = 125; rawStatus = 1;
  await assert.rejects(fixtureModule.exports.runNpmPretest(options));
  rawStatus = 0; rawCompilerStatus = false;
  await assert.rejects(fixtureModule.exports.runNpmPretest(options), /independent raw compiler return required/);
  rawCompilerStatus = true; corruptPretest = undefined;
  await assert.rejects(fixtureModule.exports.runOwnedNpm(options), undefined, 'pretest records cannot qualify all105');
  await assert.rejects(fixtureModule.exports.runOwnedNpm({ ...options, probeVersion: true, probePretest: true }), /NPM_PROBE_MODE_REQUIRED/);
  console.log('PASS simulated bounded pretest: real-launch admission, exact run pretest args, nested/compiler/suite-exclusion controls, never full coverage');
  console.log('PASS simulated production npm driver: version-only args/binding, unchanged parent policy, strict full coverage, mismatch and unqualified-cleanup refusals');
}
async function checkPreparedOwnershipBinding() {
  const fs = require('node:fs'), { createHash } = require('node:crypto');
  const runtime = require('../tools/round9-runtime.cjs');
  const scratch = path.resolve(path.parse(__dirname).root, 'logical-ownership-binding');
  const candidate = path.resolve(path.parse(__dirname).root, 'logical-ownership-candidate');
  const root = path.join(scratch, 'copy/pi-orchestrator-extension');
  const config = { parent: path.dirname(scratch), frozen: path.resolve(path.parse(scratch).root, 'logical-frozen'), inputs: path.resolve(path.parse(scratch).root, 'logical-inputs') };
  const actual = path.resolve('C:/Users/you/pi-orch-round10/pi-orchestrator-extension');
  const files = new Map(), baseline = {}, actualBaseline = {};
  const put = (file, bytes) => files.set(file, Buffer.from(bytes));
  for (const name of ['tools/round9-runtime.cjs', 'tests/fixtures/round10-ordinary-accounting.cjs', 'src/worker-ownership.ts', 'src/process-generation.ts', 'src/process-inventory.cjs', 'src/substrate.ts']) {
    const bytes = Buffer.from('logical unchanged source: ' + name), relative = 'pi-orchestrator-extension/' + name;
    put(path.join(root, name), bytes); put(path.join(candidate, relative), bytes);
    baseline[relative] = createHash('sha256').update(bytes).digest('hex'); actualBaseline[relative] = baseline[relative];
    if (name.startsWith('src/')) put(path.join(actual, name), bytes);
  }
  put(path.join(scratch, 'prepared.json'), JSON.stringify({ candidate, copy: path.join(scratch, 'copy') }));
  put(path.join(config.inputs, 'source-baseline.json'), JSON.stringify(baseline));
  put(path.join(config.inputs, 'actual-workspace-baseline.json'), JSON.stringify(actualBaseline));
  let linked, hardlinked, noncanonical, loads = 0;
  const realpathSync = value => value === noncanonical ? value + '-copied' : value; realpathSync.native = realpathSync;
  const filesystem = { realpathSync, existsSync: file => files.has(file),
    lstatSync: file => ({ isSymbolicLink: () => file === linked, isFile: () => files.has(file), nlink: file === hardlinked ? 2 : 1 }),
    readFileSync(file) { if (!files.has(file)) throw Error('MISSING_BINDING_FILE'); return files.get(file); } };
  const api = { spawnOwnedWorker() { throw Error('NO_NATIVE_ACQUISITION_IN_LOGICAL_CONTROL'); }, activateOwnedWorker() {} };
  const accounting = { ACTUAL: actual, loadProduction() { loads++; return api; } };
  const options = { runtime: path.join(root, 'tools/round9-runtime.cjs'), config, filesystem, accounting };
  const bind = () => runtime.createPreparedOwnershipBinding(options);
  const binding = bind();
  assert.equal(binding.get(), api); assert.equal(binding.get(), api); assert.equal(loads, 1, 'existing production API reused, not a second tracker');
  assert.equal(binding.cache()[binding.file.replaceAll('\\', '/')].exports, api, 'Jiti resolved cache works even when moduleCache:false');
  assert.throws(() => binding.authenticateURL(undefined), /OWNERSHIP_UNTRUSTED_IMPORTER/);
  assert.throws(() => binding.authenticate(path.join(scratch, 'untrusted.ts')), /OWNERSHIP_UNTRUSTED_IMPORTER/);
  assert.throws(() => runtime.createPreparedOwnershipBinding({ ...options, accounting: { ...accounting, ACTUAL: path.join(scratch, 'copied-api') } }), /OWNERSHIP_ACTUAL_ROOT_REQUIRED/);
  assert.throws(() => runtime.createPreparedOwnershipBinding({ ...options, runtime: path.join(root, 'copied-runtime.cjs') }), /OWNERSHIP_PREPARED_RUNTIME_REQUIRED/);
  for (const file of [binding.file, path.join(candidate, 'pi-orchestrator-extension/src/worker-ownership.ts'), path.join(actual, 'src/process-generation.ts')]) {
    const before = files.get(file); put(file, 'logical drift, no protected source mutated');
    assert.throws(() => binding.get(), /OWNERSHIP_SOURCE_DRIFT/, 'warm binding must refuse new drift'); files.set(file, before);
  }
  const metadata = path.join(scratch, 'prepared.json'), saved = files.get(metadata); files.delete(metadata);
  assert.throws(bind, /MISSING_BINDING_FILE/); assert.throws(() => binding.get(), /MISSING_BINDING_FILE/); files.set(metadata, saved);
  put(metadata, JSON.stringify({ candidate, copy: path.join(scratch, 'copied-root') }));
  assert.throws(bind, /OWNERSHIP_PREPARED_COPY_REQUIRED/); assert.throws(() => binding.get(), /OWNERSHIP_PREPARED_COPY_REQUIRED/); files.set(metadata, saved);
  linked = path.join(root, 'src'); assert.throws(bind, /NPM_PHYSICAL_PATH_REQUIRED/); linked = undefined;
  hardlinked = binding.file; assert.throws(bind, /NPM_PHYSICAL_PATH_REQUIRED/); hardlinked = undefined;
  noncanonical = binding.file; assert.throws(bind, /NPM_CANONICAL_PATH_REQUIRED/); noncanonical = undefined;
  assert.equal(loads, 1, 'all logical refusals precede any additional production API load/acquisition');
  // Actual Node/Jiti resolution, not a fake worker or ownership grant. Loading
  // the unchanged API starts no observer; only production launch can own a job.
  const direct = require('../src/worker-ownership.ts');
  assert.equal(direct.spawnOwnedWorker, runtime.preparedOwnershipAPI().spawnOwnedWorker);
  const imported = await import(require('node:url').pathToFileURL(path.join(__dirname, '../src/worker-ownership.ts')).href);
  assert.equal(imported.spawnOwnedWorker, direct.spawnOwnedWorker);
  const jiti = require('jiti').createJiti(__filename, { moduleCache: false, fsCache: false });
  assert.equal(jiti(path.join(__dirname, '../src/worker-ownership.ts')).spawnOwnedWorker, direct.spawnOwnedWorker);
  assert.throws(() => require('node:module').createRequire(__filename)('../src/worker-ownership.ts'), /OWNERSHIP_UNTRUSTED_IMPORTER/);
  assert.throws(() => require('jiti').createJiti(path.join(__dirname, '../../../untrusted.cjs')), /OWNERSHIP_UNTRUSTED_IMPORTER|ENOENT/);
  for (const override of [{ alias: { './worker-ownership': path.join(scratch, 'copy.ts') } }, { virtualModules: { './worker-ownership': api } }]) {
    assert.throws(() => require('jiti').createJiti(__filename, override), /OWNERSHIP_BINDING_OVERRIDE_REFUSED/);
  }
  assert.throws(() => require(path.join(actual, 'src/worker-ownership.ts')), /OWNERSHIP_BINDING_TARGET_REQUIRED/);
  // The exceptional frozen creator is NOT an extra ownership importer. Its
  // pinned executing scripts and actual loaded CJS parent are jointly needed.
  const sdkRoot = path.join(config.frozen, 'node_modules');
  const names = ['@earendil-works/pi-coding-agent/dist/core/extensions/loader.js', '@earendil-works/pi-coding-agent/dist/core/extensions/jiti-loader.js', 'jiti/lib/jiti.cjs', 'jiti/dist/jiti.cjs'];
  const sdkFiles = names.map(name => path.join(sdkRoot, name));
  for (const [i, file] of sdkFiles.entries()) put(file, fs.readFileSync(path.join(runtime.modules, names[i])));
  const parent = { filename: sdkFiles[2] }, cached = file => file === parent.filename ? parent : undefined;
  const sdkOptions = { root: sdkRoot, filesystem, cached };
  const sdk = runtime.createSdkJitiAdmission(sdkOptions);
  const sites = [sdkFiles[2], sdkFiles[0]].map(file => ({ file, hash: createHash('sha256').update(files.get(file)).digest('hex'), eval: false }));
  const url = file => require('node:url').pathToFileURL(file).href;
  const admit = () => sdk.authenticate(sdkFiles[0], sites, parent);
  assert.throws(admit, /OWNERSHIP_SDK_LOAD_REQUIRED/, 'no authority from an unobserved/warm module');
  for (const file of sdkFiles) sdk.observe(url(file));
  assert.doesNotThrow(admit, 'only the supported loaded creator and bridge are admitted');
  assert.throws(() => binding.authenticate(sdkFiles[0]), /OWNERSHIP_UNTRUSTED_IMPORTER/, 'SDK exception never expands ownership API import authority');
  assert.throws(() => sdk.authenticate(sdkFiles[0], sites, { ...parent }), /OWNERSHIP_UNTRUSTED_IMPORTER/, 'synthetic createRequire parent is not the loaded module');
  for (const source of [path.join(sdkRoot, 'arbitrary.js'), path.join(scratch, 'node_modules', names[0]), path.join(scratch, 'copied-loader.js')])
    assert.throws(() => sdk.authenticate(source, sites, parent), /OWNERSHIP_UNTRUSTED_IMPORTER/);
  for (const change of [{ file: path.join(scratch, 'fake-loader.js') }, { hash: 'forged executing bytes' }, { eval: true }]) {
    const forged = [sites[0], { ...sites[1], ...change }];
    assert.throws(() => sdk.authenticate(sdkFiles[0], forged, parent), /OWNERSHIP_UNTRUSTED_IMPORTER/);
  }
  for (const file of sdkFiles) {
    const savedBytes = files.get(file); put(file, 'drift after warm admission');
    assert.throws(admit, /OWNERSHIP_SDK_SOURCE_DRIFT/); files.set(file, savedBytes);
    linked = file; assert.throws(admit, /NPM_PHYSICAL_PATH_REQUIRED/); linked = undefined;
    hardlinked = file; assert.throws(admit, /NPM_PHYSICAL_PATH_REQUIRED/); hardlinked = undefined;
    noncanonical = file; assert.throws(admit, /NPM_CANONICAL_PATH_REQUIRED/); noncanonical = undefined;
  }
  assert.doesNotThrow(admit);
  const installedCreator = path.join(runtime.modules, names[0]);
  const realJiti = require('jiti').createJiti;
  const sdkLoader = await import(url(installedCreator));
  const guard = path.resolve(__dirname, '../src/worker-execution-constraints.ts');
  const loadedGuard = await sdkLoader.loadExtensions([guard], path.resolve(__dirname, '..'));
  assert.deepEqual(loadedGuard.errors, [], 'genuine installed SDK creator loads the unchanged production guard');
  assert.equal(loadedGuard.extensions.length, 1);
  assert.equal(loadedGuard.extensions[0].resolvedPath, guard);
  assert.ok(loadedGuard.extensions[0].handlers.has('tool_call'), 'the real factory ran; no reported readiness substitution');
  assert.throws(() => realJiti(url(installedCreator)), /OWNERSHIP_UNTRUSTED_IMPORTER|OWNERSHIP_SDK_LOAD_REQUIRED/);
  assert.throws(() => require('node:module').createRequire(installedCreator)('jiti').createJiti(url(installedCreator)), /OWNERSHIP_UNTRUSTED_IMPORTER|OWNERSHIP_SDK_LOAD_REQUIRED/);
  // vm.Script can forge a non-eval stack filename, but not its executing hash.
  assert.throws(() => require('node:vm').runInNewContext('createJiti(id)', { createJiti: realJiti, id: url(installedCreator) }, { filename: installedCreator }), /OWNERSHIP_UNTRUSTED_IMPORTER|OWNERSHIP_SDK_LOAD_REQUIRED/);
  for (const override of [{ alias: { './worker-ownership': 'forged' } }, { virtualModules: { './worker-ownership': api } }])
    assert.throws(() => realJiti(url(installedCreator), override), /OWNERSHIP_UNTRUSTED_IMPORTER|OWNERSHIP_SDK_LOAD_REQUIRED/);
  console.log('PASS SDK creator causal controls: pinned physical/executing bytes, observed load, genuine parent; forged/copied/link/drift/override/warm refusals; no native acquisition');
  console.log('PASS prepared ownership binding: actual Node require/import/Jiti share unchanged ACTUAL API; logical missing/wrong/copied/untrusted/drift/link refusals before acquisition');
}
async function run() {
  checkSafetyAdmission();
  await checkPreparedOwnershipBinding();
  await checkNpmProbeBoundary();
  for (const file of ['test-durable-mission-foundations.cjs', 'test-durable-mission-rpc-worker.cjs']) {
    const memory = memoryIo();
    const loader = scopedLoader({ mocks: { 'node:fs': memory.api, 'node:os': { ...os, tmpdir: () => memory.root }, typescript: ts } });
    await loader.load(path.join(__dirname, file)).run();
    memory.assertClosed();
    assert.equal(memory.nodes.size, 1, `${file}: all logical temporary storage removed`);
  }
  await require('./test-child-launch-protocol.cjs').run();
  const { fakePiBoundary } = require('./fixtures/round10-fake-pi-boundary.cjs');
  const memory = memoryIo(), workspace = path.join(memory.root, 'fake-workspace');
  memory.api.mkdirSync(workspace);
  const hang = fakePiBoundary({ args: ['--provider', 'hangprov'], cwd: workspace, filesystem: memory.api });
  assert.deepEqual(hang.pendingProviders, ['hangprov']);
  assert.equal(hang.clock.pending, 0, 'pending provider has no timer or native handle');
  const bad = fakePiBoundary({ args: ['--provider', 'badprov'], cwd: workspace, filesystem: memory.api });
  assert.equal(bad.process.exitCode, 1); assert.match(bad.errors.join(''), /rate_limit_error/);
  const delayed = fakePiBoundary({ cwd: workspace, prompt: 'VISIBLE_MAIN_CRITERION_VERIFICATION', env: { FAKE_PI_VISIBLE_VERIFY_DELAY_MS: '20' }, filesystem: memory.api });
  assert.equal(delayed.output.length, 0); delayed.clock.advance(19); assert.equal(delayed.output.length, 0);
  delayed.clock.advance(1); assert.ok(delayed.output.join('').includes('agent_end')); assert.equal(delayed.clock.pending, 0);
  fakePiBoundary({ cwd: workspace, prompt: 'Plan the following task', env: { FAKE_PI_PLAN_STYLE: 'impl-1-ws-nul-diagnostic' }, filesystem: memory.api });
  assert.ok(memory.api.existsSync(path.join(workspace, 'NUL')), 'reserved name exists only in virtual namespace');
  memory.api.rmSync(workspace, { recursive: true, force: true }); memory.assertClosed();
  console.log('PASS ordinary deterministic qualification: foundations/RPC/launch protocol/fake-pi assertions; logical processes/clocks only, no native cleanup claim');
}
module.exports = { run, checkSafetyAdmission, checkNpmProbeBoundary, checkPreparedOwnershipBinding, retainedAdmissionFindings };
if (require.main === module) run().catch(error => { console.error(error?.stack || error); process.exitCode = 1; });
