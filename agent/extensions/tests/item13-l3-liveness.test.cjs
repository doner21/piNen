'use strict';
// Offline production-path regression. No argv, dependencies, disk writes, native
// calls, SDK host, timers or OS children. All publications below live in memory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash, randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');
const deny = () => { throw Error('OFFLINE_BOUNDARY_REFUSED'); };
const redactor = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const freshness = require('../lib/runtime-freshness.cjs');
const inventory = require('../../../pi-orchestrator-extension/src/process-inventory.cjs');
const NOW = Date.parse('2026-11-09T12:00:00.000Z');
let clock = NOW;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}
const files = new Map();
const run = path.join(root, 'virtual-item13', 'current');
const outer = path.join(root, 'virtual-item13');
const host = path.join(outer, 'run');
const phaseFile = path.join(run, 'phase-0-writer.result.json');
const absent = () => Object.assign(Error('absent'), { code: 'ENOENT' });
const memory = {
  readFileSync(file) { const bytes = files.get(path.resolve(file)); if (bytes === undefined) throw absent(); return bytes; },
  existsSync(file) { return files.has(path.resolve(file)); },
  readdirSync(dir) { return [...files.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file)); },
};
const put = (file, value) => files.set(file, JSON.stringify(value));
// Exact, finite import seams. Unknown/new imports fail rather than execute.
function once(text, from, to = '') {
  assert.equal(text.split(from).length, 2, 'unique source anchor: ' + from.slice(0, 75));
  return text.replace(from, to);
}
function between(text, first, next) {
  assert.equal(text.split(first).length, 2); assert.equal(text.split(next).length, 2);
  const start = text.indexOf(first), end = text.indexOf(next, start);
  assert.ok(end > start); return text.slice(start, end);
}
function evaluate(text, bindings, names, typescript = true) {
  let js = typescript ? stripTypeScriptTypes(text, { mode: 'transform' }) : text;
  js = js.replace(/^export /gm, '');
  assert.doesNotMatch(js, /^\s*(?:import |export )/m);
  const context = { Date: Clock, structuredClone, Buffer, console,
    process: { pid: 900001, platform: 'win32', env: {}, kill: deny },
    performance: { timeOrigin: NOW - 100000 } };
  // Same-realm objects are essential: production sanitation deliberately
  // refuses foreign prototypes. Lexically inject every observation capability
  // instead of manufacturing cross-realm extension/publication objects.
  const scope = { ...context, ...bindings };
  return vm.runInThisContext(`(function(${Object.keys(scope).join(',')}) {\n${js}\nreturn {${names.join(',')}};\n})`)(...Object.values(scope));
}
function tsModule(name, imports, bindings, names) {
  let text = source(name);
  assert.equal((text.match(/^import /gm) || []).length, imports.length, 'finite import set: ' + name);
  for (const line of imports) text = once(text, line);
  return evaluate(text, bindings, names);
}
const admission = tsModule('pi-orchestrator-extension/src/run-admission.ts', [
  'import fs from "node:fs";', 'import { AsyncLocalStorage } from "node:async_hooks";',
  'import path from "node:path";', 'import { createHash, randomUUID } from "node:crypto";',
  'import { readLegacyAdmission } from "./legacy-admission";',
  'import type { ProcessTreeInventory } from "./process-generation";',
  'import { observeHostPublication } from "./host-publications";',
], { fs: memory, path, AsyncLocalStorage, createHash, randomUUID,
  readLegacyAdmission: deny, observeHostPublication: deny },
['RunAdmissionStore', 'inspectRunAccounting', 'cleanAttempt', 'resourceClosed']);
const generation = tsModule('pi-orchestrator-extension/src/process-generation.ts', [
  'import { RunAdmissionStore, cleanAttempt, resourceClosed } from "./run-admission";',
  'import fs from "node:fs";', 'import path from "node:path";',
  'import { spawnSync } from "node:child_process";',
  'import { createHash, randomUUID } from "node:crypto";',
  'import { validProcessGeneration as validMember, processInventoryRows } from "./process-inventory.cjs";',
], { ...admission, fs: memory, path, spawnSync: deny, createHash, randomUUID,
  validMember: inventory.validProcessGeneration, processInventoryRows: inventory.processInventoryRows },
['NativeJobTracker', 'assessProcessTree', 'readRunProcessTrees', 'snapshotProcesses']);
// The lifecycle dependency is an inspection-only authority seam, not a new
// lifecycle implementation. Preserve the actual action selection/filtering.
const supervision = source('pi-orchestrator-extension/src/supervision.ts');
const lifecycle = evaluate(
  between(supervision, 'function baseNextActions(', 'function unsettledRetryReason(') +
  between(supervision, 'export function lifecycleEligibility(', '/** Native-producing inputs'),
  { path, validateLoadedSupervisionState: state => assert.ok(['executing', 'terminal', 'cancelled'].includes(state.status)),
    lifecycleAuthorityIneligibility: () => 'offline inspection-only authority',
    supervisorAcceptanceIneligibility: () => 'offline inspection-only authority' }, ['lifecycleEligibility']);
