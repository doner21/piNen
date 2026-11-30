'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const source = path.resolve(__dirname, '../../../..');
const template = path.join(source, 'agent/skills/headless-orchestration/scripts/run-node-file.cjs');
const helper = require(template);
const NODE = 'C:\\Program Files\\nodejs\\node.exe';

async function main() {
  // Bootstrap supplies one NEW, empty, canonical external root, not source/evidence.
  const root = process.argv[2];
  assert.equal(process.platform, 'win32');
  assert.equal(path.resolve(root), root);
  assert.equal(fs.realpathSync.native(root), root);
  let at = path.parse(root).root;
  for (const part of root.slice(at.length).split(path.sep)) {
    at = path.join(at, part); assert.equal(fs.lstatSync(at).isSymbolicLink(), false);
  }
  assert.equal(helper.overlaps(root, source), false);
  assert.deepEqual(fs.readdirSync(root), []);
  const fixture = path.join(root, 'fixtures'); fs.mkdirSync(fixture);
  const good = path.join(fixture, 'success.cjs');
  const bad = path.join(fixture, 'failure.cjs');
  const red = path.join(fixture, 'red.cjs');
  // Literal fixture CODE only; no invocation paths interpolated into JavaScript.
  fs.writeFileSync(good, String.raw`'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
assert.equal(2 + 3, 5);
for (const key of Object.keys(process.env)) {
  assert.ok(!/^(PI_|NODE_OPTIONS$|NODE_PATH$|.*TOKEN|.*SECRET|.*PASSWORD|.*CREDENTIAL)/i.test(key));
}
for (const key of ['HOME','USERPROFILE','APPDATA','TEMP','TMP','TMPDIR','XDG_CACHE_HOME','npm_config_cache']) {
  assert.ok(path.isAbsolute(process.env[key]));
  assert.deepEqual(fs.readdirSync(process.env[key]), []);
}
assert.ok(path.isAbsolute(process.env.PSModuleAnalysisCachePath));
assert.equal(path.dirname(process.env.PSModuleAnalysisCachePath), process.env.XDG_CACHE_HOME);
assert.equal(fs.existsSync(process.env.PSModuleAnalysisCachePath), false);
assert.equal(process.env.LOCALAPPDATA, path.normalize('C:/Users/you/AppData/Local'));
assert.ok(process.env.PATH.split(';').includes(path.normalize('C:/Program Files/Git/bin')));
assert.ok(process.env.PATH.split(';').includes(path.normalize('C:/Program Files/Git/cmd')));
assert.equal(fs.readFileSync(0, 'utf8'), '');
console.log('fixture UTF-8: ✓');
console.error('fixture stderr only in own file');
`);
  fs.writeFileSync(bad, "'use strict';\nrequire('node:assert/strict').equal(1, 2);\n");
  fs.writeFileSync(red, String.raw`const path = require('node:path');
const normalized = p => path.resolve(p).replaceAll('\', '/').toLowerCase();
`);
  function args(file, id, output = path.join(root, id), evidence = []) {
    return [fixture, source, file, output, id, ...evidence];
  }
  function environment(dir) {
    for (const name of ['home', 'profile', 'appdata', 'temp', 'cache']) fs.mkdirSync(path.join(dir, name));
    return { SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\you\\AppData\\Local', HOME: path.join(dir, 'home'),
      USERPROFILE: path.join(dir, 'profile'), APPDATA: path.join(dir, 'appdata'),
      TEMP: path.join(dir, 'temp'), TMP: path.join(dir, 'temp'), TMPDIR: path.join(dir, 'temp'),
      XDG_CACHE_HOME: path.join(dir, 'cache'), npm_config_cache: path.join(dir, 'cache'),
      PSModuleAnalysisCachePath: path.join(dir, 'cache', 'ps-analysis'),
      PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
      LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };
  }
  const observations = [];
  async function observe(id, argv) {
    const dir = path.join(root, id); fs.mkdirSync(dir);
    const env = environment(dir);
    let out; let err;
    const record = { id, started: false, spawnerror: null, closecode: null, signal: null, joined: false };
    try {
      out = fs.openSync(path.join(dir, 'stdout.txt'), 'wx');
      err = fs.openSync(path.join(dir, 'stderr.txt'), 'wx');
      const child = spawn(NODE, argv, { cwd: fixture, env, windowsHide: true, shell: false,
        detached: false, stdio: ['ignore', out, err] });
      await new Promise(resolve => {
        child.once('spawn', () => { record.started = true; });
        child.once('error', () => { record.spawnerror = 'SPAWN_ERROR'; });
        child.once('close', (code, signal) => {
          record.closecode = code; record.signal = signal; record.joined = true; resolve();
        });
      });
    } finally {
      for (const fd of [out, err]) if (fd !== undefined) fs.closeSync(fd);
    }
    assert.equal(record.started, true); assert.equal(record.spawnerror, null);
    assert.equal(record.signal, null); assert.equal(record.joined, true);
    observations.push(record); return record;
  }
  // RED must be observed before the ENTIRE delivered template's GREEN check.
  const redSyntax = await observe('syntax-red', ['--check', red]);
  assert.notEqual(redSyntax.closecode, 0);
  assert.match(fs.readFileSync(path.join(root, 'syntax-red', 'stderr.txt'), 'utf8'), /SyntaxError/);
  assert.equal((await observe('syntax-green', ['--check', template])).closecode, 0);
  let captured;
  // Inert synthetic inherited values: never real credentials or provider state.
  process.env.PI_SESSION_ID = 'inert-lineage'; process.env.NODE_OPTIONS = '--no-warnings';
  process.env.NODE_PATH = 'inert-node-path'; process.env.INERT_SECRET = 'inert-test-only';
  const pass = await helper.run(args(good, 'success'), call => { captured = call; });
  for (const key of ['PI_SESSION_ID', 'NODE_OPTIONS', 'NODE_PATH', 'INERT_SECRET']) delete process.env[key];
  assert.equal(helper.accepted(pass, 'success'), true);
  assert.equal(captured.executable, NODE); assert.deepEqual(captured.argv, [good]);
  assert.equal(captured.options.shell, false); assert.equal(captured.options.windowsHide, true);
  assert.equal(captured.options.detached, false); assert.equal(captured.options.stdio[0], 'ignore');
  for (const fd of captured.options.stdio.slice(1)) assert.throws(() => fs.fstatSync(fd));
  assert.equal(helper.consume(path.join(root, 'success', 'result.json'), 'success'), true);
  const failed = await helper.run(args(bad, 'failure'));
  assert.equal(failed.started, true); assert.notEqual(failed.closecode, 0);
  assert.equal(failed.signal, null); assert.equal(failed.joined, true);
  assert.equal(helper.accepted(failed, 'failure'), false);
  const absent = await helper.run(args(good, 'spawnerror'), 'absent');
  assert.equal(absent.started, false); assert.equal(absent.spawnerror, 'ENOENT');
  assert.equal(absent.signal, null); assert.equal(absent.joined, true);
  assert.equal(helper.accepted(absent, 'spawnerror'), false);
  const outer = await observe('outer-failure', [template, ...args(bad, 'wrapped-failure')]);
  assert.equal(outer.closecode, 0); // Deliberately NOT the test outcome.
  assert.equal(helper.consume(path.join(root, 'wrapped-failure', 'result.json'), 'wrapped-failure'), false);
  assert.equal(helper.consume(path.join(root, 'missing.json'), 'missing'), false);
  const malformed = path.join(root, 'malformed.json'); fs.writeFileSync(malformed, '{');
  assert.equal(helper.consume(malformed, 'malformed'), false);
  for (const change of [{ joined: false }, { started: false }, { signal: 'SIGTERM' },
    { spawnerror: 'ENOENT' }, { closecode: 1 }, { setupError: 'TOOLING_ERROR' }, { pid: null }]) {
    assert.equal(helper.accepted({ ...pass, ...change }, 'success'), false);
  }
  assert.equal(helper.accepted(pass, 'wrong-id'), false);
  let refusedDescriptors;
  const setup = await helper.run(args(good, 'setup-refusal'), call => {
    refusedDescriptors = call.options.stdio.slice(1); throw new Error('private body must not escape');
  });
  assert.equal(setup.started, false); assert.equal(setup.joined, false);
  assert.equal(setup.setupError, 'TOOLING_ERROR');
  for (const fd of refusedDescriptors) assert.throws(() => fs.fstatSync(fd));
  const before = fs.readdirSync(root);
  const refusals = [
    args(good, 'success'), args(good, 'fixtures', fixture),
    args(good, path.basename(root), root),
    args(good, path.basename(source), source),
    args(good, 'under-source', path.join(source, 'under-source')),
    args(good, 'parent', path.dirname(root)),
    args(good, 'traversal', root + '\\fixtures\\..\\traversal'),
    args(good, 'evidence', path.join(root, 'evidence'), [path.join(root, 'evidence')]),
    ['relative', source, good, path.join(root, 'relative'), 'relative'],
    args(good, 'missing-parent', path.join(root, 'absent', 'missing-parent'))
  ];
  // Existing evidence boundary, including output containment in either direction.
  const evidence = path.join(root, 'evidence'); fs.mkdirSync(evidence);
  for (const a of refusals) await assert.rejects(helper.run(a));
  await assert.rejects(helper.run(args(good, 'in-evidence', path.join(evidence, 'in-evidence'), [evidence])));
  await assert.rejects(helper.run(args(good, path.basename(root), root, [evidence])));
  assert.deepEqual(fs.readdirSync(root).sort(), [...before, 'evidence'].sort());
  assert.equal(helper.overlaps('C:\\work', 'C:\\workspace'), false);
  assert.equal(helper.overlaps('C:\\work', 'C:\\work\\child'), true);
  assert.equal(helper.overlaps('C:\\work\\child', 'C:\\work'), true);
  // Real junction refusal, restricted to NEW owned scratch. No foreign link targets.
  const link = path.join(root, 'junction'); fs.symlinkSync(fixture, link, 'junction');
  await assert.rejects(helper.run([link, source, path.join(link, 'success.cjs'), path.join(root, 'link-refused'), 'link-refused']));
  assert.equal(fs.existsSync(path.join(root, 'link-refused')), false);
  const summary = { syntaxRed: redSyntax, observations, success: pass, failure: failed, spawnerror: absent,
    setupRefusal: setup, consumerNegatives: true, pathRefusals: true, descriptorClosure: true,
    trackedDirectChildrenNaturallyClosed: true, descendantCensus: 'not performed; fixtures spawn no children' };
  fs.writeFileSync(path.join(root, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
}
main().catch(() => { process.stderr.write('{"testFailure":"ASSERTION_OR_SETUP"}\n'); process.exitCode = 1; });
