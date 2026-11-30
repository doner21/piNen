#!/usr/bin/env node
const assert = require("node:assert/strict");
const { createIntegrationBoundary } = require('./fixtures/round10-integration-boundary.cjs');
const { GitBoundary } = require('./fixtures/round10-git-boundary.cjs');
let fixtureGit;
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const ROOT = path.resolve(__dirname, "..");
const PI_MODULES = path.join(os.homedir(), "AppData", "Roaming", "npm", "node_modules", "@earendil-works", "pi-coding-agent", "node_modules");

function installJiti() {
  process.env.NODE_PATH = [PI_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  Module._initPaths();
  return require(path.join(PI_MODULES, "jiti", "lib", "jiti.cjs"));
}

function git(cwd, ...args) {
  return fixtureGit.run(cwd, ...args).trim();
}

function initWorkspace(root) {
  fs.mkdirSync(root, { recursive: true });
  git(root, "init", "--quiet");
  git(root, "config", "user.email", "legacy-migration@example.invalid");
  git(root, "config", "user.name", "Legacy Migration Fixture");
  fs.writeFileSync(path.join(root, "seed.txt"), "frozen seed\n");
  git(root, "add", "seed.txt");
  git(root, "commit", "--quiet", "-m", "fixture baseline");
  return {
    root,
    realRoot: fs.realpathSync.native(root),
    branch: git(root, "rev-parse", "--abbrev-ref", "HEAD"),
    baseline: git(root, "rev-parse", "HEAD"),
  };
}

function intake(originalTask) {
  return {
    task_summary: originalTask,
    task_type: "legacy migration fixture",
    user_intent: "Resume without replay.",
    goal_attractor: "A machine-evidenced verifier result.",
    task_scope: "Fixture workspace only.",
    constraints: ["Preserve frozen state."],
    invariants: ["Do not replay completed tasks."],
    success_criteria: ["The resumed boundary is safe."],
    failure_criteria: ["Duplicate execution fails."],
    original_task: originalTask,
  };
}

function outputFor(task) {
  return {
    taskId: task.id,
    description: task.description,
    agentName: "coder",
    output: `historical output for ${task.id}`,
    stderr: undefined,
    exitCode: 0,
    durationMs: 1,
    toolCalls: { total: 2, mutating: 1, byTool: { write: 1, bash: 1 } },
  };
}

function createLegacyFixture(supervision, writeSet, options) {
  const workspace = options.workspace;
  const worktree = { ...options.worktree, ...(options.worktreeOverride || {}) };
  const tasks = options.tasks;
  const criterionIds = [...new Set(tasks.flatMap((task) => task.criteria))];
  const originalTask = `Historical ${options.boundary} PEV fixture.`;
  const mission = supervision.createFrozenMission({
    originalTask,
    cwd: workspace,
    worktree,
    paradigm: "plan-execute-verify",
    lane: "product",
    routes: [
      { role: "planner", agentName: "planner", provider: "openai-codex", model: "gpt-5.6-sol" },
      { role: "executor", agentName: "coder", provider: "openai-codex", model: "gpt-5.6-sol" },
      { role: "verifier", agentName: "reviewer", provider: "openai-codex", model: "gpt-5.5" },
    ],
    constraints: ["Stay inside the fixture workspace."],
    nonGoals: ["Do not replay completed executors."],
    acceptanceCriteria: criterionIds.map((id) => ({ id, text: `Machine-verify ${id}.`, required: true })),
  });
  const runId = `legacy-${options.boundary}`;
  const store = new supervision.SupervisionStateStore(runId, options.runRoot);
  let state = supervision.createInitialSupervisionState({
    runId,
    mission,
    tasks,
    now: new Date("2026-08-29T10:00:00.000Z"),
  });
  store.create(state);

  const initialBaseline = writeSet.captureContentSignatureSnapshot(workspace);
  state = store.appendCheckpoint(state, {
    kind: "plan",
    createdAt: "2026-08-29T10:01:00.000Z",
    missionHash: mission.missionHash,
    criteria: criterionIds,
    effectChanges: [],
    outcome: "plan_ready",
  }, { fullPlan: tasks, effectsBaseline: initialBaseline,
    plan: { tasks, notes: `Frozen ${options.boundary} plan.`, predictedWriteSet: options.predictedWriteSet, protectedAreasNeeded: [] } });

  const completedTaskIds = [];
  const executorOutputs = [];
  let currentBaseline = initialBaseline;
  for (let index = 0; index < (options.completedCount || 0); index += 1) {
    const task = tasks[index];
    const before = currentBaseline;
    const target = options.completedFiles[index];
    fs.writeFileSync(path.join(workspace, target), `historical bytes for ${task.id}\n`);
    currentBaseline = writeSet.captureContentSignatureSnapshot(workspace);
    const effects = writeSet.diffContentSignatureSnapshots(before, currentBaseline);
    const output = outputFor(task);
    state = store.appendCheckpoint(state, {
      kind: "executor",
      createdAt: `2026-08-29T10:0${index + 2}:00.000Z`,
      missionHash: mission.missionHash,
      taskId: task.id,
      criteria: task.criteria,
      effectChanges: effects,
      outcome: "settled",
    }, { output, effects });
    completedTaskIds.push(task.id);
    executorOutputs.push(output);
  }

  if (options.verifierFailure) {
    state = store.appendCheckpoint(state, {
      kind: "verifier",
      createdAt: "2026-08-29T10:05:00.000Z",
      missionHash: mission.missionHash,
      criteria: options.verifierFailure,
      effectChanges: [],
      outcome: "fail",
    }, {
      verifier: { agentName: "reviewer", text: "historical verifier failure" },
      findings: options.verifierFailure.map((criterionId) => ({ criterionId, status: "fail", evidence: [] })),
    });
  }

  const issued = supervision.issueApprovalToken({
    runId,
    missionHash: mission.missionHash,
    checkpointId: state.checkpoints.at(-1).id,
    action: "continue",
  }, new Date("2026-08-29T10:06:00.000Z"), () => Buffer.alloc(32, options.tokenByte || 7));

  const completedSet = new Set(completedTaskIds);
  state.status = options.status || "awaiting_supervisor";
  state.currentTaskId = options.currentTaskId;
  state.lastTaskId = completedTaskIds.at(-1);
  state.currentApproval = issued.record;
  state.pauseReason = options.pauseReason;
  state.completedCriteria = criterionIds.filter((criterionId) =>
    tasks.filter((task) => task.criteria.includes(criterionId)).every((task) => completedSet.has(task.id))
  );
  const ownerPid = ++hostSequence;
  state.runtime = {
    // Deliberately no `kind`: this is the pre-generic schema-v1 PEV payload.
    params: {
      task: originalTask,
      cwd: workspace,
      paradigm: "plan-execute-verify",
      preflight: false,
      maxRetries: options.maxRetries || 0,
      verifierCount: options.verifierCount || 1,
      plannerAgent: "planner",
      plannerProvider: "openai-codex",
      plannerModel: "gpt-5.6-sol",
      executorAgent: "coder",
      executorProvider: "openai-codex",
      executorModel: "gpt-5.6-sol",
      verifierAgent: "reviewer",
      verifierProvider: "openai-codex",
      verifierModel: "gpt-5.5",
      predictedWriteSet: options.predictedWriteSet,
    },
    intake: intake(originalTask),
    plan: { tasks, notes: `Frozen ${options.boundary} plan.`, predictedWriteSet: options.predictedWriteSet, protectedAreasNeeded: [] },
    completedTaskIds,
    executorOutputs,
    contentBaseline: currentBaseline,
    repairCount: options.repairCount || 0,
    hostInstanceId: `${ownerPid}:${Math.round(performance.timeOrigin)}`,
  };
  store.save(state);

  return {
    runId,
    oldToken: issued.token,
    ownerPid,
    workspace,
    boundary: options.boundary,
    expectedMode: options.expectedMode || "exact-continuation",
    expectedExecutors: options.expectedExecutors,
    expectedCompleted: options.expectedCompleted,
    expectedOutcome: options.expectedOutcome || "pass",
    expectedSourceCheckpointIds: state.checkpoints.map((checkpoint) => checkpoint.id),
    expectedOldExecutorCheckpointIds: state.checkpoints.filter((checkpoint) => checkpoint.kind === "executor").map((checkpoint) => checkpoint.id),
    expectedOldEffects: state.checkpoints.filter((checkpoint) => checkpoint.kind === "executor").flatMap((checkpoint) => checkpoint.effectChanges),
    expectedContentBaseline: currentBaseline,
    expectedHistoricalOutputs: executorOutputs,
    mission: {
      missionHash: mission.missionHash,
      routes: mission.routes,
      lane: mission.lane,
      cwd: mission.cwd,
      worktree: mission.worktree,
    },
  };
}

function readCalls(log) {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
}

async function assertHistoricalTokenRefused(call, fixture, stateFile) {
  const beforeCalls = readCalls(process.env.FAKE_PI_LOG).length;
  const before = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  let response, error;
  try { response = await call({ action: 'continue', runId: fixture.runId, approvalToken: fixture.oldToken }); }
  catch (caught) { error = caught; }
  if (error) assert.match(error.message, /invalid|stale|consumed|ownership or settlement changed/i);
  else {
    assert.equal(response.details.status, 'paused', JSON.stringify(response.details));
    assert.equal(response.details.protectedAreaDecision?.approved, false, 'structured refusal must actually deny dispatch');
    assert.match(JSON.stringify(response.details.protectedAreaDecision), /missing|forecast|needed/i);
    assert.equal(response.details.approvalToken, undefined, 'refusal grants no replacement authority');
    console.log('LEGACY_TOKEN_STRUCTURED_REFUSAL ' + JSON.stringify(response.details.protectedAreaDecision));
  }
  assert.equal(readCalls(process.env.FAKE_PI_LOG).length, beforeCalls, 'historical token refusal dispatches zero workers');
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile, 'utf8')).currentApproval, before.currentApproval, 'refusal neither consumes nor renews authority');
}

