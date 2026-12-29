import { startOwner, startControls, exact, id } from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import { labels, validLabels } from './web/display.mjs';
import { current, MAX_ASSIGNMENTS } from './assignments.mjs';

const actions = ['send', 'stop', 'delete'];
const deniedGrants = Object.freeze({ send:false, stop:false, delete:false });
// Compatibility for the old inline registry. New enrolments use D1, not a
// growing Worker var, and do not count towards this compatibility limit.
export function validGrants(grants) {
  return !!grants && !Array.isArray(grants) && typeof grants === 'object' &&
    Object.entries(grants).every(([key,value]) => actions.includes(key) && typeof value === 'boolean');
}
export function managedRoutes(rows, reserved) {
  if (!Array.isArray(rows) || rows.length + reserved.length > 8) throw new Error('Invalid managed registry');
  const ids = new Set(reserved);
  return rows.map(row => {
    const fields = ['id', 'name', 'owner'];
    const withGrants = exact(row, [...fields, 'grants']);
    if ((!withGrants && !exact(row, fields)) || !id(row.id) || ids.has(row.id) || !id(row.owner) ||
        !validLabels({bot:row.name,pc:'PC1'}) || (withGrants && !validGrants(row.grants))) {
      throw new Error('Invalid managed registry');
    }
    ids.add(row.id);
    return { id:row.id, labels:{bot:row.name,pc:'PC1'}, owner:row.owner, grants:{...deniedGrants,...row.grants}, kind:'managed' };
  });
}

export function configuredBots(env) {
  if (!id(env.BOT)) return [];
  const legacy = [{ id:env.BOT, labels:labels(env), owner:null, kind:'primary' }];
  if (id(env.EXTRA_BOT) && env.EXTRA_BOT !== env.BOT && id(env.EXTRA_OWNER_SUB)) {
    legacy.push({ id:env.EXTRA_BOT, owner:env.EXTRA_OWNER_SUB, kind:'extra',
      labels:labels({ BOT_LABEL:env.EXTRA_BOT_LABEL, PC_LABEL:env.EXTRA_PC_LABEL }) });
  }
  const raw = env.MANAGED_BOTS;
  if (typeof raw === 'string' && raw.length <= 4096) {
    try { return [...legacy, ...managedRoutes(JSON.parse(raw), legacy.map(bot => bot.id))]; } catch { /* Keep legacy routes intact. */ }
  }
  return legacy;
}

export function reservedBotIds(env, routes = configuredBots(env)) {
  const ids = new Set(routes.map(route=>route.id));
  // The extra route stays reserved even if its owner binding is absent.
  if (id(env.EXTRA_BOT)) ids.add(env.EXTRA_BOT);
  return ids;
}

const managedControls = (env,route,subject) => startOwner(env,subject) && route?.kind === 'managed' && !!route.pcId &&
  route.enabled === true && route.confirmed === true && botGrant(env,route,subject,'send') && botGrant(env,route,subject,'stop');
export const questionGrant = (env,route,subject) => env.NEWBOT_QUESTIONS === '1' && managedControls(env,route,subject);
export const commandGrant = (env,route,subject) => env.NEWBOT_COMMANDS === '1' && managedControls(env,route,subject);

export async function revokeBotControls(env,route,subject) {
  if (!startOwner(env,subject) || route?.kind!=='managed' || !route.pcId || route.confirmed!==true || route.owner!==subject) return false;
  // Irreversible for this confirmed launch. No assignment, device or history writes.
  const result=await env.DB.prepare(`UPDATE pc_bots SET can_send=0, can_stop=0
    WHERE bot=? AND pc_id=? AND owner=? AND launch_confirmed=1`).bind(route.id,route.pcId,subject).run();
  return result.success && result.meta.changes===1;
}

export function attachmentGrant(env, route, subject, photo=false) {
  return (photo?env.PINEN_PHOTO_UPLOADS:env.PINEN_TEXT_ATTACHMENTS) === '1' && route?.kind === 'managed' && !!route.pcId && route.enabled === true &&
    route.confirmed === true && subject === route.owner && subject === env.NEWBOT_OWNER_SUB &&
    botGrant(env,route,subject,'send') && botGrant(env,route,subject,'stop');
}

