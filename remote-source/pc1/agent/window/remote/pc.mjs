import { randomBytes, randomUUID } from 'node:crypto';
import { live, OWNER_STEP_HEADER, withoutOwnerShell } from './web/display.mjs';
import { publisherOrigin } from './gate.mjs';
import { capability, epoch, exact, frame, id, item, launchCommands, PROOF_MS, proofText, REMOTE_OFF, seq } from './protocol.mjs';
import { PHONE_FRAME, PHONE_TEXT_FRAME, PHONE_TEXT_HEADER, PHONE_BYTES, phoneAddress, phoneCatalog, phoneId, phoneOffer, phonePermit, phoneWire } from './phone-message.mjs';
import {QUESTION_CARD_HEADER,QUESTION_ANSWER_FRAME,questionFrame,withinQuestionFrame} from './web/phone-question-wire.mjs';
import {handoffFrame} from './handoff-wire.mjs';
import {attachmentFrame,ownerAttachmentFrame,ATTACH_FRAME} from './web/attachment-wire.mjs';
import {PHOTO_FRAME} from './web/photo-wire.mjs';
import {ONE_SEND_FRAME,ONE_SEND_HEADER,ONE_FILE_FRAME,ONE_FILE_HEADER,needsOneFile} from './web/one-send-wire.mjs';
import {MEDIA_HEADER,MEDIA_PC_FRAME,mediaFrame,mediaPcFrame} from './media-wire.mjs';
import {receiveMedia} from './media-time.mjs';

const mediaMask=x=>[1,2,3].includes(x)?x:0;
const mediaOp={
  'media-sent-index':2,'media-sent':2,
  'media-open':1,'media-finish':1,'media-chunk':1,'media-status':3,'media-cancel':3,'media-present':2,'media-describe':2,'media-admit':2,'media-read':2,'media-received':2,
};
const mediaReply={ 'media-sent-items':2,'media-ack':1,'media-denied':3,'media-done':3,'media-unknown':1,'media-bytes':2,'media-description':2 };
import { stopFrame, stopPermit } from './phone-stop.mjs';
import { diagnostic } from './diagnostic.mjs';
import { commandResult } from './web/phone-command-wire.mjs';

const phoneResult = new Set(['phone-queued','phone-want','phone-defer','phone-received','phone-dropped','phone-unknown',
  'phone-command-started','phone-command-result']);

export const MAX_PENDING_RECORDS = 64;
const RETRY_MIN = 1000, RETRY_MAX = 60_000;
const HANDSHAKE_LIMIT = PROOF_MS + 5000;
const KEEPALIVE = 45_000, PONG_LIMIT = 15_000;
const transient = (code) => [1000, 1001, 1005, 1006, 1011, 1012, 1013].includes(code);

