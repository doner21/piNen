'use strict';
const fs = require('node:fs');
const { createRequire } = require('node:module');

// Publication is a separate, lossy projection. Never feed it back to the SDK.
function createPublicationSanitizer(sanitize, extension) {
  // Host siblings also run from run/host. Resolve only from the already
  // admitted extension, never from that relocated directory or ambient paths.
  const { inspectPublication, markPublicationIncomplete, PUBLICATION_LIMITS } = createRequire(extension)('./streaming-redactor.cjs');
  const privateStrings = new Set();
  const privateKey = /^(?:error|errorMessage|diagnostics|failureDiagnostics|rawStopReason|responseId|deferred|opaque.*|.*signature|encrypted.*|approvalToken|credentials?|access(?:Token)?|refresh(?:Token)?|accountId|apiKey|authorization|secret|password|token)$/i;
  let incomplete = false, characters = 0;
  const entries = value => Object.entries(value);
  const learn = value => {
    const inspection = inspectPublication(value, privateKey);
    incomplete ||= inspection.incomplete;
    for (const text of inspection.secrets) {
      if (privateStrings.has(text)) continue;
      if (privateStrings.size >= PUBLICATION_LIMITS.strings || characters + text.length > PUBLICATION_LIMITS.characters) { incomplete = true; break; }
      privateStrings.add(text); characters += text.length;
    }
    return inspection.data;
  };
  const extensionFacts = value => sanitize({ extensionLoad: value }).extensionLoad;
  const failureFacts = value => sanitize({ failureDiagnostics: value }).failureDiagnostics;
  const verifierFacts = value => sanitize({ verifierObservation: value }).verifierObservation;
  const dispatchFacts = value => sanitize({ dispatchObservation: value }).dispatchObservation;
  const copy = (value, seen = new WeakSet(), depth = 0) => {
    if (depth > PUBLICATION_LIMITS.depth) { incomplete = true; return '[WITHHELD_LIMIT]'; }
    if (typeof value === 'string') {
      if (incomplete) return '[WITHHELD]';
      for (const secret of [...privateStrings].sort((a, b) => b.length - a.length)) value = value.split(secret).join('[WITHHELD]');
      return value;
    }
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return '[WITHHELD_CYCLE]';
    if (['thinking', 'reasoning', 'redacted_thinking'].includes(value.type)) return { type: value.type, content: '[WITHHELD]' };
    seen.add(value);
    const safeFacts = new Set(['stop', 'length', 'error', 'aborted', 'tool_use', 'unknown', 'reported', 'incomplete', 'pass', 'fail', 'missing', 'accepted_with_reason', 'cancelled', 'paused', 'blocked_infrastructure', 'awaiting_supervisor']);
    const result = Array.isArray(value) ? value.map(v => copy(v, seen, depth + 1)) : Object.fromEntries(entries(value).map(([key, item]) => [key,
      // Revalidate this one structured projection with the worker sanitizer.
      // Do not globally exempt diagnostic strings: raw/nested/echoed prose is
      // still learned and withheld, including forged fields in this envelope.
      key === 'extensionLoad' ? extensionFacts(item)
        : key === 'dispatchObservation' ? dispatchFacts(item)
        : key === 'verifierObservation' ? verifierFacts(item)
        : key === 'failureDiagnostics' ? failureFacts(item)
        // The outer worker sanitizer reprojects assistant metadata. Preserve
        // only its validated numeric release, not a learned raw-string echo.
        : key === 'sdkVersion' && value.role === 'assistant' ? failureFacts({ schemaVersion: 1, stage: 'assistant_terminal', sdkVersion: item })?.sdkVersion
        : ['stopCategory', 'stopReason', 'finalState', 'initialOutcome', 'orchestrationOutcome'].includes(key) && safeFacts.has(item) ? item
        : privateKey.test(key) ? '[WITHHELD]' : copy(item, seen, depth + 1)]));
    seen.delete(value); return result;
  };
  return { learn, value(value) { const data = learn(value); const wasIncomplete = incomplete; let copied = copy(data); if (incomplete && !wasIncomplete) copied = copy(data); const result = sanitize(copied); return incomplete ? markPublicationIncomplete(result) : result; } };
}

