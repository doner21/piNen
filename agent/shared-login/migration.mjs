import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { verifyPrivate, privateFile, physical, protectBytes, readState, persistState, validateCredential } from './private-state.mjs';
import { failure } from './protocol.mjs';
import { selection, publicationPath, openPublication } from './selector.cjs';

function privatePlaintext(file) {
  const st = fs.statSync(file);
  if (process.platform !== 'win32') {
    if (st.uid !== process.getuid() || (st.mode & 0o077)) throw failure('PRIVATE');
    return;
  }
  const script = `$ErrorActionPreference='Stop';$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$a=Get-Acl -LiteralPath $env:PI_SHARED_ACL_PATH;$ok=$a.GetOwner([Security.Principal.SecurityIdentifier]).Value -eq $sid;foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($sid,'S-1-5-18','S-1-5-32-544')){$ok=$false}};[Console]::Write($ok)`;
  const r = spawnSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore','pipe','pipe'], env: { SystemRoot: process.env.SystemRoot, PI_SHARED_ACL_PATH: file } });
  if (r.status !== 0 || r.stdout !== 'True') throw failure('PRIVATE');
}
function drained(proof) {
  // This is a coordinator attestation, NOT machine evidence of natural closure.
  // Coordinator must independently establish these observations before calling.
  if (proof?.allLegacyConsumersNaturallyDrained !== true || proof?.hostClosed !== true || proof?.oldRouteRetired !== true) throw failure('CONFLICT');
}
/** Never invoked by the writer on saved owner data. Exclusive same-volume move
 * first; no read/copy of the original login while its route is still active. */
export function transferOwnership({ source, directory, proof, format = 'legacy-json' }) {
  drained(proof); directory = verifyPrivate(directory); source = physical(source);
  if (!['legacy-json','protected-json'].includes(format)) throw failure('CONFLICT');
  const stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536 || path.dirname(source) === directory) throw failure('PRIVATE');
  if (format === 'legacy-json') privatePlaintext(source);
  if (fs.statSync(directory).dev !== stat.dev) throw failure('CONFLICT'); // Never copy across volumes.
  const lockPath = path.join(directory, 'owner.lock'); let fd;
  try { fd = fs.openSync(lockPath, 'wx', 0o600); } catch { throw failure('OWNER'); }
  const moved = path.join(directory, 'transfer.pending');
  let transferred = false;
  try {
    if (readState(directory).generation !== 0 || fs.existsSync(moved)) throw failure('CONFLICT');
    fs.renameSync(source, moved); transferred = true;
    if (format === 'legacy-json') privatePlaintext(moved);
    const raw = fs.readFileSync(moved);
    const data = JSON.parse((format === 'protected-json' ? protectBytes(raw, true) : raw).toString('utf8'));
    if (Object.keys(data).length !== 1 || !data['openai-codex']) throw failure('CONFLICT');
    const credential = validateCredential(data['openai-codex']);
    persistState(directory, { version: 1, generation: 1, phase: 'ready', credential });
    fs.unlinkSync(moved);
    return { ownershipTransferred: true, sourceRouteRetired: true, providerId: 'openai-codex', generation: 1 };
  } catch {
    // Do NOT rename back or restore credential backups. An interrupted transfer
    // remains offline, old route retired, pending file blocks service startup.
    throw failure(transferred ? 'RELOGIN' : 'CONFLICT');
  } finally { fs.closeSync(fd); fs.unlinkSync(lockPath); }
}
function publicationTarget(file) {
  const expected = publicationPath();
  if (!expected || typeof file !== 'string' || !path.isAbsolute(file) || path.resolve(file) !== file || file !== expected) throw failure('CONFLICT');
  verifyPrivate(path.dirname(file));
  return file;
}
function publicationDescriptor(file, fd, identity) {
  privateFile(file);
  for (const st of [fs.lstatSync(file), fs.fstatSync(fd)]) {
    if (!st.isFile() || st.nlink !== 1 || st.dev !== identity.dev || st.ino !== identity.ino) throw failure('PRIVATE');
  }
}
function flushPublicationParent(file) {
  // Windows fsync flushes the file handle; Node cannot open a directory for
  // FlushFileBuffers there. POSIX additionally makes creation durable in parent.
  if (process.platform !== 'win32') {
    const fd = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
}
function writePublication(file, fd, identity, record) {
  publicationDescriptor(file, fd, identity);
  const bytes = Buffer.from(JSON.stringify(record, null, 2));
  if (bytes.length > 4096) throw failure('MALFORMED');
  let offset = 0;
  while (offset < bytes.length) {
    const n = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
    if (!n) throw failure('PERSISTENCE');
    offset += n;
  }
  fs.ftruncateSync(fd, bytes.length);
  fs.fsyncSync(fd);
  publicationDescriptor(file, fd, identity);
  flushPublicationParent(file);
}
export function prepareSelection(file, directory, proof) {
  drained(proof); file = publicationTarget(file); directory = verifyPrivate(directory);
  selection(process.env, { sharedLoginDir: directory, credentialRenewalOwner: 'shared-login-service' });
  const record = { version: 1, sharedLoginDir: directory, credentialRenewalOwner: 'shared-login-service', legacyRoute: 'retired', oldConsumers: 'UNMIGRATED_UNTIL_NATURALLY_REPLACED', state: 'active', sharedLoginDisabled: false };
  const paused = { ...record, state: 'paused', sharedLoginDisabled: true };
  let fd, identity;
  try {
    // Exclusive creation itself retires legacy: even zero/partial bytes refuse.
    // Flush a valid paused identity before publishing active, never remove it.
    fd = fs.openSync(file, 'wx+', 0o600); identity = fs.fstatSync(fd);
    writePublication(file, fd, identity, paused);
    writePublication(file, fd, identity, record);
    return record;
  } catch {
    if (fd !== undefined) {
      try { writePublication(file, fd, identity, paused); } catch { /* Leave paused/partial refusal in place. */ }
    }
    throw failure('CONFLICT');
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
export function undoSelection(file) {
  file = publicationTarget(file);
  const { fd, record, identity } = openPublication(file, { writable: true, allowPaused: true });
  try {
    // Same checked physical file; never unlink/rename away retirement evidence.
    writePublication(file, fd, identity, { ...record, state: 'paused', sharedLoginDisabled: true, legacyRoute: 'retired' });
    return { paused: true, credentialRestores: 0, legacyRoute: 'retired' };
  } finally { fs.closeSync(fd); }
}
