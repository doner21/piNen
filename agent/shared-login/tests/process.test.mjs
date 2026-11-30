import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { readState } from '../private-state.mjs';
import { net, endpoint, frames, send, seal, PROVIDER } from '../protocol.mjs';
const directory = path.join(process.env.SHARED_LOGIN_TEST_ROOT, 'process-service');
fs.mkdirSync(directory, { mode: 0o700 });
const owned = [];
function child(name, role = 'service') {
  const p = spawn(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), directory, role], {
    cwd: process.env.SHARED_LOGIN_TEST_ROOT, env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const events = [], waiting = [];
  let output = '';
  p.stdout.on('data', b => { output += b; }); p.stderr.on('data', b => { output += b; });
  p.on('message', event => {
    events.push(event);
    for (const w of [...waiting]) if (w.event === event.event) { waiting.splice(waiting.indexOf(w), 1); w.resolve(event); }
  });
  const closed = new Promise((resolve, reject) => {
    p.once('error', reject);
    p.once('close', (code, signal) => {
      for (const w of waiting) w.reject(Error('CHILD_CLOSED_BEFORE_EVENT: ' + w.event));
      if (output || code !== 0 || signal !== null) reject(Error('OWNED_CHILD_FAILED')); else resolve({ pid: p.pid, code, signal });
    });
  });
  const result = { p, closed, wait(event) {
    const found = events.find(e => e.event === event);
    return found ? Promise.resolve(found) : new Promise((resolve, reject) => waiting.push({ event, resolve, reject }));
  } };
  owned.push(result); return result;
}
const service = child('./service-child.mjs'); await service.wait('ready');
const clients = [];
const disconnected = new SharedLoginClient(directory);
const socket = net.createConnection(endpoint(directory));
const socketClosed = new Promise(resolve => socket.once('close', resolve)); socket.on('error', () => {});
const parser = frames(socket, frame => {
  parser.stop(); send(socket, seal(disconnected.key, { op: 'borrow', providerId: PROVIDER, minimum: 0, generation: 0 }, 'request:' + frame.challenge));
}, () => socket.destroy());
try {
await service.wait('refresh-start'); socket.destroy(); await socketClosed;
const malformed = net.createConnection(endpoint(directory));
const malformedClosed = new Promise(resolve => malformed.once('close', resolve)); malformed.on('error', () => {});
malformed.once('data', () => malformed.end('{bad}\n{}\n{'));
await malformedClosed;
clients.push(...['coordinator-1', 'coordinator-2', 'helper-1', 'helper-2', 'helper-3', 'helper-4'].map(role => child('./client-child.mjs', role)));
await Promise.all(clients.map(c => c.wait('ready')));
for (const c of clients) c.p.send('borrow');
await Promise.all(clients.map(c => c.wait('requested')));
await service.wait('refresh-start');
// Durable intent exists before the fake provider is released.
assert.equal(readState(directory).phase, 'intent');
service.p.send('release');
const borrowed = await Promise.all(clients.map(c => c.wait('result')));
assert.ok(borrowed.every(r => r.generation === 2 && r.accessOnly));
assert.deepEqual(borrowed.map(r => r.role), ['coordinator-1', 'coordinator-2', 'helper-1', 'helper-2', 'helper-3', 'helper-4']);
await Promise.all(clients.map(c => c.closed));
service.p.send('close');
assert.equal((await service.wait('closed')).refreshes, 1);
await service.closed;
} finally {
  socket.destroy(); await socketClosed;
  if (service.p.connected) service.p.send('release');
  for (const c of clients) if (c.p.connected) c.p.send('borrow');
  await Promise.allSettled(clients.map(c => c.closed));
  if (service.p.connected) service.p.send('close');
  await service.closed;
}
let refreshAfterRestart = 0;
const restarted = await startService({ directory, adapter: { refresh() { refreshAfterRestart++; throw Error('FORBIDDEN_SECOND_REFRESH'); } } });
try {
  const result = await new SharedLoginClient(directory).borrow();
  assert.equal(result.generation, 2); assert.equal(result.access, 'fixture-renewed'); assert.equal(refreshAfterRestart, 0);
} finally { await restarted.close(); }
assert.equal(readState(directory).generation, 2);
console.log(JSON.stringify({ result: 'PASS', transport: 'FAKE provider; real multi-process encrypted local IPC', coordinators: 2, helpers: 4,
  refreshes: 1, persistedGeneration: 2, restartBorrow: true, ownedChildrenNaturallyClosed: await Promise.all(owned.map(c => c.closed)) }));
