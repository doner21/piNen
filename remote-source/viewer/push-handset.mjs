import { exact, id, startOwner } from './protocol.mjs';
import { bytes, importPeer, point, validEndpoint } from './push-crypto.mjs';

export const PUSH_PATH = '/notifications';
export const PUSH_SW = '/notification-sw.js';
export const PUSH_BOUND = 1024;
export const PUSH_LEASE = 7*86400_000;
export const PUSH_PAUSE = 15_000;
const slotId = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export const pushEnabled = env => env.PINEN_WEB_PUSH === '1' && !!point(env.PUSH_PUBLIC_KEY);
export const pushRoute = (env,route) => pushEnabled(env) && route?.kind === 'managed' && route.enabled === true && route.confirmed === true &&
  id(route.pcId) && startOwner(env,route.owner) && route.grants.send && route.grants.stop;

export async function handset(env,sub,data,fresh,now=Date.now) {
  if (!startOwner(env,sub) || !fresh()) return null;
  const {op,slot} = data ?? {};
  if (op === 'info' && exact(data,['op','slot']) && (slot === null || slotId(slot))) {
    const key = pushEnabled(env) ? env.PUSH_PUBLIC_KEY : null;
    const found = slot && await env.DB.prepare(`SELECT expires FROM push_handset WHERE singleton=1 AND owner=? AND slot=? AND public_key=? AND expires>?`)
      .bind(sub,slot,key,now()).first();
    return fresh() ? {key,expires:found?.expires ?? null} : null;
  }
  if (op === 'off' && exact(data,['op','slot']) && slotId(slot)) {
    const r = await env.DB.prepare('DELETE FROM push_handset WHERE singleton=1 AND owner=? AND slot=?').bind(sub,slot).run();
    return r.success ? {off:true} : null;
  }
  if (op !== 'on' || !pushEnabled(env) || !exact(data,['op','slot','key','endpoint','p256dh','auth']) || !slotId(slot) ||
      data.key !== env.PUSH_PUBLIC_KEY || !validEndpoint(data.endpoint) || !bytes(data.auth,16)) return null;
  const peer = point(data.p256dh);
  if (!peer) return null;
  try {await importPeer(peer);} catch {return null;}
  if (!fresh()) return null;
  const expires = now()+PUSH_LEASE;
  const r = await env.DB.prepare(`INSERT INTO push_handset VALUES (1,?,?,?,?,?,?,?,0)
    ON CONFLICT(singleton) DO UPDATE SET owner=excluded.owner,slot=excluded.slot,endpoint=excluded.endpoint,
      p256dh=excluded.p256dh,auth=excluded.auth,public_key=excluded.public_key,expires=excluded.expires`)
    .bind(sub,slot,data.endpoint,data.p256dh,data.auth,data.key,expires).run();
  return r.success ? {expires} : null;
}

export function deliveryLease(env,owner) {
  const db = env.DB, key = env.PUSH_PUBLIC_KEY;
  const where = 'singleton=1 AND owner=? AND public_key=?';
  const cols = 'slot,endpoint,p256dh,auth,expires';
  return {
    spend: now => db.prepare(`UPDATE push_handset SET next_send=? WHERE ${where} AND expires>? AND next_send<=? RETURNING ${cols}`)
      .bind(now+PUSH_PAUSE,owner,key,now,now).first(),
    async current(row,now) {
      const current = await db.prepare(`SELECT slot FROM push_handset WHERE ${where} AND slot=? AND endpoint=? AND p256dh=? AND auth=? AND expires=? AND expires>?`)
        .bind(owner,key,row.slot,row.endpoint,row.p256dh,row.auth,row.expires,now).first();
      return !!current;
    },
    remove: row => db.prepare(`DELETE FROM push_handset WHERE ${where} AND slot=? AND endpoint=? AND p256dh=? AND auth=? AND expires=?`)
      .bind(owner,key,row.slot,row.endpoint,row.p256dh,row.auth,row.expires).run(),
  };
}
