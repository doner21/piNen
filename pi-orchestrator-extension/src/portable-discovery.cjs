'use strict';
// In-process, read-only discovery. No rg/fd lookup, subprocess or installation.
const fs = require('node:fs');
const path = require('node:path');
const omitted = new Set(['.git','node_modules','native','auth','profiles','sessions','stores']);
const privateFile = /^(?:auth|settings|models|models-store|public-models-store)\.json$/i;
function globRegex(glob) {
  if (typeof glob !== 'string' || !glob || glob.length > 512 || glob.includes('..') || /[\\\x00-\x1f]/.test(glob)) throw Error('DISCOVERY_GLOB_REFUSED');
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i+1] === '*') { i++; if (glob[i+1] === '/') { i++; out += '(?:.*/)?'; } else out += '.*'; }
    else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(out + '$');
}
function discover(cwd, input, kind) {
  const root = path.resolve(cwd, input.path || '.');
  // Refuse excluded paths before even canonicalization/stat of those assets.
  if (root.split(/[\\/]/).some(part => omitted.has(part.toLowerCase()) || privateFile.test(part))) throw Error('DISCOVERY_EXCLUDED_ROOT');
  // No symlink/hardlink traversal, including at the requested root.
  if (fs.realpathSync.native(root) !== root) throw Error('DISCOVERY_PHYSICAL_ROOT_REQUIRED');
  const matches = [], maximum = Math.max(1, Math.min(1000, Math.trunc(input.limit ?? (kind === 'grep' ? 100 : 1000))));
  if (!Number.isFinite(maximum)) throw Error('DISCOVERY_LIMIT_REFUSED');
  let visited = 0, truncated = false, skipped = 0;
  const glob = kind === 'find' ? globRegex(input.pattern) : input.glob ? globRegex(input.glob) : null;
  if (kind === 'grep' && (typeof input.pattern !== 'string' || input.pattern.length > 512)) throw Error('DISCOVERY_PATTERN_REFUSED');
  const expression = kind === 'grep' && !input.literal ? new RegExp(input.pattern, input.ignoreCase ? 'i' : '') : null;
  const needle = kind === 'grep' && input.ignoreCase ? input.pattern.toLowerCase() : input.pattern;
  const walk = file => {
    if (matches.length >= maximum || visited >= 10000) { truncated = true; return; }
    visited++;
    const name = path.basename(file);
    if (omitted.has(name.toLowerCase()) || privateFile.test(name)) { skipped++; return; }
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) { skipped++; return; }
    if (stat.isDirectory()) { for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name)); return; }
    if (!stat.isFile() || stat.nlink !== 1) { skipped++; return; }
    const relative = (path.relative(root, file) || path.basename(file)).split(path.sep).join('/');
    if (glob && !glob.test(relative) && !( !String(kind === 'find' ? input.pattern : input.glob).includes('/') && glob.test(path.basename(file)))) return;
    if (kind === 'find') { matches.push(relative); return; }
    if (stat.size > 1024 * 1024) { skipped++; return; }
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('\0')) { skipped++; return; }
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (expression ? expression.test(line) : (input.ignoreCase ? line.toLowerCase() : line).includes(needle)) {
        matches.push(relative + ':' + (index + 1) + ': ' + line.slice(0, 1000));
        if (matches.length >= maximum) { truncated = true; break; }
      }
    }
  };
  walk(root);
  return { backend: 'node-fs', matches, truncated, skipped, visited };
}
module.exports = { discover, globRegex };
