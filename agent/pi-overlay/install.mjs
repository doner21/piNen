import * as fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import {withTerminalRun, withTerminalHost, withRunnerSettle} from './terminal-outcome.mjs';
import { refreshTransforms } from './refresh.mjs';
import fence from '../window/refresh-fence.cjs';
const terminalTransforms = new Map([['dist/core/agent-session.js',withTerminalRun],['dist/core/host-work.js',withTerminalHost],['dist/core/extensions/runner.js',withRunnerSettle]]);
const pkg = '@earendil-works/pi-coding-agent', ver = '0.87.1';
const aiPrefix = 'node_modules/@earendil-works/pi-ai/';
const tuiPrefix = 'node_modules/@earendil-works/pi-tui/';
// Public 0.87.1 tarballs. The Pi pin is also in runtime-package/package-lock.json;
// pin the two shrinkwrapped dependencies independently of registry metadata.
const archives = [
  ['', 'pi-coding-agent', 7329151, 'm8ArJUtVcQMSe1lLE/Ei7vX/JV7O39sWmWBsXV2NOU70F0qCp8GubA24pT3LnwTmM6LL2xV80/h6sQg85n69ew=='],
  [aiPrefix, 'pi-ai', 838330, 'X/3PfQBnnoeVdO9Cv8zHghUMglzlgNZYGNzoPnbRoGnHl3Rw3TlA2UKSUB7BRHUOxMryHXYa8dnjWZlbRheDZA=='],
  [tuiPrefix, 'pi-tui', 593797, 'YEH2vRyOeiO7hhN6j6AE6YwKSq2Kz2f3XR8bj1TbR+aGE/JsnY1hLPMI2pvaZfRM1n9Y00tejxFQ4zbzvF7nkQ=='],
];
// Known extended overlay preimages; rebuild from the authenticated stock originals.
const priorTerminal = {
  'dist/core/agent-session.js': ['32ae1b90f72daae11ebcfd57320005702ada38f1c42ee4c1de5646ed556291e9', '3820629f29f99dd12ef0807b91e4f6a4ec57ad345e0ccc4f0e2ae2433c4e092f', 'c01eaf4e415411886ab58fb6235687f6e99eda53e4b04fa66e1fe6146ead3ac4'],
  'dist/core/extensions/runner.js': ['ded267e3ccc52044010d276895a8bbcd33a652344fc448a5dd560e8619c64cd3', '1e71e5feacb94ac0d4eab00e4e918bbe65bb820ca2b13879be5c6d96eb68444e'],
  'dist/core/host-work.js': ['4e2056e2e6a456557c2df6f0fb02579bb5642312cac9d04051fde3da86300716', '0c02b7551196e980977b3d5896079a356ee356c92ededaf3e9173978e2a940a2', '7c087311f511996a4ff1ae758234d679678b02c260ab81c9fcdfac80c2652ac6', '047c934b4c37f07377519ee5fd834359421bbe00ba67171ae02072eacffecba4'],
};
const priorRefresh = {
  'dist/core/agent-session.js': ['938cf43ae51951a8c295b048a5416e9f97e1a323cceb46b714a626835f1039e6', 'd941033b134e3978bdae7d092905d35edf0556553d5cae091c72f1f2041b3388', '18f116a28c770c31c13fb2065501dc31379511752d6f5bd9822b2aa66149f7c8'],
  'dist/core/agent-session-runtime.js': ['98615736fcfeb5c0779347af66ae85484fc3596417113305a1277c8a14a75403', 'ae89b3729f0911b3219ff4506397ee02553c9b7c8e83fc8f376cd2470d16cee5', '0fd9282463ebfcc09b5bdb964a9fbe8fc6b1b85010c8f73eaf17df249f494954'],
  'dist/core/extensions/runner.js': ['26fc9d021c7055188597e21d074cf292d38573d8e104fa59fd11bb91613c3319', '3ccd10bd238422e08fd5b7fc20d23fe6a02dea1a17a6411cc5e805d01c51f58e', 'e433512123724beaa7ce639ccc5d98bdfc9fc11a0d29097b2c5c900f3fa35caf', '980ebf8e65734874fe5aa4608aa237ec85c74b52ea046687c08d66bf13b53938'],
  'dist/core/extensions/types.d.ts': ['3dac26dc7644e4531f200a3fed3baf01d943ef16f4f8a0fbe870e8d56713cb24', '0b2abb200df3e36244bafcaa6b5c0cf8ccd92ce6d0ec661ac3a2c988d02f8753', '3dc41e6b9470b0c433649a05b3aad69c41c12f3a6ba9792ccddb0dea9f7885cf'],
  'dist/modes/interactive/host-controller.js': 'e3f44a9e24654a8b452c8ce79c58a480ac73ef0e5bd1a956050765c4bf50422c',
  'dist/modes/interactive/interactive-mode.js': '8f4faa57476536a1d4289832c5323e505b83b31347095642120a7d9c0c6f3fe4',
};
const storage = '.pinen-overlay-0.87.1';
// Follow-up to the PC2 inventory: the bundled editor has its own fd call,
// separate from the already-hidden modular TUI and the find tool.
const autocomplete = {
  file: 'dist/bundle/chunks/chunk-OJP47DM6.js',
  previous: '46ef6047529c07cd495b35505d075e4338b592d3da7e75df215405ff74bcb39f',
  after: 'c2760700994ad3c3f1727c90e6dbfb8856b6a423e833faa480a27a86edbc41e1',
  from: 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"]})',
  to: 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"],windowsHide:true})',
};
const sha = value => createHash('sha256').update(value).digest('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const fail = message => { throw new Error(message); };
const read = flat => { try { return fs.lstatSync(flat); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
export const isTarget = file => typeof file === 'string' && /^(?:node_modules\/@earendil-works\/pi-(?:ai|tui)\/)?dist\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:js|mjs|cjs|ts)$/.test(file) && !file.split('/').some(x => x === '.' || x === '..');

// Reparse points and hard links are not valid install inputs. Resolve each
// subpath before use instead of allowing an arbitrary manifest destination.
function locate(root, rel, kind = 'file') {
  const parts = rel.split('/');
  let target = root;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || part === '.' || part === '..' || /[\\:]/.test(part)) fail('Unsafe relative path');
    target = path.join(target, part);
    const st = read(target);
    if (!st) continue;
    const directory = i < parts.length - 1 || kind === 'directory';
    if (st.isSymbolicLink() || !samePath(fs.realpathSync.native(target), target) || (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1)) fail(`Unexpected file or directory: ${rel}`);
  }
  return target;
}
function bytes(root, rel) {
  const filename = locate(root, rel);
  return read(filename) ? fs.readFileSync(filename) : null;
}
function physicalPackageRoot(packageRoot) {
  const supplied = path.resolve(packageRoot);
  const st = fs.lstatSync(supplied);
  if (!st.isDirectory() || st.isSymbolicLink()) fail('Use a physical package directory');
  const root = fs.realpathSync.native(supplied);
  if (samePath(root, supplied)) return root;
  if (process.platform !== 'win32') fail('Use a physical package directory');

  // Accept Windows short names, but not a path redirected by a junction or
  // symlink. Compare spelling component by component before using the native
  // long path for all manifest reads and writes.
  const drive = path.parse(supplied).root;
  const physicalDrive = path.parse(root).root;
  const shortParts = supplied.slice(drive.length).split(path.sep);
  const longParts = root.slice(physicalDrive.length).split(path.sep);
  if (!samePath(drive, physicalDrive) || shortParts.length !== longParts.length) fail('Use a physical package directory');
  let prefix = drive;
  for (const [i, part] of shortParts.entries()) {
    if (!samePath(part, longParts[i]) && !/^[^ .\\/]{1,6}~[0-9]+(?:\.[^ .\\/]{1,3})?$/.test(part)) fail('Use a physical package directory');
    prefix = path.join(prefix, part);
    const entry = fs.lstatSync(prefix);
    if (!entry.isDirectory() || entry.isSymbolicLink()) fail('Use a physical package directory');
  }
  return root;
}
export function assertStockVersion(packageRoot) {
  const root = physicalPackageRoot(packageRoot);
  for (const [rel, name] of [['package.json', pkg], [`${aiPrefix}package.json`, '@earendil-works/pi-ai'], [`${tuiPrefix}package.json`, '@earendil-works/pi-tui']]) {
    const meta = JSON.parse(bytes(root, rel) ?? 'null');
    if (meta?.name !== name || meta?.version !== ver) fail(`Expected ${name}@${ver}`);
  }
  return root;
}

