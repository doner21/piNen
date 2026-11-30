'use strict';
// One no-argv, built-in-only source check. Reuse existing finite world/guard
// seams, NOT historical test groups. All fs/runtime/service/ownership fixtures
// below are explicit; no SDK import, disk fixture writes, timers or OS children.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-smoke-baseline/';
const subagent = read('agent/extensions/subagent.ts');
const consumerSource = subagent.slice(subagent.indexOf('function getAssistantText('), subagent.indexOf('// History is for FAILED'))
  + subagent.slice(subagent.indexOf('export function createSubagentLineConsumer('), subagent.indexOf('\nasync function runSubagent('));
const createConsumer = Function(stripTypeScriptTypes(consumerSource.replace('export function', 'function'), { mode: 'transform' }) + '\nreturn createSubagentLineConsumer;')();
const seam = read('agent/skills/headless-orchestration/tests/item4-review-only.test.cjs');
let prefix = seam.slice(0, seam.indexOf('function testCollection('));
// Effect boundaries only. Do not replace command/config, entry admission,
// preparation, dispatch, receipt qualification or finalized result consumers.
prefix = prefix.replace('const worldGlobals =', `worldSource = worldSource
  .replace('directory: value => value, writable: () => true,', 'directory: value => value, writable: () => true, reviewPath: p => { if (options.missingMapped || actualMappedMissing) throw Error(\"VIRTUAL_FILE_ABSENT\"); return library.file(p); },')
  .replace('const files = new Map(), directories = new Set();', 'let actualMappedMissing = false; const files = new Map(), directories = new Set();')
  .replace('pendingPreparation = prepare(file);', 'if (options.missingAtActual) actualMappedMissing = true; pendingPreparation = prepare(file);')
  .replace('if (options.oldProducer) delete api.patternContract;', 'if (options.oldProducer) delete api.patternContract; if (options.oldSmokeProducer) delete api.smokeContract;');
const worldGlobals =`);
const x = Function('require', '__dirname', prefix + '\nreturn { world, guardFor, standard, receipts, binding, policy, current, freshness, syntheticRuntime, sourceRoot, brief, models, plain, importsOff, sanitizeWorkerValue, commandAdmission, deny };')(require, __dirname);
const { world, guardFor, standard, receipts, binding, policy, current, syntheticRuntime, sourceRoot, brief, models, plain, importsOff, deny } = x;
const test = 'agent/skills/headless-orchestration/tests/item4-review-only.test.cjs';
const request = { level: 2, pattern: 'smoke-v1', smokeChecks: ['review-only-contract'], task: brief,
  cwd: root, sourceRoot, writeSet: [test], evidenceRoots: [] };
