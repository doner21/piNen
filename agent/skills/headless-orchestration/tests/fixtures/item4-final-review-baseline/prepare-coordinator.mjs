import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startupOutput, startupFailure } from './launch.mjs';
import { inspectSetup } from './setup-check.mjs';
import { checkPreparedSetup, mayDispatchSetup } from './prepared-setup.mjs';
import { L2_HELPER_REQUEST_CONTRACT } from './l2-helper-request-contract.mjs';
import { selectFrozenRoot, validateFrozenRoot } from './frozen-runtime-layout.mjs';
const require = createRequire(import.meta.url);
const { physical, resolveRuntime, unobservedRuntime, sourceIdentity, packageRoot, publicModelMetadata, coordinatorPreparationInputs, validateCoordinatorEnvironment } = require('../../../extensions/lib/runtime-freshness.cjs');
const { readPinnedCheckoutFilesAsync, readPinnedObserver, gitFiles, nulRecords } = require('./freeze-inputs.cjs');
const { createCapture, createDiagnosticAuthority } = require('../../../extensions/lib/helper-diagnostics.cjs');
const { assertComposition } = require('../../../extensions/lib/l2-request-binding.cjs');
const { resolvePattern, pinBlind, pinDiagnosis } = require('../../../extensions/lib/headless-patterns.cjs');
const { executableSuppliedPlan, suppliedPlanTask } = require('../../../extensions/lib/setup-check.cjs');
const { sanitizeWorkerValue } = require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');

