import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { probeMemorySessionApi } from './host-context.cjs';

/** Model-free compatibility check before a host/model process is launched. */
export async function validateHostSdk(cfg, { loadSdk = file => import(pathToFileURL(file).href) } = {}) {
  validateRuntimeFreshness(cfg);
  await admitSharedSelection(cfg);
  validateSharedRuntime(cfg);
  const sdk = await loadSdk(cfg.sdkEntry);
  validateSharedSelection(cfg);
  for (const name of ['createAgentSession', 'DefaultResourceLoader', 'SettingsManager']) {
    if (typeof sdk[name] !== 'function') throw new Error('SUPPORTED_HOST_SDK_API_REQUIRED: ' + name);
  }
  if (typeof sdk.ModelRuntime?.create !== 'function') throw new Error('SUPPORTED_HOST_SDK_API_REQUIRED: ModelRuntime.create');
  probeMemorySessionApi(sdk.SessionManager, cfg.cwd);
  return { hostSdkCompatible: true, modelSessionCreated: false };
}

export function validateRuntimeFreshness(cfg) {
  if (!cfg.runtimeFreshness) return; // legacy callers retain existing admission
  const { resolveRuntime, sameRuntime } = createRequire(import.meta.url)(path.join(cfg.frozenRoot, 'agent/extensions/lib/runtime-freshness.cjs'));
  const current = resolveRuntime({ cli: cfg.piCli, reason: cfg.runtimeFreshness.frozenReason, sourceRoot: cfg.frozenRoot });
  if (path.resolve(cfg.sdkEntry) !== path.join(current.packageRoot, 'dist/index.js')
    || path.resolve(cfg.extension) !== path.join(current.sourceRoot, 'pi-orchestrator-extension/src/index.ts')) throw new Error('RUNTIME_IMPORTED_SOURCE_CHANGED: imported SDK/orchestrator differs from the admitted public identity');
  const changed = cfg.level === 2 ? !sameRuntime(current, cfg.runtimeFreshness)
    : ['cli', 'sourceRoot', 'cliSha256', 'piVersion', 'sdkSha256', 'sourceSha256', 'revision', 'dependencies'].some(key => JSON.stringify(current[key]) !== JSON.stringify(cfg.runtimeFreshness[key]));
  if (changed) throw new Error('RUNTIME_SELECTION_CHANGED: public executable/source provenance changed; no fallback');
  return current;
}

/** Refuse a stale hand-copied host before dispatch; all stock siblings agree. */
export function validateStockHostScripts(cfg, { filesystem = fs, hostDir = path.join(cfg.runDir, 'host') } = {}) {
  const stock = path.join(cfg.frozenRoot, 'agent/skills/headless-orchestration/scripts');
  for (const name of ['launch.mjs', 'orchestrate-host.mjs', 'host-context.cjs', 'host-dispatch.mjs']) {
    const actual = filesystem.readFileSync(canonicalExisting(path.join(hostDir, name), filesystem));
    const expected = filesystem.readFileSync(canonicalExisting(path.join(stock, name), filesystem));
    if (!actual.equals(expected)) throw new Error('STOCK_HOST_SCRIPT_MISMATCH: ' + name);
  }
  return { stockHostScripts: true };
}

const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

// Check all ancestors, not just the leaf: a junction is not an owned copy.
function canonicalExisting(value, filesystem = fs) {
  if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value)) throw new Error('ABSOLUTE_PATH_REQUIRED');
  const resolved = path.resolve(value);
  for (let current = resolved; ; current = path.dirname(current)) {
    if (filesystem.lstatSync(current).isSymbolicLink()) throw new Error('LINKED_PATH_REFUSED');
    if (path.dirname(current) === current) break;
  }
  if (path.relative(filesystem.realpathSync.native(resolved), resolved) !== '') throw new Error('NONCANONICAL_PATH_REFUSED');
  return resolved;
}

/** Bootstrap publication uses only a canonical, external caller-owned directory.
 * It never derives a destination from an unvalidated request/config payload. */
