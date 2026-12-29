import { assignedBot, pcEnrollment, registeredBot } from './bot-routing.mjs';
import { deliveryLease, pushRoute } from './push-handset.mjs';
import { b64, postPush, vapidAuthorization } from './push-crypto.mjs';

const MAX_AGE = 15_000;
const enc = new TextEncoder();
export async function notifyHandset({env,bot,peer,kind,at,live,now=Date.now,dial}) {
  try {
    if (!['finished','needs-you'].includes(kind)) return;
    const timely = () => now() < at+MAX_AGE && live();
    const authorized = async () => {
      if (!timely()) return false;
      const route = await registeredBot(env,bot);
      return pushRoute(env,route) && route.pcId === peer.device &&
        (await pcEnrollment(env.DB,route,peer.device))?.spki === peer.spki &&
        !!await assignedBot(env.DB,route.owner,route) && timely();
    };
    if (!await authorized()) return;
    const lease = deliveryLease(env,env.NEWBOT_OWNER_SUB);
    const sub = await lease.spend(now());
    if (!sub || !timely()) return;
    const topic = b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(`${sub.slot}:${bot}:${kind}`)))).slice(0,16);
    const auth = await vapidAuthorization(env,now());
    // Claim before egress and never retry an indeterminate provider result.
    const status = await postPush(sub,{v:1,kind,bot,until:Math.min(sub.expires,at+30_000)},auth,{dial,topic,ttl:15,
      allowed: async()=>await authorized() && await lease.current(sub,now()) && timely()});
    if (status === 404 || status === 410) await lease.remove(sub);
  } catch { /* Optional, never interrupt a watch or reveal provider errors. */ }
}
