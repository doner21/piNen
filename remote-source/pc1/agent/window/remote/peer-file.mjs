import {createHash,randomUUID} from 'node:crypto';
import {constants,closeSync,fsyncSync,fstatSync,linkSync,lstatSync,mkdirSync,openSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mediaProject} from './media-project.mjs';
import {mediaLabel} from './media-limits.mjs';
import {exact} from './protocol.mjs';
import {noteText} from './peer-wire.mjs';
import {sensitivePathPart} from './redact.mjs';

export const handoffNote='Prepared PNG handoff for Donald.';
export const peerFileNameMax=160;
const legacyName=/^[a-z][a-z0-9_-]{0,39}\.png$/i;
const control=/[\p{C}\u2028\u2029]/u;
const invalidLeaf=/[\/\\:*?"<>|]/u;
const device=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$|clock\$)$/i;
// Inspect a compatibility-folded spelling as well, but never use it to open
// a file. A mark, descriptor and read must all use the exact original string.
export function peerFileNameIssue(name){
 if(typeof name!=='string'||!name)return 'file-name';
 if(name.length>peerFileNameMax)return 'file-name-length';
 const folded=name.normalize('NFKC');
 if(control.test(name)||control.test(folded))return 'file-name-control';
 if(invalidLeaf.test(name)||invalidLeaf.test(folded))return 'file-name-path';
 if(name!==name.trim()||folded!==folded.trim())return 'file-name-space';
 if(folded.startsWith('.'))return 'file-name-hidden';
 if(device.test(folded.split('.',1)[0].trimEnd()))return 'file-name-device';
 if(!name.toLowerCase().endsWith('.png'))return 'file-name-png';
 if(mediaLabel(name)!==name||!noteText(name)||sensitivePathPart(name)||sensitivePathPart(folded))return 'file-name-safety';
}
export const peerFileName=name=>peerFileNameIssue(name)===undefined;
export const peerFile=x=>exact(x,['name','size','digest'])&&peerFileName(x.name)&&Number.isSafeInteger(x.size)&&x.size>=57&&x.size<=8_000_000&&typeof x.digest==='string'&&/^[0-9a-f]{64}$/.test(x.digest);
// A hold echoes the caller's original spelling; the Publisher binds and
// delivers the canonical seat. Compare everything else unchanged.
export const heldRoute=(note,spelling)=>JSON.stringify({...note,to:{...note.to,bot:{...note.to.bot,name:spelling}}});
import {crc32} from 'node:zlib';

const stat=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
const same=(a,b)=>!!a&&!!b&&a.ino!==0n&&a.dev===b.dev&&a.ino===b.ino;
const directory=(path,pin)=>pin?.isDirectory()&&same(pin,stat(path))&&realpathSync.native(path)===path;
const pngTypes=new Set(['IHDR','PLTE','tRNS','sRGB','pHYs','gAMA','cHRM','IDAT','IEND']);
function png(bytes){
 if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return false;
 let count=0,content=false;
 for(let i=8;i+12<=bytes.length;){
  const length=bytes.readUInt32BE(i),end=i+8+length,kind=bytes.toString('ascii',i+4,i+8);
  if(++count>8192||end+4>bytes.length||!pngTypes.has(kind)||crc32(bytes.subarray(i+4,end))!==bytes.readUInt32BE(end))return false;
  if(i===8?(kind!=='IHDR'||length!==13||!bytes.readUInt32BE(i+8)||!bytes.readUInt32BE(i+12)):kind==='IHDR')return false;
  if(kind==='IDAT'&&length)content=true;
  if(kind==='IEND')return content&&length===0&&end+4===bytes.length;
  i=end+4;
 }
 return false;
}

// Called only on the recipient TUI for a verified same-PC delivery. Source
// comes from the authenticated source process seat, not the note or model. The
// immutable prepared digest, destination and current turn were bound before
// running this operation. The target always gets a new file, never a replace.
export function receivePreparedPng({source,root,file,live}){
 if(source===root||!peerFile(file)||typeof live!=='function')return null;
 // Keep the legacy short label, but use the established safe short alias
 // for expanded source names as well as long ones. The source name is not
 // interpolated into the recipient's prompt or handset offer in those cases.
 const name=file.name.length<=26&&legacyName.test(file.name)?'Peer-'+file.name:`Peer-image-${randomUUID().slice(0,8)}.png`;
 const relative='remote-outbox/'+name;
 const dir=join(root,'remote-outbox'),final=join(dir,name);
 let rootPin,dirPin,temp,pin,out,fd;
 const active=()=>live()===true&&directory(root,rootPin);
 const ready=()=>active()&&directory(dir,dirPin);
 const cleanup=()=>{try{if(temp&&pin&&directory(root,rootPin)&&directory(dir,dirPin)&&same(pin,stat(temp)))unlinkSync(temp);}catch{}};
 try{
  rootPin=stat(root);if(!active())return null;
  // Read only a direct-child ordinary outbox file using the existing pinned
  // media handle. Reject changed content, aliases and PNGs with text chunks.
  out=mediaProject(source)?.outgoing('remote-outbox/'+file.name,active);
  if(!out||out.size!==file.size)return null;
  const bytes=Buffer.alloc(file.size);
  for(let offset=0;offset<bytes.length;){const part=out.read(offset);if(!part)return null;offset+=part.copy(bytes,offset);}
  if(createHash('sha256').update(bytes).digest('hex')!==file.digest||!png(bytes)||!active())return null;
  try{mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  dirPin=stat(dir);if(!ready()||stat(final))return null;
  temp=join(dir,'.peer-pending-'+randomUUID());
  fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  pin=fstatSync(fd,{bigint:true});
  const pinned=()=>ready()&&same(pin,stat(temp))&&realpathSync.native(temp)===temp;
  if(!pinned())return null;
  writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;
  if(!pinned())return null;
  linkSync(temp,final); // Atomic no-replace publication.
  cleanup();temp=undefined;
  const finalStat=stat(final);
  if(!ready()||!same(pin,finalStat)||finalStat.nlink!==1n||finalStat.size!==BigInt(file.size))return null;
  return {name,path:relative,digest:file.digest,size:file.size};
 }catch{return null;}finally{out?.close();if(fd!==undefined)try{closeSync(fd);}catch{}cleanup();}
}
