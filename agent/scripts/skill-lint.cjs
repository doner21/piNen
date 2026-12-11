'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Pi 0.87.1 discovery/frontmatter rules for the shipped agent/skills root.
// No ambient package, project, user override, or private skill roots are read.
function lintSkills(root, { parse, ignore }, io = fs) {
  const names = new Set();
  let count = 0;
  const matcher = ignore();
  const posix = file => path.relative(root, file).split(path.sep).join('/');
  const reject = (file, reason) => { throw Error(`Skill admission refused: ${posix(file) || '.'}: ${reason}`); };
  function frontmatter(text) {
    const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const end = s.startsWith('---') ? s.indexOf('\n---', 3) : -1;
    return end < 0 ? {} : parse(s.slice(4, end)) ?? {};
  }
  function file(filePath, declared) {
    const text = io.readFileSync(filePath, 'utf8');
    let data;
    try { data = frontmatter(text); } catch {
      if (declared) reject(filePath, 'invalid YAML frontmatter');
      return; // Pi treats non-declared Markdown with no loadable metadata as documentation.
    }
    const description = data.description;
    if (typeof description !== 'string' || !description.trim()) {
      if (declared) reject(filePath, 'description must be a nonempty string');
      return;
    }
    // Count the parsed scalar (including embedded newlines) exactly as Pi does.
    if (description.length > 1024) reject(filePath, 'description exceeds 1024 characters');
    const name = Object.hasOwn(data, 'name') ? data.name : path.basename(path.dirname(filePath));
    if (typeof name !== 'string' || name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) reject(filePath, 'invalid name');
    if (names.has(name)) reject(filePath, 'duplicate visible skill name');
    names.add(name);
    count++;
  }
  function walk(dir, includeRootFiles) {
    const prefix = posix(dir);
    const entries = io.readdirSync(dir, { withFileTypes: true });
    for (const basename of ['.gitignore', '.ignore', '.fdignore']) {
      const entry = entries.find(entry => entry.name === basename);
      if (!entry) continue;
      const file = path.join(dir, basename);
      if (!entry.isFile()) reject(file, 'nonphysical ignore file');
      matcher.add(io.readFileSync(file, 'utf8').split(/\r?\n/).flatMap(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return [];
        const negated = line.startsWith('!');
        const pattern = (negated ? line.slice(1) : line).replace(/^\//, '');
        return `${negated ? '!' : ''}${prefix ? `${prefix}/` : ''}${pattern}`;
      }));
    }
    const declared = entries.find(entry => entry.name === 'SKILL.md');
    const declaredFile = path.join(dir, 'SKILL.md');
    if (declared && !matcher.ignores(posix(declaredFile))) {
      if (declared.isSymbolicLink()) reject(declaredFile, 'linked skill');
      if (declared.isFile()) { file(declaredFile, true); return; }
    }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      const rel = posix(full);
      if (matcher.ignores(entry.isDirectory() ? `${rel}/` : rel)) continue;
      if (entry.isSymbolicLink()) {
        if (!matcher.ignores(`${rel}/`)) reject(full, 'linked skill inventory');
        continue;
      }
      if (entry.isDirectory()) walk(full, false);
      else if (includeRootFiles && entry.isFile() && entry.name.endsWith('.md')) file(full, false);
    }
  }
  if (!io.lstatSync(root).isDirectory()) reject(root, 'physical skills directory required');
  walk(root, true);
  if (!count) reject(root, 'no loader-visible skills');
  return count;
}

module.exports = { lintSkills };
