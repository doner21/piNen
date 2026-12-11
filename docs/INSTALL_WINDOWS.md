# Windows Installation Guide

This guide covers installing piNen on Windows via the one-click installer or
manual clone+bootstrap.

## One-Click Install

Open **PowerShell** (not PowerShell ISE) and run:

```powershell
$f = Join-Path $env:TEMP 'pinen-install.ps1'
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/doner21/piNen/main/install.ps1 -OutFile $f
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $f
```

**This command:**
1. Downloads `install.ps1` to a temp file (not `Invoke-Expression` — auditable)
2. Executes the downloaded script
3. The script checks prerequisites, stages piNen under the install directory's existing parent, validates shipped skill frontmatter in the candidate, and publishes that same candidate. It then installs locked npm dependencies, checks/applies/verifies the [Pi 0.87.1 overlay](../agent/pi-overlay/README.md) and sets up Engram unless skipped.

### Install Options

| Flag | Description |
|------|-------------|
| `-InstallDir <path>` | Install to a custom directory (default: `$HOME\.pi`) |
| `-Force` | Overwrite an existing install (creates timestamped backup) |
| `-SourceDir <path>` | Install from a local Git checkout instead of cloning main. Use a different destination. |
| `-ApplyCorePatch` | Run the legacy core checks before and after the full overlay, which already includes the core patch |
| `-SkipEngram` | Skip Engram download and setup |
| `-PersistEnv` | Opt in to persisting `ENGRAM_BIN` in the user environment |
| `-DryRun` | Show what would happen without making changes |

**Example with options:**

```powershell
$u='https://raw.githubusercontent.com/doner21/piNen/main/install.ps1'
$f=Join-Path $env:TEMP 'pinen-install.ps1'
Invoke-WebRequest -UseBasicParsing $u -OutFile $f
powershell -NoProfile -ExecutionPolicy Bypass -File $f -ApplyCorePatch
```

## Manual Install

Clone to a separate source directory. To test an unmerged branch, check it out there and use a fresh destination (for example `$HOME\piNen-test`):

```powershell
git clone https://github.com/doner21/piNen.git "$HOME\piNen-source"
Set-Location "$HOME\piNen-source"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -SourceDir "$PWD" -InstallDir "$HOME\piNen-test" -ApplyCorePatch
```

## Prerequisites

Install these prerequisites first:
- **Node.js 22.19.0 or later** with bundled npm — https://nodejs.org/
- **Git for Windows** — https://git-scm.com/
- **Windows Terminal** for `/window open`

## After Install

### 1. API Keys

Edit the generated `agent/auth.json` and `agent/mcp.json`. A new Telegram window also needs that PC's topic Router configured and running; the installer doesn't set up the Router or shared-login service.

### 2. Start the installed Pi

Use the commands printed by the installer. For the default directory:

```powershell
$env:PI_CODING_AGENT_DIR = Join-Path $HOME '.pi\agent'
& (Join-Path $env:PI_CODING_AGENT_DIR 'runtime\node_modules\.bin\pi.cmd')
```

The bare `pi` command on PATH might be a different global install. The [overlay instructions](../agent/pi-overlay/README.md) cover checks and undo.

## Engram Memory

The one-click installer downloads Engram automatically from GitHub releases.
It places the binary at `$HOME\.pi\agent\bin\engram.exe`.

**Verify Engram is working:**

```
mem_context
```

**If Engram is unavailable:**
1. Ensure `$env:ENGRAM_BIN` is set
2. Run `mem_doctor` to diagnose
3. Reinstall with the installer or download manually

### Manual Engram Setup

Engram is pinned to **v1.17.0** with SHA256 verification. The installer
handles this automatically; for manual setup:

```powershell
$ENGRAM_VERSION = "v1.17.0"
$ENGRAM_SHA256 = "f0852549f5e3d000f1f39cd1648d4a4e3df3f489011937f6e92b148a9784782b"
$ENGRAM_ZIP_URL = "https://github.com/Gentleman-Programming/engram/releases/download/$ENGRAM_VERSION/engram_1.17.0_windows_amd64.zip"
$ENGRAM_PATH = "$env:USERPROFILE\.pi\agent\bin\engram.exe"

# Create target directory
New-Item -ItemType Directory -Path (Split-Path $ENGRAM_PATH) -Force | Out-Null

# Download and verify
$zipPath = Join-Path $env:TEMP "engram-windows-amd64.zip"
Invoke-WebRequest -UseBasicParsing -Uri $ENGRAM_ZIP_URL -OutFile $zipPath
$actualHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLower()
if ($actualHash -ne $ENGRAM_SHA256) {
    Write-Host "SHA256 verification FAILED! Aborting." -ForegroundColor Red
    exit 1
}
Write-Host "SHA256 verified OK" -ForegroundColor Green
Expand-Archive -Path $zipPath -DestinationPath (Split-Path $ENGRAM_PATH) -Force
Remove-Item $zipPath
$env:ENGRAM_BIN = $ENGRAM_PATH

# Persist across sessions (no admin required)
[Environment]::SetEnvironmentVariable("ENGRAM_BIN", $ENGRAM_PATH, "User")
```

## Updating piNen

Run the root installer again from outside the live install, normally into a new directory. To replace the old directory, use the root installer's `-Force` option with the installed launcher stopped; the old install (including local configuration) is moved to a sibling backup only after the staged candidate passes skill admission. Review and migrate local settings separately.

For a manual checkout, validate in a separate candidate. `agent/setup.ps1` checks its current tree before setup writes; running it after a live `git pull` does not check the candidate before publication. See [Lean checks](../agent/docs/lean-checks.md).

## Uninstalling

Delete the install directory:

```powershell
Remove-Item -Recurse -Force $HOME\.pi
```

If you persisted `ENGRAM_BIN`, remove the environment variable:

```powershell
[Environment]::SetEnvironmentVariable("ENGRAM_BIN", $null, "User")
```

To remove the global Pi package:

```powershell
npm uninstall -g @earendil-works/pi-coding-agent
```

## Troubleshooting

### "pi is not recognized"
Ensure npm's global bin directory is on your PATH. Usually:
`%APPDATA%\npm`

### "ENGRAM_BIN is not set"
ENGRAM_BIN is automatically persisted by the installer. If missing:

```powershell
$env:ENGRAM_BIN = "$env:USERPROFILE\.pi\agent\bin\engram.exe"
[Environment]::SetEnvironmentVariable("ENGRAM_BIN", $env:ENGRAM_BIN, "User")
```

### "PowerShell execution policy"
The one-click command uses `-ExecutionPolicy Bypass` for the installer only.
This does not change your system policy.

### "Permission denied" / "Access denied"
The installer does not require admin privileges. If you see permission errors,
check that no process is using Pi or the install directory.
