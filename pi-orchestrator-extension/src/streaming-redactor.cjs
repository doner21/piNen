const { StringDecoder } = require("node:string_decoder");

const KEY = String.raw`(?:(?:x[_-])?api[_-]?key|x[_-]goog[_-]api[_-]key|client[_-]?(?:secret|assertion)|private[_-]?key|code[_-]?verifier|(?:session|security)[_-]?token|(?:proxy[_-])?authorization|(?:set[_-])?cookie|access(?:[_-]?token)?|refresh(?:[_-]?token)?|id[_-]?token|account[_-]?id|(?:reasoning|thinking|thought|text)[_-]?signature|signature|encrypted[_-]?(?:content|reasoning)|approval[_-]?token|auth(?:orization)?[_-]?token|token|secret|password|passwd|credentials?|(?:[A-Z][A-Z0-9_]*_)(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|SECRET_ACCESS_KEY|CREDENTIAL))`;
const PREFIX = new RegExp(String.raw`(?:(["'])${KEY}\1\s*:\s*(["']?)|\b(${KEY})\s*[:=]\s*(["']?)|--${KEY}(?:=|\s+)\s*(["']?)|\bAuthorization\s*:\s*(?:Basic|Bearer|Token)\s+(["']?)|\bBearer\s+(["']?))$`, "i");

const QUOTED_KEY = new RegExp(String.raw`(["'])${KEY}\1$`, "i");

