import { capability, exact, id } from './protocol.mjs';
import { PHONE_PERMIT_MS, phoneAddress, phoneWire, samePhone } from './phone-message.mjs';

export function stopInput(x) {
  return exact(x,['g','base','id','key']) && phoneAddress(x) && capability(x.key);
}
export function stopFrame(x,type) {
  return x?.t === type && exact(x,['t','g','base','id']) && phoneAddress(x);
}
export function stopPermit(x) {
  return x?.t === 'phone-stop-permit' && exact(x,['t','g','base','id','remainingMs']) && phoneAddress(x) &&
    (x.remainingMs === null || (Number.isSafeInteger(x.remainingMs) && x.remainingMs > 0 && x.remainingMs <= PHONE_PERMIT_MS));
}
export function stopState(x) {
  return stopFrame(x,'phone-stop-active') || (x?.t === 'phone-stop-idle' && exact(x,['t','g','base']) &&
    id(x.g) && Number.isSafeInteger(x.base) && x.base >= 0);
}

// Separate from the text queue. The PC remembers the exact run/signal, not
// merely whether the window happens to be busy when the permit arrives.
export function phoneStop({ active, notify, now = () => performance.now(), nextId = () => crypto.randomUUID() }) {
  let run, turn, request;
  // A lost link or local work invalidates the announcement and any
  // pending permit without forgetting the local run.
  function suspend(announce = false) {
    const old = turn;
    turn = request = undefined;
    if (old && announce) notify('phone-stop-idle',old);
  }
  function clear(announce = false) {
    run = undefined;
    suspend(announce);
  }
  function eligible({ctx,signal}) {
    try {
      return active() && ctx.isIdle() === false && ctx.hasPendingMessages() === false && ctx.ui.getEditorText() === '' &&
        ctx.signal === signal && !signal.aborted;
    } catch { return false; }
  }
  function resume() {
    if (!run || turn || !eligible(run)) return;
    const expected = turn = { ...run,id:nextId() };
    if (!notify('phone-stop-active',expected)) suspend();
  }
  return Object.freeze({
    start(ctx) {
      clear(true);
      const signal = ctx.signal;
      if (!signal || typeof ctx.abort !== 'function') return;
      run = {ctx,signal};
      resume();
    },
    clear, suspend, resume,
    offer(x) {
      const expected = turn;
      if (!expected || request || x.id !== expected.id) return false;
      // Relay has spent this offer. Withdraw it and discard any permission;
      // resume can only advertise a new ID for a separate tap.
      if (!eligible(expected)) { suspend(true); return false; }
      request = { expected, address:x, at:now() };
      if (!notify('phone-stop-want',x)) { clear(); return false; }
      return true;
    },
    permit(x) {
      const row = request;
      if (!row || !samePhone(row.address,x)) return;
      const { expected, at } = row;
      // A denied or expired request spends this offer, not the run. Only a
      // fresh tap can stop it after resume checks the same run and signal.
      if (x.remainingMs === null || !eligible(expected) || !(now() < at+x.remainingMs)) return suspend(true);
      // Consume before invoking the context. Never replay, even on failure.
      clear();
      try { expected.ctx.abort(); }
      finally { notify('phone-stop-idle',expected); }
    },
  });
}

// Capability and request are scoped to the exact live viewer and proved PC
// socket; nothing is appended to conversation history or the Send queue.
export function stopRelay({sockets,publisher,read,write,send,authorize,grants,verifyPeer,nonce}) {
  let pending;
  const open = ws => ws?.readyState === 1;
  const grant = a => a.role === 'viewer' && a.composer === true && !a.more && grants(a.sub,'stop') && (a.stop === true || a.phone === true);
  function sync(ws, peer = publisher()) {
    try {
      const a = read(ws);
      if (!open(ws) || !grant(a)) return;
      const p = peer && read(peer);
      const turn = p?.stopTurn && !p.stopSpent && p.base === a.base;
      if (!turn && !a.stopKey) return;
      const key = turn && a.stopTurn === p.stopTurn && a.stopEpoch === p.phoneEpoch && capability(a.stopKey) ? a.stopKey : turn ? nonce() : null;
      const {stopKey,stopTurn,stopEpoch,...rest} = a;
      if (key !== stopKey) write(ws,key ? {...rest,stopKey:key,stopTurn:p.stopTurn,stopEpoch:p.phoneEpoch} : rest);
      send(ws,{t:'phone-stop-cap',g:p?.g ?? null,base:a.base,id:key ? p.stopTurn : null,key});
    } catch { /* No retry. */ }
  }
  async function announce(peer,x) {
    const a = read(peer);
    if (peer !== publisher() || a.stop !== true || !stopState(x)) return false;
    const {stopTurn,stopSpent,...rest} = a;
    if (x.t === 'phone-stop-active' && x.id === stopTurn) return true;
    pending = undefined;
    write(peer,x.t === 'phone-stop-active' ? {...rest,stopTurn:x.id} : rest);
    for (const ws of sockets()) {
      const viewer = read(ws);
      if (open(ws) && grant(viewer) && await authorize(viewer)) sync(ws,peer);
    }
    return true;
  }
  async function offer(data) {
    const {sub,exp,message:x} = data;
    if (!stopInput(x) || !grants(sub,'stop') || !await authorize(data)) return false;
    const peer = publisher(), p = peer && read(peer);
    if (!p || p.stop !== true || p.stopSpent || p.stopTurn !== x.id || p.g !== x.g || p.base !== x.base) return false;
    const matches = ws => {
      const a = read(ws);
      return open(ws) && grant(a) && a.sub === sub && a.base === p.base && a.stopTurn === x.id &&
        a.stopEpoch === p.phoneEpoch && a.stopKey === x.key;
    };
    const found = sockets().filter(matches);
    if (found.length !== 1) return false;
    const viewer = found[0], v = read(viewer);
    if (!await authorize({sub,exp:Math.min(exp,v.exp)}) || !await verifyPeer(p) || !matches(viewer) || peer !== publisher()) return false;
    const until = Math.min(Date.now()+PHONE_PERMIT_MS,exp*1000,v.exp*1000);
    if (until <= Date.now()) return false;
    write(peer,{...p,stopSpent:true});
    pending = {...phoneWire('pending',x),peer,viewer,sub,until};
    try { send(peer,phoneWire('phone-stop-offer',x)); return true; }
    catch { pending = undefined; return false; }
  }
  async function want(peer,x) {
    if (!stopFrame(x,'phone-stop-want')) return false;
    const row = pending;
    let remainingMs = null;
    if (row && peer === row.peer && samePhone(x,row)) {
      pending = undefined; // Consume before any asynchronous authority checks.
      const v = read(row.viewer);
      if (open(row.viewer) && grant(v) && v.sub === row.sub && v.base === row.base &&
          await authorize({sub:v.sub,exp:v.exp}) && await verifyPeer(read(peer)) && peer === publisher() &&
          read(peer).stopTurn === row.id && open(row.viewer)) {
        const left = row.until-Date.now();
        if (left > 0 && left <= PHONE_PERMIT_MS) remainingMs = left;
      }
    }
    try { if (open(peer)) send(peer,{...phoneWire('phone-stop-permit',x),remainingMs}); } catch {}
    return true;
  }
  function lost(ws) { if (pending && (!ws || pending.peer === ws || pending.viewer === ws)) pending = undefined; }
  return {sync,announce,offer,want,lost};
}
