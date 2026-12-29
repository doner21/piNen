import {randomUUID,createHash} from 'node:crypto';
import {chunkBytes} from './media-limits.mjs';
import {decodeMedia,encodeMedia,MEDIA_IDLE_MS,MEDIA_TOTAL_MS,mediaFrame,mediaLine,mediaRow,sameMedia} from './media-wire.mjs';

// Local endpoint for one managed window. The transport must supply a stable,
// host-owned binding (not derived from JSON) after checking the signed route.
// authority(scope, direction) checks pinned features/project/lease; canSend
// and submit use the SDK's separate single-turn grant, not watch-read auth.
export function mediaEndpoint({project,authority,screenLabel,screenText,canSend,submit,resolveLine=local=>local,now=Date.now}) {
  const spent=new Set(), receipts=new Map(), cap=128;
  let up,down,ended=false;
  const current=(scope,kind)=>{
    try{return !ended&&authority(scope,kind)===true;}catch{return false;}
  };
  const fresh=row=>now()<row.until&&now()<row.idle&&current(row.scope,row.kind);
  const touch=row=>{row.idle=Math.min(now()+MEDIA_IDLE_MS,row.until);};
  const reply=(t,row,extra)=>mediaRow(t,row,extra);
  function discard(kind,row){
    if(kind==='up'&&up===row){up=undefined;row.file.cancel();}
    if(kind==='down'&&down===row){down=undefined;row.file.close();}
  }
  function reap(){
    for(const row of [up,down])if(row&&!fresh(row))discard(row.kind,row);
    for(const [id,row] of receipts)if(!fresh(row))receipts.delete(id);
  }
  const timer=setInterval(reap,1000);timer.unref?.();
  function reserve(scope,kind,msg){
    if(!current(scope,kind)||spent.has(msg.id)||spent.size===cap)return null;
    const until=now()+MEDIA_TOTAL_MS;
    const row={...msg,scope,kind,until};touch(row);spent.add(msg.id);
    return row;
  }
  function offer(scope,address,relative){
    reap();
    if(down||!current(scope,'down'))return null;
    const row=reserve(scope,'down',mediaRow('media-offer',{...address,id:randomUUID()}));
    if(!row)return null;
    row.file=project.outgoing(relative,()=>fresh(row));
    if(!row.file)return null;
    const msg=mediaRow('media-offer',row,{name:row.file.name,size:row.file.size});
    if(!mediaFrame(msg)||screenLabel(msg.name)!==true){row.file.close();return null;}
    down=Object.assign(row,{next:0,last:-1,done:false,hash:createHash('sha256')});return msg;
  }
  const lineFields=row=>mediaLine(row.line)?{line:row.line}:undefined;
  function remember(row,answer){
    receipts.set(row.id,{...answer,scope:row.scope,kind:row.kind,until:row.until,idle:row.idle});
    discard(row.kind,row);
    return answer;
  }
  function result(row){
    if(row.phase==='accepted')return reply('media-done',row,lineFields(row));
    if(row.phase==='uncertain'||row.phase==='submitting')return reply('media-unknown',row);
    const at=row.file.offset();
    return at===null?reply('media-denied',row):reply('media-ack',row,{at});
  }
  async function receive(scope,msg){
    if(!mediaFrame(msg))return null;
    reap();
    if(msg.t==='media-open'){
      if(up||screenLabel(msg.name)!==true||screenText(msg.text)!==true||!current(scope,'up')||canSend(scope)!==true)return null;
      const row=reserve(scope,'up',msg);
      if(!row)return null;
      row.file=project.incoming(msg.size,()=>fresh(row),{chunkDigest:true});
      if(!row.file)return reply('media-denied',row);
      up=Object.assign(row,{phase:'staging'});return result(row);
    }
    const row=[up,down].find(r=>r&&scope===r.scope&&sameMedia(msg,r));
    if(!row||!fresh(row)){
      const record=msg.t==='media-status'&&receipts.get(msg.id);
      return record&&record.scope===scope&&sameMedia(msg,record)&&fresh(record)?reply(record.t,record,lineFields(record)):null;
    }
    if(msg.t==='media-cancel'){
      if(row.kind==='up'&&row.phase!=='staging')return result(row);
      discard(row.kind,row);return reply('media-denied',row);
    }
    if(row.kind==='down'){
      if(msg.t==='media-done'&&msg.line===undefined&&row.next===row.file.size){
        discard('down',row);return reply('media-done',row);
      }
      if(msg.t==='media-received'&&row.next===row.file.size){
        if(row.hash.copy().digest('hex')!==msg.sha)return null;
        touch(row);
        return remember(row,reply('media-done',row));
      }
      if(msg.t==='media-status')return reply('media-unknown',row);
      if(msg.t!=='media-read'||(msg.at!==row.last&&msg.at!==row.next))return null;
      const bytes=row.file.read(msg.at);
      if(!bytes)return reply('media-denied',row);
      if(msg.at===row.next)row.hash.update(createHash('sha256').update(bytes).digest());
      const data=encodeMedia(bytes);
      if(!data||!fresh(row))return null;
      touch(row);row.last=msg.at;row.next=msg.at+bytes.length;
      return reply('media-bytes',row,{at:msg.at,size:row.file.size,data});
    }
    if(msg.t==='media-status')return result(row);
    if(row.phase!=='staging')return null; // No implicit resend of commit.
    if(msg.t==='media-chunk'){
      if(msg.size!==row.size||msg.at!==row.file.offset())return null;
      const bytes=decodeMedia(msg.data,chunkBytes(msg.size,msg.at));
      if(!bytes)return null;
      const at=row.file.append(msg.at,bytes);
      if(at===null)return reply('media-denied',row);
      touch(row);return reply('media-ack',row,{at});
    }
    if(msg.t==='media-finish'){
      if(row.file.offset()!==row.size||canSend(scope)!==true)return null;
      // This is the sole commit edge. Set the latch before filesystem or SDK
      // effects. Don't report a definite failure after a possibly spent send.
      row.phase='submitting';touch(row);
      try{
        const reference=row.file.finish(msg.sha);
        let annotated=false;
        const accepted=reference&&fresh(row)&&await submit({scope,id:row.id,text:row.text,reference,live:()=>fresh(row),onLine:local=>{
          if(annotated||row.phase!=='submitting'||up!==row||!fresh(row)||local==null)return;
          annotated=true;
          try{const line=resolveLine(local);if(mediaLine(line))row.line=line;}catch{/* Receipt can stand without a line. */}
        }});
        row.phase=accepted===true?'accepted':'uncertain';
      }catch{row.phase='uncertain';}
      if(up!==row||!fresh(row))return null;
      return remember(row,result(row));
    }
    return null;
  }
  return {receive,offer,idle:()=>!ended&&!up&&!down,dispose(){ended=true;clearInterval(timer);reap();}};
}
