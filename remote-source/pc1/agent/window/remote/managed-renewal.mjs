import { capability, epoch, frame, id, proofText, PROOF_MS, seq } from './protocol.mjs';
import { canonicalPath, publisherOrigin } from './gate.mjs';
import { opaque } from './web/newbot-wire.mjs';

// No launch, select, ready or initial proof after transfer. This guard only
// renews the one already admitted publisher, within its original generation.
export function managedRenewal({origin,bot,device,generation,nonce,base,cap},current,sign) {
  if (!publisherOrigin(origin) || !id(bot) || !id(device) || !opaque(generation) ||
      !capability(nonce) || !epoch(base) || !capability(cap)) throw new Error('Managed renewal unavailable');
  const used=new Set([nonce]);
  return async (method,value)=>{
    if (!current()) throw new Error('Managed renewal unavailable');
    if (method === 'release' && value === generation) return true;
    const x = method === 'sign' ? frame(value,1024) : null;
    // The relay checks its absolute challenge on this exact connection.
    // Locally bound signing time and never sign a consumed nonce again.
    const signBy=performance.now()+PROOF_MS;
    if (!Array.isArray(x) || x.length !== 9 || x[0] !== 'pinen-publish-v3' || x[1] !== origin || x[2] !== bot ||
        x[3] !== device || x[4] !== generation || !capability(x[5]) || used.has(x[5]) || used.size>=32768 || !seq(x[6]) || x[7] !== base || x[8] !== cap ||
        value !== proofText(origin,bot,device,generation,x[5],x[6],base,cap,false)) throw new Error('Managed renewal unavailable');
    used.add(x[5]);
    const signature = await sign(value);
    if (!current() || performance.now() >= signBy) throw new Error('Managed renewal unavailable');
    return signature;
  };
}

export function validLeaseRoute(route) {
  return opaque(route?.window) && canonicalPath(route.directory,'directory');
}
