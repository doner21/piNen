'use strict';

// Parent-side offline verification. Requires Git, Gitleaks, and a separately
// prepared node_modules matching skill-preflight/package-lock.json. Never runs
// either installer, installs dependencies, commits, pushes, or uses a remote.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { admitCandidate, lintWithLockedModules } = require('./skill-preflight.cjs');

function physical(input) {
  const resolved = path.resolve(input);
  assert.equal(fs.realpathSync.native(resolved), resolved, 'use a physical canonical path');
  return resolved;
}
const workspace = physical(path.join(__dirname, '../..'));
const [scratchArg, modulesArg] = process.argv.slice(require.main === module ? 2 : 3);
const scratch = physical(scratchArg);
const modules = physical(modulesArg);
const nested = (a, b) => {
  const rel = path.relative(a, b);
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
};
assert.ok(!nested(workspace, scratch) && !nested(scratch, workspace), 'use new external scratch');
assert.deepEqual(fs.readdirSync(scratch), [], 'scratch must be empty');
const lock = require('./skill-preflight/package-lock.json');
for (const pkg of ['yaml', 'ignore']) {
  assert.equal(JSON.parse(fs.readFileSync(path.join(modules, pkg, 'package.json'), 'utf8')).version, lock.packages[`node_modules/${pkg}`].version);
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SystemRoot|SystemDrive|WINDIR|ComSpec|PATHEXT|ProgramFiles)$/i.test(k)));
Object.assign(env, { HOME: scratch, USERPROFILE: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch, LOCALAPPDATA: scratch,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(scratch, 'no-global-gitconfig'), PSModuleAnalysisCachePath: path.join(scratch, 'pwsh-cache') });
const repo = path.join(scratch, 'git-fixture');
fs.mkdirSync(repo);
function run(program, args) {
  const result = spawnSync(program, args, { cwd: repo, env, shell: false, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}
function git(...args) { assert.equal(run('git', args).status, 0, `Git fixture: ${args[0]} failed`); }
git('init', '--template=');
fs.mkdirSync(path.join(repo, '.git', 'hooks'));
const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
const args = [path.join(__dirname, 'staged-gitleaks.cjs'), 'enroll-pre-commit'];
assert.equal(run(process.execPath, args).status, 0);
const hookBytes = fs.readFileSync(hook);
assert.notEqual(run(process.execPath, args).status, 0, 'second enrollment cannot clobber a hook');
assert.deepEqual(fs.readFileSync(hook), hookBytes);
const fakeValue = ['gh', 'p_', 'AbC123dEf456gHi789jKl012mNo345pQr678'].join('');
const secret = `token = "${fakeValue}"\n`;
const clean = 'fixture with no token\n';
const file = path.join(repo, 'file.txt');
function testIndex(staged, unstaged, expected) {
  fs.writeFileSync(file, staged);
  git('add', '--', 'file.txt');
  fs.writeFileSync(file, unstaged);
  const result = run('git', ['hook', 'run', 'pre-commit']);
  assert.equal(result.status === 0, expected);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(fakeValue), 'the hook leaked a staged value');
}
testIndex(clean, secret, true);
testIndex(secret, clean, false);
console.log('Disposable actual Git hook and Gitleaks staged/unstaged inverse cases passed.');

const candidate = path.join(scratch, 'candidate');
const agent = path.join(candidate, 'agent');
const skills = path.join(agent, 'skills');
const sample = path.join(skills, 'demo', 'SKILL.md');
const untouched = path.join(scratch, 'fake-live');
const sentinel = path.join(untouched, 'sentinel');
fs.mkdirSync(path.dirname(sample), { recursive: true });
fs.mkdirSync(untouched);
fs.writeFileSync(sentinel, 'preserve');
const admit = () => admitCandidate(agent, untouched, p => lintWithLockedModules(p, modules));
for (const [yaml, reason] of [
  ['name: demo\ndescription: [ broken', /invalid YAML/],
  ['name: demo\ndescription: >-\n  ', /nonempty string/],
  ['name: bad--name\ndescription: text', /invalid name/],
  [`name: demo\ndescription: |-\n  ${'é'.repeat(512)}\n  ${'é'.repeat(512)}`, /1024 characters/],
]) {
  fs.writeFileSync(sample, `---\n${yaml}\n---\nBody\n`);
  assert.throws(admit, reason);
  assert.deepEqual(fs.readdirSync(untouched), ['sentinel']);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'preserve');
}
const valid = `---\nname: demo\ndescription: |-\n  ${'é'.repeat(511)}\n  ${'é'.repeat(512)}\n---\nBody\n`;
fs.writeFileSync(sample, valid);
const published = path.join(scratch, 'published');
assert.equal(admitCandidate(agent, published, p => lintWithLockedModules(p, modules)), 1);
assert.equal(fs.readFileSync(path.join(published, 'agent', 'skills', 'demo', 'SKILL.md'), 'utf8'), valid);
assert.ok(!fs.existsSync(candidate));
assert.ok(lintWithLockedModules(path.join(workspace, 'agent'), modules) > 0, 'lint shipped candidate');
console.log('Pinned YAML, shipped inventory, and actual candidate publication fixtures passed.');
