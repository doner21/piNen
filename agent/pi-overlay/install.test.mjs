import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { run, assertStockVersion } from './install.mjs';
import { bundle, rawFd, hiddenFd, overlayFiles as files, writePreviousOverlay } from './test-fixtures.mjs';

const stock = assertStockVersion(process.env.PI_STOCK_ROOT || fileURLToPath(new URL('../runtime-package/node_modules/@earendil-works/pi-coding-agent/', import.meta.url)));
const packageFiles = ['package.json', 'node_modules/@earendil-works/pi-ai/package.json', 'node_modules/@earendil-works/pi-tui/package.json'];
const mirror = 'node_modules/@earendil-works/pi-ai/dist/shared-login/client.mjs';
const installer = fileURLToPath(new URL('./install.mjs', import.meta.url));
const backup = '.pinen-overlay-0.87.1/backup';
const sharedLogin = new URL('../shared-login/', import.meta.url);
const policyFile = 'patches/runtime-policy.json';
const publishedPolicy = new URL(policyFile, sharedLogin);
const require = createRequire(import.meta.url);
function cli(root, action, preload) {
  const result = spawnSync(process.execPath, [...(preload ? ['--require', preload] : []), installer, action, root], {
    windowsHide: true, encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  return result;
}
function accept(result, message) {
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, message);
}
function refuse(result, message) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, message);
}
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

test('check is read-only; full apply, mirrors, verify, idempotence and undo', async t => {
  const root = fixture(t);
  assert.match(await run('check', root), /Stock Pi/);
  assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen')));
  await assert.rejects(run('verify', root), /not fully/);
  assert.match(await run('apply', root), /originals retained/);
  assert.match(await run('verify', root), /94 overlay files/);
  const built = fs.readFileSync(path.join(root, bundle), 'utf8');
  assert.ok(built.includes(hiddenFd));
  assert.ok(!built.includes(rawFd));
  assert.ok(fs.existsSync(path.join(root, 'node_modules/@earendil-works/pi-tui/dist/host-ownership.js')));
  assert.deepEqual(fs.readFileSync(path.join(root, mirror)), fs.readFileSync(path.join(root, 'dist/shared-login/client.mjs')));
  assert.match(await run('apply', root), /already applied/);
  assert.match(await run('undo', root), /all stock hashes/);
  assert.ok(!fs.existsSync(path.join(root, mirror)));
  assert.match(await run('check', root), /Stock Pi/);
  assert.match(await run('apply', root), /originals retained/);
  assert.match(await run('undo', root), /all stock hashes/);
});

test('install path: real terminal observer and final recovery runtime pins, without import hooks', async t => {
  const root=fixture(t);await run('apply',root);
  const pins=Object.assign({}, ...['manifest-terminal.json','manifest-refresh.json'].map(file => JSON.parse(fs.readFileSync(new URL(file,import.meta.url)))));
  for(const [file,pin] of Object.entries(pins)){
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),pin);
  }
  const { validateInstallation } = require(fileURLToPath(new URL('runtime-binding.cjs', sharedLogin)));
  assert.equal(validateInstallation(path.join(root, 'dist/index.js'), { kind: 'sdk' }), root);
  const host=await import(pathToFileURL(path.join(root,'dist/core/host-work.js')));
  const session={};const off=host.registerTerminalObserver(session,()=>{});off();
  assert.match(await run('verify',root),/Verified/);await run('undo',root);assert.match(await run('check',root),/Stock Pi/);
});

