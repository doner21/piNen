'use strict';
const pending = new Map();
// Presentation veto only. A fresh managed process has a single launch.
// Keep an unconfirmed selection out of independent discovery, including on reload.
let provisional;
const unconfirmed = id => provisional?.id === id;
const unavailable = () => new Error('Managed Remote first turn unavailable');

// Process-local rendezvous between the admitted bootstrap and the standard
// Telegram startup. A request file alone cannot supply a gate.
function registerStartup({window,directory,session}, start) {
  if (pending.has(window)) throw unavailable();
  const entry = {directory,start,id:session};
  if(session)provisional=entry;
  pending.set(window,entry);
  return () => { if (pending.get(window) === entry) pending.delete(window); };
}

function waitForManagedStartup(request, ctx) {
  const entry = pending.get(request.nonce);
  if (request.managedRemote !== 1 || !entry || entry.directory !== request.launchDir) throw unavailable();
  pending.delete(request.nonce);
  if(!entry.id)return entry.start(ctx, request.instruction);
  if(ctx.sessionManager.getSessionId()!==entry.id)throw unavailable();
  return Promise.resolve(entry.start(ctx,request.instruction)).then(gate=>Object.freeze({
    current:()=>gate.current(),accepted:m=>gate.accepted(m),
    published(){
      gate.current();
      if(provisional===entry && ctx.sessionManager.getSessionId()===entry.id)provisional=undefined;
    }
  }));
}
module.exports = {registerStartup,waitForManagedStartup,unconfirmed};