const intent = binding.acceptComposition(undefined, 2, false, request);
const base = { ...request, requestedHelpers: intent.helpers, compositionIntent: intent, publicModels: models };
const ack = JSON.stringify({ schemaVersion: 1, pattern: 'smoke-v1', checks: [{ name: 'review-only-contract' }] });
const run = (w, action = 'launch', overrides = {}) => w.run(action, { ...plain(request), requestedHelpers: undefined, plan: undefined, ...overrides });
const crypto = require('node:crypto');
function collection(cfg, { outcome = 'PASS', mutate, count = 1, role = 'reviewer', helper = 'reviewer' } = {}) {
  const collector = standard.createCollector({ cwd: root, sourceRoot, writeSet: cfg.writeSet, evidenceRoots: [], role, helperCallId: helper }, syntheticRuntime);
  const consumer = createConsumer(undefined, collector);
  const feed = e => consumer.parseLine(JSON.stringify(e));
  for (let n = 0; n < count; n++) {
    const id = 'inner-test-' + n, absoluteTest = path.resolve(root, test);
    const launchId = role + '-' + crypto.createHash('sha256').update(helper + '\0' + id).digest('hex').slice(0, 12) + '-' + crypto.randomUUID();
    const scratch = path.join(path.dirname(root), launchId);
    const facts = { started: true, pid: 234, spawnerror: null, setupError: null, closecode: 0, signal: null, joined: true, launchRequestedAt: '2026-11-08T00:00:00.000Z' };
    const ref = { operation: 'pi-test-node-file', role, helperCallId: helper, toolCallId: id, test: absoluteTest, requestedTest: absoluteTest,
      status: outcome, stage: 'test-result', code: outcome === 'PASS' ? null : 'TEST_NOT_PASSED', scratch, resultPath: path.join(scratch, 'test-output', launchId, 'result.json'), launchId,
      syntax: { ...facts }, bootstrapSyntax: { ...facts }, runner: { ...facts }, strictResult: { schemaVersion: 1, launchId,
        started: true, pid: 235, spawnerror: null, setupError: null, closecode: outcome === 'PASS' ? 0 : 1, signal: null, joined: true, testPassed: outcome === 'PASS' }, testPassed: outcome === 'PASS' };
    mutate?.(ref);
    const result = { content: [{ type: 'text', text: JSON.stringify(ref) }], details: ref };
    feed({ type: 'tool_execution_start', toolName: 'bash', toolCallId: id, args: { command: 'pi-test-node-file ' + JSON.stringify({ test: absoluteTest }), timeout: null } });
    feed({ type: 'tool_execution_end', toolName: 'bash', toolCallId: id, isError: false, result });
    feed({ type: 'message_end', message: { role: 'toolResult', toolName: 'bash', toolCallId: id, isError: false, ...result } });
  }
  return collector.snapshot();
}
function coverage(g) { return g.guard.state.smokeCoverage; }
function assertCoverage(v, status) {
  assert.equal(v.schemaVersion, 1); assert.equal(v.pattern, 'smoke-v1'); assert.equal(v.taskAcceptance, 'not-assessed');
  assert.deepEqual(Object.keys(v).sort(), ['checks','coverage','pattern','schemaVersion','taskAcceptance']);
  assert.deepEqual(v.coverage, { status, requested: 1, passed: +(status === 'PASS'), failed: +(status === 'FAIL'), unknown: +(status === 'UNKNOWN') });
  assert.deepEqual(v.checks.map(c => [c.name, c.status]), [['review-only-contract', status]]);
  assert.equal(v.coverage.passed + v.coverage.failed + v.coverage.unknown, v.coverage.requested);
  if (status === 'UNKNOWN') assert.equal(v.checks[0].reference, null);
  else assert.deepEqual(Object.keys(v.checks[0].reference).sort(), ['helperCallId','launchId','resultPath','role','status','test','toolCallId']);
}
function loadBaseline(name, oldPolicy) {
  const module = { exports: {} };
  Function('require', 'module', 'exports', read(fixture + name))(id => id === './headless-patterns.cjs' ? oldPolicy
    : id.startsWith('node:') ? require(id) : require(path.resolve(root, 'agent/extensions/lib', id)), module, module.exports);
  return module.exports;
}
// Whole production runL2Host publication/completion body. Only SDK/resource,
// service, runtime observations and producer execution are finite fixtures.
// The fixture producer invokes REAL authorizeProducer/collector/line consumer,
// composition retention and finalized hooks, never sets guard success/state.
async function finalizedHost(w, cfg) {
  const configPath = path.join(cfg.runDir, 'config.json'), hooks = {}, tools = {}, events = new (require('node:events').EventEmitter)();
  const vfs = { readFileSync: p => { if (!w.files.has(p)) throw Error('VIRTUAL_FILE_ABSENT'); return w.files.get(p); },
    writeFileSync: (p, v) => w.files.set(p, String(v)), existsSync: p => w.files.has(p) };
  let session, dispatches = 0, authorized = 0, disposed = false, hostFailure;
  const pi = { events, on: (k, fn) => { (hooks[k] ||= []).push(fn); }, registerTool: t => { tools[t.name] = t; } };
  const createSubagentExtension = (_diagnostic, retain, authorize) => api => api.registerTool({ name: 'subagent', async execute(id, params) {
    const admitted = authorize(id, params); authorized++;
    assert.equal(admitted.task, policy.smokeTask(brief, { cwd: root, writeSet: cfg.writeSet, evidenceRoots: [] }, request.smokeChecks));
    events.emit('subagent:ownership', receipts('reviewer', false)); events.emit('subagent:ownership', receipts('reviewer', true));
    const saved = collection(cfg); retain('reviewer', id, saved);
    return { content: [{ type: 'text', text: ack }], details: { ...intent.helpers[0], runtimeFreshness: plain(syntheticRuntime),
      processTree: receipts('reviewer', true), standardTestOperations: saved } };
  } });
  const sdk = {
    ModelRuntime: { create: async () => ({ getModel: () => ({ provider: 'openai-codex', id: 'gpt-6-astra' }) }) },
    SettingsManager: { inMemory: () => ({}) }, SessionManager: { inMemory: () => ({}) },
    DefaultResourceLoader: class { constructor(options) { this.options = options; } async reload() { for (const f of this.options.extensionFactories) f(pi); } getExtensions() { return { errors: [] }; } },
    async createAgentSession(options) {
      assert.deepEqual(options.tools, ['subagent','read','grep','find','ls']);
      session = { model: { provider: 'openai-codex', id: 'gpt-6-astra' }, thinkingLevel: 'high',
        getActiveToolNames: () => ['subagent'], subscribe: () => () => {}, bindExtensions: async () => {},
        async prompt(text) {
          assert.ok(text.includes(brief)); assert.match(text, /Named smoke-v1 ONLY/);
          const input = { ...intent.helpers[0], task: 'UNTRUSTED HISTORY' }, toolCallId = 'reviewer';
          for (const fn of hooks.tool_call) assert.equal(await fn({ toolName: 'subagent', toolCallId, input }), undefined);
          dispatches++;
          const result = await tools.subagent.execute(toolCallId, input);
          for (const fn of hooks.tool_result) fn({ toolName: 'subagent', toolCallId, ...result, isError: false });
          let message = { role: 'toolResult', toolName: 'subagent', toolCallId, ...result, isError: false };
          for (const fn of hooks.message_end) { const transformed = fn({ message }); if (transformed) message = transformed.message; }
          assert.match(message.content.at(-1).text, /No task PASS is implied/);
        }, waitForIdle: async () => {}, getLastAssistantText: () => 'Coverage only.', dispose() { disposed = true; } };
      return { session };
    },
  };
  const fakeProcess = { pid: 123, env: {}, stdout: { write() {} }, stderr: { write() {} } };
  const scopedRequire = id => {
    if (id.endsWith('standard-test-operations.cjs')) return standard;
    if (id.endsWith('runtime-freshness.cjs')) return { ...x.freshness, physical: p => p };
    return require(path.resolve(root, scripts, id));
  };
  const createRequire = () => Object.assign(() => ({ createJiti: () => ({ import: async p => p.endsWith('subagent.ts') ? { createSubagentExtension } : { default: () => {} } }) }),
    { resolve: () => '/fixture/typebox/index.js' });
  const body = importsOff(read(scripts + 'coordinator-l2-host.mjs')).replace('await import(pathToFileURL(cfg.sdkEntry).href)', 'fixtureSdk');
  const names = ['require','fs','path','Buffer','process','performance','createRequire','pathToFileURL','startupOutput','startupFailure',
    'validateRuntimeFreshness','childEnvironment','admitSharedSelection','validateSharedSelection','validateSharedRuntime','assertHostRoute','L2_HELPER_REQUEST_CONTRACT','fixtureSdk'];
  const contract = await import(require('node:url').pathToFileURL(path.join(root, scripts, 'l2-helper-request-contract.mjs')).href);
  const fn = Function(...names, body + '\nreturn runL2Host;')(...[scopedRequire, vfs, path, Buffer, fakeProcess, performance, createRequire,
    require('node:url').pathToFileURL, p => path.dirname(p), (stage, error) => { hostFailure = { stage, message: error.message, at: error.stack?.split('\n')[1] }; return { code: 'FIXTURE_FAILURE' }; }, () => {}, () => ({ PI_CODING_AGENT_DIR: path.join(cfg.runDir, 'runtime/agent') }), async () => {}, () => {}, () => {},
    s => { assert.equal(s, session); }, contract.L2_HELPER_REQUEST_CONTRACT, sdk]);
  await fn(configPath);
  assert.equal(w.files.has(path.join(cfg.runDir, 'failed.json')), false, JSON.stringify(hostFailure));
  assert.equal(disposed, true); assert.equal(dispatches, 1); assert.equal(authorized, 1);
  const completion = JSON.parse(w.files.get(path.join(cfg.runDir, 'completion.json')));
  assert.equal(completion.sdkSettled, true); assert.equal(completion.durableVerdict, 'unknown'); assert.equal(completion.helperPlanComplete, true);
  assertCoverage(completion.smokeCoverage, 'PASS');
  assert.equal(w.files.has(path.join(cfg.runDir, 'reviewer-verdict.json')), false);
  return completion;
}
const groups = [], failures = [];
async function check(name, fn) {
  try { await fn(); groups.push({ name, status: 'PASS' }); }
  catch (e) { failures.push(name); groups.push({ name, status: 'FAIL', code: e.code || 'ASSERTION_FAILED', detail: String(e.message).split('\n')[0].slice(0, 200), location: String(e.stack).split('\n').filter(s => /^\s+at /.test(s)).slice(0, 2).map(s => s.trim()) }); }
}
(async () => {
  assert.equal(process.argv.length, 2);
  await check('retained independent baseline: working review-only control and specific missing-smoke RED before effects', async () => {
    const hashes = { 'index.ts': '2dd34b19f04744862531b0b7117bb52a9d21db02267e109c1378e3dee5c552ce',
      'headless-patterns.cjs': 'b47f24808463d445ff4f517923d18d62c33b281ff1848b37c0e78e158521f845',
      'l2-request-binding.cjs': 'a74219b4ef553fe584015310e7e137df4c27796def9135b0076193d3563e258a' };
    for (const [name, hash] of Object.entries(hashes)) {
      const target = name === 'index.ts' ? 'agent/extensions/headless-coordinator/index.ts' : 'agent/extensions/lib/' + name;
      const pair = require('../../../../tooling/fixture-copy.cjs').pair(path.join(root, target), path.join(root, fixture, name));
      assert.notEqual(pair.a.ino, pair.b.ino);
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, fixture, name))).digest('hex'), hash);
    }
    const oldPolicy = loadBaseline('headless-patterns.cjs'), oldBinding = loadBaseline('l2-request-binding.cjs', oldPolicy);
    assert.throws(() => oldPolicy.resolvePattern(request), /^Error: REVIEW_ONLY_CONTRACT_REFUSED$/);
    const w = await world(current, undefined, { entrySource: read(fixture + 'index.ts'), entryBinding: oldBinding });
    const control = await w.run('dry-run', { pattern: 'review-only-v1', reviewChecks: [{ id: 'control', requirement: 'Inspect existing test', references: [test] }], requestedHelpers: undefined, plan: undefined, writeSet: [test] });
    assert.equal(control.details.status, 'ready', JSON.stringify(w.diagnostics()));
    const before = w.counts(); await assert.rejects(() => run(w), /HEADLESS_COORDINATOR_REFUSED/);
    assert.deepEqual(w.counts(), before); assert.equal(before.wakes, 0);
  });
  let green, launched;
  await check('GREEN registered entry, BOTH transports, complete preparation and unchanged whole stock admission', async () => {
    green = await world(); launched = await run(green);
    assert.deepEqual(green.counts(), { wakes: 1, launches: 1, hosts: 1, virtualChildren: 2 }, JSON.stringify(green.diagnostics()));
    assert.deepEqual(green.admissions.map(v => v.status), ['PASS','PASS']);
    for (const r of [...green.requests, ...green.launchedRequests]) {
      assert.equal(r.task, brief); assert.equal(r.cwd, root); assert.deepEqual(r.writeSet, [test]); assert.deepEqual(r.evidenceRoots, []);
      assert.equal(r.pattern, 'smoke-v1'); assert.deepEqual(r.smokeChecks, request.smokeChecks); assert.equal(Object.hasOwn(r, 'reviewChecks'), false);
      assert.deepEqual(r.compositionIntent, plain(intent)); assert.deepEqual(r.requestedHelpers, plain(intent.helpers));
    }
    const cfg = green.cfg(); assert.deepEqual(plain(cfg.budget.logical), { planner: 0, writer: 0, reviewer: 1 });
    assert.equal(cfg.budget.ceiling, 12); assert.equal(cfg.budget.minimum, 3); assert.equal(cfg.budget.preflight, true);
    assert.equal(green.files.get(path.join(cfg.runDir, 'task.md')), brief);
    const role = JSON.parse(green.files.get(path.join(cfg.runDir, 'runtime/agent/agents/reviewer.json')));
    assert.deepEqual(role.tools, ['read','bash','grep','find','ls']); assert.match(role.systemPrompt, /not semantic review/);
    assert.equal([...green.files.keys()].filter(p => /agents[\\/].*\.json$/.test(p)).length, 2);
    for (const id of ['request.shape','request.composition','request.writeSet','request.reviewPaths','runtime.selection','runtime.node','environment.generated',
      'tool.node','tool.bash','tool.python','git.source','git.workspace','shared.selection','shared.installations','shared.readiness','model.shape',
      'model.gpt-6-astra','model.gpt-6.1-sol','prepared.config','prepared.environment','prepared.admission','prepared.scripts','prepared.sdk','prepared.metadata'])
      assert.ok(green.reports[0].checks.some(c => c.id === id && c.status === 'ok'), id);
    assert.equal(green.reports[0].checks.find(c => c.id === 'plan.raw').code, 'NO_EXECUTOR_PLAN_APPLICABLE');
    const file = path.join(cfg.runDir, 'config.json'), literal = green.files.get(cfg.commandFile);
    for (const [from,to,code] of [['/orchestrate run ', 'Named L2 ', 'LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED'],
      ['--max-retries 0','--max-retries 1','EXACT_COMMAND_CONTROL_REQUIRED: max-retries'],
      ['--no-force-kill','','NO_FORCE_KILL_GUARD_REQUIRED']]) {
      green.files.set(cfg.commandFile, literal.replace(from,to)); assert.throws(() => green.validateConfig(file), e => e.message === code);
    }
    green.files.set(cfg.commandFile, literal); assert.equal(green.validateConfig(file).cfg.pattern, 'smoke-v1');
  });
  await check('actual guard tool_call/authorizeProducer, exact read-only route, once-only PASS and FAIL coverage', async () => {
    for (const outcome of ['PASS','FAIL']) {
      const g = guardFor(base); for (const role of ['planner','coder']) assert.ok((await g.call(role)).block);
      assert.equal(await g.call(), undefined);
      const call = g.guard.state.calls.get('reviewer'); assert.equal(call.task, policy.smokeTask(brief, plain(g.guard.boundary), request.smokeChecks));
      assert.ok(call.task.includes(brief)); assert.ok(!call.task.includes('UNTRUSTED COORDINATOR HISTORY'));
      const params = { ...intent.helpers[0], task: call.task, ...plain(g.guard.boundary) };
      assert.deepEqual(plain(g.guard.authorizeProducer('reviewer', params)), plain(params));
      assert.throws(() => g.guard.authorizeProducer('reviewer', { ...params, task: 'substituted' }));
      assert.throws(() => g.guard.authorizeProducer('reviewer', { ...params, cwd: '/outside' }));
      assert.ok((await g.call('reviewer', {}, 'second')).block);
      const c = collection(g.cfg, { outcome }), original = JSON.stringify(c);
      const result = g.finish({ text: ack, collection: c });
      assertCoverage(coverage(g), outcome); assert.equal(g.guard.state.reviewerVerdict, 'unknown');
      assert.equal(JSON.stringify(c), original); assert.deepEqual(g.guard.state.results[0].standardTestOperations.operations, c.operations);
      assert.equal(result.message.isError, false); assert.equal(g.publications.some(p => p.name === 'reviewer-verdict.json'), false);
      assert.ok(g.publications.some(p => p.name === 'smoke-result.json')); assert.ok((await g.call('reviewer', {}, 'retry')).block);
    }
  });
  await check('actual finalized host completion/smoke publication and production status never semantic PASS', async () => {
    assert.ok(green); const completion = await finalizedHost(green, green.cfg());
    const observed = await green.producer.status(launched.details.runDir, launched.details.launchId, '/fixture/owner-session');
    assertCoverage(observed.smokeCoverage, 'PASS'); assert.deepEqual(observed.modelSettlement, completion);
    assert.equal(observed.durableVerdict, 'unknown'); assert.match(observed.cleanup.wholeLaunch, /unknown/);
  });
  await check('bounded strict names-only acknowledgement rejects extra/decoded duplicate/missing/prose/self-certified IDs', async () => {
    assert.deepEqual(policy.validateSmokeAck(ack, request.smokeChecks), JSON.parse(ack));
    const bad = ['{}', 'prose ' + ack, '```json\n' + ack + '\n```', ack.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
      ack.replace('"name":', '"na\\u006de":"duplicate","name":'), ack.replace('"checks":[{', '"checks":[],"checks":[{'),
      ack.replace('"review-only-contract"', '"unknown"'), ack.replace('"name":"review-only-contract"', '"name":"review-only-contract","toolCallId":"inner-test-0"'),
      JSON.stringify({ ...JSON.parse(ack), verdict: 'PASS' }), JSON.stringify({ ...JSON.parse(ack), checks: [] }), ' '.repeat(4097) + ack];
    for (const text of bad) {
      assert.throws(() => policy.validateSmokeAck(text, request.smokeChecks));
      const g = guardFor(base); await g.call(); g.finish({ text, collection: collection(g.cfg) }); assertCoverage(coverage(g), 'UNKNOWN');
    }
    const two = ['review-only-contract','second'];
    assert.throws(() => policy.validateSmokeAck(JSON.stringify({ schemaVersion: 1, pattern: 'smoke-v1', checks: two.slice().reverse().map(name => ({ name })) }), two));
  });
  await check('producer authority UNKNOWN: omissions/extras/forgery/role/helper/test/call/launch/scratch/stages/closure', async () => {
    const mutations = [r => { r.syntax.closecode = 1; }, r => { r.bootstrapSyntax.joined = false; }, r => { r.runner.signal = 'SIGTERM'; },
      r => { r.strictResult.schemaVersion = 2; }, r => { r.strictResult.launchId = 'forged'; }, r => { r.strictResult.started = false; },
      r => { r.strictResult.pid = 0; }, r => { r.strictResult.spawnerror = 'ENOENT'; }, r => { r.strictResult.setupError = 'EACCES'; },
      r => { r.strictResult.closecode = null; }, r => { r.strictResult.testPassed = false; }, r => { r.strictResult.joined = false; },
      r => { r.test = path.resolve(root, 'other.cjs'); }, r => { r.toolCallId = 'wrong'; }, r => { r.launchId = 'forged'; },
      r => { r.resultPath = path.join(root, 'result.json'); }, r => { r.scratch = root; }];
    for (const mutate of mutations) {
      const g = guardFor(base); await g.call(); g.finish({ text: ack, collection: collection(g.cfg, { mutate }) }); assertCoverage(coverage(g), 'UNKNOWN');
    }
    for (const options of [{ count: 0 }, { count: 2 }, { count: 5 }, { role: 'coder' }, { helper: 'wrong-helper' }]) {
      const g = guardFor(base); await g.call(); const c = collection(g.cfg, options); g.finish({ text: ack, collection: c }); assertCoverage(coverage(g), 'UNKNOWN');
      if (options.count === 2) assert.equal(g.guard.state.results[0].standardTestOperations.operations.length, 2);
    }
    for (const mode of ['missing','forged-details','changed-details','overflow','omitted','invalidEvents','code','isError','failed','missing-close','unknown-close','runtime']) {
      const g = guardFor(base); await g.call(); const c = collection(g.cfg), retained = plain(c);
      if (['overflow','omitted','invalidEvents'].includes(mode)) c[mode] = 1;
      if (mode === 'code') c.code = 'PRODUCER_AUTHORITY_UNQUALIFIED';
      if (mode === 'changed-details') c.invocationCount = 2;
      g.finish({ text: ack, collection: mode === 'missing' ? undefined : c,
        retained: ['missing','forged-details'].includes(mode) ? null : mode === 'changed-details' ? retained : c,
        isError: mode === 'isError', closure: mode === 'failed' ? 'failed' : mode === 'missing-close' ? 'missing' : mode === 'unknown-close' ? 'unknown' : 'clean', runtimeDrift: mode === 'runtime' });
      assert.equal(coverage(g).coverage.status, 'UNKNOWN', mode); assertCoverage(coverage(g), 'UNKNOWN'); assert.ok((await g.call('reviewer', {}, 'retry')).block);
    }
    // A qualified actual failure cannot override an unqualified ack/envelope.
    const g = guardFor(base); await g.call(); g.finish({ text: '{}', collection: collection(g.cfg, { outcome: 'FAIL' }) }); assertCoverage(coverage(g), 'UNKNOWN');
  });
  await check('strict selector/conflicts/action/level/scope and separate producer agreement refuse before effects', async () => {
    for (const overrides of [{ pattern: 'unknown' }, { pattern: undefined }, { level: 3 }, { smokeChecks: undefined }, { smokeChecks: [] },
      { smokeChecks: ['unknown'] }, { smokeChecks: ['review-only-contract','review-only-contract'] }, { smokeChecks: [{ name: 'review-only-contract' }] },
      { smokeChecks: ['toString'] }, { requestedHelpers: intent.helpers }, { reviewChecks: [] }, { plan: '{}' }, { writeSet: [] }, { writeSet: ['outside.cjs'] },
      { fixtureWrites: [] }, { testWrites: [] }, { command: 'arbitrary' }, { argv: [] }, { env: {} }, { runtime: {} }, { output: 'anywhere' }]) {
      const w = await world(); await assert.rejects(() => run(w, 'launch', overrides), /HEADLESS_COORDINATOR_REFUSED/);
      assert.deepEqual(w.counts(), { wakes: 0, launches: 0, hosts: 0, virtualChildren: 0 });
    }
    for (const action of ['status','check-in']) { const w = await world(); await assert.rejects(() => run(w, action)); assert.equal(w.counts().virtualChildren, 0); }
    const old = await world(current, undefined, { oldSmokeProducer: true }); await assert.rejects(() => run(old)); assert.equal(old.counts().virtualChildren, 0);
    for (const mutate of [p => { p.smokeChecks[0] = 'changed'; }, p => { p.pattern = 'review-only-v1'; }]) {
      const w = await world(current, undefined, { mutate }); await assert.rejects(() => run(w)); assert.equal(w.counts().wakes, 0);
    }
  });
  await check('dry-run full setup only, nonready and physical mapped absence, postwake drift, actual preparation revalidation', async () => {
    const dry = await world(); assert.equal((await run(dry, 'dry-run')).details.status, 'ready');
    assert.equal(dry.counts().wakes, 0); assert.equal(dry.counts().hosts, 0); assert.deepEqual(dry.admissions.map(r => r.status), ['PASS']);
    assert.equal([...dry.files.keys()].some(p => /smoke-result|reviewer-verdict|helpers\.json/.test(p)), false);
    for (const options of [{ toolFailure: 'python' }, { missingMapped: true }]) {
      const w = await world(current, undefined, options); assert.equal((await run(w)).details.status, 'refused'); assert.equal(w.counts().wakes, 0);
    }
    const drift = await world(current, undefined, { drift: true }); assert.equal((await run(drift)).isError, true);
    assert.equal(drift.counts().wakes, 1); assert.equal(drift.counts().launches, 0);
    const actual = await world(current, undefined, { missingAtActual: true }); await run(actual);
    assert.equal(actual.reports[0].status, 'ready'); assert.equal(actual.counts().launches, 1); assert.equal(actual.counts().hosts, 0);
    assert.ok(actual.reports.at(-1).checks.some(r => r.id === 'request.reviewPaths' && r.status === 'error'));
  });
  await check('immutable boundary/runtime/composition and narrow review-only/default/sole-planner/coder-reviewer controls', async () => {
    for (const extra of [{ cwd: '/other' }, { writeSet: [] }, { evidenceRoots: [] }, { runtime: {} }, { model: 'wrong' }, { provider: 'wrong' }, { thinkingLevel: 'low' }]) {
      const g = guardFor(base); assert.ok((await g.call('reviewer', extra)).block); assert.equal(g.guard.state.launched.size, 0);
    }
    for (const mutate of [g => { g.cfg.smokeChecks[0] = 'changed'; }, g => { g.cfg.writeSet.push('outside'); }, g => { g.cfg.runtimeFreshness.sourceSha256 = 'changed'; }]) {
      const g = guardFor(base); mutate(g); assert.ok((await g.call()).block);
      const after = guardFor(base); await after.call(); mutate(after); after.finish({ text: ack, collection: collection(after.cfg) }); assertCoverage(coverage(after), 'UNKNOWN');
    }
    const review = { ...request, pattern: 'review-only-v1', reviewChecks: [{ id: 'control', requirement: 'Inspect existing test', references: [test] }] }; delete review.smokeChecks;
    const ri = binding.acceptComposition(undefined, 2, false, review), g = guardFor({ ...review, compositionIntent: ri, requestedHelpers: ri.helpers });
    await g.call(); g.finish({ text: JSON.stringify({ schemaVersion: 1, verdict: 'PASS', findings: [{ checkId: 'control', verdict: 'PASS', reason: 'Concrete control.', citations: [test + ':1'] }] }) });
    assert.equal(g.guard.state.reviewerVerdict, 'PASS'); assert.equal(g.publications.some(p => p.name === 'smoke-result.json'), false);
    for (const helpers of [undefined, binding.requestedHelpers().slice(0,1), binding.requestedHelpers().slice(1)]) {
      const w = await world(); await w.run('launch', { pattern: undefined, reviewChecks: undefined, plan: undefined, requestedHelpers: helpers });
      assert.equal(w.counts().hosts, 1, JSON.stringify(w.diagnostics())); assert.equal(w.cfg().budget.logical.planner, 1);
    }
    assert.deepEqual(binding.requestedHelpers().map(h => h.agent), ['planner','coder','reviewer']);
    const ordinary = { ...base, requestedHelpers: binding.requestedHelpers().slice(1), compositionIntent: binding.acceptComposition(binding.requestedHelpers().slice(1), 2, true) };
    delete ordinary.pattern; delete ordinary.smokeChecks;
    const normal = guardFor(ordinary); assert.ok((await normal.call()).block);
    assert.equal(binding.assertComposition({ level: 3, compositionIntent: binding.acceptComposition(undefined, 3, false) }), undefined);
  });
  console.log(JSON.stringify({ groups, retainedRED: '7630137a independent pre-edit entry/policy/binding refuses missing smoke; working review-only control',
    actualChildrenStarted: 0, limitations: 'Finite production-source metadata/fs/runtime/service/producer/ownership fixtures; no SDK/model/install or OS whole-launch proof. Outer ordinary operation supplies actual execution authority.' }));
  assert.deepEqual(failures, [], 'Item4 smoke causal failures: ' + failures.join(', '));
})();
