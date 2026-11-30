import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { transportBaseline } from './transport-baseline.mjs';
import { SharedLoginClient } from '../client.mjs';
import { readState, initializeKey } from '../private-state.mjs';
import { net, endpoint, frames, send, seal, open, encodeFrame, MAX_FRAME, PROVIDER } from '../protocol.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const { startService } = await import(process.env.SHARED_LOGIN_RED === '1' ? transportBaseline(root) : '../service.mjs');
let index = 0;
const directory = () => { const d = path.join(root, 'transport-' + index++); fs.mkdirSync(d, { mode: 0o700 }); return d; };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const fake = { type: 'oauth', access: 'fixture-access', refresh: 'CANARY-refresh', accountId: 'fixture-account', expires: 1 };
const renewed = () => ({ ...fake, access: 'renewed', refresh: 'CANARY-rotated', expires: Date.now() + 3600000 });
const closed = socket => new Promise(resolve => socket.once('close', resolve));

// Production service first: a second complete frame MUST NOT half-close the
// accepted request's output before its gated transaction has committed.
{
  const d = directory(), entered = deferred(), release = deferred(); let calls = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake, adapter: { refresh: async () => { calls++; entered.resolve(); await release.promise; return renewed(); } } });
  const client = new SharedLoginClient(d), socket = net.createConnection(endpoint(d));
  const done = closed(socket); socket.on('error', () => {});
  let challenge, response;
  frames(socket, frame => {
    if (!challenge) {
      challenge = frame.challenge;
      const request = seal(client.key, { op: 'borrow', providerId: PROVIDER, minimum: 0, generation: 0 }, 'request:' + challenge);
      socket.write(JSON.stringify(request) + '\n{}\n{"partial":');
      // Windows named pipes disconnect on end (not TCP write-half-close).
      // Their disconnect/persistence path is covered by security.test.mjs.
      if (process.platform !== 'win32') socket.end();
    } else { response = open(client.key, frame, 'response:' + challenge); socket.destroy(); }
  }, () => socket.destroy());
  try {
    await entered.promise; release.resolve(); await done;
    assert.equal(response?.ok, true, 'accepted transaction response lost to additional peer input');
    assert.equal(response.result.generation, 2); assert.equal(calls, 1); assert.equal(readState(d).generation, 2);
  } finally { release.resolve(); socket.destroy(); await done; await s.close(); }
}

// Exact same production parser, finite event inputs, numeric-only observations.
assert.equal(Buffer.byteLength(encodeFrame('a'.repeat(MAX_FRAME - 3))), MAX_FRAME);
assert.throws(() => encodeFrame('a'.repeat(MAX_FRAME - 2)), /MALFORMED/);
assert.equal(Buffer.byteLength(encodeFrame('é'.repeat((MAX_FRAME - 4) / 2))), MAX_FRAME - 1);
assert.throws(() => encodeFrame('é'.repeat(MAX_FRAME / 2)), /MALFORMED/);
assert.throws(() => send({ destroyed: false, writable: true, writableEnded: true, write() { assert.fail('write after end'); } }, {}), /UNAVAILABLE/);
function parser() {
  const socket = new EventEmitter(); socket.destroy = () => {}; socket.end = () => {};
  const received = []; let invalid = 0;
  const control = frames(socket, value => received.push(value), () => invalid++);
  return { socket, received, control, invalid: () => invalid };
}
{
  const p = parser();
  const exact = Buffer.from(JSON.stringify('é'.repeat((MAX_FRAME - 4) / 2)) + ' \n');
  assert.equal(exact.length, MAX_FRAME);
  for (const byte of exact) p.socket.emit('data', Buffer.from([byte]));
  assert.equal(p.received.length, 1); assert.equal(p.invalid(), 0);
  const pair = Buffer.concat([exact, exact]); p.socket.emit('data', pair);
  assert.equal(p.received.length, 3); assert.equal(p.invalid(), 0);
  const before = p.control.snapshot(); assert.ok(before.peakRetained <= MAX_FRAME); assert.ok(before.peakAllocated <= MAX_FRAME);
  assert.equal(before.copiedBytes, exact.length * 3);
  p.control.stop(); const after = p.control.snapshot();
  p.socket.emit('data', pair); p.socket.emit('end'); p.control.stop();
  assert.deepEqual(p.control.snapshot(), after); assert.equal(after.retained, 0); assert.equal(after.terminalCount, 1);
}
for (const chunks of [[Buffer.alloc(MAX_FRAME + 1, 65)], [Buffer.alloc(MAX_FRAME - 1, 65), Buffer.from('A')], [Buffer.from('{bad}\n{}\n')], [Buffer.from('{')]]) {
  const p = parser(); for (const chunk of chunks) p.socket.emit('data', chunk); p.socket.emit('end');
  assert.equal(p.invalid(), 1); const state = p.control.snapshot();
  p.socket.emit('data', Buffer.alloc(MAX_FRAME * 2)); p.socket.emit('end');
  assert.deepEqual(p.control.snapshot(), state); assert.equal(state.retained, 0); assert.equal(state.terminalCount, 1);
  assert.ok(state.peakAllocated <= MAX_FRAME); assert.ok(state.copiedBytes <= MAX_FRAME);
}
{
  const socket = new EventEmitter(); let invalid = 0;
  const p = frames(socket, () => { throw Error('CALLBACK_DISTINCT'); }, () => invalid++);
  assert.throws(() => socket.emit('data', Buffer.from('{}\n')), /CALLBACK_DISTINCT/);
  assert.equal(invalid, 0); assert.equal(p.snapshot().terminalCount, 1);
}

