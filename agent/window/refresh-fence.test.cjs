'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { test } = require('node:test');
const { tryInstallationFence, getLegacyIdentity } = require('./refresh-fence.cjs');
const delay = require('node:timers/promises').setTimeout;
function fixture(t) {
 const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-fence-')));
 t.after(() => fs.rmSync(root, { recursive: true, force: true }));
 return root;
}
function child(t, source, target) {
 const proc = spawn(process.execPath, ['-e', source, target, require.resolve('./refresh-fence.cjs')], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
 const exit = once(proc, 'close');
 t.after(async () => { proc.kill(); await exit; });
 return { proc, exit, ready: once(proc.stdout, 'data').then(([data]) => assert.equal(data.toString().trim(), 'ready')) };
}
test('a competing process is excluded; parent exit releases kernel lock', { timeout: 20000 }, async t => {
 const root = fixture(t);
 const owner = child(t, `require(process.argv[2]).tryInstallationFence(process.argv[1]).then(off => {
  if (!off) process.exit(2); console.log('ready'); process.stdin.resume();
 });`, root);
 await owner.ready;
 assert.equal(await tryInstallationFence(root), undefined);
 owner.proc.kill(); await owner.exit; // deliberately does not call release
 let acquired;
 for (let n = 0; !acquired && n < 5; n++) { acquired = await tryInstallationFence(root); if (!acquired) await delay(50); }
 assert.ok(acquired); await acquired();
});

test('only the independently identified empty offline orphan is quarantined', { skip: process.platform !== 'win32', timeout: 20000 }, async t => {
 const root = fixture(t), old = path.join(root, '.shared-login-code.lock');
 const owner = child(t, `require('fs').openSync(process.argv[1], 'wx'); console.log('ready'); process.stdin.resume();`, old);
 await owner.ready;
 const identity = getLegacyIdentity(root);
 assert.equal(await tryInstallationFence(root), undefined);
 await assert.rejects(tryInstallationFence(root, { offlineLegacyIdentity: identity }), /fence helper/);
 assert.equal(getLegacyIdentity(root), identity);
 owner.proc.kill(); await owner.exit;
 assert.equal(await tryInstallationFence(root, { offlineLegacyIdentity: 'not-the-same-file' }), undefined);
 const release = await tryInstallationFence(root, { offlineLegacyIdentity: identity });
 assert.ok(release); await release();
 const quarantine = fs.readdirSync(root).find(name => name.startsWith('.shared-login-code.lock.orphan-'));
 assert.ok(quarantine); assert.equal(fs.statSync(path.join(root, quarantine)).size, 0);
});

test('unknown legacy bytes remain untouched', async t => {
 const root = fixture(t), old = path.join(root, '.shared-login-code.lock');
 fs.writeFileSync(old, 'unknown');
 assert.equal(await tryInstallationFence(root, { offlineLegacyIdentity: getLegacyIdentity(root) }), undefined);
 assert.deepEqual(fs.readdirSync(root), [path.basename(old)]);
 assert.equal(fs.readFileSync(old, 'utf8'), 'unknown');
});