class StreamingSecretRedactor {
  constructor() {
    this.decoder = new StringDecoder("utf8");
    this.pending = "";
    this.mode = "normal";
    this.quote = undefined;
    this.containerQuote = undefined;
    this.skipLeadingSpace = false;
    this.awaitingValueStart = false;
    this.lineValue = false;
    this.urlBuffer = "";
    this.urlHasColon = false;
    this.unicodeEscape = "";
    this.authScheme = "";
    this.authLeadingSpace = false;
  }
  push(value) {
    const text = Buffer.isBuffer(value) ? this.decoder.write(value) : String(value);
    if (this.mode === "normal" && !this.unicodeEscape && !text.includes("\\")) {
      const combined = this.pending + text;
      if (!/(?:bearer|authorization|access|refresh|signature|account|encrypted|token|secret|password|passwd|credential|key|cookie|assertion|verifier|:\/\/)/i.test(combined)) {
        const keep = Math.min(512, combined.length);
        this.pending = combined.slice(combined.length - keep);
        return combined.slice(0, combined.length - keep);
      }
    }
    let output = "";
    for (const character of text) output += this._decodedCharacter(character);
    return output;
  }
  finish() {
    let output = this.decoder.end();
    if (output) {
      let decoded = "";
      for (const character of output) decoded += this._character(character);
      output = decoded;
    }
    if (this.mode === "normal") output += this.pending;
    else if (this.mode === "url" && !this.urlHasColon) output += this.urlBuffer;
    else if (this.mode === "authorization") output += "[REDACTED]";
    this.pending = "";
    this.urlBuffer = "";
    return output;
  }
  _decodedCharacter(character) {
    // Decode JSON key unicode escapes BEFORE lexical matching. Carry incomplete
    // escapes across deltas; no prefix of a possible credential is published.
    if (this.mode !== "normal" && this.mode !== "key") return this._character(character);
    if (!this.unicodeEscape) {
      if (character === "\\") { this.unicodeEscape = character; return ""; }
      return this._character(character);
    }
    this.unicodeEscape += character;
    if (/^\\u[0-9a-f]{0,3}$/i.test(this.unicodeEscape)) return "";
    const buffered = this.unicodeEscape;
    this.unicodeEscape = "";
    if (/^\\u[0-9a-f]{4}$/i.test(buffered)) return this._character(String.fromCharCode(parseInt(buffered.slice(2), 16)));
    let output = "";
    for (const c of buffered) output += this._character(c);
    return output;
  }
  _character(character) {
    if (this.mode === "authorization") {
      if (!this.authScheme && /[ \t]/.test(character)) { this.authLeadingSpace = true; return character; }
      const buffered = this.authScheme + character;
      if (/^(?:Basic|Bearer|Token)$/i.test(this.authScheme) && /[ \t]/.test(character)) {
        this.mode = "redact"; this.authScheme = "";
        this.awaitingValueStart = true; this.skipLeadingSpace = true; this.lineValue = false;
        return buffered + "[REDACTED]";
      }
      if (["basic", "bearer", "token"].some(scheme => scheme.startsWith(buffered.toLowerCase()))) {
        this.authScheme = buffered; return "";
      }
      this.mode = "redact"; this.authScheme = "";
      this.awaitingValueStart = false; this.skipLeadingSpace = false; this.lineValue = this.authLeadingSpace;
      let output = "[REDACTED]";
      for (const c of buffered) output += this._character(c);
      return output;
    }
    if (this.mode === "key") {
      if (/\s/.test(character)) return character;
      if (character === ":") {
        this.mode = "redact"; this.awaitingValueStart = true;
        this.skipLeadingSpace = true; this.lineValue = false; this.quote = undefined;
        return character + "[REDACTED]";
      }
      this.mode = "normal";
    }
    if (this.mode === "redactAfterQuote") {
      if (character === "'" || character === '"') { this.mode = "redact"; this.quote = character; return ""; }
      if (character === "\\") { this.mode = "redactEscape"; return ""; }
      if (/\s/.test(character) || ";,|&()<>}]".includes(character)) { this.mode = "normal"; return character; }
      this.mode = "redact";
      return "";
    }
    if (this.mode === "redact") {
      if (this.awaitingValueStart) {
        if (/[ \t]/.test(character)) { this.lineValue = true; return ""; }
        this.awaitingValueStart = false;
        if (character === "'" || character === '"') { this.quote = character; return ""; }
      }
      if (this.skipLeadingSpace && /[ \t]/.test(character)) return "";
      this.skipLeadingSpace = false;
      if (this.quote) {
        if (character === this.quote) {
          this.quote = undefined;
          if (this.containerQuote === character) { this.containerQuote = undefined; return character; }
          this.mode = "redactAfterQuote";
          return "";
        }
        if (character === "\\") { this.mode = "redactEscape"; return ""; }
        return "";
      }
      if (character === "'" || character === '"') { this.quote = character; return ""; }
      if (character === "\\") { this.mode = "redactEscape"; return ""; }
      if (this.lineValue) {
        if (character === "\n" || character === "\r" || character === ";") { this.mode = "normal"; this.lineValue = false; return character; }
        return "";
      }
      if (/\s/.test(character) || ";,|&()<>".includes(character)) { this.mode = "normal"; return character; }
      return "";
    }
    if (this.mode === "redactEscape") { this.mode = "redact"; return ""; }
    if (this.mode === "url") {
      if (character === "@" && this.urlHasColon) {
        this.mode = "normal"; this.urlBuffer = ""; this.urlHasColon = false;
        return "[REDACTED]@";
      }
      if (/\s/.test(character) || character === "/" || character === "?" || character === "#" || character === '"' || character === "'") {
        const buffered = this.urlHasColon ? "[REDACTED]" : this.urlBuffer;
        this.mode = "normal"; this.urlBuffer = ""; this.urlHasColon = false;
        return buffered + character;
      }
      if (character === ":") this.urlHasColon = true;
      if (this.urlBuffer.length < 1024) this.urlBuffer += character;
      else if (!this.urlHasColon) this.urlHasColon = true; // fail safe for an unbounded authority
      return "";
    }

    this.pending += character;
    if (this.pending.endsWith("://")) {
      const prefix = this.pending;
      this.pending = "";
      this.mode = "url";
      return prefix;
    }
    const match = PREFIX.exec(this.pending);
    if (match) {
      const matched = match[0];
      const before = this.pending.slice(0, match.index);
      this.pending = "";
      this.mode = "redact";
      const trailing = matched.at(-1);
      const containerQuote = before.endsWith("'") ? "'" : before.endsWith('"') ? '"' : undefined;
      this.containerQuote = containerQuote;
      this.quote = trailing === "'" || trailing === '"' ? trailing : containerQuote;
      this.awaitingValueStart = !this.quote;
      this.skipLeadingSpace = !this.quote;
      this.lineValue = false;
      // The generic key matches at the colon before a header's scheme arrives.
      // Buffer only a possible scheme; never publish an unrecognized value.
      if (/^(?:proxy[_-])?authorization$/i.test(match[3] || "") && matched.endsWith(":")) {
        this.mode = "authorization"; this.authScheme = ""; this.authLeadingSpace = false;
        return before + matched;
      }
      return before + matched + "[REDACTED]";
    }
    if (QUOTED_KEY.test(this.pending)) {
      const prefix = this.pending; this.pending = ""; this.mode = "key";
      return prefix;
    }
    if (this.pending.length > 1024) {
      const emit = this.pending.slice(0, this.pending.length - 512);
      this.pending = this.pending.slice(-512);
      return emit;
    }
    return "";
  }
}

function redactCompleteText(value) {
  const redactor = new StreamingSecretRedactor();
  const text = String(value);
  let output = "";
  for (let offset = 0; offset < text.length; offset += 16 * 1024) {
    output += redactor.push(text.slice(offset, offset + 16 * 1024));
  }
  return output + redactor.finish();
}

const SENSITIVE_KEY = new RegExp(`^${KEY}$`, 'i');

function safeStopCategory(value) {
  const reason = typeof value === 'string' ? value.toLowerCase() : '';
  return ['stop', 'end_turn', 'completed'].includes(reason) ? 'stop'
    : ['length', 'max_tokens', 'context_length', 'context_exhausted'].includes(reason) ? 'length'
    : ['error', 'aborted'].includes(reason) ? reason
    : ['tooluse', 'tool_use'].includes(reason) ? 'tool_use' : 'unknown';
}
function safeTerminalFacts(message) {
  const stopCategory = safeStopCategory(message?.stopReason);
  const text = typeof message?.content === 'string' ? message.content : Array.isArray(message?.content)
    ? message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('') : '';
  const reportPresent = message?.role === 'assistant' && text.trim().length > 0;
  return { stopCategory, reportPresent, finalState: stopCategory === 'stop' && reportPresent && !message?.errorMessage && !message?.error ? 'reported' : 'incomplete' };
}