export function physicalBudget({ healthRoutes, plannerCount = 1, writerCount = 1, reviewerCount = 1, ceiling = 12, suppliedPlan = false, reviewOnly = false }) {
  const uniqueHealthRoutes = [...new Set(healthRoutes)];
  if (reviewOnly && suppliedPlan || plannerCount !== (reviewOnly || suppliedPlan ? 0 : 1) || writerCount !== (reviewOnly ? 0 : 1) || reviewerCount !== 1 || ceiling !== 12) throw Error('EXACT_ROLE_AND_PHYSICAL_LIMITS_REQUIRED');
  const logical = { planner: plannerCount, writer: writerCount, reviewer: reviewerCount };
  const minimum = uniqueHealthRoutes.length + Object.values(logical).reduce((a, b) => a + b, 0);
  if (minimum > ceiling) throw Error('PHYSICAL_START_BUDGET_INSUFFICIENT');
  return { uniqueHealthRoutes, healthStarts: uniqueHealthRoutes.length, logical, minimum, ceiling,
    sameRoleContinuationSlots: ceiling - minimum, maxRetries: 0, preflight: true, protectedAreasNeeded: [] };
}
function git(root, args) {
  let result;
  try { result = gitFiles(root, args); }
  catch (error) {
    if (error.message === 'PINNED_SOURCE_GIT_FAILED') error.message = 'PUBLIC_TRACKED_SOURCE_REQUIRED';
    throw error;
  }
  return args[0] === 'ls-tree' ? nulRecords(result.stdout) : fs.readFileSync(result.stdout, 'utf8').trim();
}
function copyPublicPackage(source, target) {
  physical(source);
  fs.cpSync(source, target, { recursive: true, errorOnExist: true, force: false,
    filter(file) { const stat = fs.lstatSync(file); if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw Error('PUBLIC_DEPENDENCY_PHYSICAL_COPY_REQUIRED'); return true; } });
}
function publicPackage(name, resolver) { return packageRoot(name, resolver); }
export async function freezePublic(request, runtime, frozenRoot, { runGit = git, pinnedFiles = readPinnedCheckoutFilesAsync, pinnedObserver = readPinnedObserver } = {}) {
  const revision = runGit(request.sourceRoot, ['rev-parse', 'HEAD']);
  const allowed = relative => relative === 'pi-orchestrator-extension/package.json'
    || relative.startsWith('pi-orchestrator-extension/src/')
    || relative === 'pi-orchestrator-extension/native/windows-job-observer.cs'
    || ['runtime-binding.cjs', 'client.mjs', 'selector.cjs', 'private-state.mjs', 'protocol.mjs', 'presentation.cjs', 'patches/runtime-policy.json'].some(name => relative === 'agent/shared-login/' + name)
    || /^agent\/extensions\/(?:subagent\.ts|lib\/[^/]+\.(?:ts|cjs))$/.test(relative)
    || relative.startsWith('agent/skills/headless-orchestration/scripts/');
  // Reuse this pinned revision's exact metadata; keep one Git clean-object
  // validation of captured bytes per selected path. No caller-supplied blobs.
  const observations = await pinnedFiles(request.sourceRoot, revision, allowed);
  if (!observations.some(item => item.relative === 'agent/shared-login/patches/runtime-policy.json')) throw Error('PUBLIC_RUNTIME_POLICY_REQUIRED');
  const observer = pinnedObserver(request.sourceRoot, revision);
  fs.mkdirSync(frozenRoot);
  for (const item of [...observations, observer.helper]) {
    const target = path.join(frozenRoot, item.relative); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, item.bytes, { flag: 'wx' });
  }
  const sdkRequire = createRequire(path.join(runtime.packageRoot, 'package.json'));
  const sourceRequire = createRequire(path.join(request.sourceRoot, 'pi-orchestrator-extension/package.json'));
  const peers = ['@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-tui', 'typebox', 'jiti'];
  for (const name of peers) {
    let source;
    try { source = publicPackage(name, sdkRequire); } catch { source = publicPackage(name, sourceRequire); }
    const target = path.join(frozenRoot, 'node_modules', name);
    fs.mkdirSync(path.dirname(target), { recursive: true }); copyPublicPackage(source, target);
  }
  const observerIdentity = { sourceSha256: observer.source.sha256, relative: observer.helper.relative, sha256: observer.helper.sha256 };
  const manifest = { revision, sourceSha256: sourceIdentity(frozenRoot), observer: observerIdentity };
  fs.writeFileSync(path.join(frozenRoot, 'public-runtime.json'), JSON.stringify(manifest), { flag: 'wx' });
  return { sourceRoot: request.sourceRoot, revision, observedAt: new Date().toISOString(), frozenReason: request.frozenReason,
    files: observations.map(({ relative, gitBlob, sha256 }) => ({ relative, gitBlob, sha256 })), observer: observerIdentity };
}
export function literalCommand(request, budget) {
  const q = JSON.stringify;
  return ['/orchestrate run', '--supervision visible-main', '--lane orchestrator-maintenance',
    '--paradigm plan-execute-verify', '--automatic-plan-approval on', '--adaptive-supervision off', '--max-subagents', String(budget.ceiling),
    '--planner-count 1', '--executor-concurrency 1', '--verifier-count 1', '--max-retries 0',
    '--planner-agent planner', '--executor-agent coder', '--verifier-agent reviewer',
    '--planner-provider openai-codex', '--planner-model gpt-6-astra:high',
    '--executor-provider openai-codex', '--executor-model gpt-6.1-sol:high',
    '--verifier-provider openai-codex', '--verifier-model gpt-6-astra:high', '--no-force-kill',
    '--protected-areas-needed', q('[]'), '--cwd', q(request.cwd), '--write-set', q(request.writeSet.join(',')),
    ...(request.evidenceRoots.length ? ['--external-evidence-roots', q(request.evidenceRoots.join(','))] : []), '--', q(request.task)].join(' ');
}
// Actual producer capability, not task-keyword inference. Only ordinary L2
// noForceKill helpers with explicit scope bind the reserved bash adapter.
export function standardRoleDefinitions(guard, { standardTestAdapter = false } = {}) {
  return [['planner','gpt-6-astra'],['coder','gpt-6.1-sol'],['reviewer','gpt-6-astra']].map(([name,model]) => {
    const tools = name === 'coder' ? ['read','bash','edit','write','grep','find','ls'] : ['read','bash','grep','find','ls'];
    const applicability = 'Generic verification advice is subordinate to the complete binding owner task and actual producer capabilities; it grants no tools, files, writes or process authority. '
      + 'Derive applicable checks from that task and capability contract, not task keywords. Required tests remain required for code work and explicit test tasks; do not waive missing or failed required behavior. '
      + 'For a data-only task requiring independent read validation, the coder must write then read the exact authorized artifact; the reviewer independently reads and validates that artifact against the binding task/artifact contract, including all applicable scope/safety obligations. '
      + 'Apply structured schema/keys, types, identity/value constraints and arithmetic checks wherever required by that contract and applicable to the artifact; do not impose keyed-record or numeric checks on non-keyed, nonnumeric text. '
      + 'For plain text, compare the required content/bytes, encoding and newline requirements specified by that contract, without adding unrelated artifact-specific obligations. '
      + 'Do not PASS on author prose. Do not invent a workspace test file or subprocess solely to satisfy generic advice. '
      + 'Planner plans applicable validation without executing the task. Reviewer independently repeats the same required supported tests, not merely the author report. '
      + 'Account for every child you actually start and its descendants through natural closure; no children started is not a claim about the parent tree. '
      + 'Parent alone owns outside whole-launch identity/closure reconciliation; workers must not issue forbidden process queries to certify it. ';
    const tooling = standardTestAdapter ? 'This ordinary L2 noForceKill helper producer binds the standard test adapter with original explicit scope. Only when a supported test is required/applicable, use your existing bash tool call '
      + 'bash({command:\'pi-test-node-file {"test":"<absolute authorized .cjs>"}\',timeout:null}). '
      + 'pi-test-node-file is a reserved command implemented by the automatically bound public bash adapter, not a PATH executable. '
      + 'Only the test path is accepted; no inline/generated JS, per-attempt bootstrap, argv, scope/runtime/env/output overrides or optional skill loading. '
      + 'The producer binds original physical cwd/writeSet/evidence, admitted source, role and helper call; each bash invocation gets new role/call-specific external scratch as a sibling of that workspace. '
      + 'The operation refuses unwritable/linked/noncanonical/overlapping scratch, never expands authority or reuses output. '
      + 'It plain-copies unchanged checked runner/bootstrap CODE into checked-code, syntax-checks both whole files, runs fixed absolute Node with argv DATA and consumes the real checked.run return plus its strict result file. Other worker producers do not gain this binding; never invent it. '
      + 'For such a test use an authorized workspace-contained .cjs that requires no argv/deps/subprocess/cache; implement it only when the binding task authorizes/requires it. Reviewer independently invokes exactly the same required test command in its OWN new scratch, without write/edit or workspace/evidence writes. '
      + 'Publish the returned qualified role/helperCallId/toolCallId/test/launchId/resultPath/status reference. Worker-authored JSON is only a reference, never success evidence. '
      + 'Test PASS needs schemaVersion 1, matching launchId, started true, positive integer pid, null spawnerror/setupError, real closecode 0/null signal, joined/testPassed true AND successful syntax/outer runner closure. '
      + 'Missing/malformed/false/unknown never PASS; helper0/wrapper0 never testPASS. Direct child records do not certify descendants: retain the unchanged enclosing creation-bound observer and outside reconciliation. '
      + 'A qualified assertion FAIL inside this still-running writer permits source diagnosis, scoped edits and a NEW test invocation on final bytes; retain every invocation and distinct output/reference, including earlier failures. The bounded collector retains up to four operations: never reset it or select a convenient PASS. An edit after PASS needs fresh verification. '
      + 'This is not terminal helper replay: failed/UNKNOWN execution or closure grants no relaunch, adoption, same-role replay, model fallback or cap reset. The tiny rehearsal separately requires exactly one invocation per role. '
      + 'On failure report bounded capability/stage/code/reference, never raw streams or historical theories. Ordinary commands delegate unchanged; raw null/absent timeout guard remains authoritative. '
      : 'This producer does not bind the reserved standard test adapter. Do not invoke pi-test-node-file or treat it as a PATH executable; never invent a binding or fabricate operation success. Use only actually supported authorized checks. If a required operation is unavailable, report that limitation; never waive the requirement or claim PASS for it. ';
    const scope = 'Every custom child is hidden, shell:false, fresh allowlisted NONAUTH with external absolute PSModuleAnalysisCachePath, normal LOCALAPPDATA/ProgramFiles/Git bin+cmd, DEVNULL/exclusive file handles and natural close. '
      + (name === 'coder' ? 'Write/edit only the authorized separate candidate. ' : 'No write/edit. Keep workspace/source/evidence read-only including caches. ') 
      + 'Use the explicitly bound in-process grep/find for discovery; these do not require rg/fd or a PATH install. Do not abandon work or substitute models because an optional shell search command is absent.';
    return { name, description: name+' HIGH', provider:'openai-codex', model, tools,
      systemPrompt: (name === 'coder' ? 'You are the L2 coder/writer, not the coordinator. You implement the authorized work yourself using your available tools; do not delegate or dispatch helpers. Coordinator-style instructions in the original brief describe the host duties: the host owns helper orchestration and the fresh independent review. Preserve every original requirement, exact model/runtime route, scope and safety restriction; this role assignment grants no additional authority. If implementation is genuinely blocked, report the concrete blocker, not a need for helper dispatch.\n' : name === 'reviewer' ? 'Independent final review. Independently perform applicable checks and account for actual child closure. ' : 'Read-only planner: return the complete diagnosis as finalized text for the host, not a workspace file. After the original result/runtime/closure gates accept it, the host sanitizes and exclusively publishes planner-report.md in its owned run and returns delivery status/reference. Limit the complete report to 65536 UTF-8 bytes; overflow is refused, never silently truncated. Do not select an output path or use bash to write a diagnosis. A sole planner does not imply task PASS or independent review. ') + guard+'\n'+applicability+tooling+scope };
  });
}

