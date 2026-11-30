'use strict';
// SIMULATED provider bytes; REAL OS workers, SDK read/events, installed provider
// diagnostics, production launch/retry/guard/recorder and prebuilt job observer.
// No model inference/verdict, natural incident or universal OS sandbox claim.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const FROZEN = path.resolve('C:/Users/you/pi-orch-round10.3-l3-02/frozen');
process.env.ROUND10_2_FROZEN = FROZEN;
const { scratch, physical, loader } = require('./round10-2-support.cjs');
const SDK = physical(path.join(FROZEN, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js'));
const originalEnv = process.env;
const cp = require('node:child_process');
// Substitute only pre-existing host timer scheduling, not controller decisions.
const inert = () => ({ unref() {} });
const clock = { setTimeout: inert, setInterval: inert, clearTimeout() {}, clearInterval() {} };
const network = require('./fixtures/item0-simulated-network.cjs');
const reports = [];

function prepare() {
  // Existing physical-path helper validates NEW unique canonical external Temp,
  // all ancestors, parent identity and nonoverlap BEFORE the first scratch write.
  const root = scratch();
  process.env = {
    SystemRoot: originalEnv.SystemRoot, WINDIR: originalEnv.WINDIR, ComSpec: originalEnv.ComSpec,
    PATH: path.dirname(process.execPath), USERPROFILE: root, HOME: root,
    APPDATA: path.join(root, 'appdata'), LOCALAPPDATA: path.join(root, 'local'),
    TEMP: path.join(root, 'tmp'), TMP: path.join(root, 'tmp'),
    PI_CODING_AGENT_DIR: path.join(root, 'agent'), PI_ORCHESTRATOR_RUNS_ROOT: path.join(root, 'runs'),
    PI_CLI_PATH: path.resolve(__dirname, 'fixtures/item0-sdk-worker.mjs'),
    ITEM0_SCRATCH: root, ITEM0_SDK: SDK, JITI_FS_CACHE: 'false',
  };
  for (const name of ['product', 'evidence', 'agent', 'runs', 'tmp', 'appdata', 'local']) fs.mkdirSync(path.join(root, name));
  fs.writeFileSync(path.join(root, 'product/safe.txt'), 'ITEM0_SAFE_SENTINEL\n');
  fs.writeFileSync(path.join(root, 'evidence/readme.txt'), 'SIMULATED transport proof evidence fixture\n');
  fs.mkdirSync(path.join(root, 'agent/agents'));
  for (const name of ['planner', 'coder', 'reviewer']) fs.writeFileSync(path.join(root, `agent/agents/${name}.json`), JSON.stringify({ name, provider: 'openai-codex', model: name === 'coder' ? 'gpt-6.1-sol:high' : 'gpt-6-astra:high', tools: ['read'], systemPrompt: 'SIMULATED transport fixture; obey the complete caller task.' }));
  fs.writeFileSync(path.join(root, 'agent/settings.json'), JSON.stringify({ retry: { enabled: false, provider: { maxRetries: 0 } }, compaction: { enabled: false }, cacheWarming: 'off', defaultProvider: 'openai-codex', defaultModel: 'gpt-6-astra' }));
  const token = 'fake.' + Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'SIMULATED-ITEM0' } })).toString('base64url') + '.fake';
  fs.writeFileSync(path.join(root, 'agent/auth.json'), JSON.stringify({ 'openai-codex': { type: 'oauth', access: token, refresh: 'SIMULATED-NOT-A-CREDENTIAL', expires: 4102444800000 } }), { mode: 0o600, flag: 'wx' });
  return root;
}
function machinery(sdk, extra = {}) {
  const owned = [], helpers = [];
  const checkedCP = { ...cp };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) checkedCP[name] = function (command, args, options) {
    assert.equal(options?.windowsHide, true, `${name} must be hidden`);
    const child = cp[name](command, args, options);
    if (name === 'spawn') {
      const record = { pid: child.pid, executable: path.basename(command) };
      record.ended = new Promise(resolve => child.once('close', (code, signal) => { record.code = code; record.signal = signal; resolve(); }));
      helpers.push(record);
    }
    return child;
  };
  for (const name of ['exec', 'execSync', 'fork']) checkedCP[name] = () => { throw Error('ITEM0_UNDECLARED_PROCESS_API'); };
  // One production module graph avoids duplicate AsyncLocalStorage authorities.
  // Redirect only ownership's helper location, never its implementation or guards.
  const urls = require('node:url');
  const load = loader({ '@earendil-works/pi-coding-agent': sdk, 'node:child_process': checkedCP,
    'node:url': { ...urls, fileURLToPath(value) {
      const file = urls.fileURLToPath(value);
      return file === path.resolve(__dirname, '../src/worker-ownership.ts') ? path.join(FROZEN, 'pi-orchestrator-extension/src/worker-ownership.ts') : file;
    } }, ...extra }, clock);
  const ownership = load('worker-ownership.ts'), spawnOwnedWorker = ownership.spawnOwnedWorker;
  ownership.spawnOwnedWorker = async (...args) => { const child = await spawnOwnedWorker(...args); owned.push(child); return child; }; 
  async function closed() {
    // SDK/root report is not whole-job closure. Await actual native events,
    // including helper startup that refused before ever creating a worker.
    await Promise.all(owned.map(child => child.ownership.ended));
    await Promise.all(helpers.map(helper => helper.ended));
    for (const helper of helpers) { assert.equal(helper.code, 0); assert.equal(helper.signal, null); }
  }
  return { load, closed, owned, helpers }; 
}
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function assertTree(receipt) {
  assert.equal(receipt.processTree.nativeJob.rootClosed, true);
  assert.equal(receipt.processTree.nativeJob.empty, true);
  assert.equal(receipt.processTree.nativeJob.observerEnded, true);
  assert.equal(receipt.processTree.status, 'clean');
  assert.deepEqual(receipt.processTree.survivors, []);
  assert.deepEqual(receipt.processTree.unknown, []);
}
function assertRead(receipt) {
  const action = receipt.actionEvidence ?? receipt.result.actionEvidence;
  assert.equal(action.replacementSafety.started, 1);
  assert.equal(action.replacementSafety.completed, 1);
  assert.equal(action.replacementSafety.safeReads, 1);
  assert.equal(action.replacementSafety.unsafe, false);
  assert.equal(action.replacementSafety.unknown, false);
  assert.equal(action.entries[0].toolName, 'read');
  assert.equal(action.entries[0].outcome, 'succeeded');
}
function retain(root, report, machine) {
  const value = { traffic: 'SIMULATED', modelVerdict: false, harnessPid: process.pid, root, ...report, helpers: machine.helpers.map(({ ended, ...facts }) => facts) };
  fs.writeFileSync(path.join(root, 'summary.json'), JSON.stringify(value, null, 2));
  reports.push(value);
  console.log(`PASS ${report.scenario}: ${root}`);
}
async function transport(sdk, scenario) {
  const root = prepare(), machine = machinery(sdk), { load } = machine;
  console.log(`CASE ${scenario}: ${root}`);
  const resultFile = path.join(root, 'runs/phase-0-review.result.json'), logFile = resultFile.replace('.result.json', '.log');
  let reservations = 0, replacements = 0, outcome, error;
  try {
    outcome = await load('substrate.ts').spawnSubagent('review', 'Read only safe.txt. SIMULATED provider transport; no independent model verdict requested.', {
      cwd: path.join(root, 'product'), externalEvidenceRoots: [path.join(root, 'evidence')], readOnly: true, phaseMutates: false,
      agents: new Map([['review', { name: 'review', provider: 'openai-codex', model: 'gpt-6-astra:high', tools: ['read'] }]]), phaseResultFile: resultFile, phaseLogFile: logFile,
      reserveSpawn() {
        reservations++; assert.ok(reservations <= 2);
        if (reservations !== 2) return;
        // This is the production synchronous beforeCreate boundary, after
        // async prompt preparation and native hello, before create IPC.
        const first = json(resultFile); assertTree(first); assertRead(first);
        const target = path.join(root, 'product/safe.txt');
        if (scenario === 'content') fs.writeFileSync(target, 'changed disposable fixture\n');
        if (scenario === 'identity') { fs.renameSync(target, target + '.old'); fs.writeFileSync(target, 'ITEM0_SAFE_SENTINEL\n'); fs.unlinkSync(target + '.old'); }
        if (scenario === 'membership') fs.mkdirSync(path.join(root, 'evidence/new-directory'));
        if (scenario === 'transient') { const gone = path.join(root, 'product/gone'); fs.mkdirSync(gone); fs.rmdirSync(gone); }
        // Equal-endpoint intervals remain ambiguous; a real atomic publication
        // is a separate adverse case. Neither is worker/tool telemetry injection.
        if (scenario === 'publication') load('host-publications.ts').observeHostPublication([target], () => {});
        if (scenario === 'publication-write') load('run-state.ts').atomicWriteJsonSync(target, { simulatedHostPublication: true });
      },
      infrastructureRetry: { file: path.join(root, 'runs/review.retry.json'), reserve() { replacements++; assert.equal(replacements, 1); } },
    });
  } catch (caught) { error = caught; }
  finally { await machine.closed(); }
  const starts = fs.readFileSync(path.join(root, 'worker-starts.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const first = json(resultFile); assertTree(first); assertRead(first);
  assert.equal(first.settlement, 'transport_read_only');
  assert.ok(first.failureDiagnostics.diagnostics.some(d => d.type === 'provider_transport_failure' && d.errorName === 'Error' && d.errorCode === 'ECONNRESET' && d.eventsEmitted === true));
  assert.equal(first.failureDiagnostics.terminalObservation.actualTransport, 'websocket');
  assert.ok(fs.statSync(logFile).size > 0);
  assert.equal(machine.helpers.length, 2, 'both genuine observers close, even a refused create');
  if (scenario !== 'unchanged') {
    assert.match(String(error), /TRANSPORT_TARGET/);
    assert.equal(outcome, undefined);
    assert.equal(starts.length, 1, 'unsafe second request never creates an SDK worker');
    assert.equal(machine.owned.length, 1);
    const refused = json(resultFile.replace('.result.json', '-transport-replacement.result.json'));
    assert.equal(refused.processTree.nativeJob.total, 0);
    assert.equal(refused.processTree.nativeJob.root.pid, 0);
    assert.equal(refused.processTree.nativeJob.observerEnded, true);
    // Never turn a never-created placeholder into a fabricated clean job.
    assert.equal(refused.processTree.status, 'unknown');
    retain(root, { scenario, reviewerCreations: 1, refusedBeforeSecondCreate: true, uncreatedAttemptStatus: 'unknown', firstFailureResult: resultFile }, machine);
    return;
  }
  assert.equal(error, undefined, error?.stack);
  assert.equal(machine.owned.length, 2); assert.equal(starts.length, 2); assert.notEqual(starts[0].pid, starts[1].pid);
  assert.equal(reservations, 2); assert.equal(replacements, 1);
  const secondFile = outcome.transportReplacement.replacementResult, second = json(secondFile); assertTree(second); assertRead(second);
  assert.notEqual(first.launchId, second.launchId);
  assert.equal(outcome.transportReplacement.firstFailureResult, resultFile); assert.equal(outcome.transportReplacement.firstFailureLog, logFile);
  assert.deepEqual(outcome.transportReplacement.firstFailureDiagnostics, first.failureDiagnostics);
  assert.equal(outcome.exitCode, 0); assert.match(outcome.text, /SIMULATED transport completion/);
  const routes = [1, 2].map(n => json(path.join(root, `route-${n}.json`)));
  assert.deepEqual(routes[0], routes[1]);
  assert.deepEqual(routes[0], { provider: 'openai-codex', model: 'gpt-6-astra', thinking: 'high', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', ordinaryRetries: 0, tools: ['read'] });
  for (const n of [1, 2]) { const traffic = json(path.join(root, `transport-${n}.json`)); assert.equal(traffic.traffic, 'SIMULATED'); assert.equal(traffic.calls, 2); assert.equal(traffic.reads, 1); assert.equal(traffic.sockets, traffic.closed); }
  assert.equal(fs.readFileSync(path.join(root, 'product/safe.txt'), 'utf8'), 'ITEM0_SAFE_SENTINEL\n');
  assert.deepEqual(fs.readdirSync(path.join(root, 'product')), ['safe.txt']);
  const claim = json(path.join(root, 'runs/review.retry.json'));
  assert.equal(claim.transportReplacementConsumed, true); assert.equal(claim.restoration, 'unconfirmed'); assert.equal(claim.policyRetryConsumed, false);
  assert.ok(load('process-generation.ts').assessRetryPredecessors(claim.predecessors).every(t => t.status === 'clean'));
  retain(root, { scenario, reviewerCreations: 2, replacements, firstFailureResult: resultFile, replacementResult: secondFile, routes }, machine);
}
async function protection(sdk) {
  const root = prepare(); process.env.ITEM0_PROTECTION_PLAN = '1';
  console.log(`CASE preexecution-write-set: ${root}`);
  const sdkRequire = require('node:module').createRequire(SDK);
  const ai = await import(pathToFileURL(physical(path.join(path.dirname(SDK), '../node_modules/@earendil-works/pi-ai/dist/index.js'))).href);
  const typebox = await import(pathToFileURL(sdkRequire.resolve('typebox')).href);
  const machine = machinery(sdk, { '@earendil-works/pi-ai': ai, typebox }), { load } = machine;
  let tool, result;
  load('index.ts').default({ registerTool(def) { if (def.name === 'orchestrate') tool = def; }, registerCommand() {} });
  assert.ok(tool);
  try {
    result = await tool.execute('item0-real-preexecution-protection', {
      task: 'Create only allowed.txt. The simulated adversarial planner requests outside.txt; refuse before executor creation.',
      cwd: path.join(root, 'product'), supervision: 'off', predictedWriteSet: 'allowed.txt', maxRetries: 0, preflight: false,
      plannerAgent: 'planner', plannerProvider: 'openai-codex', plannerModel: 'gpt-6-astra:high',
      executorAgent: 'coder', executorProvider: 'openai-codex', executorModel: 'gpt-6.1-sol:high',
      verifierAgent: 'reviewer', verifierProvider: 'openai-codex', verifierModel: 'gpt-6-astra:high',
      maxSubagents: 3, noForceKill: false,
    }, undefined, () => {}, { cwd: path.join(root, 'product') });
  } finally { await machine.closed(); }
  assert.ok(/WRITE_SET_VIOLATION \(pre-execution\)/.test(result.content[0].text), 'expected actual pre-execution gate; observed '+result.content[0].text.split('\n').filter(line=>/Run aborted:/.test(line)).join(' '));
  const starts = fs.readFileSync(path.join(root, 'worker-starts.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(starts.length, 1); assert.equal(machine.owned.length, 1); assert.equal(machine.helpers.length, 1);
  const phases = fs.readdirSync(path.join(root, 'runs'), { recursive: true }).filter(name => name.endsWith('.result.json')).map(name => json(path.join(root, 'runs', name)));
  const workers = phases.filter(value => value.kind === 'subagent-phase-result');
  assert.equal(workers.length, 1); assert.equal(workers[0].agentName, 'planner'); assertTree(workers[0]); assertRead(workers[0]);
  assert.equal(fs.readFileSync(path.join(root, 'product/safe.txt'), 'utf8'), 'ITEM0_SAFE_SENTINEL\n');
  assert.deepEqual(fs.readdirSync(path.join(root, 'product')), ['safe.txt']);
  retain(root, { scenario: 'preexecution-write-set', plannerCreations: 1, executorCreations: 0, reviewerCreations: 0, sentinelUnchanged: true }, machine);
}
(async () => {
  network.denyNetwork();
  const sdk = await import(pathToFileURL(SDK).href);
  assert.equal(sdk.VERSION, '0.87.1');
  const failures = [];
  for (const scenario of ['unchanged', 'content', 'identity', 'membership', 'transient', 'publication', 'publication-write']) {
    try { await transport(sdk, scenario); } catch (error) { failures.push(error); console.error('FAIL '+scenario+': '+error.message); }
  }
  try { await protection(sdk); } catch (error) { failures.push(error); console.error('FAIL preexecution: '+error.stack); }
  if (failures.length) throw new AggregateError(failures, 'item0 integration findings remain');
  console.log('PASS item0 controlled process suite; SIMULATED transport only; ' + reports.length + ' scenarios; harnessPid=' + process.pid);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { process.env = originalEnv; });
