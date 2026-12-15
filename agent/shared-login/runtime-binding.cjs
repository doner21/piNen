'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { physical, selection } = require('./selector.cjs');
const policy = require('./patches/runtime-policy.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function refused() { return Error('SHARED_LOGIN_RUNTIME_UNSUPPORTED: selected shared login requires the reviewed patched Pi installation.'); }
function sdkRoot(entry, kind) {
 const dist = kind === 'sdk' ? path.dirname(entry) : path.basename(path.dirname(entry)) === 'bundle' ? path.dirname(path.dirname(entry)) : path.dirname(entry);
 if (path.basename(dist) !== 'dist' || (kind === 'sdk' ? path.basename(entry) !== 'index.js' : path.basename(entry) !== 'cli.js')) throw refused();
 return path.dirname(dist);
}
function validateRoot(root, targetPolicy = policy) {
  let versionDrift = false;
  for (const rel of ['package.json','node_modules/@earendil-works/pi-ai/package.json']) {
   const pkg = JSON.parse(fs.readFileSync(physical(path.join(root,rel)), 'utf8'));
   const version = pkg?.version;
   // Bounded canonical SemVer is metadata only, never compatibility evidence.
   if (typeof version !== 'string' || version.length > 128 || version.trim() !== version
    || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)
    || (rel === 'package.json' && pkg.exports?.['.']?.import !== './dist/index.js')) throw refused();
   versionDrift ||= version !== '0.87.1';
  }
  // Each override map defines ONE complete previous profile over the current
  // defaults. A target has to match the same profile at every path.
  let profiles = [{}, ...Object.values(targetPolicy.previousProfiles)];
  for (const [rel, expected] of Object.entries({ ...targetPolicy.targets, ...targetPolicy.diagnosticTargets, ...targetPolicy.unchangedTargets })) {
   const file = physical(path.join(root,rel)), st = fs.lstatSync(file);
   if (!st.isFile() || st.nlink !== 1) throw refused();
   const actual = hash(fs.readFileSync(file));
   profiles = profiles.filter(profile => actual === (Object.hasOwn(profile, rel) ? profile[rel] : expected));
   if (profiles.length === 0) throw refused();
  }
  for (const dir of ['dist/shared-login','node_modules/@earendil-works/pi-ai/dist/shared-login']) for (const name of ['client.mjs','protocol.mjs','private-state.mjs','selector.cjs','presentation.cjs']) {
   const file = physical(path.join(root,dir,name)), st = fs.lstatSync(file);
   if (!st.isFile() || st.nlink !== 1) throw refused();
   // Installed bytes are exact-pinned above; allow only line-ending
   // differences between the reviewed helper and the local Git checkout.
   const text = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
   if (text(file) !== text(path.join(__dirname,name))) throw refused();
  }
  // Emit only after every integrity check; a diagnostic sink cannot revoke
  // admission. No package values/paths, and no cache across validation calls.
  if (versionDrift) {
   try { console.warn('SHARED_LOGIN_RUNTIME_VERSION_METADATA: version metadata differs; reviewed runtime integrity validated.'); } catch {}
  }
  return root;
}
function validateInstallation(entry, { kind = 'cli' } = {}) {
 try { return validateRoot(sdkRoot(physical(entry), kind)); } catch { throw refused(); }
}
// A fresh window will import the target in a NEW process, not in this caller.
// Read its published policy without changing require.cache or the captured
// policy used for this process's SDK/session admission. Bootstrap independently
// validates again with its own captured policy before importing any SDK code.
function validateFreshWindowTarget(entry) {
 try {
  const file = physical(path.join(__dirname, 'patches/runtime-policy.json'));
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.size > 65536) throw refused();
  const targetPolicy = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Publication may update hashes or ADD pins, never remove captured pins.
  // An empty/partial record must not admit a target.
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const pin = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const includesKeys = (value, expected) => record(value) && Object.keys(expected).every(key => Object.hasOwn(value, key));
  const sameKeys = (value, expected) => includesKeys(value, expected) && Object.keys(value).length === Object.keys(expected).length;
  if (!sameKeys(targetPolicy, policy)) throw refused();
  const seen = new Set();
  for (const group of ['targets', 'diagnosticTargets', 'unchangedTargets']) {
   const pins = targetPolicy[group];
   if (!includesKeys(pins, policy[group])) throw refused();
   for (const [rel, value] of Object.entries(pins)) {
    if (!/^[A-Za-z0-9@_.-]+(?:\/[A-Za-z0-9@_.-]+)*$/.test(rel)
     || rel.split('/').some(part => part === '.' || part === '..') || seen.has(rel)
     || !pin(value)) throw refused();
    seen.add(rel);
   }
  }
  if (!sameKeys(targetPolicy.previousProfiles, policy.previousProfiles)) throw refused();
  for (const [name, overrides] of Object.entries(targetPolicy.previousProfiles)) {
   if (!includesKeys(overrides, policy.previousProfiles[name]) || Object.entries(overrides).some(([rel, value]) =>
    !Object.hasOwn(targetPolicy.targets, rel) || !pin(value))) throw refused();
  }
  return validateRoot(sdkRoot(physical(entry), 'cli'), targetPolicy);
 } catch { throw refused(); }
}
// A finite synchronous multi-entry admission hashes each physical installation
// once. The local set ends with this call; it is never a freshness/time cache.
function validateInstallations(entries) {
 try {
  const roots = new Set();
  for (const { entry, kind = 'cli' } of entries) {
   const root = sdkRoot(physical(entry), kind);
   if (!roots.has(root)) { validateRoot(root); roots.add(root); }
  }
  return [...roots];
 } catch { throw refused(); }
}
function childBinding(cli, env = process.env) {
 const directory = selection(env);
 if (!directory) return undefined;
 validateInstallation(cli);
 return { ...env, PI_SHARED_LOGIN_DIR: directory };
}
module.exports = { validateInstallation, validateInstallations, validateFreshWindowTarget, childBinding };
