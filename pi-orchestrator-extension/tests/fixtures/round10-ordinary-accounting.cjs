'use strict';
// Ordinary glue only. Production ownership and the source-matched prebuilt
// observer are loaded from the owner's read-only actual worktree, never a copy.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const KEY = Symbol.for('round10.ordinary.accounting');
const ACTUAL = 'C:/Users/you/pi-orch-round10/pi-orchestrator-extension';
function physical(value) {
  const resolved = path.resolve(value);
  if (!path.isAbsolute(value)) throw Error('ACCOUNTING_ABSOLUTE_PATH_REQUIRED');
  for (let p = resolved;; p = path.dirname(p)) {
    const s = fs.lstatSync(p);
    if (s.isSymbolicLink() || s.isFile() && s.nlink !== 1) throw Error('ACCOUNTING_PHYSICAL_PATH_REQUIRED');
    if (p === path.dirname(p)) break;
  }
  if (fs.realpathSync.native(resolved) !== resolved) throw Error('ACCOUNTING_CANONICAL_PATH_REQUIRED');
  return resolved;
}
function loadProduction() {
  if (process.platform !== 'win32') throw Error('NATIVE_OWNERSHIP_UNSUPPORTED_PLATFORM');
  const root = physical(path.resolve(ACTUAL));
  const hash = createHash('sha256').update(fs.readFileSync(physical(path.join(root, 'native/windows-job-observer.cs')))).digest('hex');
  physical(path.join(root, 'native/.build', `windows-job-observer-${hash}.exe`));
  // No build, acquisition seam, observer test main(), or ownership substitution.
  const jiti = require('jiti').createJiti(__filename, { interopDefault: true, moduleCache: false, fsCache: false });
  const ownership = jiti(physical(path.join(root, 'src/worker-ownership.ts')));
  const generation = jiti(physical(path.join(root, 'src/process-generation.ts')));
  return { ...ownership, assessProcessTree: generation.assessProcessTree };
}
// Durable evidence is outside per-test settings. Only a prepared physical scratch
// can enable raw-call observation; the observation never confers ownership.
function evidenceRoot() {
  const configFile = path.resolve(__dirname, '../../../../qualification-roots.json');
  if (!fs.existsSync(configFile)) return undefined;
  const config = require('../../tools/qualification-roots.cjs');
  const scratch = physical(path.dirname(configFile));
  if (path.dirname(scratch) !== config.parent) throw Error('ACCOUNTING_SCRATCH_REQUIRED');
  const within = (a, b) => { const r = path.relative(a, b); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
  const prepared = JSON.parse(fs.readFileSync(physical(path.join(scratch, 'prepared.json')), 'utf8'));
  for (const root of [prepared.candidate, ACTUAL, config.frozen, config.inputs].map(value => physical(path.resolve(value)))) {
    if (within(root, scratch) || within(scratch, root)) throw Error('ACCOUNTING_SCRATCH_OVERLAP');
  }
  const directory = path.join(scratch, 'accounting');
  if (!fs.existsSync(directory)) fs.mkdirSync(directory);
  return physical(directory);
}
function observeRawCalls(directory) {
  const cp = require('node:child_process'), key = Symbol.for('round10.ordinary.raw-observation');
  if (globalThis[key]) return;
  directory = physical(directory);
  const file = path.join(directory, `raw-${process.pid}-${randomUUID()}.jsonl`);
  const emit = value => fs.appendFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 });
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = cp[name];
    cp[name] = function (...args) {
      const attemptId = randomUUID();
      // Pessimistic BEFORE the raw API, including synchronous throws and failures
      // without a PID. No command text/env/auth is copied into this journal.
      emit({ kind: 'raw-attempt', attemptId, api: name, callerPid: process.pid, cleanup: 'unqualified', authority: 'observation-only' });
      try {
        const result = Reflect.apply(original, this, args);
        if (name.endsWith('Sync')) {
          emit({ kind: 'raw-return', attemptId, pid: result?.pid, status: result?.status, failed: !!result?.error, cleanup: 'unqualified' });
        } else {
          result.once('spawn', () => emit({ kind: 'raw-started', attemptId, pid: result.pid, cleanup: 'unqualified' }));
          // errorMonitor observes without handling/suppressing an originally
          // unhandled child error. Failure semantics must remain unchanged.
          result.once(require('node:events').errorMonitor, () => emit({ kind: 'raw-error', attemptId, pid: result.pid, cleanup: 'unqualified' }));
          result.once('close', (code, signal) => emit({ kind: 'raw-close', attemptId, pid: result.pid, code, signal, cleanup: 'unqualified' }));
        }
        return result;
      } catch (error) {
        emit({ kind: 'raw-threw', attemptId, cleanup: 'unqualified' });
        throw error;
      }
    };
  }
  // ESM wrapper imports see the same observational delegates. All actual
  // creation/containment/settlement remains the unchanged production API.
  require('node:module').syncBuiltinESMExports();
  globalThis[key] = file;
}
function createAccountant({ production = loadProduction, record = () => {}, journalRoot } = {}) {
  let api;
  const accounting = { childPreload: __filename, record,
    // This adapter does not retroactively adopt its own process or the external
    // wrapper. Their creation was outside this interface and remains UNKNOWN.
    outside: { wrapper: 'unqualified', currentProcess: 'unqualified', reason: 'creation_precedes_adapter' },
    async launch({ executable, args, options = {}, owner, evidenceOwner, onStdout = () => {} }) {
      owner = physical(owner);
      const directory = physical(journalRoot || evidenceOwner || owner);
      const launchId = randomUUID(), file = path.join(directory, `ordinary-attempt-${launchId}.jsonl`);
      let tracker;
      const emit = event => {
        const value = { ...event, launchId };
        fs.appendFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 });
        accounting.record(value);
      };
      // The attempt exists BEFORE either the observer or worker is created.
      emit({ kind: 'launch-attempt', executable: typeof executable === 'string' ? executable : undefined, cleanup: 'unqualified' });
      const recorder = { launchId, file, attachOwnership(value) {
        if (tracker) throw Error('ACCOUNTING_DUPLICATE_TRACKER');
        tracker = value;
        emit({ kind: 'ownership-attached', tree: tracker.current() });
        tracker.onChange(() => emit({ kind: 'ownership-observation', tree: tracker.current() }));
      } };
      try {
        executable = physical(executable);
        if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw Error('ACCOUNTING_ARGUMENTS_REQUIRED');
        if (options.stdio !== undefined && options.stdio !== 'inherit') throw Error('ACCOUNTING_STDIO_UNSUPPORTED');
        if (options.timeout != null) throw Error('ACCOUNTING_DEADLINE_UNSUPPORTED');
        api ??= production();
        const env = { ...(options.env || process.env) };
        if (journalRoot) env.ROUND10_RAW_OBSERVATION = '1';
        const preload = '--require ' + JSON.stringify(__filename);
        // All Node descendants, including npm/compiler/isolated suite drivers,
        // install the same creation interface. This is not ownership by itself.
        env.NODE_OPTIONS = [env.NODE_OPTIONS, preload].filter(Boolean).join(' ');
        const child = await api.spawnOwnedWorker(executable, args, {
          ...options, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        }, recorder);
        const close = new Promise(resolve => {
          child.once('error', error => emit({ kind: 'worker-error', error: String(error), cleanup: 'unqualified' }));
          child.once('close', (code, signal) => resolve({ code, signal }));
        });
        child.stdout.on('data', bytes => { process.stdout.write(bytes); onStdout(bytes); });
        child.stderr.on('data', bytes => process.stderr.write(bytes));
        api.activateOwnedWorker(child);
        const result = await close;
        await child.ownership.ended; // observer native wait + private channel EOF
        const tree = child.ownership.current();
        const assessed = api.assessProcessTree(tree, { rows: [] });
        // No PID snapshot, root-close, or empty-job alone is cleanup proof.
        const qualified = assessed.status === 'clean' && assessed.ownership === 'windows-job-v1'
          && assessed.nativeJob?.observerEnded === true && assessed.nativeJob?.rootClosed === true
          && assessed.nativeJob?.empty === true && assessed.nativeJob?.active === 0
          && assessed.rootPid === child.pid && assessed.launchId === launchId
          && assessed.phaseId === file && !assessed.unknown.length;
        const outcome = { ...result, pid: child.pid, tree: assessed,
          cleanup: qualified ? 'qualified' : 'unqualified', scope: 'this creation-bound job and native-waited observer only',
          outside: accounting.outside };
        emit({ kind: 'launch-complete', ...outcome });
        return outcome;
      } catch (error) {
        emit({ kind: 'launch-failed', error: String(error), tree: tracker?.current(), cleanup: 'unqualified' });
        throw error;
      }
    },
  };
  return accounting;
}
function install() {
  if (!globalThis[KEY]) {
    const journalRoot = evidenceRoot();
    // Raw observation is installed only in prepared child entries, not in the
    // outer coordinator that imports the actual production acquisition API.
    globalThis[KEY] = createAccountant({ journalRoot });
  }
  return globalThis[KEY];
}
module.exports = { createAccountant, install, physical, loadProduction, evidenceRoot, observeRawCalls, ACTUAL };
// Explicit preload in wrapper/driver; NODE_OPTIONS alone is not relied upon
// across the allowlisted external environment boundary.
if (process.env.ROUND10_RAW_OBSERVATION === '1' || process.execArgv.includes(__filename)) {
  const directory = evidenceRoot();
  if (!directory) throw Error('ACCOUNTING_PREPARED_RAW_JOURNAL_REQUIRED');
  observeRawCalls(directory);
}
install();
