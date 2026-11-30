#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { scopedLoader, deny } = require('./fixtures/round10-ordinary-safety.cjs');
const boundaries = require('./fixtures/round10-mission-boundaries.cjs');
const { mission } = boundaries;
const PROJECT_ROOT = path.resolve(__dirname, '..');

async function run() {
  // Import/registration must not inspect a process, even when inspection fails.
  const { createIntegrationBoundary } = require('./fixtures/round10-integration-boundary.cjs');
  const extensionEnv = { ...process.env };
  const extensionBoundary = createIntegrationBoundary({ env: extensionEnv });
  extensionBoundary.load(path.join(PROJECT_ROOT, 'src/mission/process.ts')).SystemProcessInspector.prototype.inspect = deny('extension-load process inspection');
  const extension = extensionBoundary.load(path.join(PROJECT_ROOT, 'src/index.ts')).default;
  const toolsForLoad = new Map();
  extension({ registerTool(tool) { toolsForLoad.set(tool.name, tool); }, registerCommand() {} });
  for (const name of ['orchestrate', 'orchestrate_next', 'orchestrate_mission']) assert.ok(toolsForLoad.has(name));
  const guarded = new Set();
  extension({ registerTool(tool) {
    if (tool.name === 'orchestrate_mission') throw Error('synthetic optional registration failure');
    guarded.add(tool.name);
  }, registerCommand() {} });
  assert.ok(guarded.has('orchestrate')); assert.ok(guarded.has('orchestrate_next'));
  extensionEnv.PI_ORCHESTRATOR_TEST_FAIL_MISSION_MODULE = '1';
  await assert.rejects(() => toolsForLoad.get('orchestrate_mission').execute('synthetic', { action: 'inspect', runId: 'unused' }), /synthetic durable mission module load failure/);
  delete extensionEnv.PI_ORCHESTRATOR_TEST_FAIL_MISSION_MODULE;
  for (const name of ['orchestrate', 'orchestrate_next', 'orchestrate_mission']) assert.ok(toolsForLoad.has(name), 'lazy shell remains available after failed import');
  extensionBoundary.model.assertSettled();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "durable-mission-tool-"));
  try {
    const cwd = path.join(root, "workspace");
    const runsRoot = path.join(root, "runtime");
    const sessionRoot = path.join(root, "sessions");
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, "validate.cjs"), [
      "const fs = require('node:fs');",
      "let actual = ''; try { actual = fs.readFileSync('product.txt', 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }",
      "require('node:assert/strict').equal(actual, 'fixed\\n', 'not fixed');",
      "console.log('PASS');",
    ].join("\n"));
    const factory = new mission.ScriptedMissionWorkerFactory({
      sessionRoot,
      turns: [
        { mutations: [{ path: "product.txt", content: "fixed\n" }], throwMessage: "simulated controller transport loss" },
        { events: [{ type: "settled", cursor: "resumed-cursor", tokens: 25 }] },
      ],
    });
    // The public tool and mission handlers are unchanged. Inject only the
    // logical process inspector at their existing argument boundary.
    const inspector = { inspect(pid) {
      return pid === process.pid ? new mission.SystemProcessInspector().inspect(pid) : factory.inspect(pid);
    } };
    const missionTool = scopedLoader({ globals: boundaries.clock.globals(), dependencies: ['@earendil-works/pi-ai', 'typebox'], mocks: {
      '@earendil-works/pi-coding-agent': { defineTool: value => value, getPackageDir: deny('package discovery') },
      './runner': { ...mission, runDurableMission: options => mission.runDurableMission({ ...options, processInspector: inspector }) },
      './inspection': { ...mission, inspectDurableMission: options => mission.inspectDurableMission({ ...options, processInspector: inspector }) },
    }, process: { pid: process.pid } }).load(path.join(PROJECT_ROOT, 'src/mission/tool.ts'));
    const tools = new Map();
    const fakePi = {
      registerTool(definition) { tools.set(definition.name, definition); },
      getThinkingLevel() { return "high"; },
    };
    missionTool.registerDurableMissionTool(fakePi, {
      runsRoot: () => runsRoot,
      createWorkerFactory: () => factory,
    });
    const tool = tools.get("orchestrate_mission");
    assert.ok(tool, "opt-in durable mission tool must register");
    const ctx = { cwd, model: { provider: "openai-codex", id: "gpt-5.5" } };
    const updates = [];
    const first = await tool.execute("tool-1", {
      action: "run",
      runId: "tool-crash-resume",
      objective: "Create product.txt containing exactly fixed followed by one newline.",
      maxTurns: 3,
      maxRestarts: 2,
      validator: "node-workspace-validator",
      validatorTimeoutMs: 2_000,
      validatorMaxOutputBytes: 8_192,
    }, undefined, (update) => updates.push(update), ctx);
    assert.equal(first.details.status, "pending");
    assert.equal(first.details.state, "PAUSED");
    assert.equal(first.details.projectedNextAction, "resume-worker");
    assert.ok(updates.some((update) => update.details.event === "worker.started"));
    assert.equal(fs.readFileSync(path.join(cwd, "product.txt"), "utf8"), "fixed\n");

    const inspected = await tool.execute("tool-2", { action: "inspect", runId: "tool-crash-resume" }, undefined, undefined, ctx);
    assert.equal(inspected.details.state, "PAUSED");
    assert.equal(inspected.details.safeAction.code, "resume-mission");
    assert.match(inspected.content[0].text, /Safe action: resume-mission/);

    await assert.rejects(
      () => tool.execute("tool-bad-resume", { action: "resume", runId: "tool-crash-resume", objective: "drift" }, undefined, undefined, ctx),
      /restores pinned inputs/,
    );
    const resumed = await tool.execute("tool-3", { action: "resume", runId: "tool-crash-resume" }, undefined, undefined, ctx);
    assert.equal(resumed.details.status, "pass");
    assert.equal(resumed.details.state, "SUCCEEDED");
    assert.equal(resumed.details.validator.status, "pass");
    assert.equal(resumed.details.safeAction.code, "none");
    assert.equal(factory.prompts.length, 2);
    assert.equal(new Set(factory.sessions.map((identity) => identity.sessionId)).size, 1, "public resume must reopen the exact primary session");

    const terminalInspection = await tool.execute("tool-4", { action: "inspect", runId: "tool-crash-resume" }, undefined, undefined, ctx);
    assert.equal(terminalInspection.details.state, "SUCCEEDED");
    assert.equal(terminalInspection.details.status, "succeeded");
    assert.equal(terminalInspection.details.safeAction.code, "none");
    assert.equal(fs.existsSync(path.join(cwd, "events.jsonl")), false, "public tool runtime must remain outside product workspace");

    const sessionsBeforeAbort = factory.sessions.length;
    const controller = new AbortController();
    controller.abort();
    const cancelled = await tool.execute("tool-abort", {
      action: "run", runId: "tool-pre-aborted", objective: "Create no additional changes.", validator: "node-workspace-validator",
    }, controller.signal, undefined, ctx);
    assert.equal(cancelled.details.status, "cancelled");
    assert.equal(cancelled.details.state, "CANCELLED");
    assert.equal(factory.sessions.length, sessionsBeforeAbort, "pre-aborted public invocation must not open a worker");

    boundaries.assertSettled();
    console.log("PASS durable-mission tool (logical): opt-in registration, pinned inspection/resume, exact session recovery, abort, progress, and terminal validation");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
module.exports = { run };
if (require.main === module) run().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