const liveImports = [
  'import fs from "node:fs";',
  'import { inspectRunAccounting, RunAdmissionStore } from "./run-admission";',
  'import path from "node:path";', 'import { createHash } from "node:crypto";',
  'import { atomicWriteJsonSync } from "./run-state";',
  'import { snapshotProcesses, readRunProcessTrees } from "./process-generation";',
  'import { lifecycleEligibility, type SupervisionRunState } from "./supervision";',
  'import { sanitizeWorkerFailureDiagnostics, type WorkerFailureDiagnostics } from "./streaming-redactor.cjs";',
];
function loadLive(name) {
  return tsModule(name, liveImports, { fs: memory, path, createHash, ...admission, ...generation,
    ...lifecycle, atomicWriteJsonSync: deny, sanitizeWorkerFailureDiagnostics: redactor.sanitizeWorkerFailureDiagnostics }, ['refreshLiveStatus']);
}
const baseline = loadLive('reference/item13-baseline/live-status.ts');
const current = loadLive('pi-orchestrator-extension/src/live-status.ts');
const birth = '2026-11-09T11:55:00.1234567Z';
const observer = { pid: 410, parentPid: 400, born: '2026-11-09T11:54:00.0000000Z' };
const worker = { pid: 420, parentPid: 410, born: birth };
const child = { pid: 430, parentPid: 420, born: '2026-11-09T11:56:00.0000000Z' };
const stamp = at => new Date(at).toISOString();
let attempts = 0;
function fixture(options = {}) {
  files.clear(); clock = options.at ?? NOW - 1000;
  const tracker = new generation.NativeJobTracker({ launchId: 'worker-launch', phaseId: phaseFile }, 'attempt-' + ++attempts, observer);
  tracker.started(worker);
  tracker.observe({ type: 'sample', sequence: 1, active: options.clean ? 0 : 1,
    total: options.descendant ? 2 : 1, rootClosed: !!(options.closed || options.clean), empty: !!options.clean,
    uncertain: !!options.uncertain, members: options.clean || options.countOnly ? [] : options.descendant ? [child] : [worker] });
  if (options.inaccessible) tracker.fail('native_observation_inaccessible');
  if (options.clean && !options.missingClosure) tracker.observerClosed(true);
  let tree = tracker.sample();
  if (options.mutate) { options.mutate(tree); tree = generation.assessProcessTree(tree, { rows: [] }); }
  // This is the published native/admission boundary used by the real reader.
  const clean = options.clean && !options.missingClosure;
  const a = { id: 'attempt', batchId: 'batch', role: 'coder', operation: 'work',
    state: clean ? 'settled' : 'started', consumed: true, releaseClaimed: true, creation: 'root_observed',
    model: clean ? 'success' : 'pending', streamIntegrity: clean ? 'complete' : 'pending',
    transportDrained: !!clean, cleanupComplete: !!clean, observerEnded: !!clean,
    ownership: clean ? 'clean' : tree.unknown.length ? 'unknown' : 'open', integrityFailures: [],
    resultFile: phaseFile, ...(!options.noTree ? { tree } : {}) };
  put(path.join(run, 'admission.json'), { schemaVersion: 1, revision: 1, runId: 'current', owner: 'offline-owner',
    policy: { cap: 1, automaticCeiling: false, retries: 0, continuations: 0, healthRequired: false, binding: 'fixture' },
    health: { state: 'disabled', batches: [] }, batches: [{ id: 'batch', kind: 'work', predecessors: [], members: ['attempt'], sealed: true }],
    attempts: [a], facts: [], ...(options.stopped ? { stopped: 'CANCELLED' } : {}) });
  const state = { runId: 'current', status: options.status || 'executing', terminalOutcome: options.outcome,
    updatedAt: stamp(NOW - 60000), runtime: { hostInstanceId: '440:1794225000000' },
    audit: { activeWorkers: options.audit ? [{ pid: worker.pid, phase: 'audit' }] : [], detachedWorkers: [], infrastructureFailures: [] },
    pauseReason: options.unsafe ? 'password=ITEM13_SYNTHETIC_NOT_A_CREDENTIAL' : undefined };
  put(path.join(run, 'supervision.json'), state);
  put(path.join(run, 'state.json'), { runId: 'current', phases: options.noCandidate ? [] : [{ index: 0, name: 'writer', status: clean ? 'done' : 'running' }] });
  if (!options.noCandidate) put(phaseFile, { kind: 'subagent-phase-result', status: clean ? 'complete' : 'running',
    pid: worker.pid, launchId: 'worker-launch', startedAt: '2026-11-09T11:54:59.000Z',
    heartbeatAt: stamp(options.heartbeat ?? NOW - 30000), activeSilenceAlarms: [],
    ...(options.sidecar || {}) });
  clock = NOW;
  const observe = pid => pid === 440 ? { status: 'dead', evidence: 'ESRCH' }
    : options.probe || { status: 'unknown', reason: 'offline_identity_unavailable' };
  const refresh = mod => mod.refreshLiveStatus(run, { now: new Clock(), observeProcess: observe, publish: false });
  const facts = generation.readRunProcessTrees(run, observe);
  const before = refresh(baseline), after = refresh(current);
  // Dispose the in-memory tracker registry naturally, never any OS process.
  if (!clean) tracker.observerClosed(false);
  return { before, after, facts, state };
}
const rootRow = value => value.activeWorkers.find(row => row.pid === worker.pid);
function unknown(options) {
  const pair = fixture(options);
  assert.equal(pair.before.going, 'unknown'); assert.equal(pair.after.going, 'unknown');
  assert.notEqual(rootRow(pair.after)?.liveness, 'alive');
  assert.equal(JSON.stringify(pair.after), JSON.stringify(pair.before), 'negative control must preserve baseline');
  return pair;
}
const causal = fixture({ audit: true });
assert.equal(causal.facts.status, 'survivors'); assert.equal(causal.facts.trees[0].status, 'survivors');
assert.equal(causal.before.going, 'unknown'); assert.equal(rootRow(causal.before).liveness, 'unknown');
assert.equal(causal.after.going, 'going'); assert.equal(rootRow(causal.after).liveness, 'alive');
assert.equal(rootRow(causal.after).launchId, 'worker-launch');
assert.equal(causal.after.heartbeatAt, stamp(NOW - 30000), 'never manufacture a heartbeat');
assert.equal(causal.after.processTrees.trees[0].observedAt, stamp(NOW - 1000));
assert.equal(JSON.stringify(causal.after.lifecycle), JSON.stringify(causal.before.lifecycle));
assert.equal(JSON.stringify(causal.after.accounting), JSON.stringify(causal.before.accounting));
assert.ok(!causal.after.lifecycle.allowedNextActions.includes('continue'));
assert.ok(!causal.after.lifecycle.allowedNextActions.includes('accept'));
// A demand for going decisively fails on the independently supplied baseline.
assert.throws(() => assert.equal(causal.before.going, 'going'), { code: 'ERR_ASSERTION' });
const control = fixture({ noCandidate: true });
assert.equal(control.before.going, 'going'); assert.equal(control.after.going, 'going');
assert.equal(JSON.stringify(control.after), JSON.stringify(control.before));
const fresh = fixture({ heartbeat: NOW - 1000 });
assert.equal(rootRow(fresh.before).liveness, 'alive'); assert.equal(JSON.stringify(fresh.after), JSON.stringify(fresh.before));
unknown({ noTree: true });
unknown({ mutate: t => { delete t.rootBorn; } });
unknown({ mutate: t => { delete t.launchId; } });
unknown({ sidecar: { launchId: undefined } });
unknown({ sidecar: { launchId: '' } });
unknown({ sidecar: { launchId: 'different-launch' } });
unknown({ at: NOW - 15001 }); unknown({ at: NOW + 1 });
unknown({ at: NOW - 15001, heartbeat: NOW + 1 });
unknown({ mutate: t => { t.nativeJob.attemptId = 'copied-without-live-tracker'; } });
unknown({ inaccessible: true }); unknown({ uncertain: true });
unknown({ countOnly: true });
// Native root/survivor differ by only 100ns: Date rounding is NOT identity.
unknown({ mutate: t => { t.survivors[0].born = '2026-11-09T11:55:00.1234568Z'; } });
unknown({ mutate: t => { t.nativeJob.root.born = '2026-11-09T11:55:00.1234568Z'; } });
unknown({ mutate: t => { t.nativeJob.launchId = 'different-launch'; } });
unknown({ noTree: true, probe: { status: 'alive', startedAt: NOW - 1000, birthIdentity: stamp(NOW - 1000) } });
const closed = fixture({ closed: true, descendant: true });
assert.equal(closed.after.going, 'going'); assert.equal(rootRow(closed.after), undefined);
assert.equal(closed.after.activeWorkers.find(r => r.pid === child.pid).liveness, 'alive');
assert.equal(JSON.stringify(closed.after), JSON.stringify(closed.before));
for (const status of ['terminal', 'cancelled']) {
  const terminal = fixture({ status, outcome: 'fail', stopped: status === 'cancelled' });
  assert.equal(terminal.after.going, 'going'); assert.equal(terminal.after.durableStatus, status);
  assert.equal(terminal.after.terminalOutcome, 'fail');
  assert.deepEqual(Array.from(terminal.after.lifecycle.allowedNextActions), ['inspect']);
}
const settled = fixture({ clean: true, status: 'terminal', outcome: 'pass' });
assert.equal(settled.after.going, 'not going'); assert.equal(settled.facts.status, 'clean');
assert.equal(settled.after.terminalOutcome, 'pass');
assert.equal(JSON.stringify(settled.after), JSON.stringify(settled.before));
const missingClosure = fixture({ clean: true, missingClosure: true });
assert.equal(missingClosure.after.going, 'unknown'); assert.notEqual(missingClosure.facts.status, 'clean');
assert.equal(JSON.stringify(missingClosure.after), JSON.stringify(missingClosure.before));
// Existing fallback remains independent of the new native basis.
const fallback = fixture({ noTree: true, heartbeat: NOW - 1000, probe: { status: 'alive', startedAt: Date.parse(birth), birthIdentity: birth } });
assert.equal(fallback.before.going, 'going'); assert.equal(JSON.stringify(fallback.after), JSON.stringify(fallback.before));
// Native authority is independent of heartbeat freshness, including a future
// sidecar stamp. Retain that stamp verbatim, never treat it as fresh evidence.
const futureHeartbeat = fixture({ heartbeat: NOW + 1 });
assert.equal(futureHeartbeat.before.going, 'unknown'); assert.equal(futureHeartbeat.after.going, 'going');
assert.equal(futureHeartbeat.after.heartbeatAt, stamp(NOW + 1));