test('publishing the binding and policy keeps a retained launcher working before upgrade', async t => {
  const root = fixture(t);
  writePreviousOverlay(root);
  const shared = path.join(root, 'fixture-shared-login');
  fs.mkdirSync(path.join(shared, 'patches'), { recursive: true });
  // The old validator compares helper bytes including line endings. Use the
  // reviewed installed bytes rather than this checkout's line endings.
  for (const file of ['client.mjs', 'protocol.mjs', 'private-state.mjs', 'selector.cjs', 'presentation.cjs']) {
    fs.copyFileSync(path.join(root, 'dist/shared-login', file), path.join(shared, file));
  }
  // Exact archived binding from 332b360. Reconstruct the deployed 79a563c
  // policy from its path inventory and the reviewed hand-patch hashes.
  const baseline = new URL('tests/fixtures/pre-overlay-publication/', sharedLogin);
  const binding = path.join(shared, 'runtime-binding.cjs'), policy = path.join(shared, policyFile);
  fs.copyFileSync(new URL('runtime-binding.cjs.fixture', baseline), binding);
  const historicalPaths = JSON.parse(fs.readFileSync(new URL('runtime-policy.paths.json', baseline)));
  const previousPins = new Map(files.map(({ file, after }) => [file, after]));
  const legacyPolicy = Object.fromEntries(Object.entries(historicalPaths).map(([group, paths]) =>
    [group, Object.fromEntries(paths.map(file => [file, previousPins.get(file)]))]));
  const legacyPolicyText = JSON.stringify(legacyPolicy, null, 2) + '\n';
  assert.equal(stockHash(legacyPolicyText), '9f65397322d653fc23a556c9bf7469df62c24c59aeda12fda2633188f572d8f5');
  fs.writeFileSync(policy, legacyPolicyText);
  const retained = require(binding);
  const cli = path.join(root, 'dist/bundle/cli.js');
  assert.equal(retained.validateFreshWindowTarget(cli), root);

  // Publish on disk without reloading the running caller or touching the SDK.
  fs.copyFileSync(publishedPolicy, policy);
  assert.equal(retained.validateFreshWindowTarget(cli), root, 'publication alone cannot stop new windows');
  fs.copyFileSync(new URL('runtime-binding.cjs', sharedLogin), binding);
  assert.equal(retained.validateFreshWindowTarget(cli), root);
  delete require.cache[binding];
  delete require.cache[require.resolve(policy)];
  const fresh = require(binding);
  assert.equal(fresh.validateFreshWindowTarget(cli), root);

  const rel = 'dist/core/host-work.js';
  const target = path.join(root, rel), previous = fs.readFileSync(target);
  assert.match(await run('apply', root), /Applied and verified/);
  assert.equal(fresh.validateFreshWindowTarget(cli), root);
  assert.equal(fresh.validateInstallation(cli), root);
  assert.throws(() => retained.validateFreshWindowTarget(cli), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/,
    'the old caller does not gain authority over the new overlay; stop and restart it for apply');

  // A later single-profile publication cannot inherit the upgrade overrides.
  const changedPolicy = JSON.parse(fs.readFileSync(publishedPolicy));
  changedPolicy.targets[rel] = '0'.repeat(64);
  fs.writeFileSync(policy, JSON.stringify(changedPolicy));
  assert.throws(() => fresh.validateFreshWindowTarget(cli), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  fs.copyFileSync(publishedPolicy, policy);

  fs.writeFileSync(target, previous);
  for (const admit of [retained.validateFreshWindowTarget, fresh.validateFreshWindowTarget, fresh.validateInstallation]) {
    assert.throws(() => admit(cli), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/, 'mixed tree must not reach a launch');
  }
});

const stockHash = value => createHash('sha256').update(value).digest('hex');
function hashes(root) {
  return files.map(({ file }) => fs.existsSync(path.join(root, file)) ? stockHash(fs.readFileSync(path.join(root, file))) : null);
}
function stubFetch(root, body) {
  const preload = path.join(root, 'fetch-fixture.cjs');
  fs.writeFileSync(preload, `const fetch = globalThis.fetch; globalThis.fetch = async (url, options) => { ${body} };`);
  return preload;
}
for (const hideAutocomplete of [false, true]) test(`CLI recovers exact hand patch, hidden autocomplete=${hideAutocomplete}`, t => {
  const root = fixture(t);
  writePreviousOverlay(root, { hideAutocomplete });
  const pre = hashes(root);
  const noFetch = stubFetch(root, `process.exit(23)`);
  accept(cli(root, 'check', noFetch), /Previous overlay verified.*originals recovery needed/);
  refuse(cli(root, 'undo', noFetch), /Missing or mismatched original-code receipt/);
  assert.deepEqual(hashes(root), pre);
  assert.ok(!fs.existsSync(path.join(root, backup)));
  assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen') || x.endsWith('.lock')));
  accept(cli(root, 'apply'), /Applied and verified 94 overlay files/);
  const receipt = path.join(root, backup);
  const entries = fs.readdirSync(receipt).sort();
  assert.deepEqual(entries, ['manifest.sha256', ...files.flatMap(({ before }, i) => before === null ? [] : [`${i}.original`])].sort());
  for (const [n, { before }] of files.entries()) {
    if (before !== null) assert.equal(stockHash(fs.readFileSync(path.join(receipt, `${n}.original`))), before);
  }
  accept(cli(root, 'verify', noFetch), /Verified 94/);
  accept(cli(root, 'apply', noFetch), /already applied/);
  accept(cli(root, 'undo', noFetch), /all stock hashes/);
  assert.deepEqual(hashes(root), files.map(row => row.before));
});

test('CLI refuses a bad npm download without changing files or publishing a receipt', t => {
  const root = fixture(t);
  writePreviousOverlay(root);
  const pre = hashes(root);
  for (const [body, error] of [
    ['return new Response(null, { status: 503 })', /Could not download pinned npm archive/],
    ['return new Response(Buffer.alloc(7329151))', /Pinned npm archive integrity mismatch/],
  ]) {
    refuse(cli(root, 'apply', stubFetch(root, body)), error);
    assert.deepEqual(hashes(root), pre);
    assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen') || x.endsWith('.lock')));
  }
});

test('CLI refuses mixed known postimages or a partial backup without fetching or changing files', async t => {
  const root = fixture(t), current = fixture(t);
  writePreviousOverlay(root);
  await run('apply', current);
  const rel = 'dist/core/host-work.js', file = path.join(root, rel);
  const old = fs.readFileSync(file), noFetch = stubFetch(root, 'process.exit(23)');
  fs.copyFileSync(path.join(current, rel), file);
  const mixed = hashes(root);
  for (const action of ['check', 'apply']) refuse(cli(root, action, noFetch), /Missing or mismatched original-code receipt/);
  assert.deepEqual(hashes(root), mixed);
  assert.ok(!fs.existsSync(path.join(root, backup)));
  fs.writeFileSync(file, old);
  const pre = hashes(root), partial = path.join(root, backup);
  fs.mkdirSync(partial, { recursive: true });
  fs.copyFileSync(path.join(current, backup, '0.original'), path.join(partial, '0.original'));
  for (const action of ['check', 'apply']) refuse(cli(root, action, noFetch), /Missing or mismatched original-code receipt/);
  assert.deepEqual(hashes(root), pre);
  assert.deepEqual(fs.readdirSync(partial), ['0.original']);
});

test('recovery rechecks targets, receipts and package identity after downloading', async t => {
  for (const changed of ['target', 'backup']) {
    const root = fixture(t);
    writePreviousOverlay(root);
    const target = path.join(root, bundle), receipt = path.join(root, backup);
    const oldChunk = fs.readFileSync(target, 'utf8');
    const newChunk = oldChunk.replace(rawFd, hiddenFd);
    const mutation = changed === 'target'
      ? `const file=${JSON.stringify(target)}; fs.writeFileSync(file, fs.readFileSync(file,'utf8').replace(${JSON.stringify(rawFd)}, ${JSON.stringify(hiddenFd)}));`
      : `fs.mkdirSync(${JSON.stringify(receipt)}, {recursive:true});`;
    const pre = hashes(root);
    const preload = stubFetch(root, `const fs=require('node:fs'); if (url.includes('/pi-tui/-/')) { ${mutation} } return fetch(url, options);`);
    refuse(cli(root, 'apply', preload), changed === 'target' ? /Target changed before writing/ : /Original-code backup appeared before publication/);
    if (changed === 'target') {
      assert.equal(fs.readFileSync(target, 'utf8'), newChunk);
      fs.writeFileSync(target, oldChunk);
      assert.ok(!fs.existsSync(receipt));
    } else assert.deepEqual(fs.readdirSync(receipt), []);
    assert.deepEqual(hashes(root), pre);
  }

  for (const rel of packageFiles) {
    const field = rel.includes('/pi-ai/') ? 'name' : 'version';
    await t.test(`refuses ${field} drift in ${rel}`, t => {
      const root = fixture(t);
      writePreviousOverlay(root, { hideAutocomplete: true });
      const pre = hashes(root);
      const manifest = path.join(root, rel);
      const meta = JSON.parse(fs.readFileSync(manifest));
      const drifted = JSON.stringify({ ...meta, [field]: field === 'name' ? 'not-pi-ai' : '0.87.2' });
      const preload = stubFetch(root, `if (url.includes('/pi-tui/-/')) {
        require('node:fs').writeFileSync(${JSON.stringify(manifest)}, ${JSON.stringify(drifted)});
      } return fetch(url, options);`);
      const result = cli(root, 'apply', preload);
      assert.equal(result.status, 1, result.stdout);
      assert.equal(result.stderr.trim(), `Pi overlay: Expected ${meta.name}@0.87.1`);
      assert.equal(fs.readFileSync(manifest, 'utf8'), drifted);
      assert.deepEqual(hashes(root), pre);
      assert.ok(!fs.existsSync(path.join(root, backup)));
    });
  }
});

test('previous installer bytes upgrade only the CLI chunk and retain exact stock undo', async t => {
  const root = fixture(t);
  await run('apply', root);
  const target = path.join(root, bundle);
  const current = fs.readFileSync(target, 'utf8');
  const previous = current.replace(hiddenFd, rawFd);
  assert.notEqual(previous, current);
  fs.writeFileSync(target, previous);
  const receipt = path.join(root, '.pinen-overlay-0.87.1/backup/manifest.sha256');
  const oldReceipt = fs.readFileSync(receipt);
  const sdk = fs.readFileSync(path.join(root, mirror));
  assert.match(await run('check', root), /Previous overlay verified/);
  await assert.rejects(run('verify', root), /not fully applied/);
  fs.renameSync(receipt, `${receipt}.held`);
  await assert.rejects(run('apply', root), /Missing or mismatched original-code receipt/);
  assert.equal(fs.readFileSync(target, 'utf8'), previous);
  fs.renameSync(`${receipt}.held`, receipt);
  assert.match(await run('apply', root), /94 overlay files/);
  assert.equal(fs.readFileSync(target, 'utf8'), current);
  assert.deepEqual(fs.readFileSync(receipt), oldReceipt);
  assert.deepEqual(fs.readFileSync(path.join(root, mirror)), sdk);
  assert.match(await run('verify', root), /94 overlay files/);
  fs.writeFileSync(target, previous);
  assert.match(await run('undo', root), /all stock hashes/);
  assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(stock, bundle)));
});

