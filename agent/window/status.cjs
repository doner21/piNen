'use strict';
// Standalone persisted inventory: deliberately no launcher, router or SDK imports.
const path = require('node:path');
const { constants } = require('node:fs');
const { createHash } = require('node:crypto');
const { TextDecoder } = require('node:util');
const MAX_BYTES = 1024 * 1024, MAX_ROWS = 1000, MAX_OUTPUT = 2 * 1024 * 1024;
const WARNING = 'Recorded/unverified inventory only; does not establish online/offline/idle/free/stuck/safe-to-restart.';
const COVERAGE = 'Telegram topic bindings including historical records; not every Terminal/Claude process.';
const IDENTITY = 'Topic target continuity is separate from the recorded session occupant. Names/cwd/PID are not stable identity; old or reused PIDs, timestamps and loggedOn do not prove liveness.';
const NAMESPACE = 'Target namespace hashes canonical runtime location and group identity. Relocation changes it; recreation at the same location/group can reuse it. It is not restart authority.';
const ERRORS = Object.freeze({
 usage: 'Use: node status.cjs list --runtime <absolute-topics-runtime> [--json]',
 unsafe: 'Runtime or registry path is not a canonical regular local path.',
 changed: 'Registry or ancestors changed; retry later.',
 unavailable: 'Registry unavailable; no inventory produced.',
 invalid: 'Registry invalid or unsupported; no inventory produced.'
});
class Refusal extends Error { constructor(code) { super(ERRORS[code]); this.code = code; } }
const refuse = code => { throw new Refusal(code); };