async function childMain(boundary) {
  const createJiti = installJiti();
  const fixture = JSON.parse(process.env.LEGACY_FIXTURE);
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false });
  let tool;
  boundary.load(path.join(ROOT, "src", "index.ts")).default({
    registerTool(value) { if (value.name === "orchestrate") tool = value; },
    registerCommand() {},
  });
  assert.ok(tool, "fresh source host registered the on-disk orchestrate tool");
  const call = (params) => tool.execute("legacy-migration", params, undefined, () => {}, { cwd: process.env.COORDINATOR_WORKSPACE });
  const stateFile = path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT, fixture.runId, "supervision.json");

  const beforeInspect = fs.readFileSync(stateFile);
  const runBytes = () => new Map(fs.readdirSync(path.dirname(stateFile)).filter(name => fs.statSync(path.join(path.dirname(stateFile), name)).isFile()).map(name => [name, fs.readFileSync(path.join(path.dirname(stateFile), name))]));
  const original = JSON.parse(beforeInspect);
  const checkpointBytes = new Map(original.checkpoints.map(cp => [cp.payloadFile, fs.readFileSync(cp.payloadFile)]));
  if (fixture.boundary === 'plan') {
    const { SupervisionStateStore } = boundary.load(path.join(ROOT, 'src/supervision.ts'));
    for (const forecast of [undefined, ['native-code'], 'malformed', [42]]) {
      const refused = structuredClone(original);
      if (forecast === undefined) delete refused.runtime.plan.protectedAreasNeeded;
      else refused.runtime.plan.protectedAreasNeeded = forecast;
      fs.writeFileSync(stateFile, JSON.stringify(refused));
      if (Array.isArray(forecast) && forecast.every(item => typeof item === 'string') || forecast === undefined) {
        const projected = new SupervisionStateStore(fixture.runId).loadGenericCompatibleReadOnly().state;
        assert.deepEqual(projected.runtime.plan.protectedAreasNeeded, forecast, 'never invent an absent forecast or grant');
        const blocked = await call({ action: 'continue', runId: fixture.runId });
        assert.equal(blocked.details.protectedAreaDecision.approved, false);
        assert.equal(blocked.details.approvalToken, undefined);
      } else {
        const malformedBytes = fs.readFileSync(stateFile);
        await assert.rejects(() => call({ action: 'inspect', runId: fixture.runId }), /malformed plan protectedAreasNeeded/);
        assert.deepEqual(fs.readFileSync(stateFile), malformedBytes);
      }
      assert.equal(readCalls(process.env.FAKE_PI_LOG).length, 0, 'missing/malformed authority never dispatches');
      fs.writeFileSync(stateFile, beforeInspect);
    }
    const invalidGrant = structuredClone(original);
    invalidGrant.mission.protectedAreaGrants = [{ malformed: true }];
    const invalidBytes = Buffer.from(JSON.stringify(invalidGrant));
    fs.writeFileSync(stateFile, invalidBytes);
    await assert.rejects(() => call({ action: 'inspect', runId: fixture.runId }), /mission|grant/i);
    assert.deepEqual(fs.readFileSync(stateFile), invalidBytes, 'malformed grant rejection is read-only');
    assert.equal(readCalls(process.env.FAKE_PI_LOG).length, 0);
    fs.writeFileSync(stateFile, beforeInspect);
    const enriched = structuredClone(original);
    Object.assign(enriched.runtime.plan, { externalEvidenceRoots: [], acceptanceCriteria: ['preserved authority'] });
    const enrichedBytes = Buffer.from(JSON.stringify(enriched));
    fs.writeFileSync(stateFile, enrichedBytes);
    const beforeAll = runBytes();
    await call({ action: 'inspect', runId: fixture.runId });
    assert.deepEqual(runBytes(), beforeAll, 'inspect does not publish live status, migrate state, or rewrite any checkpoint');
    const projection = new SupervisionStateStore(fixture.runId).loadGenericCompatibleReadOnly().state.runtime.plan;
    for (const key of ['externalEvidenceRoots', 'acceptanceCriteria', 'protectedAreasNeeded', 'predictedWriteSet']) assert.deepEqual(projection[key], enriched.runtime.plan[key]);
    assert.deepEqual(fs.readFileSync(stateFile), enrichedBytes, 'public inspection remains physically read-only');
    fs.writeFileSync(stateFile, beforeInspect);
  }
  const inspectInventory = runBytes();
  const inspected = await call({ action: "inspect", runId: fixture.runId });
  assert.deepEqual(runBytes(), inspectInventory, 'public inspect is physically read-only across the whole run directory');
  assert.equal(inspected.details.status, "paused", `${fixture.boundary}: restart enters/retains pause`);
  assert.deepEqual(fs.readFileSync(stateFile), beforeInspect, `${fixture.boundary}: inspect is byte-immutable`);
  assert.equal(inspected.details.legacyCompatibility.mode, fixture.expectedMode);
  assert.equal(inspected.details.legacyCompatibility.executorRespawnAllowed, fixture.expectedMode === "exact-continuation");
  assert.equal(path.resolve(inspected.details.cwd), path.resolve(fixture.mission.cwd));
  assert.equal(inspected.details.missionHash, fixture.mission.missionHash);
  if (fixture.boundary === 'paused') {
    const active = JSON.parse(beforeInspect); active.currentTaskId = 'task-2';
    fs.writeFileSync(stateFile, JSON.stringify(active));
    await assert.rejects(() => call({ action: 'continue', runId: fixture.runId }), /active, detached or unsettled worker evidence/);
    assert.equal(readCalls(process.env.FAKE_PI_LOG).length, 0, 'ambiguous active history cannot authorize even a verifier');
    fs.writeFileSync(stateFile, beforeInspect);
  }

  await assertHistoricalTokenRefused(call, fixture, stateFile);
  assert.equal(readCalls(process.env.FAKE_PI_LOG).length, 0, 'migration never authorizes a historical token');
  await assertHistoricalTokenRefused(call, fixture, stateFile);
  const migrated = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.deepEqual(migrated.runtime.plan.protectedAreasNeeded, [], 'migration must retain the historical explicit no-protected-area forecast; missing evidence cannot authorize dispatch');
  assert.equal(migrated.runtime.kind, "generic-shape");
  assert.deepEqual(migrated.mission.routes, fixture.mission.routes);
  assert.equal(migrated.lane, fixture.mission.lane);
  assert.equal(path.resolve(migrated.mission.cwd), path.resolve(fixture.mission.cwd));
  assert.deepEqual(migrated.mission.worktree, fixture.mission.worktree);
  assert.deepEqual(migrated.runtime.adapterState.legacyPevMigration.sourceCheckpointIds, fixture.expectedSourceCheckpointIds);
  assert.deepEqual(migrated.runtime.adapterState.legacyPevMigration.executorCheckpointIds, fixture.expectedOldExecutorCheckpointIds);
  assert.deepEqual(migrated.runtime.contentBaseline, fixture.expectedContentBaseline, `${fixture.boundary}: effects baseline is preserved exactly`);
  assert.deepEqual(migrated.runtime.executorOutputs, fixture.expectedHistoricalOutputs, `${fixture.boundary}: settled executor outputs are restored exactly`);
  for (const expectedEffect of fixture.expectedOldEffects) {
    assert.ok(migrated.checkpoints.some((checkpoint) => checkpoint.effectChanges.some((effect) =>
      effect.path === expectedEffect.path && effect.kind === expectedEffect.kind
    )), `${fixture.boundary}: historical effect ${expectedEffect.kind}:${expectedEffect.path} survives migration`);
  }

  for (const [file, bytes] of checkpointBytes) assert.deepEqual(fs.readFileSync(file), bytes, 'migration never rewrites historical checkpoint evidence');
  const renewed = await call({ action: "continue", runId: fixture.runId });
  assert.ok(renewed.details.approvalToken, `${fixture.boundary}: fresh visible-main approval issued`);
  let result = await call({ action: "continue", runId: fixture.runId, approvalToken: renewed.details.approvalToken });
  if (result.details.status === "awaiting_supervisor") {
    assert.equal(result.details.checkpoint.kind, "executor");
    result = await call({ action: "continue", runId: fixture.runId, approvalToken: result.details.approvalToken });
  }
  assert.equal(result.details.status, "terminal", `${fixture.boundary}: ${JSON.stringify(result.details)}`);
  assert.equal(result.details.terminalOutcome, fixture.expectedOutcome);

  const calls = readCalls(process.env.FAKE_PI_LOG);
  const coders = calls.filter((entry) => entry.agentName === "coder");
  assert.equal(coders.length, fixture.expectedExecutors, `${fixture.boundary}: no completed executor is duplicated`);
  assert.ok(coders.every((entry) => entry.provider === "openai-codex" && entry.model === "gpt-5.6-sol"));
  const finalState = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.deepEqual(finalState.runtime.completedTaskIds, fixture.expectedCompleted);
  assert.equal(finalState.runtime.executorOutputs.length, fixture.expectedCompleted.length, "restored and new outputs are both durable");

  if (fixture.boundary === "verifier-repair") {
    assert.ok(finalState.tasks.some((task) => task.id === "repair-1"), "legacy verifier repair task is retained");
    assert.ok(finalState.runtime.plan.tasks.some((task) => task.id === "repair-1"));
    assert.equal(fs.existsSync(path.join(fixture.workspace, "repair.txt")), true, "the retained repair task, not a completed task, spawned");
    assert.equal(fs.readFileSync(path.join(fixture.workspace, "out-1.txt"), "utf8"), "historical bytes for task-1\n");
  }
  if (fixture.boundary === "paused") {
    assert.equal(coders.length, 0, "ambiguous paused executor cannot respawn in verification-only compatibility mode");
    const reviewers = calls.filter((entry) => entry.agentName === "reviewer");
    assert.equal(reviewers.length, 2);
    assert.ok(reviewers.every((entry) => entry.provider === "openai-codex" && entry.model === "gpt-5.5"));
    const batch = finalState.runtime.verifierBatches.at(-1);
    assert.equal(batch.members.length, 2);
    assert.deepEqual(batch.members.map((member) => member.status), ["pass", "fail"]);
    assert.equal(batch.aggregateStatus, "fail", "strict consensus makes either reviewer FAIL aggregate FAIL");
    assert.equal(batch.parallelOverlap, true);
    assert.ok(Math.max(...batch.members.map((member) => member.spawnStartedSequence)) < Math.min(...batch.members.map((member) => member.completedSequence)));
    assert.ok(batch.aggregationStartedSequence > Math.max(...batch.members.map((member) => member.completedSequence)));
    assert.ok(Date.parse(batch.aggregationStartedAt) >= Math.max(...batch.members.map((member) => Date.parse(member.completedAt))));
    assert.ok(batch.members.every((member) => member.spawnStartedAt && member.completedAt && member.provider && member.model));
    const verifierCheckpoint = finalState.checkpoints.filter((checkpoint) => checkpoint.kind === "verifier").at(-1);
    const payload = JSON.parse(fs.readFileSync(verifierCheckpoint.payloadFile, "utf8")).payload;
    assert.equal(payload.verifiers.length, 2, "both reviewer outputs persist in the terminal checkpoint");
    assert.deepEqual(payload.verificationBatch, batch);
  }

  return { boundary: fixture.boundary, status: result.details.status };
}

