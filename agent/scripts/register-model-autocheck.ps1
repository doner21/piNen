# Windows PowerShell 5.1; omit -Register to inspect the definition without writes.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('pc1','pc2')][string]$Role,
    [ValidateNotNullOrEmpty()][string]$Inbox,
    [switch]$Register
)
$ErrorActionPreference = 'Stop'
$taskName = 'piNen Nightly Model Check ' + $Role.ToUpperInvariant()
$description = 'piNen released Codex model list only; local coordinator FYI.'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$git = (Get-Command git.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$hostFile = Join-Path $PSScriptRoot 'model-autocheck-host.cjs'
# Resolve WinGet links, junction spelling and executable paths exactly as Node will for the check.
function Get-Physical([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw 'Missing required path binding.' }
    $p = & $node -p "require('node:fs').realpathSync.native(process.argv[1])" -- $Path
    if ($LASTEXITCODE -ne 0 -or @($p).Count -ne 1 -or $p -match '["\r\n]') { throw 'Invalid path binding.' }
    return $p
}
$node = Get-Physical $node
$hostFile = Get-Physical $hostFile
$workDir = Split-Path $hostFile -Parent
$config = [ordered]@{ version = 1; role = $Role.ToLowerInvariant(); machine = (& $node -p "require('node:os').hostname()");
    node = $node; git = (Get-Physical $git) }
if ($Role -eq 'pc1') {
    $config.gitleaks = Get-Physical (Get-Command gitleaks.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $config.gh = Get-Physical (Get-Command gh.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $config.cli = Get-Physical $env:PI_CLI_PATH
    $config.sharedLogin = Get-Physical $env:PI_SHARED_LOGIN_DIR
}
$inboxArgs = @($hostFile, $env:USERPROFILE)
if ($PSBoundParameters.ContainsKey('Inbox')) { $inboxArgs += $Inbox }
$resolvedInbox = & $node -e "try { const [host, home, override] = process.argv.slice(1); console.log(require(host).resolveInbox(home, override)); } catch (e) { console.error(e.message.startsWith('HOST_INBOX_') ? e.message : 'HOST_INBOX_UNAVAILABLE'); process.exitCode = 1; }" -- @inboxArgs
if ($LASTEXITCODE -ne 0 -or @($resolvedInbox).Count -ne 1) { throw 'Coordinator inbox preflight failed.' }
if ($PSBoundParameters.ContainsKey('Inbox')) { $config.inbox = $resolvedInbox }
$time = if ($Role -eq 'pc1') { '02:20' } else { '03:10' }
$at = [datetime]::Today.Add([timespan]::ParseExact($time, 'hh\:mm', [Globalization.CultureInfo]::InvariantCulture))
if ($at -le [datetime]::Now) { $at = $at.AddDays(1) }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$user = $identity.Name
$arguments = '"' + $hostFile + '" --nightly ' + $Role.ToLowerInvariant()
$action = New-ScheduledTaskAction -Execute $node -Argument $arguments -WorkingDirectory $workDir
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([timespan]::FromMinutes(20)) -StartWhenAvailable
$trigger = New-ScheduledTaskTrigger -Daily -At $at
if (!$Register) {
    [ordered]@{ name = $taskName; role = $Role; time = $time; action = $action.Arguments; executable = $action.Execute;
        logon = [string]$principal.LogonType; overlap = [string]$settings.MultipleInstances; inbox = $resolvedInbox; register = $false } | ConvertTo-Json -Compress
    return
}
$existing = @(Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -eq $taskName)
if ($existing.Count) { throw "Task name already exists; reconcile rather than replacing it: $taskName" }
$state = Join-Path $env:LOCALAPPDATA 'piNen\model-autocheck'
$parent = Split-Path $state -Parent
if (!(Test-Path -LiteralPath $parent -PathType Container)) { [void][IO.Directory]::CreateDirectory($parent) }
if ((Get-Physical $parent) -cne $parent) { throw 'Nonphysical state parent.' }
[void][IO.Directory]::CreateDirectory($state)
if ((Get-Physical $state) -cne $state) { throw 'Nonphysical state directory.' }
$configPath = Join-Path $state 'config.json'
$data = [Text.UTF8Encoding]::new($false).GetBytes(($config | ConvertTo-Json -Compress) + "`n")
if (Test-Path -LiteralPath $configPath) {
    # A prior partly completed setup can supply the exact existing binding.
    if ((Get-Physical $configPath) -cne $configPath -or [Convert]::ToBase64String([IO.File]::ReadAllBytes($configPath)) -cne [Convert]::ToBase64String($data)) {
        throw 'An existing binding differs; reconcile it before registering.'
    }
} else {
    $stream = [IO.File]::Open($configPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($data, 0, $data.Length); $stream.Flush($true) } finally { $stream.Dispose() }
}
& $node $hostFile --check-bindings
if ($LASTEXITCODE -ne 0) { throw 'Binding check failed; task not registered.' }
$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $description
[void](Register-ScheduledTask -TaskName $taskName -TaskPath '\' -InputObject $task)
$current = Get-ScheduledTask -TaskName $taskName -TaskPath '\'
# The cmdlet may strip the machine qualifier from UserId. Compare the authoritative SID in exported XML.
[xml]$xml = Export-ScheduledTask -TaskName $taskName -TaskPath '\'
if ($current.Actions.Count -ne 1 -or $current.Actions[0].Execute -ne $node -or $current.Actions[0].Arguments -cne $arguments -or
    $current.Actions[0].WorkingDirectory -ne $workDir -or $xml.Task.Principals.Principal.UserId -cne $identity.User.Value -or
    [string]$current.Principal.LogonType -ne 'Interactive' -or [string]$current.Principal.RunLevel -ne 'Limited' -or
    [string]$current.Settings.MultipleInstances -ne 'IgnoreNew' -or $current.Triggers.Count -ne 1 -or
    $xml.Task.Triggers.CalendarTrigger.ScheduleByDay.DaysInterval -ne '1' -or
    ([datetime]$current.Triggers[0].StartBoundary).ToString('HH:mm') -ne $time) {
    throw 'Task registration readback disagreed. Inspect before taking any further action.'
}
[ordered]@{ name = $taskName; role = $Role; time = $time; state = [string]$current.State; registered = $true } | ConvertTo-Json -Compress