function loadManifest(refresh = true) {
  const raw = fs.readFileSync(new URL('./manifest.json', import.meta.url));
  const data = JSON.parse(raw);
  const tuiRaw = fs.readFileSync(new URL('./manifest-tui.json', import.meta.url));
  const tui = JSON.parse(tuiRaw);
  const valid = (manifest, count) => manifest.schema === 1 && manifest.package === pkg && manifest.version === ver && Array.isArray(manifest.files) && manifest.files.length === count;
  if (!valid(data, 73) || !valid(tui, 16) || tui.files.some(x => !x.file.startsWith(tuiPrefix)) || data.files.some(x => x.file.startsWith(tuiPrefix))) fail('Invalid overlay manifest');
  const seen = new Set();
  for (const entry of [...data.files, ...tui.files]) {
    const { file, before, after, spans, added } = entry;
    if (!isTarget(file) || seen.has(file.toLowerCase()) || !hex(after) || !(before === null ? typeof added === 'string' && spans === undefined : hex(before) && before !== after && added === undefined && Array.isArray(spans) && spans.length > 0)) fail('Invalid overlay entry');
    if (before === null && sha(added) !== after) fail(`Added source does not match manifest: ${file}`);
    seen.add(file.toLowerCase());
  }
  if (data.files.filter(x => x.before === null).length !== 19 || data.files.filter(x => x.file.startsWith(aiPrefix)).length !== 5 || tui.files.filter(x => x.before === null).length !== 4) fail('Unexpected manifest inventory');
  // The PC2 inventory omitted a second import location of these helpers.
  // Derive the byte-identical pi-ai copies from the reviewed source.
  const mirrors = ['client.mjs', 'presentation.cjs', 'private-state.mjs', 'protocol.mjs', 'selector.cjs'].map(name => {
    const source = data.files.find(entry => entry.file === `dist/shared-login/${name}`);
    if (source?.before !== null) fail('Missing shared-login mirror source');
    return { ...source, file: aiPrefix + source.file };
  });
  const entry = data.files.find(row => row.file === autocomplete.file);
  if (entry?.after !== autocomplete.previous) fail('Unexpected bundled autocomplete base');
  entry.previous = entry.after;
  entry.after = autocomplete.after;
  const pins = JSON.parse(fs.readFileSync(new URL('./manifest-terminal.json',import.meta.url)));
  if (Object.keys(pins).length !== terminalTransforms.size) fail('Unexpected terminal inventory');
  for (const file of terminalTransforms.keys()) {
    const row = data.files.find(x=>x.file===file);
    if (!row || !hex(pins[file]) || row.after===pins[file]) fail(`Invalid terminal postimage: ${file}`);
    row.previous=row.after; row.after=pins[file];
    row.refreshPrevious = [priorTerminal[file]].flat();
  }
  if (refresh) {
    const pins = JSON.parse(fs.readFileSync(new URL('./manifest-refresh.json', import.meta.url)));
    if (Object.keys(pins).length !== refreshTransforms.size) fail('Unexpected refresh inventory');
    for (const file of refreshTransforms.keys()) {
      const row = [...data.files, ...tui.files].find(x => x.file === file);
      if (!row || !hex(pins[file]) || row.after === pins[file]) fail(`Invalid refresh postimage: ${file}`);
      row.refreshBase = row.after;
      row.refreshPrevious = [...(row.refreshPrevious ?? []), priorRefresh[file] ?? []].flat();
      row.after = pins[file];
    }
  }
  // This receipt authenticates the original stock backups; neither their
  // hashes nor their order changed in the follow-up.
  return { digest: sha(Buffer.concat([raw, Buffer.from('\0'), tuiRaw, Buffer.from('\0' + mirrors.map(x => x.file).join('\0'))])), files: [...data.files, ...tui.files, ...mirrors] };
}
function hideAutocomplete(entry, previous) {
  const text = previous.toString('utf8');
  if (sha(previous) !== entry.previous || text.split(autocomplete.from).length !== 2) fail(`Autocomplete source mismatch: ${entry.file}`);
  const result = Buffer.from(text.replace(autocomplete.from, autocomplete.to));
  if (sha(result) !== entry.after) fail(`Autocomplete patch hash mismatch: ${entry.file}`);
  return result;
}
function upgradeImage(entry, previous) {
  if(entry.file===autocomplete.file) return hideAutocomplete(entry,previous);
  let result = previous;
  if (entry.previous === sha(result)) {
    const transform = terminalTransforms.get(entry.file);
    if (!transform) fail(`Unexpected previous bytes: ${entry.file}`);
    result = Buffer.from(transform(result.toString('utf8')));
    if (sha(result) !== (entry.refreshBase ?? entry.after)) fail(`Terminal patch hash mismatch: ${entry.file}`);
  }
  if (entry.refreshBase) {
    if (sha(result) !== entry.refreshBase) fail(`Refresh base mismatch: ${entry.file}`);
    result = Buffer.from(refreshTransforms.get(entry.file)(result.toString('utf8')));
  }
  if (sha(result) !== entry.after) fail(`Overlay patch hash mismatch: ${entry.file}`);
  return result;
}
export function buildRefreshPins(packageRoot) {
  const root = assertStockVersion(packageRoot);
  const { files } = loadManifest(false);
  return Object.fromEntries([...refreshTransforms].map(([file, transform]) => {
    const entry = files.find(e => e.file === file);
    return [file, sha(transform(postimage(entry, bytes(root, file)).toString('utf8')))];
  }));
}
function previousDigest(entry) { return entry.previous ?? entry.refreshBase ?? entry.after; }
function postimage(entry, base) {
  const { file, before, spans, added } = entry;
  if ((base === null ? null : sha(base)) !== before) fail(`Stock hash mismatch: ${file}`);
  const transform = entry.previous || entry.refreshBase;
  if (before === null) return transform ? upgradeImage(entry,Buffer.from(added)) : Buffer.from(added);
  const lines = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(base).match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let cursor = 0, out = '';
  for (const { at, remove, lines: replacement } of spans) {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(remove) || at < cursor || remove < 0 || at + remove > lines.length || typeof replacement !== 'string') fail(`Bad source span: ${file}`);
    out += lines.slice(cursor, at).join('') + replacement;
    cursor = at + remove;
  }
  const result = Buffer.from(out + lines.slice(cursor).join(''));
  if (sha(result) !== previousDigest(entry)) fail(`Patched hash mismatch: ${file}`);
  return transform ? upgradeImage(entry, result) : result;
}
async function fetchArchive(name, size, integrity) {
  const archive = Buffer.alloc(size);
  let used = 0;
  try {
    const response = await fetch(`https://registry.npmjs.org/@earendil-works/${name}/-/${name}-${ver}.tgz`, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      fail('Download unavailable');
    }
    for await (const chunk of response.body) {
      if (used + chunk.length > size) fail('Archive exceeded pinned size');
      archive.set(chunk, used);
      used += chunk.length;
    }
  } catch {
    fail(`Could not download pinned npm archive: ${name}@${ver}`);
  }
  if (used !== size || createHash('sha512').update(archive).digest('base64') !== integrity) fail(`Pinned npm archive integrity mismatch: ${name}@${ver}`);
  return archive;
}