// Actual outer status consumption. Only the isolated projection/closure and
// physical filesystem boundaries are replaced, never sanitation or freshness.
let projection = causal.after;
const order = [];
const outerSource = source('agent/extensions/headless-coordinator/launch.cjs');
const outerStatus = evaluate(between(outerSource, 'async function status(', 'function isolatedProjection('), {
  fs: memory, path, __dirname: path.join(root, 'agent/extensions/headless-coordinator'),
  physical: file => { if (file === outer || file === host || files.has(file)) return file; throw absent(); },
  inside: (base, file) => { const rel = path.relative(base, file); return !rel || !rel.startsWith('..') && !path.isAbsolute(rel); },
  liveLaunches: new Map(), successors: new Map(), completedWriters: new Map(),
  isolatedProjection: async (_root, prepared, id) => { order.push('projection'); assert.equal(prepared.level, 3); assert.equal(id, 'current'); return { projection }; },
  isolatedWorker: async (_root, data) => { assert.equal(data.kind, 'closure'); order.push('closure'); return { tree: generation.assessProcessTree(data.tree, { rows: [] }) }; },
  liveCli: deny, monitorSnapshot: retained => { assert.equal(retained, undefined); return null; },
  sanitizeWorkerValue: redactor.sanitizeWorkerValue, unobservedRuntime: freshness.unobservedRuntime,
}, ['status'], false).status;
function outerFixture() {
  files.clear();
  put(path.join(outer, 'launch.json'), { launchId: 'outer-launch', level: 3, ownerSessionFile: 'owner-session' });
  put(path.join(outer, 'prepared.json'), { level: 3, runDir: host, configPath: path.join(host, 'config.json') });
  put(path.join(host, 'command-result.json'), { runId: 'current' });
}
// Finite extension API seam: no SDK copy/implementation. The actual registered
// callbacks, occurrence/ownership fences, toolBoundary and withFreshness run.
const Type = { Object: properties => ({ properties }), Optional: x => x,
  Union: x => ({ anyOf: x }), Literal: x => ({ const: x }), String: () => ({}), Number: () => ({}), Array: () => ({}) };
