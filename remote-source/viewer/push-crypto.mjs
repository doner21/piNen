// RFC 8291 (Web Push), RFC 8188 (aes128gcm), RFC 8292 (VAPID).
// Keep key handling and provider network delivery in the publisher only.
const enc = new TextEncoder();
export const fcm = 'https://fcm.googleapis.com';
const endpointPattern = /^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[A-Za-z0-9_:-]{16,512}$/;
export const validEndpoint = x => typeof x === 'string' && endpointPattern.test(x);
export const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export function bytes(s,len) {
  if (typeof s !== 'string' || s.length !== Math.ceil(len*4/3) || !/^[a-zA-Z0-9_-]+$/.test(s)) return null;
  const parsed = Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  return parsed.length === len && b64(parsed) === s ? parsed : null;
}
export const point = x => {
  const p = bytes(x,65);
  return p?.[0] === 4 ? p : null;
};
const join = (...parts) => {
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
  let i=0;
  for (const p of parts) {out.set(p,i); i+=p.length;}
  return out;
};
export const importPeer = raw => crypto.subtle.importKey('raw',raw,{name:'ECDH',namedCurve:'P-256'},false,[]);
async function hkdf(ikm,salt,info,len) {
  const key = await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);
  return crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,len*8);
}
export async function pushBody(subscription,data,{salt=crypto.getRandomValues(new Uint8Array(16)),sender}={}) {
  const ua = point(subscription.p256dh), auth = bytes(subscription.auth,16);
  if (!ua || !auth || data.length > 1000 || salt.length !== 16) throw new Error('Invalid push encryption input');
  sender ??= await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
  const secret = await crypto.subtle.deriveBits({name:'ECDH',public:await importPeer(ua)},sender.privateKey,256);
  const ikm = await hkdf(secret,auth,join(enc.encode('WebPush: info\0'),ua,as),32);
  const cek = await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16);
  const iv = await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
  const key = await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
  const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,join(data,new Uint8Array([2])));
  return join(salt,new Uint8Array([0,0,16,0,as.length]),as,new Uint8Array(cipher));
}
export async function vapidAuthorization(env,now=Date.now()) {
  const pub = point(env.PUSH_PUBLIC_KEY), priv = bytes(env.PUSH_PRIVATE_KEY,32), sub = env.PUSH_CONTACT;
  if (!pub || !priv || typeof sub !== 'string' || sub.length>200 || !/^mailto:[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(sub)) throw new Error('Invalid push sender config');
  const key = await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',d:b64(priv),x:b64(pub.slice(1,33)),y:b64(pub.slice(33))},
    {name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const data = `${b64(enc.encode('{"typ":"JWT","alg":"ES256"}'))}.${b64(enc.encode(JSON.stringify({aud:fcm,exp:Math.floor(now/1000)+300,sub})))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(data)));
  if (sig.length !== 64) throw new Error('Invalid VAPID signature');
  return `vapid t=${data}.${b64(sig)}, k=${env.PUSH_PUBLIC_KEY}`;
}
export async function postPush(sub,data,authorization,{dial=fetch,allowed,ttl,topic}) {
  if (!validEndpoint(sub.endpoint) || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 30 || !/^[\w-]{16}$/.test(topic)) return;
  const body = await pushBody(sub,enc.encode(JSON.stringify(data)));
  if (!await allowed()) return;
  const res = await dial(sub.endpoint,{method:'POST',redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(3500),
    headers:{'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:String(ttl),Urgency:'normal',Topic:topic,Authorization:authorization},body});
  // Do not consume or disclose provider response text, endpoint, or key data.
  void res.body?.cancel().catch(()=>{});
  return res.status;
}
