import {closeSync,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,opendirSync,readSync,unlinkSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {MEDIA_CHUNK} from './media-limits.mjs';
import {join} from 'node:path';
import {canonicalPath} from './gate.mjs';
import {decodePhoto,normalizedPhoto,photoPath} from './web/photo-wire.mjs';
import {decodeOneFile,fileSize} from './web/one-send-wire.mjs';

export const opaqueExtension=bytes=>bytes.length>=8 && /^%PDF-[12]\.[0-9]$/.test(Buffer.from(bytes.subarray(0,8)).toString('latin1'))?'pdf':'bin';

// Shared one-send conversion; never use a phone-provided path or filename.
export function prepareOne(row,live,opaque){
  const {kind,data}=row.attachment;
  const bytes=kind==='file'?decodeOneFile(data):decodePhoto(data);
  if(!bytes||!live())return null;
  if(kind==='image')return normalizedPhoto(bytes)?{text:row.text||'Image attached.',image:{type:'image',mimeType:'image/jpeg',data}}:null;
  const file=opaque?.(bytes,live);
  if(!file)return null;
  const reference=`.remote-uploads/${file}.${opaqueExtension(bytes)}`;
  return {text:`${row.text}${row.text?'\n\n':''}Attached file: ${reference}`,reference};
}
const stat=p=>lstatSync(p,{bigint:true,throwIfNoEntry:false});
const same=(a,b)=>!!a&&!!b&&a.dev===b.dev&&a.ino===b.ino;
const cap=32;
const ignoreName='.gitignore';
const rule=Buffer.from('*\n'); // Covers both generated JPEGs and unacknowledged temp files.
function ignoreOk(path){
  if(!canonicalPath(path,'file'))return false;
  const initial=stat(path);
  const fd=openSync(path,'r');
  try{
    const st=fstatSync(fd,{bigint:true});
    const bytes=Buffer.alloc(rule.length);
    return st.isFile()&&st.nlink===1n&&st.size===BigInt(rule.length)&&same(initial,st)&&
      readSync(fd,bytes)===bytes.length&&bytes.equals(rule)&&same(st,stat(path));
  }finally{closeSync(fd);}
}
// Targets are pinned to the managed broker's canonical project path. The
// ignore rule protects normal Git staging, not privileged same-account edits,
// force-add, or already-tracked files. Never overwrite a project-owned rule.
export function projectPhotos(project,{opaque=false,published}={}){
  if(!canonicalPath(project,'directory'))return null;
  const pin=stat(project),dir=join(project,'.remote-uploads'),ignore=join(dir,ignoreName);
  const projectOk=()=>canonicalPath(project,'directory')&&same(pin,stat(project));
  const safeDir=folder=>projectOk()&&folder?.isDirectory()&&canonicalPath(dir,'directory')&&same(folder,stat(dir));
  function inspect(){
    if(!projectOk())return 'unavailable';
    const folder=stat(dir);
    if(!folder)return 'ready';
    if(!safeDir(folder))return 'unavailable';
    const scan=opendirSync(dir);let count=0;
    try{for(let item;(item=scan.readSync());)if(item.name!==ignoreName&&++count>=cap)return 'full';}
    finally{scan.closeSync();}
    if(!safeDir(folder)||(stat(ignore)&&!ignoreOk(ignore)))return 'unavailable';
    return 'ready';
  }
  const status=()=>{try{return inspect();}catch{return 'unavailable';}};
  function save(bytes,live){
    if(opaque ? !(bytes instanceof Uint8Array && fileSize(bytes.length)) : !normalizedPhoto(bytes))return null;
    let folder,temp,fd,inode,confirmed;
    try{
      if(!live()||status()!=='ready')return null;
      if(!stat(dir))try{mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
      folder=stat(dir);
      if(!safeDir(folder)||!live())return null;
      if(!stat(ignore)){
        try{
          const ruleFd=openSync(ignore,'wx',0o600);
          try{writeFileSync(ruleFd,rule);fsyncSync(ruleFd);}finally{closeSync(ruleFd);}
        }catch(e){if(e.code!=='EEXIST')throw e;}
      }
      const safe=()=>safeDir(folder)&&ignoreOk(ignore)&&live();
      if(!safe()||status()!=='ready')return null;
      const id=randomUUID(),name=join(project,opaque?`.remote-uploads/${id}.${opaqueExtension(bytes)}`:photoPath(id));
      temp=join(dir,`.pending-${id}`);
      fd=openSync(temp,'wx',0o600);inode=fstatSync(fd,{bigint:true});
      if(!safe()||!same(inode,stat(temp)))return null;
      writeFileSync(fd,bytes);fsyncSync(fd);
      if(!safe()||!same(inode,stat(temp))||fstatSync(fd,{bigint:true}).size!==BigInt(bytes.length))return null;
      closeSync(fd);fd=undefined;
      linkSync(temp,name); // Same-volume, atomic and no overwrite.
      if(!safeDir(folder)||!same(inode,stat(name)))return null;
      confirmed=id;return id;
    }catch{return null;}
    finally{
      if(fd!==undefined)try{closeSync(fd);}catch{}
      if(inode)try{if(safeDir(folder)&&same(inode,stat(temp)))unlinkSync(temp);}catch{}
      if(opaque&&confirmed&&published)try{
        const hashes=[];
        for(let at=0;at<bytes.length;at+=MEDIA_CHUNK)hashes.push(createHash('sha256').update(bytes.subarray(at,at+MEDIA_CHUNK)).digest('hex'));
        published({project,root:pin,folder,inode,reference:`.remote-uploads/${confirmed}.${opaqueExtension(bytes)}`,size:bytes.length,hashes});
      }catch{} // Optional read-back can't change whether publication succeeded.
    }
  }
  return Object.assign(save,{status});
}
