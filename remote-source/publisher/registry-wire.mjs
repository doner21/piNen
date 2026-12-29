import {b64,capability,encode,exact,id,seq} from './protocol.mjs';
import {opaque,botName,projectLabel} from './web/newbot-wire.mjs';
export const REGISTRY_PATH='/newbot/inventory', REGISTRY_MS=12000, REGISTRY_MAX=384000;
export const requestOK=x=>exact(x,['t','g','sub','nonce','until','remainingMs'])&&x.t==='inventory-read'&&opaque(x.g)&&id(x.sub)&&opaque(x.nonce)&&seq(x.until)&&seq(x.remainingMs)&&x.remainingMs<=REGISTRY_MS;
export function rowsOK(rows){
  if(!Array.isArray(rows)||rows.length>1000)return false;
  const targets=new Set();
  for(const b of rows){
    const chat=b?.chat===true&&['working','idle','waiting'].includes(b.state);
    const project=b?.type==='window'&&!b.original&&!b.legacy;
    const extra=project&&chat&&b.project===true?['project']:project&&b.state==='offline'&&opaque(b.revision)?(b.checkPc===true?['revision','checkPc']:capability(b.saved)?['revision','saved']:[]):[];
    if(!exact(b,['target','type','state','name','folder',...extra,...(id(b?.original)?['original']:[]),...(chat?['chat',...(b.legacy===true?['legacy']:b.push===true?['push',...(b.tail===true?['tail']:[])]:[])]:[])])||!capability(b.target)||targets.has(b.target)||
       !['window','busy','duty'].includes(b.type)||!['working','idle','waiting','unknown','offline'].includes(b.state)||!botName(b.name)||!(b.folder===null||projectLabel(b.folder)))return false;
    targets.add(b.target);
  }
  return true;
}
export async function inventoryText(issuer,pc,q,rows,anchor){
  const binding=['pinen-inventory-v1',issuer,pc,q.g,q.sub,q.nonce,q.until,q.remainingMs,anchor,rows.map(r=>[r.target,r.type,r.state,r.name,r.folder,...(r.project?['project']:r.checkPc?['uncertain',r.revision]:r.revision?['retired',r.revision,r.saved]:[]),...(r.original?['original',r.original]:[]),...(r.chat?[true,...(r.legacy?[true]:r.push?['push',...(r.tail?['tail']:[])]:[])]:[])])];
  return JSON.stringify(['pinen-inventory-proof-v1',b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(binding))))]);
}
