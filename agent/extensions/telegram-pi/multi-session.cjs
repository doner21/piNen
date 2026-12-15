'use strict';
// One bot owner. Only this module's service polls; Pi sessions use local IPC.
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomBytes } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const inbound = require('./inbound.cjs');
const queuedMessages = require('./queued-message.cjs');
const MAX_FRAME = 16 * 1024 * 1024; // accommodates one validated <=10 MB image/document
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // local IPC budget, not Telegram's limit
const DOCUMENT_UNCONFIRMED = 'Document upload not confirmed. Delivery may have occurred; do not retry automatically.';
class DocumentValidationError extends Error {}

function protectedDocumentName(name) {
 return /^(?:\.env(?:[._-].*)?|secret\.token|router-(?:control|endpoint)\.json|\.?(?:auth|oauth|credentials?|secrets?|tokens?|config|mcp)(?:[._-].*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.ssh|\.aws|\.azure)$/i.test(name) || /\.(?:pem|key|p12|pfx|keystore)$/i.test(name);
}
function hasDocumentSecret(text, token) {
 // Telegram bot secrets have 35 characters. A 20-character minimum also
 // matches standard JPEG Huffman tables embedded in ordinary scanned PDFs.
 // Use the token alphabet at the end: a word boundary misses secrets ending '-'.
 // Keep exact configured-token detection, including nonstandard lengths.
 return !!(token && text.includes(token)) || /\b\d{6,}:[A-Za-z0-9_-]{35,}(?![A-Za-z0-9_-])/.test(text) ||
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(text) ||
  /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/.test(text) ||
  // Router endpoint/control JSON uses a 64-hex bearer capability under "key".
  // Match that credential value, not ordinary prose or benign key fields.
  /"key"\s*:\s*"[a-f0-9]{64}"/i.test(text) ||
  // Names in prose (e.g. AGENTS.md) are fine; credential assignments are not.
  /["']?\b(?:[A-Z0-9_]*(?:TOKEN|API_KEY|SECRET|PASSWORD)|access_token|refresh_token|private_key)["']?\s*[:=]\s*["']?[A-Za-z0-9_+\/-]{16,}/i.test(text);
}
function documentCaption(caption = '', token) {
 if (typeof caption !== 'string' || caption.length > 1024) throw new DocumentValidationError('Document caption must be plaintext, at most 1024 characters.');
 if (hasDocumentSecret(caption, token)) throw new DocumentValidationError('Document caption contains credential data.');
 return caption;
}
function validateDocument(data, name, caption, token) {
 if (typeof name !== 'string' || !name || name.length > 255 || /[\\/:\x00-\x1f\x7f]/.test(name) || name === '.' || name === '..') throw new DocumentValidationError('Document filename must be a basename.');
 if (protectedDocumentName(name) || hasDocumentSecret(name, token)) throw new DocumentValidationError('Protected credential files cannot be sent.');
 if (!Buffer.isBuffer(data) || !data.length) throw new DocumentValidationError('Document is empty.');
 if (data.length > MAX_DOCUMENT_BYTES) throw new DocumentValidationError('Document too large (max 10MB).');
 // Scan binary too, including UTF-16 credential exports. Never return scanned data.
 if (['utf8', 'latin1', 'utf16le'].some(encoding => hasDocumentSecret(data.toString(encoding), token))) throw new DocumentValidationError('Document contains credential data.');
 // Decode BE on a copy of complete code units; swap16 must not mutate upload bytes.
 const utf16be = Buffer.from(data.subarray(0, data.length - data.length % 2)).swap16().toString('utf16le');
 if (hasDocumentSecret(utf16be, token)) throw new DocumentValidationError('Document contains credential data.');
 documentCaption(caption, token);
}
async function documentPathStats(abs) {
 const stats = [];
 for (let current = abs; ; current = path.dirname(current)) {
  const st = await fs.lstat(current);
  if (st.isSymbolicLink()) throw new DocumentValidationError('Document symlinks (including parents) are not allowed.');
  if (protectedDocumentName(path.basename(current))) throw new DocumentValidationError('Protected credential files cannot be sent.');
  stats.push({ path: current, st });
  if (path.dirname(current) === current) break;
 }
 return stats;
}
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
/** Read once through a checked handle; upload only these bounded, validated bytes. */
async function readDocument(input, cwd, token, caption) {
 let handle;
 try {
  documentCaption(caption, token);
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new DocumentValidationError('A local document file is required.');
  const abs = path.resolve(cwd || process.cwd(), input), name = path.basename(abs);
  if (/^[/\\]{2}/.test(input) || /^[/\\]{2}/.test(abs)) throw new DocumentValidationError('Document must be a local path, not a network share.');
  const before = await documentPathStats(abs), st = before[0].st;
  if (!st.isFile()) throw new DocumentValidationError('Document must be a regular local file.');
  if (!st.size) throw new DocumentValidationError('Document is empty.');
  if (st.size > MAX_DOCUMENT_BYTES) throw new DocumentValidationError('Document too large (max 10MB).');
  const constants = require('node:fs').constants;
  handle = await fs.open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  const opened = await handle.stat();
  if (!opened.isFile() || !sameFile(st, opened) || opened.size !== st.size) throw new DocumentValidationError('Document changed while reading.');
  const buffer = Buffer.alloc(st.size + 1); let length = 0;
  while (length < buffer.length) {
   const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
   if (!bytesRead) break;
   length += bytesRead;
  }
  const final = await handle.stat(), after = await documentPathStats(abs);
  if (length !== st.size || final.size !== st.size || final.mtimeMs !== opened.mtimeMs || final.ctimeMs !== opened.ctimeMs ||
   before.length !== after.length || before.some((entry, i) => !sameFile(entry.st, after[i].st)) || !sameFile(final, after[0].st)) throw new DocumentValidationError('Document changed while reading.');
  const data = buffer.subarray(0, length);
  validateDocument(data, name, caption, token);
  return { ok: true, data, name };
 } catch (e) {
  // Only our static errors are safe; OS errors can include absolute paths.
  return { ok: false, message: e instanceof DocumentValidationError ? e.message : 'Document cannot be read safely.' };
 } finally { await handle?.close().catch(() => {}); }
}
function decodeDocument(document, token) {
 if (!document || typeof document.data !== 'string' || document.data.length > 4 * Math.ceil(MAX_DOCUMENT_BYTES / 3) ||
  document.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(document.data)) throw Error('Invalid document data.');
 const data = Buffer.from(document.data, 'base64');
 if (data.toString('base64') !== document.data) throw Error('Invalid document data.');
 validateDocument(data, document.name, document.caption, token);
 return data;
}
const clean = s => String(s ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/g, '').slice(0, 4000);
function redact(s, token) {
 let out = String(s ?? '');
 if (token) out = out.split(token).join('[token-redacted]');
 return out.replace(/https?:\/\/api\.telegram\.org\/bot[^\s"']+/gi, '[bot-api-redacted]').replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '[token-redacted]');
}
function chunks(s) {
 const result = []; let left = String(s);
 while (left.length) {
  let cut = Math.min(4096, left.length);
  if (cut < left.length && /[\uD800-\uDBFF]/.test(left[cut - 1])) cut--;
  result.push(left.slice(0, cut)); left = left.slice(cut);
 }
 return result;
}
async function atomic(file, value) {
 await fs.mkdir(path.dirname(file), { recursive: true });
 const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
 try { await fs.writeFile(tmp, JSON.stringify(value), { mode: 0o600 }); await fs.rename(tmp, file); }
 finally { await fs.unlink(tmp).catch(() => {}); }
}
// This file contains IDs and mode selection only. Tokens remain environment-only.
function selectRuntime(baseDir, env = process.env) {
 if (env.TELEGRAM_PI_MODE === 'legacy') return { mode: 'legacy', dir: baseDir, config: null };
 let config = null;
 try {
  const raw = require('node:fs').readFileSync(path.join(baseDir, 'deployment.json'), 'utf8');
  config = JSON.parse(raw);
  const fields = ['version', 'mode', 'runtimeDir', 'chatId', 'allowlist', 'botUsername'];
  if (!config || config.version !== 1 || !['legacy', 'topics'].includes(config.mode) || Object.keys(config).some(k => !fields.includes(k))) throw Error();
  if (config.mode === 'topics' && (typeof config.runtimeDir !== 'string' || !path.isAbsolute(config.runtimeDir) || !Number.isSafeInteger(config.chatId) || config.chatId >= 0 || !Array.isArray(config.allowlist) || !config.allowlist.length || config.allowlist.some(x => !Number.isSafeInteger(x) || x <= 0) || typeof config.botUsername !== 'string' || !/^[A-Za-z0-9_]+$/.test(config.botUsername))) throw Error();
 } catch (e) { if (e.code !== 'ENOENT') throw Error('Invalid Telegram deployment configuration; refusing to fall back to legacy polling'); }
 const mode = env.TELEGRAM_PI_MODE || config?.mode || 'legacy';
 if (!['legacy', 'topics'].includes(mode)) throw Error('Invalid Telegram deployment mode');
 return { mode, dir: env.TELEGRAM_PI_RUNTIME_DIR || config?.runtimeDir || baseDir, config };
}
async function legacyTransaction(dir, fn) {
 const lock = path.join(dir, 'state.lock');
 await fs.mkdir(dir, { recursive: true });
 const handle = await fs.open(lock, 'wx').catch(() => { throw Error('Legacy bridge state is busy; retry without deleting its lock'); });
 try { await handle.writeFile(`${process.pid}\n${Date.now()}\n`); return await fn(); }
 finally { await handle.close(); await fs.unlink(lock); }
}
async function disableLegacyAuto(dir) {
 return legacyTransaction(dir, async () => {
  let state;
  try { state = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw Error('Legacy state unreadable; no configuration changed'); }
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('Legacy state invalid');
  await atomic(path.join(dir, 'state.json'), { ...state, enabled: false }); return state;
 });
}
function alive(pid) { if (!Number.isSafeInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
// Reserve the OLD cooperative ownership mechanism only after its operator has stopped it.
// A living legacy claim is never treated as drained merely because shared polling=false.
async function legacyFence({ dir, onConflict = () => {} }) {
 const file = path.join(dir, 'active-session.json');
 async function check() {
  let claim;
  try { claim = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return; throw Error('Legacy ownership unreadable; refusing to poll'); }
  if (!Number.isSafeInteger(claim?.pid) || claim.pid <= 0) throw Error('Legacy ownership invalid');
  if (alive(claim.pid) && !(claim.mode === 'topics-router' && claim.pid === process.pid)) throw Error('Old Telegram legacy owner is still alive; stop ONLY its Telegram polling before activation');
 }
 await check();
 const previous = await disableLegacyAuto(dir);
 await check();
 const reserve = () => atomic(file, { pid: process.pid, mode: 'topics-router', cwd: dir, ts: Date.now(), reason: 'topics-router' });
 await reserve();
 let closing = false, tail = Promise.resolve();
 const timer = setInterval(() => {
  if (closing) return;
  tail = tail.then(async () => { await check(); await reserve(); }).catch(e => { clearInterval(timer); onConflict(e); });
 }, 20000); timer.unref();
 return { previous, async close() { closing = true; clearInterval(timer); await tail; } };
}
function canonical(s) { return s ? path.resolve(s).replace(/\\/g, '/').toLowerCase() : ''; }
function endpointFor(token) {
 const hash = createHash('sha256').update(token).digest('hex').slice(0, 32);
 return process.platform === 'win32' ? `\\\\.\\pipe\\pi-telegram-${hash}` : path.join(os.tmpdir(), `pi-telegram-${process.getuid?.() ?? 'user'}-${hash}.sock`);
}
class BotApi {
 #token; #fetch;
 constructor(token, fetchImpl = fetch, signal) { if (!token) throw Error('TELEGRAM_BOT_TOKEN environment variable required'); this.#token = token; this.#fetch = fetchImpl; this.signal = signal; }
 safe(text) { return redact(text, this.#token); }
 async call(method, body = {}, signal = this.signal) {
  try {
   // Defend every user-visible Bot API text surface, not merely logs.
   body = { ...body }; for (const field of ['text', 'caption', 'name']) if (typeof body[field] === 'string') body[field] = this.safe(body[field]);
   const response = await this.#fetch(`https://api.telegram.org/bot${this.#token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal });
   const json = await response.json();
   if (!response.ok || json?.ok !== true) {
    const e = Error(this.safe(`Telegram ${method}: ${response.status ?? json.error_code} ${json.description ?? 'request refused'}`)); e.status = json.error_code ?? response.status; throw e;
   }
   return json.result;
  } catch (e) { const err = Error(this.safe(e.message ?? 'Telegram request failed')); err.status = e.status; throw err; }
 }
 async download(message, owns = () => true) {
  try {
   const meta = inbound.metadata(message);
   validateDocument(Buffer.from('metadata'), meta.name, meta.caption, this.#token);
   const info = await this.call('getFile', { file_id: meta.fileId });
   if (info?.file_size !== meta.size) throw Error();
   if (!(await owns())) throw Error();
   const file = inbound.filePath(info.file_path);
   const response = await this.#fetch(`https://api.telegram.org/file/bot${this.#token}/${file}`, { redirect: 'error', signal: this.signal });
   const data = await inbound.bounded(response);
   validateDocument(data, meta.name, meta.caption, this.#token);
   const mime = inbound.content(data, meta);
   return { data: data.toString('base64'), mime, image: meta.image };
  } catch { throw Error(inbound.REFUSAL); }
 }
 async document(chatId, topic, base64, name, caption) {
  const data = decodeDocument({ data: base64, name, caption }, this.#token);
  try {
   const form = new FormData(); form.set('chat_id', String(chatId));
   if (topic != null) form.set('message_thread_id', String(topic));
   form.set('document', new Blob([data], { type: 'application/octet-stream' }), name);
   if (caption) form.set('caption', caption); // plaintext, no parse_mode
   const response = await this.#fetch(`https://api.telegram.org/bot${this.#token}/sendDocument`, { method: 'POST', body: form });
   const json = await response.json();
   if (!response.ok || json.ok !== true || !Number.isSafeInteger(json.result?.message_id) || json.result.message_id <= 0) throw Error();
   return { ok: true, message: `Document sent: ${name} (${data.length} bytes), message_id ${json.result.message_id}.`, message_id: json.result.message_id, filename: name, size: data.length };
  } catch { throw Error(DOCUMENT_UNCONFIRMED); } // no descriptions, URLs, file data or retries
 }
 async photo(chatId, topic, base64, mime, name, caption) {
  const data = Buffer.from(base64, 'base64');
  const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
  const png = data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp = data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  const actual = jpeg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : '';
  if (!actual || mime !== actual || !data.length || data.length > 10 * 1024 * 1024) throw Error('Invalid image (JPEG/PNG/WebP, <=10MB)');
  const form = new FormData(); form.set('chat_id', String(chatId)); form.set('message_thread_id', String(topic));
  form.set('photo', new Blob([data], { type: actual }), this.safe(path.basename(name || 'image')));
  if (caption) form.set('caption', this.safe(caption).slice(0, 1024));
  try {
   const response = await this.#fetch(`https://api.telegram.org/bot${this.#token}/sendPhoto`, { method: 'POST', body: form, signal: this.signal });
   const json = await response.json(); if (!response.ok || !json.ok) throw Error(`Telegram sendPhoto: ${json.error_code ?? response.status} ${json.description ?? ''}`);
  } catch (e) { throw Error(this.safe(e.message)); }
 }
}
// Only this Telegram refusal means a persisted topic cannot be maintained.
// Do not turn permissions, transport errors or other bad requests into success.
function topicInvalid(error, method) {
 return error.status === 400 && error.message === `Telegram ${method}: 400 Bad Request: TOPIC_ID_INVALID`;
}
// Optional target-owned recorded facts. No task content, paths, leases or claimed activity authority.
function watchdogFacts(value, sessionId) {
 if (!value || value.schemaVersion !== 1 || value.sessionId !== sessionId || typeof value.enabled !== 'boolean' || typeof value.suppressed !== 'boolean' ||
  !Number.isSafeInteger(value.epoch) || value.epoch < 0 || !Number.isInteger(value.quietMinutes) || value.quietMinutes < 0 || value.quietMinutes > 1440 ||
  value.reason !== 'outstanding-observed-quiet' || !Array.isArray(value.slots) || value.slots.length > 2 ||
  new Set(value.slots.map(s => s?.requestId)).size !== value.slots.length || value.slots.some(s => !s || !/^watchdog-[a-f0-9]{32}$/.test(s.requestId) ||
   !['reserved', 'queued', 'delivered', 'uncertain', 'refused'].includes(s.outcome) || !Number.isInteger(s.quietMinutes) || s.quietMinutes < 30 || s.quietMinutes > 1440)) return null;
 return { schemaVersion: 1, sessionId, enabled: value.enabled, suppressed: value.suppressed, epoch: value.epoch, quietMinutes: value.quietMinutes,
  reason: value.reason, slots: value.slots.map(s => ({ requestId: s.requestId, outcome: s.outcome, quietMinutes: s.quietMinutes })) };
}
// Retirement is deliberately dead-PID-only. A successful query is an observation,
// not an atomic OS identity lock: a PID can be reused after the final query.
const validRetirementPid = pid => Number.isSafeInteger(pid) && pid > 0 && pid <= 0xffffffff;
async function retirementPidState(pid) {
 if (process.platform !== 'win32' || !validRetirementPid(pid) || typeof process.env.LOCALAPPDATA !== 'string' || !path.isAbsolute(process.env.LOCALAPPDATA)) return 'unknown';
 let scratch, output;
 try {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-topic-pid-'));
  if (await fs.realpath(scratch) !== scratch) return 'unknown';
  output = await fs.open(path.join(scratch, 'result.txt'), 'wx+', 0o600);
  const child = require('node:child_process').spawn('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
   ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference='Stop'; $p=@(Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}' -ErrorAction Stop); if ($p.Count -eq 0) { 'absent' } elseif ($p.Count -eq 1 -and $p[0].ProcessId -eq ${pid}) { 'present' } else { 'unknown' }`],
   { windowsHide: true, shell: false, cwd: scratch, stdio: ['ignore', output.fd, 'ignore'], env: {
    SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: process.env.LOCALAPPDATA,
    TEMP: scratch, TMP: scratch, PSModuleAnalysisCachePath: path.join(scratch, 'module-cache'),
    PATH: 'C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
   } });
  const closed = await new Promise(resolve => {
   let failed = false;
   child.once('error', () => { failed = true; });
   child.once('close', (code, signal) => resolve(!failed && code === 0 && signal === null));
  });
  if (!closed) return 'unknown';
  const size = (await output.stat()).size;
  if (!Number.isSafeInteger(size) || size < 1 || size > 32) return 'unknown';
  // The inherited stdout handle may have advanced the shared file position.
  // Read explicitly at zero, never from that post-child offset.
  const bytes = Buffer.alloc(size);
  const { bytesRead } = await output.read(bytes, 0, size, 0);
  if (bytesRead !== size) return 'unknown';
  const text = bytes.toString('utf8');
  return /^(absent|present)\r?\n$/.test(text) ? text.trim() : 'unknown';
 } catch { return 'unknown'; }
 finally {
  await output?.close().catch(() => {});
  // Only our fresh exclusive scratch, after the child and inherited handles close.
  if (scratch) await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
 }
}
const retirementKeys = ['operationID', 'chatId', 'topic', 'sessionID', 'pid', 'sessionFile', 'files', 'activity', 'bindingGeneration'];
function retirementRequest(p) {
 if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== retirementKeys.length || Object.keys(p).some(k => !retirementKeys.includes(k)) ||
  typeof p.operationID !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(p.operationID) || !Number.isSafeInteger(p.chatId) || p.chatId >= 0 ||
  !Number.isSafeInteger(p.topic) || p.topic <= 1 || typeof p.sessionID !== 'string' || !p.sessionID || p.sessionID.length > 200 ||
  !validRetirementPid(p.pid) || typeof p.sessionFile !== 'string' || !path.isAbsolute(p.sessionFile) || p.sessionFile.length > 4000 || /[\x00-\x1f]/.test(p.sessionFile) ||
  !Array.isArray(p.files) || p.files.length > 4096 || p.files.some(f => typeof f !== 'string' || !path.isAbsolute(f) || f.length > 4000 || /[\x00-\x1f]/.test(f)) ||
  !Number.isSafeInteger(p.activity) || p.activity < 0 || !(p.bindingGeneration === null || Number.isSafeInteger(p.bindingGeneration) && p.bindingGeneration > 0)) throw Error('Invalid retirement selection');
 return Object.fromEntries(retirementKeys.map(k => [k, k === 'files' ? [...p.files] : p[k]]));
}
const retirementEqual = (a, b) => retirementKeys.every(k => k === 'files' ? JSON.stringify(a[k]) === JSON.stringify(b[k]) : a[k] === b[k]);
const retirementReasons = ['prepared', 'closed', 'stale-or-owned', 'excluded-or-unknown', 'pid-present', 'pid-unknown', 'backup-failed', 'preparation-save-failed', 'close-unconfirmed', 'final-save-unconfirmed'];
function validateRetirements(value, bindings, chatId) {
 if (value === undefined) return;
 if (!value || value.version !== 1 || Object.keys(value).sort().join(',') !== 'records,version' || !Array.isArray(value.records) || value.records.length > 4096) throw Error('Invalid retirement records');
 const ids = new Set(), fenced = new Set();
 for (const r of value.records) {
  if (!r || Object.keys(r).sort().join(',') !== 'binding,reason,status' || !['pending', 'closed', 'refused'].includes(r.status) || !retirementReasons.includes(r.reason)) throw Error('Invalid retirement record');
  const p = retirementRequest(r.binding);
  if (p.chatId !== chatId || ids.has(p.operationID) || r.status === 'closed' && r.reason !== 'closed' || r.status !== 'closed' && r.reason === 'closed' ||
   r.status === 'refused' && !['stale-or-owned', 'excluded-or-unknown', 'pid-present', 'pid-unknown', 'backup-failed'].includes(r.reason) ||
   r.status === 'pending' && !['prepared', 'preparation-save-failed', 'close-unconfirmed', 'final-save-unconfirmed'].includes(r.reason)) throw Error('Invalid retirement outcome');
  ids.add(p.operationID);
  if (r.status !== 'refused') {
   const b = bindings.find(b => b.topic === p.topic);
   if (!b || b.id !== p.sessionID || b.pid !== p.pid || b.sessionFile !== p.sessionFile || JSON.stringify(b.files) !== JSON.stringify(p.files) ||
    b.activity !== p.activity || (b.localMessageEpoch ?? null) !== p.bindingGeneration || fenced.has(p.topic) ||
    (r.status === 'closed' ? b.loggedOn !== false : b.loggedOn !== true)) throw Error('Invalid retirement fence');
   fenced.add(p.topic);
  }
 }
}
class Router {
 constructor({ dir, api, chatId, allowlist, now = Date.now, staleMs = 60000, launchWindow, normalTabs, recoverWindow }) {
  if (!Number.isSafeInteger(chatId) || chatId >= 0 || !allowlist?.length || allowlist.some(x => !Number.isSafeInteger(x) || x <= 0)) throw Error('Private forum group ID and positive allowed user IDs required');
  this.dir = path.resolve(dir); this.api = api; this.chatId = chatId; this.allowlist = [...allowlist]; this.now = now; this.staleMs = staleMs;
  this.connections = new Map(); this.live = new Map(); this.retiredTransports = new Set(); this.tail = Promise.resolve(); this.lastError = '';
  this.launchWindow = launchWindow; this.windowJobs = Promise.resolve();
  this.supervisor = new (require('./supervisor.cjs').Supervisor)(this, { tabs: normalTabs, open: recoverWindow });
  this.state = { version: 1, chatId, offset: 0, bindings: [], tickets: {} };
  this.handovers = new Map(); // Volatile preparations are never recovered/replayed.
  this.refreshes = new Map(); // Reversible same-window inherit until the published successor confirms.
  this.messages = new queuedMessages.LocalMessages(this);
  const notice = this.messages.notice.bind(this.messages);
  this.messages.notice = (connection, p) => this.watchdogSlot(p.requestId) ? this.watchdogNotice(connection, p) : notice(connection, p);
 }
 safe(s) { return this.api.safe ? this.api.safe(s) : redact(s); }
 async load() {
  try {
   const parsed = JSON.parse(await fs.readFile(path.join(this.dir, 'routes.json'), 'utf8'));
   if (parsed.version !== 1 || parsed.chatId !== this.chatId || !Array.isArray(parsed.bindings) || !parsed.tickets || !Number.isSafeInteger(parsed.offset)) throw Error('invalid');
   const topics = new Set();
   for (const b of parsed.bindings) {
    if (!b.id || !Number.isSafeInteger(b.topic) || b.topic <= 1 || topics.has(b.topic) || !Array.isArray(b.files)) throw Error('invalid'); topics.add(b.topic);
   }
   validateRetirements(parsed.retirements, parsed.bindings, this.chatId);
   require('./supervisor.cjs').validate(parsed.supervisor);
   this.state = parsed;
  } catch (e) { if (e.code !== 'ENOENT') throw Error('Routing state unreadable or mismatched; refusing to recreate topics'); }
  await this.messages.load();
 }
 save(committingRefresh) {
  // LocalMessages observed normally rearms its generic notice. An owned watchdog's
  // persisted once-only notice accounting must never rearm on late confirmation.
  for (const r of this.state.localMessages?.records || []) {
   const slot = this.watchdogSlot(r.requestId);
   if (slot?.noticeAttempted && r.notice === 'pending') r.notice = slot.noticeOutcome === 'sent' ? 'sent' : 'failed';
  }
  // While transfer confirmation is in flight, a router restart must still
  // recognize the predecessor's exact registration, not a tentative successor.
  const state = this.refreshes.size ? { ...this.state, bindings: this.state.bindings.map(row => {
   const op = this.refreshes.get(row.topic);
   return op && op !== committingRefresh ? op.b : row;
  }) } : this.state;
  return atomic(path.join(this.dir, 'routes.json'), state);
 }
 watchdogSlot(requestId) {
  for (const b of this.state.bindings) {
   if (!watchdogFacts(b.watchdog, b.id)) continue;
   const slot = b.watchdog.slots.find(s => s.requestId === requestId);
   if (slot) return slot;
  }
 }
 observation(connection, p) {
  const b = this.own(connection, p), live = this.live.get(b.topic), facts = watchdogFacts(p.facts, b.id);
  if (!facts || p.registration !== live.registration || p.sessionFile !== b.sessionFile ||
   !live.capabilities.includes(queuedMessages.CAPABILITY) || live.coverage !== 'covered' || !this.messages.policy(b)?.enabled || queuedMessages.bindingExcluded(b, this.messages.policy(b))) throw Error('Watchdog observation refused.');
  return this.serial(async () => {
   if (this.live.get(b.topic) !== live || !this.online(b) || live.coverage !== 'covered') throw Error('Watchdog observation expired.');
   const old = b.watchdog;
   // No new opt-in/check can refund an epoch's reserved IDs or its owner notice.
   if (old && (!watchdogFacts(old, b.id) || facts.epoch < old.epoch || (facts.epoch === old.epoch &&
    (facts.slots.length < old.slots.length || old.slots.some((s, i) => s.requestId !== facts.slots[i]?.requestId))))) throw Error('Watchdog budget mismatch.');
   for (const slot of facts.slots) {
    const prior = old?.slots?.find(s => s.requestId === slot.requestId);
    if (prior?.noticeAttempted) { slot.noticeAttempted = true; slot.noticeOutcome = prior.noticeOutcome; }
   }
   b.watchdog = facts; await this.save(); return { ok: true };
  });
 }
 async watchdogNotice(connection, p) {
  const info = await this.serial(async () => {
   const b = this.own(connection, p), live = this.live.get(b.topic), slot = this.watchdogSlot(p.requestId);
   const r = this.messages.records().find(r => r.requestId === p.requestId);
   const expected = { requestId: p.requestId, targetKey: queuedMessages.targetKey(this.dir, this.chatId, b.topic), expectedSession: b.id,
    claimedSender: 'target watchdog', text: "you're idle with work outstanding: update RESUME.md and carry on" };
   if (!slot || !b.watchdog.slots.includes(slot) || !r || r.fingerprint !== queuedMessages.fingerprint(expected) ||
    p.registration !== live.registration || !this.messages.current(r)) throw Error('Watchdog notice binding expired.');
   // A validated first slot intentionally sends nothing. This is confirmed
   // suppression, not transport uncertainty; leave all notice accounting untouched.
   if (b.watchdog.slots.indexOf(slot) === 0 && !b.watchdog.slots.some(s => s.noticeAttempted) && r.notice === 'pending')
    return { suppressed: true };
   // Only the second attempt may notify the owner, once for this entire epoch.
   // Include any earlier persisted attempt (including an old first-slot notice).
   if (b.watchdog.slots.indexOf(slot) !== 1 || b.watchdog.slots.some(s => s.noticeAttempted) || r.notice !== 'pending') return null;
   slot.noticeAttempted = true; slot.noticeOutcome = 'failed'; r.notice = 'failed';
   await this.save();
   return { b, slot, r, text: `Watchdog: outstanding work, observed quiet ${slot.quietMinutes} minutes; nudge ${b.watchdog.slots.indexOf(slot) + 1} ${r.status === 'delivered' ? 'delivery confirmed' : 'queued/unconfirmed'}.` };
  });
  if (!info) return { ok: false };
  if (info.suppressed) return { ok: true, sent: false, reason: 'first-watchdog-slot' };
  try {
   await this.text(info.b.topic, info.text);
   await this.serial(async () => { info.slot.noticeOutcome = 'sent'; info.r.notice = 'sent'; await this.save(); });
   return { ok: true };
  } catch { return { ok: false }; } // failed/uncertain owner notice never resent
 }
 serial(fn) { const op = this.tail.then(fn); this.tail = op.catch(() => {}); return op; }
 attach(connection, send) { this.connections.set(connection, send); }
 retirement(b) { return this.state.retirements?.records.find(r => r.status !== 'refused' && r.binding.topic === b.topic); }
 online(b) { const live = this.live.get(b.topic); return !!(!this.retirement(b) && b.loggedOn && live && this.connections.has(live.connection) && this.now() - live.heartbeat <= this.staleMs); }
 own(connection, request) {
  const b = this.state.bindings.find(b => b.id === request.id), live = b && this.live.get(b.topic);
  if (!b || !b.loggedOn || !live || live.connection !== connection || live.lease !== request.lease || !this.online(b)) throw Error('Session does not own a live topic binding');
  return b;
 }
 async title(b) {
  if (this.retirement(b)) return;
  const name = this.safe(`${this.online(b) ? '' : '[offline] '}${b.label} · ${b.id.slice(0, 8)}`).slice(0, 128);
  if (name === b.title) return;
  try { await this.api.call('editForumTopic', { chat_id: this.chatId, message_thread_id: b.topic, name }); }
  catch (e) {
   if (e && e.status === 400 && /TOPIC_NOT_MODIFIED/.test(e.message || '')) { b.title = name; await this.save(); return; } // title already correct
   if (!topicInvalid(e, 'editForumTopic')) throw e;
   this.lastError = this.safe(e.message); return; // retain the binding and retry the uncached title later
  }
  b.title = name; await this.save();
 }
 register(connection, identity, inheritedOnly = false) { return this.serial(async () => {
  if (!this.connections.has(connection)) throw Error('Local connection closed');
  if (typeof identity.id !== 'string' || !identity.id || identity.id.length > 200 || typeof identity.lease !== 'string' || !identity.lease || !Number.isSafeInteger(identity.pid) || identity.pid <= 0) throw Error('Invalid session identity');
  const file = canonical(identity.sessionFile), parent = canonical(identity.parentSession);
  if (this.state.retirements?.records.some(r => r.status !== 'refused' && (r.binding.sessionID === identity.id ||
   [r.binding.sessionFile, ...r.binding.files].some(f => file && canonical(f) === file || parent && canonical(f) === parent)))) throw Error('Retired topic is permanently fenced');
  if (this.state.bindings.some(row => (row.retiredOwners || []).some(old => old.id === identity.id ||
      file && (old.file === file || old.files?.includes(file)) || parent && (old.file === parent || old.files?.includes(parent))))) throw Error('Transferred predecessor is permanently fenced');
  if (inheritedOnly && identity.refreshFrom !== undefined) return this.inheritRefresh(connection, identity);
  let b = this.state.bindings.find(b => b.id === identity.id || (file && b.files.includes(file)));
  if (!b && parent) b = this.state.bindings.find(b => b.files.includes(parent) && b.loggedOn);
  if (b && this.refreshes.has(b.topic)) throw Error('Session refresh is in progress');
  if (inheritedOnly && (!b || !b.loggedOn)) return null;
  if (b && this.online(b)) {
   const live = this.live.get(b.topic);
   if (b.id !== identity.id || live.lease !== identity.lease || live.connection !== connection) throw Error('Parent/session topic is still live; log it off before rebinding');
  }
  if (!b) {
   const result = await this.api.call('createForumTopic', { chat_id: this.chatId, name: this.safe(clean(identity.label || identity.id)).slice(0, 128) });
   if (!Number.isSafeInteger(result?.message_thread_id) || result.message_thread_id <= 1) throw Error('Telegram did not return a forum topic');
   b = { topic: result.message_thread_id, id: identity.id, label: this.safe(clean(identity.label || identity.id)), cwd: this.safe(clean(identity.cwd)), model: this.safe(clean(identity.model)), pid: identity.pid, sessionFile: this.safe(identity.sessionFile || ''), files: file ? [file] : [], loggedOn: true, activity: this.now() }; this.state.bindings.push(b);
   // Publish the topic immediately, before further API operations can fail.
   await this.save();
  } else if (!b.loggedOn) await this.api.call('reopenForumTopic', { chat_id: this.chatId, message_thread_id: b.topic });
  const oldId = b.id;
  delete b.pendingRefresh;
  Object.assign(b, { id: identity.id, label: this.safe(clean((identity.explicitLabel ? identity.label : b.label) || identity.label || identity.id)).replace(/\n/g, ' ').slice(0, 100), cwd: this.safe(clean(identity.cwd)), pid: identity.pid, model: this.safe(clean(identity.model)), sessionFile: this.safe(identity.sessionFile || ''), loggedOn: true, activity: this.now() });
  if (file && !b.files.includes(file)) b.files.push(file);
  const registration = randomBytes(16).toString('hex');
  // Persist the exact successful registration's continuity proof. Ownerless
  // old-format routes need the narrower explicit same-session IPC trust path
  // below on their first upgraded restart, not a fabricated historical proof.
  b.transportOwner = { lease: identity.lease, registration };
  b.sessionName = this.safe(clean(identity.sessionName || identity.label));
  // Initialize only while genuinely legacy/new, before policy enrollment can
  // make a missing counter indistinguishable from damaged modern authority.
  const coverageEpoch = this.messages.advance(b);
  await this.messages.enroll(b, identity);
  this.live.set(b.topic, { connection, lease: identity.lease, heartbeat: this.now(), capabilities: Array.isArray(identity.capabilities) ? identity.capabilities : [], images: identity.images === true,
   registration, coverage: 'unknown', coverageEpoch });
  await this.messages.settle(b.topic);
  await this.messages.persist(); await this.title(b);
  if (oldId && oldId !== b.id) {
   await this.settleUncertain(b.topic);
   for (const ticket of Object.values(this.state.tickets)) if (ticket.topic === b.topic && ticket.session !== b.id && ticket.status === 'accepted') {
    ticket.status = 'interrupted'; await this.save();
    await this.maintenanceNotice(b.topic, 'The previous session accepted a message but did not confirm its reply before rotation. It will not be replayed into the new session.');
   }
  }
  this.supervisor.observe(b, this.live.get(b.topic));
  return { topic: b.topic, chatId: this.chatId, label: b.label, messageRegistration: this.live.get(b.topic).registration,
   coverageEpoch, windowPolicy: this.messages.acknowledgement(b) }; 
 }); }
 // Called only inside the registration serializer. No topic creation, Bot API
 // call, ticket replay or fallback logon is part of a same-window transfer.
 async inheritRefresh(connection, identity) {
  const from = identity.refreshFrom, b = this.state.bindings.find(row => row.topic === from?.topic);
  const live = b && this.live.get(b.topic), file = canonical(identity.sessionFile), parent = canonical(identity.parentSession);
  const cwd = canonical(identity.cwd);
  const handover = b && this.handovers.get(b.topic);
  if (!b || !live || !this.online(b) || from.chatId !== this.chatId || from.id !== b.id || from.sessionFile !== b.sessionFile ||
      from.lease !== live.lease || from.registration !== live.registration || live.connection === connection ||
      this.refreshes.has(b.topic) || (handover && handover.phase !== 'confirmed') || !this.handoverQuiet(b) ||
      identity.pid !== b.pid || !cwd || cwd !== canonical(b.cwd) || !file || !path.isAbsolute(identity.sessionFile) ||
      !parent || parent !== canonical(b.sessionFile) || identity.lease === live.lease ||
      this.state.bindings.some(row => row.id === identity.id || row.files.includes(file))) return null;
  const policy = queuedMessages.managedPolicy(identity.managedPolicy);
  if (b.managedIdentity && (!policy || Object.keys(policy).some(k => policy[k] !== b.managedIdentity[k]))) return null;
  const pin = { id: identity.id, sessionFile: identity.sessionFile, lease: identity.lease, registration: randomBytes(16).toString('hex') };
  const transfer = this.stageRefresh(b, live, connection, identity, pin);
  // Persist exact successor pins before the host can retire the predecessor.
  // This is only intent: ordinary ownership/restart still names the predecessor.
  const previousPin = b.pendingRefresh;
  b.pendingRefresh = pin;
  try { await this.save(); }
  catch (error) { b.pendingRefresh = previousPin; throw error; }
  if (!this.connections.has(connection) || !this.online(b)) return null;
  this.exposeRefresh(transfer);
  const { next, successor } = transfer;
  return { topic: b.topic, chatId: this.chatId, label: next.label, messageRegistration: pin.registration,
   coverageEpoch: successor.coverageEpoch, windowPolicy: this.messages.acknowledgement(next),
   refreshSessionId: next.id, refreshSessionFile: next.sessionFile };
 }
 stageRefresh(b, live, connection, identity, pin) {
  const next = { ...b, id: pin.id, sessionFile: pin.sessionFile, files: [...b.files, canonical(pin.sessionFile)], model: this.safe(clean(identity.model)),
   sessionName: this.safe(clean(identity.sessionName || identity.label)), activity: this.now(), transportOwner: { lease: pin.lease, registration: pin.registration } };
  delete next.watchdog;
  delete next.pendingRefresh;
  const coverageEpoch = this.messages.advance(next);
  return { b, live, next, successor: { connection, lease: pin.lease, heartbeat: this.now(), registration: pin.registration,
   coverage: 'unknown', coverageEpoch, capabilities: Array.isArray(identity.capabilities) ? identity.capabilities : [], images: identity.images === true } };
 }
 exposeRefresh(op) {
  this.state.bindings[this.state.bindings.indexOf(op.b)] = op.next;
  this.live.set(op.b.topic, op.successor);
  this.refreshes.set(op.b.topic, op);
 }
 completeRefresh(connection, request) { return this.serial(async () => {
  const b = this.state.bindings.find(row => row.topic === request.topic);
  const live = b && this.live.get(b.topic);
  const refused = () => Error('Exact successor refresh not confirmed');
  const exact = (row, owner) => request.id === row.id && request.sessionFile === row.sessionFile &&
   request.lease === owner?.lease && request.registration === owner?.registration && typeof request.registration === 'string';
  if (!b?.loggedOn || this.retirement(b) || !this.connections.has(connection)) throw refused();
  let op = this.refreshes.get(b.topic);
  if (op) {
   if (op.next !== b || live !== op.successor || live.connection !== connection || !exact(b, live)) throw refused();
  } else {
   // A lost ACK after rename is a read-back, not a second transfer. A new
   // socket must still use ordinary exact-registration reconnect before use.
   if (exact(b, b.transportOwner) && (!live || live.connection === connection)) return { ok: true };
   const pin = b.pendingRefresh, file = canonical(request.sessionFile);
   // The published successor alone attempts commit. After disconnect/restart
   // it can recover its prepared intent, never displace a live predecessor.
   if (live || !pin || !exact(pin, pin) || request.pid !== b.pid || !file || canonical(request.cwd) !== canonical(b.cwd) ||
       this.state.bindings.some(row => row.id === pin.id || row.files.includes(file))) throw refused();
   op = this.stageRefresh(b, undefined, connection, request, pin);
   this.exposeRefresh(op);
  }
  await this.save(op);
  this.refreshes.delete(b.topic);
  this.supervisor.observe(op.next, op.successor);
  return { ok: true };
 }); }
 reconnect(connection, request) { return this.serial(async () => {
  // Unlike logon/inherit: no file/parent search, topic creation, reopen,
  // queue reset or registration-token rotation. Local IPC remains a
  // bearer transport; continuity is not authentication of claimed authorship.
  const b = this.state.bindings.find(b => b.topic === request.topic);
  if (!this.connections.has(connection) || this.retiredTransports.has(connection) || request.chatId !== this.chatId || !b || this.refreshes.has(b.topic) || this.retirement(b) || !b.loggedOn || b.id !== request.id ||
   !canonical(request.sessionFile) || canonical(b.sessionFile) !== canonical(request.sessionFile) ||
   typeof request.lease !== 'string' || !request.lease || typeof request.messageRegistration !== 'string' || !request.messageRegistration)
   throw Error('Transport continuity unavailable; ordinary registration required');
  let owner = b.transportOwner, live = this.live.get(b.topic);
  if (!Object.hasOwn(b, 'transportOwner')) {
   // Old routers never wrote a durable lease/token. This is a NEW registration
   // trust decision over authenticated local IPC, like explicit logon, NOT
   // verification of a historical lease or token. Only an adapter with its own
   // acknowledged registration may assert it. Exact current id/file/topic,
   // cwd and window pid must match; no parent/file search or foreign fallback.
   // A conflicting live owner (even stale) is never displaced by this path.
   if (request.registrationTrust !== 'same-session-current-owner-v1' || live ||
    !b.files.includes(canonical(request.sessionFile)) || !canonical(b.cwd) || canonical(b.cwd) !== canonical(request.cwd) ||
    !Number.isSafeInteger(request.pid) || request.pid <= 0 || b.pid !== request.pid)
    throw Error('Transport continuity unavailable; ordinary registration required');
   owner = { lease: request.lease, registration: request.messageRegistration };
   b.transportOwner = owner;
  }
  if (typeof owner?.lease !== 'string' || !owner.lease || owner.lease !== request.lease ||
   typeof owner.registration !== 'string' || !owner.registration || owner.registration !== request.messageRegistration)
   throw Error('Transport continuity unavailable; ordinary registration required');
  // Even a stale conflicting live owner is not permission to take it over.
  if (live && (live.lease !== owner.lease || live.registration !== owner.registration)) throw Error('Transport continuity superseded');
  // Policy scope is bound to the acknowledged registration, not selected by a control caller.
  // A local admission failure is not permission to trap exact transport continuity.
  // Validate stored identity DATA even when local-message admission is latched off.
  const policy = this.messages.policy(b, false), supplied = queuedMessages.managedPolicy(request.managedPolicy);
  if (b.policyScope && (!policy || !supplied || supplied.scope !== b.policyScope || supplied.label !== policy.label || supplied.folder !== policy.folder)) throw Error('Transport policy continuity unavailable');
  // A reconstructed connection burns a fresh durable epoch before publication.
  const coverageEpoch = live ? live.coverageEpoch : this.messages.advance(b);
  await this.messages.persist();
  if (live) {
   // Preserve current coverage/pins on an idempotent lost-ACK retry. Moving the
   // connection fences the old socket; its later close cannot remove this one.
   if (live.connection !== connection) {
    if (this.connections.has(live.connection)) this.retiredTransports.add(live.connection);
    live = { ...live, connection, heartbeat: this.now() }; this.live.set(b.topic, live);
   } else live.heartbeat = this.now();
  } else {
   live = { connection, lease: owner.lease, heartbeat: this.now(), registration: owner.registration,
    capabilities: Array.isArray(request.capabilities) ? request.capabilities : [], images: request.images === true,
    coverage: 'unknown', coverageEpoch }; 
   this.live.set(b.topic, live);
  }
  // Preparations capture the original ownership object. Never mutate it into
  // permission for another transport (including after disconnect) to commit.
  const preparation = this.handovers.get(b.topic);
  if (preparation?.phase === 'prepared' && preparation.live !== live) this.handovers.delete(b.topic);
  await this.title(b);
  this.supervisor.reconnect(b, live);
  return { topic: b.topic, chatId: this.chatId, label: b.label, messageRegistration: live.registration,
   coverage: live.coverage, coverageEpoch: live.coverageEpoch, windowPolicy: this.messages.acknowledgement(b) }; 
 }); }
 heartbeat(connection, request) {
  const b = this.state.bindings.find(b => b.id === request.id), live = b && this.live.get(b.topic);
  if (!live || live.connection !== connection || live.lease !== request.lease || !b.loggedOn || this.retirement(b)) throw Error('Session binding not registered');
  live.heartbeat = this.now(); this.supervisor.heartbeat(b, live); if (request.model) b.model = clean(request.model);
  if (typeof request.images === 'boolean') live.images = request.images;
  return { ok: true };
 }
 supervisorCapture(connection, request) { return this.supervisor.captured(connection, request); }
 shutdownEvent(connection, request) { return this.supervisor.event(connection, request); }
 supervisorResult(connection, request) { return this.supervisor.result(connection, request); }
 disconnect(connection) {
  this.connections.delete(connection); this.retiredTransports.delete(connection); // liveness changes immediately, before any queued API work
  this.supervisor.disconnected(connection);
  return this.serial(async () => {
   for (const [topic, op] of this.refreshes) {
    if (op.successor.connection === connection && this.live.get(topic) === op.successor) {
     // Abort (including no ACK): restore the still-connected exact receiver.
     this.refreshes.delete(topic);
     const index = this.state.bindings.indexOf(op.next);
     this.state.bindings[index] = op.b;
     if (op.live && this.connections.has(op.live.connection)) this.live.set(topic, op.live);
     else this.live.delete(topic);
    }
   }
   for (const b of this.state.bindings) if (this.live.get(b.topic)?.connection === connection) {
    const lease = this.live.get(b.topic).lease;
    this.live.delete(b.topic);
    await this.messages.settle(b.topic);
    const interrupted = Object.values(this.state.tickets).filter(t => t.topic === b.topic && t.session === b.id && t.lease === lease && t.status === 'accepted');
    for (const ticket of interrupted) ticket.status = 'interrupted';
    if (interrupted.length) {
     await this.save();
     // The bot may already be shutting down; settling tickets must not depend
     // on a network notification, and never retries or replays their contents.
     try { await this.text(b.topic, 'Pi disconnected before confirming queued replies. These messages will not be replayed; please resend after reconnecting.'); } catch {}
    }
    await this.title(b); await this.settleUncertain(b.topic);
   }
  });
 }
 retirementEligible(b, p) {
  return !!(b && p.chatId === this.chatId && b.topic === p.topic && b.id === p.sessionID && b.pid === p.pid &&
   b.sessionFile === p.sessionFile && JSON.stringify(b.files) === JSON.stringify(p.files) && b.activity === p.activity &&
   (b.localMessageEpoch ?? null) === p.bindingGeneration && b.loggedOn === true && !this.online(b) &&
   !this.live.has(b.topic) && !this.handovers.has(b.topic) && (b.handover === undefined || b.handover?.status === 'confirmed'));
 }
 retirementExcluded(b) {
  try {
   if (!Number.isSafeInteger(b.topic) || b.topic <= 0 || [4243, 6296, 6930, 8997, 9002, 9011].includes(b.topic) || this.messages.failed ||
    ['label', 'cwd'].some(k => typeof b[k] !== 'string' || !b[k].trim() || b[k].length > 4000 || /[\x00-\x1f\x7f-\x9f]/.test(b[k])) ||
    !path.isAbsolute(b.cwd) || b.sessionName !== undefined && (typeof b.sessionName !== 'string' || b.sessionName.length > 4000 || /[\x00-\x1f\x7f-\x9f]/.test(b.sessionName))) return true;
   const policies = this.messages.policies(false);
   if (b.managedIdentity !== undefined && !queuedMessages.managedPolicy(b.managedIdentity)) return true;
   if (b.policyScope !== undefined) {
    const policy = policies.find(row => row.scope === b.policyScope), m = b.managedIdentity;
    if (!policy || !m || m.scope !== policy.scope || m.label !== policy.label || m.folder !== policy.folder) return true;
   }
   return queuedMessages.bindingExcluded(b) || policies.filter(row => row.scope === b.policyScope || row.scope === b.managedIdentity?.scope)
    .some(row => queuedMessages.bindingExcluded(b, row));
  } catch { return true; }
 }
 retireTopic(selection) { return this.serial(async () => {
  const p = retirementRequest(selection);
  const records = this.state.retirements?.records || [];
  const old = records.find(r => r.binding.operationID === p.operationID);
  if (old) {
   if (!retirementEqual(old.binding, p)) throw Error('Retirement operation identity mismatch');
   return JSON.parse(JSON.stringify(old)); // Never replay an API, including after lost acknowledgement.
  }
  if (p.chatId !== this.chatId || records.length >= 4096) throw Error('Retirement selection unavailable');
  const b = this.state.bindings.find(b => b.topic === p.topic);
  const retain = async (status, reason) => {
   const r = { binding: p, status, reason };
   this.state.retirements ||= { version: 1, records };
   records.push(r);
   try { await this.save(); } catch {
    if (status === 'refused') throw Error('Retirement refusal persistence unavailable');
    r.status = 'pending'; r.reason = 'preparation-save-failed';
   }
   return JSON.parse(JSON.stringify(r));
  };
  if (!this.retirementEligible(b, p) || this.retirement(b)) return retain('refused', 'stale-or-owned');
  if (this.retirementExcluded(b)) return retain('refused', 'excluded-or-unknown');
  const pid = await retirementPidState(p.pid);
  if (pid !== 'absent') return retain('refused', pid === 'present' ? 'pid-present' : 'pid-unknown');
  // Positive metadata allowlist: no credentials, ownership/handover payloads,
  // tickets, messages or whole-store restore material. Exclusive fixed basename.
  const backup = { version: 1, selection: p };
  for (const k of ['label', 'cwd', 'model', 'sessionName', 'title', 'loggedOn']) {
   if (typeof b[k] === 'string' || typeof b[k] === 'boolean') backup[k] = b[k];
  }
  try {
   const text = JSON.stringify(backup);
   if (hasDocumentSecret(text) || this.safe(text) !== text) throw Error('Unsafe audit metadata');
   await fs.writeFile(path.join(this.dir, `topic-retirement-${p.operationID}.json`), text, { flag: 'wx', mode: 0o600 });
  }
  catch { return retain('refused', 'backup-failed'); }
  const prepared = await retain('pending', 'prepared');
  if (prepared.reason !== 'prepared') return prepared;
  const r = records[records.length - 1];
  // Fence already durable. Queued local work is settled without notices or
  // fabricated delivery; accepted/uncertain Telegram tickets stay as evidence.
  try { await this.messages.settle(b.topic); }
  catch { r.reason = 'close-unconfirmed'; return JSON.parse(JSON.stringify(r)); }
  // Serial excludes register/reconnect throughout preparation and close. Recheck
  // nonserial ownership/policy changes after persistence; no caller verdicts.
  const finalPid = await retirementPidState(p.pid);
  if (!this.retirementEligible(b, p) || this.retirementExcluded(b) || finalPid !== 'absent') {
   r.status = 'refused'; r.reason = finalPid === 'present' ? 'pid-present' : finalPid !== 'absent' ? 'pid-unknown' : !this.retirementEligible(b, p) ? 'stale-or-owned' : 'excluded-or-unknown';
   try { await this.save(); } catch { r.status = 'pending'; r.reason = 'final-save-unconfirmed'; }
   return JSON.parse(JSON.stringify(r));
  }
  let confirmed = false;
  try { confirmed = await this.api.call('closeForumTopic', { chat_id: this.chatId, message_thread_id: b.topic }) === true; } catch {}
  r.status = confirmed ? 'closed' : 'pending'; r.reason = confirmed ? 'closed' : 'close-unconfirmed';
  if (confirmed) b.loggedOn = false;
  try { await this.save(); }
  catch { if (confirmed) b.loggedOn = true; r.status = 'pending'; r.reason = 'final-save-unconfirmed'; }
  return JSON.parse(JSON.stringify(r));
 }); }
 logoff(connection, request) { return this.serial(async () => {
  const b = this.own(connection, request);
  if (this.refreshes.has(b.topic)) throw Error('Session refresh is in progress');
  this.supervisor.suppress(b); b.loggedOn = false; delete b.pendingRefresh; this.live.delete(b.topic); await this.messages.settle(b.topic); await this.save();
  await this.title(b); await this.settleUncertain(b.topic);
  for (const ticket of Object.values(this.state.tickets)) if (ticket.topic === b.topic && ticket.status === 'accepted') ticket.status = 'interrupted';
  await this.save();
  await this.api.call('closeForumTopic', { chat_id: this.chatId, message_thread_id: b.topic }); return { ok: true, message: 'Logged off; topic stays readable.' };
 }); }
 localMessageEligibility(b) {
  // Snapshot only: neither coverage nor registration is acquired here. This is
  // not an admission promise (queue/persistence and races remain authoritative).
  const live = this.live.get(b.topic);
  const coverage = live?.coverage === 'covered' ? 'covered' : 'unknown';
  let reason = 'eligible';
  if (!this.online(b)) reason = 'offline';
  else if (b.loggedOn !== true || typeof b.id !== 'string' || b.id.length > 200 || !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(b.id) ||
   typeof live.lease !== 'string' || !live.lease ||
   typeof live.registration !== 'string' || !live.registration || !Number.isSafeInteger(live.coverageEpoch) || live.coverageEpoch < 0) reason = 'identity-unknown';
  else if (!Array.isArray(live.capabilities) || !live.capabilities.includes(queuedMessages.CAPABILITY)) reason = 'capability-unavailable';
  else if (typeof b.label !== 'string' || typeof b.cwd !== 'string') reason = 'exclusion-unknown';
  else if (this.messages.failed) reason = 'policy-unavailable';
  else if (queuedMessages.bindingExcluded(b, this.messages.policy(b))) reason = 'excluded';
  else if (!this.messages.policy(b)?.enabled) reason = 'policy-unavailable';
  else if (coverage !== 'covered' || live.coverageEpoch < 1) reason = 'coverage-unknown';
  return { eligible: reason === 'eligible', reason, coverage };
 }
 status() {
  return { mode: 'topics', capabilities: ['send_document', 'receive_attachments', queuedMessages.CAPABILITY, 'watchdog_v1', 'self_window_handover_v1', 'same_window_refresh_v1', 'same_window_refresh_reconcile_v1'], polling: !!this.polling, chatId: this.chatId, lastError: this.safe(this.lastError), supervision: (this.state.supervisor || []).map(r => ({ topic: r.topic, stage: r.stage })), retirements: JSON.parse(JSON.stringify(this.state.retirements?.records || [])), sessions: this.state.bindings.map(b => ({ id: b.id, label: b.label, cwd: b.cwd, model: b.model, pid: b.pid, topic: b.topic, loggedOn: b.loggedOn, online: this.online(b), lastActivity: b.activity, sessionFile: b.sessionFile, messageRegistration: this.live.get(b.topic)?.registration,
   retired: this.retirement(b)?.status === 'closed', retirement: this.retirement(b) ? JSON.parse(JSON.stringify(this.retirement(b))) : undefined,
   localMessage: this.localMessageEligibility(b), recordedWatchdog: watchdogFacts(b.watchdog, b.id) })) };
 }
 async text(topic, text) { if (this.state.bindings.some(b => b.topic === topic && this.retirement(b))) return; for (const part of chunks(this.safe(text))) await this.api.call('sendMessage', { chat_id: this.chatId, ...(topic && topic !== 1 ? { message_thread_id: topic } : {}), text: part }); }
 async maintenanceNotice(topic, text) {
  try { await this.text(topic, text); }
  catch (e) {
   if (!topicInvalid(e, 'sendMessage')) throw e;
   this.lastError = this.safe(e.message); // settlement is durable; no send success or replay is claimed
  }
 }
 async settleUncertain(topic) {
  if (this.state.bindings.some(b => b.topic === topic && this.retirement(b))) return;
  for (const ticket of Object.values(this.state.tickets)) if (ticket.topic === topic && ticket.status === 'offered') {
   ticket.status = 'uncertain'; await this.save();
   await this.maintenanceNotice(topic, 'Session went offline before delivery was confirmed. Delivery is uncertain; this message will not be replayed into another session.');
  }
 }
 sweep() { return this.serial(async () => {
  for (const b of this.state.bindings) { if (this.retirement(b)) continue; await this.title(b); if (!this.online(b)) { await this.messages.settle(b.topic); await this.settleUncertain(b.topic); } }
  await this.supervisor.sweep();
 }); }
 update(update) { return this.serial(async () => {
  const id = update?.update_id;
  if (!Number.isSafeInteger(id) || id < 0 || id < this.state.offset) return;
  // A crash can persist the offered ticket before its update offset. Never offer it again.
  if (this.state.tickets[`tg-${id}`]) { this.state.offset = id + 1; await this.save(); return; }
  const m = update.message;
  if (m && (typeof m.text === 'string' || inbound.isAttachment(m)) && m.chat?.id === this.chatId && m.chat.type === 'supergroup' && this.allowlist.includes(m.from?.id) && !m.from?.is_bot) {
   const topic = Number.isSafeInteger(m.message_thread_id) && m.message_thread_id > 1 ? m.message_thread_id : 1;
   const attachmentMessage = inbound.isAttachment(m);
   const command = attachmentMessage ? '' : m.text.trim().split(/\s/)[0].split('@')[0].toLowerCase();
   const b = this.state.bindings.find(b => b.topic === topic);
   if (b && this.retirement(b)) { this.state.offset = id + 1; await this.save(); return; }
   if (command === '/new') {
    // Consume in every project topic without forwarding to its Pi session.
    // Persist deduplication before effects, and never hold the registration
    // queue while a new window logs on through this same router.
    this.state.offset = id + 1; await this.save();
    if (topic === 1) {
     const text = m.text.trimStart().replace(/^\S+\s*/, '');
     this.windowJobs = this.windowJobs.then(async () => {
      try {
       if (!this.launchWindow) throw Error('Window launcher is not configured.');
       const result = await this.launchWindow(text);
       if (!Number.isSafeInteger(result?.topic) || result.topic <= 1 || !result.label) throw Error('Topic logon not confirmed.');
       await this.text(1, `New window topic: ${result.label}`);
      } catch { await this.text(1, 'New window refused or startup/logon not confirmed. No successful launch is claimed.'); }
     }).catch(() => { this.lastError = 'Window result could not be delivered.'; });
    }
    return;
   } else if (command === '/sessions' && topic === 1) {
    const list = this.status().sessions.filter(b => b.loggedOn === true && !b.retirement).map(b => `${b.label} · ${b.online ? 'online' : 'offline'} · topic ${b.topic}\n${b.cwd}\n${b.model || '(model unknown)'} · last activity ${new Date(b.lastActivity).toISOString()}`);
    await this.text(topic, list.join('\n\n') || 'No logged-on sessions.');
   } else if (command === '/where') {
    await this.text(topic, b ? `${b.label} → ${b.id}\n${b.cwd}\n${b.model}\n${this.online(b) ? 'online' : 'offline'}` : 'General/unbound topic: no session is bound here.');
   } else if (!b) await this.text(topic, 'This topic is unbound. Message not delivered. Use /sessions in General.');
   else if (this.refreshes.has(topic)) await this.text(topic, 'Session refresh is in progress. Message not delivered; please try again.');
   else if (!this.online(b)) await this.text(topic, `${b.label} is offline. Message not delivered.`);
   else {
    const outstanding = Object.values(this.state.tickets).filter(t => t.topic === topic && ['offered', 'accepted'].includes(t.status));
    if (outstanding.length >= 50) await this.text(topic, 'Session queue is full. Message not delivered; please try again later.');
    else {
     const live = this.live.get(topic), ticket = `tg-${id}`;
     let attachment;
     if (attachmentMessage) {
      try {
       const meta = inbound.metadata(m);
       if (!live.capabilities?.includes('receive_attachments') || (meta.image && !live.images)) throw Error();
       attachment = await this.api.download(m, () => this.online(b) && this.live.get(topic) === live);
      } catch { await this.text(topic, inbound.REFUSAL + ' Session attachment/image support is required.'); this.state.offset = id + 1; await this.save(); return; }
      if (!this.online(b) || this.live.get(topic) !== live) { this.state.offset = id + 1; await this.save(); await this.text(topic, 'Session went offline during attachment download. Not delivered; never replayed.'); return; }
     }
     this.state.tickets[ticket] = { topic, session: b.id, lease: live.lease, status: 'offered' }; b.activity = this.now();
     await this.save(); // never inject an unrecorded delivery
     // Recheck after the disk await; do not fall through to another connection.
     if (this.online(b) && this.live.get(topic) === live) this.connections.get(live.connection)({ type: 'delivery', ticket, text: this.safe(clean(attachmentMessage ? m.caption ?? '' : m.text)), ...(attachment ? { attachment } : {}), fromName: this.safe(clean(m.from.username || m.from.first_name || String(m.from.id))).replace(/\n/g, ' '), fromId: m.from.id, session: b.id });
     else await this.settleUncertain(topic);
    }
   }
  }
  this.state.offset = id + 1;
  // Bound completed ticket retention, but retain every still-pending delivery.
  const finished = Object.keys(this.state.tickets).filter(k => !['offered', 'accepted'].includes(this.state.tickets[k].status));
  for (const k of finished.slice(0, Math.max(0, finished.length - 1000))) delete this.state.tickets[k];
  await this.save();
 }); }
 ack(connection, request) { return this.serial(async () => {
  const b = this.own(connection, request), ticket = this.state.tickets[request.ticket];
  if (!ticket || ticket.topic !== b.topic || ticket.session !== b.id || ticket.lease !== request.lease || ticket.status !== 'offered') throw Error('Delivery binding no longer owned');
  ticket.status = request.accepted ? 'accepted' : 'refused'; await this.save();
  if (!request.accepted) await this.text(b.topic, 'Pi could not accept this message. Message not delivered.');
  return { ok: true };
 }); }
 reply(connection, request) { return this.serial(async () => {
  const b = this.own(connection, request), ticket = this.state.tickets[request.ticket];
  if (!ticket || ticket.topic !== b.topic || ticket.session !== b.id || ticket.lease !== request.lease || ticket.status !== 'accepted') throw Error('Reply is not for an owned delivery binding');
  await this.text(b.topic, request.text); ticket.status = 'replied'; b.activity = this.now(); await this.save(); return { ok: true };
 }); }
 handoverQuiet(b) {
  return !Object.values(this.state.tickets).some(t => t.topic === b.topic && ['offered', 'accepted', 'uncertain'].includes(t.status)) &&
   !(this.state.localMessages?.records || []).some(r => r.targetKey === queuedMessages.targetKey(this.dir, this.chatId, b.topic) &&
    (!['delivered', 'refused'].includes(r.status) || r.notice === 'pending'));
 }
 handoverPrepare(connection, p) { return this.serial(async () => {
  const b = this.own(connection, p), live = this.live.get(b.topic);
  if (!/^[a-f0-9-]{36}$/.test(p.operation) || p.sessionFile !== b.sessionFile || p.topic !== b.topic ||
      p.registration !== live.registration || !this.handoverQuiet(b) || this.refreshes.has(b.topic) || this.handovers.has(b.topic) ||
      (b.retiredOwners?.length || 0) >= 1024) throw Error('Self handover preparation refused');
  const operation = { operation: p.operation, b, live, predecessor: b.id, file: b.sessionFile, phase: 'prepared' };
  this.handovers.set(b.topic, operation);
  return { ok: true, operation: p.operation, topic: b.topic, chatId: this.chatId };
 }); }
 handoverCancel(connection, p) { return this.serial(async () => {
  const b = this.own(connection, p), op = this.handovers.get(b.topic);
  if (!op || op.operation !== p.operation || op.live.connection !== connection || op.phase !== 'prepared' ||
      p.topic !== b.topic || p.sessionFile !== op.file) throw Error('Handover cancellation refused');
  this.handovers.delete(b.topic); return { ok: true };
 }); }
 handoverStandby(connection, p) { return this.serial(async () => {
  const op = this.handovers.get(p.topic);
  if (!op || op.operation !== p.operation || op.phase !== 'prepared' || op.successor ||
      !this.connections.has(connection) || connection === op.live.connection ||
      !this.online(op.b) || this.live.get(p.topic) !== op.live ||
      typeof p.id !== 'string' || !p.id || p.id.length > 200 || p.id === op.predecessor ||
      typeof p.sessionFile !== 'string' || !path.isAbsolute(p.sessionFile) || canonical(p.sessionFile) === canonical(op.file) ||
      !/^[a-f0-9]{32}$/.test(p.lease) || !Number.isSafeInteger(p.pid) || p.pid <= 0 || p.pid === op.b.pid ||
      this.state.bindings.some(b => b.id === p.id || b.files.includes(canonical(p.sessionFile)) ||
       (b.retiredOwners || []).some(old => old.id === p.id || old.file === canonical(p.sessionFile) || old.files?.includes(canonical(p.sessionFile))))) throw Error('Separate standby identity refused');
  op.successor = { connection, id: p.id, file: p.sessionFile, lease: p.lease, pid: p.pid,
   capabilities: Array.isArray(p.capabilities) ? p.capabilities : [], model: clean(p.model), images: p.images === true };
  return { ok: true, operation: op.operation };
 }); }
 handoverReady(connection, p) { return this.serial(async () => {
  const op = this.handovers.get(p.topic), s = op?.successor;
  if (!op || op.operation !== p.operation || op.phase !== 'prepared' || op.ready || !s ||
      s.connection !== connection || s.id !== p.id || s.lease !== p.lease || s.file !== p.sessionFile ||
      !this.connections.has(connection)) throw Error('Handover readiness refused');
  op.ready = true; return { ok: true, operation: op.operation };
 }); }
 handoverCommit(connection, p) { return this.serial(async () => {
  const b = this.own(connection, p), live = this.live.get(b.topic), op = this.handovers.get(b.topic), s = op?.successor;
  // All refusal checks precede the one mutation. Serialization also excludes an
  // accepted delivery or old-owner send between this check and durable commit.
  if (!op || op.operation !== p.operation || op.phase !== 'prepared' || !op.ready || !s ||
      op.live !== live || op.predecessor !== b.id || op.file !== b.sessionFile ||
      p.topic !== b.topic || p.registration !== live.registration || p.sessionFile !== b.sessionFile ||
      p.successor !== s.id || p.successorLease !== s.lease || p.successorFile !== s.file ||
      !this.connections.has(s.connection) || !this.handoverQuiet(b)) return { status: 'refused', reason: 'stale-busy-or-unready' };
  let receipt, nextBinding, nextLive;
  try {
   // Use the production epoch validator on a disposable snapshot, retaining the
   // predecessor's enrollment: deleting it first would disguise a missing modern
   // counter as legacy. No predecessor/operation/policy/live state changes here.
   const coverageEpoch = this.messages.advance({ ...b });
   receipt = { schemaVersion: 1, operation: op.operation, predecessor: b.id, successor: s.id,
    successorLease: s.lease, successorFile: s.file, topic: b.topic, chatId: this.chatId, messageRegistration: randomBytes(16).toString('hex') };
   nextBinding = { id: s.id, sessionFile: s.file, files: [canonical(s.file)], pid: s.pid, model: s.model,
    retiredOwners: [...(b.retiredOwners || []), { id: b.id, file: canonical(b.sessionFile), files: [...b.files] }],
    transportOwner: { lease: s.lease, registration: receipt.messageRegistration },
    handover: { ...receipt, status: 'committed' }, localMessageEpoch: coverageEpoch };
   nextLive = { connection: s.connection, lease: s.lease, heartbeat: this.now(), capabilities: s.capabilities,
    images: s.images, registration: receipt.messageRegistration, coverage: 'unknown', coverageEpoch };
  } catch { return { status: 'refused', reason: 'commit-preconditions' }; }
  // From the first mutation onward, failure is UNKNOWN, never rollback,
  // reclaim, retry or a second commit. Persist ownership and its epoch together.
  let stage = 'commit-mutation';
  try {
   op.phase = 'committed'; op.receipt = receipt;
   Object.assign(b, nextBinding);
   delete b.watchdog;
   delete b.pendingRefresh;
   delete b.policyScope; // Cross-window preference transfer is deliberately unsupported.
   delete b.managedIdentity;
   this.live.set(b.topic, nextLive);
   this.supervisor.observe(b, nextLive);
   stage = 'commit-persistence';
   await this.save(); return { ...receipt, status: 'committed' };
  } catch { return { status: 'unknown', stage }; }
 }); }
 handoverActivate(connection, p) { return this.serial(async () => {
  const b = this.own(connection, p), op = this.handovers.get(b.topic);
  if (!op || op.operation !== p.operation || op.phase !== 'committed' || op.activated ||
      op.successor.connection !== connection || op.successor.file !== p.sessionFile) throw Error('Committed successor unavailable');
  op.activated = true; return { ...op.receipt, status: 'committed', label: b.label };
 }); }
 handoverConfirm(connection, p) { return this.serial(async () => {
  const b = this.own(connection, p), op = this.handovers.get(b.topic);
  if (!op || op.operation !== p.operation || op.phase !== 'committed' || !op.activated ||
      op.successor.connection !== connection || p.sessionFile !== op.successor.file ||
      typeof p.text !== 'string' || !p.text.trim() || p.text.length > 4000) throw Error('Continuation send refused');
  op.phase = 'sending'; b.handover.status = 'sending';
  try {
   await this.save();
   const sent = await this.api.call('sendMessage', { chat_id: this.chatId, message_thread_id: b.topic, text: this.safe(p.text) });
   if (!Number.isSafeInteger(sent?.message_id) || sent.message_id <= 0 || sent.chat?.id !== this.chatId ||
       sent.message_thread_id !== b.topic) throw Error('Continuation Telegram identity unconfirmed');
   op.phase = 'confirmed'; b.handover = { ...op.receipt, status: 'confirmed', message_id: sent.message_id };
   b.activity = this.now(); await this.save(); return { ...b.handover };
  } catch { return { status: 'unknown', stage: 'message' }; }
 }); }
 send(connection, request) { return this.serial(async () => {
  const b = this.own(connection, request);
  if (request.thread_id != null && request.thread_id !== b.topic) throw Error('Cannot send to another session topic');
  let result;
  if (request.document) {
   if (request.photo != null || request.text != null) throw Error('Document sends cannot include text or photos.');
   decodeDocument(request.document); // revalidate untrusted IPC before the API call
   const d = request.document;
   result = await this.api.document(this.chatId, b.topic, d.data, d.name, d.caption);
  } else if (request.photo) await this.api.photo(this.chatId, b.topic, request.photo.data, request.photo.mime, request.photo.name, request.photo.caption);
  else await this.text(b.topic, request.text);
  b.activity = this.now();
  // An upload is already confirmed; a local persistence failure must not invite a resend.
  if (result) { try { await this.save(); } catch { this.lastError = 'Document sent; topic activity could not be saved.'; } return result; }
  await this.save(); return { ok: true, message: 'Sent to this session topic.' };
 }); }
}
function frames(socket, onFrame) {
 let buffer = ''; const decoder = new StringDecoder('utf8');
 socket.on('data', data => {
  buffer += decoder.write(data);
  if (Buffer.byteLength(buffer) > MAX_FRAME) { socket.destroy(); return; }
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
   const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
   try { onFrame(JSON.parse(line)); } catch { socket.destroy(); return; }
  }
 });
}
function write(socket, data) { if (!socket.destroyed) socket.write(JSON.stringify(data) + '\n'); }
async function serve({ router, token, poll = true, expectedUsername, beforePoll, beforeRelease }) {
 const endpoint = endpointFor(token), key = randomBytes(32).toString('hex'), controlKey = randomBytes(32).toString('hex');
 const controlFile = path.join(router.dir, 'router-control.json');
 const abort = new AbortController(); const sockets = new Set(), owners = new Map(), controllers = new Map(); let stopping = false, closePromise;
 let resolveClosed, rejectClosed; const closedPromise = new Promise((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject; }); closedPromise.catch(() => {});
 const server = net.createServer(socket => {
  if (stopping) { socket.destroy(); return; }
  const connection = randomBytes(12).toString('hex'); sockets.add(socket); owners.set(socket, connection);
  router.attach(connection, d => write(socket, d));
  frames(socket, request => {
   if (!request) { socket.destroy(); return; }
   if (request.action === 'retire_topic_v1') {
    if (request.key === key) { write(socket, { id: request.id, ok: false, error: 'Operator control capability required' }); return; }
    if (request.key !== controlKey) { socket.destroy(); return; }
    if (Object.keys(request).some(k => !['id', 'key', 'action', 'params'].includes(k))) { write(socket, { id: request.id, ok: false, error: 'Invalid retirement frame' }); return; }
    router.retireTopic(request.params).then(result => write(socket, { id: request.id, ok: true, result }), () => write(socket, { id: request.id, ok: false, error: 'Retirement request refused' }));
    return;
   }
   if (request.action === 'shutdown') {
    if (request.key === key) { write(socket, { id: request.id, ok: false, error: 'Operator control capability required; sessions cannot stop the router' }); return; }
    if (request.key !== controlKey) { socket.destroy(); return; }
    // Keep the operator socket through draining, then send a separate completion frame.
    controllers.set(socket, request.id);
    socket.write(JSON.stringify({ id: request.id, ok: true, result: { accepted: true, completed: false, pid: process.pid } }) + '\n', () => { void close().catch(e => { router.lastError = router.safe(e.message); }); });
    return;
   }
   if (request.key !== key) { socket.destroy(); return; }
   const run = async () => {
    const params = request.params ?? {};
    switch (request.action) {
     case 'logon': return router.register(connection, params);
     case 'inherit': return router.register(connection, params, true);
     case 'refresh_commit_v1': return router.completeRefresh(connection, params);
     case 'reconnect': return router.reconnect(connection, params);
     case 'heartbeat': return router.heartbeat(connection, params);
     case 'session_shutdown_v1': return router.shutdownEvent(connection, params);
     case 'supervisor_result_v1': return router.supervisorResult(connection, params);
     case 'supervisor_capture_v1': return router.supervisorCapture(connection, params);
     case 'logoff': return router.logoff(connection, params);
     case 'ack': return router.ack(connection, params);
     case 'reply': return router.reply(connection, params);
     case 'send': return router.send(connection, params);
     case 'status': return router.status();
     case 'handover_prepare_v1': return router.handoverPrepare(connection, params);
     case 'handover_cancel_v1': return router.handoverCancel(connection, params);
     case 'handover_standby_v1': return router.handoverStandby(connection, params);
     case 'handover_ready_v1': return router.handoverReady(connection, params);
     case 'handover_commit_v1': return router.handoverCommit(connection, params);
     case 'handover_activate_v1': return router.handoverActivate(connection, params);
     case 'handover_confirm_v1': return router.handoverConfirm(connection, params);
     case 'watchdog_observation_v1': return router.observation(connection, params);
     case 'local_message_send_v1': return router.messages.send(params);
     case 'local_message_status_v1': return router.messages.status(params);
     case 'local_message_control_v1': return router.messages.control(connection, params);
     case 'local_message_event_v1': return router.messages.event(connection, params);
     case 'local_message_notice_v1': return router.messages.notice(connection, params);
     default: throw Error('Unsupported router action');
    }
   };
   run().then(result => write(socket, { id: request.id, ok: true, result }), e => write(socket, { id: request.id, ok: false, error: router.safe(e.message) }));
  });
  socket.on('error', () => {});
  socket.on('close', () => { sockets.delete(socket); owners.delete(socket); controllers.delete(socket); void router.disconnect(connection).catch(e => { router.lastError = router.safe(e.message); }); });
 });
 await new Promise((resolve, reject) => {
  server.once('error', e => reject(Error(e.code === 'EADDRINUSE' ? 'Another router owns this bot; no second poller started' : 'Could not bind local router endpoint')));
  server.listen(endpoint, resolve);
 });
 if (process.platform !== 'win32') await fs.chmod(endpoint, 0o600);
 let timer, pollPromise = Promise.resolve();
 function close() {
  if (closePromise) return closePromise;
  stopping = true; clearInterval(timer); abort.abort();
  const supervisionClosed = router.supervisor.stop();
  supervisionClosed.catch(() => {}); // Joined below after normal transport drain.
  closePromise = (async () => {
   // Remove controller ownership now, while retaining its socket for the final acknowledgement.
   for (const socket of controllers.keys()) void router.disconnect(owners.get(socket)).catch(e => { router.lastError = router.safe(e.message); });
   const closed = [...sockets].filter(socket => !controllers.has(socket)).map(socket => new Promise(resolve => { socket.once('close', resolve); socket.destroy(); }));
   await Promise.all(closed);
   await pollPromise;
   await supervisionClosed; // Join our observers, never a pending recovery opener.
   await router.tail; // drain BEFORE releasing the bot lease, so no old write can touch a replacement
   // Capability files are references, not liveness markers. No cleanup write may fail
   // here or clobber a replacement after the lease is released.
   if (beforeRelease) await beforeRelease(); // stop/drain legacy ownership refresh BEFORE lease release
   const serverClosed = new Promise(resolve => server.close(resolve)); // release only after draining
   for (const [socket, id] of controllers) {
    if (!socket.destroyed) socket.end(JSON.stringify({ id, ok: true, result: { accepted: true, completed: true, pid: process.pid } }) + '\n', () => socket.destroy());
   }
   await serverClosed;
   // session descriptor deliberately stays: clients reconnect to the same pipe on restart.
  })();
  closePromise.then(resolveClosed, rejectClosed); return closePromise;
 }
 try {
  await router.load();
  if (router.api instanceof BotApi) router.api.signal = abort.signal;
  if (poll) {
   const me = await router.api.call('getMe'), group = await router.api.call('getChat', { chat_id: router.chatId });
   if (expectedUsername && String(me?.username).toLowerCase() !== expectedUsername.toLowerCase()) throw Error('Router bot identity does not match the approved deployment');
   const member = await router.api.call('getChatMember', { chat_id: router.chatId, user_id: me.id });
   if (group?.type !== 'supergroup' || group.is_forum !== true || !(member?.status === 'creator' || (member?.status === 'administrator' && member.can_manage_topics))) throw Error('Bot must be administrator with Manage Topics in a private forum supergroup');
   if (group.username) throw Error('Use a private forum group (no public username)');
   if (beforePoll) await beforePoll(router, abort);
   if (abort.signal.aborted) throw Error('Router startup cancelled');
   await router.api.call('deleteWebhook', { drop_pending_updates: false });
  }
  await atomic(path.join(router.dir, 'router-endpoint.json'), { endpoint, key, pid: process.pid });
  await atomic(controlFile, { version: 1, endpoint, key: controlKey, pid: process.pid });
  await router.sweep();
  let sweeping = false;
  timer = setInterval(() => {
   if (sweeping || stopping) return; sweeping = true;
   void router.sweep().catch(e => { router.lastError = router.safe(e.message); }).finally(() => { sweeping = false; });
  }, 20000); timer.unref();
  if (poll) pollPromise = (async () => {
   router.polling = true; let backoff = 1000;
   try {
    while (!abort.signal.aborted) {
     try {
      const updates = await router.api.call('getUpdates', { offset: router.state.offset, timeout: 30, allowed_updates: ['message'] }, abort.signal);
      for (const update of updates || []) { if (abort.signal.aborted) break; await router.update(update); }
      backoff = 1000; router.lastError = '';
     } catch (e) {
      if (abort.signal.aborted) break; router.lastError = router.safe(e.message);
      // A foreign/old poller is a deployment error, not permission to fight it.
      if ([401, 404, 409].includes(e.status)) break;
      await new Promise(resolve => { const done = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', done); resolve(); }; const timer = setTimeout(done, backoff); abort.signal.addEventListener('abort', done, { once: true }); });
      backoff = Math.min(backoff * 2, 60000);
     }
    }
   } finally { router.polling = false; }
  })();
  return { close, closed: closedPromise, endpoint, router };
 } catch (e) { await close(); throw Error(router.safe(e.message)); }
}
class Client {
 // Ingress ownership is optional; it conveys no replacement or recovery authority.
 #connections = new Map();
 #ingress = new Set();
 #origins = new Map();
 #closePromise;
 #admitInbound;
 constructor({ dir, identity, onDelivery, onLocalMessage, onSupervisor, admitInbound, readEndpoint }) { this.onSupervisor = onSupervisor; this.dir = dir; this.identity = identity; this.onDelivery = onDelivery; this.onLocalMessage = onLocalMessage; this.#admitInbound = admitInbound; this.readEndpoint = readEndpoint; this.pending = new Map(); this.next = 0; this.socket = null; this.connecting = null; this.closed = false; }
 #originKey(frame) { return JSON.stringify([frame.requestId, frame.registration, frame.coverageEpoch]); }
 #current(connection) { return !this.closed && this.socket === connection.socket && !connection.socket.destroyed && connection.socket.writable !== false && !connection.socket.writableEnded && this.#connections.get(connection.socket) === connection; }
 #requestOn(connection, action, params = {}) {
  const id = String(++this.next);
  return new Promise((resolve, reject) => {
   const socket = connection?.socket;
   if (!connection || !this.#current(connection)) { reject(Error('Original router connection unavailable; exchange uncertain')); return; }
   this.pending.set(id, { socket, action, resolve, reject });
   try {
    const data = JSON.stringify({ key: connection.key, id, action, params: { ...connection.identity, ...params } }) + '\n';
    // false is backpressure, NOT failure or persistence acknowledgement.
    socket.write(data, error => {
     if (!error || this.pending.get(id)?.socket !== socket) return;
     this.pending.delete(id); reject(error);
    });
   } catch (error) { this.pending.delete(id); reject(error); }
  });
 }
 #receive(connection, frame) {
  // Preserve wire fields independently of callback mutation and later registrations.
  const correlation = Object.freeze({ ticket: frame.ticket, requestId: frame.requestId, registration: frame.registration, coverageEpoch: frame.coverageEpoch });
  const local = frame.type === 'local-message-v1';
  let lease, refused = false;
  const originKey = local ? this.#originKey(correlation) : undefined;
  let origin;
  if (local) {
   origin = this.#origins.get(originKey);
   if (origin) return; // Never automatically replay an already offered identity.
   origin = { connection, correlation, failed: false };
   this.#origins.set(originKey, origin);
  }
  try {
   if (this.#admitInbound) {
    lease = this.#admitInbound(frame);
    refused = !lease || typeof lease.isCurrent !== 'function' || typeof lease.finish !== 'function';
   }
  } catch { refused = true; }
  const operation = Promise.resolve().then(async () => {
   let outcome = 'unknown';
   try {
    if (!this.#current(connection)) return;
    let current = !refused;
    if (current && lease) { try { current = lease.isCurrent() === true; } catch { current = false; } }
    current = current && this.#current(connection);
    // Throws after entry are unknown: effects may already have happened.
    const accepted = current ? await (local ? this.onLocalMessage(frame) : this.onDelivery(frame)) : false;
    if (current && this.#admitInbound && accepted !== true && accepted !== false) return;
    if (!this.#current(connection) || origin?.failed) return;
    if (local) {
     // TargetQueue.offer already awaits persisted admitted. No second positive ack.
     if (!accepted) await this.#requestOn(connection, 'local_message_event_v1', { ...correlation, event: 'refused' });
    } else await this.#requestOn(connection, 'ack', { ticket: correlation.ticket, accepted: !!accepted });
    if (this.#current(connection) && !origin?.failed) outcome = 'settled';
   } catch { /* Unknown is retained by the owning generation; never replay. */ }
   finally { if (lease && typeof lease.finish === 'function') lease.finish(outcome); }
  });
  // A finalizer is trusted synchronous bookkeeping; even a faulty hook cannot
  // produce an unhandled rejection or turn an unknown exchange into acceptance.
  const joined = operation.catch(() => {});
  this.#ingress.add(joined);
  void joined.then(() => this.#ingress.delete(joined));
 }
 connect() {
  if (this.closed) return Promise.reject(Error('Session client is closed')); 
  if (this.socket && !this.socket.destroyed) return Promise.resolve();
  if (this.connecting) return this.connecting;
  this.connecting = (async () => {
   const info = this.readEndpoint ? await this.readEndpoint() : JSON.parse(await fs.readFile(path.join(this.dir, 'router-endpoint.json'), 'utf8')); this.key = info.key;
   if (this.closed) throw Error('Session client is closed');
   const socket = net.createConnection(info.endpoint); this.socket = socket;
   const connection = { socket, key: info.key, identity: Object.freeze({ ...this.identity }) };
   this.#connections.set(socket, connection);
   frames(socket, frame => {
    if (frame.type === 'supervisor-shutdown-v1' || frame.type === 'supervisor-capture-v1') {
     if (!this.#current(connection) || frame.id !== connection.identity.id || frame.lease !== connection.identity.lease || typeof this.onSupervisor !== 'function') return;
     let result = { status: 'unknown' };
     try { result = this.onSupervisor(frame); } catch {}
     this.finalFrame(frame.type === 'supervisor-capture-v1' ? 'supervisor_capture_v1' : 'supervisor_result_v1', { operation: frame.operation, birth: frame.birth, registration: frame.registration, topic: frame.topic, sessionFile: frame.sessionFile, status: result?.status });
    } else if (frame.type === 'local-message-v1') {
     if (!this.onLocalMessage || frame.expectedSession !== connection.identity.id || frame.lease !== connection.identity.lease) return;
     this.#receive(connection, frame);
    } else if (frame.type === 'delivery') {
     if (frame.session !== connection.identity.id) return;
     this.#receive(connection, frame);
    } else {
     const pending = this.pending.get(frame.id); if (!pending || pending.socket !== socket) return; this.pending.delete(frame.id);
     if (frame.ok) pending.resolve(frame.result);
     else {
      const error = Error(redact(frame.error));
      // Distinguish a framed router refusal from an unconfirmed transport error.
      error.code = 'ROUTER_REFUSAL'; pending.reject(error);
     }
    }
   });
   socket.on('error', () => {});
   socket.on('close', () => {
    this.#connections.delete(socket);
    if (this.socket === socket) this.socket = null;
    for (const [id, p] of this.pending) if (p.socket === socket) {
     this.pending.delete(id); p.reject(Error('Router disconnected; delivery/send may be uncertain'));
    }
   });
   await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', () => reject(Error('Router unavailable; start the forum router'))); socket.once('close', () => reject(Error('Router closed during connection'))); });
  })().finally(() => { this.connecting = null; }); return this.connecting;
 }
 // Called only by the existing TopicSession heartbeat on its next tick.
 // Expire control acknowledgements, never user sends or local-message effects.
 expireTransport(expectedSocket) {
  for (const [id, pending] of this.pending) if (pending.socket === expectedSocket && ['heartbeat', 'reconnect'].includes(pending.action)) {
   this.pending.delete(id); pending.reject(Error('Router transport acknowledgement not confirmed'));
  }
  // A connect that never reached its request also needs finite closure. The
  // captured old socket must be absent/dead: do not close an established one.
  if (this.connecting && (!expectedSocket || expectedSocket.destroyed)) this.socket?.destroy();
 }
 expireRefreshCommit(expectedSocket) {
  for (const [id, pending] of this.pending) if (pending.socket === expectedSocket && pending.action === 'refresh_commit_v1') {
   this.pending.delete(id); pending.reject(Error('Refresh commit acknowledgement not confirmed'));
  }
 }
 // Best effort on the CURRENT transport only. No pending ACK, connect, drain,
 // callback wait or delay in front of the established close-FIRST path.
 finalFrame(action, params = {}) {
  if (!['session_shutdown_v1', 'supervisor_result_v1', 'supervisor_capture_v1'].includes(action)) return false;
  const connection = this.#connections.get(this.socket);
  if (!connection || !this.#current(connection) || this.socket.writableLength > 65536) return false;
  try {
   const data = JSON.stringify({ key: connection.key, action, params: { ...connection.identity, ...params } }) + '\n';
   if (Buffer.byteLength(data) > 8192) return false;
   this.socket.write(data); return true;
  } catch { return false; }
 }
 // Synchronous entry: managed sends may use only their captured live connection.
 requestExpectedSocket(expectedSocket, action, params = {}) {
  const connection = this.#connections.get(expectedSocket);
  if (!connection || !this.#current(connection)) throw Error('Original router connection unavailable');
  return this.#requestOn(connection, action, params);
 }
 async request(action, params = {}) {
  if (['local_message_event_v1', 'local_message_notice_v1'].includes(action)) {
   const origin = this.#origins.get(this.#originKey(params));
   if (origin) {
    try { return await this.#requestOn(origin.connection, action, { ...params, ...origin.correlation, id: origin.connection.identity.id, lease: origin.connection.identity.lease }); }
    catch (error) { origin.failed = true; throw error; }
   }
   if ([...this.#origins.values()].some(value => value.correlation.requestId === params.requestId)) throw Error('Original local message correlation expired');
  }
  await this.connect();
  return this.#requestOn(this.#connections.get(this.socket), action, params);
 }
 close() {
  if (this.#closePromise) return this.#closePromise;
  this.closed = true;
  // Close FIRST: outstanding acknowledgements need close to reject. Only then
  // join callbacks, including ones held outside transport in attachment storage.
  const closures = [...this.#connections.keys()].map(socket => new Promise(resolve => {
   socket.once('close', resolve); socket.destroy();
  }));
  this.#closePromise = (async () => {
   await Promise.all(closures);
   if (this.connecting) await this.connecting.catch(() => {});
   await Promise.all([...this.#ingress]);
   this.#origins.clear();
  })();
  return this.#closePromise;
 }
}
// Existing operator descriptor only; never expose its capability in the result.
async function retireTopic({ dir, ...selection }) {
 const params = retirementRequest(selection);
 let info;
 try { info = JSON.parse(await fs.readFile(path.join(dir, 'router-control.json'), 'utf8')); } catch { throw Error('Router operator control unavailable'); }
 if (info?.version !== 1 || typeof info.endpoint !== 'string' || !/^[a-f0-9]{64}$/.test(info.key) || !validRetirementPid(info.pid)) throw Error('Invalid router control descriptor');
 const socket = net.createConnection(info.endpoint);
 try {
  return await new Promise((resolve, reject) => {
   frames(socket, frame => {
    if (frame.id !== params.operationID) return;
    if (!frame.ok) { reject(Error('Retirement request refused')); return; }
    try {
     const r = frame.result;
     retirementRequest(r.binding);
     if (!retirementEqual(r.binding, params) || !['pending', 'closed', 'refused'].includes(r.status) || !retirementReasons.includes(r.reason)) throw Error();
     resolve(r);
    } catch { reject(Error('Retirement acknowledgement malformed; outcome unknown')); }
   });
   socket.once('error', () => reject(Error('Retirement transport unavailable; outcome unknown')));
   socket.once('close', () => reject(Error('Retirement acknowledgement lost; outcome unknown')));
   socket.once('connect', () => write(socket, { id: params.operationID, key: info.key, action: 'retire_topic_v1', params }));
  });
 } finally { socket.destroy(); }
}
async function stopRouter({ dir }) {
 let info;
 try { info = JSON.parse(await fs.readFile(path.join(dir, 'router-control.json'), 'utf8')); }
 catch { throw Error('Router operator control unavailable; start the upgraded router'); }
 if (info.version !== 1) throw Error('Invalid router control descriptor');
 if (typeof info.endpoint !== 'string' || !/^[a-f0-9]{64}$/.test(info.key) || !Number.isSafeInteger(info.pid) || info.pid <= 0) throw Error('Invalid router control descriptor');
 const socket = net.createConnection(info.endpoint);
 try {
  return await new Promise((resolve, reject) => {
   let result, unavailable = false;
   frames(socket, frame => {
    if (frame.id !== 'operator-stop') return;
    if (!frame.ok) { reject(Error(redact(frame.error))); return; }
    result = frame.result;
   });
   socket.once('error', e => {
    unavailable = true;
    if (!['ENOENT', 'ECONNREFUSED'].includes(e.code)) { reject(Error('Router unavailable; no process was killed')); return; }
    // Confirm an unavailable listener and an unchanged reference; never trust a stopped marker.
    fs.readFile(path.join(dir, 'router-control.json'), 'utf8').then(raw => {
     const current = JSON.parse(raw);
     if (current.key !== info.key || current.endpoint !== info.endpoint || current.pid !== info.pid) throw Error('Router reference changed');
     resolve({ accepted: false, alreadyStopped: true, completed: true, pid: info.pid });
    }).catch(() => reject(Error('Router reference changed or unreadable; request stop again')));
   });
   socket.once('close', () => { if (!unavailable) result?.completed ? resolve(result) : reject(Error('Router disconnected before shutdown completion')); });
   socket.once('connect', () => write(socket, { id: 'operator-stop', key: info.key, action: 'shutdown' }));
  });
 } finally { socket.destroy(); }
}
module.exports = { readManagedPolicy: queuedMessages.readManagedPolicy, watchdogFacts, Router, BotApi, serve, stopRouter, retireTopic, retirementPidState, Client, redact, clean, chunks, atomic, endpointFor, selectRuntime, disableLegacyAuto, legacyFence, inbound, validateDocument, readDocument, documentCaption, decodeDocument, DOCUMENT_UNCONFIRMED };
