'use strict';
// Finite offline production-seam checks. No argv, dependencies, subprocesses,
// service/provider calls, caches or workspace writes. VM children below are
// EventEmitters, not OS children; real-use/whole-tree qualification is deferred.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { stripTypeScriptTypes, syncBuiltinESMExports } = require('node:module');
const { pathToFileURL } = require('node:url');
const { EventEmitter } = require('node:events');
const root = path.resolve(__dirname, '../../../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const deny = () => { throw Error('REAL_EFFECT_DENIED'); };
// Make accidental use of a default production process/network seam terminal.
const cp = require('node:child_process'), net = require('node:net');
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[name] = deny;
net.createConnection = net.connect = deny;
for (const protocol of ['node:http', 'node:https']) { const api = require(protocol); api.request = api.get = deny; }
globalThis.fetch = deny; syncBuiltinESMExports();
const plain = value => JSON.parse(JSON.stringify(value));
const safety = require('../../../../pi-orchestrator-extension/src/plan-safety.cjs');
const scope = require('../../../../pi-orchestrator-extension/src/write-scope.cjs');
const { collector, checkRequest, requestPlanContract, directory, writableScope } = require('../../../extensions/lib/setup-check.cjs');
const { acceptComposition } = require('../../../extensions/lib/l2-request-binding.cjs');
const { publicModelMetadata } = require('../../../extensions/lib/runtime-freshness.cjs');
const intent = acceptComposition(undefined, 3, false);
const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
  input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
const input = { level: 3, task: 'Implement only authorized bytes', cwd: '/fixture/workspace', sourceRoot: '/fixture/source', evidenceRoots: ['/fixture/evidence'],
  writeSet: ['src/', 'tests/*.cjs'], publicModels: models, compositionIntent: intent };
const goodPlan = { predicted_write_set: ['src/a.ts'], tasks: [{ id: 'task-1', description: 'Implement a', dependsOn: [], agent: 'coder', model: 'gpt-6.1-sol', provider: 'openai-codex' }] };
const contract = requestPlanContract(input);
function codes(plan, policy = contract) { return safety.validateRawPlan(plan, policy).findings.map(f => f.code); }
function functionSource(source, name) {
  const start = source.indexOf('function ' + name + '('); assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const failures = [], groups = [];
async function check(name, operation) {
  const start = performance.now();
  try { await operation(); groups.push({ name, status: 'PASS', elapsedMs: performance.now() - start }); }
  catch (error) { failures.push(name); groups.push({ name, status: 'FAIL', code: error.code || 'ASSERTION_FAILED', detail: String(error.message).split('\n')[0].slice(0, 256), elapsedMs: performance.now() - start }); }
}
(async () => {
  const started = performance.now();
  const setup = await import(pathToFileURL(path.join(root, 'agent/skills/headless-orchestration/scripts/setup-check.mjs')).href);
  const prepared = await import(pathToFileURL(path.join(root, 'agent/skills/headless-orchestration/scripts/prepared-setup.mjs')).href);
  const layout = await import(pathToFileURL(path.join(root, 'agent/skills/headless-orchestration/scripts/frozen-runtime-layout.mjs')).href);
  await check('raw gate rejects before the unchanged lossy/fallback parser; good control', () => {
    const source = read('pi-orchestrator-extension/src/ordinary-registration.ts');
    const context = { extractJson: text => { try { return JSON.parse(text); } catch { return null; } }, optionalString: value => typeof value === 'string' ? value : undefined,
      stringArray: value => Array.isArray(value) ? value.filter(v => typeof v === 'string') : undefined,
      parseWriteSetInput: value => value, parseProtectedAreaForecast: () => [], parseExpectsFileChange: () => undefined, classifyPlanTaskEffects: () => ({ validationOnly: false }) };
    const code = ['parsePlan', 'normalizePlanTask', 'inferDefaultExpectsFileChange'].map(name => functionSource(source, name)).join('\n');
    vm.runInNewContext(stripTypeScriptTypes(code, { mode: 'transform' }) + '\nthis.oldParser = parsePlan;', context);
    const bad = { tasks: [{ id: 'a', description: 'Implement', agent: 'reviewer', model: 'wrong' }, null] };
    assert.equal(context.oldParser(JSON.stringify(bad), 'owner').tasks.length, 1); // Prior path silently drops null/role/model.
    assert.equal(context.oldParser('{bad', 'owner').tasks.length, 1); // Prior path fabricates a writer.
    assert.ok(codes(bad).includes('PLAN_REVIEWER_AS_WRITER'));
    assert.ok(codes(bad).includes('PLAN_TASK_OBJECT_REQUIRED'));
    assert.deepEqual(codes('{bad'), ['PLAN_JSON_REQUIRED']);
    assert.deepEqual(codes(goodPlan), []);
    assert.deepEqual(codes('```json\n' + JSON.stringify(goodPlan) + '\n```'), []);
    assert.throws(() => safety.assertRawPlan(bad, contract), /RAW_PLAN_REFUSED/);
    for (const anchor of ['parsedPlan = parsePlan(planner.text', 'let plan = parsePlan(planner.text']) {
      const i = source.indexOf(anchor); assert.ok(i > 0); assert.match(source.slice(i - 100, i), /assertRawPlan\(planner.text, pevPlanContract\(params, agents\)\)/);
    }
    const sibling = read('pi-orchestrator-extension/src/shapes/plan-execute-verify.ts');
    assert.ok(sibling.indexOf('assertRawPlan(planner.text, planContract)') < sibling.indexOf('const parsedPlan = parsePlan(planner.text'));
  });
  await check('all independent raw plan faults; duplicate, bad deps, cycle, scope, controls and reviewer', () => {
    const bad = { executorCount: 2, verifierCount: 3, model: 'wrong', predicted_write_set: ['outside.txt'], tasks: [
      { id: 'same', description: 'Implement', agent: 'reviewer', model: 'wrong', dependsOn: 1, fixtureWrites: ['other.txt'] },
      { id: 'same', description: 4, dependsOn: [] }, null ] };
    const found = codes(bad);
    for (const code of ['PLAN_ONE_WRITER_REQUIRED', 'PLAN_CONTROL_OVERRIDE', 'PLAN_AUTHORITY_OVERRIDE', 'PLAN_DUPLICATE_ID', 'PLAN_DEPENDENCIES_TYPE',
      'PLAN_WRITE_OUTSIDE_CONTRACT', 'PLAN_AGENT_OVERRIDE', 'PLAN_REVIEWER_AS_WRITER', 'PLAN_ROUTE_OVERRIDE', 'PLAN_TASK_DESCRIPTION_REQUIRED', 'PLAN_TASK_OBJECT_REQUIRED']) assert.ok(found.includes(code), code);
    for (const tasks of [[{ id: 'a', description: 'x', dependsOn: ['missing'] }], [{ id: 'a', description: 'x', dependsOn: ['a'] }]]) assert.ok(codes({ tasks }).some(code => /DEPENDENCY/.test(code)));
    assert.ok(codes({ tasks: 'wrong' }).includes('PLAN_TASKS_REQUIRED'));
    assert.ok(codes({ tasks: [{ id: 'a', description: 'x', expectsFileChange: {}, modelOverride: {} }] }).includes('PLAN_EFFECT_TYPE'));
    assert.ok(codes({ tasks: [{ id: 'a', description: 'x', modelOverride: {} }] }).includes('PLAN_TASK_AUTHORITY_OVERRIDE'));
    assert.deepEqual(codes({ tasks: [{ id: 'a', description: '  Implement a  ', expects_file_change: 'true' }] }), []);
    assert.ok(codes({ tasks: [{ id: 'x', description: 'x', model: 'wrong', writerCount: 2 }] }).includes('PLAN_TASK_AUTHORITY_OVERRIDE'));
    assert.ok(codes({ tasks: [{ id: 'x', description: 'x', predicted_write_set: ['src/../outside'] }] }).includes('PLAN_WRITE_PATH_INVALID'));
    const params = { workerExecutionConstraints: { noForceKill: true }, executorAgent: 'coder', verifierAgent: 'reviewer', plannerAgent: 'planner',
      executorProvider: 'openai-codex', executorModel: 'gpt-6.1-sol:high', plannerModel: 'gpt-6-astra:high', verifierModel: 'gpt-6-astra:high',
      maxRetries: 0, concurrency: 1, maxSubagents: 12, predictedWriteSet: input.writeSet };
    assert.equal(safety.pevPlanContract(params, new Map()).singleWriter, true);
    const plannerOnly = requestPlanContract({ ...input, level: 2, requestedHelpers: [{ agent: 'planner' }] });
    assert.equal(plannerOnly.singleWriter, false);
    assert.equal(plannerOnly.executorAgent, 'planner');
    assert.deepEqual(codes({ tasks: [{ id: 'a', description: 'Analyze' }, { id: 'b', description: 'Analyze again' }] }, plannerOnly), []);
    const agents = new Map([['coder', { provider: 'p', model: 'm' }], ['researcher', { provider: 'p', model: 'm' }]]);
    const ordinary = safety.pevPlanContract({ executorAgent: 'coder', executorProvider: 'p', executorModel: 'm', concurrency: 2 }, agents);
    assert.equal(ordinary.singleWriter, false);
    assert.deepEqual(codes({ executorConcurrency: 2, tasks: [{ id: 'a', description: 'Research', agent: 'researcher', model: 'm', provider: 'p' }, { id: 'b', description: 'Implement', dependsOn: ['a'] }] }, ordinary), []);
    assert.equal(safety.buildExecutionWaves([{ id: 'a', dependsOn: [] }, { id: 'b', dependsOn: ['a'] }]).length, 2);
  });
  await check('shared matcher retains ordinary glob/directory/absolute behavior', () => {
    const source = read('pi-orchestrator-extension/src/write-set.ts');
    const names = ['normalizeWriteSetEntry', 'isWindowsReservedDevicePath', 'escapeRegex', 'isAbsoluteEntry', 'toNativePath', 'normalizeAbsoluteFsPath', 'pathInsideOrEqual', 'relativeVariantForCwd', 'allowedEntryVariants', 'entryToMatcher'];
    const context = { path, process, WINDOWS_RESERVED_DEVICE_BASENAME: /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i };
    vm.runInNewContext(stripTypeScriptTypes(names.map(n => functionSource(source, n)).join('\n'), { mode: 'transform' }) + '\nthis.legacy=(file,allowed,cwd)=>{const n=normalizeWriteSetEntry(file).toLowerCase();return !n||isWindowsReservedDevicePath(n)||allowed.some(e=>allowedEntryVariants(e,cwd).some(v=>entryToMatcher(v)(n)));};', context);
    for (const allowed of [['src/'], ['src/*.ts'], ['src/**'], ['a[1].cjs'], ['C:/work/src/'], ['/work/src/']]) for (const file of ['src/a.ts', 'src/deep/a.ts', 'src/', 'outside', 'a[1].cjs', 'SRC/A.TS', '', 'C:/work/src/a.ts']) for (const cwd of [undefined, 'C:/work', '/work']) assert.equal(Boolean(scope.fileMatchesWriteSet(file, allowed, cwd)), context.legacy(file, allowed, cwd), [file, allowed, cwd].join('|'));
    assert.deepEqual(scope.planEntriesOutsideContract(['src/', 'tests/a.cjs', 'outside'], input.writeSet), ['outside']);
  });
  await check('directory leaves and multi-fault aggregate do not erase good evidence', async () => {
    assert.throws(() => directory(__filename)); assert.equal(directory(__dirname), __dirname);
    assert.equal(writableScope(__dirname, 'item2-setup.test.cjs'), __filename);
    const bad = { ...input, evidenceRoots: ['file', 'missing', 'folder'], publicModels: models.map(m => ({ ...m, baseUrl: 'http://wrong' })),
      fixtureWrites: ['outside.txt'], testWrites: ['tests/good.cjs', 'outside.fixture'], plan: { tasks: [{ id: 'a', description: 'x', agent: 'reviewer' }] } };
    const c = await checkRequest(bad, collector(), { writable: () => true, directory: value => { if (['file', 'missing'].includes(value)) throw Error('NOT_DIRECTORY'); return value; } });
    const report = c.report();
    assert.equal(report.status, 'refused');
    for (const id of ['path.evidence.0', 'path.evidence.1', 'model.gpt-6-astra', 'model.gpt-6.1-sol', 'effects.fixtureWrites', 'effects.testWrites', 'plan.raw']) assert.ok(report.checks.some(row => row.id === id && row.status === 'error'), id);
    assert.ok(report.checks.some(row => row.id === 'path.evidence.2' && row.status === 'ok'));
    const good = (await checkRequest({ ...input, plan: goodPlan, fixtureWrites: ['src/fixture.txt'], testWrites: ['tests/test.cjs'] }, collector(), { directory: v => v, writable: () => true })).report();
    assert.equal(good.status, 'ready');
    const invalidModels = models.map(m => ({ ...m, thinkingLevelMap: { high: 'low' } }));
    assert.throws(() => publicModelMetadata(invalidModels));
  });
  const environment = { PATH: '/fixture/isolated-tools', PI_NODE_PATH: '/fixture/node', PSModuleAnalysisCachePath: '/external/cache/ModuleAnalysisCache' };
  const runtime = { cli: '/fixture/runtime/cli.js', packageRoot: '/fixture/runtime', sourceRoot: input.sourceRoot };
  function seams(overrides = {}) {
    return { directory: v => v, writable: () => true, outerEnvironment: () => environment, resolveRuntime: () => runtime, admitPreparationNode: env => { assert.equal(env, environment); },
      probeTool: (name, env) => { assert.equal(env, environment); return { name }; },
      gitFiles: async () => ({ stdout: 'offline-only' }), readGitOutput: () => 'a'.repeat(40),
      selection: () => '/fixture/shared', validateInstallations: entries => { assert.equal(entries.length, 2); },
      sharedPreflight: async (_cfg, env, selected) => { assert.notEqual(env, process.env); return selected; }, ...overrides };
  }
  await check('real generated PATH reaches real Python resolver/probe/collector; prior and absent refuse at both levels', () => require('./item2-python.test.cjs')(root, setup, prepared));
  await check('complete setup control, exact isolated tool environment, Git and deferred plan; no real effects', async () => {
    const result = await setup.inspectSetup(input, '/external/run', seams());
    assert.equal(result.collector.report().status, 'ready');
    for (const id of ['runtime.selection', 'environment.generated', 'tool.node', 'tool.bash', 'tool.python', 'git.source', 'git.workspace', 'shared.selection', 'shared.installations', 'shared.readiness']) assert.ok(result.collector.checks.some(row => row.id === id && row.status === 'ok'), id);
    assert.ok(result.collector.checks.some(row => row.id === 'plan.raw' && row.code === 'GENERATED_PLAN_CONTENT_DEFERRED'));
    assert.equal(result.collector.report().modelRequests, 0);
    const result2 = await setup.inspectSetup(input, '/external/run', seams({ probeTool: (name, env) => { assert.equal(env.PATH, environment.PATH); if (name === 'bash') throw Error('ISOLATED_BASH_ABSENT_DESPITE_PARENT'); } }));
    assert.equal(result2.collector.checks.find(c => c.id === 'tool.bash').status, 'error');
    assert.equal(result2.collector.checks.find(c => c.id === 'tool.node').status, 'ok');
  });
  await check('runtime refusal, multiple tool/Git faults, unavailable/nonready/conflicting shared status aggregate', async () => {
    const result = await setup.inspectSetup({ ...input, fixtureWrites: ['outside'] }, '/external/run', seams({
      resolveRuntime: deny, probeTool: deny, gitFiles: deny, sharedPreflight: async () => { const error = Error('offline unavailable'); error.code = 'UNAVAILABLE'; throw error; } }));
    const report = result.collector.report();
    assert.equal(report.status, 'refused');
    for (const id of ['effects.fixtureWrites', 'runtime.selection', 'tool.node', 'tool.bash', 'tool.python', 'git.source', 'git.workspace', 'shared.readiness']) assert.ok(report.checks.some(c => c.id === id && c.status === 'error'), id);
    assert.equal(report.checks.find(c => c.id === 'shared.installations').status, 'blocked');
    for (const code of ['UNAVAILABLE', 'RELOGIN', 'CONFLICT']) {
      const result = await setup.inspectSetup(input, '/external/run', seams({ sharedPreflight: async () => { const e = Error('private-not-published'); e.code = code; throw e; } }));
      assert.equal(result.collector.report().status, 'refused');
      assert.equal(result.collector.checks.find(c => c.id === 'shared.readiness').code, 'SHARED_' + code);
      assert.ok(!JSON.stringify(result.collector.report()).includes('private-not-published'));
    }
    let selected = '/fixture/shared';
    const drift = await setup.inspectSetup(input, '/external/run', seams({ selection: () => selected, sharedPreflight: async () => { selected = '/fixture/drift'; return '/fixture/shared'; } }));
    assert.equal(drift.collector.checks.find(c => c.id === 'shared.readiness').code, 'SHARED_CONFLICT');
    const absent = await setup.inspectSetup(input, '/external/run', seams({ selection: () => undefined, sharedPreflight: deny }));
    assert.equal(absent.collector.checks.find(c => c.id === 'shared.readiness').status, 'blocked');
  });
  await check('finite actual probe producer: hidden shell:false exclusive outputs, close not spawn; no OS child', async () => {
    for (const name of ['node', 'bash', 'python']) {
      const opened = [], closed = [], child = new EventEmitter(); child.pid = 123;
      const promise = setup.probeTool(name, environment, '/external/run', {
        resolve: (n, env) => { assert.equal(n, name); assert.equal(env, environment); return '/fixture/' + n; },
        filesystem: { openSync: (p, flags) => { assert.equal(flags, 'wx'); opened.push(p); return opened.length; }, closeSync: fd => closed.push(fd),
          statSync: () => ({ size: 100 }), readFileSync: file => file.endsWith('.stderr') ? '' : name === 'node' ? 'v24.14.0\n' : name === 'bash' ? 'GNU bash, version 5.2.37(1)-release\n' : 'Python 3.13.0\n' },
        spawnChild: (_cmd, args, options) => { assert.equal(options.windowsHide, true); assert.equal(options.shell, false); assert.equal(options.env, environment); assert.deepEqual(options.stdio, ['ignore', 1, 2]); assert.deepEqual(args, name === 'python' ? ['-I', '-S', '--version'] : ['--version']); return child; },
      });
      child.emit('spawn'); assert.equal(closed.length, 0);
      child.emit('close', 0, null);
      assert.equal((await promise).closeCode, 0); assert.deepEqual(closed, [1, 2]);
    }
    assert.throws(() => setup.probeVersion('bash', '/external/run', { statSync: () => ({ size: 10 }), readFileSync: () => 'not bash' }), /TOOL_VERSION_REQUIRED/);
    assert.throws(() => setup.admitPreparationNode({ PI_NODE_PATH: path.join(__dirname, 'not-a-node-executable') }));
    assert.doesNotThrow(() => setup.admitPreparationNode({ PI_NODE_PATH: process.execPath }));
    assert.throws(() => setup.resolveTool('bash', { PATH: '' }), /ISOLATED_TOOL_UNAVAILABLE/);
    assert.throws(() => setup.resolveTool('python', { PATH: '' }), /ISOLATED_TOOL_UNAVAILABLE/);
  });
  await check('actual non-keyed L3 selector/validator are pure, fresh and independent of writable run', () => {
    const paths = path.win32, launchId = '12345678-1234-1234-1234-123456789abc'; let writes = 0, linked;
    const existing = new Set(['C:\\', 'C:\\t', 'C:\\t\\pi-headless-' + launchId, 'C:\\source', 'C:\\workspace', 'C:\\evidence']);
    const filesystem = { lstatSync: p => { if (!existing.has(p)) { const e = Error('absent'); e.code = 'ENOENT'; throw e; } return { isDirectory: () => true, isSymbolicLink: () => p === linked }; },
      realpathSync: { native: p => p }, mkdirSync: () => { writes++; } };
    const request = { launchId, runDir: 'C:\\t\\pi-headless-' + launchId, sourceRoot: 'C:\\source', cwd: 'C:\\workspace', evidenceRoots: ['C:\\evidence'] };
    const dependencies = { filesystem, paths, tempRoot: 'C:\\t' };
    const actual = layout.selectFrozenRoot(request, request.runDir, dependencies);
    assert.equal(actual, 'C:\\t\\pi-fr-' + launchId); assert.notEqual(actual, request.runDir);
    assert.equal(writes, 0); assert.equal(existing.has(actual), false);
    assert.throws(() => layout.validateFrozenRoot(request, request.runDir, actual, dependencies));
    existing.add(actual);
    assert.throws(() => layout.selectFrozenRoot(request, request.runDir, dependencies)); // No reuse/adoption after allocation or race.
    assert.equal(layout.validateFrozenRoot(request, request.runDir, actual, dependencies), actual);
    assert.throws(() => layout.validateFrozenRoot(request, request.runDir, request.runDir, dependencies));
    linked = actual;
    assert.throws(() => layout.validateFrozenRoot(request, request.runDir, actual, dependencies));
    linked = undefined; existing.delete(actual);
    assert.throws(() => layout.selectFrozenRoot({ ...request, cwd: 'C:\\t' }, request.runDir, dependencies));
    assert.throws(() => layout.selectFrozenRoot({ ...request, launchId: 'bad' }, request.runDir, dependencies));
    assert.equal(writes, 0);
    const producer = read('agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs');
    assert.ok(producer.indexOf('selectFrozenRoot(request, root)') < producer.indexOf('freeze = await'));
    assert.ok(producer.indexOf('validateFrozenRoot(request, root, frozenRoot)') > producer.indexOf('freeze = await'));
    assert.ok(!producer.includes('level3-kit') && !producer.includes('selectKitCache'));
  });
  await check('final prepared gate aggregates independent metadata/scripts faults; dry-run never dispatches', async () => {
    const calls = [];
    const operations = Object.fromEntries(['config', 'environment', 'admission', 'scripts', 'sdk', 'metadata'].map(name => [name, () => { calls.push(name); if (['admission', 'scripts', 'metadata'].includes(name)) throw Error('synthetic'); }]));
    const c = collector(); await prepared.checkPreparedSetup(c, operations);
    assert.deepEqual(calls, ['config', 'environment', 'admission', 'scripts', 'metadata']);
    assert.equal(c.checks.find(row => row.id === 'prepared.sdk').status, 'blocked');
    assert.equal(c.report().status, 'refused'); assert.equal(prepared.mayDispatchSetup(c.report(), false), false);
    const good = collector(); await prepared.checkPreparedSetup(good, Object.fromEntries(Object.keys(operations).map(name => [name, () => true])));
    assert.equal(prepared.mayDispatchSetup(good.report(), true), false); assert.equal(prepared.mayDispatchSetup(good.report(), false), true);
    assert.equal(prepared.mayDispatchSetup({ schemaVersion: 1, status: 'unknown', checks: [] }, false), false);
  });
  await check('actual headless entry: dry/refused zero scheduler/launch; final drift refuses', async () => {
    let entry = read('agent/extensions/headless-coordinator/index.ts');
    entry = entry.replace(/^import .*?;\r?\n/gm, '').replaceAll('import.meta.url', 'moduleURL').replace('export default function', 'function');
    const Type = new Proxy({}, { get: (_target, name) => name === 'Object' ? properties => ({ properties }) : (...args) => ({ args }) });
    async function run(action, setupStatus, drift) {
      let launched = 0, wakes = 0, validated = 0; const hooks = {}, tool = {};
      const producer = { compositionContract: 'l2-composition-v1', validateLaunchInput: () => { validated++; }, dryRunRequest: async () => ({ schemaVersion: 1, status: setupStatus, checks: [], sourceRuntime: { revision: 'before' } }),
        launchRequest: () => { launched++; return { launchId: 'fixture', statusPath: '/external/status' }; }, status: deny };
      const runtimeApi = { unobservedRuntime: () => ({}), withFreshness: value => value, toolBoundary: (_pi, _name, fn) => fn,
        resolveRuntime: () => ({ revision: drift ? 'after' : 'before' }), sameRuntime: (a, b) => a.revision === b.revision };
      const context = { Type, randomUUID: () => '12345678-1234-1234-1234-123456789abc', isDeepStrictEqual: require('node:util').isDeepStrictEqual,
        structuredClone, moduleURL: pathToFileURL(path.join(root, 'agent/extensions/headless-coordinator/index.ts')).href,
        validateToolArguments: (_schema, call) => call.arguments,
        createRequire: () => id => id === './launch.cjs' ? producer : id.endsWith('l2-request-binding.cjs') ? { acceptComposition } : runtimeApi };
      vm.runInNewContext(stripTypeScriptTypes(entry, { mode: 'transform' }) + '\nthis.install = headlessCoordinator;', context);
      const pi = { on: (name, fn) => { (hooks[name] ||= []).push(fn); }, registerTool: value => Object.assign(tool, value), events: { emit: (_name, payload) => { wakes++; payload.reply(Promise.resolve({ details: { id: 'wake' } })); } } };
      context.install(pi);
      const ctx = { cwd: input.cwd, sessionManager: { getSessionFile: () => '/owner/session' }, modelRegistry: { find: (_p, id) => models.find(m => m.id === id) } };
      const args = { action, level: 3, task: input.task, cwd: input.cwd, writeSet: input.writeSet };
      for (const fn of hooks.tool_execution_start) fn({ toolName: 'headless_coordinator', toolCallId: 'call', args }, ctx);
      const canonical = tool.prepareArguments(args);
      for (const fn of hooks.tool_call) assert.equal(fn({ toolName: 'headless_coordinator', toolCallId: 'call', input: canonical }, ctx), undefined);
      const result = await tool.execute('call', canonical, undefined, undefined, ctx);
      return { launched, wakes, validated, result };
    }
    const dry = await run('dry-run', 'ready', false); assert.equal(dry.wakes, 0); assert.equal(dry.launched, 0); assert.equal(dry.validated, 0); assert.equal(dry.result.details.status, 'ready');
    const refused = await run('launch', 'refused', false); assert.equal(refused.wakes, 0); assert.equal(refused.launched, 0);
    const good = await run('launch', 'ready', false); assert.equal(good.wakes, 1); assert.equal(good.launched, 1);
    const changed = await run('launch', 'ready', true); assert.equal(changed.wakes, 1); assert.equal(changed.launched, 0); assert.equal(changed.result.isError, true);
  });
  await check('real setup allocation and public launch sequencing keep immutable fresh identities', () => require('./item2-handoff-fixture.cjs').allocation(root));
  await check('production L2 live SDK separation and L3 frozen config admission', () => require('./item2-handoff-fixture.cjs').runtimeLayouts(root));
  await check('actual dry-run producer uses isolated preparation, never launch; unavailable result refuses', () => require('./item2-handoff-fixture.cjs').producer(root));
  await check('actual Windows bridge handoff controls without OS children', () => require('./item2-handoff-fixture.cjs')(root));
  await check('actual generated-window ordering witness in independent external CODE copies', async () => {
    const scratch = await require('./item2-handoff-fixture.cjs').generatedWindow(root);
    assert.ok(scratch);
  });
  await check('whole changed TypeScript parses without SDK/dependency imports', async () => {
    const preparer = await import(pathToFileURL(path.join(root, 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
    assert.equal(typeof preparer.prepareCoordinator, 'function');
    for (const file of ['agent/extensions/headless-coordinator/index.ts', 'pi-orchestrator-extension/src/ordinary-registration.ts', 'pi-orchestrator-extension/src/shapes/plan-execute-verify.ts', 'pi-orchestrator-extension/src/write-set.ts']) assert.ok(stripTypeScriptTypes(read(file), { mode: 'transform' }).length > 0);
    for (const file of ['agent/extensions/lib/setup-check.cjs', 'agent/extensions/lib/runtime-freshness.cjs', 'agent/extensions/headless-coordinator/launch.cjs', 'agent/extensions/headless-coordinator/projection-worker.cjs', 'pi-orchestrator-extension/src/plan-safety.cjs', 'pi-orchestrator-extension/src/write-scope.cjs']) new vm.Script(read(file), { filename: file });
  });
  console.log(JSON.stringify({ groups, elapsedMs: performance.now() - started, fixtureOnly: true, actualChildrenStarted: 0 }));
  assert.deepEqual(failures, [], 'Offline production seam failures: ' + failures.join(', '));
})();
