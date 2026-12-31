'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const USER_HOME = os.homedir().replace(/\\/g, '/');
const { createHash, randomUUID } = require('node:crypto');
const timing = require('../../../pi-orchestrator-extension/src/startup-timing.cjs');
const { spawn } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { createRequire } = require('node:module');
const { physical, publicLiveRoot, liveCli, publicModelMetadata, unobservedRuntime, coordinatorCache } = require('../lib/runtime-freshness.cjs');
const { sanitizeWorkerValue } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const { assertComposition, COMPOSITION_CONTRACT } = require('../lib/l2-request-binding.cjs');
const { PATTERN_CONTRACT, SMOKE_CONTRACT, BLIND_CONTRACT, DIAGNOSIS_CONTRACT, canonicalJSON } = require('../lib/headless-patterns.cjs');
const handoff = require('../lib/completed-writer-handoff.cjs');
const { resolveRuntime, runtimeIdentity } = require('../lib/runtime-freshness.cjs');
const { acceptComposition } = require('../lib/l2-request-binding.cjs');
const { validProgress, sameHelperGeneration } = require('../lib/test-progress.cjs');
// Monotonic and limited to this living outer module generation. No disk adoption.
const completedWriters = new Map(), successors = new Map();
const MAX_HANDOFFS = 256;
const privateData = input => ({ ...(input.completedWriterAdmission ? { completedWriterOriginal: input.completedWriterAdmission.original, completedWriterAdmission: input.completedWriterAdmission } : {}),
  ...(input.resolvedCompletedWriter ? { resolvedCompletedWriter: input.resolvedCompletedWriter } : {}) });
const patternData = input => input.pattern === undefined ? {} : { pattern: input.pattern,
  ...(input.pattern === 'write-review-fix-v1' ? { writeReviewFix: input.writeReviewFix, ...(input.returnAfter === undefined ? {} : { returnAfter: input.returnAfter }) } : input.pattern === 'blind-diagnosis-repair-v1' ? { diagnosisRepair: input.diagnosisRepair } : input.pattern === 'milestone-blind-v1' ? { blindReview: input.blindReview } : input.pattern === 'smoke-v1' ? { smokeChecks: input.smokeChecks } : { reviewChecks: input.reviewChecks }) };
