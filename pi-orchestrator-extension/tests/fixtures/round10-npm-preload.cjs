'use strict';
// Observation only: does not replace npm, tsc, a selected test, or process APIs.
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const trace = process.env.ROUND10_NPM_PROOF;
if (!trace || !path.isAbsolute(trace)) throw Error('NPM_PROOF_ABSOLUTE_TRACE_REQUIRED');
for (let p = trace;; p = path.dirname(p)) {
  const stat = fs.lstatSync(p);
  if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw Error('NPM_PROOF_PHYSICAL_TRACE_REQUIRED');
  if (p === path.dirname(p)) break;
}
if (fs.realpathSync.native(trace) !== path.resolve(trace)) throw Error('NPM_PROOF_CANONICAL_TRACE_REQUIRED');
const file = path.resolve(process.argv[1] || ROOT);
const relative = path.relative(ROOT, file).replaceAll('\\', '/');
const role = path.basename(file) === 'npm-cli.js' ? 'npm' : /[\\/]typescript[\\/](?:lib[\\/]_?tsc\.js|bin[\\/]tsc)$/.test(file) ? 'typescript' : undefined;
const output = path.join(trace, `${process.pid}.jsonl`);
function record(value) {
  fs.appendFileSync(output, JSON.stringify({ ...value, pid: process.pid, at: new Date().toISOString(), tick: process.hrtime.bigint().toString() }) + '\n');
}
record({ kind: 'process-entry', file: relative, entry: file, executable: process.execPath, ppid: process.ppid, role, lifecycle: process.env.npm_lifecycle_event,
  agent: process.env.PI_CODING_AGENT_DIR, args: process.argv.slice(2) });
const accounting = require('./round10-ordinary-accounting.cjs').install();
if (accounting) {
  const previous = accounting.record;
  accounting.record = event => { previous?.(event); record(event); };
}
// Observe the actual typecheck caller's API return, including explicit-exit
// CLIs which do not emit beforeExit. Never a replacement or ownership grant.
if (relative === 'tests/typecheck-next.cjs') {
  const cp = require('node:child_process'), original = cp.spawnSync;
  cp.spawnSync = function(executable, args, options) {
    const attemptId = require('node:crypto').randomUUID();
    record({ kind: 'spawn-attempt', attemptId, executable, args, cwd: options?.cwd || process.cwd() });
    const result = Reflect.apply(original, this, arguments);
    record({ kind: 'spawn-return', attemptId, childPid: result.pid, status: result.status, signal: result.signal, failed: !!result.error });
    return result;
  };
  require('node:module').syncBuiltinESMExports();
}
process.once('beforeExit', code => record({ kind: 'process-complete', file: relative, role, code: process.exitCode || code }));
