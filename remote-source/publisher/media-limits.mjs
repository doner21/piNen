// Decimal MB, inclusive. Use the same boundaries at the relay and both clients.
export const MEDIA_BYTES = 100_000_000;
export const MEDIA_CHUNK = 128 * 1024;
export const mediaSize = size => Number.isSafeInteger(size) && size > 0 && size <= MEDIA_BYTES;
export const mediaOffset = (size, offset) => mediaSize(size) && Number.isSafeInteger(offset) && offset >= 0 &&
  (offset === size || (offset < size && offset % MEDIA_CHUNK === 0));
export const chunkBytes = (size, offset) => mediaOffset(size, offset) ? Math.min(size - offset, MEDIA_CHUNK) : 0;

// This only selects an inert suffix / native decoder. It does not validate
// codecs or grant access to the file. Exclude HEIF and AVIF major brands.
export const mediaMp4 = b => b instanceof Uint8Array && b.length>=16 &&
  String.fromCharCode(...b.subarray(4,8))==='ftyp' &&
  /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(String.fromCharCode(...b.subarray(8,12))) &&
  new DataView(b.buffer,b.byteOffset,4).getUint32(0)>=16;

// Presentation name only: never pass the phone's name to local filesystem APIs.
export function mediaLabel(name) {
  if (typeof name !== 'string' || name.length > 160) return null;
  const clean = name.replace(/[\p{C}\/\\:*?"<>|]/gu, '_').trim();
  return clean && !/^\.+$/u.test(clean) ? clean : null;
}
