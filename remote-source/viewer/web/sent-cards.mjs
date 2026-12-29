import {admittedLabel} from './sent-labels.mjs';
import {hook} from './remote-templates.mjs';
import {fileLabel,mediaBytes,previewType} from './media-ui.mjs';
import {mediaFrame,sameMedia,mediaRow,decodeMedia,sentInfo} from './media-wire.mjs';
import {chunkBytes} from './media-limits.mjs';

// No image decoder or URL is selected by the sender. A preview is a small
// grid of RGB565 samples derived by the PC from the normalized JPEG.
function picture(bytes){
  const [w,h]=bytes;
  if(!w||!h||w>96||h>96||bytes.length!==2+2*w*h)throw Error();
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d'),frame=ctx.createImageData(w,h);
  for(let i=0;i<w*h;i++){
    const p=(bytes[i*2+2]<<8)|bytes[i*2+3];
    frame.data.set([(p>>11)*255/31,((p>>5)&63)*255/63,(p&31)*255/31,255],4*i);
  }
  ctx.putImageData(frame,0,0);return new Promise(resolve=>c.toBlob(resolve,'image/png')); 
}

// One reader per chat. The transport owns authorization, generation and
// renewal. Blob URLs and queued preview work cannot outlive that binding.
export function sentCards({clone,openImage,closeImage,scope,pull}){
  const entries=new Map();let active,queue=Promise.resolve(),full;
  function release(e){
    if(e.download)URL.revokeObjectURL(e.download);
    if(e.url){closeImage(e.url);URL.revokeObjectURL(e.url);}
    if(e.video){e.video.pause();e.video.removeAttribute('src');e.video.load();}
    e.url=e.video=e.download=undefined;e.link?.removeAttribute('href');
  }
  function dispose(e){release(e);if(e.thumb)URL.revokeObjectURL(e.thumb);if(full===e)full=undefined;}
  function reset(){for(const e of entries.values())dispose(e);entries.clear();active=full=undefined;}
  function retain(rows){
    const key=scope();if(active!==key){reset();active=key;}
    const keep=new Set(rows.map(x=>x?.asset));
    for(const [id,e] of entries)if(!keep.has(id)){dispose(e);entries.delete(id);}
  }
  function live(e){return active&&active===scope()&&entries.get(e.info.asset)===e&&e.node.isConnected;}
  function paint(e){
    const {info,area}=e,{kind,size}=info,name=e.name??info.name;
    const link=e.link=clone('download'),meta=e.meta=hook(link,'file-meta');
    fileLabel(hook(link,'filename'),name);link.removeAttribute('href');link.removeAttribute('download');
    link.removeAttribute('aria-label');area.replaceChildren();
    const photo=kind==='image'&&e.thumb&&!e.gone;
    if(photo||e.url&&e.type?.startsWith('image/')){
      const pics=clone('thumbnails'),button=e.button=clone('image'),img=hook(button,'image');
      img.src=e.url||e.thumb;img.alt=name;button.setAttribute('aria-label',`Open ${name}`);
      button.addEventListener('click',()=>{
        if(!live(e))return;
        if(e.url)openImage(button,e.url,name);else load(e,false,true);
      });
      pics.append(button);area.append(pics);
    }
    if(e.video)area.append(e.video);
    if(e.gone){meta.textContent='No longer available';link.setAttribute('aria-disabled','true');link.lastElementChild.remove();}
    else if(e.download){
      meta.textContent=`${mediaBytes(size)} · Save`;link.href=e.download;link.download=name;
      link.setAttribute('aria-label',`Save ${name}`);
      link.addEventListener('click',event=>{if(!live(e)||link!==e.link)event.preventDefault();});
    }else{
      meta.textContent=e.loading?e.progress:e.retry?'Try again':`${mediaBytes(size)} · Open`;
      link.setAttribute('role','button');link.tabIndex=0;link.setAttribute('aria-label',`Load ${name}`);
      link.addEventListener('click',event=>{event.preventDefault();load(e,false,kind==='image');});
      link.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();link.click();}});
    }
    if(!photo||e.download||e.retry||e.loading&&!e.preview)area.append(link);
  }
  function load(e,preview,open=false){
    if(e.loading||e.gone||e.download||!live(e))return;
    e.loading=true;e.preview=preview;e.retry=false;e.progress='Opening…';paint(e);
    queue=queue.then(async()=>{
      const {info}=e,{asset,kind,size}=info,name=e.name??info.name;
      const id=crypto.randomUUID(),start=performance.now(),parts=[];
      const current=()=>live(e)&&performance.now()-start<900000;
      try{
        for(let at=0;at<size;){
          if(!current())throw Error();
          const q=mediaRow('media-sent',{...active,id},{asset,kind,at,...(preview?{preview:true}:{})});
          const x=await pull(active,q,current);
          if(!current()||!mediaFrame(x)||!sameMedia(x,q))throw Error();
          if(x.t==='media-denied'){e.gone=true;return;}
          if(x.t!=='media-bytes'||x.at!==at||x.wide||!(preview?x.size<size&&x.size<=18434:x.size===size))throw Error();
          const bytes=decodeMedia(x.data,chunkBytes(x.size,at));if(!bytes)throw Error();
          if(preview){const thumb=await picture(bytes);if(!thumb||!current())throw Error();e.thumb=URL.createObjectURL(thumb);return;}
          parts.push(bytes);at+=bytes.length;e.progress=`${Math.floor(100*at/size)}%`;e.meta.textContent=e.progress;
        }
        const type=previewType(parts[0]);if(kind==='image'&&type!=='image/jpeg')throw Error();
        // Retain at most one full original, never an unbounded transcript of files.
        if(full&&full!==e){release(full);if(live(full))paint(full);}
        full=e;e.type=type;
        const blob=new Blob(parts,{type:'application/octet-stream'});
        e.download=URL.createObjectURL(blob);
        if(type)e.url=URL.createObjectURL(blob.slice(0,size,type));
        if(type==='video/mp4'){
          e.video=clone('player');e.video.src=e.url;e.video.controls=true;e.video.playsInline=true;
          e.video.setAttribute('aria-label',`Play ${name}`);
        }
      }catch{e.retry=true;}
      finally{
        e.loading=false;
        if(live(e)){paint(e);if(open&&e.button&&e.url)openImage(e.button,e.url,name);}
      }
    }).catch(()=>{});
  }
  function draw(node,info,text){
    if(!sentInfo(info))return false;
    const wrap=clone('sent-turn'),caption=hook(wrap,'caption');
    caption.textContent=text;caption.hidden=!text;
    node.className=wrap.className;node.replaceChildren(wrap.firstElementChild);
    const area=hook(node,'sent-media');let e=entries.get(info.asset);
    if(e&&(e.info.size!==info.size||e.info.kind!==info.kind||e.info.name!==info.name)){dispose(e);e=null;}
    if(!e){
      e={info};entries.set(info.asset,e);
      if(info.tag&&active)admittedLabel(active.g,info).then(name=>{
        if(name&&live(e)){e.name=name;paint(e);}
      }).catch(()=>{});
    }
    e.node=node;e.area=area;paint(e);
    if(info.kind==='image'&&!e.thumb&&!e.retry)queueMicrotask(()=>load(e,true));
    return true;
  }
  return {draw,retain,reset};
}
