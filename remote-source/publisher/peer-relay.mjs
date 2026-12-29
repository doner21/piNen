import {exact,seq,encode,b64,unb64,jwtKeyFormat,frame} from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {peerOn,peerPolicy,peerAllows,peerRoster,fingerprint,maySuggest,samePcHints} from './peer-policy.mjs';
import {proof,challenge,profile,draft,route,signature,PEER_MS,PEER_MAX,outcomes,label} from './peer-wire.mjs';

const need=x=>{if(!x)throw Error('Peer unavailable');return x;};
const match=(a,b)=>a?.key===b.key&&a.target===b.target&&a.name===b.name;
// Labels are validated ASCII. Fold only the lookup; never the seat identity.
const named=(rows,name)=>rows.filter(b=>b.name.toLowerCase()===name.toLowerCase());
const lookupFold=name=>name.toLowerCase().replace(/[ -]/g,'');
export function recipients(rows,name){
  const exactName=named(rows,name);
  if(exactName.length)return exactName;
  const folded=lookupFold(name);
  // Refuse collisions even if only one of the seats could receive. A policy
  // change must not turn the same input into a different recipient.
  return folded?rows.filter(b=>lookupFold(b.name)===folded):[];
}
// One ASCII insertion, deletion, replacement or adjacent transposition.
// Advisory text on a refusal only. A candidate is never used for routing.
function near(a,b){
  if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1||a===b)return false;
  if(a.length>b.length)return near(b,a);
  let i=0;while(i<a.length&&a[i]===b[i])i++;
  if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1)||
    (a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
}
// Rank only plausible nearby spellings, on the same folded labels used by
// lookup. A score above two is a poor hint. This never chooses a send route.
function spellingDistance(a,b){
  if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>2)return 3;
  let prev2=new Uint8Array(b.length+1),prev=prev2.slice(),cur=prev2.slice();
  prev.fill(3);prev.set([0,1,2]);
  for(let i=1;i<=a.length;i++){
    cur.fill(3);cur[0]=Math.min(3,i);
    for(let j=Math.max(1,i-2);j<=Math.min(b.length,i+2);j++){
      cur[j]=Math.min(3,cur[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]!==b[j-1]));
      if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])cur[j]=Math.min(cur[j],prev2[j-2]+1);
    }
    [prev2,prev,cur]=[prev,cur,prev2];
  }
  return prev[b.length];
}
export function rankedHints(rows,source,bot){
  const a=lookupFold(bot),typed=bot.toLowerCase().split(/[ -]+/).filter(Boolean);
  return rows.filter(r=>r.key!==source.key&&r.target!==source.target&&label(r.name))
    .map(row=>{
      const name=row.name.toLowerCase(),b=lookupFold(name),words=name.split(/[ -]+/).filter(Boolean);
      let score=spellingDistance(a,b);
      // Full word matches and suffixes rank before edits; a prefix ranks
      // after them. Suffixes must match adjacent whole words at the end.
      // These are advisory only; recipients() does not use this match.
      if(a!==b&&a.length>=4){
        const suffix=typed.length>1&&typed.length<words.length&&typed.every((word,i)=>word===words[words.length-typed.length+i]);
        if(suffix||typed.length===1&&words.includes(a))score=0;
        else if(score>2&&(b.startsWith(a)||typed.length===1&&words.some(w=>w.startsWith(a))))score=2.5;
      }
      return {row,score,name,folded:b};
    })
    .filter(x=>x.folded!==a&&x.score<3)
    .sort((x,y)=>x.score-y.score||(x.name<y.name?-1:x.name>y.name?1:0)).map(x=>x.row);
}
const now=()=>Date.now();
// Diagnostics for authenticated same-PC1 sends only. No caller data enters
// the trace: fixed call-site labels, bounded timings, and a round boolean.
function phases(start,continuation){
  const steps=[];
  const mark=label=>{if(steps.length<32)steps.push([label,Math.max(0,Math.min(60000,now()-start))]);};
  return {mark,log(){try{console.info('pinen-peer-phases-v1',{continuation,steps});}catch{}}};
}
// All host operations run outside the DO serialization queue. A single-PC
// delivery uses the same signed RPCs without calling the object recursively.
export function peerRelay({env,read,publisher,send,remote,wait}){
  const owner=env.NEWBOT_OWNER_SUB,origin=env.PUBLISH_ORIGIN,pending=new Map(),running=new Set();
  let signing;
  const localRoutes=new Set(),idleReaders=new Set();
  const localBusy=(s,g)=>Array.from(localRoutes).some(r=>r.s===s&&r.g===g);
  // An observer may postpone one new inventory request, never peer work.
  // Socket identity and generation are both significant.
  function afterLocal(s,g,ready){
    if(!localBusy(s,g))return;
    const listener={s,g,ready};idleReaders.add(listener);
    return ()=>idleReaders.delete(listener);
  }
  function endLocal(route){
    localRoutes.delete(route);
    if(localBusy(route.s,route.g))return;
    for(const listener of idleReaders){
      if(listener.s!==route.s||listener.g!==route.g)continue;
      idleReaders.delete(listener);
      try{listener.ready();}catch{}
    }
  }
  async function signed(pc,value){
    signing??=await crypto.subtle.importKey('jwk',JSON.parse(env.NEWBOT_SIGNING_JWK),jwtKeyFormat(),false,['sign']);
    return {...value,sig:b64(await crypto.subtle.sign(signing.algorithm.name,signing,encode(await proof(origin,owner,pc,value))))};
  }
  async function authentic(a,body,sig){
    if(!signature(sig))return false;
    const key=await crypto.subtle.importKey('spki',unb64(a.spki),jwtKeyFormat(),false,['verify']);
    return key.algorithm.modulusLength===2048&&crypto.subtle.verify(key.algorithm.name,key,unb64(sig),encode(await proof(origin,owner,a.pc,body)));
  }
  function link(pc,g){
    const s=publisher(),a=s&&read(s);need(a?.chat&&a.inventory&&a.peer&&a.pc===pc&&(!g||a.g===g)&&peerOn(env,owner));return {s,a};
  }
  async function check(pc,a,tag){
    const p=need(await peerPolicy(env,pc));need(a.spki===p.spki&&(a.pcEpoch??'')===p.epoch&&(!tag||p.tag===tag));return p;
  }
  async function authority(note){
    need(route(note));const {from,to}=note;
    const a=need(await peerPolicy(env,from.pc)),b=to.pc===from.pc?a:need(await peerPolicy(env,to.pc));
    need(a.tag===from.tag&&b.tag===to.tag&&a.name===from.name&&b.name===to.name&&peerAllows(a,from.bot.key,'send')&&peerAllows(b,to.bot.key,'receive'));
    return [a,b];
  }
  async function ask(pc,kind,input,until,g,mark){
    const {s,a}=link(pc,g),q={t:'peer-query',g:a.g,pc,sub:owner,nonce:crypto.randomUUID(),until,kind,input};
    need(challenge(q)&&until>now()&&until-now()<=PEER_MS);
    const endpoint=input?.note[kind==='hold'?'from':'to'];
    await check(pc,a,endpoint?.tag);
    if(input)await authority(input.note);
    const msg=await signed(pc,q);need(link(pc,a.g).s===s&&now()<until&&pending.size<16);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(undefined,'deadline'),until-now());
      function finish(value,why=value?'answer':'empty-answer'){
        clearTimeout(timer);pending.delete(q.nonce);mark?.(`${kind}-${why}`);
        if(value)resolve(value);else reject(Error('Peer unavailable'));
      }
      pending.set(q.nonce,{s,q,finish});
      mark?.(`${kind}-send`);
      try{send(s,msg);}catch{finish(undefined,'send-error');}
    });
  }
  async function scan(pc,until,mark){
    const {a}=link(pc),p=await check(pc,a);
    const out=await ask(pc,'scan',null,until,a.g,mark);
    need(exact(out,['rows','anchor'])&&seq(out.anchor)&&peerRoster(out.rows)&&out.rows.every(profile));
    const hidden=await env.DB.prepare('SELECT target FROM bot_lifecycle WHERE pc=? AND target IN (SELECT value FROM json_each(?))').bind(pc,JSON.stringify(out.rows.map(r=>r.target))).all();
    need(hidden.success);const excluded=new Set(hidden.results.map(x=>x.target));
    await check(pc,a,p.tag);link(pc,a.g);need(now()<until);
    return {pc,g:a.g,tag:p.tag,name:p.name,anchor:out.anchor,rows:out.rows.filter(r=>!excluded.has(r.target))};
  }
  async function rpc(pc,d,mark){
    need(peerOn(env,owner)&&d?.sub===owner&&seq(d.until)&&d.until>now()&&d.until-now()<=PEER_MS);
    if(d.kind==='scan'&&exact(d,['kind','sub','until']))return scan(pc,d.until,mark);
    need(exact(d,['kind','sub','until','input'])&&['offer','deliver'].includes(d.kind)&&route(d.input?.note)&&d.input.note.to.pc===pc);
    return ask(pc,d.kind,d.input,d.until,d.input.note.to.g,mark);
  }
  async function internal(pc,d){
    if(exact(d,['sub','exp','tag'])&&d.sub===owner&&seq(d.exp)&&d.exp*1000>now()){
      const socket=publisher(),a=socket&&read(socket);
      if(a?.chat&&a.inventory&&!a.peer&&a.pc===pc&&peerOn(env,owner)){
        await check(pc,a,d.tag);
        const latest=read(socket);
        need(publisher()===socket&&latest.g===a.g&&!latest.peer&&d.exp*1000>now());
        return {state:Number.isSafeInteger(latest.lastPing)&&now()-latest.lastPing>=0&&now()-latest.lastPing<25000?'no-messaging':'checking'};
      }
      const r=await scan(pc,Math.min(d.exp*1000,now()+PEER_MS));need(r.tag===d.tag&&d.exp*1000>now());return r.rows;
    }
    return rpc(pc,d);
  }
  async function spend(note,until,binding){
    const policies=await authority(note);
    // The single-use insert and both admission comparisons are one statement.
    const active=`EXISTS (SELECT 1 FROM pcs p JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki
      JOIN peer_policy m ON m.pc=p.id AND m.owner=? AND m.enrollment=p.spki LEFT JOIN pc_retirement z ON z.pc=p.id
      WHERE p.id=? AND p.name=? AND p.spki=? AND p.enabled=1 AND r.can_list=1 AND r.can_chat=1
      AND m.revision=? AND COALESCE(z.retired,0)=0 AND COALESCE(z.revision,'')=?
      AND NOT EXISTS(SELECT 1 FROM bot_lifecycle l WHERE l.pc=p.id AND l.target=?))`;
    const args=policies.flatMap((p,i)=>[owner,p.id,p.name,p.spki,p.revision,p.epoch,(i?note.to:note.from).bot.target]);
    const sender=note.from.bot.key,recipient=note.to.bot.key;
    // Keep at least seven days beyond the permit; prune at most 32 per spend.
    await env.DB.prepare(`DELETE FROM peer_spent WHERE action IN (SELECT action FROM peer_spent
      WHERE expires<(unixepoch()-?)*1000 ORDER BY expires LIMIT 32)`).bind(604800).run();
    const res=await env.DB.prepare(`INSERT OR IGNORE INTO peer_spent(action,binding,expires,sender,recipient,admitted,outcome)
      SELECT ?,?,?,?,?,unixepoch(),'unknown' WHERE ${active} AND ${active} AND unixepoch()*1000<?`)
      .bind(note.action,binding,until,sender,recipient,...args,until).run();
    if(res.success&&res.meta.changes===1)return 'admitted';
    if(await env.DB.prepare('SELECT action FROM peer_spent WHERE action=?').bind(note.action).first())return 'unknown';
    return 'unavailable';
  }
  async function forward(s,a,request,refusal,mark){
    const {input,source}=request,{action,pc,bot,text}=input,until=now()+PEER_MS;
    const alive=()=>now()<until&&link(a.pc,a.g).s===s;
    const call=(kind,data)=>{
      need(alive());const d={sub:owner,kind,until,...(data?{input:data}:{})};
      return pc===a.pc?rpc(pc,d,mark):remote(pc,d);
    };
    mark?.('spent-check');
    const prior=await env.DB.prepare('SELECT outcome FROM peer_spent WHERE action=?').bind(action).first();
    if(prior){mark?.('already-spent');return 'unknown';}
    mark?.('scan-start');
    const src=await scan(a.pc,until,mark),senders=named(src.rows,source.name);
    mark?.('source-check');
    need(src.g===a.g&&senders.some(r=>match(r,source)));
    if(senders.length!==1)return refusal('sender-conflict');
    if(!peerAllows(await check(a.pc,a,src.tag),source.key,'send'))return refusal('send-off');
    let dst;
    try{dst=pc===a.pc?src:await call('scan');need(dst.pc===pc&&peerRoster(dst.rows));}
    catch{return refusal('destination');}
    mark?.('recipient-lookup');
    const hits=recipients(dst.rows,bot),local=a.pc==='pc1'&&pc==='pc1';
    const refuseLocal=async kind=>{
      if(input.wait||!alive())return refusal('missing');
      const info=await samePcHints(env,dst,source,rankedHints(dst.rows,source,bot)).catch(()=>undefined);
      // Restricted misses, denials and ambiguous routes get the same reply.
      // Hint visibility does not participate in routing or collision checks.
      if(!info||!alive())return refusal('missing');
      if(kind==='ambiguous'&&info.open)return refusal('ambiguous');
      return refusal('missing',undefined,info.hints,kind==='absent'&&info.open);
    };
    if(!hits.length){
      if(input.wait||!alive())return refusal('missing');
      if(local)return refuseLocal('absent');
      const matches=dst.rows.filter(r=>r.key!==source.key&&r.target!==source.target&&label(r.name)&&near(bot.toLowerCase(),r.name.toLowerCase()));
      if(matches.length!==1||named(dst.rows,matches[0].name).length!==1)return refusal('missing');
      const choice=matches[0];
      if(!await maySuggest(env,src,source,dst,choice)||!alive())return refusal('missing');
      return refusal('missing',undefined,choice.name);
    }
    if(hits.length!==1)return local?refuseLocal('ambiguous'):refusal('ambiguous');
    const target=hits[0];
    if(target.target===source.target||target.key===source.key)return refusal('self');
    const receiver=need(await peerPolicy(env,pc));need(receiver.tag===dst.tag);
    if(!peerAllows(receiver,target.key,'receive'))return local?refuseLocal('denied'):refusal('missing');
    const endpoint=({pc,g,tag,name},bot)=>({pc,g,tag,name,bot});
    const note={action,from:endpoint(src,source),to:endpoint(dst,target),text};
    await authority(note);need(alive());
    const payload=(row,ticket=null)=>({note,anchor:row.anchor,budget:PEER_MS,ticket});
    // Pin the exact authenticated source, seat, canonical destination, link
    // generations, policy revisions, action and body before allowing a wait.
    const pin=await fingerprint(['peer-wait-v1',note]);
    if(input.wait&&input.wait!==pin)return refusal('changed');
    mark?.('offer-start');
    const offer=await call('offer',payload(dst));
    if(exact(offer,['busy'])&&offer.busy===true&&alive())return refusal('not-ready',pin);
    if(exact(offer,['outcome'])&&offer.outcome==='refused')return refusal('not-ready');
    need(exact(offer,['ticket'])&&opaque(offer.ticket)&&alive());
    // The source confirms exactly what it submitted (also on already-open
    // clients). Only this signed hold echoes the caller's spelling. The target,
    // key, generation and policy remain pinned. Offer/spend/deliver all use
    // the unchanged canonical note; never look up the name a second time.
    const hold=payload(src);
    hold.note={...note,to:{...note.to,bot:{...target,name:bot}}};
    mark?.('hold-start');
    const held=await ask(a.pc,'hold',hold,until,a.g,mark);
    need(exact(held,['active'])&&held.active===true&&alive());
    const binding=await fingerprint(['peer-action-v1',note,offer.ticket]);
    mark?.('spend-start');
    const admission=await spend(note,until,binding);
    mark?.(`spend-${admission}`);
    if(admission!=='admitted')return admission==='unknown'?'unknown':refusal(admission);
    // No second send after this boundary, even if a receipt or write is lost.
    try{
      mark?.('deliver-start');
      need(alive());const result=await call('deliver',payload(dst,offer.ticket));
      need(exact(result,['outcome'])&&outcomes.includes(result.outcome));
      mark?.(`recipient-${result.outcome}`);
      await env.DB.prepare('UPDATE peer_spent SET outcome=? WHERE action=? AND binding=?').bind(result.outcome,action,binding).run();
      mark?.('result-recorded');
      return result.outcome;
    }catch{mark?.('deliver-incomplete');return 'unknown';}
  }
  async function process(s,a,x){
    const arrival=now(),{sig,...body}=x;need(await authentic(a,body,sig));
    if(body.t==='peer-claim'){
      need(exact(body,['t','g','host'])&&typeof body.host==='string'&&/^[\w-]{44}$/.test(body.host));
      await check(a.pc,a);const grant=await signed(a.pc,{t:'peer-bound',g:a.g,host:body.host});
      if(link(a.pc,a.g).s===s)send(s,grant);return;
    }
    if(body.t==='peer-answer'){
      const p=pending.get(body.nonce);
      if(!p||p.s!==s||p.q.g!==a.g||now()>=p.q.until||!exact(body,['t','g','nonce','output','request'])||body.request!==await fingerprint(p.q))return;
      need(link(a.pc,a.g).s===s);p.finish(body.output);return;
    }
    if(!exact(body,['t','g','input','source'])||!draft(body.input)||!profile(body.source))return;
    const {action}=body.input;
    const trace=a.pc==='pc1'&&body.input.pc===a.pc?phases(arrival,!!body.input.round):null;
    const mark=trace?.mark;
    mark?.('authenticated');
    if(running.size>=8||running.has(action)){mark?.('running-limit');trace?.log();return;}
    running.add(action);
    const local=trace?{s,g:a.g}:null;
    if(local)localRoutes.add(local);
    try{
      let reason='unavailable',wait,suggestion,nameMiss=false;
      const outcome=await forward(s,a,body,(code,pin,hint,absent)=>{reason=code;wait=pin;suggestion=hint;nameMiss=absent===true;return 'refused';},mark)
        .catch(()=>{mark?.('route-incomplete');return 'refused';});
      mark?.(`outcome-${outcome}`);
      // Keep the first hint in the legacy scalar for already-open senders.
      const hints=Array.isArray(suggestion)?suggestion:[],first=hints[0]??(typeof suggestion==='string'?suggestion:undefined);
      const result=await signed(a.pc,{t:'peer-result',g:a.g,action,outcome,...(outcome==='refused'?{reason}:{}),
        ...(nameMiss?{nameMiss:true}:{}),...(first?{suggestion:first}:{}),...(hints.length>1?{suggestions:hints}:{}),...(wait?{wait}:{}),...(body.input.round?{round:body.input.round}:{})});
      if(link(a.pc,a.g).s===s){mark?.('result-send');send(s,result);mark?.('result-send-returned');}
      else mark?.('result-link-changed');
    }finally{running.delete(action);if(local)endLocal(local);trace?.log();}
  }
  return {internal,afterLocal,lost(s){for(const p of pending.values())if(p.s===s)p.finish(undefined,'link-lost');},receive(s,a,x){
    if(x.g===a.g&&a.peer&&peerOn(env,owner))wait(process(s,a,x).catch(()=>{}));
  }};
}
