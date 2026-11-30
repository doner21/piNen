'use strict';
// ONE finite built-in-only causal source test. Historical suites are read as
// finite seam SOURCE, never imported/executed. No disk writes or real children.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { PassThrough } = require('node:stream');
const { StringDecoder } = require('node:string_decoder');
const { EventEmitter } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const scripts = 'agent/skills/headless-orchestration/scripts/';
const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-milestone-blind-baseline/';
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const hash = s => createHash('sha256').update(s).digest('hex');
const plain = v => JSON.parse(JSON.stringify(v));
const test = 'agent/skills/headless-orchestration/tests/item4-milestone-blind.test.cjs';
const artifact = 'agent/extensions/lib/headless-patterns.cjs';
const brief = 'Complete exact owner authority — café 雪 🚀.\r\nInspect the candidate and run the required test.\nSafety: no writes, providers, services, subprocesses, retries or extra scope.\nOwner theory deliberately retained: suspect the parser.\n';
const manifest = p => ({ id: p === test ? 'regression' : 'candidate', path: p, bytes: fs.readFileSync(path.join(root, p)).length, sha256: hash(fs.readFileSync(path.join(root, p))) });
const contract = { schemaVersion: 1, milestoneId: 'item4', ownerBriefSha256: hash(brief),
  criteria: [{ id: 'inspect', text: 'Inspect the candidate and run the required test.', artifactIds: ['candidate','regression'], testArtifactId: 'regression' }],
  artifacts: [manifest(artifact), manifest(test)] };
const publicRequest = { level: 2, pattern: 'milestone-blind-v1', task: brief, cwd: root,
  sourceRoot: path.resolve('C:/item4-virtual-live-source'), writeSet: [artifact, test], evidenceRoots: [], blindReview: contract };
// Only physical observations are substituted for endpoint-drift negatives.
// Reads/opened hashing are real read-only source reads. No fixture is written.
let drift = '';
const descriptors = new Map();
function changed(stat, file) {
  if (!drift || path.resolve(file) !== path.resolve(root, artifact)) return stat;
  const value = Object.create(stat);
  if (drift === 'identity') Object.defineProperty(value, 'ino', { value: stat.ino + 1n });
  if (drift === 'hardlink') Object.defineProperty(value, 'nlink', { value: 2n });
  if (drift === 'unknown') Object.defineProperty(value, 'ino', { value: 0n });
  return value;
}
const pinFS = { ...fs,
  lstatSync: (p, o) => changed(fs.lstatSync(p, o), p),
  openSync(p, f) { const fd = fs.openSync(p, f); descriptors.set(fd, p); return fd; },
  closeSync(fd) { descriptors.delete(fd); return fs.closeSync(fd); },
  fstatSync: (fd, o) => changed(fs.fstatSync(fd, o), descriptors.get(fd)),
};
function load(name, special = {}) {
  const module = { exports: {} };
  Function('require', 'module', 'exports', read('agent/extensions/lib/' + name))(id => Object.hasOwn(special, id) ? special[id]
    : id.startsWith('node:') ? require(id) : require(path.resolve(root, 'agent/extensions/lib', id)), module, module.exports);
  return module.exports;
}
const policy = load('headless-patterns.cjs', { 'node:fs': pinFS });
const binding = load('l2-request-binding.cjs', { './headless-patterns.cjs': policy });
const current = load('setup-check.cjs', { './headless-patterns.cjs': policy, './l2-request-binding.cjs': binding });
const intent = binding.acceptComposition(undefined, 2, false, publicRequest);
const base = { ...publicRequest, requestedHelpers: intent.helpers, compositionIntent: intent };
// Reuse exactly the review-only -> supplied-plan finite world and stock
// validator seams. Change import/effect boundaries and task DATA only.
let prefix = read('agent/skills/headless-orchestration/tests/item4-review-only.test.cjs');
prefix = prefix.slice(0, prefix.indexOf('function testCollection('))
  .replace("const fixture = 'agent/skills/headless-orchestration/tests/fixtures/item4-review-only-baseline/';", '')
  .replace("const binding = require('../../../extensions/lib/l2-request-binding.cjs');", '')
  .replace("const policy = require('../../../extensions/lib/headless-patterns.cjs');", '')
  .replace("const current = require('../../../extensions/lib/setup-check.cjs');", '')
  .replace(/^const brief = .*;$/m, '').replace(/^const artifact = .*;$/m, '').replace(/^const test = .*;$/m, '')
  .replace(/^const publicRequest = .*;$/m, '').replace(/^const intent = .*;$/m, '').replace(/^const base = .*;$/m, '')
  .replace("const scopedRequire = id => id.endsWith('standard-test-operations.cjs') ? standard : require(path.resolve(root, scripts, id));", "const scopedRequire = id => id.endsWith('headless-patterns.cjs') ? policy : id.endsWith('l2-request-binding.cjs') ? binding : id.endsWith('standard-test-operations.cjs') ? standard : require(path.resolve(root, scripts, id));")
  .replace('function guardFor(preparedCfg = base)', 'function guardFor(preparedCfg = base, options = {})')
  .replace('beforeDispatch: async () => {}, readTask: () => brief,', 'beforeDispatch: options.admission || (async () => {}), readTask: options.readTask || (() => brief),')
  .replace("if (options.oldProducer) delete api.patternContract;", "if (options.oldProducer) delete api.patternContract; if (options.oldBlindProducer) delete api.blindContract;");