// Real unauthenticated peers; do not assume write/read chunk boundaries.
{
  const d = directory(), observations = [], allTerminal = deferred(); let terminals = 0;
  const s = await startService({ directory: d, adapter: { refresh() { assert.fail(); } }, observeFrames: stats => {
    observations.push(stats);
    if (stats.terminalCount === 1 && ++terminals === 7) allTerminal.resolve();
  } });
  try {
    for (const chunks of [[Buffer.alloc(MAX_FRAME + 1, 65)], [Buffer.alloc(MAX_FRAME - 1, 65), Buffer.from('AA'), Buffer.from('finite-suffix')], [Buffer.alloc(MAX_FRAME, 65)], [Buffer.from('{bad}\n{}\n{')], [Buffer.from('{')], [Buffer.from('{}\n{}\n{')]]) {
      const socket = net.createConnection({ path: endpoint(d), allowHalfOpen: true });
      const done = closed(socket); socket.on('error', () => {});
      socket.once('data', () => {
        // Write completion/backpressure gates, NOT an assumption that a write
        // corresponds to a read. Fragmentation is also tested byte-by-byte above.
        const write = i => {
          if (socket.destroyed) return;
          if (i === chunks.length - 1) { socket.end(chunks[i]); return; }
          socket.write(chunks[i], error => { if (error) socket.destroy(); else write(i + 1); });
        };
        write(0);
      });
      await done;
    }
    const idle = net.createConnection({ path: endpoint(d), allowHalfOpen: true });
    const done = closed(idle); idle.on('error', () => {});
    await new Promise(resolve => idle.once('data', resolve));
    await s.close(); idle.destroy(); await done; await allTerminal.promise;
    assert.ok(observations.length); assert.ok(observations.every(s => s.peakAllocated <= MAX_FRAME && s.terminalCount <= 1));
    assert.equal(observations.filter(s => s.terminalCount === 1).length, 7);
  } finally { await s.close(); }
}

