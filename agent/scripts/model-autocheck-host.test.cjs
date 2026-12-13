'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { command, MODEL, REPO } = require('./model-autocheck-rollout.cjs');
const { baseEnv, makeGit, runHost, loadWindowsConfig, resolveInbox, fixture } = require('./model-autocheck-host.cjs');
const { stageCandidate, smokeInstalled } = require('./model-autocheck.cjs');

const checkout = path.resolve(__dirname, '../..');
const base = fs.readFileSync(path.join(checkout, MODEL));
const rows = bytes => JSON.parse(bytes).providers['openai-codex'].models;
const planted = 'gpt-6.99-planted';
const terra = 'gpt-6.1-local-terra';
const row = id => ({ id, name: 'Planted fixture', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api',
  reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 10000, maxTokens: 100 });
const smoke = ({ definition, provider, expected }) => ({ provider, model: definition.id, text: expected, stopReason: 'stop' });
// This child implements only the expected protocol and never opens a login or a socket.
const fakeRpc = String.raw`
const assert = require('node:assert/strict');
const fs = require('node:fs');
const readline = require('node:readline');
assert.equal(process.cwd(), process.env.PI_CODING_AGENT_DIR);
assert(!fs.existsSync('auth.json'));
assert(process.argv.includes('--offline') && process.argv.includes('--no-tools'));
const provider = 'openai-codex';
const [model] = JSON.parse(fs.readFileSync('models.json')).providers[provider].models;
const send = event => console.log(JSON.stringify(event));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const r = JSON.parse(line);
  const response = data => send({ id: r.id, type: 'response', command: r.type, success: true, data });
  if (r.type === 'set_model') {
    assert.equal(r.provider, provider); assert.equal(r.modelId, model.id); response({ ...model, provider }); return;
  }
  assert.equal(r.type, 'prompt');
  const text = /^Reply with exactly (MODEL-CHECK-[0-9a-f-]+)\.$/.exec(r.message)[1];
  response(); send({ type: 'agent_start' });
  send({ type: 'message_end', message: { role: 'assistant', provider, model: model.id, stopReason: 'stop',
    content: [{ type: 'text', text: __BAD_REPLY__ ? 'wrong' : text }] } });
  send({ type: 'agent_end', willRetry: false }); send({ type: 'agent_settled' });
});`;

