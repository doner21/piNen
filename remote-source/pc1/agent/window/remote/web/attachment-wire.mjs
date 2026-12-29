import {cursor,exact,id,viewerKey} from './display.mjs';
import {isPhotoSize,photoBase64,photoPath} from './photo-wire.mjs';

// A text preview or JPEG save. No handset filename, path, arbitrary MIME,
// destination override or command. Photo receipts carry only a PC file ID.
export const ATTACH_BYTES = 1536;
export const ATTACH_FRAME = 4096;
export const ATTACH_MS = 15_000;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const bytes = n => Number.isSafeInteger(n) && n > 0 && n <= ATTACH_BYTES;
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const at = x => id(x?.g) && cursor(x?.base);
const addr = ['t','g','base','id'];
const text = s => typeof s === 'string' && s.length <= ATTACH_BYTES && !!s.trim() &&
  !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(s.replace(/[\n\r\t]/g,'')) &&
  !/\r(?!\n)/.test(s) && bytes(enc.encode(s).length);

export function attachmentFrame(row) {
  if (!at(row)) return false;
  const photo=row.photo===true, tag=photo?['photo']:[];
  const address=[...addr,...tag];
  if (row.t==='attachment-available') return exact(row,['t','g','base',...tag]);
  if (!uuid(row.id)) return false;
  switch (row.t) {
    case 'attachment-request': return exact(row,address);
    case 'attachment-armed': return exact(row,[...address,'key']) && viewerKey(row.key);
    case 'attachment-offer': return exact(row,[...address,'key','bytes','sha']) && viewerKey(row.key) && (photo?isPhotoSize:bytes)(row.bytes) && digest(row.sha);
    case 'attachment-ready': return exact(row,address);
    case 'attachment-body': return photo?exact(row,[...address,'jpeg'])&&photoBase64(row.jpeg):exact(row,[...address,'text'])&&text(row.text);
    case 'attachment-result': return typeof row.accepted==='boolean' && (photo&&row.accepted?
      exact(row,[...address,'accepted','file'])&&!!photoPath(row.file):
      photo&&!row.accepted&&row.reason==='folder-full'?exact(row,[...address,'accepted','reason']):exact(row,[...address,'accepted']));
    default: return false;
  }
}

// Only the proved PC/publisher link uses these envelopes. The ordinary
// attachmentFrame validator still rejects the extra field on handset frames.
export function ownerAttachmentFrame(row,type) {
  if (type!=='attachment-armed' && type!=='attachment-offer') return null;
  if (row?.t!==type || row.ownerMode!==true || !Object.hasOwn(row,'ownerMode')) return null;
  const {ownerMode,...plain}=row;
  return attachmentFrame(plain) ? plain : null;
}

export const attachmentReply = (t,{g,base,id,photo}) => ({t,g,base,id,...(photo===true?{photo:true}:{})});
export const sameAttachment = (a,b) => !!a && !!b && a.g === b.g && a.base === b.base && a.id === b.id && (a.photo===true)===(b.photo===true);
export const attachmentBytes = s => enc.encode(s).length;
export async function attachmentDigest(s) {
  if (!text(s)) return null;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)));
  return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
}

// Pure local selection. Caller discards an async result after any watch or
// draft change. `file.name` is neither read nor used to identify a transfer.
export async function readTextAttachment(file) {
  if (!(file instanceof Blob) || file.type !== 'text/plain' || !bytes(file.size)) return null;
  try {
    const raw = await Blob.prototype.arrayBuffer.call(file);
    if (raw.byteLength !== file.size) return null;
    const value = dec.decode(raw);
    const sha = await attachmentDigest(value);
    return sha && attachmentBytes(value) === raw.byteLength ? {text:value,bytes:raw.byteLength,sha} : null;
  } catch { return null; }
}
