import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import offline from '../extensions/tests/fixture-terminal-sdk.cjs';

const pkg = process.env.PI_WINDOW_SDK_ROOT || fileURLToPath(new URL('../runtime/node_modules/@earendil-works/pi-coding-agent/', import.meta.url));
const load = file => import(pathToFileURL(join(pkg, 'dist', file)).href);
const { AgentSessionRuntime } = await load('core/agent-session-runtime.js');
const { SessionManager } = await load('core/session-manager.js');
const { HostOperations } = await load('modes/interactive/host-operations.js');
const { StdinBuffer } = await import(pathToFileURL(join(pkg, 'node_modules/@earendil-works/pi-tui/dist/stdin-buffer.js')).href);
for (const fault of ['guard-refused', 'veto', 'construction-rejected', 'construction-late', 'setup-rejected', 'rebind-rejected', 'rebind-late', 'kickoff-rejected', 'success']) {
 test(`managed /new: ${fault}, preserves live predecessor until publication`, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'managed-refresh-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const predecessor = (await offline(pkg, SessionManager.inMemory(cwd), cwd)).session;
  const services = { cwd, agentDir: cwd };
  let candidate, runtime, retired = 0, unlocked = 0, kickoff = 0, published = 0;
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
  runtime.setRebindSession(async () => {});
  runtime.prepareRefreshRebind = async (session, current) => {
   assert.ok(current()); assert.equal(runtime.session, predecessor); assert.equal(retired, 0);
   if (fault === 'rebind-rejected') throw new Error('fixture presentation error');
   if (fault === 'rebind-late') await gate();
   return () => { published++; assert.equal(runtime.session, session); assert.equal(retired, 1); };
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
  if (release) { release(); await delay(30); assert.equal(published, 0); assert.equal(runtime.session, predecessor); }
  if (!committed) {
   predecessor.extensionRunner.assertActive();
   await predecessor.sendUserMessage('Old session still accepts work');
   assert.ok(predecessor.sessionManager.getBranch().some(e => e.type === 'message' && e.message.role === 'assistant'));
  }
  if (committed) assert.ok(events.findIndex(e => e.stage === 'apply' && e.outcome === 'fulfilled') < events.findIndex(e => e.stage === 'retirement'));
  await runtime.dispose();
 });
}
