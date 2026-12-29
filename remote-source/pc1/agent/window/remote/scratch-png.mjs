import {closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync,writeFileSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {redact,sensitivePathPart} from './redact.mjs';

const shape=/^rm -f -- ([a-zA-Z][a-zA-Z0-9_-]{0,23}\.png(?: [a-zA-Z][a-zA-Z0-9_-]{0,23}\.png){0,3})(?:; ls -lh remote-outbox\/([a-zA-Z][a-zA-Z0-9_-]{0,31}\.png))?$/;
const clean=s=>!sensitivePathPart(s)&&!/(?:secret|password|token|credential|private|api[-_]?key|auth|session|cookie|otp|passcode|bearer|passwd|login|recovery|backup|access[-_]?key)/i.test(s)&&
 !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(s)&&redact(s,{preservePaths:false})===s;
export function operands(command){
 if(typeof command!=='string'||command.length>190||/[^ -~]/.test(command))return;
 const match=shape.exec(command);if(!match)return;
 const names=match[1].split(' '),list=match[2];
 if(!names.every(clean)||new Set(names.map(n=>n.toLowerCase())).size!==names.length||list&&!clean(list)||redact(command,{preservePaths:false})!==command)return;
 return {names,list};
}
const ensure=ok=>{if(!ok)throw Error('ineligible scratch');};
const stats={bigint:true};
function stamp(s,dir=false){
 ensure(s.ino>0n&&!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1n));
 return [s.dev,s.ino,s.birthtimeNs].join(':');
}
function pathId(path,dir=false){
 const id=stamp(lstatSync(path,stats),dir);ensure(realpathSync.native(path)===path);return id;
}
function version(fd){
 const s=fstatSync(fd,stats);return [stamp(s),s.ctimeNs,s.mtimeNs,s.size].join(':');
}
// Validate bounded PNG container structure and chunk checksums without decoding pixels.
function validate(bytes){
 const size=bytes.length;
 ensure(size>=57&&size<=8_000_000);
 ensure(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a');
 let chunks=0,compressed=0,ended=false;
 for(let p=8;p<size;){
  const length=bytes.readUInt32BE(p),end=p+8+length,kind=bytes.toString('latin1',p+4,p+8);
  ensure(++chunks<=4096&&end+4<=size&&/^[a-zA-Z]{4}$/.test(kind)&&crc32(bytes.subarray(p+4,end))===bytes.readUInt32BE(end));
  if(p===8)ensure(kind==='IHDR'&&length===13&&bytes.readUInt32BE(16)&&bytes.readUInt32BE(20));
  else ensure(kind!=='IHDR');
  if(kind==='IDAT')compressed+=length;
  if(kind==='IEND'){ensure(!length&&end+4===size);ended=true;}
  p=end+4;
 }
 ensure(compressed&&ended);
}
function image(path,fd,expected){
 const before=version(fd),size=Number(fstatSync(fd,stats).size);
 ensure(size>=57&&size<=8_000_000);
 const bytes=Buffer.alloc(size);let at=0;
 while(at<size){const got=readSync(fd,bytes,at,size-at,at);ensure(got>0);at+=got;}
 if(expected)ensure(bytes.equals(expected));
 validate(bytes);
 ensure(version(fd)===before&&pathId(path)===stamp(fstatSync(fd,stats)));
 return before+':'+createHash('sha256').update(bytes).digest('hex');
}
// The scratch area consists solely of explicitly allocated, direct-child
// PNG slots in the signed managed project. No adoption by filename or age.
export function scratchPng(root){
 const slots=new Map();let project;
 const sameRoot=()=>isAbsolute(root)&&root===process.cwd()&&pathId(root,true)===project;
 function reset(){for(const {fd} of slots.values())try{closeSync(fd);}catch{}slots.clear();project=undefined;}
 // A single producer call supplies the finished bytes. There is no path
 // import, empty reservation, later enrolment or cleanup-time adoption.
 function create(name,pngBase64,live){
  let fd;
  try{
   ensure(typeof name==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,23}\.png$/.test(name)&&clean(name)&&slots.size<8&&!slots.has(name));
   ensure(typeof pngBase64==='string'&&pngBase64.length<=10666668&&live());
   const bytes=Buffer.from(pngBase64,'base64');
   ensure(bytes.toString('base64')===pngBase64);validate(bytes);
   project??=pathId(root,true);ensure(sameRoot()&&live());
   const path=join(root,name);fd=openSync(path,'wx+',0o600);
   const identity=stamp(fstatSync(fd,stats));ensure(sameRoot()&&pathId(path)===identity);
   writeFileSync(fd,bytes);
   const pin=image(path,fd,bytes);
   ensure(live()&&sameRoot()&&pathId(path)===identity);
   slots.set(name,Object.freeze({fd,path,identity,pin}));fd=undefined;return true;
  }catch{return false;}finally{if(fd!==undefined)closeSync(fd);}
 }
 function proof(command){
  try{
   const {names,list}=operands(command);ensure(sameRoot());
   const ids=names.map(name=>{
    const row=slots.get(name);ensure(row&&pathId(row.path)===row.identity);
    const now=image(row.path,row.fd);ensure(row.pin===now);return now;
   });
   if(list){
    const dir=join(root,'remote-outbox'),path=join(dir,list);
    ids.push(pathId(dir,true));const id=pathId(path),fd=openSync(path,'r');
    try{ensure(stamp(fstatSync(fd,stats))===id);ids.push(image(path,fd));}finally{closeSync(fd);}
   }
   ensure(sameRoot());return [project,...ids].join('/');
  }catch{return;}
 }
 return {create,proof,reset};
}
