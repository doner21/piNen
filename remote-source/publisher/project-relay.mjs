import {b64,encode,exact,jwtKeyFormat,seq,unb64} from './protocol.mjs';
import {lifeOwner} from './bot-routing.mjs';
import {START_LAUNCH_MS} from './web/newbot-wire.mjs';
import {signature} from './window-chat-wire.mjs';
import {PROJECT_MS,OFFER_MS,projectInput,projectPermit,projectProof,projectOutput,projectRevive,projectRequest} from './project-wire.mjs';
import {SETTLE_MS} from './lifecycle-wire.mjs';
export const projectOwner=(env,sub)=>env.PINEN_PROJECT_RETIRE==='1'&&env.PINEN_WINDOW_CHAT==='1'&&lifeOwner(env,sub);
// Only the signed PC inventory can supply the private saved receipt. No D1
// assignment, managed watch or additional Start/Stop rights are created.
export function projectRelay({env,publisher,read,current,send}){
 let view,offer,pending;
 function observe(g,until,rows,anchor,received){
  const entries=new Map(rows.filter(r=>r.type==='window'&&(r.project&&r.chat||r.revision&&r.saved)).map(r=>[r.target,r]));
  view={g,until,entries,anchor,received};
  if(offer&&(offer.g!==g||entries.get(offer.target)?.state!=='idle'))offer=undefined;
 }
 async function ask(pc,d){
  if(pc!=='pc1'||!exact(d,['sub','exp','t','input'])||!seq(d.exp)||!projectOwner(env,d.sub)||d.exp*1000<=Date.now())return {code:403};
  const {sub,t,input}=d,revive=t==='project-revive',commit=t==='project-close';
  if(!projectInput(revive?'project-close':t,input)||revive&&input.discard)return {code:403};
  const peer=publisher(),a=peer&&read(peer),v=view,row=v?.entries.get(input.target),held=offer;
  if(pending)return {code:429};
  if(!a?.inventory||!a.chat||!a.lifecycle||a.pc!==pc||v?.g!==a.g||!row||v.until<=Date.now())return {code:409};
  if(revive?row.revision!==input.revision:!row.project||row.state!=='idle')return {code:409};
  if(commit&&(!held||held.peer!==peer||held.g!==a.g||held.sub!==sub||held.discard!==(input.discard===true)||held.target!==input.target||held.revision!==input.revision))return {code:409};
  offer=undefined;
  const start=Date.now(),until=Math.min(start+PROJECT_MS,v.until,d.exp*1000,commit?held.end:Infinity);
  const end=Math.min(d.exp*1000,revive?start+START_LAUNCH_MS:commit?until+SETTLE_MS:until);
  const live=settling=>projectOwner(env,sub)&&publisher()===peer&&read(peer)?.g===a.g&&Date.now()<(settling?end:until)&&
    (settling&&(revive||commit)||view===v);
  const valid=async settling=>live(settling)&&await current(a)&&live(settling);
  if(!await valid(false))return {code:503};
  const now=Date.now(),q={t,g:a.g,sub,nonce:crypto.randomUUID(),until,input:revive?{...input,saved:row.saved}:input,
   anchor:v.anchor,elapsedMs:now-v.received,remainingMs:until-now};
  const key=await crypto.subtle.importKey('jwk',JSON.parse(env.NEWBOT_SIGNING_JWK),jwtKeyFormat(),false,['sign']);
  if(key.algorithm.modulusLength!==2048)return {code:503};
  q.sig=b64(await crypto.subtle.sign(key.algorithm.name,key,encode(projectPermit(env.PUBLISH_ORIGIN,pc,q))));
  if(pending||!live(false)||!(revive?projectRevive(q):projectRequest(q)))return {code:503};
  return {result:new Promise(resolve=>{
   function finish(code=503,data){if(pending?.q!==q)return;clearTimeout(timer);pending=undefined;resolve({code,data});}
   const timer=setTimeout(()=>finish(),Math.max(0,end-Date.now()));pending={q,peer,a,valid,finish};
   try{send(peer,q);}catch{finish();}
  })};
 }
 async function receive(peer,x){
  const p=pending;if(!p||p.peer!==peer||p.q.nonce!==x.nonce||p.q.g!==x.g||p.spent)return;
  p.spent=true;const {q,a,finish}=p;
  try{
   if(x.t!=='project-answer'||!exact(x,['t','g','nonce','output','sig'])||!signature(x.sig)||!projectOutput(x.output,q))return finish();
   const key=await crypto.subtle.importKey('spki',unb64(a.spki),jwtKeyFormat(),false,['verify']);
   const digest=await projectProof(env.PUBLISH_ORIGIN,a.pc,q,x.output);
   if(key.algorithm.modulusLength!==2048||!await crypto.subtle.verify(key.algorithm.name,key,unb64(x.sig),encode(digest))||
      !await p.valid(true)||pending!==p)return finish();
   if(q.t==='project-check'&&!x.output.refusal)offer={peer,g:a.g,sub:q.sub,target:x.output.target,revision:x.output.revision,discard:!!x.output.draft,end:Date.now()+OFFER_MS};
   const {saved,...output}=x.output;finish(200,output);
  }catch{finish();}
 }
 return {ask,observe,receive,lost(peer){if(pending?.peer===peer)pending.finish();offer=view=undefined;}};
}
