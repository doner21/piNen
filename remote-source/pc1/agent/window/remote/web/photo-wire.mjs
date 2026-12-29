export const PHOTO_SOURCE_BYTES=6*1024*1024;
export const PHOTO_BYTES=96*1024;
export const PHOTO_FRAME=4*Math.ceil(PHOTO_BYTES/3)+256;
export const PHOTO_SIDE=768;
const fileIdPattern='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const fileId=new RegExp(`^${fileIdPattern}$`);
export const photoPath=id=>typeof id==='string' && fileId.test(id)?`.remote-uploads/${id}.jpg`:null;
const pathLine=new RegExp(`^Photo: \\.remote-uploads/${fileIdPattern}\\.jpg$`,'gm');
// Only a complete, exact generated photo line is exempted from path redaction.
export const screenPhotoLines=text=>text.replace(pathLine,'Photo: attached image');
export const isPhotoSize=n=>Number.isSafeInteger(n)&&n>0&&n<=PHOTO_BYTES;
export const photoBase64=s=>typeof s==='string' && s.length>0 && s.length<=4*Math.ceil(PHOTO_BYTES/3) &&
  s.length%4===0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s) && isPhotoSize(s.length/4*3-(s.endsWith('==')?2:s.endsWith('=')?1:0));
export const encodePhoto=a=>{let out='';for(let i=0;i<a.length;i+=4096)out+=String.fromCharCode(...a.subarray(i,i+4096));return btoa(out);};
export function decodePhoto(s){
  if(!photoBase64(s))return null;
  try{const raw=atob(s);return btoa(raw)===s?Uint8Array.from(raw,c=>c.charCodeAt(0)):null;}catch{return null;}
}
export const photoDigest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
const u16=(a,p)=>a[p]*256+a[p+1];
const sof=m=>[0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m);
const metadata=m=>(m>=0xe0&&m<=0xef)||m===0xfe;
function header(a){
  if(!(a instanceof Uint8Array)||a.length<4||a[0]!==255||a[1]!==216)return null;
  return function* segments(){
    for(let i=2;i+3<a.length;){
      if(a[i]!==255)return;
      const m=a[i+1],size=u16(a,i+2),end=i+2+size;
      if(size<2||end>a.length||m===0xff||m===0||m===0xd8||m===0xd9)return;
      yield {m,start:i,p:i+4,end};
      if(m===0xda)return;
      i=end;
    }
  };
}
export function photoSourceSize(a){
  if(a?.length>PHOTO_SOURCE_BYTES)return null;
  for(const {m,p,end} of header(a)?.()??[]){
    if(m===0xda)return null;
    if(!sof(m))continue;
    const h=u16(a,p+1),w=u16(a,p+3),n=a[p+5];
    return [0xc0,0xc2].includes(m)&&a[p]===8&&(n===1||n===3)&&end===p+6+3*n&&
      w>0&&h>0&&w<=4096&&h<=4096&&w*h<=12_000_000?{w,h}:null;
  }
  return null;
}
// Validate the one-scan baseline JPEG emitted by the canvas, not arbitrary
// JPEG dialects. No APP/COM, progressive, restart, trailing data, or extra scans.
// Walk all entropy blocks. Optional PC preview uses the block averages
// (DC coefficients) without reconstructing the full image or reading metadata.
export function normalizedPhoto(a,{strip=false,preview=false}={}){
  if(!isPhotoSize(a?.length))return null;
  const chunks=[a.subarray(0,2)],q=new Map(),dc=new Map(),ac=new Map();
  let picture;
  for(const {m,start,p,end} of header(a)?.()??[]){
    if(metadata(m)){if(!strip)return null;continue;}
    chunks.push(a.subarray(start,end));
    if(m===0xdb){
      if(end<=p||(end-p)%65)return null;
      for(let j=p;j<end;j+=65){
        const k=a[j];if(k>3||q.has(k)||a.subarray(j+1,j+65).includes(0))return null;q.set(k,a[j+1]);
      }
    }else if(m===0xc4){
      for(let j=p;j<end;){
        if(j+17>end)return null;
        // Baseline frames use only destinations 0 and 1 for each Huffman class.
        const k=a[j++],map=k<=1?dc:k===16||k===17?ac:null, id=k&15;
        if(!map||map.has(id))return null;
        const counts=a.subarray(j,j+16);j+=16;
        let next=0,total=0;const codes=new Map();
        for(let n=1;n<=16;n++){
          const len=counts[n-1];total+=len;
          if(next+len>=(1<<n)||j+len>end||total>256)return null;
          for(let i=0;i<len;i++){
            const value=a[j++];if(map===dc?value>11:((value&15)>10||(!(value&15)&&value!==0&&value!==0xf0)))return null;
            codes.set((1<<n)|next++,value);
          }
          next<<=1;
        }
        if(!total)return null;map.set(id,codes);
      }
    }else if(m===0xc0){
      const h=u16(a,p+1),w=u16(a,p+3),n=a[p+5];
      if(picture||a[p]!==8||!w||!h||w>PHOTO_SIDE||h>PHOTO_SIDE||n!==3||end!==p+15)return null;
      const comp=new Map();
      for(let j=p+6;j<end;j+=3){
        const id=a[j],x=a[j+1]>>4,y=a[j+1]&15,table=a[j+2];
        if(comp.has(id)||x<1||x>2||y<1||y>2||table>3)return null;
        comp.set(id,{x,y,table});
      }
      picture={w,h,comp};
    }else if(m===0xda){
      if(!picture||end!==p+10||a[p]!==3||a[end-3]!==0||a[end-2]!==63||a[end-1]!==0)return null;
      const {w,h,comp}=picture, scan=[],seen=new Set();let mx=1,my=1;
      for(let j=p+1;j<end-3;j+=2){
        const id=a[j],c=comp.get(id),selector=a[j+1];
        if((selector&0xee)!==0)return null;
        const d=dc.get(selector>>4),e=ac.get(selector&15);
        if(!c||!q.has(c.table)||!d||!e||seen.has(id))return null;
        seen.add(id);mx=Math.max(mx,c.x);my=Math.max(my,c.y);scan.push({d,e,n:c.x*c.y,x:c.x,y:c.y,id,scale:q.get(c.table)/8,last:0});
      }
      if(scan.reduce((sum,c)=>sum+c.n,0)>10)return null;
      let i=end,b=0,n=0;
      const bit=()=>{
        if(!n){if(i>=a.length)throw 0;b=a[i++];if(b===255&&a[i++]!==0)throw 0;n=8;}
        return (b>>--n)&1;
      };
      const symbol=map=>{let k=1;for(let j=0;j<16;j++){k=k*2+bit();if(map.has(k))return map.get(k);}throw 0;};
      const skip=count=>{while(count-->0)bit();};
      const cols=Math.ceil(w/(8*mx)),blocks=cols*Math.ceil(h/(8*my));
      const width=Math.ceil(w/8),height=Math.ceil(h/8);
      const planes=preview?new Float32Array(width*height*3):null;
      if(preview&&!scan.every(c=>c.id>=1&&c.id<=3))return null;
      try{
        for(let k=0;k<blocks;k++)for(const c of scan)for(let j=0;j<c.n;j++){
          const count=symbol(c.d);
          if(!preview)skip(count);
          else{
            let diff=0;for(let t=0;t<count;t++)diff=diff*2+bit();
            c.last+=count&&diff<2**(count-1)?diff+1-2**count:diff;
            const dx=mx/c.x,dy=my/c.y,x0=(k%cols)*mx+(j%c.x)*dx,y0=Math.floor(k/cols)*my+Math.floor(j/c.x)*dy;
            for(let y=y0;y<Math.min(height,y0+dy);y++)for(let x=x0;x<Math.min(width,x0+dx);x++)
              planes[(y*width+x)*3+c.id-1]=c.last*c.scale;
          }
          for(let s=1;s<64;){
            const v=symbol(c.e);if(!v)break;
            if(v===0xf0){s+=16;if(s>64)return null;continue;}
            s+=(v>>4)+1;if(s>64)return null;skip(v&15);
          }
        }
      }catch{return null;}
      if(i+2!==a.length||a[i]!==255||a[i+1]!==217||(b&((1<<n)-1))!==((1<<n)-1))return null;
      if(preview){
        // RGB565, two octets per pixel. At most 96 x 96; reduce further
        // for tiny compressed inputs. Width and height are one byte each.
        let stride=1;
        while(2+2*Math.ceil(width/stride)*Math.ceil(height/stride)>=a.length)stride++;
        const tw=Math.ceil(width/stride),th=Math.ceil(height/stride),out=new Uint8Array(2+2*tw*th);
        out[0]=tw;out[1]=th;
        const clamp=n=>Math.min(255,Math.max(0,Math.round(n)));
        for(let y=0,i=2;y<height;y+=stride)for(let x=0;x<width;x+=stride){
          const p=(y*width+x)*3,Y=planes[p]+128,Cb=planes[p+1],Cr=planes[p+2];
          const r=clamp(Y+1.402*Cr),g=clamp(Y-0.344136*Cb-0.714136*Cr),b=clamp(Y+1.772*Cb);
          out[i++]=(r&248)|(g>>5);out[i++]=((g&28)<<3)|(b>>3);
        }
        return {w,h,thumbnail:out};
      }
      if(!strip)return {w,h};
      chunks.push(a.subarray(end));
      const out=new Uint8Array(chunks.reduce((s,c)=>s+c.length,0));let at=0;
      for(const c of chunks){out.set(c,at);at+=c.length;}
      return {w,h,data:out};
    }else return null;
  }
  return null;
}
