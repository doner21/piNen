import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { prepareSelection, undoSelection } from '../migration.mjs';
import { selection } from '../client.mjs';

// private-run.mjs owns/protects this fresh external fixture; no owner inputs.
const root = process.env.SHARED_LOGIN_TEST_ROOT;
assert.ok(root && path.isAbsolute(root));
const mkdir = name => { const p = path.join(root, name); fs.mkdirSync(p, { mode: 0o700 }); return p; };
const local = mkdir('local');
process.env.LOCALAPPDATA = local;
delete process.env.PI_SHARED_LOGIN_DIR;
delete process.env.PI_SHARED_LOGIN_DISABLED;
const parent = path.join(local, 'PiSharedLogin'); fs.mkdirSync(parent, { mode: 0o700 });
const directory = mkdir('service');
const file = path.join(parent, 'selection.json');
const proof = { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true };
const errors = [];
const check = (name, fn) => { try { fn(); console.log('PASS ' + name); } catch (e) { errors.push(name); console.error('FAIL ' + name + ': ' + e.message); } };
const originals = new Map();
let credentialTouches = 0;
for (const name of ['existsSync', 'statSync', 'lstatSync', 'openSync', 'readFileSync', 'writeFileSync', 'copyFileSync', 'renameSync']) {
  const original = fs[name]; originals.set(name, original);
  fs[name] = function (...args) {
    if (args.slice(0, name === 'copyFileSync' || name === 'renameSync' ? 2 : 1).some(v => typeof v === 'string' && /(?:^|[\\/])(?:auth|oauth)\.json$/.test(v))) {
      credentialTouches++; throw Error('FORBIDDEN_FIXTURE_CREDENTIAL_TOUCH');
    }
    return original.apply(this, args);
  };
}
try {
  check('missing unselected default retains legacy', () => assert.equal(selection(), undefined));
  check('publisher refuses arbitrary nondefault location before creating a record', () => {
    const wrong = path.join(mkdir('wrong'), 'selection.json');
    assert.throws(() => prepareSelection(wrong, directory, proof), /SHARED_LOGIN_/);
    assert.equal(fs.existsSync(wrong), false);
  });
  check('publisher fsyncs paused retirement before active publication', () => {
    const original = fs.fsyncSync;
    const records = [];
    fs.fsyncSync = fd => {
      if (fs.fstatSync(fd).isFile()) records.push(JSON.parse(fs.readFileSync(file, 'utf8')));
      return original(fd);
    };
    try { prepareSelection(file, directory, proof); } finally { fs.fsyncSync = original; }
    assert.ok(records.length >= 2, 'paused and active records must both be flushed');
    assert.equal(records[0].state, 'paused'); assert.equal(records[0].sharedLoginDisabled, true);
    assert.equal(records.at(-1).state, 'active'); assert.equal(records.at(-1).sharedLoginDisabled, false);
    assert.equal(selection(), directory);
  });
  // Baseline publisher may fail the preceding assertions after writing a valid record.
  const initial = fs.readFileSync(file, 'utf8');
  check('undo refuses hardlinked records without changing either name', () => {
    const alias = path.join(parent, 'alias'); fs.linkSync(file, alias);
    try {
      assert.throws(() => undoSelection(file), /SHARED_LOGIN_/);
      assert.equal(fs.readFileSync(alias, 'utf8'), initial);
    } finally { fs.unlinkSync(alias); fs.writeFileSync(file, initial); }
  });
  check('undo persists paused identity and never deletes retirement', () => {
    const original = fs.fsyncSync; let flushed = false;
    fs.fsyncSync = fd => { if (fs.fstatSync(fd).isFile()) flushed = true; return original(fd); };
    try { assert.deepEqual(undoSelection(file), { paused: true, credentialRestores: 0, legacyRoute: 'retired' }); }
    finally { fs.fsyncSync = original; }
    assert.equal(flushed, true);
    const paused = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(paused.sharedLoginDir, directory); assert.equal(paused.state, 'paused');
    assert.throws(() => selection(), /SHARED_LOGIN_/);
  });
  check('interrupted publication remains a refusing durable record', () => {
    // A separate fresh fixture locality, never remove a selected record to publish.
    const next = mkdir('interrupted'); process.env.LOCALAPPDATA = next;
    const p = path.join(next, 'PiSharedLogin'); fs.mkdirSync(p, { mode: 0o700 });
    const f = path.join(p, 'selection.json');
    const original = fs.fsyncSync; let interrupted = false;
    fs.fsyncSync = fd => {
      original(fd);
      if (fs.fstatSync(fd).isFile()) { interrupted = true; throw Error('FIXTURE_PUBLICATION_INTERRUPTED'); }
    };
    try { assert.throws(() => prepareSelection(f, directory, proof)); } finally { fs.fsyncSync = original; }
    assert.equal(interrupted, true);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).state, 'paused');
    assert.throws(() => selection(), /SHARED_LOGIN_/);
    assert.throws(() => prepareSelection(f, directory, proof), /SHARED_LOGIN_/);
    process.env.LOCALAPPDATA = local;
  });
  check('CJS and ESM callers share the same retirement and physical policy', () => {
    const require = createRequire(import.meta.url);
    const shared = require('../selector.cjs');
    assert.equal(shared.selection, selection);
    assert.throws(() => shared.selection(), /SHARED_LOGIN_/);
    assert.equal(credentialTouches, 0);
  });
} finally {
  for (const [name, original] of originals) fs[name] = original;
}
assert.deepEqual(errors, [], 'focused publication/reader regressions');
console.log('PASS publication durability, interrupted retirement, canonical default, safe undo, shared CJS/ESM reader; zero credential touches');
