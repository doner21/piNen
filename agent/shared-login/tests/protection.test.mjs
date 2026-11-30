import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, seal, open, failure, safeError } from '../protocol.mjs';
import { verifyPrivate, protectBytes } from '../private-state.mjs';
import { startService } from '../service.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const key = randomBytes(32), value = { access: 'CANARY-access', refresh: 'CANARY-refresh' };
const encrypted = seal(key, value, 'request:fixture');
assert.doesNotMatch(JSON.stringify(encrypted), /CANARY/);
assert.deepEqual(open(key, encrypted, 'request:fixture'), value);
for (const [k, aad] of [[randomBytes(32), 'request:fixture'], [key, 'response:fixture']]) {
  assert.throws(() => open(k, encrypted, aad), /UNAUTHORIZED/);
}
assert.deepEqual(safeError(Error('CANARY callback?secret=CANARY')), { code: 'MALFORMED' });
assert.doesNotMatch(failure(safeError(Error('CANARY')).code).stack, /CANARY/);
const protectedValue = protectBytes(Buffer.from(JSON.stringify(value)));
if (process.platform === 'win32') assert.equal(protectedValue.includes(Buffer.from('CANARY')), false);
assert.deepEqual(JSON.parse(protectBytes(protectedValue, true)), value);
let privateRoot = true;
try { verifyPrivate(root); } catch (e) { assert.equal(e.code, 'PRIVATE'); privateRoot = false; }
if (!privateRoot) {
  let adapterCalls = 0;
  await assert.rejects(startService({ directory: root, adapter: { refresh() { adapterCalls++; } } }), /SHARED_LOGIN_PRIVATE/);
  assert.equal(adapterCalls, 0); assert.equal(fs.existsSync(path.join(root, 'owner.lock')), false);
  console.log('PASS production refusal of inherited broad ACLs before credential/key/lock access; no security settings changed');
} else console.log('PASS existing test directory has a protected per-user ACL');
console.log('PASS authenticated directional encryption, malformed-error sanitization, CurrentUser DPAPI roundtrip');
