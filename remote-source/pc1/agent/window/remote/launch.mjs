// Inert on import. A selected, locally enabled Windows window uses a separate
// non-exportable CNG device identity. No conversation data reaches this signer.
import { spawn } from 'node:child_process';
import { canonicalPath } from './gate.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const signerScript = fileURLToPath(new URL('./device.ps1', import.meta.url));
const systemKeys = ['SystemRoot', 'WINDIR', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE',
  'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'PATH'];

export function deviceSigner(pwsh, scratch) {
  if (!canonicalPath(pwsh, 'file') || !/[\\/]pwsh\.exe$/i.test(pwsh) || !canonicalPath(scratch, 'directory')) {
    throw new Error('signer configuration');
  }
  const env = Object.fromEntries(systemKeys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  Object.assign(env, { TEMP: scratch, TMP: scratch, PSModuleAnalysisCachePath: join(scratch, 'module-cache') });
  const sign = (text) => new Promise((resolve, reject) => {
    if (typeof text !== 'string' || text.length > 512 || /[\r\n]/.test(text)) { reject(new Error('proof input')); return; }
    const child = spawn(pwsh, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', signerScript, '-Mode', 'Sign'], {
      cwd: scratch, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let output = '';
    let failed = false;
    // The bridge waits for close before retrying; put a deadline on this
    // owned child so a stalled signer won't indefinitely fence later dials.
    const deadline = setTimeout(() => { failed = true; try { child.kill(); } catch {} }, 20_000);
    deadline.unref();
    child.once('error', () => { failed = true; });
    child.stdin.on('error', () => { failed = true; });
    child.stdout.on('error', () => { failed = true; });
    child.stdout.on('data', (chunk) => {
      if (failed || output.length + chunk.length > 342) { failed = true; output = ''; return; }
      output += chunk.toString('latin1');
    });
    child.once('close', (code, signal) => {
      clearTimeout(deadline);
      if (failed || code !== 0 || signal !== null || !/^[A-Za-z0-9_-]{342}$/.test(output)) reject(new Error('signer unavailable'));
      else resolve(output);
    });
    child.stdin.end(`${text}\n`);
  });
  // Each live host link owns its own FIFO. No listener, global broker,
  // proof cache, or retry of an interrupted request.
  sign.chatLane = () => signingLane(pwsh,scratch,env,'Chat');
  // Each channel accepts only its own existing proof format.
  sign.inventoryLane = () => signingLane(pwsh,scratch,env,'Inventory');
  sign.peerLane = () => signingLane(pwsh,scratch,env,'Peer');
  return sign;
}

function signingLane(pwsh,cwd,env,mode){
  const persistent=mode!=='Chat';
  let active,closed=false,retired=Promise.resolve(),peerDraining=false;
  function open(){
    const child=spawn(pwsh,['-NoLogo','-NoProfile','-NonInteractive','-File',signerScript,'-Mode',mode],{
      cwd,env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
    const lane={child,queue:[]};let buffer='';
    function stop(fault=true){
      if(active!==lane)return;
      active=null;clearTimeout(lane.idle);
      if(mode==='Peer')peerDraining=true;
      for(const row of lane.queue.splice(0)){clearTimeout(row.deadline);row.reject(Error('chat signer unavailable'));}
      child.stdin.end();
      if(fault)try{child.kill();}catch{}
    }
    lane.stop=stop;
    for(const s of [child,child.stdin,child.stdout])s.on('error',()=>stop());
    retired=new Promise(resolve=>child.once('close',()=>{stop(false);peerDraining=false;resolve();}));
    child.stdout.on('data',chunk=>{
      if(active!==lane)return;
      buffer+=chunk.toString('latin1');
      while(buffer.includes('\n')){
        const cut=buffer.indexOf('\n'),sig=buffer.slice(0,cut).replace(/\r$/,'');buffer=buffer.slice(cut+1);
        if(!lane.queue.length||!/^[-_a-zA-Z0-9]{342}$/.test(sig))return stop();
        const row=lane.queue.shift();clearTimeout(row.deadline);row.resolve(sig);
      }
      if(buffer.length>343||(!lane.queue.length&&buffer))return stop();
      if(!persistent&&!lane.queue.length)lane.idle=setTimeout(()=>stop(false),15000);
    });
    return lane;
  }
  const allowed=mode==='Peer'?/^\["pinen-peer-proof-v1","[a-zA-Z0-9_-]{43}"\](?![\s\S])/:mode==='Inventory'?
    /^\["pinen-inventory-proof-v1","[a-zA-Z0-9_-]{43}"\]$/:/^\["pinen-window-(?:chat-answer|change)-v1","[a-zA-Z0-9_-]{43}"\]$/;
  return {warm(){if(persistent&&!closed&&!peerDraining)active??=open();},sign(text){
    return new Promise((resolve,reject)=>{
      if(closed||typeof text!=='string'||!allowed.test(text))throw Error('proof input');
      if(peerDraining)throw Error('peer signer unavailable');
      const lane=active??=open();
      if(lane.queue.length>=8)throw Error('chat proof capacity');
      clearTimeout(lane.idle);
      lane.queue.push({resolve,reject,deadline:setTimeout(()=>lane.stop(),7500)});
      try{lane.child.stdin.write(text+'\n');}catch{lane.stop();}
    });
  },close(){closed=true;active?.stop(!!active.queue.length);return retired;}};
}
