import { closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Local owner switches alongside the installed PC code, never read from a
// project or set by a phone, Worker, model, or inherited environment variable.
const markerNames={peers:'peer-messages.on',handoff:'handoff.on',text:'text-attachments.on',photo:'photo-uploads.on',one:'one-send.on',mediaUpload:'media-upload.on',mediaExport:'media-export.on',discovery:'bots-discovery.on',chat:'window-chat.on',lifecycle:'bots-lifecycle.on',project:'project-retire.on'};
const same=(a,b)=>a.dev===b.dev && a.ino===b.ino && a.mtimeNs===b.mtimeNs && a.size===b.size;
function readMarker(path){
  if(realpathSync.native(path)!==path)throw new Error('Noncanonical feature switch');
  const before=lstatSync(path,{bigint:true});
  if(!before.isFile()||before.nlink!==1n||before.size!==3n)throw new Error('Invalid feature switch');
  const fd=openSync(path,'r');
  try {
    const data=Buffer.alloc(3), st=fstatSync(fd,{bigint:true});
    if(!same(before,st)||readSync(fd,data)!==3||!data.equals(Buffer.from('on\n'))||
        !same(st,lstatSync(path,{bigint:true})))throw new Error('Invalid feature switch');
    return st;
  }finally{closeSync(fd);}
}
export function pinFeature(feature){
  const name=Object.hasOwn(markerNames,feature)?markerNames[feature]:null;
  if(!name)return null;
  const path=fileURLToPath(new URL(`./${name}`,import.meta.url));
  try {
    const initial=readMarker(path);
    let active=true;
    return ()=>{
      if(active)try{
        const current=readMarker(path);
        active=same(initial,current)&&(!['peers','discovery','chat','lifecycle','project'].includes(feature)||initial.ctimeNs===current.ctimeNs);
      }catch{active=false;}
      return active;
    };
  }catch{return null;}
}
