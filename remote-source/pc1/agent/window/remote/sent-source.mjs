import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {MEDIA_CHUNK,chunkBytes,mediaSize} from './media-limits.mjs';
import {mediaId} from './media-wire.mjs';
import {decodePhoto,normalizedPhoto} from './web/photo-wire.mjs';

const same=(a,b)=>!!a&&!!b&&a.dev===b.dev&&a.ino===b.ino;
const stat=p=>lstatSync(p,{bigint:true});
const canonical=p=>p===realpathSync.native(p);
const directory=(p,d)=>d?.isDirectory()&&same(d,stat(p))&&canonical(p);
const hash=b=>createHash('sha256').update(b).digest('hex');
const flags=constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0);

// Called by the two PC writers at publication. Paths in conversation text
// are never passed here. Even a replacement with the same name and length
// is not a source. Keep hashes, not extra copies of the uploaded documents.
export function sentFile({project,root,folder,inode,reference,size,hashes}){
  const m=typeof reference==='string'&&/^(\.remote-(?:media|uploads))\/([a-f0-9-]{36})\.(bin|pdf|mp4)$/.exec(reference);
  if(!m||m[0]!==reference||!mediaId(m[2])||!isAbsolute(project)||!mediaSize(size)||
    hashes?.length!==Math.ceil(size/MEDIA_CHUNK))return null;
  const dir=join(project,m[1]),path=join(dir,`${m[2]}.${m[3]}`),digests=hashes.slice();
  const inside=()=>directory(project,root)&&directory(dir,folder);
  if(!inside()||!canonical(path))return null;
  const pin=stat(path);
  const intact=x=>x?.isFile()&&same(pin,x)&&x.nlink===1n&&x.size===BigInt(size)&&x.mtimeNs===pin.mtimeNs&&x.ctimeNs===pin.ctimeNs;
  if(!same(inode,pin)||!intact(pin))return null;
  const valid=()=>inside()&&canonical(path)&&intact(stat(path));
  return Object.freeze({size,kind:m[1]==='.remote-media'?'stream':'file',name:`File.${m[3]}`,
    available(){try{return valid();}catch{return false;}},
    read(at,live){
      const length=chunkBytes(size,at);let fd;
      try{
        if(!length||!live()||!valid())return null;
        fd=openSync(path,flags);
        const safe=()=>intact(fstatSync(fd,{bigint:true}))&&valid()&&live();
        if(!safe())return null;
        const bytes=Buffer.alloc(length);
        return readSync(fd,bytes,0,length,at)===length&&hash(bytes)===digests[at/MEDIA_CHUNK]&&safe()?bytes:null;
      }catch{return null;}finally{if(fd!==undefined)closeSync(fd);}
    }});
}

// One archive per authorized SDK selection. Publication alone doesn't grant
// access: only a matched user admission can promote the exact generated path.
// Paths and message text are absent from every returned descriptor.
export function sentSources(current){
  const pending=new Map(),assets=new Map();let closed=false;
  const active=()=>!closed&&current()===true;
  const trim=(map,n)=>{while(map.size>n)map.delete(map.keys().next().value);};
  function published(receipt){
    try{
      if(!active())return;
      const file=sentFile(receipt);
      if(file){pending.set(receipt.reference,file);trim(pending,8);}
    }catch{} // Optional history must never interfere with SDK admission.
  }
  function admit(payload,selected,id,caption){
    if(!active()||typeof selected!=='function')return null;
    let source;
    if(payload?.image?.type==='image'&&payload.image.mimeType==='image/jpeg'){
      const data=payload.image.data,bytes=decodePhoto(data);
      if(!bytes||!normalizedPhoto(bytes))return null;
      source={size:bytes.length,kind:'image',name:'Photo.jpg',available:()=>true,
        read:(at,live)=>at===0&&live()?Buffer.from(data,'base64'):null};
    }else{
      source=pending.get(payload?.reference);
      if(!source)return null;
      pending.delete(payload.reference);
    }
    const asset=randomUUID(),{name,size,kind}=source;
    // A presentation hint for the sending browser only. Never used by lookup.
    const info=Object.freeze({asset,name,size,kind,...(mediaId(id)?{tag:hash('sent-label:'+id)}:{}),
      ...(typeof caption==='boolean'?{caption}:{})});
    assets.set(asset,{source,selected,info});trim(assets,128);return info;
  }
  function savedImage(message,selected,id,caption){
    const blocks=message?.content;
    if(message?.role!=='user'||!Array.isArray(blocks)||blocks.length!==2||blocks[0]?.type!=='text'||
      typeof blocks[0].text!=='string'||blocks[1]?.type!=='image')return null;
    const data=blocks[1].data;
    return admit({image:blocks[1]},()=>selected()&&message.content===blocks&&blocks.length===2&&
      message.role==='user'&&blocks[1]?.type==='image'&&blocks[1].mimeType==='image/jpeg'&&blocks[1].data===data,id,caption);
  }
  function lookup(asset,authorized){
    const row=assets.get(asset);if(!row)return null;
    const live=()=>active()&&assets.get(asset)===row&&authorized(row.info.kind)===true&&row.selected()===true;
    if(!live())return null;
    return {info:row.info,available:()=>live()&&row.source.available(),read(at,preview=false){
      if(preview&&(row.info.kind!=='image'||at!==0))return null;
      const bytes=row.source.read(at,live);
      if(!bytes||!live())return null;
      if(!preview)return bytes;
      const small=normalizedPhoto(bytes,{preview:true})?.thumbnail;
      return small&&live()?Buffer.from(small):null;
    }};
  }
  return Object.freeze({published,admit,savedImage,lookup,close(){closed=true;pending.clear();assets.clear();}});
}
