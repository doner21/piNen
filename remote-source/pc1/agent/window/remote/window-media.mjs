import {ticks} from './media-time.mjs';
import {randomUUID} from 'node:crypto';
import {managedMediaUpload} from './managed-media-upload.mjs';
import {managedMediaExport} from './managed-media-export.mjs';
import {mediaProject} from './media-project.mjs';
import {pinFeature} from './feature-switch.mjs';
import {phoneText} from './phone-message.mjs';
import {redact} from './redact.mjs';
import {MEDIA_TOTAL_MS,mediaPc,mediaRow,sameMedia} from './media-wire.mjs';

// Adapt the existing transfer endpoints to the one-at-a-time signed chat
// exchange. The wire never supplies a project path, PC binding or deadline.
export function windowMedia({cwd,selected,turn,one,sources,canRead}){
  const up=one&&pinFeature('mediaUpload'),down=pinFeature('mediaExport');
  if(!up&&!down)return;
  const project=mediaProject(cwd,{published:sources?.published});if(!project)return;
  const address=Object.freeze({g:randomUUID(),base:0});
  const scopes=new Map();let closed=false,pending,offered,receipt;
  const live=()=>!closed&&selected()&&project.current();
  const uploadLive=()=>!!up&&live()&&one()&&up();
  const exportLive=()=>!!down&&live()&&down();
  const screenLabel=name=>redact(name)===name;
  const common={project,address:()=>address,connected:live,screenLabel,send(packet){
    const p=pending;
    if(!p||!p.active()||!sameMedia(packet.row,p.msg)||packet.binding!==p.scope.binding||packet.until!==p.scope.until)return false;
    p.reply=packet.row;return true;
  }};
  const upload=up&&managedMediaUpload({...common,live:uploadLive,turn,
    screenText:text=>text===''||phoneText(text),phone:{
      canStageMedia:()=>!!pending?.valid?.()&&uploadLive(),
      commitMedia({text,reference,live:staged}){
        const p=pending;
        if(!p?.valid?.()||!staged()||!uploadLive())return false;
        const payload={reference,caption:!!text,text:`${text?`${text}\n\n`:''}Attached file: ${reference}`};
        return p.submit(payload,()=>pending===p&&staged()&&uploadLive()&&p.valid());
      }
    }});
  const scope=()=>({binding:randomUUID(),until:ticks()+MEDIA_TOTAL_MS});
  const download=down&&managedMediaExport({...common,live:exportLive,offer(msg){
    if(!exportLive()||offered)return false;
    const x=offered={...scope(),msg};
    // Metadata only. Bind the first explicit offset-zero pull to one document.
    if(download.input({...mediaPc(x.binding,x.until,mediaRow('media-admit',msg)),expiresAt:x.until},exportLive))return true;
    offered=undefined;return false;
  }});
  const tick=setInterval(()=>{download?.tick();if(receipt&&ticks()>=receipt.until)receipt=undefined;},1000);
  tick.unref();
  async function offer(path,signal,intent,explain){
    if(!download||!exportLive()||offered)return 'not-offered';
    const task=download.start(path,signal,intent,explain),x=offered;
    try{return await task;}finally{if(offered===x)offered=undefined;}
  }
  function info(){
    download?.tick();
    const mode=(uploadLive()?1:0)|(exportLive()?2:0);
    return mode?{g:address.g,mode,...(mode&2&&offered&&!offered.tab?{offer:offered.msg}:{})}:undefined;
  }
  async function receive(input,active,valid,submit){
    const {tab,media:msg,direction}=input;
    const deny={media:mediaRow('media-denied',msg)};
    const uploading=direction==='up',enabled=uploading?uploadLive:exportLive;
    if(pending||!active()||!enabled()||msg.g!==address.g||msg.base!==0)return deny;
    if(msg.t==='media-sent'&&!uploading){
      const source=sources?.lookup(msg.asset,kind=>kind===msg.kind&&active()&&exportLive()&&
        (kind==='stream'?uploadLive():canRead(kind)));
      const bytes=source?.read(msg.at,msg.preview);
      return bytes&&active()&&exportLive()?{media:mediaRow('media-bytes',msg,{at:msg.at,size:msg.preview?bytes.length:source.info.size,data:bytes.toString('base64')})}:deny;
    }
    let x;
    if(uploading){
      x=scopes.get(msg.id);
      if(msg.t==='media-open'){
        if(x||scopes.size>=128||!valid?.())return deny;
        x={...scope(),tab};scopes.set(msg.id,x);
      }
    }else{
      download.tick();
      x=sameMedia(offered?.msg,msg)?offered:sameMedia(receipt?.msg,msg)?receipt:null;
      if(x===receipt&&receipt&&msg.t==='media-status'&&receipt.tab===tab&&ticks()<receipt.until)
        return {media:mediaRow('media-done',msg)};
      if(x===offered&&offered&&!x.tab&&(msg.t==='media-cancel'||msg.t==='media-read'&&msg.at===0))x.tab=tab;
    }
    if(!x||x.tab!==tab||ticks()>=x.until)return deny;
    const p=pending={msg,scope:x,active,valid,submit};
    try{
      const packet={...mediaPc(x.binding,x.until,msg),expiresAt:x.until};
      if(uploading)await upload.input(packet,active);
      else download.input(packet,active);
      if(!enabled()||!active())return null;
      if(!uploading&&p.reply?.t==='media-done')receipt=x;
      return p.reply?{media:p.reply}:deny;
    }finally{pending=undefined;}
  }
  return {info,receive,offer,idle:()=>!closed&&!pending&&!offered&&(!upload||upload.idle())&&(!download||download.idle()),dispose(){closed=true;clearInterval(tick);upload?.dispose();download?.dispose();scopes.clear();offered=receipt=undefined;}};
}
