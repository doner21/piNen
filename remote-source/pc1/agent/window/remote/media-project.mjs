import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,opendirSync,readSync,
  realpathSync,unlinkSync,writeFileSync,writeSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {MEDIA_BYTES,chunkBytes,mediaLabel,mediaMp4,mediaSize} from './media-limits.mjs';

const suffix=head=>mediaMp4(head)?'mp4':head?.byteLength>=8 && /^%PDF-[12]\.[0-9]$/.test(Buffer.from(head.subarray(0,8)).toString('latin1'))?'pdf':'bin';

const inbox='.remote-media', outbox='remote-outbox', rule=Buffer.from('*\n'), cap=4;
const stat=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
const actual=fd=>fstatSync(fd,{bigint:true});
const same=(a,b)=>!!a&&!!b&&a.dev===b.dev&&a.ino===b.ino;
const canonical=path=>isAbsolute(path)&&realpathSync.native(path)===path;
const folderIs=(path,pin)=>pin?.isDirectory()&&same(pin,stat(path))&&canonical(path);
const unchanged=(a,b)=>b?.isFile()&&b.nlink===1n&&same(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
const readFlags=constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0);
const close=fd=>{if(fd!==undefined)try{closeSync(fd);}catch{}};
const admitted=live=>live()===true;
const exactDigest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);

function ignoreIs(path){
  const pin=stat(path);
  if(!pin?.isFile()||pin.nlink!==1n||pin.size!==BigInt(rule.length)||!canonical(path))return false;
  const fd=openSync(path,readFlags);
  try{
    const bytes=Buffer.alloc(rule.length);
    return unchanged(pin,actual(fd))&&readSync(fd,bytes,0,bytes.length,0)===bytes.length&&bytes.equals(rule)&&
      unchanged(pin,actual(fd))&&unchanged(pin,stat(path));
  }finally{close(fd);}
}

