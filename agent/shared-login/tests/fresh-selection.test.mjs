import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareSelection } from '../migration.mjs';
import { sharedGuard } from '../client.mjs';
import { validateSharedSelection, childEnvironment, provisionIsolatedLogin, validateHostSdk } from '../../skills/headless-orchestration/scripts/launch.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
assert.ok(root && path.isAbsolute(root));
const local = path.join(root, 'local'); fs.mkdirSync(local, { mode: 0o700 });
const parent = path.join(local, 'PiSharedLogin'); fs.mkdirSync(parent, { mode: 0o700 });
const service = path.join(root, 'service'); fs.mkdirSync(service, { mode: 0o700 });
process.env.LOCALAPPDATA = local; delete process.env.PI_SHARED_LOGIN_DIR; delete process.env.PI_SHARED_LOGIN_DISABLED;
prepareSelection(path.join(parent, 'selection.json'), service, { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true });
const cfg = { runDir: root, cwd: root, piCli: 'unsupported-fixture-cli', sdkEntry: 'must-not-import' };
const failures = [];
async function check(name, fn) { try { await fn(); console.log('PASS ' + name); } catch (e) { failures.push(name); console.error('FAIL ' + name + ': ' + e.message); } }
let touches = 0;
const original = new Map();
for (const name of ['existsSync','statSync','lstatSync','openSync','readFileSync','writeFileSync','copyFileSync','renameSync']) {
 const fn = fs[name]; original.set(name, fn);
 fs[name] = function(...args) {
  if (args.slice(0, /copy|rename/.test(name) ? 2 : 1).some(v => typeof v === 'string' && /(?:^|[\\/])(?:auth|oauth)\.json(?:$|\.)/.test(v))) { touches++; throw Error('FORBIDDEN_CREDENTIAL_TOUCH'); }
  return fn.apply(this, args);
 };
}
try {
 await check('old parent discovers durable default at direct validation', () => assert.equal(validateSharedSelection(cfg), service));
 await check('malformed and conflicting configured ownership refuses through the same reader', () => {
  for (const extra of [{ sharedLoginDisabled: 'false' }, { sharedLoginDisabled: null }, { credentialRenewalOwner: 'independent-runtime-login' }, { agentDir: 'must-not-read' }])
   assert.throws(() => validateSharedSelection({ ...cfg, ...extra }), /SHARED_LOGIN_/);
 });
 await check('ordinary SDK transformHeaders is admitted', () => assert.doesNotThrow(() => sharedGuard({ sharedLogin: {} }, { provider: 'openai-codex', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api' }, { transformHeaders: h => h })));
 const config = path.join(root, 'config.json'); fs.writeFileSync(config, JSON.stringify(cfg));
 await check('default publication refuses provisioning before source operations', () => assert.rejects(provisionIsolatedLogin(config, path.join(root, 'oauth.json')), /SHARED_LOGIN_PROVISION_REFUSED/));
 await check('direct SDK validation refuses unavailable broker before import', async () => {
  let imports = 0;
  await assert.rejects(validateHostSdk(cfg, { loadSdk: async () => { imports++; throw Error('SDK_IMPORT_REACHED'); } }), /SHARED_LOGIN_/);
  assert.equal(imports, 0);
 });
 await check('credential traps untouched', () => assert.equal(touches, 0));
} finally { for (const [name, fn] of original) fs[name] = fn; }
assert.deepEqual(failures, []);
