'use strict';
// Router-owned observations, using routes.json and its existing sweep. No timer,
// discovery, PID guesses, prompt injection, replay or alternate ownership store.
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const INSTRUCTION = 'read your RESUME and carry on';
const generation = (b, live) => JSON.stringify([b.topic,b.id,b.sessionFile,b.pid,live.registration]);
const replacement = (o,b) => b!==o.b && typeof o.target==='string' && typeof b.sessionFile==='string' &&
 path.resolve(o.target).toLowerCase()===path.resolve(b.sessionFile).toLowerCase();
function validate(value) {
 if (value === undefined) return;
 if (!Array.isArray(value) || value.length > 4096) throw Error('Invalid supervisor reservations');
 const keys = new Set();
 for (const r of value) {
  if (!r || typeof r.generation !== 'string' || keys.has(r.generation) || typeof r.operation !== 'string' || !/^[a-f0-9]{32}$/.test(r.operation) ||
      !Number.isSafeInteger(r.topic) || r.topic <= 1 || !['notice-reserved','notice-sent','tell-only','close-reserved','closed','open-reserved','opened','cancelled','unknown'].includes(r.stage)) throw Error('Invalid supervisor reservation');
  keys.add(r.generation);
 }
}
class Supervisor {
 constructor(router, { tabs, open } = {}) { this.router=router; this.tabs=tabs; this.open=open; this.observed=new Map(); this.jobs=new Set(); this.failed=false; }
 track(work) {
  const joined=Promise.resolve(work).catch(()=>{this.router.lastError='Supervisor outcome unknown; no retry.';});
  this.jobs.add(joined); void joined.then(()=>this.jobs.delete(joined)); return joined;
 }
 stop() {
  if(this.stopping) return this.stopping;
  this.failed=true;
  for(const o of this.observed.values()) {o.cancelled=true;o.resolve?.('unknown');}
  return this.stopping=Promise.resolve(this.tabs?.close?.());
 }
 observe(b,live) {
  // Fresh replacements may register without parentSession and obtain another
  // topic. The declared target file, not cwd/label, establishes succession.
  for(const prior of this.observed.values()) if(replacement(prior,b)) { prior.cancelled=true; prior.resolve?.('refused'); }
  const old=this.observed.get(b.topic); if(old) { old.cancelled=true; old.resolve?.('refused'); }
  const o={b,live,key:generation(b,live),last:live.heartbeat,cancelled:false,suppressed:false}; this.observed.set(b.topic,o);
  if(this.router.state.supervisor?.some(r=>r.generation===o.key)) return;
  // Capture only an actually registered, unprotected owning generation. Never
  // hold the registration tail awaiting an OS observer or terminal automation.
  if(!this.failed && this.tabs && live.capabilities?.includes('supervisor_shutdown_v1') && !this.router.retirementExcluded(b)) this.track((async()=>{
   try {
    const capture=old?.capture && old.capture.pid===b.pid && this.tabs.state(old.capture)==='live' ? old.capture : await this.tabs.capture(b.pid);
    if(!capture || !this.current(o)) return;
    // A live owning transport confirms capture occurred while THIS generation
    // still existed. Without this receipt, a reused PID cannot become an
    // exited-process recovery target, even if a foreign handle later signals.
    o.candidate=capture; o.captureOperation=randomBytes(16).toString('hex');
    const send=this.router.connections.get(live.connection);
    send?.({type:'supervisor-capture-v1',operation:o.captureOperation,birth:capture.birth,id:b.id,lease:live.lease,pid:b.pid,sessionFile:b.sessionFile,registration:live.registration,topic:b.topic,chatId:this.router.chatId});
   } catch {}
  })());
 }
 heartbeat(b,live) {
  const o=this.observed.get(b.topic);
  if(!o || o.key!==generation(b,live)) { this.observe(b,live); return; }
  o.last=live.heartbeat; if(o.record) { o.cancelled=true; o.resolve?.('refused'); }
 }
 reconnect(b,live) { this.observe(b,live); }
 suppress(b) { const o=this.observed.get(b.topic); if(o) {o.suppressed=true;o.cancelled=true;o.resolve?.('refused');} }
 disconnected(connection) { for(const o of this.observed.values()) if(o.live.connection===connection) o.resolve?.('unknown'); }
 captured(connection,p) {
  const o=this.observed.get(p.topic),live=this.router.live.get(p.topic);
  if(!o || !this.current(o) || !live || live!==o.live || live.connection!==connection || !this.router.connections.has(connection) ||
     p.id!==o.b.id || p.pid!==o.b.pid || p.lease!==live.lease || p.sessionFile!==o.b.sessionFile || p.registration!==live.registration ||
     p.operation!==o.captureOperation || o.candidate?.pid!==p.pid || p.birth!==o.candidate?.birth || p.status!=='captured') throw Error('Supervisor capture refused');
  o.capture=o.candidate; o.candidate=undefined; return {ok:true};
 }
 current(o) { return !this.failed && !o.cancelled && !o.suppressed && o.b.loggedOn===true && this.observed.get(o.b.topic)===o &&
  this.router.state.bindings.includes(o.b) && generation(o.b,{registration:o.b.transportOwner?.registration})===o.key && !this.router.retirement(o.b) &&
  !this.router.state.bindings.some(b=>replacement(o,b) && this.router.live.get(b.topic)?.registration===b.transportOwner?.registration && b.transportOwner?.registration); }
 event(connection,p) {
  const b=this.router.state.bindings.find(b=>b.topic===p.topic),o=b&&this.observed.get(b.topic),live=this.router.live.get(p.topic);
  if(!o || !live || live.connection!==connection || !this.router.connections.has(connection) || b.id!==p.id || live.lease!==p.lease ||
      b.sessionFile!==p.sessionFile || b.pid!==p.pid || live.registration!==p.registration || !b.loggedOn) throw Error('Shutdown event binding refused');
  // An owning supervisor-requested quit is part of the already reserved attempt.
  if(o.record && p.operation===o.record.operation && p.reason==='quit') { o.resolve?.('requested'); return {ok:true}; }
  if(p.reason==='quit') { o.suppressed=true; o.cancelled=true; o.resolve?.('refused'); return {ok:true}; }
  if(!['new','resume','fork'].includes(p.reason) || typeof p.targetSessionFile!=='string' || !path.isAbsolute(p.targetSessionFile) || p.targetSessionFile===b.sessionFile) throw Error('Unsupported shutdown event');
  o.shutdownAt=this.router.now(); o.target=p.targetSessionFile; return {ok:true};
 }
 result(connection,p) {
  const o=this.observed.get(p.topic),live=this.router.live.get(p.topic);
  if(!o?.record || !live || live.connection!==connection || !this.router.connections.has(connection) || p.id!==o.b.id || p.lease!==live.lease ||
     p.sessionFile!==o.b.sessionFile || p.registration!==live.registration || p.operation!==o.record.operation) throw Error('Supervisor result refused');
  o.resolve?.(['requested','busy','unsupported','refused'].includes(p.status)?p.status:'unknown'); return {ok:true};
 }
 stage(o,stage,inTail=false) {
  const persist=async()=>{
   if(this.failed) return false; // Retired router jobs cannot write late outcomes.
   o.record.stage=stage;
   try { await this.router.save(); return true; }
   catch { this.failed=true; this.router.lastError='Supervisor persistence unavailable; no further effects.'; return false; }
  };
  // State/persistence uses the existing queue; only effects are detached. This
  // prevents a late independent save from overwriting a newer router update.
  return inTail ? persist() : this.router.serial(persist);
 }
 async sweep() {
  if(this.failed) return;
  validate(this.router.state.supervisor);
  for(const o of this.observed.values()) {
   if(!this.current(o) || o.record || this.router.now()-(o.shutdownAt ?? o.last)<(o.shutdownAt===undefined?300000:180000)) continue;
   const records=this.router.state.supervisor ||= [];
   if(records.some(r=>r.generation===o.key) || records.length>=4096) continue;
   o.record={generation:o.key,operation:randomBytes(16).toString('hex'),topic:o.b.topic,stage:'notice-reserved'};records.push(o.record);
   if(!await this.stage(o,'notice-reserved',true)) return;
   this.track(this.run(o)); // Deliberately NOT returned/awaited on Router.tail.
  }
 }
 async failure(o,stage,reason) {
  if(!this.current(o)) return this.stage(o,'cancelled');
  if(o.record.failureNoticeAttempted) return this.stage(o,stage);
  o.record.failureNoticeAttempted=true;
  if(!await this.stage(o,stage) || !this.current(o)) return;
  try { await this.router.text(o.b.topic,`Pi supervision: automatic reopen did not complete (${reason}); stopped, no retry.`); }
  catch { this.router.lastError='Supervisor failure report unconfirmed; no retry.'; }
 }
 async run(o) {
  if(!this.current(o)) return this.stage(o,'cancelled');
  try {
   await this.router.text(o.b.topic,`Pi supervision: ${o.shutdownAt===undefined?'no heartbeat for 5 minutes':'replacement shutdown event received; no successor for 3 minutes'}. Recovery is one attempt only; unsafe or unsupported targets are tell-only.`);
   if(!this.current(o)) return this.stage(o,'cancelled');
   if(!await this.stage(o,'notice-sent')) return;
   const current=()=>this.current(o) && !this.router.retirementExcluded(o.b);
   if(!current() || !this.tabs || !this.open || !o.capture) return this.stage(o,'tell-only');
   if(!await this.stage(o,'close-reserved') || !current()) return;
   const live=this.router.live.get(o.b.topic), send=live && this.router.connections.get(live.connection);
   let status;
   if(this.tabs.state(o.capture)==='exited') status='requested';
   else if(send && live===o.live && live.capabilities.includes('supervisor_shutdown_v1')) {
    const answer=new Promise(resolve=>{o.resolve=resolve;});
    send({type:'supervisor-shutdown-v1',operation:o.record.operation,id:o.b.id,lease:live.lease,pid:o.b.pid,sessionFile:o.b.sessionFile,registration:live.registration,topic:o.b.topic,chatId:this.router.chatId});
    status=await answer; o.resolve=undefined;
   } else return this.stage(o,'tell-only');
   if(!current()) return this.stage(o,'cancelled');
   if(status!=='requested') return this.failure(o,status==='unknown'?'unknown':'tell-only',status==='unknown'?'shutdown unconfirmed':status);
   const closed=await this.tabs.finish(o.capture,current);
   if(!current()) return this.stage(o,'cancelled');
   if(!['gone','closed'].includes(closed)) return this.failure(o,'unknown','tab close unconfirmed');
   if(!await this.stage(o,'closed') || !current()) return;
   if(!await this.stage(o,'open-reserved') || !current()) return;
   const result=await this.open({mode:'open',target:o.b.cwd,instruction:INSTRUCTION},current);
   if(!Number.isSafeInteger(result?.topic) || result.topic<=1 || typeof result.label!=='string' || !result.label) return this.failure(o,'unknown','new window unconfirmed');
   await this.stage(o,'opened');
  } catch {
   const noticeConfirmed=o.record.stage!=='notice-reserved';
   this.router.lastError='Supervisor notice/close/open unconfirmed; no retry.';
   if(noticeConfirmed) await this.failure(o,'unknown','close or open unconfirmed');
   else await this.stage(o,'unknown'); // An uncertain initial notice is not resent.
  }
 }
}
module.exports={Supervisor,validate,INSTRUCTION};
