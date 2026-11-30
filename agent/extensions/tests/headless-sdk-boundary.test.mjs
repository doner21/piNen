// Real SDK 0.87.1 registration -> agent loop -> tool_result. Provider/service
// access is denied; only deterministic tool calls are streamed in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { physical, observeRuntime } = require('../lib/runtime-freshness.cjs');
const source = physical(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const frozen = physical(process.argv[2]);
const parent = physical(process.env.ITEMS23_SCRATCH || 'C:/Users/you/AppData/Local/Temp');
const root = path.join(parent, 'sdk-' + randomUUID());
for (const protectedRoot of [source, frozen, path.dirname(frozen)]) {
  const r = path.relative(protectedRoot, root); assert.ok(r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r));
}
assert.equal(fs.existsSync(root), false); fs.mkdirSync(root); physical(root);
for (const name of ['agent/agents', 'workspace', 'local', 'sessions']) fs.mkdirSync(path.join(root, name), { recursive: true });
globalThis.fetch = () => { throw Error('PROVIDER_SERVICE_ACCESS_DENIED'); };
process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
process.env.PI_LIVE_SOURCE_ROOT = source;
for (const key of ['RUNS_ROOT','NEXT_RUNS_ROOT','USER_WORKFLOWS_ROOT','PROJECT_WORKFLOWS_ROOT']) { const dir = path.join(root, key.toLowerCase()); fs.mkdirSync(dir); process.env['PI_ORCHESTRATOR_' + key] = dir; }
process.env.PI_LIVE_CLI_PATH = path.join(frozen, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
let helperPath = path.join(source, 'agent/extensions/subagent.ts');
if (process.env.ITEMS23_HELPER_BASELINE === '1') {
  const baseline = path.join(root, 'baseline'); fs.mkdirSync(baseline);
  const manifest = JSON.parse(fs.readFileSync('C:/Users/you/pi-orch-round10.3-items23-repair-l3-03/evidence/partial18.json', 'utf8'));
  const copy = (relative, bytes) => { const target=path.join(baseline,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'}); };
  for (const relative of ['agent/extensions/subagent.ts','agent/extensions/lib/runtime-freshness.cjs','agent/extensions/lib/pi-child-launch.ts']) {
    const bytes=fs.readFileSync(physical(path.join('C:/Users/you/pi-orch-round10.3-items23-01',relative)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.find(e=>e.relative===relative).sha256,'original public partial must remain unchanged');copy(relative,bytes);
  }
  for (const relative of ['pi-orchestrator-extension/src/streaming-redactor.cjs',...['runtime-binding.cjs','selector.cjs','patches/runtime-policy.json'].map(p=>'agent/shared-login/'+p)]) copy(relative,fs.readFileSync(path.join(source,relative)));
  helperPath=path.join(baseline,'agent/extensions/subagent.ts');
}
const sdk = await import(pathToFileURL(path.join(frozen, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
const { createL2Guard } = await import(pathToFileURL(path.join(source, 'agent/skills/headless-orchestration/scripts/coordinator-l2-host.mjs')).href);
const settingsManager = sdk.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0 }, cacheWarming: 'off' });
const model = { provider: 'fixture', id: 'offline', api: 'offline', name: 'offline', reasoning: false, input: ['text'], contextWindow: 10000, maxTokens: 1000 };
const modelRuntime = new Proxy({}, { get(_target, key) {
  if (key === 'getModel') return () => model;
  if (key === 'getAvailable' || key === 'getAll') return () => [];
  return () => { throw Error('MODEL_RUNTIME_ACCESS_DENIED:' + String(key)); };
} });
let session, resourceLoader;
try {
  const results = [], custom = []; let wakes = 0;
  const cfg = { cwd: path.join(root, 'workspace'), writeSet: ['allowed.txt'], evidenceRoots: [] };
  const guard = createL2Guard(cfg, { beforeDispatch: async () => {}, readTask: () => 'Complete binding owner task.' });
  resourceLoader = new sdk.DefaultResourceLoader({ cwd: cfg.cwd, agentDir: process.env.PI_CODING_AGENT_DIR, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    additionalExtensionPaths: [helperPath, path.join(source, 'agent/extensions/headless-coordinator/index.ts'), path.join(process.env.REPAIR05_INDEX_RED === '1' ? 'C:/Users/you/pi-orch-round10.3-items23-03' : source, 'pi-orchestrator-extension/src/index.ts'), path.join(source, 'agent/extensions/agent-scheduler/index.ts')],
    extensionFactories: [guard.factory, pi => {
      pi.events.on('headless-coordinator:wake', () => { wakes++; });
      pi.on('tool_result', e => results.push({ ...e }));
    }], systemPrompt: 'Offline contract fixture.' });
  await resourceLoader.reload(); assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const sessionManager = sdk.SessionManager.create(cfg.cwd, path.join(root, 'sessions'));
  ({ session } = await sdk.createAgentSession({ cwd: cfg.cwd, agentDir: process.env.PI_CODING_AGENT_DIR,
    modelRuntime, model, settingsManager, resourceLoader, tools: ['subagent', 'headless_coordinator', 'orchestrate', 'orchestrate_next', 'orchestrate_mission', 'agent_scheduler'], sessionManager }));
  session.subscribe(e => { if (e.type === 'message_end' && e.message.role === 'custom') custom.push(e.message); });
  await session.bindExtensions({ mode: 'json', onError: () => { throw Error('EXTENSION_ERROR'); } });
  async function drive(name, args, id = randomUUID()) {
    let calls = 0;
    session.agent.streamFunction = () => {
      const message = { role: 'assistant', api: 'offline', provider: 'fixture', model: 'offline', timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: calls++ === 0 ? 'toolUse' : 'stop', content: [] };
      if (message.stopReason === 'toolUse') message.content = (Array.isArray(name) ? name : [{ id, name, args }]).map(call => ({ type: 'toolCall', id: call.id, name: call.name, arguments: call.args }));
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: message.stopReason, message }; }, result: async () => message };
    };
    await session.agent.prompt('Exercise the registered tool only.');
    return results.findLast(e => e.toolCallId === id) || session.messages.findLast(m => m.role === 'toolResult' && m.toolCallId === id);
  }
  const coder = { agent: 'coder', task: 'Do not launch an unknown agent.', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high' };
  const refused = await drive('subagent', coder);
  assert.equal(refused.isError, true, 'SDK helper refusal must be a failed result');
  assert.match(refused.content[0].text, /Unknown subagent: coder/);
  assert.ok(refused.details.runtimeFreshness.revision);
  assert.ok(refused.content.some(c => c.type === 'text' && /Runtime freshness:/.test(c.text)));
  assert.equal(guard.state.helperFailure, true);
  assert.equal(guard.state.results?.[0]?.isError,true,'known helper failure must be published separately from host completion');
  const reviewer = await drive('subagent', { ...coder, agent: 'reviewer', model: 'gpt-6-astra' });
  assert.equal(reviewer.isError, true); assert.deepEqual([...guard.state.launched], ['coder']);
  assert.ok(reviewer.details.runtimeFreshness, 'blocked roles retain structured freshness');
  const parameter = await drive('subagent', { agent: 99 });
  assert.equal(parameter.isError, true); assert.ok(parameter.details.runtimeFreshness);
  console.log('PASS SDK ordinary helper refusal, failed-writer role fence, blocked/parameter freshness');

  // Registered observational status, including the existing real projection
  // adapter and a throw after it has configured its *isolated* environment.
  const statusRoot = path.join(root, 'launch'), run = path.join(statusRoot, 'run');
  for (const dir of ['host', 'sessions', 'runtime/agent', 'runtime/runs/current', 'runtime/next-runs', 'runtime/user-workflows', 'runtime/project-workflows', 'runtime/tmp', 'runtime/cache']) fs.mkdirSync(path.join(run, dir), { recursive: true });
  const put = (name, value) => fs.writeFileSync(path.join(statusRoot, name), JSON.stringify(value));
  const launchId = randomUUID();
  put('launch.json', { launchId, level: 3, ownerSessionFile: sessionManager.getSessionFile() });
  const stock = path.join(source, 'agent/skills/headless-orchestration/scripts');
  for (const name of ['host-context.cjs', 'host-dispatch.mjs']) fs.copyFileSync(path.join(stock, name), path.join(run, 'host', name));
  const hostCfg = { nodeExe: process.execPath, cwd: cfg.cwd, frozenRoot: frozen, runDir: run, evidenceRoots: [], provider: 'openai-codex', model: 'gpt-6-astra',
    extension: path.join(frozen, 'pi-orchestrator-extension/src/index.ts'), sdkEntry: path.join(frozen, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js'),
    piCli: process.env.PI_LIVE_CLI_PATH, systemFile: path.join(run, 'system.md'), supervisorFile: path.join(run, 'supervisor.md'), commandFile: path.join(run, 'command.txt') };
  for (const name of ['system.md', 'supervisor.md']) fs.writeFileSync(path.join(run, name), 'fixture');
  fs.writeFileSync(hostCfg.commandFile, '/orchestrate run --supervision visible-main --adaptive-supervision off --paradigm plan-execute-verify --planner-provider openai-codex --planner-model gpt-6-astra --executor-provider openai-codex --executor-model gpt-6.1-sol --verifier-provider openai-codex --verifier-model gpt-6.1-sol --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --no-force-kill -- fixture');
  put('run/config.json', hostCfg);
  put('prepared.json', { level: 3, runDir: run, configPath: path.join(run, 'config.json') });
  put('run/command-result.json', { runId: 'current' });
  put('run/runtime/runs/current/state.json', { runId: 'current', phases: [] });
  const adapter = path.join(run, 'host/launch.mjs');
  fs.writeFileSync(adapter, `import {readCurrentProjection as read} from ${JSON.stringify(pathToFileURL(path.join(stock, 'launch.mjs')).href)};\nexport async function readCurrentProjection(...args) { process.env.LOCALAPPDATA=${JSON.stringify(path.join(root, 'local'))}; return read(...args); }`);
  const scheduled = await drive('agent_scheduler', { action: 'schedule', message: 'Owned fixture check-in', delayMinutes: 10, successorInMinutes: 10, targetSessionFile: 'current', label: 'fixture' });
  assert.ok(scheduled.details.id);
  const schedulerFile = path.join(process.env.PI_CODING_AGENT_DIR, 'scheduler.json');
  const schedulerBytes = fs.readFileSync(schedulerFile, 'utf8');
  const snapshot = JSON.stringify(process.env), schedulerDirectory = sdk.getAgentDir(), before = observeRuntime();
  const observed = await drive('headless_coordinator', { action: 'status', launchId, runDir: statusRoot });
  assert.equal(observed.isError, false); assert.equal(observed.details.projectionError, null, 'existing projection executed');
  assert.ok(observed.details.projection.observedAt); assert.equal(wakes, 0);
  assert.equal(observed.details.runtimeFreshness.state,'unknown','unpublished job runtime must not be replaced with the reader live default');
  assert.equal(JSON.stringify(process.env), snapshot); assert.equal(sdk.getAgentDir(), schedulerDirectory);
  assert.equal(fs.readFileSync(schedulerFile, 'utf8'), schedulerBytes, 'existing registered scheduler store is unchanged');
  assert.deepEqual({ ...observeRuntime(), observedAt: null }, { ...before, observedAt: null });
  fs.appendFileSync(adapter, '\n// throw test uses an independent worker, without import cache\n');
  fs.writeFileSync(adapter, 'export async function readCurrentProjection(){process.env.PI_CODING_AGENT_DIR="contaminated";throw Error("synthetic");}');
  const thrown = await drive('headless_coordinator', { action: 'status', launchId, runDir: statusRoot });
  assert.equal(thrown.details.projectionError, 'CURRENT_PROJECTION_UNAVAILABLE'); assert.equal(JSON.stringify(process.env), snapshot); assert.equal(wakes, 0);
  assert.equal(fs.readFileSync(schedulerFile, 'utf8'), schedulerBytes, 'throw leaves the same scheduler store unchanged');
  put('run/launch-failed.json', { code: 'HOST_HANDOFF_FAILED' });
  const failure = await drive('headless_coordinator', { action: 'status', launchId, runDir: statusRoot });
  assert.equal(failure.details.failure.code, 'HOST_HANDOFF_FAILED');
  const invalid = await drive('headless_coordinator', { action: 'check-in', launchId: randomUUID(), runDir: statusRoot });
  assert.equal(invalid.isError, true); assert.equal(wakes, 0); assert.ok(invalid.details.runtimeFreshness);
  const missingMetadata=await drive('headless_coordinator',{action:'launch',level:2,task:'No launch without public named metadata.',writeSet:['allowed.txt']});
  assert.equal(missingMetadata.isError,true);assert.equal(missingMetadata.details.code,'NAMED_PUBLIC_MODEL_METADATA_REQUIRED');assert.equal(wakes,0);assert.equal(fs.readFileSync(schedulerFile,'utf8'),schedulerBytes);
  const checkInArgs={action:'check-in',launchId,runDir:statusRoot};
  await drive([{id:'checkin-a',name:'headless_coordinator',args:checkInArgs},{id:'checkin-b',name:'headless_coordinator',args:checkInArgs}],{},'parallel-checkins');
  for(const id of ['checkin-a','checkin-b'])assert.equal(session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId===id).isError,false);
  const matching=Object.values(JSON.parse(fs.readFileSync(schedulerFile,'utf8')).schedules).filter(r=>r.status==='pending'&&r.label==='headless:'+launchId);
  assert.equal(matching.length,1);assert.match(matching[0].message,/^FIRST read owner messages/);assert.equal(matching[0].targetSessionFile,sessionManager.getSessionFile());
  const beforeReplacement=fs.readFileSync(schedulerFile,'utf8'),rename=fs.promises.rename;
  fs.promises.rename=(from,to)=>path.resolve(to)===path.resolve(schedulerFile)?Promise.reject(Object.assign(Error('PRIVATE_SCHEDULER_DIAGNOSTIC'),{code:'EIO'})):rename(from,to);
  try {assert.equal((await drive('headless_coordinator',checkInArgs,'failed-replacement')).isError,true);}
  finally {fs.promises.rename=rename;}
  assert.equal(fs.readFileSync(schedulerFile,'utf8'),beforeReplacement,'registered failed replacement preserves existing pending wake');
  assert.equal(JSON.stringify(process.env),snapshot);
  console.log('PASS registered status isolation/throws/ownership; SDK sibling same-launch check-ins atomic and replacement failure preserves wake');
  const missingTask = await drive('orchestrate', { action: 'run', task: '' });
  assert.equal(missingTask.isError, true); assert.ok(missingTask.details.runtimeFreshness);
  await session.bindExtensions({ mode: 'tui', uiContext: { notify() {}, setWidget() {}, setStatus() {}, setEditorText() {} } });
  const foreground = await drive('orchestrate', { action: 'run', task: 'No foreground workers.' });
  assert.equal(foreground.isError, true); assert.equal(foreground.details.code, 'FOREGROUND_LONG_WORK_REFUSED');
  await session.bindExtensions({ mode: 'rpc', uiContext: { notify() {}, setWidget() {}, setStatus() {}, setEditorText() {} } });
  assert.equal((await drive('orchestrate', { action: 'run', task: 'No RPC workers.' })).details.code, 'FOREGROUND_LONG_WORK_REFUSED');
  for (const mode of ['tui', 'rpc']) {
    await session.bindExtensions({ mode, uiContext: { notify() {}, setWidget() {}, setStatus() {}, setEditorText() {} } });
    for (const name of ['orchestrate_next', 'orchestrate_mission']) {
      const refused = await drive(name, { action: 'run', task: 'No foreground worker admission.' });
      assert.equal(refused.isError, true); assert.equal(refused.details.code, 'FOREGROUND_LONG_WORK_REFUSED', name + ' ' + mode);
      const inspect = await drive(name, { action: 'inspect', runId: 'not-an-existing-fixture' });
      assert.notEqual(inspect.details?.code, 'FOREGROUND_LONG_WORK_REFUSED', 'read-only inspect stays reachable');
    }
  }
  const blockedHelper = await drive('subagent', coder);assert.equal(blockedHelper.isError,true);assert.ok(blockedHelper.details.runtimeFreshness);
  await session.prompt('/subagents spawn missing no-work');
  assert.equal(custom.findLast(m=>m.customType==='subagent-result')?.details.code,'FOREGROUND_LONG_WORK_REFUSED');
  await session.bindExtensions({ mode: 'json', uiContext: { notify() {}, setWidget() {}, setStatus() {}, setEditorText() {} } });
  const json = await drive('orchestrate', { action: 'run', task: 'No provider calls.', paradigm: 'not-a-real-workflow', supervision: 'visible-main', preflight: false, protectedAreasNeeded: [] });
  assert.notEqual(json.details.code, 'FOREGROUND_LONG_WORK_REFUSED'); assert.equal(json.details.preflightStarted, false); assert.ok(json.details.runtimeFreshness);
  await session.prompt('/orchestrate run --not-a-real-flag value');
  const slash = custom.findLast(m => m.customType === 'orchestrate-result');
  assert.ok(slash?.details.runtimeFreshness); assert.equal(slash.details.status, 'fail');
  await session.prompt('/subagents spawn missing no-work');
  const helperSlash=custom.findLast(m=>m.customType==='subagent-result');assert.ok(helperSlash?.details.runtimeFreshness);assert.ok(helperSlash.content.some(c=>c.type==='text'&&/Runtime freshness:/.test(c.text)));
  console.log('PASS registered orchestrator/helper thrown parameter/slash freshness, TUI/RPC refusal, bound JSON visible-main admission without provider preflight');
} finally {
  if (session) {
    // Public resource-loader registrations retain the actual shutdown handler;
    // close the existing scheduler naturally, without a timer/process signal.
    for (const ext of resourceLoader.getExtensions().extensions || []) for (const handler of ext.handlers?.get('session_shutdown') || []) await handler({}, {});
    session.dispose();
  }
  // Retain owned fixture artifacts for independent inspection and outside closure.
}
