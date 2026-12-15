import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import offline from '../extensions/tests/fixture-terminal-sdk.cjs';

const pkg = process.env.PI_WINDOW_SDK_ROOT || fileURLToPath(new URL('../runtime/node_modules/@earendil-works/pi-coding-agent/', import.meta.url));
const load = file => import(pathToFileURL(join(pkg, 'dist', file)).href);
const { AgentSessionRuntime } = await load('core/agent-session-runtime.js');
const { SessionManager } = await load('core/session-manager.js');
const { HostOperations } = await load('modes/interactive/host-operations.js');
const { StdinBuffer } = await import(pathToFileURL(join(pkg, 'node_modules/@earendil-works/pi-tui/dist/stdin-buffer.js')).href);
for (const fault of ['guard-refused', 'veto', 'construction-rejected', 'construction-late', 'setup-rejected', 'rebind-rejected', 'rebind-late', 'binder-rejected', 'binder-late', 'startup-rejected', 'startup-late', 'topic-refused', 'topic-unconfirmed', 'kickoff-rejected', 'success']) {
 test(`managed /new: ${fault}, preserves live predecessor until publication`, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'managed-refresh-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const predecessor = (await offline(pkg, SessionManager.inMemory(cwd), cwd)).session;
  const services = { cwd, agentDir: cwd };
  let candidate, runtime, retired = 0, unlocked = 0, kickoff = 0, published = 0;
  let attempts = 0, startup = 0, afterStartup = 0;
  const binderFault = /^(binder|startup)-/.test(fault);
  const topicFault = fault.startsWith('topic-');
  let topicCancelled = false;
  const events = [], failures = [], seen = [];
  const nativeDispose = predecessor.dispose.bind(predecessor);
  predecessor.dispose = () => { retired++; return nativeDispose(); };
  const gate = () => new Promise(resolve => { release = resolve; });
  let release;
  const factory = async ({ sessionManager }) => {
   assert.equal(runtime.session, predecessor);
   assert.equal(retired, 0);
   if (fault === 'construction-rejected') throw new Error('fixture factory error');
   if (fault === 'construction-late') await gate();
   candidate = (await offline(pkg, sessionManager, cwd)).session;
   attempts++;
   candidate.extensionRunner.extensions.push({ path: 'refresh-fixture', handlers: new Map([['session_start', [async () => {
    startup++;
    if (attempts === 1 && fault === 'startup-rejected') throw Error('fixture startup error');
    if (attempts === 1 && fault === 'startup-late') await gate();
   }, () => { afterStartup++; }]]]), tools: new Map(), commands: new Map(), shortcuts: new Map(), flags: new Map() });
   return { session: candidate, services, diagnostics: [] };
  };
  runtime = new AgentSessionRuntime(predecessor, services, factory);
  runtime.setManagedRefresh({ deadlineMs: fault.endsWith('-late') ? 200 : 5000, failure(session, id, why) { failures.push({ session, id, why }); } });
  runtime.setSessionSwitchGuard(async () => fault === 'guard-refused' ? { code: 'installation-busy' } : () => { unlocked++; });
  if (fault === 'veto') runtime.emitBeforeSwitch = async () => ({ cancelled: true, veto: { extension: 'fixture/index.ts', handler: 2 } });
  const ops = new HostOperations(() => true, () => undefined);
  const stdin = new StdinBuffer({ hostOwnership: ops });
  stdin.on('paste', data => seen.push(['paste', data, runtime.session]));
  stdin.on('data', data => seen.push(['key', data, runtime.session]));
  runtime.retainRefreshInput = () => {
   const drain = ops.beginRefreshInput();
   stdin.process('\x1b[200~one'); stdin.process(' paste\x1b[201~'); stdin.process('x');
   assert.equal(seen.length, 0);
   return drain;
  };
  runtime.setRebindSession(async (session, _participation, _ownership, { binding }) => {
   assert.equal(runtime.session, predecessor);
   assert.equal(retired, 0);
   if (attempts === 1 && fault === 'binder-rejected') throw Error('fixture binder error');
   if (attempts === 1 && fault === 'binder-late') await gate();
   if (topicFault) {
    binding.signal.addEventListener('abort', () => { topicCancelled = true; }, { once: true });
    binding.confirmReceiver(async () => {
     assert.equal(runtime.session, predecessor);
     assert.equal(retired + published + kickoff, 0);
     return fault === 'topic-refused' ? 'refused' : () => false;
    });
   }
   await session.bindExtensions({ mode: 'tui', managedRefresh: binding });
   return () => { published++; assert.equal(runtime.session, session); assert.equal(retired, 1); };
  });
  runtime.prepareRefreshRebind = async (session, current) => {
   assert.ok(current()); assert.equal(runtime.session, predecessor); assert.equal(retired, 0);
   if (fault === 'rebind-rejected') throw new Error('fixture presentation error');
   if (fault === 'rebind-late') await gate();
   assert.ok(session);
  };
  const result = await runtime.newSession({
   refreshRequestId: 'new-1-fixture', onProgress: e => events.push(e),
   setup: async () => { if (fault === 'setup-rejected') throw new Error('fixture setup error'); },
   withSession: async () => { kickoff++; if (fault === 'kickoff-rejected') throw new Error('fixture kickoff error'); },
  });
  const committed = fault === 'success' || fault === 'kickoff-rejected';
  assert.equal(result.cancelled, !committed);
  assert.equal(retired, +committed); assert.equal(published, +committed); assert.equal(kickoff, +committed);
  assert.equal(unlocked, +(fault !== 'guard-refused'));
  assert.equal(runtime.session, committed ? candidate : predecessor);
  assert.deepEqual(seen.map(([type, data]) => [type, data]), [['paste', 'one paste'], ['key', 'x']]);
  assert.ok(seen.every(row => row[2] === runtime.session));
  assert.equal(failures.length, +(fault !== 'success'));
  if (fault !== 'success') assert.equal(failures[0].id, 'new-1-fixture');
  if (topicFault) {
   assert.equal(topicCancelled, true);
   assert.deepEqual(result.failure, { stage: 'receiver', code: fault, committed: false });
   assert.deepEqual(failures[0], { session: predecessor, id: 'new-1-fixture', why: result.failure });
   assert.deepEqual(events.at(-1), { stage: 'host', outcome: 'rejected', veto: undefined, failure: result.failure });
  }
  if (release) { release(); await delay(30); assert.equal(published, 0); assert.equal(runtime.session, predecessor); }
  if (!committed) {
   predecessor.extensionRunner.assertActive();
   await predecessor.sendUserMessage('Old session still accepts work');
   assert.ok(predecessor.sessionManager.getBranch().some(e => e.type === 'message' && e.message.role === 'assistant'));
  }
  if (committed) assert.ok(events.findIndex(e => e.stage === 'startup' && e.outcome === 'fulfilled') < events.findIndex(e => e.stage === 'apply'));
  if (binderFault) {
   assert.equal(result.failure.stage, 'startup');
   assert.equal(result.failure.code, fault.endsWith('-late') ? 'deadline' : 'rejected');
   assert.equal(startup, +(fault.startsWith('startup')));
   assert.equal(afterStartup, 0, 'later startup handlers must not run after failure/timeout');
   runtime.retainRefreshInput = undefined;
   assert.deepEqual(await runtime.newSession(), { cancelled: false });
   assert.equal(afterStartup, 1);
   assert.equal(published, 1);
   assert.equal(retired, 1);
  }
  await runtime.dispose();
 });
}

