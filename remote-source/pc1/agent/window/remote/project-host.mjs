// PC1 only. Kept separate from the managed launch ledger and managed watches.
import {createHmac,verify,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {capability,id,unb64} from './protocol.mjs';
import {opaque,START_LAUNCH_MS} from './web/newbot-wire.mjs';
import {chatTarget,counterMs,deadline} from './window-chat-local.mjs';
import {selection,unchanged,savedHead} from './saved-session.mjs';
import {askProject,projectPath,projectPermitted,projectReady} from './project-window.mjs';
import {projectPermit,projectRequest,projectRevive,projectRefusal,OFFER_MS} from './project-wire.mjs';
import {SETTLE_MS} from './lifecycle-wire.mjs';
import {pinFeature} from './feature-switch.mjs';
import {publisherOrigin} from './gate.mjs';
const fail=()=>{throw Error('Project unavailable');};
const need=ok=>{if(ok!==true)fail();};
const refused=refusal=>({refusal});
const matches=(b,row)=>b.id===row.id||b.sessionFile?.toLowerCase()===row.sessionFile.toLowerCase();
// Missing PID means unknown (including a busy reader), never gone. Retry
// only the read, within this operation's existing authority and deadline.
async function sample(probe,pids,valid){
  while(valid()){
    const result=await probe(pids);need(valid()&&result instanceof Map);
    if(pids.every(pid=>result.get(pid)!==undefined))return result;
    await wait(120);
  }
  fail();
}
// Only an exact, unchanged registration whose process was independently
// observed absent *in this attempt* can be ignored. Never use age as proof.
async function cohort(rows,row,probe,valid){
  const competing=rows().filter(b=>b.window!==row.window&&b.state!=='closed'&&matches(b,row));
  const ignored=new Set();
  if(competing.length){
    const pids=[...new Set(competing.map(b=>b.pid))];
    need(pids.length<=1000&&!pids.includes(row.pid)&&valid());
    const result=await sample(probe,pids,valid);
    for(const b of competing)if(result.get(b.pid)===null)ignored.add(JSON.stringify(b));
  }
  return ()=>rows().filter(b=>matches(b,row)&&!ignored.has(JSON.stringify(b)));
}
const positive=x=>Number.isSafeInteger(x)&&x>0;
// Retired receipts carry an authenticated OS birth, unlike competing rows.
// A non-Node birth can disprove that identity, never establish a live window.
function oldGone(v,born){
  const now=positive(v)?v:v?.otherBirth;
  return v===null||(positive(now)&&positive(born)&&now!==born);
}
// Provisioned explicitly. Opening an existing installation never repairs or
// creates a missing database. One durable exclusion per session and file.
export const projectSchema=`CREATE TABLE project_seats(
 revision TEXT PRIMARY KEY, session TEXT NOT NULL, file TEXT NOT NULL, phase TEXT NOT NULL,
 body TEXT NOT NULL, nonce TEXT UNIQUE NOT NULL, claim TEXT UNIQUE, tag TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX project_session ON project_seats(session) WHERE phase NOT IN ('active','refused');
CREATE UNIQUE INDEX project_file ON project_seats(file) WHERE phase NOT IN ('active','refused');`;
function journal(db,key,{pc,owner,issuer},current){
  const mac=(...a)=>createHmac('sha256',key).update(JSON.stringify(['pinen-project-pc-v1',pc,owner,issuer,...a])).digest('base64url');
  const tag=r=>mac('record',r.revision,r.session,r.file,r.phase,r.body,r.nonce,r.claim);
  function read(revision){
    const r=db.prepare('SELECT * FROM project_seats WHERE revision=?').get(revision);
    need(!!r&&r.tag===tag(r));return r;
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{need(current());const value=fn();need(current());db.exec('COMMIT');return value;}
    catch{db.exec('ROLLBACK');fail();}
  }
  // A late observer must not settle a different claim, even after reconnect.
  const move=(revision,from,phase,{prior,claim,patch,rotate=false}={})=>transaction(()=>{
    const r=read(revision);need(r.phase===from&&(!prior||prior===r.tag));
    const next={...r,phase,revision:rotate?randomUUID():revision,claim:claim??r.claim,
      body:patch?JSON.stringify({...JSON.parse(r.body),...patch}):r.body};
    need(db.prepare('UPDATE project_seats SET revision=?,phase=?,claim=?,body=?,tag=? WHERE revision=? AND tag=?').run(next.revision,phase,next.claim,next.body,tag(next),revision,r.tag).changes===1);
    return read(next.revision).tag;
  });
  return {
    pendingTarget:revision=>mac('pending',revision),
    exclusion(cwd,sessionFile,allowed){
      need(current());const file=mac('file',sessionFile.toLowerCase());
      const list=db.prepare("SELECT * FROM project_seats WHERE file=? AND phase IN ('retired','reviving') LIMIT 2").all(file);
      if(!list.length)return false;
      const [r]=list;need(list.length===1&&r.tag===tag(r)&&opaque(r.revision)&&opaque(r.nonce));
      const {row,head,target}=JSON.parse(r.body);
      need(r.session===mac('session',row.id)&&target===chatTarget(row)&&row.sessionFile===sessionFile&&row.cwd===cwd&&
        row.chat===true&&!!row.model&&allowed(row)===true&&projectPath(row)&&unchanged(row,head)&&current());
      return true;
    },
    reserved(row){
      need(current());
      const matches=db.prepare("SELECT * FROM project_seats WHERE phase NOT IN ('active','refused') AND (session=? OR file=?) LIMIT 2").all(mac('session',row.id),mac('file',row.sessionFile.toLowerCase()));
      need(matches.every(r=>r.tag===tag(r)));return matches.length!==0;
    },
    catalog(){
      need(current());
      const entries=db.prepare("SELECT * FROM project_seats WHERE phase IN ('retired','closing','reviving') LIMIT 1001").all();
      need(entries.length<=1000);
      return entries.map(r=>{
        need(r.tag===tag(r));const body=JSON.parse(r.body);
        need(body.target===chatTarget(body.row));return {...body,phase:r.phase,revision:r.revision,saved:r.tag};
      });
    },
    reserve(held,nonce,born,end){transaction(()=>{
      const {row,revision,target,head}=held;
      const session=mac('session',row.id),file=mac('file',row.sessionFile.toLowerCase());
      const body=JSON.stringify({row,target,head,born,end});need(body.length<=16384);
      const phase='closing',claim=null,r={revision,session,file,phase,body,nonce,claim};
      need(db.prepare('INSERT INTO project_seats VALUES(?,?,?,?,?,?,?,?)').run(revision,session,file,phase,body,nonce,claim,tag(r)).changes===1);
      need(read(revision).phase==='closing');
    });},
    refused:revision=>move(revision,'closing','refused'),
    retired(revision){move(revision,'closing','retired');return read(revision).tag;},
    lookup({revision,saved,target}){
      const r=read(revision);need(r.phase==='retired'&&r.tag===saved&&current());
      const record=JSON.parse(r.body);need(record.target===target&&chatTarget(record.row)===target);return record;
    },
    claim:(revision,claim,end,prior,tick)=>move(revision,'retired','reviving',{claim,prior,patch:{end,child:null,tick}}),
    child:(revision,child,prior)=>move(revision,'reviving','reviving',{prior,patch:{child}}),
    active:(revision,prior)=>move(revision,'reviving','active',{prior}),
    settle:(r,phase)=>move(r.revision,r.phase,phase,{prior:r.saved,rotate:r.phase==='reviving'&&phase==='retired'})
  };
}
export function startupExclusion(db,key,identity,current,cwd,file,allowed){
  need(identity.pc==='pc1'&&id(identity.owner)&&publisherOrigin(identity.issuer)&&Buffer.isBuffer(key)&&key.length===32);
  return journal(db,key,identity,current).exclusion(cwd,file,allowed);
}
// Order by the PC monotonic tick. Old signed records may include `after`:
// the host's wall origin cannot order another process across a clock step.
const successor=(b,r)=>positive(r.tick)&&b.tick>=r.tick&&
  b.id===r.row.id&&b.cwd===r.row.cwd&&b.sessionFile===r.row.sessionFile&&b.model===r.row.model&&
  b.window!==r.row.window&&b.generation!==r.row.generation&&b.pid!==r.row.pid;
export function projectHost({pc,owner,issuer,g,permitKey,namespaceKey,db,link,fresh,select,rows,probe,launch,allowed,recoveryNow=counterMs}){
  const on=pinFeature('project'),life=pinFeature('lifecycle'),chat=pinFeature('chat'),discover=pinFeature('discovery');
  need(pc==='pc1'&&id(owner)&&publisherOrigin(issuer)&&opaque(g)&&Buffer.isBuffer(namespaceKey)&&namespaceKey.length===32&&
    typeof allowed==='function'&&typeof launch==='function'&&!!permitKey&&!!on&&!!life&&!!chat&&!!discover&&db.prepare('PRAGMA synchronous').get().synchronous===2);
  const key=Buffer.from(namespaceKey),spent=new Map();let stopped=false,offer,running=false;
  const current=()=>!stopped&&on()&&life()&&chat()&&discover()&&link()===true;
  const store=journal(db,key,{pc,owner,issuer},current);
  const valid=q=>current()&&q.g===g&&q.sub===owner&&q.anchor+q.elapsedMs<=counterMs()&&counterMs()<deadline(q)&&fresh(q)===true;
  function consume(q){
    const revive=projectRevive(q);
    need((revive||projectRequest(q))&&valid(q));
    need(revive?verify('RSA-SHA256',Buffer.from(projectPermit(issuer,pc,q)),permitKey,unb64(q.sig)):
      projectPermitted(q,{owner,issuer,permitKey},()=>valid(q)));
    for(const [nonce,end] of spent)if(end<=counterMs())spent.delete(nonce);
    need(!spent.has(q.nonce)&&spent.size<512&&valid(q));spent.set(q.nonce,deadline(q));
  }
  const approved=b=>allowed(b)===true&&projectPath(b);
  const birthMatches=(born,b)=>positive(born)&&born<=b.started&&b.started-born<=30000;
  // Reconcile only from the complete local registry and independently sampled
  // process starts. No close, launch or input path is reachable from here.
  const started=recoveryNow();let recovering;
  async function reconcile(){
    if(running||!current())return;
    const catalog=store.catalog();if(!catalog.length)return;
    const initial=rows();
    // Closed history alone is common. Probe retired seats only when a
    // potential manual reopen exists, never just because the file changed.
    const pending=catalog.filter(r=>r.phase!=='retired'||initial.some(b=>b.state!=='closed'&&matches(b,r.row)));
    if(!pending.length)return;
    const related=list=>list.filter(b=>pending.some(r=>matches(b,r.row)));
    const before=related(initial),ids=new Set(before.filter(b=>b.state!=='closed').map(b=>b.pid));
    for(const r of pending)if(r.phase!=='retired'){ids.add(r.row.pid);if(r.child)ids.add(r.child);}
    if(ids.size>1000)return;
    const processes=await probe([...ids]);if(!current()||running||!(processes instanceof Map))return;
    const after=related(rows());
    for(const r of pending)try{
      const {row,head,child}=r;if(!approved(row))continue;
      const cohort=list=>list.filter(b=>matches(b,row));const all=cohort(after);
      if(JSON.stringify(all)!==JSON.stringify(cohort(before)))continue;
      const live=all.filter(b=>b.state!=='closed'&&processes.get(b.pid)!==null);
      const now=recoveryNow(),limit=r.phase==='closing'?SETTLE_MS:START_LAUNCH_MS;
      // After a reset of the monotonic counter wait a full interval locally.
      const elapsed=positive(r.end)&&(now>=r.end||r.end>now+limit&&now>=started+limit);
      const fresh=b=>birthMatches(processes.get(b.pid),b)&&b.chat===true&&approved(b)&&
        ['idle','working','waiting'].includes(b.state)&&counterMs()>=b.tick&&counterMs()-b.tick<=18000;
      if(r.phase==='retired'){
        // This is an observation, not a launch. A user may have continued
        // the session or changed model since reopening it locally.
        const [b]=live;
        if(live.length===1&&fresh(b)&&b.window!==row.window&&b.generation!==row.generation&&
           b.id===row.id&&b.cwd===row.cwd&&b.sessionFile===row.sessionFile&&savedHead(b))store.settle(r,'active');
      }else if(r.phase==='closing'){
        const b=all.find(x=>x.window===row.window);
        if(!b||selection(b)!==selection(row)||b.tick<row.tick||b.model!==row.model||!b.chat)continue;
        if(b.state==='closed'&&!live.length&&processes.get(row.pid)===null&&unchanged(row,head))store.settle(r,'retired');
        else if(elapsed&&live.length===1&&live[0]===b&&fresh(b)&&processes.get(b.pid)===r.born&&b.tick>row.tick)store.settle(r,'refused');
      }else if(r.phase==='reviving'){
        const gone=child===null||positive(child)&&processes.get(child)===null;
        if(live.length===1){
          const b=live[0];
          if(child&&fresh(b)&&successor(b,r))store.settle(r,'active');
        }else if(!live.length&&elapsed&&gone&&oldGone(processes.get(row.pid),r.born)&&unchanged(row,head))store.settle(r,'retired');
      }
    }catch{} // An inconclusive receipt remains visible, without action authority.
  }
  function recover(){return recovering??=reconcile().catch(()=>{}).finally(()=>{recovering=undefined;});}
  function pick(q,prior,group){
    const b=select(q.input.target);
    need(!!b&&b.chat===true&&b.state==='idle'&&!!b.tick&&!b.watch&&!!b.model&&chatTarget(b)===q.input.target&&
      (!prior||selection(prior)===selection(b)&&b.model===prior.model&&b.label===prior.label)&&approved(b)&&projectReady(b)&&valid(q));
    if(group){
      const active=group().filter(r=>r.state!=='closed');
      need(active.length===1&&selection(active[0])===selection(b)&&active[0].state==='idle'&&active[0].model===b.model&&valid(q));
    }
    return b;
  }
  async function check(q){
    offer=undefined;const row=pick(q),target=q.input.target;
    if(store.reserved(row))return refused('unavailable');
    const group=await cohort(rows,row,probe,()=>valid(q));pick(q,row,group);
    const result=await askProject(row,q,()=>valid(q));if(projectRefusal(result))return result;
    need(!!result&&result.selection===selection(row)&&unchanged(row,result.head));pick(q,row,group);
    const {revision,head,draft}=result;offer={row,target,revision,head,discard:draft===true,end:counterMs()+OFFER_MS};return {target,revision,...(draft===true?{draft:true}:{})};
  }
  async function close(q){
    const held=offer;offer=undefined;
    if(!held||held.discard!==(q.input.discard===true)||q.input.target!==held.target||q.input.revision!==held.revision||counterMs()>=held.end)return refused('expired');
    const {row,head,revision,target}=held;pick(q,row);
    const authorized=()=>valid(q)&&counterMs()<held.end;
    const group=await cohort(rows,row,probe,authorized);pick(q,row,group);
    const born=(await sample(probe,[row.pid],authorized)).get(row.pid);
    need(birthMatches(born,row)&&unchanged(row,head));pick(q,row,group);
    // Reserve only after TLS and the last cohort read. Before this point
    // no close could have been sent; beyond it a lost ACK stays claimed.
    let reserved=false;
    const ack=await askProject(row,q,authorized,()=>{
      try{
        pick(q,row,group);need(authorized());store.reserve(held,q.nonce,born,recoveryNow()+SETTLE_MS);reserved=true;
        return authorized();
      }catch{return false;}
    });
    if(!reserved)return refused('changed');
    if(projectRefusal(ack)){store.refused(revision);return ack;}
    if(!ack?.requested)return refused('not-closed');
    const end=counterMs()+SETTLE_MS;
    const closed=()=>{
      const all=group(),b=all.find(r=>r.window===row.window);
      return b?.state==='closed'&&b.tick>=row.tick&&selection(b)===selection(row)&&b.chat===true&&
        b.model===row.model&&!all.some(r=>r.state!=='closed');
    };
    while(current()&&counterMs()<end){
      if(closed()){
        const now=(await probe([row.pid])).get(row.pid);
        if(now===null&&current()&&counterMs()<end&&closed()&&approved(row)&&unchanged(row,head)&&current()&&counterMs()<end){
          const saved=store.retired(revision);return {target,revision,saved,closed:true};
        }
        // Only a definite different birth contradicts this identity. A
        // missing result or incomplete second check needs a fresh sample.
        if(positive(now)&&now!==born)break;
      }
      await wait(120);
    }
    return refused('not-closed');
  }
  async function revive(q){
    const {revision,target}=q.input,{row,head,born}=store.lookup(q.input);
    need(approved(row));const group=await cohort(rows,row,probe,()=>valid(q));
    const free=()=>!group().some(b=>b.state!=='closed');
    if(!free())return refused('already-open');
    need(oldGone((await sample(probe,[row.pid],()=>valid(q))).get(row.pid),born));
    const ready=()=>approved(row)&&unchanged(row,head)&&free()&&valid(q);
    const prior=group();
    const tick=counterMs();
    need(ready());let claim=store.claim(revision,q.nonce,recoveryNow()+START_LAUNCH_MS,q.input.saved,tick);need(ready());
    // The one-shot shell gate records the waiting PowerShell PID before
    // entering the stock launcher. Only a fresh live registration proves success.
    const descriptor=Object.freeze({id:row.id,cwd:row.cwd,sessionFile:row.sessionFile,model:row.model,head});
    const end=counterMs()+START_LAUNCH_MS;
    const settling=()=>current()&&counterMs()<end&&approved(row)&&unchanged(row,head);
    let child;
    const {pid,window,generation}=await launch(descriptor,ready,()=>settling()&&free(),pid=>{
      need(!child&&positive(pid)&&pid<=0x7fffffff&&pid!==row.pid&&settling()&&free());
      claim=store.child(revision,pid,claim);child=pid;
    },()=>{
      need(current()&&counterMs()<end);
      const live=group().filter(b=>b.state!=='closed');
      if(!live.length)return;
      need(live.length===1&&!!child);const [b]=live;
      if(b.chat===true&&b.state==='idle')return b;
    });
    need(!!child);
    need(positive(pid)&&pid!==row.pid&&opaque(window)&&opaque(generation)&&settling());
    const birth=(await sample(probe,[pid],settling)).get(pid),all=group();
    const next=all.filter(b=>b.state!=='closed'&&matches(b,row));need(next.length===1);
    const b=next[0];need(!prior.some(x=>x.window===b.window||x.generation===b.generation)&&
      successor(b,{row,tick})&&birthMatches(birth,b)&&b.pid===pid&&b.window===window&&b.generation===generation&&b.window!==row.window&&b.generation!==row.generation&&
      b.id===row.id&&b.cwd===row.cwd&&b.sessionFile===row.sessionFile&&b.model===row.model&&b.chat===true&&b.state==='idle'&&
      counterMs()>=b.tick&&counterMs()-b.tick<=18000&&approved(b)&&settling());
    store.active(revision,claim);return {revision,target,successor:chatTarget(b)};
  }
  return Object.freeze({
    recover,
    inventory(snapshot,reader){
      if(!current())return snapshot;
      const archived=store.catalog().filter(({row})=>approved(row));
      const hidden=new Set(archived.filter(r=>r.phase==='retired').map(({target})=>target));
      const visible=snapshot.filter(r=>!hidden.has(r.target)).map(r=>{
        if(r.type!=='window'||!r.chat||r.legacy||r.original)return r;
        const b=reader.select(r.target,false);
        return b&&projectReady(b)&&approved(b)&&!store.reserved(b)?{...r,project:true}:r;
      });
      for(const {row,target,revision,saved,phase} of archived){
        const b=reader.projectLabel(row);
        need(b.target===target&&b.type==='window');
        visible.push(phase==='retired'?{...b,revision,saved}:{...b,target:store.pendingTarget(revision),revision,checkPc:true});
      }
      need(current()&&visible.length<=1000);return visible;
    },
    async run(input){
      if(running||stopped)return refused('unavailable');running=true;
      try{const q=structuredClone(input);consume(q);return await (q.t==='project-check'?check(q):q.t==='project-close'?close(q):revive(q));}
      catch{return refused('unavailable');}finally{running=false;}
    },
    stop(){stopped=true;offer=undefined;key.fill(0);}
  });
}
