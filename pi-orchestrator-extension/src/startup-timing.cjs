'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const hostContext = new AsyncLocalStorage();
const pid = value => Number.isSafeInteger(value) && value > 0;
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,7}Z$/.test(value) && Number.isFinite(Date.parse(value));
const role = value => ['planner', 'writer', 'reviewer'].includes(value);
const outcome = value => ['succeeded', 'refused'].includes(value);
const models = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.1-sol'];
const fileAt = (dir, name) => path.join(dir, name);
const physicalDirectory = dir => fs.lstatSync(dir).isDirectory() && !path.relative(dir, fs.realpathSync(dir));
function read(dir, name, limit = 65536) {
  try {
    const file = fileAt(dir, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) return;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch { /* Timing never owns admission or lifecycle. */ }
}
const launch = root => {
  const row = physicalDirectory(root) && read(root, 'launch.json');
  if (row && [2, 3].includes(row.level) && Number.isSafeInteger(row.receivedAt) && row.receivedAt > 0
    && /^[0-9a-f-]{36}$/.test(row.launchId) && path.basename(root) === `pi-headless-${row.launchId}`) return row;
};
const elapsedDate = ms => new Date(ms).toISOString();
const atomic = (dir, name, value) => {
  const tmp = fileAt(dir, `.startup-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, fileAt(dir, name));
  } finally { try { fs.unlinkSync(tmp); } catch {} }
};
function refresh(root) {
  try {
    const own = launch(root);
    if (!own) return;
    const { launchId, level } = own;
    const result = { schemaVersion: 1, launchId, level, callReceivedAt: elapsedDate(own.receivedAt), health: [] };
    const prep = read(root, 'startup-prepared.json');
    if (prep?.launchId === launchId && date(prep.at)) result.preparationFinishedAt = prep.at;
    const run = fileAt(root, 'run');
    if (fs.existsSync(run) && physicalDirectory(run)) {
      const started = read(run, 'started.json');
      const bound = pid(started?.pid) && date(started.at) && started.extensionsBound === true && (level === 3 || started.launchId === launchId);
      const win = read(run, 'host-launch.json');
      const dispatched = read(run, 'dispatch.json');
      if (win?.route === 'Start-Process Hidden' && pid(win.pid) && date(win.birth) && (!bound || win.pid === started.pid)) {
        result.hostCreated = { pid: win.pid, at: win.birth, basis: 'windows-process-birth' };
      } else if (dispatched?.pidKind === 'host' && pid(dispatched.pid) && date(dispatched.launchedAt) && (!bound || dispatched.pid === started.pid)) {
        result.hostCreated = { pid: dispatched.pid, at: dispatched.launchedAt, basis: 'node-spawn-observed' };
      }
      if (bound) result.hostBoundAt = started.at;
      const observations = read(run, 'startup-host-observations.json');
      if (bound && observations?.launchId === launchId && observations.pid === started.pid) {
        result.health = (Array.isArray(observations.health) ? observations.health : []).filter(h => date(h?.at) && outcome(h.outcome)
          && (h.kind === 'provider-ping' && models.includes(h.model) && Number.isSafeInteger(h.attempt) && h.attempt > 0
            || h.kind === 'shared-readiness' && role(h.role)))
          .map(h => h.kind === 'provider-ping' ? { kind: h.kind, model: h.model, attempt: h.attempt, outcome: h.outcome, at: h.at }
            : { kind: h.kind, role: h.role, outcome: h.outcome, at: h.at });
        for (const name of ['firstHelperCreated', 'firstWriterCreated']) {
          const row = observations[name];
          if (date(row?.at) && pid(row.pid) && role(row.role)) result[name] = { pid: row.pid, role: row.role, at: row.at };
        }
        const planner = observations.plannerFinished;
        if (date(planner?.at) && outcome(planner.outcome)) result.plannerFinished = { at: planner.at, outcome: planner.outcome };
      }
    }
    atomic(root, 'startup-timing.json', result);
  } catch { /* Missing timing has no bearing on any run result. */ }
}
function preparationFinished(root, launchId) {
  try { if (launch(root)?.launchId === launchId) atomic(root, 'startup-prepared.json', { launchId, at: new Date().toISOString() }); } catch {}
  refresh(root);
}
// A single host writes its facts atomically, independently of the bridge.
// Refresh at both seams and after the existing whole-tree join; a projection
// racing a bridge/host write may be temporarily partial. No timer or status IO.
function withHost(cfg, work) {
  let state;
  try {
    const root = path.dirname(cfg.runDir), owner = launch(root);
    if (owner && owner.launchId === cfg.launchId && owner.level === cfg.level && cfg.runDir === fileAt(root, 'run') && physicalDirectory(cfg.runDir)) {
      state = { root, run: cfg.runDir, data: { launchId: cfg.launchId, pid: process.pid, health: [] }, tail: Promise.resolve() };
    }
  } catch {}
  return state ? hostContext.run(state, work) : work();
}
function record(apply) {
  const state = hostContext.getStore();
  if (!state) return;
  try {
    if (!apply(state.data)) return;
    const body = JSON.stringify(state.data);
    state.tail = state.tail.then(async () => {
      if (!physicalDirectory(state.run) || launch(state.root)?.launchId !== state.data.launchId) return;
      const tmp = fileAt(state.run, `.startup-${randomUUID()}.tmp`);
      try {
        await fs.promises.writeFile(tmp, body, { flag: 'wx', mode: 0o600 });
        await fs.promises.rename(tmp, fileAt(state.run, 'startup-host-observations.json'));
        refresh(state.root);
      } finally { await fs.promises.unlink(tmp).catch(() => {}); }
    }).catch(() => {});
  } catch { /* Best effort even on malformed or unavailable observations. */ }
}
function workerCreated(workerRole, workerPid, birth) {
  record(data => {
    if (!role(workerRole) || !pid(workerPid) || !date(birth)) return false;
    const row = { role: workerRole, pid: workerPid, at: birth };
    if (!data.firstHelperCreated) data.firstHelperCreated = row;
    else if (Date.parse(birth) < Date.parse(data.firstHelperCreated.at)) data.firstHelperCreated = row;
    if (workerRole === 'writer' && (!data.firstWriterCreated || Date.parse(birth) < Date.parse(data.firstWriterCreated.at))) data.firstWriterCreated = row;
    if (workerRole === 'planner') data.plannerObserved = true;
    return true;
  });
}
function plannerFinished(succeeded) {
  record(data => {
    if (!data.plannerObserved || data.plannerFinished) return false;
    data.plannerFinished = { outcome: succeeded ? 'succeeded' : 'refused', at: new Date().toISOString() };
    return true;
  });
}
function pingFinished(provider, model, attempt, succeeded) {
  record(data => {
    if (provider !== 'openai-codex' || !models.includes(model) || !Number.isSafeInteger(attempt) || attempt < 1) return false;
    data.health.push({ kind: 'provider-ping', model, attempt, outcome: succeeded ? 'succeeded' : 'refused', at: new Date().toISOString() });
    return true;
  });
}
function sharedReadinessFinished(workerRole, succeeded) {
  record(data => {
    if (!role(workerRole)) return false;
    data.health.push({ kind: 'shared-readiness', role: workerRole, outcome: succeeded ? 'succeeded' : 'refused', at: new Date().toISOString() });
    return true;
  });
}
module.exports = { refresh, preparationFinished, withHost, workerCreated, plannerFinished, pingFinished, sharedReadinessFinished };
