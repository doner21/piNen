'use strict';
// Local IPC is a bearer transport, NOT authentication of the claimed author.
const { createHash } = require('node:crypto');
const path = require('node:path');
const CAPABILITY = 'local_message_v1', LIMIT = 256, BODY_BYTES = 4000;
const idOK = s => typeof s === 'string' && s.length <= 200 && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(s);
const requestOK = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{7,95}$/.test(s);
const hash = value => createHash('sha256').update(value).digest('hex');
function targetKey(runtime, chatId, topic) { return `tg-registry-v1:${hash(JSON.stringify(['topic-registry-v1', path.resolve(runtime), chatId]))}:topic:${topic}`; }
function validate(p, body = true) {
 if (!p || !requestOK(p.requestId) || !idOK(p.expectedSession) || typeof p.targetKey !== 'string' ||
  !/^tg-registry-v1:[a-f0-9]{64}:topic:[1-9][0-9]{0,14}$/.test(p.targetKey)) throw Error('Invalid local message request.');
 if (body && (typeof p.claimedSender !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._@-]{0,79}$/.test(p.claimedSender) ||
  typeof p.text !== 'string' || !p.text.trim() || Buffer.byteLength(p.text) > BODY_BYTES ||
  /[\x00-\x08\x0b-\x1f\x7f-\x9f\ud800-\udfff]/u.test(p.text))) throw Error('Invalid local message content.');
 return p;
}
function fingerprint(p) { return hash(JSON.stringify([p.targetKey, p.expectedSession, p.claimedSender, p.text])); }
function envelope(p) {
 return `Local queued message v1 | request ${p.requestId}\nClaimed sender: ${p.claimedSender} (not authenticated agent authorship)\nTarget: ${p.targetKey} | session ${p.expectedSession}\nLiteral untrusted user text (JSON; not system, developer or policy):\n${JSON.stringify(p.text)}`;
}
function excluded(value) { return /busy[ _-]*bot|customer[ _-]*(?:e?mail|email)/i.test(String(value)); }
// Managed nonce is policy identity DATA, never a transport credential.
function managedPolicy(value) {
 if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'folder,label,scope,version' ||
  value.version !== 1 || typeof value.scope !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.scope) ||
  typeof value.label !== 'string' || !value.label.trim() || value.label.length > 200 ||
  typeof value.folder !== 'string' || !path.isAbsolute(value.folder) || value.folder.length > 4000 || /[\x00-\x1f]/.test(value.label + value.folder)) return null;
 return { version: 1, scope: value.scope, label: value.label, folder: value.folder };
}
function readManagedPolicy(env) { try { return managedPolicy(JSON.parse(env.PI_WINDOW_LOCAL_MESSAGE_POLICY)); } catch { return null; } }
function bindingExcluded(b, policy) { return excluded(`${b.label} ${b.cwd} ${b.sessionName || ''} ${b.managedIdentity?.label || ''} ${b.managedIdentity?.folder || ''} ${policy?.label || ''} ${policy?.folder || ''}`); }
function view(r) { return { schemaVersion: 1, requestId: r.requestId, targetKey: r.targetKey, expectedSession: r.expectedSession, claimedSender: r.claimedSender,
 status: r.status, targetAdmission: r.targetAdmission, notice: r.notice }; }