const { collector, checkRequest, directory } = require('../lib/setup-check.cjs');
// References to the EXISTING event-driven native trackers, never another
// observer, process inventory or scheduler. Status only reads their snapshots.
const liveLaunches = new Map();
const inside = (root, file) => { const r = path.relative(root, file); return !r || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r)); };
function put(root, name, value) { fs.writeFileSync(path.join(root, name), JSON.stringify(sanitizeWorkerValue(value), null, 2), { flag: 'wx', mode: 0o600 }); }
function validateLaunchInput(input, { setupOnly = false, collectSetup = false, preparedRoot, at = () => {} } = {}) {
  at('request.admission');
  if (!input.ownerSessionFile || typeof input.ownerSessionFile !== 'string') throw Error('PERSISTENT_OWNER_SESSION_REQUIRED');
  if (![2, 3].includes(input.level) || typeof input.task !== 'string' || !input.task.trim()) throw Error('LEVEL_AND_COMPLETE_TASK_REQUIRED');
  if (!Array.isArray(input.writeSet) || !input.writeSet.length || input.writeSet.some(p => typeof p !== 'string' || !p || p.includes(',') || path.isAbsolute(p) || p.replaceAll('\\', '/').split('/').includes('..'))) throw Error('EXPLICIT_WRITE_SET_REQUIRED');
  const helpers = setupOnly ? input.requestedHelpers : assertComposition(input);
  at('path.sourceRoot');
  const liveSource = physical(publicLiveRoot());
  const sourceRoot = physical(input.sourceRoot || liveSource);
  if (path.relative(liveSource, sourceRoot)) throw Error('PUBLIC_LIVE_SOURCE_REQUIRED');
  at('path.cwd');
  const cwd = directory(input.cwd);
  at('path.evidenceRoots');
  const evidenceRoots = (input.evidenceRoots || []).map(p => directory(p));
  at('scratch.admission');
  const parent = physical(process.platform === 'win32' ? USER_HOME + '/AppData/Local/Temp' : os.tmpdir());
  const launchId = input.launchId || randomUUID();
  if (!/^[a-f0-9-]{36}$/.test(launchId)) throw Error('VALID_LAUNCH_ID_REQUIRED');
  const root = path.join(parent, 'pi-headless-' + launchId);
  for (const protectedRoot of [cwd, sourceRoot, path.resolve(__dirname, '../../..'), ...evidenceRoots]) {
    if (inside(protectedRoot, root) || inside(root, protectedRoot)) throw Error('EXTERNAL_SCRATCH_OVERLAP');
  }
  if (preparedRoot !== undefined) {
    if (preparedRoot !== root || physical(root) !== root) throw Error('OWNED_NEW_REQUEST_REQUIRED');
  } else if (fs.existsSync(root)) throw Error('NEW_EXTERNAL_SCRATCH_REQUIRED');
  at('model.shape');
  let publicModels;
  try { publicModels = publicModelMetadata(input.publicModels, { setup: collectSetup }); }
  catch (error) { if (!collectSetup) throw error; publicModels = null; }
  at('request.admission');
  recheckCompletedWriter({...input,sourceRoot});
  const boundary = { task: input.task, cwd, sourceRoot, writeSet: input.writeSet, evidenceRoots, publicModels, ...(helpers ? { requestedHelpers: helpers } : {}), compositionIntent: input.compositionIntent, ...patternData(input),
    ...(input.plan === undefined ? {} : { plan: input.plan }), ...(input.fixtureWrites === undefined ? {} : { fixtureWrites: input.fixtureWrites }), ...(input.testWrites === undefined ? {} : { testWrites: input.testWrites }) };
  if (JSON.stringify(sanitizeWorkerValue(boundary)) !== JSON.stringify(boundary)) throw Error('BOUNDARY_REQUIRES_PRIVATE_INPUT_REMOVAL');
  return { sourceRoot, cwd, evidenceRoots, publicModels, launchId, root, helpers };
}
function outerEnvironment(root) {
  root = physical(root);
  const home = physical(path.join(root, 'home'));
  return { SystemRoot: 'C:/Windows', WINDIR: 'C:/Windows', ComSpec: 'C:/Windows/System32/cmd.exe', PATHEXT: '.COM;.EXE;.BAT;.CMD',
    ProgramFiles: 'C:/Program Files', PATH: 'C:/Program Files/Git/bin;C:/Program Files/Git/cmd;C:/Program Files/nodejs;C:/Windows/System32;' + USER_HOME + '/AppData/Local/Programs/Python/Python312',
    PI_NODE_PATH: 'C:/Program Files/nodejs/node.exe', LOCALAPPDATA: USER_HOME + '/AppData/Local',
    HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'roaming'), XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'),
    TEMP: root, TMP: root, TMPDIR: root, PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1', PI_TELEMETRY: '0', JITI_FS_CACHE: '0',
    PI_CODING_AGENT_DIR: path.join(root, 'run/runtime/agent'),
    // Only the existing public startup bounds cross this fresh allowlist.
    // Omission preserves ordinary defaults; the consumer retains validation.
    ...(process.env.ORCHESTRATE_PREFLIGHT_TOTAL_TIMEOUT_MS === undefined ? {} : { ORCHESTRATE_PREFLIGHT_TOTAL_TIMEOUT_MS: process.env.ORCHESTRATE_PREFLIGHT_TOTAL_TIMEOUT_MS }),
    ...(process.env.ORCHESTRATE_PREFLIGHT_TIMEOUT_MS === undefined ? {} : { ORCHESTRATE_PREFLIGHT_TIMEOUT_MS: process.env.ORCHESTRATE_PREFLIGHT_TIMEOUT_MS }),
    PSModuleAnalysisCachePath: coordinatorCache(root) }; 
}
function closeCompletedWriterOwner(owner) {
  for(const b of completedWriters.values())if(b.owner===owner && b.state!=='consumed')b.state='refused';
  for(const b of successors.values())if(b.owner===owner)b.state='refused';
}
function normalizeCompletedWriterInput(input) {
  return { ...input, cwd: directory(input.cwd), evidenceRoots: (input.evidenceRoots || []).map(root => directory(root)) };
}
function captureCompletedWriter(original, input) {
  if (completedWriters.size >= MAX_HANDOFFS) throw Error('COMPLETED_WRITER_REFUSED');
  input={...input,sourceRoot:input.sourceRoot||publicLiveRoot(),evidenceRoots:input.evidenceRoots||[]};
  return handoff.clone({ original: handoff.originalRequest(original), c0: require('../lib/write-review-fix-policy.cjs').pin(input),
    runtime: runtimeIdentity(resolveRuntime({ sourceRoot: input.sourceRoot })), publicCode: handoff.publicCode(input.sourceRoot), publicModels: publicModelMetadata(input.publicModels) });
}
function recheckCompletedWriter(input) {
  // Resolve internal checks without changing the exact original public request.
  input = { ...input, sourceRoot: input.sourceRoot || publicLiveRoot() };
  const a = input.completedWriterAdmission;
  if (a && (!handoff.equal(handoff.publicCode(input.sourceRoot), a.publicCode) || !handoff.equal(runtimeIdentity(resolveRuntime({ sourceRoot: input.sourceRoot })), a.runtime)
    || !handoff.equal(publicModelMetadata(input.publicModels), a.publicModels) || !handoff.equal(require('../lib/write-review-fix-policy.cjs').pin(input), a.c0))) throw Error('COMPLETED_WRITER_REFUSED');
  handoff.checkResolved(input);
}
function sealedRead(binding, name, required = true) {
  const file = path.join(binding.root, name);
  if (!fs.existsSync(file)) { if (required) throw Error('COMPLETED_WRITER_REFUSED'); return null; }
  const pin = handoff.filePin(file), value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!fixedPublicationSafe(value, name, binding.launchId, Boolean(binding.lineage))) throw Error('COMPLETED_WRITER_REFUSED');
  if (binding.publications.has(name) && !handoff.equal(binding.publications.get(name), pin)) throw Error('COMPLETED_WRITER_REFUSED');
  binding.publications.set(name, pin); return value;
}
function sealCompletedWriter(binding, facts) {
  if (!binding || binding.state !== 'pending') return;
  try {
    if (!facts || facts.firstFailure || facts.laterFailure || facts.publicationFailed || facts.snapshotFailed || !facts.resourcesReleased || facts.closure !== 'CLEAN'
      || facts.closeCode !== 0 || facts.closeSignal != null || !facts.endedSucceeded || !facts.startSucceeded || !facts.creationReleased || !facts.activated
      || !settledLaunchTree(facts.tree, facts.identity, { pid: facts.identity?.rootPid })) throw Error('COMPLETED_WRITER_REFUSED');
    binding.closure = handoff.clone({ identity: boundedLaunchTree(facts.identity), tree: boundedLaunchTree(facts.tree) });
    const read = (name, required) => sealedRead(binding, name, required);
    const lifecycle = read('launch-lifecycle.json');
    if (lifecycle.closure !== 'CLEAN' || lifecycle.firstFailure || lifecycle.laterFailure || lifecycle.publicationFailed || !lifecycle.resourcesReleased || lifecycle.snapshotFailed) throw Error('COMPLETED_WRITER_REFUSED');
    for (const name of ['prepare-bridge-closed.json','run/launch-bridge-closed.json']) { const v=read(name); if(v.code!==0||v.signal!=null||v.hostIdentityRecorded===false)throw Error('COMPLETED_WRITER_REFUSED'); }
    const preparer=read('preparer-completed.json');if(preparer.launchId!==binding.launchId||preparer.preparationSettled!==true)throw Error('COMPLETED_WRITER_REFUSED');
    for(const name of ['request.json','prepared.json','prepare-identity.json','prepare-bridge-started.json','preparer-started.json','launch-tree-started.json','launch-tree-closed.json','run/launch-bridge-started.json','run/activity.json'])read(name);
    const prepIdentity=read('prepare-identity.json'),prepStart=read('preparer-started.json'),bridgeStart=read('prepare-bridge-started.json'),bridgeClose=read('prepare-bridge-closed.json');
    if(prepIdentity.pid!==prepStart.pid||prepStart.pid!==preparer.pid||bridgeStart.pid!==bridgeClose.pid||bridgeStart.pid!==facts.identity.rootPid
      ||prepStart.launchId!==binding.launchId||bridgeStart.launchId!==binding.launchId||bridgeClose.launchId!==binding.launchId)throw Error('COMPLETED_WRITER_REFUSED');
    binding.qualified = handoff.qualify(binding, read, binding.launchId);
    binding.state = 'eligible';
  } catch { binding.state = 'refused'; }
}
function consumeCompletedWriter(original, input) {
  const b=completedWriters.get(original.completedWriterRef);
  if(!b||b.state!=='eligible'||b.owner!==input.ownerSessionFile||!handoff.inputMatches(b.original,original))throw Error('COMPLETED_WRITER_REFUSED');
  b.state='consumed'; b.successorLaunchId=input.launchId;
  for(const [name,pin]of b.publications)if(!handoff.equal(handoff.filePin(path.join(b.root,name)),pin))throw Error('COMPLETED_WRITER_REFUSED');
  const q=handoff.qualify(b,(name,required)=>sealedRead(b,name,required),b.launchId);
  const resolvedCompletedWriter=handoff.clone({schemaVersion:1,protocol:handoff.CONTRACT,original:b.original,originalInputSha256:handoff.digest(b.original),c0:b.c0,
    candidate:q.candidate,originLaunchId:b.launchId,cwd:q.cfg.cwd,evidenceRoots:q.cfg.evidenceRoots,writerRunDir:q.cfg.runDir,writerRoles:q.cfg.completedWriterEndpoint.roles,
    publicCode:b.publicCode,runtime:b.runtime,publicModels:b.publicModels,historicalIdentities:handoff.operationIdentities(q.history),producerIdentities:q.producerIdentities,reservation:10,ceiling:12});
  const blind=handoff.toBlind({...input,sourceRoot:q.cfg.frozenRoot},q.candidate);
  const intent=acceptComposition(undefined,2,false,blind);
  const result={...blind,compositionIntent:intent,requestedHelpers:intent.helpers,resolvedCompletedWriter};
  successors.set(input.launchId,{owner:b.owner,origin:b.launchId,state:'reserved',lineage:handoff.clone(resolvedCompletedWriter),publications:new Map()});
  recheckCompletedWriter(result);return result;
}
function launchRequest(input, { spawnChild = spawn, ownLaunch = true, loadOwnership, onClosure = () => {}, preparation } = {}) {
  const { sourceRoot, cwd, evidenceRoots, publicModels, launchId, root, helpers } = preparation?.selected || validateLaunchInput(input);
  const successorBinding=successors.get(launchId);
  if (input.resolvedCompletedWriter && (!successorBinding||successorBinding.state!=='reserved'||!handoff.equal(successorBinding.lineage,input.resolvedCompletedWriter)))throw Error('COMPLETED_WRITER_REFUSED');
  if(successorBinding){successorBinding.root=root;successorBinding.launchId=launchId;successorBinding.state='launched';}
  let completedBinding;
  if (input.completedWriterAdmission) {
    if (!ownLaunch || completedWriters.size >= MAX_HANDOFFS) throw Error('COMPLETED_WRITER_REFUSED');
    const reference = randomUUID();
    completedBinding = { ...handoff.clone(input.completedWriterAdmission), reference, owner: input.ownerSessionFile, root, launchId, state: 'pending', publications: new Map() };
    completedWriters.set(reference, completedBinding);
  }
  fs.mkdirSync(root); physical(root); // First scratch write, after path/overlap checks.
  for (const name of ['home', 'home/roaming', 'home/config', 'home/data', 'cache']) fs.mkdirSync(path.join(root, name));
  const request = sanitizeWorkerValue({ level: input.level, task: input.task, writeSet: input.writeSet, cwd, sourceRoot, evidenceRoots, publicModels,
    ...(helpers ? { requestedHelpers: helpers } : {}), compositionIntent: input.compositionIntent, ...patternData(input), ...privateData(input),
    ...(input.plan === undefined ? {} : { plan: input.plan }), ...(input.fixtureWrites === undefined ? {} : { fixtureWrites: input.fixtureWrites }), ...(input.testWrites === undefined ? {} : { testWrites: input.testWrites }),
    launchId, runDir: root, ...(preparation ? { awaitOwnerRelease: true } : {}), frozenReason: input.level === 3 ? 'Fresh tracked public live-source freeze for this Level 3 deterministic run' : null });
  // Sanitizing must not silently weaken the binding owner task.
  if (request.task !== input.task) { put(root, 'failed.json', { code: 'TASK_REQUIRES_PRIVATE_INPUT_REMOVAL' }); throw Error('TASK_REQUIRES_PRIVATE_INPUT_REMOVAL'); }
  const requestFile = path.join(root, 'request.json');
  const requestBytes = Buffer.from(JSON.stringify(sanitizeWorkerValue(request), null, 2), 'utf8');
  fs.writeFileSync(requestFile, requestBytes, { flag: 'wx', mode: 0o600 });
  if (preparation) preparation.requestSha256 = createHash('sha256').update(requestBytes).digest('hex');
  put(root, 'launch.json', { launchId, level: input.level, requestedAt: new Date().toISOString(), startup: 'not-confirmed',
    ...(preparation ? { receivedAt: preparation.receivedAt } : {}),
    ownerSessionFile: input.ownerSessionFile, startedIdentity: null, modelSettlement: 'unknown', durableVerdict: 'unknown', cleanup: 'unknown' });
  if (preparation) timing.refresh(root);
  const preparer = path.join(sourceRoot, 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs');
  if (preparation && path.relative(physical(preparer), physical(path.join(__dirname, '../../skills/headless-orchestration/scripts/prepare-coordinator.mjs')))) {
    throw Error('OWNED_PREPARATION_SOURCE_REQUIRED');
  }
  const node = physical(process.platform === 'win32' ? 'C:/Program Files/nodejs/node.exe' : process.execPath);
  let command = node, args = [preparer, requestFile];
  const env = { ...outerEnvironment(root), PI_LIVE_SOURCE_ROOT: sourceRoot, PI_LIVE_CLI_PATH: physical(liveCli()) };
  if (preparation) {
    if (!ownLaunch) throw Error('OWNED_PREPARATION_REQUIRED');
    const release = require('../../skills/headless-orchestration/scripts/preparation-release.cjs');
    env[release.ENV] = preparation.gate.token;
    env[release.REQUEST_DIGEST_ENV] = preparation.requestSha256;
  }
  let output, error;
  try {
    if (process.platform === 'win32') {
      const q = v => "'" + String(v).replaceAll("'", "''") + "'";
      for (const v of [node, preparer, requestFile, root]) if (/["\r\n\0]/.test(v)) throw Error('UNSUPPORTED_WINDOWS_PATH');
      const argv = [preparer, requestFile].map(v => '"' + v.replace(/\\+$/, '$&$&') + '"').join(' ');
      fs.writeFileSync(path.join(root, 'prepare.stdin.empty'), '', { flag: 'wx' });
      const script = ["$ErrorActionPreference='Stop'",
        `@{pid=$PID;birth=(Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o');launchId=${q(launchId)}} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${q(path.join(root, 'prepare-bridge-started.json'))} -Encoding UTF8`,
        `$p=Start-Process -FilePath ${q(node)} -ArgumentList ${q(argv)} -WorkingDirectory ${q(root)} -WindowStyle Hidden -RedirectStandardInput ${q(path.join(root, 'prepare.stdin.empty'))} -RedirectStandardOutput ${q(path.join(root, 'prepare.stdout.log'))} -RedirectStandardError ${q(path.join(root, 'prepare.stderr.log'))} -PassThru`,
        `@{pid=$p.Id;birth=$p.StartTime.ToUniversalTime().ToString('o');launchId=${q(launchId)}} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${q(path.join(root, 'prepare-identity.json'))} -Encoding UTF8`, '$p.Dispose()'].join(';');
      command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    }
    if (ownLaunch) {
      // The existing creation-bound observer covers the preparer, BOTH bridges,
      // host and every helper descendant. Admission returns before this async
      // startup, never waiting for preparation or inheriting caller handles.
      void observeLaunch({ root, sourceRoot, command, args, env, launchId, onClosure, preparation, completedBinding, successorBinding,
        loadOwnership: loadOwnership || (async () => {
          const cli = physical(liveCli());
          return createRequire(cli)('jiti')(cli, { interopDefault: true, fsCache: false, moduleCache: false }).import(path.join(sourceRoot, 'pi-orchestrator-extension/src/worker-ownership.ts'));
        }) });
      return { launchId, runDir: root, statusPath: path.join(root, 'launch.json'), level: input.level, startup: 'not-confirmed', going: 'unknown' };
    }
    output = fs.openSync(path.join(root, 'prepare-bridge.stdout.log'), 'wx');
    error = fs.openSync(path.join(root, 'prepare-bridge.stderr.log'), 'wx');
    const child = spawnChild(command, args, { cwd: root, env, windowsHide: true, detached: false, stdio: ['ignore', output, error] });
    child.once('error', () => { try { put(root, 'launch-failed.json', { launchId, code: 'PREPARER_SPAWN_FAILED', startup: 'not-confirmed' }); } catch {} });
    child.once('close', code => { try {
      put(root, 'prepare-bridge-closed.json', { launchId, pid: child.pid, code, cleanup: 'bridge-only; descendants unknown' });
      if (code !== 0) put(root, 'launch-failed.json', { launchId, stage: 'prepare-bridge', code: 'PREPARER_BRIDGE_FAILED', exitCode: code, startup: 'not-confirmed' });
    } catch {} });
    // Never await preparation, its output pipe, or worker completion.
    if (process.platform !== 'win32') child.unref();
    return { launchId, runDir: root, statusPath: path.join(root, 'launch.json'), level: input.level, startup: 'not-confirmed', going: 'unknown' };
  } finally { for (const fd of [output, error]) if (fd !== undefined) fs.closeSync(fd); }
}
// Fixed caller operations, not provider/native diagnostic text.
const launchStages = Object.freeze({ load: 'load-ownership', output: 'open-stdout', error: 'open-stderr',
  spawn: 'owned-spawn', start: 'owned-start', completion: 'observe-completion', stdout: 'attach-stdout', stderr: 'attach-stderr',
  snapshot: 'ownership-snapshot', receipt: 'start-receipt', activate: 'activate-owned-worker',
  bridge: 'bridge-completion', tree: 'tree-completion', finalSnapshot: 'closure-snapshot',
  bridgeReceipt: 'bridge-closure-receipt', treeReceipt: 'tree-closure-receipt', startup: 'startup-check' });
const launchErrorCodes = new Set(['EACCES', 'EPERM', 'ENOENT', 'EEXIST', 'EMFILE', 'ENFILE', 'ENOSPC', 'EIO', 'EINVAL', 'ENOMEM', 'EPIPE', 'EBADF']);
const rejectionCategories = Object.freeze({ OWNERSHIP_UNSUPPORTED_PLATFORM: 'unsupported-platform',
  OWNERSHIP_UNSUPPORTED_LAUNCH: 'unsupported-launch', OWNERSHIP_INVALID_ARGUMENT: 'invalid-argument' });
function launchErrorCode(error) {
  // Data properties only: diagnostic publication must not execute arbitrary getters.
  try { const code = Object.getOwnPropertyDescriptor(error, 'code')?.value;
    return typeof code === 'string' && (launchErrorCodes.has(code) || Object.hasOwn(rejectionCategories, code)) ? code : 'UNKNOWN';
  } catch { return 'UNKNOWN'; }
}
function boundedLaunchTree(tree) {
  if (!tree || typeof tree !== 'object') return null;
  const result = {};
  const rootPid = tree.rootPid, rootBorn = tree.rootBorn, status = tree.status;
  if (Number.isSafeInteger(rootPid) && rootPid > 0) result.rootPid = rootPid;
  if (typeof rootBorn === 'string' && (/^\d{1,32}$/.test(rootBorn) || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z$/.test(rootBorn) && Number.isFinite(Date.parse(rootBorn)))) result.rootBorn = rootBorn;
  if (['clean', 'running', 'alive', 'active', 'unknown', 'partial', 'unresolved'].includes(status)) result.status = status;
  for (const name of ['survivors', 'unknown']) {
    const entries = tree[name];
    if (!Array.isArray(entries)) continue;
    result[name + 'Count'] = entries.length;
    // Preserve observed empty sets for the existing closure assessor, never
    // manufacture emptiness from missing or nonempty observations.
    if (entries.length === 0) result[name] = [];
  }
  const job = tree.nativeJob;
  if (job && typeof job === 'object') {
    result.nativeJob = {};
    const attemptId = job.attemptId, active = job.active;
    if (typeof attemptId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(attemptId)) result.nativeJob.attemptId = attemptId;
    for (const name of ['empty', 'observerEnded', 'rootClosed']) {
      const value = job[name];
      if (typeof value === 'boolean') result.nativeJob[name] = value;
    }
    if (Number.isSafeInteger(active) && active >= 0) result.nativeJob.active = active;
  }
  return Object.keys(result).length ? result : null;
}
function rememberLaunchTree(record, tree) {
  if (tree) {
    record.snapshot = tree;
    if (!record.identity && tree.rootPid && tree.rootBorn && tree.nativeJob?.attemptId) record.identity = tree;
  }
  return tree;
}
function currentLaunchTree(record) {
  // A returned handle is not a public PID/tracker acquisition boundary.
  if (!record.started || !record.tracker) { record.snapshotState = 'UNAVAILABLE'; return record.snapshot; }
  try {
    const tree = record.tracker.current();
    if (!tree || typeof tree !== 'object') throw Error('SNAPSHOT_UNAVAILABLE');
    rememberLaunchTree(record, tree); record.snapshotState = 'AVAILABLE';
  } catch (caught) { record.snapshotState = 'FAILED'; record.snapshotFailed = true; record.snapshotErrorCode = launchErrorCode(caught); }
  // Never replace a trusted observation with absence on a failed refresh.
  return record.snapshot;
}
function settledLaunchTree(tree, first, child) {
  return Boolean(tree?.rootPid && tree.rootBorn && tree.nativeJob?.attemptId && tree.rootPid === child.pid
    && (!first || tree.rootPid === first.rootPid && tree.rootBorn === first.rootBorn && tree.nativeJob.attemptId === first.nativeJob?.attemptId)
    && tree.status === 'clean' && Array.isArray(tree.survivors) && tree.survivors.length === 0 && Array.isArray(tree.unknown) && tree.unknown.length === 0
    && tree.nativeJob.empty === true && tree.nativeJob.observerEnded === true && tree.nativeJob.rootClosed === true && tree.nativeJob.active === 0);
}
function monitorSnapshot(record) {
  // Optional diagnostics must not reject status or publish arbitrary payloads.
  try {
    const value = record?.handle?.monitorSnapshot?.();
    if (!value || typeof value !== 'object') return null;
    const snapshot = {};
    for (const key of ['acquisition', 'validation', 'acceptedConnection', 'acceptedHello', 'reason', 'exitObserved', 'exitCode', 'signal']) {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field || !Object.hasOwn(field, 'value')) return null;
      snapshot[key] = field.value;
    }
    if (!['pending', 'validation', 'source-selection', 'listen', 'observer-spawn', 'observer-returned'].includes(snapshot.acquisition)
      || !['UNKNOWN', ...Object.values(rejectionCategories)].includes(snapshot.validation)
      || !['UNKNOWN', 'local-refusal', 'invalid-json', 'invalid-hello', 'handshake-processing-failed', 'pipe-error', 'incomplete-hello', 'closed-before-connection', 'closed-before-hello', 'observer-error', 'transport-error'].includes(snapshot.reason)
      || ['acceptedConnection', 'acceptedHello', 'exitObserved'].some(key => typeof snapshot[key] !== 'boolean')
      || !(snapshot.exitCode === null || Number.isSafeInteger(snapshot.exitCode) && snapshot.exitCode >= 0 && snapshot.exitCode <= 0xFFFFFFFF)
      || !(snapshot.signal === null || typeof snapshot.signal === 'string' && /^(?:UNKNOWN|SIGABRT|SIGALRM|SIGBREAK|SIGBUS|SIGCHLD|SIGCONT|SIGFPE|SIGHUP|SIGILL|SIGINT|SIGKILL|SIGPIPE|SIGQUIT|SIGSEGV|SIGSTOP|SIGTERM|SIGTRAP|SIGTSTP|SIGTTIN|SIGTTOU|SIGUSR1|SIGUSR2|SIGWINCH)$/.test(snapshot.signal))) return null;
    return Object.freeze(snapshot);
  } catch { return null; }
}
async function observeLaunch({ root, sourceRoot, command, args, env, launchId, loadOwnership, onClosure, preparation, completedBinding, successorBinding }) {
  let output, error, child, record, stage = launchStages.load, firstFailure, failurePublished = false;
  let publicationFailed = false, laterFailure = false;
  let releaseSetup;
  const setup = new Promise(resolve => { releaseSetup = resolve; });
  const key = root + ':' + launchId;
  const milestones = { observerAcquiring: false, trackerAttached: false, beforeCreate: false, creationReleased: false,
    completionObserved: false, stdoutReady: false, stderrReady: false, activated: false, startSettled: false, startSucceeded: false };
  // Later lifecycle facts never overwrite the immutable first diagnostics.
  let refusalRequested = false, refusalForwarded = false, refusalDecision = 'UNKNOWN';
  const forwardRefusal = () => {
    if (!refusalRequested || refusalForwarded || !record?.handle) return;
    refusalForwarded = true;
    try {
      const decision = record.handle.refuseCreation();
      refusalDecision = decision === 'accepted' ? 'ACCEPTED' : decision === 'too-late' ? 'TOO_LATE' : 'UNKNOWN';
    } catch { refusalDecision = 'FAILED'; }
  };
  const publishFailure = () => {
    if (!firstFailure || failurePublished) return;
    try { put(root, 'launch-failed.json', firstFailure); failurePublished = true; }
    catch { publicationFailed = true; }
  };
  const fail = (operation, caught) => {
    if (!firstFailure) {
      const monitorStartup = monitorSnapshot(record);
      // Foreign errno/code values remain errno, never adapter provenance.
      const errorCode = launchErrorCode(caught);
      const category = Object.values(rejectionCategories).includes(monitorStartup?.validation) ? monitorStartup.validation : null;
      firstFailure = { launchId, stage: operation, code: 'LAUNCH_OBSERVATION_FAILED', errorCode,
        rejectionOrigin: category ? 'adapter-validation' : 'UNKNOWN', rejectionCategory: category || 'UNKNOWN',
        rejectionMetadata: category ? 'ADAPTER_SNAPSHOT' : 'NO_ALLOWLISTED_REJECTION_METADATA', monitorStartup, milestones: { ...milestones },
        ownedHandleReturned: Boolean(record?.handle), creation: record?.handle ? 'OWNED_HANDLE_RETURNED' : 'UNKNOWN',
        closure: 'UNKNOWN', processTree: record ? boundedLaunchTree(record.snapshot) : null,
        snapshotState: record?.snapshotState || 'UNAVAILABLE', startup: 'not-confirmed' };
    } else laterFailure = true;
    refusalRequested = true;
    forwardRefusal();
    publishFailure();
    preparation?.gate.close();
  };
  const closeLogs = () => {
    if (output !== undefined) { try { fs.closeSync(output); output = undefined; } catch (caught) { fail(launchStages.output, caught); } }
    if (error !== undefined) { try { fs.closeSync(error); error = undefined; } catch (caught) { fail(launchStages.error, caught); } }
    return output === undefined && error === undefined;
  };
  const stdout = data => { try { fs.writeSync(output, data); } catch (caught) { fail(launchStages.stdout, caught); } };
  const stderr = data => { try { fs.writeSync(error, data); } catch (caught) { fail(launchStages.stderr, caught); } };
  const streamError = caught => fail(launchStages.completion, caught);
  const snapshot = operation => {
    const tree = currentLaunchTree(record);
    if (record.snapshotState === 'FAILED') fail(operation, { code: record.snapshotErrorCode });
    return tree;
  };
  const receipt = (operation, name, value) => { try { put(root, name, value); } catch (caught) { fail(operation, caught); } };
  try {
    const ownership = await loadOwnership();
    stage = launchStages.output; output = fs.openSync(path.join(root, 'prepare-bridge.stdout.log'), 'wx');
    stage = launchStages.error; error = fs.openSync(path.join(root, 'prepare-bridge.stderr.log'), 'wx');
    record = { launchId, root, child: null, handle: null, tracker: null, started: false, snapshot: null, identity: null,
      snapshotState: 'UNAVAILABLE', snapshotFailed: false, closure: 'UNKNOWN' };
    liveLaunches.set(key, record);
    let releaseCreation;
    const continueCreation = () => {
      // Join synchronous factory callbacks without touching pre-start PID or tracker.
      // The public handle streams exist now; PID/tracker acquisition is separate.
      if (!milestones.creationReleased && releaseCreation && record.tracker && record.handle && milestones.completionObserved
        && milestones.stdoutReady && milestones.stderrReady && milestones.activated && !firstFailure) {
        milestones.creationReleased = true;
        try { releaseCreation(); } catch (caught) { fail(launchStages.spawn, caught); }
      }
    };
    const recorder = { launchId,
      observerAcquiring() { milestones.observerAcquiring = true; },
      attachOwnership(tracker) { record.tracker = tracker; milestones.trackerAttached = true; continueCreation(); }
    };
    stage = launchStages.spawn;
    const handle = ownership.prepareOwnedWorker(command, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }, recorder,
      release => { milestones.beforeCreate = true; if (!releaseCreation) releaseCreation = release; continueCreation(); });
    record.handle = handle;
    child = record.child = handle.worker;
    stage = launchStages.completion;
    // Subscribe to both outcomes before any setup step can throw. No rejection
    // transfers responsibility for this genuine returned handle.
    const ended = handle.ended.then(() => {
      preparation?.gate.close();
      return { ok: true };
    }, caught => { fail(launchStages.tree, caught); return { ok: false }; });
    const started = handle.started.then(() => {
      milestones.startSettled = milestones.startSucceeded = record.started = true;
      return { ok: true };
    }, caught => { milestones.startSettled = true; fail(launchStages.start, caught); return { ok: false }; });
    let resolveClose;
    const closed = new Promise(resolve => { resolveClose = resolve; });
    // Record setup failure synchronously, before the creation gate can release.
    // A missing event consumer must not prevent independent drain/activation.
    try { child.once('close', (code, signal) => resolveClose({ ok: true, code, signal })); }
    catch (caught) { fail(launchStages.completion, caught); resolveClose({ ok: false }); }
    try { child.on('error', streamError); } catch (caught) { fail(launchStages.completion, caught); }
    void (async () => {
      let completion, end;
      try {
        completion = await closed;
        end = await ended;
        await started;
        await setup;
        // Genuine ended fulfillment is also the adapter's drain/close join.
        // Missing close observation still cannot certify whole-tree closure.
        if (!completion?.ok && !end.ok) return;
        const tree = snapshot(launchStages.finalSnapshot);
        const settled = completion?.ok && end.ok && record.snapshotState === 'AVAILABLE' && record.started
          && settledLaunchTree(tree, record.identity, child);
        if (settled) record.closure = 'CLEAN';
        if (completion?.ok) receipt(launchStages.bridgeReceipt, 'prepare-bridge-closed.json', { launchId, pid: record.started ? child.pid : undefined,
          code: completion.code, signal: completion.signal });
        receipt(launchStages.treeReceipt, 'launch-tree-closed.json', { launchId, processTree: tree, snapshotState: record.snapshotState });
        if (!firstFailure && completion?.ok) {
          if (completion.code !== 0 || completion.signal != null) {
            firstFailure = { launchId, stage: 'prepare-bridge', code: 'PREPARER_BRIDGE_FAILED', exitCode: completion.code, startup: 'not-confirmed' };
          } else if ((!preparation || preparation.granted) && !fs.existsSync(path.join(root, 'run/started.json')) && !fs.existsSync(path.join(root, 'failed.json'))) {
            firstFailure = { launchId, stage: fs.existsSync(path.join(root, 'prepared.json')) ? 'host-startup' : 'preparer-startup',
              code: 'LAUNCH_ENDED_WITHOUT_HOST_STARTUP', startup: 'not-confirmed' };
          }
          publishFailure();
        }
      } catch (caught) { fail(launchStages.bridge, caught); }
      finally {
        // Genuine ended fulfillment, or observed close plus settled ended,
        // settles local consumers, NOT unknown descendants. Keep uncertainty.
        if (end && (completion?.ok || end.ok)) {
          let listenersReleased = true;
          for (const [emitter, event, listener] of [[child.stdout, 'data', stdout], [child.stderr, 'data', stderr],
            [child.stdout, 'error', streamError], [child.stderr, 'error', streamError], [child, 'error', streamError]]) {
            try { emitter.removeListener(event, listener); } catch (caught) { listenersReleased = false; fail(launchStages.completion, caught); }
          }
          const resourcesReleased = closeLogs() && listenersReleased;
          if (resourcesReleased) liveLaunches.delete(key);
          publishFailure();
          receipt(launchStages.treeReceipt, 'launch-lifecycle.json', { launchId, ...milestones, handleSettled: true, endedSucceeded: end.ok,
            closeObserved: completion?.ok === true, resourcesReleased, closure: record.closure, snapshotState: record.snapshotState, snapshotFailed: record.snapshotFailed,
            processTree: boundedLaunchTree(record.snapshot), monitorStartup: monitorSnapshot(record), firstFailure, laterFailure, publicationFailed,
            refusalRequested, refusalForwarded, refusalDecision });
          sealCompletedWriter(completedBinding, { ...milestones, firstFailure, laterFailure, publicationFailed, resourcesReleased,
            closure: record.closure, snapshotFailed: record.snapshotFailed, endedSucceeded: end.ok, closeCode: completion?.code, closeSignal: completion?.signal,
            identity: record.identity, tree: record.snapshot });
          if (successorBinding) {
            try {
              if (firstFailure||laterFailure||publicationFailed||record.snapshotFailed||!resourcesReleased||!end.ok||completion?.code!==0||completion?.signal!=null||record.closure!=='CLEAN')throw Error('COMPLETED_WRITER_REFUSED');
              const cfg=sealedRead(successorBinding,'run/config.json');
              if(!handoff.equal(cfg.resolvedCompletedWriter,successorBinding.lineage))throw Error('COMPLETED_WRITER_REFUSED');
              handoff.endpoint(cfg);
              const c=sealedRead(successorBinding,'run/completion.json'),v=sealedRead(successorBinding,'run/reviewer-verdict.json');
              const h=sealedRead(successorBinding,'run/helpers.json');
              if(c.sdkSettled!==true||c.helperFailure!==false||c.helperPlanComplete!==true||c.durableVerdict!==v.verdict||!handoff.equal(c.blindReview,v.blindReview)
                ||c.launchId!==launchId||v.launchId!==launchId||h.launchId!==launchId||c.pid!==v.pid||c.pid!==h.pid||c.birth!==v.birth||c.birth!==h.birth
                ||!['PASS','FAIL'].includes(v.verdict)||h.results?.length!==1||h.results[0].agent!=='reviewer'||!handoff.freshOperations(successorBinding.lineage,h.results[0].standardTestOperations))throw Error('COMPLETED_WRITER_REFUSED');
              for(const name of ['failed.json','launch-failed.json','run/failed.json','run/launch-failed.json'])if(sealedRead(successorBinding,name,false))throw Error('COMPLETED_WRITER_REFUSED');
              for(const name of ['launch-lifecycle.json','launch-tree-closed.json','launch-tree-started.json','prepare-bridge-closed.json','preparer-completed.json','prepared.json','run/started.json','run/host-launch.json','run/launch-bridge-closed.json','run/activity.json'])sealedRead(successorBinding,name);
              successorBinding.state='closed';successorBinding.verdict=v.verdict;
            }catch{successorBinding.state='refused';}
          }
          if (preparation) timing.refresh(root); // Join the bridge and host's last observations.
          if (record.closure === 'CLEAN') { try { onClosure?.(); } catch {} }
        }
      }
    })().catch(caught => fail(launchStages.completion, caught));
    milestones.completionObserved = true;
    forwardRefusal();
    for (const [stream, listener, operation, ready] of [[child.stdout, stdout, launchStages.stdout, 'stdoutReady'], [child.stderr, stderr, launchStages.stderr, 'stderrReady']]) {
      try { stream.on('error', streamError); } catch (caught) { fail(operation, caught); }
      try { stream.on('data', listener); milestones[ready] = true; }
      catch (caught) {
        fail(operation, caught);
        // Acquisition may already have resources: keep draining even when a
        // consumer cannot be installed. Never authorize new creation on failure.
        try { stream.resume(); milestones[ready] = true; } catch (caught) { fail(operation, caught); }
      }
    }
    try { ownership.activateOwnedWorker(child); milestones.activated = true; }
    catch (caught) { fail(launchStages.activate, caught); }
    continueCreation();
    stage = launchStages.start;
    const start = await started;
    if (start.ok) {
      const tree = snapshot(launchStages.snapshot);
      receipt(launchStages.receipt, 'launch-tree-started.json', { launchId, processTree: tree, snapshotState: record.snapshotState });
    }
  } catch (caught) {
    fail(stage, caught);
    if (!record?.handle) { closeLogs(); liveLaunches.delete(key); }
  } finally {
    releaseSetup();
    preparation?.observed(milestones.startSucceeded && !firstFailure);
  }
}
// Fixed-pattern display only. Durable qualification always uses the complete
// publications below, never these projections or worker-selected detail paths.
const fixedSeats = Object.freeze(['write-0', 'review-0', 'diagnose-1', 'repair-1', 'review-1']);
const fixedOperationKeys = Object.freeze(['operation', 'role', 'helperCallId', 'toolCallId', 'test', 'launchId', 'resultPath', 'status', 'stage', 'code']);
function fixedPublicationSafe(value, source, launchId, successor = false) {
  try {
    // Inspect the COMPLETE original first, including labels and their echoes.
    const safe = sanitizeWorkerValue(value);
    if (canonicalJSON(safe) !== canonicalJSON(value)) return false;
    const record = value && typeof value === 'object' && !Array.isArray(value);
    if (!record) return false;
    const exact = keys => Object.keys(value).sort().join('\0') === keys.sort().join('\0');
    const date = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v));
    const identity = value.launchId === launchId && Number.isSafeInteger(value.pid) && value.pid > 0 && date(value.birth);
    let omission = false;
    if (source === 'preparer-started.json') {
      omission = exact(['launchId', 'pid', 'birth', 'at', 'phase', 'work']) && identity && date(value.at)
        && value.phase === 'preparation' && value.work === '[WITHHELD]';
      if (!omission) return false;
    } else if (source === 'run/activity.json') {
      omission = exact(['pid', 'birth', 'launchId', 'observedAt', 'eventType', 'toolName', 'isError', 'work', 'activeHelper', 'succeededRoles',
        ...(Object.hasOwn(value,'testProgress') ? ['testProgress'] : [])])
        && (!Object.hasOwn(value,'testProgress') || Array.isArray(value.testProgress) && value.testProgress.length <= 4 && value.testProgress.every(validProgress))
        && identity && date(value.observedAt) && ['agent_start', 'agent_settled', 'tool_execution_start', 'tool_execution_update', 'tool_execution_end'].includes(value.eventType)
        && (['agent_start', 'agent_settled'].includes(value.eventType) ? value.toolName === null : value.eventType === 'tool_execution_update' ? value.toolName === 'subagent' : ['subagent', 'read', 'grep', 'find', 'ls'].includes(value.toolName))
        && (value.isError === null || typeof value.isError === 'boolean') && typeof value.activeHelper === 'boolean'
        && Array.isArray(value.succeededRoles) && value.succeededRoles.length <= 5
        && value.succeededRoles.every((seat, index) => seat === (successor ? ['reviewer'] : fixedSeats)[index]) && value.work === '[WITHHELD]';
      if (!omission) return false;
    }
    // Only these exact code-owned omission fields are recognized. Do not drop
    // fields before inspection or exempt arbitrary fields named work.
    return Object.entries(safe).every(([key, field]) => omission && key === 'work'
      || !/\[(?:REDACTED|WITHHELD[^\]]*)\]/.test(JSON.stringify([key, field])));
  } catch { return false; }
}
function fixedStatusRefusal(code) {
  return sanitizeWorkerValue({ level: 2, pattern: 'write-review-fix-v1', observedAt: new Date().toISOString(),
    startup: 'not-confirmed', going: 'unknown', durableVerdict: 'UNKNOWN', code,
    cleanup: { wholeLaunch: 'unknown' }, runtimeFreshness: unobservedRuntime() });
}
function compactFixedSummary(summary) {
  const history = summary?.history || [];
  // Never truncate or choose a convenient operation. Unsupported shape refuses.
  if (!Array.isArray(history) || history.length > 5 || history.some(row => !row || typeof row !== 'object'
    || row.standardTestOperations && (!Array.isArray(row.standardTestOperations.operations) || row.standardTestOperations.operations.length > 4))) throw Error('STATUS_RECORDS_UNQUALIFIED');
  return { schemaVersion: 1, pattern: 'write-review-fix-v1', status: summary?.status ?? 'unknown', stage: summary?.stage ?? null,
    firstReviewVerdict: summary?.firstReviewVerdict ?? 'UNKNOWN', candidateId: summary?.candidate?.id ?? null,
    candidateSha256: summary?.candidate?.pins?.artifactManifestSha256 ?? null, contractSha256: history.at(-1)?.contractSha256 ?? null,
    history: history.map(row => ({ seat: row.seat ?? null, helperCallId: row.helperCallId ?? null,
      executionQualified: row.executionQualified === true, decision: row.decision ?? 'UNKNOWN',
      verdict: row.answer?.verdict ?? null, status: row.answer?.status ?? null, contractSha256: row.contractSha256 ?? null,
      inputCandidateSha256: row.inputCandidate?.pins?.artifactManifestSha256 ?? null, candidateSha256: row.candidate?.pins?.artifactManifestSha256 ?? null,
      standardTestOperations: row.standardTestOperations ? {
        ...Object.fromEntries(['schemaVersion', 'invocationCount', 'omitted', 'overflow', 'invalidEvents', 'code'].map(k => [k, row.standardTestOperations[k] ?? null])),
        operations: row.standardTestOperations.operations.map(op => Object.fromEntries(fixedOperationKeys.map(k => [k, op?.[k] ?? null]))) } : null })) };
}
// Display only: qualify the COMPLETE publication before discarding any field.
// The envelope has no publication time/final marker; identity is not freshness.
function helperObservations(value, helpers, started, launchId) {
  const { hashId } = require('../lib/helper-diagnostics.cjs');
  const { sanitizeWorkerFailureDiagnostics } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
  const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).sort().join('\0') === [...keys].sort().join('\0');
  const nat = n => Number.isSafeInteger(n) && n >= 0;
  const same = (a, b) => canonicalJSON(a) === canonicalJSON(b);
  const date = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v));
  const host = v => v?.launchId === launchId && v.pid === started?.pid && v.birth === started?.birth
    && Number.isSafeInteger(v.pid) && v.pid > 0 && date(v.birth) && started?.launchId === launchId;
  const results = host(helpers) && Array.isArray(helpers.results) ? helpers.results : [];
  const roles = ['planner', 'coder', 'reviewer'];
  const outcome = row => row?.isError === false && row.code === 'HELPER_COMPLETED' ? 'succeeded'
    : row?.isError === true && ['HELPER_FAILED', 'HELPER_ADMISSION_OR_STARTUP_FAILED', 'HELPER_DISPATCH_REFUSED'].includes(row.code) ? 'failed' : 'unknown';
  const fallback = () => {
    const rows = results.filter(r => roles.includes(r?.agent) && typeof r.toolCallId === 'string');
    const kept = rows.length <= 4 ? rows : [...rows.slice(0, 3), rows.at(-1)];
    return { state: 'unavailable', freshness: 'unproven', invocationCount: null, omittedInvocations: null,
      outcomeCount: rows.length, omittedOutcomes: rows.length - kept.length,
      invocations: kept.map(r => ({ role: r.agent, outcome: outcome(r), state: 'unavailable' })) };
  };
  try {
    // Equality also rejects incomplete inspection, private siblings and echoes.
    if (!value || !same(sanitizeWorkerValue(value), value) || !host(value)
      || !exact(value, ['pid', 'birth', 'launchId', 'schemaVersion', 'invocationCount', 'omittedInvocations', 'invocations', 'taskVerdict'])
      || value.schemaVersion !== 1 || value.taskVerdict !== 'unknown' || !nat(value.invocationCount)
      || !Array.isArray(value.invocations) || value.invocations.length !== Math.min(4, value.invocationCount)
      || value.omittedInvocations !== value.invocationCount - value.invocations.length) return fallback();
    const facts = f => f && Array.isArray(f.diagnostics) && f.diagnostics.length <= 8 && same(sanitizeWorkerFailureDiagnostics(f), f);
    const summary = f => {
      const pick = v => Object.fromEntries(['origin', 'actualTransport', 'errorName', 'errorCode', 'httpStatus'].filter(k => v?.[k] !== undefined).map(k => [k, v[k]]));
      return { reported: pick(f), ...(f.terminalObservation ? { observation: pick(f.terminalObservation) } : {}),
        ...(f.retryExcluded === true ? { retryExcluded: true } : {}),
        history: f.diagnostics.map(d => ({ type: d.type, ...pick(d) })) };
    };
    const calls = new Set(), ids = new Set(), rows = [];
    const steps = ['preparation','runtime-selection','admission','model-selection','ownership-load','spawn','start','input','transport','closure','terminal','dispatch','host-preparation','host-start','tool-execution'];
    const tools = ['bash','read','write','edit','grep','find','ls','unavailable'];
    const { literal } = require('../lib/helper-diagnostics.cjs');
    for (const s of value.invocations) {
      if (!exact(s, ['schemaVersion','helper','invocation','call','count','omitted','duplicateStarts','records','assistantTerminal','recoveredAssistantFailures'])
        || s.schemaVersion !== 1 || !roles.includes(s.helper) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s.invocation) || !/^[a-f0-9]{64}$/.test(s.call)
        || ids.has(s.invocation) || calls.has(s.call) || !nat(s.count) || !nat(s.duplicateStarts)
        || !Array.isArray(s.records) || s.records.length !== Math.min(4, s.count) || s.omitted !== s.count - s.records.length) return fallback();
      ids.add(s.invocation); calls.add(s.call);
      const matches = results.filter(r => typeof r?.toolCallId === 'string' && hashId(r.toolCallId) === s.call);
      const launches = Array.isArray(helpers?.helpers) ? helpers.helpers.filter(r => r?.stage === 'launch' && typeof r.toolCallId === 'string' && hashId(r.toolCallId) === s.call) : [];
      if (matches.length > 1 || launches.length > 1 || matches.some(r => r.agent !== s.helper) || launches.some(r => r.agent !== s.helper)
        || !host(helpers) || !matches.length && (launches.length !== 1 || helpers.active !== launches[0].toolCallId || helpers.activeRole !== s.helper)) return fallback();
      const terminal = s.assistantTerminal, recovered = s.recoveredAssistantFailures;
      if (!exact(terminal, ['state', ...(terminal?.failureDiagnostics ? ['failureDiagnostics'] : [])])
        || !['selected','unavailable'].includes(terminal.state) || terminal.failureDiagnostics && (terminal.state !== 'selected' || !facts(terminal.failureDiagnostics))
        || !exact(recovered, ['count','omitted','records']) || !nat(recovered.count) || !Array.isArray(recovered.records)
        || recovered.records.length !== Math.min(4, recovered.count) || recovered.omitted !== recovered.count - recovered.records.length
        || recovered.records.some(r => !exact(r, ['failureDiagnostics']) || !facts(r.failureDiagnostics))) return fallback();
      for (const [i, r] of s.records.entries()) {
        const expectedSequence = i < 3 ? i + 1 : s.count;
        const checked = literal({ code: r.code, syscall: r.operation });
        if (!exact(r, ['sequence','step','tool','error','errorStatus','code','operation','path','pathStatus','inputTruncated'])
          || r.sequence !== expectedSequence || !steps.includes(r.step) || !tools.includes(r.tool)
          || !(r.code === 'unavailable' || checked.code === r.code || Number.isInteger(r.code) && r.code >= 0 && r.code <= 999
            || ['SUBAGENT_RUNTIME_DRIFT','SUBAGENT_ABORTED_BEFORE_CREATION','SUBAGENT_TREE_CLOSURE_UNPROVEN','SUBAGENT_STDIN_FAILED','NO_FORCE_KILL_GUARD_UNATTESTED','RUNTIME_SELECTION_REFUSED','L2_SCOPE_DRIFT','EXACT_ASTRA_MODEL_UNAVAILABLE','ORDINARY_HELPER_LOAD_FAILED','ORDINARY_HELPER_REQUIRED'].includes(r.code))
          || !['unavailable','mkdir','open','write','read','stat','lstat','scandir','unlink','rename','rmdir'].includes(r.operation)
          || typeof r.error !== 'string' || r.error.length > 160 || r.error !== 'unavailable' && literal(r.error).error !== r.error
          || typeof r.path !== 'string' || r.path.length > 240 || r.pathStatus === 'exact-allowlisted-owned-path' && !path.isAbsolute(r.path)
          || r.pathStatus === 'unavailable-not-provided-or-not-safe-owned' && r.path !== 'unavailable'
          || !['unavailable','unavailable-not-allowlisted-or-redacted','unavailable-input-uninspectable','exact-allowlisted-literal-extract','unavailable-text-exact-allowlisted-code-only','exact-allowlisted-code-only'].includes(r.errorStatus)
          || !['unavailable-not-provided-or-not-safe-owned','exact-allowlisted-owned-path'].includes(r.pathStatus) || typeof r.inputTruncated !== 'boolean') return fallback();
      }
      rows.push({ role: s.helper, outcome: matches.length ? outcome(matches[0]) : 'provisional', state: 'available',
        selected: terminal.failureDiagnostics ? summary(terminal.failureDiagnostics) : null,
        selectedState: terminal.state, count: s.count, omitted: s.omitted,
        local: s.records.map(r => ({ sequence: r.sequence, step: r.step, tool: r.tool, code: r.code, operation: r.operation, inputTruncated: r.inputTruncated })),
        recovered: { count: recovered.count, omitted: recovered.omitted, records: recovered.records.map(r => summary(r.failureDiagnostics)) } });
    }
    return { state: 'available', freshness: 'unproven', invocationCount: value.invocationCount, omittedInvocations: value.omittedInvocations, invocations: rows };
  } catch { return fallback(); }
}
async function status(root, launchId, ownerSessionFile) {
  root = physical(root);
  const publications = new Map();
  const readSource = (file, source) => {
    if (publications.has(source)) return publications.get(source).value;
    let record;
    try {
      const value = JSON.parse(fs.readFileSync(physical(file), 'utf8').replace(/^\uFEFF/, ''));
      record = { state: 'read', value };
    } catch (error) {
      // Only an actual ENOENT is absence. Permission, path, read and parse
      // failures are inspection failures, including optional/unused records.
      record = { state: error?.code === 'ENOENT' ? 'absent' : 'failed', value: null };
    }
    publications.set(source, record);
    return record.value;
  };
  const read = name => readSource(path.join(root, name), name);
  const launch = read('launch.json');
  if (!launch || launch.launchId !== launchId || !ownerSessionFile || launch.ownerSessionFile !== ownerSessionFile) throw Error('OWNED_LAUNCH_AND_SESSION_ID_REQUIRED');
  const prepared = read('prepared.json');
  const readHost = name => { try {
    const runDir = prepared?.runDir || path.join(root, 'run');
    if (!inside(root, runDir)) throw Error('STATUS_RUN_PATH_REFUSED');
    return readSource(path.join(runDir, name), 'run/' + name);
  } catch { publications.set('run/' + name, { state: 'failed', value: null }); return null; } };
  const helpers = readHost('helpers.json'), activity = readHost('activity.json');
  const startedIdentity = readHost('started.json'), hostIdentity = readHost('host-launch.json');
  const diagnosticSource = prepared?.level === 2 ? readHost('helper-diagnostics.json') : null;
  const diagnostics = prepared?.level === 2 ? helperObservations(diagnosticSource, helpers, startedIdentity, launchId) : undefined;
  // Current presentation only: the immutable launch receipt is not start evidence.
  const startup = Number.isSafeInteger(startedIdentity?.pid) && startedIdentity.pid > 0
    && startedIdentity.pid === hostIdentity?.pid ? 'confirmed' : 'not-confirmed';
  const retained = liveLaunches.get(root + ':' + launchId);
  const retainedTree = retained ? currentLaunchTree(retained) : null;
  const lifecycle = read('launch-lifecycle.json');
  const wholeTree = read('launch-tree-closed.json'), wholeStart = read('launch-tree-started.json');
  const closureCandidate = wholeTree?.snapshotState !== 'FAILED' && wholeTree?.launchId === launchId && wholeStart?.launchId === launchId
    && wholeStart.processTree?.rootPid === wholeTree.processTree?.rootPid && wholeStart.processTree?.rootBorn === wholeTree.processTree?.rootBorn
    && Boolean(wholeStart.processTree?.nativeJob?.attemptId)
    && wholeStart.processTree.nativeJob.attemptId === wholeTree.processTree?.nativeJob?.attemptId
    && wholeTree.processTree?.status === 'clean' && wholeTree.processTree?.nativeJob?.empty === true && wholeTree.processTree?.nativeJob?.observerEnded === true
    && wholeTree.processTree?.nativeJob?.rootClosed === true && wholeTree.processTree?.nativeJob?.active === 0;
  let closure = null;
  if (closureCandidate) try {
    closure = await isolatedWorker(root, { kind: 'closure', tree: wholeTree.processTree,
      sourceRoot: path.resolve(__dirname, '../../..'), cli: physical(prepared?.runtimeFreshness?.cli || liveCli()) });
  } catch { closure = { error: 'WHOLE_LAUNCH_CLOSURE_UNAVAILABLE' }; }
  const wholeLaunchClosed = closure?.tree?.status === 'clean';
  const bridgeFailure = (record, code) => record && (Number.isInteger(record.code) && record.code !== 0 || record.signal != null || record.hostIdentityRecorded === false)
    ? { code, stage: 'bridge-completion', exitCode: Number.isInteger(record.code) ? record.code : null, startup: 'not-confirmed', verdict: 'unknown' } : null;
  const launchAdmission = read('launch-admission-completed.json');
  const failures = { preparation: read('failed.json'),
    preparerSpawn: read('launch-failed.json') || bridgeFailure(read('prepare-bridge-closed.json'), 'PREPARER_BRIDGE_FAILED') || bridgeFailure(read('launcher-closed.json'), 'STOCK_LAUNCHER_FAILED'),
    hostStartup: readHost('launch-failed.json') || bridgeFailure(readHost('launch-bridge-closed.json'), 'HOST_BRIDGE_HANDOFF_FAILED'),
    host: readHost('failed.json'), helperTool: helpers?.lastFailure || null };
  let projection = null, projectionError = null, l2Observation = null;
  const helperRows = Array.isArray(helpers?.helpers) ? helpers.helpers : [];
  const active = helperRows.filter(h => h?.stage === 'launch' && !helperRows.some(c => c?.stage === 'closure' && sameHelperGeneration(h,c)));
  const testProgress = activity?.launchId === launchId && activity.pid === startedIdentity?.pid && activity.birth === startedIdentity?.birth
    && Array.isArray(activity.testProgress) && activity.testProgress.length <= 4 && activity.testProgress.every(row => validProgress(row)
      && helperRows.some(h => h.stage === 'launch' && h.toolCallId === row.helperCallId && h.agent === row.role
        && h.launchId === row.helperLaunchId && h.pid === row.helperPid && h.processTree?.rootBorn === row.helperBorn)) ? activity.testProgress : [];
  if (prepared?.level === 2 && active.length && !wholeLaunchClosed) {
    let current;
    try { current = retained?.tracker?.current(); } catch {}
    const known = current && !current.unknown.length && current.nativeJob?.active > 0
      ? active.filter(h => current.survivors.some(p => p.pid === h.processTree?.rootPid && p.born === h.processTree?.rootBorn)) : [];
    if (known.length) l2Observation = { going: 'going', observedAt: current.observedAt, basis: 'existing creation-bound native observation',
      activeWorkers: known.map(h => ({ agent: h.agent, pid: h.processTree.rootPid, born: h.processTree.rootBorn, liveness: 'alive' })) };
    else if (prepared.configPath) l2Observation = await isolatedWorker(root, { kind: 'l2', configPath: physical(prepared.configPath), helpers });
  }
  const result = readHost('latest-orchestrate-result.json')?.details || readHost('command-result.json');
  if (prepared?.level === 3 && result?.runId) {
    const observed = await isolatedProjection(root, prepared, result.runId);
    projection = observed.projection || null; projectionError = observed.error || null;
  }
  const settlement = readHost('completion.json'), finalReview = readHost('reviewer-verdict.json');
  const writeReviewFix = readHost('write-review-fix-result.json');
  const request = read('request.json');
  const fixed = [request, writeReviewFix, finalReview, settlement?.writeReviewFix].some(v => v?.pattern === 'write-review-fix-v1');
  const { pid: summaryPid, birth: summaryBirth, ...fixedSummary } = writeReviewFix || {};
  const seatRecords = fixed ? fixedSeats.map(seat => readHost(seat + '-result.json')) : [];
  const fixedHistory = writeReviewFix?.history;
  const fixedShape = Array.isArray(fixedHistory) && [2, 5].includes(fixedHistory.length)
    && fixedHistory.every((row, index) => row?.seat === fixedSeats[index] && row.executionQualified === true
      && row.decision === (index === fixedHistory.length - 1 ? 'TERMINAL_' + writeReviewFix.verdict
        : ['ELIGIBLE_FOR_INDEPENDENT_REVIEW', 'ELIGIBLE_FOR_BLIND_DIAGNOSIS', 'ELIGIBLE_FOR_REPAIR', 'ELIGIBLE_FOR_INDEPENDENT_REVIEW'][index])
      && seatRecords[index]?.pattern === 'write-review-fix-v1' && seatRecords[index].launchId === launchId && seatRecords[index].pid === summaryPid && seatRecords[index].birth === summaryBirth
      && canonicalJSON((({ pid, birth, ...record }) => record)(seatRecords[index])) === canonicalJSON(row))
    && writeReviewFix.firstReviewVerdict === fixedHistory[1].answer?.verdict
    && writeReviewFix.firstReviewVerdict === (fixedHistory.length === 2 ? 'PASS' : 'FAIL')
    && canonicalJSON(writeReviewFix.candidate) === canonicalJSON(fixedHistory.at(-1).candidate)
    && seatRecords.slice(fixedHistory.length).every(record => record === null);
  const fixedVerdict = fixed && fixedShape && request?.pattern === 'write-review-fix-v1' && request.launchId === launchId && !Object.values(failures).some(Boolean)
    && Number.isSafeInteger(summaryPid) && summaryPid > 0 && typeof summaryBirth === 'string'
    && [settlement, finalReview, writeReviewFix].every(v => v?.launchId === launchId && v.pid === summaryPid && v.birth === summaryBirth)
    && startedIdentity?.pid === summaryPid && startedIdentity.birth === summaryBirth && startedIdentity.launchId === launchId
    && settlement?.sdkSettled === true && settlement.helperPlanComplete === true && settlement.helperFailure === false
    && [writeReviewFix, finalReview, settlement.writeReviewFix].every(v => v?.pattern === 'write-review-fix-v1')
    && writeReviewFix?.status === 'terminal' && ['PASS', 'FAIL'].includes(writeReviewFix.verdict)
    && [settlement.durableVerdict, finalReview.verdict, settlement.writeReviewFix?.verdict].every(v => v === writeReviewFix.verdict)
    && canonicalJSON(settlement.writeReviewFix) === canonicalJSON(fixedSummary)
    && finalReview.seat === writeReviewFix.stage && finalReview.contractSha256 === writeReviewFix.history?.at(-1)?.contractSha256 && finalReview.candidateSha256 === writeReviewFix.candidate?.pins?.artifactManifestSha256
    && (writeReviewFix.history?.length === 2 && writeReviewFix.stage === 'review-0' || writeReviewFix.history?.length === 5 && writeReviewFix.stage === 'review-1')
    ? writeReviewFix.verdict : 'UNKNOWN';
  const diagnosisRepair = readHost('diagnosis-repair-result.json');
  const repair = diagnosisRepair?.pattern === 'blind-diagnosis-repair-v1' || finalReview?.pattern === 'blind-diagnosis-repair-v1';
  // A stage file can precede later publication failure or final contradiction.
  // This new pattern reports acceptance only from the matching final settlement,
  // never a convenient earlier reviewer PASS left on disk after host failure.
  const repairVerdict = !failures.host && !failures.hostStartup && settlement?.sdkSettled === true
    && settlement.helperPlanComplete === true && settlement.helperFailure === false
    && ['PASS', 'FAIL'].includes(settlement.durableVerdict) && settlement.durableVerdict === finalReview?.verdict
    && settlement.durableVerdict === settlement.diagnosisRepair?.verdict
    && settlement.durableVerdict === diagnosisRepair?.verdict ? settlement.durableVerdict : 'UNKNOWN';
  if (successors.has(launchId) && ![...publications].every(([source,record])=>record.state==='absent'||record.state==='read'&&fixedPublicationSafe(record.value,source,launchId,true))) {
    const binding=successors.get(launchId);binding.state='refused';
    return {launchId,level:2,durableVerdict:'UNKNOWN',code:'STATUS_PUBLICATION_REFUSED',runtimeFreshness:unobservedRuntime()};
  }
  if (fixed) {
    // Inspect every COMPLETE parsed source publication independently, before
    // dropping any labels/fields. A rejected sibling cannot leave a public echo
    // or have its saved verdict reattached. Bounds/policy remain unchanged.
    // These original envelope sources are no longer echoed in the compact
    // view. Still inspect them in full (including short-circuited alternatives)
    // so a dropped private label cannot leave an unlabelled retained echo.
    for (const name of ['prepare-identity.json', 'preparer-started.json', 'prepare-bridge-started.json', 'prepare-bridge-closed.json',
      'preparer-completed.json', 'launcher-closed.json']) read(name);
    for (const name of ['launch-bridge-started.json', 'launch-bridge-closed.json', 'command-result.json', 'smoke-result.json']) readHost(name);
    if (![...publications].every(([source, record]) => record.state === 'absent'
      || record.state === 'read' && fixedPublicationSafe(record.value, source, launchId))
      || helpers && (!Array.isArray(helpers.helpers) || helpers.helpers.some(h => !h || typeof h !== 'object' || Array.isArray(h)))
      || activity && (activity.pid !== startedIdentity?.pid || activity.birth !== startedIdentity?.birth)) return fixedStatusRefusal('STATUS_PUBLICATION_REFUSED');
    let summary;
    try { summary = compactFixedSummary(writeReviewFix); }
    catch { return fixedStatusRefusal('STATUS_RECORDS_UNQUALIFIED'); }
    const value = { launchId, level: launch.level, pattern: 'write-review-fix-v1', startup, observedAt: new Date().toISOString(),
      going: wholeLaunchClosed || settlement ? 'not going' : l2Observation?.going || 'unknown', durableVerdict: fixedVerdict,
      writeReviewFix: { ...summary, verdict: fixedVerdict }, testProgress, helperObservations: diagnostics,
      modelSettlement: { sdkSettled: settlement?.sdkSettled === true, helperPlanComplete: settlement?.helperPlanComplete === true,
        helperFailure: settlement?.helperFailure ?? null, durableVerdict: fixedVerdict },
      detailRecords: { launchId, pid: summaryPid ?? null, birth: summaryBirth ?? null, runDir: prepared?.runDir || path.join(root, 'run'),
        summary: 'write-review-fix-result.json', completion: 'completion.json', verdict: 'reviewer-verdict.json', helpers: 'helpers.json',
        seats: fixedSeats.filter((seat, index) => seatRecords[index]).map(seat => ({ seat, record: seat + '-result.json' })) },
      ...(() => { const binding = [...completedWriters.values()].find(b => b.root === root && b.launchId === launchId && b.owner === ownerSessionFile);
        if (!binding || binding.state !== 'eligible') return {};
        try { for (const [name,pin] of binding.publications) if (!handoff.equal(handoff.filePin(path.join(root,name)),pin)) throw Error('DRIFT');
          handoff.qualify(binding,(name,required)=>sealedRead(binding,name,required),launchId);
          return { completionKind: 'writer-handoff', completedWriterRef: binding.reference, successor: 'available', durableVerdict: 'UNKNOWN' };
        } catch { binding.state='refused'; return {}; } })(),
      cleanup: { wholeLaunch: wholeLaunchClosed ? 'clean' : 'unknown; creation-bound whole-launch closure not established',
        observationError: closure?.error || null },
      runtimeFreshness: prepared?.runtimeFreshness || unobservedRuntime() };
    // The entire public projection still crosses the ordinary final sanitizer.
    // No budget exemption and no rescue of a verdict after sanitation changes.
    if (!fixedPublicationSafe(value)) return fixedStatusRefusal('STATUS_PUBLICATION_REFUSED');
    return sanitizeWorkerValue(value);
  }
  return sanitizeWorkerValue({ ...launch, startup, observedAt: new Date().toISOString(),
    prepared: prepared && { level: prepared.level, runDir: prepared.runDir, configPath: prepared.configPath, budget: prepared.budget,
      runtimeFreshness: prepared.runtimeFreshness, recordPath: path.join(root, 'prepared.json'),
      freeze: prepared.freeze && { revision: prepared.freeze.revision, observedAt: prepared.freeze.observedAt, sourceRoot: prepared.freeze.sourceRoot, artifactCount: prepared.freeze.files?.length, observer: prepared.freeze.observer } },
    startedIdentity, preparerIdentity: read('prepare-identity.json') || read('preparer-started.json'),
    preparerBridge: { identity: read('prepare-bridge-started.json'), completion: read('prepare-bridge-closed.json') }, preparerCompletion: read('preparer-completed.json'),
    launchAdmission, launcher: read('launcher-closed.json') || (launchAdmission?.disposableLauncher === 'not-created' ? { disposition: 'not-created' } : null), hostBridge: { identity: readHost('launch-bridge-started.json'), completion: readHost('launch-bridge-closed.json') },
    hostIdentity, activity, helpers, testProgress, ...(diagnostics ? { helperObservations: diagnostics } : {}),
    smokeCoverage: readHost('smoke-result.json')?.smokeCoverage || null,
    blindReview: readHost('reviewer-verdict.json')?.blindReview || null,
    diagnosisRepair: diagnosisRepair || null, writeReviewFix: writeReviewFix || null,
    modelSettlement: settlement, durableVerdict: successors.has(launchId)
      ? (successors.get(launchId).state==='closed' && (()=>{try{const b=successors.get(launchId);for(const [name,pin]of b.publications)if(!handoff.equal(handoff.filePin(path.join(root,name)),pin))return false;handoff.endpoint(readHost('config.json'));return true;}catch{return false;}})() && !Object.values(failures).some(Boolean) && wholeLaunchClosed && lifecycle?.closure === 'CLEAN' && !lifecycle.firstFailure && !lifecycle.laterFailure && !lifecycle.publicationFailed
        && settlement?.sdkSettled === true && settlement.helperPlanComplete === true && settlement.helperFailure === false
        && settlement.durableVerdict === finalReview?.verdict && handoff.equal(settlement.blindReview,finalReview?.blindReview)
        && ['PASS','FAIL'].includes(finalReview?.verdict) ? finalReview.verdict : 'UNKNOWN')
      : fixed ? fixedVerdict : repair ? repairVerdict : projection?.terminalOutcome || finalReview?.verdict || 'unknown',
    // Worker inventories do not cover the outer bridges/preparer/host. Never
    // promote their root settlement into whole-launch closure.
    cleanup: { wholeLaunch: wholeLaunchClosed ? 'clean' : 'unknown; creation-bound whole-launch closure not established', observationError: closure?.error || null,
      ownedHandleReturned: retained ? Boolean(retained.handle) : failures.preparerSpawn?.ownedHandleReturned ?? (wholeStart?.launchId === launchId || wholeTree?.launchId === launchId ? true : null),
      processTree: closure?.tree || wholeTree?.processTree || retainedTree || wholeStart?.processTree || failures.preparerSpawn?.processTree || null, workers: projection?.processTrees || helpers || 'unknown' },
    going: projection?.going || (prepared?.level === 2 ? wholeLaunchClosed ? 'not going' : l2Observation?.going === 'going' ? 'going'
      : !active.length && (readHost('completion.json') || readHost('failed.json')) ? 'not going' : 'unknown' : 'unknown'), l2Observation, projection, projectionError,
    lifecycle, monitorStartup: monitorSnapshot(retained) || lifecycle?.monitorStartup || failures.preparerSpawn?.monitorStartup || null,
    snapshotObservation: retained ? { state: retained.snapshotState, failed: retained.snapshotFailed }
      : lifecycle ? { state: lifecycle.snapshotState, failed: lifecycle.snapshotFailed } : null,
    failures, failure: failures.preparation || failures.preparerSpawn || failures.hostStartup || failures.host || failures.helperTool,
    runtimeFreshness: prepared?.runtimeFreshness || failures.preparation?.runtimeFreshness || unobservedRuntime() });
}
function isolatedProjection(root, prepared, runId) {
  return isolatedWorker(root, { adapter: physical(path.join(prepared.runDir, 'host/launch.mjs')), configPath: physical(prepared.configPath), runId });
}
function isolatedWorker(root, workerData) {
  return new Promise(resolve => {
    const worker = new Worker(path.join(__dirname, 'projection-worker.cjs'), { env: { ...outerEnvironment(root),
      ...(workerData.kind === 'setup' ? { PI_LIVE_SOURCE_ROOT: workerData.sourceRoot, PI_LIVE_CLI_PATH: workerData.cli } : {}) }, workerData, stdout: true, stderr: true });
    worker.stdout.on('data', () => {}); worker.stderr.on('data', () => {});
    let result = { error: 'CURRENT_PROJECTION_UNAVAILABLE' };
    worker.once('message', value => { result = value; });
    worker.once('error', () => { result = { error: 'CURRENT_PROJECTION_UNAVAILABLE' }; });
    worker.once('exit', code => resolve(code === 0 ? result : { error: 'CURRENT_PROJECTION_UNAVAILABLE' }));
  });
}
async function setupAdmissionRefusal(input, c, failedCheck, error) {
  await checkRequest({ ...input, sourceRoot: input.sourceRoot || publicLiveRoot(), evidenceRoots: input.evidenceRoots || [] }, c);
  const prior = c.checks.findIndex(row => row.id === failedCheck);
  if (prior < 0 || c.checks[prior].status === 'ok') {
    if (prior >= 0) c.checks.splice(prior, 1);
    if (failedCheck === 'scratch.admission') c.add(failedCheck, 'error', 'SETUP_SCRATCH_REFUSED');
    else await c.check(failedCheck, () => { throw error; });
  }
  // No authorized isolated worker can be created. Do not run the probes in the
  // owner environment or substitute a different source/workspace/allocation.
  for (const id of ['runtime.selection', 'runtime.node', 'environment.generated', 'tool.node', 'tool.bash', 'tool.python', 'git.source', 'git.workspace', 'shared.selection', 'shared.installations', 'shared.readiness', 'layout.preparation', 'prepared.sdk', 'prepared.metadata']) c.blocked(id, [failedCheck]);
  return c.report();
}
const validSetupReport = report => report?.schemaVersion === 1 && ['ready', 'refused'].includes(report.status) && Array.isArray(report.checks);