// Parent uses this same ordinary L2 task after independent fixes review and
// installation. Provider-free SDK fixtures below are NOT that rehearsal.
export const STANDARD_TEST_REHEARSAL_TASK = `Implement exactly two CommonJS files in the authorized workspace/writeSet: add.cjs and add.test.cjs.
add.cjs: 'use strict'; module.exports = (a, b) => a + b;
add.test.cjs: 'use strict'; require('node:assert/strict').equal(require('./add.cjs')(2, 3), 5);
No dependencies, argv, subprocesses, caches or extra workspace files. One built-in assertion only.
Normal coder implements the two files and invokes the automatically supplied standard test operation once on absolute add.test.cjs. Publish qualified per-role status/reference.
After the ordinary guard makes the coder eligible, one fresh normal reviewer independently reads both files and invokes that SAME standard operation once, read/bash only, its own distinct external scratch, no workspace writes. Publish qualified per-role status/reference and JSON verdict PASS or FAIL.
Do not invent bootstrap commands, use source overrides or role wrappers. Helper0/wrapper0 is not testPASS. Missing facts remain UNKNOWN. Preserve the complete binding owner brief and unchanged route/order/closure gates.`;

// One packaging path for preparation and model-free relocation checks.
export function packageHostScripts(frozenRoot, runDir) {
  const scripts = path.join(frozenRoot, 'agent/skills/headless-orchestration/scripts');
  for (const name of ['launch.mjs', 'orchestrate-host.mjs', 'host-context.cjs', 'host-dispatch.mjs']) fs.copyFileSync(path.join(scripts, name), path.join(runDir, 'host', name), fs.constants.COPYFILE_EXCL);
  return scripts;
}

