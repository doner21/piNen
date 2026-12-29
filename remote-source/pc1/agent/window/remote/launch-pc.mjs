import { createPublicKey, verify } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { publisherOrigin } from './gate.mjs';
import {pinFeature} from './feature-switch.mjs';
import {registryClient} from './registry-client.mjs';
import {counterMs,deadline as permitEnd} from './window-chat-local.mjs';
import {completionEnd} from './lifecycle-wire.mjs';
import { launchProjects } from './launch-projects.mjs';
import { startControls, capability, exact, frame, id, newbotKind, pcProofText, permitText, PROOF_MS, seq, startDigest, startPermit,
  START_OFFER_MS, newbotPermitMs, unb64 } from './protocol.mjs';
import {CHAT_FILE_MAX} from './window-chat-wire.mjs';
import { NEWBOT_WIRE, opaque, PC_CHANNEL, projectInput, startInput } from './web/newbot-wire.mjs';
import { createLaunchOptIn } from './managed-host.mjs';

const RATE_MS = 60_000;
const RATE_MAX = 3;
const scope = ['t','kind','g','id','nonce'];
const wire = (t,x) => ({t,kind:x.kind,g:x.g,id:x.id,nonce:x.nonce});
const pathKey = p => process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p);
const overlap = (a,b) => a === b || a.startsWith(b+sep) || b.startsWith(a+sep);
const validOffer = x => exact(x,[...scope,'data']) && x.t === 'newbot-offer' && newbotKind(x.kind) &&
  opaque(x.g) && opaque(x.id) && capability(x.nonce) && (x.kind === 'start' ? startInput(x.data) && x.data.id === x.id : projectInput(x.data));

