import {exact,id,capability,startOwner,encode,b64} from './protocol.mjs';
import {deviceOn} from './bot-routing.mjs';
import {pcEntry,botName,opaque} from './web/newbot-wire.mjs';

export const peerOn=(env,sub)=>startOwner(env,sub)&&env.PINEN_PEER_MESSAGES==='1'&&env.PINEN_WINDOW_CHAT==='1'&&
  env.PINEN_BOTS_HOME==='1'&&env.PINEN_BOTS_DISCOVERY==='1'&&env.NEWBOT_CONTROLS_PC==='pc1';
const live=`FROM pcs p JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1 AND r.can_chat=1
 LEFT JOIN pc_retirement z ON z.pc=p.id
 LEFT JOIN peer_policy m ON m.pc=p.id AND m.enrollment=p.spki AND m.owner=?
 WHERE p.enabled=1 AND COALESCE(z.retired,0)=0 AND (p.id<>'pc2' OR ?=1)`;
const read=`SELECT p.id,p.name,p.spki,COALESCE(z.revision,'') AS epoch,COALESCE(m.revision,'') AS revision,
 COALESCE(m.everyone,0) AS everyone,COALESCE(m.choices,'[]') AS choices ${live}`;
const args=env=>[env.NEWBOT_OWNER_SUB,Number(env.PINEN_PC2==='1')];
const unique=(v,key)=>new Set(v.map(x=>x[key])).size===v.length;
const masks=(v,zero=false)=>Array.isArray(v)&&v.length<=1000&&v.every(x=>exact(x,['key','mask'])&&capability(x.key)&&
 Number.isInteger(x.mask)&&x.mask>=(zero?0:1)&&x.mask<=3)&&unique(v,'key');