async function setup(t, { drift = false, mergeUncertain = false, badSmoke = false, lastMomentBase = false } = {}) {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-host-test-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const dir = name => { const target = path.join(top, name); fs.mkdirSync(target, { recursive: true }); return target; };
  dir('home'); const empty = dir('empty'), seed = dir('seed'), remote = path.join(top, 'remote.git');
  const git = process.env.PINEN_TEST_GIT || 'git';
  const gitleaks = process.env.PINEN_TEST_GITLEAKS || 'gitleaks';
  const env = { ...baseEnv(process.env), HOME: path.join(top, 'home'), USERPROFILE: path.join(top, 'home'),
    APPDATA: dir('appdata'), LOCALAPPDATA: dir('localappdata'), TEMP: top, TMP: top };
  const global = path.join(top, 'empty.gitconfig'); fs.writeFileSync(global, '');
  const execGit = (cwd, args) => command(git, ['-c', `core.hooksPath=${empty}`, '-c', 'core.autocrlf=false', ...args], {
    cwd, env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: global, GIT_ALLOW_PROTOCOL: 'file',
      GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' }, error: 'FIXTURE_GIT',
  }).stdout.toString().trim();
  execGit(seed, ['init', '-b', 'main', `--template=${empty}`]);
  execGit(seed, ['init', '--bare', `--template=${empty}`, remote]);
  for (const rel of [MODEL, ...fixture]) {
    const dst = path.join(seed, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const bytes = fs.readFileSync(path.join(checkout, rel));
    fs.writeFileSync(dst, drift && rel === fixture[0] ? Buffer.concat([bytes, Buffer.from('\n// fixture drift\n')]) : bytes);
  }
  execGit(seed, ['add', '--', 'agent']); execGit(seed, ['commit', '-m', 'Fixture base']);
  execGit(seed, ['push', remote, 'main']);
  const bare = args => execGit(remote, args);
  const main = () => bare(['rev-parse', 'refs/heads/main']);
  const start = main(), steps = [], events = [];
  let head;
  function run(exe, args, options) {
    if (exe === 'fixture-gh') {
      assert(args.includes('github.com'));
      const data = JSON.parse(options.input);
      const method = args[args.indexOf('--method') + 1]; steps.push(method);
      if (method === 'POST') {
        assert(args.includes(`repos/${REPO}/pulls`));
        head = bare(['rev-parse', `refs/heads/${data.head}`]);
        assert.equal(data.base, 'main');
        assert.equal(bare(['diff-tree', '--no-commit-id', '--name-only', '-r', start, head]), MODEL);
        return { stdout: JSON.stringify({ number: 4, state: 'open', head: { sha: head, ref: data.head, repo: { full_name: REPO } },
          base: { ref: 'main', sha: start, repo: { full_name: REPO } } }) };
      }
      assert.equal(method, 'PUT'); assert(args.includes(`repos/${REPO}/pulls/4/merge`)); assert.equal(data.sha, head);
      const tree = bare(['rev-parse', `${head}^{tree}`]);
      const previous = lastMomentBase ? bare(['commit-tree', `${start}^{tree}`, '-p', start, '-m', 'Fixture unrelated base movement']) : start;
      if (lastMomentBase) bare(['update-ref', 'refs/heads/main', previous, start]);
      const sha = bare(['commit-tree', tree, '-p', previous, '-p', head, '-m', 'Fixture PR merge']);
      bare(['update-ref', 'refs/heads/main', sha, previous]);
      if (mergeUncertain) throw Error('GITHUB_PUT');
      return { stdout: JSON.stringify({ merged: true, sha }) };
    }
    if (exe === gitleaks) steps.push(options.error);
    if (exe === process.execPath) steps.push(options.error);
    if (exe === git && args.includes('push')) steps.push('push');
    return command(exe, args, options);
  }
  const cli = path.join(top, 'fixture-cli.cjs');
  fs.writeFileSync(cli, fakeRpc.replace('__BAD_REPLY__', String(badSmoke)));
  const a = { role: 'pc1', file: path.join(dir('pc1/agent'), 'models.json'), state: dir('pc1/state'), inbox: dir('pc1/inbox'), env,
    tools: { git, gitleaks, gh: 'fixture-gh' }, checkout, cli, sharedLogin: dir('unused-fixture-login') };
  const b = { role: 'pc2', file: path.join(dir('pc2/agent'), 'models.json'), state: dir('pc2/state'), inbox: dir('pc2/inbox'), env, tools: { git }, checkout };
  const beforeB = (await stageCandidate(base, [...rows(base), row(terra)], smoke)).bytes;
  fs.writeFileSync(a.file, base); fs.writeFileSync(b.file, beforeB);
  const call = async (pc, action = 'nightly', rename) => runHost(pc, action, { rename, run,
    sink: text => events.push(JSON.parse(text)), createGit: input => makeGit(input, run, { fixtureOrigin: remote }),
    catalogue: () => { assert.equal(pc.role, 'pc1'); return [...rows(base), row(planted)]; },
    smoke: (request, options) => {
      assert.equal(pc.role, 'pc1'); assert.equal(request.definition.id, planted); steps.push('smoke');
      return smokeInstalled(request, { ...options, timeoutMs: 5000 });
    },
  });
  return { a, b, beforeB, call, events, steps, start, main };
}

test('Windows binding check uses an exact machine, physical paths and role-specific keys', { skip: process.platform !== 'win32' }, t => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-bindings-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const local = path.join(home, 'Local'), state = path.join(local, 'piNen', 'model-autocheck');
  fs.mkdirSync(state, { recursive: true });
  fs.mkdirSync(path.join(home, '.pi', 'agent'), { recursive: true });
  fs.mkdirSync(path.join(home, 'projects', 'coordinator', 'inbox'), { recursive: true });
  const system = { USERPROFILE: home, LOCALAPPDATA: local };
  const config = { version: 1, role: 'pc2', machine: os.hostname(), node: fs.realpathSync.native(process.execPath) };
  config.git = path.join(home, 'git.exe');
  fs.writeFileSync(config.git, 'fixture: never executed');
  const write = overrides => fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ ...config, ...overrides }));
  write({});
  const actual = loadWindowsConfig(system);
  assert.deepEqual(actual.tools, { node: config.node, git: config.git });
  assert.equal(actual.inbox, path.join(home, 'projects', 'coordinator', 'inbox'));
  assert.equal(actual.state, state); assert.equal(actual.file, path.join(home, '.pi', 'agent', 'models.json'));
  write({ gh: 'not a consumer binding' }); assert.throws(() => loadWindowsConfig(system), /HOST_CONFIG/);
  write({ machine: '' }); assert.throws(() => loadWindowsConfig(system), /HOST_CONFIG/);
  write({ git: config.node }); assert.throws(() => loadWindowsConfig(system), /HOST_BINARY_BINDING/);
  write({ gitleaks: config.node }); assert.throws(() => loadWindowsConfig(system), /HOST_CONFIG/);
  write({ role: 'pc1', gh: config.git, cli: config.git, sharedLogin: home }); assert.throws(() => loadWindowsConfig(system), /HOST_CONFIG/);
  write({ inbox: home }); assert.equal(loadWindowsConfig(system).inbox, home);
  write({ inbox: path.join(home, 'missing') }); assert.throws(() => loadWindowsConfig(system), /HOST_INBOX_OVERRIDE/);
  const refused = command(process.execPath, [path.join(__dirname, 'model-autocheck-host.cjs'), '--unsupported'], {
    cwd: home, env: { ...baseEnv(process.env), ...system }, allowFailure: true,
  });
  assert.equal(refused.status, 1);
  assert.equal(JSON.parse(refused.stderr).code, 'HOST_MODE');
  write({});
  const mismatched = command(process.execPath, [path.join(__dirname, 'model-autocheck-host.cjs'), '--nightly', 'pc1'], {
    cwd: home, env: { ...baseEnv(process.env), ...system }, allowFailure: true,
  });
  assert.equal(mismatched.status, 1);
  assert.equal(JSON.parse(mismatched.stderr).code, 'HOST_ROLE_MISMATCH');
  const [fyi] = fs.readdirSync(actual.inbox);
  assert.match(fs.readFileSync(path.join(actual.inbox, fyi), 'utf8'), /^FYI: [^\n]+HOST_ROLE_MISMATCH[^\n]+\n$/);
});

