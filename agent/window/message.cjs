'use strict';
// No SDK, logon, inheritance, operator authority, command expansion or polling.
const path = require('node:path');
const { constants } = require('node:fs');
const { TextDecoder } = require('node:util');
const inventory = require('./status.cjs');
const messages = require('../extensions/telegram-pi/queued-message.cjs');
const FAILURE = 'message: Request refused or confirmation unavailable. If admission/dispatch may have occurred, use one-shot status with the SAME request ID; never automatically resend.\n';
function parseArgs(argv, paths = path) {
 if (!Array.isArray(argv) || !['send', 'status'].includes(argv[0]) || argv.length > 13) throw Error('usage');
 const action = argv[0], values = {}, names = action === 'send' ? ['runtime', 'target', 'session', 'request', 'sender', 'text'] : ['runtime', 'target', 'session', 'request'];
 for (let i = 1; i < argv.length; i += 2) {
  const key = typeof argv[i] === 'string' ? argv[i].replace(/^--/, '') : '';
  if (argv[i] !== `--${key}` || !names.includes(key) || Object.hasOwn(values, key) || typeof argv[i + 1] !== 'string') throw Error('usage');
  values[key] = argv[i + 1];
 }
 if (names.some(k => !Object.hasOwn(values, k))) throw Error('usage');
 // Reuse the shipped strict lexical runtime parser without changing status.cjs.
 const runtime = inventory.parseArgs(['list', '--runtime', values.runtime], paths).runtime;
 const params = { requestId: values.request, targetKey: values.target, expectedSession: values.session,
  ...(action === 'send' ? { claimedSender: values.sender, text: values.text } : {}) };
 messages.validate(params, action === 'send');
 return { action, runtime, params };
}
// Credential is read only for core.Client's existing transport, never returned or printed.
async function readEndpoint(runtime, fs, paths = path) {
 const file = paths.join(runtime, 'router-endpoint.json'), entries = [];
 const stamp = (s, directory = false) => (directory ? ['dev', 'ino', 'mode', 'birthtimeNs', 'uid', 'gid'] :
  ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs']).map(k => String(s[k])).join('|');
 async function snapshot() {
  const result = [];
  for (let current = file; ; current = paths.dirname(current)) {
   const st = await fs.lstat(current, { bigint: true });
   if (st.isSymbolicLink() || (current === file ? !st.isFile() || st.nlink !== 1n : !st.isDirectory()) || st.ino <= 0n ||
    paths.normalize(await fs.realpath(current)) !== current) throw Error('path');
   // Sibling saves/renames change directory content metadata, not its identity
   // or security. Leaf and handle comparisons retain the full stability stamp.
   result.push([current, stamp(st, current !== file), st]);
   if (current === paths.dirname(current)) return result;
  }
 }
 const equal = list => list.length === entries.length && list.every((e, i) => e[0] === entries[i][0] && e[1] === entries[i][1]);
 let handle;
 try {
  entries.push(...await snapshot());
  const size = entries[0][2].size;
  if (size <= 0n || size > 8192n) throw Error('descriptor');
  handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  if (stamp(await handle.stat({ bigint: true })) !== entries[0][1] || !equal(await snapshot())) throw Error('changed');
  const buffer = Buffer.alloc(Number(size) + 1); let length = 0;
  while (length < buffer.length) {
   const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
   if (!Number.isInteger(bytesRead) || bytesRead < 0 || bytesRead > buffer.length - length) throw Error('read');
   if (!bytesRead) break;
   length += bytesRead;
  }
  if (length !== Number(size) || stamp(await handle.stat({ bigint: true })) !== entries[0][1] || !equal(await snapshot())) throw Error('changed');
  const info = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)));
  if (!info || Object.keys(info).some(k => !['endpoint', 'key', 'pid'].includes(k)) || !/^[a-f0-9]{64}$/.test(info.key) || !Number.isSafeInteger(info.pid) || info.pid <= 0) throw Error('descriptor');
  if (paths.sep === '\\' ? !/^\\\\\.\\pipe\\pi-telegram-[a-f0-9]{32}$/.test(info.endpoint) :
   typeof info.endpoint !== 'string' || !/^pi-telegram-[0-9]+-[a-f0-9]{32}\.sock$/.test(paths.basename(info.endpoint)) || !paths.isAbsolute(info.endpoint) || paths.normalize(info.endpoint) !== info.endpoint || /^\/\//.test(info.endpoint)) throw Error('endpoint');
  return info;
 } finally { if (handle) await handle.close(); }
}
function resultView(result, p) {
 if (!result || result.schemaVersion !== 1 || result.requestId !== p.requestId || result.targetKey !== p.targetKey || result.expectedSession !== p.expectedSession ||
  typeof result.claimedSender !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._@-]{0,79}$/.test(result.claimedSender) ||
  (p.claimedSender !== undefined && result.claimedSender !== p.claimedSender) ||
  !['queued', 'delivered', 'uncertain', 'refused'].includes(result.status) || !['pending', 'admitted', 'closed'].includes(result.targetAdmission) ||
  !['pending', 'sent', 'failed'].includes(result.notice)) throw Error('result');
 return { schemaVersion: 1, requestId: p.requestId, targetKey: p.targetKey, expectedSession: p.expectedSession,
  claimedSender: result.claimedSender, status: result.status, targetAdmission: result.targetAdmission, notice: result.notice };
}
// Only exact, framed server refusals establish these pre-admission reasons.
// Persistence/transport errors may follow effects and must remain unconfirmed.
function refusalReason(error, action) {
 if (error?.code !== 'ROUTER_REFUSAL') return null;
 if (action === 'status') return error.message === 'Local message request not found.' ? 'matching-request-not-found' : null;
 return new Map([
  ['Invalid local message request.', 'invalid-request'], ['Invalid local message content.', 'invalid-content'],
  ['Local message request ID conflict.', 'request-id-conflict'],
  ['Local message storage full; no message admitted.', 'storage-full'],
  ['Target does not support eligible local messages.', 'target-ineligible'],
  ['Target local message queue full.', 'target-queue-full'],
 ]).get(error.message) || null;
}
// A write callback confirms publication, not write()'s backpressure boolean.
// On callback failure, retain the error listener: Writable emits 'error' after
// that callback. Consume that event (or close) before releasing the observer.
function writeOutput(stream, text) {
 return new Promise((resolve, reject) => {
  let failed = false;
  const cleanup = () => { stream.removeListener('error', onError); stream.removeListener('close', onClose); };
  const fail = () => { failed = true; reject(Error('publication')); };
  const onError = () => { fail(); cleanup(); };
  const onClose = () => { fail(); cleanup(); };
  stream.once('error', onError); stream.once('close', onClose);
  try {
   stream.write(text, error => {
    if (error) { fail(); return; }
    if (!failed) { cleanup(); resolve(); }
   });
  } catch { cleanup(); fail(); }
 });
}
async function run(argv, seams = {}) {
 let client, stage = 'input', reason = 'invalid-arguments', action;
 const stdout = seams.stdout || (s => writeOutput(process.stdout, s)), stderr = seams.stderr || (s => writeOutput(process.stderr, s));
 try {
  const paths = seams.paths || path, fs = seams.fs || require('node:fs/promises'), args = parseArgs(argv, paths);
  action = args.action;
  stage = 'registry'; reason = 'registry-unavailable';
  const registry = await inventory.checkedRead(args.runtime, fs, paths), rows = inventory.project(registry, args.runtime).rows;
  stage = 'target'; reason = 'target-not-in-registry';
  if (!rows.some(r => r.targetKey === args.params.targetKey)) throw Error('target');
  const Client = seams.Client || require('../extensions/telegram-pi/multi-session.cjs').Client;
  stage = 'router'; reason = 'unconfirmed-transport';
  client = new Client({ dir: args.runtime, identity: {}, readEndpoint: async () => {
   stage = 'endpoint'; reason = 'endpoint-unavailable';
   const info = await readEndpoint(args.runtime, fs, paths);
   stage = 'router'; reason = 'unconfirmed-transport'; return info;
  } });
  const router = await client.request('status');
  reason = 'capability-unavailable';
  if (!Array.isArray(router?.capabilities) || !router.capabilities.includes(messages.CAPABILITY)) throw Error('unsupported');
  // Present eligibility is diagnostic only; in particular, historical status
  // and same-ID duplicate retrieval must not be gated by today's coverage.
  stage = args.action === 'send' ? 'admission' : 'status'; reason = 'unconfirmed-transport';
  const response = await client.request(`local_message_${args.action}_v1`, args.params);
  stage = 'result'; reason = 'unconfirmed-result';
  const result = resultView(response, args.params);
  stage = 'publication'; reason = 'unconfirmed-publication';
  await client.close(); client = null;
  await stdout(JSON.stringify(result) + '\n'); return 0;
 } catch (error) {
  if (stage === 'admission' || stage === 'status') reason = refusalReason(error, action) || reason;
  if (client) { try { await client.close(); } catch {} }
  // A broken diagnostic destination cannot confirm publication, nor justify
  // another output attempt or disclosure of the underlying stream error.
  try { await stderr(`message: stage=${stage} reason=${reason}.\n` + FAILURE); } catch {}
  return 1;
 }
}
module.exports = { parseArgs, readEndpoint, run, resultView };
if (require.main === module) run(process.argv.slice(2)).then(code => { process.exitCode = code; });
