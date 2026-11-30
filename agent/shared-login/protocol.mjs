import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import net from 'node:net';
export const PROVIDER = 'openai-codex';
export const MAX_FRAME = 65536;
import { PRIVATE_STEPS } from './presentation.cjs';
export const RELOGIN = 'SHARED_LOGIN_RELOGIN: Login is unavailable or renewal is uncertain. ' + PRIVATE_STEPS;
const messages = {
  RELOGIN, UNAVAILABLE: 'SHARED_LOGIN_UNAVAILABLE: Start the selected service; no local fallback is permitted.',
  UNAUTHORIZED: 'SHARED_LOGIN_UNAUTHORIZED: Service authentication failed.',
  CONFLICT: 'SHARED_LOGIN_CONFLICT: Conflicting service or credential selection refused.',
  OWNER: 'SHARED_LOGIN_OWNER: Exclusive owner already exists; never steal an owner lock.',
  PERSISTENCE: 'SHARED_LOGIN_PERSISTENCE: Durable state failed; access withheld. Relogin may be required.',
  MALFORMED: 'SHARED_LOGIN_MALFORMED: Invalid bounded protocol or provider response.',
  PRIVATE: 'SHARED_LOGIN_PRIVATE: A physical per-user protected directory is required.',
  ADMIN: 'SHARED_LOGIN_ADMIN: Use the owner-preserving private login command, not client-side login. ' + PRIVATE_STEPS,
};
export function failure(code) {
  const e = new Error(messages[code] ?? messages.MALFORMED);
  e.code = Object.hasOwn(messages, code) ? code : 'MALFORMED';
  return e;
}
export function safeError(error) { return { code: Object.hasOwn(messages, error?.code) ? error.code : 'MALFORMED' }; }
export function endpoint(directory) {
  const id = createHash('sha256').update(directory).digest('hex').slice(0, 32);
  return process.platform === 'win32' ? '\\\\.\\pipe\\pi-shared-login-' + id : directory + '/service.sock';
}
export function seal(key, value, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(encodeFrame(value).slice(0, -1), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), data: data.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}
export function open(key, envelope, aad) {
  try {
    if (!envelope || Object.keys(envelope).sort().join() !== 'data,iv,tag') throw 0;
    const iv = Buffer.from(envelope.iv, 'base64'), tag = Buffer.from(envelope.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw 0;
    const cipher = createDecipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aad)); cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(envelope.data, 'base64')), cipher.final()]).toString('utf8'));
  } catch { throw failure('UNAUTHORIZED'); }
}
// Preflight JSON wire size without constructing an oversized escaped string.
// Protocol values are plain bounded records, not arbitrary JS objects/getters.
export function encodeFrame(value) {
  let bytes = 1; // newline is part of MAX_FRAME
  const add = n => { bytes += n; if (bytes > MAX_FRAME) throw failure('MALFORMED'); };
  const string = text => {
    add(2);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 34 || c === 92 || [8, 9, 10, 12, 13].includes(c)) add(2);
      else if (c < 32) add(6);
      else if (c < 128) add(1);
      else if (c < 2048) add(2);
      else if (c >= 0xd800 && c <= 0xdbff && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { add(4); i++; }
      else if (c >= 0xd800 && c <= 0xdfff) add(6);
      else add(3);
    }
  };
  const seen = new Set();
  const visit = (v, depth) => {
    if (depth > 32) throw failure('MALFORMED');
    if (typeof v === 'string') return string(v);
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return add(String(v).length);
    if (!v || typeof v !== 'object' || seen.has(v)) throw failure('MALFORMED');
    seen.add(v); add(2);
    const array = Array.isArray(v), keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
      if (i) add(1);
      if (!array) { string(keys[i]); add(1); }
      visit(v[keys[i]], depth + 1);
    }
    seen.delete(v);
  };
  try { visit(value, 0); return JSON.stringify(value) + '\n'; }
  catch { throw failure('MALFORMED'); }
}
export function send(socket, value, callback) {
  const frame = encodeFrame(value);
  if (socket.destroyed || !socket.writable || socket.writableEnded) throw failure('UNAVAILABLE');
  return socket.write(frame, callback);
}

// A single bounded slab, allocated only AFTER the prospective frame fits.
// Each input byte is copied at most once. Never retain a view of peer chunks.
// Observations are numeric framing-local counters, not a global memory bound.
export function frames(socket, receive, invalid, { observe } = {}) {
  let storage, length = 0, stopped = false;
  const stats = { retained: 0, peakRetained: 0, peakAllocated: 0, copiedBytes: 0, appendCount: 0, parseCount: 0, terminalCount: 0, rejectionCount: 0 };
  const snapshot = () => ({ ...stats });
  const report = () => observe?.(snapshot());
  function stop() {
    if (stopped) return;
    stopped = true; length = 0; storage = undefined; stats.retained = 0; stats.terminalCount++;
    socket.removeListener('data', data); socket.removeListener('end', end);
    socket.removeListener('error', stop); socket.removeListener('close', stop);
    report();
  }
  function reject() {
    if (stopped) return;
    stats.rejectionCount++; stop(); invalid();
  }
  function data(chunk) {
    if (stopped) return;
    let offset = 0;
    while (!stopped && offset < chunk.length) {
      const newline = chunk.indexOf(10, offset);
      const last = newline === -1 ? chunk.length : newline + 1;
      const size = last - offset;
      // An unfinished frame still needs one byte for its newline.
      if (size + length + (newline === -1 ? 1 : 0) > MAX_FRAME) { reject(); return; }
      if (!storage) { storage = Buffer.allocUnsafe(MAX_FRAME); stats.peakAllocated = MAX_FRAME; }
      chunk.copy(storage, length, offset, last); length += size; offset = last;
      stats.retained = length; stats.peakRetained = Math.max(stats.peakRetained, length);
      stats.copiedBytes += size; stats.appendCount++; report();
      if (newline === -1) return;
      let value;
      stats.parseCount++;
      try { value = JSON.parse(storage.toString('utf8', 0, length - 1)); }
      catch { reject(); return; }
      length = 0; stats.retained = 0; report();
      // Receiver failures are not JSON parse failures.
      try { receive(value); } catch (error) { stop(); throw error; }
    }
  }
  function end() { if (length) reject(); else stop(); }
  socket.on('data', data); socket.on('end', end); socket.on('error', stop); socket.on('close', stop);
  return { stop, dispose: stop, snapshot };
}
export { net, randomBytes };