const handlers = new Map(); let tool, wakes = 0, launches = 0;
const pi = { on(name, fn) { const rows = handlers.get(name) || []; rows.push(fn); handlers.set(name, rows); },
  registerTool(value) { tool = value; }, events: { emit(name, data) { assert.equal(name, 'headless-coordinator:wake'); order.push('wake'); wakes++; data.reply(Promise.resolve({ details: { id: 'owned-existing-scheduler' } })); } } };
const producer = { status: async (...args) => { order.push('ownership'); return outerStatus(...args); },
  launchRequest: () => { launches++; deny(); }, dryRunRequest: deny, validateLaunchInput: deny };
let index = source('agent/extensions/headless-coordinator/index.ts');
for (const line of [
  'import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";',
  'import { Type } from "typebox";', 'import { randomUUID } from "node:crypto";',
  'import { isDeepStrictEqual } from "node:util";',
  'import { validateToolArguments } from "@earendil-works/pi-ai";',
  'import { createRequire } from "node:module";',
]) index = once(index, line);
index = once(index, 'const requirePublic = createRequire(import.meta.url);', 'const requirePublic = moduleRequire;');
index = once(index, 'export default function headlessCoordinator(', 'function headlessCoordinator(');
evaluate(index, { Type, randomUUID, isDeepStrictEqual: require('node:util').isDeepStrictEqual,
  // A validator does not introduce cross-realm prototypes into its public
  // arguments. Return this finite validated fixture unchanged, as at the API.
  validateToolArguments: (_tool, call) => call.arguments,
  moduleRequire: name => {
    if (name === './launch.cjs') return producer;
    if (name === '../lib/runtime-freshness.cjs') return freshness;
    if (name === '../lib/l2-request-binding.cjs') return { acceptComposition: deny };
    deny();
  } }, ['headlessCoordinator']).headlessCoordinator(pi);
