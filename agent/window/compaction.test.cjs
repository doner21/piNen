'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { setTimeout: pause } = require('node:timers/promises');
const { createWindowSettingsManager } = require('./retry-settings.cjs');
const root = process.env.PI_WINDOW_SDK_ROOT || path.resolve(__dirname, '../runtime/node_modules/@earendil-works/pi-coding-agent');
const load = file => import(pathToFileURL(path.join(root, 'dist', file)).href);

test('real SDK compaction threshold follows the active model at 75%', async () => {
 const { SettingsManager } = await load('index.js');
 const { shouldCompact } = await load('core/compaction/index.js');
 const settings = createWindowSettingsManager(SettingsManager, { compaction: { enabled: false, reserveTokens: 800, modelOverrides: { 'offline/a': { reserveTokens: 500 } } } });
 for (const [id, contextWindow] of [['a', 32000], ['b', 196000], ['a', 64000]]) {
  const model = { provider: 'offline', id, contextWindow };
  const config = settings.getCompactionSettings(model);
  assert.equal(config.reserveTokens, contextWindow / 4);
  assert.equal(config.enabled, true);
  assert.equal(shouldCompact(contextWindow * .75 - 1, contextWindow, config), false);
  assert.equal(shouldCompact(contextWindow * .75 + 1, contextWindow, config), true);
 }
});

for (const scenario of ['success', 'long tool turn', 'failure', 'model switch', 'session shutdown']) test(`queued compaction: ${scenario}`, async () => {
 const ts = require('typescript'), exports = {};
 const input = fs.readFileSync(path.resolve(__dirname, '../extensions/context-awareness.ts'), 'utf8');
 const fakeTimers = new Map();
 let clockShift = 0;
 vm.runInNewContext(ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, {
  exports, require: id => id === '@sinclair/typebox' ? { Type: { Object: () => ({}) } } : require(id), Date: class extends Date { static now() { return Date.now() + clockShift; } },
  setTimeout(fn) { const key = {}; fakeTimers.set(key, fn); return key; }, clearTimeout(key) { fakeTimers.delete(key); },
 });
 const cwd = process.cwd(), { SessionManager } = await load('index.js');
 const manager = SessionManager.inMemory(cwd);
 const { session } = await require('../extensions/tests/fixture-terminal-sdk.cjs')(root, manager, cwd);
 try {
  for (let n = 0; n < 4; n++) await session.sendUserMessage(`turn ${n} ${'fixture '.repeat(200)}`);
  session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: 100 } });
  // Use the real SDK compact/append path, but a deterministic offline summarizer.
  assert.equal(typeof session._runDefaultCompaction, 'function');
  session._getSummarizationRequestAuth = async model => ({ model, apiKey: 'offline-fixture' });
  session._runDefaultCompaction = async () => {
   if (scenario === 'failure') throw new Error('fixture refused compaction');
   return { summary: 'One offline summary', details: { readFiles: [], modifiedFiles: [] } };
  };
  const handlers = new Map(), tools = new Map(), resumes = [];
  exports.default({ on: (name, fn) => handlers.set(name, fn), registerTool: tool => tools.set(tool.name, tool), sendUserMessage: text => resumes.push(text) });
  let busy = true, invokes = 0;
  const real = session.extensionRunner.createContext();
  const ctx = { ...real, isIdle: () => !busy, compact: options => { invokes++; real.compact(options); } };
  const request = () => tools.get('agent_compact').execute('id', {}, undefined, undefined, ctx);
  assert.equal((await request()).details.status, 'queued');
  assert.equal((await request()).details.coalesced, true);
  const tick = () => { const [key, fn] = [...fakeTimers][0] ?? []; fakeTimers.delete(key); fn?.(); };
  tick(); assert.equal(invokes, 0);
  if (scenario === 'long tool turn') {
   clockShift = 121_000;
   tick();
   assert.equal(invokes + resumes.length, 0);
   assert.equal(fakeTimers.size, 1, 'an accepted request stays queued while the tool turn is busy');
  }
  busy = false;
  if (scenario === 'model switch') handlers.get('model_select')();
  if (scenario === 'session shutdown') handlers.get('session_shutdown')();
  tick(); tick();
  for (let n = 0; invokes && !resumes.length && n < 40; n++) await pause(10);
  const expected = +(['success', 'long tool turn', 'failure'].includes(scenario));
  assert.equal(invokes, expected); assert.equal(resumes.length, expected);
  assert.equal(manager.getBranch().filter(entry => entry.type === 'compaction').length, +(['success', 'long tool turn'].includes(scenario)));
  assert.equal(manager.getBranch().filter(entry => entry.type === 'message' && entry.message.role === 'user').length, 4);
 } finally { session.dispose(); }
});