// The host provisions a private, persistent directory outside all offered
// projects. A transaction serializes all launch attempts, even across hosts
// accidentally using the same ledger. Losing a receipt does not unspend it.
function ledger(directory) {
  const refuse = () => { throw new Error('Private start ledger unavailable'); };
  if (!isAbsolute(directory) || realpathSync.native(directory) !== directory || !lstatSync(directory).isDirectory()) refuse();
  const path = join(directory,'newbot.sqlite');
  for (const name of [path,`${path}-journal`,`${path}-wal`,`${path}-shm`]) {
    const s = lstatSync(name,{throwIfNoEntry:false});
    if (s && (!s.isFile() || s.nlink !== 1 || realpathSync.native(name) !== name)) refuse();
  }
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS started (id TEXT PRIMARY KEY NOT NULL, nonce TEXT UNIQUE NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS started_at ON started(at);`);
  const seen = db.prepare('SELECT 1 FROM started WHERE id = ? OR nonce = ?');
  const recent = db.prepare('SELECT count(*) AS n FROM started WHERE at > ?');
  const write = db.prepare('INSERT INTO started VALUES (?, ?, ?)');
  const check = (p,now) => seen.get(p.id,p.nonce) ? 'refused' : recent.get(now-RATE_MS).n >= RATE_MAX ? 'limited' : null;
  return {check, close:()=>db.close(), spend(p,now) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const refused = check(p,now);
      if (!refused) write.run(p.id,p.nonce,now);
      db.exec('COMMIT');
      return refused;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }};
}

// windowAdapter is a TRUSTED dependency from the managed launcher bootstrap,
// not a module name supplied by the network, project, or environment. Version
// 1 of the window.cjs openWindow contract accepts name, instructionMode and
// remote (a private createLaunchOptIn ticket); it consumes remote.admitSpawn at
// the spawn edge, binds its first selection, and returns after Remote confirmation.
// The legacy adapter silently ignores these fields: don't downgrade to it.
export function launchPc({pc,owner,issuer,permitSpki,signCng,privateDirectory,roots,windowAdapter,projectAdapter,
  now = () => performance.now(), audit = row=>console.info(JSON.stringify(row)),
  startTiming = durations=>console.info(JSON.stringify(durations))}) {
  if (!id(pc) || !id(owner) || !publisherOrigin(issuer) || typeof signCng !== 'function') throw new Error('New bot PC configuration refused');
  const permitKey = createPublicKey({key:Buffer.from(unb64(permitSpki)),format:'der',type:'spki'});
  if (permitKey.asymmetricKeyType !== 'rsa' || permitKey.asymmetricKeyDetails.modulusLength !== 2048) throw new Error('Invalid start permit pin');
  const managed = windowAdapter?.managedRemoteVersion === 1 && typeof windowAdapter.openWindow === 'function' && typeof windowAdapter.withPinned === 'function';
  const safeRoots = managed && Array.isArray(roots) ? roots.filter(r=>typeof r?.path === 'string' &&
    !overlap(pathKey(privateDirectory),pathKey(r.path))) : [];
  const discoveryOn=pinFeature('discovery');
  const projects = launchProjects(safeRoots,{now,withPinned:managed ? windowAdapter.withPinned.bind(windowAdapter) : undefined});
  const starts = ledger(privateDirectory);
  let closed = false, cancelStart, active, ledgerSample;
  const record = (p,status,reason) => { try { audit({pc,id:p.id,outcome:status,...(reason ? {reason} : {})}); } catch {} };
  function attach(socket,{onReady,onStop}={}) {
    if (closed || active) throw new Error('New bot link not available');
    let g, inventory, ready = false, offered, heartbeat, failure, alive = true;
    let tail = Promise.resolve();
    const send = x => {
      if (alive && socket.readyState === 1) socket.send(typeof x === 'string' ? x : JSON.stringify(x));
    };
    const stop = () => {
      if (!alive) return;
      alive = false;
      clearTimeout(failure); clearInterval(heartbeat);
      offered = undefined;
      if (active === stop) active = undefined;
      try { socket.removeEventListener?.('message',message); } catch {}
      try { inventory?.close(); } catch {}
      try { socket.close(); } catch {}
      onStop?.();
    };
    active = stop;
    const tick = () => { clearTimeout(failure); failure = setTimeout(stop,PROOF_MS+5000); failure.unref?.(); };
    tick();
    const result = (p,status,data=null,reason) => {
      if (p.kind === 'start') record(p,status,reason);
      // Only static codes cross the proved link. No exception text, paths,
      // labels or local audit details are forwarded.
      if (p.kind === 'start' && status === 'refused') {
        if (['adapter-unavailable','project-offer-unavailable','startup-not-invoked','already-spent',
             'window-setup','link-setup','window-failed'].includes(reason)) data = reason;
        else if (['permit-deadline','offer-expired','startup-deadline'].includes(reason)) data = 'expired';
        else if (['permit-binding','permit-signature'].includes(reason)) data = 'approval';
      }
      try { send({...wire('newbot-result',p),status,data}); } catch { stop(); }
    };
    // Reuse Start's host-wide exclusion and persistent rate/replay ledger.
    // A short signed admission can authorize one spawn, never another try.
    async function launchSaved(q,record,admission,live,matches,finish){
      const x=q.input,receipt={id:'revive:'+x.revision,nonce:q.nonce};
      const issued=q.until-q.remainingMs;
      if(!managed||cancelStart||offered&&now()<offered.until||!admission()||starts.check(receipt,issued))return;
      // Convert the signed inventory-based budget to the launcher's clock once.
      // Do not persist uptime or give the adapter a new window to finish in.
      const received=now(),sample=counterMs(),expires=received+(completionEnd(q)-sample);
      ledgerSample={at:issued,received};
      const controller=new AbortController(),{signal}=controller;
      const cancel=()=>controller.abort();
      const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(false),{once:true}));
      let deadline=setTimeout(cancel,Math.max(1,permitEnd(q)-counterMs())),ticket,spawned=false,proof,done=false;
      const current=()=>!signal.aborted&&cancelStart===cancel&&live();
      cancelStart=cancel;
      try{
        const fresh=()=>current()&&(spawned||admission());
        const opening=projects.resume(record.cwd,fresh,async(target,admit,spawn)=>{
          const admitSpawn=()=>{
            if(spawned||!spawn()||starts.spend(receipt,issued)||!fresh())return false;
            spawned=true;clearTimeout(deadline);deadline=setTimeout(cancel,Math.max(1,expires-now()));return true;
          };
          ticket=createLaunchOptIn({bot:x.bot,device:pc,origin:issuer,controls:startControls,commands:x.commands,questions:x.questions,
            admit,admitSpawn,now,expires,signal});
          const resume=Object.freeze({...record,generation:x.generation,
            // An exact ready proof can arrive before the first published
            // heartbeat. Observe only; never repeat the spawn or the proof.
            async published(){
              const end=Math.min(expires,now()+6500);
              while(proof&&current()&&now()<end){
                if(matches(proof.pid))return current()&&now()<end;
                if(!matches(proof.pid,true))break;
                await new Promise(resolve=>setTimeout(resolve,100));
              }
              return false;
            },proved(value){
            if(!spawned||proof||!current()||value.generation!==x.generation||!capability(value.nonce)||!seq(value.pid)||!matches(value.pid,true))return false;
            proof=Object.freeze({...value});return true;
          }});
          const retain=await windowAdapter.openWindow({mode:'open',target,name:x.name,instruction:'',instructionMode:'literal',remote:ticket.adapter,resume});
          const confirmed=()=>current()&&admit()&&ticket.confirmed();
          if(!proof||!confirmed())return false;
          const sendReceipt=await finish(proof,confirmed);
          if(!sendReceipt||!confirmed())return false;
          return {retain,sendReceipt};
        });
        const result=await Promise.race([opening,stopped]);
        if(!result||!current()||!ticket.confirmed()||!matches(proof.pid))return;
        result.retain?.();done=true;return result.sendReceipt();
      }finally{
        clearTimeout(deadline);ticket?.seal();if(!done)cancel();
        if(cancelStart===cancel)cancelStart=undefined;
      }
    }
    async function receive(raw) {
      if (!alive) return;
      if (ready && raw === 'pong') { tick(); return; }
      const extended=ready&&inventory&&typeof raw==='string'&&raw.startsWith('{"t":"window-chat",');
      const x = frame(raw,extended?CHAT_FILE_MAX:NEWBOT_WIRE);
      if (!g) {
        const time = now();
        if (!exact(x,['t','pc','g','nonce','expires']) || x.t !== 'newbot-challenge' || x.pc !== pc || !opaque(x.g) ||
            !capability(x.nonce) || !seq(x.expires) || !alive) return stop();
        g = x.g;
        const sig = await signCng(pcProofText(issuer,pc,g,x.nonce,x.expires));
        if (typeof sig !== 'string' || !/^[\w-]{342}$/.test(sig) || !alive || now()-time >= PROOF_MS) return stop();
        send({t:'newbot-proof',sig});
        return;
      }
      if (!ready) {
        if (!exact(x,['t','g']) || x.t !== 'newbot-ready' || x.g !== g) return stop();
        ready = true;
        onReady?.();
        if(managed&&safeRoots.length)send({t:'launcher-ready',g,mode:'both'});
        tick();
        heartbeat = setInterval(()=>{ try { send('ping'); } catch { stop(); } },10_000);
        heartbeat.unref?.();
        if(discoveryOn?.())try{
          inventory=registryClient({pc,owner,issuer,g,permitKey,signCng,send,launchSaved,project:projectAdapter,current:()=>alive&&socket.readyState===1&&discoveryOn()});
        }catch{} // Optional inventory cannot displace Start.
        return;
      }
      if(x?.t==='peer-query'||x?.t==='peer-result'||x?.t==='peer-bound'){inventory?.peer(x);return;}
      if(x?.t==='inventory-read'){inventory?.receive(x);return;}
      if(x?.t==='window-chat'){inventory?.chat(x);return;}
      if(['project-check','project-close','project-revive'].includes(x?.t)){inventory?.projectAction(x);return;}
      if(x?.t==='retire-check'){inventory?.preflight(x);return;}
      if(x?.t==='retire-commit'){inventory?.commit(x);return;}
      if(x?.t==='revive'){inventory?.revive(x);return;}
      if (validOffer(x)) {
        if (x.g !== g || x.data.pc !== pc) return stop();
        if (offered && now() >= offered.until) offered = undefined;
        if (cancelStart || offered) return result(x,'limited');
        if (x.kind === 'start') {
          const refused = starts.check(x,ledgerSample ? ledgerSample.at + Math.floor(now()-ledgerSample.received) : Number.MAX_SAFE_INTEGER);
          if (refused) return result(x,refused,null,refused === 'refused' ? 'already-spent' : 'rate-limit');
          if (!managed) return result(x,'refused',null,'adapter-unavailable');
          if (!projects.available(x.data.project)) return result(x,'refused',null,'project-offer-unavailable');
        }
        const digest = await startDigest(x.kind,x.data);
        if (!alive) return;
        if(cancelStart)return result(x,'limited');
        const wantAt=now();
        offered = {...x,digest,wantAt,until:wantAt+START_OFFER_MS+1000};
        send({...wire('newbot-want',x),digest});
        return;
      }
      if (!startPermit(x)) {
        if (x?.kind === 'start' && opaque(x.id)) record(x,'refused','unexpected-permit-shape');
        return stop();
      }
      const row = offered;
      if (!row || row.id !== x.id || row.nonce !== x.nonce) {
        if (x.kind === 'start') record(x,'refused','no-matching-offer');
        return; // Stale or previously spent.
      }
      offered = undefined;
      // Charge the entire want/permit RTT, including signing and local admission.
      const expires=row.wantAt+x.remainingMs;
      const fresh = () => alive && socket.readyState === 1 && expires > now();
      if (row.until <= now()) return result(row,'refused',null,'offer-expired');
      if (!fresh() || x.remainingMs>newbotPermitMs(row.kind) || x.exp<=x.remainingMs) return result(row,'refused',null,'permit-deadline');
      if (x.g !== g || x.pc !== pc || x.issuer !== issuer || x.sub !== owner || x.kind !== row.kind || x.digest !== row.digest) {
        return result(row,'refused',null,'permit-binding');
      }
      let signed = false;
      try { signed = verify('RSA-SHA256',Buffer.from(permitText(x)),permitKey,unb64(x.sig)); } catch {}
      if (!signed) return result(row,'refused',null,'permit-signature');
      if(!fresh())return result(row,'refused',null,'permit-deadline');
      // Durable rate records share the issuer's epoch, not process uptime.
      ledgerSample={at:x.exp-x.remainingMs,received:now()};
      if (x.kind === 'projects') return result(row,'ok',projects.list());
      if (cancelStart) return result(row,'limited');
      if (!projects.available(row.data.project)) return result(row,'refused',null,'project-offer-unavailable');
      const refused = starts.spend(x,ledgerSample.at);
      if (refused) return result(row,refused,null,refused === 'refused' ? 'already-spent' : 'rate-limit');
      // One separate, duration-only host observation per accepted Start. The
      // origin is this PC's want, not a browser or issuer clock. Marking is
      // private to this attempt; neither the permit nor the audit is extended.
      const durations={};
      const sample=key=>{
        try {
          const ms=Math.round(now()-row.wantAt);
          if(Number.isSafeInteger(ms) && ms>=0) durations[key]??=ms;
        } catch { /* Omit this sample; never substitute a deadline clock. */ }
      };
      sample('pcAcceptanceMs');
      const mark=key=>{
        if(!reported && ['managedSignMs','managedProofMs','firstWritableLinkMs','promotionMs'].includes(key)) sample(key);
      };
      const stopWaiting = new AbortController();
      const stopped = new Promise(resolve=>stopWaiting.signal.addEventListener('abort',()=>resolve(false),{once:true}));
      let ticket, retain, failure, invoked = false, reported = false;
      const settle = (status,reason) => {
        if (reported) return;
        reported = true;
        ticket?.seal();
        clearTimeout(deadline);
        // Retire this attempt independently of adapter completion. Abandon
        // observation, not the window, and let the pinned callback unwind.
        if (status !== 'ok') stopWaiting.abort();
        cancelStart = undefined;
        result(row,status,null,reason);
        if(status==='ok') sample('launchCommitMs');
        try {
          setImmediate(async()=>{
            try { await startTiming({...durations}); } catch {}
          });
        } catch { /* Best effort only, after sending the result. */ }
      };
      cancelStart = (reason='startup-deadline')=>settle(invoked ? 'unknown' : 'refused',reason);
      const deadline = setTimeout(cancelStart,Math.max(1,expires-now()));
      deadline.unref?.();
      record(row,'spent');
      // A single invocation. Never retry, remove a directory, or close a
      // possibly opened window on an ambiguous failure or receipt loss.
      void projects.use(row.data.project,()=>!reported && fresh(),async (target,admit,admitSpawn)=>{
        ticket = createLaunchOptIn({bot:x.bot,device:pc,origin:issuer,controls:x.controls,commands:x.commands,questions:x.questions,admit,admitSpawn,now,expires,signal:stopWaiting.signal});
        invoked = true;
        const opened = windowAdapter.openWindow({mode:'open',target,name:row.data.name,instruction:row.data.instruction,
          instructionMode:'literal',remote:ticket.adapter,mark,remember:entry=>inventory?.remember(entry),failed(code) {
            if (!reported && ['window-setup','link-setup','window-failed'].includes(code)) failure ??= code;
          }});
        if (!await Promise.race([Promise.resolve(opened).then(commit=>{
          if (typeof commit === 'function') retain = commit;
          return ticket.confirmed();
        }),stopped])) throw new Error('Remote startup not confirmed');
      }).then(()=>{
        if (reported) return;
        if (!fresh() || !ticket?.confirmed()) return settle('unknown','confirmation-no-longer-current');
        retain?.();
        settle('ok');
      }).catch(()=>{
        if (failure) return settle('refused',failure);
        settle(invoked ? 'unknown' : 'refused',invoked ? 'startup-unconfirmed' : 'startup-not-invoked');
      });
    }
    function message(event){
      // Serialize digest/verification; keep effect/confirmation outside this
      // lane so link liveness is checked during a slow window startup.
      if(alive)tail = tail.then(()=>receive(event.data)).catch(stop);
    }
    try {
      socket.addEventListener('message',message);
      socket.addEventListener('close',stop,{once:true});
      socket.addEventListener('error',stop,{once:true});
    } catch { stop(); }
    return stop;
  }
  return Object.freeze({attach, url:`${issuer.replace('https:','wss:')}${PC_CHANNEL}/${pc}`,
    close() { if (!closed) { closed = true; active?.(); cancelStart?.('host-closed'); starts.close(); } }});
}

// Owned by the trusted PC host, one link at a time. Reconnect only the link,
// never an offer or an effect. The caller owns shutdown.
export function connectLaunchPc(config, dial = url=>new WebSocket(url)) {
  const host = launchPc(config);
  let stopped = false, timer, delay = 1000;
  const note = text => { try { console.info(text); } catch {} };
  function retry(socket) {
    if (stopped) return;
    note('Phone link disconnected.');
    // stop already revoked this generation and requested close. Bound the
    // drain even on native WebSocket, which has no terminate() method.
    let released=false,grace;
    function release(){
      if(released)return;
      released=true;
      clearTimeout(grace);
      try { socket?.removeEventListener('close',release); } catch {}
      try { if(socket && socket.readyState!==3)socket.terminate?.(); } catch {}
      if(stopped)return;
      timer=setTimeout(()=>{
        if(stopped)return;
        note('Phone link retrying.');
        connect();
      },delay);
      delay=Math.min(delay*2,30_000);
      timer.unref?.();
    }
    if(!socket || socket.readyState===3)return release();
    grace=setTimeout(release,2000);
    grace.unref?.();
    try { socket.addEventListener('close',release,{once:true}); } catch {}
  }
  function connect() {
    if(stopped)return;
    let socket;
    try {
      socket=dial(host.url);
      host.attach(socket,{onReady:()=>{delay=1000;},onStop:()=>retry(socket)});
    } catch {
      try { socket?.close(); } catch {}
      retry(socket);
    }
  }
  connect();
  return () => { stopped = true; clearTimeout(timer); host.close(); };
}