const ctx = { cwd: root, sessionManager: { getSessionFile: () => 'owner-session' } };
let calls = 0;
async function drive(action, extra = {}, context = ctx) {
  const id = 'read-' + ++calls, raw = { action, launchId: 'outer-launch', runDir: outer, ...extra };
  for (const fn of handlers.get('tool_execution_start') || []) fn({ toolName: tool.name, toolCallId: id, args: raw }, context);
  const args = tool.prepareArguments(raw);
  for (const fn of handlers.get('tool_call') || []) assert.equal(fn({ toolName: tool.name, toolCallId: id, input: args }, context), undefined);
  try { return await tool.execute(id, args, undefined, undefined, context); }
  finally { for (const fn of handlers.get('tool_execution_end') || []) fn({ toolName: tool.name, toolCallId: id, isError: false }, context); }
}
(async () => {
  outerFixture(); const originalFiles = JSON.stringify([...files]);
  const before = await (async () => { projection = causal.before; return drive('status'); })();
  assert.match(before.content[0].text, /going=unknown/);
  projection = causal.after; order.length = 0;
  const readable = await drive('status');
  assert.match(readable.content[0].text, /L3; going=going; verdict=unknown; work=\[WITHHELD\]/);
  assert.equal(readable.details.projection.processTrees.trees[0].observedAt, stamp(NOW - 1000));
  assert.match(readable.content.at(-1).text, /^Runtime freshness: unknown;/);
  assert.equal(readable.details.runtimeFreshness.state, 'unknown');
  assert.equal(readable.details.cleanup.wholeLaunch, 'unknown; creation-bound whole-launch closure not established');
  assert.equal(wakes, 0); assert.equal(launches, 0); assert.equal(JSON.stringify([...files]), originalFiles);
  order.length = 0; await drive('check-in');
  assert.deepEqual(order, ['ownership', 'projection', 'wake']); assert.equal(wakes, 1);
  await assert.rejects(drive('check-in', {}, { ...ctx, sessionManager: { getSessionFile: () => 'foreign-owner' } }), error => {
    assert.equal(error.toolResult.isError, true); assert.match(error.toolResult.content[0].text, /HEADLESS_COORDINATOR_REFUSED/); return true;
  });
  assert.equal(wakes, 1, 'no wake before ownership');
  await assert.rejects(drive('status', { password: ['offline', 'fixture', 'password'].join(' ') }), /HEADLESS_COORDINATOR_REFUSED/);
  assert.equal(wakes, 1); assert.equal(launches, 0);
  projection = fixture({ unsafe: true }).after; outerFixture();
  const safe = await drive('status');
  assert.doesNotMatch(JSON.stringify(safe), /ITEM13_SYNTHETIC_NOT_A_CREDENTIAL/);
  assert.match(safe.content[0].text, /work=\[WITHHELD\]/);
  // Worker clean is not outer-launch clean; actual outer qualification is kept.
  projection = settled.after; outerFixture();
  const workerClean = await drive('status');
  assert.equal(workerClean.details.durableVerdict, 'pass');
  assert.match(workerClean.details.cleanup.wholeLaunch, /^unknown/);
  const cleanTree = settled.after.processTrees.trees[0];
  for (const name of ['launch-tree-started.json', 'launch-tree-closed.json']) put(path.join(outer, name), { launchId: 'outer-launch', processTree: cleanTree });
  put(path.join(host, 'config.json'), {});
  // Supply only the already-selected public CLI path at the physical seam.
  put(path.join(outer, 'prepared.json'), { level: 3, runDir: host, configPath: path.join(host, 'config.json'), runtimeFreshness: { cli: path.join(host, 'config.json') } });
  const wholeClean = await drive('status');
  assert.equal(wholeClean.details.cleanup.wholeLaunch, 'clean');
  assert.equal(wholeClean.details.going, 'not going');
  assert.equal(wholeClean.details.durableVerdict, 'pass');
  assert.equal(wakes, 1); assert.equal(launches, 0);
  console.log('PASS item13: baseline RED/current GREEN, no-candidate control, native identity/uncertainty/closure controls, outer status and registered status/check-in; zero OS children.');
})().catch(error => { throw error; });
