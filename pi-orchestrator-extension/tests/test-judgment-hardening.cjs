#!/usr/bin/env node
/**
 * Judgment-layer hardening regression fixtures
 * ============================================
 * Modeled on real transcripts per INTAKE_ORCHESTRATE_HARDENING.md:
 *
 * 1a. Ramen Don false-FAIL pattern (2026-06-11/12): executor performs real
 *     file writes via tools and replies with a summary table → must PASS,
 *     with text-shape heuristics demoted to warnings.
 * 1b. 2026-06-03 false-PASS pattern: verifier says PASS but zero artifacts
 *     exist → must FAIL with effect-contradiction evidence.
 * 2.  verify-only paradigm: completes with verifier spawns only — no
 *     planner/executor spawns, no implementation-heuristic gating.
 * 3.  Retry targeting (F2): 3-task plan, task-2 fails once → attempt 2
 *     re-executes ONLY task-2; task-1/task-3 are reused.
 * 4.  Pre-flight (F5): invalid provider → clean structured error before any
 *     work subagent spawn; partial report emitted.
 * 5.  Normalizer provenance (F6): a task with no output-format requirement
 *     produces a contract with zero inferred-criteria failures possible.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const offline = require('./fixtures/legacy-offline.cjs')();
const boundary = require('./fixtures/round10-integration-boundary.cjs').createIntegrationBoundary();
const Module = require("node:module");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const PI_NODE_MODULES = offline.modules;

process.env.NODE_PATH = [PI_NODE_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
Module._initPaths();

const createJiti = require(offline.jitiPath);

function loadOrchestrateTool() {
  boundary.addRoutes([['badprov', 'bad-model']]);
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false });
  const mod = boundary.load(path.join(PROJECT_ROOT, "src", "index.ts"));
  const extension = mod.default ?? mod;
  let tool;
  extension({
    registerTool(definition) {
      if (definition.name === "orchestrate") tool = definition;
    },
    registerCommand() {},
  });
  assert.ok(tool, "orchestrate tool should be registered");
  return tool;
}

const SCENARIO_ENV_KEYS = [
  "FAKE_PI_PLAN_STYLE",
  "FAKE_PI_EXECUTOR_STYLE",
  "FAKE_PI_VERIFIER_SEQUENCE",
  "FAKE_PI_VERIFIER_STATUS",
  "FAKE_PI_CONFLICT_EXECUTOR_ROUTE",
];

function makeTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-orchestrate-judgment-"));
  boundary.git.run(dir, 'init');
  return dir;
}

async function runScenario(task, { env = {}, params = {}, cwd } = {}) {
  const workDir = cwd ?? makeTempGitRepo();
  // The fake transport log is harness telemetry, not a product-workspace
  // effect. Keep it outside cwd so verify-only effect snapshots see only the
  // verifier's actual workspace behavior.
  const logRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-orchestrate-fake-log-"));
  const logPath = path.join(logRoot, "fake-pi-log.jsonl");
  process.env.PI_CLI_PATH = path.join(__dirname, "fake-pi.cjs");
  process.env.FAKE_PI_LOG = logPath;
  for (const key of SCENARIO_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(env)) process.env[key] = value;

  try {
    const tool = loadOrchestrateTool();
    const result = await tool.execute(
      "test-judgment-hardening",
      { task, cwd: workDir, supervision: "off", ...params },
      undefined,
      () => {},
      { cwd: workDir },
    );
    const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").trim() : "";
    const calls = logText ? logText.split("\n").map((line) => JSON.parse(line)) : [];
    return { result, calls, workDir };
  } finally {
    for (const key of SCENARIO_ENV_KEYS) delete process.env[key];
    fs.rmSync(logRoot, { recursive: true, force: true });
  }
}

// ── 1a. False-FAIL regression: real writes + summary-table reply → PASS ────
async function testFalseFailRegression() {
  const { result, calls, workDir } = await runScenario(
    "Build the fixture artifact: CREATE file out-1.txt with the fixture content.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "write-summary-table" },
      params: { maxRetries: 0 },
    },
  );
  const markdown = result.content?.[0]?.text || "";
  const details = result.details;

  assert.match(markdown, /# Orchestration Result: PASS/,
    "executor that performed real tool-based writes and replied with a summary table MUST PASS (F1)");
  assert.ok(fs.existsSync(path.join(workDir, "out-1.txt")), "fixture artifact should exist on disk");

  // Effect evidence captured: mutating tool calls recorded for the task.
  const ledgerEntry = details.taskLedger.find((entry) => entry.taskId === "task-1");
  assert.ok(ledgerEntry, "task-1 should be in the task ledger");
  assert.equal(ledgerEntry.verdict, "passed");
  assert.ok(ledgerEntry.mutatingToolCalls > 0, "mutating tool calls should be recorded as effect evidence");

  // Text-shape heuristics demoted: any findings appear as warnings, never as
  // hard-gate failure reasons.
  assert.ok(!markdown.includes("Post-execution hard gate"),
    "no text-shape heuristic may determine the verdict in advisory mode");
  assert.equal(details.hardGates, "advisory", "default hardGates mode should be advisory");

  const coderCalls = calls.filter((call) => call.agentName === "coder");
  assert.equal(coderCalls.length, 1, "exactly one executor spawn expected");
}

// ── 1b. False-PASS guard: verifier PASS + zero artifacts → FAIL ────────────
async function testFalsePassGuard() {
  const { result } = await runScenario(
    "Build the fixture artifact: CREATE file out-1.txt with the fixture content.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "claims-no-write" },
      params: { maxRetries: 0 },
    },
  );
  const markdown = result.content?.[0]?.text || "";
  const details = result.details;

  assert.match(markdown, /# Orchestration Result: FAIL/,
    "verifier PASS with zero observed effects MUST be escalated to FAIL (2026-06-03 false-PASS guard)");
  assert.match(markdown, /Post-verification effect contradiction/,
    "the FAIL must cite effect-contradiction evidence");
  assert.match(markdown, /zero observed effects|zero mutating tool calls/i,
    "evidence must reference the observed-effects ground truth");
  assert.equal(details.status, "fail");
}

// ── 2. verify-only paradigm: verifier spawns only ───────────────────────────
async function testVerifyOnlyParadigm() {
  const { result, calls } = await runScenario(
    "Evidence checklist: 1) out-1.txt exists and contains fixture content. Paths: ./out-1.txt",
    { params: { paradigm: "verify-only", maxRetries: 0 } },
  );
  const markdown = result.content?.[0]?.text || "";
  const details = result.details;

  assert.equal(details.paradigm, "verify-only");
  assert.equal(details.executorSpawns, 0, "verify-only must spawn zero executors");
  assert.equal(details.plannerSpawns, 0, "verify-only must spawn zero planners");
  assert.match(markdown, /# Verify-Only Orchestration: PASS/);
  assert.match(markdown, /Per-check verdicts/);
  assert.match(markdown, /check-1/);
  assert.match(markdown, /out-1\.txt:1/, "per-check verdicts must carry citations");
  assert.ok(!/implementation task/i.test(markdown),
    "verify-only output must be exempt from implementation-task heuristics");

  const workCalls = calls.filter((call) => call.agentName !== "preflight");
  assert.ok(workCalls.every((call) => call.agentName === "reviewer"),
    `verify-only must spawn only verifier agents, saw: ${workCalls.map((c) => c.agentName).join(", ")}`);
  assert.ok(workCalls.length >= 1, "at least one verifier must be spawned");
  for (const call of workCalls) {
    assert.deepEqual(call.tools.split(","), ["read", "grep", "find", "ls", "bash"], "verify-only reviewer receives evidence tools plus bash for machine checks");
    assert.equal(call.noTools, false, "verify-only reviewer must retain evidence inspection tools");
    assert.equal(call.noExtensions, true, "verify-only reviewer cannot load extension tools");
  }
}

// ── 3. Retry targeting (F2): only the failed task re-runs ──────────────────
async function testRetryTargetsOnlyFailedTask() {
  const { result, calls } = await runScenario(
    "Build the fixture artifacts: CREATE files out-1.txt, out-2.txt and out-3.txt.",
    {
      env: {
        FAKE_PI_PLAN_STYLE: "impl-3",
        FAKE_PI_EXECUTOR_STYLE: "write-summary-table",
        FAKE_PI_VERIFIER_SEQUENCE: "fail:task-2,pass",
      },
      params: { maxRetries: 1 },
    },
  );
  const markdown = result.content?.[0]?.text || "";
  const details = result.details;

  const generation = boundary.load(path.join(PROJECT_ROOT, 'src/process-generation.ts'));
  const runDir = boundary.load(path.join(PROJECT_ROOT, 'src/run-state.ts')).runDirFor(details.runId);
  const settlement = generation.readRunProcessTrees(runDir);
  console.log('JUDGMENT_RETRY_SETTLEMENT ' + JSON.stringify({ status: settlement.status, reasons: settlement.reasons, phases: settlement.phases }));
  console.log('JUDGMENT_RETRY_DISPATCH ' + JSON.stringify({ coderCalls: calls.filter(call => call.agentName === 'coder').length, ledger: details.taskLedger.map(entry => ({ taskId: entry.taskId, verdict: entry.verdict, attempt: entry.attempt })), progress: details.deterministicState.progressLog.filter(line => /reus|Retry targeting/.test(line)) }));
  assert.match(markdown, /# Orchestration Result: PASS/, JSON.stringify({ failureReasons: details.deterministicState.failureReasons, settlement: { status: settlement.status, reasons: settlement.reasons } }));
  assert.equal(details.deterministicState.attempt, 2, "should take exactly two attempts");

  const coderCalls = calls.filter((call) => call.agentName === "coder");
  assert.equal(
    coderCalls.length,
    4,
    `attempt 1 must run 3 tasks and attempt 2 must re-run ONLY task-2 (3 + 1 = 4 executor spawns), saw ${coderCalls.length}`,
  );

  // The reused tasks are routed to re-verification, not regeneration.
  assert.match(markdown, /reusing prior output and routing to re-verification|reused from attempt 1/,
    "carried-forward tasks must be reused, not re-executed");

  const reviewerCalls = calls.filter((call) => call.agentName === "reviewer");
  assert.equal(reviewerCalls.length, 2, "one verifier per attempt");
  assert.equal(settlement.status, 'clean');
  const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'state.json')));
  for (const [task, expected] of [['task-1', 1], ['task-2', 2], ['task-3', 1]]) {
    const physical = manifest.phases.filter(phase => phase.name.endsWith('-executor-' + task) && phase.status === 'done');
    assert.equal(physical.length, expected, task + ' exact physical coder count');
  }
  for (const task of ['task-1', 'task-3']) {
    const reused = manifest.phases.find(phase => phase.name === 'attempt-2-executor-' + task);
    const original = manifest.phases.find(phase => phase.name === 'attempt-1-executor-' + task);
    assert.equal(reused.status, 'reused');
    assert.deepEqual(reused.reusedFrom, { index: original.index, name: original.name });
    const checkpoint = phase => JSON.parse(fs.readFileSync(path.join(runDir, `phase-${phase.index}-${phase.name}.json`)));
    const prior = checkpoint(original), reference = checkpoint(reused);
    assert.deepEqual(reference.settledPhase, { index: original.index, name: original.name });
    assert.deepEqual(reference.processTree, prior.processTree);
    assert.deepEqual(reference.processTrees, prior.processTrees, 'inventories remain references to original work, never rebound');
    assert.equal(fs.existsSync(path.join(runDir, `phase-${reused.index}-${reused.name}.result.json`)), false, 'reuse publishes no fictitious physical phase');
  }
  const originalFile = settlement.phases.find(phase => /attempt-1-executor-task-1/.test(phase.file)).file;
  const copied = path.join(runDir, 'phase-999-copied.result.json');
  fs.copyFileSync(path.join(runDir, originalFile), copied);
  assert.equal(generation.readRunProcessTrees(runDir).status, 'unknown', 'copied inventory cannot satisfy exact phase binding');
  fs.unlinkSync(copied);
  assert.equal(generation.readRunProcessTrees(runDir).status, 'clean');
  await retryRefusalControls();
}

async function retryRefusalControls() {
  const { withInfrastructureRetry } = boundary.load(path.join(PROJECT_ROOT, 'src/infrastructure-retry.ts'));
  const { RunStateStore } = boundary.load(path.join(PROJECT_ROOT, 'src/run-state.ts'));
  const crypto = require('node:crypto');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'semantic-claim-controls-'));
  try {
    let launches = 0;
    const identity = 'stable-run/task-2/semantic-attempt-1';
    const legacyIdentity = 'historical prompt identity';
    const file = path.join(root, 'infrastructure-semantic.retry.json');
    const legacyFile = path.join(root, 'infrastructure-legacy.retry.json');
    const invoke = options => withInfrastructureRetry({ options: { file, identity, reserve() {}, ...options }, identity,
      route: async () => ({ provider: 'fixture', model: 'offline' }), launch: async () => { launches++; return 'settled'; },
      eligible: () => false, refused: () => Error('NO_PROBE_PERMITTED'), assess() {}, blocked: () => false });
    await invoke();
    assert.equal(launches, 1);
    for (const status of ['settled', 'consumed', 'running', 'failed']) {
      const state = JSON.parse(fs.readFileSync(file)); state.status = status;
      fs.writeFileSync(file, JSON.stringify(state));
      await assert.rejects(() => invoke(), /CONSUMED_OR_UNCERTAIN/);
    }
    fs.unlinkSync(file);
    const old = { version: 1, binding: crypto.createHash('sha256').update(legacyIdentity).digest('hex'), status: 'consumed', restoration: 'unconfirmed',
      originalEvidence: { phaseResultFile: path.join(root, 'phase-2-attempt-1-executor-task-2.result.json') } };
    for (const status of ['consumed', 'running', 'settled']) {
      fs.writeFileSync(legacyFile, JSON.stringify({ ...old, status }));
      await assert.rejects(() => invoke({ legacyClaim: { file: legacyFile, identity: legacyIdentity, phaseName: 'attempt-1-executor-task-2' } }), /CONSUMED_OR_UNCERTAIN/);
    }
    const ambiguous = { ...old }; delete ambiguous.originalEvidence;
    fs.writeFileSync(legacyFile, JSON.stringify(ambiguous));
    await assert.rejects(() => invoke({ legacyClaim: { file: legacyFile, identity: legacyIdentity, phaseName: 'attempt-2-executor-task-2' } }), /SEMANTIC_IDENTITY_UNKNOWN/);
    fs.writeFileSync(legacyFile, JSON.stringify(old));
    await assert.rejects(() => invoke({ legacyClaim: { file: path.join(root, 'changed-prompt.retry.json'), identity: 'changed prompt', phaseName: 'attempt-1-executor-task-2' } }), /SEMANTIC_IDENTITY_UNKNOWN/);
    assert.equal(launches, 1, 'same-attempt consumed/uncertain and ambiguous legacy identity never mint a new dispatch');
    const noLaunch = RunStateStore.create('semantic-no-dispatch-control', 'plan-execute-verify', 'no dispatch', {}, []);
    noLaunch.checkpointNotDispatched(0, 'attempt-1-executor-task-2', { exitCode: 1, text: 'claim refused' });
    const saved = JSON.parse(fs.readFileSync(path.join(noLaunch.runDir, 'state.json')));
    assert.equal(saved.phases[0].status, 'not-dispatched', 'failed no-dispatch checkpoint is not a physical done phase');
    assert.equal(fs.readdirSync(noLaunch.runDir).some(name => /\.result\.json$/.test(name)), false);
    fs.rmSync(noLaunch.runDir, { recursive: true, force: true });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

// ── 4. Pre-flight (F5): structured error before any work spawn ─────────────
async function testPreflightStructuredFailure() {
  const priorSessions = new Set(boundary.sessions.keys());
  const { result, calls } = await runScenario(
    "Build something simple.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "write-summary-table" },
      params: { maxRetries: 0, plannerProvider: "badprov", plannerModel: "bad-model" },
    },
  );
  const markdown = result.content?.[0]?.text || "";
  const details = result.details;

  // Observe dispatch refusal and the partial report even while classification
  // is RED. These are independent requirements, not substitutes for rate_limit.
  const workCalls = calls.filter((call) => ["planner", "coder", "reviewer"].includes(call.agentName));
  assert.equal(workCalls.length, 0,
    `pre-flight failure must occur before ANY work subagent spawn, saw: ${workCalls.map((c) => c.agentName).join(", ")}`);
  assert.equal(details.aborted, true, "pre-flight failure must produce an aborted partial report, not a throw");
  assert.match(markdown, /Orchestration aborted \(partial report\)/,
    "a partial report must ALWAYS be emitted on abort");

  // Follow this invocation's actual fake-Pi sessions, not an injected preflight
  // result. The unchanged fixture must emit a real 429 on stderr and close 1,
  // with no success events. Parse those bytes using the production classifier
  // independently, so a transport/classification loss cannot look like a bad
  // route or a fixture that never ran. Never persist the raw diagnostic body.
  const failedCalls = calls.filter(call => call.preflightFixture === 'fail');
  assert.ok(failedCalls.length > 0, 'configured badprov route must reach the failing fixture');
  for (const call of failedCalls) {
    assert.equal(call.agentName, 'preflight');
    assert.equal(call.provider, 'badprov');
    assert.equal(call.model, 'bad-model');
  }
  const sessions = [...boundary.sessions].filter(([id, session]) => !priorSessions.has(id)
    && session.process.argv[session.process.argv.indexOf('--provider') + 1] === 'badprov');
  assert.equal(sessions.length, failedCalls.length, 'every recorded badprov ping must have its actual transport session');
  const expectedError = { type: 'rate_limit', message: 'MODEL RATE LIMIT', provider: 'badprov',
    model: 'bad-model', resetsAt: '2026-06-12T12:00:00Z' };
  const { parseProviderError } = boundary.load(path.join(PROJECT_ROOT, 'src/judgment.ts'));
  for (const [id, session] of sessions) {
    const diagnostic = session.errors.join('');
    // Startup attestations share stderr with the JSON body. Strip only these
    // exact protocol markers for JSON inspection; classify the full bytes below.
    const payload = JSON.parse(diagnostic.replaceAll('NO_FORCE_KILL_GUARD_READY:v1\n', '')
      .replaceAll('NO_OUTPUT_MONITOR_READY:v1\n', '').trim());
    assert.equal(payload.error.status, 429);
    assert.equal(payload.error.type, 'rate_limit_error');
    assert.equal(payload.error.resets_at, expectedError.resetsAt);
    assert.deepEqual(parseProviderError(diagnostic, 'badprov', 'bad-model'), expectedError,
      'production classifier recognizes the actual fixture bytes before transport handling');
    assert.deepEqual(session.output, [], 'a failed fixture emits no successful model event');
    assert.equal(session.process.exitCode, 1);
    assert.equal(boundary.model.members.get(id).child.exitCode, 1, 'transport receives the fixture failure exit');
  }
  boundary.model.assertSettled(); // MODELED settlement only, never actual cleanup proof.
  console.log('JUDGMENT_PREFLIGHT ' + JSON.stringify({ fixtureError: expectedError, fixtureAttempts: sessions.length,
    workDispatches: workCalls.length, aborted: details.aborted, providerError: details.providerError,
    failureReasons: details.deterministicState?.failureReasons }));
  assert.ok(details.providerError, "a structured machine-readable provider error must be attached");
  assert.equal(details.providerError.type, "rate_limit", '429 payload must be classified as rate_limit: ' + JSON.stringify(details.providerError));
  assert.equal(details.providerError.provider, "badprov");
  assert.equal(details.providerError.model, "bad-model");
  assert.equal(details.providerError.resetsAt, expectedError.resetsAt, "resets_at must survive into the partial report");
}

// ── 5. Normalizer provenance (F6) ───────────────────────────────────────────
async function testNormalizerProvenance() {
  // 5a: no output-format requirement at all → no contract, no inferred
  // failure criteria possible.
  const first = await runScenario(
    "CREATE a fixture artifact file describing the deployment steps.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "write-summary-table" },
      params: { maxRetries: 0 },
    },
  );
  const intake = first.result.details.deterministicState.intake;
  assert.equal(intake.executorOutputContract ?? null, null,
    "a task with no output-format requirement must not synthesize an executor output contract");
  assert.deepEqual(intake.inferredAdvisoryCriteria, [], "no inferred criteria should exist");
  assert.ok(
    !intake.failureCriteria.some((criterion) => /output contract/i.test(criterion)),
    "no output-contract failure criterion may be synthesized",
  );
  assert.ok(
    intake.criteriaProvenance.every((entry) => entry.source === "explicit"),
    "every derived criterion must carry explicit provenance",
  );
  assert.match(first.result.content?.[0]?.text || "", /# Orchestration Result: PASS/);

  // 5b: a bare RESULT-task-N mention (no concrete format rules) → contract is
  // tagged inferred, demoted to advisory, and produces NO failure criteria.
  const second = await runScenario(
    "Produce RESULT task-N summaries while you CREATE file out-1.txt.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "write-summary-table" },
      params: { maxRetries: 0 },
    },
  );
  const inferredIntake = second.result.details.deterministicState.intake;
  assert.equal(inferredIntake.executorOutputContractSource, "inferred",
    "a synthesized generic contract must be tagged source=inferred");
  assert.ok(inferredIntake.inferredAdvisoryCriteria.length >= 1,
    "the inferred contract must surface as an advisory criterion");
  assert.ok(
    !inferredIntake.failureCriteria.some((criterion) => /output contract/i.test(criterion)),
    "inferred contracts must never create failure criteria (warn, never fail)",
  );
  assert.match(second.result.content?.[0]?.text || "", /# Orchestration Result: PASS/,
    "inferred-criteria must not be able to fail the run");
}

// ── 6. hardGates=strict: zero-effect implementation work fails pre-verifier ─
async function testStrictModeFailsFast() {
  const { result, calls } = await runScenario(
    "Build the fixture artifact: CREATE file out-1.txt with the fixture content.",
    {
      env: { FAKE_PI_PLAN_STYLE: "impl-1", FAKE_PI_EXECUTOR_STYLE: "claims-no-write" },
      params: { maxRetries: 0, hardGates: "strict" },
    },
  );
  const markdown = result.content?.[0]?.text || "";
  assert.match(markdown, /# Orchestration Result: FAIL/);
  assert.match(markdown, /Post-execution hard gate/, "strict mode fails fast pre-verifier");
  const reviewerCalls = calls.filter((call) => call.agentName === "reviewer");
  assert.equal(reviewerCalls.length, 0, "strict-mode effect gate must fire before the verifier spawn");
}

async function run() {
  await testFalseFailRegression();
  console.log("PASS 1a: false-FAIL regression (effects + summary-table reply → PASS)");
  await testFalsePassGuard();
  console.log("PASS 1b: false-PASS guard (verifier PASS + zero artifacts → FAIL with effect contradiction)");
  await testVerifyOnlyParadigm();
  console.log("PASS 2:  verify-only paradigm (verifier spawns only, per-check verdicts with citations)");
  await testRetryTargetsOnlyFailedTask();
  console.log("PASS 3:  retry targeting (attempt 2 re-runs only task-2)");
  await testPreflightStructuredFailure();
  console.log("PASS 4:  pre-flight structured failure + partial report, zero work spawns");
  await testNormalizerProvenance();
  console.log("PASS 5:  normalizer provenance (no synthesized failure criteria)");
  await testStrictModeFailsFast();
  console.log("PASS 6:  hardGates=strict fails fast pre-verifier on zero-effect implementation work");
}

module.exports = { run };
if (require.main === module) { process.exitCode = 1; run().then(() => { process.exitCode = 0; }).catch(console.error); }
