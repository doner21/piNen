import { capability, exact, frame, jwtKeyFormat, newbotKind, permitText, seq, startDigest, startOwner, START_OFFER_MS, newbotPermitMs, b64, encode } from './protocol.mjs';
import { stopRelay } from './phone-stop.mjs';
import { PHONE_PERMIT_MS, PHONE_QUEUE_MS, phoneAddress, phoneInput, phoneWire, samePhone } from './phone-message.mjs';

import { NEWBOT_BODY, offers, opaque, projectInput, startInput } from './web/newbot-wire.mjs';

const resultKinds = new Set(['phone-queued','phone-want','phone-defer','phone-dropped','phone-unknown','phone-received']);
const offerMs = 5000;

// One nonpersistent request. Its text goes straight to the exact, proved PC
// socket, never into this slot, a socket attachment, or conversation storage.
export function phoneRelay({ sockets, publisher, read, write, send, authorize, grants, verifyPeer, nonce, serial, line }) {
  const stop = stopRelay({sockets,publisher,read,write,send,authorize,grants,verifyPeer,nonce});
  const granted = a => a.role === 'viewer' && a.phone === true && grants(a.sub,'send');
  const open = socket => socket?.readyState === 1;
  let pending, deadline;
  function capabilityFor(ws) {
    const a = read(ws);
    if (!open(ws) || !granted(a) || a.more) return;
    const peer = publisher();
    const selected = peer && read(peer);
    if (!selected || selected.noSend === true) {
      if (a.phoneKey) { const {phoneKey,phoneEpoch,...rest}=a; write(ws,rest); }
      send(ws,{t:'phone-cap',g:null,base:a.base,key:null}); return;
    }
    const key = a.phoneEpoch === selected.phoneEpoch && capability(a.phoneKey) ? a.phoneKey : nonce();
    if (a.phoneEpoch !== selected.phoneEpoch || (!a.phoneKey && (!pending || pending.viewer !== ws))) {
      write(ws,{...a,phoneKey:key,phoneEpoch:selected.phoneEpoch});
    }
    if (read(ws).phoneKey !== key) return; // A heartbeat cannot reissue a spent Send permit while that tab still owns the slot.
    send(ws,{t:'phone-cap',g:selected.g,base:selected.base,key});
  }
  const tell = (ws,data) => { try { if (open(ws)) send(ws,data); } catch { /* No retries. */ } };
  const sync = ws => { try { capabilityFor(ws); stop.sync(ws); } catch { /* The usual watch lifecycle owns disconnection. */ } };
  function arm(row,until) {
    clearTimeout(deadline);
    row.until = until;
    deadline = setTimeout(() => { void serial(() => expire()).catch(()=>{}); }, Math.max(0,until-Date.now()));
    deadline.unref?.();
  }
  async function expire() {
    if (pending && Date.now() >= pending.until) await finish(pending,pending.phase === 'permitted' ? 'unknown' : 'dropped',true);
  }
  async function ownerLive(row) {
    const a = read(row.viewer);
    return open(row.viewer) && granted(a) && !a.more && a.sub === row.sub && a.base === row.base &&
      await authorize({sub:row.sub,exp:Math.min(a.exp,row.exp)}) && open(row.viewer) && granted(read(row.viewer));
  }
  async function report(row, phase) {
    if (!await ownerLive(row)) return;
    const correlated = phase === 'received' && read(row.viewer).composer === true;
    tell(row.viewer,{...phoneWire('phone-status',row),phase,...(correlated ? {line:row.line ?? null} : {})});
  }
  async function finish(row,phase,abort = false) {
    if (pending !== row) return;
    pending = undefined;
    clearTimeout(deadline);
    if (abort) tell(row.peer,phoneWire('phone-cancel',row));
    await report(row,phase);
    if (await ownerLive(row)) sync(row.viewer);
  }
  async function offer(data) {
    await expire();
    if (pending || !exact(data,['sub','exp','message']) || !grants(data.sub,'send') || !phoneInput(data.message) ||
        !await authorize(data)) return false;
    const x = data.message;
    const peer = publisher();
    const selected = peer && read(peer);
    if (!selected || selected.noSend === true || selected.g !== x.g || selected.base !== x.base) return false;
    const matches = ws => {
      const a=read(ws);
      return open(ws) && granted(a) && !a.more && a.sub === data.sub && a.base === x.base && a.phoneKey === x.key &&
        a.phoneEpoch === selected.phoneEpoch;
    };
    const found = sockets().filter(matches);
    if (found.length !== 1) return false;
    const viewer = found[0];
    const row = { ...phoneWire('pending',x),sub:data.sub,exp:data.exp,viewer,peer,phase:'offered' };
    if (!await ownerLive(row) || !await verifyPeer(selected) || !matches(viewer) || publisher() !== peer) return false;
    // Consume the one-time tab permit before releasing any text to the PC.
    const { phoneKey: _spent, ...a } = read(viewer);
    write(viewer,a);
    const now = Date.now();
    row.queueUntil = Math.min(now + PHONE_QUEUE_MS,Math.min(a.exp,row.exp)*1000);
    if (row.queueUntil <= now) { sync(viewer); return false; }
    pending = row;
    arm(row,Math.min(row.queueUntil,now+offerMs));
    try { send(peer,{...phoneWire('phone-offer',row),text:x.text,remainingMs:row.queueUntil-now}); return true; }
    catch { await finish(row,'unknown',true); return false; }
  }
  async function receive(peer,x) {
    const address = ['t','g','base','id'];
    if (!resultKinds.has(x?.t) || !phoneAddress(x) || (!exact(x,address) &&
        !(x.t === 'phone-received' && exact(x,[...address,'line']) && seq(x.line)))) return false;
    await expire();
    const row = pending;
    if (!row || peer !== row.peer || !samePhone(row,x) || publisher() !== peer) {
      if (x.t === 'phone-want') tell(peer,{...phoneWire('phone-permit',x),remainingMs:null});
      return true; // A stale receipt never affects a new row or watch frame.
    }
    if (x.t === 'phone-queued' && row.phase === 'offered') {
      row.phase = 'queued';
      arm(row,row.queueUntil);
      await report(row,'sent');
    } else if (x.t === 'phone-want' && row.phase === 'queued') {
      const allowed = await ownerLive(row) && await verifyPeer(read(peer)) && publisher() === peer;
      const now = Date.now(), until = Math.min(row.queueUntil,now+PHONE_PERMIT_MS);
      if (!allowed || until <= now) {
        tell(peer,{...phoneWire('phone-permit',row),remainingMs:null});
        await finish(row,'dropped');
      } else {
        row.phase = 'permitted';
        arm(row,until);
        tell(peer,{...phoneWire('phone-permit',row),remainingMs:until-now});
      }
    } else if (x.t === 'phone-defer' && row.phase === 'permitted') {
      // Pi did not admit this attempt. Keep the original queue/Access bound;
      // the next readiness edge needs its own current grant check.
      row.phase = 'queued';
      arm(row,row.queueUntil);
    } else if (x.t === 'phone-received' && row.phase === 'permitted') {
      row.line = x.line === undefined ? null : line(x.line);
      await finish(row,'received');
    }
    else if (x.t === 'phone-dropped') await finish(row,'dropped'); // PC refused before handing off to Pi.
    else if (x.t === 'phone-unknown' && row.phase === 'permitted') await finish(row,'unknown');
    return true;
  }
  async function lost(socket) {
    stop.lost(socket);
    const row = pending;
    if (!row || (socket && row.viewer !== socket && row.peer !== socket)) return;
    await finish(row,row.phase === 'permitted' ? 'unknown' : 'dropped',true);
  }
  return Object.freeze({offer,receive,lost,sync,stop});
}