// The caller owns the signed route, transfer deadline and lifecycle. live()
// must fail closed on lost authority. A transport pause need not kill the
// handle; nobody may read, append or commit until the same scope is live.
export function mediaProject(project,{published}={}){
  let root;
  try{root=stat(project);if(!folderIs(project,root))return null;}catch{return null;}
  const rootIs=()=>folderIs(project,root);
  const dir=join(project,inbox), ignore=join(dir,'.gitignore');
  function incoming(size,live,{chunkDigest=false}={}){
    if(!mediaSize(size)||typeof live!=='function')return null;
    const id=randomUUID(), temp=join(dir,`.pending-${id}`);
    let pin,inode,revision,fd,extension='bin',at=0,state='receiving';
    const safeDir=()=>rootIs()&&folderIs(dir,pin);
    const safe=()=>admitted(live)&&safeDir()&&ignoreIs(ignore);
    const tempIs=()=>unchanged(revision,stat(temp))&&revision.size===BigInt(at)&&
      (fd===undefined||unchanged(revision,actual(fd)));
    const clean=()=>{
      close(fd);fd=undefined;
      try{if(inode&&safeDir()&&same(inode,stat(temp)))unlinkSync(temp);}catch{/* Never chase a replaced project or temp. */}
    };
    const cancel=()=>{if(state!=='receiving')return false;state='cancelled';clean();return true;};
    try{
      if(!admitted(live)||!rootIs())return null;
      try{mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
      pin=stat(dir);
      if(!safeDir()||!admitted(live))return null;
      if(!stat(ignore)){
        let ruleFd;
        try{ruleFd=openSync(ignore,'wx',0o600);writeFileSync(ruleFd,rule);fsyncSync(ruleFd);}
        catch(e){if(e.code!=='EEXIST')throw e;}
        finally{close(ruleFd);}
      }
      if(!safe())return null;
      const scan=opendirSync(dir);
      let count=0;
      try{for(let row;(row=scan.readSync());)if(row.name!=='.gitignore'&&++count>=cap)return null;}
      finally{scan.closeSync();}
      if(!safe())return null;
      fd=openSync(temp,'wx',0o600);inode=revision=actual(fd);
      if(!safe()||!tempIs()){cancel();return null;}
    }catch{cancel();return null;}
    const hash=createHash('sha256'),hashes=[];
    return {
      offset(){try{return state==='receiving'&&safe()&&tempIs()?at:null;}catch{return null;}},
      append(offset,bytes){
        const sizeAt=chunkBytes(size,offset);
        if(state!=='receiving'||offset!==at||!sizeAt||!(bytes instanceof Uint8Array)||bytes.length!==sizeAt)return null;
        try{
          if(!safe()||!tempIs())return null;
          if(writeSync(fd,bytes,0,sizeAt,at)!==sizeAt){cancel();return null;}
          if(at===0)extension=suffix(bytes);
          at+=sizeAt;revision=actual(fd);
          const digest=(chunkDigest||published)&&createHash('sha256').update(bytes).digest();
          if(published)hashes.push(digest.toString('hex'));
          hash.update(chunkDigest?digest:bytes);
          if(safe()&&tempIs())return at;
        }catch{/* Cancel only our pending file on I/O failure. */}
        cancel();return null;
      },
      finish(digest){
        if(state!=='receiving'||at!==size||!exactDigest(digest))return null;
        try{
          if(!safe()||!tempIs())return null;
          if(hash.digest('hex')!==digest){cancel();return null;}
          fsyncSync(fd);closeSync(fd);fd=undefined;
          if(!safe()||!tempIs()){cancel();return null;}
          const leaf=`${id}.${extension}`, final=join(dir,leaf);
          linkSync(temp,final);
          // After publication even an uncertain receipt must never replay
          // commit or delete this generated file.
          state='published';const confirmed=same(inode,stat(final))&&safe();clean();
          if(!confirmed)return null;
          const reference=`${inbox}/${leaf}`;
          try{published?.({project,root,folder:pin,inode,reference,size,hashes});}catch{} // History cannot change a committed upload.
          return reference;
        }catch{if(!cancel())clean();return null;}
      },
      cancel,
    };
  }
  function outgoing(relative,live,onMissing,onSize){
    // Exactly one regular file immediately in the outbox. Reject Windows
    // alternate streams, alternate separators, reserved aliases, and dots.
    if(typeof relative!=='string'||typeof live!=='function'||!relative.startsWith(`${outbox}/`))return null;
    const name=relative.slice(outbox.length+1);
    if(mediaLabel(name)!==name||name.startsWith('.')||name.endsWith('.')||/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu.test(name))return null;
    const parent=join(project,outbox), path=join(parent,name);
    let pin,before,fd;
    const safe=()=>admitted(live)&&rootIs()&&folderIs(parent,pin)&&canonical(path)&&unchanged(before,stat(path))&&unchanged(before,actual(fd));
    const release=()=>{close(fd);fd=undefined;};
    try{
      if(!admitted(live)||!rootIs())return null;
      // Only report absence after checking the enclosing project. Don't
      // search other outboxes or classify unsafe files as missing.
      pin=stat(parent);
      if(!pin){onMissing?.();return null;}
      if(!folderIs(parent,pin))return null;
      before=stat(path);
      if(!before){onMissing?.();return null;}
      if(!before?.isFile()||before.nlink!==1n||!canonical(path))return null;
      fd=openSync(path,readFlags);
      if(!safe()){release();return null;}
      const size=Number(before.size);
      // Classify only the pinned, safe file. Never read rejected content.
      if(!mediaSize(size)){
        release();
        if(before.size>BigInt(MEDIA_BYTES))onSize?.('too-large');
        else if(before.size===0n)onSize?.('empty');
        return null;
      }
      return {name,size,close:release,read(offset){
        const length=chunkBytes(size,offset);
        if(fd===undefined||!length)return null;
        try{
          if(!safe())return null;
          const bytes=Buffer.alloc(length);
          return readSync(fd,bytes,0,length,offset)===length&&safe()?bytes:null;
        }catch{return null;}
      }};
    }catch{release();return null;}
  }
  return Object.freeze({incoming,outgoing,current(){try{return rootIs();}catch{return false;}}});
}
