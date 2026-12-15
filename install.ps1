#requires -Version 5.1
<#
.SYNOPSIS
Installs the locked piNen runtime and overlay on Windows without installing Pi globally.
.PARAMETER SourceDir
Use the working files of a local piNen Git checkout instead of cloning main.
Includes untracked overlay, runtime-package and scripts files that Git does not ignore.
Use a separate, non-overlapping InstallDir. Does not copy .git or local install state.
.PARAMETER ApplyCorePatch
Compatibility switch: require the legacy patcher's check and static verification.
The full overlay is always installed; the legacy patcher never writes to it.
.PARAMETER DryRun
Print the plan without executing native commands or changing files or environment.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:USERPROFILE '.pi'),
    [string]$SourceDir,
    [switch]$Force,
    [switch]$ApplyCorePatch,
    [switch]$DryRun,
    [switch]$SkipEngram,
    [switch]$PersistEnv
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repoUrl = 'https://github.com/doner21/piNen.git'
$engramUrl = 'https://github.com/Gentleman-Programming/engram/releases/download/v1.17.0/engram_1.17.0_windows_amd64.zip'
$engramSha256 = 'f0852549f5e3d000f1f39cd1648d4a4e3df3f489011937f6e92b148a9784782b'
$requiredFiles = @(
    'package.json', 'package-lock.json',
    'agent/npm/package.json', 'agent/npm/package-lock.json',
    'agent/extensions/package.json', 'agent/extensions/package-lock.json',
    'agent/runtime-package/package.json', 'agent/runtime-package/package-lock.json',
    'agent/spotify-mcp/package.json', 'agent/spotify-mcp/package-lock.json',
    'agent/pi-overlay/install.mjs', 'agent/pi-overlay/manifest.json', 'agent/pi-overlay/manifest-tui.json', 'agent/pi-overlay/manifest-terminal.json',
    'agent/pi-overlay/terminal-outcome.mjs', 'agent/pi-overlay/settle-cleanup.mjs',
    'agent/pi-overlay/refresh.mjs', 'agent/pi-overlay/manifest-refresh.json',
    'agent/window/refresh-fence.cjs', 'agent/window/retry-settings.cjs', 'agent/extensions/context-awareness.ts',
    'agent/auth.example.json', 'agent/mcp.example.json',
    'agent/scripts/skill-preflight.cjs', 'agent/scripts/skill-lint.cjs',
    'agent/scripts/skill-preflight/package.json', 'agent/scripts/skill-preflight/package-lock.json'
)
$legacyRelativePath = 'agent/core-patch/reapply-pi-core-patch.mjs'
if ($ApplyCorePatch) { $requiredFiles += $legacyRelativePath }

function Invoke-Native {
    param([string]$Program, [string[]]$ArgumentList, [int[]]$AllowedExitCodes = @(0))

    # Do not merge stderr into the success stream. In Windows PowerShell,
    # redirected native stderr may surface as non-terminating error records.
    # Warnings on stderr are not the command's success/failure signal.
    $ErrorActionPreference = 'Continue'
    $PSNativeCommandUseErrorActionPreference = $false
    # Windows PowerShell writes native exit codes to the global automatic variable.
    $previousExitCode = $global:LASTEXITCODE
    $global:LASTEXITCODE = $null
    try {
        & $Program @ArgumentList
        $code = $global:LASTEXITCODE
    }
    finally { $global:LASTEXITCODE = $previousExitCode }
    if ($null -eq $code) { throw "Could not run $Program." }
    if ($code -notin $AllowedExitCodes) {
        throw "$Program $($ArgumentList -join ' ') failed (exit $code)."
    }
}

function Get-ApplicationPath {
    param([string]$Name, [string]$Hint)
    $app = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $app) { throw "$Name is required on PATH. $Hint" }
    return [IO.Path]::GetFullPath($app.Source)
}

