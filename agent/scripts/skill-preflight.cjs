'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lintSkills } = require('./skill-lint.cjs');

function preflight(agent, npmCli) {
  const { spawnSync } = require('node:child_process');
  if (process.platform === 'win32' && (!npmCli || !path.isAbsolute(npmCli))) throw Error('Skill preflight needs the bundled npm CLI path.');
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pinen-skills-'));
  try {
    for (const name of ['package.json', 'package-lock.json']) {
      fs.copyFileSync(path.join(__dirname, 'skill-preflight', name), path.join(scratch, name));
    }
    // No project/user npm configuration, lifecycle scripts, or ambient npm
    // authentication. The tiny locked dependency tree is not part of Pi's runtime.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(?:PATH|SystemRoot|SystemDrive|WINDIR|PATHEXT|ComSpec|TEMP|TMP|TMPDIR)$/i.test(key)));
    env.HOME = scratch;
    env.USERPROFILE = scratch;
    const args = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-progress', '--loglevel=error',
      '--registry=https://registry.npmjs.org/', `--cache=${path.join(scratch, 'cache')}`,
      `--userconfig=${path.join(scratch, 'user.npmrc')}`, `--globalconfig=${path.join(scratch, 'global.npmrc')}`];
    const run = spawnSync(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...args] : args,
      { cwd: scratch, env, windowsHide: true, shell: false, stdio: 'ignore' });
    if (run.error || run.signal || run.status !== 0) throw Error('Skill preflight could not bootstrap the pinned public parser. No candidate admitted.');
    const modules = path.join(scratch, 'node_modules');
    return lintWithLockedModules(agent, modules);
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

function lintWithLockedModules(agent, modules) {
  const { parseDocument } = require(path.join(modules, 'yaml'));
  const ignore = require(path.join(modules, 'ignore'));
  const parse = source => {
    const doc = parseDocument(source);
    if (doc.errors.length || doc.warnings.length) throw Error('Invalid skill YAML.');
    return doc.toJS();
  };
  const root = path.join(agent, 'skills');
  if (fs.realpathSync.native(root) !== path.resolve(root)) throw Error('Skill admission requires a physical skills path.');
  return lintSkills(root, { parse, ignore });
}

function admitCandidate(agent, destination, check = preflight, io = fs) {
  const count = check(agent);
  const candidate = path.dirname(agent);
  if (typeof destination !== 'string' || !path.isAbsolute(destination) || destination === candidate) throw Error('Invalid install destination.');
  let existing;
  try { existing = io.lstatSync(destination); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw Error('Nonphysical install destination.');
    io.rmdirSync(destination); // An existing nonempty install is never removed here.
  }
  io.renameSync(candidate, destination);
  return count;
}

module.exports = { preflight, admitCandidate, lintWithLockedModules };
if (require.main === module) {
  const agent = path.resolve(__dirname, '..');
  const count = process.argv[2] === '--publish'
    ? admitCandidate(agent, process.argv[3])
    : preflight(agent, process.argv[2]);
  console.log(`Skill preflight admitted ${count} shipped skills.`);
}