test('inbox resolver prefers the first physical default and rejects explicit junctions', t => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-inbox-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const primary = path.join(home, 'coordinator', 'inbox');
  const second = path.join(home, 'projects', 'coordinator', 'inbox');
  assert.throws(() => resolveInbox(home), /HOST_INBOX_UNAVAILABLE/);
  fs.mkdirSync(second, { recursive: true });
  assert.equal(resolveInbox(home), second);
  fs.mkdirSync(path.dirname(primary));
  fs.symlinkSync(second, primary, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(resolveInbox(home), second);
  assert.throws(() => resolveInbox(home, primary), /HOST_INBOX_OVERRIDE/);
  const parentLink = path.join(home, 'parent-link');
  fs.symlinkSync(path.dirname(second), parentLink, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => resolveInbox(home, path.join(parentLink, 'inbox')), /HOST_INBOX_OVERRIDE/);
  fs.unlinkSync(primary);
  fs.mkdirSync(primary);
  assert.equal(resolveInbox(home), primary);
  assert.equal(resolveInbox(home, second), second);
});

test('task dry-run works on Windows without Gitleaks for PC2, not PC1', { skip: process.platform !== 'win32' }, t => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-task-test-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const fallback = path.join(home, 'projects', 'coordinator', 'inbox');
  fs.mkdirSync(fallback, { recursive: true });
  fs.writeFileSync(path.join(home, 'git.exe'), 'path-only fixture; never executed');
  const sys = path.join(process.env.SystemRoot, 'System32');
  const powershell = path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile','-NonInteractive','-File',path.join(__dirname, 'register-model-autocheck.ps1'), '-Role'];
  const env = { ...baseEnv(process.env), USERPROFILE: home, HOME: home, LOCALAPPDATA: home,
    PATHEXT: '.COM;.EXE;.BAT;.CMD', PATH: [home, path.dirname(process.execPath), sys].join(path.delimiter) };
  const options = { cwd: home, env, allowFailure: true };
  const consumer = command(powershell, [...args, 'pc2'], options);
  assert.equal(consumer.status, 0, consumer.stderr.toString());
  const plan = JSON.parse(consumer.stdout);
  assert.equal(plan.role, 'pc2'); assert.equal(plan.inbox, fallback); assert.equal(plan.register, false);
  const custom = path.join(home, 'custom inbox'); fs.mkdirSync(custom);
  const explicit = command(powershell, [...args, 'pc2','-Inbox', custom], options);
  assert.equal(explicit.status, 0, explicit.stderr.toString()); assert.equal(JSON.parse(explicit.stdout).inbox, custom);
  const publisher = command(powershell, [...args, 'pc1'], options);
  assert.equal(publisher.status, 1); assert.match(publisher.stderr.toString(), /gitleaks\.exe/);
  assert(!fs.existsSync(path.join(home, 'piNen')));
});

