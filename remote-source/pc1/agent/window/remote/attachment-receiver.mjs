import {redact} from './redact.mjs';
import {ATTACH_MS,attachmentBytes,attachmentDigest,attachmentFrame,attachmentReply,sameAttachment} from './web/attachment-wire.mjs';

import {decodePhoto,photoDigest,photoPath} from './web/photo-wire.mjs';

// Managed PC receipt state machine. The adapter supplies stable object identity
// for the authenticated window/link/idle lease and invalidates it on *every*
// route, readiness, authorization, session, editor or Remote Off transition.
// `present` is a synchronous plain-data TUI sink, never model input or a file.
export function attachmentReceiver({current,consent,present,save,textLive=()=>true,photoLive=()=>!!save,photoStatus=()=>photoLive()?'ready':'unavailable',clock=()=>performance.now(),hash=attachmentDigest,ttl=ATTACH_MS}) {
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > ATTACH_MS) throw new TypeError('Invalid attachment deadline');
  let slot;
  function drop(row = slot) {
    if (!row || row !== slot) return;
    slot = undefined;
    clearTimeout(row.timer);
    row.abort.abort();
  }
  const live = row => !!row && row === slot && current() === row.scope && clock() < row.until && (row.photo ? photoLive() : textLive());
  function prune() { if (!live(slot)) drop(); }
  const result = (src,accepted) => ({...attachmentReply('attachment-result',src),accepted});
  return {
    arm(scope,requestId,photo) {
      prune();
      if (!scope || current() !== scope || slot || !(photo ? photoLive() : textLive())) return null;
      const entropy = crypto.getRandomValues(new Uint8Array(32));
      const key = btoa(String.fromCharCode(...entropy)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
      const cap = {t:'attachment-armed',g:scope.g,base:scope.base,id:requestId,key,...(photo===true?{photo:true}:{})};
      if (!attachmentFrame(cap)) return null;
      const row = slot = {scope,key,g:cap.g,base:cap.base,id:cap.id,photo:cap.photo,phase:'armed',until:clock()+ttl,abort:new AbortController()};
      row.timer = setTimeout(()=>drop(row),ttl);
      row.timer.unref?.();
      return cap;
    },
    async offer(scope,msg,ownerApproved=false) {
      prune();
      const row = slot;
      if (!row || row.phase !== 'armed' || row.scope !== scope || msg?.t !== 'attachment-offer' || !attachmentFrame(msg) ||
          !sameAttachment(row,msg) || row.key !== msg.key) return null;
      if(row.photo){
        const status=photoStatus();
        if(status!=='ready'){
          drop(row);
          return {...result(row,false),...(status==='full'?{reason:'folder-full'}:{})};
        }
      }
      row.phase = 'consenting';
      // Snapshot only metadata. A failed local decision cannot unspend this grant.
      row.id = msg.id; row.bytes = msg.bytes; row.sha = msg.sha; row.key = undefined;
      // The managed adapter derives this only from a validated publisher
      // envelope. No handset flag or fallback can supply this decision.
      let ok=ownerApproved===true;
      if (!ok) try { ok = await consent({bytes:row.bytes,photo:row.photo,signal:row.abort.signal}); } catch { /* Local refusal. */ }
      if (!live(row)) { drop(row); return null; }
      if (ok === true) {
        row.phase = 'ready';
        return attachmentReply('attachment-ready',row);
      }
      drop(row);
      return result(row,false);
    },
    async body(scope,msg) {
      prune();
      const row = slot;
      if (!row || row.phase !== 'ready' || row.scope !== scope || msg?.t !== 'attachment-body' || !sameAttachment(row,msg)) return null;
      // Consume before any async operation, including hashing. Never retry.
      row.phase = 'checking';
      let accepted=false,file;
      if (attachmentFrame(msg)) {
        try {
          if(row.photo){
            const bytes=decodePhoto(msg.jpeg);
            if(bytes?.length===row.bytes && await photoDigest(bytes)===row.sha && live(row)) {
              file=save?.(bytes,()=>live(row));accepted=!!photoPath(file);
            }
          }else{
            const text=msg.text;
            if(attachmentBytes(text)===row.bytes && redact(text,{preservePaths:false})===text && await hash(text)===row.sha && live(row)) {
              accepted=present({text,signal:row.abort.signal})===true;
            }
          }
        } catch { /* No positive receipt. */ }
      }
      const reply=live(row)?{...result(row,accepted),...(row.photo&&accepted?{file}:{})}:null;
      drop(row);
      return reply;
    },
    prune,
    idle:()=>!slot,
    reset:()=>drop(),
  };
}
