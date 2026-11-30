import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selection, sharedCredentials } from '../client.mjs';
import { prepareSelection, undoSelection } from '../migration.mjs';
import { startService } from '../service.mjs';

// Run only through private-run.mjs: no owner paths or inherited login inputs.
const root = process.env.SHARED_LOGIN_TEST_ROOT;
assert.ok(root && path.isAbsolute(root));
const local = path.join(root, 'local'); fs.mkdirSync(local);
process.env.LOCALAPPDATA = local;
delete process.env.PI_SHARED_LOGIN_DIR;
delete process.env.PI_SHARED_LOGIN_DISABLED;
assert.equal(selection(), undefined, 'old parent starts explicitly legacy');
const publication = path.join(local, 'PiSharedLogin'); fs.mkdirSync(publication);
const file = path.join(publication, 'selection.json');
const directory = path.join(root, 'service'); fs.mkdirSync(directory);
const other = path.join(root, 'other'); fs.mkdirSync(other);
const proof = { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true };
prepareSelection(file, directory, proof);
assert.equal(selection(), directory, 'old parent must discover the durable default without shared env');
assert.equal(process.env.PI_SHARED_LOGIN_DIR, undefined, 'reader does not mutate parent env');
const initial = fs.readFileSync(file, 'utf8');
const put = value => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
const record = JSON.parse(initial);
const refuse = () => assert.throws(() => selection(), /SHARED_LOGIN_/);
for (const value of ['{', ' '.repeat(65537), [], null, { ...record, version: 2 },
  { ...record, credentialRenewalOwner: 'client' }, { ...record, legacyRoute: 'active' },
  { ...record, oldConsumers: 'migrated' }, { ...record, extra: 'not-supported' },
  { ...record, sharedLoginDisabled: true }, { ...record, state: 'paused' },
  { ...record, sharedLoginDir: './service' }, { ...record, sharedLoginDir: directory + path.sep + '.' }]) {
  put(value === null ? 'null' : value); refuse();
}
put({ ...record, sharedLoginDir: other }); assert.equal(selection(), other, 'selection is re-read, not import-cached');
put(initial);
process.env.PI_SHARED_LOGIN_DIR = other; refuse();
process.env.PI_SHARED_LOGIN_DIR = directory; assert.equal(selection(), directory);
process.env.PI_SHARED_LOGIN_DISABLED = '1'; refuse();
delete process.env.PI_SHARED_LOGIN_DISABLED; delete process.env.PI_SHARED_LOGIN_DIR;
assert.throws(() => selection(process.env, { sharedLoginDir: other }), /SHARED_LOGIN_/);
assert.throws(() => selection(process.env, { credentialRenewalOwner: 'independent-runtime-login' }), /SHARED_LOGIN_/);
assert.equal(selection(process.env, { sharedLoginDir: directory, credentialRenewalOwner: 'shared-login-service' }), directory);
const link = path.join(publication, 'second-link'); fs.linkSync(file, link); refuse(); fs.unlinkSync(link);
undoSelection(file); refuse(); put(initial);
fs.unlinkSync(file); refuse(); // A previously selected process never reopens local OAuth.
put(initial);
let refreshes = 0;
const service = await startService({ directory, fixture: true, initialCredential: {
  type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now() + 3600000, accountId: 'fixture-account',
}, adapter: { refresh: async () => { refreshes++; throw Error('FORBIDDEN_FIXTURE_REFRESH'); } } });
try {
  const store = sharedCredentials();
  assert.equal(store.sharedLogin.directory, directory);
  assert.equal('refresh' in await store.read('openai-codex'), false);
  undoSelection(file);
  await assert.rejects(store.read('openai-codex'), /SHARED_LOGIN_/);
  put(initial);
  await service.close();
  await assert.rejects(store.read('openai-codex'), /SHARED_LOGIN_UNAVAILABLE/);
  assert.equal(refreshes, 0);
} finally { await service.close(); }
console.log('PASS durable selector: old parent, repeated changes, schema/ownership/links/conflicts/pause/removal, access-only fixture broker, unavailable no fallback; zero fixture refresh');
