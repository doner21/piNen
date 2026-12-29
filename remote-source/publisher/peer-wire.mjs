import {exact,id,seq,capability,encode,b64} from './protocol.mjs';
import {botName,opaque,pcEntry} from './web/newbot-wire.mjs';
import {redact,screenPhone} from './redact.mjs';
export const PEER_MS=12000,PEER_MAX=384000;
export const noteText=x=>typeof x==='string'&&!!x.trim()&&encode(x).length<=4096&&
 !/^[^\S\n]*[!\/]/m.test(x)&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(x.replace(/[\t\n]/g,''))&&
 screenPhone(x)===x&&redact(x,{preservePaths:false})===x;
export const label=x=>botName(x)&&redact(x)===x&&!/[\p{Cc}\p{Cf}]/u.test(x);
export const profile=x=>exact(x,['key','target','name'])&&capability(x.key)&&capability(x.target)&&label(x.name);
// Continuations are observation rounds on one action, never a delivery retry.
export const draft=x=>exact(x,['action','pc','bot','text',...(capability(x?.wait)&&opaque(x?.round)?['wait','round']:[])])&&opaque(x.action)&&id(x.pc)&&label(x.bot)&&noteText(x.text);
export const endpoint=x=>exact(x,['pc','name','g','tag','bot'])&&pcEntry({id:x.pc,name:x.name})&&redact(x.name)===x.name&&opaque(x.g)&&capability(x.tag)&&profile(x.bot);
export const route=x=>exact(x,['action','from','to','text'])&&opaque(x.action)&&endpoint(x.from)&&endpoint(x.to)&&noteText(x.text)&&
 x.from.bot.target!==x.to.bot.target&&x.from.bot.key!==x.to.bot.key;
export const signature=x=>typeof x==='string'&&/^[\w-]{342}$/.test(x);
export const proof=async(issuer,owner,pc,body)=>JSON.stringify(['pinen-peer-proof-v1',b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify([issuer,owner,pc,body]))))]);
export const challenge=q=>exact(q,['t','g','pc','sub','nonce','until','kind','input'])&&q.t==='peer-query'&&opaque(q.g)&&id(q.pc)&&id(q.sub)&&opaque(q.nonce)&&seq(q.until)&&
 (q.kind==='scan'?q.input===null:['hold','offer','deliver'].includes(q.kind)&&exact(q.input,['note','anchor','budget','ticket'])&&route(q.input.note)&&seq(q.input.anchor)&&seq(q.input.budget)&&q.input.budget<=PEER_MS&&
 (q.kind==='deliver'?opaque(q.input.ticket):q.input.ticket===null)&&q.input.note[q.kind==='hold'?'from':'to'].pc===q.pc&&q.input.note[q.kind==='hold'?'from':'to'].g===q.g);
export const outcomes=['delivered','refused','unknown'];
