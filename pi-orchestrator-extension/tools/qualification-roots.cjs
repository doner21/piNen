'use strict';
// Explicit preparation-time configuration, outside the immutable source copy.
const fs = require('node:fs');
const path = require('node:path');
function physical(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw Error('QUALIFICATION_ABSOLUTE_PATH_REQUIRED');
  const resolved = path.resolve(value);
  for (let p = resolved;; p = path.dirname(p)) {
    const stat = fs.lstatSync(p);
    if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw Error('QUALIFICATION_PHYSICAL_PATH_REQUIRED');
    if (p === path.dirname(p)) break;
  }
  if (fs.realpathSync.native(resolved) !== resolved) throw Error('QUALIFICATION_CANONICAL_PATH_REQUIRED');
  return resolved;
}
const file = path.resolve(__dirname, '../../../qualification-roots.json');
physical(file);
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
if (config.schemaVersion !== 1) throw Error('QUALIFICATION_CONFIG_VERSION');
for (const key of ['wrapper', 'frozen', 'inputs']) config[key] = physical(config[key]);
config.runtimeParent = physical(path.join(path.dirname(config.wrapper), 'tests'));
config.parent = physical(path.join(config.runtimeParent, 'followup-03'));
const relative = path.relative(config.parent, path.dirname(file));
if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw Error('QUALIFICATION_SCRATCH_REQUIRED');
function within(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
// The executable wrapper owns sibling environments. Admit only its exact
// physical start record bound to this attempt's cwd, never the wider test tree.
config.ownedRuntime = value => {
  const root = physical(value);
  if (root !== config.parent && within(config.parent, root)) return root;
  if (path.dirname(root) !== config.runtimeParent || !/^environment-[0-9a-f-]+$/.test(path.basename(root))) throw Error('QUALIFICATION_RUNTIME_REQUIRED');
  const started = JSON.parse(fs.readFileSync(physical(path.join(root, 'started.public.json')), 'utf8'));
  if (path.resolve(started.environmentRoot) !== root || !within(config.parent, physical(started.cwd))) throw Error('QUALIFICATION_RUNTIME_BINDING_REQUIRED');
  return root;
};
module.exports = Object.freeze(config);
