import {PHOTO_SIDE,normalizedPhoto,photoDigest,encodePhoto} from './photo-wire.mjs';

// Local decode budget, separate from the much smaller normalized wire limit.
export const SOURCE_LIMIT=32*1024*1024;
const fits=(w,h)=>w>0 && h>0 && w<=12000 && h<=12000 && w*h<=50_000_000;
export function sourceType(a){
  const tag=(i,n)=>String.fromCharCode(...a.subarray(i,i+n));
  if(a[0]===255&&a[1]===216&&a[2]===255)return 'image/jpeg';
  if(tag(0,8)==='\x89PNG\r\n\x1a\n' && tag(12,4)==='IHDR')return 'image/png';
  if(tag(0,4)==='RIFF'&&tag(8,4)==='WEBP')return 'image/webp';
  if(['GIF87a','GIF89a'].includes(tag(0,6)))return 'image/gif';
  if(tag(4,4)==='ftyp'){
    const brands=[tag(8,4)];
    const end=Math.min(a.length,64,new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(0));
    for(let i=16;i+4<=end;i+=4)brands.push(tag(i,4));
    if(brands.some(x=>['avif','avis'].includes(x)))return 'image/avif';
    if(brands.some(x=>['heic','heix','hevc','hevx','mif1','msf1'].includes(x)))return 'image/heic';
  }
  return null;
}
function bounded(a,type){
  const v=new DataView(a.buffer,a.byteOffset,a.byteLength);
  if(type==='image/png')return fits(v.getUint32(16),v.getUint32(20));
  if(type==='image/gif')return fits(v.getUint16(6,true),v.getUint16(8,true));
  if(type==='image/webp'){
    const u24=i=>a[i]+256*a[i+1]+65536*a[i+2];
    if(a[15]===88)return fits(1+u24(24),1+u24(27));
    if(a[15]===76)return fits(1+(v.getUint16(21,true)&16383),1+((v.getUint32(21,true)>>>14)&16383));
    return fits(v.getUint16(26,true)&16383,v.getUint16(28,true)&16383);
  }
  if(type==='image/jpeg'){
    for(let i=2;i+8<a.length;){
      if(a[i++]!==255)return false;
      while(a[i]===255)i++;
      const m=a[i++],len=v.getUint16(i);
      if(m===218||len<2||i+len>a.length)return false;
      if([192,193,194].includes(m))return fits(v.getUint16(i+5),v.getUint16(i+3));
      i+=len;
    }
    return false;
  }
  // ISO BMFF spatial extents (including tiles); the platform decoder
  // still has to accept the container and its final dimensions.
  let extent=false;
  for(let i=4;i+16<=a.length;i++)if(a[i]===105&&v.getUint32(i)===0x69737065&&v.getUint32(i-4)===20){
    if(!fits(v.getUint32(i+8),v.getUint32(i+12)))return false;
    extent=true;
  }
  return extent;
}

export async function readJpegAttachment(file,live=()=>true,onUnsupported=()=>{}){
  if(!(file instanceof Blob)||!file.size||file.size>SOURCE_LIMIT||!live())return null;
  let bitmap,canvas,url;
  try{
    const raw=new Uint8Array(await Blob.prototype.arrayBuffer.call(file));
    const type=sourceType(raw);
    if(raw.length!==file.size||!type||!live()||!bounded(raw,type))return null;
    const src=new Blob([raw],{type});
    try{bitmap=await createImageBitmap(src,{imageOrientation:'from-image'});}
    catch{
      if(!live())return null;
      bitmap=new Image();bitmap.src=url=URL.createObjectURL(src);
      try{await bitmap.decode();}
      catch{
        if(type==='image/heic' && live())onUnsupported();
        return null;
      }
    }
    if(!live()||!fits(bitmap.width,bitmap.height))return null;
    canvas=document.createElement('canvas');
    for(const side of [PHOTO_SIDE,544,384,256]){
      const scale=Math.min(1,side/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(scale*bitmap.width));canvas.height=Math.max(1,Math.round(scale*bitmap.height));
      const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)return null;
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.76));
      if(!live())return null;
      if(blob?.type!=='image/jpeg')return null;
      const result=normalizedPhoto(new Uint8Array(await blob.arrayBuffer()),{strip:true});
      if(!live())return null;
      if(result){
        const {w,h,data}=result;
        const sha=await photoDigest(data);
        return live()?{w,h,sha,bytes:data.length,jpeg:encodePhoto(data)}:null;
      }
    }
    return null;
  }catch{return null;}
  finally{bitmap?.close?.();if(url)URL.revokeObjectURL(url);if(canvas)canvas.width=canvas.height=0;}
}
