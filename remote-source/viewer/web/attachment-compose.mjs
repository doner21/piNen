import {attachmentDraft} from './attachment-draft.mjs';
import {ATTACH_BYTES,attachmentFrame} from './attachment-wire.mjs';
import {redact} from './attachment-screen.mjs';
import {readJpegAttachment,sourceType,SOURCE_LIMIT} from './photo-normalize.mjs';
import {photoPath} from './photo-wire.mjs';
import {ONE_SEND_BYTES,ONE_FILE_BYTES,encodeOne} from './one-send-wire.mjs';
import {MEDIA_BYTES,mediaLabel,mediaMp4} from './media-limits.mjs';

// File names are not consulted. Generic picker MIME is allowed, not trusted.
// Positive classification still goes through the original full validators.
export async function mediaCandidate(file,allowed,live) {
  if(!(file instanceof Blob)||!file.size||!live())return null;
  if(allowed.stream && file.size>MEDIA_BYTES)return {kind:'over-stream'};
  if ((!allowed.text && !allowed.photo && !allowed.file && !allowed.stream) ||
      file.size>Math.max(allowed.photo?SOURCE_LIMIT:0,allowed.file?ONE_FILE_BYTES:ATTACH_BYTES) && !allowed.file && !allowed.stream) return null;
  const generic=!file.type || file.type==='application/octet-stream';
  try {
    const prefix=new Uint8Array(await file.slice(0,64).arrayBuffer());
    if (!live()) return null;
    const type=sourceType(prefix),limit=allowed.max===ONE_FILE_BYTES?ONE_FILE_BYTES:ONE_SEND_BYTES;
    if(type && (!allowed.stream||file.size<=SOURCE_LIMIT) && allowed.photo)return {kind:'photo',blob:file.slice(0,file.size,type)};
    const mp4=mediaMp4(prefix),video=mp4||(!type&&file.type.startsWith('video/'));
    if(allowed.stream && (video || (allowed.source==='files' && file.size>(allowed.file?limit:ATTACH_BYTES))))
      return {kind:'stream',blob:file,mp4,video};
    // A video never downgrades to an opaque POST, even if Files is still enabled.
    if(video||type)return null;
    if (allowed.file)return file.size<=limit?{kind:'file',blob:file}:{kind:'too-large',limit};
    if (allowed.text && file.size<=ATTACH_BYTES && (generic || file.type==='text/plain'))
      return {kind:'text',blob:file.slice(0,file.size,'text/plain')};
  } catch { /* Not a candidate. */ }
  return null;
}

