import {hostBinding} from './peer-binding.mjs';
import {createHash} from 'node:crypto';
import {counterMs,chatTarget} from './window-chat-local.mjs';
import {pinFeature} from './feature-switch.mjs';
import {exact} from './protocol.mjs';
import {hear,exchange,verified,fresh} from './peer-ipc.mjs';
import {draft,profile,proof,outcomes,signature,PEER_MS} from './peer-wire.mjs';
import {handoffNote} from './peer-file.mjs';
// This keeps only a previously held PC1 text route's positive receipt alive.
// It is never a deadline for an offer, hold, delivery or continuation.
const CONFIRM_MS=1800;
const same=(a,b)=>a&&a.key===b.key&&a.name===b.name&&a.target===b.target;
export function peerHost({pc,g,issuer,owner,permitKey,signCng,send,current,inventory}){
  const flag=pinFeature('peers');if(!flag||!current())return;
  const auth={pc,issuer,owner,permitKey},inflight=new Map(),leases=new Map(),seen=new Map();
  const broker=hostBinding();let grant;
  let closed=false,work=0;
  const live=()=>!closed&&flag()&&current();
  // The offline PC1 reader takes fresh payload passes at pickup, lease
  // offer (scan), and the first delivery guard. Older readers ignore hints.
  const peers=(reader,full)=>pc==='pc1'?reader.peers(full):reader.peers();
  const seat=(reader,bot,full=false)=>pc==='pc1'?reader.peerSeat(bot,full):reader.peerSeat(bot);
  async function emit(x,ok){
    if(!live()||!ok())return;
    const sig=await signCng(await proof(issuer,owner,pc,x));
    if(signature(sig)&&live()&&ok())send({...x,sig});
  }
  function trim(map){for(const [k,item] of map)if((item.receiptEnd??item.end)<=counterMs())map.delete(k);}
  async function pull(target){
    trim(inflight);if(!live()||inflight.size>=8)return;
    const reader=await inventory(),source=(await peers(reader,true)).find(r=>r.target===target);
    if(!profile(source)||!live())return;
    const row=seat(reader,source),valid=()=>live()&&!!seat(reader,source);
    if(!row)return;
    if(!grant)return;
    const input=await exchange(row,grant,valid,broker);
    if(!draft(input)||inflight.has(input.action)||!valid())return;
    const entry={row,source,input,valid,end:counterMs()+PEER_MS};inflight.set(input.action,entry);
    await emit({t:'peer-send',g,input,source},()=>valid()&&entry.end>counterMs());
  }
  async function handle(raw){
    if(!live()||raw.g!==g)return;
    const q=await verified(raw,auth);if(!q||!live())return;
    trim(inflight);trim(leases);trim(seen);
    if(q.t==='peer-bound'){if(q.host===broker.host)grant=raw;return;}
    if(q.t==='peer-result'){
      const e=inflight.get(q.action);if(!e||e.input.round!==q.round||!outcomes.includes(q.outcome))return;
      const until=q.outcome==='delivered'?e.receiptEnd??e.end:e.end;
      const active=()=>e.valid()&&counterMs()<until;
      if(!active())return;
      inflight.delete(q.action);await exchange(e.row,raw,active,broker);return;
    }
    if(seen.has(q.nonce)||seen.size>=512)return;
    const end=counterMs()+PEER_MS;seen.set(q.nonce,{end});
    const request=createHash('sha256').update(JSON.stringify(q)).digest('base64url');
    const ok=()=>live()&&counterMs()<end&&fresh(q);
    const answer=output=>emit({t:'peer-answer',g,nonce:q.nonce,request,output},ok);
    const reader=await inventory();if(!reader||!ok())return;
    if(q.kind==='scan'){
      const rows=await peers(reader,true),anchor=counterMs();
      if(!rows||!ok()||leases.size>=32)return answer(null);
      leases.set(anchor,{rows,end});return answer({rows,anchor});
    }
    const {note,anchor}=q.input,lease=leases.get(anchor),source=q.kind==='hold';
    const bot=(source?note.from:note.to).bot;
    const active=(full=false)=>ok()&&lease?.end>counterMs()&&lease.rows.some(r=>same(r,bot))&&!!seat(reader,bot,full);
    if(!active(!source))return answer(null);
    const e=source?inflight.get(note.action):undefined;
    if(source&&(!e||!same(e.source,bot)||e.input.pc!==note.to.pc||e.input.bot!==note.to.bot.name||e.input.text!==note.text))return answer(null);
    const allowed=()=>active()&&(!source||inflight.get(note.action)===e&&counterMs()<e.end);
    const rows=await peers(reader,false);
    if(!allowed()||rows?.filter(r=>r.name.toLowerCase()===bot.name.toLowerCase()).length!==1||!rows.some(r=>same(r,bot)))return answer(null);
    const row=seat(reader,bot);if(!row||chatTarget(row)!==bot.target)return answer(null);
    const output=await exchange(row,raw,allowed,broker);
    if(!allowed())return answer(null);
    if(e&&pc==='pc1'&&e.input.pc===pc&&e.input.text!==handoffNote&&exact(output,['active'])&&output.active===true)
      e.receiptEnd=e.end+CONFIRM_MS;
    return answer(output);
  }
  const stop=hear(target=>run(()=>pull(target)));
  function run(fn){if(work>=16||closed)return;work++;void fn().catch(()=>{}).finally(()=>work--);}
  send({t:'peer-ready',g});run(()=>emit({t:'peer-claim',g,host:broker.host},live));
  return {receive:x=>run(()=>handle(x)),close(){closed=true;stop();broker.close();leases.clear();inflight.clear();seen.clear();}};
}