// Authenticated real-service boundary: exact-limit padded envelope, fragmented
// writes, wrong request AAD and invalid decrypted shapes. No provider traffic.
{
  const d = directory();
  const s = await startService({ directory: d, adapter: { refresh() { assert.fail(); } } });
  const key = new SharedLoginClient(d).key;
  try {
    for (const kind of ['exact', 'fragmented', 'aad', 'shape']) {
      const socket = net.createConnection(endpoint(d)), done = closed(socket);
      socket.on('error', () => {}); let challenge, response;
      const parser = frames(socket, frame => {
        if (!challenge) {
          challenge = frame.challenge;
          const body = kind === 'shape' ? { op: 'status', providerId: PROVIDER, minimum: 0, generation: 0, unexpected: 'CANARY' }
            : { op: 'status', providerId: PROVIDER, minimum: 0, generation: 0 };
          let line = JSON.stringify(seal(key, body, (kind === 'aad' ? 'response:' : 'request:') + challenge));
          if (kind === 'exact') line += ' '.repeat(MAX_FRAME - Buffer.byteLength(line) - 1);
          const bytes = Buffer.from(line + '\n');
          if (kind === 'fragmented') {
            socket.write(bytes.subarray(0, 7), () => { if (!socket.destroyed) socket.write(bytes.subarray(7)); });
          } else socket.write(bytes);
        } else { response = open(key, frame, 'response:' + challenge); parser.stop(); socket.destroy(); }
      }, () => socket.destroy());
      await done;
      if (kind === 'aad') assert.equal(response, undefined);
      else if (kind === 'shape') assert.deepEqual(response, { ok: false, error: { code: 'MALFORMED' } });
      else assert.equal(response?.result.phase, 'logged-out');
    }
  } finally { await s.close(); }
}

// Hostile owned endpoint speaks the actual challenge/envelope protocol to the
// real client. Coalesced late responses must not mutate generation after settle.
async function hostile(make, expected) {
  const d = directory(), key = initializeKey(d), sockets = new Set(), endings = [];
  const challenge = 'a'.repeat(64);
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    sockets.add(socket); endings.push(closed(socket)); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
    make(socket, key, challenge);
  });
  await new Promise(resolve => server.listen(endpoint(d), resolve));
  const observations = [];
  const c = new SharedLoginClient(d, { observeFrames: stats => observations.push(stats) });
  let settledObservationCount;
  try {
    if (expected) await assert.rejects(c.borrow(), expected); else assert.equal((await c.borrow()).generation, 1);
    assert.equal(c.generation, expected ? 0 : 1);
    assert.equal(observations.at(-1).terminalCount, 1);
    settledObservationCount = observations.length;
  } finally {
    const stopped = new Promise(resolve => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await stopped; await Promise.all(endings);
  }
  assert.equal(observations.length, settledObservationCount, 'late framing after client settlement');
}
for (const payload of ['{bad}\n{}\n{', '{', JSON.stringify({ version: 1, challenge: 'CANARY-bad' }) + '\n', 'A'.repeat(MAX_FRAME + 1)])
  await hostile(socket => socket.end(payload), /SHARED_LOGIN_(MALFORMED|UNAUTHORIZED)/);
for (const kind of ['aad', 'shape', 'null', 'late']) await hostile((socket, key, challenge) => {
  send(socket, { version: 1, challenge });
  const parser = frames(socket, () => {
    parser.stop();
    const result = { providerId: PROVIDER, access: 'fixture', accountId: 'fixture', expires: Date.now() + 3600000, generation: 1 };
    const value = kind === 'null' ? null : kind === 'shape' ? { ok: true, result: {} } : { ok: true, result };
    const response = seal(key, value, (kind === 'aad' ? 'request:' : 'response:') + challenge);
    socket.end(JSON.stringify(response) + '\n' + JSON.stringify(seal(key, { ok: true, result: { ...result, generation: 99 } }, 'response:' + challenge)) + '\n{');
  }, () => socket.destroy());
}, kind === 'late' ? undefined : /SHARED_LOGIN_(MALFORMED|CONFLICT|UNAUTHORIZED)/);

// Bounded multibyte response serialization must never reject an unobserved
// promise or issue access without durable work, even at the credential limits.
{
  const d = directory();
  const s = await startService({ directory: d, fixture: true, initialCredential: { ...renewed(), access: 'é'.repeat(16384), accountId: 'a'.repeat(16384) }, adapter: { refresh() { assert.fail(); } } });
  try { await assert.rejects(new SharedLoginClient(d).borrow(), /SHARED_LOGIN_(MALFORMED|UNAVAILABLE)/); }
  finally { await s.close(); }
}
console.log('PASS terminal bounded framing, real service/client hostile IPC, accepted request/disconnect, numeric storage/copy bounds, multibyte response and idle closure (FAKE provider)');
