import {chunkBytes,mediaOffset,mediaSize} from './media-limits.mjs';
import {MEDIA_IDLE_MS,MEDIA_TOTAL_MS,readBytes,mediaFrame,mediaId,mediaPc,mediaRow,sameMedia} from './media-wire.mjs';

const WAIT_MS=5000, MIN_CHUNK_MS=18, CAP=128;
// Per-bot, ephemeral, called inside the existing serialized relay. No media
// bytes stored here. Resolve/watch and resolve/PC must authenticate both legs
// for each command/reply. A resolved link has {tab, key, watch, pc}: tab is a
// server-bound live document nonce, key is an immutable proved route identity
// including owner, assigned bot, PC key, generation, base and grant. The
// transport may change sockets without widening either identity. An id alone
// never recreates a transfer. The original publisher socket survives DO sleep.
export function mediaRelay({watchLink,pcLink,send,currentPc,resolveLine=local=>local,now=()=>performance.now(),wall=Date.now}) {
  const rows=new Map(), spent=new Set(), reads=new Map();
  // One pending export per proved publisher. No name, bytes, credentials or
  // action to replay. Revalidate the live route before using any checkpoint.
  const stamp=async key=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).join('.');
  function pending(pc){
    if(!currentPc||!pc||pc!==currentPc())return;
    return validFirst(pc.deserializeAttachment()?.firstPull);
  }
  function validFirst(p){
    if(p?.v!==1||!mediaId(p.tab)||!mediaId(p.binding)||!mediaId(p.id)||!mediaSize(p.size)||
       !Number.isSafeInteger(p.deadline)||!Number.isSafeInteger(p.untilWall)||p.deadline<=wall()||
       p.deadline>wall()+MEDIA_IDLE_MS||p.deadline>p.untilWall||p.untilWall>wall()+MEDIA_TOTAL_MS)return;
    return p;
  }
  // A proof replacement may follow sleep with no warm rows. Carry only the
  // pending metadata; never manufacture a new deadline or a send operation.
  async function carry(p,key){
    if(!validFirst(p)||p.route!==await stamp(key))return;
    return validFirst(p);
  }
  function write(pc,value){
    if(!currentPc)return true;
    try{
      if(!pc||currentPc()!==pc)return false;
      const a=pc.deserializeAttachment();
      if(value){a.firstPull=value;delete a.lastDownload;}else delete a.firstPull;
      pc.serializeAttachment(a);return true;
    }catch{return false;}
  }
  function forget(pc,row){
    if(currentPc&&pc?.deserializeAttachment()?.firstPull?.binding===row.binding)return write(pc,null);
    return true;
  }
  async function remember(row,link){
    if(!currentPc)return true;
    const {tab,binding,id,g,base,untilWall,size,supportsWide}=row;
    const deadline=Math.min(untilWall,wall()+Math.floor(row.idle-now()));
    const route=await stamp(link.key);
    row.route=route;
    row.first={v:1,tab,binding,id,g,base,untilWall,size,supportsWide,deadline,route};
    return live(row)&&deadline>wall()&&write(link.pc,row.first);
  }
  // A proved PC reconnect changes the socket, not the grant. Only a still-live
  // row can migrate, with the exact original deadlines and any outstanding wait.
  // No read or admission is sent on reconnect. If the viewer is away, retry
  // the metadata copy only on a reauthorized first read from that document.
  function attachFirst(row,link){
    if(!row.first||row.phase!=='staging'||row.at!==0||row.result||!live(row)||
       !match(row,link)||link.exp*1000<=wall()||row.first.deadline<=wall())return false;
    const p=link.pc.deserializeAttachment()?.firstPull;
    if(p)return pending(link.pc)?.binding===row.binding;
    return write(link.pc,row.first);
  }
  async function resume(pc){
    if(!currentPc||pc!==currentPc())return;
    sweep();
    for(const row of rows.values()){
      if(!row.first||row.phase!=='staging'||row.at!==0||row.result)continue;
      const link=await pcLink(pc,'down',row,row.tab);
      if(link?.pc===pc)attachFirst(row,link);
    }
  }
  async function recover(msg,watch,pc){
    if(!currentPc||spent.has(msg.id)||Array.from(rows.values()).some(r=>r.kind==='down'&&!r.result))return;
    const socket=pc??currentPc(),p=pending(socket);
    if(!p||!sameMedia(p,msg))return;
    const link=watch?await watchLink(watch,'down',msg):await pcLink(socket,'down',msg,p.tab);
    if(!link||link.pc!==socket||link.tab!==p.tab||link.exp*1000<=wall()||
       await stamp(link.key)!==p.route||pending(socket)?.binding!==p.binding)return;
    const {g,base,id,tab,binding,size,untilWall,supportsWide}=p;
    const t=now(),w=wall();
    const row={kind:'down',g,base,id,tab,binding,size,untilWall,supportsWide,key:link.key,first:p,
      route:p.route,at:0,nextAt:0,phase:'staging',until:t+untilWall-w,idle:t+p.deadline-w};
    if(p.readUntil){
      row.wide=p.wide;row.wait={op:'read',at:0,until:t+p.readUntil-w};
      row.nextAt=row.wait.until-WAIT_MS+MIN_CHUNK_MS;
    }
    rows.set(id,row);spent.add(id);return row;
  }
  // An idle Durable Object can hibernate between any two chunks. Keep one
  // cursor per direction on the proved PC socket; never retain file data,
  // filenames, captions, grants or a command that could be replayed.
  function cursor(pc,kind){
    if(!currentPc||!pc||pc!==currentPc())return;
    const p=pc.deserializeAttachment()?.[kind==='up'?'uploadCursor':'downloadCursor'];
    if(validFirst(p)&&p.kind===kind&&mediaOffset(p.size,p.at)&&
       (p.phase==='staging'||p.phase==='committing'))return p;
  }
  function saveCursor(pc,row){
    if(!currentPc||!row.kind||row.first)return true;
    if(!pc||pc!==currentPc())return false;
    const slot=row.kind==='up'?'uploadCursor':'downloadCursor';
    try{
      const a=pc.deserializeAttachment();
      if(row.result||row.phase==='cancelling'){
        if(a[slot]?.binding!==row.binding)return true;
        delete a[slot];
        // The final acknowledgement may be in flight when the tab sleeps.
        // Cache only a confirmed status, never a command or content.
        if(row.result==='media-done'){
          const {kind,g,base,id,tab,route,untilWall,line}=row;
          const deadline=Math.min(untilWall,wall()+Math.floor(row.idle-now()));
          a[kind==='up'?'lastUpload':'lastDownload']={kind,g,base,id,tab,route,untilWall,deadline,line};
        }
      }else{
        const {kind,g,base,id,tab,binding,route,size,untilWall,at,last,bufferedAt,wide,supportsWide,phase,wait}=row;
        const t=now(),w=wall(),deadline=Math.min(untilWall,w+Math.floor(row.idle-t));
        if(!route||deadline<=w||!live(row))return false;
        // Bound socket metadata to one cursor OR receipt per direction.
        delete a[kind==='up'?'lastUpload':'lastDownload'];
        a[slot]={v:1,kind,g,base,id,tab,binding,route,size,untilWall,deadline,at,last,bufferedAt,wide,supportsWide,phase,
          next:w+Math.max(0,Math.ceil(row.nextAt-t)),wait:wait&&{op:wait.op,at:wait.at,end:w+Math.ceil(wait.until-t)}};
      }
      pc.serializeAttachment(a);return true;
    }catch{return false;}
  }
  function lastReceipt(pc,msg){
    if(!currentPc||!pc||pc!==currentPc())return;
    const a=pc.deserializeAttachment();
    return [a?.lastUpload,a?.lastDownload].find(x=>x&&sameMedia(x,msg)&&
      x.deadline>wall()&&x.deadline<=x.untilWall&&x.deadline<=wall()+MEDIA_IDLE_MS);
  }
  async function receiptStatus(watch,msg){
    if(msg.t!=='media-status'||!currentPc)return false;
    const pc=currentPc(),p=lastReceipt(pc,msg);
    if(!p)return false;
    const link=await watchLink(watch,p.kind,msg);
    if(!link||link.watch!==watch||link.pc!==pc||link.tab!==p.tab||link.exp*1000<=wall()||
       await stamp(link.key)!==p.route||lastReceipt(pc,msg)?.route!==p.route)return false;
    return send(watch,reply(p,'media-done',p.line===undefined?undefined:{line:p.line}));
  }
  async function resumeCursor(msg,watch,pc){
    if(!currentPc||spent.has(msg.id)||spent.size>=CAP)return;
    const socket=pc??currentPc();
    for(const kind of ['up','down']){
      const p=cursor(socket,kind);
      if(!p||!sameMedia(p,msg)||Array.from(rows.values()).some(r=>r.kind===kind&&!r.result))continue;
      const link=watch?await watchLink(watch,kind,msg):await pcLink(socket,kind,msg,p.tab);
      if(!link||link.tab!==p.tab||link.pc!==socket||link.exp*1000<=wall()||
         await stamp(link.key)!==p.route||cursor(socket,kind)?.binding!==p.binding)return;
      const {g,base,id,tab,binding,route,size,untilWall,deadline,at,last,bufferedAt,wide,supportsWide,phase,wait}=p;
      const t=now(),w=wall();
      const row={kind,g,base,id,tab,binding,route,size,untilWall,at,last,bufferedAt,wide,supportsWide,phase,key:link.key,
        nextAt:t+p.next-w,until:t+untilWall-w,idle:t+deadline-w,
        wait:wait&&{op:wait.op,at:wait.at,until:t+wait.end-w}};
      rows.set(id,row);spent.add(id);return row;
    }
  }
  // History is a separate read-only exchange. No offer, admission, commit,
  // status or transfer receipt. Pin both peers and consume each binding once.
  async function sentRead(watch,msg){
    const link=await watchLink(watch,'down',msg);
    if(!link?.elapsed||!mediaId(link.tab)||link.watch!==watch||!link.sentAllowed||
       (msg.kind&&!link.sentAllowed(msg.kind)))return false;
    for(const [k,r] of reads)if(r.until<=now()||r.untilWall<=wall())reads.delete(k);
    if(reads.size>=8||Array.from(reads.values()).some(r=>r.tab===link.tab&&r.msg.t===msg.t))return false;
    const untilWall=Math.min(wall()+WAIT_MS,link.exp*1000);
    const r={binding:crypto.randomUUID(),msg,untilWall,until:now()+WAIT_MS,tab:link.tab,key:link.key,pc:link.pc,watch};
    reads.set(r.binding,r);
    if(forward(r,link,msg))return true;
    reads.delete(r.binding);return false;
  }
  async function sentReply(pc,msg,binding,until){
    const r=reads.get(binding);
    if(!r||pc!==r.pc||until!==r.untilWall||!sameMedia(r.msg,msg))return false;
    reads.delete(binding);
    const link=await pcLink(pc,'down',msg,r.tab);
    if(!match(r,link)||link.pc!==pc||link.watch!==r.watch||!link.sentAllowed||now()>=r.until)return false;
    if(r.msg.t==='media-sent-index'){
      if(msg.t!=='media-sent-items')return false;
      const items=[];
      for(const item of msg.items){
        if(!link.sentAllowed(item.sent.kind))continue;
        const line=resolveLine(item.line);if(Number.isSafeInteger(line)&&line>0)items.push({line,sent:item.sent});
      }
      const answer={...msg,items};return mediaFrame(answer)&&send(link.watch,answer);
    }
    if(!link.sentAllowed(r.msg.kind)||!(msg.t==='media-denied'||msg.t==='media-bytes'&&!msg.wide&&msg.at===r.msg.at&&(!r.msg.preview||msg.size<=18434)))return false;
    return send(link.watch,msg);
  }
  const reply=(row,t,extra)=>mediaRow(t,row,extra);
  const match=(row,link)=>!!link&&row.tab===link.tab&&row.key===link.key&&row.untilWall>wall();
  function forward(row,link,msg){
    // Legacy publishers receive the existing envelope. New ones treat until
    // solely as the immutable transfer binding, never as a PC clock reading.
    const left=Math.floor(Math.min(row.until-now(),row.untilWall-wall(),link.exp*1000-wall()));
    if(left<=0||left>MEDIA_TOTAL_MS||!Number.isSafeInteger(left))return false;
    if(!saveCursor(link.pc,row))return false;
    const packet=mediaPc(row.binding,row.untilWall,msg);
    return send(link.pc,link.elapsed?{...packet,remainingMs:left}:packet);
  }
  function sweep(){for(const [id,row] of rows)if(now()>=row.until||now()>=row.idle)rows.delete(id);}
  const live=row=>rows.get(row.id)===row&&row.until>now()&&row.idle>now();
  function touch(row){row.idle=Math.min(row.until,now()+MEDIA_IDLE_MS);}
  function add(kind,msg,link,admission){
    const seen=spent.has(msg.id);
    if(!link||lastReceipt(link.pc,msg)||cursor(link.pc,kind)||cursor(link.pc,kind==='up'?'down':'up')?.id===msg.id||!mediaId(link.tab)||
       (admission?rows.has(msg.id):seen)||(!seen&&spent.size>=CAP)||
       Array.from(rows.values()).some(x=>x.kind===kind&&!x.result))return null;
    const w=wall(),t=now(),untilWall=admission?.untilWall??Math.min(w+MEDIA_TOTAL_MS,link.exp*1000);
    if(!Number.isSafeInteger(untilWall)||untilWall<=w||untilWall>link.exp*1000||admission&&admission.deadline<=w)return null;
    const row={kind,g:msg.g,base:msg.base,id:msg.id,tab:link.tab,key:link.key,binding:admission?.binding??crypto.randomUUID(),untilWall,size:msg.size,at:0,phase:'staging',
      nextAt:0,until:admission?t+untilWall-w:t+MEDIA_TOTAL_MS};
    if(admission)row.idle=t+admission.deadline-w;else touch(row);
    rows.set(row.id,row);spent.add(row.id);
    return row;
  }
  async function watch(watch,msg){
    if(!mediaFrame(msg))return false;
    sweep();
    if(msg.t==='media-sent-index'||msg.t==='media-sent')return sentRead(watch,msg);
    if(msg.t==='media-open'){
      const link=await watchLink(watch,'up',msg);
      if(link&&pending(link.pc)?.id===msg.id)return false;
      const row=add('up',msg,link);
      if(!row)return false;
      if(currentPc)row.route=await stamp(link.key);
      row.wait={op:'open',at:0,until:now()+WAIT_MS};
      return forward(row,link,msg);
    }
    const row=rows.get(msg.id)??await resumeCursor(msg,watch)??((msg.t==='media-read'&&msg.at===0||msg.t==='media-cancel')?await recover(msg,watch):null);
    if(!row)return receiptStatus(watch,msg);
    if(!sameMedia(row,msg))return false;
    const link=await watchLink(watch,row.kind,msg);
    if(!match(row,link)||!live(row))return false;
    if(row.result){
      if(msg.t!=='media-status'||row.wait?.until>now())return false;
      if(row.kind==='down'&&row.result==='media-done')return send(link.watch,reply(row,row.result));
      row.wait={op:'status',until:now()+WAIT_MS};return forward(row,link,msg);
    }
    if(msg.t==='media-cancel'){
      if(row.phase==='committing')return false;
      if(row.kind==='down'&&!forget(link.pc,row))return false;
      row.phase='cancelling';row.wait={op:'cancel',until:now()+WAIT_MS};
      return forward(row,link,msg);
    }
    if(row.phase==='cancelling')return false;
    if(row.kind==='up'){
      if(msg.t==='media-status'){
        if(row.wait?.until>now())return row.phase==='committing'&&send(link.watch,reply(row,'media-unknown'));
        row.wait={op:'status',until:now()+WAIT_MS};return forward(row,link,msg);
      }
      if(row.phase!=='staging'||row.wait)return false;
      if(msg.t==='media-chunk'){
        const length=chunkBytes(row.size,row.at);
        if(!length||msg.size!==row.size||msg.at!==row.at||now()<row.nextAt)return false;
        row.wait={op:'write',at:msg.at+length,until:now()+WAIT_MS};row.nextAt=now()+MIN_CHUNK_MS;
        // Remember the only possible unacknowledged next offset across status.
        row.bufferedAt=row.wait.at;
        return forward(row,link,msg);
      }
      if(msg.t==='media-finish'&&row.at===row.size){
        row.phase='committing';row.wait={op:'commit',until:now()+WAIT_MS};
        return forward(row,link,msg);
      }
      return false;
    }
    if(row.phase==='committing'){
      if(msg.t!=='media-status')return false;
      if(row.wait?.until>now())return send(link.watch,reply(row,'media-unknown'));
      row.wait={op:'status',until:now()+WAIT_MS};return forward(row,link,msg);
    }
    if(msg.t==='media-read'&&now()>=row.nextAt&&(!row.wait||row.wait.until<=now())){
      if(msg.at!==row.at&&msg.at!==row.last)return false;
      const wide=row.supportsWide&&msg.wide===true;
      if(!readBytes(row.size,msg.at,wide)||row.wide!==undefined&&wide!==row.wide)return false;
      if(currentPc&&row.at===0){
        if(!attachFirst(row,link))return false;
        const first={...row.first,wide,readUntil:wall()+WAIT_MS};
        if(!write(link.pc,first))return false;
        row.first=first;
      }
      row.wide=wide;
      row.wait={op:'read',at:msg.at,until:now()+WAIT_MS};row.nextAt=now()+MIN_CHUNK_MS;
      return forward(row,link,wide?msg:reply(row,'media-read',{at:msg.at}));
    }
    if(msg.t==='media-received'&&row.at===row.size&&(!row.wait||row.wait.until<=now())){
      row.phase='committing';row.wait={op:'received',until:now()+WAIT_MS};return forward(row,link,msg);
    }
    return false;
  }
  // A PC response can arrive without a live viewer, even after hibernation.
  // End only the cooldown for a fresh, fully authorized status lookup. Never
  // consume a result, advance an offset, extend a deadline or unlock replay.
  function absentReply(pc,msg,binding,until,row){
    if(!pc||currentPc?.()!==pc||!['media-ack','media-done'].includes(msg.t))return false;
    for(const kind of ['up','down']){
      const p=cursor(pc,kind);
      if(!p?.wait||p.binding!==binding||p.untilWall!==until||!sameMedia(p,msg))continue;
      const {op,at}=p.wait;
      const expected=kind==='up'?
        (op==='open'||op==='write')&&msg.t==='media-ack'&&msg.at===at||op==='commit'&&msg.t==='media-done':
        op==='received'&&msg.t==='media-done'&&msg.line===undefined;
      if(!expected||row&&(!live(row)||row.wait?.op!==op||row.wait.at!==at))return false;
      const a=pc.deserializeAttachment(),slot=kind==='up'?'uploadCursor':'downloadCursor';
      a[slot].wait.end=Math.min(p.wait.end,wall());
      try{pc.serializeAttachment(a);}catch{return false;}
      if(row)row.wait.until=Math.min(row.wait.until,now());
      break;
    }
    return false;
  }
  // The proved PC socket retains only the route pin and (after a missed
  // publication) an equality fingerprint, not the offer fields or any bytes.
  const OFFER_MS=20_000;
  const pinOf=pc=>pc&&pc===currentPc?.()?pc.deserializeAttachment()?.offerReservation:null;
  function pinTo(pc,pin){
    if(!pc||pc!==currentPc?.())return false;
    try{pc.serializeAttachment({...pc.deserializeAttachment(),offerReservation:pin});return true;}
    catch{return false;}
  }
  const descriptor=(msg,p)=>stamp(JSON.stringify(['offer-v1',p.binding,msg.name,msg.size,msg.wide===true]));
  async function locate(pc,msg,link){
    const legacy={binding:crypto.randomUUID(),until:now()+WAIT_MS,untilWall:wall()+WAIT_MS};
    if(!currentPc)return forward(legacy,link,reply(msg,'media-present'));
    const p=pinOf(pc), route=await stamp(link.key);
    if(p&&sameMedia(p,msg)&&(p.stage!=='present'||p.tab!==link.tab||p.route!==route))return false;
    if(p&&!sameMedia(p,msg)&&p.stage!=='spent'&&p.untilWall>wall())return false;
    const untilWall=Math.min(wall()+OFFER_MS,link.exp*1000);
    if(untilWall<=wall())return false;
    const pin=p&&sameMedia(p,msg)&&p.untilWall>wall()?p:{...msg,tab:link.tab,route,binding:legacy.binding,untilWall,stage:'present'};
    if(!pinTo(pc,pin))return false;
    return forward({...pin,until:now()+pin.untilWall-wall()},link,reply(msg,'media-present'));
  }
  async function readyToOffer(watch,msg){
    const pc=currentPc?.(),p=pinOf(pc);
    if(!p||p.stage!=='waiting'||p.g!==msg.g||p.base!==msg.base||p.untilWall<=wall()||
       (p.admission&&p.admission.deadline<=wall()))return false;
    const link=await watchLink(watch,'down',reply(p,'media-describe'));
    if(!link||link.pc!==pc||link.watch!==watch||link.tab!==p.tab||await stamp(link.key)!==p.route||p.untilWall<=wall())return false;
    if(!pinTo(pc,{...p,stage:'described'}))return false;
    return forward({...p,until:now()+p.untilWall-wall()},link,reply(p,'media-describe'));
  }
  async function publishOffer(pc,msg,p){
    const link=await pcLink(pc,'down',msg,p?.tab);
    if(p&&p.untilWall<=wall())return false;
    const authorized=link&&(!p||link.pc===pc&&link.tab===p.tab&&await stamp(link.key)===p.route&&p.untilWall>wall());
    if(p){
      const fingerprint=await descriptor(msg,p);
      const canPublish=authorized&&(p.stage==='present'||p.fingerprint===fingerprint);
      if(!pinTo(pc,{...p,stage:!authorized&&p.stage==='present'?'waiting':'spent',fingerprint})||!canPublish)return false;
    }
    if(!authorized||pending(pc))return false;
    const row=add('down',msg,link,p?.admission);
    if(!row)return false;
    row.supportsWide=msg.wide===true;
    const {wide,...offer}=msg;
    const discard=()=>{rows.delete(row.id);return forget(pc,row);};
    if(!await remember(row,link)||(!p?.admission&&!forward(row,link,reply(row,'media-admit')))){
      discard();return false;
    }
    if(link.watch.readyState===2||link.watch.readyState===3){
      // We know we did not call send. Retain only the original admission
      // identity and deadline, not even the extent in firstPull. A dropped
      // send with unknown outcome must never open this recovery path.
      if(discard()&&p?.stage==='present'&&p.untilWall>wall()&&row.first.deadline>wall()){
        const {binding,untilWall,deadline}=row.first;
        pinTo(pc,{...pinOf(pc),stage:'waiting',admission:{binding,untilWall,deadline}});
      }
      return false;
    }
    if(!send(link.watch,offer)){discard();return false;}
    return true;
  }
  async function publisher(pc,msg,binding,until){
    if(!mediaFrame(msg))return false;
    sweep();
    if(reads.has(binding))return sentReply(pc,msg,binding,until);
    if(msg.t==='media-locate'){
      // Presence only. No stored offer or authorization. The real offer
      // repeats the full route check and binds its own one-time admission.
      if(binding!==undefined||pending(pc)||cursor(pc,'down')||spent.has(msg.id)||spent.size>=CAP||
         Array.from(rows.values()).some(x=>x.kind==='down'&&!x.result))return false;
      const link=await pcLink(pc,'down',msg);
      if(!link?.elapsed||link.pc!==pc||!mediaId(link.tab))return false;
      return locate(pc,msg,link);
    }
    if(msg.t==='media-offer'||msg.t==='media-description'){
      const slot=pinOf(pc),p=slot&&sameMedia(slot,msg)?slot:null;
      if(msg.t==='media-description'){
        if(p?.stage!=='described'||p.binding!==binding||p.untilWall!==until)return false;
        return publishOffer(pc,{...msg,t:'media-offer'},p);
      }
      if(binding!==undefined||(p&&p.stage!=='present'))return false;
      return publishOffer(pc,msg,p);
    }
    const row=rows.get(msg.id)??await resumeCursor(msg,null,pc)??((msg.t==='media-bytes'||msg.t==='media-denied')?await recover(msg,null,pc):null);
    if(!row)return absentReply(pc,msg,binding,until);
    if(!sameMedia(row,msg)||row.binding!==binding||row.untilWall!==until)return false;
    if(!row.wait && !(row.kind==='down' && !row.result && msg.t==='media-denied'))return false;
    const link=await pcLink(pc,row.kind,msg,row.tab);
    if(!link)return absentReply(pc,msg,binding,until,row);
    if(!match(row,link)||!live(row))return false;
    const {op,at}=row.wait??{};
    if(row.kind==='up'&&msg.t==='media-ack'&&mediaOffset(row.size,msg.at)){
      if(!((op==='write'||op==='open')&&msg.at===at)&&
         !(op==='status'&&(msg.at===row.at||msg.at===row.bufferedAt)))return false;
      if(row.phase!=='staging')return false;
      row.at=msg.at;row.bufferedAt=undefined;
    }else if(row.kind==='down'&&msg.t==='media-bytes'&&op==='read'&&msg.at===at&&msg.size===row.size){
      if((msg.wide===true)!==row.wide||row.at===0&&!forget(pc,row))return false;
      row.first=undefined;
      row.last=msg.at;row.at=msg.at+readBytes(row.size,msg.at,row.wide);
    }else if(msg.t==='media-done'&&row.phase==='committing'&&
        (row.kind==='up'?(op==='commit'||op==='status'):(op==='received'||op==='status')&&msg.line===undefined)){
      if(row.local!==undefined&&msg.line!==undefined&&msg.line!==row.local)return false;
      if(row.local===undefined && msg.line!==undefined){
        row.local=msg.line;
        const line=resolveLine(msg.line);
        if(Number.isSafeInteger(line)&&line>0)row.line=line;
      }
      row.result='media-done';
    }else if(msg.t==='media-unknown'&&row.phase==='committing'&&['commit','received','status'].includes(op)){
      // An in-flight submission may still acquire a positive receipt.
    }else if(msg.t==='media-denied'&&row.result!=='media-done'){
      if(row.kind==='down'&&!forget(pc,row))return false;
      row.result=row.phase==='committing'?'media-unknown':'media-denied';
    }else return false;
    row.wait=undefined;touch(row);
    if(!saveCursor(pc,row))return false;
    return send(link.watch,row.result?reply(row,row.result,row.line===undefined?undefined:{line:row.line}):msg);
  }
  return {watch,publisher,resume,carry,readyToOffer,clear(){
    rows.clear();reads.clear();
    const pc=currentPc?.();
    if(pc)try{
      const a=pc.deserializeAttachment();delete a.firstPull;delete a.uploadCursor;delete a.downloadCursor;
      delete a.lastUpload;delete a.lastDownload;delete a.offerReservation;pc.serializeAttachment(a);
    }catch{ /* A closed socket cannot be used for recovery. */ }
  }};
}
