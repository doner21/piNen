'use strict';
const t = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { localModelList, publisher, nightly, command, ORIGIN, REPO, MODEL } = require('./model-autocheck-rollout.cjs');
const { additionsFromRelease, stageCandidate } = require('./model-autocheck.cjs');
const PROVIDER = 'openai-codex';
const base = fs.readFileSync(path.join(__dirname, '..', 'models.json'));
const rows = b => JSON.parse(b).providers[PROVIDER].models;
let id = 'gpt-6.99-planted';
while (rows(base).some(model => model.id === id)) id += 'x';
const row = name => ({ id: name, name: 'Fixture', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api',
  reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 10000, maxTokens: 100 });
const catalogue = [...rows(base).slice(1).map(({ id }) => ({ id })), row(id)];
const smoke = ({ definition, provider, expected }) => ({ provider, model: definition.id, text: expected, stopReason: 'stop' });
const scratch = test => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-rollout-fixture-')));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const dirIn = (root, name) => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir; };
const file = dir => path.join(dir, 'models.json');

t.test('planted nightly addition traverses real Git objects, one mock PR/merge, both local copies and exact rollback', async test => {
  const root = scratch(test), seed = dirIn(root, 'seed'), remote = path.join(root, 'remote.git'), journal = dirIn(root, 'journal');
  const empty = dirIn(root, 'empty'), config = path.join(root, 'empty.gitconfig');
  fs.writeFileSync(config, '');
  const env = Object.fromEntries(['SystemRoot','WINDIR','COMSPEC','PATH','TEMP','TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME: empty, USERPROFILE: empty, APPDATA: empty, LOCALAPPDATA: empty,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid', GIT_INDEX_FILE: path.join(root, 'test-index') });
  const git = (args, input) => command(process.env.PINEN_TEST_GIT || 'git',
    ['-c',`core.hooksPath=${empty}`,'-c','core.autocrlf=false', ...args.map(x => x === ORIGIN ? remote : x)], { cwd: seed, env, input }).stdout;
  git(['init','-b','main',`--template=${empty}`]); git(['init','--bare',`--template=${empty}`,remote]);
  dirIn(seed, 'agent'); fs.writeFileSync(path.join(seed, MODEL), base);
  git(['add',MODEL]); git(['commit','-m','Fixture base']); git(['push',remote,'main']);
  const steps = [];
  let head;
  const source = publisher({ git, state: journal, gates(baseId, bytes, diff) {
    steps.push('gates');
    assert.equal(git(['show',`${baseId}:${MODEL}`]).compare(base), 0);
    assert(rows(bytes).some(r => r.id === id));
    assert(diff.includes(Buffer.from(`+          "id": "${id}"`)));
  }, api(method, resource, data) {
    steps.push(method);
    if (method === 'POST') {
      assert.match(data.head, /^bot\/nightly-models-/);
      assert.equal(data.base, 'main');
      head = git([`--git-dir=${remote}`,'rev-parse',`refs/heads/${data.head}`]).toString().trim();
      return { number: 7, state: 'open', head: { sha: head, ref: data.head, repo: { full_name: REPO } },
        base: { ref: 'main', sha: git([`--git-dir=${remote}`,'rev-parse','refs/heads/main']).toString().trim(), repo: { full_name: REPO } } };
    }
    assert.equal(method, 'PUT'); assert.equal(data.sha, head); assert(resource.endsWith('/7/merge'));
    const bare = args => git([`--git-dir=${remote}`, ...args]).toString().trim();
    const baseId = bare(['rev-parse','refs/heads/main']);
    const tree = bare(['rev-parse',`${head}^{tree}`]);
    const sha = bare(['commit-tree',tree,'-p',baseId,'-p',head,'-m','Fixture merge']);
    bare(['update-ref','refs/heads/main',sha,baseId]);
    return { merged: true, sha };
  } });
  const a = dirIn(root, 'pc1'), b = dirIn(root, 'pc2');
  let locked = true;
  const localExtra = row('gpt-6.1-local-terra');
  // Produce PC2's separate current bytes as part of the fixture.
  const stagedLocal = await stageCandidate(base, [...rows(base), localExtra], smoke);
  fs.writeFileSync(file(a), base); fs.writeFileSync(file(b), stagedLocal.bytes);
  const local = (dir, role) => localModelList({ file: file(dir), state: dirIn(dir, 'state'), check() {}, rename(from, to) {
    if (role === 'pc2' && locked) throw Object.assign(Error('fixture lock'), { code: 'EPERM' });
    fs.renameSync(from, to);
  } });
  const pc1 = local(a, 'pc1'), pc2 = local(b, 'pc2'), events = [];
  await nightly({ role: 'pc1', source, local: pc1, catalogue: () => catalogue, smoke, emit: e => events.push(e) });
  assert.deepEqual(steps, ['gates','POST','PUT']);
  assert.deepEqual(events.map(e => e.status), ['public-absence','published','applied']);
  const published = source.snapshot().bytes;
  assert.deepEqual(fs.readFileSync(file(a)), published);
  const pollPc2 = () => nightly({ role: 'pc2', source, local: pc2, catalogue: () => assert.fail('consumer cannot publish'),
    smoke: () => assert.fail('consumer cannot call a model'), emit: e => events.push(e) });
  await pollPc2(); assert.equal(events.at(-1).status, 'deferred-file-locked');
  assert.deepEqual(fs.readFileSync(file(b)), stagedLocal.bytes);
  locked = false;
  await pollPc2(); assert.equal(events.at(-1).status, 'applied');
  const combined = fs.readFileSync(file(b));
  assert.deepEqual(rows(combined).slice(-2), [localExtra, row(id)]);
  assert.equal(pc2.rollback().status, 'rolled-back');
  assert.deepEqual(fs.readFileSync(file(b)), stagedLocal.bytes);
  await pollPc2(); assert.equal(events.at(-1).status, 'rollback-hold');
  assert.equal(pc1.rollback().status, 'rolled-back'); assert.deepEqual(fs.readFileSync(file(a)), base);
  assert.deepEqual(steps, ['gates','POST','PUT']);
});

