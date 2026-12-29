import { capability, exact, frame, jwtKeyFormat, newbotKind, permitText, seq, startDigest, startOwner, startControls, START_OFFER_MS, newbotPermitMs, b64, encode } from './protocol.mjs';
import { stopRelay } from './phone-stop.mjs';
import { safeFailure } from './start-status.mjs';
import { needsLongText, PHONE_PERMIT_MS, PHONE_QUEUE_MS, phoneAddress, phoneCatalog, phoneInput, phonePayload, phoneWire, samePhone } from './phone-message.mjs';
import { NEWBOT_BODY, offers, opaque, projectInput, startInput } from './web/newbot-wire.mjs';
import { ONE_FILE_BYTES, needsOneFile } from './web/one-send-wire.mjs';
import { commandResult } from './web/phone-command-wire.mjs';

const resultKinds = new Set(['phone-queued','phone-want','phone-defer','phone-dropped','phone-unknown','phone-received',
  'phone-command-started','phone-command-result']);
const offerMs = 5000;

// One nonpersistent Send slot. Text and command arguments go straight to
// the proved PC, never into the slot, attachments, or conversation storage.
export function phoneRelay({ sockets, publisher, read, write, send, authorize, grants, commands = ()=>false, media = ()=>false, oneFile = ()=>false, verifyPeer, nonce, serial, line }) {
  const stop = stopRelay({sockets,publisher,read,write,send,authorize,grants,verifyPeer,nonce});
  const granted = a => a.role === 'viewer' && a.phone === true && grants(a.sub,'send');
  const open = socket => socket?.readyState === 1;
  let pending, deadline;
  function capabilityFor(ws) {
    const a = read(ws);
    if (!open(ws) || a.role !== 'viewer' || !a.phone || a.more) return;
    const peer = publisher();
    const selected = peer && read(peer);
    if (!granted(a) || !selected || selected.noSend === true) {
      if (a.phoneEpoch) { const {phoneKey,phoneEpoch,catalog,...rest}=a; write(ws,rest); }
      send(ws,{t:'phone-cap',g:null,base:a.base,key:null}); return;
    }
    const key = a.phoneEpoch === selected.phoneEpoch && capability(a.phoneKey) ? a.phoneKey : nonce();
    if (a.phoneEpoch !== selected.phoneEpoch || (!a.phoneKey && (!pending || pending.viewer !== ws))) {
      const {catalog,...rest} = a;
      write(ws,{...rest,phoneKey:key,phoneEpoch:selected.phoneEpoch});
    }
    if (read(ws).phoneKey !== key) return; // A heartbeat cannot reissue a spent Send permit while that tab still owns the slot.
    send(ws,{t:'phone-cap',g:selected.g,base:selected.base,key,...(a.instant?{instant:true}:{})});
    // Old tabs already ignore unrecognized attachment control encodings.
    for(const kind of ['image','file'])if(media(a,selected,kind)){
      const frame={t:'attachment-one-send',g:selected.g,base:selected.base,kind};
      send(ws,frame);
      if(kind==='file'&&oneFile(selected))send(ws,{...frame,max:ONE_FILE_BYTES});
    }
  }
  const tell = (ws,data) => { try { if (open(ws)) send(ws,data); } catch { /* No retries. */ } };
  const sync = ws => { try { capabilityFor(ws); stop.sync(ws); } catch { /* The usual watch lifecycle owns disconnection. */ } };
  const catalogLive = (a,selected) => granted(a) && !a.more && a.exp*1000 > Date.now() && a.base === selected.base &&
    a.phoneEpoch === selected.phoneEpoch && capability(a.phoneKey);
  async function catalog(ws,x) {
    if (!phoneCatalog(x,'key')) return;
    const peer = publisher(), selected = peer && read(peer), a = read(ws);
    if (!selected || selected.noSend || selected.g !== x.g || selected.base !== x.base || !catalogLive(a,selected) || a.phoneKey !== x.key) return;
    const request = {...phoneWire('phone-catalog',x),page:x.page};
    if (!selected.launchCommands || !commands(a.sub)) {
      tell(ws,{...request,data:x.page === null ? [] : {models:[],more:false}});
      return;
    }
    if (a.catalog?.until > Date.now() || !await verifyPeer(selected) || publisher() !== peer || !open(ws)) return;
    // One outstanding page per tab. The requester's Send key never goes to the PC.
    write(ws,{...a,catalog:{id:x.id,page:x.page,until:Date.now()+offerMs}});
    tell(peer,request);
  }
  async function catalogReply(peer,x) {
    if (!phoneCatalog(x,'data') || publisher() !== peer) return false;
    if (read(peer).launchCommands !== true) return true; // Ignore catalogs from old publisher children.
    const selected = read(peer);
    const matches = ws => {
      const a = read(ws);
      return open(ws) && commands(a.sub) && catalogLive(a,selected) && a.catalog?.id === x.id && a.catalog.page === x.page && a.catalog.until > Date.now();
    };
    const tabs = sockets().filter(matches);
    if (tabs.length === 1 && await authorize(read(tabs[0])) && matches(tabs[0]) && publisher() === peer) {
      const {catalog,...rest} = read(tabs[0]);
      write(tabs[0],rest);
      tell(tabs[0],x);
    }
    return true;
  }
  function arm(row,until) {
    clearTimeout(deadline);
    row.until = until;
    deadline = setTimeout(() => { void serial(() => expire()).catch(()=>{}); }, Math.max(0,until-Date.now()));
    deadline.unref?.();
  }
  async function expire() {
    if (pending && Date.now() >= pending.until) await finish(pending,['permitted','running'].includes(pending.phase) ? 'unknown' : 'dropped',true);
  }
  async function ownerLive(row) {
    const a = read(row.viewer);
    return open(row.viewer) && granted(a) && !a.more && a.sub === row.sub && a.base === row.base &&
      await authorize({sub:row.sub,exp:Math.min(a.exp,row.exp)}) && open(row.viewer) && granted(read(row.viewer));
  }
  async function report(row, phase) {
    if (!await ownerLive(row)) return;
    const correlated = phase === 'received' && read(row.viewer).composer === true;
    const status = {...phoneWire('phone-status',row),phase,...(correlated ? {line:row.line ?? null} : {}),
      ...(phase === 'command' ? {result:row.result} : {})};
    if (phase === 'command' && Object.hasOwn(row.result,'reason')) {
      // Old tabs ignore the extended receipt. New tabs finish on it and
      // ignore the legacy receipt below. This is one execution, two encodings.
      tell(row.viewer,status);
      tell(row.viewer,{...status,result:{name:'/compact',ok:false}});
    } else tell(row.viewer,status);
  }
  // Only a bounded, text-free receipt for the exact proved publisher epoch.
  // A missing result never authorizes another offer or implies a refusal.
  const receipts=new Map();
  function remember(row,phase){
    if(!row.instant)return;
    receipts.set(row.id,{sub:row.sub,g:row.g,base:row.base,epoch:row.epoch,until:Math.min(row.exp*1000,Date.now()+360000),phase,line:row.line??null});
    if(receipts.size>256)receipts.delete(receipts.keys().next().value);
  }
  async function check(ws,m){
    const a=read(ws),peer=publisher(),pc=peer&&read(peer);
    if(!exact(m,['id','base','g'])||!phoneAddress(m)||!pc||pc.g!==m.g||pc.base!==m.base||!granted(a)||a.more||!a.instant||a.base!==m.base||
       !await authorize(a)||!await verifyPeer(pc)||publisher()!==peer||!granted(read(ws)))return;
    const r=receipts.get(m.id);
    if(!r||r.sub!==a.sub||r.g!==m.g||r.base!==m.base||r.epoch!==pc.phoneEpoch||r.until<=Date.now())return;
    tell(ws,{...phoneWire('phone-status',m),phase:r.phase,...(r.phase==='received'?{line:r.line}:{})});
  }
  async function instant(ws,m,arrival){
    const a=read(ws);
    if(receipts.has(m.id))return check(ws,{id:m.id,g:m.g,base:m.base});
    if(pending?.id===m.id)return;
    const ok=await offer({sub:a.sub,exp:a.exp,message:m},ws,arrival);
    if(!ok&&!receipts.has(m.id)&&granted(read(ws))){
      tell(ws,{...phoneWire('phone-status',m),phase:'dropped'});sync(ws);
    }
    return ok;
  }
  async function finish(row,phase,abort = false) {
    if (pending !== row) return;
    pending = undefined;
    clearTimeout(deadline);
    remember(row,phase);
    if (abort) tell(row.peer,phoneWire('phone-cancel',row));
    await report(row,phase);
    if (await ownerLive(row)) sync(row.viewer);
  }
  async function offer(data,sender,arrival) {
    await expire();
    if (pending || !exact(data,['sub','exp','message']) || !grants(data.sub,'send') || !phoneInput(data.message) ||
        !await authorize(data)) return false;
    const x = data.message;
    const peer = publisher();
    const selected = peer && read(peer);
    if (!selected || (needsLongText(x)&&selected.longText!==true) || selected.noSend === true || (x.command && (!selected.launchCommands || !commands(data.sub))) || selected.g !== x.g || selected.base !== x.base) return false;
    const matches = ws => {
      const a=read(ws);
      return open(ws) && granted(a) && !a.more && a.sub === data.sub && a.base === x.base && a.phoneKey === x.key &&
        a.phoneEpoch === selected.phoneEpoch && (!x.attachment || (media(a,selected,x.attachment.kind)&&(!needsOneFile(x.attachment)||oneFile(selected))));
    };
    const found = sockets().filter(matches);
    if (found.length !== 1) return false;
    const viewer = found[0];
    if(sender&&sender!==viewer)return false;
    const row = { ...phoneWire('pending',x),sub:data.sub,exp:data.exp,viewer,peer,phase:'offered',command:x.command?.name,mediaKind:x.attachment?.kind,large:needsOneFile(x.attachment) };
    if(sender){row.instant=true;row.epoch=selected.phoneEpoch;}
    if (!await ownerLive(row) || !await verifyPeer(selected) || !matches(viewer) || publisher() !== peer) return false;
    // Consume the one-time tab permit before releasing any text to the PC.
    const { phoneKey: _spent, catalog: _catalog, ...a } = read(viewer);
    write(viewer,a);
    const now = Date.now();
    row.queueUntil = Math.min(now + PHONE_QUEUE_MS,Math.min(a.exp,row.exp)*1000);
    if (row.queueUntil <= now) { sync(viewer); return false; }
    pending = row;
    if(sender){row.arrival=arrival;row.forward=performance.now();}
    arm(row,Math.min(row.queueUntil,now+offerMs));
    try { send(peer,{...phoneWire('phone-offer',row),...phonePayload(x),remainingMs:row.queueUntil-now}); return true; }
    catch { await finish(row,'unknown',true); return false; }
  }
  async function receive(peer,x) {
    const address = ['t','g','base','id'];
    if (!resultKinds.has(x?.t) || !phoneAddress(x)) return false;
    const measured=x.t==='phone-received'&&Number.isSafeInteger(x.pcMs)&&x.pcMs>=0&&x.pcMs<=300000;
    const fields=measured?[...address,'pcMs']:address;
    if (x.t === 'phone-command-result' ? !exact(x,[...address,'result']) || !commandResult(x.result) :
        !exact(x,fields) && !(x.t === 'phone-received' && exact(x,[...fields,'line']) && seq(x.line))) return false;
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
      const allowed = await ownerLive(row) && await verifyPeer(read(peer)) && publisher() === peer &&
        (!row.command || (read(peer).launchCommands === true && commands(row.sub))) &&
        (!row.mediaKind || (media(read(row.viewer),read(peer),row.mediaKind)&&(!row.large||oneFile(read(peer)))));
      const now = Date.now(), until = Math.min(row.queueUntil,now+PHONE_PERMIT_MS);
      if (!allowed || until <= now) {
        tell(peer,{...phoneWire('phone-permit',row),remainingMs:null});
        await finish(row,'dropped');
      } else {
        row.phase = 'permitted';
        arm(row,until);
        tell(peer,{...phoneWire('phone-permit',row),remainingMs:until-now});
      }
    } else if (x.t === 'phone-command-started' && row.command && row.phase === 'permitted') {
      row.phase = 'running';
      arm(row,row.queueUntil);
    } else if (x.t === 'phone-command-result' && row.command === x.result.name && row.phase === 'running') {
      row.result = x.result;
      await finish(row,'command');
    } else if (x.t === 'phone-defer' && !row.command && row.phase === 'permitted') {
      // Pi did not admit this attempt. Keep the original queue/Access bound;
      // the next readiness edge needs its own current grant check.
      row.phase = 'queued';
      arm(row,row.queueUntil);
    } else if (x.t === 'phone-received' && !row.command && row.phase === 'permitted') {
      if(row.instant&&measured)console.log({publisherMs:Math.round(row.forward-row.arrival),pcRoundTripMs:Math.round(performance.now()-row.forward),hostThroughAcceptanceMs:x.pcMs});
      row.line = x.line === undefined ? null : line(x.line);
      await finish(row,'received');
    }
    else if (x.t === 'phone-dropped') await finish(row,'dropped'); // PC refused before handing off to Pi.
    else if (x.t === 'phone-unknown' && ['offered','permitted','running'].includes(row.phase)) await finish(row,'unknown');
    return true;
  }
  async function lost(socket) {
    stop.lost(socket);
    const row = pending;
    if (!row || (socket && row.viewer !== socket && row.peer !== socket)) return;
    await finish(row,['permitted','running'].includes(row.phase) ? 'unknown' : 'dropped',true);
  }
  return Object.freeze({offer,instant,check,receive,lost,sync,stop,catalog,catalogReply});
}