// Fixed vocabularies, not lexical identifier patterns: opaque codes/names may
// themselves be credentials. These facts are observations, NEVER retry authority.
const DIAGNOSTIC_TYPES = ['provider_transport_failure', 'provider_response_failure', 'provider_protocol_failure'];
const ERROR_NAMES = ['Error', 'TypeError', 'SyntaxError', 'AbortError', 'APIError', 'APIConnectionError', 'APIConnectionTimeoutError', 'RateLimitError', 'AuthenticationError', 'PermissionDeniedError', 'BadRequestError', 'InternalServerError', 'CodexApiError', 'CodexProtocolError'];
// Display-only extension. Do not change ERROR_NAMES: it also gates retries.
const TERMINAL_ERROR_NAMES = [...ERROR_NAMES, 'WebSocketCloseError'];
const ERROR_CODES = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ABORT_ERR', 'rate_limit_exceeded', 'usage_limit_reached', 'insufficient_quota', 'invalid_api_key', 'authentication_error', 'permission_denied', 'context_length_exceeded', 'invalid_request_error', 'server_error', 'overloaded_error', 'content_policy_violation'];
const TRANSPORTS = ['auto', 'sse', 'websocket'];
const pickEnum = (value, allowed) => allowed.includes(value) ? value : undefined;
// Diagnostic input is untrusted data. Never invoke getters, even before JSONL.
function diagnosticRecord(value) {
  try {
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(value))
      .filter(([, descriptor]) => 'value' in descriptor).map(([key, descriptor]) => [key, descriptor.value]));
  } catch { return {}; }
}
function diagnosticData(value, key) {
  try {
    for (let depth = 0; value && depth < 4; depth++, value = Object.getPrototypeOf(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor) return 'value' in descriptor ? descriptor.value : undefined;
    }
  } catch {}
}
function diagnosticUnavailable(value, keys = ['name', 'errorName', 'code', 'errorCode', 'status', 'statusCode', 'httpStatus']) {
  try {
    for (const key of keys) {
      let current = value;
      for (let depth = 0; current && depth < 4; depth++, current = Object.getPrototypeOf(current)) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (descriptor) { if (!('value' in descriptor)) return true; break; }
      }
    }
    return false;
  } catch { return true; }
}
function diagnosticErrorFacts(value, names = ERROR_NAMES) {
  const raw = value;
  value = diagnosticRecord(value);
  for (const key of ['name', 'code', 'status', 'statusCode']) if (value[key] === undefined) value[key] = diagnosticData(raw, key);
  const errorName = pickEnum(value?.errorName ?? value?.name, names);
  const errorCode = pickEnum(value?.errorCode ?? value?.code, ERROR_CODES);
  const status = value?.httpStatus ?? value?.status ?? value?.statusCode;
  return { ...(errorName ? { errorName } : {}), ...(errorCode ? { errorCode } : {}),
    ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}) };
}
function diagnosticRetryExcluded(value) {
  if (!value || typeof value !== 'object') return false;
  if (diagnosticUnavailable(value)) return true;
  const raw = value;
  value = diagnosticRecord(value);
  const name = value.errorName ?? diagnosticData(raw, 'name'), code = value.errorCode ?? diagnosticData(raw, 'code');
  const status = value.httpStatus ?? diagnosticData(raw, 'status') ?? diagnosticData(raw, 'statusCode');
  return status !== undefined || typeof name === 'string' && (!ERROR_NAMES.includes(name) || /Authentication|PermissionDenied|RateLimit|BadRequest|Abort|Protocol|Syntax/.test(name))
    || typeof code === 'string' && (!ERROR_CODES.includes(code) || /auth|api_key|permission|rate_limit|usage_limit|quota|policy|context_length|invalid_request|ABORT/.test(code));
}
/** Revalidate on read as well as write; sidecars and supplied safe fields are
 * data, not trusted host objects. No bodies, stack, prose, headers or IDs. */
