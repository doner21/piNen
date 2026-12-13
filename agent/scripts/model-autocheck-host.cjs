'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { command, physicalDirectory, readRegular, putNew, writeAtomic, localModelList, publisher, nightly, ORIGIN, REPO, MODEL } = require('./model-autocheck-rollout.cjs');
const { readPublicCatalogue, smokeInstalled } = require('./model-autocheck.cjs');
const fail = code => { throw Error(code); };
const root = path.resolve(__dirname, '../..');
const suite = ['model-autocheck.test.cjs', 'model-policy.test.cjs', 'model-autocheck-rollout.test.cjs'].map(name => `agent/scripts/${name}`);
const fixture = Object.freeze([...suite, 'agent/scripts/model-autocheck.cjs', 'agent/scripts/model-autocheck-rollout.cjs',
  'agent/extensions/lib/model-policy.cjs', 'agent/extensions/lib/model-routes.cjs', 'agent/model-router.json',
  'agent/agents/planner.json', 'agent/agents/reviewer.json']);
const baseEnv = source => Object.fromEntries(['SystemRoot','WINDIR','LOCALAPPDATA','APPDATA','USERPROFILE','HOME','COMSPEC','TEMP','TMP','PATH']
  .filter(key => source[key]).map(key => [key, source[key]]));
