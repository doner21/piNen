'use strict';

const fs = require('node:fs');
const path = require('node:path');
const nativeRun = (...args) => require('node:child_process').spawnSync(...args);
const config = path.join(__dirname, 'staged-gitleaks.toml');
const ignore = path.join(__dirname, 'staged-gitleaks.ignore');
const refusal = 'Commit blocked: staged Gitleaks check refused. Review the staged change locally or restore a working Gitleaks installation.';
const oidPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function stagedObjects(raw) {
  if (!Buffer.isBuffer(raw) || (raw.length && raw.at(-1) !== 0)) throw Error(refusal);
  // Paths may contain whitespace and newlines. They aren't passed to the shell,
  // scanner, or filesystem. Only the literal new object from each raw pair is read.
  const pairs = raw.toString('latin1').split('\0');
  pairs.pop();
  if (pairs.length % 2 !== 0) throw Error(refusal);
  const blobs = new Set();
  for (let i = 0; i < pairs.length; i += 2) {
    const m = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([ADMT])$/.exec(pairs[i]);
    if (!m || !pairs[i + 1] || !oidPattern.test(m[3]) || m[3].length !== m[4].length || !oidPattern.test(m[4])) throw Error(refusal);
    if (m[2] === '000000' && m[5] === 'D' && /^0+$/.test(m[4])) continue;
    // Links are blobs (scan the staged link text, never follow it). A gitlink
    // is not a blob; its staged gitlink value is just the referenced object ID.
    if (m[2] === '160000' && !/^0+$/.test(m[4])) continue;
    if (!['100644', '100755', '120000'].includes(m[2]) || /^0+$/.test(m[4])) throw Error(refusal);
    blobs.add(m[4]);
  }
  return [...blobs];
}

function git(args, opts = {}, run = nativeRun) {
  return run('git', ['--no-replace-objects', ...args], {
    windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, ...opts,
  });
}
function ok(result) { return !result.error && !result.signal && result.status === 0; }

function scanStaged(run = nativeRun) {
  try {
    const diff = git(['diff', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '--ita-invisible-in-index', '--'], {}, run);
    if (!ok(diff)) throw Error(refusal);
    const objects = stagedObjects(diff.stdout);
    // Even an empty index change cannot silently pass with a broken scanner.
    for (const oid of objects.length ? objects : [null]) {
      const blob = oid ? git(['cat-file', 'blob', oid], {}, run) : { status: 0, stdout: Buffer.alloc(0) };
      if (!ok(blob) || !Buffer.isBuffer(blob.stdout)) throw Error(refusal);
      const result = run('gitleaks', ['stdin', '--config', config, '--gitleaks-ignore-path', ignore,
        '--ignore-gitleaks-allow', '--redact=100', '--no-banner'], {
        cwd: __dirname, windowsHide: true, shell: false, input: blob.stdout, stdio: ['pipe', 'ignore', 'ignore'],
      });
      if (!ok(result)) throw Error(refusal);
    }
  } catch { throw Error(refusal); }
}

const quote = value => `'${value.replace(/'/g, `'"'"'`)}'`;
function enrollPreCommit() {
  const reject = () => { throw Error('Not enrolled: use a repository with a physical default hooks directory and no existing pre-commit hook.'); };
  const custom = git(['config', '--get-all', 'core.hooksPath']);
  if (custom.error || custom.signal || custom.status !== 1) reject();
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!ok(common)) reject();
  const directory = common.stdout.toString('utf8').replace(/\r?\n$/, '');
  const hooks = path.join(directory, 'hooks');
  const physical = file => path.resolve(file) === path.resolve(fs.realpathSync.native(file));
  const shellPath = file => quote(process.platform === 'win32' ? file.replace(/\\/g, '/') : file);
  try {
    if (!path.isAbsolute(directory) || !physical(directory) || !physical(hooks) || !fs.lstatSync(hooks).isDirectory()) reject();
    const command = `#!/bin/sh\nexec ${shellPath(process.execPath)} ${shellPath(fs.realpathSync.native(__filename))} pre-commit\n`;
    fs.writeFileSync(path.join(hooks, 'pre-commit'), command, { flag: 'wx', mode: 0o755 });
  } catch { reject(); }
}

module.exports = { scanStaged, stagedObjects };
if (require.main === module) {
  if (process.argv[2] === 'enroll-pre-commit') enrollPreCommit();
  else if (process.argv[2] === 'pre-commit') scanStaged();
  else throw Error('Expected enroll-pre-commit or pre-commit.');
}
