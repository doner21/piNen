'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { runKioskMutation } = require('./kiosk-path-contract.cjs');
const { canonicalPayload, parseGitUpdates, verifyApproval } = require('./pre-push-approval.cjs');
const { scanStaged } = require('./staged-gitleaks.cjs');
const { lintSkills } = require('./skill-lint.cjs');
const { admitCandidate } = require('./skill-preflight.cjs');
const checkScheduler = require('./lean-scheduler-fixture.cjs');

function gitIndexFixtures() {
  const fixtureMatch = Buffer.from('synthetic leaked staged marker');
  const safe = Buffer.from('synthetic clean staged marker');
  const oid = '1'.repeat(40);
  const zero = '0'.repeat(40);
  function run(staged, unstaged, scannerError) {
    const seen = [];
    const emulate = (program, args, opts) => {
      if (program === 'git') {
        assert.ok(args.includes('--no-replace-objects'));
        if (args[1] === 'diff') {
          assert.ok(args.includes('--cached') && args.includes('--raw') && args.includes('--no-renames'));
          return { status: 0, stdout: Buffer.from(`:000000 100644 ${zero} ${oid} A\0strange\nfile\0`) };
        }
        assert.deepEqual(args.slice(1), ['cat-file', 'blob', oid]);
        return { status: 0, stdout: staged };
      }
      assert.equal(program, 'gitleaks');
      assert.ok(args.includes('stdin') && args.includes('--redact=100'));
      assert.deepEqual(opts.stdio, ['pipe', 'ignore', 'ignore']);
      assert.notDeepEqual(opts.input, unstaged);
      seen.push(opts.input);
      return scannerError ?? { status: opts.input.equals(fixtureMatch) ? 1 : 0 };
    };
    if (staged.equals(fixtureMatch) || scannerError) assert.throws(() => scanStaged(emulate), /^Error: Commit blocked/);
    else scanStaged(emulate);
    assert.deepEqual(seen, [staged]);
  }
  run(fixtureMatch, safe);
  run(safe, fixtureMatch);
  run(safe, fixtureMatch, { error: { code: 'ENOENT' } });
  run(safe, fixtureMatch, { status: 2 });
  assert.throws(() => scanStaged(() => ({ status: 0, stdout: Buffer.from('corrupt git output') })), /Commit blocked/);
}

function pushFixtures() {
  const authority = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519');
  const pem = pair => pair.publicKey.export({ type: 'spki', format: 'pem' });
  const tip = 'a'.repeat(40), old = 'b'.repeat(40), zero = '0'.repeat(40);
  const backup = `refs/pi-backups/fixture ${tip} refs/heads/pi-backup/fixture ${zero}\n`;
  const stdin = Buffer.from(`refs/heads/fixturé ${tip} refs/heads/main ${old}\n(delete) ${zero} refs/heads/retired ${old}\n${backup}`);
  assert.equal(parseGitUpdates(stdin)[0][0], 'refs/heads/fixturé');
  assert.throws(() => parseGitUpdates(Buffer.from([0xc3, 0x28, 0x0a])), /fresh authenticated owner approval/);
  const request = { repository: { gitDir: '/fake/source/.git', id: '1'.repeat(32) },
    remote: { name: 'origin', url: 'https://example.invalid/fixture' }, objectFormat: 'sha1', refs: parseGitUpdates(stdin) };
  const used = new Set();
  const signature = (payload, pair) => crypto.sign(null, Buffer.from(canonicalPayload(payload)), pair.privateKey).toString('base64url');
  const approvals = { version: 1, request, issuedAt: 100, expiresAt: 200, nonce: '2'.repeat(32) };
  const proof = { payload: approvals, signature: signature(approvals, authority) };
  function check(p = proof, actual = request, now = 150) {
    return verifyApproval({ proof: p, request: actual, publicKey: pem(authority), now: () => now, consume(nonce) {
      if (used.has(nonce)) return false;
      used.add(nonce);
      return true;
    } });
  }
  const refuse = f => assert.throws(f, /fresh authenticated owner approval/);
  refuse(() => check(null));
  refuse(() => check({ payload: approvals }));
  refuse(() => check({ payload: approvals, signature: signature(approvals, other) }));
  refuse(() => check({ payload: { ...approvals, nonce: '3'.repeat(32) }, signature: proof.signature }));
  refuse(() => check(proof, request, 200));
  refuse(() => check(proof, request, 99));
  const aged = { ...approvals, expiresAt: 900_000 };
  refuse(() => check({ payload: aged, signature: signature(aged, authority) }));
  for (const mutate of [r => { r.repository.gitDir += '-other'; }, r => { r.repository.id = '3'.repeat(32); },
    r => { r.remote.name = 'elsewhere'; }, r => { r.remote.url += '/changed'; }, r => { r.refs.pop(); },
    r => { r.refs.push(r.refs[0]); }, r => { r.refs[0][0] += '-other'; }, r => { r.refs[0][1] = old; },
    r => { r.refs[0][2] += '-other'; }, r => { r.refs[0][3] = tip; }, r => { r.objectFormat = 'sha256'; }]) {
    const otherRequest = structuredClone(request);
    mutate(otherRequest);
    refuse(() => check(proof, otherRequest));
  }
  refuse(() => check(proof, { ...request, refs: parseGitUpdates(Buffer.from(backup)) }));
  assert.equal(used.size, 0, 'refusals must not consume a valid nonce');
  assert.equal(check(proof, { ...request, refs: [...request.refs].reverse() }), true);
  refuse(() => check(proof));
}

