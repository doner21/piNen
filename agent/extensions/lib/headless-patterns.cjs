'use strict';
// Code-owned L2 policy only. Execution, runtime and ownership stay in the host.
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const DIAGNOSIS = 'blind-diagnosis-repair-v1';
const DIAGNOSIS_CONTRACT = 'l2-blind-diagnosis-repair-v1';
const BLIND_CONTRACT = 'l2-milestone-blind-v1';
const BLIND = 'milestone-blind-v1';
const { fileMatchesWriteSet, isWindowsReservedDevicePath } = require('../../../pi-orchestrator-extension/src/write-scope.cjs');
const PATTERN_CONTRACT = 'l2-review-only-v1';
const NAME = 'review-only-v1';
const SMOKE_CONTRACT = 'l2-smoke-v1';
const SMOKE = 'smoke-v1';
const smokeRegistry = Object.freeze({ 'review-only-contract': Object.freeze({ operation: 'pi-test-node-file', test: 'agent/skills/headless-orchestration/tests/item4-review-only.test.cjs' }) });
const smokeOperations = names => names.map(name => Object.freeze({ name, ...smokeRegistry[name] }));
const { route, DEFAULTS } = require('./model-routes.cjs');
const reviewer = route('reviewer');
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
  if (input.pattern === 'write-review-fix-v1') return require('./write-review-fix-policy.cjs').resolve(input, internal);
  if (Object.hasOwn(input, 'writeReviewFix') || Object.hasOwn(input, 'returnAfter')) fail();
  if (input.pattern === DIAGNOSIS) return resolveDiagnosis(input, internal);
  if (Object.hasOwn(input, 'diagnosisRepair')) fail();
  if (input.pattern === BLIND) return resolveBlind(input, internal);
  if (Object.hasOwn(input, 'blindReview')) fail();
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
  const result = operationCoverage(smokeOperations(names), collection, { cwd, helperCallId, accepted: qualified });
  return { schemaVersion: 1, pattern: SMOKE, ...result, taskAcceptance: 'not-assessed' };
}
function operationCoverage(mapped, collection, { cwd, helperCallId, accepted, role = 'reviewer' }) {
  let qualified = accepted;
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
    const bound = expected && op.operation === expected.operation && op.role === role && op.helperCallId === helperCallId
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
  const checks = mapped.map(({ name }) => qualified && outcomes.get(name) || { name, status: 'UNKNOWN', reference: null });
  const count = s => checks.filter(c => c.status === s).length;
  return { coverage: { status: !qualified || count('UNKNOWN') ? 'UNKNOWN' : count('FAIL') ? 'FAIL' : 'PASS',
    requested: mapped.length, passed: count('PASS'), failed: count('FAIL'), unknown: count('UNKNOWN') }, checks };
}
// Canonical DATA, not a workflow or an authenticated/exhaustive checklist.
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
const canonicalJSON = v => JSON.stringify(canonical(v));
const sha256 = v => createHash('sha256').update(v).digest('hex');
const boundedUTF8 = (s, max) => text(s, max) && Buffer.byteLength(s, 'utf8') <= max && Buffer.from(s, 'utf8').toString('utf8') === s;
const identifier = s => text(s, 64) && /^[A-Za-z][A-Za-z0-9_-]*$/.test(s) && !['owner-authority', 'owner-brief'].includes(s);
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function resolveBlind(input, internal) {
  if (input.level !== 2 || input.action !== undefined && !['launch', 'dry-run'].includes(input.action)
    || ['plan', 'reviewChecks', 'smokeChecks', 'fixtureWrites', 'testWrites', 'command', 'argv', 'runtime', 'env', 'output', 'workflow'].some(k => Object.hasOwn(input, k))
    || !internal && Object.hasOwn(input, 'requestedHelpers') || !boundedUTF8(input.task, 32768)
    || !Array.isArray(input.writeSet) || !input.writeSet.length || !input.writeSet.every(p => text(p, 4096))
    || !Array.isArray(input.evidenceRoots) || !text(input.cwd, 4096) || !path.isAbsolute(input.cwd)) fail();
  const b = input.blindReview;
  keys(b, ['schemaVersion', 'milestoneId', 'ownerBriefSha256', 'criteria', 'artifacts']);
  if (b.schemaVersion !== 1 || !identifier(b.milestoneId) || !hash(b.ownerBriefSha256) || sha256(input.task) !== b.ownerBriefSha256
    || !Array.isArray(b.criteria) || b.criteria.length < 1 || b.criteria.length > 32
    || !Array.isArray(b.artifacts) || b.artifacts.length < 1 || b.artifacts.length > 32
    || Buffer.byteLength(canonicalJSON(b), 'utf8') > 65536) fail();
  const ids = new Set(), paths = new Set(), tests = new Set(); let total = 0;
  const normalizedPath = p => process.platform === 'win32' ? p.toLowerCase() : p;
  for (const a of b.artifacts) {
    keys(a, ['id', 'path', 'bytes', 'sha256']);
    if (!identifier(a.id) || ids.has(a.id) || !scopedReference(a.path, input) || paths.has(normalizedPath(path.resolve(input.cwd, a.path)))
      || !Number.isSafeInteger(a.bytes) || a.bytes < 0 || a.bytes > 4 * 1024 * 1024 || !hash(a.sha256)) fail();
    ids.add(a.id); paths.add(normalizedPath(path.resolve(input.cwd, a.path))); total += a.bytes;
  }
  if (total > 16 * 1024 * 1024) fail();
  const criteria = new Set();
  for (const c of b.criteria) {
    keys(c, ['id', 'text', 'artifactIds'], ['testArtifactId']);
    if (!identifier(c.id) || criteria.has(c.id) || !boundedUTF8(c.text, 32768) || !input.task.includes(c.text)
      || !Array.isArray(c.artifactIds) || !c.artifactIds.length || c.artifactIds.length > 16
      || new Set(c.artifactIds).size !== c.artifactIds.length || !c.artifactIds.every(id => ids.has(id))) fail();
    criteria.add(c.id);
    if (Object.hasOwn(c, 'testArtifactId')) {
      const a = b.artifacts.find(a => a.id === c.testArtifactId);
      if (!a || !c.artifactIds.includes(a.id) || !relative(a.path) || !a.path.endsWith('.cjs') || !fileMatchesWriteSet(a.path, input.writeSet, input.cwd)) fail();
      tests.add(a.path);
    }
  }
  if (tests.size > 4) fail();
  // Explicit standard operations in owner authority cannot disappear from the
  // manifest. Natural-language exhaustiveness is separately owner-authority's
  // mandatory assessment; no human-authorship/semantic-parser claim is made.
  for (const m of input.task.matchAll(/pi-test-node-file\s+(\{[^\r\n]*?\})/g)) {
    const op = strictJSON(m[1]); keys(op, ['test']);
    if (typeof op.test !== 'string' || ![...tests].some(p => path.resolve(input.cwd, p) === path.resolve(input.cwd, op.test))) fail();
  }
  return Object.freeze({ pattern: BLIND, blindReview: deepFreeze(JSON.parse(canonicalJSON(b))), helpers: Object.freeze([reviewer]) });
}
function deepFreeze(v) { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; }
// Opened-file bounded endpoint continuity, not locking or OS confinement.
// Pin usable identities of both the file and its canonical ancestry. Never
// accept an unavailable inode, hardlink, alias, size/content race or replacement.
function openedArtifact(file, expected) {
  file = path.resolve(file);
  const normalized = p => process.platform === 'win32' ? p.toLowerCase() : p;
  const identity = s => {
    if (s.ino <= 0n || s.dev < 0n) fail();
    return { dev: String(s.dev), ino: String(s.ino) };
  };
  const ancestry = () => {
    const rows = []; let dir = path.dirname(file);
    for (let n = 0; n < 128; n++) {
      const s = fs.lstatSync(dir, { bigint: true });
      if (!s.isDirectory() || s.isSymbolicLink() || normalized(fs.realpathSync.native(dir)) !== normalized(dir)) fail();
      // Hash canonical ancestry names as data: a Windows volume root ends in
      // a backslash, which the unchanged publication redactor cannot roundtrip.
      // The digest still pins the exact canonical path without weakening checks.
      rows.push({ pathSha256: sha256(dir), ...identity(s) });
      if (path.dirname(dir) === dir) return rows;
      dir = path.dirname(dir);
    }
    fail();
  };
  const fileIdentity = s => {
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1n || s.size !== BigInt(expected.bytes)) fail();
    const times = ['mtimeNs', 'ctimeNs', 'birthtimeNs'];
    if (times.some(k => typeof s[k] !== 'bigint')) fail();
    return { ...identity(s), bytes: String(s.size), ...Object.fromEntries(times.map(k => [k, String(s[k])])) };
  };
  const parents = ancestry(), before = fileIdentity(fs.lstatSync(file, { bigint: true }));
  if (normalized(fs.realpathSync.native(file)) !== normalized(file)) fail();
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    if (canonicalJSON(fileIdentity(fs.fstatSync(fd, { bigint: true }))) !== canonicalJSON(before)) fail();
    const bytes = Buffer.alloc(expected.bytes); let used = 0;
    while (used < bytes.length) { const n = fs.readSync(fd, bytes, used, bytes.length - used, null); if (!n) fail(); used += n; }
    if (fs.readSync(fd, Buffer.alloc(1), 0, 1, null) !== 0 || sha256(bytes) !== expected.sha256) fail();
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (decoded.includes('\0') || canonicalJSON(fileIdentity(fs.fstatSync(fd, { bigint: true }))) !== canonicalJSON(before)
      || canonicalJSON(fileIdentity(fs.lstatSync(file, { bigint: true }))) !== canonicalJSON(before)
      || normalized(fs.realpathSync.native(file)) !== normalized(file) || canonicalJSON(ancestry()) !== canonicalJSON(parents)) fail();
    return { canonicalPath: file, identity: before, ancestry: parents, lineCount: decoded.split('\n').length };
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function pinBlind(input) {
  const named = resolveBlind(input, true), b = named.blindReview;
  const artifacts = b.artifacts.map(a => ({ ...a, ...openedArtifact(path.resolve(input.cwd, a.path), a) }));
  if (new Set(artifacts.map(a => process.platform === 'win32' ? a.canonicalPath.toLowerCase() : a.canonicalPath)).size !== artifacts.length) fail();
  const scope = { cwd: input.cwd, writeSet: input.writeSet, evidenceRoots: input.evidenceRoots };
  // Scope paths themselves must be canonical, not just the admitted files.
  for (const root of [scope.cwd, ...scope.evidenceRoots]) {
    if (typeof root !== 'string' || !path.isAbsolute(root) || path.resolve(root) !== root) fail();
    const s = fs.lstatSync(root, { bigint: true });
    if (!s.isDirectory() || s.isSymbolicLink() || path.relative(fs.realpathSync.native(root), root)) fail();
  }
  return deepFreeze({ schemaVersion: 1, contractSha256: sha256(canonicalJSON(b)), ownerBriefSha256: b.ownerBriefSha256,
    scopeSha256: sha256(canonicalJSON(scope)), artifactManifestSha256: sha256(canonicalJSON(artifacts)), artifacts });
}
function recheckBlind(input, pins) {
  if (!pins || canonicalJSON(pinBlind(input)) !== canonicalJSON(pins)) fail();
  return true;
}
function blindTask(originalTask, boundary, contract, pins, label = 'milestone-blind-v1') {
  if (sha256(originalTask) !== pins.ownerBriefSha256 || sha256(canonicalJSON(contract)) !== pins.contractSha256
    || sha256(canonicalJSON(boundary)) !== pins.scopeSha256) fail();
  return 'Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): ' + JSON.stringify(boundary)
    + '\nComplete original owner brief:\n' + originalTask
    + '\nNamed ' + label + '; blindness:"dispatch-input-only". Only one fresh read-only reviewer/openai-codex/' + DEFAULTS.reviewer + '/high. No planner/writer, repair, retries, fallback or replay. No write/edit.\n'
    + 'Assess ALL original acceptance, safety, scope and exclusions, not only this enumerated checklist. Required owner tests cannot be dropped. Missing or conflicting requirements must FAIL owner-authority. '
    + 'Owner-authority is a mandatory finding covering the ENTIRE brief; owner-brief is its implicit citation source. Checklist authorship is not authenticated and exhaustiveness is not certified. '
    + 'Theories embedded in the complete binding owner brief survive verbatim and are OUTSIDE the dispatch-input-only guarantee. Do not remove or summarize authority to appear blind. If the same authority bytes must both be supplied and excluded, refuse the incompatible review with FAIL, never silently drop authority. '
    + 'No ambient CLI/OS confidentiality, source-comment secrecy, impartiality or model-quality proof is claimed. Require a quiescent milestone; physical pins are endpoint continuity, not locking/transient-race-proof OS confinement.\n'
    + 'Validated contract:\n' + canonicalJSON(contract) + '\nPhysical pins and digests:\n' + canonicalJSON(pins)
    + '\nInvoke each DISTINCT testArtifactId once through the bound standard bash operation on its absolute workspace .cjs path, no argv/dependencies/subprocesses/cache. No extra operations. With no required tests invoke zero operations. Prose/citations/receipts cannot certify test success; host alone derives actual-test coverage from independently retained producer collections. '
    + 'Return ONLY strict JSON {"schemaVersion":1,"contractSha256":"' + pins.contractSha256 + '","verdict":"PASS|FAIL","findings":[{"criterionId":"admitted ID or owner-authority","verdict":"PASS|FAIL","reason":"nonempty concrete assessment","citations":[{"artifactId":"associated admitted ID or owner-brief","lineStart":1,"lineEnd":1}]}]}. '
    + 'Exactly one finding per criterion PLUS owner-authority; no extra/duplicate decoded keys, prose or fences. Reasons <=4096 UTF8 bytes, 1-16 citations each, integer inclusive line ranges in pinned UTF8. owner-authority may cite any admitted artifact or owner-brief; other findings only associated artifacts or owner-brief. PASS requires all PASS; FAIL requires at least one FAIL. Citation binding is not proof of reasoning truth. Helper acceptance, semantic verdict, test execution and outside whole-launch closure remain distinct.';
}
function validateBlindVerdict(source, contract, pins, originalTask) {
  if (!boundedUTF8(source, 65536)) fail();
  const v = strictJSON(source); keys(v, ['schemaVersion', 'contractSha256', 'verdict', 'findings']);
  const ids = [...contract.criteria.map(c => c.id), 'owner-authority'], seen = new Set();
  if (v.schemaVersion !== 1 || v.contractSha256 !== pins.contractSha256 || !['PASS', 'FAIL'].includes(v.verdict)
    || !Array.isArray(v.findings) || v.findings.length !== ids.length) fail();
  for (const f of v.findings) {
    keys(f, ['criterionId', 'verdict', 'reason', 'citations']);
    if (!ids.includes(f.criterionId) || seen.has(f.criterionId) || !['PASS', 'FAIL'].includes(f.verdict)
      || !boundedUTF8(f.reason, 4096) || !Array.isArray(f.citations) || !f.citations.length || f.citations.length > 16) fail();
    seen.add(f.criterionId);
    const criterion = contract.criteria.find(c => c.id === f.criterionId);
    for (const c of f.citations) {
      keys(c, ['artifactId', 'lineStart', 'lineEnd']);
      const a = pins.artifacts.find(a => a.id === c.artifactId);
      const lines = c.artifactId === 'owner-brief' ? originalTask.split('\n').length : a?.lineCount;
      if (!lines || c.artifactId !== 'owner-brief' && (!a || criterion && !criterion.artifactIds.includes(c.artifactId))
        || !Number.isSafeInteger(c.lineStart) || !Number.isSafeInteger(c.lineEnd) || c.lineStart < 1 || c.lineEnd < c.lineStart || c.lineEnd > lines) fail();
    }
  }
  if ((v.verdict === 'PASS') !== v.findings.every(f => f.verdict === 'PASS')) fail();
  return v;
}
function blindCoverage(contract, pins, collection, { cwd, helperCallId, accepted = false, helperAccepted = accepted, checked } = {}) {
  // Reuse strict operation qualification, INCLUDING a qualified empty producer
  // collection. Do not filter attempts, infer receipts from prose or reset it.
  const tests = [...new Set(contract.criteria.filter(c => c.testArtifactId).map(c => contract.artifacts.find(a => a.id === c.testArtifactId).path))];
  const names = tests.map((_, i) => 'test-' + i);
  // smokeCoverage's policy is fixed to its registry; bind the same strict
  // projection via a private code-owned mapping, not caller operation controls.
  const testCoverage = operationCoverage(tests.map((test, i) => ({ name: names[i], operation: 'pi-test-node-file', test })), collection, { cwd, helperCallId, accepted });
  const criteria = [...contract.criteria.map(c => c.id), 'owner-authority'].map(id => ({ criterionId: id,
    status: checked?.findings.find(f => f.criterionId === id)?.verdict || 'UNKNOWN' }));
  // Keep semantic findings separate from reconciled required behavior. Never
  // turn a model PASS with a failed/unknown required test into a successful row.
  for (const row of criteria) {
    const criterion = contract.criteria.find(c => c.id === row.criterionId);
    const test = criterion?.testArtifactId && contract.artifacts.find(a => a.id === criterion.testArtifactId).path;
    const status = test && testCoverage.checks[tests.indexOf(test)]?.status;
    row.semanticVerdict = row.status;
    if (row.status === 'PASS') row.status = !accepted || status === 'UNKNOWN' ? 'UNKNOWN' : status === 'FAIL' ? 'FAIL' : 'PASS';
  }
  const count = status => criteria.filter(c => c.status === status).length;
  const coverage = { requested: criteria.length, passed: count('PASS'), failed: count('FAIL'), unknown: count('UNKNOWN') };
  const verdict = !accepted || testCoverage.coverage.status === 'UNKNOWN' || coverage.unknown ? 'UNKNOWN'
    : checked?.verdict === 'FAIL' || testCoverage.coverage.status === 'FAIL' ? 'FAIL' : checked?.verdict === 'PASS' ? 'PASS' : 'UNKNOWN';
  return { schemaVersion: 1, pattern: BLIND, blindness: 'dispatch-input-only', contractSha256: pins.contractSha256,
    artifactManifestSha256: pins.artifactManifestSha256, verdict, semanticVerdict: checked?.verdict || 'UNKNOWN', findings: checked?.findings || [],
    helperAcceptance: helperAccepted ? 'ACCEPTED' : 'UNKNOWN', coverage, criteria, tests: testCoverage };
}
// This finite pattern reuses private manifest/citation policy, not workflow DATA.
function diagnosisBlind(input, contract = input.diagnosisRepair) {
  const { diagnosisRepair, ...rest } = input;
  return { ...rest, pattern: BLIND, blindReview: { schemaVersion: contract.schemaVersion, milestoneId: contract.diagnosisId,
    ownerBriefSha256: contract.ownerBriefSha256, criteria: contract.criteria, artifacts: contract.artifacts } };
}
function resolveDiagnosis(input, internal) {
  const b = input.diagnosisRepair;
  keys(b, ['schemaVersion', 'diagnosisId', 'ownerBriefSha256', 'symptom', 'criteria', 'artifacts']);
  if (!internal && ['launchId', 'runDir'].some(k => Object.hasOwn(input, k))
    || Object.hasOwn(input, 'blindReview') || !boundedUTF8(b.symptom, 32768) || !input.task?.includes(b.symptom)
    || !Array.isArray(input.writeSet) || !input.writeSet.length || !input.writeSet.every(relative)
    || new Set(input.writeSet).size !== input.writeSet.length) fail();
  resolveBlind(diagnosisBlind(input), internal);
  if (Buffer.byteLength(canonicalJSON(b), 'utf8') > 65536
    || !input.writeSet.every(p => b.artifacts.some(a => a.path === p))
    || new Set(b.criteria.filter(c => c.testArtifactId).map(c => c.testArtifactId)).size !== 1) fail();
  return Object.freeze({ pattern: DIAGNOSIS, diagnosisRepair: deepFreeze(JSON.parse(canonicalJSON(b))), helpers: Object.freeze([
    Object.freeze({ ...reviewer, agent: 'planner' }),
    route('coder'), reviewer]) });
}
function pinDiagnosis(input, contract = input.diagnosisRepair) {
  resolveDiagnosis({ ...input, diagnosisRepair: contract }, true);
  return deepFreeze({ ...pinBlind(diagnosisBlind(input, contract)), contractSha256: sha256(canonicalJSON(contract)) });
}
function recheckDiagnosis(input, pins, phase = 'initial', finalContract) {
  if (phase === 'initial') { if (canonicalJSON(pinDiagnosis(input)) !== canonicalJSON(pins)) fail(); }
  else if (phase === 'final') { if (canonicalJSON(pinDiagnosis(input, finalContract)) !== canonicalJSON(pins)) fail(); }
  else {
    // During the ONE admitted repair, only writable content/identities may change.
    for (const a of pins.artifacts.filter(a => !input.writeSet.includes(a.path))) {
      if (canonicalJSON({ ...a, ...openedArtifact(a.canonicalPath, a) }) !== canonicalJSON(a)) fail();
    }
  }
  return true;
}
function finalDiagnosisCandidate(input, initialPins) {
  recheckDiagnosis(input, initialPins, 'writer');
  const contract = JSON.parse(canonicalJSON(input.diagnosisRepair));
  for (const a of contract.artifacts.filter(a => input.writeSet.includes(a.path))) {
    const file = path.resolve(input.cwd, a.path), s = fs.lstatSync(file, { bigint: true });
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1n || s.size > 4n * 1024n * 1024n) fail();
    a.bytes = Number(s.size); a.sha256 = sha256(fs.readFileSync(file));
  }
  const pins = pinDiagnosis(input, contract);
  return deepFreeze({ contract, pins });
}
function validateDiagnosis(source, contract, pins, originalTask, writeSet) {
  if (!boundedUTF8(source, 65536)) fail();
  const v = strictJSON(source); keys(v, ['schemaVersion', 'contractSha256', 'status', 'findings', 'repair']);
  if (v.schemaVersion !== 1 || v.contractSha256 !== pins.contractSha256 || !['READY', 'BLOCKED'].includes(v.status)) fail();
  // Findings have the same scoped citations as milestone review, without a verdict.
  if (!Array.isArray(v.findings)) fail();
  for (const f of v.findings) keys(f, ['criterionId', 'reason', 'citations']);
  validateBlindVerdict(canonicalJSON({ schemaVersion: 1, contractSha256: v.contractSha256, verdict: 'PASS',
    findings: v.findings.map(f => ({ ...f, verdict: 'PASS' })) }), contract, pins, originalTask);
  if (v.status === 'BLOCKED') { if (v.repair !== null) fail(); }
  else {
    keys(v.repair, ['artifactIds', 'steps']);
    const ids = v.repair.artifactIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 32 || new Set(ids).size !== ids.length
      || !ids.every(id => contract.artifacts.some(a => a.id === id && writeSet.includes(a.path)))
      || !Array.isArray(v.repair.steps) || !v.repair.steps.length || v.repair.steps.length > 16
      || !v.repair.steps.every(s => boundedUTF8(s, 4096))) fail();
  }
  return deepFreeze(v);
}
function validateWriterAck(source, contract, pins, writeSet) {
  if (!boundedUTF8(source, 65536)) fail();
  const v = strictJSON(source); keys(v, ['schemaVersion', 'contractSha256', 'status', 'files']);
  if (v.schemaVersion !== 1 || v.contractSha256 !== pins.contractSha256 || !['DONE', 'BLOCKED'].includes(v.status)
    || !Array.isArray(v.files) || v.files.length > 32 || new Set(v.files).size !== v.files.length
    || !v.files.every(id => contract.artifacts.some(a => a.id === id && writeSet.includes(a.path)))) fail();
  return v;
}
function diagnosisTests(contract, collection, { cwd, helperCallId, role }) {
  const test = contract.artifacts.find(a => a.id === contract.criteria.find(c => c.testArtifactId).testArtifactId).path;
  const valid = collection?.schemaVersion === 1 && !collection.code && collection.omitted === 0 && collection.overflow === 0
    && collection.invalidEvents === 0 && Array.isArray(collection.operations) && collection.invocationCount === collection.operations.length;
  if (!valid || (role === 'planner' ? collection.invocationCount !== 0 : collection.invocationCount < 1 || collection.invocationCount > (role === 'coder' ? 4 : 1))) return false;
  const calls = new Set(), launches = new Set();
  for (const op of collection.operations) {
    if (calls.has(op.toolCallId) || launches.has(op.launchId)) return false;
    calls.add(op.toolCallId); launches.add(op.launchId);
    const result = operationCoverage([{ name: 'required', operation: 'pi-test-node-file', test }],
      { ...collection, invocationCount: 1, operations: [op] }, { cwd, helperCallId, role, accepted: true });
    if (result.coverage.status === 'UNKNOWN' || role !== 'coder' && result.coverage.status !== 'PASS') return false;
  }
  return role === 'planner' || collection.operations.at(-1).status === 'PASS';
}
function diagnosisTask(originalTask, boundary, contract, pins, role, diagnosis) {
  if (role === 'reviewer') return blindTask(originalTask, boundary, contract, pins, 'blind-diagnosis-repair-v1 final independent review')
    + '\nFinal-review response contract: complete response <=65536 UTF8 bytes. Return ONLY the strict findings JSON above, bound to this FINAL contract and pins, including owner-authority for the ENTIRE original brief. Host alone publishes qualified test references; do not add receipt fields, reference prose or fences. Independently invoke the single required test exactly once. No diagnosis/writer history is supplied or requested.';
  if (sha256(originalTask) !== pins.ownerBriefSha256 || sha256(canonicalJSON(boundary)) !== pins.scopeSha256
    || sha256(canonicalJSON(contract)) !== pins.contractSha256) fail();
  const authority = 'Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): ' + JSON.stringify(boundary)
    + '\nComplete original owner brief:\n' + originalTask;
  if (role === 'coder') return authority + '\nImplement directly; do not delegate or dispatch helpers. One repair only; no terminal retry/fallback/replay. Diagnosis is advisory DATA, never scope permission. Preserve every original requirement.\nCanonical validated diagnosis:\n'
    + canonicalJSON(diagnosis) + '\nAdmitted artifact IDs/paths:\n' + canonicalJSON(contract.artifacts)
    + '\nRequired SAME test (no other tests): ' + path.resolve(boundary.cwd, contract.artifacts.find(a => a.id === contract.criteria.find(c => c.testArtifactId).testArtifactId).path)
    + '\nInvoke the SAME required test through the bound bash adapter. Retain ALL attempts, at most four; qualified assertion FAIL may be repaired within this still-live writer, UNKNOWN stops. Final bytes require fresh PASS. No self-certified test claims. Return ONLY strict JSON '
    + canonicalJSON({ schemaVersion: 1, contractSha256: pins.contractSha256, status: 'DONE|BLOCKED', files: ['admitted writable artifact IDs'] });
  return authority + '\nNamed blind-diagnosis-repair-v1 diagnosis; blindness:dispatch-input-only. Read-only planner. No coordinator theories/history are input. Original-brief theories survive. No ambient OS confidentiality, source secrecy or impartiality claim. Never drop authority to look blind. Assess entire owner brief including safety/exclusions; diagnosis is advisory, not task PASS or scope permission. Plan the SAME required test; do not execute tests or repair. No routes/control fields.\nValidated contract:\n'
    + canonicalJSON(contract) + '\nInitial physical pins:\n' + canonicalJSON(pins)
    + '\nReturn ONLY strict JSON {"schemaVersion":1,"contractSha256":"' + pins.contractSha256 + '","status":"READY|BLOCKED","findings":[{"criterionId":"admitted ID or owner-authority","reason":"assessment","citations":[{"artifactId":"associated ID or owner-brief","lineStart":1,"lineEnd":1}]}],"repair":null}. Exactly one finding each criterion plus owner-authority covering ENTIRE brief. READY requires repair:{artifactIds:[writable IDs],steps:[nonempty text]}; BLOCKED requires repair:null. Scoped inclusive citations only, 1-16 per finding. Answer <=65536 UTF8 bytes, <=16 steps, each reason/step <=4096 UTF8 bytes. No extra/duplicate keys, prose or fences. READY is not truth or taskPASS.';
}
module.exports = { openedArtifact, operationCoverage, DIAGNOSIS_CONTRACT, pinDiagnosis, recheckDiagnosis, finalDiagnosisCandidate, validateDiagnosis, validateWriterAck, diagnosisTests, diagnosisTask, PATTERN_CONTRACT, SMOKE_CONTRACT, BLIND_CONTRACT, resolvePattern, reviewTask, validateVerdict, requiredTestsPass, relative, scopedReference,
  smokeOperations, smokeTask, validateSmokeAck, smokeCoverage, pinBlind, recheckBlind, blindTask, validateBlindVerdict, blindCoverage, canonicalJSON, strictJSON };