const newDir = (parent, name) => physicalDirectory(fs.mkdirSync(path.join(parent, name), { mode: 0o700 }) ?? path.join(parent, name));
function ownedDir(parent, name) {
  try { return newDir(parent, name); }
  catch (e) { if (e.code !== 'EEXIST') throw e; return physicalDirectory(path.join(parent, name)); }
}
function scratch(parent, op) {
  const dir = newDir(parent, `night-${randomUUID()}`);
  return Promise.resolve().then(() => op(dir)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}
function locked(state, op) {
  const file = path.join(state, 'active.lock');
  try { putNew(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }) + '\n'); }
  catch (e) { if (e.code === 'EEXIST') fail('HOST_LOCK_PRESENT'); throw e; }
  return Promise.resolve().then(op).finally(() => fs.unlinkSync(file));
}
function exe(abs, name, dev = false) {
  if (typeof abs !== 'string' || !path.isAbsolute(abs) || path.resolve(abs) !== abs ||
      fs.realpathSync.native(abs) !== abs || !fs.lstatSync(abs).isFile() ||
      path.basename(abs).toLowerCase() !== `${name}${dev ? '' : '.exe'}`) fail('HOST_BINARY_BINDING');
  return abs;
}
const quoteSh = text => `'${text.replace(/'/g, `'"'"'`)}'`;
function makeGit({ dir, tools, role, env }, run = command, { fixtureOrigin } = {}) {
  const test = fixtureOrigin !== undefined;
  if (test) physicalDirectory(fixtureOrigin);
  const bare = path.join(dir, 'objects.git');
  const empty = newDir(dir, 'empty');
  const emptyConfig = path.join(dir, 'empty.gitconfig');
  putNew(emptyConfig, '');
  const gitEnv = { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyConfig, GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_ALLOW_PROTOCOL: test ? 'file' : 'https', GIT_ATTR_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'piNen nightly model check', GIT_AUTHOR_EMAIL: 'pinen-nightly@users.noreply.github.com',
    GIT_COMMITTER_NAME: 'piNen nightly model check', GIT_COMMITTER_EMAIL: 'pinen-nightly@users.noreply.github.com',
    GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' };
  const cfg = ['-c',`core.hooksPath=${empty}`,'-c','core.autocrlf=false','-c','http.followRedirects=false',
    '-c','credential.helper=','-c','maintenance.auto=false','-c','gc.auto=0'];
  const init = ['init','--bare','--object-format=sha1',`--template=${empty}`,bare];
  run(tools.git, [...cfg, ...init], { cwd: dir, env: gitEnv, error: 'GIT_INIT' });
  const allowed = new Set(['fetch','rev-parse','ls-tree','show','hash-object','read-tree','update-index','write-tree','commit-tree','diff-tree','diff','cat-file','push']);
  return (args, input) => {
    const action = args[0];
    if (!allowed.has(action) || (role !== 'pc1' && !['fetch','rev-parse','ls-tree','show'].includes(action))) fail('GIT_OPERATION_REFUSED');
    if (action === 'fetch' && (args.length !== 5 || args[1] !== '--no-tags' || args[2] !== '--no-recurse-submodules' || args[3] !== ORIGIN || args[4] !== 'refs/heads/main')) fail('GIT_ORIGIN_REFUSED');
    if (action === 'push' && (args.length !== 3 || args[1] !== ORIGIN || !/^[0-9a-f]{40}:refs\/heads\/bot\/nightly-models-[0-9a-f-]{36}$/.test(args[2]))) fail('GIT_ORIGIN_REFUSED');
    const auth = action === 'push' && !test ? ['-c', `credential.https://github.com.helper=!${quoteSh(tools.gh.replace(/\\/g, '/'))} auth git-credential`] : [];
    const bound = test ? args.map(x => x === ORIGIN ? fixtureOrigin : x) : args;
    const actual = action === 'fetch' ? [action,'--depth=1',...bound.slice(1)] : bound;
    return run(tools.git, [...cfg, ...auth, `--git-dir=${bare}`, ...actual], {
      cwd: dir, env: gitEnv, input, timeout: 90_000, error: `GIT_${action.toUpperCase().replace('-', '_')}`,
    }).stdout;
  };
}
function makeApi({ dir, tools, role, env }, run = command) {
  return (method, endpoint, data) => {
    const prefix = `repos/${REPO}/pulls`;
    if (role !== 'pc1' || !(method === 'POST' && endpoint === prefix ||
        method === 'PUT' && endpoint.startsWith(prefix + '/') && /^[1-9][0-9]*\/merge$/.test(endpoint.slice(prefix.length + 1)))) {
      fail('GITHUB_OPERATION_REFUSED');
    }
    const r = run(tools.gh, ['api','--hostname','github.com','--method',method,'-H','Accept: application/vnd.github+json',
      '-H','X-GitHub-Api-Version: 2022-11-28',endpoint,'--input','-'], {
      cwd: dir, env: { ...env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' },
      input: JSON.stringify(data), timeout: 45_000, error: `GITHUB_${method}`,
    });
    try { return JSON.parse(r.stdout); } catch { fail('GITHUB_RESPONSE'); }
  };
}
function scanner({ tools, env, dir }, run = command) {
  const config = path.join(dir, 'scanner.toml'), ignore = path.join(dir, 'empty.gitleaksignore');
  putNew(config, 'title = "Nightly Codex model bytes"\n[extend]\nuseDefault = true\n');
  putNew(ignore, '');
  return (bytes, error = 'MODEL_LIST_GITLEAKS') => run(tools.gitleaks, ['stdin','--config',config,
    '--gitleaks-ignore-path',ignore,'--ignore-gitleaks-allow','--redact=100','--no-banner'], { cwd: dir, env, input: bytes, error });
}
// PC2 never publishes. Refuse copying inline credentials into its rollback files
// without requiring a scanner or opening any credential store. This is a local
// model-config guard, not a replacement for PC1's Gitleaks release gates.
function checkConsumerModels(bytes) {
  const publicDummy = /^(?:ds4|dummy|llama|local|no-key|none|not-needed|not-required|ollama)$/;
  const envRef = /^(?:\$[A-Z][A-Z0-9_]*|\$\{[A-Z][A-Z0-9_]*\}|[A-Z][A-Z0-9_]*_API_KEY)$/;
  let modelList;
  try { modelList = JSON.parse(bytes); } catch { fail('CONSUMER_MODEL_LIST_JSON'); }
  if (!modelList || typeof modelList !== 'object' || Array.isArray(modelList)) fail('CONSUMER_MODEL_LIST_JSON');
  const pending = [modelList];
  while (pending.length) {
    for (const [key, value] of Object.entries(pending.pop())) {
      const normalized = key.toLowerCase().replace(/[-_]/g, '');
      if (normalized === 'apikey') {
        if (typeof value !== 'string' || !(publicDummy.test(value) || envRef.test(value))) fail('CONSUMER_INLINE_AUTH');
      } else if (/^(?:headers|auth|authorization|credential[s]?|password|secret|token|accesstoken|refreshtoken|clientsecret|cookie[s]?)$/.test(normalized) ||
          (normalized === 'authheader' && typeof value !== 'boolean')) fail('CONSUMER_INLINE_AUTH');
      if (normalized === 'baseurl' && typeof value === 'string') {
        try {
          const url = new URL(value);
          if (url.username || url.password || url.search || url.hash) fail('CONSUMER_INLINE_AUTH');
        } catch { fail('CONSUMER_INLINE_AUTH'); }
      }
      if (value && typeof value === 'object') pending.push(value);
    }
  }
}
// Use the local reviewed bytes, not executable contents from a fetched commit.
// Require the matching Git blobs (accept conventional CRLF checkout conversion).
function focusedGate({ dir, env, tools, git, scan, checkout = root }, run = command) {
  return (base, bytes, diff) => {
    if (!/^[0-9a-f]{40}$/.test(base)) fail('FOCUSED_BASE_ID');
    scan(bytes, 'CANDIDATE_GITLEAKS'); scan(diff, 'DIFF_GITLEAKS');
    const stage = newDir(dir, `gate-${randomUUID()}`);
    for (const rel of fixture) {
      const local = readRegular(path.join(checkout, rel));
      const gitBytes = git(['show', `${base}:${rel}`]);
      if (!local.equals(gitBytes) && !Buffer.from(local.toString('utf8').replace(/\r\n/g, '\n')).equals(gitBytes)) fail('FOCUSED_INPUT_DRIFT');
      const target = path.join(stage, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      putNew(target, local);
    }
    putNew(path.join(stage, MODEL), bytes);
    run(process.execPath, ['--test', ...suite], { cwd: stage, env: { ...env, PINEN_TEST_GIT: tools.git },
      timeout: 120_000, error: 'FOCUSED_TESTS' });
  };
}
function eventSink(state, role, action, sink) {
  const reports = ownedDir(physicalDirectory(state), 'reports');
  const run = `run-${randomUUID()}`;
  const runDir = newDir(reports, run);
  let sequence = 0;
  return event => {
    const { notice, ...body } = event;
    const report = JSON.stringify({ schema: 1, role, action, run, sequence: ++sequence, at: new Date().toISOString(),
      ...body, ...(notice && { notice: { ...notice, id: notice.id ?? `${run}:${sequence}` } }) });
    writeAtomic(path.join(runDir, `${String(sequence).padStart(2, '0')}.json`), report + '\n');
    sink(report);
  };
}
// Non-secret handoff intent only. No local file or printed line is a delivery receipt.
function noticeFor(event, role) {
  if (event.status === 'published') return { id: `main:${event.sha}`, to: 'donald',
    text: `piNen model list: added ${event.add.join(', ')} (PR #${event.pr}).` };
  if (event.status === 'failed') return { to: 'general', text: `Nightly model check ${role.toUpperCase()} failed: ${event.code}.` };
  if (event.status === 'public-absence') return { to: 'general',
    text: `Nightly model check ${role.toUpperCase()}: ${event.models.length} public catalogue omission(s); unchanged. See report.` };
  return undefined;
}
function safeCode(e) {
  const text = e?.message;
  return typeof text === 'string' && /^(?:[A-Z][A-Z_0-9]{2,60})(?::gpt-[a-z0-9.-]{1,100})?$/.test(text) ? text : 'HOST_FAILURE';
}
function fileNotice(inbox, role, action, events) {
  physicalDirectory(inbox);
  const last = events.at(-1), publication = events.find(event => event.status === 'published');
  const omitted = events.find(event => event.status === 'public-absence');
  const result = last.status === 'failed' ? `failed (${last.code}); General: check the local report` :
    last.status === 'deferred-file-locked' ? 'deferred (file locked)' :
    last.status === 'deferred-base-changed' ? 'deferred (base changed)' : `${last.status.replaceAll('-', ' ')}`;
  const additions = last.status === 'applied' && last.add.length ? ` (${last.add.join(', ')})` : '';
  const release = publication ? `; released ${publication.add.join(', ')} (piNen PR #${publication.pr})` : '';
  const absence = omitted ? `; General: public catalogue omitted ${omitted.models.length} model(s), no removal` : '';
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `model-autocheck-${stamp}-${role}-${publication?.sha ?? randomUUID()}.md`;
  const text = `FYI: Nightly model check ${role.toUpperCase()} ${action === 'rollback' ? 'rollback ' : ''}${result}${additions}${release}${absence}.\n`;
  const target = path.join(inbox, name);
  if (fs.existsSync(target)) fail('FYI_ALREADY_PRESENT');
  writeAtomic(target, text);
}
async function runHost(config, action, { rename, run = command, sink = console.log, diagnostic = console.error,
  createGit = makeGit, smoke = smokeInstalled, catalogue = readPublicCatalogue } = {}) {
  if (!['pc1','pc2'].includes(config.role) || !['nightly','rollback'].includes(action)) fail('HOST_MODE');
  const { state, role, tools, file, env, inbox } = config;
  const events = [];
  let emit, exit = 0;
  function report(event) { events.push(event); emit({ ...event, notice: noticeFor(event, role) }); }
  try {
    emit = eventSink(state, role, action, sink);
    physicalDirectory(inbox);
    await locked(state, () => scratch(state, async dir => {
      const scan = role === 'pc1' ? scanner({ tools, env, dir }, run) : checkConsumerModels;
      const local = localModelList({ file, state, rename, check: scan });
      if (action === 'rollback') { report(local.rollback()); return; }
      const git = createGit({ dir, tools, role, env }, run);
      const transport = publisher({ git, state, ...(role === 'pc1' && {
        api: makeApi({ dir, tools, role, env }, run), gates: focusedGate({ dir, env, tools, git, scan, checkout: config.checkout }, run),
      }) });
      await nightly({ role, source: role === 'pc1' ? transport : { snapshot: transport.snapshot }, local, catalogue,
        smoke: request => smoke(request, { environment: { ...env, PI_CLI_PATH: config.cli, PI_SHARED_LOGIN_DIR: config.sharedLogin } }), emit: report });
    }));
    exit = events.at(-1).status.startsWith('deferred-') ? 2 : 0;
  } catch (e) {
    const event = { status: 'failed', code: safeCode(e) };
    try { report(event); }
    catch { diagnostic(JSON.stringify({ schema: 1, role, action, ...event, reportUnconfirmed: true })); }
    exit = 1;
  }
  try { fileNotice(inbox, role, action, events); }
  catch (e) {
    diagnostic(JSON.stringify({ schema: 1, role, action, status: 'failed', code: 'FYI_WRITE_UNCONFIRMED', cause: safeCode(e) }));
    return 1;
  }
  return exit;
}
function resolveInbox(home, override) {
  if (override !== undefined) {
    if (typeof override !== 'string' || !override) fail('HOST_INBOX_OVERRIDE');
    try { return physicalDirectory(override); } catch { fail('HOST_INBOX_OVERRIDE'); }
  }
  for (const base of [home, path.join(home, 'projects')]) {
    try { return physicalDirectory(path.join(base, 'coordinator', 'inbox')); }
    catch (e) {
      if (!['ENOENT','ENOTDIR'].includes(e.code) && e.message !== 'NONPHYSICAL_DIRECTORY') throw e;
    }
  }
  fail('HOST_INBOX_UNAVAILABLE');
}
function loadWindowsConfig(system = process.env, bindInbox = () => {}) {
  if (process.platform !== 'win32' || !system.LOCALAPPDATA || !system.USERPROFILE) fail('HOST_WINDOWS_REQUIRED');
  const home = physicalDirectory(system.USERPROFILE);
  const appData = physicalDirectory(system.LOCALAPPDATA);
  const state = physicalDirectory(path.join(appData, 'piNen', 'model-autocheck'));
  if (!state.startsWith(home + path.sep)) fail('HOST_STATE_NOT_USER_LOCAL');
  let x;
  try { x = JSON.parse(readRegular(path.join(state, 'config.json'))); } catch { fail('HOST_CONFIG'); }
  if (x && Object.hasOwn(x, 'inbox')) bindInbox(null); // An invalid override does not route a failure to a default inbox.
  const required = ['version','role','machine','node','git', ...(x?.role === 'pc1' ? ['gitleaks','gh','cli','sharedLogin'] : [])];
  const allowed = [...required, 'inbox'];
  if (!x || x.version !== 1 || !['pc1','pc2'].includes(x.role) || x.machine !== os.hostname() ||
      !required.every(k => Object.hasOwn(x, k)) || !Object.keys(x).every(k => allowed.includes(k))) fail('HOST_CONFIG');
  const inbox = resolveInbox(home, x.inbox);
  bindInbox(inbox);
  const tools = Object.fromEntries(required.filter(k => ['node','git','gitleaks','gh'].includes(k)).map(k => [k, exe(x[k], k)]));
  if (fs.realpathSync.native(process.execPath) !== tools.node) fail('HOST_WRONG_NODE');
  if (x.role === 'pc1') {
    if (typeof x.cli !== 'string' || !path.isAbsolute(x.cli) || !fs.lstatSync(x.cli).isFile() || fs.realpathSync.native(x.cli) !== x.cli) fail('HOST_PI_CLI');
    physicalDirectory(x.sharedLogin); // Only the existing directory binding. Pi opens its own login.
  }
  const file = path.join(physicalDirectory(path.join(home,'.pi','agent')), 'models.json');
  return { role: x.role, state, tools, cli: x.cli, sharedLogin: x.sharedLogin, file, inbox, env: baseEnv(system) };
}
if (require.main === module) {
  (async () => {
    const [mode, expectedRole, ...extra] = process.argv.slice(2);
    if (extra.length || !['--check-bindings','--nightly','--rollback'].includes(mode) ||
        (expectedRole !== undefined && (mode !== '--nightly' || !['pc1','pc2'].includes(expectedRole)))) fail('HOST_MODE');
    let config, inbox;
    try {
      config = loadWindowsConfig(process.env, selected => { inbox = selected; });
      if (expectedRole !== undefined && config.role !== expectedRole) fail('HOST_ROLE_MISMATCH');
    } catch (e) {
      if (expectedRole && process.env.USERPROFILE && inbox !== null) {
        try {
          fileNotice(inbox ?? resolveInbox(physicalDirectory(process.env.USERPROFILE)), expectedRole, 'nightly',
            [{ status: 'failed', code: safeCode(e) }]);
        } catch { console.error(JSON.stringify({ status: 'failed', code: 'FYI_WRITE_UNCONFIRMED' })); }
      }
      throw e;
    }
    if (mode === '--check-bindings') console.log(JSON.stringify({ status: 'bindings-checked', role: config.role, live: false }));
    else process.exitCode = await runHost(config, mode.slice(2));
  })().catch(e => { console.error(JSON.stringify({ status: 'failed', code: safeCode(e) })); process.exitCode = 1; });
}
module.exports = { baseEnv, makeGit, runHost, loadWindowsConfig, resolveInbox, fixture };
