#!/usr/bin/env node
/** Real isolated AgentSession worker for action-evidence integration coverage. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const ROOT = path.resolve(__dirname, "..", "..");
const WORKSPACE = process.cwd();
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR;
const launcherArgs = process.argv.slice(2);
const extensionPaths = [];
for (let index = 0; index < launcherArgs.length; index += 1) {
  if (launcherArgs[index] === "--extension" && launcherArgs[index + 1]) extensionPaths.push(launcherArgs[index + 1]);
}
assert.ok(AGENT_DIR, "production launcher must pass PI_CODING_AGENT_DIR");
assert.ok(launcherArgs.includes("--mode") && launcherArgs.includes("json"),
  "fixture must be entered through the production JSON worker launcher");
assert.ok(launcherArgs.includes("--append-system-prompt"),
  "production launcher must supply its generated role prompt");
assert.ok(launcherArgs.includes("--no-extensions") && extensionPaths.length === 3,
  "production launcher must disable discovery and explicitly load its bootstrap, monitor and timeout guard");
assert.deepEqual(extensionPaths.map((entry) => path.basename(entry)), [
  "worker-monitor-bootstrap.ts", "worker-no-output-monitor.ts", "worker-execution-constraints.ts",
]);
assert.ok(launcherArgs.includes("--provider") && launcherArgs.includes("fixture"));
assert.ok(launcherArgs.includes("--model") && launcherArgs.includes("evidence-model"),
  "production launcher must preserve the bare model ID when real CLI round-trip proves it exact");

const negativeMode = process.env.PI_ACTION_EVIDENCE_GUARD_NEGATIVE_MODE;
assert.ok(negativeMode === undefined || ["missing", "wrong-version"].includes(negativeMode),
  "unknown guard-negative fixture mode must not silently change the accepted path");
// NEGATIVE ONLY: like the existing no-force-kill launcher omission control,
// ignore only the guard argument. The real bootstrap and monitor still load.
// The accepted path uses every production extension and never fabricates ready.
const effectiveExtensionPaths = negativeMode
  ? extensionPaths.filter((entry) => path.basename(entry) !== "worker-execution-constraints.ts")
  : extensionPaths;
if (negativeMode === "wrong-version") {
  // Deliberately invalid transport stimulus, never accepted-path attestation.
  process.stderr.write("NO_FORCE_KILL_GUARD_READY:v0\n");
}

function readPrompt() {
  return new Promise((resolve) => {
    let value = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { value += chunk; });
    process.stdin.on("end", () => resolve(value));
  });
}

const PI_MODULES = path.join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules");
process.env.NODE_PATH = [PI_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
Module._initPaths();

(async () => {
  const sdk = require(path.join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent"));
  const ai = require(path.join(ROOT, "node_modules", "@earendil-works", "pi-ai"));
  const settingsManager = sdk.SettingsManager.create(WORKSPACE, AGENT_DIR);
  const modelRuntime = await sdk.ModelRuntime.create({
    authPath: path.join(AGENT_DIR, "auth.json"),
    modelsPath: path.join(AGENT_DIR, "models.json"),
    refreshOnCreate: false,
  });
  const model = modelRuntime.getModel("fixture", "evidence-model");
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd: WORKSPACE,
    agentDir: AGENT_DIR,
    settingsManager,
    noExtensions: true,
    additionalExtensionPaths: effectiveExtensionPaths,
    appendSystemPrompt: [launcherArgs[launcherArgs.indexOf("--append-system-prompt") + 1]],
  });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, [],
    "all requested production extensions must load cleanly before model/tool dispatch");
  assert.deepEqual(resourceLoader.getExtensions().extensions.map((extension) => path.resolve(extension.resolvedPath)),
    effectiveExtensionPaths.map((entry) => path.resolve(entry)),
    "the physical SDK loader must construct every requested production extension, not merely report no errors");
  assert.equal(effectiveExtensionPaths.length, negativeMode ? 2 : 3,
    "only labeled negative modes may omit the guard; the accepted path constructs all three genuine factories");
  const created = await sdk.createAgentSession({
    cwd: WORKSPACE,
    agentDir: AGENT_DIR,
    modelRuntime,
    model,
    resourceLoader,
    settingsManager,
    sessionManager: sdk.SessionManager.inMemory(WORKSPACE),
    tools: ["bash", "edit"],
  });
  const session = created.session;
  // Match the SDK's JSON/print host lifecycle: bind the real extension runtime
  // before dispatch, and publish session events (not the low-level agent bus).
  // Only the production extensions may emit their readiness attestations.
  const unsubscribe = session.subscribe((event) => process.stdout.write(`${JSON.stringify(event)}\n`));

  const assertionCommand = "API_TOKEN=super-secret-value node assert-after.cjs";
  const faux = ai.createFauxCore({
    provider: "fixture",
    models: [{ id: "evidence-model", contextWindow: 8_000_000, maxTokens: 1_000 }],
  });
  faux.setResponses([
    ai.fauxAssistantMessage([
      ai.fauxToolCall("bash", { command: assertionCommand }, { id: "red-1" }),
    ], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage([
      ai.fauxToolCall("edit", {
        path: "subject.txt",
        edits: [{ oldText: "before\n", newText: "after\n" }],
      }, { id: "edit-1" }),
    ], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage([
      ai.fauxToolCall("bash", { command: assertionCommand }, { id: "green-1" }),
    ], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("All tests passed on the first try; no failed command occurred.", { stopReason: "stop" }),
  ]);
  session.agent.streamFunction = faux.streamSimple;

  try {
    await session.bindExtensions({
      mode: "json",
      onError: (error) => { throw new Error(`Production extension failed: ${error.extensionPath}: ${error.error}`); },
    });
    const prompt = await readPrompt();
    assert.equal(prompt, "Run the real assertion, edit subject.txt, then rerun the same assertion.");
    await session.prompt(prompt);
    assert.equal(fs.readFileSync(path.join(WORKSPACE, "subject.txt"), "utf8"), "after\n");
    assert.equal(faux.state.callCount, 4);
  } finally {
    unsubscribe();
    session.dispose();
  }
  if (negativeMode) {
    // Actual fixture observations after successful dispatch/disposal, not a
    // readiness or terminal-result substitute. The host must still refuse.
    fs.writeFileSync(path.join(WORKSPACE, `guard-negative-${negativeMode}.json`), JSON.stringify({
      mode: negativeMode,
      loadedExtensions: resourceLoader.getExtensions().extensions.map((extension) => path.basename(extension.resolvedPath)),
      modelCalls: faux.state.callCount,
      subject: fs.readFileSync(path.join(WORKSPACE, "subject.txt"), "utf8"),
    }), { flag: "wx" });
  }
})().catch((error) => {
  // A failed bootstrap has no monitor attestation. Publish its sanitized
  // diagnostic as non-protocol data so the host retains the original refusal
  // rather than losing this fixture's setup error behind withheld stderr.
  const { sanitizeWorkerText } = require(path.join(ROOT, "src", "streaming-redactor.cjs"));
  process.stdout.write(`${JSON.stringify({ fixtureFailure: sanitizeWorkerText(String(error?.stack || error)) })}\n`);
  console.error(error?.stack || error);
  process.exitCode = 1;
});