function sanitizeTerminalObservation(value) {
  value = diagnosticRecord(value);
  const origin = pickEnum(value.origin, ['setup', 'request', 'http', 'stream']);
  const actualTransport = pickEnum(value.actualTransport, ['sse', 'websocket']);
  const time = number => Number.isSafeInteger(number) && number > 0 && number <= 8640000000000000;
  const failureReceivedAtMs = time(value.failureReceivedAtMs) ? value.failureReceivedAtMs : undefined;
  const requestStartedAtMs = actualTransport && time(value.requestStartedAtMs)
    && (failureReceivedAtMs === undefined || value.requestStartedAtMs <= failureReceivedAtMs) ? value.requestStartedAtMs : undefined;
  if (!origin) return undefined;
  return { origin, ...diagnosticErrorFacts(value, TERMINAL_ERROR_NAMES), ...(actualTransport ? { actualTransport } : {}),
    ...(requestStartedAtMs !== undefined ? { requestStartedAtMs } : {}),
    ...(failureReceivedAtMs !== undefined ? { failureReceivedAtMs } : {}) };
}
function sanitizeWorkerFailureDiagnostics(value) {
  const unavailable = diagnosticUnavailable(value, ['diagnostics', 'retryExcluded', 'errorName', 'errorCode', 'httpStatus']);
  value = diagnosticRecord(value);
  if (!value || value.schemaVersion !== 1 || value.stage !== 'assistant_terminal') return undefined;
  const facts = diagnosticErrorFacts(value);
  // Numeric release only, no arbitrary prerelease/build strings.
  if (typeof value.sdkVersion === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value.sdkVersion)) facts.sdkVersion = value.sdkVersion;
  const excluded = item => item.httpStatus !== undefined || /Authentication|PermissionDenied|RateLimit|BadRequest|Abort|Protocol|Syntax/.test(item.errorName ?? '')
    || /auth|api_key|permission|rate_limit|usage_limit|quota|policy|context_length|invalid_request|ABORT/.test(item.errorCode ?? '');
  const retryExcluded = unavailable || value.retryExcluded === true || diagnosticRetryExcluded(value) || excluded(facts)
    || (Array.isArray(value.diagnostics) ? value.diagnostics : []).some(item => diagnosticRetryExcluded(item) || excluded(diagnosticErrorFacts(item)));
  const terminalObservation = sanitizeTerminalObservation(value.terminalObservation);
  const diagnostics = (Array.isArray(value.diagnostics) ? value.diagnostics.slice(-8) : []).map(raw => {
    const item = diagnosticRecord(raw);
    const type = pickEnum(item?.type, DIAGNOSTIC_TYPES);
    if (!type) return undefined;
    const configuredTransport = pickEnum(item?.configuredTransport, TRANSPORTS), fallbackTransport = pickEnum(item?.fallbackTransport, TRANSPORTS);
    return { type, ...diagnosticErrorFacts(item), ...(configuredTransport ? { configuredTransport } : {}),
      ...(fallbackTransport ? { fallbackTransport } : {}), ...(typeof item?.eventsEmitted === 'boolean' ? { eventsEmitted: item.eventsEmitted } : {}) };
  }).filter(Boolean);
  return { schemaVersion: 1, stage: 'assistant_terminal', structuredMetadata: Object.keys(facts).length || diagnostics.length || terminalObservation ? 'present' : 'unavailable', ...facts, ...(retryExcluded ? { retryExcluded: true } : {}), diagnostics,
    ...(terminalObservation ? { terminalObservation } : {}) };
}
/** Project the PUBLIC SDK diagnostic shape before redaction destroys it. A
 * transport fallback diagnostic is history, not proof of the terminal cause.
 * Never parse provider prose/body to manufacture structured facts. */
function projectWorkerFailureDiagnostics(message) {
  const unavailable = diagnosticUnavailable(message, ['error', 'diagnostics', 'errorMessage', 'errorName', 'errorCode', 'httpStatus']);
  message = diagnosticRecord(message);
  if (message?.role !== 'assistant' || !(['error', 'aborted', 'length'].includes(safeStopCategory(message.stopReason)) || message.errorMessage || message.error)) return undefined;
  // Existing facts are independently revalidated, then overlaid by fresh raw
  // facts. Sanitized error/prose placeholders must not erase earlier metadata.
  const prior = sanitizeWorkerFailureDiagnostics(message.failureDiagnostics);
  const rawDiagnostics = Array.isArray(message.diagnostics) ? message.diagnostics.map(raw => {
    const item = diagnosticRecord(raw);
    return { ...item, unavailable: diagnosticUnavailable(raw), error: item.error, details: diagnosticRecord(item.details) };
  }) : undefined;
  // Independent observation; never reorder/truncate eligibility-bearing history
  // or promote newly available status/code into replacement authority.
  const observed = rawDiagnostics?.filter(item => item.type === 'codex_terminal_observation_v1').at(-1);
  return sanitizeWorkerFailureDiagnostics({ ...prior, schemaVersion: 1, stage: 'assistant_terminal',
    ...diagnosticErrorFacts(message), ...diagnosticErrorFacts(message.error),
    ...(unavailable || prior?.retryExcluded || diagnosticRetryExcluded(message) || diagnosticRetryExcluded(message.error)
      || (rawDiagnostics ?? []).filter(item => item.type !== 'codex_terminal_observation_v1').some(item => item.unavailable || diagnosticRetryExcluded(item) || diagnosticRetryExcluded(item?.error)) ? { retryExcluded: true } : {}),
    sdkVersion: message.sdkVersion ?? prior?.sdkVersion,
    terminalObservation: observed ? sanitizeTerminalObservation(observed.details) : prior?.terminalObservation,
    diagnostics: rawDiagnostics ? rawDiagnostics.filter(item => item.type !== 'codex_terminal_observation_v1').map(item => ({
      type: item?.type, ...diagnosticErrorFacts(item?.error), configuredTransport: item?.details?.configuredTransport,
      fallbackTransport: item?.details?.fallbackTransport, eventsEmitted: item?.details?.eventsEmitted,
    })) : prior?.diagnostics });
}