export const fingerprint=async value=>b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(value))));
async function decode(row,owner){
  if(!row||!pcEntry({id:row.id,name:row.name})||![0,1].includes(row.everyone)||!row.spki||
     (row.epoch!==''&&!opaque(row.epoch))||(row.revision!==''&&!opaque(row.revision)))return null;
  let choices;try{choices=JSON.parse(row.choices);}catch{return null;}
  if(!masks(choices))return null;
  const tag=await fingerprint(['peer-policy-v1',owner,row.id,row.name,row.spki,row.epoch,row.revision]);
  return {...row,tag,everyone:!!row.everyone,choices};
}
export async function peerPolicy(env,pc){
  if(!peerOn(env,env.NEWBOT_OWNER_SUB)||!deviceOn(env,pc))return null;
  return decode(await env.DB.prepare(read+' AND p.id=?').bind(...args(env),pc).first(),env.NEWBOT_OWNER_SUB);
}
// A spelling hint reveals a label. Check both directions and lifecycle exclusions
// in one read, bound to the revisions used for the two authenticated scans.
export async function maySuggest(env,src,sender,dst,choice){
  const owner=env.NEWBOT_OWNER_SUB;
  if(!peerOn(env,owner)||!deviceOn(env,src.pc)||!deviceOn(env,dst.pc))return false;
  const rows=await env.DB.prepare(read+` AND p.id IN (?,?) AND NOT EXISTS (
    SELECT 1 FROM bot_lifecycle b WHERE (b.pc=? AND b.target=?) OR (b.pc=? AND b.target=?))`)
    .bind(...args(env),src.pc,dst.pc,src.pc,sender.target,dst.pc,choice.target).all();
  if(!rows.success||rows.results.length!==(src.pc===dst.pc?1:2))return false;
  const policies=await Promise.all(rows.results.map(row=>decode(row,owner)));
  const matches=(scan,key,dir)=>policies.some(p=>p&&p.id===scan.pc&&p.tag===scan.tag&&peerAllows(p,key,dir));
  return matches(src,sender.key,'send')&&matches(dst,choice.key,'receive');
}
// Same-PC1 advisory labels only. Recheck the sender, each candidate and
// lifecycle exclusions against one snapshot of the scanned policy revision.
export async function samePcHints(env,scan,sender,ranked){
  const owner=env.NEWBOT_OWNER_SUB;
  if(scan.pc!=='pc1'||!peerOn(env,owner)||!deviceOn(env,scan.pc))return;
  const targets=JSON.stringify([sender.target,...ranked.map(c=>c.target)]);
  const row=await env.DB.prepare(`WITH policy AS (${read} AND p.id=?)
    SELECT policy.*, (SELECT json_group_array(l.target) FROM bot_lifecycle l
      JOIN json_each(?) wanted ON l.target=wanted.value WHERE l.pc=policy.id) AS blocked
    FROM policy`).bind(...args(env),scan.pc,targets).first();
  const policy=await decode(row,owner);
  if(!policy||policy.tag!==scan.tag||!peerAllows(policy,sender.key,'send'))return;
  const blocked=JSON.parse(row.blocked);
  if(!Array.isArray(blocked)||blocked.includes(sender.target))return;
  const excluded=new Set(blocked);
  const eligible=ranked.filter(c=>!excluded.has(c.target)&&peerAllows(policy,c.key,'receive'));
  // Hidden or retiring rows must not suppress otherwise eligible hints.
  const counts=new Map();
  for(const c of eligible){const key=c.name.toLowerCase();counts.set(key,(counts.get(key)??0)+1);}
  const hints=eligible.filter(c=>counts.get(c.name.toLowerCase())===1).slice(0,3).map(c=>c.name);
  return {open:policy.everyone,hints};
}
export function peerAllows(policy,key,direction){
  const bit=direction==='send'?1:direction==='receive'?2:0;
  return !!(bit&&policy&&capability(key)&&(policy.everyone===true||((policy.choices.find(x=>x.key===key)?.mask??0)&bit)));
}
export function peerRoster(rows){
  return Array.isArray(rows)&&rows.length<=1000&&rows.every(r=>exact(r,['key','target','name'])&&capability(r.key)&&capability(r.target)&&botName(r.name))&&unique(rows,'key')&&unique(rows,'target');
}
// A public tag is an optimistic comparison, never a grant. Roster reads are
// individually scoped so a disconnected host cannot hold the others back.
export async function peerSettings(env,user,d,fresh,roster){
  const ok=()=>peerOn(env,user.sub)&&fresh()&&Date.now()<user.exp*1000;
  if(!ok())return;
  if(exact(d,['after'])&&(d.after===null||id(d.after))){
    const page=await env.DB.prepare(read+' AND p.id>? ORDER BY p.id LIMIT 33').bind(...args(env),d.after??'').all();
    if(!page.success)return;
    const selected=page.results.slice(0,32),after=page.results.length>32?selected.at(-1).id:null;
    if(after!==null&&(!id(after)||after<=(d.after??'')))return;
    const decoded=await Promise.all(selected.map(row=>decode(row,user.sub)));
    const pcs=decoded.filter(Boolean).map(({id,name,everyone,tag,revision,choices})=>({id,name,everyone,tag,...(!revision&&!everyone&&!choices.length?{unconfigured:true}:{})}));
    if(ok())return {pcs,after};
    return;
  }
  const conflict={conflict:true};
  async function current(pc,tag){
    if(!id(pc)||!capability(tag)||!ok())return;
    const row=await peerPolicy(env,pc);if(!row||row.tag!==tag||!ok())return;
    const list=await roster(pc,row);
    if(!ok()||(await peerPolicy(env,pc))?.tag!==tag||!ok())return;
    if(exact(list,['state'])&&['no-messaging','checking'].includes(list.state))return {state:list.state};
    if(peerRoster(list))return {row,list};
  }
  if(exact(d,['pc','tag'])){
    const loaded=await current(d.pc,d.tag);if(!loaded)return conflict;
    if(loaded.state)return {pc:d.pc,tag:d.tag,state:loaded.state};
    const {row,list}=loaded,saved=new Map(row.choices.map(x=>[x.key,x.mask]));
    return {pc:d.pc,tag:d.tag,bots:list.map(({key,name})=>({key,name,mask:saved.get(key)??0}))};
  }
  if(!exact(d,['changes'])||!Array.isArray(d.changes)||!d.changes.length||d.changes.length>16||
    !d.changes.every(x=>exact(x,['pc','tag','everyone','edits'])&&deviceOn(env,x.pc)&&capability(x.tag)&&
       typeof x.everyone==='boolean'&&masks(x.edits,true)&&!(x.everyone&&x.edits.length))||!unique(d.changes,'pc'))return;
  const changes=[];
  for(const {pc,tag,everyone,edits} of d.changes){
    if(!ok())return;
    const loaded=edits.length?await current(pc,tag):{row:await peerPolicy(env,pc)};
    if(loaded?.row?.tag!==tag)return conflict;
    const {row,list}=loaded,choices=new Map(row.choices.map(x=>[x.key,x.mask]));
    for(const {key,mask} of edits){
      if(!list.some(x=>x.key===key))return conflict;
      if(mask)choices.set(key,mask);else choices.delete(key);
    }
    if(choices.size>1000)return conflict;
    changes.push({pc,name:row.name,spki:row.spki,epoch:row.epoch,prior:row.revision,everyone:Number(everyone),
      choices:JSON.stringify(Array.from(choices,([key,mask])=>({key,mask}))),next:crypto.randomUUID()});
  }
  // Materialize the complete set before writing any row. One mismatched
  // enrollment, expiry, retirement or concurrent edit cancels the entire save.
  const sql=`WITH proposal AS MATERIALIZED (SELECT value AS v FROM json_each(?)),
   accepted AS MATERIALIZED (SELECT v FROM proposal JOIN (${read}) q ON q.id=json_extract(v,'$.pc')
    AND q.spki=json_extract(v,'$.spki') AND q.name=json_extract(v,'$.name') AND q.epoch=json_extract(v,'$.epoch')
    AND q.revision=json_extract(v,'$.prior'))
   INSERT INTO peer_policy(pc,owner,enrollment,everyone,choices,revision)
   SELECT json_extract(v,'$.pc'),?,json_extract(v,'$.spki'),json_extract(v,'$.everyone'),json_extract(v,'$.choices'),json_extract(v,'$.next')
    FROM accepted WHERE (SELECT count(*) FROM accepted)=? AND unixepoch()<?
   ON CONFLICT(pc,owner,enrollment) DO UPDATE SET everyone=excluded.everyone,choices=excluded.choices,revision=excluded.revision`;
  if(!ok())return;
  const result=await env.DB.prepare(sql).bind(JSON.stringify(changes),...args(env),user.sub,changes.length,user.exp).run();
  if(ok())return result.success&&result.meta.changes===changes.length?{saved:true}:conflict;
}
