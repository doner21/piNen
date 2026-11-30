'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
function selectedEntries(manifest) {
  const words = manifest.scripts.test.trim().split(/\s+/);
  assert.deepEqual(words.slice(0, 2), ['node', 'tests/run-isolated.cjs']);
  const entries = words.slice(2);
  assert.ok(entries.length > 0);
  assert.equal(new Set(entries).size, entries.length, 'selected entries must not repeat');
  assert.ok(entries.every(file => /^tests\/test-[a-zA-Z0-9-]+\.cjs$/.test(file)), 'unsupported test command grammar');
  return entries;
}
// Status observations are not ownership. Callers must independently qualify
// creation-bound accounting, even when every API return below is successful.
function verifyCompiler(records, expected, rawReturns) {
  const one = (values, message) => { assert.equal(values.length, 1, message); return values[0]; };
  const caller = one(records.filter(r => r.kind === 'process-entry' && r.file === 'tests/typecheck-next.cjs'), 'actual typecheck caller required');
  const entry = one(records.filter(r => r.kind === 'process-entry' && r.role === 'typescript'), 'actual compiler entry required');
  assert.equal(entry.entry, expected.entry, 'exact compiler entry required');
  assert.equal(path.resolve(expected.cwd, entry.file), expected.entry, 'compiler file/entry mismatch');
  assert.equal(entry.executable, expected.executable, 'exact compiler executable required');
  assert.ok(Number.isSafeInteger(caller.pid) && caller.pid > 0, 'valid typecheck caller required');
  assert.ok(Number.isSafeInteger(entry.pid) && entry.pid > 0, 'valid compiler PID required');
  assert.equal(entry.ppid, caller.pid, 'compiler parent must be typecheck caller');
  assert.deepEqual(Array.from(entry.args || []), Array.from(expected.args), 'exact compiler arguments required');
  const done = records.filter(r => r.kind === 'process-complete' && r.pid === entry.pid);
  assert.ok(done.length <= 1, 'duplicate compiler completion');
  for (const r of done) assert.equal(r.code, 0, 'contradictory compiler completion');
  const returned = one(records.filter(r => r.kind === 'spawn-return' && r.childPid === entry.pid), 'same-caller compiler return required');
  assert.equal(returned.pid, caller.pid, 'wrong compiler status caller');
  assert.equal(returned.status, 0, 'compiler failed or incomplete');
  assert.equal(returned.signal, null);
  assert.equal(returned.failed, false);
  assert.ok(typeof returned.attemptId === 'string' && returned.attemptId.length > 0, 'compiler attempt ID required');
  const attempt = one(records.filter(r => r.kind === 'spawn-attempt' && r.attemptId === returned.attemptId), 'unique compiler attempt required');
  assert.equal(attempt.pid, caller.pid);
  assert.equal(attempt.executable, expected.executable);
  assert.deepEqual(Array.from(attempt.args || []), [expected.entry, ...expected.args]);
  assert.equal(attempt.cwd, expected.cwd);
  assert.ok(records.indexOf(caller) < records.indexOf(attempt)
    && records.indexOf(attempt) < records.indexOf(entry)
    && records.indexOf(entry) < records.indexOf(returned), 'compiler entry/attempt/return order required');
  // The driver resolves raw attempts uniquely in physical per-caller journals.
  // Validate that binding BEFORE excluding any same-PID row as another caller:
  // malformed/contradictory potentially genuine evidence must not disappear.
  // Raw and trace attempt IDs are independent namespaces, not ownership IDs.
  const sameChild = rawReturns.filter(r => r.pid === entry.pid);
  for (const r of sameChild) {
    assert.equal(r.kind, 'raw-return');
    assert.ok(typeof r.attemptId === 'string' && r.attemptId.length > 0, 'raw compiler attempt ID required');
    assert.equal(r.attempt?.kind, 'raw-attempt');
    assert.equal(r.attempt.attemptId, r.attemptId, 'raw return/attempt binding required');
    assert.ok(Number.isSafeInteger(r.attempt.callerPid) && r.attempt.callerPid > 0, 'raw caller required');
    assert.ok(['spawnSync', 'execSync', 'execFileSync'].includes(r.attempt.api), 'raw synchronous API required');
    // Older logical consumers omit descriptive accounting markers. They are
    // not identity fields or ownership grants; reject contrary markers if sent.
    if (r.attempt.authority !== undefined) assert.equal(r.attempt.authority, 'observation-only');
    if (r.attempt.cleanup !== undefined) assert.equal(r.attempt.cleanup, 'unqualified');
    if (r.cleanup !== undefined) assert.equal(r.cleanup, 'unqualified');
    assert.ok(typeof r.journal === 'string' && path.isAbsolute(r.journal), 'raw journal required');
    assert.equal(path.resolve(r.journal), r.journal, 'canonical raw journal required');
    const journalCaller = /^raw-(\d+)-[0-9a-f-]+\.jsonl$/.exec(path.basename(r.journal));
    assert.ok(journalCaller, 'raw caller journal required');
    assert.equal(Number(journalCaller[1]), r.attempt.callerPid, 'raw journal/caller binding required');
    one(rawReturns.filter(other => other.journal === r.journal && other.attemptId === r.attemptId), 'unique raw attempt return required');
  }
  // Only authenticated different callers are unrelated. Keep every same-caller
  // candidate (even failed/wrong-API rows) so ambiguity/contradiction refuses.
  const raw = one(sameChild.filter(r => r.attempt.callerPid === caller.pid), 'independent raw compiler return required');
  assert.equal(raw.attempt?.api, 'spawnSync');
  assert.equal(raw.attempt?.callerPid, caller.pid, 'wrong raw compiler caller');
  assert.equal(raw.status, returned.status);
  assert.equal(raw.failed, false);
  return { entry, caller, raw };
}
function verifyCoverage(manifest, records, result, rawReturns = []) {
  const entries = selectedEntries(manifest);
  assert.equal(manifest.scripts.pretest, 'npm run typecheck:next');
  assert.equal(manifest.scripts['typecheck:next'], 'node tests/typecheck-next.cjs');
  assert.equal(result.code, 0, 'actual npm root must pass');
  assert.equal(result.signal, null);
  assert.equal(result.cleanup, 'qualified', 'independent generation accounting required');
  assert.ok(Number.isSafeInteger(result.npmPid) && result.npmPid > 0, 'creation-bound npm root PID required');
  const npmEntry = records.filter(record => record.kind === 'process-entry' && record.role === 'npm' && record.pid === result.npmPid);
  assert.equal(npmEntry.length, 1, 'actual npm root entry required');
  assert.deepEqual(npmEntry[0].args, ['test']);
  const launch = result.launch;
  assert.ok(launch && Number.isSafeInteger(launch.callerPid) && launch.callerPid > 0, 'actual launch caller required');
  assert.ok(path.isAbsolute(launch.executable) && path.isAbsolute(launch.cwd));
  assert.deepEqual(launch.args, [path.join(path.dirname(launch.executable), 'node_modules/npm/bin/npm-cli.js'), 'test']);
  assert.equal(npmEntry[0].entry, launch.args[0], 'exact actual npm entry required');
  assert.equal(npmEntry[0].executable, launch.executable);
  assert.equal(path.resolve(launch.cwd, npmEntry[0].file), launch.args[0]);
  // The same caller awaited the actual owned launch and supplied code/signal.
  // npm's normal explicit exit does not emit beforeExit. If observed, it must
  // still agree; never synthesize a process-complete event or infer descendants.
  const npmComplete = records.filter(record => record.kind === 'process-complete' && record.pid === result.npmPid);
  assert.ok(npmComplete.length <= 1, 'duplicate npm completion');
  for (const done of npmComplete) assert.equal(done.code, result.code);
  verifyCompiler(records, { ...result.compiler, executable: launch.executable, cwd: launch.cwd }, rawReturns);
  const completed = file => records.filter(record => record.kind === 'process-complete' && record.file === file);
  for (const [file, lifecycle] of [['tests/typecheck-next.cjs', 'typecheck:next'], ['tests/run-isolated.cjs', 'test']]) {
    const began = records.filter(record => record.kind === 'process-entry' && record.file === file
      && (file !== 'tests/run-isolated.cjs' || JSON.stringify(record.args) === JSON.stringify(entries)));
    assert.equal(began.length, 1, `${file}: actual entry required`);
    assert.equal(began[0].lifecycle, lifecycle);
    const done = completed(file).filter(record => record.pid === began[0].pid);
    assert.equal(done.length, 1, `${file}: natural completion required`);
    assert.equal(done[0].code, 0);
    assert.equal(done[0].pid, began[0].pid);
  }
  const pretestIndex = records.findIndex(record => record.kind === 'process-complete' && record.file === 'tests/typecheck-next.cjs');
  const testIndex = records.findIndex(record => record.kind === 'process-entry' && record.file === 'tests/run-isolated.cjs' && JSON.stringify(record.args) === JSON.stringify(entries));
  assert.ok(pretestIndex < testIndex, 'pretest/typecheck must finish before selected suite starts');
  const suitePid = records[testIndex].pid;
  const suiteRecords = records.filter(record => record.pid === suitePid);
  assert.deepEqual(suiteRecords.filter(record => record.kind === 'test-entry').map(record => record.file), entries, 'complete selected entrypoint order');
  assert.deepEqual(suiteRecords.filter(record => record.kind === 'test-complete').map(record => record.file), entries, 'every selected test must finish');
  for (const file of entries) {
    const start = suiteRecords.find(record => record.kind === 'test-entry' && record.file === file);
    const finish = suiteRecords.find(record => record.kind === 'test-complete' && record.file === file);
    assert.equal(finish.code, 0, file);
    assert.equal(finish.signal, null, file);
    assert.equal(finish.cleanup, 'qualified', file);
    assert.ok(start.owner && start.agent && path.dirname(start.agent) === start.owner, 'private agent owned by per-test root');
    assert.equal(start.retry.enabled, false);
    assert.equal(start.retry.provider.maxRetries, 0);
    assert.notEqual(start.agent, result.ambientAgent);
    assert.ok(Number.isSafeInteger(finish.rootPid) && finish.rootPid > 0, `${file}: creation-bound root PID required`);
    const realEntry = records.filter(record => record.kind === 'process-entry' && record.file === file && record.pid === finish.rootPid);
    assert.equal(realEntry.length, 1, `${file}: actual selected process entry`);
    assert.equal(realEntry[0].agent, start.agent);
    const rootCompletion = completed(file).filter(record => record.pid === finish.rootPid);
    assert.equal(rootCompletion.length, 1, `${file}: natural process completion`);
    assert.equal(rootCompletion[0].code, 0, file);
    const clean = records.filter(record => record.kind === 'root-removed' && record.owner === start.owner);
    assert.equal(clean.length, 1, `${file}: private storage cleanup required`);
  }
  assert.equal(result.ambientSettingsUnchanged, true, 'ambient settings bytes changed');
  assert.equal(result.ambientAuthUnchanged, true, 'ambient auth bytes changed');
  return { selected: entries.length, lifecycle: 'actual pretest/typecheck/test observed', cleanup: 'qualified' };
}
module.exports = { selectedEntries, verifyCoverage, verifyCompiler };