async function prepareLaunchRequest(input, { beforeRelease, receivedAt, signal, loadOwnership } = {}) {
  const start = performance.now(), c = collector();
  let selected, failedCheck;
  try { selected = validateLaunchInput(input, { collectSetup: true, at: id => { failedCheck = id; } }); }
  catch (error) { return { setup: await setupAdmissionRefusal(input, c, failedCheck, error) }; }
  const { listen } = require('../../skills/headless-orchestration/scripts/preparation-release.cjs');
  const gate = await listen();
  const cancel = () => gate.close();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (signal?.aborted) throw Error('PREPARATION_CANCELLED');
    let observed;
    const ownershipReady = new Promise(resolve => { observed = resolve; });
    const preparation = { gate, observed, receivedAt, granted: false, selected };
    const launched = launchRequest(input, { loadOwnership, preparation });
    const references = { runDir: launched.runDir, launchId: launched.launchId };
    const unavailable = () => {
      c.add('preparation.worker', 'blocked', 'SETUP_RESULT_UNAVAILABLE');
      return { setup: c.report(references) };
    };
    const digest = await gate.reportReady;
    if (!digest || !await ownershipReady) return unavailable();
    let report;
    try {
      const body = fs.readFileSync(physical(path.join(launched.runDir, 'setup-check.json')));
      if (createHash('sha256').update(body).digest('hex') === digest) report = JSON.parse(body);
    } catch {}
    if (!validSetupReport(report)) return unavailable();
    const setup = { ...report, ...references, elapsedMs: performance.now() - start };
    if (setup.status !== 'ready') return { setup };
    const checkIn = await beforeRelease(setup, () => {
      const selected = validateLaunchInput(input, { preparedRoot: launched.runDir });
      if (handoff.filePin(path.join(launched.runDir, 'request.json')).sha256 !== preparation.requestSha256) throw Error('PREPARATION_RELEASE_DRIFT');
      return selected;
    });
    if (signal?.aborted || !gate.close(true)) return unavailable();
    preparation.granted = true;
    return { launched, checkIn, setup };
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

// Setup uses the existing isolated preparation worker, not launchRequest,
// scheduler wake, host dispatch or an admission token reusable by a later run.
async function dryRunRequest(input) {
  const started = performance.now(), c = collector();
  // Setup owns a distinct allocation, including for a standalone dry run.
  // Never consume the immutable future launch identity or adopt its scratch.
  const reservedLaunchId = input.launchId;
  input = { ...input, launchId: randomUUID(), sourceRoot: input.sourceRoot || publicLiveRoot(), evidenceRoots: input.evidenceRoots || [] };
  let selected, failedCheck = 'scratch.admission';
  try {
    if (input.launchId === reservedLaunchId) throw Error('DISTINCT_SETUP_ID_REQUIRED');
    selected = validateLaunchInput(input, { setupOnly: true, collectSetup: true, at: id => { failedCheck = id; } });
  } catch (error) { return setupAdmissionRefusal(input, c, failedCheck, error); }
  const { root, launchId, sourceRoot, cwd, evidenceRoots, publicModels } = selected;
  fs.mkdirSync(root); physical(root);
  for (const name of ['home', 'home/roaming', 'home/config', 'home/data', 'cache']) fs.mkdirSync(path.join(root, name));
  const request = { level: input.level, task: input.task, cwd, sourceRoot, evidenceRoots, writeSet: input.writeSet,
    publicModels, requestedHelpers: input.requestedHelpers, compositionIntent: input.compositionIntent, ...patternData(input), ...privateData(input),
    ...(input.plan === undefined ? {} : { plan: input.plan }), ...(input.fixtureWrites === undefined ? {} : { fixtureWrites: input.fixtureWrites }), ...(input.testWrites === undefined ? {} : { testWrites: input.testWrites }),
    launchId, runDir: root, dryRun: true, frozenReason: input.level === 3 ? 'Fresh tracked public live-source freeze for this Level 3 deterministic run' : null };
  // L3 has no requestedHelpers field in its immutable composition contract.
  if (input.requestedHelpers === undefined) delete request.requestedHelpers;
  const requestFile = path.join(root, 'request.json');
  put(root, 'request.json', request);
  const result = await isolatedWorker(root, { kind: 'setup', requestFile, sourceRoot, cli: physical(liveCli()) });
  if (!validSetupReport(result.report)) {
    await checkRequest({ ...input, publicModels }, c);
    c.add('preparation.worker', 'blocked', 'SETUP_RESULT_UNAVAILABLE');
    return c.report({ runDir: root, launchId });
  }
  return { ...result.report, runDir: root, launchId, elapsedMs: performance.now() - started };
}
module.exports = { completedWriterContract: handoff.CONTRACT, closeCompletedWriterOwner, normalizeCompletedWriterInput, captureCompletedWriter, recheckCompletedWriter, consumeCompletedWriter, writeReviewFixContract: 'l2-write-review-fix-v1', diagnosisContract: DIAGNOSIS_CONTRACT, blindContract: BLIND_CONTRACT, smokeContract: SMOKE_CONTRACT, patternContract: PATTERN_CONTRACT, compositionContract: COMPOSITION_CONTRACT, launchRequest, prepareLaunchRequest, dryRunRequest, validateLaunchInput, outerEnvironment, status };
