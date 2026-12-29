import { opaque, START_LAUNCH_MS } from './web/newbot-wire.mjs';
import { exact, id } from './web/display.mjs';

export { activity, event, exact, id, item, MAX_RECORD_FRAME, MAX_REPLAY, seq } from './web/display.mjs';
export const PROOF_MS = 30_000;
export const REMOTE_OFF = 4001;
export function frame(raw, max = 1024) {
  if (typeof raw !== 'string' || raw.length > max) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
export const encode = (x) => new TextEncoder().encode(x);
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function unb64(s) {
  if (typeof s !== 'string' || !/^[\w-]+$/.test(s) || s.length > 16384) throw new Error('encoding');
  const buf = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  if (b64(buf) !== s) throw new Error('encoding');
  return buf;
}
export const epoch = (x) => Number.isSafeInteger(x) && x >= 0;
export const capability = (x) => typeof x === 'string' && /^[\w-]{43}$/.test(x);
export function proofText(origin, bot, device, generation, nonce, expires, base, cap, initial = false) {
  return JSON.stringify([initial ? 'pinen-publish-initial-v1' : 'pinen-publish-v3', origin, bot, device, generation, nonce, expires, base, cap]);
}
export const PROJECT_PERMIT_MS = 12_000;
export const START_OFFER_MS = 4000;
export const newbotPermitMs = kind => kind === 'start' ? START_LAUNCH_MS : PROJECT_PERMIT_MS;
export const startOwner = (env, sub) => env.PC_REGISTRY === '1' && id(sub) && sub === env.NEWBOT_OWNER_SUB;
export const pcProofText = (issuer,pc,g,nonce,expires) => JSON.stringify(['pinen-start-pc-proof-v1',issuer,pc,g,nonce,expires]);
export const newbotKind = x => x === 'projects' || x === 'start';
export async function startDigest(kind,data) {
  const fields = kind === 'start' ? [data.pc,data.id,data.project.folder ?? null,data.project.root ?? null,
    data.project.name ?? null,data.name,data.instruction] : [data.pc];
  return b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify([kind,...fields]))));
}
export const startControls = 'owner-send-stop';
export const launchCommands = 'managed-launch-v1';
export const permitText = p => JSON.stringify([p.kind === 'start' ? ((p.questions || p.commands) ? 'pinen-start-permit-v3' : p.controls ? 'pinen-start-permit-v2' : 'pinen-start-permit-v1') : 'pinen-projects-permit-v1',
  p.issuer,p.sub,p.pc,p.g,p.id,p.digest,p.nonce,p.exp,p.remainingMs,p.bot,...(p.controls ? [p.controls] : []),...((p.questions || p.commands) ? [p.questions === true,p.commands === true] : [])]);
export const startPermit = p => exact(p,['t','kind','issuer','sub','pc','g','id','digest','nonce','exp','remainingMs','bot','sig',
  ...(p?.kind === 'start' && p.controls === startControls ? ['controls',...(p.questions === true ? ['questions'] : []),...(p.commands === true ? ['commands'] : [])] : [])]) &&
  p.t === 'newbot-permit' && newbotKind(p.kind) && id(p.sub) && id(p.pc) && opaque(p.g) && opaque(p.id) &&
  capability(p.digest) && capability(p.nonce) && epoch(p.exp) && epoch(p.remainingMs) && (p.kind === 'start' ? typeof p.bot === 'string' && p.bot.startsWith('bot-') && opaque(p.bot.slice(4)) : p.bot === null) && typeof p.sig === 'string' && p.sig.length === 342;
export function jwtKeyFormat() {
  return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
}