// The worldSource string is itself finite source, not evaluated historical groups.
prefix = prefix.replace('const worldGlobals =', `worldSource = worldSource
  .replace('if (options.actualPlan !== undefined) files.set(file, JSON.stringify({ ...request, plan: options.actualPlan }));', 'if (options.actualContract) files.set(file, JSON.stringify({ ...request, blindReview: options.actualContract }));')
  .replace('if (options.oldProducer) delete api.patternContract;', 'if (options.oldProducer) delete api.patternContract; if (options.oldBlindProducer) delete api.blindContract;');
const worldGlobals =`);
const x = Function('require', '__dirname', 'binding','policy','current','brief','artifact','test','publicRequest','intent','base', prefix
  + '\nreturn { world, guardFor, standard, receipts, freshness, syntheticRuntime, sourceRoot, models, importsOff, sanitizeWorkerValue, deny };')
  (require, __dirname, binding, policy, current, brief, artifact, test, publicRequest, intent, base);
const { world, guardFor, standard, receipts, freshness, syntheticRuntime, sourceRoot, models, importsOff, deny } = x;
const run = (w, action = 'launch', overrides = {}) => w.run(action, { ...plain(publicRequest), requestedHelpers: undefined, plan: undefined, ...overrides });
const valid = (cfg = base, verdict = 'PASS') => ({ schemaVersion: 1, contractSha256: cfg.blindPins?.contractSha256 || policy.pinBlind(cfg).contractSha256, verdict,
  findings: [...cfg.blindReview.criteria.map(c => c.id), 'owner-authority'].map(criterionId => ({ criterionId, verdict, reason: 'Synthetic model assessment; not model-quality proof.', citations: [{ artifactId: 'owner-brief', lineStart: 1, lineEnd: 2 }] })) });
function configured(contractValue = contract) {
  const cfg = { ...plain(base), blindReview: plain(contractValue), task: brief };
  cfg.compositionIntent = binding.acceptComposition(undefined, 2, false, { ...publicRequest, blindReview: contractValue });
  cfg.blindPins = policy.pinBlind(cfg); return cfg;
}
// Existing real collector and line consumer qualify explicitly SYNTHETIC event
// receipts. They are consumer-policy inputs, never native/model/test evidence.
const subagent = read('agent/extensions/subagent.ts');
const tooling = read('pi-orchestrator-extension/src/worker-test-tooling.ts');
const toolingArguments = Function('path', 'STANDARD_TEST_BINDING_FLAG', stripTypeScriptTypes(tooling.slice(tooling.indexOf('export function standardHelperToolingArguments('), tooling.indexOf('export function parseStandardTestCommand(')).replace('export function','function'), { mode:'transform' }) + '\nreturn standardHelperToolingArguments;')(path, 'standard-helper-test-binding');
const consumerSource = subagent.slice(subagent.indexOf('function getAssistantText('), subagent.indexOf('// History is for FAILED'))
  + subagent.slice(subagent.indexOf('export function createSubagentLineConsumer('), subagent.indexOf('\nasync function runSubagent('));