t.test('locked rename, base drift and secret scan refusal do not overwrite the target', async test => {
  const root = scratch(test), live = file(root), state = dirIn(root, 'state');
  const stage = await stageCandidate(base, catalogue, smoke);
  const release = stage.bytes;
  fs.writeFileSync(live, base);
  const block = () => { throw Object.assign(Error('locked'), { code: 'EBUSY' }); };
  const guard = localModelList({ file: live, state, check() {}, rename: block });
  assert.equal(guard.apply(release).status, 'deferred-file-locked');
  assert.deepEqual(fs.readFileSync(live), base);
  const refuse = localModelList({ file: live, state, check() { throw Error('FIXTURE_SCAN_REFUSED'); } });
  assert.throws(() => refuse.apply(release), /FIXTURE_SCAN_REFUSED/);
  assert.deepEqual(fs.readFileSync(live), base);
  const changed = Buffer.concat([base, Buffer.from('\n')]);
  const drift = localModelList({ file: live, state, check() { fs.writeFileSync(live, changed); } });
  assert.equal(drift.apply(release).status, 'deferred-base-changed');
  assert.deepEqual(fs.readFileSync(live), changed);
  assert(!fs.existsSync(`${live}.prev`));
  fs.writeFileSync(live, base);
  const open = localModelList({ file: live, state, check() {} });
  assert.equal(open.apply(release).status, 'applied');
  assert.deepEqual(fs.readFileSync(`${live}.prev`), base);
  assert.equal(guard.rollback().status, 'deferred-file-locked');
  assert.deepEqual(fs.readFileSync(live), release);
  const intervening = Buffer.concat([fs.readFileSync(live), Buffer.from('\n')]);
  fs.writeFileSync(live, intervening);
  assert.equal(open.rollback().status, 'deferred-base-changed');
  assert.deepEqual(fs.readFileSync(live), intervening);
  assert.deepEqual(additionsFromRelease(intervening, release).bytes, intervening);
});
