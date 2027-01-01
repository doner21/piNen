'use strict';
// One installation-owned slot per interactive process. No shared read/modify/write
// catalog. The reader treats all metadata as untrusted observations, not grants.
const fs=require('node:fs');
const {join,basename,isAbsolute}=require('node:path');
const {randomUUID}=require('node:crypto');
const {pinFeature}=require('./feature-switch.mjs');
const {redact}=require('./redact.mjs');
const {opaque}=require('./web/newbot-wire.mjs');
const root=join(__dirname,'windows-v1'),slot=Symbol.for('piNen.window.registry.v1');
const MAX=32768,TTL=18000;
const stat=p=>fs.lstatSync(p,{bigint:true,throwIfNoEntry:false});
const same=(a,b)=>a&&b&&a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev&&a.birthtimeNs===b.birthtimeNs;
const file=s=>s?.isFile()&&s.nlink===1n&&s.size>0n&&s.size<=BigInt(MAX);
const fail=()=>{throw Error('Window inventory unavailable');};
function directory(){
  const s=stat(root);
  if(!s?.isDirectory()||fs.realpathSync.native(root)!==root||!same(s,stat(root)))fail();
  return s;
}
function publish(dir,row,previous){
  const path=join(root,row.window+'.json'),tmp=join(root,'.'+randomUUID()+'.tmp');
  const body=JSON.stringify(row)+'\n';if(Buffer.byteLength(body)>MAX||!same(dir,directory()))fail();
  const before=stat(path);
  if(previous?(!file(before)||!same(before,previous)):!!before)fail();
  let created;
  try{
    const fd=fs.openSync(tmp,'wx',0o600);
    try{created=fs.fstatSync(fd,{bigint:true});fs.writeFileSync(fd,body);}finally{fs.closeSync(fd);}
    const actual=stat(tmp),old=stat(path);
    if(!same(dir,directory())||!same(actual,created)||!file(actual)||actual.size!==BigInt(Buffer.byteLength(body))||
       (before?(!file(old)||!same(before,old)):!!old))fail();
    fs.renameSync(tmp,path);created=undefined;
    const next=stat(path);if(!same(next,actual)||!file(next))fail();return next;
  }finally{if(created&&same(dir,directory())&&same(created,stat(tmp)))fs.unlinkSync(tmp);}
}
const safe=(s,max,fallback)=>typeof s==='string'&&s.length&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s)&&redact(s)===s?s:fallback;
// Local SDK paths remain private. Screen individual components, rather than
// applying the display-path filter (which masks the SDK's own session root).
const local=(p,encodedCwd)=>typeof p==='string'&&p.length<=4096&&isAbsolute(p)&&!/^[/\\]{2}|[\x00-\x1f]/.test(p)&&
  p.slice(3).split(/[/\\]/).every(s=>{
    if(s===encodedCwd)return true; // exact encoding of the independently screened cwd
    const part=s.replace(/^\d{4}-\d\d-\d\dT[\d-]+Z_/,'').replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/ig,'id');
    return !/[=:]/.test(s)&&part.split('--').every(x=>!x||redact(x)===x);
  });
