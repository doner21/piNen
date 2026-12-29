import {epoch,exact,id,seq} from './protocol.mjs';
export const handoffBot = s => typeof s==='string' && /^bot-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
export const handoffKinds=Object.freeze({'review-ready':'Review ready','waiting':'Waiting on you','acknowledged':'Acknowledged'});
export const handoffKind = s => typeof s==='string' && Object.hasOwn(handoffKinds,s);
export const handoffPath = '/internal-pc-handoff';
export const handoffMs = 5000;
export function handoffFrame(x) {
  if (!id(x?.g) || !epoch(x?.base)) return false;
  const fields=['t','g','base'];
  switch(x.t) {
    case 'handoff-enable': case 'handoff-state':
      return exact(x,[...fields,'enabled','n']) && typeof x.enabled==='boolean' && seq(x.n) && x.n>0;
    case 'handoff-send': return exact(x,[...fields,'n','to','kind']) && seq(x.n) && handoffBot(x.to) && handoffKind(x.kind);
    case 'handoff-admission': return exact(x,[...fields,'n','admitted']) && seq(x.n) && typeof x.admitted==='boolean';
    case 'handoff-notice': return exact(x,[...fields,'from','kind','until']) && handoffBot(x.from) && handoffKind(x.kind) && seq(x.until);
    default: return false;
  }
}