const memoryReads = ['isPersisted', 'getCwd', 'getSessionDir', 'usesDefaultSessionDir', 'getSessionId', 'getSessionFile', 'getSessionName', 'getLeafId', 'getLeafEntry', 'getEntry', 'getChildren', 'getLabel', 'getBranch', 'buildContextEntries', 'buildSessionProjection', 'buildSessionContext', 'getHeader', 'getEntries', 'getTree'];
const memoryWrites = ['appendMessage', 'appendThinkingLevelChange', 'appendModelChange', 'appendUsage', 'appendCompaction', 'appendCustomEntry', 'appendSessionInfo', 'appendCustomMessageEntry', 'appendContextEdit', 'appendLabelChange', 'branch', 'resetLeaf', 'branchWithSummary'];
function probeMemorySessionApi(SessionManager, cwd) {
  if (typeof SessionManager?.inMemory !== 'function') throw Error('SUPPORTED_MEMORY_SESSION_API_REQUIRED');
  const raw = SessionManager.inMemory(cwd);
  for (const key of [...memoryReads, ...memoryWrites]) {
    if (typeof raw?.[key] !== 'function') throw Error('SUPPORTED_MEMORY_SESSION_API_REQUIRED: ' + key);
  }
  if (raw.isPersisted() || raw.getSessionFile() !== undefined) throw Error('PRIVATE_CONTEXT_MUST_REMAIN_MEMORY_ONLY');
  return raw;
}
function createPrivateContextMirror(SessionManager, cwd, mirrorPath, publication) {
  // Check before opening the mirror: an incompatible SDK must leave no open fd.
  const raw = probeMemorySessionApi(SessionManager, cwd);
  const assertMemory = () => {
    if (raw.isPersisted() || raw.getSessionFile() !== undefined) throw Error('PRIVATE_CONTEXT_MUST_REMAIN_MEMORY_ONLY');
  };
  assertMemory();
  // Keep the owned descriptor, not a re-openable path. No transcript values,
  // headers, opaque metadata or tool descriptors are written to this mirror.
  const fd = fs.openSync(mirrorPath, 'wx', 0o600);
  fs.writeSync(fd, JSON.stringify({ artifactType: 'HOST_DIAGNOSTIC_ONLY', replayable: false, contextPersistence: 'memory-only' }) + '\n');
  let count = 0, closed = false;
  const flush = () => {
    assertMemory();
    const entries = raw.getEntries();
    for (const entry of entries.slice(count)) {
      const role = entry.message?.role;
      fs.writeSync(fd, JSON.stringify({ diagnosticOnly: true, entryType: ['message', 'custom', 'custom_message', 'compaction', 'context_edit', 'branch_summary', 'label', 'session_info', 'usage', 'model_change', 'thinking_level_change'].includes(entry.type) ? entry.type : 'unknown', ...(role ? { role: ['system', 'user', 'assistant', 'toolResult', 'custom'].includes(role) ? role : 'other' } : {}) }) + '\n');
    }
    count = entries.length;
  };
  // Explicit supported public surface, not a proxy exposing SDK backing fields,
  // private methods, constructor, or future persistence/import methods.
  const sessionManager = Object.create(null);
  const reads = memoryReads, writes = memoryWrites;
  for (const key of [...reads, ...writes]) {
    if (typeof raw[key] !== 'function') throw Error('SUPPORTED_MEMORY_SESSION_API_REQUIRED');
    sessionManager[key] = (...args) => {
      assertMemory();
      if (writes.includes(key)) publication.learn(args);
      const result = raw[key](...args); // Original replay values; no live mutation or redaction.
      assertMemory();
      if (writes.includes(key)) flush();
      return result;
    };
  }
  for (const key of ['setSessionFile', 'setSessionDir', 'newSession', 'createBranchedSession']) sessionManager[key] = () => { throw Error('PRIVATE_CONTEXT_MUST_REMAIN_MEMORY_ONLY'); };
  Object.freeze(sessionManager);
  return { sessionManager, mirrorPath, close() { if (!closed) { closed = true; fs.closeSync(fd); } } };
}
module.exports = { createPrivateContextMirror, createPublicationSanitizer, probeMemorySessionApi };
