'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { physical } = require('../shared-login/selector.cjs');
const { randomUUID } = require('node:crypto');
const marker = Buffer.from('piNen: this installation uses the OS refresh fence v1\n');
const legacyName = '.shared-login-code.lock';
const fenceName = '.pinen-refresh-fence-v1';
const stat = file => {
 try {
  const s = fs.lstatSync(file, { bigint: true });
  if (!s.isFile() || s.nlink !== 1n || physical(file) !== file) throw Error('Invalid refresh fence file');
  return s;
 } catch (err) { if (err.code !== 'ENOENT') throw err; }
};
const identity = s => s && `${s.dev}:${s.ino}:${s.birthtimeNs}:${s.size}`;
const getLegacyIdentity = root => identity(stat(path.join(physical(root), legacyName)));

// Only the helper holds the kernel lock. EOF (including a crashed Node parent)
// releases it; there is no PID file, lease expiry, or orphan to steal.
const win = String.raw`
$ErrorActionPreference = 'Stop'
try {
 $file = Join-Path (Get-Location).Path '.pinen-refresh-fence-v1'
 if (([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid' }
 $handle = [IO.File]::Open($file, 'Open', 'ReadWrite', 'None')
} catch [IO.IOException] {
 if (($_.Exception.HResult -band 0xffff) -in @(32,33)) { [Console]::WriteLine('busy'); exit 0 }
 exit 1
} catch { exit 1 }
try {
 if ($env:PINEN_FENCE_ORPHAN) {
  $legacy = Join-Path (Get-Location).Path '.shared-login-code.lock'
  if (([IO.File]::GetAttributes($legacy) -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid' }
  # Delete sharing admits our rename, but no legacy holder (opened for write).
  $old = [IO.File]::Open($legacy, 'Open', 'ReadWrite', 'Delete')
 }
 try {
  [Console]::WriteLine('locked')
  [Console]::Out.Flush()
  $null = [Console]::In.ReadLine()
 } finally { if ($old) { $old.Dispose() } }
} finally { $handle.Dispose() }
`;
function hold(directory, migrate) {
 const windows = process.platform === 'win32';
 if (migrate && !windows) throw Error('Legacy holder verification unavailable');
 const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
 const env = { ...process.env };
 delete env.PINEN_FENCE_ORPHAN;
 if (migrate) env.PINEN_FENCE_ORPHAN = '1';
 const child = windows
  ? spawn(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(win, 'utf16le').toString('base64')], { cwd: directory, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  : spawn('flock', ['-n', '-E', '73', './' + fenceName, 'sh', '-c', 'printf "locked\\n"; IFS= read -r ignored'], { cwd: directory, env, stdio: ['pipe', 'pipe', 'ignore'] });
 child.stdin.on('error', () => {});
 const ended = new Promise(resolve => child.once('close', resolve));
 const unlock = () => { child.stdin.end(); return ended; };
 return new Promise((resolve, reject) => {
  let output = '', finished = false;
  const finish = (error, release) => {
   if (finished) return;
   finished = true; clearTimeout(deadline);
   if (!release) void unlock();
   if (error) reject(error); else resolve(release);
  };
  const deadline = setTimeout(() => finish(Error('Refresh fence acquisition timed out')), 10_000);
  child.on('error', () => finish(Error('Refresh fence helper unavailable')));
  child.stdout.setEncoding('utf8').on('data', part => {
   output += part;
   if (output.includes('\n')) {
    if (output.trim() === 'locked') finish(undefined, unlock);
    else if (output.trim() === 'busy') finish();
    else finish(Error('Refresh fence helper failed'));
   }
  });
  void ended.then(code => code === 73 ? finish() : finish(Error('Refresh fence helper exited before admission')));
 });
}
async function tryInstallationFence(root, { offlineLegacyIdentity } = {}) {
 const directory = physical(root), old = path.join(directory, legacyName), fence = path.join(directory, fenceName);
 if (!fs.lstatSync(directory).isDirectory()) throw Error('Invalid Pi installation');
 const prior = stat(old);
 if (!prior && offlineLegacyIdentity !== undefined) throw Error('Legacy fence identity changed');
 const legacy = prior && !(prior.size === BigInt(marker.length) && fs.readFileSync(old).equals(marker));
 if (legacy && (prior.size !== 0n || identity(prior) !== offlineLegacyIdentity)) return;
 // wx prevents a legacy publisher from entering while the new marker is installed.
 if (!prior) {
  try { fs.writeFileSync(old, marker, { flag: 'wx', mode: 0o600 }); }
  catch (err) { if (err.code === 'EEXIST') return; throw err; }
 }
 if (!stat(fence)) {
  try { fs.closeSync(fs.openSync(fence, 'wx', 0o600)); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
 }
 if (!stat(fence)) throw Error('Refresh fence missing');
 const release = await hold(directory, legacy);
 if (!release) return;
 try {
  if (legacy) {
   if (identity(stat(old)) !== offlineLegacyIdentity) throw Error('Legacy fence identity changed');
   fs.renameSync(old, `${old}.orphan-${randomUUID()}`);
   fs.writeFileSync(old, marker, { flag: 'wx', mode: 0o600 });
  } else if (!stat(old) || !fs.readFileSync(old).equals(marker)) throw Error('Legacy fence marker changed');
  return release;
 } catch (err) { await release(); throw err; }
}
function tryRefreshFence(cli) {
 const parent = path.dirname(physical(cli));
 const dist = path.basename(parent) === 'bundle' ? path.dirname(parent) : parent;
 if (path.basename(dist) !== 'dist' || path.basename(cli) !== 'cli.js') throw Error('Invalid Pi installation');
 return tryInstallationFence(path.dirname(dist));
}
module.exports = { tryRefreshFence, tryInstallationFence, getLegacyIdentity };