const createConsumer = Function(stripTypeScriptTypes(consumerSource.replace('export function', 'function'), { mode: 'transform' }) + '\nreturn createSubagentLineConsumer;')();
function operationEvents(cfg, { outcome = 'PASS', mutate, count = 1, role = 'reviewer', helper = 'reviewer' } = {}) {
  const events = [];
  for (let n = 0; n < count; n++) {
    const id = 'inner-test-' + n, absoluteTest = path.resolve(root, test);
    const launchId = role + '-' + hash(helper + '\0' + id).slice(0, 12) + '-' + randomUUID(), scratch = path.join(path.dirname(root), launchId);
    const facts = { started: true, pid: 234, spawnerror: null, setupError: null, closecode: 0, signal: null, joined: true, launchRequestedAt: '2026-11-08T00:00:00.000Z' };
    const ref = { operation: 'pi-test-node-file', role, helperCallId: helper, toolCallId: id, test: absoluteTest, requestedTest: absoluteTest,
      status: outcome, stage: 'test-result', code: outcome === 'PASS' ? null : 'TEST_NOT_PASSED', scratch, resultPath: path.join(scratch, 'test-output', launchId, 'result.json'), launchId,
      syntax: { ...facts }, bootstrapSyntax: { ...facts }, runner: { ...facts }, strictResult: { schemaVersion: 1, launchId,
        started: true, pid: 235, spawnerror: null, setupError: null, closecode: outcome === 'PASS' ? 0 : 1, signal: null, joined: true, testPassed: outcome === 'PASS' }, testPassed: outcome === 'PASS' };
    mutate?.(ref);
    const result = { content: [{ type: 'text', text: JSON.stringify(ref) }], details: ref };
    events.push({ type: 'tool_execution_start', toolName: 'bash', toolCallId: id, args: { command: 'pi-test-node-file ' + JSON.stringify({ test: absoluteTest }), timeout: null } },
      { type: 'tool_execution_end', toolName: 'bash', toolCallId: id, isError: false, result },
      { type: 'message_end', message: { role: 'toolResult', toolName: 'bash', toolCallId: id, isError: false, ...result } });
  }
  return events;
}
function collection(cfg, options) {
  const c = standard.createCollector({ cwd: root, sourceRoot, writeSet: cfg.writeSet, evidenceRoots: [], role: options?.role || 'reviewer', helperCallId: options?.helper || 'reviewer' }, syntheticRuntime);
  const consumer = createConsumer(undefined, c);
  for (const e of operationEvents(cfg, options)) consumer.parseLine(JSON.stringify(e));
  return c.snapshot();
}
// Whole unchanged ordinary createSubagentExtension / execute / runSubagent.
// Only inert TypeBox, FS/runtime/ownership effects are supplied. Capture actual
// argv, generated appended system and actual stdin after activation.
function ordinaryProducer(w, cfg, observations, options = {}) {
  const file = path.join(root, 'agent/extensions/subagent.ts');
  const text = stripTypeScriptTypes(subagent, { mode: 'transform' }).replace(/^import .*;\r?$/gm, '')
    .replace(/^const (?:publicRequire = createRequire|\{[^\n]+\} = (?:createRequire|publicRequire))[^\n]*;\r?$/gm, '')
    .replace('export default function subagentExtension', 'function subagentExtension').replace(/^export /gm, '')
    .replaceAll('import.meta.url', JSON.stringify(require('node:url').pathToFileURL(file).href));
  const ownership = {
    prepareOwnedWorker(command, argv, childOptions, recorder, beforeCreate) {
      assert.equal(childOptions.windowsHide, true); assert.equal(childOptions.shell, false);
      observations.argv.push([...argv]); observations.system.push(argv[argv.indexOf('--append-system-prompt') + 1]);
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
      let start, end, natural = false;
      const started = new Promise(r => { start = r; }), ended = new Promise(r => { end = r; });
      const streamsClosed = Promise.all([child.stdin, child.stdout, child.stderr].map(s => new Promise(r => s.once('close', () => { observations.streamCloses++; r(); }))));
      const member = { pid: 123, parentPid: 122, born: '2026-11-08T00:00:01.0000000Z' }, observer = { pid: 122, parentPid: 121, born: '2026-11-08T00:00:00.0000000Z' };
      const snapshot = () => ({ schemaVersion: 1, ownership: 'windows-job-v1', launchId: recorder.launchId, phaseId: 'in_memory:' + recorder.launchId,
        rootPid: 123, rootBorn: member.born, observedAt: '2026-11-08T00:00:05Z', members: [member], survivors: natural ? [] : [member], unknown: options.unknownClosure ? ['unproven'] : [], status: natural && !options.unknownClosure ? 'clean' : 'unknown',
        nativeJob: { schemaVersion: 1, launchId: recorder.launchId, phaseId: 'in_memory:' + recorder.launchId, attemptId: recorder.launchId, root: member, observer, sequence: 1,
          active: natural ? 0 : 1, total: 1, rootClosed: natural, empty: natural, observerEnded: natural, membersSha256: hash(JSON.stringify([member])) } });
      recorder.attachOwnership({ current: snapshot }); beforeCreate(() => { child.pid = 123; start(child); });
      const chunks = []; child.stdin.on('data', b => chunks.push(b));
      child.stdin.on('finish', () => {
        observations.inputs.push(Buffer.concat(chunks).toString('utf8'));
        const output = options.text || JSON.stringify(valid(cfg));
        for (const event of operationEvents(cfg, options)) child.stdout.write(JSON.stringify(event) + '\n');
        child.stdout.write(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: output }] } }) + '\n{"type":"agent_end"}\n');
        child.stderr.write('NO_FORCE_KILL_GUARD_READY:v1\n'); child.exitCode = 0; child.signalCode = null; child.emit('exit', 0, null);
        let drains = 0;
        const drain = () => { if (++drains === 2) { natural = true; observations.closes++; child.emit('close', 0, null); streamsClosed.then(end); } };
        child.stdout.once('end', drain); child.stderr.once('end', drain); child.stdout.end(); child.stderr.end();
      });
      observations.children++; return { worker: child, started, ended };
    }, activateOwnedWorker() { observations.activations++; },
  };
  const Type = new Proxy({}, { get: () => (...args) => ({ args }) });
  const context = { Buffer, console, StringDecoder, randomUUID, Type, join: path.join,
    createCapture: require('../../../extensions/lib/helper-diagnostics.cjs').createCapture,
    withFreshness: freshness.withFreshness, freshnessLine: freshness.freshnessLine, toolBoundary: options.toolBoundary || ((_pi, _name, fn) => fn),
    sanitizeWorkerValue: x.sanitizeWorkerValue, sanitizeWorkerText: require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs').sanitizeWorkerText,
    createCollector: standard.createCollector, sameRuntime: freshness.sameRuntime,
    standardHelperToolingArguments: value => toolingArguments(value),
    process: { platform: 'win32', env: { PI_HEADLESS_COORDINATOR_NO_FORCE_KILL: '1' } },
    getAgentDir: () => path.join(cfg.runDir, 'runtime/agent'), existsSync: () => true,
    readdirSync: () => ['reviewer.json'], readFileSync: p => { observations.roleReads++; return w.files.get(p); }, writeFileSync: deny,
    observeRuntime: () => plain(syntheticRuntime), resolveRuntime: () => plain(syntheticRuntime),
    resolvePiChildCommand: () => ({ command: cfg.nodeExe, argsPrefix: [cfg.piCli], launchRuntime: 'node', runtimeFreshness: { ...plain(syntheticRuntime), executable: cfg.nodeExe, launchRuntime: 'node' } }),
    createRequire: () => () => () => ({ import: async () => ownership }),
    NO_FORCE_KILL_GUARD_READY_MARKER: 'NO_FORCE_KILL_GUARD_READY:v1', spawn: deny, killOwnedProcessTree: deny,
  };
  // Same realm as the real collector's strict JSON/prototype contract. Only
  // effect capabilities are injected; no foreign-prototype exception is added.
  return Function(...Object.keys(context), text + '\nreturn createSubagentExtension;')(...Object.values(context));
}
// Reuse whole production host/completion seam, replacing its fixture-only
// producer with the whole ordinary producer above (NOT a fake success result).
let hostSeam = read('agent/skills/headless-orchestration/tests/item4-smoke.test.cjs');
hostSeam = hostSeam.slice(hostSeam.indexOf('async function finalizedHost('), hostSeam.indexOf('const groups ='));
const producerStart = hostSeam.indexOf('  const createSubagentExtension =');
const producerEnd = hostSeam.indexOf('\n  const sdk =', producerStart);
hostSeam = hostSeam.slice(0, producerStart) + `  const observations = { argv: [], system: [], inputs: [], children: 0, closes: 0, streamCloses: 0, activations: 0, roleReads: 0 };
  const createSubagentExtension = ordinaryProducer(w, cfg, observations);
` + hostSeam.slice(producerEnd);
hostSeam = hostSeam.replace('registerTool: t =>', 'registerCommand() {}, registerTool: t =>').replace('async function finalizedHost(w, cfg)', 'async function finalizedHost(w, cfg, marker = "UNTRUSTED HISTORY")')
  .replace('/Named smoke-v1 ONLY/', '/Named milestone-blind-v1 ONLY/').replace("task: 'UNTRUSTED HISTORY'", 'task: marker')
  .replace('tools.subagent.execute(toolCallId, input)', "tools.subagent.execute(toolCallId, input, undefined, undefined, { cwd: root, mode: 'json' })")
  .replace('for (const fn of hooks.tool_result)', 'for (const fn of hooks.tool_result || [])')
  .replace("if (id.endsWith('standard-test-operations.cjs')) return standard;", "if (id.endsWith('headless-patterns.cjs')) return policy; if (id.endsWith('l2-request-binding.cjs')) return binding; if (id.endsWith('standard-test-operations.cjs')) return standard;")
  .replace("assert.equal(authorized, 1);", "assert.equal(observations.children, 1); assert.equal(observations.closes, 1); assert.equal(observations.streamCloses, 3); assert.equal(observations.activations, 1);")
  .replace("assert.equal(completion.durableVerdict, 'unknown')", "assert.equal(completion.durableVerdict, 'PASS')")
  .replace("assertCoverage(completion.smokeCoverage, 'PASS');", "assert.equal(completion.blindReview.verdict, 'PASS'); assert.equal(completion.blindReview.tests.coverage.status, 'PASS');")
  .replace("assert.equal(w.files.has(path.join(cfg.runDir, 'reviewer-verdict.json')), false);", "assert.equal(JSON.parse(w.files.get(path.join(cfg.runDir, 'reviewer-verdict.json'))).verdict, 'PASS');")
  .replace("assert.equal(w.files.has(path.join(cfg.runDir, 'failed.json')), false, JSON.stringify(hostFailure));", "if (hostFailure) console.log(JSON.stringify({ hostFailure })); assert.equal(w.files.has(path.join(cfg.runDir, 'failed.json')), false, JSON.stringify(hostFailure));")
  .replace('return completion;', 'return { completion, observations };')
  .replace('message: error.message, at: error.stack?.split(\'\\n\')[1]', "message: error.message, at: error.stack?.split('\\n').slice(1,6)");