// Independently rebuild exactly eight primitive observation fields. Constants
// are categories, not secret echoes; no caller subtree or extra key is exempt.
function sanitizeDispatchObservation(value) {
  if (!value || typeof value !== 'object') return undefined;
  value = diagnosticRecord(value);
  return {
    origin: pickEnum(value.origin, ['command', 'tool', 'unknown']) ?? 'unknown',
    action: pickEnum(value.action, ['run', 'inspect', 'continue', 'accept', 'pause', 'cancel', 'unknown']) ?? 'unknown',
    stage: pickEnum(value.stage, ['guard', 'execute', 'observe']) ?? 'execute',
    returnedStatus: pickEnum(value.returnedStatus, ['not_returned', 'unknown', 'pass', 'fail', 'error', 'incomplete', 'cancelled', 'paused', 'blocked_infrastructure', 'terminal', 'awaiting_supervisor', 'plan_checkpoint']) ?? 'unknown',
    terminalOutcome: pickEnum(value.terminalOutcome, ['pass', 'fail', 'accepted_with_reason', 'cancelled', 'none']) ?? 'none',
    checkpointKind: pickEnum(value.checkpointKind, ['plan', 'executor', 'verifier', 'none']) ?? 'none',
    eligible: value.eligible === true,
    refusalCategory: pickEnum(value.refusalCategory, ['none', 'guard_refused', 'execution_threw', 'tool_is_error', 'run_identity_mismatch', 'host_refused']) ?? 'host_refused',
  };
}

// Reject unknown keys (including symbols/nonenumerables), accessors and custom
// prototypes. Read descriptors only; malformed facts remain absent, never false.
function exactObservationRecord(value, keys) {
  try {
    if (!value || typeof value !== 'object' || publicationTypes.isProxy(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length > keys.length) return undefined;
    const descriptors = Object.create(null);
    for (const key of ownKeys) descriptors[key] = Object.getOwnPropertyDescriptor(value, key);
    if (ownKeys.some(key => !keys.includes(key) || !descriptors[key] || !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable)) return undefined;
    return descriptors;
  } catch { return undefined; }
}
// Display-only host vocabulary. Matching this shape establishes no provenance
// or admission authority. Rebuild every leaf; never exempt caller subtrees.
function sanitizeWorkerExtensionLoad(value) {
  const keys = ['boundary', 'count', 'overflow', 'diagnostics', 'loaded'];
  const record = exactObservationRecord(value, keys);
  if (!record || keys.some(key => !record[key])) return undefined;
  const count = record.count.value, overflow = record.overflow.value;
  if (record.boundary.value !== 'worker-preparation/resource-loader' || !Number.isSafeInteger(count)
    || count < 1 || count > 16 || typeof overflow !== 'boolean' || overflow && count !== 16) return undefined;
  const array = (value, cap) => {
    try {
      if (!Array.isArray(value) || publicationTypes.isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype) return undefined;
      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.length > cap + 1) return undefined;
      const descriptors = Object.create(null);
      for (const key of ownKeys) descriptors[key] = Object.getOwnPropertyDescriptor(value, key);
      const length = descriptors.length?.value;
      if (!Number.isSafeInteger(length) || length < 0 || length > cap
        || Reflect.ownKeys(descriptors).length !== length + 1) return undefined;
      const result = [];
      for (let i = 0; i < length; i++) {
        const d = descriptors[String(i)];
        if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) return undefined;
        result.push(d.value);
      }
      return result;
    } catch { return undefined; }
  };
  const entries = array(record.diagnostics.value, 16), loaded = array(record.loaded.value, 3);
  if (!entries || entries.length !== count || !loaded) return undefined;
  const identities = ['monitor-bootstrap', 'no-output-monitor', 'execution-constraints'];
  const categories = ['missing-explicit-path', 'invalid-factory', 'load-failure', 'registration-conflict', 'unknown'];
  const diagnostics = [];
  for (const entry of entries) {
    const pair = exactObservationRecord(entry, ['identity', 'category']);
    const identity = pair?.identity?.value, category = pair?.category?.value;
    if (![...identities, 'unknown'].includes(identity) || !categories.includes(category)) return undefined;
    diagnostics.push({ identity, category });
  }
  let prior = -1;
  for (const label of loaded) {
    const index = identities.indexOf(label);
    if (index <= prior) return undefined;
    prior = index;
  }
  return { boundary: 'worker-preparation/resource-loader', count, overflow, diagnostics, loaded: [...loaded] };
}
function verifierDecisionRecord(value) {
  const keys = ["anyRootFail", "allRootsPass", "anyCriterionFail", "blockingInvalidVerifierJson", "blockingIncompleteRecoveredVerdict", "numericGateFailed"];
  const descriptors = exactObservationRecord(value, keys);
  if (!descriptors || keys.some(key => typeof descriptors[key]?.value !== 'boolean')) return undefined;
  return { anyRootFail: descriptors.anyRootFail.value, allRootsPass: descriptors.allRootsPass.value, anyCriterionFail: descriptors.anyCriterionFail.value, blockingInvalidVerifierJson: descriptors.blockingInvalidVerifierJson.value, blockingIncompleteRecoveredVerdict: descriptors.blockingIncompleteRecoveredVerdict.value, numericGateFailed: descriptors.numericGateFailed.value };
}
// Existing categories plus optional exact-key decision inputs. Missing or
// malformed inputs are unknown (absent), not an all-false record.
function sanitizeVerifierObservation(value) {
  if (!value || typeof value !== 'object') return undefined;
  const record = exactObservationRecord(value, ['reason', 'reviewerCreation', 'decisionInputs']);
  const decisionInputs = verifierDecisionRecord(record?.decisionInputs?.value);
  return {
    reason: pickEnum(record?.reason?.value, ['pass', 'verdict_rejected', 'workspace_integrity', 'resource_closure', 'role_recovery', 'unknown']) ?? 'unknown',
    reviewerCreation: pickEnum(record?.reviewerCreation?.value, ['not_requested', 'released_unknown', 'root_observed', 'unknown']) ?? 'unknown',
    ...(decisionInputs ? { decisionInputs } : {}),
  };
}

