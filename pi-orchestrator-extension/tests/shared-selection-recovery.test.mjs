import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareSelection } from '../../agent/shared-login/migration.mjs';
export async function checkSharedRecovery(launcher = 'substrate') {
const root = process.env.SHARED_LOGIN_TEST_ROOT; assert.ok(root);
const require = createRequire(import.meta.url), tree = fileURLToPath(new URL('../../', import.meta.url));
const agent = path.join(root, 'agent'), local = path.join(root, 'local'), service = path.join(root, 'service'), product = path.join(root, 'product');
for (const dir of [agent, path.join(local, 'PiSharedLogin'), service, product]) fs.mkdirSync(dir, { recursive: true });
process.env.LOCALAPPDATA = local; delete process.env.PI_SHARED_LOGIN_DIR; process.env.PI_CODING_AGENT_DIR = agent;
require('./fixtures/round8-models.cjs')(agent);
// The original attempt is unselected. Publish shared selection at its natural
// native-job close: recovery must reselect, not reuse the old auth route.
fs.writeFileSync(path.join(agent, 'auth.json'), JSON.stringify({ 'openai-codex': { type: 'api_key', key: 'synthetic-only' } }));
process.env.PI_CLI_PATH = path.join(tree, 'pi-orchestrator-extension/tests/fixtures/round9-retry-worker.cjs');
process.env.ROUND9_RETRY_CONFIG = path.join(root, 'fixture.json');
const log = path.join(root, 'workers.jsonl');
fs.writeFileSync(process.env.ROUND9_RETRY_CONFIG, JSON.stringify({ failBuilders: 1, secret: 'synthetic-only', log }));
const sdk = await import('@earendil-works/pi-coding-agent');
const originalCreate = sdk.ModelRuntime.create, originalComplete = sdk.ModelRuntime.prototype.completeSimple;
let selected = false, runtimeCreates = 0, probes = 0, localIO = 0, reserves = 0, physical = 0;
sdk.ModelRuntime.create = function(...args) { if (selected) { runtimeCreates++; throw Error('SHARED_LOCAL_RUNTIME_FORBIDDEN'); } return originalCreate.apply(this, args); };
sdk.ModelRuntime.prototype.completeSimple = async () => { probes++; throw Error('NO_RECOVERY_PROVIDER_PROBE'); };
const originals = [];
for (const name of ['lstatSync', 'readFileSync', 'openSync', 'copyFileSync', 'writeFileSync']) {
 const fn = fs[name]; originals.push([name, fn]); fs[name] = function(file, ...args) {
  if (selected && /(?:^|[\\/])(?:auth|oauth|models|models-store)\.json$/.test(String(file))) { localIO++; throw Error('SHARED_LOCAL_AUTH_IO_FORBIDDEN'); }
  return fn.call(this, file, ...args);
 };
}
const originalSpawn = cp.spawn;
cp.spawn = function(exe, args, options) {
 assert.equal(options?.windowsHide, true);
 const child = originalSpawn.call(this, exe, args, options);
 if (/windows-job-observer-.*\.exe$/.test(exe)) {
  physical++;
  child.once('close', () => {
   prepareSelection(path.join(local, 'PiSharedLogin/selection.json'), service, { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true });
   selected = true;
  });
 }
 return child;
}; syncBuiltinESMExports();
try {
 const jiti = require('jiti')(import.meta.url, { fsCache: false, moduleCache: false });
 const sub = await jiti.import(path.join(tree, 'pi-orchestrator-extension/src/' + (launcher === 'index' ? 'index.ts' : 'substrate.ts')));
 const launch = launcher === 'index' ? sub.runLegacySubagentForTest : sub.spawnSubagent;
 const file = path.join(root, 'operation.retry.json'), phase = path.join(root, 'phase.result.json');
 const options = { agents: new Map([['coder', { name: 'coder', provider: 'openai-codex', model: 'gpt-6.1-sol', tools: [] }]]), cwd: product, allowLocalModel: false,
  workerExecutionConstraints: { noForceKill: true }, phaseResultFile: phase, phaseLogFile: path.join(root, 'phase.log'),
  infrastructureRetry: { file, identity: 'shared-recovery', reserve() { reserves++; } } };
 let refusal;
 await assert.rejects(launch('coder', 'Inspect only; no tools.', options), error => { refusal = error; return error.name === 'SubagentInfrastructureError'; });
 const state = JSON.parse(fs.readFileSync(file, 'utf8')), result = JSON.parse(fs.readFileSync(phase, 'utf8'));
 assert.equal(state.status, 'waiting'); assert.equal(state.restoration, 'refused'); assert.equal(state.policyRetryConsumed, false);
 assert.equal(result.settlement, 'infrastructure_no_tools');
 assert.equal(refusal.info.toolCalls.total, 0); assert.equal(refusal.info.toolTelemetryComplete, true);
 assert.equal(result.providerAttemptEvidence.agentStarts, 1); assert.equal(result.providerAttemptEvidence.automaticRetries, 0);
 assert.ok(state.predecessors.length > 0, 'real launcher retained settled predecessor evidence');
 assert.equal(physical, 1); assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
 assert.equal(reserves, 0); assert.equal(runtimeCreates, 0); assert.equal(probes, 0); assert.equal(localIO, 0, 'shared recovery refuses BEFORE isolated credential inspection');
 // Re-entry remains blocked, not replayed or budget-consuming.
 await assert.rejects(launch('coder', 'Inspect only; no tools.', options));
 assert.equal(physical, 1); assert.equal(reserves, 0); assert.equal(localIO, 0);
 console.log('PASS actual ' + launcher + ' launch -> zero-tool settled auth failure -> retryInfrastructureSubagent -> confirmIsolatedRoute; shared publication refuses without local IO/runtime/probe/dispatch/budget; original preserved');
} finally {
 cp.spawn = originalSpawn; for (const [name, fn] of originals) fs[name] = fn; syncBuiltinESMExports();
 sdk.ModelRuntime.create = originalCreate; sdk.ModelRuntime.prototype.completeSimple = originalComplete;
}
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await checkSharedRecovery();
