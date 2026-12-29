import {sentSources} from './sent-source.mjs';
import {mediaBudget} from './media-time.mjs';
import {mediaLine,mediaRow,mediaPc} from './media-wire.mjs';

// Scope is exactly one managed watch generation. Retain the PC serial from
// capture, not an inferred transcript position or a caption match.
export function managedSent({manager,current,allowed,address,send}){
  const sources=sentSources(current),index=new Map();
  function remember(line,payload,message,id,caption){
    if(!mediaLine(line)||!payload||!current()||index.has(line))return;
    try{
      const original=payload.text;
      const selected=()=>message.role==='user'&&(typeof message.content==='string'?message.content===original:message.content?.[0]?.text===original)&&
        manager.getBranch().some(e=>e.type==='message'&&e.message===message);
      const sent=payload.image?sources.savedImage(message,selected,id,caption):sources.admit(payload,selected,id,caption);
      if(!sent)return;
      index.set(line,sent);while(index.size>128)index.delete(index.keys().next().value);
    }catch{} // Optional history cannot change a submission result.
  }
  function input(packet,connected){
    const q=packet?.row;
    if(q?.t!=='media-sent-index'&&q?.t!=='media-sent')return false;
    try{
      const live=()=>mediaBudget(packet)>0&&connected()&&current()&&address().g===q.g&&address().base===q.base;
      if(!live())return true;
      let reply;
      if(q.t==='media-sent-index'){
        const items=[];
        for(const [line,sent] of index)if(sources.lookup(sent.asset,allowed))items.push({line,sent});
        reply=mediaRow('media-sent-items',q,{items});
      }else{
        const source=sources.lookup(q.asset,kind=>kind===q.kind&&allowed(kind)&&live());
        const bytes=source?.read(q.at,q.preview);
        reply=bytes?mediaRow('media-bytes',q,{at:q.at,size:q.preview?bytes.length:source.info.size,data:bytes.toString('base64')}):mediaRow('media-denied',q);
      }
      if(live())send(mediaPc(packet.binding,packet.until,reply));
    }catch{} // Expiry/revocation ends a read, never a watch or a turn.
    return true;
  }
  return {published:sources.published,remember,input,close(){sources.close();index.clear();}};
}