// One finite publication policy shared by worker and host. This inspects data
// descriptors, not arbitrary object semantics. Internal slots/closures are not
// interpreted. Proxies are unsupported (no reflection traps are attempted);
// reflection itself is not a sandbox for hostile in-process code.
const { types: publicationTypes } = require('node:util');
const PUBLICATION_INCOMPLETE = 'publicationPrivacy';
const PUBLICATION_LIMITS = Object.freeze({ nodes: 4096, descriptors: 32768, prototypes: 32, depth: 64, strings: 2048, characters: 1048576 });
const publicationIntrinsics = new Set([Map, Set, WeakMap, WeakSet, Date, RegExp, Promise, ArrayBuffer, DataView,
  Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Error, Function].map(c => c.prototype));
function inspectPublication(value, privateKey = SENSITIVE_KEY) {
  const secrets = new Set(), records = new WeakMap(), publicSeen = new WeakSet(), privateSeen = new WeakSet();
  let incomplete = false, nodes = 0, descriptors = 0, strings = 0, characters = 0;
  const fail = () => { incomplete = true; };
  const read = node => {
    if (records.has(node)) return records.get(node);
    if (++nodes > PUBLICATION_LIMITS.nodes || publicationTypes.isProxy(node)
      || ['isMap','isSet','isWeakMap','isWeakSet','isDate','isRegExp','isPromise','isAnyArrayBuffer','isArrayBufferView','isNativeError','isBoxedPrimitive','isModuleNamespaceObject','isExternal','isKeyObject','isCryptoKey','isGeneratorObject','isArgumentsObject'].some(name => publicationTypes[name]?.(node))) { fail(); return undefined; }
    const record = { entries: [], prototype: null, supported: true };
    records.set(node, record);
    try {
      record.prototype = Object.getPrototypeOf(node);
      const keys = Reflect.ownKeys(node);
      if (keys.length > PUBLICATION_LIMITS.descriptors - descriptors) { fail(); record.supported = false; return record; }
      descriptors += keys.length;
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(node, key);
        if (!d || !Object.hasOwn(d, 'value')) { fail(); continue; }
        record.entries.push([key, d.value, d.enumerable]);
      }
    } catch { fail(); record.supported = false; }
    return record;
  };
  // Finish public discovery before private collection spends the shared budget.
  // Separate queues/visited sets let a shared public reference still teach privacy.
  const publicQueue = [[value, false, 0]], privateQueue = [];
  const enqueue = (node, hidden, depth) => (hidden ? privateQueue : publicQueue).push([node, hidden, depth]);
  while (publicQueue.length || privateQueue.length) {
    const [node, privateParent, depth] = (publicQueue.length ? publicQueue : privateQueue).pop();
    if (typeof node === 'string') {
      if (++strings > PUBLICATION_LIMITS.strings || (characters += node.length) > PUBLICATION_LIMITS.characters) { fail(); continue; }
      if (privateParent && node) secrets.add(node);
      continue;
    }
    if (typeof node === 'function' || typeof node === 'symbol' || typeof node === 'bigint') { fail(); continue; }
    if (!node || typeof node !== 'object') continue;
    const visited = privateParent ? privateSeen : publicSeen;
    if (visited.has(node)) continue;
    visited.add(node);
    if (depth > PUBLICATION_LIMITS.depth) { fail(); continue; }
    const own = read(node);
    if (!own) continue;
    const type = own.entries.find(([k]) => k === 'type')?.[1];
    const hidden = privateParent || ['thinking', 'reasoning', 'redacted_thinking'].includes(type);
    let current = node, record = own, prototypeDepth = 0;
    while (record) {
      for (const [key, item, enumerable] of record.entries) {
        if (key === PUBLICATION_INCOMPLETE && item === 'incomplete') fail();
        const inherited = current !== node;
        const privateItem = hidden || inherited || !enumerable || typeof key === 'symbol' || privateKey.test(key);
        if (key === 'extensionLoad') {
          if (privateItem || !sanitizeWorkerExtensionLoad(item)) enqueue(item, true, depth + 1);
        } else enqueue(item, privateItem, depth + 1);
      }
      current = record.prototype;
      if (!current || current === Object.prototype || current === Array.prototype) break;
      if (publicationIntrinsics.has(current) || ++prototypeDepth > PUBLICATION_LIMITS.prototypes) { fail(); break; }
      record = read(current);
    }
  }
  // Snapshot only the inspected own enumerable data. Prototype data is learned
  // privately, never promoted into a display envelope. No caller .map/toJSON.
  const copies = new WeakMap();
  const snapshot = (node, depth = 0) => {
    if (!node || typeof node !== 'object') return typeof node === 'function' || typeof node === 'symbol' || typeof node === 'bigint' ? undefined : node;
    if (copies.has(node)) return copies.get(node);
    const record = records.get(node);
    if (!record?.supported || depth > PUBLICATION_LIMITS.depth) { fail(); return '[WITHHELD_UNAVAILABLE]'; }
    const result = Array.isArray(node) ? [] : Object.create(null);
    copies.set(node, result);
    for (const [key, item, enumerable] of record.entries) {
      if (typeof key !== 'string' || !enumerable || key === PUBLICATION_INCOMPLETE) continue;
      if (Array.isArray(result) && !/^(?:0|[1-9][0-9]*)$/.test(key)) continue;
      // Do not manufacture a huge sparse array from an untrusted index.
      if (Array.isArray(result) && Number(key) >= PUBLICATION_LIMITS.descriptors) { fail(); continue; }
      Object.defineProperty(result, key, { value: key === 'extensionLoad' ? sanitizeWorkerExtensionLoad(item) : snapshot(item, depth + 1), enumerable: true, writable: true, configurable: true });
    }
    return result;
  };
  const data = snapshot(value);
  return { data, secrets, incomplete };
}
function markPublicationIncomplete(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { publicationPrivacy: 'incomplete', value };
  value[PUBLICATION_INCOMPLETE] = 'incomplete';
  return value;
}

