import {capability,seq} from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {MAX_ASSIGNMENTS} from './assignments.mjs';
import {lifeOwner,registeredBot} from './bot-routing.mjs';

// Never restore general grants to a parked route. This private query is for
// a single resume operation, including the final compare-and-set.
const eligible=`FROM pc_bots b JOIN pcs p ON p.id=b.pc_id
 JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1 AND r.can_chat=1 AND r.can_retire=1
 JOIN devices d ON d.bot=b.bot AND d.device=p.id AND d.spki=p.spki
 JOIN viewer_assignments a ON a.bot=b.bot AND a.subject=b.owner AND a.policy='redacted'
 WHERE b.bot=l.bot AND b.owner=l.owner AND p.id=l.pc AND p.enabled=1 AND b.launch_confirmed=1
 AND b.can_send=1 AND b.can_stop=1 AND (SELECT count(*) FROM viewer_assignments WHERE bot=b.bot)<=?`;
const parked=`l.bot=? AND l.owner=? AND l.pc='pc1' AND l.phase='retired' AND l.revision=? AND unixepoch('subsec')*1000<?`;
export async function resumeAuthority(env,{sub,exp},bot,revision){
  if(!lifeOwner(env,sub)||!seq(exp)||Date.now()>=exp*1000||!opaque(revision))return;
  const route=await registeredBot(env,bot);
  if(route?.retired!==revision||route.owner!==sub||route.pcId!=='pc1'||!route.confirmed||!route.enabled)return;
  const row=await env.DB.prepare(`SELECT l.target,l.saved,(SELECT p.spki ${eligible}) AS spki FROM bot_lifecycle l WHERE ${parked}`)
    .bind(MAX_ASSIGNMENTS,bot,sub,revision,exp*1000).first();
  if(row?.spki&&capability(row.target)&&capability(row.saved)&&Date.now()<exp*1000)return {...row,name:route.labels.bot};
}
export async function activate(env,sub,input,spki){
  const {bot,revision,expires,target,saved,name}=input;
  if(!lifeOwner(env,sub)||Date.now()>=expires)return false;
  const changed=await env.DB.prepare(`UPDATE bot_lifecycle AS l SET phase='active' WHERE ${parked}
    AND l.target=? AND l.saved=? AND EXISTS(SELECT 1 ${eligible} AND p.spki=? AND b.name=?)`)
    .bind(bot,sub,revision,expires,target,saved,MAX_ASSIGNMENTS,spki,name).run();
  return changed.success&&changed.meta.changes===1;
}