export function startupOutput(inputFile) {
  if (typeof inputFile !== 'string' || !path.isAbsolute(inputFile)) throw Error('ABSOLUTE_PATH_REQUIRED');
  const root = canonicalExisting(path.dirname(inputFile));
  // Real LOCALAPPDATA first: sandboxed children override USERPROFILE/HOME but keep it.
  const temp = canonicalExisting(process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Temp') : os.tmpdir());
  if (root === temp || !inside(temp, root)) throw Error('OWNED_EXTERNAL_STARTUP_OUTPUT_REQUIRED');
  return root;
}

/** Fixed stage/action and allowlisted codes only: never provider error text. */
export function startupFailure(stage, error) {
  const defaults = { 'request-validation': 'HEADLESS_REQUEST_INVALID', 'config-validation': 'HOST_CONFIG_REFUSED',
    'shared-admission': 'HOST_ADMISSION_FAILED', 'sdk-import': 'HOST_SDK_IMPORT_FAILED', 'events-open': 'HOST_EVENT_OPEN_FAILED',
    'resource-reload': 'HOST_EXTENSION_LOAD_FAILED', 'model-runtime': 'HOST_MODEL_RUNTIME_FAILED', 'extensions-bind': 'HOST_EXTENSIONS_BIND_FAILED',
    'session-create': 'HOST_SESSION_CREATE_FAILED', 'host-launch': 'HOST_START_FAILED' };
  const known = new Set(['OWNED_NEW_REQUEST_REQUIRED', 'PUBLISHED_SHARED_LOGIN_REQUIRED', 'PUBLIC_RUNTIME_POLICY_REQUIRED', 'PUBLIC_TRACKED_SOURCE_REQUIRED',
    'PINNED_SOURCE_DRIFT', 'MATCHING_PREBUILT_OBSERVER_REQUIRED', 'RUNTIME_SELECTION_REFUSED', 'PUBLIC_DEPENDENCY_PHYSICAL_COPY_REQUIRED',
    'RUNTIME_PUBLIC_DEPENDENCY_REQUIRED', 'NAMED_PUBLIC_MODEL_METADATA_REQUIRED', 'PUBLIC_MODEL_ENDPOINT_REQUIRED', 'PUBLIC_MODEL_METADATA_REFUSED',
    'STOCK_HOST_SCRIPT_MISMATCH', 'RUNTIME_SELECTION_CHANGED', 'RUNTIME_IMPORTED_SOURCE_CHANGED', 'EXACT_L2_SHARED_ASTRA_HIGH_REQUIRED']);
  const token = String(error?.message || '').split(':')[0];
  const systemCode = ['ENOENT', 'EACCES', 'EPERM', 'EEXIST', 'EIO', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'].includes(error?.code) ? error.code : null;
  return { stage, code: known.has(token) ? token : defaults[stage] || 'HEADLESS_PREPARATION_FAILED', systemCode,
    action: 'Inspect the declared public inputs and owned startup records at this stage; preserve partial work. No fallback or replay.',
    startup: 'not-confirmed', verdict: 'unknown' };
}

/** Provider payloads may echo credentials, even in malformed error bodies. */
export function safeHostFailure(error, cfg) {
  if (cfg) {
    const { sharedFailure } = sharedRequire(path.join(sharedSource(cfg), 'presentation.cjs'));
    const shared = sharedFailure(error, Boolean(sharedBindings.get(cfg) || cfg.sharedLoginDir || cfg.credentialRenewalOwner === 'shared-login-service'));
    if (shared) return shared;
  }
  return 'HEADLESS_HOST_FAILED: authentication/provider or host infrastructure failed; preserve settled work and inspect current state.';
}

/** Temporary generalbot opt-in, not a shared login service. Reuse the SDK's
 * original agent directory and file locking IN PLACE; never open auth here.
 * No aliases, alternate stores, provisioning or ambient-auth fallback. */
export function existingSingleStoreAgentDir(cfg, { filesystem = fs } = {}) {
  if (cfg.credentialRenewalOwner !== 'existing-single-store-no-copy') throw new Error('EXISTING_STORE_OPT_IN_REQUIRED');
  const authorized = 'C:/Users/you/pi-orch-round10.2-l3-01/run/runtime/agent';
  if (cfg.agentDir !== authorized) throw new Error('EXACT_EXISTING_STORE_REQUIRED');
  if (cfg.sdkVersion !== '0.87.1'
    || JSON.parse(filesystem.readFileSync(canonicalExisting(path.join(path.dirname(cfg.sdkEntry), '../package.json'), filesystem), 'utf8')).version !== '0.87.1') throw new Error('EXISTING_STORE_SDK_VERSION_REQUIRED');
  const agentDir = canonicalExisting(cfg.agentDir, filesystem);
  if (!filesystem.lstatSync(agentDir).isDirectory()) throw new Error('EXISTING_AGENT_DIRECTORY_REQUIRED');
  return agentDir;
}

/** Only a nonsecret service identity propagates. Selection conflicts refuse
 * before any independent/existing credential source is considered. */
const sharedBindings = new WeakMap();
const sharedRequire = createRequire(import.meta.url);
function sharedSource(cfg) {
  // Copied runDir/host scripts resolve against their declared immutable input,
  // not an accidental runDir-relative dependency or a live installation.
  return cfg.frozenRoot ? path.join(cfg.frozenRoot, 'agent/shared-login')
    : fileURLToPath(new URL('../../../shared-login/', import.meta.url));
}
export function validateSharedSelection(cfg, { environment = process.env } = {}) {
  const { selection } = sharedRequire(path.join(sharedSource(cfg), 'selector.cjs'));
  const directory = selection(environment, cfg);
  if (directory && cfg.agentDir !== undefined) throw new Error('SHARED_LOGIN_CONFLICT: competing agentDir');
  if (sharedBindings.has(cfg) && sharedBindings.get(cfg) !== directory) throw new Error('SHARED_LOGIN_CONFLICT: launch identity changed');
  sharedBindings.set(cfg, directory);
  return directory;
}
export function validateSharedRuntime(cfg) {
  if (!validateSharedSelection(cfg)) return;
  const { validateInstallations } = sharedRequire(path.join(sharedSource(cfg), 'runtime-binding.cjs'));
  validateInstallations([{ entry: cfg.sdkEntry, kind: 'sdk' }, { entry: cfg.piCli }]);
  validateSharedSelection(cfg);
}
export async function admitSharedSelection(cfg) {
  const directory = validateSharedSelection(cfg);
  if (!directory) return undefined;
  const { sharedPreflight } = await import(pathToFileURL(path.join(sharedSource(cfg), 'client.mjs')).href);
  await sharedPreflight(cfg, process.env, directory);
  validateSharedSelection(cfg);
  return directory;
}

/** Local usability only: no network, no refresh, and no ambient/live auth read. */
export function validateIsolatedLogin(cfg, dependencies) {
  const shared = validateSharedSelection(cfg, dependencies);
  if (shared) return { sharedLoginDir: shared, credentialContentsRead: false, localUsability: 'service-required', remoteValidity: 'unverified', sharedRenewal: 'access-only-broker; no-local-fallback' };
  if (cfg.credentialRenewalOwner === 'existing-single-store-no-copy') {
    const agentDir = existingSingleStoreAgentDir(cfg, dependencies);
    return { agentDir, credentialContentsRead: false, localUsability: 'uninspected', remoteValidity: 'unverified',
      sharedRenewal: 'SDK-same-file-locking-only; not-item1-service-proof' };
  }
  if (cfg.credentialRenewalOwner !== 'independent-runtime-login') throw new Error('LOGIN_INDEPENDENT_RUNTIME_OWNER_REQUIRED: do not copy a main-session refresh token');
  let credential;
  try {
    const file = canonicalExisting(path.join(cfg.runDir, 'runtime/agent/auth.json'));
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('not private physical material');
    credential = JSON.parse(fs.readFileSync(file, 'utf8'))['openai-codex'];
  } catch { throw new Error('LOGIN_MISSING_OR_MALFORMED: provision authorized isolated login privately'); }
  if (credential?.type !== 'oauth' || typeof credential.access !== 'string' || !credential.access
    || typeof credential.refresh !== 'string' || !credential.refresh || typeof credential.accountId !== 'string' || !credential.accountId
    || !Number.isFinite(credential.expires)) throw new Error('LOGIN_MISSING_OR_MALFORMED: supported Codex OAuth credential required');
  // The installed provider refreshes with less than five minutes remaining.
  if (Date.now() + 5 * 60_000 >= credential.expires) throw new Error('LOGIN_EXPIRED_OR_EXPIRING: manually reprovision before launch');
  return { localUsability: 'usable', remoteValidity: 'unverified', sharedRenewal: 'unavailable-manual-reprovisioning' };
}

// Copied stock launch scripts resolve code from the admitted source, not runDir.
export function validateModelRoutes(cfg) {
  const { isRoute, DEFAULTS, LEGACY } = createRequire(import.meta.url)(path.join(cfg.frozenRoot, 'agent/extensions/lib/model-routes.cjs'));
  if (!isRoute('host', cfg.provider, cfg.model, cfg.thinkingLevel)) throw new Error('EXACT_ASTRA_HOST_REQUIRED');
  const defaults = cfg.model === LEGACY.host ? LEGACY : DEFAULTS;
  const roles = { planner: cfg.plannerModel ?? defaults.planner, coder: cfg.executorModel ?? defaults.coder, reviewer: cfg.verifierModel ?? defaults.reviewer };
  for (const [role, model] of Object.entries(roles)) if (!isRoute(role, cfg.provider, model, cfg.thinkingLevel)) throw new Error('EXACT_ROLE_MODEL_REQUIRED');
  return roles;
}

export function validateConfig(configPath, { requireLogin = true } = {}) {
  const cfgPath = canonicalExisting(configPath);
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const roles = validateModelRoutes(cfg);
  validateSharedSelection(cfg);
  if (cfg.agentDir !== undefined && cfg.credentialRenewalOwner !== 'existing-single-store-no-copy') throw new Error('EXISTING_STORE_OPT_IN_REQUIRED');
  for (const key of ['nodeExe', 'cwd', 'frozenRoot', 'extension', 'sdkEntry', 'piCli', 'runDir', 'systemFile', 'commandFile', 'supervisorFile']) {
    cfg[key] = canonicalExisting(cfg[key]);
  }
  if (!/node\.exe$/i.test(cfg.nodeExe) || path.relative(cfg.nodeExe, process.execPath) !== '') throw new Error('USE_CONFIGURED_ABSOLUTE_NODE_EXE');
  if (!Array.isArray(cfg.evidenceRoots)) throw new Error('DECLARE_READONLY_EVIDENCE_ROOTS');
  cfg.evidenceRoots = cfg.evidenceRoots.map(value => canonicalExisting(value));
  const separated = [cfg.cwd, cfg.frozenRoot, cfg.runDir, ...cfg.evidenceRoots];
  for (let i = 0; i < separated.length; i++) {
    for (const other of separated.slice(i + 1)) {
      if (inside(separated[i], other) || inside(other, separated[i])) throw new Error('ROOTS_MUST_BE_SEPARATE');
    }
  }
  // L2 consumes the producer-selected live source and installed public SDK/CLI,
  // not an L3 freeze. A level flag alone grants no containment exception: resolve
  // and compare the complete current public identity and exact import tuple.
  const liveRuntime = cfg.level === 2 ? validateRuntimeFreshness(cfg) : null;
  if (cfg.level === 2 && liveRuntime?.state !== 'live') throw new Error('L2_LIVE_RUNTIME_REQUIRED');
  for (const key of ['extension', 'sdkEntry', 'piCli']) {
    const stat = fs.lstatSync(cfg[key]);
    if ((!liveRuntime && !inside(cfg.frozenRoot, cfg[key])) || !stat.isFile() || stat.nlink !== 1) throw new Error('FROZEN_HOST_INPUT_REQUIRED');
  }
  for (const file of [cfgPath, cfg.systemFile, cfg.commandFile, cfg.supervisorFile]) {
    if (!inside(cfg.runDir, file) || !fs.statSync(file).isFile()) throw new Error('PREPARED_RUN_INPUT_REQUIRED');
  }
  for (const name of ['sessions', 'runtime', 'runtime/agent', 'runtime/runs', 'runtime/next-runs', 'runtime/user-workflows', 'runtime/project-workflows', 'runtime/tmp', 'runtime/cache']) {
    canonicalExisting(path.join(cfg.runDir, name));
  }
  const command = fs.readFileSync(cfg.commandFile, 'utf8').trim();
  const separator = command.indexOf(' -- ');
  if (!command.startsWith('/orchestrate run ') || separator < 0) throw new Error('LITERAL_FRESH_RUN_WITH_TASK_SEPARATOR_REQUIRED');
  const controls = command.slice(0, separator);
  if (/--\S*fallback|--resume\b|--discovery-only\b/.test(controls)) throw new Error('LITERAL_FRESH_RUN_WITHOUT_FALLBACK_REQUIRED');
  // Accept the example's explicit spelling only; aliases/inline overrides must
  // not undo the exact role/count controls. Task prose is not launch controls.
  if (/--[\w-]+=|--[\w-]*[A-Z]|--(?:concurrency|executor-count|planner-concurrency|verifier-concurrency|off|visible-main|action)\b/.test(controls)) throw new Error('USE_EXPLICIT_EXAMPLE_CONTROLS');
  // Preserve each selected role exactly, including explicit legacy fallback.
  // HIGH uses Pi's existing resolveCliModel :high parser, not a new flag.
  const suffix = ':high';
  const required = {
    supervision: 'visible-main', 'adaptive-supervision': 'off',
    'planner-provider': 'openai-codex', 'planner-model': roles.planner + suffix,
    'executor-provider': 'openai-codex', 'executor-model': roles.coder + suffix,
    'verifier-provider': 'openai-codex', 'verifier-model': roles.reviewer + suffix,
    'planner-count': '1', 'executor-concurrency': '1', 'verifier-count': '1', 'max-retries': '0',
  };
  // The coordinator supplies a literal command, not arbitrary launch argv.
  for (const [flag, value] of Object.entries(required)) {
    const matches = [...controls.matchAll(new RegExp(`--${flag}\\s+("[^"]*"|'[^']*'|\\S+)`, 'g'))];
    if (matches.length !== 1 || matches[0][1].replace(/^["']|["']$/g, '') !== value) throw new Error(`EXACT_COMMAND_CONTROL_REQUIRED: ${flag}`);
  }
  const paradigms = [...controls.matchAll(/--paradigm\s+("[^"]*"|'[^']*'|\S+)/g)];
  if (paradigms.length !== 1 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(paradigms[0][1].replace(/^["']|["']$/g, ''))) throw new Error('ONE_PARADIGM_REQUIRED');
  const automatic = [...controls.matchAll(/--automatic-plan-approval\s+(\S+)/g)];
  if (automatic.length > 1 || (automatic.length && !['on', 'off'].includes(automatic[0][1]))) throw new Error('AUTOMATIC_PLAN_APPROVAL_ON_OR_OFF_REQUIRED');
  if ((cfg.automaticPlanApproval === true) !== (automatic[0]?.[1] === 'on')) throw new Error('DECLARE_AUTOMATIC_PLAN_APPROVAL_SETTING');
  cfg.automaticPlanApproval = cfg.automaticPlanApproval === true;
  if (!/--no-force-kill\b/.test(controls)) throw new Error('NO_FORCE_KILL_GUARD_REQUIRED');
  if (requireLogin || cfg.credentialRenewalOwner === 'existing-single-store-no-copy') cfg.loginStatus = validateIsolatedLogin(cfg);
  return { cfgPath, cfg };
}

/** Explicitly supplied material must already be in the owned run, never live .pi.
 * The source is a fresh independent login transferred to this runtime alone.
 * No remote renewal or implicit main-store export is performed here. */
export async function provisionIsolatedLogin(configPath, sourcePath) {
  // Refuse before validation or any supplied/target credential access.
  const input = JSON.parse(fs.readFileSync(canonicalExisting(configPath), 'utf8'));
  if (validateSharedSelection(input)) throw new Error('SHARED_LOGIN_PROVISION_REFUSED');
  if (input.credentialRenewalOwner === 'existing-single-store-no-copy') throw new Error('EXISTING_STORE_PROVISION_REFUSED');
  const { cfg } = validateConfig(configPath, { requireLogin: false });
  const source = canonicalExisting(sourcePath);
  const target = path.join(cfg.runDir, 'runtime/agent/auth.json');
  if (!inside(cfg.runDir, source) || inside(path.join(cfg.runDir, 'runtime'), source)
    || !fs.lstatSync(source).isFile() || fs.lstatSync(source).nlink !== 1) throw new Error('LOGIN_OWNED_SUPPLIED_MATERIAL_REQUIRED');
  let material;
  try { material = JSON.parse(fs.readFileSync(source, 'utf8')); }
  catch { throw new Error('LOGIN_MALFORMED_SUPPLIED_MATERIAL'); }
  const credential = material?.['openai-codex'];
  if (cfg.credentialRenewalOwner !== 'independent-runtime-login' || credential?.type !== 'oauth'
    || ![credential.access, credential.refresh, credential.accountId].every(value => typeof value === 'string' && value.length > 0) || !Number.isFinite(credential.expires)
    || Date.now() + 5 * 60_000 >= credential.expires) throw new Error('LOGIN_MALFORMED_OR_EXPIRED_SUPPLIED_MATERIAL');
  const checkTarget = () => {
    canonicalExisting(path.dirname(target));
    if (!fs.existsSync(target)) return;
    canonicalExisting(target);
    if (!fs.lstatSync(target).isFile() || fs.lstatSync(target).nlink !== 1) throw new Error('LOGIN_LINKED_TARGET_REFUSED');
    try {
      const existing = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error('invalid object');
    } catch { throw new Error('LOGIN_MALFORMED_TARGET_REFUSED'); }
  };
  validateSharedSelection(cfg);
  checkTarget();
  // Use the provider SDK's existing per-file mutation lock, not an invented
  // rename protocol that could race a native OAuth refresh or clobber peers.
  Object.assign(process.env, childEnvironment(cfg)); // Isolate SDK import-time state too.
  // Pi 0.87.1 does not export AuthStorage from its public SDK entry. Use its
  // actual file backend in this explicitly configured, physically owned copy;
  // never substitute a second store or home-directory credential source.
  const storageEntry = canonicalExisting(path.join(path.dirname(cfg.sdkEntry), 'core/auth-storage.js'));
  if (!inside(cfg.frozenRoot, storageEntry)) throw new Error('LOGIN_SUPPORTED_STORAGE_UNAVAILABLE');
  const { AuthStorage } = await import(pathToFileURL(storageEntry).href);
  if (typeof AuthStorage?.create !== 'function') throw new Error('LOGIN_SUPPORTED_STORAGE_UNAVAILABLE');
  validateSharedSelection(cfg);
  checkTarget(); // Module loading is asynchronous: revalidate before opening storage.
  try { await AuthStorage.create(target).modify('openai-codex', async () => { validateSharedSelection(cfg); checkTarget(); return credential; }); }
  catch { throw new Error('LOGIN_PROVISIONING_FAILED'); }
  return validateIsolatedLogin(cfg);
}

export function assertHostRoute(session, cfg) {
  if (session.model?.provider !== cfg.provider || session.model?.id !== cfg.model
    || session.thinkingLevel !== (cfg.thinkingLevel ?? 'high')) throw new Error('HOST_ROUTE_DRIFT');
}

export function childEnvironment(cfg, dependencies) {
  const shared = validateSharedSelection(cfg, dependencies);
  const runtime = path.join(cfg.runDir, 'runtime');
  const env = { ...(dependencies?.environment ?? process.env),
    PI_CODING_AGENT_DIR: cfg.credentialRenewalOwner === 'existing-single-store-no-copy'
      ? existingSingleStoreAgentDir(cfg, dependencies) : path.join(runtime, 'agent'),
    PI_CODING_AGENT_SESSION_DIR: path.join(cfg.runDir, 'sessions'),
    PI_ORCHESTRATOR_RUNS_ROOT: path.join(runtime, 'runs'),
    PI_ORCHESTRATOR_NEXT_RUNS_ROOT: path.join(runtime, 'next-runs'),
    PI_ORCHESTRATOR_USER_WORKFLOWS_ROOT: path.join(runtime, 'user-workflows'),
    PI_ORCHESTRATOR_PROJECT_WORKFLOWS_ROOT: path.join(cfg.cwd, '.pi', 'orchestrator-workflows'),
    PI_CLI_PATH: cfg.piCli, PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1', PI_TELEMETRY: '0',
    PI_RUNTIME_SOURCE_ROOT: cfg.frozenRoot,
    ...(cfg.level === 2 ? { PI_HEADLESS_COORDINATOR_NO_FORCE_KILL: '1' } : {}),
    ...(cfg.runtimeFreshness?.frozenReason ? { PI_RUNTIME_FREEZE_REASON: cfg.runtimeFreshness.frozenReason } : {}),
    TEMP: path.join(runtime, 'tmp'), TMP: path.join(runtime, 'tmp'), TMPDIR: path.join(runtime, 'tmp'),
    XDG_CACHE_HOME: path.join(runtime, 'cache'), JITI_FS_CACHE: '0',
  };
  if (shared) env.PI_SHARED_LOGIN_DIR = shared;
  if (!cfg.runtimeFreshness?.frozenReason) delete env.PI_RUNTIME_FREEZE_REASON;
  delete env.PI_SESSION_FILE;
  delete env.PI_SESSION_ID;
  delete env.PI_CLI;
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return env;
}

export function continuationCommand(runId) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(runId) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(runId)) throw new Error('VALID_RUN_ID_REQUIRED');
  return '/orchestrate continue --run-id ' + runId;
}

export async function launch(configPath, continueRunId) {
  let failureDir, stage = 'config-validation';
  try {
  try { failureDir = startupOutput(configPath); } catch { /* Valid non-Temp stock runDirs are admitted below. */ }
  const { cfgPath, cfg } = validateConfig(configPath);
  failureDir = cfg.runDir;
  stage = 'stock-validation';
  validateStockHostScripts(cfg);
  Object.assign(process.env, childEnvironment(cfg));
  stage = 'sdk-import';
  await validateHostSdk(cfg);
  stage = 'shared-admission';
  await admitSharedSelection(cfg);
  validateSharedRuntime(cfg);
  const host = canonicalExisting(path.join(cfg.runDir, 'host', 'orchestrate-host.mjs'));
  if (!inside(cfg.runDir, host)) throw new Error('COPY_BOTH_SCRIPTS_INTO_OWNED_RUN_BEFORE_LAUNCH');
  let outputDir = cfg.runDir;
  if (continueRunId !== undefined) {
    continuationCommand(continueRunId);
    outputDir = path.join(cfg.runDir, 'continuation-' + randomUUID());
    fs.mkdirSync(outputDir); canonicalExisting(outputDir);
  }
  stage = 'host-launch';
  return startPreparedHost(cfgPath, cfg, host, { outputDir, continueRunId });
  } catch (error) {
    const failure = { at: new Date().toISOString(), ...startupFailure(stage, error) };
    if (failureDir) try { fs.writeFileSync(path.join(failureDir, 'launch-failed.json'), JSON.stringify(failure, null, 2), { flag: 'wx', mode: 0o600 }); } catch {}
    return failure;
  }
}

/** Nonwaiting outer launch. Windows follows the reviewed hidden-console
 * Start-Process route, NOT detached:true/DETACHED_PROCESS. The short bridge
 * owns only files/DEVNULL; it does not await the host or inherit caller pipes.
 * The runtime awaits its own orchestration normally inside orchestrate-host.
 * The caller retains the Windows bridge until its natural
 * close, never the runtime. Releasing it at spawn lost the real Windows handoff.
 * Dependencies here are test I/O seams, not config capabilities. */
export function startPreparedHost(cfgPath, cfg, host, {
  filesystem = fs, spawnChild = spawn, platform = process.platform,
  outputDir = cfg.runDir, continueRunId, report = value => console.log(JSON.stringify(value)),
} = {}) {
  validateRuntimeFreshness(cfg);
  validateSharedSelection(cfg);
  validateSharedRuntime(cfg);
  const put = (name, value) => filesystem.writeFileSync(path.join(outputDir, name), JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  const argv = [host, cfgPath, ...(continueRunId === undefined ? [] : ['--continue', continueRunId, outputDir])];
  let stdout, stderr;
  const close = () => {
    for (const fd of [stdout, stderr]) if (fd !== undefined) { try { filesystem.closeSync(fd); } catch {} }
    stdout = stderr = undefined;
  };
  try {
    let command = cfg.nodeExe, args = argv;
    if (platform === 'win32') {
      const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
      for (const arg of argv) if (/["\r\n\0]/.test(arg)) throw new Error('UNSUPPORTED_WINDOWS_ARGUMENT');
      const argumentLine = argv.map(arg => '"' + arg.replace(/\\+$/, '$&$&') + '"').join(' ');
      const input = path.join(outputDir, 'host.stdin.empty');
      filesystem.writeFileSync(input, '', { flag: 'wx', mode: 0o600 });
      const script = ["$ErrorActionPreference='Stop'",
        `@{pid=$PID;birth=(Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${quote(path.join(outputDir, 'launch-bridge-started.json'))} -Encoding UTF8`,
        `$p=Start-Process -FilePath ${quote(cfg.nodeExe)} -ArgumentList ${quote(argumentLine)} -WorkingDirectory ${quote(cfg.cwd)} -WindowStyle Hidden -RedirectStandardInput ${quote(input)} -RedirectStandardOutput ${quote(path.join(outputDir, 'host.stdout.log'))} -RedirectStandardError ${quote(path.join(outputDir, 'host.stderr.log'))} -PassThru`,
        `@{pid=$p.Id;birth=$p.StartTime.ToUniversalTime().ToString('o');startedAt=[DateTime]::UtcNow.ToString('o');route='Start-Process Hidden'} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${quote(path.join(outputDir, 'host-launch.json'))} -Encoding UTF8`,
        '$p.Dispose()',
      ].join(';');
      command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    }
    // Bridge logs must not share handles/paths with the runtime redirections.
    const prefix = platform === 'win32' ? 'launch-bridge' : 'host';
    stdout = filesystem.openSync(path.join(outputDir, prefix + '.stdout.log'), 'wx', 0o600);
    stderr = filesystem.openSync(path.join(outputDir, prefix + '.stderr.log'), 'wx', 0o600);
    const child = spawnChild(command, args, { cwd: cfg.cwd, env: childEnvironment(cfg), detached: false, windowsHide: true, stdio: ['ignore', stdout, stderr] });
    const refreshTiming = () => {
      if (continueRunId !== undefined || !cfg.launchId) return;
      try { createRequire(cfg.extension)('./startup-timing.cjs').refresh(path.dirname(outputDir)); } catch {}
    };
    child.once('spawn', () => {
      // Windows must finish its short Start-Process handoff before this
      // launcher naturally ends. This is not a wait for runtime completion.
      if (platform !== 'win32') child.unref();
      close();
      const record = { launchedAt: new Date().toISOString(), pid: child.pid, pidKind: platform === 'win32' ? 'short-hidden-bridge' : 'host',
        hostIdentityFile: platform === 'win32' ? path.join(outputDir, 'host-launch.json') : undefined,
        nodeExe: cfg.nodeExe, cwd: cfg.cwd, argv, configPath: cfgPath, automaticPlanApproval: cfg.automaticPlanApproval };
      try { put('dispatch.json', record); report(record); }
      catch { console.error(safeHostFailure()); }
      if (platform !== 'win32') refreshTiming();
    });
    const fail = (stage, facts = {}) => {
      const error = 'HEADLESS_STARTUP_FAILED: process creation or bridge handoff failed; no host startup confirmed.';
      try { put('launch-failed.json', { at: new Date().toISOString(), stage, ...facts, exitCode: Number.isInteger(facts.code) ? facts.code : null, code: stage === 'process-creation' ? 'HOST_PROCESS_CREATION_FAILED' : 'HOST_BRIDGE_HANDOFF_FAILED', error }); }
      catch { /* Publication failure cannot manufacture startup success. */ }
      console.error(error);
    };
    let spawnFailed = false;
    child.once('error', () => {
      spawnFailed = true;
      close();
      fail('process-creation');
    });
    if (platform === 'win32') child.once('close', (code, signal) => {
      close();
      // Only allowlisted process facts, never command text or raw PS errors.
      const facts = { pid: child.pid, code: Number.isInteger(code) ? code : null,
        signal: signal == null ? null : 'present', hostIdentityRecorded: false };
      try {
        const identity = JSON.parse(filesystem.readFileSync(path.join(outputDir, 'host-launch.json'), 'utf8').replace(/^\uFEFF/, ''));
        facts.hostIdentityRecorded = Number.isSafeInteger(identity.pid) && identity.pid > 0 && identity.route === 'Start-Process Hidden';
      } catch { /* Missing/malformed handoff identity is not successful startup. */ }
      try { put('launch-bridge-closed.json', { at: new Date().toISOString(), ...facts }); }
      catch { console.error(safeHostFailure()); }
      if (!spawnFailed && (code !== 0 || signal != null || !facts.hostIdentityRecorded)) fail('bridge-completion', facts);
      refreshTiming();
      // A recorded Start-Process identity is not the runtime's started.json.
    });
    return child;
  } catch (error) { close(); throw error; }
}

// Refresh the exported projection without starting a second extension host.
// Loading a new host can pause nonterminal supervised runs at startup.
export async function readCurrentProjection(configPath, runId) {
  const { cfg } = validateConfig(configPath, { requireLogin: false });
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(runId) || runId.length > 128 || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(runId)) throw new Error('VALID_RUN_ID_REQUIRED');
  const runDir = canonicalExisting(path.join(cfg.runDir, 'runtime', 'runs', runId));
  Object.assign(process.env, childEnvironment(cfg));
  const require = createRequire(cfg.sdkEntry);
  const createJiti = require('jiti');
  const jiti = createJiti(cfg.extension, { interopDefault: true, moduleCache: false, fsCache: false });
  const { refreshLiveStatus } = await jiti.import(path.join(path.dirname(cfg.extension), 'live-status.ts'));
  const projection = refreshLiveStatus(runDir);
  // This read does not start/settle an SDK session. Never promote a host's
  // completion.json (possibly from an older adoption) into a product verdict.
  return { ...projection, ...projection.lifecycle, sdkSettlement: 'not-assessed-by-status; host completion is SDK-only' };
}

// These are bundled script modes, not additional /orchestrate commands.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--status') console.log(JSON.stringify(await readCurrentProjection(process.argv[3], process.argv[4])));
  else if (process.argv[2] === '--adopt') throw new Error('ADOPT_REFUSED: dead-host takeover deferred to round10');
  else if (process.argv[2] === '--continue') await launch(process.argv[3], process.argv[4]);
  else if (process.argv[2] === '--provision-login') console.log(JSON.stringify(await provisionIsolatedLogin(process.argv[3], process.argv[4])));
  else await launch(process.argv[2]);
}
