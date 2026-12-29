'use strict';
// Installer-owned, one enrolled PC host. The installed window/remote directory
// carries the phase2 PC-side modules. remote-profile.cjs reads the fixed,
// installer-owned window/remote-pc.json and binds the local CNG signer and
// authenticated per-launch transport. There is no caller-selected profile.
// Local, per-instance shutdown only. No general commands, network listener,
// profile selection or child control. Same trust boundary as the installed code.
function listenForStop(shutdown) {
 const fs=require('node:fs'), {randomUUID}=require('node:crypto');
 const ticket=require('node:path').join(__dirname,`.phone-host-${process.pid}.ticket`);
 const nonce=randomUUID(), request=ticket+'.'+nonce+'.stop';
 try { fs.writeFileSync(ticket,nonce,{flag:'wx',mode:0o600}); }
 catch { console.error('Host refresh unavailable.'); return ()=>{}; }
 function matches(file) {
  try {
   const s=fs.lstatSync(file);
   return s.isFile()&&s.nlink===1&&s.size===36&&fs.readFileSync(file,'utf8')===nonce;
  } catch { return false; }
 }
 const timer=setInterval(()=>{
  if(!matches(request)||!matches(ticket))return;
  shutdown();
  try { fs.writeFileSync(request+'.ack',nonce,{flag:'wx',mode:0o600}); } catch {}
 },250);
 return ()=>{
  clearInterval(timer);
  try { if(matches(ticket))fs.unlinkSync(ticket); } catch {}
 };
}
async function main() {
 const { startManagedLaunchPc } = require('./remote/managed-launcher.mjs');
 const windows = require('./window.cjs');
 const { loadPcProfile } = require('./remote/remote-profile.cjs');
 const profile = await loadPcProfile(windows);
 const stop = startManagedLaunchPc(profile, windows);
 let stopped=false;
 const shutdown = () => {
  if(stopped)return;
  stopped=true;cancel();clearInterval(keepAlive);stop();
 };
 // Retries are unref'ed inside the reusable connector. The launcher host owns
 // keeping that connector alive until its own shutdown, even while offline.
 const keepAlive = setInterval(() => {}, 60_000);
 const cancel=listenForStop(shutdown);
 process.once('SIGINT', shutdown);
 process.once('SIGTERM', shutdown);
}
if (require.main === module) void main().catch(() => {
 console.error('Managed Remote PC host unavailable.');
 process.exitCode = 1;
});
