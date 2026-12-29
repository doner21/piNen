import { encode, id, jwtKeyFormat, unb64 } from './protocol.mjs';

export async function access(token, issuer, audience, fetchKeys = fetch, now = Date.now) {
  try {
    if (typeof token !== 'string' || token.length > 12000 || !/^[a-f0-9]{64}$/.test(audience) ||
        !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const decode = (part) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unb64(part)));
    const h = decode(parts[0]);
    if (h.alg !== 'RS256' || !/^[a-f0-9]{64}$/.test(h.kid) ||
        ['crit', 'jku', 'jwk', 'x5u', 'x5c', 'b64'].some((k) => Object.hasOwn(h, k))) return null;
    const c = decode(parts[1]);
    const current = () => Number.isSafeInteger(c.exp) && c.exp > Math.floor(now() / 1000) &&
      (c.nbf === undefined || (Number.isSafeInteger(c.nbf) && c.nbf <= Math.floor(now() / 1000)));
    if (c.iss !== issuer || c.type !== 'app' || !id(c.sub) || !Array.isArray(c.aud) ||
        !c.aud.every((aud) => typeof aud === 'string') || !c.aud.includes(audience) || !current()) return null;
    const res = await fetchKeys(`${issuer}/cdn-cgi/access/certs`, { redirect: 'manual', cf: { cacheTtl: 60 } });
    if (!res.ok) return null;
    const { keys } = await res.json();
    const matches = keys.filter((j) => j.kid === h.kid && j.kty === 'RSA' && j.use === 'sig' && j.alg === 'RS256');
    if (matches.length !== 1) return null;
    const key = await crypto.subtle.importKey('jwk', matches[0], jwtKeyFormat(), false, ['verify']);
    if (key.algorithm.modulusLength < 2048) return null;
    const ok = await crypto.subtle.verify(key.algorithm.name, key, unb64(parts[2]), encode(`${parts[0]}.${parts[1]}`));
    return ok && current() ? { sub: c.sub, exp: c.exp } : null;
  } catch { return null; }
}
