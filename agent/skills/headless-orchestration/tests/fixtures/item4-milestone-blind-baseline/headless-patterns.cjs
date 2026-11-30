'use strict';
// Code-owned L2 policy only. Execution, runtime and ownership stay in the host.
const path = require('node:path');
const { fileMatchesWriteSet, isWindowsReservedDevicePath } = require('../../../pi-orchestrator-extension/src/write-scope.cjs');
const PATTERN_CONTRACT = 'l2-review-only-v1';
const NAME = 'review-only-v1';
const SMOKE_CONTRACT = 'l2-smoke-v1';
const SMOKE = 'smoke-v1';
const smokeRegistry = Object.freeze({ 'review-only-contract': Object.freeze({ operation: 'pi-test-node-file', test: 'agent/skills/headless-orchestration/tests/item4-review-only.test.cjs' }) });
const smokeOperations = names => names.map(name => Object.freeze({ name, ...smokeRegistry[name] }));
const reviewer = Object.freeze({ agent: 'reviewer', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high' });
const fail = () => { throw Error('REVIEW_ONLY_CONTRACT_REFUSED'); };
const keys = (v, required, optional = []) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || required.some(k => !Object.hasOwn(v, k))
    || Reflect.ownKeys(v).some(k => typeof k !== 'string' || ![...required, ...optional].includes(k))) fail();
};
const text = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !s.includes('\0');
function relative(p) {
  return text(p, 4096) && !path.isAbsolute(p) && !/^[a-z]:/i.test(p) && !/[\\:*?\[\]\x00-\x1f]/.test(p)
    && p.split('/').every(s => s && s !== '.' && s !== '..') && !isWindowsReservedDevicePath(p, 'win32');
}
function within(root, file) {
  const r = path.relative(root, file);
  return r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
}
function scopedReference(p, input) {
  if (relative(p)) return fileMatchesWriteSet(p, input.writeSet, input.cwd);
  return text(p, 4096) && path.isAbsolute(p) && path.resolve(p) === p && !/[\x00-\x1f*?]/.test(p)
    && Array.isArray(input.evidenceRoots) && input.evidenceRoots.some(root => within(root, p));
}
function resolvePattern(input, { internal = false } = {}) {
  if (input.pattern === undefined) {
    if (Object.hasOwn(input, 'reviewChecks') || Object.hasOwn(input, 'smokeChecks')) fail();
    return null;
  }
  if (input.pattern === SMOKE) {
    if (input.level !== 2 || input.action !== undefined && !['launch', 'dry-run'].includes(input.action)
      || ['plan', 'reviewChecks', 'fixtureWrites', 'testWrites'].some(k => Object.hasOwn(input, k))
      || !internal && Object.hasOwn(input, 'requestedHelpers')
      || !Array.isArray(input.writeSet) || !input.writeSet.length || !input.writeSet.every(p => text(p, 4096))
      || !Array.isArray(input.smokeChecks) || !input.smokeChecks.length || input.smokeChecks.length > 4
      || new Set(input.smokeChecks).size !== input.smokeChecks.length
      || !input.smokeChecks.every(name => typeof name === 'string' && Object.hasOwn(smokeRegistry, name)
        && fileMatchesWriteSet(smokeRegistry[name].test, input.writeSet, input.cwd))) fail();
    return Object.freeze({ pattern: SMOKE, smokeChecks: Object.freeze([...input.smokeChecks]), helpers: Object.freeze([reviewer]) });
  }
  if (Object.hasOwn(input, 'smokeChecks')) fail();
  if (input.pattern !== NAME || input.level !== 2 || Object.hasOwn(input, 'plan')
    || !internal && Object.hasOwn(input, 'requestedHelpers')
    || !Array.isArray(input.writeSet) || !input.writeSet.length || !input.writeSet.every(p => text(p, 4096))
    || !Array.isArray(input.reviewChecks) || input.reviewChecks.length < 1 || input.reviewChecks.length > 32) fail();
  const ids = new Set(), tests = new Set();
  const checks = input.reviewChecks.map(c => {
    keys(c, ['id', 'requirement', 'references'], ['test']);
    if (!text(c.id, 64) || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(c.id) || ids.has(c.id)
      || !text(c.requirement, 4096) || !Array.isArray(c.references) || !c.references.length || c.references.length > 16
      || new Set(c.references).size !== c.references.length || !c.references.every(p => scopedReference(p, input))) fail();
    ids.add(c.id);
    if (Object.hasOwn(c, 'test')) {
      if (!relative(c.test) || !c.test.endsWith('.cjs') || !fileMatchesWriteSet(c.test, input.writeSet, input.cwd)) fail();
      tests.add(c.test);
    }
    return Object.freeze({ id: c.id, requirement: c.requirement, references: Object.freeze([...c.references]), ...(c.test === undefined ? {} : { test: c.test }) });
  });
  if (tests.size > 4 || JSON.stringify(checks).length > 32768) fail();
  return Object.freeze({ pattern: NAME, reviewChecks: Object.freeze(checks), helpers: Object.freeze([reviewer]) });
}
function reviewTask(originalTask, boundary, checks) {
  return 'Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): ' + JSON.stringify(boundary)
    + '\nComplete original owner brief:\n' + originalTask
    + '\nNamed independent review-only-v1 (not blind review). No planner/writer, history or coordinator role prose is input authority. No write/edit; one fresh reviewer, no retry/fallback/replay.\n'
    + 'Caller-supplied checked requirements and compact references (cannot replace owner acceptance):\n' + JSON.stringify(checks)
    + '\nIndependently inspect every requirement; invoke each distinct required test using the bound standard bash adapter on its absolute workspace path. Missing/failed/UNKNOWN required behavior cannot PASS. Zero required tests grants no operation-success claim.\n'
    + 'Return ONLY one JSON object with exact keys: {"schemaVersion":1,"verdict":"PASS|FAIL","findings":[{"checkId":"admitted ID","verdict":"PASS|FAIL","reason":"nonempty concrete assessment","citations":["scoped path:line or qualified operation reference"]}]}. Exactly one finding per check, no extra keys, duplicate JSON keys, prose or fences. Root PASS requires all findings PASS. Semantic FAIL is terminal. SDK settlement and parent whole-launch closure are separate.';
}
// Full JSON grammar is checked by JSON.parse; this bounded token walk additionally
// rejects duplicate decoded keys (including escaped spellings), never extracts prose.
function strictJSON(source) {
  if (!text(source, 65536)) fail();
  const value = JSON.parse(source), tokens = source.match(/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g);
  let i = 0;
  function walk(depth) {
    if (depth > 16) fail();
    const t = tokens[i++];
    if (t === '{') {
      const seen = new Set();
      if (tokens[i] !== '}') for (;;) {
        const k = JSON.parse(tokens[i++]);
        if (seen.has(k)) fail(); seen.add(k);
        if (tokens[i++] !== ':') fail(); walk(depth + 1);
        if (tokens[i] !== ',') break; i++;
      }
      if (tokens[i++] !== '}') fail();
    } else if (t === '[') {
      if (tokens[i] !== ']') for (;;) { walk(depth + 1); if (tokens[i] !== ',') break; i++; }
      if (tokens[i++] !== ']') fail();
    }
  }
  walk(0); if (i !== tokens.length) fail();
  return value;
}
function validateVerdict(source, checks) {
  const v = strictJSON(source);
  keys(v, ['schemaVersion', 'verdict', 'findings']);
  if (v.schemaVersion !== 1 || !['PASS', 'FAIL'].includes(v.verdict) || !Array.isArray(v.findings) || v.findings.length !== checks.length) fail();
  const expected = new Set(checks.map(c => c.id)), seen = new Set();
  for (const f of v.findings) {
    keys(f, ['checkId', 'verdict', 'reason', 'citations']);
    if (!expected.has(f.checkId) || seen.has(f.checkId) || !['PASS', 'FAIL'].includes(f.verdict) || !text(f.reason, 4096)
      || !Array.isArray(f.citations) || !f.citations.length || f.citations.length > 16 || !f.citations.every(s => text(s, 4096))) fail();
    seen.add(f.checkId);
  }
  if (v.verdict === 'PASS' && v.findings.some(f => f.verdict !== 'PASS')) fail();
  return v;
}
// ONLY accepts the existing host's revalidated composition-owned projection.
// Never call on assistant JSON, citations or an arbitrary event/details snapshot.
function requiredTestsPass(checks, collection, { cwd, helperCallId }) {
  const tests = [...new Set(checks.filter(c => c.test).map(c => path.resolve(cwd, c.test)))];
  if (!tests.length) return true; // No fabricated test invocation/authority needed.
  if (collection?.schemaVersion !== 1 || collection.code || collection.invocationCount !== tests.length
    || collection.omitted !== 0 || collection.overflow !== 0 || collection.invalidEvents !== 0
    || !Array.isArray(collection.operations) || collection.operations.length !== tests.length) return false;
  const seen = new Set(), launches = new Set(), calls = new Set();
  const closed = v => v?.started === true && Number.isSafeInteger(v.pid) && v.pid > 0 && v.spawnerror === null
    && v.setupError === null && v.closecode === 0 && v.signal === null && v.joined === true;
  for (const op of collection.operations) {
    if (op.operation !== 'pi-test-node-file' || op.role !== 'reviewer' || op.helperCallId !== helperCallId
      || typeof op.toolCallId !== 'string' || !op.toolCallId || calls.has(op.toolCallId)
      || !tests.includes(op.test) || path.resolve(op.requestedTest || '') !== op.test || seen.has(op.test)
      || typeof op.launchId !== 'string' || !op.launchId || launches.has(op.launchId)
      || typeof op.scratch !== 'string' || path.basename(op.scratch) !== op.launchId
      || op.resultPath !== path.join(op.scratch, 'test-output', op.launchId, 'result.json')
      || op.status !== 'PASS' || op.stage !== 'test-result' || op.code !== null || op.testPassed !== true
      || !closed(op.syntax) || !closed(op.bootstrapSyntax) || !closed(op.runner) || !closed(op.strictResult)
      || op.strictResult.schemaVersion !== 1 || op.strictResult.launchId !== op.launchId || op.strictResult.testPassed !== true) return false;
    calls.add(op.toolCallId); seen.add(op.test); launches.add(op.launchId);
  }
  return true;
}
function smokeTask(originalTask, boundary, names) {
  return 'Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): ' + JSON.stringify(boundary)
    + '\nComplete original owner brief:\n' + originalTask
    + '\nNamed smoke-v1: you are solely a read-only operation invoker, NOT a semantic reviewer. No planner/writer, edits, repair, retries, fallback, extra tests or replay. Invoke each following code-owned check exactly ONCE using your existing bound bash adapter, timeout:null, on the absolute test path resolved from the original cwd:\n'
    + JSON.stringify(smokeOperations(names))
    + '\nStop on failure/UNKNOWN; retain every actual operation. Return ONLY this strict acknowledgement (no prose, verdict, toolCallId, extra or duplicate keys): '
    + JSON.stringify({ schemaVersion: 1, pattern: SMOKE, checks: names.map(name => ({ name })) })
    + '\nThe host derives identities and coverage from producer authority. Acknowledgement is not PASS, semantic acceptance or whole-launch closure.';
}
function validateSmokeAck(source, names) {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > 4096) fail();
  const v = strictJSON(source);
  keys(v, ['schemaVersion', 'pattern', 'checks']);
  if (v.schemaVersion !== 1 || v.pattern !== SMOKE || !Array.isArray(v.checks) || v.checks.length !== names.length) fail();
  v.checks.forEach((c, i) => { keys(c, ['name']); if (c.name !== names[i]) fail(); });
  return v;
}
// Only the finalized guard may supply this revalidated composition projection.
// The model acknowledges names, never tool IDs or success. Retained operations
// are not rewritten, filtered to a convenient PASS, or read from model prose.
function smokeCoverage(names, collection, { cwd, helperCallId, accepted = false, acknowledgement } = {}) {
  let qualified = accepted;
  try { validateSmokeAck(acknowledgement, names); } catch { qualified = false; }
  const mapped = smokeOperations(names);
  qualified &&= collection?.schemaVersion === 1 && !collection.code && collection.invocationCount === mapped.length
    && collection.omitted === 0 && collection.overflow === 0 && collection.invalidEvents === 0
    && Array.isArray(collection.operations) && collection.operations.length === mapped.length;
  const closed = v => v?.started === true && Number.isSafeInteger(v.pid) && v.pid > 0 && v.spawnerror === null
    && v.setupError === null && v.closecode === 0 && v.signal === null && v.joined === true;
  const calls = new Set(), launches = new Set(), tests = new Set();
  const outcomes = new Map();
  if (qualified) for (const op of collection.operations) {
    const expected = mapped.find(c => path.resolve(cwd, c.test) === op.test);
    const strict = op.strictResult;
    const bound = expected && op.operation === expected.operation && op.role === 'reviewer' && op.helperCallId === helperCallId
      && text(op.toolCallId, 256) && !calls.has(op.toolCallId) && !tests.has(op.test)
      && path.resolve(op.requestedTest || '') === op.test && text(op.launchId, 4096) && !launches.has(op.launchId)
      && typeof op.scratch === 'string' && path.basename(op.scratch) === op.launchId
      && op.scratch === path.join(path.dirname(cwd), op.launchId)
      && op.resultPath === path.join(op.scratch, 'test-output', op.launchId, 'result.json')
      && op.stage === 'test-result' && closed(op.syntax) && closed(op.bootstrapSyntax) && closed(op.runner)
      && strict?.schemaVersion === 1 && strict.launchId === op.launchId;
    let status = 'UNKNOWN';
    if (bound && op.status === 'PASS' && op.code === null && op.testPassed === true && closed(strict) && strict.testPassed === true) status = 'PASS';
    else if (bound && op.status === 'FAIL' && op.code === 'TEST_NOT_PASSED' && op.testPassed === false
      && strict.started === true && Number.isSafeInteger(strict.pid) && strict.pid > 0 && strict.spawnerror === null && strict.setupError === null
      && strict.signal === null && strict.joined === true && Number.isSafeInteger(strict.closecode) && strict.closecode > 0 && strict.testPassed === false) status = 'FAIL';
    if (!expected || calls.has(op.toolCallId) || launches.has(op.launchId) || tests.has(op.test)) qualified = false;
    calls.add(op.toolCallId); launches.add(op.launchId); tests.add(op.test);
    if (expected) outcomes.set(expected.name, { name: expected.name, status, reference: status === 'UNKNOWN' ? null
      : Object.fromEntries(['role', 'helperCallId', 'toolCallId', 'test', 'launchId', 'resultPath', 'status'].map(k => [k, op[k]])) });
  }
  const checks = names.map(name => qualified && outcomes.get(name) || { name, status: 'UNKNOWN', reference: null });
  const count = s => checks.filter(c => c.status === s).length;
  return { schemaVersion: 1, pattern: SMOKE, coverage: { status: count('UNKNOWN') ? 'UNKNOWN' : count('FAIL') ? 'FAIL' : 'PASS',
    requested: names.length, passed: count('PASS'), failed: count('FAIL'), unknown: count('UNKNOWN') }, checks, taskAcceptance: 'not-assessed' };
}
module.exports = { PATTERN_CONTRACT, SMOKE_CONTRACT, resolvePattern, reviewTask, validateVerdict, requiredTestsPass, relative, scopedReference,
  smokeOperations, smokeTask, validateSmokeAck, smokeCoverage };
