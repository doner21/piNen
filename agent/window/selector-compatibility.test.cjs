'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');
// Different baselines require different feature hunks, not identical raw diffs.
// The focused test executes both real openWindow/bootstrap/runtime factories,
// retaining their own resources/private-state/default/dispatcher behavior.
async function main() {
 const script = path.resolve(__dirname, '../shared-login/tests/observed-run.mjs');
 const child = spawn(process.execPath, [script, './fresh-windows.test.mjs', ...process.argv.slice(2)], {
  windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
  env: { SystemRoot: process.env.SystemRoot, PATH: path.dirname(process.execPath), NODE_DISABLE_COMPILE_CACHE: '1' },
 });
 const result = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal })); });
 if (result.code !== 0 || result.signal !== null) process.exitCode = 1;
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
