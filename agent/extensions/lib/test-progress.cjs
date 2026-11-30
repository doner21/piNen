'use strict';
// Observation only. No scheduler, process query, collector snapshot or verdict.
const fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const SILENCE_MS = 240000;
const stages = ['validation','checked-copy','syntax','runner','test-result','cleanup'];
const idOK = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && !/[\x00-\x20\x7f]/.test(s);
const dateOK = s => typeof s === 'string' && Number.isFinite(Date.parse(s));
const pidOK = n => Number.isSafeInteger(n) && n > 0;
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const keys = ['schemaVersion','role','helperCallId','toolCallId','test','launchId','helperLaunchId','helperPid','helperBorn',
  'stage','childStart','pid','born','outputAgeMs','observerObservedAt','status'];
function validProgress(v) {
  return !!v && Object.keys(v).sort().join(',') === [...keys].sort().join(',') && v.schemaVersion === 1
    && ['planner','coder','reviewer'].includes(v.role) && idOK(v.helperCallId) && idOK(v.toolCallId)
    && typeof v.test === 'string' && v.test.length <= 4096 && !/[\x00-\x1f]/.test(v.test)
    && (v.launchId === null || idOK(v.launchId)) && idOK(v.helperLaunchId)
    && (v.helperPid === null || pidOK(v.helperPid)) && (v.helperBorn === null || dateOK(v.helperBorn) || /^\d{1,32}$/.test(v.helperBorn))
    && stages.includes(v.stage) && ['requested','observed'].includes(v.childStart)
    && (v.pid === null || pidOK(v.pid)) && (v.born === null || dateOK(v.born) || /^\d{1,32}$/.test(v.born))
    && (v.outputAgeMs === null || Number.isSafeInteger(v.outputAgeMs) && v.outputAgeMs >= 0)
    && (v.observerObservedAt === null || dateOK(v.observerObservedAt))
    && ['running','silence-suspected','observation-unavailable','settled'].includes(v.status)
    && (v.childStart !== 'observed' || pidOK(v.pid) && !!v.born);
}
function sameHelperGeneration(a,b) {
  return !!a?.launchId && a.launchId === b?.launchId && a.agent === b.agent && idOK(a.toolCallId) && a.toolCallId === b.toolCallId
    && pidOK(a.pid) && a.pid === b.pid
    && !!a.processTree?.rootBorn && a.processTree.rootBorn === b.processTree?.rootBorn
    && a.processTree.rootPid === a.pid && b.processTree?.rootPid === b.pid
    && a.processTree.launchId === a.launchId && b.processTree?.launchId === b.launchId
    && !!a.processTree.nativeJob?.attemptId && a.processTree.nativeJob.attemptId === b.processTree?.nativeJob?.attemptId;
}
function createTestProgress(binding, { helperLaunchId, getTree, publish, now = Date.now,
  filesystem = fs, physical = require('../../skills/headless-orchestration/scripts/node-test-bootstrap.cjs').physical }) {
  const rows = new Map(); let closed = false, helperIdentity;
  function metadata(file) {
    physical(file,'file');
    const before = filesystem.lstatSync(file);
    let fd;
    try {
      fd = filesystem.openSync(file,'r');
      const s = filesystem.fstatSync(fd);
      if (!s.isFile() || s.nlink !== 1 || before.dev !== s.dev || before.ino !== s.ino || before.birthtimeMs !== s.birthtimeMs
        || !Number.isFinite(s.mtimeMs) || !Number.isSafeInteger(s.size) || s.size < 0) throw Error('OBSERVATION_UNAVAILABLE');
      return { identity: [s.dev,s.ino,s.birthtimeMs], size: s.size, mtime: s.mtimeMs };
    } finally { if (fd !== undefined) filesystem.closeSync(fd); }
  }
  const emit = (r, force = false) => {
    const v = r.value;
    // No added cadence. Bound repeated existing-event notifications to one per
    // thirty-second observation bucket, except state/stage/identity changes.
    const signature = JSON.stringify([v.stage,v.status,v.childStart,v.launchId,v.pid,v.born,
      v.outputAgeMs === null ? null : Math.floor(v.outputAgeMs / 30000),
      v.observerObservedAt === null ? null : Math.floor(Date.parse(v.observerObservedAt) / 30000)]);
    if (force || signature !== r.signature) {
      r.signature = signature;
      try { publish([...rows.values()].map(row => ({ ...row.value }))); } catch { /* observation only */ }
    }
  };
  function observe() {
    if (closed) return;
    let tree;
    try { tree = getTree(); } catch { /* unavailable */ }
    const identity = tree && [tree.launchId,tree.rootPid,tree.rootBorn,tree.nativeJob?.attemptId];
    const healthy = tree?.launchId === helperLaunchId && pidOK(tree.rootPid) && !!tree.rootBorn && !!tree.nativeJob?.attemptId
      && Array.isArray(tree.unknown) && !tree.unknown.length && Array.isArray(tree.members) && dateOK(tree.observedAt);
    if (healthy && !helperIdentity) helperIdentity = identity;
    for (const r of rows.values()) {
      if (r.value.status === 'settled') continue;
      const v = r.value;
      v.status = 'observation-unavailable'; v.outputAgeMs = null;
      if (same(identity,helperIdentity) && dateOK(tree?.observedAt)) v.observerObservedAt = tree.observedAt;
      if (!healthy || !same(identity,helperIdentity) || r.invalid) { emit(r); continue; }
      v.helperPid = tree.rootPid; v.helperBorn = tree.rootBorn; v.observerObservedAt = tree.observedAt;
      try {
        // Job membership binds the producer-reported bootstrap generation even
        // when native ancestry is unavailable (parentPid 0). That is enough
        // for exact operation-output metadata, NOT for guessing a test child.
        // Ambiguous PID generations never latch a replacement birth.
        if (r.runnerPid) {
          const wrappers = tree.members.filter(p => p.pid === r.runnerPid);
          if (wrappers.length !== 1 || ![0,tree.rootPid].includes(wrappers[0].parentPid) || !dateOK(wrappers[0].born)
            || Date.parse(wrappers[0].born) < r.requestedAt
            || r.before.has(wrappers[0].pid+'\0'+wrappers[0].born)) throw Error('WRAPPER_IDENTITY');
          const wrapper = wrappers[0];
          if (r.wrapper && !same(r.wrapper,wrapper)) { r.invalid = true; throw Error('WRAPPER_REPLACED'); }
          r.wrapper = { ...wrapper };
          if (wrapper.parentPid === tree.rootPid) {
            const tests = tree.members.filter(p => p.parentPid === r.runnerPid);
            const child = tests.length === 1 && pidOK(tests[0].pid) && dateOK(tests[0].born)
              && Date.parse(tests[0].born) >= Date.parse(wrapper.born)
              && !r.before.has(tests[0].pid+'\0'+tests[0].born) ? tests[0] : null;
            if (r.child && !same(r.child,child)) { r.invalid = true; throw Error('CHILD_REPLACED'); }
            if (child) {
              r.child = { ...child };
              v.childStart = 'observed'; v.pid = child.pid; v.born = child.born;
            }
          }
        }
        if (!r.runnerPid || !r.wrapper || !v.launchId || v.stage !== 'runner') throw Error('OUTPUT_NOT_AVAILABLE');
        const output = path.join(path.dirname(binding.cwd),v.launchId,'test-output',v.launchId);
        physical(output,'dir');
        const samples = ['stdout.txt','stderr.txt'].map(name => metadata(path.join(output,name)));
        if (r.samples) for (let i = 0; i < samples.length; i++) {
          if (!same(samples[i].identity,r.samples[i].identity) || samples[i].size < r.samples[i].size) {
            r.invalid = true; throw Error('OUTPUT_REPLACED');
          }
        }
        const time = now();
        // With no proven child birth, never backdate silence to bootstrap
        // creation or a stage/heartbeat: start at first qualified metadata.
        const origin = r.outputAt ?? (r.child ? Date.parse(r.child.born) : time);
        if (!Number.isFinite(time) || !Number.isFinite(origin) || time < origin
          || time < Date.parse(r.wrapper.born) || time < Date.parse(tree.observedAt)
          || r.lastClock !== undefined && time < r.lastClock
          || samples.some((s,i) => s.mtime > time || r.samples && s.mtime < r.samples[i].mtime)) {
          r.invalid = true; throw Error('OUTPUT_CLOCK');
        }
        r.outputAt = origin; r.lastClock = time;
        for (let i = 0; i < samples.length; i++) if (samples[i].size > (r.samples?.[i].size ?? 0)) {
          r.outputAt = Math.max(r.outputAt,samples[i].mtime);
        }
        r.samples = samples;
        v.outputAgeMs = Math.max(0,Math.trunc(time-r.outputAt));
        v.status = v.outputAgeMs >= SILENCE_MS ? 'silence-suspected' : 'running';
      } catch { v.outputAgeMs = null; }
      emit(r);
    }
  }
  function event(e) {
    if (closed || e?.toolName !== 'bash') return;
    if (e.type === 'tool_execution_start') {
      if (rows.size === 4 || rows.has(e.toolCallId) || !idOK(e.toolCallId)) return;
      try {
        if (Object.keys(e.args).some(k => !['command','timeout'].includes(k)) || e.args.timeout != null
          || !/^pi-test-node-file \{\s*"test"\s*:\s*"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*\}$/.test(e.args.command)) return;
        const test = JSON.parse(e.args.command.slice('pi-test-node-file '.length)).test;
        if (/[`\r\n]|\$[({]|%[^%]+%/.test(test)) return;
        const canonical = physical(test,'file'), relative = path.relative(binding.cwd,canonical);
        if (!relative || relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative) || !canonical.toLowerCase().endsWith('.cjs')) return;
        let before;
        try { before = getTree()?.members; } catch { /* unavailable */ }
        const r = { requestedAt: now(), before: new Set(Array.isArray(before) ? before.map(p => p.pid+'\0'+p.born) : []),
          value: { schemaVersion: 1, role: binding.role, helperCallId: binding.helperCallId, toolCallId: e.toolCallId,
          test: canonical, launchId: null, helperLaunchId, helperPid: null, helperBorn: null, stage: 'validation', childStart: 'requested',
          pid: null, born: null, outputAgeMs: null, observerObservedAt: null, status: 'observation-unavailable' } };
        rows.set(e.toolCallId,r); observe();
      } catch { /* unauthorized/missing path is not progress */ }
      return;
    }
    const r = rows.get(e.toolCallId);
    if (!r || r.value.status === 'settled') return;
    if (e.type === 'tool_execution_end') { r.value.status = 'settled'; r.value.stage = 'cleanup'; emit(r); return; }
    if (e.type !== 'tool_execution_update') return;
    const p = e.partialResult?.details?.testProgress;
    if (!p || Object.keys(p).sort().join(',') !== 'helperCallId,launchId,role,runnerPid,schemaVersion,settled,stage,test,toolCallId'
      || p.schemaVersion !== 1 || p.role !== binding.role || p.helperCallId !== binding.helperCallId || p.toolCallId !== e.toolCallId
      || p.test !== r.value.test || typeof p.settled !== 'boolean' || !stages.includes(p.stage)) return;
    const prefix = binding.role+'-'+createHash('sha256').update(binding.helperCallId+'\0'+e.toolCallId).digest('hex').slice(0,12)+'-';
    if (typeof p.launchId !== 'string' || !new RegExp('^'+prefix+'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$').test(p.launchId)
      || r.value.launchId && r.value.launchId !== p.launchId || !(p.runnerPid === null || pidOK(p.runnerPid))) return;
    if (r.runnerPid && p.runnerPid !== r.runnerPid || stages.indexOf(p.stage) < stages.indexOf(r.value.stage)) return;
    r.value.launchId = p.launchId; r.value.stage = p.stage; r.runnerPid = p.runnerPid;
    // A partial settled flag is only observation of the operation returning,
    // never PASS. SDK end/close also settles refusal and missing notifications.
    if (p.settled) { r.value.status = 'settled'; emit(r); } else observe();
  }
  function finish() {
    if (closed) return;
    for (const r of rows.values()) if (r.value.status !== 'settled') {
      r.value.status = 'settled'; r.value.stage = 'cleanup'; emit(r);
    }
    closed = true; // NativeJobTracker has no unsubscribe API; late events inert.
  }
  return { event, observe, finish };
}
module.exports = { SILENCE_MS, validProgress, sameHelperGeneration, createTestProgress };