// PC-scoped variant of offer/want/permit. It never stores instruction text in
// attachments/SQLite, and doesn't wait for the PC inside the DO serial lane.
export function startRelay({env,read,send,publisher,verifyPeer,enroll,confirm,spend,serial,nonce}) {
  let pending, timer, key;
  const fresh = row => startOwner(env,row.sub) && seq(row.exp) && row.exp*1000 > Date.now();
  function finish(code,data) {
    const row = pending;
    pending = undefined;
    clearTimeout(timer);
    row?.resolve({code,data,...(code === 201 && row.kind === 'start' ? {receipt:`${row.id}:${row.bot}`} : {})});
  }
  function expire() {
    if (pending && Date.now() >= pending.until) finish(pending.permitted && pending.kind === 'start' ? 504 : 503);
  }
  function arm(row,until) {
    clearTimeout(timer);
    row.until = until;
    timer = setTimeout(()=>{ void serial(expire).catch(()=>{}); },Math.max(1,until-Date.now()));
  }
  const wire = (t,row) => ({t,kind:row.kind,g:row.g,id:row.id,nonce:row.nonce});
  async function offer(pc,kind,raw) {
    expire();
    const x = frame(raw,NEWBOT_BODY+512);
    if (!newbotKind(kind) || !exact(x,['sub','exp','data']) || !fresh(x) || x.data?.pc !== pc ||
        !(kind === 'start' ? startInput(x.data) : projectInput(x.data))) return {code:403};
    if (pending) return {code:429};
    const peer = publisher();
    if (!peer || !await verifyPeer(read(peer)) || publisher() !== peer) return {code:503};
    // Import the dedicated Worker-only signing key before offering anything.
    key ??= await crypto.subtle.importKey('jwk',JSON.parse(env.NEWBOT_SIGNING_JWK),jwtKeyFormat(),false,['sign']);
    if (key.algorithm.modulusLength !== 2048 || !fresh(x)) return {code:503};
    const digest = await startDigest(kind,x.data);
    if (kind === 'start' && !spend(x.data.id)) return {code:409};
    const row = {kind,pc,sub:x.sub,exp:x.exp,id:x.data.id ?? crypto.randomUUID(),g:read(peer).g,peer,
      nonce:nonce(),digest,name:x.data.name,permitted:false};
    const result = new Promise(resolve=>{ row.resolve = resolve; });
    pending = row;
    arm(row,Math.min(Date.now()+START_OFFER_MS,row.exp*1000));
    try { send(peer,{...wire('newbot-offer',row),data:x.data}); } catch { finish(503); }
    return {result};
  }
  async function receive(peer,x) {
    expire();
    const row = pending;
    const fields = ['t','kind','g','id','nonce'];
    if (!opaque(x?.id) || !opaque(x.g) || !capability(x.nonce) || !newbotKind(x.kind)) return false;
    if (!row || peer !== row.peer || row.g !== x.g || row.id !== x.id || row.nonce !== x.nonce || row.kind !== x.kind) return true;
    if (x.t === 'newbot-result' && exact(x,[...fields,'status','data'])) {
      if (!fresh(row)) { finish(row.permitted && row.kind === 'start' ? 504 : 403); return true; }
      if (x.status === 'refused' && x.data === null) finish(422);
      else if (x.status === 'limited' && x.data === null) finish(429);
      else if (row.permitted && x.status === 'unknown' && x.data === null) finish(504);
      else if (row.permitted && x.status === 'ok' && row.kind === 'projects' && offers(x.data)) finish(200,x.data);
      else if (row.permitted && x.status === 'ok' && row.kind === 'start' && x.data === null) {
        try {
          const ok = await confirm({pc:row.pc,spki:read(peer).spki,bot:row.bot,sub:row.sub});
          if (ok && fresh(row)) finish(201,{bot:row.bot});
          else finish(504);
        } catch { finish(504); }
      }
      else return false;
      return true;
    }
    if (x.t !== 'newbot-want' || !exact(x,[...fields,'digest']) || row.permitted || x.digest !== row.digest) return false;
    const allowed = async () => fresh(row) && Date.now() < row.until && publisher() === peer && await verifyPeer(read(peer)) &&
      Date.now() < row.until && fresh(row) && publisher() === peer;
    if (!await allowed()) { finish(403); return true; }
    // Keep the original short offer admission check. Only the signed
    // completion deadline grows for a start; Access can still shorten it.
    const exp = Math.min(Date.now()+newbotPermitMs(row.kind),row.exp*1000);
    row.bot = row.kind === 'start' ? `bot-${crypto.randomUUID()}` : null;
    const permit = {...wire('newbot-permit',row),issuer:env.PUBLISH_ORIGIN,sub:row.sub,pc:row.pc,digest:row.digest,exp,bot:row.bot};
    try {
      if (row.bot) await enroll({pc:row.pc,spki:read(peer).spki,bot:row.bot,name:row.name,sub:row.sub});
      const sig = b64(await crypto.subtle.sign(key.algorithm.name,key,encode(permitText(permit))));
      if (!await allowed() || exp <= Date.now()) { finish(503); return true; }
      row.permitted = true;
      arm(row,exp);
      send(peer,{...permit,sig});
    } catch { finish(row.permitted && row.kind === 'start' ? 504 : 503); }
    return true;
  }
  function lost(peer) {
    if (pending?.peer === peer) finish(pending.permitted && pending.kind === 'start' ? 504 : 503);
  }
  return Object.freeze({offer,receive,lost});
}
