'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Synchronous and dependency-free so fresh CJS/CLI launchers can select before
// SDK imports. Every caller (including ESM clients) uses this one reader.
function failure(code) {
  const messages = {
    CONFLICT: 'SHARED_LOGIN_CONFLICT: Conflicting service or credential selection refused.',
    PRIVATE: 'SHARED_LOGIN_PRIVATE: A physical per-user protected directory is required.',
    MALFORMED: 'SHARED_LOGIN_MALFORMED: Invalid bounded protocol or provider response.',
  };
  const error = new Error(messages[code]); error.code = code; return error;
}
function physical(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw failure('PRIVATE');
  const p = path.resolve(value);
  for (let a = p;; a = path.dirname(a)) {
    if (fs.lstatSync(a).isSymbolicLink()) throw failure('PRIVATE');
    if (a === path.dirname(a)) break;
  }
  if (path.relative(fs.realpathSync.native(p), p)) throw failure('PRIVATE');
  return p;
}
let aclBatch;
function inspectWindowsAcl(paths) {
  const script = `$ErrorActionPreference='Stop';$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$ok=$true;foreach($p in (ConvertFrom-Json $env:PI_SHARED_ACL_PATHS)){$acl=Get-Acl -LiteralPath $p;if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid){$ok=$false};foreach($r in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($sid,'S-1-5-18','S-1-5-32-544')){$ok=$false}}};if($ok){[Console]::Write('PRIVATE')}else{[Console]::Write('REFUSED')}`;
  const ps = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, PI_SHARED_ACL_PATHS: JSON.stringify(paths) },
  });
  if (r.error || r.status !== 0 || r.stdout !== 'PRIVATE') throw failure('PRIVATE');
}
function verifyPrivate(directory, regularFile = false) {
  try {
    directory = physical(directory);
    const st = fs.statSync(directory);
    if (regularFile ? !st.isFile() : !st.isDirectory()) throw 0;
    if (process.platform === 'win32') {
      // One read-only OS query per synchronous selection, not a cache across
      // admissions. Every selected path is inspected before returning identity.
      if (aclBatch) aclBatch.add(directory); else inspectWindowsAcl([directory]);
    } else if (st.uid !== process.getuid() || (st.mode & 0o077)) throw 0;
    return directory;
  } catch { throw failure('PRIVATE'); }
}
function privateFile(file) {
  physical(file);
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.size > 65536) throw failure('PRIVATE');
  if (process.platform === 'win32') verifyPrivate(file, true);
  else if (st.uid !== process.getuid() || (st.mode & 0o077)) throw failure('PRIVATE');
  return file;
}
function serviceIdentity(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value) throw failure('CONFLICT');
  return verifyPrivate(value);
}
function publicationPath(env = process.env) {
  if (env.LOCALAPPDATA === undefined) return undefined;
  const local = env.LOCALAPPDATA;
  if (typeof local !== 'string' || !path.isAbsolute(local)) throw failure('PRIVATE');
  physical(local);
  return path.join(local, 'PiSharedLogin', 'selection.json');
}
function sameFile(before, after) {
  return after.isFile() && after.nlink === 1 && after.dev === before.dev && after.ino === before.ino && after.size === before.size;
}
// Returns an owned descriptor only after the same bounded/schema/ACL checks as
// selection. The publisher uses this for undo, never an unchecked JSON read.
function openPublication(file, { writable = false, allowPaused = false } = {}) {
  let fd;
  try {
    verifyPrivate(path.dirname(file)); privateFile(file);
    const before = fs.lstatSync(file);
    if (before.size > 4096) throw failure('MALFORMED');
    fd = fs.openSync(file, (writable ? fs.constants.O_RDWR : fs.constants.O_RDONLY) | (fs.constants.O_NOFOLLOW ?? 0));
    if (!sameFile(before, fs.fstatSync(fd))) throw failure('PRIVATE');
    const bytes = Buffer.alloc(4097);
    let length = 0, count;
    while ((count = fs.readSync(fd, bytes, length, bytes.length - length, null)) > 0) {
      length += count;
      if (length > 4096) throw failure('MALFORMED');
    }
    if (length !== before.size || !sameFile(before, fs.fstatSync(fd)) || !sameFile(before, fs.lstatSync(file))) throw failure('PRIVATE');
    privateFile(file);
    const record = JSON.parse(bytes.subarray(0, length).toString('utf8'));
    const allowed = ['version', 'sharedLoginDir', 'credentialRenewalOwner', 'legacyRoute', 'oldConsumers', 'state', 'sharedLoginDisabled'];
    const paused = record?.state === 'paused' && record?.sharedLoginDisabled === true;
    if (!record || Array.isArray(record) || Object.keys(record).some(k => !allowed.includes(k))
      || record.version !== 1 || record.credentialRenewalOwner !== 'shared-login-service' || record.legacyRoute !== 'retired'
      || record.oldConsumers !== 'UNMIGRATED_UNTIL_NATURALLY_REPLACED'
      || (!(allowPaused && paused) && ((record.state !== undefined && record.state !== 'active')
        || (record.sharedLoginDisabled !== undefined && record.sharedLoginDisabled !== false)))) throw failure('CONFLICT');
    const directory = serviceIdentity(record.sharedLoginDir);
    return { fd, record, directory, identity: before };
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    throw failure('CONFLICT');
  }
}
let sharedSelected = false;
function publishedSelection(env) {
  const file = publicationPath(env);
  if (!file) return undefined;
  const parent = path.dirname(file);
  // Only actual absence is legacy; dangling links and inaccessible paths refuse.
  try { fs.lstatSync(parent); } catch (e) { if (e.code === 'ENOENT') return undefined; throw failure('PRIVATE'); }
  physical(parent);
  try { fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return undefined; sharedSelected = true; throw failure('PRIVATE'); }
  sharedSelected = true;
  const opened = openPublication(file);
  try { return opened.directory; } finally { fs.closeSync(opened.fd); }
}
function selection(env = process.env, configured = {}) {
  if (aclBatch) return select(env, configured);
  const batch = new Set(); aclBatch = batch;
  try {
    const directory = select(env, configured);
    if (process.platform === 'win32' && batch.size) inspectWindowsAcl([...batch]);
    return directory;
  } finally { aclBatch = undefined; }
}
function select(env, configured) {
  if (env.PI_SHARED_LOGIN_DIR !== undefined || configured.sharedLoginDir !== undefined
    || configured.credentialRenewalOwner === 'shared-login-service') sharedSelected = true;
  let published;
  try { published = publishedSelection(env); } catch { throw failure('CONFLICT'); }
  const values = [published, env.PI_SHARED_LOGIN_DIR, configured.sharedLoginDir].filter(v => v !== undefined);
  const active = values.length > 0 || configured.credentialRenewalOwner === 'shared-login-service';
  if (env.PI_SHARED_LOGIN_DISABLED !== undefined || (configured.sharedLoginDisabled !== undefined && configured.sharedLoginDisabled !== false)) throw failure('CONFLICT');
  if (!active) {
    if (sharedSelected) throw failure('CONFLICT');
    return undefined;
  }
  sharedSelected = true;
  if (!values.length || (configured.credentialRenewalOwner !== undefined && configured.credentialRenewalOwner !== 'shared-login-service')) throw failure('CONFLICT');
  const identities = values.map(serviceIdentity);
  if (identities.some(v => v !== identities[0])) throw failure('CONFLICT');
  return identities[0];
}
module.exports = { selection, publicationPath, openPublication, sameFile, serviceIdentity, physical, verifyPrivate, privateFile };