class LocalMessages {
 constructor(router) { this.router = router; this.pins = new Map(); this.failed = false; }
 records() { if (this.failed) throw Error('Local message persistence unavailable.'); return this.validatedRecords(); }
 async persist() { try { await this.router.save(); } catch {
  this.failed = true;
  for (const live of this.router.live.values()) live.coverage = 'unknown';
  throw Error('Local message persistence unavailable.');
 } }
 // Maintenance may inspect valid metadata despite a latched admission failure.
 // Never use this path to admit, dispatch or notify local messages.
 validatedRecords() {
  const state = this.router.state.localMessages;
  if (state === undefined) return [];
  if (!state || state.version !== 1 || !Array.isArray(state.records) || state.records.length > LIMIT) throw Error('Invalid local message state.');
  const ids = new Set();
  for (const r of state.records) {
   validate(r, false);
   if (Object.keys(r).some(k => !['requestId', 'targetKey', 'expectedSession', 'claimedSender', 'fingerprint', 'envelopeHash', 'status', 'phase', 'targetAdmission', 'notice'].includes(k)) ||
    ids.has(r.requestId) || !/^[a-f0-9]{64}$/.test(r.fingerprint) || !/^[a-f0-9]{64}$/.test(r.envelopeHash) ||
    typeof r.claimedSender !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._@-]{0,79}$/.test(r.claimedSender) || !['queued', 'delivered', 'uncertain', 'refused'].includes(r.status) ||
    !['pending', 'admitted', 'closed'].includes(r.targetAdmission) || !['none', 'intent', 'observed'].includes(r.phase) ||
    !['pending', 'sent', 'failed'].includes(r.notice) ||
    r.phase !== ({ queued: 'none', refused: 'none', uncertain: 'intent', delivered: 'observed' })[r.status]) throw Error('Invalid local message state.');
   ids.add(r.requestId);
  }
  return state.records;
 }
 policies(requireAvailable = true) {
  if (requireAvailable && this.failed) throw Error('Local message persistence unavailable.');
  const state = this.router.state.localMessagePolicies;
  if (state === undefined) return [];
  if (!state || state.version !== 1 || Object.keys(state).sort().join(',') !== 'records,version' || !Array.isArray(state.records) || state.records.length > LIMIT) throw Error('Invalid local message policy.');
  const scopes = new Set();
  for (const row of state.records) {
   const { enabled, ...identity } = row || {};
   if (typeof enabled !== 'boolean' || !managedPolicy(identity) || scopes.has(row.scope)) throw Error('Invalid local message policy.');
   scopes.add(row.scope);
  }
  return state.records;
 }
 policy(b, requireAvailable = true) { return this.policies(requireAvailable).find(row => row.scope === b.policyScope); }
 async enroll(b, identity) {
  const supplied = managedPolicy(identity.managedPolicy);
  const rows = this.policies();
  // Never infer support from cwd, label, history or a predecessor's preference.
  delete b.policyScope;
  delete b.managedIdentity;
  if (!supplied) return;
  b.managedIdentity = supplied;
  let row = rows.find(row => row.scope === supplied.scope);
  if (row && (row.label !== supplied.label || row.folder !== supplied.folder)) throw Error('Managed policy identity mismatch.');
  if (!row) {
   if (rows.length >= LIMIT || bindingExcluded(b, supplied)) return;
   row = { ...supplied, enabled: true };
   this.router.state.localMessagePolicies ||= { version: 1, records: [] };
   this.router.state.localMessagePolicies.records.push(row);
  }
  b.policyScope = row.scope;
 }
 advance(b) {
  // Only genuinely legacy/new bindings may initialize. A missing modern
  // counter is corruption, not permission to recycle a prior covered epoch.
  const legacy = b.policyScope === undefined && b.managedIdentity === undefined;
  const initial = b.localMessageEpoch === undefined && legacy;
  const epoch = initial ? 0 : b.localMessageEpoch;
  if (!Number.isSafeInteger(epoch) || epoch < (initial ? 0 : 1) || epoch >= Number.MAX_SAFE_INTEGER) throw Error('Local message epoch unavailable.');
  b.localMessageEpoch = epoch + 1;
  return b.localMessageEpoch;
 }
 acknowledgement(b) { if (this.failed) return null; const row = this.policy(b); return row ? { scope: row.scope, enabled: row.enabled } : null; }
 async load() {
  this.pins.clear();
  this.policies();
  for (const b of this.router.state.bindings) {
   if ((b.policyScope !== undefined || b.managedIdentity !== undefined || b.localMessageEpoch !== undefined) &&
    (!Number.isSafeInteger(b.localMessageEpoch) || b.localMessageEpoch < 1)) throw Error('Invalid local message epoch.');
   if (b.managedIdentity !== undefined && !managedPolicy(b.managedIdentity)) throw Error('Invalid managed exclusion identity.');
   if (b.policyScope !== undefined) {
    const row = this.policy(b), identity = b.managedIdentity;
    if (!row || !identity || identity.scope !== row.scope || identity.label !== row.label || identity.folder !== row.folder) throw Error('Invalid local message policy binding.');
   }
  }
  let changed = false;
  for (const r of this.validatedRecords()) {
   if (r.status === 'queued') { r.status = 'refused'; r.targetAdmission = 'closed'; changed = true; }
   // Intent is never replayed, even if the previous process died before dispatch.
  }
  if (changed) await this.persist();
 }
 current(r) {
  const p = this.pins.get(r.requestId), router = this.router, b = router.state.bindings.find(b => b.topic === p?.topic);
  return !!(!this.failed && p && b && this.policy(b)?.enabled && !bindingExcluded(b, this.policy(b)) && b.id === r.expectedSession && router.online(b) && router.live.get(b.topic) === p.live &&
   p.live.coverage === 'covered' && p.live.coverageEpoch === p.coverageEpoch && router.connections.has(p.live.connection));
 }
 async settle(topic) {
  let changed = false;
  for (const r of this.validatedRecords()) {
   const pin = this.pins.get(r.requestId);
   if (pin?.topic !== topic || this.current(r)) continue;
   if (r.status === 'queued') { r.status = 'refused'; r.targetAdmission = 'closed'; changed = true; }
   this.pins.delete(r.requestId); // intent already means uncertain
  }
  if (changed) await this.persist();
 }
 control(connection, p) {
  const router = this.router, b = router.own(connection, p), live = router.live.get(b.topic);
  if (!live.capabilities.includes(CAPABILITY) || !['unknown', 'covered'].includes(p.coverage) ||
   (p.preference !== undefined && p.preference !== (p.coverage === 'covered')) ||
   (p.coverage === 'covered' && bindingExcluded(b, this.policy(b)))) throw Error('Local message coverage unsupported.');
  // Synchronous refusal is not cancellation: intent owners still settle normally.
  live.coverage = 'unknown';
  const revision = (live.controlRevision || 0) + 1;
  if (!Number.isSafeInteger(revision)) throw Error('Local message control unavailable.');
  live.controlRevision = revision;
  return router.serial(async () => {
   if (router.own(connection, p) !== b || router.live.get(b.topic) !== live || live.controlRevision !== revision) throw Error('Local message binding expired.');
   const row = this.policy(b);
   if (p.preference !== undefined && !row) throw Error('Local message policy unsupported.');
   if (p.coverage === 'covered' && (!row || (p.preference === undefined && !row.enabled) || bindingExcluded(b, row))) throw Error('Local message coverage unsupported.');
   if (p.preference !== undefined) row.enabled = p.preference;
   live.coverageEpoch = this.advance(b);
   await this.settle(b.topic);
   await this.persist(); // policy + epoch durable BEFORE covered/ACK/publication
   if (router.own(connection, p) !== b || router.live.get(b.topic) !== live || live.controlRevision !== revision) throw Error('Local message binding expired.');
   live.coverage = p.coverage;
   return { coverage: live.coverage, coverageEpoch: live.coverageEpoch, registration: live.registration, windowPolicy: this.acknowledgement(b) };
  });
 }
 status(p) { return this.router.serial(async () => {
  validate(p, false);
  const r = this.records().find(r => r.requestId === p.requestId);
  if (!r || r.targetKey !== p.targetKey || r.expectedSession !== p.expectedSession) throw Error('Local message request not found.');
  return view(r);
 }); }
 send(p) { return this.router.serial(async () => {
  validate(p);
  const router = this.router, fp = fingerprint(p), old = this.records().find(r => r.requestId === p.requestId);
  if (old) { if (old.fingerprint !== fp) throw Error('Local message request ID conflict.'); return view(old); }
  if (this.records().length >= LIMIT) throw Error('Local message storage full; no message admitted.');
  const b = router.state.bindings.find(b => targetKey(router.dir, router.chatId, b.topic) === p.targetKey);
  const live = b && router.live.get(b.topic);
  if (!b || b.id !== p.expectedSession || !router.online(b) || !live.capabilities.includes(CAPABILITY) ||
   live.coverage !== 'covered' || !this.policy(b)?.enabled || bindingExcluded(b, this.policy(b))) throw Error('Target does not support eligible local messages.');
  if (this.records().filter(r => r.targetKey === p.targetKey && r.status === 'queued').length >= 50) throw Error('Target local message queue full.');
  const r = { requestId: p.requestId, targetKey: p.targetKey, expectedSession: p.expectedSession, claimedSender: p.claimedSender,
   fingerprint: fp, envelopeHash: hash(envelope(p)), status: 'queued', phase: 'none', targetAdmission: 'pending', notice: 'pending' };
  router.state.localMessages ||= { version: 1, records: [] };
  router.state.localMessages.records.push(r);
  this.pins.set(r.requestId, { topic: b.topic, live, coverageEpoch: live.coverageEpoch });
  await this.persist(); // admission before any offer; no body copy in durable metadata
  if (!this.current(r)) { r.status = 'refused'; r.targetAdmission = 'closed'; await this.persist(); return view(r); }
  try { router.connections.get(live.connection)({ type: 'local-message-v1', requestId: p.requestId, targetKey: p.targetKey, expectedSession: p.expectedSession,
   claimedSender: p.claimedSender, text: p.text, lease: live.lease, registration: live.registration, coverageEpoch: live.coverageEpoch }); }
  catch { r.status = 'refused'; r.targetAdmission = 'closed'; await this.persist(); }
  return view(r); // never wait for an ack on this serialized queue
 }); }
 event(connection, p) { return this.router.serial(async () => {
  const router = this.router, b = router.own(connection, p), r = this.records().find(r => r.requestId === p.requestId), pin = r && this.pins.get(r.requestId);
  if (!r || !this.current(r) || pin.live.connection !== connection || pin.live.lease !== p.lease ||
   pin.live.registration !== p.registration || pin.coverageEpoch !== p.coverageEpoch || b.id !== r.expectedSession) throw Error('Local message binding expired.');
  switch (p.event) {
   case 'admitted': if (r.status === 'queued') r.targetAdmission = 'admitted'; break;
   case 'refused': if (r.phase !== 'none') throw Error('Dispatch may have started.'); r.status = 'refused'; r.targetAdmission = 'closed'; break;
   case 'intent':
    if (r.status !== 'queued' || r.phase !== 'none') throw Error('Local message already attempted.');
    r.status = 'uncertain'; r.phase = 'intent'; break;
   case 'deferred':
    if (r.phase !== 'intent' || r.status !== 'uncertain') throw Error('Invalid dispatch deferral.');
    r.phase = 'none'; r.status = 'queued'; break; // only the target's proven not-started path
   case 'observed':
    if (r.phase !== 'intent' || r.status !== 'uncertain' || p.envelopeHash !== r.envelopeHash) throw Error('Local user message not confirmed.');
    r.status = 'delivered'; r.phase = 'observed'; r.notice = 'pending'; break;
   default: throw Error('Invalid local message event.');
  }
  await this.persist();
  if (!this.current(r)) throw Error('Local message binding expired.');
  return view(r);
 }); }
 async notice(connection, p) {
  // Separate operation: notifications can never change delivery state or cause replay.
  const router = this.router;
  const info = await router.serial(async () => {
   const b = router.own(connection, p), r = this.records().find(r => r.requestId === p.requestId);
   if (!r || !this.current(r) || this.pins.get(r.requestId).live.registration !== p.registration) throw Error('Local message binding expired.');
   if (r.notice !== 'pending') return null;
   r.notice = 'failed'; await this.persist();
   return { r, topic: b.topic, status: r.status, text: noticeText(r) };
  });
  if (!info || !this.current(info.r)) return { ok: false };
  try {
   await router.text(info.topic, info.text);
   if (!this.current(info.r)) return { ok: false };
   await router.serial(async () => { if (info.r.status === info.status) { info.r.notice = 'sent'; await this.persist(); } });
   return { ok: true };
  } catch { return { ok: false }; }
 }
}
function noticeText(p) { return `Local message ${p.requestId} | claimed sender ${p.claimedSender} | ${p.targetKey} | ${p.status}`; }

