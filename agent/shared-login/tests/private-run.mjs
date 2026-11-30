import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newScratch, canonical } from './run.mjs';
import { verifyPrivate } from '../private-state.mjs';

// Only the newly created, empty owned child is granted a private inheritable
// DACL. Never change Temp, an existing directory, or production ACL policy.
const directory = newScratch();
const identity = fs.statSync(directory, { bigint: true });
try {
  if (process.platform === 'win32') {
    const script = `$ErrorActionPreference='Stop';$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=New-Object Security.AccessControl.DirectorySecurity;$acl.SetOwner($sid);$acl.SetAccessRuleProtection($true,$false);$rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow');$acl.AddAccessRule($rule);Set-Acl -LiteralPath $env:PI_FIXTURE_DIRECTORY -AclObject $acl`;
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot, PI_FIXTURE_DIRECTORY: directory, TEMP: directory, TMP: directory } });
    if (result.error || result.status !== 0 || result.signal !== null) throw Error('NEW_FIXTURE_DACL_SETUP_FAILED');
  }
  verifyPrivate(directory);
  const args = process.argv.slice(2);
  const scripts = args.filter(x => x.endsWith('.test.mjs'));
  const flags = args.filter(x => !x.endsWith('.test.mjs'));
  if (!scripts.length) throw Error('EXPLICIT_TEST_REQUIRED');
  for (const script of scripts) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), script, '--private-parent', directory, ...flags],
      { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], env: { SystemRoot: process.env.SystemRoot, PATH: path.dirname(process.execPath), TEMP: directory, TMP: directory, HOME: directory, USERPROFILE: directory } });
    if (result.error || result.status !== 0 || result.signal !== null) process.exitCode = 1;
  }
} finally {
  canonical(directory);
  const current = fs.statSync(directory, { bigint: true });
  if (current.ino !== identity.ino || current.dev !== identity.dev) throw Error('FIXTURE_IDENTITY_CHANGED');
  fs.rmSync(directory, { recursive: true });
}
