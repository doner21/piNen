'use strict';
const {managedSwitch} = require('./gate.mjs');
const {managedRenewal,validLeaseRoute} = require('./managed-renewal.mjs');
const unavailable = () => new Error('Managed watch lease unavailable');

const MAX_RENEWAL_MS = 8 * 60 * 60 * 1000;
function runLease(isolation, identity, {channel=process,clock=Date.now,elapsed=()=>performance.now()}={}) {
  let reservation, current, renewing, forwarded, deadline, checking, liveUntil, elapsedUntil, closed = false;
  const live=()=>!closed && (liveUntil===undefined || (clock()<liveUntil && elapsed()<elapsedUntil)) && current?.();
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    clearInterval(checking);
    forwarded?.reject(unavailable());
    reservation?.close();
    if (channel.connected) channel.disconnect();
  };
  const send = row => {if (!closed && channel.connected) channel.send(row,err=>{if (err) close();});};
  // This only bounds the orphaned reservation. The signed permit still gates commit.
  deadline = setTimeout(close,require('./web/newbot-wire.mjs').START_RESPONSE_MS);
  async function dispatch(method,value) {
    if (!live()) { close(); throw unavailable(); }
    if (renewing) {
      const result = await renewing(method,value);
      if (method === 'release') setImmediate(close);
      return result;
    }
    if (!channel.connected || forwarded) throw unavailable();
    const wait = forwarded = Promise.withResolvers();
    send({type:'call',method,value});
    return wait.promise;
  }
  channel.on('disconnect',()=>{if (!renewing) close();});
  channel.on('message',row=>{
    void (async()=>{
      if (closed) return;
      if (row?.type === 'reserve' && !current && validLeaseRoute(row.route)) {
        current = managedSwitch(row.route.directory);
        checking = setInterval(()=>{if (!live()) close();},1000);
        const reserved = await isolation.reserve(Object.freeze(row.route),dispatch,close);
        if (closed) {reserved.close();return;}
        reservation = reserved;
        send({type:'reserved',value:reservation.spawnEnv().PI_WINDOW_REMOTE_CHANNEL});
      } else if (row?.type === 'reply' && forwarded && !renewing) {
        const wait = forwarded;
        forwarded = undefined;
        if (row.ok === true) wait.resolve(row.value);
        else wait.reject(unavailable());
      } else if (row?.type === 'commit' && reservation && !forwarded && !renewing && current()) {
        const {binding} = row;
        if (binding?.origin !== identity.issuer || binding?.device !== identity.pc) throw unavailable();
        liveUntil=clock()+MAX_RENEWAL_MS;
        elapsedUntil=elapsed()+MAX_RENEWAL_MS;
        renewing = managedRenewal(binding,live,identity.signCng);
        clearTimeout(deadline);
        deadline=setTimeout(close,MAX_RENEWAL_MS);
        send({type:'committed'});
      } else close();
    })().catch(close);
  });
}
module.exports = {runLease,MAX_RENEWAL_MS};
if (require.main === module && process.connected) {
  try {
    const {readPcIdentity,isolation} = require('./remote-profile.cjs');
    runLease(isolation,readPcIdentity());
  } catch {process.disconnect();process.exitCode=1;}
}