async function driftChildMain(boundary) {
  const createJiti = installJiti();
  const fixture = JSON.parse(process.env.LEGACY_FIXTURE);
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false });
  let tool;
  boundary.register({ registerTool(value) { if (value.name === "orchestrate") tool = value; }, registerCommand() {} });
  const call = (params) => tool.execute("legacy-drift", params, undefined, () => {}, { cwd: process.env.COORDINATOR_WORKSPACE });
  await call({ action: "inspect", runId: fixture.runId });
  await assertHistoricalTokenRefused(call, fixture, path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT, fixture.runId, 'supervision.json'));
  const renewed = await call({ action: "continue", runId: fixture.runId });
  const blocked = await call({ action: "continue", runId: fixture.runId, approvalToken: renewed.details.approvalToken });
  assert.equal(blocked.details.status, "blocked_infrastructure");
  const codes = new Set(blocked.details.drift.map((flag) => flag.code));
  for (const code of ["worktree_real_root_changed", "branch_changed", "baseline_changed"]) assert.ok(codes.has(code), code);
  assert.equal(readCalls(process.env.FAKE_PI_LOG).length, 0, "identity drift blocks before any worker spawn");
  return { boundary: 'drift', status: blocked.details.status };
}

let hostSequence = 83000;
async function runChild(mode, fixture, env) {
  const previous = { ...process.env };
  Object.assign(process.env, env, { LEGACY_FIXTURE: JSON.stringify(fixture) });
  const boundary = createIntegrationBoundary({ pid: fixture.ownerPid, git: fixtureGit });
  try {
    // Current lifecycle admission requires durable settlement, not just old
    // textual outputs. Seed that prefix through the unchanged recorder/model.
    boundary.seedSettledPhase(path.join(env.PI_ORCHESTRATOR_RUNS_ROOT, fixture.runId), 'planner', 'modeled legacy settled prefix');
    const foreign = createIntegrationBoundary({ pid: fixture.ownerPid + 100000, git: fixtureGit });
    const probe = foreign.loader.process.kill;
    foreign.loader.process.kill = (pid, signal) => pid === fixture.ownerPid && signal === 0 ? true : probe(pid, signal);
    let foreignTool;
    foreign.register({ registerTool(tool) { if (tool.name === 'orchestrate') foreignTool = tool; }, registerCommand() {} });
    const stateFile = path.join(env.PI_ORCHESTRATOR_RUNS_ROOT, fixture.runId, 'supervision.json');
    const before = fs.readFileSync(stateFile);
    await assert.rejects(() => foreignTool.execute('legacy-foreign', { action: 'continue', runId: fixture.runId }, undefined, () => {}, { cwd: env.COORDINATOR_WORKSPACE }), /foreign owning host.*takeover.*deferred/i);
    assert.deepEqual(fs.readFileSync(stateFile), before, 'foreign-host refusal preserves legacy state');
    const { SupervisionStateStore } = boundary.load(path.join(ROOT, 'src/supervision.ts'));
    new SupervisionStateStore(fixture.runId, env.PI_ORCHESTRATOR_RUNS_ROOT).loadAfterRestart();
    const result = await boundary.settle(mode === 'drift' ? driftChildMain(boundary) : childMain(boundary));
    boundary.model.assertSettled(); return result;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
}

async function parentMain() {
  fixtureGit = new GitBoundary();
  installJiti();
  const createJiti = require(path.join(PI_MODULES, "jiti", "lib", "jiti.cjs"));
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false });
  const setup = createIntegrationBoundary({ git: fixtureGit });
  const supervision = setup.load(path.join(ROOT, "src", "supervision.ts"));
  const writeSet = setup.load(path.join(ROOT, "src", "write-set.ts"));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-pev-migration-"));
  const runRoot = path.join(temp, "runs");
  const coordinator = path.join(temp, "coordinator");
  fs.mkdirSync(runRoot, { recursive: true });
  fs.mkdirSync(coordinator, { recursive: true });
  const commonEnv = {
    PI_ORCHESTRATOR_RUNS_ROOT: runRoot,
    PI_CLI_PATH: path.join(__dirname, "fake-pi.cjs"),
    COORDINATOR_WORKSPACE: coordinator,
    FAKE_PI_EXECUTOR_STYLE: "write-summary-table",
    FAKE_PI_VISIBLE_VERIFY_DELAY_MS: "120",
  };

  try {
    const definitions = [
      {
        boundary: "plan",
        tasks: [{ id: "task-1", description: "CREATE file out-plan.txt with fixture content.", dependsOn: [], criteria: ["AC-01"], predictedWriteSet: ["out-plan.txt"] }],
        completedCount: 0,
        completedFiles: [],
        predictedWriteSet: ["out-plan.txt"],
        expectedExecutors: 1,
        expectedCompleted: ["task-1"],
      },
      {
        boundary: "executor",
        tasks: [
          { id: "task-1", description: "CREATE file out-1.txt with historical content.", dependsOn: [], criteria: ["AC-01"], predictedWriteSet: ["out-1.txt"] },
          { id: "task-2", description: "CREATE file out-2.txt with fixture content.", dependsOn: ["task-1"], criteria: ["AC-02"], predictedWriteSet: ["out-2.txt"] },
        ],
        completedCount: 1,
        completedFiles: ["out-1.txt"],
        predictedWriteSet: ["out-1.txt", "out-2.txt"],
        expectedExecutors: 1,
        expectedCompleted: ["task-1", "task-2"],
      },
      {
        boundary: "verifier-repair",
        tasks: [
          { id: "task-1", description: "CREATE file out-1.txt with historical content.", dependsOn: [], criteria: ["AC-01"], predictedWriteSet: ["out-1.txt"] },
          { id: "repair-1", description: "CREATE file repair.txt to repair only AC-01.", dependsOn: ["task-1"], criteria: ["AC-01"], predictedWriteSet: ["repair.txt"] },
        ],
        completedCount: 1,
        completedFiles: ["out-1.txt"],
        verifierFailure: ["AC-01"],
        repairCount: 1,
        maxRetries: 1,
        predictedWriteSet: ["out-1.txt", "repair.txt"],
        expectedExecutors: 1,
        expectedCompleted: ["task-1", "repair-1"],
      },
      {
        boundary: "paused",
        tasks: [
          { id: "task-1", description: "CREATE file out-1.txt with historical content.", dependsOn: [], criteria: ["AC-01"], predictedWriteSet: ["out-1.txt"] },
          { id: "task-2", description: "CREATE file must-not-replay.txt with ambiguous content.", dependsOn: ["task-1"], criteria: ["AC-02"], predictedWriteSet: ["must-not-replay.txt"] },
        ],
        completedCount: 1,
        completedFiles: ["out-1.txt"],
        status: "paused",
        pauseReason: "historical_operator_pause",
        // A settled paused prefix with a malformed legacy repair count permits
        // verification-only migration, never a writer. Active history is a
        // separate strict refusal control above.
        repairCount: -1,
        verifierCount: 2,
        predictedWriteSet: ["out-1.txt", "must-not-replay.txt"],
        expectedMode: "verification-only",
        expectedExecutors: 0,
        expectedCompleted: ["task-1"],
        expectedOutcome: "fail",
      },
    ];

    for (let index = 0; index < definitions.length; index += 1) {
      const definition = definitions[index];
      const workspace = path.join(temp, `workspace-${definition.boundary}`);
      const worktree = initWorkspace(workspace);
      const fixture = createLegacyFixture(supervision, writeSet, {
        ...definition,
        workspace,
        worktree,
        runRoot,
        tokenByte: index + 1,
      });
      const log = path.join(temp, `${definition.boundary}.jsonl`);
      const env = {
        ...commonEnv,
        FAKE_PI_LOG: log,
        ...(definition.boundary === "paused" ? { FAKE_PI_VISIBLE_VERIFY_SEQUENCE: "pass,fail" } : {}),
      };
      assert.deepEqual(await runChild("lifecycle", fixture, env), { boundary: definition.boundary, status: "terminal" });
    }

    const driftWorkspace = path.join(temp, "workspace-drift");
    const driftWorktree = initWorkspace(driftWorkspace);
    const driftFixture = createLegacyFixture(supervision, writeSet, {
      boundary: "drift",
      workspace: driftWorkspace,
      worktree: driftWorktree,
      worktreeOverride: {
        realRoot: path.join(temp, "not-the-real-worktree"),
        branch: "historical-other-branch",
        baseline: "0".repeat(40),
      },
      runRoot,
      tokenByte: 9,
      tasks: [{ id: "task-1", description: "CREATE file blocked.txt with fixture content.", dependsOn: [], criteria: ["AC-01"], predictedWriteSet: ["blocked.txt"] }],
      completedCount: 0,
      completedFiles: [],
      predictedWriteSet: ["blocked.txt"],
      expectedExecutors: 0,
      expectedCompleted: [],
    });
    assert.deepEqual(
      await runChild("drift", driftFixture, { ...commonEnv, FAKE_PI_LOG: path.join(temp, "drift.jsonl") }),
      { boundary: "drift", status: "blocked_infrastructure" },
    );

    console.log("test-visible-main-legacy-pev-migration: plan, executor, verifier-repair, paused compatibility, strict parallel consensus, and frozen identity drift scenarios passed in fresh hosts");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { run: parentMain };
if (require.main === module) { process.exitCode = 1; parentMain().then(() => { process.exitCode = 0; }).catch(console.error); }
