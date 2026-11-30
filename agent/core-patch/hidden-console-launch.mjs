import { spawn } from 'node:child_process';
import path from 'node:path';

const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
// Start-Process (UseShellExecute) gives Windows workers an actual SW_HIDE
// console, NOT DETACHED_PROCESS or Node's console-less CREATE_NO_WINDOW.
// The hidden PowerShell bridge stays owned/awaitable until the worker closes.
export function launchHiddenConsole({ executable, args, cwd, env, stdout, stderr, launchFile, metadata = {} }) {
  if (process.platform !== 'win32') throw Error('WINDOWS_HIDDEN_CONSOLE_REQUIRED');
  for (const arg of args) if (/["\r\n\0]/.test(arg)) throw Error('UNSUPPORTED_WINDOWS_ARGUMENT');
  const argumentLine = args.map(arg => '"' + arg.replace(/\\+$/, '$&$&') + '"').join(' ');
  const script = [
    "$ErrorActionPreference='Stop'",
    `$p=Start-Process -FilePath ${quote(executable)} -ArgumentList ${quote(argumentLine)} -WorkingDirectory ${quote(cwd)} -WindowStyle Hidden -RedirectStandardOutput ${quote(stdout)} -RedirectStandardError ${quote(stderr)} -PassThru`,
    '$null=$p.Handle',
    `@{pid=$p.Id;startedAt=[DateTime]::UtcNow.ToString('o');route='Start-Process Hidden';provider=${quote(metadata.provider || '')};model=${quote(metadata.model || '')};thinkingLevel=${quote(metadata.thinkingLevel || '')}} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${quote(launchFile)} -Encoding UTF8`,
    '$p.WaitForExit()',
    "if($p.ExitCode -ne 0){throw ('HIDDEN_WORKER_FAILED:'+ $p.ExitCode)}",
    '$p.Dispose()',
  ].join(';');
  return spawn(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { cwd, env, windowsHide: true, detached: false, stdio: ['ignore', 'ignore', 'pipe'] });
}
