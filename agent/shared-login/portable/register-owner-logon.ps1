# Register an existing, verified shared Pi login owner without starting it now.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SharedLoginCode,
    [Parameter(Mandatory)][string]$SdkRoot,
    [switch]$Preview
)
$ErrorActionPreference = 'Stop'
$code = (Resolve-Path -LiteralPath $SharedLoginCode).ProviderPath
$sdk = (Resolve-Path -LiteralPath $SdkRoot).ProviderPath
$serve = Join-Path $code 'serve.mjs'
$selector = Join-Path $code 'selector.cjs'
$node = (Get-Command node.exe -CommandType Application).Source
if (!$node -or !(Test-Path -LiteralPath $serve -PathType Leaf)) { throw 'Node or the installed shared-login owner could not be found.' }
# Use the checked nonsecret selection reader. The published and interactive selections must agree.
$shared = & $node -e 'const s=require(process.argv[1]);const dir=s.selection();const pub=s.selection({LOCALAPPDATA:process.env.LOCALAPPDATA, SystemRoot:process.env.SystemRoot});if(!dir||dir!==pub)process.exitCode=1;else process.stdout.write(dir);' $selector
if ($LASTEXITCODE -ne 0 -or !$shared) { throw 'No verified published shared-login selection.' }
# Loading the reviewed provider adapter verifies the required public OAuth implementation; it does not sign in or refresh.
$provider = Join-Path $code 'provider.mjs'
& $node --input-type=module -e "import{pathToFileURL}from'node:url';try{await(await import(pathToFileURL(process.argv[1]).href)).codexAdapter(process.argv[2])}catch{process.exitCode=1}" $provider $sdk
if ($LASTEXITCODE -ne 0) { throw 'The existing SDK is not the verified shared-login runtime.' }
foreach ($value in @($serve,$shared,$sdk,$node)) {
    if ($value -match '["\r\n]' -or !$([IO.Path]::IsPathRooted($value))) { throw 'Expected ordinary absolute installed paths.' }
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = 'PiSharedLoginOwner-' + $identity.User.Value
$arguments = '"' + $serve + '" "' + $shared + '" "' + $sdk + '"'
# wscript keeps the persistent Node owner off the desktop. The action invokes a fixed
# code file next to this script; no user token, password, or OAuth state is passed.
$script = Join-Path $PSScriptRoot 'owner-logon.vbs'
if (!(Test-Path -LiteralPath $script -PathType Leaf)) { throw 'The owner logon launcher is missing.' }
foreach ($value in @($script)) { if ($value -match '["\r\n]') { throw 'Invalid owner launcher path.' } }
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\wscript.exe') `
    -Argument ('//B //NoLogo "' + $script + '" "' + $node + '" ' + $arguments) -WorkingDirectory $code
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
if ($Preview) { Write-Output "Verified logon action for $name; no task was registered."; return }
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { throw 'The task already exists; no existing task was modified.' }
$null = Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts the existing Pi shared-login owner at Windows sign-in. No credentials in the task.'
$installed = Get-ScheduledTask -TaskName $name -ErrorAction Stop
if ($installed.Actions.Count -ne 1 -or $installed.Actions[0].Execute -ne $action.Execute -or $installed.Actions[0].Arguments -cne $action.Arguments -or $installed.Triggers.Count -ne 1 -or $installed.Triggers[0].CimClass.CimClassName -ne 'MSFT_TaskLogonTrigger' -or !$installed.Triggers[0].Enabled -or $installed.Settings.ExecutionTimeLimit -ne 'PT0S') {
    throw 'Task was registered, but readback did not match. Inspect the named task before logon.'
}
Write-Output "Registered and verified $name for the next Windows sign-in. The current owner was not changed."
