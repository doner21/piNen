import {MEDIA_BYTES, MEDIA_CHUNK, chunkBytes, mediaLabel, mediaOffset, mediaSize} from './media-limits.mjs';

export const MEDIA_HEADER='X-Pinen-Media';
export const MEDIA_FRAME=4*Math.ceil(MEDIA_CHUNK/3)+384;
export const MEDIA_IDLE_MS=120_000;
export const MEDIA_TOTAL_MS=15*60_000;
export const DOWN_CHUNK=4*MEDIA_CHUNK;
export const DOWN_FRAME=4*Math.ceil(DOWN_CHUNK/3)+384;
export const MEDIA_PC_FRAME=DOWN_FRAME+160;
export const readBytes=(size,at,wide)=>wide?(mediaOffset(size,at)&&at%DOWN_CHUNK===0?Math.min(size-at,DOWN_CHUNK):0):chunkBytes(size,at);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const bound=['t','g','base','id'];
export const mediaId=x=>typeof x==='string'&&x.length===36&&uuid.test(x);
export const mediaDigest=x=>typeof x==='string'&&x.length===64&&/^[0-9a-f]+$/.test(x);
export const sameMedia=(a,b)=>a?.id===b?.id&&a?.g===b?.g&&a?.base===b?.base;
export const mediaRow=(t,{g,base,id},extra)=>({t,g,base,id,...extra});
const exact=(value,keys)=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const offset=x=>Number.isSafeInteger(x)&&x>=0&&x<=MEDIA_BYTES;
export const mediaLine=x=>Number.isSafeInteger(x)&&x>0;
const label=x=>typeof x==='string'&&mediaLabel(x)===x;

export const sentKind=k=>k==='image'||k==='file'||k==='stream';
export const sentInfo=x=>!!x&&typeof x==='object'&&exact(x,['asset','kind','name','size',...(mediaDigest(x.tag)?['tag']:[]),...(typeof x.caption==='boolean'?['caption']:[])])&&mediaId(x.asset)&&sentKind(x.kind)&&
  mediaSize(x.size)&&label(x.name)&&(x.kind==='image'?x.size<=98304&&x.name==='Photo.jpg':
  (x.kind==='stream'||x.size<=1048576)&&['File.pdf','File.mp4','File.bin'].includes(x.name));
export function mediaEncoding(x,length,wide=false){
  if(!Number.isSafeInteger(length)||length<1||length>(wide?DOWN_CHUNK:MEDIA_CHUNK)||typeof x!=='string'||x.length!==4*Math.ceil(length/3))return false;
  const n=x.length, rem=length%3;
  const pad=rem===0?0:3-rem;
  if(/[^A-Za-z0-9+/]/.test(x.slice(0,n-pad)))return false;
  if(!pad)return true;
  return x.endsWith('='.repeat(pad))&&(alphabet.indexOf(x[n-pad-1])&(pad===2?15:3))===0;
}
export function encodeMedia(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>MEDIA_CHUNK)return null;
  let text='';
  for(let i=0;i<bytes.length;i+=4096)text+=String.fromCharCode(...bytes.subarray(i,i+4096));
  return btoa(text);
}
export function decodeMedia(value,length,wide=false){
  if(!mediaEncoding(value,length,wide))return null;
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(value);
  const text=atob(value),bytes=new Uint8Array(length);
  for(let i=0;i<length;i++)bytes[i]=text.charCodeAt(i);
  return bytes;
}

