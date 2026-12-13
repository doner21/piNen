'use strict';
// Bounded public executable/source identity only: no settings, credentials,
// catalogs, repository inventory or inherited host freeze authority.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { PUBLIC_IDS, PREVIOUS_IDS, metadataIds } = require('./model-routes.cjs');
const { sanitizeWorkerValue, inspectPublication } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function physical(file) {
  if (typeof file !== 'string' || !file || !path.isAbsolute(file)) throw Error('RUNTIME_ABSOLUTE_PATH_REQUIRED');
  const resolved = path.resolve(file);
  for (let p = resolved; ; p = path.dirname(p)) {
    const stat = fs.lstatSync(p);
    if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw Error('RUNTIME_LINK_REFUSED');
    if (path.dirname(p) === p) break;
  }
  if (path.relative(fs.realpathSync.native(resolved), resolved)) throw Error('RUNTIME_NONCANONICAL');
  return resolved;
}
function installedHome() {
  try { const home = os.userInfo().homedir; return typeof home === 'string' && path.isAbsolute(home) ? home : undefined; }
  catch { return undefined; } // Unknown OS profile refuses, never a scratch-HOME fallback.
}
function publicLiveRoot(env = process.env) {
  if (env.PI_LIVE_SOURCE_ROOT !== undefined) return env.PI_LIVE_SOURCE_ROOT;
  const home = installedHome(); return home && path.join(home, '.pi');
}
function liveCli(env = process.env) {
  if (env.PI_LIVE_CLI_PATH !== undefined) return env.PI_LIVE_CLI_PATH;
  const home = installedHome();
  if (process.platform === 'win32' && !home) return undefined;
  const npm = process.platform === 'win32' ? path.join(home, 'AppData/Roaming/npm/node_modules') : '/usr/local/lib/node_modules';
  return declaredPiCli(path.join(npm, '@earendil-works/pi-coding-agent'));
}
function declaredPiCli(root) {
  root = physical(root);
  const pkg = JSON.parse(fs.readFileSync(physical(path.join(root, 'package.json')), 'utf8'));
  const bin = pkg.bin?.pi;
  if (pkg.name !== '@earendil-works/pi-coding-agent' || typeof bin !== 'string' || !bin || bin.includes('\0') || path.isAbsolute(bin)) throw Error('RUNTIME_DECLARED_PI_BIN_REQUIRED');
  const selected = path.resolve(root, bin), relative = path.relative(root, selected);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw Error('RUNTIME_DECLARED_PI_BIN_CONTAINMENT_REQUIRED');
  physical(selected);
  if (!fs.lstatSync(selected).isFile()) throw Error('RUNTIME_DECLARED_PI_BIN_FILE_REQUIRED');
  return selected;
}
function artifactHash(root, directories, files = []) {
  root = physical(root);
  const entries = [...files]; let count = 0, bytes = 0;
  function visit(relative) {
    const dir = physical(path.join(root, relative));
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = path.posix.join(relative.replaceAll('\\', '/'), entry.name);
      if (entry.isSymbolicLink()) throw Error('RUNTIME_LINK_REFUSED');
      if (entry.isDirectory()) visit(name);
      else if (/\.(?:[cm]?js|ts|json)$/.test(name) && !name.endsWith('.d.ts')) entries.push(name);
      if (entries.length > 8192) throw Error('RUNTIME_ARTIFACT_BOUND_EXCEEDED');
    }
  }
  directories.forEach(visit);
  const hash = createHash('sha256');
  for (const name of [...new Set(entries)].sort()) {
    const file = physical(path.join(root, name)), contents = fs.readFileSync(file);
    count++; bytes += contents.length;
    if (count > 8192 || bytes > 128 * 1024 * 1024) throw Error('RUNTIME_ARTIFACT_BOUND_EXCEEDED');
    hash.update(name.replaceAll('\\', '/') + '\0').update(digest(contents) + '\n');
  }
  return hash.digest('hex');
}
function packageRoot(name, resolver) {
  // Package exports may omit package.json or have import-only entries. Resolve
  // the declared package location, not an unrelated ambient legacy alias.
  for (const base of resolver.resolve.paths(name) || []) {
    const file = path.join(base, name, 'package.json');
    if (!fs.existsSync(file)) continue;
    const pkg = JSON.parse(fs.readFileSync(physical(file), 'utf8'));
    if (pkg.name === name) return path.dirname(file);
  }
  throw Error('RUNTIME_PUBLIC_DEPENDENCY_REQUIRED');
}
function packageInfo(cli) {
  let dir = path.dirname(physical(cli));
  for (let n = 0; n < 4; n++, dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    if (!fs.existsSync(file)) continue;
    const pkg = JSON.parse(fs.readFileSync(physical(file), 'utf8'));
    if (pkg.name !== '@earendil-works/pi-coding-agent') continue;
    const sdkSha256 = artifactHash(dir, ['dist'], ['package.json']);
    const dependencies = {};
    const resolver = createRequire(file);
    for (const name of ['@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-tui', 'typebox', 'jiti']) {
      const dependency = packageRoot(name, resolver);
      const manifest = JSON.parse(fs.readFileSync(path.join(dependency, 'package.json'), 'utf8'));
      const dirs = fs.existsSync(path.join(dependency, 'dist')) ? ['dist'] : name === 'typebox' ? ['build'] : ['lib'];
      dependencies[name] = { version: manifest.version, sha256: artifactHash(dependency, dirs, ['package.json']) };
    }
    return { piVersion: pkg.version || null, packageRoot: dir, cliSha256: digest(fs.readFileSync(cli)), sdkSha256, dependencies };
  }
  throw Error('RUNTIME_PUBLIC_PI_PACKAGE_REQUIRED');
}
function sourceRevision(root, sourceSha256) {
  try {
    const git = physical(path.join(root, '.git'));
    if (!fs.lstatSync(git).isDirectory()) return null;
    const head = fs.readFileSync(physical(path.join(git, 'HEAD')), 'utf8').trim();
    if (/^[a-f0-9]{40,64}$/.test(head)) return head;
    const ref = /^ref: (refs\/[a-zA-Z0-9/._-]+)$/.exec(head)?.[1];
    if (!ref || ref.split('/').includes('..')) return null;
    try {
      const value = fs.readFileSync(physical(path.join(git, ref)), 'utf8').trim();
      if (/^[a-f0-9]{40,64}$/.test(value)) return value;
    } catch { /* A packed public ref is still a known revision. */ }
    const row = fs.readFileSync(physical(path.join(git, 'packed-refs')), 'utf8').split('\n').find(line => line.endsWith(' ' + ref));
    return /^[a-f0-9]{40,64}$/.test(row?.split(' ')[0]) ? row.split(' ')[0] : null;
  } catch {
    try {
      const manifest = JSON.parse(fs.readFileSync(physical(path.join(root, 'public-runtime.json')), 'utf8'));
      return sourceSha256 && manifest.sourceSha256 === sourceSha256 && /^[a-f0-9]{40,64}$/.test(manifest.revision) ? manifest.revision : null;
    } catch { return null; }
  }
}
// Identity of the asset already selected by freeze-inputs, not a new observer
// path authority. Literal bytes are hashed opaquely; nothing is executed/built.
function observerIdentity(root) {
  const sourceSha256 = digest(fs.readFileSync(physical(path.join(root, 'pi-orchestrator-extension/native/windows-job-observer.cs'))));
  const relative = 'pi-orchestrator-extension/native/.build/windows-job-observer-' + sourceSha256 + '.exe';
  return { sourceSha256, relative, sha256: digest(fs.readFileSync(physical(path.join(root, relative)))) };
}
function sourceIdentity(root) {
  const observer = observerIdentity(root);
  const source = artifactHash(root, ['pi-orchestrator-extension/src', 'agent/extensions/lib'],
    ['pi-orchestrator-extension/package.json', 'agent/extensions/subagent.ts',
      ...['runtime-binding.cjs', 'client.mjs', 'selector.cjs', 'private-state.mjs', 'protocol.mjs', 'presentation.cjs', 'patches/runtime-policy.json'].map(name => 'agent/shared-login/' + name)]);
  // sourceSha256 is the existing consumed freeze/admission binding. Changing
  // either selected asset now invalidates it, including manifest revision use.
  return digest(source + '\n' + JSON.stringify(observer));
}
// The public launch producer owns pi-headless-<UUID>/home and run/runtime/agent.
// Recognize ONLY that generated layout; ordinary offline users retain normal
// catalogue restoration. No held childEnvironment defaults are inferred here.
function coordinatorPreparationInputs(root) {
  root = physical(root);
  const agentDir = physical(path.join(root, 'run/runtime/agent'));
  return { agentDir, settingsPath: physical(path.join(agentDir, 'settings.json')),
    authPath: path.join(agentDir, 'auth.json'), modelsPath: physical(path.join(agentDir, 'models.json')),
    modelsStorePath: path.join(agentDir, 'public-models-store.json'), allowModelNetwork: false, refreshOnCreate: false };
}
function coordinatorCache(root) {
  // Never inspect or adopt an inherited cache. This directory was allocated by
  // launchRequest, outside workspace/source/evidence roots, before any spawn.
  return path.join(physical(path.join(physical(root), 'cache')), 'ModuleAnalysisCache');
}
function validateCoordinatorEnvironment(root, env) {
  // Complete, pure mapping boundary. Neither physical() nor the cache/input
  // helpers may run until ALL generated fields have been accepted. In
  // particular absent configuration must not mask a contradictory selection.
  if (typeof root !== 'string' || !path.isAbsolute(root) || root.includes('\0')) throw Error('RUNTIME_ABSOLUTE_PATH_REQUIRED');
  root = path.resolve(root);
  const home = path.join(root, 'home');
  const expected = { PI_CODING_AGENT_DIR: path.join(root, 'run/runtime/agent'), PI_OFFLINE: '1',
    HOME: home, USERPROFILE: home, PSModuleAnalysisCachePath: path.join(root, 'cache/ModuleAnalysisCache') };
  if (!env || typeof env !== 'object' || Object.keys(expected).some(key => typeof env[key] !== 'string' || env[key] !== expected[key])) {
    throw Error('PUBLIC_PREPARATION_ENVIRONMENT_DIVERGED');
  }
  // Direct metadata callers keep coordinatorPreparationInputs' physical input
  // inspection contract. Outer environment production does not call it.
  const inputs = coordinatorPreparationInputs(root);
  coordinatorCache(root);
  return inputs;
}
function workerPreparationInputs(env, ordinaryAgentDir, ambient = process.env) {
  const explicit = env.PI_CODING_AGENT_DIR;
  if (explicit !== undefined && typeof explicit !== 'string') throw Error('PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED');
  const sameMapping = ['PI_CODING_AGENT_DIR', 'HOME', 'USERPROFILE', 'APPDATA'].every(key => env[key] === ambient[key]);
  // Leave an identical ordinary environment's SDK-supported expansion alone
  // (for example a relative/tilde override). A divergent environment has no
  // public expansion contract; refuse it before directory/input inspection.
  if (explicit !== undefined && !path.isAbsolute(explicit)) {
    if (!sameMapping) throw Error('PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED');
    const agentDir = physical(ordinaryAgentDir());
    return { agentDir, authPath: path.join(agentDir, 'auth.json'), modelsPath: path.join(agentDir, 'models.json'), allowModelNetwork: false };
  }
  const root = explicit && path.dirname(path.dirname(path.dirname(path.resolve(explicit))));
  if (root && /^pi-headless-[a-f0-9-]{36}$/.test(path.basename(root)) && path.resolve(explicit) === path.join(root, 'run/runtime/agent')) {
    return validateCoordinatorEnvironment(root, env);
  }
  // The documented explicit override is sufficient. Without it, getAgentDir
  // has no env parameter: do not guess its home/platform default for another
  // environment or temporarily swap process.env to make it resolve there.
  if (!explicit && !sameMapping) throw Error('PUBLIC_AGENT_DIRECTORY_MAPPING_REQUIRED');
  const agentDir = physical(explicit || ordinaryAgentDir());
  return { agentDir, authPath: path.join(agentDir, 'auth.json'), modelsPath: path.join(agentDir, 'models.json'), allowModelNetwork: false };
}
function observeRuntime({ env = process.env, cli, reason, sourceRoot = publicLiveRoot(env) } = {}) {
  // PI_CLI_PATH/PI_RUNTIME_* describe a host, not an ordinary helper request.
  let defaultCli;
  try { defaultCli = liveCli(env); } catch { /* No default fallback; an explicit frozen selection is independently admitted below. */ }
  const selected = cli === undefined ? defaultCli : cli;
  const observation = { observedAt: new Date().toISOString(), selection: cli === undefined ? 'default-live' : 'explicit',
    cli: selected || null, liveCli: defaultCli || null, sourceRoot, piVersion: null, orchestratorVersion: null,
    revision: null, cliSha256: null, sdkSha256: null, sourceSha256: null, dependencies: null,
    frozenReason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 1000) : null, state: 'unknown', errors: [] };
  try {
    Object.assign(observation, packageInfo(selected));
    observation.sourceSha256 = sourceIdentity(sourceRoot);
    observation.revision = sourceRevision(sourceRoot, observation.sourceSha256);
    observation.orchestratorVersion = JSON.parse(fs.readFileSync(physical(path.join(sourceRoot, 'pi-orchestrator-extension/package.json')), 'utf8')).version || null;
    const same = !!defaultCli && path.relative(physical(selected), defaultCli) === '' && path.relative(physical(sourceRoot), path.resolve(publicLiveRoot(env))) === '';
    observation.state = same ? 'live' : observation.frozenReason ? 'intentional-freeze' : 'unapproved-copy';
    if (!observation.revision) observation.errors.push('source-revision-unknown');
  } catch { observation.errors.push('selected-public-artifacts-unverifiable'); }
  const safe = sanitizeWorkerValue(observation);
  if (safe.cli !== observation.cli || safe.sourceRoot !== observation.sourceRoot || safe.frozenReason !== observation.frozenReason) {
    safe.state = 'unknown'; safe.errors.push('private-provenance-refused');
  }
  return safe;
}
function unobservedRuntime() {
  return { observedAt: new Date().toISOString(), selection: 'not-admitted', cli: null, liveCli: null, sourceRoot: null,
    piVersion: null, orchestratorVersion: null, revision: null, cliSha256: null, sdkSha256: null, sourceSha256: null,
    dependencies: null, frozenReason: null, state: 'unknown', errors: ['runtime-not-admitted'] };
}
function freshnessLine(o) {
  return `Runtime freshness: ${o.state}; Pi ${o.piVersion || 'unknown'}; orchestrator ${o.orchestratorVersion || 'unknown'}; revision ${o.revision || 'unknown'}; SDK ${o.sdkSha256 || 'unknown'}; source ${o.sourceSha256 || 'unknown'}; observed ${o.observedAt}${o.frozenReason ? '; intentional freeze: ' + o.frozenReason : ''}.`;
}
function assertRuntime(o) {
  if (!o.piVersion || !o.orchestratorVersion || !o.revision || !o.cliSha256 || !o.sdkSha256 || !o.sourceSha256 || o.errors.length || !['live', 'intentional-freeze'].includes(o.state)) {
    const error = Error('RUNTIME_SELECTION_REFUSED: public executable/source provenance missing or unapproved; no fallback. ' + freshnessLine(o));
    error.runtimeFreshness = o; throw error;
  }
  return o;
}
function resolveRuntime(options) { return assertRuntime(observeRuntime(options)); }
// Stable public identity, detached from mutable observations and dependency rows.
// Observation timestamps/selection labels are deliberately not authority.
function runtimeIdentity(value) {
  const keys = ['state', 'cli', 'sourceRoot', 'piVersion', 'orchestratorVersion', 'revision', 'cliSha256', 'sdkSha256', 'sourceSha256', 'dependencies', 'frozenReason'];
  const copy = v => {
    if (Array.isArray(v)) return Object.freeze(v.map(copy));
    if (v && typeof v === 'object') return Object.freeze(Object.fromEntries(Object.keys(v).sort().map(k => [k, copy(v[k])])));
    return v;
  };
  return copy(Object.fromEntries(keys.filter(k => value?.[k] !== undefined).map(k => [k, value[k]])));
}
function sameRuntime(a, b) { return JSON.stringify(runtimeIdentity(a)) === JSON.stringify(runtimeIdentity(b)); }
function createRuntimeAuthority(cfg) {
  const admitted = cfg.runtimeFreshness;
  assertRuntime(admitted);
  if (!admitted.dependencies || typeof admitted.dependencies !== 'object' || !admitted.cli || !admitted.sourceRoot) throw Error('L2_RUNTIME_AUTHORITY_REQUIRED');
  const identity = runtimeIdentity(admitted);
  const tuple = Object.freeze(Object.fromEntries(['nodeExe', 'piCli', 'sdkEntry', 'frozenRoot', 'extension'].map(k => {
    if (typeof cfg[k] !== 'string' || !cfg[k]) throw Error('L2_RUNTIME_LAUNCH_TUPLE_REQUIRED');
    return [k, cfg[k]];
  })));
  if (tuple.piCli !== identity.cli || tuple.frozenRoot !== identity.sourceRoot) throw Error('L2_RUNTIME_TUPLE_REFUSED');
  const assertConfig = () => {
    assertRuntime(cfg.runtimeFreshness);
    if (!sameRuntime(cfg.runtimeFreshness, identity) || Object.keys(tuple).some(k => cfg[k] !== tuple[k])) throw Error('L2_RUNTIME_CONFIG_DRIFT');
  };
  const verify = (selected, command) => {
    assertConfig();
    assertRuntime(selected);
    if (!sameRuntime(selected, identity)) throw Error('L2_SELECTED_RUNTIME_REFUSED');
    if (command && (path.resolve(command.command) !== path.resolve(tuple.nodeExe) || command.launchRuntime !== 'node' || command.shell === true
      || command.argsPrefix?.length !== 1 || command.argsPrefix[0] !== tuple.piCli
      || typeof selected.executable !== 'string' || path.resolve(selected.executable) !== path.resolve(tuple.nodeExe) || selected.launchRuntime !== 'node')) throw Error('L2_SELECTED_LAUNCH_REFUSED');
  };
  return Object.freeze({ identity, assertConfig, verify });
}
// Metadata is an exact public-data boundary, not a lossy display envelope.
// The inspector bounds/guards reflection first; then refuse descriptors it
// would omit, including nested/array properties, BEFORE discarding originals.
function publicModelData(value) {
  const inspected = inspectPublication(value);
  const refuse = () => { throw Error('PUBLIC_MODEL_METADATA_REFUSED'); };
  if (inspected.incomplete) refuse(); // Includes proxies, without their traps.
  const seen = new WeakSet(), active = new WeakSet();
  const check = (node, depth = 0) => {
    if (!node || typeof node !== 'object') return;
    if (active.has(node) || depth > 64) refuse();
    if (seen.has(node)) return;
    const array = Array.isArray(node), prototype = Object.getPrototypeOf(node);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) refuse();
    const keys = Reflect.ownKeys(node);
    const length = array && Object.getOwnPropertyDescriptor(node, 'length')?.value;
    if (array && (!Number.isSafeInteger(length) || length < 0 || keys.length !== length + 1)) refuse();
    active.add(node);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      if (typeof key !== 'string' || !descriptor || !Object.hasOwn(descriptor, 'value')) refuse();
      if (array && key === 'length') continue; // The sole hidden public slot.
      if (!descriptor.enumerable || array && (!/^(?:0|[1-9][0-9]*)$/.test(key) || Number(key) >= length)) refuse();
      check(descriptor.value, depth + 1);
    }
    active.delete(node); seen.add(node);
  };
  check(value);
  // Keep original secret knowledge: never sanitize only the lossy snapshot.
  if (JSON.stringify(sanitizeWorkerValue(value)) !== JSON.stringify(inspected.data)) refuse();
  return inspected.data;
}
function publicModelMetadata(models, { setup = false } = {}) {
  models = publicModelData(models);
  // Keep unavailable named slots for independent setup checks, without
  // treating a partial current catalog as an admitted legacy catalog.
  if (setup && Array.isArray(models) && models.length === PUBLIC_IDS.length && models.includes(null)) {
    return models.map((model, index) => model === null ? null : publicModelDefinition(model, PUBLIC_IDS[index]));
  }
  const ids = metadataIds(models);
  return ids.map(id => publicModelDefinition(models.find(m => m?.id === id && m?.provider === 'openai-codex'), id));
}
function publicModelDefinition(model, id) {
    // Validate original descriptors/privacy before using an inert snapshot.
    model = publicModelData(model);
    if (!model) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    const fields = ['provider', 'id', 'name', 'type', 'api', 'baseUrl', 'reasoning', 'thinkingLevelMap', 'input', 'inputLimits', 'cost', 'promptCache', 'contextWindow', 'maxTokens', 'samplingParams', 'compat', 'headers'];
    if (Object.keys(model).some(k => !fields.includes(k)) || model.headers !== undefined) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    const record = (value, allowed) => {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    };
    if (model.thinkingLevelMap !== undefined) {
      const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
      record(model.thinkingLevelMap, levels);
      if (Object.values(model.thinkingLevelMap).some(v => v !== null && !['none', ...levels].includes(v))) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    }
    if (model.cost !== undefined) {
      const rates = ['input', 'output', 'cacheRead', 'cacheWrite'];
      record(model.cost, [...rates, 'tiers']);
      const checkRates = row => { if (rates.some(k => !Number.isFinite(row[k]) || row[k] < 0)) throw Error('PUBLIC_MODEL_METADATA_REFUSED'); };
      checkRates(model.cost);
      if (model.cost.tiers !== undefined) {
        if (!Array.isArray(model.cost.tiers) || model.cost.tiers.length > 32) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
        for (const tier of model.cost.tiers) { record(tier, [...rates, 'inputTokensAbove']); checkRates(tier); if (!Number.isSafeInteger(tier.inputTokensAbove) || tier.inputTokensAbove <= 0) throw Error('PUBLIC_MODEL_METADATA_REFUSED'); }
      }
    }
    if (model.compat !== undefined) {
      record(model.compat, ['supportsDeveloperRole', 'supportsMidConvoSystemMessages', 'sessionAffinityFormat', 'supportsLongCacheRetention', 'supportsStrictMode', 'supportsOpenAIGrammarTools', 'supportsAdditionalTools', 'supportsToolSearch', 'supportsExplicitPromptCacheMode', 'supportsMaxOutputTokens']);
      if (Object.entries(model.compat).some(([k, v]) => k === 'sessionAffinityFormat' ? !['openai', 'openai-nosession', 'openrouter'].includes(v) : typeof v !== 'boolean')) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    }
    if (model.promptCache !== undefined) {
      record(model.promptCache, ['short', 'long']);
      if (Object.values(model.promptCache).some(v => !Number.isSafeInteger(v) || v < 0)) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    }
    if (model.samplingParams !== undefined) {
      record(model.samplingParams, ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'frequency_penalty', 'presence_penalty', 'seed']);
      if (Object.values(model.samplingParams).some(v => !Number.isFinite(v))) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    }
    if (model.inputLimits !== undefined) {
      record(model.inputLimits, ['maxRequestBytes', 'images']);
      const positive = (row, except) => { if (Object.entries(row).some(([k, v]) => k !== except && (!Number.isSafeInteger(v) || v <= 0))) throw Error('PUBLIC_MODEL_METADATA_REFUSED'); };
      positive(model.inputLimits, 'images');
      if (model.inputLimits.images !== undefined) {
        const images = model.inputLimits.images;
        record(images, ['resize', 'maxPerMessage', 'maxPerRequest']); positive(images, 'resize');
        if (images.resize !== undefined) {
          record(images.resize, ['maxWidth', 'maxHeight', 'maxBytes', 'jpegQuality']); positive(images.resize, 'jpegQuality');
          if (images.resize.jpegQuality !== undefined && (!Number.isInteger(images.resize.jpegQuality) || images.resize.jpegQuality < 0 || images.resize.jpegQuality > 100)) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
        }
      }
    }
    if (!(PUBLIC_IDS.includes(id) || PREVIOUS_IDS.includes(id)) || model?.id !== id || model?.provider !== 'openai-codex') throw Error('NAMED_PUBLIC_MODEL_METADATA_REQUIRED');
    if (!model || model.api !== 'openai-codex-responses' || model.reasoning !== true || (model.thinkingLevelMap?.high !== undefined && model.thinkingLevelMap.high !== 'high')
      || typeof model.name !== 'string' || !model.name.length || model.name.length > 160
      || model.type !== undefined && (typeof model.type !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(model.type))
      || !Array.isArray(model.input) || !model.input.includes('text') || new Set(model.input).size !== model.input.length || model.input.some(v => !['text', 'image'].includes(v))
      || !Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0 || !Number.isSafeInteger(model.maxTokens) || model.maxTokens <= 0
      || !model.cost) throw Error('NAMED_PUBLIC_MODEL_METADATA_REQUIRED');
    let endpoint;
    try { endpoint = new URL(model.baseUrl); } catch { throw Error('PUBLIC_MODEL_ENDPOINT_REQUIRED'); }
    if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'chatgpt.com' || endpoint.port || !['/backend-api', '/backend-api/'].includes(endpoint.pathname) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw Error('PUBLIC_MODEL_ENDPOINT_REQUIRED');
    const result = {};
    for (const key of ['provider', 'id', 'name', 'type', 'api', 'baseUrl', 'reasoning', 'thinkingLevelMap', 'input', 'inputLimits', 'cost', 'promptCache', 'contextWindow', 'maxTokens', 'samplingParams', 'compat']) if (model[key] !== undefined) result[key] = model[key];
    const safe = sanitizeWorkerValue(result);
    if (JSON.stringify(safe) !== JSON.stringify(result) || JSON.stringify(safe).length > 65536) throw Error('PUBLIC_MODEL_METADATA_REFUSED');
    return JSON.parse(JSON.stringify(safe));
}
// Opt-in comparison uses only the inspector's inert snapshot, never raw
// toJSON/accessors/proxies after sanitation. Other tools keep their old path.
function unchangedEnvelope(value, safe) {
  try {
    const inspected = inspectPublication(value);
    return !inspected.incomplete && JSON.stringify(safe) === JSON.stringify(inspected.data);
  } catch { return false; }
}
function withFreshness(result, observation, projectError, finalize) {
  if (projectError && result.isError) { result = projectError(); observation = unobservedRuntime(); }
  const content = (result.content || []).filter(c => !(c.type === 'text' && c.text?.startsWith('Runtime freshness:')));
  const envelope = { ...result, content: [...content, { type: 'text', text: freshnessLine(observation) }], details: { ...(result.details || {}), runtimeFreshness: observation } };
  const safe = sanitizeWorkerValue(envelope);
  return finalize ? finalize(safe, unchangedEnvelope(envelope, safe)) : safe;
}
function toolBoundary(pi, name, execute, observe = observeRuntime, projectError, finalize, errorForCall) {
  const pending = new Map();
  const finish = result => {
    if (!finalize) return result;
    const safe = sanitizeWorkerValue(result);
    return finalize(safe, unchangedEnvelope(result, safe));
  };
  // Opt-in owned call context, never exception/result-supplied diagnostics.
  // Existing tools retain their original projection and exception path.
  const projected = id => errorForCall
    ? withFreshness(errorForCall(id), unobservedRuntime(), undefined, finalize)
    : withFreshness(projectError(), unobservedRuntime(), projectError, finalize);
  if (projectError) {
    // The SDK passes its result object by reference to this supported event.
    // Project in place before later session listeners/message_start. This is
    // NOT a retroactive scrub of core emitters or earlier extension handlers.
    pi.on('tool_execution_end', event => {
      if (event.toolName !== name || !event.isError) return;
      const result = event.result;
      // This same object controls the SDK's all-results batch stop decision.
      // Keep only its own boolean data fact, never getters or unsafe payloads.
      const terminate = Object.getOwnPropertyDescriptor(result, 'terminate');
      for (const key of Object.keys(result)) delete result[key];
      delete result.terminate; // Also discard a non-enumerable/accessor control.
      if ('terminate' in result) Object.setPrototypeOf(result, Object.prototype);
      Object.assign(result, projected(event.toolCallId));
      if (typeof terminate?.value === 'boolean') result.terminate = terminate.value;
      pending.delete(event.toolCallId);
    });
    pi.on('agent_end', () => pending.clear());
    pi.on('session_shutdown', () => pending.clear());
  }
  // SDK immediate validation/blocked outcomes skip afterToolCall/tool_result.
  // Its documented finalized-message transform covers those paths too.
  pi.on('message_end', event => {
    const message = event.message;
    if (message.role !== 'toolResult' || message.toolName !== name) return;
    pending.delete(message.toolCallId);
    if (projectError && message.isError) return { message: {
      role: message.role, toolName: message.toolName, toolCallId: message.toolCallId,
      timestamp: message.timestamp, ...projected(message.toolCallId),
    } };
    if (message.details?.runtimeFreshness) return finalize ? { message: { ...message, ...finish({ content: message.content, details: message.details, isError: message.isError === true }) } } : undefined;
    return { message: { ...message, ...withFreshness({ content: message.content, details: message.details }, observe(), undefined, finalize) } };
  });
  pi.on('tool_result', event => {
    if (event.toolName !== name) return;
    const saved = pending.get(event.toolCallId); pending.delete(event.toolCallId);
    if (projectError && (event.isError || saved?.isError)) return projected(event.toolCallId);
    const result = finish(saved || withFreshness({ content: event.content, details: event.details }, observe(), undefined, finalize));
    return { content: result.content, details: result.details, isError: event.isError || result.isError === true };
  });
  return async (...args) => {
    let result;
    try { result = await execute(...args); }
    catch (error) {
      result = errorForCall ? projected(args[0]) : error.toolResult || withFreshness({ isError: true, content: [{ type: 'text', text: 'TOOL_EXECUTION_REFUSED; no fallback.' }], details: { code: 'TOOL_EXECUTION_REFUSED' } }, error.runtimeFreshness || observe());
    }
    if (projectError && result.isError) result = projected(args[0]);
    result = finish(result);
    pending.set(args[0], result);
    if (result.isError) { const error = Error(result.content.filter(c => c.type === 'text').map(c => c.text).join('\n')); error.toolResult = result; throw error; }
    return result;
  };
}
module.exports = { runtimeIdentity, sameRuntime, createRuntimeAuthority, observerIdentity, coordinatorPreparationInputs, coordinatorCache, validateCoordinatorEnvironment, workerPreparationInputs, physical, publicLiveRoot, liveCli, declaredPiCli, sourceRevision, sourceIdentity, artifactHash, packageInfo, packageRoot, observeRuntime, resolveRuntime, assertRuntime, unobservedRuntime, freshnessLine, publicModelMetadata, publicModelDefinition, withFreshness, toolBoundary };
