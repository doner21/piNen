import {hook} from './remote-templates.mjs';
import {decodePhoto} from './photo-wire.mjs';
import {fileLabel,mediaBytes,mediaIcon,transferCard} from './media-ui.mjs';

const notes={reselect:'Choose the file again. Your selection was not kept.',invalid:'Can’t read this file.',
  'file-over-100m':'Choose a file up to 100 MB.', 'file-over-1m':'Choose a file up to 1 MiB.', 'file-over-96k':'This window accepts files up to 96 KiB.',
  'unsupported-photo':'Unsupported photo type',received:'Text preview ready on the PC.',filed:'JPEG saved. Review the path in your draft before sending.',
  'filed-manual':'JPEG saved. The path could not be added to your draft.',
  refused:'The PC refused this attachment.', 'folder-full':'The project’s attachment folder is full.',
  unconfirmed:'Delivery unconfirmed. Check the PC.', 'upload-interrupted':'Upload interrupted, tap to send again'};

export function attachmentControls(form,{canUse,changed,clone,stream,canControlStream}) {
  const get=name=>hook(form,name);
  const attach=get('attach'),menu=get('menu'),chip=get('chip'),filename=get('filename'),meta=get('file-meta');
  const thumbnail=get('thumbnail'),glyph=chip.querySelector('svg'),remove=get('remove'),feedback=get('status');
  const sources=['camera','photos','files'].map(key=>({key,button:get(`attach-${key}`),input:get(`pick-${key}`)}));
  const photos=sources.find(s=>s.key==='photos').input, files=sources.find(s=>s.key==='files').input;
  const photoAccept=photos.getAttribute?.('accept')??null, fileAccept=files.getAttribute?.('accept')??null;
  const glyphUse=glyph?.querySelector?.('use'), glyphHref=glyphUse?.getAttribute?.('href');
  let controller,state,open=false,thumbSource,url,lastNote='',card,cardId,streamIcon,streamPick=false;
  function closeMenu(focus=false){
    if(!open)return;
    open=false;menu.hidden=true;attach.setAttribute('aria-expanded','false');
    if(focus && !attach.disabled && !form.hidden)attach.focus({preventScroll:true});
  }
  function showThumbnail(src){
    if(src===thumbSource)return;
    thumbSource=src;
    if(url)URL.revokeObjectURL(url);
    const bytes=src && decodePhoto(src);
    url=bytes?URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'})):undefined;
    if(url)thumbnail.src=url;
    else thumbnail.removeAttribute('src');
    thumbnail.hidden=!url;glyph.hidden=!!url;
  }
  function draw(){
    const x=state||{}, live=canUse()&&!form.hidden;
    const modes=x.available;
    for(const {key,button} of sources)button.disabled=!live || !!x.locked || !(modes?.photo || (key!=='camera'&&modes?.stream) || (key==='files'&&(modes?.text||modes?.file)));
    if(streamPick!==!!modes?.stream){
      streamPick=!!modes?.stream;
      if(streamPick){photos.setAttribute('accept',[photoAccept||'image/*','video/*'].join(','));files.removeAttribute('accept');}
      else for(const [input,accept] of [[photos,photoAccept],[files,fileAccept]]){
        if(accept===null)input.removeAttribute('accept');else input.setAttribute('accept',accept);
      }
    }
    attach.hidden=!modes?.text&&!modes?.photo&&!modes?.file&&!modes?.stream&&!x.name;
    attach.disabled=sources.every(({button})=>button.disabled);
    if(attach.disabled)closeMenu();
    const transfer=x.transfer;
    chip.hidden=!x.name||!!transfer;
    if(transfer?.id!==cardId){
      card?.root.remove();card=undefined;cardId=transfer?.id;
      if(transfer){
        const {id}=transfer;
        const active=()=>cardId===id&&canControlStream();
        card=transferCard({clone,action:()=>{if(active())stream.retry('up',id);},remove:()=>{
          if(active()&&(stream.dismiss('up',id)||stream.cancel('up',id))){controller.finishStream();if(!attach.disabled)attach.focus({preventScroll:true});}
        }});
        chip.before(card.root);
      }
    }
    if(transfer)card.draw(transfer,!form.hidden&&canControlStream(false));
    const kind=x.kind==='stream'?(x.draft?.video?'video':'file'):undefined;
    if(streamIcon!==kind){
      streamIcon=kind;
      if(kind)mediaIcon(glyph,kind);
      else if(glyphHref!=null)glyphUse.setAttribute('href',glyphHref);
      else glyphUse?.removeAttribute('href');
    }
    if(x.name)fileLabel(filename,x.name);
    else {filename.textContent='';filename.removeAttribute('title');}
    remove.disabled=!!x.locked || !live;
    remove.setAttribute('aria-label',x.name?`Remove ${x.name}`:'Remove attachment');
    if(!x.draft?.pending)showThumbnail(x.draft?.jpeg);
    const label=x.draft?.pending?'Uploading…':x.locked&&x.status==='checking'?'Checking…':
      x.status==='unconfirmed'?'Unconfirmed':x.kind==='stream'?mediaBytes(x.draft.bytes):x.draft?.bytes?`${x.draft.bytes<1024?`${x.draft.bytes} B`:`${(x.draft.bytes/1024).toFixed(1)} KB`}`:'';
    if(meta.textContent!==label)meta.textContent=label;
  }
  attach.addEventListener('click',()=>{
    if(attach.disabled)return;
    if(open){closeMenu(true);return;}
    open=true;menu.hidden=false;attach.setAttribute('aria-expanded','true');
    sources.find(({button})=>!button.disabled)?.button.focus({preventScroll:true});
  });
  document.addEventListener('pointerdown',e=>{if(open && !menu.contains(e.target) && !attach.contains(e.target))closeMenu();});
  document.addEventListener('keydown',e=>{if(open && e.key==='Escape'){e.preventDefault();closeMenu(true);}});
  addEventListener('popstate',()=>closeMenu());
  for(const {key,button,input} of sources){
    let token;
    button.addEventListener('click',()=>{
      if(button.disabled || !open || !canUse())return;
      closeMenu();
      token=controller.open(key);if(!token)return;
      input.value='';
      try{input.click();}catch{controller.picked(token,null);token=undefined;}
    });
    const finish=e=>{const file=e.type==='change'?input.files?.[0]:null;input.value='';controller.picked(token,file);token=undefined;};
    input.addEventListener('change',finish);
    input.addEventListener('cancel',finish);
  }
  remove.addEventListener('click',()=>{if(!remove.disabled){controller.remove();attach.focus({preventScroll:true});}});
  return {bind(value){controller=value;},draw,closeMenu,
    hasChip:()=>!!state?.name,blocked:()=>!!state?.locked,
    isStream:()=>state?.kind==='stream',streaming:()=>!!state?.transfer,
    startStream:(text,after)=>controller.startStream(text,after),
    canSend:()=>state?.draft?.canOffer===true && !state.locked,
    send:()=>controller.offer(),take:()=>controller.take(),finish:result=>controller.finish(result),
    update(x){
      state=x;
      const note=notes[x.status]||'';
      if(note!==lastNote){if(note || feedback.textContent===lastNote)feedback.textContent=note;lastNote=note;}
      changed();draw();
    }};
}
