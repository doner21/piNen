import {attachmentDraft} from './attachment-draft.mjs';
import {redact} from './attachment-screen.mjs';
import {readJpegAttachment} from './photo-normalize.mjs';
import {photoPath} from './photo-wire.mjs';

const copy={
  reading:'Checking text locally…', invalid:'Use non-sensitive UTF-8 plain text (up to 1,536 bytes).',
  waiting:'Waiting for the PC to accept the preview…', sending:'Waiting for the PC receipt…',
  received:'Preview shown on the PC. Not sent to Pi.', refused:'The PC declined or is unavailable.',
  unconfirmed:'Preview not confirmed. Check the PC; nothing was retried.',
};
export function attachmentCard({box,file,preview,status,send,remove,current,pickerScope=current,selection=pickerScope,photo=false,onPath=()=>false}){
  let savedPath='',picker,reselectFor,queued;
  const draw=x=>{
    if(!box || !file || (!photo&&!preview) || !status || !send || !remove)return;
    const reselect=reselectFor!==undefined && reselectFor===selection();
    const checking=!!queued && queued.scope===current();
    box.hidden=!x.available&&!reselect&&!checking;
    file.disabled=checking || !x.available || (x.busy && !x.canOffer);
    send.hidden=remove.hidden=!x.canOffer;
    if(!photo){preview.hidden=!x.canOffer;preview.textContent=x.preview??'';}
    if(x.status!=='filed-manual')savedPath='';
    status.textContent=checking?'Checking whether this watch is still ready\u2026':reselect?'Choose the file again. Your selection was not kept.':x.canOffer?(photo?`${x.w} × ${x.h} · ${Math.ceil(x.bytes/1024)} KB after removing metadata`:`${x.bytes} bytes · Text preview only`):
      (photo?({invalid:'Choose a supported JPEG up to 6 MB.',reading:'Preparing the JPEG on your phone…',
        waiting:'Waiting for the PC to accept the JPEG…',sending:'Saving on the PC…',filed:'Saved on the PC. Path added to your draft, not sent.',
        'folder-full':'Folder full. The PC did not save the JPEG.',
        'filed-manual':`Saved. Add this path when ready: ${savedPath}`,unconfirmed:'Save not confirmed. Check the PC; nothing was retried.'})[x.status]:undefined)??copy[x.status]??'';
  };
  const draft=attachmentDraft({current,photo,...(photo?{read:readJpegAttachment}:{}),onSaved:(scope,id)=>{
    savedPath=photoPath(id);return !!savedPath && onPath(scope,savedPath);
  },screen:text=>redact(text,{preservePaths:false})===text,
    send:(scope,row)=>{
      if(scope!==current() || scope.ws.readyState!==1 || scope.ws.bufferedAmount>16*1024)return false;
      scope.ws.send(JSON.stringify(row));return true;
    },onChange:draw});
  const clearQueue=()=>{clearTimeout(queued?.timer);queued=undefined;};
  function refresh(opening){
    const scope=current();
    if(opening?.scope!==scope||!scope||opening.requested||scope.ws.bufferedAmount>16*1024)return;
    opening.requested=true;
    // The relay answers this existing keepalive with current watch availability.
    try {scope.ws.send('ping');} catch { /* The bounded wait will ask for reselection. */ }
  }
  file?.addEventListener('click',()=>{
    const scope=current();
    picker=scope&&draft.snapshot().available?{scope,selection:selection()}:undefined;
  });
  file?.addEventListener('cancel',()=>{picker=undefined;});
  file?.addEventListener('change',()=>{
    const opening=picker;
    picker=undefined;
    const chosen=file.files?.length===1?file.files[0]:null;
    file.value='';
    if(!chosen||!opening||opening.selection!==selection())return;
    if(opening.lost||opening.scope!==pickerScope()){
      reselectFor=opening.selection;
      draw(draft.snapshot());
      return;
    }
    reselectFor=undefined;
    if(opening.scope===current()&&draft.snapshot().available){void draft.pick(chosen);return;}
    // The File object remains local and unread while awaiting a fresh availability frame.
    clearQueue();
    const wait=queued={...opening,file:chosen,until:performance.now()+3000};
    wait.timer=setTimeout(()=>expire(wait),3000);
    refresh(wait);
    draw(draft.snapshot());
  });
  function expire(wait){
    if(queued!==wait)return;
    clearQueue();
    if(selection()===wait.selection)reselectFor=wait.selection;
    draw(draft.snapshot());
  }
  send?.addEventListener('click',()=>draft.offer());
  remove?.addEventListener('click',()=>{draft.remove();file?.focus();});
  return {changed(){
    const selected=selection(), identity=pickerScope();
    if(reselectFor!==selected)reselectFor=undefined;
    if(picker && picker.selection!==selected)picker=undefined;
    else if(picker && picker.scope!==identity){
      reselectFor=selected;
      // Keep only the same-route marker; an old picker can never use a new grant.
      picker={selection:selected,lost:true};
    } else if(picker&&!current()){picker.interrupted=true;picker.requested=false;}
    if(queued && queued.scope!==identity){
      if(queued.selection===selected)reselectFor=selected;
      clearQueue();
    } else if(queued&&!current())queued.requested=false;
    draft.changed();
    refresh(queued??(picker?.interrupted?picker:null));
    draw(draft.snapshot());
  },close(){picker=reselectFor=undefined;clearQueue();draft.close();},busy:()=>!!queued||draft.snapshot().busy,
    receive:(ws,row)=>{
      const scope=current();
      if(scope?.ws!==ws||!draft.frame(scope,row)||row.t!=='attachment-available'||queued?.scope!==scope)return;
      if(performance.now()>=queued.until){expire(queued);return;}
      const chosen=queued.file;clearQueue();
      void draft.pick(chosen);
    }};
}