// Read only literal regular members of the authenticated npm ustar archive.
// Never extract archive paths, follow links, invoke npm, or use its cache.
function recoverMembers(archive, wanted) {
  const tar = gunzipSync(archive, { maxOutputLength: 32 * 1024 * 1024 });
  const found = new Map();
  const field = (start, end) => tar.toString('utf8', start, end).split('\0', 1)[0];
  for (let i = 0; i + 512 <= tar.length && tar[i] !== 0;) {
    const size = field(i + 124, i + 136).trim();
    if (field(i + 257, i + 263) !== 'ustar' || tar[i + 156] !== 48 || !/^[0-7]+$/.test(size)) fail('Unexpected pinned npm archive member');
    const length = Number.parseInt(size, 8);
    const start = i + 512;
    const next = start + Math.ceil(length / 512) * 512;
    if (next > tar.length) fail('Truncated pinned npm archive');
    const prefix = field(i + 345, i + 500);
    const name = (prefix ? `${prefix}/` : '') + field(i, i + 100);
    if (wanted.has(name)) {
      if (found.has(name)) fail(`Duplicate pinned npm archive member: ${name}`);
      found.set(name, Buffer.from(tar.subarray(start, start + length)));
    }
    i = next;
  }
  return found;
}
async function recoverOriginals(files) {
  const stock = new Map();
  for (const [prefix, name, size, integrity] of archives) {
    const wanted = new Map(files.filter(({ file }) => prefix ? file.startsWith(prefix) : file.startsWith('dist/'))
      .map(({ file, before }) => [`package/${file.slice(prefix.length)}`, { file, before }]));
    const members = recoverMembers(await fetchArchive(name, size, integrity), wanted);
    for (const [member, { file, before }] of wanted) {
      const value = members.get(member) ?? null;
      if ((value === null ? null : sha(value)) !== before) fail(`Stock archive hash mismatch: ${file}`);
      stock.set(file, value);
    }
  }
  return files.map(({ file }) => stock.get(file));
}
function snapshot(root, files) {
  return files.map(entry => {
    const value = bytes(root, entry.file);
    const digest = value === null ? null : sha(value);
    const state = digest === entry.before ? 'stock' : digest === entry.after ? 'patched' : (digest === entry.previous || digest === entry.refreshBase || entry.refreshPrevious?.includes(digest)) ? 'previous' : fail(`Refusing unknown bytes: ${entry.file}`);
    return { entry, value, state, digest };
  });
}
function saveNew(filename, value) {
  const fd = fs.openSync(filename, 'wx');
  try { fs.writeFileSync(fd, value); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function change(root, rel, value, expected) {
  const file = locate(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  function verifyExpected() {
    const observed = bytes(root, rel);
    if ((observed === null ? null : sha(observed)) !== expected) fail(`Target changed during transaction: ${rel}`);
  }
  verifyExpected();
  if (value === null) { fs.unlinkSync(file); return; }
  const temp = `${file}.pinen-${randomUUID()}.tmp`;
  try { saveNew(temp, value); verifyExpected(); fs.renameSync(temp, file); }
  finally { try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}
function backupPrefix(n) { return `${storage}/backup/${n}.original`; }
function restoreRows(root, plan, digest) {
  if (bytes(root, `${storage}/backup/manifest.sha256`)?.toString() !== digest) fail('Missing or mismatched original-code receipt');
  return plan.map(({ entry }, n) => {
    if (entry.before === null) return null;
    const pre = bytes(root, backupPrefix(n));
    if (!pre || sha(pre) !== entry.before) fail(`Original backup hash mismatch: ${entry.file}`);
    return pre;
  });
}
const backupDirectory = `${storage}/backup`;
function publishBackup(root, keep, originals, digest) {
  const temp = locate(root, `${storage}/staging-${randomUUID()}`, 'directory');
  fs.mkdirSync(temp);
  try {
    for (const [n, value] of originals.entries()) if (value !== null) saveNew(path.join(temp, `${n}.original`), value);
    saveNew(path.join(temp, 'manifest.sha256'), digest);
    if (read(keep)) fail('Original-code backup appeared before publication');
    fs.renameSync(temp, keep);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
export async function run(action, packageRoot) {
  const root = assertStockVersion(packageRoot);
  const { files, digest } = loadManifest();
  const plan = snapshot(root, files);
  const have = state => plan.every(row => row.state === state);
  const original = have('stock'), applied = have('patched');
  const upgrade = !applied && plan.every(row => row.state === 'previous' || row.state === 'patched');
  if (action === 'verify') { if (!applied) fail('Overlay is not fully applied'); return 'Verified 94 overlay files (including pi-ai mirrors and pi-tui)'; }
  if (!['check', 'apply', 'undo'].includes(action)) fail('Expected check, apply, verify or undo');
  if (applied && action !== 'undo') return 'All 94 overlay files already applied';
  if (original && action === 'undo') return 'All 94 targets are stock';
  if (action !== 'undo' && !original && !upgrade) fail('Mixed state: inspect or undo before applying');

  const keep = locate(root, backupDirectory, 'directory');
  const hasBackup = Boolean(read(keep));
  // The only receiptless upgrade sources are the original 94 postimages,
  // with or without the separately shipped bundled autocomplete fix.
  const recover = upgrade && !hasBackup && action !== 'undo' && plan.every(({ entry, digest }) =>
    digest === previousDigest(entry) || (entry.file === autocomplete.file && digest === autocomplete.after));
  if (action === 'check' && recover) return 'Previous overlay verified; pinned overlay update available (originals recovery needed on apply)';
  const needsReceipt = action === 'undo' || (upgrade && !recover) || (action === 'apply' && hasBackup);
  const rebuild = needsReceipt ? restoreRows(root, plan, digest) : undefined;
  const newBackup = recover ? await recoverOriginals(files) : action === 'apply' && original && !hasBackup ? plan.map(row => row.value) : undefined;
  const to = action === 'undo' ? undefined : plan.map(({ entry, state, value, digest }, n) => {
    if (recover || state === 'stock') return postimage(entry, recover ? newBackup[n] : value);
    if (state === 'patched') return value;
    return entry.refreshPrevious?.includes(digest) ? postimage(entry, rebuild[n]) : upgradeImage(entry, value);
  });
  if (action === 'check') return original ? 'Stock Pi 0.87.1 verified; all 94 postimages build' : 'Previous overlay verified; pinned overlay update available';
  const stateDir = locate(root, storage, 'directory');
  fs.mkdirSync(stateDir, { recursive: true });
  const release = await fence.tryInstallationFence(root);
  if (!release) fail('Pi installation fence busy (legacy orphan requires offline verification)');
  try {
    // Package manifests are not overlay targets and may have changed during recovery.
    if (!samePath(assertStockVersion(root), root)) fail('Pi package root changed before writing');
    if (snapshot(root, files).some((row, n) => row.digest !== plan[n].digest)) fail('Target changed before writing');
    if (newBackup && read(locate(root, backupDirectory, 'directory'))) fail('Original-code backup appeared before publication');
    // The older overlay installer uses a mkdir lock. Leave a permanent marker
    // directory so it cannot publish concurrently with the new installer.
    const legacyOverlay = locate(root, `${storage}/lock`, 'directory');
    const blocker = locate(root, `${storage}/lock/os-fence`, 'file');
    if (!read(legacyOverlay)) { fs.mkdirSync(legacyOverlay); saveNew(blocker, Buffer.from('piNen OS fence v1\n')); }
    else if (bytes(root, `${storage}/lock/os-fence`)?.toString() !== 'piNen OS fence v1\n') fail('Previous overlay writer lock requires offline inspection');
    if (newBackup) publishBackup(root, keep, newBackup, digest);
    const originals = restoreRows(root, plan, digest);
    for (let n = 0; n < plan.length; n++) {
      const { entry, state, digest: expected } = plan[n];
      if (state === (action === 'apply' ? 'patched' : 'stock')) continue;
      change(root, entry.file, action === 'undo' ? originals[n] : to[n], expected);
    }
    if (!snapshot(root, files).every(row => row.state === (action === 'apply' ? 'patched' : 'stock'))) fail('Readback mismatch');
    return action === 'apply' ? 'Applied and verified 94 overlay files; originals retained' : 'Restored and verified all stock hashes; originals retained';
  } finally { await release(); }
}
if (process.argv[1] && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  try {
    const [, , action, root, ...extra] = process.argv;
    if (!action || !root) fail('Usage: node install.mjs check|apply|verify|undo <Pi package root>');
    if (action === 'legacy-lock-identity' && extra.length === 0) console.log(fence.getLegacyIdentity(assertStockVersion(root)) ?? 'absent');
    else if (action === 'quarantine-offline-legacy-lock' && extra.length === 1) {
      const release = await fence.tryInstallationFence(assertStockVersion(root), { offlineLegacyIdentity: extra[0] });
      if (!release) fail('Legacy lock could not be verified');
      await release(); console.log('Offline legacy fence quarantined');
    } else if (extra.length === 0) console.log(await run(action, root));
    else fail('Unexpected installer arguments');
  } catch (error) { console.error(`Pi overlay: ${error.message}`); process.exitCode = 1; }
}
