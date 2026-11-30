import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { validateConfig, childEnvironment, safeHostFailure, continuationCommand, assertHostRoute, validateSharedSelection, admitSharedSelection, validateSharedRuntime, startupOutput, startupFailure } from './launch.mjs';
import { createPrivateContextMirror, createPublicationSanitizer } from './host-context.cjs';
import { createHostDispatch } from './host-dispatch.mjs';

export async function runStockHost(configPath, { admit = admitSharedSelection, loadSdk = entry => import(pathToFileURL(entry).href), validate = validateConfig } = {}) {
let outputDir, cfg, events, session, privateContext, publication;
// A malformed config has a publication fallback only in owned external Temp.
// Valid stock configurations retain their existing canonical runDir contract.
try { outputDir = startupOutput(configPath); } catch {}
let stage = 'config-validation';
const stdout = process.stdout.write, stderr = process.stderr.write;
const put = (name, value) => fs.writeFileSync(path.join(outputDir, name), JSON.stringify(publication ? publication.value(value) : value, null, 2));
let terminal = { stopCategory: 'unknown', reportPresent: false, finalState: 'incomplete' };
let report = '';
try {
if (process.argv[3] === '--adopt') throw new Error('ADOPT_REFUSED: dead-host takeover deferred to round10');
({ cfg } = validate(configPath));
const continuing = process.argv[3] === '--continue';
const command = continuing ? continuationCommand(process.argv[4]) : fs.readFileSync(cfg.commandFile, 'utf8');
outputDir = continuing ? fs.realpathSync(process.argv[5]) : cfg.runDir;
if (continuing && (path.dirname(outputDir) !== cfg.runDir || !/^continuation-[a-f0-9-]+$/.test(path.basename(outputDir)) || fs.lstatSync(process.argv[5]).isSymbolicLink())) throw new Error('OWNED_CONTINUATION_OUTPUT_REQUIRED');
// Set isolated roots before importing SDK/extension modules which capture them.
Object.assign(process.env, childEnvironment(cfg));
delete process.env.PI_SESSION_FILE;
delete process.env.PI_SESSION_ID;
delete process.env.PI_CLI;
delete process.env.NODE_OPTIONS;
delete process.env.NODE_PATH;
const { sanitizeWorkerValue, sanitizeWorkerText, safeTerminalFacts } = createRequire(cfg.extension)('./streaming-redactor.cjs');
publication = createPublicationSanitizer(sanitizeWorkerValue, cfg.extension);
const dispatch = createHostDispatch(command, { continuing, runId: continuing ? process.argv[4] : undefined });
// Installed BEFORE SDK/provider import and before any shared output write.
// Raw SDK console chunks are not lifecycle records and can split malformed
// credential payloads at any byte. Keep structured observations below instead.
process.stdout.write = (_chunk, encoding, callback) => { stdout.call(process.stdout, '[headless stdout withheld]\\n'); (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
process.stderr.write = (_chunk, encoding, callback) => { stderr.call(process.stderr, '[headless stderr withheld]\\n'); (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
stage = 'shared-admission';
await admit(cfg);
validateSharedRuntime(cfg);
stage = 'sdk-import';
const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await loadSdk(cfg.sdkEntry);
validateSharedSelection(cfg);
const agentDir = process.env.PI_CODING_AGENT_DIR;
stage = 'events-open';
events = fs.openSync(path.join(outputDir, 'events.jsonl'), 'wx');
// Lifecycle observations only. Never retain opaque provider/reasoning payloads.
const record = value => fs.writeSync(events, JSON.stringify(publication.value(value)) + '\n');
  stage = 'shared-admission';
  await admit(cfg);
  // A matching hint selects scheduling only. The actual prepared factory and
  // fresh post-join preparedSession still independently establish authority.
  const preparedOverlap = !continuing && typeof cfg.healthOnlyBinding === 'string'
    && cfg.healthOnlyBinding.length > 0 && cfg.healthOnlyBinding === process.env.PI_OWNER917_HEALTH_BINDING;
  // Each operation owns synchronous throws and every async settlement. Neither
  // concurrent operation mutates the outer publication stage. Setup failures in
  // B retain the old model-runtime attribution; reload/admission/errors retain
  // resource-reload. The returned result promises cannot reject.
  const initializeRuntime = async () => {
    try {
      const modelRuntime = await ModelRuntime.create({
        allowModelNetwork: false, authPath: path.join(agentDir, 'auth.json'),
        modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'models-store.json'),
      });
      validateSharedSelection(cfg);
      const model = modelRuntime.getModel(cfg.provider, cfg.model);
      if (!model || model.provider !== cfg.provider || model.id !== cfg.model) throw new Error('EXACT_ASTRA_MODEL_UNAVAILABLE');
      return { value: { modelRuntime, model } };
    } catch (error) { return { error, stage: 'model-runtime' }; }
  };
  const initializeResources = async () => {
    let stage = 'model-runtime';
    try {
      if (preparedOverlap) validateSharedSelection(cfg);
      const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } }, cacheWarming: 'off' });
      const resourceLoader = new DefaultResourceLoader({
        cwd: cfg.cwd, agentDir, settingsManager,
        noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
        additionalExtensionPaths: [cfg.extension, path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/portable-discovery.ts')], systemPrompt: fs.readFileSync(cfg.systemFile, 'utf8'),
        extensionsOverride: dispatch.extensionsOverride, extensionFactories: [dispatch.extension],
      });
      stage = 'resource-reload';
      await resourceLoader.reload();
      await admitSharedSelection(cfg);
      if (resourceLoader.getExtensions().errors.length) throw new Error('EXTENSION_LOAD_FAILED');
      return { value: { settingsManager, resourceLoader } };
    } catch (error) { return { error, stage }; }
  };
  const unwrap = result => {
    if (result.stage) { stage = result.stage; throw result.error; }
    return result.value;
  };
  let runtimeResult, resourceResult;
  if (preparedOverlap) {
    const runtimeWork = initializeRuntime(); // A starts first, including sync work.
    const resourceWork = initializeResources();
    // Both are non-rejecting, locally owned result promises. Drain BOTH before
    // selecting any failure, in deterministic old logical A-before-B order.
    [runtimeResult, resourceResult] = await Promise.all([runtimeWork, resourceWork]);
  } else {
    runtimeResult = await initializeRuntime();
    unwrap(runtimeResult); // ordinary/continuation retain the original serial order
    resourceResult = await initializeResources();
  }
  const { modelRuntime, model } = unwrap(runtimeResult);
  const { settingsManager, resourceLoader } = unwrap(resourceResult);
  let healthBinding, originalBound;
  stage = 'resource-reload';
  if (preparedOverlap) {
    stage = 'shared-admission';
    await admitSharedSelection(cfg);
    stage = 'resource-reload';
    healthBinding = createRequire(cfg.extension)(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/health-only-binding.cjs'));
    const prepared = healthBinding.preparedSession(cfg.frozenRoot);
    if (!prepared) throw new Error('HEALTH_ONLY_PREPARATION_BINDING_REFUSED');
    originalBound = prepared.initial.bound;
  }
  // SDK replay is authoritative and private. Its diagnostic-only mirror is
  // deliberately not a session file and cannot reconstruct model context.
  privateContext = createPrivateContextMirror(SessionManager, cfg.cwd,
    path.join(outputDir, 'host-diagnostic-only.jsonl'), publication);
  const { sessionManager } = privateContext;
  stage = 'session-create';
  if (preparedOverlap) healthBinding.checkBound(originalBound);
  const made = await createAgentSession({
    cwd: cfg.cwd, agentDir, modelRuntime, model, thinkingLevel: cfg.thinkingLevel ?? 'high', resourceLoader, settingsManager,
    tools: ['orchestrate', 'read', 'grep', 'find', 'ls'],
    sessionManager,
  });
  session = made.session;
  if (preparedOverlap) healthBinding.checkBound(originalBound);
  validateSharedSelection(cfg);
  const assertRoute = () => assertHostRoute(session, cfg);
  assertRoute();
  if (!session.getActiveToolNames().includes('orchestrate')) throw new Error('ORCHESTRATE_NOT_LOADED');
  session.subscribe(event => {
    if (event.type === 'message_end') publication.learn(event.message);
    if (event.type === 'agent_start' || event.type === 'message_start' && event.message?.role === 'assistant') {
      terminal = { stopCategory: 'unknown', reportPresent: false, finalState: 'incomplete' }; report = '';
    }
    if (event.type === 'message_end' && event.message?.role === 'assistant') {
      terminal = safeTerminalFacts(event.message);
      const content = event.message.content;
      report = publication.value(sanitizeWorkerText(typeof content === 'string' ? content : Array.isArray(content)
        ? content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('') : ''));
    }
    record({ type: event.type, ...(event.toolName ? { toolName: event.toolName } : {}) });
    put('activity.json', { pid: process.pid, at: new Date().toISOString(), eventType: event.type, toolName: event.toolName });
    if (event.type === 'message_end' && event.message?.role === 'custom' && event.message?.customType === 'orchestrate-result') {
      dispatch.observe(event.message.details);
      put('command-result.json', event.message.details);
    }
    if (event.type === 'tool_execution_end' && event.toolName === 'orchestrate') put('latest-orchestrate-result.json', event.result);
  });
  stage = 'extensions-bind';
  await session.bindExtensions({
    mode: 'json', onError: () => {
      dispatch.refuse();
      record({ type: 'extension_error', at: new Date().toISOString(), error: safeHostFailure(undefined, cfg) });
    },
    uiContext: {
      notify: (message, level) => record({ type: 'extension_notify', at: new Date().toISOString(), level, message }),
      input: async title => { record({ type: 'unexpected_ui_input', title }); return undefined; },
      confirm: async title => { record({ type: 'unexpected_ui_confirm', title }); return false; },
      setWidget() {}, setStatus() {}, setEditorText() {}, onTerminalInput: () => () => {},
    },
  });
  if (preparedOverlap) healthBinding.checkBound(originalBound);
  const contextFacts = { contextPersistence: 'memory-only', transcriptReplay: 'disabled-diagnostic-only', diagnosticMirror: privateContext.mirrorPath };
  put('started.json', { pid: process.pid, at: new Date().toISOString(), sessionFile: session.sessionFile, ...contextFacts, provider: session.model.provider, model: session.model.id, thinkingLevel: session.thinkingLevel, tools: session.getActiveToolNames(), frozenExtension: cfg.extension, extensionsBound: true });
  await admitSharedSelection(cfg);
  stage = 'host-execution';
  let timing;
  if (!continuing && !preparedOverlap) {
    try { timing = createRequire(cfg.extension)('./startup-timing.cjs'); timing.refresh(path.dirname(outputDir)); } catch {}
  }
  const runCommand = async () => {
    await session.prompt(command, { expandPromptTemplates: true });
    await session.waitForIdle();
    put('command-returned.json', { at: new Date().toISOString(), hasResult: fs.existsSync(path.join(outputDir, 'command-result.json')), ...dispatch.facts() });
    if (dispatch.shouldSupervise()) {
      await admitSharedSelection(cfg);
      await session.prompt(`Supervise only initial run ${dispatch.facts().runId}.\n` + fs.readFileSync(cfg.supervisorFile, 'utf8'), { streamingBehavior: 'followUp' });
      await session.waitForIdle();
    }
  };
  await (timing ? timing.withHost(cfg, runCommand) : runCommand());
  assertRoute();
  const incomplete = terminal.finalState === 'reported' ? ''
    : `\nINCOMPLETE: stop=${terminal.stopCategory}; final_report=${terminal.reportPresent ? 'present' : 'absent'}. Preserve settled work; no writer replay.\n`;
  fs.writeFileSync(path.join(outputDir, 'report.md'),
    `Orchestration outcome: ${dispatch.facts().orchestrationOutcome}. SDK settlement and final model report completeness are separate.\n\n` + report + incomplete);
  // SDK settlement is never an orchestration verdict, including a useful report.
  put('completion.json', { pid: process.pid, at: new Date().toISOString(), sdkSettled: true, ...terminal,
    stopReason: terminal.stopCategory, sessionFile: session.sessionFile, ...contextFacts, ...dispatch.facts() });
} catch (error) {
  const failure = { pid: process.pid, at: new Date().toISOString(), ...startupFailure(stage, error), sessionFile: session?.sessionFile };
  if (outputDir) {
    put('failed.json', failure);
    if (!fs.existsSync(path.join(outputDir, 'started.json'))) put('launch-failed.json', failure);
  }
} finally {
  try { session?.dispose(); } finally {
    privateContext?.close(); if (events !== undefined) fs.closeSync(events);
    process.stdout.write = stdout; process.stderr.write = stderr;
  }
}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runStockHost(process.argv[2]);