// One selection and transfer lane for all three native picker entry points.
// The action opens the picker; no action sends to Pi or bypasses the gates.
export function attachmentCompose({identity,current,revision,binding=()=>identity(),enabled,onChange,onPath,stream,clock=()=>performance.now(),send=(s,m)=>s.ws.send(m)}) {
  let opening,queued,reading,active,name,owner,status='',lastPath='',generic,mediaScope,media={},onePending=false,uncertain=false,chosen,streamDraft;
  const up=()=>stream?.status('up');
  const snapshot=kind=>kind==='stream'?streamDraft:kind==='file'?generic:drafts[kind]?.snapshot();
  const streamReady=()=>!!current()&&stream?.available(1)===true;
  const expose=()=>{
    const d=active && snapshot(active);
    const online=!!current();
    const available={text:online && enabled.text && drafts.text.snapshot().available,photo:online && enabled.photo && drafts.photo.snapshot().available};
    const transfer=up();
    const draft=active==='stream'?{bytes:d.bytes,canOffer:streamReady(),video:d.video}:d;
    onChange({available:{...available,file:online && current()===mediaScope && media.file===true,stream:streamReady()},kind:active,name,transfer,
      draft:draft&&{...draft,pending:draft.pending||onePending,canOffer:draft.canOffer&&!uncertain},status:status||d?.status||'empty',path:lastPath,
      locked:!!(opening||queued||reading||d?.pending||onePending||transfer),busy:!!(opening||queued||reading||d?.busy||onePending||transfer)});
  };
  const draft=(kind,opts)=>attachmentDraft({current:()=>enabled[kind]?current():null,clock,...opts,screen:text=>redact(text,{preservePaths:false})===text,
    send:(scope,row)=>{
      if (scope!==current() || scope.ws.readyState!==1 || scope.ws.bufferedAmount>16*1024) return false;
      send(scope,JSON.stringify(row));return true;
    },onChange:expose});
  const drafts={text:draft('text',{}),photo:draft('photo',{photo:true,read:readJpegAttachment,onSaved:(scope,id)=>{
    lastPath=photoPath(id);return !!lastPath && onPath(scope,lastPath);
  }})};
  const ready=()=>({text:enabled.text && drafts.text.snapshot().available,photo:enabled.photo && drafts.photo.snapshot().available,file:current()===mediaScope && media.file===true,max:media.max,stream:streamReady()});
  const available=(source,a)=>source==='files'?(a.file||a.text||a.photo||a.stream):a.photo||(source==='photos'&&a.stream);
  // No deadline on the native chooser or a hidden page. Once a File has
  // returned, bound only the visible wait for fresh capability announcements.
  let waiting;
  function stopWait(){clearTimeout(waiting);waiting=undefined;}
  function dropQueue(){stopWait();queued=undefined;}
  function stale(wait){
    if(queued!==wait)return;
    dropQueue();if(wait.rev===revision())status='reselect';expose();
  }
  function ping(wait){
    const s=current();
    if(s && !waiting)waiting=setTimeout(()=>stale(wait),10000);
    if(s && wait.address===binding() && wait.scope!==s){wait.scope=s;wait.fresh={};wait.ping=false;}
    if(s && wait.scope===s && !wait.ping && s.ws.readyState===1 && s.ws.bufferedAmount<=16*1024){
      wait.ping=true;try{send(s,'ping');}catch{/* A later authenticated return may reannounce availability. */}
    }
  }
  function queue(wait){
    queued={...wait,scope:null,fresh:{},ping:false};status='checking';ping(queued);
  }
  function release(wait){
    if(queued!==wait || wait.scope!==current() || wait.address!==binding())return;
    const allowed={...wait.fresh,file:mediaScope===wait.scope && media.file===true,max:media.max,stream:streamReady()};
    const known=wait.allowed;
    if(known.photo&&!allowed.photo)return;
    // Classify with the current rights. Never require an unrelated stream
    // grant for a photo or small file, and never turn a video into a file.
    if(wait.source==='files' && ((known.text&&!allowed.text)||(known.file&&!allowed.file)))return;
    if(available(wait.source,allowed)){dropQueue();void classify(wait,allowed);}
  }
  async function classify(wait,allowed){
    if(!available(wait.source,allowed) || wait.scope!==current())return;
    const token=reading=wait;
    const live=()=>reading===token && wait.scope===current() && wait.rev===revision() && wait.address===binding();
    status='checking';expose();
    const next=await mediaCandidate(wait.file,{source:wait.source,text:allowed.text && wait.source==='files',file:allowed.file && wait.source==='files',max:allowed.max,photo:allowed.photo,stream:wait.source!=='camera'&&allowed.stream},live);
    if(!live()){if(reading===token){reading=undefined;status='reselect';expose();}return;}
    if(next?.kind==='stream'&&!streamReady()){reading=undefined;status='reselect';expose();return;}
    if(!next || next.kind==='too-large'||next.kind==='over-stream'){
      reading=undefined;status=next?.kind==='over-stream'?'file-over-100m':next?.limit===ONE_FILE_BYTES?'file-over-1m':next?.kind==='too-large'?'file-over-96k':'invalid';expose();return;
    }
    let ok,unsupported=false;
    if(next.kind==='stream'){
      streamDraft={file:next.blob,bytes:next.blob.size,mp4:next.mp4,video:next.video,busy:true};ok=true;
    }else if(next.kind==='file'){
      try{
        const bytes=new Uint8Array(await next.blob.arrayBuffer());
        const data=encodeOne(bytes,allowed.max===ONE_FILE_BYTES?ONE_FILE_BYTES:ONE_SEND_BYTES);
        if(live() && data && bytes.length===next.blob.size){generic={data,bytes:bytes.length,canOffer:true,busy:true};ok=true;}
      }catch{/* Unreadable file. */}
    }else ok=await drafts[next.kind].pick(next.blob,()=>{unsupported=true;});
    if(!live()){if(reading===token){reading=undefined;status='reselect';expose();}return;}
    reading=undefined;
    if(!ok){status=unsupported?'unsupported-photo':'invalid';expose();return;}
    const previous=active;
    active=next.kind;owner=wait.scope;chosen=wait;status='';lastPath='';uncertain=false;
    name=wait.file.name?.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').slice(0,120)|| (active==='photo'?'Photo.jpg':'Text file');
    if(active==='stream')name=mediaLabel(wait.file.name?.slice(0,160))??(next.video?'Video':'File');
    if(previous==='stream' && active!=='stream')streamDraft=undefined;
    if(previous==='file' && active!=='file')generic=undefined;
    else if(previous && previous!==active)drafts[previous]?.remove();
    expose();
  }
  return {
    open(source){
      const scope=current();
      if(!['camera','photos','files'].includes(source) || !scope || !available(source,ready()) || opening || queued || reading || (active && snapshot(active).pending) || onePending || up())return null;
      status='';
      opening={scope,source,rev:revision(),address:binding(),interrupted:false,allowed:ready()};expose();return opening;
    },
    picked(token,file){
      if(!token || opening!==token)return;
      opening=undefined;
      if(!file || token.rev!==revision()){expose();return;}
      if(!token.address || token.address!==binding()){status='reselect';expose();return;}
      if(token.source!=='camera'&&token.allowed.stream&&file.size>MEDIA_BYTES){status='file-over-100m';expose();return;}
      const allowed=ready();
      if(!token.interrupted && token.scope===current() && available(token.source,allowed)){void classify({...token,file},allowed);return;}
      // The native File stays local. Wake on fresh capability, not a timer;
      // only the same authenticated viewer, bot, generation, base and route.
      queue({...token,file});expose();
    },
    offer(){if(!current() || !active || active==='stream' || opening || queued || reading || uncertain)return false;status='';return drafts[active]?.offer()===true;},
    startStream(text,after){
      if(active!=='stream'||chosen?.address!==binding()||!streamReady()||opening||queued||reading||onePending||up())return false;
      status='';
      const {file,video,mp4}=streamDraft;
      return stream.start({file,name,kind:video?'video':'file',mp4,text,after});
    },
    restoreStream({file,name:label,kind,mp4}){
      const s=current();
      if(!s||!(file instanceof Blob)||opening||queued||reading||onePending||up()||active&&streamDraft?.file!==file)return false;
      chosen={address:binding()};owner=s;active='stream';name=label;
      streamDraft={file,bytes:file.size,video:kind==='video',mp4,busy:true};status='upload-interrupted';expose();return true;
    },
    finishStream(){if(active==='stream')this.remove();},
    take(){
      const s=current(), d=snapshot(active), kind=active==='photo'?'image':active==='file'?'file':null;
      if(!s || owner!==s || !kind || !d || !d.canOffer || opening || queued || reading || onePending || uncertain || s!==mediaScope || media[kind]!==true || (kind==='file'&&d.bytes>(media.max??ONE_SEND_BYTES)))return null;
      onePending=true;
      const capsule={body:{kind,data:d.jpeg??d.data},name,bytes:d.bytes,w:d.w,h:d.h};
      expose();return capsule;
    },
    finish(outcome){
      if(!onePending)return;
      onePending=false;
      if(outcome==='received')this.remove();
      else {uncertain=outcome==='unknown';status=uncertain?'unconfirmed':'refused';expose();}
    },
    remove(){if(opening || queued || reading || (active && snapshot(active).pending) || onePending || up())return;
      const previous=active;active=name=owner=generic=chosen=streamDraft=undefined;uncertain=false;status=lastPath='';if(previous)drafts[previous]?.remove();expose();},
    changed(){
      const s=identity();
      if(mediaScope && mediaScope!==s){mediaScope=undefined;media={};}
      const address=binding();
      if(opening && (opening.address!==address || opening.rev!==revision()))opening=undefined;
      if(opening && (!current() || s!==opening.scope))opening.interrupted=true;
      if(reading && reading.scope!==current()){
        const was=reading;reading=undefined;
        if(address && address===was.address)queue(was);else status='reselect';
      }
      if(queued && queued.address!==address)stale(queued);
      else if(queued && !current()){stopWait();queued.scope=null;queued.ping=false;queued.fresh={};}
      if(active==='stream'){
        if(!address||chosen?.address!==address){active=name=owner=chosen=streamDraft=undefined;status=lastPath='';}
        else owner=s;
      }
      const transient=owner && owner===s && !current();
      // Hidden native picker on the same transport: preserve the local draft,
      // but in-progress transfer is uncertain and cannot be rearmed.
      if(!transient || (active && snapshot(active).pending)){
        const pending=onePending || (active && snapshot(active).pending);
        if(owner && owner!==s){
          const preserve=chosen && chosen.address===address && !pending && !uncertain;
          if(preserve && !queued && !opening)queue(chosen);
          active=name=owner=generic=chosen=undefined;onePending=uncertain=false;
          if(!preserve)status=pending?'unconfirmed':'';lastPath='';
        }
        else if(transient && pending)status='unconfirmed';
        drafts.text.changed();drafts.photo.changed();
      }
      if(queued){ping(queued);if(queued)release(queued);}expose();
    },
    close(){opening=reading=active=name=owner=generic=chosen=mediaScope=streamDraft=undefined;media={};onePending=uncertain=false;status='';lastPath='';dropQueue();drafts.text.close();drafts.photo.close();expose();},
    busy:()=>!!(opening||queued||reading||(active && snapshot(active).busy) || onePending || up() || stream?.status('down')),
    // Discovered windows receive a complete signed capability snapshot on
    // each read instead of incremental watch announcements. No legacy offers.
    oneSnapshot(scope,mask){
      if(!scope||scope!==current()||![1,2,3].includes(mask))return;
      mediaScope=scope;media={file:!!(mask&1),image:!!(mask&2),max:ONE_FILE_BYTES};
      if(media.image)drafts.photo.oneAvailable(scope);
      expose();
    },
    receive(ws,msg){
      const s=current(),kind=msg?.photo===true?'photo':'text';
      if(msg?.t==='attachment-one-send'){
        if(s?.ws===ws && s.g===msg.g && s.base===msg.base && (Object.keys(msg).length===4 || (Object.keys(msg).length===5 && msg.kind==='file' && msg.max===ONE_FILE_BYTES)) && ['image','file'].includes(msg.kind) && enabled[msg.kind==='image'?'photo':'text']){
          if(mediaScope!==s){mediaScope=s;media={};}
          media[msg.kind]=true;if(msg.max===ONE_FILE_BYTES)media.max=msg.max;
          if(queued)release(queued);expose();
        }
        return;
      }
      if(s?.ws!==ws || !enabled[kind] || !attachmentFrame(msg) || !drafts[kind].frame(s,msg))return;
      if(msg.t==='attachment-result' && msg.accepted && active===kind){active=name=owner=chosen=undefined;status=drafts[kind].snapshot().status;expose();}
      if(msg.t!=='attachment-available')return;
      const wait=queued;
      if(!wait || wait.scope!==s)return;
      wait.fresh[kind]=true;
      release(wait);
    },
  };
}