export async function prepareCoordinator(requestFile, dependencies = {}) {
  // BEFORE ordinary preparation. An owning collector can carry its earlier origin.
  const preparationStarted = Date.now();
  const root = startupOutput(requestFile);
  let request;
  const put = (name, value) => fs.writeFileSync(path.join(root, name), JSON.stringify(sanitizeWorkerValue(value), null, 2), { flag: 'wx', mode: 0o600 });
  const stderr = process.stderr.write.bind(process.stderr), stdout = process.stdout.write.bind(process.stdout);
  process.stderr.write = (_chunk, encoding, callback) => { (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
  process.stdout.write = (_chunk, encoding, callback) => { (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
  let stage = 'request-validation', selectedRuntime, diagnosticAuthority, setup;
  const publishSetup = () => {
    if (!setup) return undefined;
    const report = setup.collector.report({ runtimeIdentity: selectedRuntime || setup.runtime || null, sourceRuntime: setup.runtime || null });
    put('setup-check.json', report);
    return report;
  };
  try {
    request = JSON.parse(fs.readFileSync(physical(requestFile), 'utf8'));
    if (request.runDir !== root || !/^[a-f0-9-]{36}$/.test(request.launchId)) throw Error('OWNED_NEW_REQUEST_REQUIRED');
    setup = await inspectSetup(request, root, dependencies.setup);
    const required = ['request.shape', 'request.composition', 'request.writeSet', 'path.cwd', 'path.sourceRoot', 'runtime.selection', 'runtime.node', 'shared.selection', 'model.shape', 'model.gpt-6-astra', 'model.gpt-6.1-sol'];
    if (request.pattern !== undefined) required.push('request.reviewPaths');
    const missing = required.filter(id => !setup.collector.checks.some(row => row.id === id && row.status === 'ok'));
    if (missing.length) {
      for (const id of ['layout.preparation', 'prepared.config', 'prepared.environment', 'prepared.scripts', 'prepared.sdk', 'prepared.metadata']) setup.collector.blocked(id, missing);
      return publishSetup();
    }
    const helpers = assertComposition(request);
    const named = resolvePattern(request, { internal: true });
    // Revalidate during THIS preparation, including after a prior dry run.
    // Publish once at task.md; the unchanged L2 guard captures and binds these
    // identical original-brief + plan bytes to coder and fresh reviewer.
    const task = suppliedPlanTask(request);
    const blindPins = named?.pattern === 'milestone-blind-v1' ? pinBlind(request) : undefined;
    const diagnosisPins = named?.pattern === 'blind-diagnosis-repair-v1' ? pinDiagnosis(request) : undefined;
    const reviewOnly = ['review-only-v1', 'smoke-v1', 'milestone-blind-v1'].includes(named?.pattern);
    if (request.rehearsal !== undefined && (request.rehearsal !== 'health-only' || request.level !== 3)) throw Error('HEALTH_ONLY_PREPARATION_REFUSED');
    if (setup.collector.checks.some(row => row.id.startsWith('path.evidence.') && row.status !== 'ok')) {
      setup.collector.blocked('layout.preparation', setup.collector.checks.filter(row => row.id.startsWith('path.evidence.') && row.status !== 'ok').map(row => row.id));
      return publishSetup();
    }
    // Admit the independent whole-runtime layout before any preparation writes.
    const selectedFrozenRoot = request.level === 3 ? selectFrozenRoot(request, root) : request.sourceRoot;
    let healthBound;
    const healthBinding = require('../../../../pi-orchestrator-extension/src/health-only-binding.cjs');
    if (request.rehearsal === 'health-only') {
      healthBound = process.env.PI_OWNER917_HEALTH_ORIGIN ? JSON.parse(process.env.PI_OWNER917_HEALTH_ORIGIN) : { started: preparationStarted, deadline: preparationStarted + 300_000 };
      healthBinding.checkBound(healthBound);
      healthBinding.validatePreparationRoots(request, root);
    } else if (process.env.PI_OWNER917_HEALTH_BINDING || process.env.PI_OWNER917_HEALTH_ORIGIN) throw Error('HEALTH_ONLY_PREPARATION_REFUSED');
    try { diagnosticAuthority = createDiagnosticAuthority(root, request); }
    catch { /* Observation only: unavailable roots do not alter preparation. */ }
    put('preparer-started.json', { launchId: request.launchId, pid: process.pid, birth: new Date(performance.timeOrigin).toISOString(), at: new Date().toISOString(), phase: 'preparation', work: '[WITHHELD]' });
    stage = 'public-model-metadata';
    const publicModels = publicModelMetadata(request.publicModels);
    // ONLY the published service selection; no old agent/config/auth path.
    stage = 'shared-selection';
    const sharedLoginDir = setup.sharedLoginDir;
    if (!sharedLoginDir) throw Error('PUBLISHED_SHARED_LOGIN_REQUIRED');
    stage = 'public-runtime';
    const runtime = setup.runtime;
    const suppliedPlan = executableSuppliedPlan(request);
    const budget = physicalBudget({ healthRoutes: ['openai-codex/gpt-6-astra', 'openai-codex/gpt-6.1-sol'], plannerCount: reviewOnly || suppliedPlan ? 0 : 1,
      writerCount: reviewOnly ? 0 : 1, suppliedPlan, reviewOnly });
    const runDir = path.join(root, 'run'); fs.mkdirSync(runDir);
    for (const dir of ['host', 'sessions', 'runtime/agent/agents', 'runtime/runs', 'runtime/next-runs', 'runtime/user-workflows', 'runtime/project-workflows', 'runtime/tmp', 'runtime/cache']) fs.mkdirSync(path.join(runDir, dir), { recursive: true });
    let frozenRoot = request.sourceRoot, sdkEntry = path.join(runtime.packageRoot, 'dist/index.js'), piCli = runtime.cli;
    let freeze = null;
    if (request.level === 3) {
      frozenRoot = selectedFrozenRoot;
      // Repeat freshness/ancestor admission immediately before the normal freeze.
      if (selectFrozenRoot(request, root) !== frozenRoot) throw Error('FROZEN_RUNTIME_LAYOUT_REFUSED');
      stage = 'freeze-public';
      freeze = await (dependencies.freezePublic || freezePublic)(request, runtime, frozenRoot);
      validateFrozenRoot(request, root, frozenRoot);
      sdkEntry = path.join(frozenRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js');
      piCli = path.join(path.dirname(sdkEntry), path.relative(path.join(runtime.packageRoot, 'dist'), runtime.cli));
    }
    stage = 'frozen-provenance';
    const runtimeFreshness = request.level === 3 ? resolveRuntime({ cli: piCli, sourceRoot: frozenRoot, reason: request.frozenReason }) : runtime;
    if (freeze) runtimeFreshness.revision = freeze.revision;
    selectedRuntime = runtimeFreshness;
    const cfg = { nodeExe: process.execPath, cwd: request.cwd, frozenRoot, runDir, evidenceRoots: request.evidenceRoots,
      extension: path.join(frozenRoot, 'pi-orchestrator-extension/src/index.ts'), sdkEntry, piCli, provider: 'openai-codex', model: 'gpt-6-astra',
      verifierModel: 'gpt-6-astra', thinkingLevel: 'high', automaticPlanApproval: true, credentialRenewalOwner: 'shared-login-service', sharedLoginDir,
      systemFile: path.join(runDir, 'system.md'), commandFile: path.join(runDir, 'command.txt'), supervisorFile: path.join(runDir, 'supervisor.md'),
      level: request.level, launchId: request.launchId, runtimeFreshness, budget, writeSet: request.writeSet,
      ...(helpers ? { requestedHelpers: helpers } : {}), compositionIntent: request.compositionIntent,
      ...(named ? { pattern: named.pattern, ...(diagnosisPins ? { task, diagnosisRepair: named.diagnosisRepair, diagnosisPins } : blindPins ? { task, blindReview: named.blindReview, blindPins } : named.pattern === 'smoke-v1' ? { smokeChecks: named.smokeChecks } : { reviewChecks: named.reviewChecks }) } : {}) };
    const write = (name, value) => fs.writeFileSync(path.join(runDir, name), typeof value === 'string' ? value : JSON.stringify(sanitizeWorkerValue(value), null, 2), { flag: 'wx', mode: 0o600 });
    const guard = 'Preserve the complete owner brief. HIGH only on named models, no fallback, terminal helper retries or replay/adoption/cap reset. Normal source diagnosis/edit/fresh-test within the same live writer is permitted; preserve all prior test results. No commit/apply/push/install/reload. No new timers, deadlines, polls, sleeps, signals, kills, exits or non-null bash timeout. Hidden children and their descendants close naturally. Account for children you start; parent alone reconciles whole-launch PID/birth/launch identities outside the run, without worker process queries. Scratch is new physical canonical external only. No private/retired credentials, provider probes or service state. Protected areas needed: [].';
    write('task.md', task);
    write('system.md', (request.level === 2 ? 'Coordinate only with ordinary registered helpers; never implement directly.\n' + L2_HELPER_REQUEST_CONTRACT + '\n' : 'Coordinate only with ordinary registered helpers. One Sol HIGH writer, one fresh independent Astra HIGH final reviewer; never implement directly. ') + guard);
    write('supervisor.md', named ? (diagnosisPins ? 'Named blind-diagnosis-repair-v1: exactly sequential planner diagnosis, coder repair, fresh independent reviewer. Guard constructs all tasks; consume final guard decisions. No coordinator role prose/history, retry/fallback/replay or repair loop. '
      : named.pattern === 'smoke-v1'
      ? 'Named smoke-v1: dispatch only one fresh reviewer-role operation invoker. No semantic review, planner/writer, repair, extra tests, retries or replay. Strict names-only acknowledgement; host computes coverage, task acceptance not assessed. '
      : named.pattern === 'milestone-blind-v1' ? 'Named milestone-blind-v1: dispatch only the fresh reviewer. Guard constructs dispatch-input-only review from complete owner authority, original scope, validated contract and physical pins. No coordinator/history prose, planner/writer, repair, retry or replay. '
      : 'Named review-only-v1: dispatch only one fresh reviewer. No planner/writer, retries or replay. Checked verdict, SDK settlement and whole-launch closure remain distinct. ') + guard : 'Coordinate only this run. Initial automatic approval is ON for this approved brief. If fixed checks refuse an ordinary directory/wildcard, read the saved intact plan/summary and privately approve it only when wholly within the authorized task/scope. Inspect compact plan/file references and legal checkpoint actions; preserve mandatory owner acceptance. One coherent executor task, then one fresh Astra HIGH final reviewer. Never copy logs/history into review bindings. SDK settlement is not verdict or cleanup. ' + guard);
    // Compatibility input to stock admission, not L2 role-dispatch authority.
    write('command.txt', literalCommand(request, budget));
    write('runtime/agent/models.json', { providers: { 'openai-codex': { models: publicModels } } });
    write('runtime/agent/settings.json', { retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } }, compaction: { enabled: false }, cacheWarming: 'off' });
    for (const role of standardRoleDefinitions(guard, { standardTestAdapter: request.level === 2 }).filter(role => !reviewOnly || role.name === 'reviewer')) {
      if (named?.pattern === 'smoke-v1') role.systemPrompt = role.systemPrompt.replace('Independent final review. Independently perform applicable checks and account for actual child closure. ',
        'Read-only smoke operation invoker, not semantic review. Invoke only the code-owned operations once; no repair/retry or extra tests. Return only the strict smoke acknowledgement. Host computes coverage, not task acceptance. ');
      if (diagnosisPins) role.systemPrompt += '\nNamed blind-diagnosis-repair-v1: follow ONLY the guard-constructed role contract. Read-only diagnosis returns strict READY/BLOCKED; writer implements directly, retains all required-test operations and returns strict DONE/BLOCKED acknowledgement; fresh read-only reviewer returns strict final contract-bound findings. No terminal retry, fallback, replay or second repair.';
      if (blindPins) role.systemPrompt += '\nNamed milestone-blind-v1: follow the guard-constructed strict contract/findings schema including owner-authority. Blindness is dispatch-input-only, not ambient CLI/OS secrecy. Original brief theories remain binding; flag missing/conflicting acceptance. No extra tests, retry, repair or replay.';
      write(`runtime/agent/agents/${role.name}.json`, role);
    }
    const scripts = packageHostScripts(frozenRoot, runDir);
    if (healthBound) cfg.healthOnlyBinding = path.join(runDir, 'health-only-binding.json');
    write('config.json', cfg);
    if (healthBound) {
      healthBinding.createBinding(cfg, request, healthBound, freeze.files);
      process.env.PI_OWNER917_HEALTH_BINDING = cfg.healthOnlyBinding;
    }
    const { childEnvironment, admitSharedSelection, validateSharedRuntime, validateStockHostScripts, validateHostSdk, validateConfig, startPreparedHost, launch } = await import(pathToFileURL(path.join(scripts, 'launch.mjs')).href);
    stage = 'shared-admission';
    // Validate the EXISTING consumer's returned selection, not guessed fields
    // on cfg. Refuse an unsupported mapping before SDK/private-capable IO.
    const selectedEnvironment = () => {
      const env = childEnvironment(cfg);
      validateCoordinatorEnvironment(root, env);
      return env;
    };
    if (healthBound) healthBinding.validateBinding(cfg.healthOnlyBinding, { environment: selectedEnvironment() });
    const c = setup.collector;
    await checkPreparedSetup(c, {
      config: () => validateConfig(path.join(runDir, 'config.json'), { requireLogin: false }),
      environment() { Object.assign(process.env, selectedEnvironment()); return true; },
      async admission() {
        if (dependencies.admit) await dependencies.admit(cfg);
        else { await admitSharedSelection(cfg); validateSharedRuntime(cfg); }
      },
      scripts: () => validateStockHostScripts(cfg),
      sdk: () => validateHostSdk(cfg, dependencies.loadMetadataSdk ? { loadSdk: dependencies.loadMetadataSdk } : undefined),
      async metadata() {
        // Only freshly generated NONAUTH metadata. No session/provider probe.
        const sdk = dependencies.loadMetadataSdk ? await dependencies.loadMetadataSdk(sdkEntry) : await import(pathToFileURL(sdkEntry).href);
        const { agentDir: _agentDir, settingsPath: _settingsPath, ...modelInputs } = coordinatorPreparationInputs(root);
        const metadataRuntime = await sdk.ModelRuntime.create(modelInputs);
        publicModelMetadata(['gpt-6-astra', 'gpt-6.1-sol'].map(id => metadataRuntime.getModel('openai-codex', id)));
      },
    });
    const report = publishSetup();
    if (!mayDispatchSetup(report, request.dryRun)) return report;
    put('prepared.json', { launchId: request.launchId, level: request.level, configPath: path.join(runDir, 'config.json'), runDir, runtimeFreshness, freeze, budget });
    stage = 'host-launch';
    if (healthBound) healthBinding.validateBinding(cfg.healthOnlyBinding, { environment: selectedEnvironment() });
    if (request.level === 3 && dependencies.launchPrepared) await dependencies.launchPrepared(path.join(runDir, 'config.json'));
    else if (request.level === 3) {
      // Run every ordinary launch admission again, in this ESM runtime. The
      // absolute frozen SDK entry is identical to metadata's import above;
      // native ESM reuses initialization, not validation results.
      Object.assign(process.env, selectedEnvironment()); // Same final environment recheck as the former spawn boundary.
      const bridge = await launch(path.join(runDir, 'config.json'));
      if (!bridge || typeof bridge.once !== 'function') throw Error('STOCK_LAUNCHER_FAILED');
      // Non-Windows dispatch has no short bridge: the existing ordinary
      // launcher unrefs the host and does not wait for runtime completion.
      if (process.platform !== 'win32') put('launch-admission-completed.json', { launchId: request.launchId, mode: 'in-process',
        disposableLauncher: 'not-created', hostCompletion: 'not-assessed', wholeLaunchClosure: 'unknown' });
      else await new Promise(resolve => bridge.once('close', (code, signal) => {
        put('launch-admission-completed.json', { launchId: request.launchId, mode: 'in-process', disposableLauncher: 'not-created',
          bridge: { pid: bridge.pid, code, signal: signal == null ? null : 'present', naturalCloseJoined: true },
          cleanup: 'bridge-only; descendants unknown' });
        if ((code !== 0 || signal != null) && !fs.existsSync(path.join(root, 'failed.json'))) put('failed.json', { launchId: request.launchId, ...startupFailure('host-launch'), code: 'STOCK_LAUNCHER_FAILED', exitCode: code });
        resolve();
      }));
    } else (dependencies.startHost || startPreparedHost)(path.join(runDir, 'config.json'), cfg, path.join(scripts, 'coordinator-l2-host.mjs'), { report() {} });
  } catch (error) {
    if (setup) {
      setup.collector.add('preparation.' + stage, 'error', 'PREPARATION_REFUSED');
      for (const id of ['prepared.config', 'prepared.environment', 'prepared.scripts', 'prepared.sdk', 'prepared.metadata']) if (!setup.collector.checks.some(row => row.id === id)) setup.collector.blocked(id, ['preparation.' + stage]);
      if (!fs.existsSync(path.join(root, 'setup-check.json'))) publishSetup();
    }
    const diagnostic = createCapture({ toolCallId: request?.launchId, diagnosticAuthority }); diagnostic.fail('host-preparation', error);
    put('preparation-diagnostics.json', { stage, ...diagnostic.snapshot() });
    put('failed.json', { launchId: /^[a-f0-9-]{36}$/.test(request?.launchId) ? request.launchId : null, ...startupFailure(stage, error),
      ...(error?.message === 'PINNED_SOURCE_GIT_FAILED' ? { code: 'PINNED_SOURCE_GIT_FAILED' } : {}),
      gitTransport: error?.gitTransport,
      runtimeFreshness: error?.runtimeFreshness ?? selectedRuntime ?? unobservedRuntime(), going: 'unknown', cleanup: 'unknown' });
  } finally {
    try { put('preparer-completed.json', { launchId: /^[a-f0-9-]{36}$/.test(request?.launchId) ? request.launchId : null, pid: process.pid, at: new Date().toISOString(), preparationSettled: true, hostCompletion: 'not-assessed', wholeLaunchClosure: 'unknown' }); }
    finally { process.stderr.write = stderr; process.stdout.write = stdout; }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prepareCoordinator(process.argv[2]);
