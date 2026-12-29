import {encode,exact,jwtKeyFormat,startOwner,unb64} from './protocol.mjs';
export const discoveryEnabled=(env,pc)=>env.NEWBOT_CONTROLS_PC==='pc1'&&deviceOn(env,pc)&&env.PINEN_BOTS_DISCOVERY==='1'&&
  env.PINEN_BOTS_HOME==='1'&&startOwner(env,env.NEWBOT_OWNER_SUB);
import {projectOwner} from './project-relay.mjs';
import {redact} from './redact.mjs';
import {deviceOn,enabledPc,lifeOwner,reservedBotIds} from './bot-routing.mjs';
import {MAX_ASSIGNMENTS} from './assignments.mjs';
import {inventoryText,REGISTRY_MS,rowsOK} from './registry-wire.mjs';

// One outstanding read on a proved link. Nothing is persisted. No use of
// topic/class/label to select a bot, establish authority or make an assignment.
// Give a nearly finished peer exchange a moment to release, without a
// multi-second wait on the inventory read that can re-enable window chat.
const PEER_READ_CAP_MS=250;
export function registryRelay({env,publisher,read,current,send,observe,observeProjects,afterLocal}){
  let pending;
  function ask(pc,data){
    const peer=publisher(),a=peer&&read(peer);
    if(!discoveryEnabled(env,pc)||!exact(data,['sub','exp'])||!startOwner(env,data.sub)||
       !Number.isSafeInteger(data.exp)||data.exp*1000<=Date.now())return {code:403};
    if(!a?.inventory||a.pc!==pc)return {code:503};
    if(pending)return {code:429};
    const issued=Date.now(),until=Math.min(issued+REGISTRY_MS,data.exp*1000);
    if(until<=issued)return {code:403};
    const q={t:'inventory-read',g:a.g,sub:data.sub,nonce:crypto.randomUUID(),until,remainingMs:until-issued};
    const result=new Promise(resolve=>{
      let unlisten,capTimer,deferred=false,checking=false,capHit=false;
      const limit=issued+PEER_READ_CAP_MS;
      const p={peer,a,q,finish,sent:false};
      function finish(code=503,data,pushBits){
        if(pending!==p)return;
        clearTimeout(timer);clearTimeout(capTimer);unlisten?.();
        pending=undefined;resolve({code,data,...(pushBits?{pushBits}:{})});
      }
      const timer=setTimeout(()=>finish(),Math.max(0,q.until-Date.now()));
      pending=p;
      function still(){
        if(pending!==p||p.sent||Date.now()>=until||publisher()!==peer||!discoveryEnabled(env,pc)||!startOwner(env,q.sub))return false;
        const latest=read(peer);
        return latest?.inventory&&latest.pc===pc&&latest.g===a.g&&latest.spki===a.spki&&latest.pcEpoch===a.pcEpoch;
      }
      function dispatch(){
        if(pending!==p||p.sent)return;
        const remaining=until-Date.now();
        if(remaining<=0)return finish();
        q.remainingMs=remaining;
        p.sent=true;clearTimeout(capTimer);unlisten?.();
        try{send(peer,q);}catch{return finish();}
        if(deferred)try{console.info('pinen-inventory-peer-v1',{waitMs:Math.max(0,Math.min(REGISTRY_MS,Date.now()-issued)),release:capHit?'cap':'route'});}catch{}
      }
      async function release(){
        if(pending!==p||p.sent||checking)return;
        checking=true;
        try{
          unlisten?.();unlisten=undefined;
          if(!still()||!await current(a)||!still())return finish();
          capHit||=Date.now()>=limit;
          // Another authenticated route may have begun during revalidation.
          // It can share only the original cap, not extend it.
          if(!capHit&&(unlisten=afterLocal(peer,a.g,release)))return;
          dispatch();
        }catch{finish();}finally{checking=false;}
      }
      unlisten=pc==='pc1'?afterLocal?.(peer,a.g,release):undefined;
      if(!unlisten)return dispatch();
      deferred=true;
      capTimer=setTimeout(()=>{capHit=true;void release();},Math.max(0,limit-Date.now()));
    });
    return {result};
  }
  async function receive(peer,x){
    const p=pending;
    if(!p?.sent||peer!==p.peer||p.q.nonce!==x.nonce||x.g!==p.a.g||p.spent)return;
    p.spent=true;
    const {q,a,finish}=p,pc=a.pc,received=Date.now();
    const live=()=>pending===p&&Date.now()<q.until&&publisher()===peer&&read(peer).g===a.g&&
      discoveryEnabled(env,pc)&&startOwner(env,q.sub);
    try{
      if(!live()||!exact(x,['t','g','nonce','rows','sig','anchor'])||!Number.isSafeInteger(x.anchor)||x.anchor<=0||x.t!=='inventory-answer'||typeof x.sig!=='string'||
         !/^[-\w]{342}$/.test(x.sig)||!rowsOK(x.rows))return finish();
      const key=await crypto.subtle.importKey('spki',unb64(a.spki),jwtKeyFormat(),false,['verify']);
      const text=await inventoryText(env.PUBLISH_ORIGIN,pc,q,x.rows,x.anchor);
      if(!await crypto.subtle.verify(key.algorithm.name,key,unb64(x.sig),encode(text))||!live()||
        x.rows.some(r=>redact(r.name)!==r.name||(r.folder!==null&&redact(r.folder)!==r.folder)))return finish();
      // A window is a status observation, not a catalog entry or grant.
      const hidden=await env.DB.prepare(`SELECT target FROM bot_lifecycle WHERE pc=? AND target IN
        (SELECT value FROM json_each(?))`).bind(pc,JSON.stringify(x.rows.map(r=>r.target))).all();
      if(!hidden.success||!Array.isArray(hidden.results))return finish();
      const excluded=new Set(hidden.results.map(r=>r.target));
      const visible=x.rows.filter(r=>!excluded.has(r.target));
      const ids=visible.filter(r=>r.original).map(r=>r.original),allowed=new Set();
      if(pc==='pc1'&&ids.length&&a.chat&&env.PINEN_WINDOW_CHAT==='1'&&lifeOwner(env,q.sub)){
        const links=await env.DB.prepare(`SELECT b.bot FROM pc_bots b JOIN viewer_assignments v ON v.bot=b.bot
          JOIN pcs p ON p.id=b.pc_id LEFT JOIN bot_lifecycle l ON l.bot=b.bot AND l.phase<>'active'
          WHERE b.bot IN (SELECT value FROM json_each(?)) AND b.owner=? AND v.subject=b.owner AND v.policy='redacted'
          AND p.id=? AND p.enabled=1 AND b.launch_confirmed=1 AND l.bot IS NULL
          AND (SELECT count(*) FROM viewer_assignments WHERE bot=b.bot)<=?`).bind(JSON.stringify(ids),q.sub,pc,MAX_ASSIGNMENTS).all();
        const reserved=reservedBotIds(env);
        if(links.success)for(const {bot} of links.results)if(!reserved.has(bot)&&ids.indexOf(bot)===ids.lastIndexOf(bot))allowed.add(bot);
      }
      const policy=await enabledPc(env,pc);
      if(!policy||policy.spki!==a.spki||!live())return finish();
      const projects=policy.retire&&a.lifecycle&&a.chat&&projectOwner(env,q.sub);
      const rows=visible.filter(r=>!r.revision||projects).map(({target,name,folder,type,state,chat,original,project,revision,checkPc})=>({target,name,folder,type,state,
        ...(projects&&project?{project:true}:projects&&revision?{revision,...(checkPc?{checkPc:true}:{})}:{}),
        ...(policy.chat&&chat&&a.chat&&env.PINEN_WINDOW_CHAT==='1'?{chat:true}:{}),...(policy.retire&&allowed.has(original)?{original}:{})}));
      if(!live()||!await current(a)||!live())return finish();
      const advertised=flag=>new Set(visible.filter(r=>r[flag]===true).map(r=>r.target));
      observeProjects?.(a.g,q.until,projects?visible:[],x.anchor,received);
      const push=advertised('push');
      observe?.(a.g,q.until,rows,x.anchor,received,advertised('legacy'),push,advertised('tail'));
      // Transport hint only. Derive it from the same verified inventory and
      // in the exact returned order, after removing non-visible records.
      finish(200,{pc,until:q.until,rows},rows.map(r=>r.chat&&push.has(r.target)?'1':'0').join(''));
    }catch{finish();}
  }
  return {ask,receive,lost(peer){if(pending?.peer===peer)pending.finish();}};
}
