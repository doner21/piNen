import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes, failure } from './protocol.mjs';

import { physical, verifyPrivate, privateFile } from './selector.cjs';
export { physical, verifyPrivate, privateFile } from './selector.cjs';
// DPAPI helpers inherit neither tokens in argv/env nor caller output handles.
// Their only input/output is a private pipe; all failures are constant messages.
export function protectBytes(bytes, decrypt = false) {
  if (process.platform !== 'win32') return bytes;
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());$r=[Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}($b,[Text.Encoding]::UTF8.GetBytes('pi-shared-login-v1'),[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Write([Convert]::ToBase64String($r))`;
  const r = spawnSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, encoding: 'utf8', input: bytes.toString('base64'), stdio: ['pipe', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot } });
  if (r.error || r.status !== 0 || !r.stdout) throw failure('PRIVATE');
  return Buffer.from(r.stdout, 'base64');
}
export function readKey(directory) {
  const key = protectBytes(fs.readFileSync(privateFile(path.join(directory, 'capability'))), true);
  if (key.length !== 32) throw failure('PRIVATE');
  return key;
}
export function initializeKey(directory) {
  const file = path.join(directory, 'capability');
  if (!fs.existsSync(file)) {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeFileSync(fd, protectBytes(randomBytes(32))); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  return readKey(directory);
}
export function validateCredential(c) {
  if (!c || Object.keys(c).some(k => !['type', 'access', 'refresh', 'expires', 'accountId'].includes(k))
    || c.type !== 'oauth' || !['access', 'refresh', 'accountId'].every(k => typeof c[k] === 'string' && c[k].length > 0 && c[k].length <= 16384)
    || !Number.isSafeInteger(c.expires) || c.expires < 0) throw failure('MALFORMED');
  return { type: 'oauth', access: c.access, refresh: c.refresh, expires: c.expires, accountId: c.accountId };
}
export function readState(directory) {
  const file = path.join(directory, 'state.json');
  if (!fs.existsSync(file)) return { version: 1, generation: 0, phase: 'logged-out' };
  try {
    const state = JSON.parse(protectBytes(fs.readFileSync(privateFile(file)), true).toString('utf8'));
    if (state.version !== 1 || !Number.isSafeInteger(state.generation) || state.generation < 0
      || !['ready', 'intent', 'uncertain', 'logged-out'].includes(state.phase)) throw 0;
    if (state.phase === 'ready') validateCredential(state.credential);
    return state;
  } catch { throw failure('RELOGIN'); }
}
export function persistState(directory, state) {
  const tmp = path.join(directory, 'state-' + randomBytes(16).toString('hex') + '.pending');
  const target = path.join(directory, 'state.json');
  if (fs.existsSync(target)) privateFile(target);
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, protectBytes(Buffer.from(JSON.stringify(state)))); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(tmp, target);
    if (process.platform !== 'win32') {
      const d = fs.openSync(directory, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
    }
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw failure('PERSISTENCE');
  }
}
