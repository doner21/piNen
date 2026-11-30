#!/usr/bin/env node
'use strict';
// Focused author checks only. No npm/pretest/compiler/native campaign proof.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
async function gateChecks() {
  const file = path.resolve(__dirname, '../tools/run-round10-npm.cjs');
  const native = require('node:module').createRequire(file);
  let source;
  const io = { readFileSync: () => source, existsSync: () => true };
  const mod = { exports: {} };
  const local = name => name === 'node:fs' ? io : name === '../tests/fixtures/round10-npm-contract.cjs'
    ? { selectedEntries: () => ['tests/case.cjs'] } : native(name);
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['require', 'module', 'exports', '__dirname', '__filename'], { filename: file })(local, mod, mod.exports, path.dirname(file), file);
  const blocked = text => { source = text; return mod.exports.safetyBlockers(path.dirname(file), {}).flatMap(row => row.reasons); };
  assert.deepEqual(blocked('guard({timeout:30}); clock.setTimeout(fn, 20);'), []);
  assert.ok(blocked('cp.spawn(node, [], {timeout:30});').includes('OS subprocess deadline'));
  assert.ok(blocked('setTimeout(fn, 20);').includes('unscoped clock boundary'));
  assert.ok(blocked('process.exit(1);').includes('process-control boundary'));
  assert.ok(blocked("const marker='GitBoundary'; function git(){return cp.spawnSync('git',arguments)} git('commit');").includes('Git mutation boundary'));
  assert.ok(blocked("fs.writeFileSync(worker, `setInterval(()=>{},1000);`);").includes('generated executable requires explicit logical boundary'));
  console.log('PASS gate RED/GREEN: simulated timeout inputs admitted; actual launch deadline/control/generated hang/Git mutation refused');
}
async function run() {
  const expected = 35, attempted = [], failures = [], completed = [];
  const check = async (name, fn) => { attempted.push(name); try { await fn(); completed.push(name); console.log('FOCUSED_COMPLETE ' + name); } catch (error) { failures.push(name); console.error('FOCUSED_FAILED ' + name, error); } };
  await check('manifest-preservation', () => {
    const current = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json')));
    const actual = JSON.parse(fs.readFileSync('C:/Users/you/pi-orch-round10/pi-orchestrator-extension/package.json'));
    for (const key of ['test', 'pretest']) assert.equal(current.scripts[key], actual.scripts[key]);
    assert.equal(require('./fixtures/round10-npm-contract.cjs').selectedEntries(current).length, 98);
    console.log('PASS command-list preservation: 98 selected entries; test/pretest byte-identical to read-only actual source');
  });
  await check('gate', gateChecks);
  await check('accounting-contract-simulated', () => require('./fixtures/round10-accounting-contract.cjs').run());
  await check('ordinary-memory-and-launch', () => require('./test-round10-ordinary-safety.cjs').run());
  await check('prune-logical-liveness', () => require('./test-runs-state-prune.cjs'));
  await check('ssi-current-behavior', () => require('./test-ssi-single-writer-exclusive-lane.cjs').run());
  await check('round3-l-isolation', () => require('./test-round3-defect-l.cjs').run());
  for (const file of ['test-round3-defect-h.cjs', 'test-round4-defect-m.cjs', 'test-round5-defect-t.cjs', 'test-round6-defect-z.cjs']) {
    await check(file, () => require('./' + file).run());
  }
  process.env.PI_ORCHESTRATOR_TEST_RUNS_OWNER = fs.realpathSync.native(require('node:os').tmpdir());
  require('./fixtures/legacy-offline.cjs')();
  for (const file of ['test-round3-defect-k.cjs', 'test-round7-defect-ag.cjs', 'test-visible-main-command.cjs', 'test-visible-main-fresh-host.cjs', 'test-all-shape-visible-main-matrix.cjs', 'test-2026-10-12-round8-fixture-dispatch.cjs', 'test-visible-main-legacy-pev-migration.cjs', 'test-judgment-hardening.cjs', 'test-write-set-enforcement.cjs', 'test-terminal-transport-write-set.cjs']) {
    await check(file, () => require('./' + file).run());
  }
  await check('next-command-boundaries', async () => {
    const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ordinary-next-'));
    try {
      const next = require('./test-orchestrator-next.cjs');
      await next.testCommandAdapterSafety(temp); await next.testSingleWriterPevFixture(temp);
      await next.testRealPiAdapterAndPublicTool(temp);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
  for (const file of ['test-round3-defect-f.cjs', 'test-round3-defect-g.cjs', 'test-round3-defect-j.cjs', 'test-round4-defect-n.cjs', 'test-round4-defect-o.cjs', 'test-round4-defect-p.cjs', 'test-round5-defect-q.cjs', 'test-round5-defect-r.cjs', 'test-round5-defect-v.cjs', 'test-round6-defect-y.cjs', 'test-round7-defect-aa.cjs', 'test-round7-defect-ae.cjs', 'test-round7-runtime-state.cjs']) {
    await check(file, async () => {
      const before = { ...process.env };
      try { await require('./' + file).run(); }
      finally {
        for (const key of Object.keys(process.env)) if (!Object.hasOwn(before, key)) delete process.env[key];
        Object.assign(process.env, before);
      }
    });
  }
  console.log('FOCUSED_COUNTS ' + JSON.stringify({ expected, attempted: attempted.length, completed: completed.length, failed: failures.length, uncompleted: expected - completed.length - failures.length, failures }));
  assert.equal(attempted.length, expected, 'all original 22 and added 13 groups must be attempted');
  assert.deepEqual(failures, [], 'focused failures retained in output; no aggregate suite verdict');
  assert.equal(completed.length, expected, 'every selected focused case must explicitly complete');
  return Object.freeze(completed);
}
module.exports = { run };
if (require.main === module) {
  process.exitCode = 1;
  require('./fixtures/round10-ordinary-safety.cjs').denyRealCapabilities();
  run().then(() => { process.exitCode = 0; }).catch(error => console.error(error));
}
