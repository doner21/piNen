'use strict';
// Public interpreted helper. Import is inert. Children are hidden, shell:false,
// NONAUTH allowlisted environments, exclusive external files, natural closure.
const fs=require('node:fs/promises');
const {watch}=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const powershell='C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
// Static CODE; target DATA is read only from our exclusively created input.
// No Add-Type/native compilation, window-title matching, typing or force close.
const UI=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
function Result($state,$capture) { @{state=$state;capture=$capture} | ConvertTo-Json -Depth 8 -Compress }
function RuntimeID($e) { return (($e.GetRuntimeId() | ForEach-Object { [string]$_ }) -join ',') }
function Inspect($d) {
 $c=$d.capture
 $windows=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
 $matches=@($windows | Where-Object { [long]$_.Current.NativeWindowHandle -eq [long]$c.hwnd })
 if ($matches.Count -eq 0) { return @{state='gone'} }
 if ($matches.Count -ne 1) { return @{state='unknown'} }
 $root=$matches[0]
 if ($root.Current.ClassName -ne 'CASCADIA_HOSTING_WINDOW_CLASS' -or $root.Current.ProcessId -ne $c.terminalPid) { return @{state='unknown'} }
 $p=Get-Process -Id $c.terminalPid -ErrorAction Stop
 if ([string]$p.StartTime.ToUniversalTime().ToFileTimeUtc() -ne [string]$c.terminalBirth) { return @{state='unknown'} }
 $cond=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::TabItem)
 $tabs=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
 # Single-tab only: a selected tab in a multi-tab window is NOT target identity.
 if ($tabs.Count -ne 1) { return @{state='unknown'} }
 $paneCondition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty,'TermControl')
 if ($root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$paneCondition).Count -ne 1) { return @{state='unknown'} }
 $tab=$tabs.Item(0)
 if (-not $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { return @{state='unknown'} }
 $buttons=$tab.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
 $close=@($buttons | Where-Object { $_.Current.AutomationId -eq 'CloseButton' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
 if ($close.Count -ne 1 -or -not $close[0].Current.IsEnabled -or $close[0].Current.IsOffscreen) { return @{state='unknown'} }
 $tabID=RuntimeID $tab; $buttonID=RuntimeID $close[0]
 if ($d.action -ne 'capture' -and ($tabID -ne ($c.tab -join ',') -or $buttonID -ne ($c.button -join ','))) { return @{state='changed'} }
 return @{state='same';tab=$tab;button=$close[0];tabID=$tabID;buttonID=$buttonID}
}
try {
 $d=Get-Content -LiteralPath $env:PI_TAB_INPUT -Raw | ConvertFrom-Json
 $r=Inspect $d
 if ($d.action -eq 'capture' -and $r.state -eq 'same') {
  $d.capture | Add-Member -NotePropertyName tab -NotePropertyValue @($r.tabID.Split(',') | ForEach-Object { [int]$_ })
  $d.capture | Add-Member -NotePropertyName button -NotePropertyValue @($r.buttonID.Split(',') | ForEach-Object { [int]$_ })
  Result 'same' $d.capture
 } elseif ($d.action -eq 'close' -and $r.state -eq 'same') {
  # Resolve the exact current selection and CloseButton again just before Invoke.
  $r=Inspect $d
  if ($r.state -ne 'same') { Result 'unknown' $null }
  else {
   $r.button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
   try { $after=Inspect $d; if ($after.state -eq 'gone') { Result 'gone' $null } else { Result 'unknown' $null } }
   catch [System.Windows.Automation.ElementNotAvailableException] { Result 'gone' $null }
  }
 } else { Result $r.state $d.capture }
} catch { Result 'unknown' $null }
`;
function inside(a,b) { const r=path.relative(a,b);return !r || !path.isAbsolute(r) && r!=='..' && !r.startsWith('..'+path.sep); }
async function scratch() {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-normal-tab-'));
 if(inside(process.cwd(),dir) || inside(dir,process.cwd()) || await fs.realpath(dir)!==dir) throw Error('External canonical tab scratch required');
 for(let p=dir;;p=path.dirname(p)){const st=await fs.lstat(p);if(st.isSymbolicLink() || !st.isDirectory()) throw Error('Tab scratch alias');if(path.dirname(p)===p)break;}
 return dir;
}
function env(dir,input) {
 if(!path.isAbsolute(process.env.LOCALAPPDATA||'')) throw Error('Normal tab helper unsupported');
 return {SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows',ProgramFiles:'C:\\Program Files',LOCALAPPDATA:process.env.LOCALAPPDATA,
  PATH:'C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
  TEMP:dir,TMP:dir,PSModuleAnalysisCachePath:path.join(dir,'module-cache'),PI_TAB_INPUT:input,PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1'};
}
const observers=new Set();let closing=false;
function child(exe,args,dir,input,output,controlled=false) {
 const processChild=spawn(exe,args,{cwd:dir,windowsHide:true,shell:false,env:env(dir,input),stdio:[controlled?'pipe':'ignore',output.fd,'ignore']});
 processChild.stdin?.on('error',()=>{});
 const done=new Promise(resolve=>{let failed=false;processChild.once('error',()=>{failed=true;});processChild.once('close',(code,signal)=>resolve(!failed&&code===0&&signal===null));});
 done.cancel=()=>processChild.stdin?.end(); // Own observer's EOF, never a target signal.
 return done;
}
async function close() { closing=true;const pending=[...observers];for(const o of pending)o.cancel();await Promise.all(pending.map(o=>o.done)); }
async function result(output) {
 const size=(await output.stat()).size;if(size<2 || size>16384) throw Error('Tab result unavailable');
 const bytes=Buffer.alloc(size);if((await output.read(bytes,0,size,0)).bytesRead!==size) throw Error('Tab result incomplete');return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
}
async function ui(action,capture,current=()=>true) {
 let dir,output;
 try {
  if(closing || process.platform!=='win32' || !current()) return {state:'unknown'};
  dir=await scratch();const input=path.join(dir,'input.json');output=await fs.open(path.join(dir,'result.json'),'wx+',0o600);
  await fs.writeFile(input,JSON.stringify({action,capture}),{flag:'wx',mode:0o600});
  if(closing || !current()) return {state:'unknown'};
  const ok=await child(powershell,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(UI,'utf16le').toString('base64')],dir,input,output);
  return ok?await result(output):{state:'unknown'};
 } catch { return {state:'unknown'}; }
 finally {await output?.close().catch(()=>{});if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
async function pythonLauncher() {
 for(const file of [path.join(os.userInfo().homedir,'AppData','Local','Programs','Python','Launcher','py.exe'),'C:\\Windows\\py.exe']) {
  try {const st=await fs.lstat(file);if(st.isFile()&&!st.isSymbolicLink()&&await fs.realpath(file)===file)return file;} catch {}
 }
 throw Error('Python 3 launcher unavailable');
}
async function capture(pid) {
 if(closing || process.platform!=='win32' || !Number.isSafeInteger(pid) || pid<=0) return null;
 let dir,output,watcher,closed,observer;
 try {
  dir=await scratch();const initial=path.join(dir,'capture.json'),input=path.join(dir,'input.json');
  output=await fs.open(path.join(dir,'result.json'),'wx+',0o600);
  await fs.writeFile(input,JSON.stringify({pid,captureFile:initial}),{flag:'wx',mode:0o600});
  let resolveInitial;
  const observed=new Promise(resolve=>{resolveInitial=resolve;});
  const check=async()=>{try{resolveInitial(JSON.parse(await fs.readFile(initial,'utf8')));}catch(error){if(error.code!=='ENOENT')resolveInitial(null);}};
  watcher=watch(dir,()=>{void check();});watcher.on('error',()=>resolveInitial(null));
  // The Python child retains the original process HANDLE through natural exit.
  // No later Get-Process/PID-absence assertion is promoted to exit evidence.
  const python=await pythonLauncher();
  if(closing) throw Error('Observer owner stopped');
  observer=child(python,['-3','-I','-B',path.join(__dirname,'normal-tab-close.py'),input],dir,input,output,true);
  closed=observer.then(async ok=>{
   resolveInitial(null);let value={status:'unknown'};
   try{if(ok)value=await result(output);}catch{}
   finally{watcher?.close();await output.close().catch(()=>{});await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
   return value;
  });
  const owned={cancel:observer.cancel,done:closed};observers.add(owned);void closed.then(()=>observers.delete(owned));
  void check();const identity=await observed;watcher.close();watcher=undefined;
  if(!identity || identity.pid!==pid || !/^\d+$/.test(identity.birth||'') || !/^\d+$/.test(identity.hwnd||'')) {observer.cancel();await closed;return null;}
  const inspected=await ui('capture',identity);
  if(inspected.state!=='same' || !Array.isArray(inspected.capture?.tab) || !Array.isArray(inspected.capture?.button)) {observer.cancel();await closed;return null;}
  const c={...inspected.capture,exitState:'live',exited:closed};
  // If natural exit raced UI capture, no live-owning receipt can authorize this
  // capture. The router's generation-bound capture acknowledgement also checks.
  void closed.then(value=>{c.exitState=value.status==='exited'&&value.birth===c.birth?'exited':'unknown';});
  return c;
 } catch {
  watcher?.close();
  // Close our observer's input; it releases handles without touching the target.
  observer?.cancel();if(closed)await closed;
  if(!closed){await output?.close().catch(()=>{});if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
  return null;
 }
}
function state(capture) {return capture?.exitState==='exited'?'exited':capture?.exitState==='live'?'live':'unknown';}
async function finishCaptured(capture,current,deps={inspect:c=>ui('inspect',c,current),invoke:async c=>(await ui('close',c,current)).state}) {
 if(!current()) return 'cancelled';
 const before=await deps.inspect(capture);
 if(!current()) return 'cancelled';
 if(before?.state==='gone') return 'gone';
 if(before?.state!=='same' || JSON.stringify(before.capture)!==JSON.stringify(capture)) return 'unknown';
 if(!current()) return 'cancelled';
 return await deps.invoke(capture)==='gone'?'closed':'unknown';
}
async function finish(capture,current) {
 if(!capture || !current()) return 'cancelled';
 const exited=await capture.exited;
 if(!current()) return 'cancelled';
 if(exited?.status!=='exited' || exited.birth!==capture.birth) return 'unknown';
 const {exitState,exited:ignored,...identity}=capture;
 return finishCaptured(identity,current);
}
module.exports={capture,state,finish,finishCaptured,close,pythonLauncher};