function register(ctx,pi,guard){
  if(ctx.mode!=='tui'||!ctx.hasUI)return;
  const enabled=pinFeature('discovery');if(!enabled)return;
  const dir=directory();
  // The OS creation stamp is UTC metadata for PID reuse checks, not a
  // lifetime. Pin the process origin even on a late /resume after a jump.
  const seat=process[slot]??={window:randomUUID(),started:Math.trunc(performance.timeOrigin),dir};
  if(!same(seat.dir,dir)||!opaque(seat.window))return;
  const manager=ctx.sessionManager,id=manager.getSessionId(),cwd=ctx.cwd,sessionFile=manager.getSessionFile()??'';
  if(!opaque(id)||!local(cwd)||(sessionFile&&!local(sessionFile,`--${cwd.replace(/[/\\:]/g,'-')}--`)))return;
  const {unconfirmed}=require('./managed-startup.cjs');
  const generation=randomUUID();
  let prompts=0,busy=false,done=false,timer,last;
  let peers,chat,retirement,project,bound=false,turn=0,quit=false;
  const selected=()=>!done&&!unconfirmed(id)&&seat.generation===generation&&enabled()&&manager.getSessionId()===id&&
    (manager.getSessionFile()??'')===sessionFile&&ctx.cwd===cwd;
  const stateOf=()=>prompts?'waiting':busy||!ctx.isIdle()||ctx.hasPendingMessages()?'working':'idle';
  let retry,detachWatch;
  const delays=[20,60,180,400];
  let removeSeat;
  function finish(){done=true;removeSeat?.();detachWatch?.();clearInterval(timer);clearTimeout(retry);peers?.stop();project?.stop();chat?.stop();retirement?.stop();}
  function beat(final,attempt=0){
    clearTimeout(retry);
    try{
      if(done||seat.generation!==generation||!enabled())return finish();
      if(!final){
        if(manager.getSessionId()!==id||(manager.getSessionFile()??'')!==sessionFile)return finish();
        const m=ctx.model;
        const model=m?safe(`${m.provider}/${m.id}`,192,null):null;
        const pending=unconfirmed(id),watch=!pending&&retirement?.poll();
        const managedName=watch&&peers&&require('./managed-association.mjs').peerLabel(manager,last);
        const label=safe(managedName||manager.getSessionName?.()||basename(cwd),128,'Pi');
        last={version:1,window:seat.window,generation,pid:process.pid,started:seat.started,cwd,id,sessionFile,model,label,state:pending?'switching':stateOf(),
          ...(watch?{watch}:!pending&&bound&&chat?.current()?{chat:true,...(chat.push===true?{push:true,...(chat.tail===true?{tail:true}:{})}:{})}:{})};
      }
      if(last)seat.previous=publish(dir,{...last,state:final||last.state,heartbeat:Date.now(),tick:Number(process.hrtime.bigint()/1000000n)},seat.previous);
    }catch(error){
      // Windows can briefly deny an atomic replacement. Re-sample the
      // current seat, never replay a row (or any prompt). Every new beat,
      // generation change or shutdown supersedes this bounded refresh.
      if(!final&&!done&&seat.generation===generation&&attempt<delays.length&&
          error?.syscall==='rename'&&['EPERM','EACCES','EBUSY'].includes(error.code)){
        retry=setTimeout(()=>beat(undefined,attempt+1),delays[attempt]);retry.unref();
      }
    }
  }
  seat.generation=generation;
  timer=setInterval(beat,5000);timer.unref();beat();
  if(last)try{removeSeat=require('./inventory-seat.mjs').advertise(last);}catch{}
  if(pi&&last&&pinFeature('chat'))try{
    chat=require('./window-chat-tui.mjs').openChat({pi,ctx,row:last,selected,state:stateOf,turn:()=>busy&&bound?turn:0,prompts:()=>prompts,ready:()=>{bound=true;beat();}});
  }catch{} // Optional chat cannot prevent passive registry publication.
  if(chat&&last&&pinFeature('project'))try{
    project=require('./project-window.mjs').projectWindow({ctx,row:last,selected,state:stateOf,chat});
  }catch{} // Optional ordinary Project capability never disables chat.
  if(pi&&last&&!chat&&pinFeature('lifecycle'))try{
    retirement=require('./retire-window.mjs').retireWindow({ctx,row:last,selected,state:stateOf,ready:beat,
      recordExit(watch,retired){
        if(!quit||!done||seat.generation!==generation||!last||last.id!==id||last.sessionFile!==sessionFile)return;
        seat.previous=publish(dir,{...last,watch,retired,state:'closed',heartbeat:Date.now(),tick:Number(process.hrtime.bigint()/1000000n)},seat.previous);
      }});
    retirement?.poll();
    if(retirement)detachWatch=require('./managed-association.mjs').onWatchChange?.(manager,beat);
  }catch{} // No managed lease, no lifecycle endpoint.
  if(guard&&last&&pinFeature('peers'))try{
    if(!chat&&!(retirement&&pi.getCommands().some(c=>c.name==='pinen-watch-on')))throw Error('No peer transport');
    // Managed windows deliberately have no ordinary chat listener. Their
    // proved watch and retire listener share the process-bound chat pipe.
    const {peerAssociation,peerQuiet,displayPeer}=require('./managed-association.mjs');
    const row=last;
    const watch=()=>{
      const w=retirement?.poll(),id=peerAssociation(manager,row);
      return w&&id&&w.bot===id.bot&&w.generation===id.generation&&w.base===id.base?id:null;
    };
    const access=chat??{current:()=>!!watch(),quiet:()=>peerQuiet(manager,row,watch()),invalidate:()=>retirement.invalidate(),watch,display:(id,card)=>displayPeer(manager,row,id,card)};
    peers=require('./peer-window.mjs').peerWindow({pi,ctx,guard,row,selected,state:stateOf,chat:access,turn:()=>busy&&(chat?bound:!!watch())?turn:0,prompts:()=>prompts});
  }catch{} // Missing peer prerequisites leave ordinary chat available.
  return {beforeStart:event=>chat?.beforeStart?.(event),refusePhone:e=>chat?.refusePhone?.(e),input:e=>{peers?.invalidate();project?.invalidate();retirement?.invalidate();return chat?.input(e);},start:m=>{peers?.start(m);peers?.invalidate();project?.invalidate();retirement?.invalidate();chat?.start(m);},
    step(e){if(bound&&!done&&busy)chat?.step?.(e);},change(kind){
    if(done)return;
    peers?.invalidate();project?.invalidate();chat?.invalidate();retirement?.invalidate();
    if(kind==='prompt')prompts++;
    if(kind==='answered')prompts=Math.max(0,prompts-1);
    if(kind==='working'){busy=true;turn++;chat?.step?.({type:'agent_start'});}
    if(kind==='settled'){busy=false;chat?.step?.({type:'agent_settled'});}
    if(kind==='working'||kind==='settled'||prompts>1)chat?.cancelQuestion();
    beat();
  },stop(reason){if(!done){quit=reason==='quit';beat(quit?'closed':'switching');finish();}}};
}
function readRows(all=false,windowId){return sampleRows(all,windowId);}
function sampleRows(all,windowId,peer){
  const dir=directory(),rows=[];
  const prior=peer&&same(dir,peer.dir)?peer.rows:undefined,nextRows=peer?new Map():undefined;
  // The optional hint comes from a full local inventory, never a caller path.
  // A selected read still performs all the file and directory checks below.
  if(windowId!==undefined&&(all||!opaque(windowId)))fail();
  // Keep history on disk. Bound payload reads by last atomic replacement,
  // not process start time or alphabetical order. Keep the complete recent
  // heartbeat cohort so a newly closed batch cannot hide older live windows.
  const names=windowId===undefined?fs.readdirSync(root).filter(name=>name.endsWith('.json')):[windowId+'.json'];
  let selected=names;
  if(all&&names.length>4096)fail();
  if(!all&&names.length>1000){
    const cutoff=Date.now()-TTL-5000;
    const stamps=names.map(name=>{
      if(!opaque(name.slice(0,-5)))fail();
      const s=stat(join(root,name));if(!file(s))fail();
      return {name,mtime:Number(s.mtimeNs/1000000n)};
    }).sort((a,b)=>b.mtime-a.mtime||a.name.localeCompare(b.name));
    selected=stamps.filter((s,i)=>i<1000||s.mtime>=cutoff).map(s=>s.name);
    if(selected.length>4096)fail();
  }
  for(const name of selected){
    const window=name.slice(0,-5);if(!opaque(window))fail();
    const path=join(root,name),previous=prior?.get(name);
    // A heartbeat atomically replaces the file. Discard the entire sample
    // on that race and read the replacement once, under all the same checks.
    // No retry of a permit, dispatch, malformed row or in-place change.
    for(let attempt=0;;attempt++){
      const st=stat(path);
      if(!file(st)||fs.realpathSync.native(path)!==path)fail();
      const stable=s=>same(st,s)&&file(s)&&st.size===s.size&&st.mtimeNs===s.mtimeNs&&st.ctimeNs===s.ctimeNs;
      if(!attempt&&previous&&stable(previous.st)&&!peer.target?.(previous.row)){
        const now=stat(path);
        if(stable(now)){rows.push(previous.row);nextRows.set(name,previous);break;}
        if(!attempt&&file(now)&&!same(st,now)&&same(dir,directory()))continue;
        fail();
      }
      const fd=fs.openSync(path,'r');
      try{
        const buf=Buffer.alloc(Number(st.size)+1);
        if(!stable(fs.fstatSync(fd,{bigint:true}))||fs.readSync(fd,buf)!==buf.length-1||!stable(fs.fstatSync(fd,{bigint:true}))||!stable(stat(path))){
          const next=stat(path);
          if(!attempt&&file(next)&&!same(st,next)&&same(dir,directory()))continue;
          fail();
        }
        const text=buf.toString('utf8',0,buf.length-1),row=JSON.parse(text);
        if(text!==JSON.stringify(row)+'\n'||row.window!==window)fail();
        rows.push(row);nextRows?.set(name,{st,row});break;
      }finally{fs.closeSync(fd);}
    }
  }
  if(!same(dir,directory()))fail();
  if(peer){peer.dir=dir;peer.rows=nextRows;}
  return rows;
}
// OFFLINE COPIES ONLY: reuse observations of the baseline atomic-replacement
// writer. Matching stat data does not prove readability or detect out-of-band
// edits that preserve metadata. No retained descriptors or authority.
function peerReader(){
  let dir,rows;
  function clear(){dir=rows=undefined;}
  return {
    read(full,target){
      const peer={dir,rows:full?undefined:rows,target};
      try{const result=sampleRows(true,undefined,peer);dir=peer.dir;rows=peer.rows;return result;}
      catch(error){clear();throw error;}
    },
    clear
  };
}
module.exports={register,readRows,TTL,peerReader};