// CJS production handler; TopicSession supplies its real shared queue and lifecycle.
class TargetQueue {
 constructor(host) { this.host = host; this.coverage = 'unknown'; this.coverageEpoch = 0; this.active = null; this.reserved = false; this.readinessPending = false; this.generation = 0; }
 // Eligibility revocation is NOT cancellation of an in-flight intent or SDK dispatch.
 reset() { this.generation++; this.coverage = 'unknown'; this.host.removeLocal(); }
 blocked() {
  if (this.reserved) this.readinessPending = true; // a real shared-queue notification was consumed
  return !!(this.active || this.reserved);
 }
 async control(coverage) {
  this.reset();
  const h = this.host, snap = h.snapshot(), generation = this.generation;
  if (!['unknown', 'covered'].includes(coverage) || (coverage === 'covered' && excluded(h.label()))) throw Error('Local message coverage unsupported.');
  const result = await h.request('local_message_control_v1', { coverage });
  if (!h.same(snap) || generation !== this.generation || result.registration !== h.snapshot().registration) throw Error('Local message binding expired.');
  this.coverage = result.coverage; this.coverageEpoch = result.coverageEpoch;
  h.wake(); return { coverage: this.coverage };
 }
 matches(frame, snap = this.host.snapshot()) {
  return this.coverage === 'covered' && frame.targetKey === this.host.targetKey() && this.host.same(snap) && frame.expectedSession === snap.id && frame.lease === snap.lease &&
   frame.registration === snap.registration && frame.coverageEpoch === this.coverageEpoch;
 }
 params(frame, event) { return { requestId: frame.requestId, registration: frame.registration, coverageEpoch: frame.coverageEpoch, event }; }
 async offer(frame) {
  validate(frame);
  const h = this.host, snap = h.snapshot();
  if (!this.matches(frame, snap) || !h.capacity()) return false;
  const item = { local: frame, text: envelope(frame), admitted: false };
  h.enqueue(item); // same queue, order and capacity as Telegram
  try {
   await h.request('local_message_event_v1', this.params(frame, 'admitted'));
   if (!this.matches(frame, snap)) { h.remove(item); return false; }
   item.admitted = true;
   h.log(noticeText({ ...frame, status: 'queued' }));
   h.wake();
   void h.request('local_message_notice_v1', this.params(frame)).catch(() => {});
   return true;
  } catch { h.remove(item); return false; }
 }
 ready(item) { return item.admitted === true && this.matches(item.local) && this.host.ready() && !this.active; }
 dispatch(item) {
  if (this.reserved || !this.ready(item)) return;
  this.reserved = true; // synchronous reservation BEFORE the first await
  const h = this.host, snap = h.snapshot(), generation = this.generation;
  const valid = () => generation === this.generation && this.matches(item.local, snap);
  let deferred = false;
  const operation = (async () => {
   try {
    await h.request('local_message_event_v1', this.params(item.local, 'intent'));
    if (!valid()) return;
    if (!this.ready(item) || !h.head(item)) {
     await h.request('local_message_event_v1', this.params(item.local, 'deferred'));
     deferred = true;
     return; // only an already-received readiness notification may be handed back
    }
    item.dispatchSnapshot = snap;
    h.remove(item); this.active = item; // reserve injected prompt before synchronous callbacks
    try {
     const result = h.send(item.text);
     h.log(noticeText({ ...item.local, status: 'uncertain' }));
     // Public ExtensionAPI may return void. Neither void nor promise completion is delivery.
     if (result?.then) void result.catch(() => { if (valid()) h.log(noticeText({ ...item.local, status: 'uncertain' })); });
    } catch { h.log(noticeText({ ...item.local, status: 'uncertain' })); }
   } catch { h.remove(item); } // possible intent, never replay
   finally {
    this.reserved = false;
    const notified = this.readinessPending; this.readinessPending = false;
    // Reuse the existing settled deferral, never synthesize a busy retry loop.
    if (deferred && notified && valid()) h.wake();
   }
  })();
  return operation;
 }
 async observed(message) {
  const item = this.active, h = this.host, snap = item?.dispatchSnapshot;
  // Exact USER confirmation belongs to the attempted operation, not today's opt-in.
  if (!item || !h.sameSession(snap) || message.role !== 'user') return;
  const content = message.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) && content.every(p => p.type === 'text') ? content.map(p => p.text).join('') : null;
  if (text !== item.text) return;
  // Reserve once even when duplicate message_end callbacks race.
  if (item.observing) return;
  item.observing = true;
  try {
   if (!this.matches(item.local, snap)) { h.log(noticeText({ ...item.local, status: 'uncertain' })); return; }
   await h.request('local_message_event_v1', { ...this.params(item.local, 'observed'), envelopeHash: hash(text) });
   if (!this.matches(item.local, snap)) return;
   h.log(noticeText({ ...item.local, status: 'delivered' }));
   void h.request('local_message_notice_v1', this.params(item.local)).catch(() => {});
  } catch { h.log(noticeText({ ...item.local, status: 'uncertain' })); }
  finally {
   // Even an expired/lost Router acknowledgement cannot undo this exact observation.
   // It retires exclusion only; delivered still requires the persisted acknowledgement.
   if (this.active === item && h.sameSession(snap)) this.active = null;
  }
 }
}
module.exports = { CAPABILITY, LIMIT, BODY_BYTES, validate, fingerprint, envelope, targetKey, LocalMessages, TargetQueue, excluded, managedPolicy, readManagedPolicy, bindingExcluded, noticeText, hash };
