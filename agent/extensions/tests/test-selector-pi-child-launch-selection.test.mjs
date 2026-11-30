import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareGraphs } from '../../shared-login/tests/graphs.mjs';
import { prepareSelection } from '../../shared-login/migration.mjs';

// Run through observed-run.mjs: every directory/dependency is physically owned.
export async function checkExplicitNode(adapter) {
 const root = process.env.SHARED_LOGIN_TEST_ROOT;
 assert.ok(root);
 const require = createRequire(import.meta.url);
 const jiti = require('jiti')(import.meta.url, { fsCache: false, moduleCache: false });
 const api = await jiti.import(adapter);
 const local = path.join(root, 'local'), service = path.join(root, 'service');
 fs.mkdirSync(path.join(local, 'PiSharedLogin'), { recursive: true }); fs.mkdirSync(service);
 const graphs = prepareGraphs(path.join(root, 'sdk'));
 const unsupported = path.join(root, 'not-node.exe'); fs.writeFileSync(unsupported, 'inert');
 const missing = path.join(root, 'missing', 'node.exe');
 const legacy = { PATH: path.dirname(process.execPath), PI_NODE_PATH: missing };
 // No selector: invalid explicit values retain the old runtime ladder.
 assert.equal(api.resolvePiChildCommand(graphs.cli, 'PI_CLI_PATH', { env: legacy }).command, process.execPath);
 process.env.LOCALAPPDATA = local;
 prepareSelection(path.join(local, 'PiSharedLogin/selection.json'), service,
  { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true });
 const env = { LOCALAPPDATA: local, PATH: path.dirname(process.execPath) };
 const failures = [];
 for (const entry of [api.resolvePiChildCommand, api.resolveJavaScriptCliCommand]) {
  const resolve = (env, hostExecPath = process.execPath) => entry === api.resolvePiChildCommand
   ? entry(graphs.cli, 'PI_CLI_PATH', { env, hostExecPath }) : entry(graphs.cli, { env, hostExecPath });
  for (const explicit of [missing, unsupported]) for (const host of [process.execPath, path.join(root, 'electron.exe')]) {
   try { assert.throws(() => resolve({ ...env, PI_NODE_PATH: explicit }, host), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/, 'explicit invalid Node cannot use host/PATH alternative'); }
   catch (error) { failures.push(error.message); }
  }
  assert.equal(resolve(env).command, process.execPath);
  assert.equal(resolve(env, path.join(root, 'electron.exe')).command, process.execPath, 'absent selector retains PATH ladder');
  assert.equal(resolve({ ...env, PI_NODE_PATH: process.execPath }).command, process.execPath);
 }
 assert.deepEqual(failures, []);
 console.log('PASS explicit Node missing/unsupported refusal with usable host AND PATH, valid explicit and absent/legacy ladders: ' + path.basename(adapter));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await checkExplicitNode(fileURLToPath(new URL('../lib/pi-child-launch.ts', import.meta.url)));