function kioskFixtures() {
  const job = 'song_updates', discrepancy = 'song-discrepancy-test';
  const live = { [job]: 'X:\\MAIN-live\\song_updates', [discrepancy]: 'X:\\MAIN-live\\song-discrepancy-test' };
  const smoke = { [job]: 'X:\\MAIN-copy\\song_updates', [discrepancy]: 'X:\\MAIN-copy\\song-discrepancy-test' };
  const pc2 = { [job]: 'Y:\\PC2-copy\\song_updates', [discrepancy]: 'Y:\\PC2-copy\\song-discrepancy-test' };
  const spool = root => root[job] + '\\spool.json';
  const entries = new Map([[spool(live), 'untouched live spool'], [spool(smoke), 'untouched live spool'], [spool(pc2), 'copied PC2 spool']]);
  let altered = (p, facts) => facts;
  let mutations = 0;
  const adapter = { withStablePaths(paths, operation) {
    assert.equal(paths.length, new Set(paths).size);
    return operation({ stable: true,
      inspect(p) {
        const kind = entries.has(p) ? 'file' : p.endsWith('.json') ? 'missing' : 'directory';
        return altered(p, { finalPath: p, kind, links: 1, reparse: false, identity: `held ${p}` });
      },
      mutate(op, args) {
        mutations++;
        if (op === 'write') entries.set(args.path, 'smoke wrote only its copy');
        else if (op === 'copy') entries.set(args.to, entries.get(args.from));
        else assert.fail(`unexpected fixture mutation ${op}`);
        return true;
      },
    });
  } };
  const write = (paths, p, filesystem = adapter) => runKioskMutation(job, paths, { operation: 'write', path: p }, filesystem);
  const deny = f => assert.throws(f, /Kiosk mutation refused/);
  const mainSample = JSON.stringify([...entries].filter(([p]) => p.startsWith('X:\\MAIN-live\\')));
  assert.equal(write(smoke, spool(smoke)), true);
  assert.equal(entries.get(spool(smoke)), 'smoke wrote only its copy');
  assert.equal(JSON.stringify([...entries].filter(([p]) => p.startsWith('X:\\MAIN-live\\'))), mainSample);
  const p = spool(smoke);
  const before = mutations;
  for (const bad of [spool(live), spool(pc2), smoke[discrepancy] + '\\spool.json', smoke[job] + '-prefix\\spool.json',
    smoke[job] + '\\..\\song_updates\\spool.json', p + ':secret', p + '.', p + ' ', 'x' + p.slice(1),
    smoke[job] + '\\SHORT~1.json', smoke[job] + '\\NUL.json', '\\\\?\\' + p, p.replace('spool', '.\\spool')]) deny(() => write(smoke, bad));
  deny(() => write(smoke, p, null));
  deny(() => write(smoke, p, { withStablePaths(_paths, operation) { return operation({ stable: false }); } }));
  deny(() => write({ [job]: smoke[discrepancy] }, smoke[discrepancy] + '\\spool.json'));
  deny(() => runKioskMutation(job, smoke, { operation: 'copy', from: p, to: spool(live) }, adapter));
  deny(() => runKioskMutation(job, smoke, { operation: 'rename', from: spool(live), to: smoke[job] + '\\extra.json' }, adapter));
  altered = (name, facts) => name === smoke[job] ? { ...facts, reparse: true } : facts;
  deny(() => write(smoke, p));
  altered = (name, facts) => name === p ? { ...facts, links: 2 } : facts;
  deny(() => write(smoke, p));
  altered = (name, facts) => name === p ? { ...facts, finalPath: spool(live) } : facts;
  deny(() => write(smoke, p));
  let reads = 0;
  altered = (name, facts) => name === p && ++reads > 1 ? { ...facts, identity: 'retargeted' } : facts;
  deny(() => write(smoke, p));
  altered = (_name, facts) => facts;
  const nested = `${smoke[job]}\\${discrepancy}`;
  const nestedSpool = `${nested}\\spool.json`;
  entries.set(nestedSpool, 'other job owns this');
  for (const roots of [{ [job]: smoke[job], [discrepancy]: nested }, { [discrepancy]: nested, [job]: smoke[job] }]) {
    deny(() => write(roots, nestedSpool));
    deny(() => runKioskMutation(discrepancy, roots, { operation: 'write', path: nestedSpool }, adapter));
  }
  deny(() => write({ [job]: smoke[job], [discrepancy]: nested.replace('MAIN-copy', 'main-copy') }, nestedSpool));
  assert.equal(mutations, before);

  // A copied packaging/admission contract, not production kiosk packaging.
  const pack = (role, plan) => ({ role, reports: role === 'MAIN' && plan.reports === true, roots: role === 'PC2' ? pc2 : smoke });
  const admit = (role, artifact) => {
    if (artifact.role !== role || artifact.roots !== (role === 'PC2' ? pc2 : smoke)
      || (role === 'PC2' && artifact.reports)) throw Error('role/reports refused');
    return artifact;
  };
  const mainPackage = pack('MAIN', { reports: true });
  const pc2Package = pack('PC2', mainPackage);
  assert.equal(admit('PC2', pc2Package).reports, false);
  assert.equal(admit('MAIN', mainPackage).reports, true);
  assert.throws(() => admit('PC2', { ...pc2Package, reports: true }), /role\/reports refused/);
  assert.throws(() => admit('PC2', mainPackage), /role\/reports refused/);
  deny(() => write(admit('PC2', pc2Package).roots, spool(live)));
  assert.equal(write(admit('PC2', pc2Package).roots, spool(pc2)), true);
  assert.equal(JSON.stringify([...entries].filter(([p]) => p.startsWith('X:\\MAIN-live\\'))), mainSample);
}

