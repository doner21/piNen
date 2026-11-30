#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const PI_NODE_MODULES = path.join(
  os.homedir(),
  "AppData",
  "Roaming",
  "npm",
  "node_modules",
  "@earendil-works",
  "pi-coding-agent",
  "node_modules",
);

process.env.NODE_PATH = [PI_NODE_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
Module._initPaths();

const createJiti = require(path.join(PI_NODE_MODULES, "jiti", "lib", "jiti.cjs"));

function loadOrchestrateTool() {
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false });
  const mod = jiti(path.join(PROJECT_ROOT, "src", "index.ts"));
  const extension = mod.default ?? mod;
  let tool;
  extension({
    registerTool(definition) {
      if (definition.name === "orchestrate") tool = definition;
    },
    registerCommand() {},
  });
  assert.ok(tool, "orchestrate tool should be registered");
  return {
    tool,
    resolveCompleteWorkerLaunchPrompt: jiti(path.join(PROJECT_ROOT, "src", "substrate.ts")).resolveCompleteWorkerLaunchPrompt,
  };
}

// Logical causal regressions use the real budget and recorder, and the whole
// production launcher with refusal-only I/O seams. No worker/process success,
// ownership, scheduling control, or pre-seeded budget is invented here; the CLI
// below independently proves the nine real concurrent fake-worker launches.
async function checkDispatchBudget() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "role-budget-"));
  const jiti = createJiti(__filename, { interopDefault: true, moduleCache: false, fsCache: false });
  const budget = jiti(path.join(PROJECT_ROOT, "src/spawn-budget.ts"));
  const substrate = jiti(path.join(PROJECT_ROOT, "src/substrate.ts"));
  const { SubagentPhaseResultRecorder: Recorder } = substrate;
  const history = (name) => { const d = path.join(dir, name); fs.mkdirSync(d); return d; };
  const phaseFile = (d, n = 0) => path.join(d, `phase-${n}-worker.result.json`);
  try {
    const concurrent = history("concurrent");
    assert.equal(budget.initializeRunSpawnBudget(concurrent, 2), 0);
    const first = new Recorder(phaseFile(concurrent), "planner", "first", Date.now());
    assert.equal(budget.readRunSpawnCount(concurrent), 0, "publication is not a launch");
    assert.equal(budget.initializeRunSpawnBudget(concurrent, 2), 0);
    const second = new Recorder(phaseFile(concurrent, 1), "planner", "second", Date.now());
    assert.equal(budget.reserveRunSpawn(concurrent, 2), 1);
    assert.equal(budget.reserveRunSpawn(concurrent, 2), 2);
    assert.throws(() => budget.reserveRunSpawn(concurrent, 2), /ceiling exceeded/);
    assert.equal(budget.initializeRunSpawnBudget(concurrent, 2), 2, "uncertain reservations never replenish");
    assert.throws(() => budget.initializeRunSpawnBudget(concurrent, 3, true), /ceiling changed/);
    assert.equal(jiti(path.join(PROJECT_ROOT, "src/spawn-budget.ts")).readRunSpawnCount(concurrent), 2);
    assert.equal(first.processTree, undefined);
    assert.equal(second.processTree, undefined);

    for (const [name, publication] of [
      ["running", { kind: "subagent-phase-result", status: "running", eventCount: 0 }],
      ["unknown", { kind: "subagent-phase-result", status: "incomplete", eventCount: 0 }],
      ["contradictory", { kind: "subagent-phase-result", status: "incomplete", settlement: "never_dispatched", eventCount: 0, result: { exitCode: 0 } }],
      ["pid-only", { status: "complete", pid: 123 }],
    ]) {
      const d = history(name);
      fs.writeFileSync(phaseFile(d), JSON.stringify(publication));
      assert.throws(() => budget.initializeRunSpawnBudget(d, 2), /historical/);
      assert.throws(() => budget.readRunSpawnCount(d), /historical/);
      assert.ok(!fs.existsSync(path.join(d, "spawn-budget.json")), "refusal must not freeze invented history");
      assert.ok(!fs.existsSync(path.join(d, "spawn-budget.json.lock")));
    }
    const consumed = history("consumed");
    const tree = { rootPid: 123, rootBorn: "2026-10-19T00:00:00.000Z" };
    fs.writeFileSync(phaseFile(consumed), JSON.stringify({ pid: 123, processTrees: [tree, tree, { ...tree, rootBorn: "2026-10-19T00:00:01.000Z" }] }));
    assert.equal(budget.initializeRunSpawnBudget(consumed, 3), 2, "deduplicate physical generations, not numeric PIDs");
    assert.equal(budget.reserveRunSpawn(consumed, 3), 3);
    assert.throws(() => budget.reserveRunSpawn(consumed, 3), /ceiling exceeded/);
    assert.equal(budget.initializeRunSpawnBudget(consumed, 3), 3);

    // Select the complete private production function, not a copied handler.
    const ts = require("typescript"), vm = require("node:vm");
    const source = fs.readFileSync(path.join(PROJECT_ROOT, "src/index.ts"), "utf8");
    const ast = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const launchSource = ["runSubagent", "runSubagentAttempt"].map((name) => ast.statements.find((node) => node.name?.text === name).getText(ast)).join("\n");
    for (const fault of ["preparation", "reservation", "uncertain-create"]) {
      const d = history(fault), file = phaseFile(d), refusal = new Error(fault);
      let createRequests = 0;
      const context = vm.createContext({
        Date, path, os, process, console, Buffer, ...substrate,
        ...jiti(path.join(PROJECT_ROOT, "src/executor-recovery/budget-estimator.ts")),
        ...jiti(path.join(PROJECT_ROOT, "src/action-evidence.ts")),
        ...jiti(path.join(PROJECT_ROOT, "src/command-times.ts")),
        ...jiti(path.join(PROJECT_ROOT, "src/child-launch.ts")),
        ...jiti(path.join(PROJECT_ROOT, "src/process-generation.ts")),
        ...require(path.join(PROJECT_ROOT, "src/streaming-redactor.cjs")),
        SubagentPhaseResultRecorder: Recorder,
        appendSubagentPhaseLog() {}, rejectLocalModelIfNeeded() {}, formatRoutedModel: () => "offline",
        buildSubagentSystemPrompt: () => "offline binding",
        resolveCompleteWorkerLaunchPrompt: async () => {
          if (fault === "preparation") throw refusal;
          return { provider: "offline", model: "worker", modelArgument: "worker", systemPrompt: "binding", toolSchemas: [], contextWindow: 10000, maxOutputTokens: 1000 };
        },
        mkTempDir: async () => d, writeFile: async () => {}, rm: async () => {}, safeFileName: (v) => v,
        materializeFrozenTestAuthorizationPolicy: () => ({}),
        resolvePiCommand: () => ({ command: "refusal-only", argsPrefix: [] }),
        WORKER_MONITOR_BOOTSTRAP_EXTENSION: "bootstrap", WORKER_NO_OUTPUT_MONITOR_EXTENSION: "monitor",
        buildWindowsEpermSpawnAttempts: (command, args, options) => [{ command, args, options }],
        emptyToolCallSummary: () => ({ total: 0, mutating: 0, byTool: {} }),
        spawnOwnedWorker: async (_command, _args, _options, _recorder, beforeCreate) => {
          beforeCreate(); createRequests++; throw refusal;
        },
        isWindowsSpawnEperm: () => false,
        buildWindowsEpermEvidence: () => ({}), writeWindowsEpermEvidence: async () => undefined,
        formatSpawnFailure: (error) => error.message,
      });
      vm.runInContext(ts.transpileModule(launchSource + "\nglobalThis.launch = runSubagent;", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context);
      if (fault !== "preparation") budget.initializeRunSpawnBudget(d, 1);
      await assert.rejects(context.launch("planner", "Refusal-only launch", {
        agents: new Map([["planner", { name: "planner" }]]), cwd: d, phaseResultFile: file,
        reserveSpawn: () => { if (fault === "reservation") throw refusal; budget.reserveRunSpawn(d, 1); },
      }), new RegExp(fault));
      const publication = JSON.parse(fs.readFileSync(file));
      assert.equal(publication.status, "incomplete");
      assert.equal(publication.result, undefined);
      assert.equal(createRequests, fault === "uncertain-create" ? 1 : 0);
      if (fault === "uncertain-create") {
        assert.equal(publication.settlement, undefined, "rejected creation await is not authoritative no-create evidence");
        assert.equal(budget.readRunSpawnCount(d), 1);
        assert.throws(() => budget.reserveRunSpawn(d, 1), /ceiling exceeded/);
        const old = history("uncertain-history");
        fs.copyFileSync(file, phaseFile(old));
        assert.throws(() => budget.initializeRunSpawnBudget(old, 1), /historical/);
      } else {
        assert.equal(publication.settlement, "never_dispatched", "only pre-create refusal authorizes no-dispatch");
        assert.equal(budget.readRunSpawnCount(d), 0);
        assert.equal(budget.initializeRunSpawnBudget(d, 1), 0);
      }
    }
    console.log("PASS production dispatch budget: concurrent publication, unknown-history refusal, durable consumed/cap accounting, authoritative no-create only (logical I/O refusal seams)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function runWithFakePi() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-orchestrate-role-concurrency-"));
  const logPath = path.join(tempDir, "fake-pi-log.jsonl");
  const agentDir = path.join(tempDir, "agent");
  const modelsPath = path.join(agentDir, "models.json");
  // Own the analysis-only workspace as well as settings. This keeps this
  // concurrency regression independent of the prepared repository's size and
  // Git availability: four full repository effect inventories must not turn a
  // nine-call launch test into an unrelated verifier capacity/sharding test.
  // Real preflight, all launchers and all effect/intake/route gates still run.
  const workDir = path.join(tempDir, "workspace");
  const fixtureEnvironment = {
    PI_CODING_AGENT_DIR: agentDir,
    PI_OFFLINE: "1",
    PI_CLI_PATH: path.join(__dirname, "fake-pi.cjs"),
    FAKE_PI_LOG: logPath,
    FAKE_PI_PLAN_STYLE: "analysis-4",
  };
  const previousEnvironment = Object.fromEntries(Object.keys(fixtureEnvironment).map((key) => [key, process.env[key]]));
  try {
    fs.mkdirSync(agentDir);
    fs.mkdirSync(workDir);
    fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({
      defaultProjectTrust: "never",
      retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
      compaction: { enabled: false }, cacheWarming: "off",
    }), { flag: "wx" });
    Object.assign(process.env, fixtureEnvironment);
    const { tool, resolveCompleteWorkerLaunchPrompt } = loadOrchestrateTool();
    const resolveRoute = (route) => resolveCompleteWorkerLaunchPrompt({
      cwd: PROJECT_ROOT,
      profile: { name: "preflight", description: "Offline role fixture capacity check", tools: [], ...route },
      appendedSystemPrompt: "",
    });
    const fixtureRoute = { provider: "deepseek", model: "deepseek-v4-flash" };
    const unknownRoute = { provider: "deepseek", model: "role-concurrency-unknown-model" };
    const unsupportedRoute = { provider: "role-concurrency-unsupported-provider", model: "deepseek-v4-flash" };
    const capacityRefusal = /BINDING_PROMPT_CAPACITY_UNRESOLVED/;
    await assert.rejects(resolveRoute({}), capacityRefusal, "missing routes must still refuse");
    await assert.rejects(resolveRoute(unknownRoute), capacityRefusal, "unknown models must still refuse");
    await assert.rejects(resolveRoute(unsupportedRoute), capacityRefusal, "unsupported providers must still refuse");

    // OFFLINE MODEL-CATALOG FIXTURE, not real DeepSeek metadata or a runtime
    // fallback. Pi's supported models.json loader supplies this one fake-worker
    // route with explicit deterministic test inputs; no auth or network is used.
    // The private directory never changes ambient settings or the frozen catalog.
    const fixtureModel = {
      id: fixtureRoute.model, name: "OFFLINE role-concurrency fake-worker fixture",
      api: "openai-completions", baseUrl: "https://role-concurrency-fixture.invalid/v1",
      reasoning: false, input: ["text"],
      contextWindow: 128000, maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    fs.writeFileSync(modelsPath, JSON.stringify({ providers: {
      [fixtureRoute.provider]: { models: [fixtureModel] },
    } }), { flag: "wx" });
    const resolved = await resolveRoute(fixtureRoute);
    assert.equal(resolved.provider, fixtureRoute.provider);
    assert.equal(resolved.model, fixtureRoute.model);
    assert.equal(resolved.modelArgument, fixtureRoute.model);
    assert.equal(resolved.contextWindow, fixtureModel.contextWindow);
    assert.equal(resolved.maxOutputTokens, fixtureModel.maxTokens);
    assert.equal(resolved.baseUrl, fixtureModel.baseUrl);
    await assert.rejects(resolveRoute(unknownRoute), capacityRefusal, "the registry must not invent unknown model limits");
    await assert.rejects(resolveRoute(unsupportedRoute), capacityRefusal, "the registry must not enable other providers");
    const result = await tool.execute(
      "test-role-concurrency",
      {
        task: "Tiny role-concurrency demo: use two planners, four executors, and three verifiers on independent analysis-only items. Test should run on DeepSeek V4 Flash.",
        cwd: workDir,
        supervision: "off",
        maxRetries: 0,
        maxSubagents: 20,
        plannerProvider: "deepseek",
        plannerModel: "deepseek-v4-flash",
        executorProvider: "deepseek",
        executorModel: "deepseek-v4-flash",
        verifierProvider: "deepseek",
        verifierModel: "deepseek-v4-flash",
      },
      undefined,
      () => {},
      { cwd: workDir },
    );
    assert.equal(result.details.params.cwd, workDir);
    assert.equal(result.details.params.maxSubagents, 20, "configured cap is unchanged");
    const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").trim() : "";
    const calls = logText ? logText.split("\n").map((line) => JSON.parse(line)) : [];
    if (!result.content?.[0]?.text?.includes("# Orchestration Result: PASS")) {
      // Keep causal failure observations in the enclosing owned CLI log before
      // the existing fixture cleanup; they are not dispatch/ownership proof.
      console.error("ROLE_DISPATCH_FAILURE", JSON.stringify({
        roles: calls.map((call) => call.agentName),
        progress: result.details?.deterministicState?.progressLog,
        aborted: result.content?.[0]?.text?.match(/## Orchestration aborted[\s\S]*?(?=##|$)/)?.[0],
      }));
      for (const run of fs.readdirSync(process.env.PI_ORCHESTRATOR_RUNS_ROOT)) {
        const runDir = path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT, run);
        if (!fs.statSync(runDir).isDirectory()) continue;
        for (const name of fs.readdirSync(runDir).filter((name) => /^phase-.*\.(?:result\.json|log)$/.test(name))) {
          console.error("ROLE_PHASE_FAILURE", name, fs.readFileSync(path.join(runDir, name), "utf8"));
        }
      }
    }
    const runDirs = fs.readdirSync(process.env.PI_ORCHESTRATOR_RUNS_ROOT)
      .map((name) => path.join(process.env.PI_ORCHESTRATOR_RUNS_ROOT, name))
      .filter((dir) => fs.existsSync(path.join(dir, "spawn-budget.json")));
    assert.equal(runDirs.length, 1, "the CLI owns one fresh run, never a seeded budget");
    const jiti = createJiti(__filename, { interopDefault: true, fsCache: false });
    const audit = {
      manifest: JSON.parse(fs.readFileSync(path.join(runDirs[0], "state.json"))),
      budget: JSON.parse(fs.readFileSync(path.join(runDirs[0], "spawn-budget.json"))),
      generations: jiti(path.join(PROJECT_ROOT, "src/process-generation.ts")).readRunProcessTrees(runDirs[0]),
    };
    fs.unlinkSync(modelsPath);
    await assert.rejects(resolveRoute(unknownRoute), capacityRefusal, "unknown route refusal survives fixture removal");
    return { result, calls, audit };
  } finally {
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

checkDispatchBudget().then(runWithFakePi)
  .then(({ result, calls, audit }) => {
    const markdown = result.content?.[0]?.text || "";
    const details = result.details;
    assert.match(markdown, /# Orchestration Result: PASS/);
    assert.equal(details.params.plannerCount, 2);
    assert.equal(details.params.concurrency, 4);
    assert.equal(details.params.verifierCount, 3);
    assert.equal(audit.budget.cap, 20);
    assert.equal(audit.generations.status, "clean", JSON.stringify(audit.generations.reasons));
    assert.equal(audit.manifest.phases.filter((phase) => phase.status === "done").length, 9, "only actual child launches are physical done phases");
    const selected = audit.manifest.phases.find((phase) => phase.name === "attempt-1-planner");
    assert.equal(selected.status, "reused", "planner selection is not an extra launch");
    assert.equal(selected.reusedFrom.name, "attempt-1-planner-0");
    assert.equal(audit.manifest.phases.find((phase) => phase.name === "attempt-1-verifier").status, "not-dispatched", "host aggregation is authoritative no-create, not missing launch evidence");

    assert.equal(calls.filter((call) => call.agentName === "planner").length, 2, "two planners should spawn");
    assert.equal(calls.filter((call) => call.agentName === "coder").length, 4, "four independent executor tasks should spawn");
    assert.equal(calls.filter((call) => call.agentName === "reviewer").length, 3, "three verifiers should spawn");

    assert.ok(calls.filter((call) => ["planner", "coder", "reviewer"].includes(call.agentName)).every((call) => call.provider === "deepseek"));
    assert.ok(calls.filter((call) => ["planner", "coder", "reviewer"].includes(call.agentName)).every((call) => call.model === "deepseek-v4-flash"));

    const workCalls = calls.filter((call) => call.agentName !== "preflight");
    assert.equal(workCalls.length, 9, "all nine actual fake-worker work calls must execute");
    assert.ok(calls.some((call) => call.agentName === "preflight"), "production preflight must execute");
    assert.equal(details.deterministicState.routingCheck.status, "pass");
    assert.match(markdown, /## Intake contract/);
    const intake = details.deterministicState.intake;
    for (const call of workCalls) {
      assert.ok(call.promptHasIntake && call.intakeSnapshot, `${call.agentName}: actual work receives serialized intake`);
      assert.equal(call.intakeSnapshot.originalTask, intake.originalTask);
      const fields = call.agentName === "coder"
        ? ["constraints", "invariants", "successCriteria", "failureCriteria", "executorOutputContract"]
        : ["constraints", "successCriteria"];
      for (const field of fields) {
        const expected = field === "executorOutputContract" ? intake[field] ?? null : intake[field];
        assert.deepEqual(call.intakeSnapshot[field], expected, `${call.agentName}: intake ${field} survives routing`);
      }
    }

    const progress = details.deterministicState.progressLog.join("\n");
    assert.match(progress, /spawning 2 planner subagent\(s\) in parallel/);
    assert.match(progress, /executor concurrency 4/);
    assert.match(progress, /3 verifier subagent\(s\) in parallel/);
    assert.equal(details.deterministicState.verifierResult.status, "pass");
    assert.equal(details.deterministicState.verifierResults.length, 3);
    assert.ok(details.deterministicState.verifierResults.every((result) => result.status === "pass"));
    console.log("PASS role concurrency: 2 planners, 4 executors, 3 verifiers on DeepSeek V4 Flash fixture; 9 actual fake-worker work calls; isolated offline registry and route refusals");
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