// Objects remain objects; inspect the original graph before any lossy copying.
function sanitizeWorkerValue(input) {
  let { data, secrets, incomplete } = inspectPublication(input);
  const seen = new WeakSet();
  const project = (value, depth = 0) => {
  if (depth > PUBLICATION_LIMITS.depth) { incomplete = true; return '[WITHHELD_LIMIT]'; }
  if (typeof value === 'string') {
    if (incomplete) return '[WITHHELD]';
    for (const secret of [...secrets].sort((a,b) => b.length-a.length)) value = value.split(secret).join('[REDACTED]');
    return sanitizeWorkerText(value);
  }
  if (!value || typeof value !== 'object') return value;
  if (['thinking', 'reasoning', 'redacted_thinking'].includes(value.type)) return { type: value.type, content: '[WITHHELD]' };
  if (seen.has(value)) return '[WITHHELD_CYCLE]';
  seen.add(value);
  const out = Array.isArray(value) ? value.map(v => project(v, depth + 1))
    : Object.fromEntries(Object.entries(diagnosticRecord(value)).map(([key, v]) => [key,
      key === PUBLICATION_INCOMPLETE ? 'incomplete'
      : key === 'extensionLoad' ? sanitizeWorkerExtensionLoad(v)
      : key === 'dispatchObservation' ? sanitizeDispatchObservation(v)
      : key === 'verifierObservation' ? sanitizeVerifierObservation(v)
      : key === 'stopReason' ? safeStopCategory(v)
      : key === 'failureDiagnostics' ? sanitizeWorkerFailureDiagnostics(v)
      : ['rawStopReason', 'diagnostics', 'errorMessage'].includes(key) ? '[WITHHELD_PROVIDER_DIAGNOSTIC]'
      : key === 'error' && (value.role === 'assistant' || ['message_start', 'message_end', 'error', 'message_error'].includes(value.type)) ? { ...(['rate_limit', 'auth', 'not_found', 'setting_refusal', 'cleanup', 'network', 'timeout', 'aborted', 'unknown'].includes(v?.type) ? { type: v.type } : {}), message: '[WITHHELD_PROVIDER_DIAGNOSTIC]' }
      : SENSITIVE_KEY.test(key) ? '[REDACTED]' : project(v, depth + 1)]));
  if (!Array.isArray(out) && value.role === 'assistant') {
    const facts = projectWorkerFailureDiagnostics(value);
    if (facts) out.failureDiagnostics = facts;
    else delete out.failureDiagnostics;
  }
  seen.delete(value);
  return out;
  };
  const wasIncomplete = incomplete;
  let result = project(data);
  // A reconstruction-depth limit can be discovered after an earlier sibling.
  // Rebuild once with withholding already active; never publish that prefix.
  if (incomplete && !wasIncomplete) result = project(data);
  return incomplete ? markPublicationIncomplete(result) : result;
}
function sanitizeWorkerText(text) {
  text = String(text);
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return JSON.stringify(sanitizeWorkerValue(parsed));
  } catch {}
  // A malformed provider body can echo a labelled value elsewhere in its
  // error prose. Learn those labels BEFORE stripping them, then scrub echoes.
  // Consume escape pairs atomically: learning a prefix ending in a backslash
  // would erase the boundary protecting the next space before lexical redaction.
  // Start at a key boundary, not every suffix of a long ordinary command word.
  const labelled = new RegExp(String.raw`["']?\b${KEY}["']?\s*[:=]\s*["']?((?:\\[\s\S]|[^"'\\\s,;}\]])+)`, 'gi');
  const secrets = [...text.matchAll(labelled)]
    .filter(match => !/\bauthorization["']?\s*:\s*["']?(?:Basic|Bearer|Token)$/i.test(match[0]))
    .map(match => match[1]).filter(Boolean);
  const assignment = new RegExp(String.raw`\b${KEY}\s*=\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')`, 'gi');
  for (const match of text.matchAll(assignment)) {
    secrets.push(match[1].slice(1,-1));
    try { if (match[1][0] === '"') secrets.push(JSON.parse(match[1])); } catch {}
  }
  // Malformed JSON still has JSON-escaped keys. Decode only key/value tokens
  // for association, not the surrounding useful prose or its framing.
  const quoted = /("(?:\\.|[^"\\])*")\s*:\s*("(?:\\.|[^"\\])*")/g;
  for (const match of text.matchAll(quoted)) {
    try { if (SENSITIVE_KEY.test(JSON.parse(match[1]))) secrets.push(JSON.parse(match[2])); } catch {}
  }
  const authorization = /(?:\bAuthorization\s*:\s*(?:Basic|Bearer|Token)|\bBearer)\s+["']?([^"'\s,;}\]]+)/gi;
  secrets.push(...[...text.matchAll(authorization)].map(match => match[1]));
  // Replace complete values first, and never relearn a marker as a partial
  // credential on a later persistence boundary.
  for (const secret of [...new Set(secrets)].filter(value => value && value !== '[REDACTED' && value !== '[REDACTED]').sort((a,b) => b.length-a.length)) text = text.split(secret).join('[REDACTED]');
  // Keep fenced JSON parseable. Only prose takes the lexical fallback; running
  // it over a serialized object would remove value quotes and useful fields.
  const fence = /(```(?:json)?[^\S\r\n]*\r?\n)([\s\S]*?)(\r?\n```)/gi;
  let output = '', offset = 0;
  for (const match of text.matchAll(fence)) {
    output += redactCompleteText(text.slice(offset, match.index));
    let body;
    try { body = JSON.stringify(sanitizeWorkerValue(JSON.parse(match[2]))); }
    catch { body = redactCompleteText(match[2]); }
    output += match[1] + body + match[3]; offset = match.index + match[0].length;
  }
  return output + redactCompleteText(text.slice(offset));
}
/** No finite look-behind can retract an unlabelled echo preceding its label.
 * Raw streaming diagnostics are not durable evidence. Keep only a safe marker;
 * authoritative complete results use sanitizeWorkerValue/Text instead. */
class WithheldOutputStream {
  constructor() { this.seen = false; }
  push(value) { this.seen ||= value.length > 0; return ""; }
  finish() { const marker = this.seen ? "[raw streaming output withheld]\\n" : ""; this.seen = false; return marker; }
}
/** Partial snapshots/reasoning/tool arguments/text are withheld. message_end
 * remains the authoritative complete, sanitized result with binding intact. */
class WorkerProtocolSanitizer {
  constructor() { this.streams = new Map(); }
  sanitize(event) {
    if (event?.type === 'message_start') this.streams.clear();
    if (event?.type !== 'message_update') return sanitizeWorkerValue(event);
    const inner = event.assistantMessageEvent;
    const type = typeof inner?.type === 'string' ? inner.type : 'unknown';
    const index = Number.isSafeInteger(inner?.contentIndex) ? inner.contentIndex : 0;
    let delta = '[partial worker payload withheld]';
    // Even apparently ordinary text may be an echo of a later labelled value.
    // Persist a fixed observation, never a fragment of this raw payload.
    return { type: 'message_update', assistantMessageEvent: { type: ['text_delta','text_start','text_end','thinking_delta','thinking_start','thinking_end','toolcall_delta','toolcall_start','toolcall_end','start','done','error'].includes(type) ? type : 'unknown', contentIndex: index, delta } };
  }
}
module.exports = { inspectPublication, markPublicationIncomplete, PUBLICATION_LIMITS, safeStopCategory, safeTerminalFacts, projectWorkerFailureDiagnostics, sanitizeWorkerFailureDiagnostics, WithheldOutputStream, StreamingSecretRedactor, WorkerProtocolSanitizer, redactCompleteText, sanitizeWorkerValue, sanitizeWorkerText };