const finalizedHost = Function('require','assert','fs','path','root','scripts','read','importsOff','ordinaryProducer','policy','binding','standard','x','brief','intent','plain','syntheticRuntime','performance','Buffer',
  'return (' + hostSeam + ');')(require, assert, fs, path, root, scripts, read, importsOff, ordinaryProducer, policy, binding, standard, x, brief, intent, plain, syntheticRuntime, performance, Buffer);
const groups = [], failures = [];
async function check(name, fn) {
  try { await fn(); groups.push({ name, status: 'PASS' }); }
  catch (e) { failures.push(name); groups.push({ name, status: 'FAIL', code: e.code || 'ASSERTION_FAILED', detail: String(e.message).split('\n')[0].slice(0, 240), location: String(e.stack).split('\n').filter(s => /^\s+at /.test(s)).slice(0, 2).map(s => s.trim()) }); }
  finally { drift = ''; }
}
const finish = (g, options = {}) => g.finish({ text: JSON.stringify(valid(g.cfg)), collection: collection(g.cfg), ...options });
(async () => {
  assert.equal(process.argv.length, 2);
  await check('RED exact independent baseline registered entry refuses selector before wake; review-only control works', async () => {
    const records = ['index.ts','headless-patterns.cjs','l2-request-binding.cjs'].map(name => {
      const source = path.join(root, name === 'index.ts' ? 'agent/extensions/headless-coordinator/index.ts' : 'agent/extensions/lib/' + name);
      const pair = require('../../../../tooling/fixture-copy.cjs').pair(source, path.join(root, fixture, name));
      return { ...pair, sha256: hash(fs.readFileSync(pair.fixture)) };
    });
    assert.equal(require('../../../../tooling/fixture-copy.cjs').verify(records).files, 3);
    const hashes = { 'index.ts':'f3ecf6060c308f831c1f6a89c2dad34b8ce4f952fd27b22ecd2d9125fdba2bcb', 'headless-patterns.cjs':'73aa95134edc964377eadb9c246cfb9b6a45097831c27c1509484ed7521e1e0b', 'l2-request-binding.cjs':'27bb6bd5e2c90b491c64b8021c93d6fd1f98de29b325f179eb60b03e557391f3' };
    for (const record of records) assert.equal(record.sha256,hashes[path.basename(record.fixture)]);
    const baseline = (name, p) => { const module = { exports: {} }; Function('require','module','exports',read(fixture + name))(id => id === './headless-patterns.cjs' ? p : id.startsWith('node:') ? require(id) : require(path.resolve(root,'agent/extensions/lib',id)), module, module.exports); return module.exports; };
    const oldPolicy = baseline('headless-patterns.cjs'), oldBinding = baseline('l2-request-binding.cjs',oldPolicy);
    const w = await world(current, undefined, { entrySource: read(fixture + 'index.ts'), entryBinding: oldBinding });
    assert.equal((await w.run('dry-run', { pattern: 'review-only-v1', reviewChecks: [{ id: 'control', requirement: 'Inspect', references: [artifact] }], requestedHelpers: undefined, plan: undefined })).details.status, 'ready');
    const before = w.counts(); await assert.rejects(() => run(w), /HEADLESS_COORDINATOR_REFUSED/); assert.deepEqual(w.counts(),before); assert.equal(before.wakes,0);
  });
  let green, launched;
  await check('GREEN actual entry/both transports/fresh preparation/full unchanged stock validator', async () => {
    green = await world(); launched = await run(green);
    assert.deepEqual(green.counts(), { wakes: 1, launches: 1, hosts: 1, virtualChildren: 2 }, JSON.stringify(green.diagnostics()));
    assert.deepEqual(green.admissions.map(a => a.status), ['PASS','PASS']);
    for (const r of [...green.requests, ...green.launchedRequests]) {
      assert.equal(r.task,brief); assert.deepEqual(r.blindReview,contract); assert.deepEqual(r.writeSet,publicRequest.writeSet); assert.deepEqual(r.evidenceRoots,[]); assert.equal(r.cwd,root);
      assert.deepEqual(r.requestedHelpers,plain(intent.helpers)); assert.deepEqual(r.compositionIntent,plain(intent));
    }
    const cfg = green.cfg();
    const stored = JSON.parse(green.files.get(path.join(cfg.runDir,'config.json')));
    assert.deepEqual(stored, plain(cfg), 'serialized config preserves all authority');
    assert.doesNotThrow(() => binding.assertComposition(stored), 'serialized composition admitted');
    assert.doesNotThrow(() => policy.recheckBlind(stored,stored.blindPins), 'serialized pins admitted');
    assert.deepEqual(plain(cfg.budget.logical), { planner:0,writer:0,reviewer:1 }); assert.equal(cfg.budget.minimum,3); assert.equal(cfg.budget.ceiling,12); assert.equal(cfg.budget.maxRetries,0); assert.equal(cfg.budget.preflight,true);
    assert.deepEqual(plain(cfg.blindPins),plain(policy.pinBlind(publicRequest)));
    assert.equal(green.files.get(path.join(cfg.runDir,'task.md')),brief);
    const role = JSON.parse(green.files.get(path.join(cfg.runDir,'runtime/agent/agents/reviewer.json'))); assert.deepEqual(role.tools,['read','bash','grep','find','ls']);
    assert.equal([...green.files.keys()].filter(p => /agents[\\/].*\.json$/.test(p)).length,2);
    const literal = green.files.get(cfg.commandFile), configFile = path.join(cfg.runDir,'config.json');
    for (const [from,to] of [['--max-retries 0','--max-retries 1'],['--no-force-kill',''],['--planner-count 1','--planner-count 0'],['--verifier-model gpt-6-astra:high','--verifier-model gpt-6.1-sol:high'],['/orchestrate run ','Named L2 ']]) {
      green.files.set(cfg.commandFile,literal.replace(from,to)); assert.throws(() => green.validateConfig(configFile));
    }
    green.files.set(cfg.commandFile,literal); assert.equal(green.validateConfig(configFile).cfg.pattern,'milestone-blind-v1');
  });
  await check('whole ordinary producer argv/system/stdin -> real guard/collector -> finalized publication/completion/status; history-independent', async () => {
    assert.ok(green); const first = await finalizedHost(green,green.cfg(),'PLANNER_DIAGNOSIS WRITER_VERDICT COORDINATOR_HISTORY MALICIOUS_ROLE');
    const w = await world(); await run(w); const second = await finalizedHost(w,w.cfg(),'OTHER_PLANNER OTHER_WRITER OTHER_COORDINATOR OTHER_ROLE');
    assert.deepEqual(first.observations.inputs,second.observations.inputs); assert.deepEqual(first.observations.system,second.observations.system);
    const input = first.observations.inputs[0], system = first.observations.system[0];
    assert.ok(input.includes(brief)); assert.ok(input.includes('suspect the parser')); assert.ok(input.includes(contract.ownerBriefSha256)); assert.ok(input.includes(green.cfg().blindPins.contractSha256));
    for (const marker of ['PLANNER_DIAGNOSIS','WRITER_VERDICT','COORDINATOR_HISTORY','MALICIOUS_ROLE','OTHER_PLANNER','OTHER_WRITER','OTHER_COORDINATOR','OTHER_ROLE']) { assert.ok(!input.includes(marker)); assert.ok(!system.includes(marker)); }
    assert.match(input,/owner-authority/); assert.match(input,/dispatch-input-only/); assert.match(input,/not.*OS|OS confidentiality/);
    assert.ok(first.observations.argv[0].includes('--no-session')); assert.ok(first.observations.argv[0].includes('--append-system-prompt'));
    const observed = await green.producer.status(launched.details.runDir,launched.details.launchId,'/fixture/owner-session');
    assert.equal(observed.durableVerdict,'PASS'); assert.deepEqual(observed.blindReview,first.completion.blindReview); assert.deepEqual(observed.modelSettlement,first.completion); assert.match(observed.cleanup.wholeLaunch,/unknown/);
  });
  await check('compact public conflicts/keys/IDs/references/limits/stale capability; setup/fresh preparation refusal', async () => {
    const edits = [{ level:3 },{ action:'status' },{ requestedHelpers:plain(intent.helpers) },{ plan:'{}' },{ reviewChecks:[] },{ smokeChecks:[] },{ fixtureWrites:[] },{ testWrites:[] },{ argv:[] },{ runtime:{} },{ blindReview:{ ...contract, extra:true } },{ blindReview:{ ...contract,schemaVersion:2 } },{ blindReview:{ ...contract,ownerBriefSha256:'0'.repeat(64) } },{ blindReview:{ ...contract,criteria:[contract.criteria[0],contract.criteria[0]] } },{ blindReview:{ ...contract,artifacts:[contract.artifacts[0],contract.artifacts[0]] } },{ blindReview:{ ...contract,criteria:[{ ...contract.criteria[0],text:'not in authority' }] } },{ blindReview:{ ...contract,criteria:[{ ...contract.criteria[0],artifactIds:['missing'] }] } }];
    for (const override of edits) { const w = await world(); await assert.rejects(() => run(w,'launch',override)); assert.equal(w.counts().wakes,0); assert.equal(w.counts().virtualChildren,0); }
    const stale = await world(current,undefined,{ oldBlindProducer:true }); await assert.rejects(() => run(stale)); assert.equal(stale.counts().wakes,0);
    const dry = await world(); assert.equal((await run(dry,'dry-run')).details.status,'ready'); assert.equal(dry.counts().hosts,0); assert.equal(dry.counts().wakes,0);
    const missing = await world(current,undefined,{ toolFailure:'python' }); assert.equal((await run(missing)).details.status,'refused'); assert.equal(missing.counts().wakes,0);
    const sourceDrift = await world(current,undefined,{ drift:true }); assert.equal((await run(sourceDrift)).isError,true); assert.equal(sourceDrift.counts().launches,0);
    const badContract = plain(contract); badContract.artifacts[0].sha256 = '0'.repeat(64);
    const hashMismatch = await world(); assert.equal((await run(hashMismatch,'launch',{ blindReview:badContract })).details.status,'refused'); assert.equal(hashMismatch.counts().wakes,0);
    const actual = await world(current,undefined,{ actualContract:badContract }); await run(actual); assert.equal(actual.counts().hosts,0);
    for (const mode of ['hardlink','unknown']) { drift = mode; assert.throws(() => policy.pinBlind(publicRequest)); } drift = '';
  });
  await check('guard checkpoints bind task/criteria/scope/artifact and identical-byte identity at initialization/admission/producer/result/completion', async () => {
    const cfg = configured(); drift = 'identity'; assert.throws(() => guardFor(cfg)); drift = '';
    for (const mutate of [g => { g.cfg.task += 'drift'; }, g => { g.cfg.blindReview.criteria[0].text = 'Safety'; }, g => { g.cfg.writeSet.push('outside'); }, () => { drift = 'identity'; }]) {
      const g = guardFor(configured()); mutate(g); assert.ok((await g.call()).block); drift = '';
    }
    const during = guardFor(configured(),{ admission:async () => { drift = 'identity'; } }); assert.ok((await during.call()).block); drift = '';
    let task = brief; const changedTask = guardFor(configured(),{ readTask:() => task }); task += 'drift'; assert.ok((await changedTask.call()).block);
    const producer = guardFor(configured()); await producer.call(); const call = producer.guard.state.calls.get('reviewer');
    const params = { ...intent.helpers[0],task:call.task,...plain(producer.guard.boundary) };
    assert.equal(producer.guard.authorizeProducer('reviewer',params).task,call.task); assert.throws(() => producer.guard.authorizeProducer('reviewer',{ ...params,task:'role prose' }));
    drift = 'identity'; assert.throws(() => producer.guard.authorizeProducer('reviewer',params)); drift = '';
    const result = guardFor(configured()); await result.call(); drift = 'identity'; finish(result,{ text:JSON.stringify(valid(result.cfg,'FAIL')) }); assert.equal(result.guard.state.blindReview.verdict,'UNKNOWN'); assert.equal(result.guard.state.blindReview.semanticVerdict,'FAIL'); drift = '';
    const end = guardFor(configured()); await end.call(); finish(end); assert.equal(end.guard.state.reviewerVerdict,'PASS'); drift = 'identity'; end.guard.finalizePublication(); assert.equal(end.guard.state.reviewerVerdict,'UNKNOWN');
  });
  await check('strict decoded keys/digest/findings/citations/coverage; semantic FAIL survives independent UNKNOWN', async () => {
    const cfg = configured(), good = JSON.stringify(valid(cfg));
    const invalid = ['{}','prose '+good,'```json\n'+good+'\n```',good.replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'),good.replace('"verdict":"PASS"','"verdict":"PASS","ver\\u0064ict":"PASS"'),good.replace(cfg.blindPins.contractSha256,'0'.repeat(64))];
    for (const mutate of [v => { v.findings.pop(); },v => { v.extra=1; },v => { v.findings[0].citations[0].lineEnd=999999; },v => { v.findings[0].citations[0].artifactId='missing'; },v => { v.verdict='FAIL'; },v => { v.findings[0].criterionId='owner-authority'; }]) { const v = valid(cfg); mutate(v); invalid.push(JSON.stringify(v)); }
    for (const text of invalid) { assert.throws(() => policy.validateBlindVerdict(text,contract,cfg.blindPins,brief)); const g = guardFor(cfg); await g.call(); finish(g,{ text }); const b = g.guard.state.blindReview; assert.equal(b.verdict,'UNKNOWN'); assert.deepEqual(b.coverage,{ requested:2,passed:0,failed:0,unknown:2 }); }
    const g = guardFor(cfg); await g.call(); finish(g,{ text:JSON.stringify(valid(cfg,'FAIL')),closure:'unknown' }); assert.equal(g.guard.state.blindReview.semanticVerdict,'FAIL'); assert.equal(g.guard.state.blindReview.verdict,'UNKNOWN'); assert.equal(g.guard.state.blindReview.coverage.failed,2);
  });
  await check('composition-owned exact test accounting: failed/missing/extra/forged/stages/closure/replay and qualified zero', async () => {
    for (const options of [{ outcome:'FAIL' },{ count:0 },{ count:2 },{ role:'coder' },{ helper:'forged' },...['syntax','bootstrapSyntax','runner','strictResult'].map(stage => ({ mutate:r => { r[stage].joined=false; } })),{ mutate:r => { r.strictResult.launchId='forged'; } },{ mutate:r => { r.strictResult.started=false; } },{ mutate:r => { r.strictResult.pid=0; } }]) {
      const g = guardFor(configured()); await g.call(); finish(g,{ collection:collection(g.cfg,options) }); const b = g.guard.state.blindReview;
      assert.equal(b.verdict,options.outcome === 'FAIL' ? 'FAIL' : 'UNKNOWN'); assert.equal(b.tests.coverage.status,options.outcome === 'FAIL' ? 'FAIL' : 'UNKNOWN');
      if (options.outcome === 'FAIL') assert.equal(b.criteria[0].status,'FAIL'); if (options.count === 2) assert.equal(g.guard.state.results[0].standardTestOperations.operations.length,2);
      assert.ok((await g.call('reviewer',{},'replay')).block);
    }
    for (const options of [{ retained:null },{ collection:null },{ closure:'missing' },{ closure:'failed' },{ isError:true }]) { const g = guardFor(configured()); await g.call(); finish(g,options); assert.equal(g.guard.state.blindReview.verdict,'UNKNOWN'); }
    const noTests = plain(contract); delete noTests.criteria[0].testArtifactId; const g = guardFor(configured(noTests)); await g.call(); finish(g,{ collection:collection(g.cfg,{ count:0 }) }); assert.equal(g.guard.state.blindReview.verdict,'PASS'); assert.deepEqual(g.guard.state.blindReview.tests.coverage,{ status:'PASS',requested:0,passed:0,failed:0,unknown:0 });
    const unqualifiedZero = guardFor(configured(noTests)); await unqualifiedZero.call(); finish(unqualifiedZero,{ collection:null }); assert.equal(unqualifiedZero.guard.state.blindReview.verdict,'UNKNOWN');
    const dropped = { ...publicRequest,task:brief+'pi-test-node-file '+JSON.stringify({ test:path.resolve(root,test) }),blindReview:{ ...noTests,ownerBriefSha256:hash(brief+'pi-test-node-file '+JSON.stringify({ test:path.resolve(root,test) })) } }; assert.throws(() => policy.resolvePattern(dropped));
  });
  await check('narrow compatibility: default PEV/sole planner/supplied plan/review-only/smoke/L3 unchanged selectors', async () => {
    assert.deepEqual(binding.requestedHelpers().map(r => r.agent),['planner','coder','reviewer']); assert.equal(binding.requestedHelpers([binding.requestedHelpers()[0]]).length,1);
    const ordinary = await world(); assert.equal((await ordinary.run('dry-run',{ pattern:undefined,blindReview:undefined,plan:undefined })).details.status,'ready');
    const review = await world(); assert.equal((await review.run('dry-run',{ pattern:'review-only-v1',requestedHelpers:undefined,plan:undefined,reviewChecks:[{ id:'control',requirement:'Inspect',references:[artifact] }] })).details.status,'ready');
    const smoke = await world(); assert.equal((await smoke.run('dry-run',{ pattern:'smoke-v1',requestedHelpers:undefined,plan:undefined,smokeChecks:['review-only-contract'],writeSet:['agent/skills/headless-orchestration/tests/item4-review-only.test.cjs'] })).details.status,'ready');
    assert.equal(binding.acceptComposition(undefined,3,false,{}).level,3);
    const pair = binding.requestedHelpers().slice(1), supplied = { level:2,task:brief,cwd:root,writeSet:[artifact],evidenceRoots:[],requestedHelpers:pair };
    supplied.compositionIntent = binding.acceptComposition(pair,2,true,supplied); supplied.plan = JSON.stringify({ plannerCount:0,tasks:[{ id:'one',description:'Inspect the candidate',dependsOn:[] }] }); assert.equal(current.executableSuppliedPlan(supplied),true); assert.ok(current.suppliedPlanTask(supplied).startsWith(brief));
  });
  console.log(JSON.stringify({ schemaVersion:1,groups,failures,limits:'Synthetic model/ownership/test events prove consumer policy, not native/model quality, whole-launch closure, filesystem locking or ambient CLI confidentiality. No source-test children started.' }));
  assert.equal(failures.length,0,failures.join('; '));
})();
