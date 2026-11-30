'use strict';
// Observation only. Never an admission, retry, completion or task-verdict input.
const path = require('node:path');
const fs = require('node:fs');
const { physical } = require('./runtime-freshness.cjs');
const authorities = new WeakMap();
// Only the validated launch producer calls this, never tool input/environment.
// Authority is opaque, in-process and diagnostic-only; excludes runtime/agent.
function createDiagnosticAuthority(root, { cwd, sourceRoot, evidenceRoots = [], launchId }) {
  root = physical(root);
  if (!/^[a-f0-9-]{36}$/.test(launchId) || path.basename(root) !== 'pi-headless-' + launchId) throw Error('DIAGNOSTIC_GENERATED_ROOT_REQUIRED');
  const inside = (a,b) => { const r=path.relative(a,b); return !r || r !== '..' && !r.startsWith('..'+path.sep) && !path.isAbsolute(r); };
  for (const excluded of [cwd, sourceRoot, ...evidenceRoots]) {
    const p = physical(excluded);
    if (inside(p,root) || inside(root,p)) throw Error('DIAGNOSTIC_EXTERNAL_ROOT_REQUIRED');
  }
  // Allocation may not yet have reached runtime/tmp/cache at a preparer catch.
  // Validate existing parents only; never inspect private agent inputs.
  const roots = ['home','cache','run/runtime/tmp','run/runtime/cache'].map(p => path.join(root,p));
  const validate = () => {
    physical(root);
    for (const p of roots) {
      let parent=p;
      while (!fs.existsSync(parent)) parent=path.dirname(parent);
      physical(parent);
    }
    return roots;
  };
  validate();
  const authority=Object.freeze({}); authorities.set(authority,validate); return authority;
}
function diagnosticPaths(authority) { try { return authorities.get(authority)?.() || []; } catch { return []; } }
const MAX_INPUT = 16384;
const FIELD = '\nDIAGNOSTIC_FIELD_BOUNDARY\n';
const { randomUUID, createHash } = require('node:crypto');
const { sanitizeWorkerText, projectWorkerFailureDiagnostics, sanitizeWorkerFailureDiagnostics } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const unavailable = 'unavailable';
const codes = Object.freeze({ ENOENT: 'no such file or directory', EACCES: 'permission denied', EPERM: 'operation not permitted', EEXIST: 'file already exists', ENOTDIR: 'not a directory', EISDIR: 'illegal operation on a directory', ENOSPC: 'no space left on device', EPIPE: 'broken pipe', EINVAL: 'invalid argument', EROFS: 'read-only file system', ENOTEMPTY: 'directory not empty' });
const steps = new Set(['preparation','runtime-selection','admission','model-selection','ownership-load','spawn','start','input','transport','closure','terminal','dispatch','host-preparation','host-start','tool-execution']);
const tools = new Set(['bash','read','write','edit','grep','find','ls']);
const hashId = value => createHash('sha256').update(String(value ?? '')).digest('hex');
function safePath(value, ownedPaths) {
  if (typeof value !== 'string' || value.length > 240 || sanitizeWorkerText(value) !== value
    || /(?:token|secret|password|auth|credential|signature|session|context|reasoning|https?)/i.test(value)
    || /(?:^|[/\\])(?:\.pi|agents?|settings\.json|models(?:\.json)?|catalog|profiles?|stores?)(?:[/\\]|$)/i.test(value)
    || !/^[a-zA-Z0-9_ .:/\\-]+$/.test(value) || /[a-zA-Z0-9_]{25}/.test(value) || !path.isAbsolute(value)) return unavailable;
  const normalized = path.resolve(value);
  if (normalized !== value && normalized.replaceAll('\\','/') !== value) return unavailable;
  const admitted = ownedPaths.some(root => { const rel = path.relative(path.resolve(root), normalized); return !rel || !rel.startsWith('..') && !path.isAbsolute(rel); });
  if (!admitted) return unavailable;
  // A lexical owned descendant through a junction is not an owned path.
  try { let parent=normalized; while (!fs.existsSync(parent)) parent=path.dirname(parent); physical(parent); } catch { return unavailable; }
  return value;
}
function literal(error, ownedPaths = []) {
  // Scan in memory, never serialize arbitrary output/properties/stack/command.
  const own = key => { try { return error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, key)?.value : undefined; } catch { return undefined; } };
  const message = own('message');
  const raw = typeof error === 'string' ? error : typeof message === 'string' ? message : '';
  const supplied = [message, own('code'), own('syscall'), own('path')];
  const fields = [raw, ...supplied.slice(1)].map(v => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
  let inspectable = (error == null || typeof error === 'string' || typeof error === 'object') && supplied.every((v,i) => v === undefined || typeof v === 'string' || i === 1 && Number.isInteger(v) && v >= 0 && v <= 999);
  try { if (error && typeof error === 'object') for (const key of ['message','code','syscall','path']) {
    const d=Object.getOwnPropertyDescriptor(error,key); if (d && !Object.hasOwn(d,'value')) inspectable=false;
  } } catch { inspectable=false; }
  const rejected = !inspectable || fields.some(v => v.includes(FIELD)) || fields.reduce((n,v)=>n+v.length,0) + FIELD.length*3 > MAX_INPUT;
  const result = { error: unavailable, errorStatus: raw ? 'unavailable-not-allowlisted-or-redacted' : unavailable, code: unavailable, operation: unavailable, path: unavailable, pathStatus: 'unavailable-not-provided-or-not-safe-owned', inputTruncated: rejected };
  // No partial prefix is publishable. Inspect the COMPLETE message and all
  // structured fields together so late labels redact earlier cross-field echoes.
  if (rejected) { result.errorStatus='unavailable-input-uninspectable'; return result; }
  let sanitized;
  try { sanitized = sanitizeWorkerText(fields.join(FIELD)).split(FIELD); } catch { result.inputTruncated=true; return result; }
  if (sanitized.length !== 4) { result.inputTruncated=true; return result; }
  const [text, exceptionCode, syscall, exceptionPath] = sanitized;
  for (const [code, description] of Object.entries(codes)) {
    const match = new RegExp('(?:^|\\n)(?:Error: )?(' + code + ': ' + description + ')(?:, (mkdir|open|write|read|stat|lstat|scandir|unlink|rename|rmdir)(?: [\\\'\"]([^\\\'\"\\r\\n]+)[\\\'\"])?|(?=$|\\r?\\n))').exec(text);
    if (!match) continue;
    result.code = code; result.error = match[1]; result.errorStatus = 'exact-allowlisted-literal-extract';
    // A matching producer exception may supply omitted syscall/path fields.
    // Never borrow them from cwd, tool metadata, or a different error code.
    const structured = exceptionCode === code;
    result.operation = match[2] || (structured && ['mkdir','open','write','read','stat','lstat','scandir','unlink','rename','rmdir'].includes(syscall) ? syscall : unavailable);
    result.path = safePath(match[3] ?? (structured ? exceptionPath : undefined), ownedPaths);
    if (result.path !== unavailable) result.pathStatus = 'exact-allowlisted-owned-path';
    return result;
  }
  // Structured producer exceptions have code/path/syscall authority; arbitrary
  // tool output/details do not enter this branch (event() passes text only).
  if (typeof exceptionCode === 'string' && Object.hasOwn(codes, exceptionCode)) {
    result.code = exceptionCode;
    result.errorStatus = 'unavailable-text-exact-allowlisted-code-only';
    if (['mkdir','open','write','read','stat','lstat','scandir','unlink','rename','rmdir'].includes(syscall)) result.operation = syscall;
    result.path = safePath(exceptionPath, ownedPaths);
    if (result.path !== unavailable) result.pathStatus = 'exact-allowlisted-owned-path';
  }
  // Public exception codes only; not arbitrary uppercase command output.
  const code = /^(SUBAGENT_RUNTIME_DRIFT|SUBAGENT_ABORTED_BEFORE_CREATION|SUBAGENT_TREE_CLOSURE_UNPROVEN|SUBAGENT_STDIN_FAILED|NO_FORCE_KILL_GUARD_UNATTESTED|RUNTIME_SELECTION_REFUSED|L2_SCOPE_DRIFT|EXACT_ASTRA_MODEL_UNAVAILABLE|ORDINARY_HELPER_LOAD_FAILED|ORDINARY_HELPER_REQUIRED)(?=:|;|$)/.exec(text)?.[1];
  if (code) { result.code = code; result.error = code; result.errorStatus = 'exact-allowlisted-code-only'; }
  const exit = /(?:^|\n)Command exited with code ([0-9]{1,3})(?:$|\r?\n)/.exec(text);
  if (exit && result.error === unavailable) { result.error = exit[0].trim(); result.errorStatus = 'exact-allowlisted-literal-extract'; result.code = Number(exit[1]); }
  return result;
}
function createCapture({ agent, toolCallId, ownedPaths = [], diagnosticAuthority, publish = () => {} } = {}) {
  const invocation = randomUUID(), call = hashId(toolCallId);
  const helper = ['planner','coder','reviewer'].includes(agent) ? agent : unavailable;
  let count = 0, records = [], step = 'preparation', duplicates = 0;
  const pending = new Map(), seenErrors = new WeakSet();
  // Selection is owned by the line consumer, not event() or arbitrary tool data.
  // These are display observations only, never replacement/admission authority.
  let assistantTerminal = { state: unavailable }, recoveredCount = 0, recovered = [], runFailures = [], runFailureCount = 0;
  const retain = (rows, facts) => { if (rows.length < 4) rows.push(facts); else rows[3] = facts; };
  const assistantSnapshot = () => ({
    assistantTerminal: { state: assistantTerminal.state,
      ...(assistantTerminal.failureDiagnostics ? { failureDiagnostics: sanitizeWorkerFailureDiagnostics(assistantTerminal.failureDiagnostics) } : {}) },
    recoveredAssistantFailures: { count: recoveredCount, omitted: Math.max(0, recoveredCount - recovered.length),
      records: recovered.map(facts => ({ failureDiagnostics: sanitizeWorkerFailureDiagnostics(facts) })) },
  });
  const snapshot = () => ({ schemaVersion: 1, helper, invocation, call, count, omitted: Math.max(0, count - records.length), duplicateStarts: duplicates, records: records.map(r => ({ ...r })), ...assistantSnapshot() });
  const emit = () => { try { publish(snapshot()); } catch { /* observation cannot change execution */ } };
  function fail(at, error, tool = unavailable) {
    if (error && typeof error === 'object') { if (seenErrors.has(error)) return; seenErrors.add(error); }
    count++;
    const record = { sequence: count, step: steps.has(at) ? at : 'preparation', tool: tools.has(tool) ? tool : unavailable, ...literal(error, [...ownedPaths, ...diagnosticPaths(diagnosticAuthority)]) };
    if (records.length < 4) records.push(record); else records[3] = record; // first three + last
    emit();
  }
  function event(e) {
    if (e?.type === 'tool_execution_start' && tools.has(e.toolName) && typeof e.toolCallId === 'string') {
      const id = hashId(e.toolCallId);
      if (pending.has(id)) { duplicates++; pending.set(id, unavailable); }
      else if (pending.size < 32) pending.set(id, e.toolName);
    }
    if (e?.type !== 'tool_execution_end' || e.isError !== true) {
      if (e?.type === 'tool_execution_end') pending.delete(hashId(e.toolCallId));
      return;
    }
    const id = hashId(e.toolCallId), tool = pending.get(id); pending.delete(id);
    // Result content is untrusted text, never diagnostic metadata authority.
    // Only a registered tool's start/end pair supplies operation identity.
    const supplied = e.result?.content;
    const content = Array.isArray(supplied) ? supplied : [];
    // Include every text block or fail closed; a late block may label an echo
    // in the first block. Never clip before the complete-input redactor.
    let text='', size=0, inspectable=(supplied === undefined || Array.isArray(supplied)) && content.length <= 256;
    if (inspectable) for (const v of content) {
      if (v?.type !== 'text') continue;
      if (typeof v.text !== 'string') { inspectable=false; break; }
      size += v.text.length + 1;
      if (size > MAX_INPUT) { inspectable=false; break; }
      text += (text ? '\n' : '') + v.text;
    }
    fail('tool-execution', inspectable ? text : 'x'.repeat(MAX_INPUT+1), tool === e.toolName ? tool : unavailable);
  }
  return { snapshot, fail, event,
    selectAssistant(message) {
      const facts = projectWorkerFailureDiagnostics(message);
      assistantTerminal = { state: 'selected', ...(facts ? { failureDiagnostics: facts } : {}) };
      if (facts) { runFailureCount++; retain(runFailures, facts); }
      emit();
    },
    resetAssistant() { assistantTerminal = { state: unavailable }; emit(); },
    recoverAssistant() {
      // auto_retry_end may clear historical prose while the same failing
      // terminal is still selected. Never call that current observation recovered.
      const current = assistantTerminal.failureDiagnostics;
      const keepCurrent = current && runFailures.includes(current);
      for (const facts of runFailures) if (facts !== current) retain(recovered, facts);
      recoveredCount += runFailureCount - (keepCurrent ? 1 : 0);
      runFailures = keepCurrent ? [current] : []; runFailureCount = keepCurrent ? 1 : 0; emit();
    },
    failureSummary() {
      const facts = sanitizeWorkerFailureDiagnostics(assistantTerminal.failureDiagnostics);
      return 'Selected assistant diagnostic observation (display only; no replacement authority): ' +
        (facts ? JSON.stringify(facts) : 'unknown; structured metadata unavailable');
    },
    setStep(value) { step = value; }, get step() { return step; }, emit };
}
// Re-project only producer-created, already sanitized snapshots. Do not use this
// on assistant text or toolResult.details; those are not diagnostic authority.
function projectSnapshot(s, { ownedPaths = [], diagnosticAuthority } = {}) {
  if (s?.schemaVersion !== 1 || !/^[a-f0-9-]{36}$/.test(s.invocation) || !/^[a-f0-9]{64}$/.test(s.call)
    || !['planner','coder','reviewer',unavailable].includes(s.helper) || !Number.isSafeInteger(s.count) || s.count < 0
    || !Array.isArray(s.records) || s.records.length > 4) return null;
  const records = s.records.map(r => ({ sequence: Number.isSafeInteger(r.sequence) && r.sequence > 0 && r.sequence <= s.count ? r.sequence : 0, step: steps.has(r.step) ? r.step : 'preparation', tool: tools.has(r.tool) ? r.tool : unavailable,
    // Round-trip narrow literals and paths, never copy unknown properties.
    ...literal({ message: r.error + (r.operation !== unavailable ? ', ' + r.operation + (r.path !== unavailable ? " '" + r.path + "'" : '') : ''),
      // The producer may have an exact safe exception code without publishable
      // message text. Revalidate it through literal's code/operation/path
      // allowlists rather than losing it in a text-only round trip.
      code: r.code, syscall: r.operation, path: r.path }, [...ownedPaths, ...diagnosticPaths(diagnosticAuthority)]),
    inputTruncated: r.inputTruncated === true }));
  return { schemaVersion: 1, helper: s.helper, invocation: s.invocation, call: s.call, count: s.count,
    omitted: Math.max(0,s.count-records.length), duplicateStarts: Number.isSafeInteger(s.duplicateStarts) && s.duplicateStarts >= 0 ? s.duplicateStarts : 0, records,
    assistantTerminal: { state: s.assistantTerminal?.state === 'selected' ? 'selected' : unavailable,
      ...(s.assistantTerminal?.state === 'selected' && sanitizeWorkerFailureDiagnostics(s.assistantTerminal.failureDiagnostics)
        ? { failureDiagnostics: sanitizeWorkerFailureDiagnostics(s.assistantTerminal.failureDiagnostics) } : {}) },
    recoveredAssistantFailures: projectRecovered(s.recoveredAssistantFailures) };
}
function projectRecovered(value) {
  if (!Number.isSafeInteger(value?.count) || value.count < 0 || !Array.isArray(value.records)
    || value.records.length > 4 || value.records.length > value.count) return { count: 0, omitted: 0, records: [] };
  const records = value.records.map(row => sanitizeWorkerFailureDiagnostics(row?.failureDiagnostics))
    .filter(Boolean).map(failureDiagnostics => ({ failureDiagnostics }));
  return { count: value.count, omitted: Math.max(0, value.count - records.length), records };
}
module.exports = { createCapture, projectSnapshot, literal, hashId, createDiagnosticAuthority };
