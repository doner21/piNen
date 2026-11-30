'use strict';
// Finite provider-free production generation -> registered helper capture ->
// real SDK request loadout. VM imports/admission/child boundary are inert;
// syntax, checked-launcher tests and their close/status are real processes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { StringDecoder } = require('node:string_decoder');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const source = path.resolve(__dirname, '../../../..');
const scripts = path.join(source, 'agent/skills/headless-orchestration/scripts');
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const SDK = 'C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\index.js';
const checked = require(path.join(scripts, 'run-node-file.cjs'));
const deny = () => { throw Error('UNADMITTED_CAPABILITY'); };
function physical(p) {
  assert.equal(typeof p, 'string'); assert.equal(path.resolve(p), p);
  let at = path.parse(p).root;
  for (const part of p.slice(at.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part); const s = fs.lstatSync(at);
    assert.equal(s.isSymbolicLink(), false); if (s.isFile()) assert.equal(s.nlink, 1);
  }
  assert.equal(fs.realpathSync.native(p), p); return p;
}
function put(file, bytes) { fs.writeFileSync(file, bytes, { flag: 'wx', encoding: 'utf8' }); }
function mkdir(dir) { fs.mkdirSync(dir); return physical(dir); }
function environment(dir) {
  for (const name of ['home', 'profile', 'appdata', 'temp', 'cache']) mkdir(path.join(dir, name));
  return { SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\you\\AppData\\Local', HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'profile'),
    APPDATA: path.join(dir, 'appdata'), TEMP: path.join(dir, 'temp'), TMP: path.join(dir, 'temp'), TMPDIR: path.join(dir, 'temp'),
    XDG_CACHE_HOME: path.join(dir, 'cache'), npm_config_cache: path.join(dir, 'cache'),
    PSModuleAnalysisCachePath: path.join(dir, 'cache', 'ps-analysis'),
    PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
    LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };
}
function diagnostic() { return { setStep() {}, fail() {}, emit() {}, event() {}, snapshot: () => ({ count: 0 }) }; }
function importsOff(text) { return text.replace(/^import .*;\r?\n/gm, ''); }
const expected = { planner: ['read', 'bash', 'grep', 'find', 'ls'], coder: ['read', 'bash', 'edit', 'write'], reviewer: ['read', 'bash', 'grep', 'find', 'ls'] };
const brief = 'COMPLETE immutable owner brief\nwrite only selected candidate files; evidence read-only.\nHIGH; no fallback; no install; no provider requests.\nUnicode ✓, quote " and backslash \\ remain intact.\nEND ORIGINAL OWNER BRIEF';
async function generated(text, root) {
  const run = mkdir(path.join(root, 'generation-' + randomUUID()));
  const request = { runDir: run, launchId: randomUUID(), level: 2, cwd: source, sourceRoot: source,
    writeSet: ['agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs', 'agent/skills/headless-orchestration/tests/l2-role-tooling.test.cjs'], evidenceRoots: [scripts], task: brief };
  const requestFile = path.join(run, 'request.json'); put(requestFile, JSON.stringify(request));
  const runtime = { cli: path.join(path.dirname(SDK), 'cli.js'), packageRoot: path.dirname(path.dirname(SDK)), state: 'fixture-no-admission' };
  const library = {
    physical, resolveRuntime: () => runtime, publicModelMetadata: x => x,
    coordinatorPreparationInputs: () => ({ agentDir: path.join(run, 'run/runtime/agent') }),
    validateCoordinatorEnvironment() {}, createDiagnosticAuthority: () => undefined,
    createCapture: diagnostic, sanitizeWorkerValue: x => x
  };
  const contract = fs.readFileSync(path.join(scripts, 'l2-helper-request-contract.mjs'), 'utf8').replace('export const', 'const');
  text = importsOff(text).replace("const require = createRequire(import.meta.url);", '')
    .replace(/export /g, '').replace(/^if \(process\.argv\[1\].*$/m, '')
    .replace("await import(pathToFileURL(path.join(scripts, 'launch.mjs')).href)", 'launchBoundary');
  const context = vm.createContext({ fs, path, performance, Buffer,
    require: () => library, startupOutput: () => run, startupFailure: () => ({ code: 'INERT_FAILURE' }),
    process: { pid: process.pid, execPath: NODE, argv: [], env: {}, stdout: { write() {} }, stderr: { write() {} } },
    launchBoundary: { childEnvironment: () => ({}), admitSharedSelection: deny, validateSharedRuntime: deny, startPreparedHost: deny } });
  vm.runInContext(contract + '\n' + text + '\nglobalThis.prepare = prepareCoordinator;', context);
  let host;
  await context.prepare(requestFile, { selection: async () => 'INERT-NONAUTH-SELECTION', admit: async () => {},
    loadMetadataSdk: async () => ({ ModelRuntime: { create: async () => ({ getModel: (_p, id) => ({ id }) }) } }),
    startHost: (_file, cfg) => { host = cfg; } });
  assert.ok(host, 'actual preparation must reach inert host boundary');
  assert.equal(fs.existsSync(path.join(run, 'failed.json')), false);
  assert.equal(fs.readFileSync(path.join(run, 'run/task.md'), 'utf8'), brief);
  const roles = Object.fromEntries(Object.keys(expected).map(name => [name, JSON.parse(fs.readFileSync(path.join(run, 'run/runtime/agent/agents', name + '.json'), 'utf8'))]));
  return { roles, agentDir: path.join(run, 'run/runtime/agent'), request };
}
function guardFor(request, name) {
  // Entire production scope/dispatch guard; admission is inert. Reviewer seed
  // is ONLY a role-admission seam, not a claim of writer execution or PASS.
  const text = fs.readFileSync(path.join(scripts, 'coordinator-l2-host.mjs'), 'utf8');
  const code = text.slice(text.indexOf('export function createL2Guard'), text.indexOf('// Separate observational state:')).replace('export function', 'function');
  const context = vm.createContext({ fs, path, physical, sanitizeWorkerValue: x => x });
  vm.runInContext(code + '\nglobalThis.make = createL2Guard;', context);
  const guard = context.make(request, { beforeDispatch: async () => {}, readTask: () => brief });
  if (name === 'reviewer') guard.state.succeeded.add('coder');
  return guard;
}
async function registeredCapture(generation, name) {
  let captured;
  // No real helper started: capture its real argv/stdin, then emit a negative
  // close. Never turn this inert boundary into positive execution evidence.
  function inertSpawn(command, argv, options) {
    captured = { command, argv: [...argv], options, stdin: '' };
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = new EventEmitter(); child.stdin.write = s => { captured.stdin += s; };
    child.stdin.end = () => queueMicrotask(() => { child.emit('exit', 1); child.emit('close', 1); });
    return child;
  }
  const runtime = { state: 'inert', cli: 'PUBLIC-CLI-NOT-EXECUTED', sourceRoot: source };
  const libraries = {
    observeRuntime: () => runtime, resolveRuntime: () => runtime, freshnessLine: () => '',
    withFreshness: x => x, toolBoundary: (_pi, _name, fn) => fn,
    createCapture: diagnostic, sanitizeWorkerValue: x => x, sanitizeWorkerText: x => x
  };
  const Type = new Proxy({}, { get: () => () => ({}) });
  let text = importsOff(fs.readFileSync(path.join(source, 'agent/extensions/subagent.ts'), 'utf8'))
    .replace('const publicRequire = createRequire(import.meta.url);', '')
    .replace('export default function', 'function').replace('export function', 'function');
  text = stripTypeScriptTypes(text);
  const context = vm.createContext({ spawn: inertSpawn, StringDecoder, ...fs, join: path.join, Type,
    getAgentDir: () => generation.agentDir, publicRequire: () => libraries, randomUUID, queueMicrotask,
    process: { env: {} }, Buffer, killOwnedProcessTree: deny,
    resolvePiChildCommand: () => ({ command: NODE, argsPrefix: [runtime.cli], env: {}, runtimeFreshness: runtime }) });
  vm.runInContext(text + '\nglobalThis.register = subagentExtension;', context);
  let registered; const bus = new EventEmitter();
  context.register({ events: bus, registerTool: tool => { registered = tool; }, registerCommand() {} });
  assert.equal(registered.name, 'subagent');
  const handlers = new Map();
  const guard = guardFor(generation.request, name);
  guard.factory({ events: bus, on: (event, handler) => handlers.set(event, handler) });
  const params = { agent: name, task: 'Role task only; not a tooling workaround.', provider: 'openai-codex', model: generation.roles[name].model, thinkingLevel: 'high' };
  assert.equal(await handlers.get('tool_call')({ toolName: 'subagent', toolCallId: name, input: params }), undefined);
  const result = await registered.execute(name, params, undefined, undefined, { cwd: source, mode: 'json' });
  assert.equal(result.isError, true, 'inert child boundary must never certify execution');
  assert.ok(captured); assert.equal(captured.options.windowsHide, true);
  assert.equal(captured.options.shell, false);
  assert.ok(captured.stdin.includes(brief));
  assert.ok(captured.stdin.includes(JSON.stringify({ cwd: source, writeSet: generation.request.writeSet, evidenceRoots: [scripts] })));
  assert.equal(captured.argv[captured.argv.indexOf('--tools') + 1], expected[name].join(','));
  assert.equal(captured.argv[captured.argv.indexOf('--append-system-prompt') + 1], generation.roles[name].systemPrompt);
  assert.equal(captured.argv[captured.argv.indexOf('--thinking') + 1], 'high');
  return captured;
}
function contract(prompt, name) {
  assert.ok(prompt.includes(`Standard helper tooling (${name}): visible tools: ${expected[name].join(', ')}.`), 'DELIVERY_OMISSION');
  for (const fragment of ['run-node-file.cjs', 'read/printf', '--check <whole-copy.cjs>', 'argv DATA', 'no arbitrary test argv', 'Git Bash', 'offline supplies neither', 'PSModuleAnalysisCachePath', 'NONAUTH', 'DEVNULL', 'noninherited', 'schemaVersion 1', 'spawnerror/setupError null', 'joined/testPassed true', 'no call attempted', 'UNKNOWN']) assert.ok(prompt.includes(fragment), fragment);
  assert.ok(prompt.includes(name === 'coder' ? 'Coder may write/edit only' : 'No write/edit tools.'));
}
async function sdkLoadout(sdk, capture, name, mustDeliver) {
  const tools = capture.argv[capture.argv.indexOf('--tools') + 1].split(',');
  const append = capture.argv[capture.argv.indexOf('--append-system-prompt') + 1];
  // Public ResourceLoader full-control API: no discovery or private stores.
  const resourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime: sdk.createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => undefined, getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [append], getAppendSystemPromptSources: () => [], extendResources() {}, reload: async () => {}
  };
  const model = { provider: 'fixture', id: 'offline', api: 'offline', name: 'offline', reasoning: false, input: ['text'], contextWindow: 100000, maxTokens: 1000 };
  // Inert SDK auth-admission seam for the fixture provider only; no store IO.
  const modelRuntime = new Proxy({}, { get: (_t, key) => key === 'getModel' ? () => model : key === 'hasConfiguredAuth' ? provider => { assert.equal(provider, 'fixture'); return true; } : ['getAll', 'getAvailable'].includes(key) ? () => [] : () => { throw Error('MODEL_RUNTIME_ACCESS_DENIED:' + String(key)); } });
  const { session } = await sdk.createAgentSession({ cwd: source, agentDir: process.env.PI_CODING_AGENT_DIR,
    model, modelRuntime, tools, resourceLoader, sessionManager: sdk.SessionManager.inMemory(source),
    settingsManager: sdk.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0 }, cacheWarming: 'off' }) });
  try {
    await session.bindExtensions({ mode: 'json' });
    assert.deepEqual(session.getActiveToolNames(), tools);
    session.setActiveToolsByName([...new Set([...tools, 'write', 'subagent', 'node'])]);
    assert.deepEqual(session.getActiveToolNames(), tools, 'SDK allowlist must not expand');
    let loadout;
    session.agent.streamFunction = (_model, context) => {
      loadout = context;
      const message = { role: 'assistant', api: 'offline', provider: 'fixture', model: 'offline', timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', content: [{ type: 'text', text: 'Inert SDK request boundary only.' }] };
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: 'stop', message }; }, result: async () => message };
    };
    await session.prompt(capture.stdin);
    assert.ok(loadout);
    // Current SDK declares tools in transcript system deltas, not context.tools.
    const requestTools = new Map();
    for (const message of loadout.messages) if (message.role === 'system') {
      if (message.replace) requestTools.clear();
      for (const removed of message.toolsRemoved || []) requestTools.delete(typeof removed === 'string' ? removed : removed.name);
      for (const added of message.toolsAdded || []) requestTools.set(added.name, added);
    }
    assert.deepEqual([...requestTools.keys()], tools, 'actual request transcript tool loadout');
    const wire = JSON.stringify(loadout);
    assert.ok(wire.includes(JSON.stringify(brief).slice(1, -1)), 'complete owner brief at request seam');
    assert.ok(session.systemPrompt.includes(append), 'complete role addendum delivered');
    assert.ok(wire.includes(JSON.stringify(append).slice(1, -1)), 'complete role addendum at actual request seam');
    if (mustDeliver) contract(session.systemPrompt, name);
    return session.systemPrompt;
  } finally { session.dispose(); }
}
async function main() {
  assert.equal(process.platform, 'win32'); assert.equal(process.execPath, NODE);
  assert.equal(process.argv.length, 2, 'no test argv required or accepted');
  physical(source);
  const parent = physical(process.env.TEMP);
  assert.equal(checked.overlaps(parent, source), false);
  assert.equal(checked.overlaps(parent, 'C:\\Users\\you\\.pi'), false);
  assert.deepEqual(fs.readdirSync(parent), [], 'bootstrap must supply fresh empty external TEMP');
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CACHE_HOME', 'npm_config_cache']) {
    const dir = physical(process.env[key]);
    assert.equal(checked.overlaps(dir, source), false);
    assert.equal(checked.overlaps(dir, 'C:\\Users\\you\\.pi'), false);
  }
  assert.ok(path.isAbsolute(process.env.PSModuleAnalysisCachePath)); physical(path.dirname(process.env.PSModuleAnalysisCachePath));
  assert.equal(path.dirname(process.env.PSModuleAnalysisCachePath), process.env.XDG_CACHE_HOME);
  const root = mkdir(path.join(parent, 'role-tooling-' + randomUUID()));
  process.env.PI_CODING_AGENT_DIR = mkdir(path.join(root, 'sdk-agent'));
  globalThis.fetch = deny;
  const sdk = await import(pathToFileURL(SDK).href);
  const current = fs.readFileSync(path.join(scripts, 'prepare-coordinator.mjs'), 'utf8');
  const results = { root, baseline: 'not supplied', roles: [], children: [] };
  if (process.env.OWNER858_BEFOREIMAGE) {
    const before = physical(process.env.OWNER858_BEFOREIMAGE);
    assert.equal(checked.overlaps(before, source), false);
    const generation = await generated(fs.readFileSync(before, 'utf8'), root);
    const capture = await registeredCapture(generation, 'reviewer');
    await assert.rejects(sdkLoadout(sdk, capture, 'reviewer', true), /DELIVERY_OMISSION/);
    results.baseline = 'RED: original generated reviewer -> registered argv/stdin -> real SDK request lacks contract';
    console.log(results.baseline);
  }
  const generation = await generated(current, root);
  for (const name of Object.keys(expected)) {
    assert.deepEqual(generation.roles[name].tools, expected[name]);
    contract(generation.roles[name].systemPrompt, name);
    const capture = await registeredCapture(generation, name);
    await sdkLoadout(sdk, capture, name, true);
    results.roles.push(name);
  }
  console.log('GREEN generation -> ordinary JSON role load/registered argv+stdin -> actual SDK allowlist/request loadout; complete owner scope/brief');
  // Approved bootstrap operations behind ordinary read/bash only. No write/edit,
  // search tools, cp, generated JS wrappers, providers or native ownership IO.
  const fixture = mkdir(path.join(root, 'tests'));
  const codeDir = mkdir(path.join(root, 'checked-code'));
  const copy = path.join(codeDir, 'run-node-file.cjs');
  const q = s => "'" + s.replaceAll("'", "'\\''") + "'";
  async function child(id, executable, argv) {
    const dir = mkdir(path.join(root, id)); const env = environment(dir);
    const out = fs.openSync(path.join(dir, 'stdout.txt'), 'wx');
    const err = fs.openSync(path.join(dir, 'stderr.txt'), 'wx');
    const r = { id, started: false, pid: null, spawnerror: null, closecode: null, signal: null, joined: false };
    try {
      const c = spawn(executable, argv, { cwd: fixture, env, shell: false, windowsHide: true, detached: false, stdio: ['ignore', out, err] });
      await new Promise(resolve => { c.once('spawn', () => { r.started = true; r.pid = c.pid; }); c.once('error', e => { r.spawnerror = e.code; });
        c.once('close', (code, signal) => { r.closecode = code; r.signal = signal; r.joined = true; resolve(); }); });
    } finally { fs.closeSync(out); fs.closeSync(err); }
    for (const fd of [out, err]) assert.throws(() => fs.fstatSync(fd));
    assert.equal(r.started, true); assert.ok(r.pid > 0); assert.equal(r.spawnerror, null); assert.equal(r.signal, null); assert.equal(r.joined, true);
    results.children.push(r); return r;
  }
  let bashIndex = 0;
  const bash = sdk.createBashTool(fixture, { exposeSessionEnvironment: false, operations: { exec: async (command, _cwd, options) => {
    assert.equal(options.timeout, undefined); assert.equal(options.signal, undefined);
    const r = await child('bash-' + (++bashIndex), 'C:\\Program Files\\Git\\bin\\bash.exe', ['--noprofile', '--norc', '-c', command]);
    return { exitCode: r.closecode };
  } } });
  const read = sdk.createReadTool(fixture);
  const codeRead = await read.execute('read-code', { path: path.join(scripts, 'run-node-file.cjs') });
  assert.ok(codeRead.content.some(c => c.text?.includes('module.exports')));
  const plainCopy = 'set -o noclobber; while IFS= read -r line || [[ -n "$line" ]]; do printf \'%s\\n\' "$line"; done < ' + q(path.join(scripts, 'run-node-file.cjs')) + ' > ' + q(copy);
  await bash.execute('copy', { command: plainCopy });
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(path.join(scripts, 'run-node-file.cjs')));
  const malformed = path.join(fixture, 'malformed-copy.cjs');
  // Whole-copy corruption is syntax-only RED; never executed as a launcher.
  put(malformed, fs.readFileSync(copy, 'utf8') + "\nconst malformedCopy = '\\';\n");
  const syntaxRed = await child('syntax-red', NODE, ['--check', malformed]); assert.notEqual(syntaxRed.closecode, 0);
  await bash.execute('whole-file-check', { command: 'exec ' + q(NODE) + ' --check ' + q(copy) });
  const good = path.join(fixture, 'success.cjs'), bad = path.join(fixture, 'failure.cjs');
  put(good, "'use strict';\nconst a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path');\na.equal(process.argv.length,2);a.equal(fs.readFileSync(0,'utf8'),'');\nfor(const k of Object.keys(process.env))a.ok(!/^(PI_|NODE_OPTIONS$|NODE_PATH$|.*TOKEN|.*SECRET|.*PASSWORD|.*CREDENTIAL)/i.test(k));\nfor(const k of ['HOME','USERPROFILE','APPDATA','TEMP','TMP','TMPDIR','XDG_CACHE_HOME','npm_config_cache']){a.ok(p.isAbsolute(process.env[k]));a.deepEqual(fs.readdirSync(process.env[k]),[]);}\na.ok(p.isAbsolute(process.env.PSModuleAnalysisCachePath));a.equal(p.dirname(process.env.PSModuleAnalysisCachePath),process.env.XDG_CACHE_HOME);a.equal(fs.existsSync(process.env.PSModuleAnalysisCachePath),false);\na.equal(process.env.LOCALAPPDATA,p.normalize('C:/Users/you/AppData/Local'));a.equal(process.env.ProgramFiles,p.normalize('C:/Program Files'));\nfor(const d of ['C:/Program Files/Git/bin','C:/Program Files/Git/cmd'])a.ok(process.env.PATH.split(';').includes(p.normalize(d)));\nconsole.log('UTF-8 ✓');\n");
  put(bad, "'use strict';\nrequire('node:assert/strict').equal(1,2);\n");
  const args = (file, id, output = path.join(root, id), evidence = []) => [fixture, source, file, output, id, ...evidence];
  await bash.execute('checked-noarg', { command: 'exec ' + [NODE, copy, ...args(good, 'reviewer-success')].map(q).join(' ') });
  const helper = require(copy);
  const passFile = path.join(root, 'reviewer-success/result.json');
  const statusRead = await read.execute('read-result', { path: passFile });
  assert.ok(statusRead.content.some(c => c.text?.includes('schemaVersion')));
  assert.equal(helper.consume(passFile, 'reviewer-success'), true);
  const pass = JSON.parse(fs.readFileSync(passFile, 'utf8')); results.success = pass;
  let captured;
  const direct = await helper.run(args(good, 'success'), call => { captured = call; });
  assert.equal(helper.accepted(direct, 'success'), true);
  assert.equal(captured.executable, NODE); assert.deepEqual(captured.argv, [good]);
  assert.equal(captured.options.windowsHide, true); assert.equal(captured.options.shell, false); assert.equal(captured.options.stdio[0], 'ignore');
  for (const fd of captured.options.stdio.slice(1)) assert.throws(() => fs.fstatSync(fd));
  const failed = await helper.run(args(bad, 'failure')); assert.ok(failed.started && failed.joined && failed.closecode !== 0); assert.equal(helper.accepted(failed, 'failure'), false);
  const absent = await helper.run(args(good, 'missing-executable'), 'absent'); assert.equal(absent.started, false); assert.equal(absent.spawnerror, 'ENOENT'); assert.equal(absent.joined, true); assert.equal(helper.accepted(absent, 'missing-executable'), false);
  let descriptors;
  const setup = await helper.run(args(good, 'setup-error'), call => { descriptors = call.options.stdio.slice(1); throw Error('inert setup refusal'); });
  assert.equal(setup.setupError, 'TOOLING_ERROR'); assert.equal(setup.started, false); assert.equal(helper.accepted(setup, 'setup-error'), false);
  for (const fd of descriptors) assert.throws(() => fs.fstatSync(fd));
  await bash.execute('wrapper-failing-test', { command: 'exec ' + [NODE, copy, ...args(bad, 'wrapped-failure')].map(q).join(' ') });
  assert.equal(helper.consume(path.join(root, 'wrapped-failure/result.json'), 'wrapped-failure'), false);
  assert.equal(helper.consume(path.join(root, 'absent.json'), 'absent'), false);
  const badJson = path.join(root, 'malformed.json'); put(badJson, '{'); assert.equal(helper.consume(badJson, 'malformed'), false);
  for (const change of [{ schemaVersion: 2 }, { launchId: 'wrong' }, { pid: 0 }, { pid: 1.5 }, { started: false }, { joined: false }, { signal: 'SIGTERM' }, { closecode: 1 }, { spawnerror: 'ENOENT' }, { setupError: 'TOOLING_ERROR' }, { testPassed: false }]) assert.equal(helper.accepted({ ...pass, ...change }, 'reviewer-success'), false);
  const evidence = mkdir(path.join(root, 'evidence'));
  const before = fs.readdirSync(root).sort();
  for (const a of [args(good, 'success'), args(good, 'tests', fixture), args(good, path.basename(root), root),
    args(good, 'under-source', path.join(source, 'under-source')), args(good, 'under-code', path.join(codeDir, 'under-code')),
    args(good, 'traversal', root + '\\tests\\..\\traversal'), args(good, 'under-evidence', path.join(evidence, 'under-evidence'), [evidence]),
    args(good, path.basename(root), root, [evidence]), ['relative', ...args(good, 'relative').slice(1)]]) await assert.rejects(helper.run(a));
  assert.deepEqual(fs.readdirSync(root).sort(), before);
  results.failure = failed; results.spawnerror = absent; results.setupError = setup;
  results.directSuccess = direct;
  results.naturalClosure = 'Real children closed naturally; fixed fixtures spawn no descendants. No process census or native observer invoked; no whole-tree attestation.';
  put(path.join(root, 'summary.json'), JSON.stringify(results, null, 2) + '\n');
  console.log('GREEN reviewer READ+BASH-only unchanged plain copy, wholefilecheck, real no-arg CJS success/failure; malformedcopy RED; strict status/path/env/descriptors; natural closes');
  console.log('SUMMARY ' + path.join(root, 'summary.json'));
}
main().catch(error => { process.stderr.write(JSON.stringify({ testFailure: 'ASSERTION_OR_SETUP', detail: String(error.message).slice(0, 500) }) + '\n'); process.exitCode = 1; });
