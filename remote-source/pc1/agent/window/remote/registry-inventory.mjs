// Read only piNen's fixed local store. A record never grants control.
import {createRequire} from 'node:module';
function directory(args){try{if(pinFeature('peers'))return createRequire(import.meta.url)('./peer-directory.mjs').directory(args);}catch{}return {};}
import {win32} from 'node:path';
import {createHmac} from 'node:crypto';
import registry from './window-registry.cjs';
import {exact} from './protocol.mjs';
import {pinFeature} from './feature-switch.mjs';
import {chatTarget,counterMs} from './window-chat-local.mjs';
import {watchAddress,sameWatch,exitStamp} from './lifecycle-wire.mjs';
import {processStarts} from './registry-process.mjs';
import {seatProbe} from './inventory-seat.mjs';
import {selection,unchanged} from './saved-session.mjs';
import {origins} from './launch-origin.mjs';
import {proofFolder} from './window-classes.mjs';
import {discoveryName} from './registry-name.mjs';
import {opaque,projectLabel} from './web/newbot-wire.mjs';
import {redact} from './redact.mjs';
const invalid=()=>{throw Error('Registry unavailable');};
const positive=x=>Number.isSafeInteger(x)&&x>0;
function local(p){
  return typeof p==='string'&&p.length<=4096&&/^[a-z]:\\/i.test(p)&&win32.normalize(p)===p&&
    p.slice(3).split('\\').every(s=>s&&!/[. ]$|[\x00-\x1f<>:"/|?*]/.test(s)&&!/^(?:aux|nul|prn|con|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}
function load(includeExcluded=false,windowId){return validated(registry.readRows(includeExcluded,windowId),includeExcluded);}
function validated(input,includeExcluded){
  const rows=[];
  for(const b of input){
    const timed=positive(b?.tick),managed=!b?.chat&&watchAddress(b?.watch);
    if(!exact(b,['version','window','generation','pid','started','cwd','id','sessionFile','model','label','state','heartbeat',
       ...(timed?['tick']:[]),...(b?.chat===true?['chat',...(timed&&b.push===true?['push',...(b.tail===true?['tail']:[])]:[])]:[]),
       ...(managed?['watch']:[]),...(managed&&b.state==='closed'&&exitStamp(b.retired)?['retired']:[])])||
       b.version!==1||!opaque(b.window)||!opaque(b.generation)||!opaque(b.id)||!positive(b.pid)||b.pid>0x7fffffff||
       !positive(b.started)||!positive(b.heartbeat)||typeof b.label!=='string'||b.label.length>128||
       (b.model!==null&&typeof b.model!=='string')||typeof b.sessionFile!=='string'||(b.sessionFile&&!local(b.sessionFile))||
       !['idle','working','waiting','closed','switching'].includes(b.state))invalid();
    if(includeExcluded||local(b.cwd)&&!proofFolder('pc1',b.cwd))rows.push(b);
  }
  return rows.sort((a,b)=>b.started-a.started||a.window.localeCompare(b.window));
}
const identity=b=>JSON.stringify([b.window,b.generation,b.pid,b.started,b.id,b.sessionFile,b.cwd,!!b.chat,!!b.tick,!!b.push,!!b.tail,b.watch]);
// Pre-upgrade local records have no counter. A jump can make one
// indeterminate, but must not invalidate its siblings.
function recent(b){
  const age=b.tick?counterMs()-b.tick:Date.now()-b.heartbeat;
  return age>=0&&age<=registry.TTL;
}
function observation(b,starts){
  const born=starts.get(b.pid);
  if(b.state==='closed'||born===null)return 'offline';
  if(!positive(born)||born>b.started||!recent(b)||b.state==='switching')return 'unknown';
  return b.state;
}
export function registryInventory({pc,namespaceKey,roster,current,chat,probe=processStarts,peerProbe=probe,seats=seatProbe()}){
  const enabled=pinFeature('discovery');
  if(!enabled||pc!=='pc1'||!Buffer.isBuffer(namespaceKey)||namespaceKey.length!==32||typeof current!=='function'||!Array.isArray(roster))return null;
  const classes=new Map();
  for(const {folder,type} of roster){
    if(!local(folder)||!['busy','duty'].includes(type)||classes.has(folder.toLowerCase()))return null;
    classes.set(folder.toLowerCase(),type);
  }
  const key=Buffer.from(namespaceKey),mac=(...fields)=>createHmac('sha256',key).update(JSON.stringify(fields)).digest('base64url');
  let busy=false,closed=false;
  const life=pinFeature('lifecycle'),original=origins(mac,()=>!closed&&life?.()===true);
  let locations=new Map();
  const peer=registry.peerReader?.();
  function loadPeer(full,target){return validated(peer.read(full,target),true);}
  function guard(){if(closed||!enabled()||current()!==true)invalid();}
  function conflict(rows,b){
    return rows.some(other=>other!==b&&other.state!=='closed'&&(other.id===b.id||other.watch?.bot===b.watch.bot||
      other.sessionFile.toLowerCase()===b.sessionFile.toLowerCase()));
  }
  function binding(row,head,target,revision,nonce){
    return mac('pinen-saved-session-v1',pc,selection(row),row.watch.bot,row.watch.generation,row.watch.base,head,target,revision,nonce);
  }
  function project(b,state){
    const capable=b.chat===true&&chat?.()===true;
    const target=capable?chatTarget(b):mac('pinen-registry-window-v1',pc,b.window);
    const session=b.sessionFile?mac('pinen-session-v1',b.sessionFile,b.id):mac('pinen-unsaved-v1',target,b.id);
    const type=classes.get(b.cwd.toLowerCase())??'window';
    const name=discoveryName({nonce:b.window,label:b.label},type)??`Pi ${target.slice(0,8)}`;
    const folder=win32.basename(b.cwd);
    const open=capable&&['working','idle','waiting'].includes(state);
    return Object.freeze({target,session,type,state,name,...(open?{chat:true,...(!b.tick?{legacy:true}:b.push?{push:true,...(b.tail?{tail:true}:{})}:{})}:{}),folder:projectLabel(folder)&&redact(folder)===folder?folder:null});
  }
  return Object.freeze({
    ...directory({load,loadPeer:peer?loadPeer:undefined,clearPeer:peer?.clear,guard,project,pc,probe:peerProbe,mac,identity,observation,recent}),
    remember(entry){guard();return original.record(entry);},
    async read(){
      if(busy||closed)return null;
      busy=true;
      try{
        guard();const before=load();guard();
        const pids=[...new Set(before.filter(b=>b.state!=='closed').map(b=>b.pid))];
        const starts=new Map();
        for(let i=0;i<pids.length;i+=1000){
          for(const [pid,stamp] of await probe(pids.slice(i,i+1000)))starts.set(pid,stamp);
          guard();
        }
        const confirmed=await seats.verify(before.filter(b=>b.state!=='closed'&&recent(b)),starts);
        guard();const rows=load();guard();
        // Match observations individually. Never apply a PID result to a new
        // selection, even if it reports the very same process and folder.
        if(!confirmed)invalid();
        const gone=new Set(before.filter(b=>b.state!=='closed'&&starts.get(b.pid)===null).map(identity));
        const probed=new Set([...confirmed].map(identity));
        const result=[],seen=new Set(),nextLocations=new Map();
        // A resumed session supersedes its closed predecessor. Keep distinct
        // live windows even if both select the same saved conversation.
        const observed=rows.map(b=>({b,state:b.state==='closed'||gone.has(identity(b))?'offline':
          probed.has(identity(b))?observation(b,starts):'unknown'}));
        const rank=s=>s==='offline'?2:s==='unknown'?1:0;
        observed.sort((a,b)=>rank(a.state)-rank(b.state)||b.b.heartbeat-a.b.heartbeat);
        const live=observed.filter(x=>x.state!=='offline');
        for(const {b,state} of observed){
          if(result.length===1000)break;
          // Unproved selections remain in conflict checks above/below. They
          // cannot become an active row, a chat target or a lifecycle grant.
          if(state==='unknown')continue;
          const row=project(b,state);
          if(state==='offline'&&seen.has(row.session))continue;
          seen.add(row.session);
          // Exact fresh, unambiguous ordinary selection. No authority follows the label.
          const match=(row.chat||b.watch)&&b.tick&&b.sessionFile&&original.lookup(b);
          const origin=match&&(row.chat||b.watch?.bot===match)&&match;
          const unique=origin&&!live.some(({b:x})=>x!==b&&(x.id===b.id||x.sessionFile.toLowerCase()===b.sessionFile.toLowerCase()||x.watch?.bot===origin));
          if(row.chat){
            if(nextLocations.has(row.target))invalid();
            nextLocations.set(row.target,{window:b.window,identity:identity(b)});
          }
          result.push(unique?Object.freeze({...row,original:origin}):row);
        }
        guard();locations=nextLocations;return Object.freeze(result);
      }catch{return null;}finally{busy=false;}
    },
    // Private observations for the separately authorized Project host. Use
    // the full store, not the display cohort or de-duplicated phone list.
    projectLabel(row){guard();return project(row,'offline');},
    projectRows(){
      guard();const all=load(true);guard();return all;
    },
    projectAllowed(row){
      guard();return !!chat?.()&&!!life?.()&&local(row.cwd)&&!proofFolder(pc,row.cwd)&&
        !classes.has(row.cwd.toLowerCase())&&!row.watch&&!!row.model&&!!row.sessionFile;
    },
    managed(input){
      guard();if(!watchAddress(input))return null;
      const rows=load(true),matches=rows.filter(b=>sameWatch(b.watch,input)&&b.state!=='closed');
      if(matches.length!==1)return null;
      const b=matches[0];
      // Untimed rows are display-only for lifecycle. Do not infer freshness
      // or grant a new retirement from the local wall clock.
      if(!local(b.cwd)||proofFolder(pc,b.cwd)||!b.sessionFile||!b.tick||!recent(b)||b.state!=='idle'||conflict(rows,b))return null;
      guard();return {row:b,target:project(b,'idle').target};
    },
    // Only the retained, authenticated PC offer supplies row and head. A
    // closed observation by itself is neither an exit nor a resume permit.
    closure({row,head,target,revision},nonce){
      guard();const rows=load(true),b=rows.find(r=>r.window===row.window);
      if(!b||selection(b)!==selection(row)||!sameWatch(b.watch,row.watch)||conflict(rows,b)||
         !row.tick||!b.tick||b.tick<row.tick||!recent(b)||project(b,'offline').target!==target)invalid();
      if(!b.retired)return null;
      const stamp=b.retired;
      if(b.state!=='closed'||stamp.head!==head||stamp.nonce!==nonce||stamp.target!==target||stamp.revision!==revision||
         !unchanged(row,head))invalid();
      guard();
      return binding(row,head,target,revision,nonce);
    },
    // Only a signed, currently authorized request may use this private lookup.
    // Authenticate local metadata BEFORE following any session-file path.
    saved({bot,target,revision,saved,generation},successorPid,proving=false){
      guard();const rows=load(true);
      const candidates=rows.filter(b=>b.retired&&b.retired.target===target&&b.retired.revision===revision&&b.watch.bot===bot);
      if(candidates.length!==1)return null;
      const row=candidates[0],{head,nonce}=row.retired;
      if(binding(row,head,target,revision,nonce)!==saved||!local(row.cwd)||proofFolder(pc,row.cwd)||
         project(row,'offline').target!==target||row.watch.generation===generation)return null;
      // After spawn, the dedicated bootstrap channel can identify exactly one
      // same-session process. Its registry heartbeat may precede watch ready.
      let others=rows;
      if(positive(successorPid)&&opaque(generation)){
        const matches=rows.filter(b=>b.state!=='closed'&&b.pid===successorPid);
        if(matches.length>1||!proving&&!matches.length)return null;
        const b=matches[0];
        if(b){
          // The private ready proof can precede publication. Never use a
          // switching heartbeat to finish Revive or grant any controls.
          // The SDK may also report idle between publication and the
          // asynchronous retire-pipe bind. Neither observation is proof
          // of the watch: only the strict, non-proving check can finish.
          const pending=proving&&!b.watch&&(b.state==='switching'||b.state==='idle');
          if(b.id!==row.id||b.sessionFile!==row.sessionFile||b.cwd!==row.cwd||b.chat||!b.tick||!recent(b)||
             !pending&&(b.state!=='idle'||b.watch?.bot!==bot||b.watch.generation!==generation))return null;
          others=rows.filter(r=>r!==b);
        }
      }
      if(conflict(others,row)||!unchanged(row,head))return null;
      guard();return Object.freeze({cwd:row.cwd,id:row.id,sessionFile:row.sessionFile,head});
    },
    select(target,send){
      guard();if(!chat?.())return null;
      // Lookup only: the full inventory bound this opaque target to a
      // canonical window UUID. Reread the actual file at every guard.
      const hint=locations.get(target);if(!hint)return null;
      // An older reader ignores the hint and returns the whole cohort.
      const matches=load(false,hint.window).filter(b=>b.window===hint.window);
      if(matches.length!==1)return null;
      const [b]=matches;
      if(!b.chat||identity(b)!==hint.identity||chatTarget(b)!==target)return null;
      guard();return recent(b)&&(send?b.state==='idle':['idle','working','waiting'].includes(b.state))?b:null;
    },
    close(){closed=true;peer?.clear();seats.close();locations.clear();key.fill(0);}
  });
}
