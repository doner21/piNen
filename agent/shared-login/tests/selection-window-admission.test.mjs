import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareSelection } from '../migration.mjs';
// Reuse the same causal IO witnesses for current source and finite installer
// output; callers supply real modules, never substituted admission functions.
export async function checkWindowAdmission(windows, bootstrap, root) {
assert.ok(root); fs.mkdirSync(root, { recursive: true });
const saved = Object.fromEntries(['LOCALAPPDATA', 'PI_SHARED_LOGIN_DIR'].map(key => [key, process.env[key]]));
try {
const local = path.join(root, 'local'), service = path.join(root, 'service');
fs.mkdirSync(path.join(local, 'PiSharedLogin'), { recursive: true }); fs.mkdirSync(service);
process.env.LOCALAPPDATA = local; delete process.env.PI_SHARED_LOGIN_DIR;
prepareSelection(path.join(local, 'PiSharedLogin/selection.json'), service, { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true });
const cli = path.join(root, 'unsupported.js'); fs.writeFileSync(cli, '// inert unsupported runtime');
const cfg = { home: root, projectsRoot: path.join(root, 'projects'), runtimeRoot: path.join(root, 'runtime'), agentDir: path.join(root, 'agent'), piCli: cli };
const request = { ...cfg, folder: root, launchDir: root, label: 'fixture', readyFile: path.join(root, 'ready.json'), nonce: 'fixture' };
const requestFile = path.join(root, 'request.json'); fs.writeFileSync(requestFile, JSON.stringify(request));
const witnesses = [], originals = [];
for (const object of [fs, fsp]) for (const name of ['lstatSync', 'readFileSync', 'openSync', 'readFile', 'access', 'mkdir']) {
 const fn = object[name]; if (!fn) continue; originals.push([object, name, fn]);
 object[name] = function(file, ...args) {
  if (path.basename(String(file)) === 'capability' || /(?:auth|models|settings)\.json$/.test(String(file))) { witnesses.push(name + ':' + path.basename(String(file))); throw Error('SYNTHETIC_CAPABILITY_OR_CREDENTIAL_IO'); }
  return fn.call(this, file, ...args);
 };
} syncBuiltinESMExports();
const failures = []; let launches = 0;
try {
 for (const [name, action] of [
  ['openWindow', () => windows.openWindow({ mode: 'new', target: 'must-not-create' }, cfg, { launch() { launches++; } })],
  ['createRuntime', () => bootstrap.createRuntime({ ...request })],
 ]) {
  witnesses.length = 0;
  try { await assert.rejects(action(), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/); assert.deepEqual(witnesses, [], name + ' refuses before capability or credentials'); }
  catch (error) { failures.push(name + ': ' + error.message + '; IO=' + witnesses.join(',')); }
 }
 witnesses.length = 0;
 const originalError = console.error; console.error = () => {};
 try { await bootstrap.main(requestFile, { present() { launches++; } }); } finally { console.error = originalError; }
 try { assert.match(JSON.parse(fs.readFileSync(request.readyFile, 'utf8')).error, /SHARED_LOGIN_RUNTIME_UNSUPPORTED/); assert.deepEqual(witnesses, []); }
 catch (error) { failures.push('main: ' + error.message + '; IO=' + witnesses.join(',')); }
 assert.equal(launches, 0); assert.equal(fs.existsSync(path.join(cfg.projectsRoot, 'must-not-create')), false);
 assert.deepEqual(failures, []);
 console.log('PASS actual openWindow/bootstrap.createRuntime/main unsupported runtime refusal BEFORE capability/SDK credentials/project/launch');
} finally { for (const [object, name, fn] of originals.reverse()) object[name] = fn; syncBuiltinESMExports(); }
} finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}
// Preserve the original side-effect import contract used by the installed
// ordering witness. Imports also test current source in an isolated subfixture.
const root = process.env.SHARED_LOGIN_TEST_ROOT; assert.ok(root);
const require = createRequire(import.meta.url);
await checkWindowAdmission(require('../../window/window.cjs'), require('../../window/bootstrap.cjs'),
 process.argv[1] === fileURLToPath(import.meta.url) ? root : path.join(root, 'current-window-admission'));
