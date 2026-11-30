'use strict';
// Complete unchanged launch functions with lexical I/O seams. Simulated process
// keys below are test data, NEVER real ownership or cleanup evidence.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const vm = require('node:vm'), crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { ManualClock, deferred, deny } = require('./round10-ordinary-safety.cjs');
const ROOT = path.resolve(__dirname, '../..');
function createLaunchBoundary() {
  const ts = require('typescript');
  const load = require('jiti').createJiti(__filename, { interopDefault: true, fsCache: false });
  const sub = load(path.join(ROOT, 'src/substrate.ts'));
  const judgment = load(path.join(ROOT, 'src/judgment.ts'));
  const generation = load(path.join(ROOT, 'src/process-generation.ts'));
  const clock = new ManualClock();
  function declarations(relative, names) {
    const file = path.join(ROOT, relative), text = fs.readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    return names.map(name => {
      const node = ast.statements.find(item => item.name?.text === name);
      if (!node) throw Error('PRODUCTION_DECLARATION_MISSING:' + name);
      return node.getText(ast).replace(/^export\s+/, '');
    }).join('\n');
  }
  const action = {}, timing = {};
  const actionModule = { exports: action }, timingModule = { exports: timing };
  const transpile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(transpile(fs.readFileSync(path.join(ROOT, 'src/action-evidence.ts'), 'utf8')), {
    module: actionModule, exports: action,
    require: id => id.startsWith('.') ? require(path.join(ROOT, 'src', id)) : require(id), Buffer, TextDecoder, ...clock.globals(),
  });
  vm.runInNewContext(transpile(fs.readFileSync(path.join(ROOT, 'src/command-times.ts'), 'utf8')), {
    module: timingModule, exports: timing, require: id => id === './action-evidence' ? actionModule.exports : require(id), ...clock.globals(),
  });
  function compile(relative, name, dependencies) {
    const attempt = name + 'Attempt';
    if (fs.readFileSync(path.join(ROOT, relative), 'utf8').includes(`function ${attempt}(`)) name = attempt;
    const text = declarations('src/substrate.ts', ['SubagentPhaseResultRecorder', 'isValidBoundPhaseResult', 'deepFreezeValue'])
      + '\n' + declarations(relative, [name, 'buildSubagentSystemPrompt', 'describeJsonEvent', 'extractMessageText', 'truncateWithNotice']);
    const scope = { path, os, process: { ...process, env: { ...process.env }, kill: deny('signal'), exit: deny('forced exit') },
      console, Buffer, structuredClone, createHash: crypto.createHash, randomBytes: crypto.randomBytes,
      existsSync: fs.existsSync, readFileSync: fs.readFileSync,
      atomicWriteJsonSync(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); },
      ...require(path.join(ROOT, 'src/streaming-redactor.cjs')),
      sanitizeSubagentResult: sub.sanitizeSubagentResult, isProvablyReadOnlySubagent: sub.isProvablyReadOnlySubagent,
      isNoToolInfrastructureFailure: sub.isNoToolInfrastructureFailure, isInfrastructureFailure: sub.isInfrastructureFailure,
      SubagentInfrastructureError: sub.SubagentInfrastructureError, parseProviderError: judgment.parseProviderError,
      READ_ONLY_EVIDENCE_TOOLS: sub.READ_ONLY_EVIDENCE_TOOLS,
      WorkerTerminalState: sub.WorkerTerminalState, IncompleteWorkerReportError: sub.IncompleteWorkerReportError,
      ...generation, ...timingModule.exports,
      ...load(path.join(ROOT, 'src/run-state.ts')),
      ...load(path.join(ROOT, 'src/child-launch.ts')),
      ...load(path.join(ROOT, 'src/infrastructure-retry.ts')),
      ...clock.globals(), ...dependencies };
    const context = vm.createContext(scope);
    vm.runInContext(transpile(text + `\nglobalThis.launch = ${name};`), context, { filename: relative });
    return context.launch;
  }
  async function exercise(relative, { validStartup = false, readOnly = false } = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-launch-'));
    const ready = deferred(), completed = deferred(), child = new EventEmitter(), reader = new EventEmitter();
    let captured, closed = false;
    child.pid = 44002; child.stdout = reader; child.stderr = new EventEmitter();
    child.stdin = { end() {} }; reader.close = () => {};
    child.kill = deny('signal');
    const inertTree = { schemaVersion: 1, rootPid: child.pid, members: [], status: 'unknown', unknown: ['SIMULATED_BOUNDARY_ONLY'] };
    const deps = {
      allocatePhaseEvidence: () => ({ logFile: path.join(home, 'phase.log'), resultFile: path.join(home, 'phase.result.json') }),
      appendSubagentPhaseLog: sub.appendSubagentPhaseLog, rejectLocalModelIfNeeded() {}, formatRoutedModel: () => 'fixture/route',
      workerExecutionConstraintContext: { getStore() {} }, subagentPhaseLogContext: { getStore() {} },
      resolveCompleteWorkerLaunchPrompt: async () => ({ provider: 'fixture', model: 'route', modelArgument: 'route', systemPrompt: 'fixture', toolSchemas: [], contextWindow: 10000, maxOutputTokens: 1000,
        launchCommand: { command: process.execPath, argsPrefix: [], env: {} } }),
      assertWorkerPromptFitsCapacity() {}, mkTempDir: async () => home, materializeFrozenTestAuthorizationPolicy: () => ({ file: 'inert', sha256: 'a'.repeat(64) }),
      safeFileName: value => value, writeFile: async () => {}, rm: async () => {},
      resolvePiCommand: () => ({ command: process.execPath, argsPrefix: [], env: {} }),
      WORKER_MONITOR_BOOTSTRAP_EXTENSION: 'bootstrap', WORKER_NO_OUTPUT_MONITOR_EXTENSION: 'monitor', WORKER_EXECUTION_CONSTRAINTS_EXTENSION: 'guard',
      buildWindowsEpermSpawnAttempts: (command, args, options) => [{ command, args, options }],
      emptyToolCallSummary: () => ({ total: 0, mutating: 0, byTool: {} }),
      ActionEvidenceCollector: class { observe() {} finalize() { return { entries: [] }; } },
      ProcessGenerationTracker: class { sample() {} rootClosed() {} current() { return inertTree; } },
      spawnOwnedWorker: async (command, args, options, recorder, before) => { before?.(); captured = { command, args, options }; return child; },
      activateOwnedWorker: () => { child.stderr.emit('data', Buffer.from('monitor-ready\nguard-ready\n')); ready.resolve(); }, createInterface: () => reader,
      getPiChildFirstJsonTimeoutMs: () => 300,
      isPiJsonProtocolEvent: load(path.join(ROOT, 'src/child-launch.ts')).isPiJsonProtocolEvent,
      acknowledgeNoOutputAlarm() {}, optionalString: value => typeof value === 'string' ? value : undefined,
      NO_OUTPUT_MONITOR_READY_MARKER: 'monitor-ready', NO_FORCE_KILL_GUARD_READY_MARKER: 'guard-ready',
      classifyProviderRefusal: sub.classifyProviderRefusal, isWindowsSpawnEperm: () => false,
      SubagentDetachedError: class extends Error {}, SubagentTerminalAmbiguousError: class extends Error {},
      formatSpawnFailure: error => error.message, buildWindowsEpermEvidence: () => ({}), writeWindowsEpermEvidence: async () => {},
    };
    try {
      const launch = compile(relative, relative.endsWith('index.ts') ? 'runSubagent' : 'spawnSubagent', deps);
      const options = { cwd: home, agents: new Map([['probe', { name: 'probe', tools: ['read', 'bash', 'write', 'mutation-extension'] }]]), allowLocalModel: false, readOnly,
        phaseResultFile: path.join(home, 'phase.result.json'), phaseLogFile: path.join(home, 'phase.log') };
      const pending = launch('probe', 'fixture', options).then(value => ({ value }), error => ({ error })).finally(() => completed.resolve());
      await Promise.race([ready.promise, pending.then(outcome => { throw outcome.error || Error('LAUNCH_SETTLED_BEFORE_ACTIVATION'); })]);
      reader.emit('line', JSON.stringify({ type: 'noise' })); reader.emit('line', '{ malformed json');
      if (validStartup) reader.emit('line', JSON.stringify({ type: 'agent_start' }));
      clock.advance(300);
      // Observation-only production must NOT kill. The simulated child settles
      // naturally afterwards and the launch remains accountable until close.
      reader.emit('line', JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'fixture completed' }], stopReason: 'stop' } }));
      reader.emit('line', JSON.stringify({ type: 'agent_end' }));
      closed = true; child.emit('close', 0, null);
      const outcome = await pending;
      await completed.promise;
      return { ...outcome, captured, closed, clockPending: clock.pending };
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
  return { exercise, compile, declarations, clock, sub, judgment, generation };
}
module.exports = { createLaunchBoundary };
