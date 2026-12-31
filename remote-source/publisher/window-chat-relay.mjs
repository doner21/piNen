import {b64,encode,exact,jwtKeyFormat,seq,startOwner,unb64} from './protocol.mjs';
import {discoveryEnabled} from './registry-relay.mjs';
import {answersFor,sameQuestion} from './web/phone-question-wire.mjs';
import {mediaBit,enabledMedia} from './media-admission.mjs';
import {needsIdle,clipOne,sentAllowed,attachmentEnabled,chatInput,chatOutput,stopAction,chatPermit,chatProof,changeProof,signature,CHAT_MS,phasesOK} from './window-chat-wire.mjs';

// Only a fresh signed inventory from this proved socket can nominate a
// target. A send additionally needs the exact idle revision returned by an
// authenticated read. Consume it before signing; never queue or retry.
export function windowChatRelay({env,publisher,read,current,send}){
  let snapshot,pending,key;
  const grants=new Map(),streams=new Map();
  function drop(viewer){streams.delete(viewer);grants.delete(viewer);}
  function consume(target){for(const [k,g] of grants)if(g.target===target)grants.delete(k);}
  const enabled=(pc,sub)=>env.PINEN_WINDOW_CHAT==='1'&&discoveryEnabled(env,pc)&&startOwner(env,sub);
  function observe(g,until,rows,anchor,received,legacy,push,tail){
    if(snapshot?.g!==g)grants.clear();
    const live=new Map(rows.filter(x=>x.chat===true&&['working','idle','waiting'].includes(x.state)).map(x=>[x.target,x.state]));
    snapshot={g,until,live,anchor,received,legacy,push,tail};
    for(const [v,w] of streams)if(!push?.has(w.q.input.target)||g!==w.q.g||!w.valid())drop(v);
    for(const [k,grant] of grants)if(!live.has(grant.target)||!grant.question&&!grant.follow&&live.get(grant.target)!=='idle'||grant.until<=Date.now())grants.delete(k);
  }
  function eligible(a,input,follow=false){
    return a?.inventory&&a.chat&&snapshot?.g===a.g&&snapshot.until>Date.now()&&
      (needsIdle(input)&&!follow?snapshot.live.get(input.target)==='idle':snapshot.live.has(input.target));
  }
  async function ask(pc,d,viewer,arrival=performance.now(),history=false){
    if(d?.input?.follow&&!viewer)return {code:403};
    if(!exact(d,['sub','exp','input'])||!enabled(pc,d.sub)||!seq(d.exp)||d.exp*1000<=Date.now()||!chatInput(d.input))return {code:403};
    const {sub}=d,peer=publisher(),a=peer&&read(peer);
    let input=d.input;
    // Only a signed advertisement enables incremental projections. Send a
    // regular follow to older windows, without probing or retrying.
    if(input.tail&&!snapshot?.tail?.has(input.target)){
      const {tail,...plain}=input;input=plain;
    }
    const stopping=stopAction(input);
    const permitted=()=>stopping?pc==='pc1'&&!viewer&&!snapshot?.legacy?.has(input.target)&&env.PINEN_DISCOVERED_STOP==='1':input.answer?env.NEWBOT_QUESTIONS==='1':input.media?.t==='media-sent'?sentAllowed(env,enabledMedia(env),input.media.kind):input.media?!!(enabledMedia(env)&mediaBit(input.direction)):
      !input.attachment||attachmentEnabled(env,input.attachment.kind);
    if(!permitted())return {code:403};
    const stream=streams.get(viewer);
    // A live send can only spend its own feed's verified idle token. HTTP
    // uploads still present the exact revision, not a tab or a display name.
    const grant=viewer?grants.get(viewer):[...grants.values()].find(r=>r.target===input.target&&
      (input.answer?sameQuestion(r.question,input.answer):r.revision===input.revision));
    // A newer signed idle revision from this exact live viewer supersedes an
    // older busy *display* observation. The host and TUI still check idle,
    // leaf, generation, editor and selection immediately before dispatch.
    const followed=!!viewer&&stream?.viewer===viewer&&grant?.follow===stream.q.nonce&&grant.revision===input.revision;
    if(!a||a.pc!==pc||!eligible(a,input,followed))return {code:503};
    if(pending)return {code:429};
    const idle=needsIdle(input);
    if(input.answer&&(!sameQuestion(grant?.question,input.answer)||grant.until<=Date.now()||
      !answersFor(input.answer.answers,grant.question.card)))return {code:409};
    if(idle&&(!grant||grant.revision!==input.revision||grant.until<=Date.now()||viewer&&grant.follow&&!followed))return {code:409};
    if(idle&&input.media&&(!(grant.stream?.mode&1)||grant.stream.g!==input.media.g))return {code:409};
    if(input.attachment&&!(grant.one&(input.attachment.kind==='file'?1:2)))return {code:409};
    if((input.follow||input.check)&&!snapshot.push?.has(input.target))return {code:426};
    if(idle||input.answer)consume(input.target);
    else if(!stopping&&!input.check&&!input.media)grants.delete(viewer??input.target);
    const observed=snapshot;
    const issued=Date.now(),until=Math.min(issued+CHAT_MS,d.exp*1000,snapshot.until,idle||input.answer?grant.until:Infinity);
    if(until<=issued||issued<snapshot.received)return {code:503};
    // The PC took its sample BEFORE this relay received the inventory. Charge
    // the whole return journey, signing and IPC; no hop renews the permit.
    const q={t:'window-chat',g:a.g,sub,nonce:crypto.randomUUID(),until,input,
      anchor:snapshot.anchor,elapsedMs:issued-snapshot.received,remainingMs:until-issued};
    const oldWindow=snapshot.legacy?.has(input.target);
    key??=await crypto.subtle.importKey('jwk',JSON.parse(env.NEWBOT_SIGNING_JWK),jwtKeyFormat(),false,['sign']);
    if(key.algorithm.modulusLength!==2048)return {code:503};
    q.sig=b64(await crypto.subtle.sign(key.algorithm.name,key,encode(await chatPermit(env.PUBLISH_ORIGIN,pc,q))));
    // Only an explicitly identified, already-running v1 window needs its
    // original signed envelope. Never retry with it on an elapsed refusal.
    if(oldWindow)q.legacySig=b64(await crypto.subtle.sign(key.algorithm.name,key,encode(await chatPermit(env.PUBLISH_ORIGIN,pc,q,true))));
    const valid=()=>Date.now()<q.until&&publisher()===peer&&read(peer).g===q.g&&eligible(a,input,followed)&&enabled(pc,sub)&&permitted()&&
      (!viewer||viewer.readyState===1&&read(viewer).role==='window-viewer'&&read(viewer).target===input.target);
    if(!await current(a)||!valid())return {code:503};
    if(pending)return {code:429};
    const result=new Promise(resolve=>{
      function finish(code=503,data){
        if(pending?.q!==q)return;
        clearTimeout(timer);pending=null;resolve({code,data});
      }
      const timer=setTimeout(()=>finish(),q.until-Date.now());
      pending={q,peer,a,valid,finish,viewer,observed,history:!viewer||history,sentAt:Date.now(),arrival,forward:performance.now()};
      // Transport slot is host-local connection reuse only, never part of
      // a permit. The Viewer cannot supply it; all actions use unmodified q.
      try{send(peer,input.follow&&a.pipes?{...q,pipe:read(viewer).pipe??0}:q);}catch{finish();}
    });
    return {result};
  }
  async function receive(peer,x){
    const p=pending;
    if(!p||p.peer!==peer||p.q.g!==x.g||p.q.nonce!==x.nonce||p.spent)return;
    p.spent=true;
    const {a,q,valid,finish}=p;
    try{
      // A negative response on the proved peer can diagnose skew, never
      // grant time or prove non-delivery. Bracket its sample by the whole RTT.
      if(x.t==='window-chat-unavailable'&&exact(x,['t','g','nonce','pcTime'])&&seq(x.pcTime)&&
        (x.pcTime> Date.now()+3000||x.pcTime<p.sentAt-3000)&&valid()&&await current(a)&&valid())return finish(424);
      const back=performance.now();
      const durations=['hostMs','windowMs','proofMs'];
      const measured=q.input.id&&x.output?.outcome==='accepted'&&durations.every(k=>Number.isSafeInteger(x[k])&&x[k]>=0&&x[k]<=CHAT_MS);
      const detail=measured&&x.phases&&phasesOK(x.phases,x.windowMs);
      if(!valid()||!exact(x,['t','g','nonce','output','sig',...(measured?durations:[]),...(detail?['phases']:[])])||x.t!=='window-chat-answer'||!signature(x.sig)||!chatOutput(x.output,q.input))return finish();
      const pub=await crypto.subtle.importKey('spki',unb64(a.spki),jwtKeyFormat(),false,['verify']);
      const proof=await chatProof(env.PUBLISH_ORIGIN,a.pc,q,x.output);
      if(!await crypto.subtle.verify(pub.algorithm.name,pub,unb64(x.sig),encode(proof))||!await current(a)||pending!==p||!valid())return finish();
      if(measured&&p.viewer)console.log({publisherMs:Math.round(p.forward-p.arrival),pcRoundTripMs:Math.round(back-p.forward),hostMs:x.hostMs,windowMs:x.windowMs,proofMs:x.proofMs,verifyMs:Math.round(performance.now()-back),...(detail?{guardMs:x.phases.guardMs,inputMs:x.phases.inputMs,startMs:x.phases.startMs,acceptMs:x.phases.acceptMs}:{})});
      const output=clipOne(env,x.output,enabledMedia(env),true,true,p.history);
      if(q.input.follow){
        drop(p.viewer);
        // Older hosts have just one IPC pipe. Never leave an obsolete
        // subscription writable after that pipe has been rebound.
        if(!a.pipes)for(const v of streams.keys()){drop(v);try{v.close(4001);}catch{}}
        if(!output.next)streams.set(p.viewer,{viewer:p.viewer,history:p.history,observed:p.observed,q,peer,a,pub,valid,n:0,known:output.snapshot??output.unchanged});
      }
      if(!stopAction(q.input)&&!q.input.check&&!q.input.id&&!q.input.media&&!q.input.answer)remember(q,output,p.observed,p.viewer);
      finish(200,{until:q.until,output});
    }catch{finish();}
  }
  function remember(q,output,observed,viewer){
    // Attachments POST over HTTP even when the revision came over a live
    // feed. Only a verified idle revision requested under this very sample
    // can supersede its older working hint in the local admission index.
    // A later inventory (even with the same tick) wins. No new deadline.
    if(output.revision&&output.state==='idle'&&snapshot===observed&&snapshot.live.get(q.input.target)==='working')
      snapshot.live.set(q.input.target,'idle');
    const target=q.input.target,k=viewer??target;
    grants.delete(k);
    if(output.question)grants.set(k,{target,question:output.question,until:Math.min(q.until,Date.now()+output.question.ms)});
    if(output.revision)grants.set(k,{target,revision:output.revision,follow:q.input.follow?q.nonce:null,until:q.until,one:output.one??0,stream:output.stream});
  }
  async function change(peer,x){
    const w=[...streams.values()].find(s=>s.q.nonce===x.nonce);
    if(!w||peer!==w.peer||x.nonce!==w.q.nonce)return;
    const {q,a,pub,viewer,valid}=w;
    if(!valid()||!exact(x,['t','g','nonce','n','known','output','sig'])||x.g!==q.g||x.n!==w.n+1||x.known!==w.known||
      !signature(x.sig)||!chatOutput(x.output,{target:q.input.target,known:w.known,tail:q.input.tail}))return;
    const proof=await changeProof(env.PUBLISH_ORIGIN,a.pc,q,x.n,x.known,x.output);
    if(!await crypto.subtle.verify(pub.algorithm.name,pub,unb64(x.sig),encode(proof))||!await current(a)||w!==streams.get(viewer)||!valid())return;
    const output=clipOne(env,x.output,enabledMedia(env),true,true,w.history);
    w.known=output.snapshot??output.unchanged;w.n=x.n;
    remember(q,output,w.observed,viewer);
    send(viewer,{t:'change',n:x.n,known:x.known,output,remainingMs:q.until-Date.now()});
    if(output.next)drop(viewer);
  }
  function lost(peer){
    if(pending?.peer===peer||pending?.viewer===peer)pending.finish();
    for(const [v,w] of streams)if(v===peer||w.peer===peer)drop(v);
  }
  return {ask,receive,observe,lost,change};
}
