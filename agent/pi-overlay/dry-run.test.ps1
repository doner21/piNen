#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$SourceDir, [Parameter(Mandatory=$true)][string]$AbsentInstallDir)
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) { throw 'Run this regression in Windows PowerShell 5.1.' }
if (Test-Path -LiteralPath $AbsentInstallDir) { throw 'Test destination must be absent.' }
$installer = Join-Path $SourceDir 'install.ps1'
$tokens = $parseErrors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($installer,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors -join "`n") }
function Get-EnvironmentState {
    foreach ($target in 'Process','User') {
        $values=[Environment]::GetEnvironmentVariables($target)
        foreach ($name in ($values.Keys | Sort-Object)) { "$target`:$name=$($values[$name])" }
    }
}
function Get-SourceState {
    Get-ChildItem -LiteralPath $SourceDir -Recurse -Force | Where-Object { $_.FullName -ne (Join-Path $SourceDir '.git') } | Sort-Object FullName | ForEach-Object {
        if ($_.PSIsContainer) { "Dir $($_.FullName)" }
        else { "$($_.FullName) $((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash)" }
    }
}
$sourceBefore=@(Get-SourceState)
$environmentBefore=@(Get-EnvironmentState)
$plan=(& $installer -SourceDir $SourceDir -InstallDir $AbsentInstallDir -DryRun -ApplyCorePatch -PersistEnv 6>&1 | Out-String)
if ($plan -notmatch 'DRY RUN:' -or $plan -notmatch 'Nothing installed' -or $plan -notmatch 'Would run legacy check' -or $plan -match 'installation complete') { throw 'Dry-run wording is incorrect.' }
if (Test-Path -LiteralPath $AbsentInstallDir) { throw 'Dry run created its destination.' }
if (Compare-Object $sourceBefore @(Get-SourceState)) { throw 'Dry run changed the source tree.' }
if (Compare-Object $environmentBefore @(Get-EnvironmentState)) { throw 'Dry run changed the environment.' }
Write-Host 'PASS: PowerShell 5.1 parsed and ran the dry-run plan without changing checkout files, destination or environment.'
