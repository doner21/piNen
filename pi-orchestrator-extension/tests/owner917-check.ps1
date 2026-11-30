# Read-only candidate check launcher. Use a NEW reviewer-owned external Output per Test.
param(
 [Parameter(Mandatory=$true)][string]$Source,
 [Parameter(Mandatory=$true)][string]$Candidate,
 [Parameter(Mandatory=$true)][string]$Output,
 [Parameter(Mandatory=$true)][ValidateSet('observer','fence','source','chain','collector')][string]$Test,
 [string]$Baseline
)
$ErrorActionPreference='Stop'
function Physical([string]$p){
 if($p -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($p) -cne $p -or $p -match '[\x00-\x1f"<>|?*]'){throw 'CANONICAL_ABSOLUTE_REQUIRED'}
 if($p.Substring(3) -match '[:~]|[. ](?:\\|$)|(?:^|\\)(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\\|$|\.)'){throw 'UNSAFE_PATH_FORM'}
 $at=$p
 while($true){if(([IO.File]::GetAttributes($at) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'LINK_REFUSED'};$parent=[IO.Directory]::GetParent($at);if($null -eq $parent){break};$at=$parent.FullName}
 return $p
}
$Source=Physical $Source;$Candidate=Physical $Candidate
if($Baseline){if($Test -ne 'collector'){throw 'BASELINE_COLLECTOR_ONLY'};$Baseline=Physical $Baseline}
if($Output.Length -lt 4 -or $Output.Substring(3) -match '[:~]|[. ](?:\\|$)|(?:^|\\)(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\\|$|\.)' -or $Output -match '[\x00-\x1f"<>|?*]'){throw 'UNSAFE_OUTPUT_FORM'}
$parent=Physical ([IO.Path]::GetDirectoryName($Output))
if([IO.Path]::GetFullPath($Output) -cne $Output -or $Output -notmatch '^[A-Za-z]:\\' -or (Test-Path -LiteralPath $Output)){throw 'NEW_ABSOLUTE_OUTPUT_REQUIRED'}
foreach($root in @($Source,$Candidate)+@($Baseline | Where-Object {$_})){ 
 if($Output.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or $root.StartsWith($Output+'\',[StringComparison]::OrdinalIgnoreCase) -or $root -ieq $Output){throw 'EXTERNAL_DISJOINT_REQUIRED'}
}
$testRoot=Join-Path $Candidate 'pi-orchestrator-extension\tests'
$file=Physical (Join-Path $testRoot ('owner917-'+$Test+'-check.cjs'))
$fixture=Physical (Join-Path $testRoot 'owner917-benign-node.cjs')
$node=Physical 'C:\Program Files\nodejs\node.exe'
[IO.Directory]::CreateDirectory($Output)|Out-Null
$null=Physical $Output
$launch=Join-Path $Output 'launch';[IO.Directory]::CreateDirectory($launch)|Out-Null
foreach($n in @('home','appdata','temp','cache')){[IO.Directory]::CreateDirectory((Join-Path $launch $n))|Out-Null}
$result=Join-Path $Output 'result'
$argv=@($file)
if($Test -eq 'fence'){$argv+=@($result)}elseif($Test -eq 'observer'){$argv+=@($Source,$Candidate,$result,$fixture)}else{$argv+=@($Source,$Candidate,$result)}
if($Baseline){$argv+=@($Baseline)}
$si=New-Object Diagnostics.ProcessStartInfo
$si.FileName=$node;$si.Arguments=($argv|ForEach-Object{'"'+$_+'"'}) -join ' '
$si.WorkingDirectory=$Output;$si.UseShellExecute=$false;$si.CreateNoWindow=$true
$si.RedirectStandardInput=$true;$si.RedirectStandardOutput=$true;$si.RedirectStandardError=$true
$si.EnvironmentVariables.Clear()
$envs=@{SystemRoot='C:\Windows';WINDIR='C:\Windows';COMSPEC='C:\Windows\System32\cmd.exe';ProgramFiles='C:\Program Files';'ProgramFiles(x86)'='C:\Program Files (x86)';LOCALAPPDATA='C:\Users\you\AppData\Local';HOME=(Join-Path $launch 'home');USERPROFILE=(Join-Path $launch 'home');APPDATA=(Join-Path $launch 'appdata');TEMP=(Join-Path $launch 'temp');TMP=(Join-Path $launch 'temp');TMPDIR=(Join-Path $launch 'temp');XDG_CACHE_HOME=(Join-Path $launch 'cache');PSModuleAnalysisCachePath=(Join-Path $launch 'cache\ps-analysis');PATH='C:\Program Files\nodejs;C:\Windows\System32;C:\Windows;C:\Program Files\Git\bin;C:\Program Files\Git\cmd';LANG='en_US.UTF-8';LC_ALL='en_US.UTF-8'}
foreach($key in $envs.Keys){$si.EnvironmentVariables[$key]=$envs[$key]}
$utf8=New-Object Text.UTF8Encoding($false)
# Claim exclusive noninherited publication descriptors BEFORE child creation.
$outFile=[IO.File]::Open((Join-Path $launch 'stdout.txt'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
$errFile=[IO.File]::Open((Join-Path $launch 'stderr.txt'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
$receipt=[IO.File]::Open((Join-Path $launch 'closure.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
$p=New-Object Diagnostics.Process;$p.StartInfo=$si
try{
 $started=$p.Start();$id=$p.Id;$birth=$p.StartTime.ToUniversalTime().ToString('o')
 $p.StandardInput.Close();$out=$p.StandardOutput.ReadToEndAsync();$err=$p.StandardError.ReadToEndAsync()
 $p.WaitForExit();$code=$p.ExitCode
 $b=$utf8.GetBytes($out.GetAwaiter().GetResult());$outFile.Write($b,0,$b.Length)
 $b=$utf8.GetBytes($err.GetAwaiter().GetResult());$errFile.Write($b,0,$b.Length)
 $facts=@{test=$Test;started=$started;pid=$id;birth=$birth;closecode=$code;joined=$true;stdinClosed=$true;stdoutDrained=$out.IsCompleted;stderrDrained=$err.IsCompleted;hidden=$true;nonAuth=$true;launcherPid=$PID;launcherBirth=([Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime().ToString('o'))}
 $b=$utf8.GetBytes(($facts|ConvertTo-Json));$receipt.Write($b,0,$b.Length)
}finally{$p.Dispose();$outFile.Dispose();$errFile.Dispose();$receipt.Dispose()}
Write-Output $Output
# Consume the actual result files plus launch closure; shell/wrapper0 is never test PASS.
