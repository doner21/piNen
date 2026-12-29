import {b64,encode,epoch,exact,id,seq,capability} from './protocol.mjs';
import {botName,opaque,START_LAUNCH_MS} from './web/newbot-wire.mjs';
import {signature} from './window-chat-wire.mjs';
// SETTLE_MS extends observation only, never the authority to dispatch.
export const LIFE_MS=7500,SETTLE_MS=9000;
// Negative diagnostics only. No variable values, authority or retry semantics.
const windowCodes=new Set(['already-committed','window-offer','window-expired','window-state','window-history','window-busy','window-scheduler',
  'turn-changed','serial-changed','host-changed','scheduler-changed','boundary-changed','window-changed','shutdown-guard']);
const pcCodes=new Set(['pc-busy','pc-exception','permit','replay','sample-changed','lease-expired','link-changed','pc-offer',
  'offer-expired','selection','history','pid-unknown','pid-gone','pid-changed','window-unavailable','proof','settlement','closure','closure-proof']);
export const windowRefusal=x=>exact(x,['refusal'])&&windowCodes.has(x.refusal);
export const pcRefusal=code=>pcCodes.has(code)||windowCodes.has(code);
export const watchAddress=x=>exact(x,['bot','generation','base'])&&id(x.bot)&&opaque(x.generation)&&epoch(x.base);
export const sameWatch=(a,b)=>!!a&&!!b&&a.bot===b.bot&&a.generation===b.generation&&a.base===b.base;
const timed=(q,t,extra=[])=>exact(q,['t','g','sub','nonce','until','input','sig','anchor','elapsedMs','remainingMs',...extra])&&
  q.t===t&&opaque(q.g)&&id(q.sub)&&opaque(q.nonce)&&seq(q.until)&&signature(q.sig)&&seq(q.anchor)&&epoch(q.elapsedMs)&&
  seq(q.remainingMs)&&q.remainingMs<=LIFE_MS&&q.elapsedMs+q.remainingMs<=12000&&q.until>q.remainingMs&&
  Number.isSafeInteger(q.anchor+q.elapsedMs+START_LAUNCH_MS);
export const lifeRequest=q=>timed(q,'retire-check')&&watchAddress(q.input);
export const lifeCommit=q=>timed(q,'retire-commit',['revision','target'])&&watchAddress(q.input)&&opaque(q.revision)&&capability(q.target);
// The short deadline admits the spawn. The separately signed Start budget
// covers an already-admitted window reaching its proved publishing link.
export const reviveInput=x=>exact(x,['bot','name','target','revision','saved','generation','commands','questions','expires'])&&
  id(x.bot)&&botName(x.name)&&capability(x.target)&&opaque(x.revision)&&capability(x.saved)&&opaque(x.generation)&&
  typeof x.commands==='boolean'&&typeof x.questions==='boolean'&&seq(x.expires);
export const reviveRequest=q=>timed(q,'revive')&&reviveInput(q.input)&&q.input.expires>=q.until&&
  q.input.expires-q.until+q.remainingMs<=START_LAUNCH_MS;
export const completionEnd=q=>q.anchor+q.elapsedMs+q.remainingMs+(q.input.expires-q.until);
export const revivedAnswer=(x,q)=>reviveRequest(q)&&exact(x,['revision','generation','base','link'])&&
  x.revision===q.input.revision&&x.generation===q.input.generation&&epoch(x.base)&&capability(x.link);
export const successorLink=nonce=>digest(['pinen-revive-link-v1',nonce]);
export const localAnswer=(x,q)=>q?.t==='retire-commit'?
  exact(x,['revision','accepted'])&&x.revision===q.revision&&x.accepted===true:
  exact(x,['revision','selection','head'])&&opaque(x.revision)&&capability(x.selection)&&capability(x.head);
export const closedAnswer=(x,q)=>lifeCommit(q)&&exact(x,['revision','target','closed','saved'])&&x.closed===true&&
  x.revision===q.revision&&x.target===q.target&&capability(x.saved);
export const exitStamp=x=>exact(x,['revision','nonce','head','target'])&&opaque(x.revision)&&opaque(x.nonce)&&capability(x.head)&&capability(x.target);
export const lifeAnswer=x=>exact(x,['target','revision'])&&capability(x.target)&&opaque(x.revision);
const digest=async fields=>b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(fields))));
export async function lifePermit(issuer,pc,q){
  const fields=[issuer,pc,q.t,q.g,q.sub,q.nonce,q.until,q.anchor,q.elapsedMs,q.remainingMs,q.input];
  if(q.t==='retire-commit')fields.push(q.revision,q.target);
  return JSON.stringify(['pinen-lifecycle-request-v1',await digest(fields)]);
}
export async function lifeProof(issuer,pc,q,output){
  return JSON.stringify(['pinen-lifecycle-answer-v1',await digest([await lifePermit(issuer,pc,q),output])]);
}
