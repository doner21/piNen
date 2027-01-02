import { hook } from './remote-templates.mjs';
import { MEDIA_BYTES, mediaMp4 } from './media-limits.mjs';
import { mediaLine } from './media-wire.mjs';
import { saveCard,savedCards } from './media-cards.mjs';
import { mediaTransfer } from './media-transfer.mjs';

export const mediaBytes=n=>n<1024?`${n} B`:n<1024*1024?`${(n/1024).toFixed(1)} KB`:`${(n/1_000_000).toFixed(1)} MB`;
// Let the browser clip the stem to the available width. Keep the extension
// and a few preceding characters visible; never shorten the actual download.
export function fileLabel(node,name){
  if(node.title===name&&node.childElementCount===2)return;
  const parts=Array.from(name),dot=parts.lastIndexOf('.');
  const cut=dot>0&&parts.length-dot<=12?Math.max(1,dot-3):Math.max(1,parts.length-5);
  const stem=document.createElement('span'),tail=document.createElement('span');
  stem.textContent=parts.slice(0,cut).join('');tail.textContent=parts.slice(cut).join('');
  node.title=name;node.dir='ltr';node.replaceChildren(stem,tail);
}
export function mediaIcon(icon,kind){
  const use=icon?.localName==='use'?icon:icon?.querySelector('use');
  use?.setAttribute('href',kind==='video'?'icons-2.svg#pr-video':'icons.svg#document-chip');
}
export function previewType(b,name=''){
  // Require both the suffix and an ID3 or MPEG Layer III header. Keep
  // unknown bytes download-only; never navigate to file content.
  if(/\.mp3$/i.test(name)&&b.length>=4){
    const id3=b.length>=10&&b[0]===73&&b[1]===68&&b[2]===51&&b[3]>=2&&b[3]<=4;
    const frame=b[0]===255&&(b[1]&0xe6)===0xe2&&(b[1]&0x18)!==8&&
      (b[2]&0xf0)!==0xf0&&(b[2]&12)!==12;
    if(id3||frame)return 'audio/mpeg';
  }
  if(mediaMp4(b))return 'video/mp4';
  const starts=(...bytes)=>bytes.every((n,i)=>n===b[i]);
  if(starts(0xff,0xd8,0xff))return 'image/jpeg';
  if(starts(137,80,78,71,13,10,26,10))return 'image/png';
  const tag=(a,z)=>String.fromCharCode(...b.subarray(a,z));
  if(['GIF87a','GIF89a'].includes(tag(0,6)))return 'image/gif';
  if(tag(0,4)==='RIFF'&&tag(8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(tag(12,16)))return 'image/webp';
  return '';
}
export const deliveredLine=({line,after})=>mediaLine(line)&&Number.isSafeInteger(after)&&line>after?line:undefined;

export function transferCard({clone,action,remove}){
  const root=clone('transfer'),get=name=>hook(root,name);
  const name=get('filename'),meta=get('file-meta'),progress=get('progress'),note=get('upload-error');
  const retry=get('upload-retry'),cancel=get('remove');
  retry.type=cancel.type='button';
  retry.addEventListener('click',()=>{if(!retry.disabled)action();});
  cancel.addEventListener('click',()=>{if(!cancel.disabled)remove();});
  let countdown;
  return {root,draw(x,live,receiveBlocked=false){
    clearTimeout(countdown);
    const offered=x.phase==='offered',unconfirmed=x.phase==='unconfirmed',failed=x.phase==='failed';
    fileLabel(name,x.name);
    mediaIcon(get('file-icon'),x.kind);
    meta.textContent=offered?mediaBytes(x.size):`${Math.floor(100*x.at/x.size)}%`; 
    progress.max=x.size;progress.value=x.at;progress.hidden=offered||failed||unconfirmed;
    progress.setAttribute('aria-label',`Transfer ${x.name}`);
    const status=x.reason==='resume-expired'?'Offer expired. Ask for a fresh offer. Tap Receive again when it appears.':
      x.reason==='resume-denied'?'Previous offer unavailable. Ask for a fresh offer. Tap Receive again when it appears.':
      x.reason==='storage'?'Download failed. Could not assemble the file on this device.':
      x.reason==='denied'?'Download stopped. The file is no longer available.':
      x.reason==='timeout'?(x.committed?'Receipt not confirmed. Check before requesting another copy.':'Download stopped. Transfer timed out.'):
      x.resuming&&['paused','receiving'].includes(x.phase)?'Resuming…':
      {sending:x.committed?'Confirming delivery…':'Uploading…',receiving:x.committed?'Confirming receipt…':'Receiving…',
      paused:'Transfer paused.',retry:'Transfer interrupted.',failed:'Transfer stopped.',unconfirmed:'Delivery not confirmed. Nothing was retried.'}[x.phase]??'';
    const mb=n=>(n/1e6).toFixed(2);
    note.hidden=false;
    if(offered){
      // Paint only the label. Never rebuild a button under a finger, restart
      // the transfer timer, or send anything to keep an offer alive.
      const deadline=performance.now()+x.remainingMs;
      function tick(){
        const ms=Math.max(0,deadline-performance.now()),s=Math.ceil(ms/1000);
        note.textContent=s?`Expires in ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`:'Offer expired';
        if(s)countdown=setTimeout(()=>{if(root.isConnected)tick();},Math.max(1,ms-(s-1)*1000));
      }
      if(receiveBlocked)note.textContent='Finish or cancel the paused download before receiving another file.';
      else tick();
    }else note.textContent=x.reason==='offer-expired'?'Offer expired. Ask the bot to resend.':`${status} ${mb(x.at)} / ${mb(x.size)} MB`;
    const label=offered?'Receive':'Retry';
    retry.hidden=!(offered||x.canRetry||x.phase==='retry');
    retry.disabled=!live||(offered?receiveBlocked:!x.canRetry);
    if(retry.textContent!==label)retry.textContent=label;
    retry.setAttribute('aria-label',`${label} ${x.name}`);
    cancel.disabled=!live||x.committed&&!unconfirmed;
    cancel.setAttribute('aria-label',`${offered?'Decline':unconfirmed||failed?'Dismiss':'Cancel'} ${x.name}`);
  }};
}

// Blob URLs belong to this live grant, persisted copies to one conversation.
export function mediaView({clone,scope,binding,visible,access,change,uploaded,openImage,closeImage,
  objectURL=URL,room,position=()=>0,receiveBlocked=()=>false, ...timing}){
  let sent,offer,book;
  const cards=new Map();
  const address=()=>transfer.available(2)&&visible()&&scope()?room?.():null;
  function forget(){for(const row of cards.values())release(row);cards.clear();book=null;}
  function insert(row,prefix){
    const {blob,id}=row;
    if(cards.has(id))return;
    const type=previewType(prefix,row.name);
    row.pdf=/\.pdf$/i.test(row.name)&&String.fromCharCode(...prefix.slice(0,5))==='%PDF-';
    row.size=blob.size;row.type=type;row.key??=Symbol('received');
    row.downloadURL=blobURL(blob,'application/octet-stream');
    if(type)row.url=blobURL(blob,type);
    cards.set(id,row);
  }
  function reconcile(){
    const key=address();
    if(book&&book.key!==key)forget();
    if(book||!key)return;
    const owner=book={key};
    savedCards(key).then(async rows=>{
      for(const row of rows){
        const head=new Uint8Array(await row.blob.slice(0,64).arrayBuffer());
        if(owner!==book||key!==address())return;
        insert(row,head);
      }
      if(rows.length&&book===owner)change();
    }).catch(()=>{});
  }
  function release(entry){
    if(!entry)return;
    entry.closePDF?.();
    const {video,source,image,download,url,downloadURL}=entry;
    if(video){video.pause();source.removeAttribute('src');video.load();}
    if(entry.audio){entry.audio.pause();entry.audio.removeAttribute('src');entry.audio.load();}
    if(image)image.removeAttribute('src');
    if(download)download.removeAttribute('href');
    if(url){closeImage(url);objectURL.revokeObjectURL(url);}
    if(downloadURL)objectURL.revokeObjectURL(downloadURL);
  }
  function sync(){
    const down=transfer.status('down');
    if(down && offer?.id!==down.id){
      offer={id:down.id,key:Symbol('received media'),after:position()};
    }else if(!down)offer=undefined;
    reconcile();
    change();
  }
  const local=()=>({scope:scope(),address:binding()});
  const current=e=>e&&e.scope===scope()&&e.address===binding();
  function blobURL(blob,type){
    try{
      const url=objectURL.createObjectURL(blob.slice(0,blob.size,type));
      return typeof url==='string'&&url.startsWith('blob:')&&url.length>5?url:undefined;
    }catch{return undefined;}
  }
  function describe(entry){
    const save=!!entry.downloadURL;
    const label=entry.saving?'Saving…':entry.temporary?(save?'Not kept · Save now':'Not kept'):(save?'Saved · Save again':'Saved in this chat');
    entry.meta.textContent=`${mediaBytes(entry.size)} · ${label}`;
    if(!entry.notice)return;
    if(entry.pdf&&save&&!entry.pdfFailed){entry.notice.textContent='';return;}
    const kept=entry.saving?'Received. Checking storage.':entry.temporary?'No copy was saved on this device.':'A copy is stored in this chat.';
    // A PDF signature only makes a file eligible for a local preview attempt.
    const preview=entry.url&&!entry.playFailed;
    const options=entry.pdf&&entry.pdfFailed?(save?'PDF preview failed. You can save the file.':'PDF preview failed. Save is unavailable.'):
      entry.pdf?'Save unavailable. You can try opening the PDF here.':
      save?'Preview unavailable. You can save the file.':
      preview?'Save unavailable. You can still preview the file here.':
      entry.type?'Save and preview are unavailable.':'Save unavailable. This file cannot be opened here.';
    entry.notice.textContent=`${kept} ${options}`;
  }
  function playable(entry,root,allowed){
    const audio=entry.type==='audio/mpeg';
    const control=audio?(entry.audio=document.createElement('audio')):player(entry);
    if(audio){
      control.className='pr-audio';control.controls=true;control.preload='metadata';
      control.setAttribute('aria-label',`Play ${entry.name}`);
    }
    const unavailable=()=>{
      if(!control.isConnected||cards.get(entry.id)!==entry||entry.playFailed)return;
      entry.playFailed=true;
      if(entry.notice){describe(entry);return;}
      const note=document.createElement('small');note.className='pr-play-error';note.setAttribute('role','status');
      note.textContent='Cannot play this file here. Use Save instead.';root.append(note);
    };
    control.addEventListener('error',unavailable);
    entry.source?.addEventListener('error',unavailable);
    control.addEventListener('play',()=>{
      if(!allowed()){control.pause();return;}
      for(const other of cards.values())if(other!==entry){other.audio?.pause();other.video?.pause();}
    });
    root.append(control);
    if(audio)control.src=entry.url;
  }
  function player(entry){
    if(entry.video)return entry.video;
    const video=entry.video=clone('player'),source=entry.source=hook(video,'video-source');
    video.setAttribute('aria-label',`Play ${entry.name}`);
    video.removeAttribute('autoplay');video.controls=true;video.playsInline=true;video.autoplay=false;
    source.type='video/mp4';source.src=entry.url;
    return video;
  }
  const transfer=mediaTransfer({scope,binding,visible,...timing,change:sync,
    uploaded(value){
      const line=deliveredLine(value);
      if(line!==undefined){
        release(sent);
        const {name,size:bytes,text,mp4,file}=value;
        sent={...local(),line,name,bytes,text,kind:mp4?'video':'file'};
        if(mp4&&file?.size<=MEDIA_BYTES)sent.url=blobURL(file,'video/mp4');
      }
      uploaded(value,line);
    },
    downloaded({id,name,blob,prefix}){
      if(offer?.id!==id||cards.has(id)||blob.size>MEDIA_BYTES)return;
      const target=address();if(!target)return;
      const row={...offer,name,blob,at:Date.now(),saving:true};
      insert(row,prefix);
      saveCard(target,row).catch(()=>{row.temporary=true;}).finally(()=>{
        row.saving=false;if(cards.get(id)===row)change();
      });
    },
  });
  function clearPreviews(){release(sent);sent=undefined;forget();}
  const live=bit=>visible()&&transfer.available(bit);
  return {transfer,player,
    sent:line=>current(sent)&&sent.line===line?sent:undefined,
    received:()=>[...Array.from(cards.values()).sort((a,b)=>a.at-b.at),...(offer?[offer]:[])],
    suspend(){clearPreviews();transfer.suspend();},
    changed(){
      if(sent&&!current(sent)){release(sent);sent=undefined;}
      if(!visible())sent?.video?.pause();
      transfer.changed();reconcile();
    },
    reset(){clearPreviews();offer=undefined;transfer.reset();},
    drawReceived(node,row){
      if(row!==offer&&cards.get(row.id)!==row)return;
      const down=transfer.status('down');
      if(!node.mediaRoot){node.mediaRoot=clone('received-media');node.append(node.mediaRoot);}
      const root=node.mediaRoot;
      const active=()=>offer===row&&node.isConnected&&live(2)&&access();
      if(cards.get(row.id)===row){
        const entry=row;
        const allowed=()=>cards.get(entry.id)===entry&&node.isConnected&&live(2)&&address()===book?.key&&access();
        if(node.mediaEntry===entry){describe(entry);return;}
        node.mediaEntry=entry;entry.notice=undefined;entry.playFailed=false;
        const a=entry.download=clone('download');
        fileLabel(hook(a,'filename'),entry.name);
        entry.meta=hook(a,'file-meta');
        if(entry.downloadURL){
          a.href=entry.downloadURL;a.download=entry.name;
          a.setAttribute('aria-label',`Save again ${entry.name}, ${mediaBytes(entry.size)}`);
          a.addEventListener('click',e=>{if(!allowed())e.preventDefault();});
          const save=document.createElement('span');save.className='pr-save-label';save.textContent='Save';a.append(save);
        }else{
          // Preserve the file description, not a dead Save affordance.
          for(const attr of ['href','download','aria-label','data-pr'])a.removeAttribute(attr);
          a.setAttribute('aria-disabled','true');
          for(const icon of a.querySelectorAll('.pr-icon'))icon.remove();
        }
        root.classList.add('pr-file-card');root.replaceChildren(a);
        if(!entry.downloadURL||entry.type&&!entry.url||entry.pdf){
          const note=entry.notice=document.createElement('small');note.className='pr-play-error';
          note.setAttribute('role','status');note.hidden=!!(entry.pdf&&entry.downloadURL&&!entry.pdfFailed);root.append(note);
        }
        describe(entry);
        if(entry.pdf){
          const open=document.createElement('button');open.type='button';open.className='pr-open-document';
          const outcome=ok=>{
            if(cards.get(entry.id)!==entry||node.mediaEntry!==entry)return;
            entry.pdfFailed=!ok;
            open.textContent=ok?'View PDF':'Retry PDF preview';
            open.setAttribute('aria-description',ok?'Open a local preview':'Retry the failed local preview');
            entry.notice.hidden=!!(ok&&entry.downloadURL);describe(entry);
          };
          open.textContent=entry.pdfFailed?'Retry PDF preview':'View PDF';open.setAttribute('aria-label',`Open ${entry.name}`);
          open.onclick=async()=>{
            if(!allowed()||open.disabled)return;
            open.disabled=true;
            try{const {previewPDF}=await import('./pdf-preview.mjs');if(allowed())previewPDF(entry,open,allowed,outcome);}
            catch{if(allowed())outcome(false);}
            finally{open.disabled=false;}
          };
          root.prepend(open);
        }else if(entry.url&&['video/mp4','audio/mpeg'].includes(entry.type))playable(entry,root,allowed);
        else if(entry.url&&entry.type.startsWith('image/')){
          const button=document.createElement('button');button.className='pr-open-document';
          button.type='button';button.textContent='View photo';
          button.setAttribute('aria-label',`Open ${entry.name}`);
          button.addEventListener('click',()=>{
            if(allowed())openImage(button,entry.url,entry.name);
          });
          root.append(button);
        }
      }else if(down?.id===row.id){
        if(!node.mediaCard){
          node.mediaCard=transferCard({clone,action(){
            if(!active())return;
            if(transfer.status('down')?.phase==='offered'){if(!receiveBlocked())transfer.accept(row.id);}
            else transfer.retry('down',row.id);
          },remove(){
            if(active()&&!transfer.dismiss('down',row.id))transfer.cancel('down',row.id);
          }});
          root.append(node.mediaCard.root);
        }
        node.mediaCard.draw(down,live(2),receiveBlocked());
      }
    },
  };
}