// The exact operation allowlist is selected by the receiving transport leg.
// Valid shape is not authorization; callers also pin direction, length, route,
// authenticated owner and expiry. No filename or URL ever selects a file to open.
export function mediaFrame(x){
  if(!x||typeof x!=='object'||Array.isArray(x)||!mediaId(x.g)||!mediaId(x.id)||
    !Number.isSafeInteger(x.base)||x.base<0)return false;
  const has=(...fields)=>exact(x,[...bound,...fields]);
  switch(x.t){
    case 'media-open':return has('name','size','text')&&label(x.name)&&mediaSize(x.size)&&typeof x.text==='string'&&x.text.length<=32768&&new TextEncoder().encode(x.text).length<=32768;
    case 'media-offer':case 'media-description':return (has('name','size')||x.wide===true&&has('name','size','wide'))&&label(x.name)&&mediaSize(x.size);
    case 'media-locate':case 'media-present':case 'media-describe':return has();
    case 'media-status':case 'media-cancel':case 'media-admit':case 'media-denied':case 'media-unknown':return has();
    case 'media-done':return has()||(has('line')&&mediaLine(x.line));
    case 'media-finish':case 'media-received':return has('sha')&&mediaDigest(x.sha);
    case 'media-sent-index':return has();
    case 'media-sent-items':return has('items')&&Array.isArray(x.items)&&x.items.length<=128&&
      x.items.every((v,i)=>v&&exact(v,['line','sent'])&&mediaLine(v.line)&&sentInfo(v.sent)&&(!i||x.items[i-1].line<v.line))&&
      new Set(x.items.map(v=>v.sent.asset)).size===x.items.length;
    case 'media-sent':return (has('asset','kind','at')||x.kind==='image'&&x.at===0&&x.preview===true&&
      has('asset','kind','at','preview'))&&mediaId(x.asset)&&sentKind(x.kind)&&offset(x.at)&&x.at%MEDIA_CHUNK===0;
    case 'media-read':return offset(x.at)&&(has('at')||x.wide===true&&has('at','wide')&&x.at%DOWN_CHUNK===0);
    case 'media-ack':return has('at')&&offset(x.at);
    case 'media-bytes':if(x.wide===true)return has('at','size','data','wide')&&mediaEncoding(x.data,readBytes(x.size,x.at,true),true);
    // Ordinary downloads and every upload keep the original chunk limit.
    case 'media-chunk':return has('at','size','data')&&mediaOffset(x.size,x.at)&&mediaEncoding(x.data,chunkBytes(x.size,x.at));
    default:return false;
  }
}
export function readMediaFrame(raw){
  // A non-media record is handled by the old protocol without widened bounds.
  if(typeof raw!=='string'||raw.length>MEDIA_FRAME||!raw.startsWith('{"t":"media-'))return null;
  try{const x=JSON.parse(raw);return mediaFrame(x)?x:null;}catch{return null;}
}

// Publisher-only envelope. The binding is minted by the relay for one
// authenticated document/route/transfer. Never accept it on the watch leg.
export const mediaPc=(binding,until,row)=>({t:'media-pc',binding,until,row});
export function mediaPcFrame(x){
  return !!x&&typeof x==='object'&&!Array.isArray(x)&&exact(x,['t','binding','until','row'])&&
    x.t==='media-pc'&&mediaId(x.binding)&&Number.isSafeInteger(x.until)&&x.until>0&&mediaFrame(x.row);
}
export function readMediaPc(raw){
  if(typeof raw!=='string'||raw.length>MEDIA_PC_FRAME||!raw.startsWith('{"t":"media-pc",'))return null;
  try{const x=JSON.parse(raw);return mediaPcFrame(x)?x:null;}catch{return null;}
}

// SHA256 of the ordered fixed-width SHA256 chunk digests, including the final
// short chunk. No browser 100 MB arrayBuffer or unbounded incremental buffer.
export async function mediaCommitHash(chunks){
  if(!Array.isArray(chunks)||chunks.length<1||chunks.length>Math.ceil(MEDIA_BYTES/MEDIA_CHUNK)||
    !chunks.every(x=>x instanceof Uint8Array&&x.length===32))return null;
  const joined=new Uint8Array(chunks.length*32);
  for(let n=0;n<chunks.length;n++)joined.set(chunks[n],n*32);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',joined)),x=>x.toString(16).padStart(2,'0')).join('');
}
