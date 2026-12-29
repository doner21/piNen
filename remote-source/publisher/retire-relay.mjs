import {b64,encode,exact,jwtKeyFormat,seq,unb64} from './protocol.mjs';
import {lifeOwner,registeredBot,assignedBot,pcEnrollment,botGrant} from './bot-routing.mjs';
import {pcRefusal,LIFE_MS,SETTLE_MS,watchAddress,sameWatch,lifePermit,lifeProof,lifeAnswer,closedAnswer} from './lifecycle-wire.mjs';
import {resumeAuthority} from './revive-authority.mjs';
import {reviveInput,reviveRequest,revivedAnswer} from './lifecycle-wire.mjs';
import {START_LAUNCH_MS} from './web/newbot-wire.mjs';
import {signature} from './window-chat-wire.mjs';

// The PC object does not choose a watch. Only a prior verified preflight on
// this link can supply the target and revision of a single subsequent commit.
export function retireRelay({env,publisher,read,current,send}){
  let snapshot,pending,offer;
  function note(commit,reason){
    try{console.log({retire:commit?'commit':'check',reason});}catch{}
  }
  function observe(g,until,rows,anchor,received){
    snapshot={g,until,anchor,received,idle:new Set(rows.filter(x=>x.state==='idle'&&!x.chat).map(x=>x.target))};
    if(offer&&(offer.g!==g||!snapshot.idle.has(offer.target)))offer=undefined;
  }
  async function ask(pc,d,commit=false){
    const deny=(reason,code=503)=>{note(commit,reason);return {code};};
    if(pc!=='pc1'||!exact(d,commit?['sub','exp','input','link','output']:['sub','exp','input'])||
       !watchAddress(d.input)||!seq(d.exp)||!lifeOwner(env,d.sub)||commit&&!lifeAnswer(d.output))return deny('request',403);
    const {input,sub}=d,peer=publisher(),a=peer&&read(peer),view=snapshot;
    if(!a?.inventory||!a.lifecycle||a.pc!==pc||view?.g!==a.g||!view.idle.size)return deny('no-idle-link');
    if(pending)return deny('in-progress',429);
    const held=offer;
    if(commit&&(held?.peer!==peer||held.g!==d.link||d.link!==a.g||held.sub!==sub||!sameWatch(input,held.input)||
       held.revision!==d.output.revision||held.target!==d.output.target||!view.idle.has(held.target)))return deny('relay-offer',403);
    offer=undefined;
    const q={t:commit?'retire-commit':'retire-check',g:a.g,sub,nonce:crypto.randomUUID(),
      until:Math.min(Date.now()+LIFE_MS,d.exp*1000,view.until,commit?held.until:Infinity),input,...(commit?d.output:{})};
    const deadline=Math.min(q.until+(commit?SETTLE_MS:0),d.exp*1000);
    const live=(settling=false)=>Date.now()<(settling?deadline:q.until)&&lifeOwner(env,sub)&&
      (settling&&commit||snapshot===view)&&publisher()===peer&&read(peer).g===a.g;
    async function allowed(settling=false){
      if(!live(settling))return false;
      const route=await registeredBot(env,input.bot);
      return route?.pcId===pc&&route.enabled&&route.confirmed&&route.owner===sub&&!route.retired&&
        botGrant(env,route,sub,'send')&&botGrant(env,route,sub,'stop')&&await assignedBot(env.DB,sub,route)&&
        (await pcEnrollment(env.DB,route,pc))?.spki===a.spki&&await current(a)&&live(settling);
    }
    if(!await allowed())return deny(snapshot!==view?'snapshot-changed':Date.now()>=q.until?'relay-expired':'enrollment',403);
    return dispatch({q,peer,a,view,allowed,commit,deadline,live,deny});
  }
  async function revive(pc,d){
    if(pc!=='pc1'||!exact(d,['sub','exp','input'])||!seq(d.exp)||!lifeOwner(env,d.sub)||!reviveInput(d.input))return {code:403};
    const {input,sub}=d,peer=publisher(),a=peer&&read(peer),view=snapshot,deadline=input.expires;
    if(!a?.inventory||!a.lifecycle||a.pc!==pc||view?.g!==a.g||view.until<=Date.now())return {code:503};
    if(pending)return {code:429};
    if(deadline>Math.min(d.exp*1000,Date.now()+START_LAUNCH_MS)||input.commands&&env.NEWBOT_COMMANDS!=='1'||
       input.questions&&env.NEWBOT_QUESTIONS!=='1')return {code:403};
    const q={t:'revive',g:a.g,sub,nonce:crypto.randomUUID(),until:Math.min(Date.now()+LIFE_MS,view.until,deadline),input};
    const live=(settling=false)=>Date.now()<(settling?deadline:q.until)&&lifeOwner(env,sub)&&
      (settling||snapshot===view)&&publisher()===peer&&read(peer).g===a.g;
    async function allowed(settling=false){
      if(!live(settling))return false;
      const b=await resumeAuthority(env,d,input.bot,input.revision);
      return b?.spki===a.spki&&b.target===input.target&&b.saved===input.saved&&b.name===input.name&&await current(a)&&live(settling);
    }
    if(!await allowed())return {code:403};
    offer=undefined;
    return dispatch({q,peer,a,view,allowed,deadline,live});
  }
  async function dispatch({q,peer,a,view,allowed,commit,deadline,live,deny=()=>({code:503})}){
    const pc=a.pc,issued=Date.now();
    // Charge time from the signed PC inventory sample, including the cost of
    // signing and delivery. Never restart a permit at the IPC or spawn edge.
    if(issued<view.received||issued>=q.until)return deny('dispatch-expired');
    Object.assign(q,{anchor:view.anchor,elapsedMs:issued-view.received,remainingMs:q.until-issued});
    const key=await crypto.subtle.importKey('jwk',JSON.parse(env.NEWBOT_SIGNING_JWK),jwtKeyFormat(),false,['sign']);
    if(key.algorithm.modulusLength!==2048)return deny('signing-key');
    q.sig=b64(await crypto.subtle.sign(key.algorithm.name,key,encode(await lifePermit(env.PUBLISH_ORIGIN,pc,q))));
    if(!live()||pending||q.t==='revive'&&!reviveRequest(q))return deny('dispatch-changed');
    const result=new Promise(resolve=>{
      function finish(code=503,data,reason='invalid-answer'){
        if(pending?.q!==q)return;
        clearTimeout(timer);pending=undefined;
        if(code!==200&&q.t!=='revive')note(commit,reason);
        // Negative hints only, never a receipt. Forward no arbitrary PC text.
        if(code===503&&q.t!=='revive'&&pcRefusal(reason))return resolve({code,data:{refusal:reason}});
        resolve({code,data});
      }
      const timer=setTimeout(()=>finish(503,undefined,'timeout'),deadline-Date.now());
      pending={q,peer,a,view,allowed,finish,commit};
      try{send(peer,q);}catch{finish(503,undefined,'transport');}
    });
    return {result};
  }
  async function receive(peer,x){
    const p=pending;
    if(!p||p.peer!==peer||p.q.g!==x.g||p.q.nonce!==x.nonce||p.spent)return;
    p.spent=true;
    const {q,a,view,allowed,finish,commit}=p;
    try{
      if(q.t!=='revive'&&x.t===q.t+'-unavailable'){
        const code=exact(x,['t','g','nonce','reason'])&&pcRefusal(x.reason)?x.reason:'pc-unavailable';
        return finish(503,undefined,code);
      }
      if(x.t!==q.t+'-answer'||!exact(x,['t','g','nonce','output','sig'])||!signature(x.sig)||
         (q.t==='revive'?!revivedAnswer(x.output,q):
           !(commit?closedAnswer(x.output,q):lifeAnswer(x.output))||!view.idle.has(x.output.target)))return finish();
      const key=await crypto.subtle.importKey('spki',unb64(a.spki),jwtKeyFormat(),false,['verify']);
      const proof=await lifeProof(env.PUBLISH_ORIGIN,a.pc,q,x.output);
      if(key.algorithm.modulusLength!==2048||!await crypto.subtle.verify(key.algorithm.name,key,unb64(x.sig),encode(proof))||
         !await allowed(true)||pending!==p)return finish(503,undefined,snapshot!==view?'snapshot-changed':'proof-or-authority');
      if(q.t==='retire-check')offer={peer,g:a.g,sub:q.sub,input:q.input,until:q.until,...x.output};
      finish(200,{until:q.until,link:a.g,output:x.output});
    }catch{finish(503,undefined,'answer-error');}
  }
  return {ask,revive,receive,observe,lost(peer){if(pending?.peer===peer)pending.finish(503,undefined,'link-lost');snapshot=offer=undefined;}};
}
