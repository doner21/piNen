// The PC checks eligibility locally. Only a literal true flag can cross the wire.
import {redact,screenPhone} from './redact.mjs';
export const plainDraft=s=>typeof s==='string'&&s.length<=160&&s.trim()===s&&!!s&&
  /^[\p{L}\p{N}][\p{L}\p{N} .,!?'-]*$/u.test(s)&&!s.includes('  ')&&
  !/\b(?:password|passphrase|secret|token|pin|otp|bearer|auth|key|credentials?|private|code)\b|\d{4}|[\w-]{24,}/i.test(s)&&screenPhone(s)===s&&redact(s,{preservePaths:false})===s;
const draftFields=(x,keys)=>exact(x,keys)||exact(x,[...keys,'draft'])&&x.draft===true;
export const projectOffer=x=>draftFields(x,['target','revision'])&&capability(x.target)&&opaque(x.revision);
import {b64,encode,capability,epoch,exact,id,seq} from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {signature} from './window-chat-wire.mjs';
export const PROJECT_MS=7500,OFFER_MS=45000;
const reasons=new Set(['busy','draft','queued','changed','history','expired','not-closed','already-open','unavailable']);
export const projectRefusal=x=>exact(x,['refusal'])&&reasons.has(x.refusal);
export const projectInput=(t,x)=>capability(x?.target)&&(t==='project-check'?exact(x,['target']):
  t==='project-close'&&(exact(x,['target','revision'])||exact(x,['target','revision','discard'])&&x.discard===true)&&opaque(x.revision));
export const projectRequest=q=>exact(q,['t','g','sub','nonce','until','input','sig','anchor','elapsedMs','remainingMs'])&&
  projectInput(q.t,q.input)&&opaque(q.g)&&id(q.sub)&&opaque(q.nonce)&&seq(q.until)&&signature(q.sig)&&seq(q.anchor)&&
  epoch(q.elapsedMs)&&seq(q.remainingMs)&&q.remainingMs<=PROJECT_MS&&q.elapsedMs+q.remainingMs<=12000&&
  q.until>q.remainingMs&&Number.isSafeInteger(q.anchor+q.elapsedMs+q.remainingMs);
// Revive is host-only. A TUI never accepts this permit, even on the same pipe.
export const projectRevive=q=>q?.t==='project-revive'&&exact(q.input,['target','revision','saved'])&&capability(q.input.saved)&&
  projectRequest({...q,t:'project-close',input:{target:q.input.target,revision:q.input.revision}});
export const projectPermit=(issuer,pc,q)=>JSON.stringify(['pinen-project-request-v1',issuer,pc,q.t,q.g,q.sub,q.nonce,
  q.until,q.anchor,q.elapsedMs,q.remainingMs,q.input.target,q.input.revision??null,q.input.saved??null,...(q.input.discard===true?['discard-private-draft-v1']:[])]);
export function projectOutput(x,q){
  if(projectRefusal(x))return true;
  if(x?.target!==q.input.target||!opaque(x?.revision))return false;
  if(q.t==='project-check')return projectOffer(x);
  if(x.revision!==q.input.revision)return false;
  return q.t==='project-close'?exact(x,['target','revision','saved','closed'])&&capability(x.saved)&&x.closed===true:
    q.t==='project-revive'&&exact(x,['target','revision','successor'])&&capability(x.successor)&&x.successor!==x.target;
}
export async function projectProof(issuer,pc,q,output){
  const fields=[projectPermit(issuer,pc,q),output];
  return JSON.stringify(['pinen-project-answer-v1',b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(fields))))]);
}
export const projectResponse=(x,q)=>projectRefusal(x)||(q.t==='project-check'?
  draftFields(x,['revision','selection','head'])&&opaque(x.revision)&&capability(x.selection)&&capability(x.head):
  exact(x,['revision','requested'])&&x.revision===q.input.revision&&x.requested===true);
