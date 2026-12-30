// PC1, read-only. No process command lines, enumeration, signals or router IPC.
import {execFile,spawn} from 'node:child_process';
import {inventoryIdentity} from './inventory-identity.mjs';
const query=project=>String.raw`
$ErrorActionPreference='Stop'
foreach($item in [Console]::ReadLine().Split(',')) {
  $p=$null; $value='unknown'
  try {
    try { $p=[System.Diagnostics.Process]::GetProcessById([int]$item) }
    catch [System.ArgumentException] { $value='gone' }
    if ($null -ne $p) {
      $born=([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds()
      if ($p.HasExited) { $value='gone' }
      elseif ($p.ProcessName -eq 'node' -and $born -gt 0) { $value=[string]$born }${project?`
      elseif ($born -gt 0) { $value='other:'+[string]$born }`:''}
    }
  } catch { $value='unknown' } finally { if ($null -ne $p) { $p.Dispose() } }
  [Console]::WriteLine($item+':'+$value)
}`;
const script=query(false);
export function processStarts(pids){return starts(pids,false);}
// Other programs can disprove a prior identity but never prove a Node window.
export function projectStarts(pids){return starts(pids,true);}
function starts(pids,project){
  const unknown=()=>new Map();
  if(process.platform!=='win32'||!Array.isArray(pids)||!pids.length||pids.length>1000||new Set(pids).size!==pids.length||
     pids.some(n=>!Number.isSafeInteger(n)||n<=0||n>0x7fffffff))return Promise.resolve(unknown());
  const cwd='C:\\Windows\\System32';
  return new Promise(resolve=>{
    const child=execFile(cwd+'\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',project?query(true):script],
      {cwd,windowsHide:true,shell:false,env:{SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows'},encoding:'utf8',timeout:6000,maxBuffer:65536},
      (error,out,err)=>{
        if(error||err)return resolve(unknown());
        const lines=out.trimEnd().split(/\r?\n/),result=unknown();
        if(lines.length!==pids.length)return resolve(unknown());
        for(const [i,line] of lines.entries()){
          const match=/^(\d+):(gone|unknown|(other:)?[1-9]\d{0,14})$/.exec(line);
          if(!match||match[1]!==String(pids[i])||(match[3]&&!project))return resolve(unknown());
          if(match[3])result.set(pids[i],{otherBirth:Number(match[2].slice(6))});
          else if(match[2]!=='unknown')result.set(pids[i],match[2]==='gone'?null:Number(match[2]));
        }
        resolve(result);
      });
    child.stdin.on('error',()=>resolve(unknown()));child.stdin.end(pids.join(',')+'\n');
  }).catch(unknown);
}

// Private to one inventory client. Keep the interpreter, not PID results.
// Retire and other standalone checks still use the original one-shot probe.
const loop=String.raw`$ErrorActionPreference='Stop'
while ($null -ne ($line=[Console]::ReadLine())) {
  $seq,$items=$line.Split(':')
  if ($seq -cnotmatch '\A[0-9]{1,15}\z' -or $items -cnotmatch '\A[0-9,]+\z') { throw 'invalid request' }
  ${script.replace('[Console]::ReadLine().Split', '$items.Split')}
  [Console]::WriteLine('done:'+$seq)
}`;
const fastInventoryLoop=String.raw`$ErrorActionPreference='Stop'
${inventoryIdentity}
while ($null -ne ($line=[Console]::ReadLine())) {
  $seq,$items=$line.Split(':')
  if ($seq -cnotmatch '\A[0-9]{1,15}\z' -or $items -cnotmatch '\A[0-9,]+\z') { throw 'invalid request' }
  foreach($item in $items.Split(',')) {
    $value=[PinenInventoryIdentity]::Observe([int]$item)
    [Console]::WriteLine($item+':'+$value)
  }
  [Console]::WriteLine('done:'+$seq)
}`;
export function inventoryProbe({list=false}={}){
  let active,closed=false,serial=0;
  function open(){
    const cwd='C:\\Windows\\System32';
    const child=spawn(cwd+'\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',list===true?fastInventoryLoop:loop],
      {cwd,windowsHide:true,shell:false,env:{SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows'},stdio:['pipe','pipe','pipe']});
    const state={child};let buffer='';
    const stop=()=>{
      if(active!==state)return;
      active=undefined;
      const q=state.pending;state.pending=undefined;
      if(q){clearTimeout(q.timer);q.resolve(new Map());}
      const waiter=takeWaiter(state);
      if(waiter)waiter.resolve(new Map());
      child.stdin.destroy();try{child.kill();}catch{}
    };
    state.stop=stop;
    for(const stream of [child,child.stdin,child.stdout,child.stderr])stream.on('error',stop);
    child.once('close',stop);child.stderr.on('data',stop);
    child.stdout.on('data',chunk=>{
      if(active!==state)return;
      const q=state.pending;
      if(!q||(q.bytes+=chunk.length)>65536)return stop();
      buffer+=chunk.toString('latin1');
      for(let cut;(cut=buffer.indexOf('\n'))>=0;){
        const line=buffer.slice(0,cut).replace(/\r$/,'');buffer=buffer.slice(cut+1);
        if(q.index===q.pids.length){
          if(line!=='done:'+q.serial||buffer)return stop();
          state.pending=undefined;clearTimeout(q.timer);
          const waiter=takeWaiter(state);
          q.resolve(q.rows);
          if(waiter){
            const now=performance.now();
            if(now<waiter.until)submit(state,waiter.pids,waiter.resolve,Math.floor(6000-(now-waiter.start)));
            else waiter.resolve(new Map());
          }
          return;
        }
        const m=/^(\d+):(gone|unknown|[1-9]\d{0,14})$/.exec(line),pid=q.pids[q.index++];
        if(!m||m[1]!==String(pid))return stop();
        if(m[2]!=='unknown')q.rows.set(pid,m[2]==='gone'?null:Number(m[2]));
      }
    });
    return state;
  }
  function warm(){if(!closed&&process.platform==='win32')active??=open();}
  function takeWaiter(state){
    const waiter=state.waiter;state.waiter=undefined;
    if(waiter)clearTimeout(waiter.timer);
    return waiter;
  }
  function submit(state,pids,resolve,timeout=6000){
    state.pending={pids,serial:++serial,index:0,bytes:0,rows:new Map(),resolve,timer:setTimeout(state.stop,timeout)};
    try{state.child.stdin.write(serial+':'+pids.join(',')+'\n');}catch{state.stop();}
  }
  function probe(pids){
    if(closed||!Array.isArray(pids)||!pids.length||pids.length>1000||new Set(pids).size!==pids.length||
       pids.some(n=>!Number.isSafeInteger(n)||n<=0||n>0x7fffffff))return Promise.resolve(new Map());
    const ids=pids.slice();
    return new Promise(resolve=>{
      warm();const state=active;if(!state)return resolve(new Map());
      if(!state.pending)return submit(state,ids,resolve);
      if(state.waiter)return resolve(new Map());
      // One short wait for the lane, never reuse the first request's PID evidence.
      const start=performance.now(),until=start+400;
      const timer=setTimeout(()=>takeWaiter(state)?.resolve(new Map()),400);
      state.waiter={pids:ids,resolve,timer,until,start};
    }).catch(()=>new Map());
  }
  return {warm,probe,close(){closed=true;active?.stop();}};
}
