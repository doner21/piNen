import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { run, assertStockVersion } from './install.mjs';

const stock = assertStockVersion(process.env.PI_STOCK_ROOT);
const files = ['manifest.json', 'manifest-tui.json'].flatMap(file => JSON.parse(fs.readFileSync(new URL(file, import.meta.url))).files);
const packageFiles = ['package.json', 'node_modules/@earendil-works/pi-ai/package.json', 'node_modules/@earendil-works/pi-tui/package.json'];
const mirror = 'node_modules/@earendil-works/pi-ai/dist/shared-login/client.mjs';
const bundle = 'dist/bundle/chunks/chunk-OJP47DM6.js';
const rawFd = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"]})';
const hiddenFd = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"],windowsHide:true})';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(tmpdir()), 'Pi overlay test '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of [...packageFiles, ...files.filter(x => x.before !== null).map(x => x.file)]) {
    const dst = path.join(root, file);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(stock, file), dst, fs.constants.COPYFILE_EXCL);
  }
  return root;
}

test('check is read-only; full apply, mirrors, verify, idempotence and undo', t => {
  const root = fixture(t);
  assert.match(run('check', root), /Stock Pi/);
  assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen')));
  assert.throws(() => run('verify', root), /not fully/);
  assert.match(run('apply', root), /originals retained/);
  assert.match(run('verify', root), /94 overlay files/);
  const built = fs.readFileSync(path.join(root, bundle), 'utf8');
  assert.ok(built.includes(hiddenFd));
  assert.ok(!built.includes(rawFd));
  assert.ok(fs.existsSync(path.join(root, 'node_modules/@earendil-works/pi-tui/dist/host-ownership.js')));
  assert.deepEqual(fs.readFileSync(path.join(root, mirror)), fs.readFileSync(path.join(root, 'dist/shared-login/client.mjs')));
  assert.match(run('apply', root), /already applied/);
  assert.match(run('undo', root), /all stock hashes/);
  assert.ok(!fs.existsSync(path.join(root, mirror)));
  assert.match(run('check', root), /Stock Pi/);
  assert.match(run('apply', root), /originals retained/);
  assert.match(run('undo', root), /all stock hashes/);
});

test('terminal install path: real installed observer and all three runtime pins, without import hooks', async t => {
  const root=fixture(t);run('apply',root);
  const pins=JSON.parse(fs.readFileSync(new URL('./manifest-terminal.json',import.meta.url)));
  const policy=JSON.parse(fs.readFileSync(new URL('../shared-login/patches/runtime-policy.json',import.meta.url))).targets;
  for(const [file,pin] of Object.entries(pins)){
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),pin);
    assert.equal(policy[file],pin);
  }
  const host=await import(pathToFileURL(path.join(root,'dist/core/host-work.js')));
  const session={};const off=host.registerTerminalObserver(session,()=>{});off();
  assert.match(run('verify',root),/Verified/);run('undo',root);assert.match(run('check',root),/Stock Pi/);
});

test('previous installer bytes upgrade only the CLI chunk and retain exact stock undo', t => {
  const root = fixture(t);
  run('apply', root);
  const target = path.join(root, bundle);
  const current = fs.readFileSync(target, 'utf8');
  const previous = current.replace(hiddenFd, rawFd);
  assert.notEqual(previous, current);
  fs.writeFileSync(target, previous);
  const receipt = path.join(root, '.pinen-overlay-0.87.1/backup/manifest.sha256');
  const oldReceipt = fs.readFileSync(receipt);
  const sdk = fs.readFileSync(path.join(root, mirror));
  assert.match(run('check', root), /Previous overlay verified/);
  assert.throws(() => run('verify', root), /not fully applied/);
  fs.renameSync(receipt, `${receipt}.held`);
  assert.throws(() => run('apply', root), /Missing or mismatched original-code receipt/);
  assert.equal(fs.readFileSync(target, 'utf8'), previous);
  fs.renameSync(`${receipt}.held`, receipt);
  assert.match(run('apply', root), /94 overlay files/);
  assert.equal(fs.readFileSync(target, 'utf8'), current);
  assert.deepEqual(fs.readFileSync(receipt), oldReceipt);
  assert.deepEqual(fs.readFileSync(path.join(root, mirror)), sdk);
  assert.match(run('verify', root), /94 overlay files/);
  fs.writeFileSync(target, previous);
  assert.match(run('undo', root), /all stock hashes/);
  assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(stock, bundle)));
});

test('Windows accepts a real 8.3 path for the package directory', { skip: process.platform !== 'win32' }, t => {
  const root = fixture(t);
  const short = spawnSync('cmd.exe', ['/d', '/q', '/c', 'for %I in ("%PI_OVERLAY_TEST_ROOT%") do @echo %~sI'], {
    env: { ...process.env, PI_OVERLAY_TEST_ROOT: root }, windowsVerbatimArguments: true, windowsHide: true, encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(short.error);
  assert.equal(short.status, 0, short.stderr);
  const alias = short.stdout.trim();
  assert.equal(fs.realpathSync.native(alias), root);
  if (alias.toLowerCase() === root.toLowerCase()) return t.skip('This volume did not assign a short name');
  assert.equal(assertStockVersion(alias), root);
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./install.mjs', import.meta.url)), 'check', alias], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  assert.ifError(cli.error);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /all 94 postimages build/);
});

test('refuses a linked package or a package reached through a linked ancestor', t => {
  const stockRoot = fixture(t);
  const parent = fixture(t);
  const direct = path.join(parent, 'Stock link');
  const ancestor = path.join(parent, 'Parent link');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(stockRoot, direct, type);
  fs.symlinkSync(path.dirname(stockRoot), ancestor, type);
  for (const alias of [direct, path.join(ancestor, path.basename(stockRoot))]) {
    assert.throws(() => assertStockVersion(alias), /physical package directory/);
  }
});

test('stock and version drift refuse before writes', t => {
  const root = fixture(t);
  const dirty = path.join(root, files.find(x => x.before !== null).file);
  fs.appendFileSync(dirty, '\n// fixture drift');
  assert.throws(() => run('apply', root), /unknown bytes/);
  assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen')));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name:'@earendil-works/pi-coding-agent', version:'0.87.2' }));
  assert.throws(() => run('check', root), /@0\.87\.1/);
});

test('known partial write can be undone, unexplained drift and damaged backup are refused', t => {
  const root = fixture(t);
  const entry = files.find(x => x.before !== null), target = path.join(root, entry.file);
  run('apply', root);
  const pre = fs.readFileSync(path.join(stock, entry.file));
  const post = fs.readFileSync(target);
  fs.writeFileSync(target, pre);
  assert.throws(() => run('apply', root), /Mixed state/);
  run('undo', root);
  run('apply', root);
  fs.writeFileSync(target, 'unrecognized');
  assert.throws(() => run('undo', root), /unknown bytes/);
  fs.writeFileSync(target, post);
  fs.writeFileSync(path.join(root, '.pinen-overlay-0.87.1', 'backup', `${files.indexOf(entry)}.original`), 'bad backup');
  assert.throws(() => run('undo', root), /backup hash mismatch/);
  assert.match(run('verify', root), /Verified/);
});
