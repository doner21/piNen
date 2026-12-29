import {mediaDigest,mediaId} from './media-wire.mjs';
import {mediaLabel} from './media-limits.mjs';

// Display-only metadata, never an attachment index or a source of read rights.
// Keep the native filename off the one-send protocol, including on older PCs.
const pending=new Map();
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function safe(name){
  return typeof name==='string'&&mediaLabel(name)===name&&!/^\.|[. ]$|(?:password|bearer|token|secret|api[_-]?key)\s*[:=_-]|[A-Za-z0-9_-]{40,}/i.test(name);
}
export function pendingLabel(g,id,name){
  if(!mediaId(g)||!mediaId(id)||!safe(name))return;
  const tag=digest('sent-label:'+id).catch(()=>null);
  pending.set(tag,{g,name,until:performance.now()+900000});
  if(pending.size>32)pending.delete(pending.keys().next().value);
}
// Only materialize a name when the PC reports a matching admitted user turn.
// No pending body, bytes, Access claim, routing identity or handle on disk.
export async function admittedLabel(g,info){
  if(!mediaId(g)||!mediaDigest(info.tag))return;
  const key='pinen-label:'+await digest(JSON.stringify([g,info.tag,info.asset,info.size,info.kind]));
  for(const [tag,row] of pending){
    if(row.until<=performance.now()){pending.delete(tag);continue;}
    if(row.g===g&&await tag===info.tag){
      try{localStorage.setItem(key,row.name);pending.delete(tag);}catch{}
      return row.name;
    }
  }
  const name=localStorage.getItem(key);if(safe(name))return name;
}
