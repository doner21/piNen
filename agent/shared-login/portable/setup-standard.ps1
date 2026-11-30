# Standalone recovery setup. Does not make or change a shared-login owner.
[CmdletBinding()]
param([string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'PiStandard'))
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($InstallDirectory)
if (Test-Path -LiteralPath $root) { throw 'Choose a new empty installation path; nothing was overwritten.' }
$parent = [IO.Path]::GetDirectoryName($root)
if (!$parent -or !(Test-Path -LiteralPath $parent -PathType Container)) { throw 'The parent installation directory must already exist.' }
for ($dir = Get-Item -LiteralPath $parent; $null -ne $dir; $dir = $dir.Parent) {
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Choose a normal local directory.' }
}
$node = (Get-Command node.exe -CommandType Application).Source
if (!$node) { throw 'Install Node.js LTS with npm first.' }
$version = [version]((& $node --version).TrimStart('v'))
if ($version -lt [version]'22.19') { throw 'Install Node.js 22.19 or newer first.' }
$npm = Join-Path (Split-Path -Parent $node) 'node_modules\npm\bin\npm-cli.js'
if (!(Test-Path -LiteralPath $npm -PathType Leaf)) { throw 'Install Node.js LTS with npm first.' }
$null = New-Item -Path $root -ItemType Directory -ErrorAction Stop
$null = New-Item -Path (Join-Path $root 'agent') -ItemType Directory
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $node
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.WorkingDirectory = $root
$start.Arguments = '"' + $npm + '" install --install-strategy=nested --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --userconfig .npmrc --globalconfig .npmrc-global @earendil-works/pi-coding-agent@0.87.1'
$start.EnvironmentVariables.Clear()
foreach ($name in @('SystemRoot','WINDIR','PATH','TEMP','TMP','COMSPEC','PATHEXT','LOCALAPPDATA','APPDATA','USERPROFILE','ProgramFiles','ProgramFiles(x86)')) {
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($null -ne $value) { $start.EnvironmentVariables[$name] = $value }
}
$p = [Diagnostics.Process]::Start($start)
try { $p.WaitForExit(); if ($p.ExitCode -ne 0) { throw 'npm install failed. The new directory was left for inspection; no other install changed.' } }
finally { $p.Dispose() }
$sdk = Join-Path $root 'node_modules\@earendil-works\pi-coding-agent'
if ((Get-Content -LiteralPath (Join-Path $sdk 'package.json') -Raw | ConvertFrom-Json).version -cne '0.87.1') { throw 'Unexpected Pi package version.' }
@'
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:PI_|NODE_OPTIONS$|NODE_PATH$)/i.test(k)));
env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
const child = spawn(process.execPath, [path.join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'), ...process.argv.slice(2)], { env, stdio: 'inherit', shell: false, windowsHide: true });
child.once('error', () => { console.error('Standard Pi did not start.'); process.exitCode = 1; });
child.once('close', code => { process.exitCode = code ?? 1; });
'@ | Set-Content -LiteralPath (Join-Path $root 'pi-standard.mjs') -Encoding ASCII
& $node (Join-Path $root 'pi-standard.mjs') --version
if ($LASTEXITCODE -ne 0) { throw 'The standard launcher did not start.' }
Write-Host 'Standard Pi is ready. From a private terminal, run the following command and then enter /login inside Pi:'
Write-Host ('node "' + (Join-Path $root 'pi-standard.mjs') + '"')