function localRuntime(value, paths = path) {
 if (typeof value !== 'string' || !value || value.length > 4096 ||
  /[\x00-\x1f\x7f-\x9f]/.test(value) || /^[/\\]{2}/.test(value) || !paths.isAbsolute(value)) refuse('unsafe');
 const win = paths.sep === '\\';
 if (win ? !/^[A-Za-z]:[/\\]/.test(value) : /[\\:]|^\/(?:dev|proc|sys)(?:\/|$)/.test(value)) refuse('unsafe');
 const tail = win ? value.slice(3) : value.slice(1);
 // Reject lexical aliases, alternate streams and Windows device components too.
 const parts = tail.split(win ? /[/\\]/ : /\//);
 if (parts.some(p => !p || p === '.' || p === '..' || /[<>:"|?*]/.test(p) || /[. ]$/.test(p) ||
  /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(p))) refuse('unsafe');
 return paths.normalize(value);
}
function parseArgs(argv, paths = path) {
 if (!Array.isArray(argv) || argv[0] !== 'list' || argv.length < 3 || argv.length > 4) refuse('usage');
 let runtime, json = false;
 for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--runtime' && runtime === undefined && typeof argv[i + 1] === 'string' && !argv[i + 1].startsWith('--')) runtime = argv[++i];
  else if (argv[i] === '--json' && !json) json = true;
  else refuse('usage');
 }
 if (runtime === undefined) refuse('usage');
 return { runtime: localRuntime(runtime, paths), json };
}
const stampFields = ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs'];
const same = (a, b) => stampFields.every(k => a[k] === b[k]);
function regular(st, directory) {
 if (st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile()) ||
  typeof st.ino !== 'bigint' || st.ino <= 0n || typeof st.dev !== 'bigint' ||
  stampFields.some(k => typeof st[k] !== 'bigint') || (!directory && st.nlink !== 1n)) refuse('unsafe');
}
async function snapshot(file, fs, paths) {
 const entries = [];
 for (let current = file; ; current = paths.dirname(current)) {
  const st = await fs.lstat(current, { bigint: true });
  regular(st, current !== file);
  // Exact canonical spelling also rejects short names, junctions and aliases.
  if (paths.normalize(await fs.realpath(current)) !== current) refuse('unsafe');
  entries.push({ path: current, st });
  if (paths.dirname(current) === current) break;
 }
 return entries;
}
function unchanged(before, after) {
 // Directory content metadata changes on unrelated sibling saves/renames. Keep
 // canonical/nonlinked/type checks in snapshot, and compare identity/security
 // here; the opened leaf still requires the complete strict stability stamp.
 const directoryFields = ['dev', 'ino', 'mode', 'birthtimeNs', 'uid', 'gid'];
 if (before.length !== after.length || before.some((e, i) => e.path !== after[i].path ||
  !(i === 0 ? same(e.st, after[i].st) : directoryFields.every(k => e.st[k] === after[i].st[k])))) refuse('changed');
}
async function checkedRead(runtime, fs, paths = path) {
 runtime = localRuntime(runtime, paths);
 const file = paths.join(runtime, 'routes.json');
 let handle;
 try {
  const before = await snapshot(file, fs, paths), initial = before[0].st;
  if (initial.size <= 0n || initial.size > BigInt(MAX_BYTES)) refuse('invalid');
  handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  const opened = await handle.stat({ bigint: true }); regular(opened, false);
  if (!same(initial, opened)) refuse('changed');
  unchanged(before, await snapshot(file, fs, paths));
  // A bounded handle read, never readFile (which could grow without bound).
  const bytes = Buffer.alloc(Number(initial.size) + 1); let length = 0;
  while (length < bytes.length) {
   const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
   if (!Number.isInteger(bytesRead) || bytesRead < 0 || bytesRead > bytes.length - length) refuse('changed');
   if (bytesRead === 0) break;
   length += bytesRead;
  }
  const final = await handle.stat({ bigint: true });
  if (length !== Number(initial.size) || !same(opened, final)) refuse('changed');
  unchanged(before, await snapshot(file, fs, paths));
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))); }
  catch { refuse('invalid'); }
 } finally {
  // Close failures also refuse; never publish inventory before close completes.
  if (handle) await handle.close();
 }
}
function hasCredential(s) {
 return /https?:\/\/api\.telegram\.org\/(?:file\/)?bot\S+|\b\d{6,}:[A-Za-z0-9_-]{20,}|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9_]{16,}|\bgithub_pat_[A-Za-z0-9_]+|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\bBearer[ \t]+\S+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\b[a-f0-9]{64}\b|["']?\b(?:[A-Z0-9_]*(?:TOKEN|API[_-]?KEY|SECRET|PASSWORD)|access_token|refresh_token|private_key|capability|lease|ticket|key)["']?\s*[:=]\s*\S+/i.test(s);
}
function safeText(s) {
 // Redact the entire field before truncation so a cut cannot expose a prefix.
 if (hasCredential(s)) return '[credential-pattern-redacted]';
 if (/(?:[A-Za-z]:[/\\]|\\\\|(?:^|[\s"'])\/(?:[^\s/]+\/)*[^\s]*)/.test(s)) return '[path-pattern-redacted]';
 return s.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ud800-\udfff]/g,
  c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).slice(0, 160);
}
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function recordedWatchdog(value, sessionId) {
 const unknown = { verification: 'recorded/unverified', available: false };
 if (!object(value) || value.schemaVersion !== 1 || value.sessionId !== sessionId || typeof value.enabled !== 'boolean' || typeof value.suppressed !== 'boolean' ||
  !Number.isSafeInteger(value.epoch) || value.epoch < 0 || !Number.isInteger(value.quietMinutes) || value.quietMinutes < 0 || value.quietMinutes > 1440 ||
  value.reason !== 'outstanding-observed-quiet' || !Array.isArray(value.slots) || value.slots.length > 2 ||
  new Set(value.slots.map(s => s?.requestId)).size !== value.slots.length || value.slots.some(s => !object(s) || !/^watchdog-[a-f0-9]{32}$/.test(s.requestId) ||
   !['reserved', 'queued', 'delivered', 'uncertain', 'refused'].includes(s.outcome) || !Number.isInteger(s.quietMinutes) || s.quietMinutes < 30 || s.quietMinutes > 1440)) return unknown;
 return { verification: 'recorded/unverified', available: true, enabled: value.enabled, suppressed: value.suppressed, epoch: value.epoch,
  observedQuietMinutes: value.quietMinutes, slots: value.slots.map(s => ({ requestId: s.requestId, outcome: s.outcome, observedQuietMinutes: s.quietMinutes })),
  reason: 'outstanding work + target-observed quiet interval (recorded, not live)' };
}
function project(registry, runtime) {
 if (!object(registry) || registry.version !== 1 || !Number.isSafeInteger(registry.chatId) || registry.chatId >= 0 ||
  !Array.isArray(registry.bindings) || registry.bindings.length > MAX_ROWS) refuse('invalid');
 const topics = new Set(), sessions = new Set();
 const namespace = createHash('sha256').update(JSON.stringify(['topic-registry-v1', runtime, registry.chatId])).digest('hex');
 const rows = registry.bindings.map(b => {
  if (!object(b) || !Number.isSafeInteger(b.topic) || b.topic <= 1 || topics.has(b.topic) ||
   typeof b.id !== 'string' || b.id.length > 200 || !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(b.id) || hasCredential(b.id) || sessions.has(b.id) ||
   typeof b.label !== 'string' || b.label.length > 4000 || typeof b.model !== 'string' || b.model.length > 4000 ||
   !Number.isSafeInteger(b.pid) || b.pid <= 0 || typeof b.loggedOn !== 'boolean' ||
   !Number.isSafeInteger(b.activity) || b.activity < 0 || b.activity > 8640000000000000) refuse('invalid');
  topics.add(b.topic); sessions.add(b.id);
  return { targetKey: `tg-registry-v1:${namespace}:topic:${b.topic}`, topic: b.topic,
   recordedSessionId: b.id, label: safeText(b.label), recordedPid: b.pid, recordedModel: safeText(b.model),
   recordedLoggedOn: b.loggedOn, lastTelegramActivityAt: b.activity, liveStatus: 'unknown', activity: 'unknown',
   recordedWatchdog: recordedWatchdog(b.watchdog, b.id) };
 });
 rows.sort((a, b) => a.topic - b.topic);
 return { schemaVersion: 1, source: 'persisted-registry', verification: 'recorded/unverified', warning: WARNING,
  coverage: COVERAGE, identity: IDENTITY, namespaceLimits: NAMESPACE, timestampUnit: 'unix-milliseconds (recorded/unverified)', rows };
}
function renderJson(inventory) { return JSON.stringify(inventory, null, 2) + '\n'; }
function renderText(inventory) {
 const lines = [`Inventory v${inventory.schemaVersion} | source: ${inventory.source} | ${inventory.verification}`,
  inventory.warning, inventory.coverage, inventory.identity, inventory.namespaceLimits, `Timestamps: ${inventory.timestampUnit}`];
 for (const r of inventory.rows) lines.push(
  `topic ${r.topic} | target ${r.targetKey}`,
  `  recorded/unverified session ${r.recordedSessionId} | label ${JSON.stringify(r.label)}`,
  `  recorded/unverified PID ${r.recordedPid} | model ${JSON.stringify(r.recordedModel)} | loggedOn ${r.recordedLoggedOn} | lastTelegramActivityAt ${r.lastTelegramActivityAt}`,
  `  recorded Telegram activity (UTC): ${r.lastTelegramActivityAt === 0 ? 'none recorded' : new Date(r.lastTelegramActivityAt).toISOString()}`,
  `  liveStatus ${r.liveStatus} | activity ${r.activity}`,
  `  recorded/unverified watchdog ${r.recordedWatchdog.available ? `enabled ${r.recordedWatchdog.enabled} | suppressed ${r.recordedWatchdog.suppressed} | epoch ${r.recordedWatchdog.epoch} | slots ${r.recordedWatchdog.slots.map(s => s.outcome).join(',') || 'none'} | observedQuietMinutes ${r.recordedWatchdog.observedQuietMinutes}` : 'unknown'}`);
 if (!inventory.rows.length) lines.push('(no recorded topic bindings)');
 return lines.join('\n') + '\n';
}
async function run(argv, seams = {}) {
 const stdout = seams.stdout || (s => process.stdout.write(s));
 const stderr = seams.stderr || (s => process.stderr.write(s));
 try {
  const paths = seams.paths || path, args = parseArgs(argv, paths);
  const registry = await checkedRead(args.runtime, seams.fs || require('node:fs/promises'), paths);
  const inventory = project(registry, args.runtime);
  const output = args.json ? renderJson(inventory) : renderText(inventory);
  if (Buffer.byteLength(output) > MAX_OUTPUT) refuse('invalid');
  stdout(output); return 0;
 } catch (e) {
  const code = e instanceof Refusal ? e.code : 'unavailable';
  stderr(`status: ${ERRORS[code]}\n`); return 1;
 }
}
module.exports = { run, parseArgs, checkedRead, project, renderJson, renderText };
if (require.main === module) {
 run(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
