import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const directory = fileURLToPath(new URL('../', import.meta.url));
const files = [];
function visit(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
  const file = path.join(dir, e.name); if (e.isDirectory()) visit(file); else if (e.name.endsWith('.mjs')) files.push(file);
} }
visit(directory);
files.push(fileURLToPath(new URL('../../skills/headless-orchestration/scripts/launch.mjs', import.meta.url)));
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', file], { windowsHide: true, env: { ...process.env }, cwd: process.env.SHARED_LOGIN_TEST_ROOT, stdio: ['ignore','pipe','pipe'], encoding: 'utf8' });
  assert.equal(r.status, 0, path.basename(file) + ': ' + r.stderr); assert.equal(r.signal, null);
  if (file.startsWith(directory)) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\b(?:setTimeout|setInterval)\s*\(|\b(?:process\.exit|process\.kill)\s*\(|AbortSignal\.timeout\s*\(/);
}
console.log('PASS syntax + no new timers/process termination: ' + files.length + ' files; all check children naturally closed');
