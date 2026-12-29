import {mediaId} from './media-wire.mjs';
import {mediaSize,mediaLabel} from './media-limits.mjs';

// Local copies of accepted, confirmed downloads. No Access assertion, watch
// credential, raw route, pending bytes, upload, or conversation text is stored.
async function bucket(address){
  const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(address));
  return Array.from(new Uint8Array(h),n=>n.toString(16).padStart(2,'0')).join('');
}
async function records(scope,entry){
  const room=await bucket(scope);
  return new Promise((resolve,reject)=>{
    const op=indexedDB.open('pinen-received',1);
    op.onupgradeneeded=()=>op.result.createObjectStore('files',{keyPath:['room','id']}).createIndex('room','room');
    op.onerror=op.onblocked=()=>reject(Error());
    op.onsuccess=()=>{
      const db=op.result;
      try{
        const tx=db.transaction('files',entry?'readwrite':'readonly'),store=tx.objectStore('files');
        const req=entry?store.add({room,...entry}):store.index('room').getAll(room);
        tx.onabort=()=>reject(Error());tx.oncomplete=()=>resolve(req.result);
      }catch(e){reject(e);}finally{db.close();}
    };
  });
}
export function saveCard(scope,{id,name,blob,at,after}){
  return records(scope,{id,name,blob,at,after});
}
export async function savedCards(scope){
  const rows=await records(scope);
  return rows.filter(x=>mediaId(x.id)&&typeof x.name==='string'&&mediaLabel(x.name)===x.name&&
    Number.isSafeInteger(x.at)&&Number.isSafeInteger(x.after)&&x.after>=0&&
    x.blob instanceof Blob&&mediaSize(x.blob.size)).sort((a,b)=>a.at-b.at);
}
