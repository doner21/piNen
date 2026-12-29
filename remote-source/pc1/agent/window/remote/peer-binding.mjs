// Only public keys travel on the bootstrap pipe. Both open server handles
// must belong to the exact registered process. Never trust a file for a key.
import {createECDH,createHash,hkdfSync} from 'node:crypto';
import {execFile} from 'node:child_process';
import net from 'node:net';
import {chatTarget,counterMs} from './window-chat-local.mjs';
const FAILURE_MS=45000;
const code=`$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class PeerPipeOwner {
 [DllImport("kernel32.dll",SetLastError=true)]
 public static extern bool GetNamedPipeServerProcessId(SafePipeHandle h, out uint pid);
}
'@
function Open-Local([string]$name){
 $p=[IO.Pipes.NamedPipeClientStream]::new('.', $name,[IO.Pipes.PipeDirection]::InOut,[IO.Pipes.PipeOptions]::Asynchronous,[Security.Principal.TokenImpersonationLevel]::Identification)
 try {
  $p.Connect(500);[uint32]$owner=0
  if(![PeerPipeOwner]::GetNamedPipeServerProcessId($p.SafePipeHandle,[ref]$owner) -or $owner -ne [uint32]$env:PEER_EXPECT){throw 'wrong owner'}
  return $p
 }catch{$p.Dispose();throw}
}
$window=Open-Local ('piNen-chat-'+$env:PEER_TARGET)
try{
 $seat=Open-Local ('piNen-peer-bind-'+$env:PEER_TARGET)
 try{
  $bytes=New-Object byte[] 87;$n=0
  while($n -lt 87){$t=$seat.ReadAsync($bytes,$n,87-$n);if(!$t.Wait(900) -or $t.Result -eq 0){throw 'unavailable'};$n+=$t.Result}
  [Console]::Write([Text.Encoding]::ASCII.GetString($bytes))
 }finally{$seat.Dispose()}
}finally{$window.Dispose()}`;
const identity=r=>createHash('sha256').update(JSON.stringify(['peer-seat-v2',r.pid,r.window,r.generation,r.id,r.sessionFile,r.cwd])).digest();
const pub=k=>k.getPublicKey('base64url','compressed');
const generate=()=>{const key=createECDH('prime256v1');key.generateKeys();return key;};
function derive(privateKey,other,row,host){
 if(!/^[\w-]{44}$/.test(other))return null;
 const shared=privateKey.computeSecret(Buffer.from(other,'base64url'));
 try{return Buffer.from(hkdfSync('sha256',shared,identity(row),'pinen-seat-v2:'+host,32));}finally{shared.fill(0);}
}
export function windowBinding(row){
 if(row.pid!==process.pid)throw Error('Peer process mismatch');
 const key=generate(),value=identity(row).toString('base64url')+pub(key);
 const server=net.createServer(s=>{s.on('error',()=>s.destroy());s.end(value);});
 server.on('error',()=>server.close());server.listen('\\\\.\\pipe\\piNen-peer-bind-'+chatTarget(row));server.unref();
 return {secret(host){try{return derive(key,host,row,host);}catch{return null;}},close(){server.close();}};
}
function observe(row){
 const root=process.env.SystemRoot??process.env.SYSTEMROOT;
 if(process.platform!=='win32'||!/^C:\\Windows$/i.test(root)||!Number.isSafeInteger(row.pid)||row.pid<1)return;
 return new Promise(resolve=>{
  const env={SystemRoot:root,WINDIR:root,TEMP:process.env.TEMP,TMP:process.env.TMP,PATH:root+'\\System32',PEER_EXPECT:String(row.pid),PEER_TARGET:chatTarget(row)};
  execFile(root+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',code],{env,windowsHide:true,timeout:4800,maxBuffer:4096,encoding:'utf8'},(err,v)=>resolve(!err&&v?.length===87&&v.startsWith(identity(row).toString('base64url'))?v.slice(43):null));
 });
}
export function hostBinding(){
 let key=generate();const host=pub(key),pins=new Map(),cooling=new Map();
 return {host,async bind(row,active){
   const target=chatTarget(row),tag=identity(row).toString('base64url');
   if(!key||!active())return;
   if(!pins.has(target)){
     const now=counterMs();
     if(cooling.get(target)>now)return;
     for(const [id,end] of cooling)if(end<=now)cooling.delete(id);
     if(pins.size+cooling.size>=1000)return;
     // Share one observation. A failed helper or malformed result cools this
     // target from completion, not launch. No timer or deferred retry.
     const pending=Promise.resolve().then(()=>key&&observe(row)).then(other=>{
       const secret=other&&key&&derive(key,other,row,host);
       if(secret)return {host,tag,secret};
     }).catch(()=>undefined).then(pin=>{
       if(!pin&&key){pins.delete(target);cooling.set(target,counterMs()+FAILURE_MS);}
       return pin;
     });pins.set(target,pending);
   }
   const v=await pins.get(target);if(key&&active()&&v?.tag===tag&&v.secret)return v;
 },close(){key=null;for(const p of pins.values())void p.then(v=>v?.secret.fill(0));pins.clear();cooling.clear();}};
}
