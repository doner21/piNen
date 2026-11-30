import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { persistState, readState } from '../private-state.mjs';
import { randomBytes, net, endpoint, seal, send, frames } from '../protocol.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const fake = { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh-CANARY', accountId: 'fixture-account', expires: 1 };
const renewed = () => ({ ...fake, access: 'fixture-renewed', refresh: 'fixture-rotated-CANARY', expires: Date.now() + 3600000 });
let index = 0;
const directory = () => { const d = path.join(root, 'case-' + index++); fs.mkdirSync(d, { mode: 0o700 }); return d; };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const sanitized = async (promise, pattern) => {
  try { await promise; assert.fail('expected refusal'); } catch (e) {
    assert.match(e.message, pattern); assert.doesNotMatch(e.stack + JSON.stringify(e) + String(e.cause), /CANARY|fixture-refresh|fixture-rotated|callback\?/);
    assert.equal(e.cause, undefined);
  }
};
{
  const d = directory();
  const s = await startService({ directory: d, fixture: true, initialCredential: fake, adapter: { refresh: async () => renewed() } });
  const c = new SharedLoginClient(d);
  try {
    await assert.rejects(startService({ directory: d, adapter: { refresh() { assert.fail(); } } }), /SHARED_LOGIN_OWNER/);
    const wrong = new SharedLoginClient(d); wrong.key = randomBytes(32);
    await sanitized(wrong.borrow(), /UNAUTHORIZED/);
    const r = await c.borrow(); assert.equal(r.generation, 2);
    c.generation = 99; await sanitized(c.borrow(), /CONFLICT/); c.generation = 2;
    await sanitized(c.login(), /ADMIN/);
  } finally { await s.close(); }
  await sanitized(c.borrow(), /UNAVAILABLE/);
}
for (const providerResponse of [() => { throw Error('CANARY-provider-body callback?secret=CANARY'); }, () => ({ ...renewed(), refresh: undefined }), () => ({ ...renewed(), accountId: 'different' }), () => ({ ...renewed(), expires: 1 })]) {
  const d = directory(); let calls = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake, adapter: { refresh: async () => { calls++; return providerResponse(); } } });
  try {
    const c = new SharedLoginClient(d);
    await sanitized(c.borrow(), /RELOGIN/); await sanitized(c.borrow(), /RELOGIN/);
    assert.equal(calls, 1); assert.equal((await c.status()).phase, 'uncertain');
  } finally { await s.close(); }
  const restarted = await startService({ directory: d, adapter: { refresh() { assert.fail('old refresh must not be reused'); } } });
  try { await sanitized(new SharedLoginClient(d).borrow(), /RELOGIN/); } finally { await restarted.close(); }
}
{
  const d = directory(); let calls = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake, adapter: { refresh: async () => { calls++; return renewed(); } },
    persist(dir, state) { if (state.phase === 'ready' && state.generation === 2) throw Error('CANARY-persistence'); persistState(dir, state); } });
  try { await sanitized(new SharedLoginClient(d).borrow(), /PERSISTENCE/); assert.equal(calls, 1); assert.equal(readState(d).phase, 'intent'); }
  finally { await s.close(); }
  const restarted = await startService({ directory: d, adapter: { refresh() { assert.fail(); } } });
  try { await sanitized(new SharedLoginClient(d).borrow(), /RELOGIN/); } finally { await restarted.close(); }
}
{
  const d = directory(); let calls = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake, adapter: { refresh: async () => { calls++; return renewed(); } },
    persist(dir, state) { if (state.phase === 'intent') throw Error('CANARY-intent-write'); persistState(dir, state); } });
  try { await sanitized(new SharedLoginClient(d).borrow(), /PERSISTENCE/); assert.equal(calls, 0); }
  finally { await s.close(); }
}
{
  const d = directory(), entered = deferred(), release = deferred(); let logins = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake,
    adapter: { refresh: async () => { entered.resolve(); await release.promise; return renewed(); }, login: async () => { logins++; return renewed(); } }, privateInteraction: () => ({ private: true }) });
  const c = new SharedLoginClient(d);
  let borrow, logout, login;
  try {
    borrow = c.borrow(); await entered.promise;
    logout = s.logout(); login = s.login({ private: true });
    release.resolve();
    assert.equal((await borrow).generation, 2);
    assert.equal((await logout).phase, 'logged-out');
    assert.equal((await login).phase, 'ready'); assert.equal(logins, 1);
    assert.equal((await c.borrow()).generation, 5);
  } finally { release.resolve(); await Promise.allSettled([borrow, logout, login].filter(Boolean)); await s.close(); }
}
{
  const d = directory(), entered = deferred(), release = deferred(); let calls = 0;
  const s = await startService({ directory: d, fixture: true, initialCredential: fake,
    adapter: { refresh: async () => { calls++; entered.resolve(); await release.promise; return renewed(); } } });
  const c = new SharedLoginClient(d); const socket = net.createConnection(endpoint(c.directory));
  const closed = new Promise(resolve => socket.once('close', resolve)); socket.on('error', () => {});
  let sent = false;
  frames(socket, frame => {
    if (sent) return;
    sent = true; send(socket, seal(c.key, { op: 'borrow', providerId: 'openai-codex', minimum: 0, generation: 0 }, 'request:' + frame.challenge));
    socket.end(); // Cooperative client write-disconnect during the shared transaction.
  }, () => socket.end());
  socket.on('end', () => socket.end());
  try { await entered.promise; release.resolve(); assert.equal((await c.borrow()).generation, 2); await closed; assert.equal(calls, 1); }
  finally { release.resolve(); socket.end(); await closed; await s.close(); }
}
console.log('PASS security: authentication, duplicate owner, expiry, canary sanitization, persistence before rotation/issuance, uncertain restart, login/logout serialization, disconnect');
