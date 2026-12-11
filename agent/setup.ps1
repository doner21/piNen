# Pi-config bootstrap — validate this checkout before setup writes
$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PiHome = Split-Path -Parent $ScriptDir

$npmShim = (Get-Command npm.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$npmCli = Join-Path (Split-Path -Parent $npmShim) 'node_modules/npm/bin/npm-cli.js'
node (Join-Path $ScriptDir 'scripts/skill-preflight.cjs') $npmCli
if ($LASTEXITCODE -ne 0) { throw 'Skill admission failed; setup not started.' }

Write-Host "==> Bootstrapping Pi-config from $PiHome" -ForegroundColor Cyan

# --- npm dependencies ---
$npmPkg = Join-Path $ScriptDir "npm\package.json"
if (Test-Path $npmPkg) {
    Write-Host "==> Installing Pi npm packages..." -ForegroundColor Yellow
    Push-Location (Join-Path $ScriptDir "npm")
    try {
        npm install --no-audit --no-fund
        $npmExit = $LASTEXITCODE
    } finally { Pop-Location }
    if ($npmExit -ne 0) {
        Write-Warning "Pi npm dependency install failed (exit $npmExit); skipping gentle-engram console maintenance. Continuing setup."
    } else {
        $legacyEngram = Join-Path $ScriptDir "npm\node_modules\gentle-engram"
        if (Test-Path -LiteralPath $legacyEngram -PathType Container) {
            node (Join-Path $ScriptDir "npm\hide-engram-console.cjs")
            if ($LASTEXITCODE -ne 0) { Write-Warning "Legacy gentle-engram console patch did not complete. See the diagnostic above." }
        }
    }
}

# Patch the active bundled @ autocomplete on the supported Pi layout. The
# standalone command backs up the chunk; an unknown release stays untouched.
if (Get-Command pi -ErrorAction SilentlyContinue) {
    $consolePatch = Join-Path $ScriptDir "core-patch\reapply-pi-core-patch.mjs"
    node $consolePatch apply-autocomplete
    if ($LASTEXITCODE -ne 0) { Write-Warning "Pi bundled autocomplete was not patched. Check installed Pi and the patch diagnostic above." }
}

$extPkg = Join-Path $ScriptDir "extensions\package.json"
if (Test-Path $extPkg) {
    Write-Host "==> Installing Pi extension dependencies..." -ForegroundColor Yellow
    Push-Location (Join-Path $ScriptDir "extensions")
    npm install --no-audit --no-fund
    Pop-Location
}

# --- Engram memory setup ---
$engramBin = Join-Path $ScriptDir "bin\engram.exe"

if (Test-Path $engramBin) {
    Write-Host "==> Engram binary found at $engramBin" -ForegroundColor Green

    # Set ENGRAM_BIN for current session
    $env:ENGRAM_BIN = $engramBin

    # Persist to user environment variable
    try {
        [Environment]::SetEnvironmentVariable("ENGRAM_BIN", $engramBin, [EnvironmentVariableTarget]::User)
        Write-Host "--> ENGRAM_BIN persisted to user environment" -ForegroundColor Green
    } catch {
        Write-Host "--> WARNING: Could not persist ENGRAM_BIN to user environment (may need admin)" -ForegroundColor Yellow
        Write-Host "    Set it manually:" -ForegroundColor Yellow
        Write-Host "    [Environment]::SetEnvironmentVariable('ENGRAM_BIN', '$engramBin', 'User')" -ForegroundColor Yellow
    }

    Write-Host ""
    Write-Host "    To set per-session only (no admin):" -ForegroundColor Cyan
    Write-Host "    `$env:ENGRAM_BIN = `"$engramBin`"" -ForegroundColor Cyan

} elseif (Test-Path (Join-Path $ScriptDir "bin\engram")) {
    $engramNix = Join-Path $ScriptDir "bin\engram"
    Write-Host "==> Engram binary found at $engramNix" -ForegroundColor Green
    $env:ENGRAM_BIN = $engramNix
    try {
        [Environment]::SetEnvironmentVariable("ENGRAM_BIN", $engramNix, [EnvironmentVariableTarget]::User)
        Write-Host "--> ENGRAM_BIN persisted to user environment" -ForegroundColor Green
    } catch {
        Write-Host "--> WARNING: Could not persist ENGRAM_BIN" -ForegroundColor Yellow
    }
} else {
    Write-Host "==> WARNING: Engram binary not found in agent\bin\" -ForegroundColor Red
    Write-Host "    Download from: https://github.com/Gentleman-Programming/engram/releases"
}

Write-Host ""
Write-Host "==> Pi-config bootstrap complete." -ForegroundColor Green
Write-Host ""
Write-Host "    Restart Pi and verify Engram memory:" -ForegroundColor Cyan
Write-Host "      mem_context" -ForegroundColor Cyan
Write-Host ""
Write-Host "    If Engram is unavailable, set ENGRAM_BIN manually:" -ForegroundColor Yellow
Write-Host "      `$env:ENGRAM_BIN = `"$engramBin`"" -ForegroundColor Yellow