test('Windows accepts a real 8.3 path for the package directory', { skip: process.platform !== 'win32' }, async t => {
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

test('refuses a linked package or a package reached through a linked ancestor', async t => {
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

test('stock and version drift refuse before writes', async t => {
  const root = fixture(t);
  const dirty = path.join(root, files.find(x => x.before !== null).file);
  fs.appendFileSync(dirty, '\n// fixture drift');
  await assert.rejects(run('apply', root), /unknown bytes/);
  assert.ok(!fs.readdirSync(root).some(x => x.startsWith('.pinen')));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name:'@earendil-works/pi-coding-agent', version:'0.87.2' }));
  await assert.rejects(run('check', root), /@0\.87\.1/);
});

test('known partial write can be undone, unexplained drift and damaged backup are refused', async t => {
  const root = fixture(t);
  const entry = files.find(x => x.before !== null), target = path.join(root, entry.file);
  await run('apply', root);
  const pre = fs.readFileSync(path.join(stock, entry.file));
  const post = fs.readFileSync(target);
  fs.writeFileSync(target, pre);
  await assert.rejects(run('apply', root), /Mixed state/);
  await run('undo', root);
  await run('apply', root);
  fs.writeFileSync(target, 'unrecognized');
  await assert.rejects(run('undo', root), /unknown bytes/);
  fs.writeFileSync(target, post);
  fs.writeFileSync(path.join(root, '.pinen-overlay-0.87.1', 'backup', `${files.indexOf(entry)}.original`), 'bad backup');
  await assert.rejects(run('undo', root), /backup hash mismatch/);
  assert.match(await run('verify', root), /Verified/);
});
