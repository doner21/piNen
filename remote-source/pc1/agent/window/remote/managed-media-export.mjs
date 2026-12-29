import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {mediaBudget,ticks} from './media-time.mjs';
import {MEDIA_IDLE_MS,MEDIA_TOTAL_MS,readBytes,mediaPc,mediaRow,sameMedia} from './media-wire.mjs';
import {chunkBytes,mediaLabel,mediaSize} from './media-limits.mjs';
import {sensitivePathPart} from './redact.mjs';
import {publicationTitle} from './window-chat-wire.mjs';

// A long hyphenated document title can look like one opaque credential.
// Recognized calendar titles retain their name. Other screened word
// sequences get a generic label. Pin and read the ORIGINAL outbox path.
function offerLabel(name,screen){
  if(!name||mediaLabel(name)!==name)return null;
  if(screen(name))return name;
  if(publicationTitle(name)&&screen(name.replaceAll('-',' ')))return name;
  const ext=name.split('.').at(-1).toLowerCase();
  const fallback=ext==='pdf'?'Document.pdf':ext==='mp4'?'Video.mp4':`Image.${ext}`;
  if(name.length<36||!/^([a-z]{1,16}|\d{1,4}(?:st|nd|rd|th)?)(?:-([a-z]{1,16}|\d{1,4}(?:st|nd|rd|th)?)){3,}\.(?:pdf|jpe?g|png|mp4)$/i.test(name)||
     sensitivePathPart(name)||!screen(name.replaceAll('-',' '))||!screen(fallback))return null;
  return fallback;
}

// A verified request for a new test payload needs no shell, file access or
// owner re-prompt. The synthetic source is disjoint from every outbox path.
export function sampleSize(path){
  if(typeof path!=='string'||!/^sample:[1-9][0-9]{0,8}$/.test(path))return 0;
  const n=Number(path.slice(7));return mediaSize(n)?n:0;
}
export const mediaExportParameters={type:'object',properties:{path:{type:'string',maxLength:180,
  description:'Prepare one non-secret file for Donald in ./remote-outbox/ under this bot’s project, not $HOME. Check it there and pass remote-outbox/FILENAME. For a verified bot asking for a new synthetic transfer test, sample:20000000 generates 20 MB of zeros. Not a substitute for a requested existing file.'}},required:['path'],additionalProperties:false};
