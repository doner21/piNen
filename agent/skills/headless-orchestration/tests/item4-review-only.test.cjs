'use strict';
// One finite offline check. Reuse the shipped supplied-plan world seam, NOT its
// test groups/old fixtures. All orchestration bodies under test are production.
// No argv, disk writes, SDK, process/network/service execution or seeded coder.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { stripTypeScriptTypes, syncBuiltinESMExports } = require('node:module');
const { pathToFileURL } = require('node:url');
const { EventEmitter } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
// Separate in-memory live source/workspace, as stock config admission requires.
// No directory is allocated and source reads still use the admitted checkout.
const sourceRoot = path.resolve('C:/item4-virtual-live-source');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-review-only-baseline/';
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const deny = () => { throw Error('REAL_EFFECT_DENIED'); };
for (const k of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) require('node:child_process')[k] = deny;
require('node:worker_threads').Worker = class { constructor() { deny(); } };
require('node:net').connect = require('node:net').createConnection = deny;
for (const k of ['node:http','node:https']) require(k).get = require(k).request = deny;
globalThis.fetch = deny; syncBuiltinESMExports();
const binding = require('../../../extensions/lib/l2-request-binding.cjs');
const policy = require('../../../extensions/lib/headless-patterns.cjs');
const current = require('../../../extensions/lib/setup-check.cjs');
const freshness = require('../../../extensions/lib/runtime-freshness.cjs');
const redactor = require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const sanitizeWorkerValue = v => redactor.sanitizeWorkerValue(plain(v));
const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
  input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
const brief = 'Complete immutable authority — café 雪 ✓ 🚀.\r\nAcceptance and exclusions remain binding.\nNo history, retries or extra scope.\nEND authority.\n';
const artifact = 'agent/extensions/lib/headless-patterns.cjs';
const test = 'agent/skills/headless-orchestration/tests/item4-review-only.test.cjs';
const checks = [{ id: 'scope', requirement: 'Independently inspect the named policy against the complete owner authority 雪.', references: [artifact] }];
const publicRequest = { level: 2, pattern: 'review-only-v1', task: brief, cwd: root, sourceRoot, writeSet: [artifact, test], evidenceRoots: [], reviewChecks: checks };
const intent = binding.acceptComposition(undefined, 2, false, publicRequest);
const base = { ...publicRequest, publicModels: models, compositionIntent: intent, requestedHelpers: intent.helpers };
const requestedHelpers = binding.requestedHelpers().slice(1); // Ordinary compatibility control only.
const syntheticRuntime = { state: 'live', selection: 'default-live', observedAt: '2026-11-08T00:00:05Z', cli: '/fixture/cli.js', sourceRoot,
  packageRoot: '/fixture/sdk', piVersion: '0.87.1', orchestratorVersion: '10.4', revision: '8'.repeat(40), cliSha256: 'a'.repeat(64), sdkSha256: 'b'.repeat(64),
  sourceSha256: 'c'.repeat(64), dependencies: { 'pi-ai': { version: '0.87.1', sha256: 'd'.repeat(64) } }, frozenReason: null, errors: [] };