// PC-scoped variant of offer/want/permit. It never stores instruction text in
// attachments/SQLite, and doesn't wait for the PC inside the DO serial lane.
// Optional diagnostic on the existing authenticated instant watch. Rebuild
// the log from a fixed list, never from client-selected fields or raw input.
export function startScreen(raw){
  const x=frame(raw,192),fields=['tapToRowMs','requestMs','receiptMs','openMs','writableMs'];
  if(x?.firstEnabledSendMs!==undefined)fields.push('firstEnabledSendMs');
  if(!exact(x,['t',...fields])||x.t!=='screen-ms')return;
  let prior=0;
  const result={};
  for(const name of fields){
    const v=x[name];
    if(!Number.isSafeInteger(v)||v<prior||v>600000)return;
    prior=result[name]=v;
  }
  return result;
}
// These samples are not deadlines. A missing sample drops the observation.
function startSample() {
  try { return performance.now(); } catch { return undefined; }
}
function reportCommit(permit,at) {
  try {
    const end=startSample();
    if (![permit,at,end].every(Number.isFinite) || permit>at || at>end) return;
    const permitToCommitMs=Math.round(end-permit),assignmentCommitMs=Math.round(end-at);
    setTimeout(()=>{
      try { console.log({permitToCommitMs,assignmentCommitMs}); } catch {}
    },0);
  } catch { /* Already resolved. No telemetry fallback. */ }
}
export function startRelay({env,read,send,publisher,verifyPeer,enroll,confirm,spend,remember,recent,rememberRecent,recordFailure,serial,nonce}) {
  let pending, timer, key;
  const fresh = row => startOwner(env,row.sub) && seq(row.exp) && row.exp*1000 > Date.now();
  function finish(code,data,reason) {
    const row = pending;
    pending = undefined;
    clearTimeout(timer);
    row?.resolve({code,data,...(code===422 && safeFailure(reason) ? {reason}:{}),...(code === 201 && row.kind === 'start' ? {receipt:`${row.id}:${row.bot}`} : {})});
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
  async function offer(pc,kind,raw,wantsRow=false,afterStart=null) {
    expire();
    const x = frame(raw,NEWBOT_BODY+512);
    if (!newbotKind(kind) || !exact(x,['sub','exp','data']) || !fresh(x) || x.data?.pc !== pc ||
        !(kind === 'start' ? startInput(x.data) : projectInput(x.data))) return {code:403};
    if(kind==='start'&&x.data.project.root&&pc!=='pc1')return {code:403};
    if (pending) {
      const row=pending;
      if(wantsRow && row.kind==='start' && row.pc===pc && row.sub===x.sub && fresh(row) &&
         Date.now()<row.until && publisher()===row.peer && await verifyPeer(read(row.peer)) &&
         pending===row && publisher()===row.peer && Date.now()<row.until && fresh(x) && fresh(row))return {code:202,startRow:row.id};
      return {code:429};
    }
    if(wantsRow && recent){
      const startRow=await recent(pc,x.sub,x.exp);
      // A new explicit form may acknowledge this exact completed receipt.
      // Never exempt a pending launch, a different receipt or the same ID.
      if(startRow && fresh(x) && !(opaque(afterStart)&&startRow===afterStart&&x.data.id!==startRow))return {code:202,startRow};
    }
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
      if (x.status === 'refused' && row.kind === 'start' && safeFailure(x.data)) {
        if (publisher()!==peer || !await verifyPeer(read(peer)) || publisher()!==peer || pending!==row ||
            !fresh(row) || Date.now()>=row.until) {
          if(pending===row)finish(row.permitted?504:503);
          return true;
        }
        if(row.permitted)try{recordFailure?.(row.id,row.sub,x.data);}catch{/* Original response remains authoritative. */}
        finish(422,undefined,x.data);
      }
      else if (x.status === 'refused' && x.data === null) finish(422);
      else if (x.status === 'limited' && x.data === null) finish(429);
      else if (row.permitted && x.status === 'unknown' && x.data === null) finish(504);
      else if (row.permitted && x.status === 'ok' && row.kind === 'projects' && offers(x.data)) {
        const current=await verifyPeer(read(peer));
        if(pending!==row)return true;
        if(!current||publisher()!==peer||!fresh(row)||Date.now()>=row.until)finish(503);
        else finish(200,x.data);
      }
      else if (row.permitted && x.status === 'ok' && row.kind === 'start' && x.data === null) {
        const at=startSample();
        try {
          const current=await verifyPeer(read(peer));
          if(pending!==row)return true;
          if(!current||row.controls&&!current.chat||publisher()!==peer||!fresh(row)||Date.now()>=row.until){finish(504);return true;}
          const ok = await confirm({pc:row.pc,spki:read(peer).spki,pcEpoch:read(peer).pcEpoch,bot:row.bot,sub:row.sub,controls:row.controls,commands:row.commands});
          if (!ok || !fresh(row)) { finish(504); return true; }
        } catch { finish(504); return true; }
        try{rememberRecent?.(row.sub,row.id);}catch{/* The ordinary confirmed receipt remains valid. */}
        finish(201,{bot:row.bot});
        reportCommit(row.permitAt,at);
      }
      else return false;
      return true;
    }
    if (x.t !== 'newbot-want' || !exact(x,[...fields,'digest']) || row.permitted || x.digest !== row.digest) return false;
    let policy;
    const allowed = async () => fresh(row) && Date.now() < row.until && publisher() === peer && (policy=await verifyPeer(read(peer))) &&
      (!row.controls||policy.chat)&&pending===row&&Date.now() < row.until && fresh(row) && publisher() === peer;
    if (!await allowed()) { finish(403); return true; }
    // Keep the original short offer admission check. Only the signed
    // completion deadline grows for a start; Access can still shorten it.
    const issued = Date.now(), exp = Math.min(issued+newbotPermitMs(row.kind),row.exp*1000);
    row.bot = row.kind === 'start' ? `bot-${crypto.randomUUID()}` : null;
    row.controls = row.bot && policy.chat && env.NEWBOT_CONTROLS_PC === 'pc1' ? startControls : undefined;
    row.commands = !!row.controls && env.NEWBOT_COMMANDS === '1';
    const permit = {...wire('newbot-permit',row),issuer:env.PUBLISH_ORIGIN,sub:row.sub,pc:row.pc,digest:row.digest,exp,remainingMs:exp-issued,bot:row.bot,
      ...(row.controls ? {controls:row.controls,...(env.NEWBOT_QUESTIONS==='1' ? {questions:true} : {}),
        ...(row.commands ? {commands:true} : {})} : {})};
    try {
      if (row.bot) await enroll({pc:row.pc,spki:read(peer).spki,pcEpoch:read(peer).pcEpoch,bot:row.bot,name:row.name,sub:row.sub});
      const sig = b64(await crypto.subtle.sign(key.algorithm.name,key,encode(permitText(permit))));
      if (!await allowed() || exp <= Date.now()) { finish(503); return true; }
      if (row.bot && remember && !remember({id:row.id,sub:row.sub,bot:row.bot,spki:read(peer).spki,exp})) {
        finish(503); return true;
      }
      row.permitted = true;
      arm(row,exp);
      send(peer,{...permit,sig});
    } catch { finish(row.permitted && row.kind === 'start' ? 504 : 503); return true; }
    if (row.kind === 'start') row.permitAt=startSample();
    return true;
  }
  function lost(peer) {
    if (pending?.peer === peer) finish(pending.permitted && pending.kind === 'start' ? 504 : 503);
  }
  return Object.freeze({offer,receive,lost});
}