test('host rehearsal: actual local Git, actual scans/tests, mock PR, both PCs and byte-exact rollback', async t => {
  const { a, b, call, events, steps, beforeB, start, main } = await setup(t);
  assert.equal(await call(a), 0, JSON.stringify(events));
  assert.notEqual(main(), start);
  assert.deepEqual(events.map(e => e.status), ['published', 'applied']);
  assert.deepEqual(events[0].notice, { id: `main:${main()}`, to: 'donald', text: `piNen model list: added ${planted} (PR #4).` });
  const publishedReceipt = fs.readFileSync(path.join(a.state, 'reports', events[0].run, '01.json'));
  assert.deepEqual(JSON.parse(publishedReceipt), events[0]);
  assert(!events[1].notice);
  const fyi = fs.readdirSync(a.inbox);
  assert.equal(fyi.length, 1);
  assert.match(fs.readFileSync(path.join(a.inbox, fyi[0]), 'utf8'), /^FYI: Nightly model check PC1 applied [^\n]+ \(piNen PR #4\)\.\n$/);
  assert.deepEqual(steps, ['smoke', 'CANDIDATE_GITLEAKS', 'DIFF_GITLEAKS', 'FOCUSED_TESTS', 'push', 'POST', 'PUT', 'MODEL_LIST_GITLEAKS', 'MODEL_LIST_GITLEAKS']);
  const released = fs.readFileSync(a.file);
  assert.equal(rows(released).at(-1).id, planted);
  const afterPublish = steps.length;
  assert.equal(await call(a), 0);
  assert.equal(events.at(-1).status, 'no-change');
  assert.equal(steps.length, afterPublish);
  const badB = JSON.parse(beforeB);
  badB.providers.zai.apiKey = 'pretend-inline-fixture';
  fs.writeFileSync(b.file, JSON.stringify(badB, null, 2));
  assert.equal(await call(b), 1);
  assert.equal(events.at(-1).code, 'CONSUMER_INLINE_AUTH');
  assert(!fs.existsSync(`${b.file}.prev`));
  fs.writeFileSync(b.file, beforeB);
  const lock = () => { throw Object.assign(Error('test lock'), { code: 'EPERM' }); };
  assert.equal(await call(b, 'nightly', lock), 2);
  assert.deepEqual(fs.readFileSync(b.file), beforeB);
  assert.equal(await call(b), 0);
  assert.deepEqual(rows(fs.readFileSync(b.file)).slice(-2).map(x => x.id), [terra, planted]);
  assert.equal(await call(a, 'rollback', lock), 2);
  assert.deepEqual(fs.readFileSync(a.file), released);
  for (const [pc, before] of [[a, base], [b, beforeB]]) {
    assert.deepEqual(fs.readFileSync(`${pc.file}.prev`), before);
    assert.equal(await call(pc, 'rollback'), 0);
    assert.deepEqual(fs.readFileSync(pc.file), before);
    assert.equal(await call(pc), 0);
    assert.equal(events.at(-1).status, 'rollback-hold');
    assert(!fs.readdirSync(pc.state).some(n => n.startsWith('night-') || n === 'active.lock'));
  }
  assert.deepEqual(steps.slice(afterPublish), ['MODEL_LIST_GITLEAKS', 'MODEL_LIST_GITLEAKS']); // PC1 rollback attempts only.
});

test('host refuses stale lock or focused input drift before any publication or local write', async t => {
  const { a, call, events, steps, start, main } = await setup(t, { drift: true });
  const lock = path.join(a.state, 'active.lock'); fs.writeFileSync(lock, 'unknown owner');
  assert.equal(await call(a), 1); assert.equal(events.at(-1).code, 'HOST_LOCK_PRESENT');
  assert.deepEqual(steps, []); assert.equal(fs.readFileSync(lock, 'utf8'), 'unknown owner');
  fs.unlinkSync(lock); // Fixture only.
  assert.equal(await call(a), 1); assert.equal(events.at(-1).code, 'FOCUSED_INPUT_DRIFT');
  assert.deepEqual(steps, ['smoke', 'CANDIDATE_GITLEAKS', 'DIFF_GITLEAKS']);
  assert.equal(main(), start); assert.deepEqual(fs.readFileSync(a.file), base);
});

test('wrong RPC reply produces a General notice intent and leaves both targets unchanged', async t => {
  const { a, call, events, steps, start, main } = await setup(t, { badSmoke: true });
  assert.equal(await call(a), 1, JSON.stringify(events));
  assert.deepEqual(steps, ['smoke']);
  assert.equal(main(), start); assert.deepEqual(fs.readFileSync(a.file), base);
  assert.equal(events.length, 1);
  const [failure] = events;
  assert.equal(failure.code, `SMOKE_WRONG_REPLY:${planted}`);
  assert.deepEqual(failure.notice, { id: `${failure.run}:1`, to: 'general', text: `Nightly model check PC1 failed: ${failure.code}.` });
  const [fyi] = fs.readdirSync(a.inbox);
  assert.match(fs.readFileSync(path.join(a.inbox, fyi), 'utf8'), /^FYI: [^\n]+SMOKE_WRONG_REPLY:gpt-6\.99-planted[^\n]+General:[^\n]+\n$/);
});

test('host records an uncertain merge and does not replay an already-completed remote mutation', async t => {
  const { a, call, events, steps, start, main } = await setup(t, { mergeUncertain: true });
  assert.equal(await call(a), 1, JSON.stringify(events));
  assert.equal(events.at(-1).code, 'GITHUB_PUT'); assert.notEqual(main(), start);
  assert.equal(await call(a), 1); assert.equal(events.at(-1).code, 'PRIOR_PUBLICATION_UNCONFIRMED');
  assert.deepEqual(steps, ['smoke', 'CANDIDATE_GITLEAKS', 'DIFF_GITLEAKS', 'FOCUSED_TESTS', 'push', 'POST', 'PUT']);
  assert.deepEqual(fs.readFileSync(a.file), base);
});

test('a merge with unexpected parents never acquires a publication receipt or locally applies', async t => {
  const { a, call, events, steps, start, main } = await setup(t, { lastMomentBase: true });
  assert.equal(await call(a), 1, JSON.stringify(events));
  assert.notEqual(main(), start);
  assert.deepEqual(events.map(e => [e.status, e.code]), [['failed', 'PUBLISH_MERGE_PARENTS']]);
  assert.deepEqual(steps.slice(-3), ['push','POST','PUT']);
  assert.deepEqual(fs.readFileSync(a.file), base);
});