function skillAndPublicationFixtures() {
  const repo = path.resolve(__dirname, '../..');
  const candidate = path.join(repo, 'fake-staged-candidate');
  const install = path.join(repo, 'fake-live-install');
  const agent = path.join(candidate, 'agent');
  const root = path.join(agent, 'skills');
  const docs = 'ignore-me';
  const file = path.join(root, 'demo', 'SKILL.md');
  const lintInputs = [];
  let yaml = 'name: demo\ndescription: |-\n  first\n  second';
  let parsed = { name: 'demo', description: 'first\nsecond' };
  const deps = { parse(input) { lintInputs.push(input); if (!parsed) throw Error('malformed fixture'); return parsed; },
    ignore: () => ({ add() {}, ignores: local => local === `${docs}/` }) };
  const directory = name => ({ name, isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false });
  const leaf = name => ({ name, isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false });
  const publishes = [];
  const io = {
    lstatSync(p) { if (p !== root) publishes.push(['stat', p]); return directory('folder'); },
    readdirSync(p) {
      if (p === root) return [directory(docs), directory('demo'), directory('.private'), directory('node_modules')];
      assert.equal(p, path.dirname(file), 'look only at loader-visible published inventory');
      return [leaf('SKILL.md'), directory('references')];
    },
    readFileSync(p) { assert.equal(p, file); return `\uFEFF---\r\n${yaml.replace(/\n/g, '\r\n')}\r\n---\r\nbody`; },
    rmdirSync(p) { publishes.push(['remove-empty', p]); },
    renameSync(from, to) { publishes.push(['publish', from, to]); },
  };
  const admit = () => admitCandidate(agent, install, actual => lintSkills(path.join(actual, 'skills'), deps, io), io);
  for (const [value, diagnostic] of [[null, /invalid YAML/], [{ name: 'bad--name', description: 'valid' }, /invalid name/],
    [{ name: 'demo', description: ' \n' }, /nonempty string/], [{ name: 'demo', description: 42 }, /nonempty string/],
    [{ name: 'demo', description: 'é'.repeat(511) + '\n' + 'é'.repeat(511) + 'z!' }, /1024 characters/]]) {
    parsed = value;
    assert.throws(admit, diagnostic);
    assert.deepEqual(publishes, [], 'bad skills must not even stat the destination at publication');
  }
  assert.equal(lintInputs[0], yaml);
  parsed = { name: 'demo', description: 'é'.repeat(511) + '\n' + 'é'.repeat(511) + 'z' };
  assert.equal(admit(), 1);
  assert.deepEqual(publishes, [['stat', install], ['remove-empty', install], ['publish', candidate, install]]);

  const read = relative => fs.readFileSync(path.join(repo, relative), 'utf8');
  const shell = read('install.sh'), windows = read('install.ps1');
  assert.match(shell, /git clone[^\n]+"\$stage"\r?\nnode "\$stage\/agent\/scripts\/skill-preflight\.cjs" --publish "\$INSTALL_DIR"/);
  const gate = windows.indexOf("Invoke-Native $node @((Join-Path $stage 'agent/scripts/skill-preflight.cjs')");
  assert.ok(gate > 0 && gate < windows.indexOf('[IO.Directory]::Move($InstallDir') && gate < windows.indexOf('[IO.Directory]::Move($stage, $InstallDir)'));
  for (const file of ['agent/setup.sh', 'agent/setup.ps1']) {
    const setup = read(file);
    assert.ok(setup.indexOf('skill-preflight.cjs') > 0 && setup.indexOf('skill-preflight.cjs') < setup.indexOf('npm install'));
  }
  const lock = JSON.parse(read('agent/scripts/skill-preflight/package-lock.json'));
  const piLock = JSON.parse(read('agent/runtime-package/package-lock.json'));
  for (const dep of ['yaml', 'ignore']) assert.deepEqual(lock.packages[`node_modules/${dep}`], piLock.packages[`node_modules/@earendil-works/pi-coding-agent/node_modules/${dep}`]);
  const agents = read('agent/AGENTS.md');
  assert.ok(Buffer.byteLength(agents) <= 3072);
  for (const label of ['Doing now', 'Next', 'Waiting on Donald', 'charter', 'done when', 'limits']) assert.ok(agents.includes(label));
}

async function main() {
  gitIndexFixtures();
  pushFixtures();
  kioskFixtures();
  skillAndPublicationFixtures();
  await checkScheduler();
  console.log('Lean checks: synthetic index, approval, kiosk, admission and registered settlement fixtures passed.');
}

module.exports = main;
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && (args.length !== 3 || args[0] !== '--release')) throw Error('Use --release <empty-external-scratch> <pinned-node_modules>.');
  void main().then(() => { if (args.length) require('./lean-checks.integration.cjs'); });
}
