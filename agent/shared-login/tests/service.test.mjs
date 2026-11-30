import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { readState } from '../private-state.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
assert.ok(root && path.isAbsolute(root));
const credential = { type: 'oauth', access: 'fixture-access-CANARY', refresh: 'fixture-refresh-CANARY', accountId: 'fixture-account', expires: 1 };
const service = await startService({ directory: root, fixture: true, adapter: {
  refresh: async () => ({ ...credential, access: 'fixture-renewed', refresh: 'fixture-rotated', expires: Date.now() + 3_600_000 }),
}, initialCredential: credential });
try {
  const clients = Array.from({ length: 6 }, () => new SharedLoginClient(root));
  const results = await Promise.all(clients.map(c => c.borrow()));
  assert.ok(results.every(r => r.generation === 2 && r.access === 'fixture-renewed' && !('refresh' in r)));
  assert.equal(readState(root).generation, 2);
} finally { await service.close(); }
console.log('PASS shared service fixture concurrent renewal');
