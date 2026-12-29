import {isPhotoSize,photoBase64,PHOTO_FRAME} from './photo-wire.mjs';
export const ONE_SEND_HEADER='X-Pinen-One-Send';
export const ONE_FILE_HEADER='X-Pinen-One-File';
export const ONE_SEND_FRAME=PHOTO_FRAME+4096+2*32768;
export const ONE_SEND_BYTES=96*1024;
export const ONE_FILE_BYTES=1024*1024;
export const ONE_FILE_FRAME=4*Math.ceil(ONE_FILE_BYTES/3)+4096+2*32768;
export const fileSize=n=>Number.isSafeInteger(n)&&n>0&&n<=ONE_FILE_BYTES;
export const base64Size=s=>typeof s==='string'&&s.length%4===0?s.length/4*3-(s.endsWith('==')?2:s.endsWith('=')?1:0):0;
const fileBase64=s=>typeof s==='string'&&s.length<=4*Math.ceil(ONE_FILE_BYTES/3)&&fileSize(base64Size(s))&&/^[A-Za-z0-9+/]+={0,2}$/.test(s);
export function oneAttachment(x){
  return !!x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).length===2 &&
    Object.hasOwn(x,'kind') && Object.hasOwn(x,'data') && (x.kind==='image'?photoBase64(x.data):x.kind==='file'&&fileBase64(x.data));
}
export const needsOneFile=x=>x?.kind==='file'&&base64Size(x.data)>ONE_SEND_BYTES;
export function decodeOneFile(data){
  if(!fileBase64(data))return null;
  const raw=atob(data), bytes=new Uint8Array(raw.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i);
  return bytes;
}
export function encodeOne(bytes,max=ONE_SEND_BYTES){
  if(!(bytes instanceof Uint8Array)||!(max===ONE_FILE_BYTES?fileSize(bytes.length):isPhotoSize(bytes.length)))return null;
  let out='';for(let i=0;i<bytes.length;i+=4096)out+=String.fromCharCode(...bytes.subarray(i,i+4096));
  return btoa(out);
}