export function botGrant(env, route, subject, action) {
  if (!id(subject) || !actions.includes(action)) return false;
  if (route?.kind === 'managed') return route.owner === subject && route.grants[action] === true;
  if (route?.kind !== 'primary') return false;
  if (action === 'delete') return env.HISTORY_ADMIN_BOT === route.id &&
    String(env.HISTORY_ADMIN_SUB ?? '').split(',').map(s=>s.trim()).includes(subject);
  // Preserve the original primary phone policy (including its Stop button).
  if (route.id !== env.PHONE_SEND_BOT || typeof env.PHONE_SEND_SUBS !== 'string') return false;
  const subjects = env.PHONE_SEND_SUBS.split(',').map(s=>s.trim());
  return subjects.length <= 2 && subjects.every(id) && new Set(subjects).size === subjects.length && subjects.includes(subject);
}

export function botAtPath(bots, path, route) {
  return path === route ? bots[0] : bots.find(({ id }) => path === `${route}/${id}`);
}

export async function assignedBot(db, sub, bot) {
  return !!bot && bot.confirmed !== false && (bot.owner === null || bot.owner === sub) && await current(db, sub, bot.id);
}

export const pcRegistry = env => env.PC_REGISTRY === '1';
// An enable bit or a matching label is never a permission. The old PC2 switch
// remains a ceiling, including for pages opened before this migration.
export const deviceOn=(env,pc)=>id(pc)&&(pc!=='pc2'||env.PINEN_PC2==='1');
const enrolledJoin='JOIN pc_permissions rights ON rights.pc=p.id AND rights.spki=p.spki AND rights.can_list=1';
const policyJoin=enrolledJoin+` AND NOT EXISTS (SELECT 1 FROM pc_retirement z WHERE z.pc=p.id AND z.retired=1)
 LEFT JOIN pc_retirement pr ON pr.pc=p.id`;
// This exception is only for proving possession before refusing a retired host.
export async function hostChallenge(env,pc){
  if(!pcRegistry(env)||!deviceOn(env,pc))return null;
  return env.DB.prepare(`SELECT p.spki,pr.revision AS pcEpoch,COALESCE(pr.retired,0) AS paused
    FROM pcs p ${enrolledJoin} LEFT JOIN pc_retirement pr ON pr.pc=p.id
    WHERE p.id=? AND p.enabled=1 AND (pr.retired IS NOT 1 OR (pr.spki=p.spki AND pr.owner=?))`)
    .bind(pc,env.NEWBOT_OWNER_SUB).first();
}
export const sameEpoch=(a,b)=>(a?.pcEpoch??null)===(b?.pcEpoch??null);
const routeFields = 'pr.revision AS pcEpoch, rights.can_chat, rights.can_retire, b.bot, b.name, b.owner, b.can_send, b.can_stop, b.can_delete, b.launch_confirmed, p.id AS pc_id, p.name AS pc, p.enabled, l.phase, l.revision, l.owner AS saved_owner, l.pc AS saved_pc';
const registryJoin = "pc_bots b JOIN pcs p ON p.id = b.pc_id "+policyJoin+" LEFT JOIN bot_lifecycle l ON l.bot=b.bot AND l.phase<>'active'";
export const lifeOwner=(env,sub)=>env.PINEN_BOTS_LIFECYCLE==='1'&&env.PINEN_BOTS_DISCOVERY==='1'&&
  env.PINEN_BOTS_HOME==='1'&&env.NEWBOT_CONTROLS_PC==='pc1'&&startOwner(env,sub);
