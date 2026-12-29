import { pathToFileURL } from 'node:url';
import { windowBridge } from './pc.mjs';
import { exact, id, seq } from './protocol.mjs';
import { mediaFrame, mediaPcFrame } from './media-wire.mjs';

// Transport owns sockets and retries, not the Pi session, switch or CNG key.
export function managedWorker(channel, dial = (url,options) => new WebSocket(url,options)) {
  let bridge, proof, request = 0, link = 0, serial = 0, watchdog, ended, epochEnded, mediaEnabled=false;
  function send(data) {
    if (ended || !channel.connected) return false;
    try { channel.send(data, error => { if (error) stop(false); }); return true; } catch { return false; }
  }
  function stop(retire) {
    if (ended) return;
    ended = true;
    clearTimeout(watchdog);
    proof?.reject(new Error('Transport stopped'));
    proof = undefined;
    bridge?.stop(retire);
    if (channel.connected) channel.disconnect();
  }
  function renew() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => stop(true), 2500);
    watchdog.unref();
  }
  channel.on('disconnect', () => stop(true));
  channel.on('message', msg => {
    try {
      if (ended) return;
      if (msg?.t === 'off') return stop(true);
      if (epochEnded) return; // Ignore in-flight IPC until the host ends the lease.
      if (!bridge) {
        const commands = msg?.commands === true, questions = msg?.questions === true, attachments = msg?.attachments === true, photos=msg?.photos===true;
        const oneSend=msg?.oneSend===true, mediaMode=[1,2,3].includes(msg?.mediaMode)?msg.mediaMode:0;
        if (!exact(msg,['t','origin','bot','device','generation','send','stop',...(commands ? ['commands'] : []),
            ...(questions ? ['questions'] : []), ...(attachments ? ['attachments'] : []),...(photos?['photos']:[]),...(oneSend?['oneSend']:[]),...(mediaMode?['mediaMode']:[])]) || msg.t !== 'start' ||
            ((commands || questions || attachments || photos || oneSend || mediaMode) && (!msg.send || !msg.stop)) ||
            ((mediaMode&1)!==0 && !oneSend) ||
            typeof msg.send !== 'boolean' || typeof msg.stop !== 'boolean' || !id(msg.generation)) return stop(false);
        mediaEnabled=!!mediaMode;
        renew();
        bridge = windowBridge({origin:msg.origin,bot:msg.bot,device:msg.device,generation:msg.generation,
          namedRoute:true,managedRoute:true,phoneSend:msg.send,phoneAbort:msg.stop,commands,questions,dial,
          gate:()=>!ended && channel.connected,
          sign:payload=>new Promise((resolve,reject)=>{
            if (proof || !send({t:'sign',n:++request,payload})) return reject(new Error('Signer unavailable'));
            proof = {n:request,resolve,reject};
          }),
          onReady:()=>{ if (!send({t:'ready',link:++link})) stop(true); },
          onDisconnect:()=>{ if (!send({t:'lost',link})) stop(true); },
          onStop:path=>{
            if (path !== 'history-epoch') return;
            epochEnded = true;
            // Let the host handle the terminal reason before IPC disconnects.
            // The existing watchdog still bounds shutdown if the host stalls.
            if (!send({t:'history-epoch'})) stop(false);
          },
          onWritable:()=>send({t:'writable',link,n:serial}),
          onAcknowledged:n=>{ if (!send({t:'acknowledged',n})) stop(true); },
          onPhone:msg.send || msg.stop ? input=>send({t:'input',link,input}) : undefined,
          onHandoff:row=>send({t:'handoff',link,row}),
          attachments,photos,oneSend,mediaMode,
          onMedia:mediaMode?packet=>send({t:'media',link,packet}):undefined,
          onAttachment:attachments || photos ? row=>send({t:'attachment',link,row}) : undefined,
        });
        bridge.start();
      } else if (msg?.t === 'renew') {
        renew();
        if (!send({t:'alive'})) stop(true);
      }
      else if (msg?.t==='renewal-failed' && link>0 && proof && msg.n===proof.n && exact(msg,['t','n'])) {
        const failed=proof;proof=undefined;
        failed.reject(new Error('Watch renewal unavailable'));
      } else if (msg?.t === 'proof' && proof && msg.n === proof.n) {
        const pending = proof;
        proof = undefined;
        pending.resolve(msg.sig);
      } else if (msg?.t === 'record' && seq(msg.n)) {
        // The host reserves a slot until the Relay acknowledges it.
        if (msg.n !== serial + 1 || bridge.publish(msg.item) !== msg.n) return stop(true);
        serial = msg.n;
      } else if (msg?.t === 'preview') {
        if (msg.link === link) bridge.preview(msg.item);
      } else if (msg?.t === 'catalog') {
        if (msg.link === link) bridge.catalog(msg.request,msg.data);
      } else if (msg?.t === 'handoff') {
        if (msg.link === link && !bridge.handoff(msg.row)) {
          if (!send({t:'handoff-write-failed',link,op:msg.row.t,n:msg.row.n})) stop(true);
        }
      } else if (msg?.t === 'turn-finished') {
        if (msg.link === link) bridge.finished(msg.n);
      } else if (msg?.t === 'attachment') {
        if (msg.link === link) bridge.attachment(msg.row);
      } else if (msg?.t === 'media-offer') {
        if (mediaEnabled && exact(msg,['t','link','row']) && msg.link===link && mediaFrame(msg.row)) bridge.mediaOffer(msg.row);
      } else if (msg?.t === 'media') {
        if (mediaEnabled && exact(msg,['t','link','packet']) && msg.link===link && mediaPcFrame(msg.packet)) bridge.media(msg.packet);
      } else if (msg?.t === 'question') {
        if (msg.link === link) bridge.question(msg.row);
      } else if (msg?.t === 'control') {
        if (msg.link === link) {
          if (msg.type.startsWith('phone-stop-')) bridge.stopControl(msg.type,msg.row);
          else bridge.phone(msg.type,msg.row);
        }
      } else stop(true);
    } catch { stop(true); }
  });
}

if (process.send && process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) managedWorker(process);