// Capture the verified source before starting. A later turn, lost watch,
// revoked feature or replaced tool cannot inherit the pending download.
const peerGuards=new WeakMap();
export function bindPeerGuard(manager,guard){peerGuards.set(manager,guard);}
export function fileIntent(manager,input,active){
  const guard=peerGuards.get(manager),origin=guard?.note,path=input?.path;
  const prepared=origin?guard.prepared?.(path):undefined;
  const ok=()=>{
    try{return (!prepared||guard.prepared?.(path)===prepared)&&active()&&input?.path===path&&peerGuards.get(manager)===guard&&guard?.note===origin&&
      (!origin||guard.allows?.('pinen_send_file',input)===true);}catch{return false;}
  };
  if(origin){ok.peer=true;ok.safeText=guard.safeText;ok.prepared=prepared;}
  return ok;
}
// This is the relay handshake, not the phone's Receive countdown. A slow
// acknowledgement cannot renew the original transfer or its grant.
const ADMIT_MS=30_000;
// One in-flight export; admission transfers metadata only. The owner must
// request offset zero before any byte is read. The terminal success is bound
// to a phone-computed digest of the complete retained byte sequence.
export function managedMediaExport({project,live,connected,address,offer,send,screenLabel,
  locate=false,now=ticks}){
  let row, receipt;
  // Principal-scoped, bounded, in-memory provenance for opaque prepared data.
  // No file bytes or metadata on disk. Only a prior direct phone receipt
  // establishes a reusable digest; a peer cannot create that authority.
  const confirmed=new Map();
  const scoped=x=>live()&&project.current()&&sameMedia(x,{...address(),id:x.id})&&
    now()<x.total&&now()<x.idle&&x.intent();
  const reply=(x,t,fields)=>send(mediaPc(x.binding,x.until,mediaRow(t,x,fields)));
  function finish(x,status){
    if(row!==x)return;
    row=undefined;x.file?.close();x.signal?.removeEventListener('abort',x.abort);
    if(status==='cancelled'||status==='not-confirmed'){
      const reason=status==='cancelled'?'The phone stopped the transfer before confirming receipt.':
        x.waiting?'Could not reach a single signed-in phone in this chat. No offer was sent and no bytes were read. Open just this chat on one phone.':
        !x.binding&&now()>=x.idle?'No acknowledgement from the relay within 30 seconds. No bytes were read. Keep this chat open on one phone and ask for a fresh offer.':
        !x.binding?'The offer stopped before relay acknowledgement. No bytes were read.':
        now()>=x.total?'The transfer or access deadline expired.':
        x.sha?'All bytes were read but the phone receipt was missing or invalid.':
        now()>=x.idle&&x.at===0?'The offer timed out before any bytes were read. Ask Donald to tap Receive in this chat on the next offer.':
        now()>=x.idle?'The transfer timed out after a partial read.':
        'The transfer stopped before receipt was confirmed.';
      try{x.explain(reason+' Do not resend automatically. If Donald explicitly asks again, recheck the file and make one fresh offer.');}catch{}
    }
    x.resolve(status);
  }
  function revoke(x,status){
    if(x.binding&&connected()&&scoped(x))reply(x,'media-denied');
    finish(x,status);return true;
  }
  // Before the single publication, ask only about availability. No filename,
  // size or bytes leave the host. A lost admission is never a reason to retry.
  function probe(x){
    x.nextProbe=now()+2000;
    if(connected())offer(mediaRow('media-locate',x));
  }
  function tick(){
    if(row&&!scoped(row))finish(row,'not-confirmed');
    else if(row?.waiting&&now()>=row.nextProbe)probe(row);
    if(receipt&&(!live()||now()>=receipt.total))receipt=undefined;
  }
  function start(path,signal,intent,explain=()=>{}){
    tick();
    const refuse=why=>{explain(why);return Promise.resolve('not-offered');};
    const addr=address();
    if(row)return refuse('Another file is still pending in this chat. Finish or decline it first.');
    if(!connected()||!live()||!Number.isSafeInteger(addr.base)||!addr.g)return refuse('The phone link is not ready for a file.');
    if(!intent()||signal?.aborted)return refuse('This request is no longer active.');
    const sample=intent.peer?sampleSize(path):0;
    const name=offerLabel(sample?`Sample-${sample}.bin`:typeof path==='string'&&path.startsWith('remote-outbox/')?path.slice(14):'',screenLabel);
    if(!name)return refuse('The path or filename failed the safety check. Use remote-outbox/ and a short plain filename.');
    return new Promise(resolve=>{
      const x=row={...addr,id:randomUUID(),total:now()+MEDIA_TOTAL_MS,idle:now()+ADMIT_MS,at:0,resolve,intent,signal,explain,path,content:createHash('sha256'),
        aggregate:createHash('sha256')};
      // Pin the file and extent here, but don't read any bytes until the
      // exact authenticated receiver explicitly pulls.
      let missing=false,sizeError;
      x.sample=sample;
      x.file=sample?{size:sample,read:at=>Buffer.alloc(chunkBytes(sample,at)),close(){}}:project.outgoing(path,()=>row===x&&scoped(x)&&connected(),()=>{missing=true;},code=>{sizeError=code;});
      if(!x.file){
        explain(sizeError==='too-large'?'File too large. Maximum 100 MB (100,000,000 bytes). Nothing was offered.':
          sizeError==='empty'?'The file is empty. Nothing was offered.':missing?'File not found in this bot’s project outbox. Prepare it in ./remote-outbox/ from the project directory, not the home folder. Nothing was offered.'
          :'The outbox file could not be opened safely. Check its location, size and file type.');
        return finish(x,'not-offered');
      }
      // A prior receipt proves byte identity, not clearance for later peer
      // text. Keep text bounded and screened even after a direct delivery.
      x.known=/\.(txt|md)$/i.test(path)?undefined:(intent.prepared?.digest??confirmed.get(path));
      if(intent.peer&&!sample&&((intent.prepared&&x.file.size!==intent.prepared.size)||(!x.known&&!(/\.(txt|md)$/i.test(path)&&x.file.size<=4096)))){
        explain('This opaque file has no verified prepared copy in this session. No bytes sent.');return finish(x,'not-offered');
      }
      x.abort=()=>revoke(x,'not-confirmed');signal?.addEventListener('abort',x.abort,{once:true});
      const message=mediaRow('media-offer',x,{name,size:x.file.size,...(x.file.size>131072?{wide:true}:{})});
      if(locate){x.waiting=message;x.idle=Math.min(x.total,now()+MEDIA_IDLE_MS);probe(x);}
      else if(!offer(message)){explain('The PC link could not publish the file offer.');finish(x,'not-offered');}
    });
  }
  function input(packet,current){
    if(!mediaBudget(packet)||!connected()||!live()||!current()||packet.expiresAt<=now())return false;
    const msg=packet.row;
    const exact=x=>x&&sameMedia(x,msg)&&x.binding===packet.binding&&x.until===packet.until;
    if(exact(receipt)&&(msg.t==='media-status'||msg.t==='media-received'&&receipt.sha===msg.sha)&&now()<receipt.total&&project.current()&&
       sameMedia(receipt,{...address(),id:msg.id}))return reply(receipt,'media-done');
    const x=row;
    if(!x||!scoped(x)||!sameMedia(x,msg))return false;
    if(x.waiting){
      if(msg.t!=='media-present')return false;
      const message=x.waiting;
      x.waiting=undefined;x.idle=Math.min(x.total,now()+ADMIT_MS);
      x.description={message,binding:packet.binding,until:packet.until,deadline:Math.min(x.idle,packet.expiresAt)};
      if(!offer(message)){x.explain('The PC link could not publish the file offer.');finish(x,'not-offered');}
      return true;
    }
    if(msg.t==='media-describe'){
      const d=x.description;
      if(x.at!==0||!d||d.binding!==packet.binding||d.until!==packet.until||d.deadline<=now())return false;
      // The relay may have admitted this intent before noticing the phone
      // socket was closed. It keeps the admission; this is not a new offer.
      x.description=undefined; // One read-only response, even if transport loses it.
      return send(mediaPc(d.binding,d.until,{...d.message,t:'media-description'}));
    }
    if(msg.t==='media-admit'){
      if(x.binding)return false;
      x.binding=packet.binding;x.until=packet.until;x.total=Math.min(x.total,packet.expiresAt);
      x.idle=Math.min(x.total,now()+MEDIA_IDLE_MS);
      return true;
    }
    if(!exact(x))return false;
    x.total=Math.min(x.total,packet.expiresAt);
    if(msg.t==='media-cancel')return revoke(x,'cancelled');
    if(msg.t==='media-read'){
      const wide=msg.wide===true,length=readBytes(x.file.size,msg.at,wide);
      if((msg.at!==x.at&&msg.at!==x.last)||!length||x.wide!==undefined&&x.wide!==wide)return false;
      x.wide=wide;x.description=undefined;
      if(x.intent.peer&&!x.sample&&!x.checked){
        // Inspect the pinned handle only after the phone explicitly pulls.
        const known=x.known,hash=createHash('sha256');x.partPins=new Map();
        for(let at=0;at<x.file.size;){
          const part=x.file.read(at);
          if(!part||part.length!==chunkBytes(x.file.size,at)||!scoped(x))return revoke(x,'not-confirmed');
          if(!known){
            let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(part);}catch{return revoke(x,'not-confirmed');}
            if(!x.intent.safeText?.(text))return revoke(x,'not-confirmed');
          }
          x.partPins.set(at,createHash('sha256').update(part).digest('hex'));
          hash.update(part);at+=part.length;
        }
        if(known&&hash.digest('hex')!==known)return revoke(x,'not-confirmed');
        x.checked=true;
      }
      const parts=[];
      for(let n=0;n<length;){
        const part=x.file.read(msg.at+n);
        if(!part||part.length!==chunkBytes(x.file.size,msg.at+n)||x.intent.peer&&!x.sample&&
          (!scoped(x)||x.partPins?.get(msg.at+n)!==createHash('sha256').update(part).digest('hex')))return revoke(x,'not-confirmed');
        parts.push(part);n+=part.length;
      }
      const bytes=Buffer.concat(parts,length),data=bytes.toString('base64');
      if(!current()||!scoped(x)||!data)return false;
      if(msg.at===x.at){
        x.content.update(bytes);x.aggregate.update(createHash('sha256').update(bytes).digest());
        x.last=msg.at;x.at+=bytes.length;
        if(x.at===x.file.size)x.sha=x.aggregate.digest('hex');
      }
      x.idle=Math.min(x.total,now()+MEDIA_IDLE_MS);
      return reply(x,'media-bytes',{at:msg.at,size:x.file.size,data,...(wide?{wide:true}:{})});
    }
    if(msg.t==='media-received'&&x.sha){
      if(!timingSafeEqual(Buffer.from(x.sha,'hex'),Buffer.from(msg.sha,'hex')))return revoke(x,'not-confirmed');
      receipt={g:x.g,base:x.base,id:x.id,binding:x.binding,until:x.until,total:x.total,sha:x.sha};
      if(!x.intent.peer){
        confirmed.set(x.path,x.content.digest('hex'));
        if(confirmed.size>32)confirmed.delete(confirmed.keys().next().value);
      }
      reply(x,'media-done');finish(x,'received');return true;
    }
    return false;
  }
  return {start,input,tick,idle:()=>!row,dispose(){if(row)finish(row,'not-confirmed');receipt=undefined;}};
}