function registeredRoute(row) {
  if (!row || !id(row.bot) || !id(row.pc_id) || !id(row.owner) || !validLabels({bot:row.name,pc:row.pc}) ||
      ![row.enabled,row.launch_confirmed,row.can_send,row.can_stop,row.can_delete].every(n=>n === 0 || n === 1)) return null;
  if(row.phase!=null&&(row.phase!=='retired'||!opaque(row.revision)||row.saved_owner!==row.owner||row.saved_pc!==row.pc_id))return null;
  const chat=row.enabled===1&&row.can_chat===1, retire=chat&&row.pc_id==='pc1'&&row.can_retire===1;
  if(row.phase&&!retire)return null;
  return {...(row.pcEpoch?{pcEpoch:row.pcEpoch}:{}),chat,retire,id:row.bot, labels:{bot:row.name,pc:row.pc}, pcId:row.pc_id, enabled:row.enabled === 1, confirmed:row.launch_confirmed === 1, owner:row.owner,
    ...(row.phase==='retired'?{retired:row.revision}:{}),
    grants:row.phase||!chat?deniedGrants:{send:row.can_send === 1,stop:row.can_stop === 1,delete:row.can_delete === 1},kind:'managed'};
}
export async function registeredBot(env, bot, legacy = configuredBots(env)) {
  if (!pcRegistry(env) || !id(bot) || reservedBotIds(env,legacy).has(bot)) return null;
  const route=registeredRoute(await env.DB.prepare(`SELECT ${routeFields} FROM ${registryJoin} WHERE b.bot = ?`).bind(bot).first());
  if(!route?.chat||!deviceOn(env,route.pcId))return null;
  return route.retired&&!lifeOwner(env,route.owner)?null:route;
}

// Keyset pagination over this subject's assigned registry entries, not a
// scan of the whole fleet. List-only rows carry no chat or control grants.
export async function assignedPcPage(env, sub, after, limit, legacy, retired=false) {
  if(retired&&!lifeOwner(env,sub))return [];
  const reserved = [...reservedBotIds(env,legacy)];
  const {results} = await env.DB.prepare(`SELECT ${routeFields} FROM ${registryJoin}
    JOIN viewer_assignments a ON a.bot = b.bot
    WHERE p.enabled=1 AND (p.id<>'pc2' OR ?=1)
      AND a.subject = ? AND a.policy = 'redacted' AND b.owner = a.subject AND a.bot > ? AND b.launch_confirmed = 1
      AND ${retired?"rights.can_retire=1 AND rights.can_chat=1 AND l.phase='retired' AND l.owner=b.owner AND l.pc=b.pc_id AND l.pc='pc1'":"l.bot IS NULL"}
      AND a.bot NOT IN (${reserved.map(()=>'?').join(',')})
      AND (SELECT count(*) FROM viewer_assignments WHERE bot = a.bot) <= ?
    ORDER BY a.bot LIMIT ?`).bind(Number(env.PINEN_PC2==='1'),sub,after,...reserved,MAX_ASSIGNMENTS,limit).all();
  const routes = results.map(registeredRoute);
  if (routes.some(x=>!x)) throw new Error('Invalid PC registry row');
  return routes;
}

// Only a bound internal request or a server-issued socket attachment can
// propose a managed bot ID. The actual named object is checked independently.
export function namedObject(state, env, bot) {
  try { return id(bot) && state.id.toString() === env.RELAY.idFromName(bot).toString(); }
  catch { return false; }
}
export function objectBot(state, env) {
  return configuredBots(env).find(({id}) => namedObject(state,env,id));
}

export async function enabledPc(env,pc,operation='list') {
  if(!pcRegistry(env)||!deviceOn(env,pc))return null;
  const row=await env.DB.prepare(`SELECT p.id,p.name,p.spki,pr.revision AS pcEpoch,rights.can_chat,rights.can_start,rights.can_retire
    FROM pcs p ${policyJoin} WHERE p.id=? AND p.enabled=1`).bind(pc).first();
  if(!row||!validLabels({bot:'Bot',pc:row.name}))return null;
  const chat=row.can_chat===1,start=row.can_start===1,retire=pc==='pc1'&&chat&&row.can_retire===1;
  if(!(operation==='list'||operation==='chat'&&chat||operation==='start'&&start||operation==='retire'&&retire))return null;
  return {id:pc,name:row.name,spki:row.spki,chat,start,retire,...(row.pcEpoch?{pcEpoch:row.pcEpoch}:{})};
}
export async function devicePage(env,after,limit,modern){
  const {results}=await env.DB.prepare(`SELECT p.id,p.name,rights.can_chat,rights.can_start FROM pcs p ${policyJoin}
    WHERE p.enabled=1 AND (p.id<>'pc2' OR ?=1) AND p.id>? AND (?=1 OR (p.id='pc1' AND rights.can_start=1))
    ORDER BY p.id LIMIT ?`).bind(Number(env.PINEN_PC2==='1'),after,Number(modern),limit).all();
  return results.map(({id,name,can_chat,can_start})=>({id,name,...(modern?{chat:can_chat===1,start:can_start===1}:{})}));
}
const startDevice=`SELECT p.id FROM pcs p ${policyJoin} WHERE p.id=? AND p.spki=? AND p.enabled=1 AND rights.can_start=1 AND pr.revision IS ?`;  

