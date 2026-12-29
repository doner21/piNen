import {redact} from './redact.mjs';
import {attachmentGrant} from './bot-routing.mjs';
import {startOwner} from './protocol.mjs';
import {ATTACH_MS,attachmentBytes,attachmentFrame,attachmentReply,ownerAttachmentFrame,sameAttachment} from './web/attachment-wire.mjs';

import {decodePhoto} from './web/photo-wire.mjs';

// Keep the no-prompt policy separate from attachment eligibility. Expanding
// access in the future must not also expand the no-prompt path.
export const attachmentOwner = (env,route,sub,photo) => startOwner(env,sub) && attachmentGrant(env,route,sub,photo);

// Per-bot relay state machine. Run calls on the existing per-bot serial lane.
// The adapter assigns exactly one watch to a fresh publisher capability. It
// supplies live owner/assignment/history catch-up and enrollment checks on
// every continuation; no generic viewer broadcast is appropriate here.
export function attachmentRelay({publisher,eligible,verifyPublisher,owner=()=>false,send,clock=Date.now}) {
  let slot;
  const spent = new WeakMap();
  function drop(row=slot) {
    if (!row || slot !== row) return;
    slot = undefined;
    clearTimeout(row.timer);
  }
  const current = row => !!row && row === slot && clock() < row.until && publisher(row.photo) === row.pc &&
    row.pc.readyState === 1 && row.watch.readyState === 1;
  async function allowed(row) {
    try { return current(row) && await eligible(row.watch,row) && await verifyPublisher(row.pc,row) && current(row); }
    catch { return false; }
  }
  function forward(target,msg) {
    try { return send(target,msg) !== false; } catch { return false; }
  }
  function expire(row) { if (!current(row)) drop(row); }
  return {
    async bind(pc,watch,cap) {
      expire(slot);
      const supportsOwner=ownerAttachmentFrame(cap,'attachment-armed');
      if (slot || !pc || publisher(cap?.photo) !== pc || !watch || pc === watch || cap?.t !== 'attachment-armed' ||
          (!supportsOwner && !attachmentFrame(cap))) return false;
      let keys = spent.get(pc);
      if (!keys) spent.set(pc,keys = new Set());
      // A reconnect supplies a new publisher identity; a bounded live socket
      // cannot keep allocating replay guards forever.
      if (keys.size >= 128 || keys.has(cap.key)) return false;
      keys.add(cap.key);
      const row = slot = {pc,watch,until:clock()+ATTACH_MS,g:cap.g,base:cap.base,id:cap.id,photo:cap.photo,key:cap.key,phase:'armed',supportsOwner:!!supportsOwner};
      row.timer = setTimeout(()=>drop(row),ATTACH_MS);
      row.timer.unref?.();
      if (!await allowed(row) || !forward(watch,supportsOwner ?? cap)) {drop(row);return false;}
      return true;
    },
    async fromWatch(watch,msg) {
      const row = slot;
      expire(row);
      if (!current(row) || watch !== row.watch || !attachmentFrame(msg) || msg.g !== row.g || msg.base !== row.base) return false;
      if (msg.t === 'attachment-offer' && row.phase === 'armed' && row.key === msg.key && sameAttachment(row,msg)) {
        row.phase = 'consenting'; row.id = msg.id; row.bytes = msg.bytes; row.key = undefined;
      } else if (msg.t === 'attachment-body' && row.phase === 'ready' && sameAttachment(row,msg)) {
        row.phase = 'submitted';
        if (row.photo ? decodePhoto(msg.jpeg)?.length!==row.bytes : (attachmentBytes(msg.text) !== row.bytes || redact(msg.text,{preservePaths:false}) !== msg.text)) {
          if (await allowed(row)) forward(watch,{...attachmentReply('attachment-result',row),accepted:false});
          drop(row);
          return false;
        }
      } else return false;
      if (!await allowed(row)) {drop(row);return false;}
      // Derive the decision after the live watch and PC checks. The handset
      // schema never accepts ownerMode, and this annotation is not broadcast.
      const outbound=msg.t==='attachment-offer' && row.supportsOwner && owner(watch,row)===true
        ? {...msg,ownerMode:true} : msg;
      if (!forward(row.pc,outbound)) {drop(row);return false;}
      return true;
    },
    async fromPc(pc,msg) {
      const row = slot;
      expire(row);
      if (!current(row) || pc !== row.pc || !attachmentFrame(msg) || !sameAttachment(row,msg)) return false;
      if (msg.t === 'attachment-ready' && row.phase === 'consenting') {
        row.phase = 'ready';
        if (!await allowed(row) || !forward(row.watch,msg)) {drop(row);return false;}
        return true;
      }
      if (msg.t === 'attachment-result' && (row.phase === 'submitted' || (row.phase === 'consenting' && !msg.accepted))) {
        row.phase = 'finished';
        const relayed = await allowed(row) && forward(row.watch,msg);
        drop(row);
        return relayed;
      }
      return false;
    },
    lost(ws) { if (slot && (!ws || ws === slot.watch || ws === slot.pc)) drop(); },
  };
}