// Acks remove records; reconnect resumes at the relay tip (lost ACK safe).
// Only a locally enabled phone handler can accept an authenticated phone frame.
export function windowBridge({ origin, bot, device, sign, gate, dial, onBound = () => {}, onStop = () => {},
  onWritable = () => {}, onDisconnect = () => {}, onReady = () => {}, onAcknowledged = () => {},
  journal = () => {}, onPhone, onHandoff, onAttachment, phoneAbort = false, commands = false, questions = false, attachments = false, photos = false, oneSend = false, mediaMode = 0, onMedia,
  namedRoute = false, managedRoute = false, phoneSend = !!onPhone, generation = randomUUID(),
  schedule = setTimeout, cancel = clearTimeout, initialCap = randomBytes(32).toString('base64url') }) {
  if (!publisherOrigin(origin) || !id(bot) || !id(device) || !id(generation) || !capability(initialCap) ||
      typeof namedRoute !== 'boolean' || (namedRoute && onPhone && !managedRoute)) throw new Error('publisher configuration');
  const url = `${origin.replace('https:', 'wss:')}/publish${namedRoute ? `/${bot}` : ''}`;
  let serial = 0;
  let acknowledged = 0;
  let offered = 0;
  let socket;
  let mode = 'disconnected';
  let sent = 0;
  let stopped = false;
  let retry = RETRY_MIN, timer, signing = false;
  let writable, disconnect, heartbeat = 0, awaiting = 0;
  let blocked = false, suspect;
  let queue = [];
  let base;
  let questionCard = false,phoneMark;
  let cap = null;
  let proposed = false;
  function disarm() {
    if (timer === undefined) return;
    cancel(timer);
    timer = undefined;
  }
  function arm(delay, action) {
    disarm();
    const alarm = schedule(() => {
      if (timer !== alarm) return;
      timer = undefined;
      action();
    }, delay);
    timer = alarm;
    alarm?.unref?.();
  }
  function report(path, disposition, close) { try { journal(diagnostic(path, disposition, close)); } catch {} }
  function stop(remoteOff = false, path = 'stop') {
    if (stopped) return;
    stopped = true;
    disarm();
    writable = disconnect = undefined;
    queue = [];
    suspect = undefined;
    report(path, remoteOff ? 'off' : 'ended');
    const old = socket;
    socket = undefined;
    mode = 'disconnected';
    // Best effort on the existing socket, including an open reconnect that
    // has not authenticated yet. Never dial again to deliver an off signal.
    try {
      const current = cap ?? (proposed ? initialCap : null);
      if (remoteOff && current && old?.readyState === 1) old.send(JSON.stringify({ t: 'retire', g: generation, base, cap:current }));
    } catch {}
    cap = null;
    try { if (remoteOff) old?.close(REMOTE_OFF); else old?.close(); } catch {}
    try { onStop(path); } catch {}
  }
  const enabled = () => {
    if (stopped) return false;
    try { if (gate() && !stopped) { blocked = false; return true; } } catch { /* Fail closed, then recheck through backoff. */ }
    if (stopped) return false; // A switch notification may have synchronously stopped the bridge.
    recover('gate');
    return false;
  };
  function recover(path) {
    if (stopped) return;
    if (disconnect) disconnect(path);
    else {
      if (path !== 'gate' || !blocked) report(path, path === 'gate' ? 'blocked' : 'retry');
      if (timer === undefined) later();
    }
    if (path === 'gate') blocked = true;
  }
  function pump() {
    if (!enabled() || mode !== 'ready' || !queue.length || sent) return;
    const entry = queue[0];
    sent = entry.n;
    // If the socket accepted the write but its ACK was lost, the fresh ready
    // may already include this exact record. A retained record is never re-numbered.
    offered = Math.max(offered, entry.n);
    try { writable(entry, 'pump'); }
    catch { recover('pump'); }
  }
  function later() {
    if (stopped) return;
    const delay = retry;
    retry = Math.min(RETRY_MAX, delay * 2);
    arm(delay, connect);
  }
  const offeredMedia=managedRoute && phoneSend && phoneAbort && typeof onMedia==='function' ?
    mediaMask(mediaMode)&(oneSend?3:2):0;
  let mediaAccepted=0;
  function connect() {
    if (socket || timer !== undefined || !enabled()) return;
    // A timed out signer may still be closing. Never overlap CNG processes.
    if (signing) { later(); return; }
    let connection;
    let oneConfirmed=false, fileConfirmed=false, ownerStepConfirmed=false;
    const headers={[OWNER_STEP_HEADER]:'3',...(phoneSend?{[PHONE_TEXT_HEADER]:String(PHONE_BYTES)}:{}),...(questions?{[QUESTION_CARD_HEADER]:'2'}:{}),...(oneSend?{[ONE_SEND_HEADER]:'1',[ONE_FILE_HEADER]:'1'}:{}),
      ...(offeredMedia?{[MEDIA_HEADER]:String(offeredMedia)}:{})};
    try { connection = Object.keys(headers).length ? dial(url,{headers}) : dial(url); }
    catch { report('dial', 'retry'); later(); return; }
    socket = connection;
    mode = 'challenge';
    heartbeat = awaiting = 0;
    const fail = disconnect = (path, close) => {
      if (socket !== connection) return;
      if (close && !transient(close.code) && sent && queue[0]?.n === sent) suspect = queue[0];
      disarm();
      writable = disconnect = socket = undefined;
      mode = 'disconnected';
      mediaAccepted = 0;
      sent = 0;
      report(path, path === 'gate' ? 'blocked' : 'retry', close);
      try { connection.close(); } catch {}
      later();
      try { onDisconnect(); } catch { /* Keep the retry even if a local consumer throws. */ }
    };
    writable = (message, path = 'write') => {
      if (socket !== connection || !enabled()) return false;
      try {
        const wire=!ownerStepConfirmed && message.item?.ownerShell ? {...message,item:withoutOwnerShell(message.item)} : message;
        connection.send(JSON.stringify(wire)); return true;
      }
      catch { fail(path); return false; }
    };
    function idle() {
      arm(KEEPALIVE, () => {
        if (socket !== connection || !enabled()) return;
        awaiting = ++heartbeat;
        if (writable({t:'watch-ping', n:awaiting})) arm(PONG_LIMIT, () => fail('heartbeat'));
      });
    }
    const healthy = () => {
      retry = RETRY_MIN;
      if (!awaiting) idle();
    };
    const receive = async ({ data }) => {
      if (socket !== connection || !enabled()) return;
      try {
        if(mode==='ready' && typeof data==='string' && data.startsWith('{"t":"media-')) {
          if(!mediaAccepted)return;
          const packet=receiveMedia(data);
          if(packet && packet.row.g===generation && packet.row.base===base &&
             (mediaAccepted & (Object.hasOwn(mediaOp,packet.row.t)?mediaOp[packet.row.t]:0))) onMedia(packet);
          return;
        }
        const x = frame(data);
        const offeredByRelay=mediaMask(x?.mediaOffer);
        const negotiated=(offeredByRelay & offeredMedia)===offeredByRelay ? offeredByRelay : 0;
        if (mode === 'challenge' && exact(x, ['t', 'nonce', 'expires', 'base']) && x.t === 'challenge' &&
            capability(x.nonce) && epoch(x.base) && Number.isSafeInteger(x.expires)) {
          // Relay checks its one-use challenge's signed absolute expiry. Locally
          // cap signing by elapsed time and retain the whole connection timer.
          const signBy=performance.now()+PROOF_MS;
          if (x.expires <= 0) { fail('challenge'); return; }
          if (base !== undefined && base !== x.base) {
            // The Relay has invalidated this generation and its queue. A
            // managed window can acquire a new grant only with fresh consent.
            if (managedRoute) stop(false, 'history-epoch');
            else fail('challenge');
            return;
          }
          base = x.base; // A generation never moves to a newer history epoch.
          mode = 'signing';
          signing = true;
          const initial = cap === null, offeredCap = cap ?? initialCap;
          let sig;
          try { sig = await sign(proofText(origin, bot, device, generation, x.nonce, x.expires, base, offeredCap,initial)); }
          catch { fail('signer'); return; }
          finally { signing = false; }
          if (socket !== connection || !enabled()) return;
          if (typeof sig !== 'string' || !/^[\w-]{342}$/.test(sig)) { fail('signer'); return; }
          if (performance.now() >= signBy) { fail('challenge'); return; }
          mode = 'auth';
          if (initial) proposed = true;
          writable({ device, g: generation, base, cap:offeredCap, sig, ...(initial ? {initial:true} : {}) });
        } else if (mode === 'auth' && exact(x, ['t', 'tip', 'base', 'cap', ...(questions && x?.questionCard===true?['questionCard']:[]),...(oneSend && x?.oneSend===true?['oneSend',...(x.oneFile===true?['oneFile']:[])]:[]),...(x?.ownerSteps===true?['ownerSteps']:[]),...(negotiated?['mediaOffer']:[])]) && x.t === 'ready' &&
          x.base === base && (cap ?? initialCap) === x.cap &&
          (x.tip === 0 || seq(x.tip)) && x.tip >= acknowledged && x.tip <= offered) {
          const first = cap === null;
          cap = x.cap;
          questionCard = questions && x.questionCard===true;
          oneConfirmed = oneSend && x.oneSend===true;
          fileConfirmed = oneConfirmed && x.oneFile===true;
          mediaAccepted = negotiated;
          ownerStepConfirmed=x.ownerSteps===true;
          mode = 'ready';
          idle();
          const advanced = x.tip > acknowledged;
          acknowledged = x.tip;
          queue = queue.filter(({ n }) => n > x.tip);
          // A non-transient close may be rejection of the offered record. A
          // same-grant ready distinguishes that from a lost ACK. Keep the slot
          // (and phone history correlation), but do not resend rejected text.
          if (suspect && queue[0] === suspect) {
            const { kind, role, id } = suspect.item;
            queue[0] = { ...suspect, item: { kind: 'withheld', role: kind === 'user' || role === 'user' ? 'user' : 'assistant',
              ...(id && (kind === 'assistant' || kind === 'withheld') ? { id } : {}) } };
          }
          suspect = undefined;
          if (advanced) onAcknowledged(acknowledged);
          if (first) onBound();
          if (onPhone && socket === connection && enabled()) writable({t:'phone-ready',g:generation,base,...(phoneAbort ? {stop:true} : {}),
            ...(!phoneSend ? {send:false} : {}),...(managedRoute && phoneSend && phoneAbort && commands ? {commands:launchCommands} : {}),...(questions ? {questions:true} : {}),
            ...(managedRoute && phoneSend && phoneAbort && onAttachment ? {...(attachments?{attachments:true}:{}),...(photos?{photos:true}:{})} : {}),
            ...(mediaAccepted?{mediaMode:mediaAccepted,mediaElapsed:true,...(oneSend&&mediaAccepted&2?{sentHistory:true}:{})}:{})});
          pump();
          if (socket === connection) {
            onReady();
            if (socket === connection && !queue.length) onWritable();
          }
        } else if (mode === 'ready' && exact(x, ['t','n']) && x.t === 'watch-pong' && awaiting && x.n === awaiting) {
          awaiting = 0;
          healthy();
        } else if (mode === 'ready' && exact(x, ['t', 'n']) && x.t === 'ack' && sent && x.n === sent) {
          acknowledged = sent;
          sent = 0;
          queue.shift();
          healthy();
          onAcknowledged(acknowledged);
          pump();
          if (socket === connection && !queue.length) onWritable();
        } else if (mode === 'ready' && onHandoff && handoffFrame(x) &&
            ['handoff-state','handoff-admission','handoff-notice'].includes(x.t) && x.g===generation && x.base===base) {
          onHandoff(x);
        } else if (mode === 'ready' && onPhone) {
          const max=phoneSend&&typeof data==='string'&&data.startsWith('{"t":"phone-offer",')?PHONE_TEXT_FRAME:PHONE_FRAME;
          const input = frame(data, fileConfirmed?ONE_FILE_FRAME:oneConfirmed?ONE_SEND_FRAME:photos?PHOTO_FRAME:max);
          if (onAttachment && managedRoute && phoneSend && phoneAbort && typeof input?.t==='string' && input.t.startsWith('attachment-')) {
            if ((input.photo===true?photos&&data.length<=PHOTO_FRAME:attachments&&data.length<=ATTACH_FRAME) &&
                (attachmentFrame(input) || ownerAttachmentFrame(input,'attachment-offer')) && input.g===generation && input.base===base &&
                ['attachment-request','attachment-offer','attachment-body'].includes(input.t)) onAttachment(input);
            return;
          }
          const media=oneConfirmed && input?.t==='phone-offer' && input.attachment &&
            (input.attachment.kind==='image'?photos:attachments) && (data.length<=ONE_SEND_FRAME || (fileConfirmed&&needsOneFile(input.attachment))) &&
            (!needsOneFile(input.attachment)||fileConfirmed);
          if ((!media && (data.length>max || input?.attachment)) || !phoneAddress(input) || input.g !== generation || input.base !== base) return fail('protocol');
          if (phoneSend && phoneOffer(input)) {
            if(!input.command&&!input.attachment)phoneMark={id:input.id,at:performance.now()};
            if (onPhone(input) !== true && socket === connection) writable(phoneWire('phone-dropped',input));
          } else if (questionCard && withinQuestionFrame(data,QUESTION_ANSWER_FRAME) && questionFrame(input,'phone-question-answer') && input.answers) onPhone(input);
          else if (phoneSend && commands && phoneCatalog(input)) onPhone(input);
          else if (phonePermit(input) || (input.t === 'phone-cancel' && exact(input,['t','g','base','id'])) ||
              (phoneAbort && (stopFrame(input,'phone-stop-offer') || stopPermit(input)))) onPhone(input);
          else fail('protocol');
        } else fail('protocol');
      } catch { fail('protocol'); }
    };
    try {
      arm(HANDSHAKE_LIMIT, () => fail('handshake')); // Includes silent upgrade, challenge, signing and ready.
      connection.addEventListener('close', (event) => fail('transport-close', event));
      connection.addEventListener('error', () => {}); // Close code or deadline owns disposition.
      connection.addEventListener('message', receive);
    } catch { fail('dial'); }
  }
  return {
    start: connect,
    reconnect: recover,
    phoneReady: () => !!onPhone && enabled() && mode === 'ready' && socket.readyState === 1,
    handoff(input) {
      if (!managedRoute || !onHandoff || !enabled() || mode!=='ready' || socket.readyState!==1 || socket.bufferedAmount>16*1024) return false;
      const msg={...input,g:generation,base};
      if (!['handoff-enable','handoff-send'].includes(msg.t) || !handoffFrame(msg)) return false;
      try {socket.send(JSON.stringify(msg));return true;} catch {return false;}
    },
    finished(n) {
      if (!managedRoute || !phoneSend || !phoneAbort || !seq(n) || n === 0 || !enabled() || mode !== 'ready' ||
          socket.readyState !== 1 || socket.bufferedAmount > 16 * 1024) return false;
      try {socket.send(JSON.stringify({t:'turn-finished',g:generation,base,n})); return true;} catch {return false;}
    },
    attachment(row) {
      if (!onAttachment || !managedRoute || !phoneSend || !phoneAbort || !enabled() || mode!=='ready' ||
          socket.readyState!==1 || socket.bufferedAmount>16*1024 || row.g!==generation || row.base!==base ||
          (!attachmentFrame(row) && !ownerAttachmentFrame(row,'attachment-armed')) ||
          !['attachment-armed','attachment-ready','attachment-result'].includes(row.t)) return false;
      return writable(row);
    },
    mediaOffer(row) {
      if(!(mediaAccepted&2)||!enabled()||mode!=='ready'||socket.readyState!==1||socket.bufferedAmount>MEDIA_PC_FRAME||
         !mediaFrame(row)||!['media-locate','media-offer'].includes(row.t)||row.g!==generation||row.base!==base)return false;
      return writable(row,'media-offer');
    },
    media(packet) {
      if(!mediaAccepted || !enabled() || mode!=='ready' || socket.readyState!==1 || socket.bufferedAmount>MEDIA_PC_FRAME ||
         !mediaPcFrame(packet) || packet.row.g!==generation || packet.row.base!==base ||
         !(mediaAccepted & (Object.hasOwn(mediaReply,packet.row.t)?mediaReply[packet.row.t]:0))) return false;
      return writable(packet);
    },
    question(row) {
      if (!questionCard || !enabled() || mode !== 'ready' || socket.readyState !== 1 || socket.bufferedAmount > 64 * 1024 ||
          row.g !== generation || row.base !== base || !questionFrame(row,row.t) || row.t === 'phone-question-answer' ||
          (row.t==='phone-question-show' && !row.card) || !withinQuestionFrame(JSON.stringify(row))) return false;
      return writable(row);
    },
    stopControl(t, row) {
      if (!phoneAbort || !onPhone || !['phone-stop-active','phone-stop-idle','phone-stop-want'].includes(t) ||
          !phoneId(row.id) || !enabled() || mode !== 'ready' || socket.readyState !== 1 || socket.bufferedAmount > 64 * 1024) return false;
      return writable({t,g:generation,base,...(t === 'phone-stop-idle' ? {} : {id:row.id})});
    },
    catalog(request,data) {
      if (!commands || !phoneSend || !onPhone || !enabled() || mode !== 'ready' || socket.readyState !== 1 || socket.bufferedAmount > 64 * 1024 ||
          !phoneCatalog(request) || request.g !== generation || request.base !== base) return false;
      const reply = {...request,data};
      return phoneCatalog(reply,'data') && writable(reply);
    },
    phone(t, row) {
      if (!phoneSend || !onPhone || !enabled() || mode !== 'ready' || socket.readyState !== 1 || !phoneResult.has(t) ||
          !phoneAddress(row) || row.g !== generation || row.base !== base || socket.bufferedAmount > 64 * 1024) return false;
      if (t === 'phone-command-result' && !commandResult(row.result)) return false;
      const measured=t==='phone-received'&&phoneMark?.id===row.id;
      const pcMs=measured?Math.round(performance.now()-phoneMark.at):null;
      if(measured)phoneMark=undefined;
      return writable({...phoneWire(t,row),...(t === 'phone-received' && seq(row.line) ? {line:row.line} : {}),
        ...(measured&&pcMs>=0&&pcMs<=300000?{pcMs}:{}),
        ...(t === 'phone-command-result' ? {result:row.result} : {})});
    },
    preview: (x) => {
      if (!enabled() || mode !== 'ready') return false;
      const display = live(x);
      // The queue includes the in-flight record until ACK or tip reconciliation.
      // New/updating rows must not pass it. Discard only removes an existing row.
      if (!display || (queue.length && display.kind !== 'discard') || socket.bufferedAmount > 64 * 1024) return false;
      return writable({ t: 'live', item: display });
    },
    publish: (x) => {
      if (!enabled() || cap === null) return;
      let display;
      try { display = item(x); } catch { /* A rejected projection is never forwarded. */ }
      const fault = !display ? 'publish-guard' : queue.length >= MAX_PENDING_RECORDS ? 'queue-full' : !seq(serial + 1) ? 'sequence' : null;
      if (fault) {
        if (mode === 'ready') disconnect(fault); // Also logs the drop; retain the queue and grant.
        else { report(fault, 'drop'); if (!socket && timer === undefined) later(); }
        return;
      }
      const n = ++serial;
      queue.push({ v: 2, n, item: display });
      pump();
      if (!stopped) return n;
    },
    stop,
  };
}
