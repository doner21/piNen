import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { targets, diagnosticTargets, unchangedTargets, hash, transform } from './transform.mjs';
import { physical } from '../private-state.mjs';

// This finite upgrade changes only the two summarization implementations.
// Existing reviewed shared-login bridges are retained byte-for-byte.
const bridgeNames = [];
const bridgeDirs = ['dist/shared-login', 'node_modules/@earendil-works/pi-ai/dist/shared-login'];
function check(sdkRoot) {
  sdkRoot = physical(sdkRoot);
  for (const rel of ['package.json', 'node_modules/@earendil-works/pi-ai/package.json'])
    if (JSON.parse(fs.readFileSync(physical(path.join(sdkRoot, rel)), 'utf8')).version !== '0.87.1') throw Error('UNSUPPORTED_VERSION');
  for (const [rel, digest] of Object.entries({ ...diagnosticTargets, ...unchangedTargets }))
    if (hash(fs.readFileSync(physical(path.join(sdkRoot, rel)))) !== digest) throw Error('PROVIDER_DIAGNOSTIC_BYTES_CHANGED');
  return sdkRoot;
}
function ordinary(file) {
  physical(file); const s = fs.lstatSync(file);
  if (!s.isFile() || s.nlink !== 1) throw Error('PHYSICAL_SINGLE_FILE_REQUIRED');
}
/** Prepare finite code-only before/after bytes. No configuration/auth files. */
export function prepareInstallation(sdkRoot, stage) {
  sdkRoot = check(sdkRoot);
  if (!path.isAbsolute(stage) || fs.existsSync(stage)) throw Error('NEW_EXPLICIT_STAGE_REQUIRED');
  physical(path.dirname(stage)); fs.mkdirSync(stage); physical(stage);
  const entries = [];
  for (const [rel, expected] of Object.entries(targets)) {
    const file = path.join(sdkRoot, rel); ordinary(file);
    const before = fs.readFileSync(file);
    if (hash(before) !== expected) throw Error('UNSUPPORTED_TARGET_BYTES: ' + rel);
    const after = transform(rel, before);
    const id = String(entries.length);
    fs.writeFileSync(path.join(stage, id + '.before'), before, { flag: 'wx' });
    fs.writeFileSync(path.join(stage, id + '.after'), after, { flag: 'wx' });
    entries.push({ rel, id, before: hash(before), after: hash(after) });
  }
  for (const dir of bridgeDirs) for (const name of bridgeNames) {
    const rel = dir + '/' + name;
    if (fs.existsSync(path.join(sdkRoot, rel))) throw Error('EXISTING_BRIDGE_REFUSED');
    const bytes = fs.readFileSync(fileURLToPath(new URL('../' + name, import.meta.url))), id = String(entries.length);
    fs.writeFileSync(path.join(stage, id + '.after'), bytes, { flag: 'wx' });
    entries.push({ rel, id, before: null, after: hash(bytes) });
  }
  const manifest = { version: 1, sdkRoot, entries };
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return manifest;
}
/** Coordinator only after independent PASS. Full finite-byte preflight before
 * any write. Undo restores CODE, never credentials or previous auth routing. */
export function applyInstallation(sdkRoot, stage, { undo = false } = {}) {
  sdkRoot = check(sdkRoot); stage = physical(stage);
  ordinary(path.join(stage, 'manifest.json'));
  const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'manifest.json'), 'utf8'));
  if (manifest.version !== 1 || manifest.sdkRoot !== sdkRoot || !Array.isArray(manifest.entries)) throw Error('STAGE_BINDING_REQUIRED');
  const allowed = [...Object.keys(targets), ...bridgeDirs.flatMap(d => bridgeNames.map(n => d + '/' + n))];
  if (manifest.entries.map(e => e.rel).sort().join() !== allowed.sort().join()) throw Error('FINITE_MANIFEST_REQUIRED');
  const changes = manifest.entries.map((e, i) => {
    if (e.id !== String(i)) throw Error('BAD_STAGE_ENTRY');
    // Manifest digests are untrusted data, not authority to overwrite an
    // arbitrary current target or to restore arbitrary bytes during undo.
    if (Object.hasOwn(targets, e.rel) && e.before !== targets[e.rel]) throw Error('UNSUPPORTED_STAGE_BEFORE');
    const file = path.join(sdkRoot, e.rel), expected = undo ? e.after : e.before;
    let alreadyUndone = false;
    if (undo && !fs.existsSync(file) && e.before === null) alreadyUndone = true;
    else if (expected === null) { if (fs.existsSync(file)) throw Error('TARGET_ALREADY_EXISTS'); }
    else {
      ordinary(file); const current = hash(fs.readFileSync(file));
      if (undo && e.before !== null && current === e.before) alreadyUndone = true;
      else if (current !== expected) throw Error('TARGET_CHANGED');
    }
    const staged = path.join(stage, e.id + (undo ? '.before' : '.after'));
    if (!(undo && e.before === null)) ordinary(staged);
    const bytes = undo && e.before === null ? null : fs.readFileSync(staged);
    if (bytes && hash(bytes) !== (undo ? e.before : e.after)) throw Error('STAGE_BYTES_CHANGED');
    if (Object.hasOwn(targets, e.rel)) {
      ordinary(path.join(stage, e.id + '.before'));
      const original = fs.readFileSync(path.join(stage, e.id + '.before'));
      if (hash(original) !== targets[e.rel] || hash(transform(e.rel, original)) !== e.after) throw Error('UNSUPPORTED_STAGE_TRANSFORM');
    } else if (hash(fs.readFileSync(fileURLToPath(new URL('../' + path.basename(e.rel), import.meta.url)))) !== e.after) throw Error('BRIDGE_STAGE_CHANGED');
    return { file, bytes, alreadyUndone, expected };
  });
  // Lock is never stolen on age. A failed transaction requires inspection.
  const lock = path.join(sdkRoot, '.shared-login-code.lock');
  const fd = fs.openSync(lock, 'wx');
  try {
    // Recheck after taking the exclusive honest-installer lock.
    for (const c of changes) {
      if (c.alreadyUndone) continue;
      if (c.expected === null) { if (fs.existsSync(c.file)) throw Error('TARGET_CHANGED'); }
      else if (hash(fs.readFileSync(c.file)) !== c.expected) throw Error('TARGET_CHANGED');
    }
    for (const c of changes) {
      if (c.alreadyUndone) continue;
      if (c.bytes === null) fs.unlinkSync(c.file);
      else {
        fs.mkdirSync(path.dirname(c.file), { recursive: true }); physical(path.dirname(c.file));
        fs.writeFileSync(c.file, c.bytes);
      }
    }
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
  check(sdkRoot);
  return { codeOnly: true, undo, changedFiles: changes.length, credentialBackups: 0 };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, sdk, stage] = process.argv.slice(2);
  if (mode === 'prepare') console.log(JSON.stringify(prepareInstallation(sdk, stage)));
  else if (mode === 'apply' || mode === 'undo') console.log(JSON.stringify(applyInstallation(sdk, stage, { undo: mode === 'undo' })));
  else throw Error('EXPLICIT_MODE_SDK_STAGE_REQUIRED');
}
