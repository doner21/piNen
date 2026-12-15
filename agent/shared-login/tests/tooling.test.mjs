import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { prepareInstallation, applyInstallation } from '../patches/install.mjs';
import { targets, diagnosticTargets, unchangedTargets, hash } from '../patches/transform.mjs';
import { installed, frozen } from './graphs.mjs';
import { transferOwnership, prepareSelection, undoSelection } from '../migration.mjs';
import { protectBytes, readState } from '../private-state.mjs';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { validateSharedSelection, validateIsolatedLogin, childEnvironment, provisionIsolatedLogin } from '../../skills/headless-orchestration/scripts/launch.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const sdk = path.join(root, 'finite-sdk'); fs.mkdirSync(sdk);
for (const rel of [...Object.keys(targets), ...Object.keys(diagnosticTargets), ...Object.keys(unchangedTargets), 'package.json', 'node_modules/@earendil-works/pi-ai/package.json']) {
  fs.mkdirSync(path.dirname(path.join(sdk, rel)), { recursive: true }); fs.writeFileSync(path.join(sdk, rel), fs.readFileSync(path.join(rel === 'node_modules/@earendil-works/pi-ai/package.json' ? frozen : installed, rel)), { flag: 'wx' });
}
const stage = path.join(root, 'stage'); prepareInstallation(sdk, stage);
assert.equal((await applyInstallation(sdk, stage)).credentialBackups, 0);
for (const rel of Object.keys(targets)) {
  const child = spawnSync(process.execPath, ['--check', path.join(sdk, rel)], { windowsHide: true, cwd: root, env: { ...process.env }, stdio: ['ignore','pipe','pipe'], encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr); assert.equal(child.signal, null);
}
for (const [rel, expected] of Object.entries(diagnosticTargets)) assert.equal(hash(fs.readFileSync(path.join(sdk, rel))), expected);
assert.equal((await applyInstallation(sdk, stage, { undo: true })).credentialBackups, 0);
for (const [rel, expected] of Object.entries(targets)) assert.equal(hash(fs.readFileSync(path.join(sdk, rel))), expected);
await applyInstallation(sdk, stage);
const first = Object.keys(targets)[0];
fs.writeFileSync(path.join(sdk, first), fs.readFileSync(path.join(installed, first))); // partial code-only recovery fixture
await applyInstallation(sdk, stage, { undo: true });
for (const [rel, expected] of Object.entries(targets)) assert.equal(hash(fs.readFileSync(path.join(sdk, rel))), expected);
fs.appendFileSync(path.join(sdk, first), '\n');
assert.throws(() => prepareInstallation(sdk, path.join(root, 'bad-stage')), /UNSUPPORTED/);
console.log('PASS finite version/byte-bound code install+undo fixture; diagnostic hashes preserved; no credential backups');
if (process.env.SHARED_LOGIN_CODE_ONLY !== '1') {
const d = path.join(root, 'migration'); fs.mkdirSync(d, { mode: 0o700 });
const proof = { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true };
const input = path.join(root, 'fixture-input');
const fake = { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', accountId: 'fixture-account', expires: Date.now() + 3600000 };
fs.writeFileSync(input, protectBytes(Buffer.from(JSON.stringify({ 'openai-codex': fake }))), { flag: 'wx', mode: 0o600 });
assert.throws(() => transferOwnership({ source: input, directory: d, proof: {} }), /CONFLICT/);
assert.equal(transferOwnership({ source: input, directory: d, proof, format: 'protected-json' }).ownershipTransferred, true);
assert.equal(fs.existsSync(input), false); assert.equal(fs.existsSync(path.join(d, 'transfer.pending')), false);
assert.equal(readState(d).generation, 1);
const service = await startService({ directory: d, adapter: { refresh() { assert.fail(); } } });
try { assert.equal((await new SharedLoginClient(d).borrow()).generation, 1); } finally { await service.close(); }
process.env.LOCALAPPDATA = root;
fs.mkdirSync(path.join(root, 'PiSharedLogin'), { mode: 0o700 });
const file = path.join(root, 'PiSharedLogin', 'selection.json'); const selected = prepareSelection(file, d, proof);
const deps = { environment: {} };
assert.equal(validateSharedSelection(selected, deps), d);
assert.equal(validateIsolatedLogin(selected, deps).credentialContentsRead, false);
for (const cfg of [{ ...selected, agentDir: 'forbidden' }, { ...selected, credentialRenewalOwner: 'independent-runtime-login' }])
  assert.throws(() => validateIsolatedLogin(cfg, deps), /CONFLICT/);
const env = childEnvironment({ ...selected, runDir: root, cwd: root, piCli: 'fixture-cli' }, deps);
assert.equal(env.PI_SHARED_LOGIN_DIR, d); assert.equal(env.PI_CLI_PATH, 'fixture-cli');
assert.equal(Object.values(env).some(v => typeof v === 'string' && /fixture-refresh/.test(v)), false);
await assert.rejects(provisionIsolatedLogin(file, path.join(root, 'never-open-this')), /SHARED_LOGIN_PROVISION_REFUSED/);
undoSelection(file);
assert.throws(() => validateSharedSelection(JSON.parse(fs.readFileSync(file, 'utf8')), deps), /SHARED_LOGIN_CONFLICT/);
assert.equal(fs.existsSync(input), false);
console.log('PASS fake encrypted exclusive-move migration, borrowed access, selection propagation, conflicting provisioning refusal, safe paused undo');
}
