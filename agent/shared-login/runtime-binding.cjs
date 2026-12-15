'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { physical, selection } = require('./selector.cjs');
const policy = require('./patches/runtime-policy.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const groups = ['targets', 'diagnosticTargets', 'unchangedTargets'];
// The JSON stays a single profile for launchers already running the old
// validator. New launchers derive the two other profiles from the exact
// reviewed hand-patch pin set, never from a later publication's pins.
const handPatchFingerprint = '00711b2ed5f4f3c311bee9988eba63b64bc1f409d9b7e6b950a8c24c04264007';
const autocompletePins = {
 'dist/bundle/chunks/chunk-OJP47DM6.js': 'c2760700994ad3c3f1727c90e6dbfb8856b6a423e833faa480a27a86edbc41e1',
};
const upgradedPins = {
 ...autocompletePins,
 'dist/core/agent-session-runtime.js': '85024f0906fe6eb13aa78946be7bc604f2a3b788611fb51f70dfba75a59f93a2',
 'dist/core/agent-session.js': '2a167b47f0c1356538a5cee4f7129ede9e7072a7570b28b137205a39ee017a53',
 'dist/core/cooperative-participation.js': '24d356133d05fbc7a861c3dc528d1da3912577ad66bedc5b4677ceb7719b6939',
 'dist/core/extensions/host-binding.js': '875b936e1b4038b743bd7f6720f102d0cc25241ec37470e5d5d2f55b7b7ae6b4',
 'dist/core/extensions/runner.js': 'bd638f6b562e350e26a68cbb351c332ec54f64f8d14b8d78e0ca49022586a82f',
 'dist/core/extensions/types.d.ts': 'd59a0be47fabddc58ff5406b9bef7804587f6b5d998879b3262ebb757e7a1de8',
 'dist/core/host-work.js': '9790d75b2fe1189eb38ee23baa01c7b08ba6eea55c3c37c396b51623af41cdba',
 'dist/modes/interactive/host-controller.js': '6a7ad2f2f8bce074357c5225adddeed0e536dd8c9381e4412356d48605322823',
 'dist/modes/interactive/host-operations.js': '52e633015830f7cbcc37f6a19effdbf40116e9004b4e7cb3f3a3570d7f53b6c6',
 'dist/modes/interactive/interactive-mode.js': '9b42c4a2777d0dd19f3f528bdff30a199724df057e5a5aa849acd9f19033291e',
 'node_modules/@earendil-works/pi-tui/dist/stdin-buffer.js': '0617ff051b393d9a9ae82f6b990f0c32b6e0532b2dd7fb8b28d758f1a769e6fe',
};
function profilesFor({ targets, diagnosticTargets, unchangedTargets }) {
 const pins = { ...targets, ...diagnosticTargets, ...unchangedTargets };
 const ordered = Object.keys(pins).sort().map(rel => [rel, pins[rel]]);
 if (hash(JSON.stringify(ordered)) !== handPatchFingerprint) return [pins];
 return [pins, { ...pins, ...autocompletePins }, { ...pins, ...upgradedPins }];
}
const capturedProfiles = profilesFor(policy);
function refused() { return Error('SHARED_LOGIN_RUNTIME_UNSUPPORTED: selected shared login requires the reviewed patched Pi installation.'); }
function sdkRoot(entry, kind) {
 const dist = kind === 'sdk' ? path.dirname(entry) : path.basename(path.dirname(entry)) === 'bundle' ? path.dirname(path.dirname(entry)) : path.dirname(entry);
 if (path.basename(dist) !== 'dist' || (kind === 'sdk' ? path.basename(entry) !== 'index.js' : path.basename(entry) !== 'cli.js')) throw refused();
 return path.dirname(dist);
}
function validateRoot(root, profiles = capturedProfiles) {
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
  // Carry candidates across all paths so a mixture of reviewed hashes is
  // refused unless one whole profile matches.
  for (const rel of Object.keys(profiles[0])) {
   const file = physical(path.join(root,rel)), st = fs.lstatSync(file);
   if (!st.isFile() || st.nlink !== 1) throw refused();
   const actual = hash(fs.readFileSync(file));
   profiles = profiles.filter(profile => actual === profile[rel]);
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
  for (const group of groups) {
   const pins = targetPolicy[group];
   if (!includesKeys(pins, policy[group])) throw refused();
   for (const [rel, value] of Object.entries(pins)) {
    if (!/^[A-Za-z0-9@_.-]+(?:\/[A-Za-z0-9@_.-]+)*$/.test(rel)
     || rel.split('/').some(part => part === '.' || part === '..') || seen.has(rel)
     || !pin(value)) throw refused();
    seen.add(rel);
   }
  }
  return validateRoot(sdkRoot(physical(entry), 'cli'), profilesFor(targetPolicy));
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
