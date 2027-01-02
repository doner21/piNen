import {pendingLabel} from './sent-labels.mjs';
import {chunkBytes,mediaSize,mediaLabel} from './media-limits.mjs';
import {encodeMedia,decodeMedia,readBytes,mediaFrame,mediaRow,mediaCommitHash,sameMedia,MEDIA_IDLE_MS,MEDIA_TOTAL_MS,MEDIA_FRAME} from './media-wire.mjs';

const WAIT=5500, PACE=22;
const digest=async bytes=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
const isReady=(msg,s)=>msg?.t==='media-ready' && Object.keys(msg).length===4 && msg.g===s.g && msg.base===s.base && [1,2,3].includes(msg.mode);
const retryable=x=>['paused','retry','unconfirmed'].includes(x.phase);

// One mutable in-memory lane each way. A reconnect is not a new admission.
// Incomplete data stays in memory. Release a Blob to the view on positive receipt.
export function mediaTransfer({scope,binding,visible,change,uploaded,downloaded,uploadInterrupted,allowUpload=()=>true,clock=()=>performance.now(),
  later=setTimeout,cancelTimer=clearTimeout,sendFrame}){
  let granted, up, down;
  const active=x=>!!x && (x===up||x===down);
  const same=(x,s)=>x?.g===s?.g && x?.base===s?.base;
  const remaining=x=>Math.min(x.until-clock(),x.idle-clock(),x.wallIdle===undefined?Infinity:x.wallIdle-Date.now());
  const age=x=>remaining(x)>0;
  function touch(x){
    x.idle=Math.min(x.until,clock()+MEDIA_IDLE_MS);
    if(x.wallUntil!==undefined)x.wallIdle=Math.min(x.wallUntil,Date.now()+MEDIA_IDLE_MS);
  }
  function pausedDiscovery(x){
    if(x.reason||age(x))return x;
    const {g,base,id,name,size,kind,at,committed}=x;
    return {g,base,id,name,size,kind,at,committed,accepted:true,phase:committed?'unconfirmed':'failed',
      reason:committed?'timeout':'resume-expired'};
  }
  const available=bit=>{const s=scope();return !!(s&&s===granted?.s&&binding()===granted.address&&(granted.mode&bit));};
  const transport=x=>{const s=scope();return active(x) && visible() && same(x,s) && binding()===x.binding && available(x===up?1:2) && age(x)?s:null;};
  function stop(x){cancelTimer(x.timer);cancelTimer(x.deadline);x.timer=x.deadline=x.pending=undefined;}
  function clear(x){if(!active(x))return;stop(x);if(x===up)up=undefined;else down=undefined;}
  function idle(x,state){cancelTimer(x.timer);x.timer=x.pending=undefined;x.phase=state;change();}
  function failedDownload(x,reason){
    if(x!==down||x.reason)return;
    if(x.phase==='offered'&&reason==='timeout')reason='offer-expired';
    // No transfer bytes or live callbacks survive a terminal failure. Keep
    // only the status on this conversation until the owner dismisses it.
    stop(x);x.blob=x.parts=x.prefix=x.hashes=x.sha=undefined;
    x.phase=x.committed?'unconfirmed':'failed';x.reason=reason;change();
  }
  // A parked transfer can expire in the background, during parking, or
  // before a delayed timer fires on return. Retain only a display record.
  function parkedDownload(x){
    if(!x||(!x.reason&&age(x)))return x;
    if(x.phase==='offered')return {g:x.g,base:x.base,id:x.id,name:x.name,size:x.size,kind:x.kind,at:0,phase:'failed',reason:'offer-expired'};
    const {g,base,id,name,size,kind,at,committed}=x;
    return {g,base,id,name,size,kind,at,committed:!!committed,phase:committed?'unconfirmed':'failed',reason:x.reason||'timeout'};
  }
  function settleUpload(x){
    if(x!==up||!sendFrame)return;
    const state=uploadCheckpoint(x,true);
    clear(x);uploadInterrupted?.(state);change();
  }
  function uploadCheckpoint(x,interrupted=false){
    if(!interrupted&&age(x))return x;
    // Only an explicit new Send can use a pre-Finish selection. An
    // uncertain commit keeps no Blob or action that can send it again.
    const {name,kind,mp4,text}=x;
    return {interrupted:true,committed:!!x.finishStarted,name,kind,mp4,text,...(!x.finishStarted?{file:x.file}:{})};
  }
  function expire(x){
    if(!active(x))return;
    if(!age(x)){
      if(x===up&&sendFrame)settleUpload(x);
      else if(x===up && x.committed)idle(x,'unconfirmed');
      else if(x===up)idle(x,'failed');
      else failedDownload(x,x.resuming&&!x.committed?'resume-expired':'timeout');
      return;
    }
    cancelTimer(x.deadline);x.deadline=later(()=>expire(x),Math.max(1,remaining(x)));
  }
  function make(s,source){
    const row={...source,g:s.g,base:s.base,binding:binding(),at:0,hashes:[],until:clock()+MEDIA_TOTAL_MS};
    touch(row);return row;
  }
  function emit(x,t,fields){
    const s=transport(x);
    if(!s || s.ws.bufferedAmount>MEDIA_FRAME)return false;
    const msg=mediaRow(t,x,fields);
    if(!mediaFrame(msg))return false;
    try{
      if(sendFrame)return sendFrame(s,msg,x===up?'up':'down')===true;
      s.ws.send(JSON.stringify(msg));return true;
    }catch{return false;}
  }
  function recover(x){
    if(x!==down||!age(x))return;
    if(!transport(x))return idle(x,'paused');
    if(++x.misses>8)return idle(x,x.committed?'unconfirmed':'retry');
    cancelTimer(x.timer);x.phase='paused';
    const p=x.pending={op:'backoff',s:scope()};
    x.timer=later(()=>{if(x===down&&x.pending===p){x.pending=undefined;resume(x);}},Math.min(4000,250*2**x.misses));
    change();
  }
  const pull=x=>expect(x,'media-read',{at:x.at,...(x.wide?{wide:true}:{})});
  function expect(x,op,fields){
    if(!active(x) || x.pending)return false;
    if(!emit(x,op,fields)){
      if(x===down)recover(x);else idle(x,transport(x)?(x.committed?'unconfirmed':'retry'):'paused');return false;
    }
    const pending=x.pending={op,s:scope()};
    x.timer=later(()=>{
      if(!active(x)||x.pending!==pending)return;
      if(x===down)recover(x);else idle(x,x.committed?'unconfirmed':transport(x)?'retry':'paused');
    },x===down&&op==='media-read'&&x.wide?16000:WAIT);
    return true;
  }
  function planned(x,fn){
    cancelTimer(x.timer);x.pending={op:'pace',s:scope()};
    x.timer=later(()=>{if(active(x)&&x.pending?.op==='pace'){x.pending=undefined;fn();}},PACE);
  }
  async function sendNext(x){
    if(!transport(x)||x.pending||x.phase!=='sending')return;
    const s=scope(),at=x.at,p=x.pending={op:'prepare',s};
    try{
      if(at===x.size){
        const sha=await mediaCommitHash(x.hashes);
        if(!active(x)||p!==x.pending)return;
        x.pending=undefined;
        if(!sha||scope()!==s||!transport(x)){idle(x,'paused');return;}
        if(expect(x,'media-finish',{sha})){x.committed=true;change();}
        return;
      }
      const bytes=new Uint8Array(await x.file.slice(at,at+chunkBytes(x.size,at)).arrayBuffer());
      const h=await digest(bytes),data=encodeMedia(bytes);
      if(!active(x)||p!==x.pending)return;
      x.pending=undefined;
      if(scope()!==s||!transport(x)){idle(x,'paused');return;}
      if(!data||bytes.length!==chunkBytes(x.size,at)){emit(x,'media-cancel');idle(x,'failed');return;}
      x.hashes[x.hashes.length]=h;
      x.chunkEnd=at+bytes.length;
      if(!expect(x,'media-chunk',{at,size:x.size,data})){x.hashes.pop();x.chunkEnd=undefined;}
    }catch{if(active(x)&&p===x.pending){emit(x,'media-cancel');idle(x,'failed');}}
  }
  async function finalizeDownload(x){
    if(!active(x)||x.pending||!transport(x))return;
    const hold=x.pending={op:'retain',s:scope()};
    try{
      const sha=x.sha??await mediaCommitHash(x.hashes);
      if(!active(x)||hold!==x.pending)return;
      x.pending=undefined;
      if(!sha||!transport(x)){idle(x,'paused');return;}
      if(!x.blob){
        x.blob=new Blob(x.parts);
        if(x.blob.size!==x.size)throw Error('Incomplete file');
        x.prefix=x.parts[0].slice(0,64);x.parts=x.hashes=undefined;
      }
      x.sha=sha;x.committed=expect(x,'media-received',{sha});
      if(x.committed)change();
    }catch{if(active(x)&&(x.pending===hold||(!x.pending&&transport(x)))){emit(x,'media-cancel');failedDownload(x,'storage');}}
  }
  async function retain(x,pending,msg){
    const at=x.at,wide=msg.wide===true;
    if(wide!==x.wide&&(at||wide||sendFrame))return;
    const bytes=decodeMedia(msg.data,readBytes(x.size,at,wide),wide);
    if(!bytes)return;
    cancelTimer(x.timer);x.timer=undefined;
    try{
      const sum=await digest(bytes);
      if(!transport(x)||pending!==x.pending||x.at!==at)return;
      x.misses=0;x.wide=wide;x.resuming=false;
      x.parts.push(bytes);x.hashes.push(sum);x.at+=bytes.length;x.pending=undefined;
      touch(x);expire(x);change();
      if(x.at<x.size){planned(x,()=>pull(x));return;}
      void finalizeDownload(x);
    }catch{if(active(x)&&pending===x.pending){emit(x,'media-cancel');failedDownload(x,'storage');}}
  }
  function resume(x){
    if(x.reason||!transport(x)||x.pending||!retryable(x))return false;
    if(x.committed){idle(x,x===up?'sending':'receiving');return expect(x,'media-status');}
    idle(x,x===up?'sending':'receiving');
    if(x===up)return expect(x,'media-status');
    if(x.at===x.size){void finalizeDownload(x);return true;}
    return pull(x);
  }
  return {
    available,
    start({file,name,kind,mp4,text,after}){
      const s=scope(), label=mediaLabel(name);
      if(up||!s||!binding()||!visible()||!available(1)||!allowUpload()||!(file instanceof Blob)||!mediaSize(file.size)||!label)return false;
      const x=up=make(s,{id:crypto.randomUUID(),file,name:label,size:file.size,text,kind,mp4,after});
      if(sendFrame){x.wallUntil=Date.now()+Math.max(0,x.until-clock());x.wallIdle=Date.now()+Math.max(0,x.idle-clock());}
      x.phase='sending';expire(x);
      pendingLabel(s.g,x.id,label);
      if(!expect(x,'media-open',{name:label,size:file.size,text})){clear(x);change();return false;}
      change();return true;
    },
    withdrawOffer(){if(down?.phase==='offered'){clear(down);change();}},
    accept(id){
      const x=down;
      if(x?.id!==id||x.phase!=='offered'||!transport(x))return false;
      x.phase='receiving';x.parts=[];x.misses=0;
      if(sendFrame){x.accepted=true;x.wallUntil=Date.now()+Math.max(0,x.until-clock());x.wallIdle=Date.now()+Math.max(0,x.idle-clock());}
      const ok=pull(x);change();return ok;
    },
    cancel(direction,id){
      const x=direction==='up'?up:down;
      if(!x || x.id!==id || x.committed)return false;
      emit(x,'media-cancel');clear(x);change();return true;
    },
    dismiss(direction,id){
      const x=direction==='up'?up:down;
      if(x?.id!==id || !['failed','unconfirmed'].includes(x.phase))return false;
      clear(x);change();return true;
    },
    retry(direction,id){const x=direction==='up'?up:down;return x?.id===id&&resume(x);},
    status(direction){
      const x=direction==='up'?up:down;
      return x&&{id:x.id,phase:x.phase,name:x.name,size:x.size,at:x.at,kind:x.kind,committed:!!x.committed,
        ...(x.phase==='offered'?{remainingMs:Math.max(0,Math.min(x.idle,x.until)-clock())}:{}),
        ...(x.reason?{reason:x.reason}:{}),...(x.resuming?{resuming:true}:{}),canRetry:retryable(x)&&!x.pending&&!!transport(x)};
    },
    changed(){
      const s=scope(), address=binding();
      if(granted?.s!==s||granted?.address!==address)granted=undefined;
      for(const x of [up,down]){
        if(!x)continue;
        if(!address||x.binding!==address){clear(x);change();continue;}
        if(x.phase==='offered'&&!age(x)){expire(x);continue;}
        if(!transport(x)||x.pending&&x.pending.s!==s){
          if(['sending','receiving'].includes(x.phase))idle(x,'paused');
        }else if(visible()&&x.phase==='paused')resume(x);
      }
    },
    suspend(){
      clear(up);granted=undefined;
      if(down?.phase==='offered')clear(down);
      else if(down&&!down.reason)idle(down,'paused');
    },
    interrupted(lane,msg){
      if(down&&sameMedia(down,msg)&&down.pending?.s===lane&&down.pending.op===msg.t)recover(down);
      if(up&&sameMedia(up,msg)&&up.pending?.s===lane&&up.pending.op===msg.t){
        if(msg.t==='media-status')settleUpload(up);
        else if(msg.t==='media-finish'&&!up.finishStarted){up.committed=false;idle(up,'retry');}
      }
    },
    // The saved HTTP row is owned by the document, never copied into a
    // second lane. All timers/closures from the previous grant are dead.
    detachDiscoveryUpload(){
      if(!sendFrame||!up)return;
      const x=up;clear(x);x.binding=undefined;x.committed=!!x.finishStarted;
      return uploadCheckpoint(x);
    },
    sweepDiscoveryUpload(x,interrupted=false){return uploadCheckpoint(x,interrupted);},
    discoveryUploadMs(x){return Math.max(0,remaining(x));},
    attachDiscoveryUpload(x){
      const s=scope();
      if(!sendFrame||up||!s||x.interrupted||!same(x,s)||!available(1)||!age(x))return false;
      up={...x,binding:binding(),phase:'paused',resuming:true};expire(up);change();return true;
    },
    continueDiscoveryUpload(){return !!(up?.resuming&&up.phase==='paused'&&!up.pending&&resume(up));},
    canSendUpload(id){return up?.id===id&&!!transport(up);},
    finishDispatched(id){
      if(up?.id!==id||up.finishStarted||up.pending?.op!=='media-finish')return false;
      up.finishStarted=true;return true;
    },
    // Discovered HTTP only. Move, never copy, one accepted download between
    // the active lane and its owning document's gated in-memory checkpoint.
    detachDiscoveryDownload(){
      if(!sendFrame||!down?.accepted)return;
      const x=down;clear(x);x.binding=undefined;
      if(!x.receiptStarted)x.committed=false;
      return pausedDiscovery(x);
    },
    sweepDiscoveryDownload(x){return pausedDiscovery(x);},
    discoveryDownloadMs(x){return x.reason?0:Math.max(0,remaining(x));},
    attachDiscoveryDownload(saved){
      const s=scope();
      if(!sendFrame||down||!s||!same(saved,s)||!available(2))return false;
      const x=pausedDiscovery(saved);
      down={...x,binding:binding(),...(!x.reason?{phase:'paused',resuming:true,misses:0}:{})};
      if(!down.reason)expire(down);
      change();return true;
    },
    continueDiscoveryDownload(){
      return !!(down?.resuming&&down.phase==='paused'&&!down.pending&&resume(down));
    },
    canSendDownload(id){
      if(down?.id!==id)return false;
      if(!age(down)){expire(down);return false;}
      return !!transport(down);
    },
    receiptDispatched(id){if(down?.id===id)down.receiptStarted=true;},
    // Assigned watches only. Detach timers, in-flight callbacks and the old
    // grant. A resumed upload probes status, never repeats its open or commit.
    park(){
      if(sendFrame||(!up&&!down))return;
      const take=x=>{
        if(!x)return;
        const download=x===down;
        clear(x);
        if(download&&(x.reason||!age(x)))return parkedDownload(x);
        if(!age(x))return;
        const phase=['sending','receiving'].includes(x.phase)?'paused':x.phase;
        return {...x,phase,binding:undefined};
      };
      const saved={up:take(up),down:take(down)};granted=undefined;
      return saved;
    },
    sweepParked(saved){
      saved.down=parkedDownload(saved.down);
      if(saved.up&&!age(saved.up))saved.up=undefined;
    },
    restore(saved){
      const s=scope();
      const fresh=(x,bit)=>x&&s&&same(x,s)&&age(x)&&available(bit)?{...x,binding:binding()}:undefined;
      if(!up)up=fresh(saved.up,1);
      if(!down){
        const x=parkedDownload(saved.down);
        if(x?.reason&&s&&same(x,s)&&available(2))down={...x,binding:binding()};
        else down=fresh(x,2);
      }
      for(const x of [up,down])if(x&&!x.reason)expire(x);
      this.changed();change();
    },
    reset(){clear(up);clear(down);granted=undefined;change();},
    frame(ws,msg){
      const s=scope(),address=binding();if(!s||s.ws!==ws||!address||!same(msg,s))return;
      if(isReady(msg,s)){
        granted={s,address,mode:msg.mode};this.changed();change();return true;
      }
      if(!mediaFrame(msg))return;
      if(msg.t==='media-offer'){
        if(!available(2))return;
        // A later offer is independent. Don't let a stale failure consume its
        // only notification or let a repeat of the failed id re-arm it.
        if(down&&!down.reason&&!age(down))expire(down);
        if(down?.reason&&down.id!==msg.id)clear(down);
        if(down)return;
        const x=down=make(s,{id:msg.id,name:msg.name,size:msg.size,wide:msg.wide===true||(!sendFrame&&msg.size>131072),kind:/\.mp4$/i.test(msg.name)?'video':'file'});
        x.phase='offered';expire(x);change();return;
      }
      const x=sameMedia(up,msg)?up:sameMedia(down,msg)?down:null;
      if(!transport(x)||x.reason)return;
      const pending=x.pending;
      if(msg.t==='media-done'&&x.committed&&(x===up||(x.blob&&msg.line===undefined))){
        // A valid terminal receipt can arrive after the ACK wait or a status
        // request has gone uncertain. It never creates a new send.
        const upload=x===up;
        clear(x);
        if(upload)uploaded({text:x.text,name:x.name,size:x.size,kind:x.kind,mp4:x.mp4,file:x.mp4?x.file:undefined,after:x.after,line:msg.line});
        else downloaded({id:x.id,name:x.name,blob:x.blob,prefix:x.prefix});
        change();
      }else if(msg.t==='media-denied'){
        if(x===up&&sendFrame)settleUpload(x);
        else if(x===up)idle(x,x.committed?'unconfirmed':'failed');
        else if(x.committed)idle(x,'unconfirmed');
        else failedDownload(x,x.resuming?'resume-denied':'denied');
      }else if(pending?.s!==s)return;
      else if(msg.t==='media-unknown'&&x.committed){if(x===down)recover(x);else if(sendFrame)settleUpload(x);else idle(x,'unconfirmed');}
      else if(msg.t==='media-ack'&&x===up){
        const expected=pending.op==='media-open'?msg.at===0:pending.op==='media-chunk'?msg.at===x.chunkEnd:
          pending.op==='media-status'&&(msg.at===x.at||msg.at===x.chunkEnd);
        if(!expected||x.committed){if(sendFrame&&pending.op==='media-status')settleUpload(x);return;}
        if(pending.op==='media-status'&&msg.at===x.at&&x.chunkEnd>x.at)x.hashes.pop();
        x.at=msg.at;x.chunkEnd=undefined;x.resuming=false;
        if(!sendFrame||pending.op!=='media-status')touch(x);
        expire(x);
        planned(x,()=>void sendNext(x));change();
      }else if(msg.t==='media-bytes'&&x===down&&pending.op==='media-read'&&msg.at===x.at&&msg.size===x.size){
        if(pending.processing)return;pending.processing=true;void retain(x,pending,msg);
      }
    },
  };
}
