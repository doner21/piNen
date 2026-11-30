'use strict';
// ONE no-argv, built-in-only regression. No SDK, network, copied repositories,
// mocked Git, custom launcher or child observer. All Git uses production transport.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { physical } = require('../../../extensions/lib/runtime-freshness.cjs');
const { acceptComposition } = require('../../../extensions/lib/l2-request-binding.cjs');
const { gitFilesAsync } = require('../scripts/freeze-inputs.cjs');

let stage = 'SCRATCH_ADMISSION';
const started = performance.now();
async function main() {
  assert.equal(process.argv.length, 2);
  // Use shorter new sibling paths inside this operation's admitted scratch:
  // nested test-output/launchId paths exceed Windows Git's pack filename limit.
  // Repositories are NEVER beneath production transport's os.tmpdir().
  const runnerTemp = physical(os.tmpdir());
  assert.equal(path.basename(runnerTemp), 'temp');
  const runnerOutput = physical(path.dirname(runnerTemp));
  const invocation = physical(path.dirname(path.dirname(runnerOutput)));
  assert.equal(path.basename(path.dirname(runnerOutput)), 'test-output');
  assert.equal(path.basename(runnerOutput), path.basename(invocation));
  const transportTemp = fs.mkdtempSync(path.join(invocation, 'i5-temp-'));
  physical(transportTemp);
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = transportTemp;
  assert.equal(physical(os.tmpdir()), transportTemp);
  const workspace = physical(path.resolve(__dirname, '../../../..'));
  const overlaps = (a, b) => {
    const r = path.relative(a, b);
    return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
  };
  assert.ok(!overlaps(workspace, invocation) && !overlaps(invocation, workspace));
  const fixtures = fs.mkdtempSync(path.join(invocation, 'i5-repos-'));
  physical(fixtures);
  assert.ok(!overlaps(transportTemp, fixtures) && !overlaps(fixtures, transportTemp));
  const { inspectSetup } = await import(pathToFileURL(path.join(__dirname, '../scripts/setup-check.mjs')).href);
  const operations = [];
  async function git(root, args, input, expectedFailure = false) {
    let result;
    try {
      result = await gitFilesAsync(root, args, input);
    } catch (error) {
      assert.ok(expectedFailure, 'fixture Git must succeed');
      result = { completion: error.gitTransport };
    }
    const c = result.completion;
    assert.ok(c && Number.isInteger(c.pid) && c.pid > 0);
    assert.equal(c.error, null);
    assert.equal(c.signal, null);
    assert.equal(c.wholeClosure, 'not-assessed');
    assert.equal(expectedFailure ? c.status !== 0 : c.status === 0, true);
    operations.push(c);
    return result.stdout ? fs.readFileSync(result.stdout, 'utf8').trim() : undefined;
  }
  async function init(name) {
    const root = path.join(fixtures, name);
    fs.mkdirSync(root);
    physical(root);
    await git(root, ['init', '--template=', '--initial-branch=main']);
    return root;
  }
  const oid = value => { assert.match(value, /^[a-f0-9]{40,64}$/); return value; };
  stage = 'SYNTHETIC_FIXTURES';
  const donor = await init('donor');
  const tree = oid(await git(donor, ['mktree'], Buffer.alloc(0)));
  const commitArgs = ['-c', 'user.name=Item5 Fixture', '-c', 'user.email=item5@example.invalid', 'commit-tree', tree];
  const parent = oid(await git(donor, commitArgs, Buffer.from('synthetic parent\n')));
  const tip = oid(await git(donor, [...commitArgs, '-p', parent], Buffer.from('synthetic tip\n')));
  await git(donor, ['update-ref', 'refs/heads/main', tip]);
  const borrower = await init('borrower');
  const alternate = path.join(borrower, '.git/objects/info/alternates');
  fs.writeFileSync(alternate, path.join(donor, '.git/objects').replaceAll('\\', '/') + '\n', { flag: 'wx' });
  await git(borrower, ['update-ref', 'refs/heads/main', tip]);
  const borrowerRef = path.join(borrower, '.git/refs/heads/main');
  const originalHead = fs.readFileSync(path.join(borrower, '.git/HEAD'));
  const originalRef = fs.readFileSync(borrowerRef);
  const shallow = await init('shallow');
  // Only the tip and its empty tree are local; parent really is unavailable.
  assert.equal(oid(await git(shallow, ['mktree'], Buffer.alloc(0))), tree);
  const tipBytes = await git(donor, ['cat-file', 'commit', tip]);
  assert.equal(oid(await git(shallow, ['hash-object', '-t', 'commit', '-w', '--stdin'], Buffer.from(tipBytes + '\n'))), tip);
  fs.writeFileSync(path.join(shallow, '.git/shallow'), tip + '\n', { flag: 'wx' });
  await git(shallow, ['update-ref', 'refs/heads/main', tip]);
  await git(shallow, ['cat-file', '-e', parent], undefined, true);
  assert.equal(await git(shallow, ['rev-parse', '--is-shallow-repository']), 'true');

  function snapshot(root) {
    const rows = [];
    function visit(dir) {
      for (const name of fs.readdirSync(dir).sort()) {
        const file = path.join(dir, name), stat = fs.lstatSync(file);
        assert.ok(!stat.isSymbolicLink());
        if (stat.isDirectory()) visit(file);
        else {
          assert.ok(stat.isFile() && stat.nlink === 1);
          rows.push([path.relative(root, file), createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);
        }
      }
    }
    visit(root);
    return rows;
  }
  // All request/collector/path checks are real. Only unrelated model metadata,
  // runtime/tool/shared admission are finite inert seams (no service/SDK load).
  const seams = {
    model: (_value, id) => ({ id }),
    resolveRuntime: () => ({ packageRoot: fixtures, cli: path.join(fixtures, 'inert-cli') }),
    outerEnvironment: () => ({}),
    admitPreparationNode: () => undefined,
    probeTool: name => ({ name, inert: true }),
    selection: async () => fixtures,
    validateInstallations: async () => undefined,
    sharedPreflight: async () => fixtures,
  };
  const observations = [];
  async function inspect(label, sourceRoot, cwd) {
    const before = snapshot(path.join(donor, '.git'));
    const helpers = ['coder', 'reviewer'].map(agent => ({ agent, provider: 'openai-codex', model: agent === 'coder' ? 'gpt-6.1-sol' : 'gpt-6-astra', thinkingLevel: 'high' }));
    const request = { level: 2, task: 'Synthetic offline HEAD availability only.', sourceRoot, cwd,
      writeSet: ['synthetic-output.txt'], evidenceRoots: [], requestedHelpers: helpers,
      compositionIntent: acceptComposition(helpers, 2), publicModels: [{ id: 'gpt-6-astra' }, { id: 'gpt-6.1-sol' }] };
    // Crucially: no collector, gitFiles or readGitOutput substitution.
    const { collector } = await inspectSetup(request, fixtures, seams);
    assert.deepEqual(snapshot(path.join(donor, '.git')), before, 'setup cannot mutate donor refs/config/objects');
    const report = collector.report();
    for (const row of report.checks.filter(row => !row.id.startsWith('git.'))) {
      assert.ok(['ok', 'not-applicable'].includes(row.status), 'unrelated setup checks must succeed');
    }
    const bytes = JSON.stringify(report);
    assert.ok(Buffer.byteLength(bytes) < 16384);
    assert.ok(!bytes.includes(fixtures) && !bytes.includes(tip) && !bytes.includes('fatal:') && !bytes.includes('error:'));
    assert.equal(report.modelRequests, 0);
    assert.ok(Number.isFinite(report.elapsedMs) && report.elapsedMs >= 0);
    const observation = { label, report, source: collector.values.get('git.source'), workspace: collector.values.get('git.workspace') };
    observations.push(observation);
    return observation;
  }
  function healthy(observation) {
    assert.equal(observation.report.status, 'ready');
    for (const id of ['source', 'workspace']) {
      assert.deepEqual(observation[id], { revision: tip, closure: 'transport-child-only' });
      assert.equal(observation.report.checks.find(row => row.id === 'git.' + id).status, 'ok');
    }
  }
  stage = 'HEALTHY_ORDINARY_ALTERNATE';
  healthy(await inspect('ordinary', donor, donor));
  healthy(await inspect('alternate', donor, borrower));

  stage = 'HEALTHY_PACKED_SHALLOW';
  // Repack ONLY our tiny synthetic donor, never any owner/source repository.
  await git(donor, ['repack', '-a', '-d']);
  assert.ok(fs.readdirSync(path.join(donor, '.git/objects/pack')).some(name => name.endsWith('.pack')));
  // repack retains recent loose objects; delete just these known synthetic
  // duplicates so the packed control cannot accidentally use a loose tip.
  for (const id of [tree, parent, tip]) {
    const loose = path.join(donor, '.git/objects', id.slice(0, 2), id.slice(2));
    if (fs.existsSync(loose)) fs.unlinkSync(loose);
  }
  healthy(await inspect('packed-alternate', borrower, donor));
  healthy(await inspect('shallow-tip', shallow, borrower));

  stage = 'BROKEN_ALTERNATE_FIXTURE';
  fs.writeFileSync(alternate, path.join(fixtures, 'absent-object-store').replaceAll('\\', '/') + '\n');
  assert.deepEqual(fs.readFileSync(path.join(borrower, '.git/HEAD')), originalHead);
  assert.deepEqual(fs.readFileSync(borrowerRef), originalRef);
  assert.equal(await git(borrower, ['rev-parse', '--verify', 'HEAD']), tip, 'hex ref survives broken backing store');
  await git(borrower, ['cat-file', '-e', tip], undefined, true);
  const badWorkspace = await inspect('unavailable-workspace', donor, borrower);
  const badSource = await inspect('unavailable-source', borrower, donor);
  const bothBad = await inspect('unavailable-both', borrower, borrower);
  // Verify successful independent observations BEFORE intended causal RED.
  assert.deepEqual(badWorkspace.source, { revision: tip, closure: 'transport-child-only' });
  assert.deepEqual(badSource.workspace, { revision: tip, closure: 'transport-child-only' });
  assert.deepEqual(fs.readFileSync(borrowerRef), originalRef);
  assert.deepEqual(fs.readFileSync(path.join(borrower, '.git/HEAD')), originalHead);

  // Inventory every production Git operation from this invocation, including
  // inspectSetup's unwrapped transport calls. Never query processes. The outer
  // existing creation-bound observer/parent alone assess descendants/launch.
  const transportRows = fs.readdirSync(transportTemp).filter(name => name.startsWith('coordinator-git-')).map(name => {
    const dir = path.join(transportTemp, name);
    const c = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
    assert.equal(c.evidenceDirectory, dir);
    assert.ok(Number.isInteger(c.pid) && c.pid > 0);
    assert.equal(c.error, null);
    assert.equal(c.signal, null);
    assert.ok(Number.isInteger(c.status) && c.status >= 0);
    assert.equal(c.wholeClosure, 'not-assessed');
    for (const stream of ['stdout', 'stderr']) assert.equal(c[stream + 'Bytes'], fs.statSync(path.join(dir, stream)).size);
    assert.equal(fs.statSync(path.join(dir, 'spawn-error.json')).size, 0);
    return c;
  });
  assert.equal(transportRows.length, operations.length + observations.length * 2);
  fs.writeFileSync(path.join(fixtures, 'observations.json'), JSON.stringify({ schemaVersion: 1, observations, transportRows, elapsedMs: performance.now() - started }) + '\n', { flag: 'wx' });
  console.log('CONTROLS_OK ordinary alternate packed shallow; unchanged donor; independent observations; all direct Git closures retained');
  stage = 'CAUSAL_UNAVAILABLE_COMMIT_REFUSAL';
  for (const [observation, failed] of [[badWorkspace, ['workspace']], [badSource, ['source']], [bothBad, ['source', 'workspace']]]) {
    for (const id of failed) {
      assert.equal(observation.report.checks.find(row => row.id === 'git.' + id).status, 'error', 'setup must refuse unavailable HEAD commit, not accept retained hex ref');
      assert.equal(observation[id], undefined);
      assert.equal(observation.report.checks.find(row => row.id === 'git.' + id).code, 'SETUP_CHECK_REFUSED');
    }
    assert.equal(observation.report.status, 'refused');
  }
  console.log('PASS item5 HEAD commit availability; no full-history completeness or whole-launch closure claim');
}
main().catch(() => {
  // No raw Git streams, exception text, environment or fixture paths published.
  const error = new Error('ITEM5_' + stage);
  error.stack = 'ITEM5_' + stage;
  throw error; // Natural Node failure; no process exit, signal or cancellation.
});
