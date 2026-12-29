import {sentCards} from './sent-cards.mjs';
import {mediaFrame,mediaRow,sameMedia} from './media-wire.mjs';

// Local watch epoch, including the authenticated socket. Read replies never
// enter the regular transfer machine, its commit path or its receipt ledger.
export function sentWatch({scope,number,change,...ui}){
  let owner,index,read,last=0;
  const handles=new Map();
  const cards=sentCards({...ui,scope,pull:(key,msg,valid)=>new Promise(resolve=>{
    if(read||!valid()||owner!==key||key.ws.bufferedAmount>65536)return resolve();
    const r=read={msg,finish(x){if(read===r)read=null;clearTimeout(r.timer);resolve(x);}};
    r.timer=setTimeout(()=>r.finish(),5100);
    try{key.ws.send(JSON.stringify(msg));}catch{r.finish();}
  })});
  function reset(){
    read?.finish();clearTimeout(index?.timer);owner=index=undefined;last=0;handles.clear();cards.reset();
  }
  function sync(items){
    const key=scope();if(owner!==key){reset();owner=key;}
    if(!owner||!items)return;
    const lines=items.filter(item=>item.kind==='user'||item.role==='user').map(number).filter(Number.isSafeInteger);
    cards.retain(lines.map(n=>handles.get(n)));
    const tip=lines.at(-1);if(!tip||tip===last||index)return;
    last=tip;
    const msg=mediaRow('media-sent-index',{...key,id:crypto.randomUUID()});
    index={msg,timer:setTimeout(()=>{index=null;},5100)};
    try{key.ws.send(JSON.stringify(msg));}catch{clearTimeout(index.timer);index=null;}
  }
  function frame(ws,x){
    if(!owner||owner!==scope()||owner.ws!==ws||!mediaFrame(x))return false;
    if(index&&sameMedia(index.msg,x)&&x.t==='media-sent-items'){
      clearTimeout(index.timer);index=null;handles.clear();
      for(const item of x.items)handles.set(item.line,item.sent);
      change();return true;
    }
    if(read&&sameMedia(read.msg,x)&&['media-denied','media-bytes'].includes(x.t)){
      read.finish(x);return true;
    }
    return false;
  }
  function draw(node,line,text){
    const info=handles.get(line);
    if(!info||!owner||owner!==scope())return false;
    if(node.saved===info)return true;
    node.saved=info;node.media=node.bubble=node.receipt=undefined;
    const caption=info.caption??!['Image attached.','File attached.','Attachment sent.'].includes(text);
    return cards.draw(node,info,caption?text:'');
  }
  return {sync,frame,draw,reset};
}
