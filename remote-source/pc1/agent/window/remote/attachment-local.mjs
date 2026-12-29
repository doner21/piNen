import {AsyncLocalStorage} from 'node:async_hooks';
import {attachmentReceiver} from './attachment-receiver.mjs';
import {attachmentFrame,attachmentReply,ownerAttachmentFrame} from './web/attachment-wire.mjs';

const widget='pinen-text-attachment';
export function attachmentLocal({ui,live,ready,scopeFor,send,save,textLive,photoLive,photoStatus,previewMs=30_000}) {
  const picker=new AsyncLocalStorage();
  let scope, preview, choosing;
  function clearPreview() {
    if (!preview) return;
    clearTimeout(preview); preview=undefined;
    try {ui.setWidget(widget,undefined);} catch { /* Context may already be closed. */ }
  }
  const current=()=>live() && ready(choosing===scope && !!scope) ? scope : undefined;
  const receiver=attachmentReceiver({current,save,textLive,photoLive,photoStatus,
    async consent({bytes,photo,signal}) {
      const here=choosing=scope;
      try {
        const title=photo?`Save a ${bytes}-byte phone JPEG in this project's .remote-uploads?`:`Phone requests a ${bytes}-byte text preview. Show it locally?`;
        const yes=photo?'Save JPEG':'Show text';
        const value=await picker.run(here,()=>ui.select(title,['Decline',yes],{signal}));
        return value===yes && current()===here && !signal.aborted;
      } finally {if(choosing===here)choosing=undefined;}
    },
    present({text,signal}) {
      if (!current() || signal.aborted) return false;
      clearPreview();
      // String widget uses Pi's plain Text component (not Markdown). Keep the
      // whole wrapped preview in one entry; never submit it to the composer.
      ui.setWidget(widget,[`Phone text preview · not submitted to Pi\n\n${text.replace(/\r\n/g,'\n').replaceAll('\t','    ')}`]);
      preview=setTimeout(clearPreview,previewMs);
      preview.unref?.();
      return true;
    },
  });
  function reset() {
    scope=undefined;
    choosing=undefined;
    receiver.reset();
    clearPreview();
  }
  return {
    idle:()=>!choosing&&!preview&&receiver.idle(),
    async input(row) {
      const ownerOffer=ownerAttachmentFrame(row,'attachment-offer');
      if ((!ownerOffer && !attachmentFrame(row)) || !live()) return;
      const binding=scopeFor();
      if (row.g!==binding.g || row.base!==binding.base) return;
      if (row.t==='attachment-request') {
        const storage=row.photo ? (photoStatus?.()??'unavailable') : textLive()?'ready':'unavailable';
        if (storage!=='ready' || !ready(false)) {
          send({...attachmentReply('attachment-result',row),accepted:false,...(storage==='full'?{reason:'folder-full'}:{})});
          return;
        }
        scope ??= Object.freeze(binding);
        const cap=receiver.arm(scope,row.id,row.photo);
        if (cap) send({...cap,ownerMode:true});
        else send({...attachmentReply('attachment-result',row),accepted:false});
        return;
      }
      if (!scope) return;
      const original=scope;
      const reply=await (row.t==='attachment-offer'
        ? receiver.offer(original,ownerOffer ?? row,ownerOffer!==null) : receiver.body(original,row));
      if (reply && current()===original) send(reply);
    },
    observe(type,prompt) {
      if (type==='input' || type==='agent_start' || type==='agent_end' || type==='agent_settled' ||
          (prompt && type==='ui_prompt_start' && (!choosing || picker.getStore()!==choosing))) reset();
    },
    tick() {
      if (!scope) return;
      if (!current()) reset();
      else { if (!textLive()) clearPreview(); receiver.prune(); }
    },
    reset,
  };
}
