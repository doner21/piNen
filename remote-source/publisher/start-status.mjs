import { exact, frame, seq, startOwner } from './protocol.mjs';
import { current } from './assignments.mjs';
import { startStatusInput, confirmedStart } from './web/newbot-wire.mjs';

export const START_ROW = 'X-Pinen-Start-Row';
export const START_FAILURE = 'X-Pinen-Start-Failure';
export const safeFailure = code => ['adapter-unavailable','project-offer-unavailable','startup-not-invoked',
  'already-spent','window-setup','link-setup','window-failed','expired','approval'].includes(code);

// Only a proved, permitted attempt with an existing mapping can leave a
// failure receipt. Neither arbitrary PC text nor project input is persisted.
export function rememberFailure(sql,id,subject,reason,now=Date.now()) {
  if(!safeFailure(reason))return;
  sql.exec('CREATE TABLE IF NOT EXISTS start_failure (id TEXT PRIMARY KEY NOT NULL, reason TEXT NOT NULL)');
  sql.exec('DELETE FROM start_failure WHERE id NOT IN (SELECT id FROM start_status WHERE until>?)',now);
  sql.exec('INSERT OR IGNORE INTO start_failure (id,reason) SELECT id,? FROM start_status WHERE id=? AND subject=? AND until>?',reason,id,subject,now);
}
const RECENT_MS = 60_000;

// A recent row is only an index into the existing signed, spent receipt lane.
// No input, pathname or instruction is retained. Recheck the receipt before
// returning the original request UUID to an authenticated duplicate caller.
export function rememberRecentStart(sql,subject,id,now=Date.now()) {
  sql.exec(`CREATE TABLE IF NOT EXISTS start_recent (slot INTEGER PRIMARY KEY CHECK(slot=1),
    subject TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL)`);
  sql.exec('INSERT OR REPLACE INTO start_recent (slot,subject,id,at) VALUES (1,?,?,?)',subject,id,now);
}

export async function recentStart(sql,env,pc,sub,exp,clock=Date.now) {
  let row;
  try { row=Array.from(sql.exec('SELECT id, at FROM start_recent WHERE slot=1 AND subject=?',sub))[0]; }
  catch { return null; }
  const live=()=>row && row.at<=clock() && clock()-row.at<RECENT_MS;
  if(!live())return null;
  const status=await readStartStatus(sql,env,pc,JSON.stringify({sub,exp,data:{pc,id:row.id}}),clock);
  return status.code===200 && live()?row.id:null;
}

// Independent of Start authority: retained for a return from phone lock.
const RECEIPT_GRACE_MS = 30*60_000;
const MAX_MAPPINGS = 128;
const init = sql => sql.exec(`CREATE TABLE IF NOT EXISTS start_status (
  id TEXT PRIMARY KEY NOT NULL, subject TEXT NOT NULL, bot TEXT NOT NULL,
  spki TEXT NOT NULL, until INTEGER NOT NULL)`);

// In the exact PC object, after spend and before any permit is sent. This maps
// an attempt to its allocated bot; it is not evidence of a completed Start.
export function rememberStart(sql,{id,sub,bot,spki,exp},now=Date.now()) {
  if (!confirmedStart(`${id}:${bot}`,id) || !seq(exp) || exp<=now) return false;
  init(sql);
  sql.exec('DELETE FROM start_status WHERE until <= ?',now);
  return Array.from(sql.exec(`INSERT INTO start_status (id,subject,bot,spki,until)
    SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM start_status) < ? RETURNING id`,
    id,sub,bot,spki,exp+RECEIPT_GRACE_MS,MAX_MAPPINGS)).length===1;
}

export async function readStartStatus(sql,env,pc,raw,clock=Date.now) {
  const x=frame(raw,512);
  const fresh=()=>startOwner(env,x?.sub) && seq(x.exp) && x.exp*1000>clock();
  if (!exact(x,['sub','exp','data']) || !fresh() || !startStatusInput(x.data) || x.data.pc!==pc) return {code:403};
  let row;
  try { row=Array.from(sql.exec('SELECT bot, spki, until FROM start_status WHERE id=? AND subject=? AND until>?',x.data.id,x.sub,clock()))[0]; }
  catch { return {code:204}; } // Brand-new or legacy PC object without any receipt mappings.
  if (!row) return {code:204};
  const receipt=`${x.data.id}:${row.bot}`;
  if (!confirmedStart(receipt,x.data.id)) return {code:204};
  // Read-only. A pending/unconfirmed, removed, disabled or re-keyed bot
  // cannot produce a receipt, and no controls or permissions are restored.
  const db=env.DB;
  if (!await current(db,x.sub,row.bot)) return {code:204};
  const confirmed=await db.prepare(`SELECT b.bot FROM pc_bots b
    JOIN pcs p ON p.id=b.pc_id
    JOIN devices d ON d.bot=b.bot AND d.device=p.id AND d.spki=p.spki
    JOIN viewer_assignments a ON a.bot=b.bot AND a.subject=b.owner AND a.policy='redacted'
    WHERE b.bot=? AND b.owner=? AND b.launch_confirmed=1 AND p.id=? AND p.enabled=1 AND p.spki=?`)
    .bind(row.bot,x.sub,pc,row.spki).first();
  if (confirmed?.bot===row.bot && fresh() && row.until>clock()) return {code:200,receipt};
  let reason;
  try { reason=Array.from(sql.exec('SELECT reason FROM start_failure WHERE id=?',x.data.id))[0]?.reason; }
  catch { return {code:204}; }
  if(!safeFailure(reason))return {code:204};
  const failed=await db.prepare(`SELECT b.bot FROM pc_bots b
    JOIN pcs p ON p.id=b.pc_id JOIN devices d ON d.bot=b.bot AND d.device=p.id AND d.spki=p.spki
    JOIN viewer_assignments a ON a.bot=b.bot AND a.subject=b.owner AND a.policy='redacted'
    WHERE b.bot=? AND b.owner=? AND b.launch_confirmed=0 AND p.id=? AND p.enabled=1 AND p.spki=?`)
    .bind(row.bot,x.sub,pc,row.spki).first();
  return failed?.bot===row.bot && fresh() && row.until>clock()?{code:422,reason}:{code:204};
}