test('named inline veto and handler ordinal survive the installed runner and exact-request receipt', async t => {
 const cwd = mkdtempSync(join(tmpdir(), 'managed-veto-'));
 const prevHome = process.env.PI_HOME;
 process.env.PI_HOME = cwd;
 t.after(() => {
  if (prevHome === undefined) delete process.env.PI_HOME; else process.env.PI_HOME = prevHome;
  rmSync(cwd, { recursive: true, force: true });
 });
 const require = createRequire(join(pkg, 'package.json'));
 const { createJiti } = require('jiti');
 const jiti = createJiti(import.meta.url, { fsCache: false });
 const { createReplacementObservation, resolveCanonicalNewSessionDiagnosticsPath } = await jiti.import('../extensions/agent-new-session/diagnostics.ts');
 const { loadExtensionFromFactory } = await load('core/extensions/loader.js');
 const { createExtensionRuntime, createEventBus } = await load('index.js');
 const manager = SessionManager.inMemory(cwd);
 const { session } = await offline(pkg, manager, cwd);
 const runner = session.extensionRunner;
 runner.extensions.push(await loadExtensionFromFactory(pi => {
  pi.on('session_before_switch', () => undefined);
  pi.on('session_before_switch', () => ({ cancel: true }));
 }, cwd, createEventBus(), createExtensionRuntime(), '<inline:switch-admission>'));
 const runtime = new AgentSessionRuntime(session, { cwd }, () => assert.fail('veto must stop construction'));
 runtime.setManagedRefresh({ deadlineMs: 5000 });
 runtime.setSessionSwitchGuard(() => () => {});
 const id = 'new-1-inline-veto';
 const result = await runtime.newSession({ refreshRequestId: id, onProgress: createReplacementObservation(id, false).onProgress });
 const file = join(dirname(resolveCanonicalNewSessionDiagnosticsPath()), 'agent-new-session-outcomes', `${id}.json`);
 const outcome = JSON.parse(readFileSync(file, 'utf8'));
 assert.equal(outcome.schemaVersion, 2);
 assert.equal(outcome.committed, false);
 assert.equal(outcome.failureCode, 'veto');
 assert.deepEqual(result.failure.veto, { extension: 'inline/switch-admission', handler: 2 });
 assert.deepEqual(outcome.veto, result.failure.veto);
 await runtime.dispose();
});