export async function enrollStartedBot(env, {pc,spki,bot,name,sub,pcEpoch=null}) {
  if (!startOwner(env,sub) || !deviceOn(env,pc) || !id(bot) || reservedBotIds(env).has(bot) ||
      !validLabels({bot:name,pc:'PC'}) || typeof spki !== 'string') throw new Error('New bot registration refused');
  const db = env.DB;
  // The key/enable check and all four inserts run in the same D1 transaction.
  // A NULL or conflict aborts the batch even if only an orphan row exists.
  const result = await db.batch([
    db.prepare(`INSERT INTO pc_bots (bot,pc_id,name,owner,launch_confirmed) VALUES (
      CASE WHEN EXISTS (SELECT 1 FROM devices WHERE bot=?) OR EXISTS (SELECT 1 FROM viewers WHERE bot=?) OR
        EXISTS (SELECT 1 FROM viewer_assignments WHERE bot=?) THEN NULL ELSE ? END,
      (${startDevice}),?,?,0)`).bind(bot,bot,bot,bot,pc,spki,pcEpoch,name,sub),
    db.prepare('INSERT INTO devices (device,bot,spki) VALUES (?,?,?)').bind(pc,bot,spki),
    db.prepare('INSERT INTO viewers (subject,bot) VALUES (?,?)').bind(sub,bot),
    db.prepare("INSERT INTO viewer_assignments (bot,subject,policy) VALUES (?,?,'redacted')").bind(bot,sub),
  ]);
  if (!result.every(x=>x.success && x.meta.changes === 1)) throw new Error('New bot registration not confirmed');
}

export async function confirmStartedBot(env,{pc,spki,bot,sub,controls,pcEpoch=null}) {
  if (!startOwner(env,sub) || !deviceOn(env,pc) || !id(bot) ||
      (controls !== undefined && (controls !== startControls || env.NEWBOT_CONTROLS_PC!=='pc1')))  return false;
  const grant = controls === startControls ? 1 : 0;
  const r = await env.DB.prepare(`UPDATE pc_bots SET launch_confirmed=1, can_send=?, can_stop=?
    WHERE bot=? AND owner=? AND pc_id=? AND launch_confirmed=0 AND can_send=0 AND can_stop=0 AND can_delete=0
    AND EXISTS (${startDevice} AND (?=0 OR rights.can_chat=1))
    AND EXISTS (SELECT 1 FROM devices d WHERE d.bot=pc_bots.bot AND d.device=pc_bots.pc_id AND d.spki=?)
    AND EXISTS (SELECT 1 FROM viewer_assignments a WHERE a.bot=pc_bots.bot AND a.subject=pc_bots.owner AND a.policy='redacted')`).bind(grant,grant,bot,sub,pc,pc,spki,pcEpoch,grant,spki).run();
  return r.success && r.meta.changes === 1;
}

export function pcEnrollment(db, route, device) {
  if (!route?.pcId || route.retired || device !== route.pcId) return null;
  return db.prepare(`SELECT p.spki,pr.revision AS pcEpoch FROM ${registryJoin}
    JOIN devices d ON d.bot = b.bot AND d.device = p.id AND d.spki = p.spki
    WHERE b.bot = ? AND p.id = ? AND p.enabled = 1 AND rights.can_chat=1 AND l.bot IS NULL`).bind(route.id, device).first();
}
