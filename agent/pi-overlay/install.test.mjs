import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { run, assertStockVersion } from './install.mjs';

const stock = assertStockVersion(process.env.PI_STOCK_ROOT);
const files = ['manifest.json', 'manifest-tui.json'].flatMap(file => JSON.parse(fs.readFileSync(new URL(file, import.meta.url))).files);
const packageFiles = ['package.json', 'node_modules/@earendil-works/pi-ai/package.json', 'node_modules/@earendil-works/pi-tui/package.json'];
const mirror = 'node_modules/@earendil-works/pi-ai/dist/shared-login/client.mjs';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'pinen-overlay-test-'));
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
  assert.ok(fs.existsSync(path.join(root, 'node_modules/@earendil-works/pi-tui/dist/host-ownership.js')));
  assert.deepEqual(fs.readFileSync(path.join(root, mirror)), fs.readFileSync(path.join(root, 'dist/shared-login/client.mjs')));
  assert.match(run('apply', root), /already applied/);
  assert.match(run('undo', root), /all stock hashes/);
  assert.ok(!fs.existsSync(path.join(root, mirror)));
  assert.match(run('check', root), /Stock Pi/);
  assert.match(run('apply', root), /originals retained/);
  assert.match(run('undo', root), /all stock hashes/);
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
