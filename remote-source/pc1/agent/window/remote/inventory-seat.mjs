// Display evidence only. The installed interactive registry owns a zero-data
// pipe for this exact selection. Old chat/retire listeners already expose a
// generation-specific pipe. Never inspect command lines or process memory.
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {chatTarget} from './window-chat-local.mjs';
import {inventoryIdentity} from './inventory-identity.mjs';
const stamp=b=>createHash('sha256').update(JSON.stringify([b.pid,b.started,b.window,b.generation,b.id])).digest('base64url');
export function advertise(b){
  if(process.platform!=='win32'||b.pid!==process.pid||process.release.name!=='node')return;
  const server=createServer(s=>{
    s.unref();s.on('error',()=>s.destroy());s.setTimeout(500,()=>s.destroy());
    s.once('data',()=>s.destroy());
  });
  server.maxConnections=4;
  server.on('error',()=>server.close());server.unref();
  server.listen('\\\\.\\pipe\\piNen-tui-'+stamp(b));
  return ()=>server.close();
}
// The process probe reports Windows creation, while the registry records
// Node's slightly later performance.timeOrigin. Require a short startup
// interval AND the Windows-reported owner of the exact Pi listener.
export function consistent(b,born){return Number.isSafeInteger(born)&&born>0&&born<=b.started&&b.started-born<=5000;}
const script=String.raw`$ErrorActionPreference='Stop'
${inventoryIdentity}
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class InventorySeat {
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool GetNamedPipeServerProcessId(SafePipeHandle h,out uint pid);
}
'@
while ($null -ne ($line=[Console]::ReadLine())) {
 if ($line -cnotmatch '\A[0-9]+:(?:[0-9]+,[0-9]+,[A-Za-z0-9_-]{43},(?:[A-Za-z0-9_-]{43}|-);)+\z') {throw 'invalid'}
 $n,$items=$line.Split(':');$bits=''
 foreach ($item in $items.TrimEnd(';').Split(';')) {
  $expected,$birth,$tag,$old=$item.Split(',');$hit='0';$p=$null
  try {
   $p=[PinenInventoryIdentity]::Match([int]$expected,[long]$birth)
   if ($null -ne $p) {
    $names=@('piNen-tui-'+$tag);if ($old -ne '-') {$names+=('piNen-chat-'+$old)}
    foreach ($name in $names) {
     $s=[IO.Pipes.NamedPipeClientStream]::new('.', $name,[IO.Pipes.PipeDirection]::InOut,[IO.Pipes.PipeOptions]::Asynchronous,[Security.Principal.TokenImpersonationLevel]::Identification)
     try {
      $s.Connect(0);[uint32]$owner=0
      if ([InventorySeat]::GetNamedPipeServerProcessId($s.SafePipeHandle,[ref]$owner) -and $owner -eq [uint32]$expected -and [PinenInventoryIdentity]::Live($p)) {$hit='1'}
      break
     } catch [TimeoutException] {} finally {$s.Dispose()}
    }
   }
  } catch {} finally {if ($null -ne $p) {$p.Dispose()}}
  $bits+=$hit
 }
 [Console]::WriteLine($n+':'+$bits)
}`;
export function seatProbe(){
  let state,closed=false,sequence=0;
  function open(){
    const cwd='C:\\Windows\\System32',root='C:\\Windows';
    const child=spawn(cwd+'\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
      {cwd,windowsHide:true,shell:false,env:{SystemRoot:root,WINDIR:root,TEMP:process.env.TEMP,TMP:process.env.TMP,PATH:cwd},stdio:['pipe','pipe','pipe']});
    child.unref();for(const stream of [child.stdin,child.stdout,child.stderr])stream.unref?.();
    const s={child};let buf='';
    function stop(){if(state!==s)return;state=undefined;child.stdin.end();s.done?.('');}
    s.stop=stop;
    for(const stream of [child,child.stdin,child.stdout,child.stderr])stream.on('error',stop);
    child.once('close',stop);child.stderr.on('data',stop);
    child.stdout.on('data',x=>{
      if(state!==s||!s.done)return stop();buf+=x.toString('ascii');
      if(buf.length>1100)return stop();if(!buf.includes('\n'))return;
      const line=buf;buf='';if(!/^\d+:[01]+\r?\n$/.test(line))return stop();s.done(line.trimEnd());
    });return s;
  }
  return {async verify(rows,starts){
    const confirmed=new Set(),items=rows.filter(b=>consistent(b,starts.get(b.pid)));
    if(!items.length)return confirmed;
    if(closed||items.length>1000||state?.done||process.platform!=='win32')return null;
    const s=state??=open(),n=++sequence;
    const bits=await new Promise(resolve=>{
      const timer=setTimeout(s.stop,5000);
      s.done=line=>{clearTimeout(timer);s.done=null;resolve(line.startsWith(n+':')?line.slice(String(n).length+1):'');};
      try{s.child.stdin.write(n+':'+items.map(b=>[b.pid,starts.get(b.pid),stamp(b),b.chat||b.watch?chatTarget(b):'-'].join(',')+';').join('')+'\n');}catch{s.stop();}
    });
    if(closed||bits.length!==items.length)return null;
    items.forEach((b,i)=>{if(bits[i]==='1')confirmed.add(b);});
    return confirmed;
  },close(){closed=true;state?.stop();}};
}
