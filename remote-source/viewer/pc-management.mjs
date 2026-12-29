import {exact,id,startOwner} from './protocol.mjs';
import {opaque,pcEntry,PC_PAGE_SIZE} from './web/newbot-wire.mjs';
import {deviceOn} from './bot-routing.mjs';

const rights='(r.can_list+2*r.can_chat+4*r.can_start+8*r.can_retire)';
const registry=`FROM pcs p JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1
 LEFT JOIN pc_retirement s ON s.pc=p.id`;
const select=`SELECT p.id,p.name,p.spki,${rights} AS mask,COALESCE(s.retired,0) AS retired,
 COALESCE(s.revision,'') AS revision,s.rights AS saved,s.owner,s.spki AS original ${registry}`;
const blocked=(row,sub)=>!!row.retired&&(row.owner!==sub||row.saved!==row.mask||row.original!==row.spki);
async function describe(row,sub){
  const {id,name,mask,revision,retired}=row;
  if(!pcEntry({id,name}))throw Error('Invalid PC');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([id,name,row.spki,mask,revision,sub])));
  const tag=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  return {id,name,mask:retired?row.saved:mask,revision,retired:!!retired,blocked:blocked(row,sub),tag};
}
// Only server state supplies the enrollment, policy and prior revision. The
// digest binds the selected display to that snapshot; it grants no authority.
export async function manage(env,user,d,fresh){
  const {sub,exp}=user,db=env.DB;
  const allowed=()=>startOwner(env,sub)&&fresh();
  if(!allowed())return;
  if(exact(d,['after'])&&(d.after===null||id(d.after))){
    const page=await db.prepare(`${select} WHERE p.enabled=1 AND p.id>? AND (p.id<>'pc2' OR ?=1)
      AND (s.retired IS NOT 1 OR s.owner=?) ORDER BY p.id LIMIT ?`)
      .bind(d.after??'',Number(env.PINEN_PC2==='1'),sub,PC_PAGE_SIZE+1).all();
    if(!page.success)throw Error('No directory');
    const rows=await Promise.all(page.results.slice(0,PC_PAGE_SIZE).map(row=>describe(row,sub)));
    if(allowed())return {rows,after:page.results.length>rows.length?rows.at(-1).id:null};
    return;
  }
  const pc=d?.pc;
  if(!deviceOn(env,pc)||pc==='pc1'||typeof d.retire!=='boolean')return;
  const op=Number(d.retire);
  if(exact(d,['pc','retire','tag'])&&typeof d.tag==='string'&&/^[0-9a-f]{64}$/.test(d.tag)){
    const row=await db.prepare(`${select} WHERE p.id=? AND p.enabled=1`).bind(pc).first();
    if(!row||row.retired===op||blocked(row,sub)||(await describe(row,sub)).tag!==d.tag)return {conflict:true};
    const nonce=crypto.randomUUID(),expires=Math.min(exp*1000,Date.now()+45000);
    if(!allowed())return;
    const result=await db.prepare(`INSERT OR REPLACE INTO pc_retirement_intent
      (pc,nonce,owner,name,spki,rights,prior,retire,expires) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(pc,nonce,sub,row.name,row.spki,row.mask,row.revision,op,expires).run();
    if(result.success&&result.meta.changes===1&&allowed())return {nonce};
    return;
  }
  if(!exact(d,['pc','retire','nonce'])||!opaque(d.nonce)||!allowed())return;
  // Conditional transition and consumption are one atomic D1 batch. Even a
  // matching expired or drifted intent cannot become usable again later.
  const change=db.prepare(`INSERT INTO pc_retirement (pc,spki,owner,rights,retired,revision)
    SELECT p.id,p.spki,i.owner,i.rights,i.retire,i.nonce ${registry}
    JOIN pc_retirement_intent i ON i.pc=p.id AND i.spki=p.spki AND i.name=p.name AND i.rights=${rights}
    WHERE p.enabled=1 AND p.id<>'pc1' AND p.id=? AND i.owner=? AND i.nonce=? AND i.retire=?
    AND i.expires>unixepoch()*1000+999 AND i.expires>? AND ?>unixepoch()
    AND i.prior=COALESCE(s.revision,'') AND i.retire<>COALESCE(s.retired,0)
    AND (i.retire=1 OR (s.spki=i.spki AND s.owner=i.owner AND s.rights=i.rights))
    ON CONFLICT(pc) DO UPDATE SET spki=excluded.spki,owner=excluded.owner,rights=excluded.rights,
      retired=excluded.retired,revision=excluded.revision`).bind(pc,sub,d.nonce,op,Date.now(),exp);
  const clear=db.prepare('DELETE FROM pc_retirement_intent WHERE pc=? AND owner=? AND nonce=?').bind(pc,sub,d.nonce);
  const [a,b]=await db.batch([change,clear]);
  if(!a.success||!b.success)throw Error('State unknown');
  return a.meta.changes===1&&b.meta.changes===1?{changed:true}:{conflict:true};
}
