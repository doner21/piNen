import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PATCHES } from './reapply-pi-core-patch.mjs';
import { activeGraph, activeToolPatches, activeAutocompletePatch } from './active-tool-patches.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseline = path.resolve(process.argv[2]);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'urgent-rgfd-maintenance-'));
const target = path.join(scratch, 'package'), scriptDir = path.join(scratch, 'patcher');
fs.mkdirSync(scriptDir, { recursive: true });
for (const name of ['reapply-pi-core-patch.mjs', 'active-tool-patches.mjs']) fs.copyFileSync(path.join(here, name), path.join(scriptDir, name));
const copy = rel => { const out = path.join(target, rel); fs.mkdirSync(path.dirname(out), {recursive:true}); fs.copyFileSync(path.join(baseline, rel), out); };
copy('package.json');
for (const p of PATCHES) copy(p.file);
for (const file of activeGraph(baseline).keys()) copy(path.relative(baseline, file));
const patches = [...PATCHES, ...activeToolPatches(target)];
const autocompletePatch = activeAutocompletePatch(target);
const originals = new Map(patches.map(p => [p.file, fs.readFileSync(path.join(target, p.file))]));
originals.set(autocompletePatch.file, fs.readFileSync(path.join(target, autocompletePatch.file)));
function same(saved) { for (const [file, bytes] of saved) assert.deepEqual(fs.readFileSync(path.join(target, file)), bytes, file); }
const env = {...process.env, PI_CORE_ROOT:target};
for (const key of Object.keys(env)) if (key.toUpperCase()==='PI_SHARED_LOGIN_DIR') delete env[key];
function run(action, expected, ...args) {
  const r = spawnSync(process.execPath, [path.join(scriptDir, 'reapply-pi-core-patch.mjs'), action, ...args], { env, windowsHide:true, encoding:'utf8' });
  assert.equal(r.error, undefined); assert.equal(r.signal, null); assert.equal(r.status, expected, r.stdout+r.stderr);
  return r.stdout;
}
const before = run('check', 1); assert.match(before, /13 needed/);
// The old modular-only green is explicitly NOT a fully-applied result.
for (const p of PATCHES) {
 let source=originals.get(p.file).toString();
 for (const edit of p.edits) if(!source.includes(edit.sentinel)) source=source.replace(edit.find,edit.replace);
 fs.writeFileSync(path.join(target,p.file),source);
}
assert.match(run('check',1),/11\/13 applied, 2 needed/);
for (const [file,bytes] of originals) fs.writeFileSync(path.join(target,file),bytes);
console.log('PASS modular 11/11 cannot mask missing active bundled spawns');
// Every unmatched or ambiguous shape is rejected BEFORE ANY target mutation.
for (const [label, mutate] of [
  ['wrong bundle anchor', s => s.replace('spawn6(rgPath,args,{stdio:', 'spawn6(rgPath,changedArgs,{stdio:')],
  ['duplicate bundle call', s => s + '\n' + activeToolPatches(target)[0].edits[0].find],
]) {
  const file = patches.at(-1).file;
  fs.writeFileSync(path.join(target,file), mutate(originals.get(file).toString()));
  const saved = new Map(patches.map(p => [p.file,fs.readFileSync(path.join(target,p.file))]));
  run('apply',2); same(saved); assert(!fs.existsSync(path.join(scriptDir,'backups'))); console.log('PASS refusal no bytes changed: '+label);
  fs.writeFileSync(path.join(target,file), originals.get(file));
}
const modular = PATCHES.find(p => p.file.endsWith('/grep.js'));
fs.appendFileSync(path.join(target,modular.file), '\n'+modular.edits[0].find);
const duplicated = new Map(patches.map(p => [p.file,fs.readFileSync(path.join(target,p.file))]));
run('apply',2); same(duplicated); fs.writeFileSync(path.join(target,modular.file),originals.get(modular.file));
console.log('PASS ambiguous modular preflight no bytes changed');
run('apply',0); run('verify',0); assert.match(run('check',0), /13\/13 applied/);
const applied = new Map(patches.map(p => [p.file,fs.readFileSync(path.join(target,p.file))]));
run('apply',0); same(applied); assert.equal(fs.readdirSync(path.join(scriptDir,'backups')).length,1);
fs.appendFileSync(path.join(target,modular.file),'\n'+modular.edits[0].find);
const mixed=new Map(patches.map(p=>[p.file,fs.readFileSync(path.join(target,p.file))]));
run('apply',2);same(mixed);fs.writeFileSync(path.join(target,modular.file),applied.get(modular.file));
console.log('PASS mixed hidden/raw duplicate cannot pass a sentinel-only check');
console.log('PASS private current bundle + modular apply/verify/13-of-13/idempotence');
run('rollback',0); same(originals); console.log('PASS rollback exact original (including active bundle)');
// A rollback snapshot must itself restore every saved target, not just modular files.
const backups = path.join(scriptDir, 'backups');
const snapshot = fs.readdirSync(backups).find(name => name.startsWith('prerollback-'));
assert(snapshot, 'rollback must snapshot the applied state');
// Keep the source snapshot distinct from a second same-second rollback output.
const captured = path.join(backups, 'captured');
fs.cpSync(path.join(backups, snapshot), captured, {recursive:true});
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(captured, 'targets.json'), 'utf8')), [...applied.keys()]);
for (const [file, bytes] of applied) {
  assert.deepEqual(fs.readFileSync(path.join(captured, file.split(path.sep).join('__').split('/').join('__'))), bytes, file);
}
run('rollback',0,'captured'); same(applied);
assert(run('check',0).includes('13/13 applied')); run('verify',0);
console.log('PASS pre-rollback snapshot exact targets + applied bytes + 13-of-13 restore');
// The Windows setup action changes just the bundled autocomplete call.
for (const [file,bytes] of originals) fs.writeFileSync(path.join(target,file),bytes);
const autoFile = path.join(target, autocompletePatch.file);
const autoOriginal = originals.get(autocompletePatch.file).toString();
for (const mutate of [
  source => source.replace('async function walkDirectoryWithFd(', 'async function renamedAutocomplete('),
  source => source.replace(autocompletePatch.edits[0].find, 'spawn(fdPath,args,{stdio: ["ignore", "pipe", "pipe"], windowsHide:true})'),
  source => source + '\nasync function walkDirectoryWithFd() {}',
]) {
  const variant = mutate(autoOriginal);
  assert.notEqual(variant, autoOriginal);
  fs.writeFileSync(autoFile, variant);
  const old = fs.readdirSync(backups);
  run('apply-autocomplete',2);
  assert.equal(fs.readFileSync(autoFile, 'utf8'), variant);
  assert.deepEqual(fs.readdirSync(backups), old);
  run('check',1); run('apply',0); run('check',0); run('verify',0);
  const legacyEdits = patches.filter(p => p.file === autocompletePatch.file).flatMap(p => p.edits);
  assert.equal(fs.readFileSync(autoFile, 'utf8'), legacyEdits.reduce((text, edit) => text.replace(edit.find, edit.replace), variant));
  for (const [file,bytes] of originals) fs.writeFileSync(path.join(target,file),bytes);
}
console.log('PASS legacy full maintenance ignores missing, already-hidden alternate and ambiguous autocomplete shapes; scoped apply refuses them');
const oldBackups = new Set(fs.readdirSync(backups));
assert.match(run('apply-autocomplete',0), /Post-apply verify: 1\/1 applied/);
const changed = [...originals].filter(([file,bytes]) => !fs.readFileSync(path.join(target,file)).equals(bytes));
assert.equal(changed.length,1);
const [chunk, raw] = changed[0];
const [autocomplete] = autocompletePatch.edits;
assert.equal(fs.readFileSync(path.join(target,chunk),'utf8'),raw.toString().replace(autocomplete.find,autocomplete.replace));
const scopedBackup = fs.readdirSync(backups).filter(name=>!oldBackups.has(name));
assert.equal(scopedBackup.length,1);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backups,scopedBackup[0],'targets.json'),'utf8')),[chunk]);
assert.match(run('apply-autocomplete',0), /already applied/);
run('rollback',0,scopedBackup[0]); same(originals);
console.log('PASS setup scope: one bundled autocomplete edit, exact rollback');
// A selected or installed shared-login runtime is intentionally out of scope.
// Synthetic markers are sufficient; no credential or policy file is read.
const backupsBeforeSkip = fs.readdirSync(backups);
for (const marker of [null, 'dist/shared-login', 'node_modules/@earendil-works/pi-ai/dist/shared-login']) {
  if (marker) fs.mkdirSync(path.join(target,marker),{recursive:true});
  else env.PI_SHARED_LOGIN_DIR = path.join(scratch,'not-used');
  assert.match(run('check',1), /0\/13 applied, 13 needed/);
  assert.match(run('apply-autocomplete',0), /Shared-login runtime detected.*skipped/);
  assert.match(run('apply',2), /Shared-login runtime detected/);
  assert.match(run('rollback',2,scopedBackup[0]), /Shared-login runtime detected.*refused/);
  same(originals);
  assert.deepEqual(fs.readdirSync(backups), backupsBeforeSkip);
  if (marker) fs.rmdirSync(path.join(target,marker));
  else delete env.PI_SHARED_LOGIN_DIR;
}
console.log('PASS selected and installed shared-login targets remain byte-exact');
// Deliberately leave this PRIVATE target green for a reviewer/real-tool test.
run('apply',0);
console.log(JSON.stringify({scratch,target,before:before.match(/edits:.*/)[0],after:'13/13 applied',rollbackExact:true,snapshotRestoreExact:true,ownedSyncChildrenClosed:true}));
