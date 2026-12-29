import { screenPhone } from './redact.mjs';
import { screenPhotoLines } from './web/photo-wire.mjs';
import { oneAttachment } from './web/one-send-wire.mjs';
import { capability, exact, id } from './protocol.mjs';
import { catalogData, catalogPage, commandInput, phoneId } from './web/phone-command-wire.mjs';
export { phoneId };

export const PHONE_FRAME = 4096; // catalog, control and receipts
export const PHONE_BYTES = 32*1024;
export const PHONE_TEXT_FRAME = 2*PHONE_BYTES+PHONE_FRAME;
export const PHONE_TEXT_HEADER='X-Pinen-Phone-Bytes';
export const needsLongText=x=>typeof x?.text==='string'&&utf8.encode(x.text).length>1536;
export const PHONE_PERMIT_MS = 5000;
export const PHONE_QUEUE_MS = 5 * 60_000;
export const PHONE_PATH = '/send-message';
const utf8 = new TextEncoder();
// Screen one complete literal before any display fragmentation.
export const phoneText=x=>literalText(x,PHONE_BYTES);
export const windowText=phoneText;
function literalText(x,limit) {
  if (typeof x !== 'string' || x.length > limit || !x.trim() || utf8.encode(x).length > limit ||
      /^[^\S\n]*[!/]/m.test(x) || /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(x.replace(/[\n\t]/g,''))) return false;
  const screened=screenPhotoLines(x);
  return screenPhone(screened)===screened;
}
export const phoneAddress = x => id(x?.g) && Number.isSafeInteger(x.base) && x.base >= 0 && phoneId(x.id);
const payload = (x,fields) => (exact(x,[...fields,'text']) && !!phoneText(x.text)) ||
  (exact(x,[...fields,'command']) && commandInput(x.command)) ||
  (exact(x,[...fields,'text','attachment']) && (x.text==='' || phoneText(x.text)) && oneAttachment(x.attachment));
export const phonePayload = x => x.command ? {command:x.command} : {text:x.text,...(x.attachment?{attachment:x.attachment}:{})};
export const phoneInput = x => phoneAddress(x) && capability(x.key) && payload(x,['g','base','id','key']);
const duration = (x,max) => Number.isSafeInteger(x) && x > 0 && x <= max;
export const phoneOffer = x => x?.t === 'phone-offer' && phoneAddress(x) && duration(x.remainingMs,PHONE_QUEUE_MS) &&
  payload(x,['t','g','base','id','remainingMs']);
const catalog = ['t','g','base','id','page'];
export const phoneCatalog = (x,extra) => x?.t === 'phone-catalog' && exact(x,extra ? [...catalog,extra] : catalog) &&
  phoneAddress(x) && catalogPage(x.page) && (!extra || (extra === 'key' ? capability(x.key) : catalogData(x.page,x.data)));
export const phonePermit = x => x?.t === 'phone-permit' && exact(x,['t','g','base','id','remainingMs']) && phoneAddress(x) &&
  (x.remainingMs === null || duration(x.remainingMs,PHONE_PERMIT_MS));
export const samePhone = (a,b) => a?.g === b?.g && a?.base === b?.base && a?.id === b?.id;
export function phoneWire(t, x) { return { t, g:x.g, base:x.base, id:x.id }; }