const importsOff = text => text.replace(/^import .*?;\r?\n/gm, '').replace('const require = createRequire(import.meta.url);', '')
  .replace(/^export /gm, '').replace(/^if \(process\.argv\[1\].*$/m, '');
// Whole unchanged production admission bodies: no copied command algorithm or
// predicate replacement. Only filesystem/runtime/shared-selection effects are
// inert; production still decides root separation, command and normal controls.
const launchSource = read(scripts + 'launch.mjs');
const admissionSource = launchSource.slice(launchSource.indexOf('const inside ='), launchSource.indexOf('/** Bootstrap publication'))
  + launchSource.slice(launchSource.indexOf('export function validateConfig('), launchSource.indexOf('/** Explicitly supplied material'));
function commandAdmission(vfs, admissions) {
  const context = { path, process: { execPath: process.execPath },
    fs: { ...vfs, lstatSync: () => ({ isSymbolicLink: () => false, isFile: () => true, nlink: 1 }),
      statSync: () => ({ isFile: () => true }), realpathSync: { native: p => path.resolve(p) } },
    validateSharedSelection(cfg) {
      assert.equal(cfg.credentialRenewalOwner, 'shared-login-service'); assert.equal(cfg.sharedLoginDir, '/fixture/shared');
    },
    validateRuntimeFreshness(cfg) {
      assert.equal(cfg.frozenRoot, sourceRoot); assert.deepEqual(plain(cfg.runtimeFreshness), plain(syntheticRuntime));
      return plain(syntheticRuntime);
    }, validateIsolatedLogin: deny };
  vm.runInNewContext(admissionSource.replace(/^export /gm, '') + '\nthis.validate=validateConfig;', context);
  return configFile => {
    try {
      const result = context.validate(configFile, { requireLogin: false });
      admissions.push({ status: 'PASS', configFile }); return result;
    } catch (e) { admissions.push({ status: 'FAIL', configFile, code: e.message }); throw e; }
  };
}
// Reuse the existing finite transport/preparation/entry seam verbatim apart
// from import/effect boundaries and exposing observations. Never run its groups.
const priorSeam = read(scripts.replace('scripts/', 'tests/') + 'item4-supplied-plan.test.cjs');
let worldSource = priorSeam.slice(priorSeam.indexOf('async function world('), priorSeam.indexOf('// Synthetic, explicitly typed'));
assert.ok(worldSource.startsWith('async function world('));
worldSource = worldSource
  .replace('const requests = [], reports = [],', 'const admissions = []; const requests = [], reports = [],')
  .replace('fs.readFileSync(from, \'utf8\')', "fs.readFileSync(from.startsWith(sourceRoot + path.sep) ? path.join(root, path.relative(sourceRoot, from)) : from, 'utf8')")
  .replace('validateConfig: () => { preparedChecks.push(\'config\'); }', "validateConfig: file => { preparedChecks.push('config'); return commandAdmission(vfs, admissions)(file); }")
  .replace('publicLiveRoot: () => root', 'publicLiveRoot: () => sourceRoot')
  .replace('task: brief, cwd: root, sourceRoot: root,', 'task: brief, cwd: root, sourceRoot,')
  .replace("if (id.endsWith('setup-check.cjs')) return library;", "if (id.endsWith('headless-patterns.cjs')) return policy; if (id.endsWith('setup-check.cjs')) return library;")
  .replace("if (id.endsWith('l2-request-binding.cjs')) return binding;", "if (id.endsWith('headless-patterns.cjs')) return policy; if (id.endsWith('l2-request-binding.cjs')) return binding;")
  .replace("if (id.endsWith('l2-request-binding.cjs')) return binding;\n      if (id.endsWith('streaming-redactor.cjs'))", "if (id.endsWith('headless-patterns.cjs')) return policy; if (id.endsWith('l2-request-binding.cjs')) return binding;\n      if (id.endsWith('streaming-redactor.cjs'))")
  .replace("const entry = read('agent/extensions/headless-coordinator/index.ts').replace", "if (options.oldProducer) delete api.patternContract;\n  const entry = (options.entrySource || read('agent/extensions/headless-coordinator/index.ts')).replace")
  .replace("id.endsWith('l2-request-binding.cjs') ? binding :", "id.endsWith('l2-request-binding.cjs') ? (options.entryBinding || binding) :")
  .replace('const canonical = tool.prepareArguments(args);', 'const canonical = tool.prepareArguments(args); if (options.mutate) options.mutate(canonical);')
  .replace('return { run, files, requests, reports,', 'return { producer, admissions, validateConfig: commandAdmission(vfs, admissions), run, files, requests, reports,');
const worldGlobals = { require, assert, fs, path, vm, root, sourceRoot, commandAdmission, scripts, read, plain, deny, binding, policy, current, freshness,
  models, base, requestedHelpers, brief, syntheticRuntime, importsOff, sanitizeWorkerValue, performance, Buffer, process, pathToFileURL,
  EventEmitter, randomUUID, structuredClone, stripTypeScriptTypes, queueMicrotask };
// Normal CJS realm preserves the seam's existing absolute dynamic imports;
// nested production bodies still use its original inert VM effect boundaries.
const world = Function(...Object.keys(worldGlobals), 'return (' + worldSource + ');')(...Object.values(worldGlobals));
const runReview = (w, action = 'launch', overrides = {}) => w.run(action, { ...plain(publicRequest), requestedHelpers: undefined, plan: undefined, ...overrides });
const valid = (rows = checks) => ({ schemaVersion: 1, verdict: 'PASS', findings: rows.map(c => ({ checkId: c.id, verdict: 'PASS', reason: 'Concrete independent assessment.', citations: [artifact + ':1'] })) });
// Standard receipts use the REAL collector/project/reference/facts validators;
// only physical filesystem observations are inert. No outputs are materialized.
function standardModule() {
  const module = { exports: {} };
  const scopedRequire = id => {
      if (id === './runtime-freshness.cjs') return { ...freshness, physical: p => p };
      if (id === 'node:fs') return { statSync: () => ({ isFile: () => true, isDirectory: () => true }) };
      return id.startsWith('node:') ? require(id) : require(path.resolve(root, 'agent/extensions/lib', id));
  };
  // Same JS realm as the real composed host/producer; no foreign-prototype
  // accommodation in the bounded-JSON validators under test.
  Function('require', 'module', 'exports', read('agent/extensions/lib/standard-test-operations.cjs'))(scopedRequire, module, module.exports);
  return module.exports;
}
const standard = standardModule();
function receipts(role, closed) {
  const member = { pid: 123, parentPid: 122, born: '2026-11-08T00:00:01.0000000Z' };
  const observer = { pid: 122, parentPid: 121, born: '2026-11-08T00:00:00.0000000Z' };
  const launchId = 'fixture-' + role, phaseId = 'in_memory:' + launchId;
  const processTree = { schemaVersion: 1, ownership: 'windows-job-v1', launchId, phaseId, rootPid: 123, rootBorn: member.born,
    observedAt: '2026-11-08T00:00:05Z', members: [member], survivors: closed ? [] : [member], unknown: [], status: closed ? 'clean' : 'unknown',
    nativeJob: { schemaVersion: 1, launchId, phaseId, attemptId: launchId, root: member, observer, sequence: 1, active: closed ? 0 : 1, total: 1,
      rootClosed: closed, empty: closed, observerEnded: closed, membersSha256: createHash('sha256').update(JSON.stringify([member])).digest('hex') } };
  return { ...binding.requestedHelpers().find(v => v.agent === role), stage: closed ? 'closure' : 'launch', launchId, pid: 123,
    observedAt: processTree.observedAt, exitCode: closed ? 0 : null, signal: null, runtimeFreshness: plain(syntheticRuntime), processTree };
}
function guardFor(preparedCfg = base) {
  const cfg = { ...plain(preparedCfg), runDir: '/fixture/guard', runtimeFreshness: plain(syntheticRuntime), nodeExe: process.execPath,
    piCli: syntheticRuntime.cli, sdkEntry: '/fixture/sdk/dist/index.js', frozenRoot: sourceRoot, extension: path.join(sourceRoot, 'pi-orchestrator-extension/src/index.ts') };
  const scopedRequire = id => id.endsWith('standard-test-operations.cjs') ? standard : require(path.resolve(root, scripts, id));
  const create = Function('require', 'fs', 'path', 'Buffer', 'process', 'validateRuntimeFreshness',
    importsOff(read(scripts + 'coordinator-l2-host.mjs')) + '\nreturn createL2Guard;')(scopedRequire, fs, path, Buffer, process, deny);
  const hooks = {}, events = new EventEmitter(), publications = [];
  const guard = create(cfg, { beforeDispatch: async () => {}, readTask: () => brief,
    publish: (name, value) => { publications.push({ name, value: plain(value) }); } });
  guard.factory({ events, on: (key, fn) => { hooks[key] = fn; } });
  assert.equal(guard.state.succeeded.size, 0);
  const call = (role = 'reviewer', extra = {}, id = role) => hooks.tool_call({ toolName: 'subagent', toolCallId: id,
    input: { ...plain(binding.requestedHelpers().find(r => r.agent === role)), task: 'UNTRUSTED COORDINATOR HISTORY MUST NOT APPEAR', ...extra } });
  function finish({ text = JSON.stringify(valid(cfg.reviewChecks)), collection, retained = collection, isError = false, closure = 'clean', runtimeDrift = false } = {}) {
    const launch = receipts('reviewer', false), close = receipts('reviewer', true);
    if (closure === 'unknown') close.processTree.unknown = ['unproven'];
    if (closure === 'failed') close.exitCode = 1;
    events.emit('subagent:ownership', launch); if (closure !== 'missing') events.emit('subagent:ownership', close);
    if (retained) guard.retainStandardTests('reviewer', 'reviewer', retained);
    const runtimeFreshness = plain(syntheticRuntime); if (runtimeDrift) runtimeFreshness.sourceSha256 = 'changed';
    return hooks.message_end({ message: { role: 'toolResult', toolName: 'subagent', toolCallId: 'reviewer', isError,
      content: [{ type: 'text', text }], details: { agent: 'reviewer', provider: close.provider, model: close.model, runtimeFreshness, processTree: close,
        ...(collection ? { standardTestOperations: collection } : {}) } } });
  }
  return { cfg, guard, hooks, call, finish, publications };
}
function testCollection(g, { outcome = 'PASS', mutateReceipt, role = 'reviewer', helper = 'reviewer' } = {}) {
  const b = { cwd: root, sourceRoot, writeSet: g.cfg.writeSet, evidenceRoots: [], role, helperCallId: helper };
  const collector = standard.createCollector(b, syntheticRuntime), absoluteTest = path.resolve(root, test), id = 'inner-test';
  const launchId = role + '-' + createHash('sha256').update(helper + '\0' + id).digest('hex').slice(0, 12) + '-' + randomUUID();
  const scratch = path.join(path.dirname(root), launchId);
  const facts = { started: true, pid: 234, spawnerror: null, setupError: null, closecode: 0, signal: null, joined: true, launchRequestedAt: '2026-11-08T00:00:00.000Z' };
  const ref = { operation: 'pi-test-node-file', role, helperCallId: helper, toolCallId: id, test: absoluteTest, requestedTest: absoluteTest,
    status: outcome, stage: 'test-result', code: outcome === 'PASS' ? null : 'TEST_NOT_PASSED', scratch, resultPath: path.join(scratch, 'test-output', launchId, 'result.json'), launchId,
    syntax: { ...facts }, bootstrapSyntax: { ...facts }, runner: { ...facts }, strictResult: { schemaVersion: 1, launchId,
      started: true, pid: 235, spawnerror: null, setupError: null, closecode: outcome === 'PASS' ? 0 : 1, signal: null, joined: true, testPassed: outcome === 'PASS' }, testPassed: outcome === 'PASS' };
  mutateReceipt?.(ref);
  const result = { content: [{ type: 'text', text: JSON.stringify(ref) }], details: ref };
  collector.event({ type: 'tool_execution_start', toolName: 'bash', toolCallId: id, args: { command: 'pi-test-node-file ' + JSON.stringify({ test: absoluteTest }), timeout: null } });
  collector.event({ type: 'tool_execution_end', toolName: 'bash', toolCallId: id, isError: false, result });
  collector.event({ type: 'message_end', message: { role: 'toolResult', toolName: 'bash', toolCallId: id, isError: false, ...result } });
  return collector.snapshot();
}
const groups = [], failures = [];
async function check(name, fn) {
  try { await fn(); groups.push({ name, status: 'PASS' }); }
  catch (e) { failures.push(name); groups.push({ name, status: 'FAIL', code: e.code || 'ASSERTION_FAILED', detail: String(e.message).split('\n')[0].slice(0, 220), location: String(e.stack).split('\n').filter(s => /^\s+at /.test(s)).slice(0, 2).map(s => s.trim()) }); }
}
(async () => {
  assert.equal(process.argv.length, 2, 'no argv');
  await check('baseline RED is actual old registered unknown-pattern rejection, with working ordinary control', async () => {
    for (const f of ['index.ts', 'l2-request-binding.cjs']) {
      const a = fs.lstatSync(path.join(root, fixture, f)), b = fs.lstatSync(path.join(root, f === 'index.ts' ? 'agent/extensions/headless-coordinator/index.ts' : 'agent/extensions/lib/' + f));
      assert.equal(a.nlink, 1); assert.notEqual(a.ino, b.ino);
    }
    const module = { exports: {} };
    vm.runInNewContext(read(fixture + 'l2-request-binding.cjs'), { module, exports: module.exports });
    const w = await world(current, undefined, { entrySource: read(fixture + 'index.ts'), entryBinding: module.exports });
    const ordinary = await w.run('dry-run', { pattern: undefined, reviewChecks: undefined, plan: undefined });
    assert.equal(ordinary.details.status, 'ready', JSON.stringify(w.diagnostics()));
    assert.equal(w.counts().wakes, 0);
    await assert.rejects(() => runReview(w), /HEADLESS_COORDINATOR_REFUSED/);
    assert.deepEqual(w.counts(), { wakes: 0, launches: 0, hosts: 0, virtualChildren: 1 });
    assert.equal(read(fixture + 'index.ts').includes('      pattern:'), false);
  });
  await check('failed01 named prepared data RED at actual stock command admission; ordinary controls pass', async () => {
    const file = path.join(root, fixture, 'prepare-coordinator.failed01.mjs');
    const a = fs.lstatSync(file), b = fs.lstatSync(path.join(root, scripts, 'prepare-coordinator.mjs'));
    assert.equal(a.isSymbolicLink(), false); assert.equal(a.nlink, 1); assert.equal(b.nlink, 1);
    assert.notEqual(a.ino, b.ino);
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), '374f4002d543a481f6649197491820d4ff21bd83fe880cfb9bfc697573bf28a7');
    const broken = read(fixture + 'prepare-coordinator.failed01.mjs');
    const old = await world(current, broken);
    const refused = await runReview(old);
    assert.equal(refused.details.status, 'refused');
    assert.deepEqual(old.counts(), { wakes: 0, launches: 0, hosts: 0, virtualChildren: 1 });
    assert.deepEqual(old.admissions.map(a => [a.status, a.code]), [['FAIL', 'LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED']]);
    assert.ok(old.reports[0].checks.some(c => c.id === 'prepared.config' && c.status === 'error'));
    const configFile = old.admissions[0].configFile, cfg = JSON.parse(old.files.get(configFile));
    assert.deepEqual(cfg.budget.logical, { planner: 0, writer: 0, reviewer: 1 });
    assert.equal(old.files.get(path.join(cfg.runDir, 'task.md')), brief);
    // Change only command DATA to the existing literal generator: the exact
    // same prepared config and all other inputs now pass the actual validator.
    old.files.set(cfg.commandFile, old.context.command(publicRequest, cfg.budget));
    assert.equal(old.validateConfig(configFile).cfg.pattern, 'review-only-v1');
    const ordinary = await world(current, broken);
    await ordinary.run('launch', { pattern: undefined, reviewChecks: undefined, plan: undefined });
    assert.equal(ordinary.counts().hosts, 1, JSON.stringify(ordinary.diagnostics()));
    assert.deepEqual(ordinary.admissions.map(a => a.status), ['PASS', 'PASS']);
  });
  let green;
  await check('GREEN entry -> both transports -> complete preparation -> reviewer guard -> finalized verdict -> actual status readback', async () => {
    const w = green = await world(); const launched = await runReview(w);
    assert.deepEqual(w.counts(), { wakes: 1, launches: 1, hosts: 1, virtualChildren: 2 }, JSON.stringify(w.diagnostics()));
    assert.equal(w.reports[0].status, 'ready');
    assert.deepEqual(w.admissions.map(a => a.status), ['PASS', 'PASS']);
    for (const request of [...w.requests, ...w.launchedRequests]) {
      assert.equal(request.task, brief); assert.equal(request.pattern, 'review-only-v1'); assert.deepEqual(request.reviewChecks, checks);
      assert.deepEqual(request.writeSet, base.writeSet); assert.deepEqual(request.evidenceRoots, []); assert.equal(request.cwd, root);
      assert.deepEqual(request.requestedHelpers, plain(intent.helpers)); assert.deepEqual(request.compositionIntent, plain(intent));
    }
    for (const id of ['request.shape','request.composition','request.writeSet','request.reviewPaths','runtime.selection','runtime.node','environment.generated',
      'tool.node','tool.bash','tool.python','git.source','git.workspace','shared.selection','shared.installations','shared.readiness',
      'model.shape','model.gpt-6-astra','model.gpt-6.1-sol','prepared.config','prepared.environment','prepared.admission','prepared.scripts','prepared.sdk','prepared.metadata']) {
      assert.ok(w.reports[0].checks.some(c => c.id === id && c.status === 'ok'), id);
    }
    for (const name of ['node','bash','python']) assert.equal(w.probeNames.filter(n => n === name).length, 2);
    for (const name of ['config','admission','scripts','sdk','metadata']) assert.equal(w.preparedChecks.filter(n => n === name).length, 2);
    const cfg = w.cfg(); assert.deepEqual(plain(cfg.budget.logical), { planner: 0, writer: 0, reviewer: 1 });
    assert.equal(cfg.budget.ceiling, 12); assert.equal(cfg.budget.minimum, 3); assert.equal(cfg.budget.preflight, true);
    assert.equal(w.files.get(path.join(cfg.runDir, 'task.md')), brief);
    const roles = [...w.files.keys()].filter(p => /agents[\\/].*\.json$/.test(p)); assert.equal(roles.length, 2, 'one reviewer definition per preparation');
    const reviewer = JSON.parse(w.files.get(path.join(cfg.runDir, 'runtime/agent/agents/reviewer.json')));
    assert.deepEqual(reviewer.tools, ['read','bash','grep','find','ls']); assert.match(reviewer.systemPrompt, /pi-test-node-file/);
    const g = guardFor(cfg);
    for (const role of ['planner','coder']) assert.ok((await g.call(role)).block);
    assert.equal(await g.call(), undefined);
    const call = g.guard.state.calls.get('reviewer');
    assert.deepEqual(Object.fromEntries(['agent','provider','model','thinkingLevel'].map(k => [k, call[k]])), plain(intent.helpers[0]));
    assert.equal(call.task, policy.reviewTask(brief, plain(g.guard.boundary), checks));
    assert.ok(call.task.includes(brief)); assert.ok(!call.task.includes('UNTRUSTED COORDINATOR HISTORY'));
    assert.deepEqual([...g.guard.state.launched], ['reviewer']); assert.equal(g.guard.state.succeeded.has('coder'), false);
    assert.ok((await g.call('reviewer', {}, 'second')).block);
    g.finish(); assert.equal(g.guard.state.reviewerVerdict, 'PASS');
    assert.equal(g.guard.state.results[0].standardTestOperations.invocationCount, null, 'zero tests never fabricates operation success');
    assert.deepEqual(g.guard.state.results.map(v => v.agent), ['reviewer']);
    for (const row of g.publications) w.files.set(path.join(cfg.runDir, row.name), JSON.stringify(row.value));
    const observed = await w.producer.status(launched.details.runDir, launched.details.launchId, '/fixture/owner-session');
    assert.equal(observed.durableVerdict, 'PASS'); assert.equal(observed.modelSettlement, null); assert.match(observed.cleanup.wholeLaunch, /unknown/);
    assert.ok((await g.call('reviewer', {}, 'replay')).block);
  });
  await check('prewake malformed/conflicting/unbound/unknown inputs and old producer refuse; admission mutation refuses', async () => {
    const invalid = [{ pattern: 'unknown' }, { level: 3 }, { plan: '{}' }, { requestedHelpers: plain(intent.helpers) },
      { pattern: undefined }, { reviewChecks: [] }, { reviewChecks: [checks[0], checks[0]] },
      { reviewChecks: [{ ...checks[0], id: '' }] }, { reviewChecks: [{ ...checks[0], requirement: ' ' }] },
      { reviewChecks: [{ ...checks[0], references: [] }] }, { reviewChecks: [{ ...checks[0], references: ['outside.cjs'] }] },
      { reviewChecks: [{ ...checks[0], references: ['../outside'] }] }, { reviewChecks: [{ ...checks[0], command: 'shell' }] },
      { reviewChecks: [{ ...checks[0], test: '../escape.cjs' }] }, { reviewChecks: [{ ...checks[0], test: 'outside.cjs' }] },
      { reviewChecks: [{ ...checks[0], test: artifact.replace('.cjs', '.ts') }] },
      { writeSet: [], reviewChecks: checks }, { shell: 'arbitrary' }, { runtime: {} }];
    for (const overrides of invalid) {
      const w = await world(); await assert.rejects(() => runReview(w, 'launch', overrides), /HEADLESS_COORDINATOR_REFUSED/);
      assert.equal(w.counts().wakes, 0); assert.equal(w.counts().virtualChildren, 0);
    }
    const moreTests = Array.from({ length: 5 }, (_, i) => ({ id: 'c' + i, requirement: 'required', references: [artifact], test: 't' + i + '.cjs' }));
    assert.throws(() => binding.acceptComposition(undefined, 2, false, { ...publicRequest, writeSet: ['*.cjs', artifact], reviewChecks: moreTests }));
    const old = await world(current, undefined, { oldProducer: true }); await assert.rejects(() => runReview(old)); assert.equal(old.counts().virtualChildren, 0);
    for (const mutate of [p => { p.pattern = 'other'; }, p => { p.reviewChecks[0].requirement = 'changed'; }]) {
      const w = await world(current, undefined, { mutate }); await assert.rejects(() => runReview(w)); assert.equal(w.counts().wakes, 0);
    }
  });
  await check('complete dryrun/nonready zero wake; postwake freshness; actual preparation validates anew', async () => {
    const dry = await world(); assert.equal((await runReview(dry, 'dry-run')).details.status, 'ready');
    assert.equal(dry.counts().wakes, 0); assert.equal(dry.counts().hosts, 0);
    const missing = await world(current, undefined, { toolFailure: 'python' });
    assert.equal((await runReview(missing)).details.status, 'refused'); assert.equal(missing.counts().wakes, 0);
    const drift = await world(current, undefined, { drift: true }); assert.equal((await runReview(drift)).isError, true);
    assert.equal(drift.counts().wakes, 1); assert.equal(drift.counts().launches, 0);
    // Existing actualPlan seam inserts a forbidden plan only AFTER ready setup.
    const changed = await world(current, undefined, { actualPlan: '{}' }); await runReview(changed);
    assert.equal(changed.reports[0].status, 'ready'); assert.equal(changed.counts().launches, 1); assert.equal(changed.counts().hosts, 0);
  });
  await check('strict findings schema, duplicate decoded JSON keys, coverage and semantic FAIL terminal', async () => {
    const good = valid(); assert.deepEqual(policy.validateVerdict(JSON.stringify(good), checks), good);
    const fail = valid(); fail.verdict = fail.findings[0].verdict = 'FAIL';
    const g = guardFor(); await g.call(); g.finish({ text: JSON.stringify(fail) }); assert.equal(g.guard.state.reviewerVerdict, 'FAIL');
    assert.ok((await g.call('reviewer', {}, 'retry')).block);
    const contradictory = valid(); contradictory.findings[0].verdict = 'FAIL';
    const cases = ['prose ' + JSON.stringify(good), '```json\n' + JSON.stringify(good) + '\n```', '{}',
      JSON.stringify({ ...good, extra: 1 }), JSON.stringify({ ...good, schemaVersion: '1' }), JSON.stringify({ ...good, verdict: 'pass' }),
      JSON.stringify({ ...good, findings: [] }), JSON.stringify({ ...good, findings: [good.findings[0], good.findings[0]] }),
      JSON.stringify({ ...good, findings: [{ ...good.findings[0], checkId: 'unknown' }] }), JSON.stringify(contradictory),
      JSON.stringify({ ...good, findings: [{ ...good.findings[0], reason: '' }] }),
      JSON.stringify({ ...good, findings: [{ ...good.findings[0], citations: [] }] }),
      JSON.stringify({ ...good, findings: [{ ...good.findings[0], extra: false }] }),
      JSON.stringify(good).replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
      JSON.stringify(good).replace('"reason":', '"reas\\u006fn":"duplicate","reason":')];
    for (const text of cases) {
      assert.throws(() => policy.validateVerdict(text, checks)); const g = guardFor(); await g.call(); g.finish({ text });
      assert.equal(g.guard.state.reviewerVerdict, 'unknown');
    }
    // More than one check exercises exact duplicate/missing/unknown IDs, not just length.
    const two = [...checks, { ...checks[0], id: 'behavior' }], duplicate = valid(two); duplicate.findings[1].checkId = 'scope';
    assert.throws(() => policy.validateVerdict(JSON.stringify(duplicate), two));
  });
  await check('producer-owned required test positive and stage/role/call/test/launch/authority negatives', async () => {
    const cfg = { ...base, reviewChecks: [{ ...checks[0], test }] };
    cfg.compositionIntent = binding.acceptComposition(undefined, 2, false, { ...publicRequest, reviewChecks: cfg.reviewChecks });
    const positive = guardFor(cfg); await positive.call(); const collection = testCollection(positive);
    positive.finish({ collection }); assert.equal(positive.guard.state.reviewerVerdict, 'PASS');
    assert.equal(positive.guard.state.results[0].standardTestOperations.invocationCount, 1);
    const mutations = [r => { r.syntax.closecode = 1; }, r => { r.bootstrapSyntax.joined = false; }, r => { r.runner.signal = 'SIGTERM'; },
      r => { r.strictResult.launchId = 'forged'; }, r => { r.strictResult.pid = 0; }, r => { r.strictResult.schemaVersion = 2; },
      r => { r.strictResult.started = false; }, r => { r.strictResult.spawnerror = 'ENOENT'; }, r => { r.strictResult.setupError = 'EACCES'; },
      r => { r.strictResult.closecode = null; }, r => { r.strictResult.joined = false; }, r => { r.strictResult.testPassed = false; },
      r => { r.test = path.resolve(root, artifact); }, r => { r.toolCallId = 'other'; }, r => { r.launchId = 'forged'; }];
    for (const mutateReceipt of mutations) {
      const g = guardFor(cfg); await g.call(); g.finish({ collection: testCollection(g, { mutateReceipt }) }); assert.notEqual(g.guard.state.reviewerVerdict, 'PASS');
    }
    for (const options of [{ outcome: 'FAIL' }, { role: 'coder' }, { helper: 'other-helper' }]) {
      const g = guardFor(cfg); await g.call(); g.finish({ collection: testCollection(g, options) }); assert.notEqual(g.guard.state.reviewerVerdict, 'PASS');
    }
    for (const mode of ['missing','forged-details','changed-details','overflow','failed']) {
      const g = guardFor(cfg); await g.call(); const c = testCollection(g), retained = plain(c);
      if (mode === 'overflow') c.overflow = 1;
      if (mode === 'changed-details') c.invalidEvents = 1;
      g.finish({ collection: mode === 'missing' ? undefined : c, retained: mode === 'forged-details' ? undefined : mode === 'changed-details' ? retained : mode === 'missing' ? undefined : c,
        ...(mode === 'forged-details' ? { retained: null } : {}), isError: mode === 'failed' });
      assert.notEqual(g.guard.state.reviewerVerdict, 'PASS', mode);
    }
  });
  await check('unchanged execution qualification, scope/runtime/route/order fences; named contract drift', async () => {
    for (const extra of [{ cwd: '/other' }, { writeSet: [] }, { evidenceRoots: [] }, { runtime: {} }, { model: 'wrong' }, { provider: 'wrong' }, { thinkingLevel: 'low' }]) {
      const g = guardFor(); assert.ok((await g.call('reviewer', extra)).block); assert.equal(g.guard.state.launched.size, 0);
    }
    for (const mutation of [g => { g.cfg.pattern = 'changed'; }, g => { g.cfg.reviewChecks[0].requirement = 'changed'; },
      g => { g.cfg.writeSet.push('outside'); }, g => { g.cfg.runtimeFreshness.sourceSha256 = 'changed'; }]) {
      const g = guardFor(); mutation(g); assert.ok((await g.call()).block);
      const after = guardFor(); await after.call(); mutation(after); after.finish(); assert.notEqual(after.guard.state.reviewerVerdict, 'PASS');
    }
    for (const failure of [{ isError: true }, { closure: 'failed' }, { closure: 'missing' }, { closure: 'unknown' }, { runtimeDrift: true }]) {
      const g = guardFor(); await g.call(); g.finish(failure); assert.notEqual(g.guard.state.reviewerVerdict, 'PASS');
      assert.ok((await g.call('reviewer', {}, 'retry')).block);
    }
  });
  await check('ordinary compositions/supplied-plan and item2 prepared aggregation remain compatible', async () => {
    for (const helpers of [undefined, requestedHelpers, binding.requestedHelpers().slice(0, 1)]) {
      const w = await world(); await w.run('launch', { pattern: undefined, reviewChecks: undefined, plan: undefined, requestedHelpers: helpers });
      assert.equal(w.counts().hosts, 1, JSON.stringify(w.diagnostics())); assert.equal(w.cfg().budget.logical.planner, 1);
      assert.equal(w.files.get(path.join(w.cfg().runDir, 'task.md')), brief);
    }
    const ordinary = { ...base, pattern: undefined, reviewChecks: undefined, requestedHelpers, compositionIntent: binding.acceptComposition(requestedHelpers, 2, true) };
    delete ordinary.pattern; delete ordinary.reviewChecks;
    const g = guardFor(ordinary); assert.ok((await g.call()).block); assert.equal(g.guard.state.launched.size, 0);
    const plan = JSON.stringify({ tasks: [{ id: 'one', description: 'Implement only authorized bytes', dependsOn: [] }], plannerCount: 0 });
    const supplied = { ...ordinary, plan }; assert.equal(current.executableSuppliedPlan(supplied), true);
    const w = await world(); await w.run('launch', { pattern: undefined, reviewChecks: undefined, requestedHelpers, plan });
    assert.equal(w.counts().hosts, 1, JSON.stringify(w.diagnostics())); assert.equal(w.cfg().budget.logical.planner, 0);
    assert.equal(w.files.get(path.join(w.cfg().runDir, 'task.md')), current.suppliedPlanTask(supplied));
    const prepared = await import(pathToFileURL(path.join(root, scripts, 'prepared-setup.mjs')).href), c = current.collector(), calls = [];
    await prepared.checkPreparedSetup(c, Object.fromEntries(['config','environment','admission','scripts','sdk','metadata'].map(name => [name, () => {
      calls.push(name); if (['admission','scripts','metadata'].includes(name)) throw Error('SYNTHETIC');
    }])));
    assert.deepEqual(calls, ['config','environment','admission','scripts','metadata']); assert.equal(c.checks.find(r => r.id === 'prepared.sdk').status, 'blocked');
    assert.equal(prepared.mayDispatchSetup(c.report(), false), false); assert.equal(prepared.mayDispatchSetup({ status: 'unknown' }, false), false);
    const cfg = green.cfg(), configFile = path.join(cfg.runDir, 'config.json');
    const l3 = { ...cfg, level: 3, sdkEntry: path.join(cfg.frozenRoot, 'sdk/index.js'), piCli: path.join(cfg.frozenRoot, 'cli.js') };
    delete l3.pattern; delete l3.reviewChecks;
    const literal = green.context.command({ ...ordinary, level: 3 }, { ceiling: 12 });
    green.files.set(configFile, JSON.stringify(l3)); green.files.set(cfg.commandFile, literal);
    assert.equal(green.validateConfig(configFile).cfg.level, 3);
    green.files.set(configFile, JSON.stringify(cfg));
    // Stock controls remain mandatory; task prose is not launch authority.
    for (const [from, to, expected] of [
      ['/orchestrate run ', 'Named L2 ', 'LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED'],
      [' -- ', ' TASK ', 'LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED'],
      ['--max-retries 0', '--max-retries 1', 'EXACT_COMMAND_CONTROL_REQUIRED: max-retries'],
      ['--planner-model gpt-6-astra:high', '--planner-model other:high', 'EXACT_COMMAND_CONTROL_REQUIRED: planner-model'],
      ['--no-force-kill', '', 'NO_FORCE_KILL_GUARD_REQUIRED'],
      ['--supervision visible-main', '--resume old --supervision visible-main', 'LITERAL_FRESH_RUN_WITHOUT_FALLBACK_REQUIRED'],
    ]) {
      green.files.set(cfg.commandFile, literal.replace(from, to));
      assert.throws(() => green.validateConfig(configFile), e => e.message === expected);
    }
    green.files.set(configFile, JSON.stringify(cfg)); green.files.set(cfg.commandFile, literal);
    assert.equal(green.validateConfig(configFile).cfg.pattern, 'review-only-v1');
  });
  console.log(JSON.stringify({ groups, baseline: 'baseline4aede38b missing-pattern RED and failed01 stock command-admission RED retained', fixtureOnly: true, actualChildrenStarted: 0,
    limitations: 'Production-source virtual filesystem/runtime/metadata/ownership seams, not SDK/model/service execution or OS whole-launch closure.' }));
  assert.deepEqual(failures, [], 'Item4 review-only causal failures: ' + failures.join(', '));
})();
