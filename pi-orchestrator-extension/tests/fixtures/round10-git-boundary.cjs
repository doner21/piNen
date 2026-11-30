'use strict';
// Deterministic Git boundary. Never invokes Git, commits, pushes or a remote.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { promisify } = require('node:util');
class GitBoundary {
  repos = new Map(); operations = [];
  run(cwd, ...args) {
    cwd = path.resolve(cwd);
    if (args[0] === '-C') { cwd = path.resolve(args[1]); args = args.slice(2); }
    this.operations.push({ cwd, args: [...args], simulated: true });
    const [command, ...rest] = args;
    if (command === 'init') {
      const directory = rest.includes('--bare') ? path.resolve(rest.at(-1)) : cwd;
      this.repos.set(directory, { branch: 'main', head: '0'.repeat(40), remoteHead: '0'.repeat(40), commits: 0, tracked: new Map(), staged: new Set(), ancestors: new Set() });
      return '';
    }
    const repo = this.repos.get(cwd);
    if (!repo) throw Error('SIMULATED_GIT_REPOSITORY_REQUIRED:' + cwd);
    const files = new Map();
    const walk = (directory, prefix = '') => { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), name + '/');
      else if (entry.isFile()) files.set(name, crypto.createHash('sha256').update(fs.readFileSync(path.join(directory, entry.name))).digest('hex'));
    } };
    walk(cwd);
    if (['config', 'remote'].includes(command)) return '';
    if (command === 'add') {
      const requested = rest.filter(arg => !arg.startsWith('-'));
      for (const name of new Set([...files.keys(), ...repo.tracked.keys()])) if (!requested.length || requested.includes('.') || requested.includes(name)) repo.staged.add(name);
      return '';
    }
    if (command === 'commit') {
      for (const name of repo.staged) { if (files.has(name)) repo.tracked.set(name, files.get(name)); else repo.tracked.delete(name); }
      repo.staged.clear(); repo.ancestors.add(repo.head);
      repo.head = crypto.createHash('sha1').update(cwd + ':' + ++repo.commits).digest('hex'); return '';
    }
    if (command === 'push') { repo.remoteHead = repo.head; return ''; }
    if (command === 'branch' && rest[0] === '--show-current') return repo.branch;
    if (command === 'rev-parse' && rest[0] === 'HEAD') return repo.head;
    if (command === 'rev-parse' && rest[0] === '--abbrev-ref') return repo.branch;
    if (command === 'rev-parse' && rest[0] === '--show-toplevel') return cwd;
    if (command === 'ls-remote') return repo.remoteHead + '\trefs/heads/' + repo.branch + '\n';
    if (command === 'ls-files') {
      const names = rest.includes('--others') ? rest.includes('--cached') ? [...new Set([...repo.tracked.keys(), ...files.keys()])] : [...files.keys()].filter(name => !repo.tracked.has(name)) : [...repo.tracked.keys()];
      const separator = rest.includes('-z') ? '\0' : '\n';
      return names.sort().join(separator) + (names.length ? separator : '');
    }
    if (command === 'status') {
      return [...new Set([...files.keys(), ...repo.tracked.keys()])].sort().flatMap(name => {
        const status = !repo.tracked.has(name) ? '??' : !files.has(name) ? ' D' : files.get(name) !== repo.tracked.get(name) ? ' M' : undefined;
        return status ? [status + ' ' + name] : [];
      }).join('\n');
    }
    if (command === 'diff') return [...repo.tracked.keys()].filter(name => files.get(name) !== repo.tracked.get(name)).sort().join('\n');
    if (command === 'merge-base' && rest[0] === '--is-ancestor') {
      if (rest[1] !== repo.head && !repo.ancestors.has(rest[1])) throw Error('SIMULATED_GIT_NOT_ANCESTOR');
      return '';
    }
    throw Error('SIMULATED_GIT_COMMAND_UNMODELED:' + args.join(' '));
  }
  execFile = (command, args, options, callback) => {
    if (command !== 'git') throw Error('GIT_BOUNDARY_EXECUTABLE_DENIED');
    try { callback(null, this.run(options.cwd, ...args), ''); } catch (error) { callback(error); }
  };
  constructor() {
    this.execFile[promisify.custom] = async (command, args, options) => {
      if (command !== 'git') throw Error('GIT_BOUNDARY_EXECUTABLE_DENIED');
      return { stdout: this.run(options.cwd, ...args), stderr: '' };
    };
  }
}
module.exports = { GitBoundary };
