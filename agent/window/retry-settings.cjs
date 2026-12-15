'use strict';
// Only an unconsumed capability allocated in this openWindow invocation can
// prepare a private settings target. Never infer write authority from agentDir.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const launches = new WeakMap();
const UNMIGRATED = 'UNMIGRATED_NO_PRIVATE_SETTINGS_TARGET';
function refuse() { throw Error('WINDOW_RETRY_SETTINGS_REFUSED'); }
function canonical(file, directory = false) {
 if (typeof file !== 'string' || !path.isAbsolute(file) || file !== path.resolve(file)) refuse();
 for (let current = file; ; current = path.dirname(current)) {
  const stat = fs.lstatSync(current);
  if (stat.isSymbolicLink() || (current === file && (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))) refuse();
  if (path.dirname(current) === current) break;
 }
 if (fs.realpathSync.native(file) !== file) refuse();
 return fs.lstatSync(file, { bigint: true });
}
function sameIdentity(a, b) { return a.dev === b.dev && a.ino === b.ino; }
function absent(file) {
 try { fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 refuse();
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function parse(text) {
 const value = JSON.parse(text.replace(/^\ufeff/, ''));
 if (!object(value) || value.retry !== undefined && !object(value.retry)
   || value.retry?.provider !== undefined && !object(value.retry.provider)) refuse();
 return value;
}
function snapshot(file) {
 try {
  const identity = canonical(file);
  const fd = fs.openSync(file, 'r');
  try {
   const opened = fs.fstatSync(fd, { bigint: true });
   if (!sameIdentity(identity, opened) || opened.nlink !== 1n) refuse();
   return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
 } catch (error) {
  if (error.code !== 'ENOENT') throw error;
  // Project .pi may be absent; inspect the nearest existing ancestor without
  // treating a dangling alias as a missing regular directory.
  let parent = path.dirname(file);
  for (;;) {
   try { fs.lstatSync(parent); break; }
   catch (missing) { if (missing.code !== 'ENOENT') throw missing; parent = path.dirname(parent); }
  }
  canonical(parent, true);
  return undefined;
 }
}
function claimFreshLaunch(launchDir) {
 try {
  const identity = canonical(launchDir, true);
  if (!path.basename(launchDir).startsWith('launch-') || fs.readdirSync(launchDir).length) refuse();
  const capability = Object.freeze({});
  launches.set(capability, { launchDir, identity });
  return capability;
 } catch { refuse(); }
}
function prepareWindowRetrySettings(request, capability) {
 const bound = launches.get(capability);
 launches.delete(capability); // failure too is terminal for this preparation
 let temporary;
 try {
  if (!bound || request.launchDir !== bound.launchDir || !sameIdentity(bound.identity, canonical(bound.launchDir, true))) refuse();
  absent(path.join(bound.launchDir, 'request.json'));
  absent(path.join(bound.launchDir, 'ready.json'));
  if (request.readyFile !== path.join(bound.launchDir, 'ready.json')) refuse();
  const expected = path.join(bound.launchDir, 'agent');
  if (request.agentDir !== expected) {
   // Old launcher uses config.agentDir outside this launch: explicitly no IO
   // on that owner root. An unexpected target INSIDE the launch is a refusal.
   if (typeof request.agentDir === 'string') {
    const relative = path.relative(bound.launchDir, request.agentDir);
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) refuse();
   }
   return UNMIGRATED;
  }
  const agentIdentity = canonical(expected, true);
  const file = path.join(expected, 'settings.json');
  let prior, settings = {};
  try {
   prior = canonical(file);
   // Read the same single-link file we validated, never an alias replacement.
   const fd = fs.openSync(file, 'r');
   try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!sameIdentity(prior, opened) || opened.nlink !== 1n) refuse();
    settings = parse(fs.readFileSync(fd, 'utf8'));
   } finally { fs.closeSync(fd); }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const merged = { ...settings, compaction: { ...settings.compaction, enabled: true }, retry: { ...settings.retry, enabled: false, maxRetries: 0,
   provider: { ...settings.retry?.provider, maxRetries: 0 } } };
  temporary = path.join(expected, '.retry-settings-' + randomUUID() + '.tmp');
  fs.writeFileSync(temporary, JSON.stringify(merged, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const publishedIdentity = canonical(temporary);
  if (!sameIdentity(bound.identity, canonical(bound.launchDir, true)) || !sameIdentity(agentIdentity, canonical(expected, true))) refuse();
  absent(path.join(bound.launchDir, 'request.json')); absent(path.join(bound.launchDir, 'ready.json'));
  if (prior) { if (!sameIdentity(prior, canonical(file))) refuse(); } else absent(file);
  // Atomic replacement, never truncate or follow a target hardlink. No
  // request/bootstrap is published until this completes successfully.
  fs.renameSync(temporary, file); temporary = undefined;
  if (!sameIdentity(publishedIdentity, canonical(file))) refuse();
  return 'PRIVATE_SETTINGS_PREPARED';
 } catch { refuse(); }
 finally { if (temporary) { try { fs.unlinkSync(temporary); } catch { refuse(); } } }
}
function policyOkay(manager) {
 const retry = manager.getGlobalSettings().retry;
 return retry?.enabled === false && (retry.provider?.maxRetries ?? 0) === 0
  && !manager.getRetryEnabled() && (manager.getProviderRetrySettings().maxRetries ?? 0) === 0;
}
/** Read only a finite batch of coordinator-bound request identities. The SDK
 * is supplied by the caller: no SDK/auth/catalog bootstrap in this module.
 * FILE_POLICY_OK describes snapshots, NOT loaded memory or classifier freshness.
 */
function inspectWindowRetrySettings(bindings, { SettingsManager } = {}) {
 if (!Array.isArray(bindings) || bindings.length > 64 || typeof SettingsManager?.fromStorage !== 'function') refuse();
 return bindings.map(binding => {
  const nonce = typeof binding?.nonce === 'string' ? binding.nonce : '';
  let status = 'UNKNOWN';
  try {
   if (!nonce || typeof binding.launchDir !== 'string') throw Error();
   canonical(binding.launchDir, true);
   const text = snapshot(path.join(binding.launchDir, 'request.json'));
   const request = JSON.parse(text);
   if (request.nonce !== nonce || request.launchDir !== binding.launchDir || request.agentDir !== binding.agentDir || request.folder !== binding.folder) throw Error();
   if (request.agentDir !== path.join(request.launchDir, 'agent')) {
    const relative = typeof request.agentDir === 'string' ? path.relative(request.launchDir, request.agentDir) : '..';
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) status = 'UNMIGRATED';
   } else {
    canonical(request.agentDir, true); canonical(request.folder, true);
    const global = snapshot(path.join(request.agentDir, 'settings.json'));
    const project = snapshot(path.join(request.folder, '.pi', 'settings.json'));
    try {
     // Validate rather than let SDK parse-error recovery appear compliant.
     if (global !== undefined) parse(global); if (project !== undefined) parse(project);
     const manager = SettingsManager.fromStorage({ withLock(scope, read) {
      const next = read(scope === 'global' ? global : project);
      if (next !== undefined) refuse(); // snapshot adapter has no write path
     } });
     status = manager.drainErrors().length === 0 && policyOkay(manager) ? 'FILE_POLICY_OK' : 'SETTING_REFUSAL';
    } catch { status = 'SETTING_REFUSAL'; }
   }
  } catch { /* Missing binding, alias or unavailable file remains UNKNOWN. */ }
  return { nonce, status };
 });
}
// The same launch directory can be used to admit a headless worker, which
// requires retries disabled on disk. Enable backoff only in the interactive
// session's private SettingsManager (including a handover successor).
function createWindowSettingsManager(SettingsManager, settings) {
 const retry = { ...settings.retry, enabled: true, maxRetries: 3, baseDelayMs: 2000,
  maxAgentDelayMs: 8000, provider: { ...settings.retry?.provider, maxRetries: 0 } };
 const manager = SettingsManager.inMemory({ ...settings, retry, compaction: { ...settings.compaction, enabled: true } }, { projectTrusted: false });
 const resolve = manager.getCompactionTokenSetting.bind(manager);
 manager.getCompactionTokenSetting = (field, model) => {
  if (field === 'reserveTokens' && Number.isSafeInteger(model?.contextWindow) && model.contextWindow > 0) {
   // Resolve against the actual model, including late registrations and model
   // switches. A settings save can rebuild the merged view; reinstall lazily.
   const reserveTokens = Math.ceil(model.contextWindow / 4);
   const key = `${model.provider}/${model.id}`;
   if (resolve(field, model) !== reserveTokens) manager.applyOverrides({ compaction: { modelOverrides: { [key]: { reserveTokens } } } });
  }
  return resolve(field, model);
 };
 return manager;
}
// Pi 0.87.1 classifies free-text errors: a reset time (e.g. 500 min) or
// "session terminated" can otherwise win over a terminal provider diagnosis.
// Narrow the installed classifier on this interactive instance only. Do not
// rewrite the message, change compaction, or widen what the SDK can retry.
function guardWindowRetry(session) {
 const classify = session._isRetryableError;
 if (typeof classify !== 'function') throw Error('Window retry classifier unavailable');
 const terminal = /\b(?:401|403|unauthori[sz]ed|forbidden|authentication[ _-]+(?:failed|error|required)|invalid[ _-]+(?:api[ _-]+key|token)|(?:insufficient[ _-]+quota|quota[ _-]+(?:exceeded|exhausted)|usage[ _-]+limit[ _-]+(?:reached|exceeded)))\b/i;
 session._isRetryableError = function(message) {
  if (message.stopReason === 'error' && typeof message.errorMessage === 'string' && terminal.test(message.errorMessage)) return false;
  return classify.call(this, message);
 };
}
module.exports = { claimFreshLaunch, prepareWindowRetrySettings, inspectWindowRetrySettings, createWindowSettingsManager, guardWindowRetry };
