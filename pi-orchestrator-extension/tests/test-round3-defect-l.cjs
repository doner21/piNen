#!/usr/bin/env node
'use strict';
// Ordinary runner contract; no dependency on a historical protected proof main.
// The injected launch below is explicitly simulated, not real cleanup evidence.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createRunner } = require('./run-isolated.cjs');
const { selectedEntries } = require('./fixtures/round10-npm-contract.cjs');
const ROOT = path.resolve(__dirname, '..');
async function run() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json')));
  const entries = selectedEntries(manifest);
  assert.equal(new Set(entries).size, entries.length);
  assert.ok(entries.includes('tests/test-round3-defect-l.cjs'));
  assert.ok(manifest.scripts.test.includes('node tests/run-isolated.cjs '));
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-l-'));
  const legacy = path.join(parent, 'shared-legacy'), next = path.join(parent, 'shared-next');
  fs.mkdirSync(legacy); fs.mkdirSync(next);
  const bytes = Buffer.from([0, 255, 1, 10]);
  for (const root of [legacy, next]) fs.writeFileSync(path.join(root, 'sentinel'), bytes);
  const seen = [], records = [];
  const environment = { ...process.env, PI_ORCHESTRATOR_RUNS_ROOT: legacy, PI_ORCHESTRATOR_NEXT_RUNS_ROOT: next };
  try {
    const runner = createRunner({ temporary: () => parent, environment, record: value => records.push(value), accountant: {
      async launch({ executable, args, options, owner }) {
        assert.equal(executable, process.execPath);
        assert.equal(args.length, 1);
        for (const key of ['PI_ORCHESTRATOR_RUNS_ROOT', 'PI_ORCHESTRATOR_NEXT_RUNS_ROOT']) {
          assert.ok(options.env[key].startsWith(owner + path.sep));
          assert.notEqual(options.env[key], environment[key]);
        }
        assert.equal(options.env.TMP, owner);
        assert.equal(options.env.PI_CODING_AGENT_DIR, path.join(owner, 'agent'));
        const settings = JSON.parse(fs.readFileSync(path.join(owner, 'agent/settings.json')));
        assert.equal(settings.retry.enabled, false); assert.equal(settings.retry.maxRetries, 0);
        const prior = { ...process.env };
        try {
          Object.assign(process.env, options.env);
          const load = require('jiti').createJiti(__filename, { interopDefault: true, moduleCache: false, fsCache: false });
          const runState = load(path.join(ROOT, 'src/run-state.ts'));
          const incomplete = path.join(options.env.PI_ORCHESTRATOR_RUNS_ROOT, 'orc-incomplete-plan-a');
          fs.mkdirSync(incomplete, { recursive: true });
          fs.writeFileSync(path.join(incomplete, 'phase-0-planA.json'), '{}\n');
          fs.writeFileSync(path.join(incomplete, 'state.json'), 'legacy state without supervision\n');
          const inventory = () => fs.readdirSync(incomplete).map(name => [name, fs.readFileSync(path.join(incomplete, name), 'base64')]);
          const before = inventory();
          assert.deepEqual(runState.listKnownRuns(), ['orc-incomplete-plan-a']);
          load(path.join(ROOT, 'src/index.ts')).default({ registerTool() {}, registerCommand() {} });
          assert.deepEqual(inventory(), before, 'registration preserves incomplete legacy directories');
          const state = runState.RunStateStore.create('orc-l-probe', 'plan-execute-verify', 'L probe', { cwd: owner }, ['plan']);
          assert.ok(state.runDir.startsWith(options.env.PI_ORCHESTRATOR_RUNS_ROOT + path.sep));
          assert.equal(fs.existsSync(path.join(state.runDir, 'state.json')), true);
        } finally {
          for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key];
          Object.assign(process.env, prior);
        }
        seen.push(owner);
        return { code: 0, signal: null, cleanup: 'qualified', pid: 1 }; // simulated interface result only
      },
    } });
    assert.equal(await runner.run(['tests/fixtures/runs-root-isolation-probe.cjs', 'tests/test-round3-defect-l.cjs']), 0);
    assert.equal(seen.length, 2); assert.notEqual(seen[0], seen[1]);
    for (const owner of seen) assert.equal(fs.existsSync(owner), false);
    for (const root of [legacy, next]) { assert.deepEqual(fs.readdirSync(root), ['sentinel']); assert.deepEqual(fs.readFileSync(path.join(root, 'sentinel')), bytes); }
    const refusing = createRunner({ temporary: () => parent, environment, accountant: { launch: async () => ({ code: 0, signal: null, cleanup: 'unqualified' }) } });
    await assert.rejects(refusing.run(['tests/test-round3-defect-l.cjs']), /SETTLEMENT_UNQUALIFIED/);
    assert.ok(fs.readdirSync(parent).some(name => name.startsWith('pi-orchestrator-test-')), 'UNKNOWN evidence is retained');
    assert.equal(records.filter(item => item.kind === 'root-removed').length, 2);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  console.log('PASS round3-l ordinary runner contract: all entries retained, private state, sentinels unchanged, UNKNOWN retained; simulated launch only');
}
module.exports = { run };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
