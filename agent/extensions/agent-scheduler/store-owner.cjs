'use strict';
// Native, built-ins-only authority. Persistent records are correlation, never grants.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { setTimeout: wait } = require('node:timers/promises');
const storeRenameDelays = [10, 25, 50, 100, 200];
const windowsContention = new Set(['EACCES', 'EBUSY', 'EPERM']);
const launches = new WeakMap(), owners = new WeakMap(), factories = new WeakMap();
const sharedChains = new Map();
const operations = new AsyncLocalStorage();
const CONTROL = '.scheduler-namespace-v1', BIRTH = '.scheduler-birth-v1.json';
const fail = () => { throw Error('Scheduler namespace/host authority unavailable.'); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const physical = file => {
 const absolute = path.resolve(file);
 for (let p = absolute;; p = path.dirname(p)) {
  const st = fs.lstatSync(p, { bigint: true });
  if (st.isSymbolicLink()) fail();
  if (p === path.dirname(p)) break;
 }
 const real = fs.realpathSync(absolute);
 if (path.relative(real, absolute) !== '') fail();
 return real;
};
const identity = file => {
 const canonical = physical(file), st = fs.lstatSync(canonical, { bigint: true });
 if (!st.isDirectory() && (!st.isFile() || st.nlink !== 1n)) fail();
 return Object.freeze({ path: canonical, dev: String(st.dev), ino: String(st.ino) });
};
const checkIdentity = id => { if (!id || !same(id, identity(id.path))) fail(); };
const regular = file => { const id = identity(file); if (!fs.lstatSync(file).isFile()) fail(); return id; };
const readRecord = file => { regular(file); return JSON.parse(fs.readFileSync(file, 'utf8')); };
function publish(file, value) {
 const fd = fs.openSync(file, 'wx', 0o600);
 let opened;
 try {
  const stat = fs.fstatSync(fd, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n) fail();
  opened = { dev: String(stat.dev), ino: String(stat.ino) };
  fs.writeFileSync(fd, JSON.stringify(value));
 } finally { fs.closeSync(fd); }
 const published = regular(file); if (!same(opened, published)) fail();
 return published;
}
const token = () => Object.freeze(Object.create(null));
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
 && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const paths = dir => Object.freeze({ dir, store: path.join(dir, 'scheduler.json'), lock: path.join(dir, 'scheduler.lock'), leases: path.join(dir, 'scheduler-sessions') });
function designation(dir, restricted) {
 const directory = identity(dir), control = path.join(directory.path, CONTROL);
 let created = false;
 try { fs.mkdirSync(control); created = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
 if (created) {
  // A birth seal prevents missing designation from turning into ordinary first use.
  if (!restricted && fs.existsSync(path.join(path.dirname(dir), BIRTH))) fail();
  const value = { version: 1, mode: restricted ? 'restricted' : 'shared', directory, nonce: randomUUID() };
  publish(path.join(control, 'designation.json'), value);
  publish(path.join(control, 'complete.json'), { version: 1, digest: digest(JSON.stringify(value)) });
 }
 const value = readRecord(path.join(control, 'designation.json'));
 const complete = readRecord(path.join(control, 'complete.json'));
 if (!exactKeys(value, ['version', 'mode', 'directory', 'nonce']) || value.version !== 1 || !['shared', 'restricted'].includes(value.mode)
  || typeof value.nonce !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.nonce)
  || !exactKeys(value.directory, ['path', 'dev', 'ino']) || !same(value.directory, directory)
  || value.directory.path !== directory.path || !exactKeys(complete, ['version', 'digest']) || complete.version !== 1
  || complete.digest !== digest(JSON.stringify(value))) fail();
 if (restricted && (!created || value.mode !== 'restricted')) fail();
 if (!restricted && (value.mode !== 'shared' || fs.existsSync(path.join(path.dirname(dir), BIRTH))
  || ['host-claim.json', 'closed.json', 'uncertain.json'].some(file => fs.existsSync(path.join(control, file))))) fail();
 return { value, directory, control: identity(control), designation: regular(path.join(control, 'designation.json')), complete: regular(path.join(control, 'complete.json')) };
}
function checkDesignation(ns) {
 checkIdentity(ns.directory); checkIdentity(ns.control); checkIdentity(ns.designation); checkIdentity(ns.complete);
 const value = readRecord(ns.designation.path), complete = readRecord(ns.complete.path);
 if (JSON.stringify(value) !== JSON.stringify(ns.value) || !exactKeys(complete, ['version', 'digest']) || complete.version !== 1 || complete.digest !== digest(JSON.stringify(value))) fail();
}
async function createFreshSchedulerLaunch(runtimeRoot) {
 const root = identity(runtimeRoot);
 const dir = await fsp.mkdtemp(path.join(root.path, 'launch-'));
 checkIdentity(root);
 const capability = token(); launches.set(capability, { root, launch: identity(dir) });
 return Object.freeze({ capability, directory: dir });
}
function createFreshSchedulerNamespace(capability) {
 const launch = launches.get(capability); if (!launch || launch.namespace || launch.sealed) fail();
 checkIdentity(launch.launch);
 const dir = path.join(launch.launch.path, 'agent'); fs.mkdirSync(dir);
 const ns = designation(dir, true); launch.namespace = ns;
 launch.birth = publish(path.join(launch.launch.path, BIRTH), { version: 1, launch: launch.launch, namespace: ns.directory, designation: ns.value });
 return ns.directory.path;
}
function implementations() {
 const owner = regular(__filename), scheduler = regular(path.join(path.dirname(owner.path), 'index.ts'));
 return { owner: { ...owner, hash: digest(fs.readFileSync(owner.path)) }, scheduler: { ...scheduler, hash: digest(fs.readFileSync(scheduler.path)) } };
}
function sealSchedulerLaunch(capability, requestFile, bootstrapFile) {
 const launch = launches.get(capability); if (!launch || !launch.namespace || launch.sealed) fail();
 checkIdentity(launch.launch); checkDesignation(launch.namespace); checkIdentity(launch.birth);
 const request = readRecord(requestFile), file = regular(requestFile), project = identity(request.folder);
 if (path.dirname(file.path) !== launch.launch.path || request.launchDir !== launch.launch.path || request.agentDir !== launch.namespace.directory.path || typeof request.nonce !== 'string' || !request.nonce) fail();
 const implementation = implementations(), bootstrap = regular(bootstrapFile);
 publish(path.join(launch.launch.path, '.scheduler-request-v1.json'), { version: 1, request: file, hash: digest(fs.readFileSync(file.path)), nonce: request.nonce,
  launch: launch.launch, namespace: launch.namespace.directory, project, birth: launch.birth, implementation, bootstrap: { ...bootstrap, hash: digest(fs.readFileSync(bootstrap.path)) } });
 launch.sealed = true;
}
function claimSchedulerHost(requestFile) {
 const file = regular(requestFile), request = readRecord(file.path), launch = identity(path.dirname(file.path));
 const sealFile = path.join(launch.path, '.scheduler-request-v1.json');
 if (!fs.existsSync(sealFile)) {
  // Only total absence of the restricted publication chain is legacy ordinary.
  // Any supplied/incomplete authority refuses instead of degrading to omission.
  if (fs.existsSync(path.join(launch.path, BIRTH))) fail();
  if (typeof request.agentDir === 'string' && fs.existsSync(path.join(request.agentDir, CONTROL))) designation(physical(request.agentDir), false);
  return undefined;
 }
 const seal = readRecord(sealFile);
 if (seal.version !== 1 || seal.request.path !== file.path || !same(seal.request, file) || seal.hash !== digest(fs.readFileSync(file.path))
  || seal.nonce !== request.nonce || request.launchDir !== launch.path || request.agentDir !== seal.namespace.path || request.folder !== seal.project.path
  || JSON.stringify(seal.implementation) !== JSON.stringify(implementations())) fail();
 for (const id of [seal.launch, seal.namespace, seal.project, seal.birth, seal.bootstrap]) checkIdentity(id);
 if (seal.bootstrap.hash !== digest(fs.readFileSync(seal.bootstrap.path))) fail();
 const birth = readRecord(seal.birth.path);
 if (birth.version !== 1 || !same(birth.launch, launch) || !same(birth.namespace, seal.namespace)) fail();
 const control = path.join(seal.namespace.path, CONTROL), value = readRecord(path.join(control, 'designation.json'));
 const ns = { value, directory: seal.namespace, control: identity(control), designation: regular(path.join(control, 'designation.json')), complete: regular(path.join(control, 'complete.json')) };
 checkDesignation(ns);
 if (value.mode !== 'restricted' || JSON.stringify(value) !== JSON.stringify(birth.designation)) fail();
 // One-use even for duplicate native instances, uncertainty and natural closure.
 const claim = publish(path.join(control, 'host-claim.json'), { version: 1, request: file, nonce: randomUUID() });
 const owner = token();
 owners.set(owner, { ns, claim, claimHash: digest(fs.readFileSync(claim.path)), birthHash: digest(fs.readFileSync(seal.birth.path)), seal, runtime: undefined, state: 'open', generations: new Set(), loads: new Set(), owned: new Set(), failures: [], chain: Promise.resolve() });
 return owner;
}
function ownerRecord(owner) { const rec = owners.get(owner); if (!rec) fail(); return rec; }
function attachSchedulerRuntime(owner, runtime) {
 const rec = ownerRecord(owner); if (rec.runtime || rec.state !== 'open' || !runtime?.session) fail(); rec.runtime = runtime;
}
function checkHost(rec) {
 if (rec.uncertain) fail(); checkOpenHostIdentity(rec);
}
function checkOpenHostIdentity(rec) {
 if (rec.state !== 'open') fail(); checkDesignation(rec.ns); checkIdentity(rec.claim);
 checkIdentity(rec.seal.birth); checkIdentity(rec.seal.project); checkIdentity(rec.seal.launch); checkIdentity(rec.seal.request);
 if (digest(fs.readFileSync(rec.claim.path)) !== rec.claimHash || digest(fs.readFileSync(rec.seal.birth.path)) !== rec.birthHash
  || digest(fs.readFileSync(rec.seal.request.path)) !== rec.seal.hash) fail();
}
// The SDK dependency descriptor records both per-read physical identity and
// executable content. Across generations only, compare the selected topology,
// canonical paths and bytes. Leave within-load identity checks in the SDK.
function dependencyContent(descriptor) {
 const { mode, loader, jiti, aliases } = JSON.parse(descriptor);
 const pin = record => {
  if (typeof record?.entry !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) fail();
  return [record.entry, record.sha256];
 };
 if (!['aliases', 'embedded', 'source'].includes(mode)) fail();
 return JSON.stringify([mode, pin(loader), pin(jiti), aliases.map(([name, record]) => [name, pin(record)])]);
}
function checkSchedulerSource(rec, source) {
 const expected = rec.seal.implementation.scheduler;
 if (source.kind !== 'file' || source.entry !== expected.path || source.sha256 !== expected.hash ||
     !same(source.physical, regular(expected.path))) fail();
 // The first grant still requires the physical file sealed by the launcher.
 if (rec.dependencies === undefined && !same(source.physical, expected)) fail();
 const dependencies = dependencyContent(source.dependencies);
 if (rec.dependencies !== undefined && rec.dependencies !== dependencies) fail();
 return dependencies;
}
function checkSchedulerSuccessor(owner, resolveSource) {
 const rec = ownerRecord(owner);
 checkHost(rec);
 const expectedOwner = rec.seal.implementation.owner;
 if (digest(fs.readFileSync(regular(expectedOwner.path).path)) !== expectedOwner.hash) fail();
 checkSchedulerSource(rec, resolveSource(rec.seal.implementation.scheduler.path));
}
function createSchedulerHostAdapter(owner, { refresh } = {}) {
 const rec = ownerRecord(owner);
 const provisional = () => refresh && rec.runtime?.session === refresh.predecessor;
 const checkPreparation = () => { if (provisional() && !refresh.current() || refresh?.signal.aborted) fail(); };
 const failure = error => { if (!provisional() && !refresh?.signal.aborted) { rec.failures.push(error); rec.uncertain = true; } };
 return Object.freeze({
  beforeLoad(source, loadIdentity) {
   checkPreparation(); checkHost(rec);
   // Unknown code is still loadable in ordinary configuration. It is not coverage.
   if (rec.runtime?.cooperativeReplacement?.mode === 'reserved') fail();
   if (source.kind !== 'file' || source.entry !== rec.seal.implementation.scheduler.path) {
    rec.coverageUnavailable = true;
    for (const row of rec.loads) row.unavailable?.();
    return undefined;
   }
   rec.dependencies = checkSchedulerSource(rec, source);
   const grant = token(), row = { rec, source, loadIdentity, state: 'provisional', cleanup: undefined, generation: undefined };
   factories.set(grant, row); rec.loads.add(row); return grant;
  },
  beforeEffect(grant) {
   // This is only an additional cooperative guard on updated extension APIs,
   // not attestation of providers, custom editors or direct background writers.
   if (grant === undefined && rec.runtime?.cooperativeReplacement?.mode === 'reserved') fail();
  },
  beforeReuse(grant, source) {
   checkHost(rec);
   if (grant !== undefined) { const row = factories.get(grant); if (!row || row.rec !== rec || row.state !== 'provisional' || row.source.sha256 !== source.sha256) fail(); }
  },
  bindGeneration(grant, generation) {
   if (grant === undefined) return;
   checkPreparation(); checkHost(rec); const row = factories.get(grant);
   if (!row || row.rec !== rec || row.state !== 'provisional' || row.generation) fail();
   if (typeof generation.id !== 'string' || !generation.id || (generation.file !== undefined && (typeof generation.file !== 'string' || !path.isAbsolute(generation.file)))) fail();
   if (physical(generation.manager.getCwd()) !== rec.seal.project.path || physical(generation.runner.createContext().cwd) !== rec.seal.project.path) fail();
   if (generation.session.sessionManager !== generation.manager || generation.session.extensionRunner !== generation.runner
    || generation.extensionManager !== generation.runner.createContext().sessionManager) fail();
   row.generation = Object.freeze({ ...generation }); row.state = 'active'; rec.generations.add(row);
  },
  retireGeneration(grant) { if (grant !== undefined) retireFactory(grant); },
  async joinGeneration(grant) { if (grant !== undefined) await joinFactory(grant); },
  discardUnboundLoad(grant) { if (grant !== undefined) { const row = factories.get(grant); if (!row || row.rec !== rec) fail(); retireFactory(grant); } },
  // Captured native owner, not a factory-supplied capability or event-bus report.
  loadCleanupFailure: failure,
  sessionFailure: failure,
 });
}
async function holdSchedulerForSwitch(owner, session, signal) {
 const rec = ownerRecord(owner);
 checkHost(rec);
 if (rec.runtime?.session !== session) fail();
 const rows = [...rec.generations].filter(row => row.state === 'active' && row.generation.session === session);
 if (rows.length !== 1 || typeof rows[0].hold !== 'function') fail();
 return rows[0].hold(signal);
}
function registerSchedulerCleanup(grant, cleanup, unavailable, hold) {
 if (grant === undefined) return;
 const row = factories.get(grant); if (!row || row.state !== 'provisional' || row.cleanup || typeof cleanup !== 'function' || typeof unavailable !== 'function') fail();
 row.cleanup = cleanup; row.unavailable = unavailable; row.hold = hold;
 if (row.rec.coverageUnavailable) unavailable();
}
// Deliberately separate from the ordinary extension event bus: a failed settle
// handler cannot prevent the host from attempting a status-only notification.
const terminalBindings = new WeakMap();
// Only the host that actually installed the SDK observer may suppress the old boundary.
function bindTerminalObserverOwner(owner,session,startedJobWatchAfter) {
 const host=ownerRecord(owner);checkOpenHostIdentity(host);
 const binding={host,startedJobWatchAfter};terminalBindings.set(session,binding);
 return ()=>{if(terminalBindings.get(session)===binding)terminalBindings.delete(session);};
}
function terminalBinding(grant,view) {
 const row=factories.get(grant),session=row?.generation?.session;
 if (!session || row.state!=='active' || row.generation.extensionManager!==view || row.rec.runtime?.session!==session) return;
 const binding=terminalBindings.get(session);
 if (binding?.host===row.rec) return binding;
}
function hasTerminalObserver(grant,view) {
 return !!terminalBinding(grant,view);
}
function isJobWatchRunAfter(grant,view,userEntryId) {
 try {
  const binding=terminalBinding(grant,view);
  return binding?.startedJobWatchAfter?.(binding.host.runtime.session,userEntryId)===true;
 } catch { return false; }
}
function registerSettleReceiver(grant, receiver, readCoverage) {
 if (grant === undefined) return;
 const row = factories.get(grant);
 if (!row || row.state !== 'provisional' || row.settleReceiver || typeof receiver !== 'function') fail();
 if (readCoverage !== undefined && typeof readCoverage !== 'function') fail();
 row.settleReceiver = receiver; row.readCoverage = readCoverage;
}
// Read-only second channel. A notification acknowledgement, including 'accepted',
// never establishes coverage. Revalidate the captured factory after the await.
async function readTerminalCoverage(owner, session, run) {
 try {
  const rec=ownerRecord(owner);checkHost(rec);
  if(rec.runtime?.session!==session || typeof run!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(run))return;
  const rows=[...rec.generations].filter(r=>r.state==='active' && r.generation?.session===session);
  if(rows.length!==1 || typeof rows[0].readCoverage!=='function')return;
  const row=rows[0], view=row.generation.extensionManager;validateFactory(row,view);
  const evidence=await row.readCoverage(run);validateFactory(row,view);
  if(evidence && typeof evidence.id==='string' && /^(?:sched|settle)-[a-z0-9]+-[a-f0-9]{6}$/.test(evidence.id) && Number.isSafeInteger(evidence.dueAt)
    && evidence.dueAt>Date.now() && evidence.dueAt<=Date.now()+300000)return Object.freeze({status:'verified',id:evidence.id,dueAt:evidence.dueAt});
 } catch { /* An unreadable record does not authorize repair or imply no write. */ }
}
async function submitTerminalCheck(owner, session, outcome) {
 let dispatched=false;
 try {
  const rec = ownerRecord(owner); checkOpenHostIdentity(rec);
  if (rec.runtime?.session !== session || !outcome || !['provider-error','settle-error','uncovered-work','refresh-error'].includes(outcome.reason)
   || typeof outcome.run !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(outcome.run)) return 'ineligible';
  const rows = [...rec.generations].filter(r => r.state === 'active' && r.generation?.session === session);
  if (rows.length !== 1) return 'ineligible';
  const row = rows[0], view=row.generation.extensionManager;
  if (rec.uncertain) {
   validateFactoryIdentity(row,view);
   // Quarantine remains absolute for dispatch. Only the exact live owner's
   // terminal failure can retain a local readback-only deadline.
   return outcome.reason==='uncovered-work' ? 'ineligible' : 'unknown';
  }
  validateFactory(row, view);
  if (typeof row.settleReceiver !== 'function') return 'not-written';
  dispatched=true;
  const {run,reason}=outcome;
  const startedByCustomMessage=outcome.startedByCustomMessage===true && (reason==='provider-error' || reason==='settle-error');
  const result = await row.settleReceiver(Object.freeze({run,reason,...(startedByCustomMessage ? {startedByCustomMessage:true} : {})}));
  validateFactory(row,view);
  return result === 'accepted' || result === 'ineligible' ? result : 'unknown'; // Not a storage receipt.
 } catch { return dispatched ? 'unknown' : 'ineligible'; }
}
async function notifySchedulerSettled(owner,session,outcome) {
 return await submitTerminalCheck(owner,session,outcome)==='accepted' ? 'accepted' : 'unavailable';
}
function retireFactory(grant) {
 const row = factories.get(grant); if (!row) fail();
 if (row.state === 'retired') return;
 row.state = 'retired';
 try { row.join = Promise.resolve(row.cleanup?.()); } catch (error) { row.join = Promise.reject(error); }
 row.join.then(() => { row.joined = true; }, error => { row.rec.failures.push(error); });
}
async function joinFactory(grant) { const row = factories.get(grant); if (!row) fail(); await row.join; }
function validateFactory(row, view) {
 checkHost(row.rec); validateFactoryIdentity(row,view);
}
function validateFactoryIdentity(row, view) {
 const g = row.generation;
 if (row.state !== 'active' || !g || !row.rec.runtime || row.rec.runtime.session !== g.session || g.session.sessionManager !== g.manager
  || g.session.extensionRunner !== g.runner || g.manager.getSessionId() !== g.id || g.manager.getSessionFile() !== g.file
  || g.session.sessionId !== g.id || g.session.sessionFile !== g.file || view !== g.extensionManager
  || g.runner.createContext().sessionManager !== g.extensionManager) fail();
 if (physical(g.manager.getCwd()) !== row.rec.seal.project.path || physical(g.runner.createContext().cwd) !== row.rec.seal.project.path) fail();
 if (g.session.cooperativeReplacementBoundary?.mode === 'reserved' && !g.runner.cooperativeParticipation) fail();
}
function storagePaths() { const op = operations.getStore(); if (!op) fail(); return op.paths; }
function currentStorage() { const op = operations.getStore(); if (!op) fail(); return op; }
// Only a negative epoch check from the admitted forward closure mints this
// disposition. Public error text/code is never sufficient to avoid quarantine.
function isStaleSchedulerEpoch(error) { const op = operations.getStore(); return !!op && error != null && op.stale === error; }
function cleanEpochRefusal(op, error) {
 if (!error || error !== op.stale || op.renameAttempted || op.owned.size || op.lock || op.cleanupFailed) return false;
 try {
  validateFactory(op.row, op.view); checkLeaseDirectory(op);
  const lease = op.row.lease;
  if (lease) {
   const st = fs.lstatSync(lease.file, { bigint: true });
   if (!st.isFile() || st.nlink !== 1n || !same(lease.id, st)) return false;
  }
  return true;
 } catch { return false; }
}
function assertStorage() {
 const op = currentStorage(); if (op.finished) fail();
 if (op.forward() === false) {
  if (op.row) validateFactory(op.row, op.view); else checkDesignation(op.ns);
  checkLeaseDirectory(op);
  op.stale = Object.assign(Error('Stale scheduler operation'), { code: 'SCHEDULER_STALE_BEFORE_COMMIT' });
  if (op.renameAttempted) throw Error('Scheduler operation changed after publication was attempted');
  throw op.stale;
 }
 if (op.row) validateFactory(op.row, op.view); else checkDesignation(op.ns);
 checkLeaseDirectory(op);
 if (op.lock && !same(op.lock, fs.lstatSync(op.paths.lock, { bigint: true }))) fail();
 return op;
}
// Operation-bound disposition only, never forward admission. A fulfilled body
// may have caught this operation's native-retained committed cleanup failure.
// Do not replace its factual result with optional discovery after that failure.
// Every other case still runs discovery through the unchanged storage guards.
function schedulerDiscoveryDisposition() {
 const op = currentStorage(); if (op.finished) fail();
 return op.row && op.retainedFailure && op.row.rec.uncertain
  && op.row.rec.failures.includes(op.retainedFailure.error) ? 'retained-failure' : 'discover';
}
function isRestrictedStorage() { return !!currentStorage().row; }
function ordinaryDirectory(dir) {
 const absolute = path.resolve(dir), missing = [];
 let current = absolute;
 for (;;) {
  try { physical(current); break; } catch (error) {
   if (error.code !== 'ENOENT') throw error;
   missing.push(current); const parent = path.dirname(current); if (parent === current) throw error; current = parent;
  }
 }
 const ancestor = identity(current);
 for (const entry of missing.reverse()) {
  checkIdentity(ancestor);
  try { fs.mkdirSync(entry); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!fs.lstatSync(physical(entry)).isDirectory()) fail();
 }
 return physical(absolute);
}
function admitSharedNamespace(dir) { return designation(ordinaryDirectory(dir), false); }
function validateSchedulerGeneration(grant, dir, view) {
 const row = factories.get(grant); if (!row) fail();
 validateFactory(row, view); if (physical(dir) !== row.rec.ns.directory.path) fail();
 return row;
}
function runSchedulerStorage(grant, dir, view, fn, forward) {
 if (typeof forward !== 'function' || typeof view?.getSessionId !== 'function' || typeof view?.getSessionFile !== 'function') return Promise.reject(Error('Missing exact Scheduler operation binding.'));
 const row = grant === undefined ? undefined : factories.get(grant);
 if (grant !== undefined && !row) return Promise.reject(Error('Invalid Scheduler factory capability.'));
 let op;
 try {
  if (row) validateSchedulerGeneration(grant, dir, view);
  const ns = row ? row.rec.ns : admitSharedNamespace(dir);
  op = { row, ns, view, id: view.getSessionId(), file: view.getSessionFile(), forward, paths: paths(ns.directory.path), owned: new Map(), finished: false };
 } catch (error) { return Promise.reject(error); }
 const work = operations.run(op, async () => { try { return await fn(); } finally { op.finished = true; } });
 if (row) {
  row.rec.owned.add(work);
  work.then(() => row.rec.owned.delete(work), error => { row.rec.owned.delete(work); if (!cleanEpochRefusal(op, error)) { row.rec.failures.push(error); row.rec.uncertain = true; } });
 }
 return work;
}
function checkLeaseDirectory(op) {
 const rec = mutationChain(op);
 let stat;
 try { stat = fs.lstatSync(op.paths.leases); }
 catch (error) { if (error.code === 'ENOENT' && !rec.leaseDirectory) return; throw error; }
 if (!stat.isDirectory() || stat.isSymbolicLink()) fail();
 const actual = identity(op.paths.leases);
 if (rec.leaseDirectory && !same(rec.leaseDirectory, actual)) fail();
 rec.leaseDirectory ||= actual;
}
// Low-level filesystem wrapper. No method can be used outside mandatory admission.
// Cleanup retains exact acquired inode identity, never permission for a new effect.
function guardedSchedulerFileSystem(io) {
 const own = async (op, file, handle) => {
  const st = await handle.stat({ bigint: true }), current = await io.lstat(file, { bigint: true });
  if (!st.isFile() || st.nlink !== 1n || current.isSymbolicLink() || !same(st, current)) fail();
  const id = { dev: st.dev, ino: st.ino };
  op.owned.set(file, id); if (file === op.paths.lock) op.lock = id;
 };
 const checkPath = (op, file) => {
  const rel = path.relative(op.paths.dir, file);
  if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) fail();
  physical(path.dirname(file));
 };
 const isTemp = (op, file) => file.endsWith('.tmp') && (file.startsWith(op.paths.store + '.') || path.dirname(file) === op.paths.leases);
 const remove = async (op, file) => {
  if (file !== op.paths.lock && !isTemp(op, file) && !(path.dirname(file) === op.paths.leases && file.endsWith('.json'))) fail();
  const id = op.owned.get(file); if (!id) fail();
  checkIdentity(op.ns.directory); physical(path.dirname(file));
  if (path.dirname(file) === op.paths.leases) checkLeaseDirectory(op);
  let st; try { st = await io.lstat(file, { bigint: true }); } catch (error) { if (error.code === 'ENOENT') { op.owned.delete(file); return; } throw error; }
  if (!same(id, st) || st.isSymbolicLink()) fail();
  try { await io.unlink(file); }
  catch (error) {
   // Only failure of the actual exact-acquired unlink, not an identity or
   // admission refusal, can supply a committed-cleanup disposition.
   op.cleanupFailed = true;
   if (op.mutation) op.mutation.cleanupFailure = { error };
   throw error;
  }
  op.owned.delete(file); if (file === op.paths.lock) op.lock = undefined;
 };
 return Object.freeze({
  async mkdir(file, options) {
   const op = assertStorage(); if (file !== op.paths.dir && file !== op.paths.leases) fail();
   await io.mkdir(file, options); if (file === op.paths.leases) checkLeaseDirectory(op);
  },
  async readFile(file, options) {
   const op = assertStorage(); checkPath(op, file);
   if (file !== op.paths.store && !(path.dirname(file) === op.paths.leases && file.endsWith('.json'))) fail();
   if (fs.existsSync(file)) regular(file);
   const value = await io.readFile(file, options);
   if (file === op.paths.store) op.lastRead = JSON.parse(value);
   return value;
  },
  async readdir(file, options) { const op = assertStorage(); if (file !== op.paths.leases) fail(); return io.readdir(file, options); },
  async access(file) {
   const op = assertStorage();
   if (op.row && !Object.values(op.lastRead?.schedules || {}).some(record => (record.targetSessionFile || record.originSessionFile) === file)) fail();
   return io.access(file);
  },
  async stat(file, options) { const op = assertStorage(); checkPath(op, file); return io.stat(file, options); },
  async writeFile(file, value) {
   const op = assertStorage(); checkPath(op, file); if (!isTemp(op, file)) fail();
   const handle = await io.open(file, 'wx');
   try { await own(op, file, handle); assertStorage(); await handle.writeFile(value, 'utf8'); (op.writes ||= new Map()).set(file, value); } finally { await handle.close(); }
  },
  async open(file, mode) {
   const op = assertStorage(); if (mode !== 'wx' || file !== op.paths.lock) fail();
   const handle = await io.open(file, mode);
   try {
    await own(op, file, handle);
    return { async writeFile(...args) { assertStorage(); return handle.writeFile(...args); }, close: () => handle.close() };
   } catch (error) { await handle.close(); throw error; }
  },
  async rename(from, to) {
   const op = assertStorage(); checkPath(op, from); checkPath(op, to);
   if (!isTemp(op, from) || (to !== op.paths.store && !(path.dirname(to) === op.paths.leases && to.endsWith('.json')))) fail();
   const id = op.owned.get(from); if (!id || !same(id, await io.lstat(from, { bigint: true }))) fail();
   if (to !== op.paths.store) {
    try { await io.lstat(to); fail(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
   }
   for (let retry = 0;; retry++) {
    // The write, source identity, lock and owning generation must still be
    // current. Only a rejected raw rename is retryable; never repeat a commit,
    // a post-commit check or another mutation step.
    if (!same(id, await io.lstat(from, { bigint: true }))) fail();
    assertStorage();
    op.renameAttempted = true;
    try { await io.rename(from, to); break; }
    catch (error) {
     const delay = storeRenameDelays[retry];
     if (!op.row || to !== op.paths.store || !op.mutation || process.platform !== 'win32' ||
       !windowsContention.has(error.code) || delay === undefined) throw error;
     await wait(delay);
    }
   }
   // Rename is a committed outcome even if retirement happened during the await.
   // This is factual identity validation, NOT a post-commit permission fence.
   if (!same(id, await io.lstat(to, { bigint: true }))) throw Error('Scheduler rename committed; destination identity uncertain.');
   op.owned.set(to, id);
   if (to === op.paths.store && op.writes?.has(from)) {
    if (op.mutation) op.mutation.committed = true;
    const committed = JSON.parse(op.writes.get(from));
    for (const [key, next] of Object.entries(committed.schedules)) {
     const prior = op.lastRead?.schedules[key];
     if (prior?.status === 'pending' && next.status === 'delivering' && typeof next.claimToken === 'string') {
      (op.claims ||= new Map()).set(key, { prior, committed: next, io, remove, own });
     }
    }
   }
  },
  async unlink(file) { const op = currentStorage(); await remove(op, file); },
  async discardStoreTemp(file) {
   const op = currentStorage();
   if (!file.startsWith(op.paths.store + '.') || !isTemp(op,file)) fail();
   // A refusal before exclusive creation owns nothing to unlink. Once owned,
   // keep all original inode checks and propagate any real cleanup failure.
   if (op.owned.has(file)) await remove(op,file);
  },
  captureLease(file) {
   const op = currentStorage(), id = op.owned.get(file);
   if (!id || path.dirname(file) !== op.paths.leases || !file.endsWith('.json')) fail();
   const lease = { file, id }; if (op.row) op.row.lease = lease;
   return async () => { await remove(op, file); if (op.row?.lease === lease) op.row.lease = undefined; };
  },
 });
}
function ownsSchedulerSessionFile(file) {
 const op = assertStorage();
 return !!op.row && [...op.row.rec.generations].some(row => row.generation.file === file);
}
async function observeSchedulerGenerations() {
 const op = assertStorage(); if (!op.row) fail();
 const rec = op.row.rec, observations = [], expected = new Map();
 let certainty = rec.coverageUnavailable ? 'unknown' : 'complete';
 for (const row of rec.generations) {
  if (row.lease) expected.set(path.basename(row.lease.file), row);
  if (row.state === 'retired' && !row.joined) certainty = 'unknown';
 }
 let names;
 try { names = await fsp.readdir(op.paths.leases); }
 catch (error) { if (error.code === 'ENOENT' && !expected.size) return { certainty, observations }; throw error; }
 assertStorage();
 for (const name of names) {
  const row = expected.get(name);
  if (!row) { certainty = 'unknown'; continue; }
  const lease = row.lease, stat = await fsp.lstat(lease.file, { bigint: true });
  assertStorage();
  if (!same(lease.id, stat) || stat.isSymbolicLink()) { certainty = 'unknown'; continue; }
  expected.delete(name);
  if (row.state !== 'active') continue;
  validateFactory(row, row.generation.extensionManager);
  observations.push({ cwd: row.generation.manager.getCwd(), sessionFile: row.generation.file, liveness: 'live' });
 }
 if (expected.size) certainty = 'unknown';
 return { certainty, observations };
}
async function reconcileSchedulerClaim(id, claimToken, restore) {
 const op = currentStorage(), receipt = op.claims?.get(id);
 if (op.finished || !receipt || receipt.committed.claimToken !== claimToken || typeof restore !== 'boolean') fail();
 checkDesignation(op.ns);
 if (op.view.getSessionId() !== op.id || op.view.getSessionFile() !== op.file) fail();
 if (op.row) {
  checkIdentity(op.row.rec.claim); checkIdentity(op.row.rec.seal.birth);
  const g = op.row.generation;
  if (!g || g.manager.getSessionId() !== g.id || g.manager.getSessionFile() !== g.file || g.session.sessionManager !== g.manager) fail();
 }
 // A narrowly owned committed claim is the only post-retirement store permission.
 const { io, remove, own } = receipt;
 const reconcile = async () => {
  const handle = await io.open(op.paths.lock, 'wx');
  let tmp;
  try {
   await own(op, op.paths.lock, handle);
   const store = JSON.parse(await io.readFile(op.paths.store, 'utf8')), record = store.schedules?.[id];
   if (!record || JSON.stringify(record) !== JSON.stringify(receipt.committed)) return false;
   if (restore) {
    record.status = 'pending'; delete record.claimToken; delete record.triggeredAt;
    for (const key of ['attempt', 'overdue']) {
     if (receipt.prior[key] === undefined) delete record[key]; else record[key] = receipt.prior[key];
    }
   } else { record.status = 'failed'; record.failureReason = 'scheduled delivery failed'; }
   record.updatedAt = Math.max(Date.now(), receipt.committed.updatedAt || 0);
   tmp = op.paths.store + '.' + randomUUID() + '.tmp';
   const output = await io.open(tmp, 'wx');
   try { await own(op, tmp, output); await output.writeFile(JSON.stringify(store, null, 2), 'utf8'); } finally { await output.close(); }
   await io.rename(tmp, op.paths.store);
   op.claims.delete(id); return true;
  } finally {
   try { if (tmp) await remove(op, tmp); } finally { try { await handle.close(); } finally { await remove(op, op.paths.lock); } }
  }
 };
 const rec = mutationChain(op), work = rec.chain.then(reconcile);
 rec.chain = work.then(() => {}, () => {});
 return work;
}
function mutationChain(op) {
 if (op.row) return op.row.rec;
 const key = JSON.stringify(op.ns.directory);
 if (!sharedChains.has(key)) sharedChains.set(key, { chain: Promise.resolve() });
 return sharedChains.get(key);
}
function serializeSchedulerMutation(fn) {
 const op = assertStorage(), rec = mutationChain(op);
 const work = rec.chain.then(async () => {
  assertStorage();
  const mutation = { committed: false }; op.mutation = mutation;
  try { return await fn(); }
  catch (error) {
   if (op.row && mutation.committed && mutation.cleanupFailure && mutation.cleanupFailure.error === error)
    op.retainedFailure = { error };
   throw error;
  } finally { op.mutation = undefined; }
 });
 rec.chain = work.then(() => {}, error => {
  // Retain ALL mutation/cleanup failures even when a handler catches them.
  // The narrow disposition above does not erase or replace the original.
  if (op.row && !cleanEpochRefusal(op, error)) { op.row.rec.failures.push(error); op.row.rec.uncertain = true; }
 }); return work;
}
function stopSchedulerHost(owner) {
 const rec = ownerRecord(owner); if (rec.state !== 'open') return; rec.state = 'closing';
 for (const row of rec.loads) {
  if (row.state === 'retired') continue;
  row.state = 'retired';
  try { row.join = Promise.resolve(row.cleanup?.()); } catch (error) { row.join = Promise.reject(error); }
  row.join.then(() => { row.joined = true; }, error => rec.failures.push(error));
 }
}
function validateSchedulerRequest(owner, request) {
 const rec = ownerRecord(owner);
 if (digest(JSON.stringify(request)) !== rec.seal.hash) fail();
}
function closeSchedulerHost(owner, failure) {
 const rec = ownerRecord(owner);
 if (rec.close) return rec.close;
 stopSchedulerHost(owner);
 if (failure !== undefined) rec.failures.push(failure);
 rec.close = (async () => {
 const results = await Promise.allSettled([...rec.owned, ...[...rec.loads].map(row => row.join)]);
 for (const row of results) if (row.status === 'rejected') rec.failures.push(row.reason);
 try { checkDesignation(rec.ns); checkIdentity(rec.claim); checkIdentity(rec.seal.birth); }
 catch (error) { rec.failures.push(error); }
 if (rec.failures.length) {
  rec.state = 'uncertain';
  publish(path.join(rec.ns.control.path, 'uncertain.json'), { version: 1, claim: rec.claim });
  throw new AggregateError(rec.failures, 'Scheduler owner cleanup unavailable');
 }
 publish(path.join(rec.ns.control.path, 'closed.json'), { version: 1, claim: rec.claim }); rec.state = 'closed';
 })();
 return rec.close;
}
module.exports = { bindTerminalObserverOwner, hasTerminalObserver, isJobWatchRunAfter, submitTerminalCheck, registerSettleReceiver, notifySchedulerSettled, readTerminalCoverage, isStaleSchedulerEpoch, validateSchedulerRequest, createFreshSchedulerLaunch, createFreshSchedulerNamespace, sealSchedulerLaunch, claimSchedulerHost, attachSchedulerRuntime, checkSchedulerSuccessor, holdSchedulerForSwitch,
 createSchedulerHostAdapter, registerSchedulerCleanup, admitSharedNamespace: dir => { admitSharedNamespace(dir); },
 validateSchedulerGeneration: (grant, dir, view) => { validateSchedulerGeneration(grant, dir, view); }, runSchedulerStorage, storagePaths, assertStorage: () => { assertStorage(); }, schedulerDiscoveryDisposition, isRestrictedStorage,
 guardedSchedulerFileSystem, ownsSchedulerSessionFile, observeSchedulerGenerations, reconcileSchedulerClaim, serializeSchedulerMutation, stopSchedulerHost, closeSchedulerHost };