function Resolve-InstallPath {
    param([string]$Path)
    $full = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path))
    $root = [IO.Path]::GetPathRoot($full)
    $full = $full.TrimEnd('\', '/')
    if ($full -eq $root.TrimEnd('\', '/')) { throw "Use a directory below the filesystem root: $Path" }
    return $full
}

function Assert-PhysicalPath {
    param([string]$Path)
    for ($part = $Path; $part; $part = [IO.Path]::GetDirectoryName($part)) {
        if (Test-Path -LiteralPath $part) {
            $item = Get-Item -LiteralPath $part -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Reparse points are not supported in install paths: $part"
            }
        }
    }
}

function Assert-SourceFiles {
    param([string]$Directory)
    foreach ($relative in $requiredFiles) {
        $file = Join-Path $Directory $relative
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing required source file: $file" }
    }
}

function Invoke-LockedCi {
    param([string]$Directory, [string[]]$Options = @())
    Write-Host "==> npm ci in $Directory"
    Push-Location -LiteralPath $Directory
    try {
        $ciArgs = @('ci', '--no-audit', '--no-fund', '--include=dev', $npmCacheOption) + $Options
        Invoke-Native $node (@($npmCli) + $ciArgs)
    }
    finally { Pop-Location }
}

$InstallDir = Resolve-InstallPath $InstallDir
Assert-PhysicalPath $InstallDir
if ($SourceDir) {
    $SourceDir = Resolve-InstallPath $SourceDir
    Assert-PhysicalPath $SourceDir
    if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) { throw "Source checkout not found: $SourceDir" }
    $sourcePrefix = $SourceDir + '\'
    $destPrefix = $InstallDir + '\'
    if ($sourcePrefix.StartsWith($destPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        $destPrefix.StartsWith($sourcePrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'SourceDir and InstallDir must be separate, non-overlapping directories.'
    }
}

$runtimeDir = Join-Path $InstallDir 'agent/runtime'
$npmCacheOption = '--cache=' + (Join-Path $runtimeDir '.npm-cache')
$packageRoot = Join-Path $runtimeDir 'node_modules/@earendil-works/pi-coding-agent'
$overlay = Join-Path $InstallDir 'agent/pi-overlay/install.mjs'
$engramBin = Join-Path $InstallDir 'agent/bin/engram.exe'
$hasExistingInstall = $false
if (Test-Path -LiteralPath $InstallDir) {
    if (-not (Test-Path -LiteralPath $InstallDir -PathType Container)) { throw "Not a directory: $InstallDir" }
    $hasExistingInstall = $null -ne (Get-ChildItem -LiteralPath $InstallDir -Force | Select-Object -First 1)
}

if ($DryRun) {
    Write-Host '==> DRY RUN: no native commands run and no files or environment changed.'
    Write-Host "    Destination: $InstallDir"
    if ($hasExistingInstall -and -not $Force) {
        Write-Host '    BLOCKED: destination is non-empty; a real install requires -Force or a different destination.'
    }
    if ($hasExistingInstall -and $Force) { Write-Host '    Would move the existing install to a timestamped sibling backup.' }
    if ($SourceDir) { Write-Host "    Would stage source files from Git checkout: $SourceDir" }
    else { Write-Host "    Would stage a clone of main from $repoUrl" }
    Write-Host '    Would validate staged skills before changing the destination, then publish that same candidate.'
    Write-Host "    Would run locked npm ci --install-strategy=nested for Pi 0.87.1 in $runtimeDir"
    if ($ApplyCorePatch) { Write-Host "    Would run legacy check with PI_CORE_ROOT=$packageRoot (accept exit 0 or 1)." }
    Write-Host "    Would run the full, unfiltered overlay (including bundled autocomplete console hiding): check, apply, then verify against $packageRoot"
    if ($ApplyCorePatch) { Write-Host '    Would run legacy static verify after the overlay (require exit 0; no legacy apply).' }
    Write-Host '    Would run locked npm ci in root, agent/npm, agent/extensions and agent/spotify-mcp; build Spotify only after its CI succeeds.'
    if ($SkipEngram) { Write-Host '    Would skip Engram setup.' }
    else {
        Write-Host "    Would set up Engram MCP v1.17.0 at $engramBin (verify SHA256 before extraction)."
        if ($PersistEnv) { Write-Host '    Would persist ENGRAM_BIN for the user only after binary setup succeeds.' }
        else { Write-Host '    Would not persist ENGRAM_BIN.' }
    }
    Write-Host '    Would create auth.json and mcp.json from examples if missing. Nothing installed.'
    return
}

if ($hasExistingInstall -and -not $Force) {
    throw "Destination is non-empty: $InstallDir. Use a different destination or -Force to move this one to a backup."
}
$node = Get-ApplicationPath 'node.exe' 'Install a supported Node.js LTS (22.19.0 or newer).'
$npmShim = Get-ApplicationPath 'npm.cmd' 'npm is included with the official Node.js installer.'
# Call npm's JS entry point directly so stderr and the exit code do not pass through a cmd.exe shim.
$npmCli = Join-Path (Split-Path -Parent $npmShim) 'node_modules/npm/bin/npm-cli.js'
if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { throw "npm CLI not found: $npmCli. Use the npm bundled with Node.js." }
$git = Get-ApplicationPath 'git.exe' 'Install Git for Windows.'
$nodeVersion = Invoke-Native $node @('--version')
if ($nodeVersion -notmatch '^v(\d+\.\d+\.\d+)$' -or [version]$Matches[1] -lt [version]'22.19.0') {
    throw "Pi 0.87.1 requires Node.js 22.19.0 or newer (found $nodeVersion)."
}
Invoke-Native $node @($npmCli, '--version')

if ($SourceDir) {
    # Copy working files, not blobs from HEAD, and never copy the entire checkout.
    $topLevel = Invoke-Native $git @('-C', $SourceDir, 'rev-parse', '--show-toplevel')
    if ((Resolve-InstallPath $topLevel) -ne $SourceDir) { throw 'SourceDir must be the root of the Git checkout.' }
    $tracked = Invoke-Native $git @('-C', $SourceDir, '-c', 'core.quotepath=true', 'ls-files', '--cached', '--')
    $untracked = Invoke-Native $git @('-C', $SourceDir, '-c', 'core.quotepath=true', 'ls-files', '--others', '--exclude-standard', '--', 'agent/pi-overlay/', 'agent/runtime-package/', 'agent/scripts/')
    $sourceFiles = @(foreach ($relative in (@($tracked) + @($untracked) | Sort-Object -Unique)) {
        if (-not $relative) { continue }
        if ($relative -match '["\\:]|(^|/)\.{1,2}(/|$)' -or $relative.StartsWith('/')) {
            throw "Unsupported Git source path: $relative"
        }
        $file = Join-Path $SourceDir $relative
        Assert-PhysicalPath $file
        if (Test-Path -LiteralPath $file -PathType Leaf) { $relative }
    })
    foreach ($relative in $requiredFiles) {
        if ($relative -notin $sourceFiles) { throw "Required source missing from the checkout inventory: $relative" }
    }
}

$installParent = Split-Path -Parent $InstallDir
Assert-PhysicalPath $installParent
if (-not (Test-Path -LiteralPath $installParent -PathType Container)) { throw 'The install parent directory must already exist.' }
$stage = Join-Path $installParent ('.pinen-candidate-' + [guid]::NewGuid().ToString('N'))
New-Item -Path $stage -ItemType Directory | Out-Null
try {
    if ($SourceDir) {
        Write-Host "==> Staging checkout files from $SourceDir"
        foreach ($relative in $sourceFiles) {
            $source = Join-Path $SourceDir $relative
            Assert-PhysicalPath $source
            $dest = Join-Path $stage $relative
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
            [IO.File]::Copy($source, $dest)
        }
    }
    else {
        Write-Host "==> Staging a clone of $repoUrl"
        Invoke-Native $git @('clone', '--depth', '1', '--branch', 'main', '--', $repoUrl, $stage)
    }
    Assert-SourceFiles $stage
    Invoke-Native $node @((Join-Path $stage 'agent/scripts/skill-preflight.cjs'), $npmCli)

    Assert-PhysicalPath $InstallDir
    if ($hasExistingInstall) {
        $backupDir = "$InstallDir-backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
        [IO.Directory]::Move($InstallDir, $backupDir)
        Write-Host "==> Previous install (including configs) moved to $backupDir"
    } elseif (Test-Path -LiteralPath $InstallDir) {
        # Do not remove a destination that became nonempty during preflight.
        [IO.Directory]::Delete($InstallDir, $false)
    }
    try { [IO.Directory]::Move($stage, $InstallDir) }
    catch {
        if ($hasExistingInstall -and -not (Test-Path -LiteralPath $InstallDir)) {
            [IO.Directory]::Move($backupDir, $InstallDir)
        }
        throw
    }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}

[IO.Directory]::CreateDirectory($runtimeDir) | Out-Null
foreach ($manifest in @('package.json', 'package-lock.json')) {
    Copy-Item -LiteralPath (Join-Path $InstallDir "agent/runtime-package/$manifest") -Destination (Join-Path $runtimeDir $manifest)
}
Invoke-LockedCi $runtimeDir @('--install-strategy=nested')

$previousCoreRoot = $env:PI_CORE_ROOT
try {
    if ($ApplyCorePatch) {
        $legacy = Join-Path $InstallDir $legacyRelativePath
        $env:PI_CORE_ROOT = $packageRoot
        Invoke-Native $node @($legacy, 'check') @(0, 1)
    }
    # The verified overlay includes the active bundled @ console fix. Do not
    # run the standalone patcher against the now-managed runtime.
    Invoke-Native $node @($overlay, 'check', $packageRoot)
    Invoke-Native $node @($overlay, 'apply', $packageRoot)
    Invoke-Native $node @($overlay, 'verify', $packageRoot)
    if ($ApplyCorePatch) { Invoke-Native $node @($legacy, 'verify') }
}
finally {
    if ($ApplyCorePatch) { $env:PI_CORE_ROOT = $previousCoreRoot }
}

Invoke-LockedCi $InstallDir
Invoke-LockedCi (Join-Path $InstallDir 'agent/npm')
Invoke-LockedCi (Join-Path $InstallDir 'agent/extensions')
$spotifyDir = Join-Path $InstallDir 'agent/spotify-mcp'
Invoke-LockedCi $spotifyDir
Push-Location -LiteralPath $spotifyDir
try { Invoke-Native $node @($npmCli, 'run', 'build', $npmCacheOption) }
finally { Pop-Location }

$engramReady = $false
if (-not $SkipEngram) {
    $zipPath = Join-Path ([IO.Path]::GetTempPath()) "pinen-engram-$([Guid]::NewGuid()).zip"
    try {
        if (-not (Test-Path -LiteralPath $engramBin -PathType Leaf)) {
            Write-Host '==> Downloading Engram MCP v1.17.0'
            Invoke-WebRequest -UseBasicParsing -Uri $engramUrl -OutFile $zipPath
            if ((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash -ne $engramSha256) {
                throw 'Engram archive SHA256 did not match the pinned hash.'
            }
            Expand-Archive -LiteralPath $zipPath -DestinationPath (Split-Path -Parent $engramBin)
        }
        if (-not (Test-Path -LiteralPath $engramBin -PathType Leaf)) { throw 'Archive did not provide engram.exe.' }
        $engramReady = $true
        if ($PersistEnv) {
            [Environment]::SetEnvironmentVariable('ENGRAM_BIN', $engramBin, [EnvironmentVariableTarget]::User)
            Write-Host '==> ENGRAM_BIN persisted for future sessions.'
        }
    }
    catch { Write-Warning "Engram setup incomplete: $($_.Exception.Message) Expected binary: $engramBin" }
    finally { if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force } }
}

$agentDir = Join-Path $InstallDir 'agent'
foreach ($name in @('auth', 'mcp')) {
    $target = Join-Path $agentDir "$name.json"
    if (-not (Test-Path -LiteralPath $target)) {
        Copy-Item -LiteralPath (Join-Path $agentDir "$name.example.json") -Destination $target
    }
}

$piCmd = Join-Path $runtimeDir 'node_modules/.bin/pi.cmd'
if (-not (Test-Path -LiteralPath $piCmd -PathType Leaf)) { throw "Local Pi launcher missing: $piCmd" }
Write-Host '==> piNen installation complete. Configure agent/auth.json and agent/mcp.json, then launch from PowerShell:'
Write-Host ("`$env:PI_CODING_AGENT_DIR = '{0}'" -f $agentDir.Replace("'", "''"))
if ($engramReady) { Write-Host ("`$env:ENGRAM_BIN = '{0}'" -f $engramBin.Replace("'", "''")) }
Write-Host ("& '{0}'" -f $piCmd.Replace("'", "''"))
