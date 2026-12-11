'use strict';

// Candidate contract only. The caller owns the job map and supplies an adapter
// that holds stable physical objects/parent entries through the mutation.
// There is deliberately no drive map, filesystem fallback or production wiring.
const subtree = Object.freeze({ song_updates: 'song_updates', 'song-discrepancy-test': 'song-discrepancy-test' });
const operands = Object.freeze({
  create: { path: 'missing' }, write: { path: 'file' }, remove: { path: 'file' },
  mkdir: { path: 'missing' }, rename: { from: 'file', to: 'missing' },
  copy: { from: 'file', to: 'missing' }, replace: { from: 'file', to: 'file' },
});
const refuse = () => { throw new Error('Kiosk mutation refused: job or physical path is not established.'); };

function components(path) {
  // Deliberately narrow Win32 grammar: no UNC/device names, streams, DOS short
  // names, ambiguous separators, dot components or trailing dot/space aliases.
  if (typeof path !== 'string' || !/^[A-Z]:\\[^\\]/.test(path)) refuse();
  const parts = path.slice(3).split('\\');
  if (parts.some(part => !/^[\w .-]+$/.test(part) || /^[ .]/.test(part) || /[ .]$/.test(part)
    || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]) *(?:\.|$)/i.test(part))) refuse();
  return [path.slice(0, 3), ...parts];
}

function prefixes(parts) {
  return parts.map((_, i) => parts[0] + parts.slice(1, i + 1).join('\\'));
}

function runKioskMutation(job, jobRoots, request, adapter) {
  const kind = request?.operation;
  if (!Object.hasOwn(subtree, job) || !Object.hasOwn(jobRoots ?? {}, job)
      || !Object.hasOwn(operands, kind) || typeof adapter?.withStablePaths !== 'function') refuse();
  const fields = operands[kind];
  const keys = Object.keys(fields);
  if (Object.keys(request).length !== keys.length + 1 || keys.some(key => !Object.hasOwn(request, key))) refuse();
  const roots = new Map();
  for (const key of Object.keys(jobRoots)) {
    if (!Object.hasOwn(subtree, key)) refuse();
    const parts = components(jobRoots[key]);
    if (parts.at(-1) !== subtree[key]) refuse();
    const folded = parts.map(part => part.toLowerCase());
    for (const other of roots.values()) {
      const common = Math.min(other.length, parts.length);
      if (other.slice(0, common).every((part, i) => part.toLowerCase() === folded[i])) refuse();
    }
    roots.set(key, parts);
  }
  const rootParts = roots.get(job);
  if (!rootParts) refuse();
  const paths = Object.fromEntries(keys.map(key => [key, request[key]]));
  const specs = new Map(prefixes(rootParts).map(path => [path, 'directory']));
  const seen = new Set();
  for (const [key, path] of Object.entries(paths)) {
    const parts = components(path);
    if (parts.length <= rootParts.length || rootParts.some((part, i) => parts[i] !== part) || seen.has(path)) refuse();
    seen.add(path);
    const chain = prefixes(parts);
    chain.forEach((prefix, i) => {
      const type = i === chain.length - 1 ? fields[key] : 'directory';
      if (specs.has(prefix) && specs.get(prefix) !== type) refuse();
      specs.set(prefix, type);
    });
  }
  const inspect = lease => Array.from(specs, ([path, kind]) => {
    const fact = lease.inspect(path);
    if (!fact || fact.finalPath !== path || fact.kind !== kind || fact.reparse !== false
      || (kind === 'file' && fact.links !== 1) || typeof fact.identity !== 'string' || !fact.identity) refuse();
    // For a missing leaf, identity is the held parent entry/reservation, not a guessed file ID.
    return fact.identity;
  });
  let invoked = false, accepting = true;
  let result;
  try {
    adapter.withStablePaths(Object.freeze([...specs.keys()]), lease => {
      if (!accepting || invoked || lease?.stable !== true || typeof lease?.inspect !== 'function' || typeof lease?.mutate !== 'function') refuse();
      const first = inspect(lease);
      if (inspect(lease).some((id, i) => id !== first[i])) refuse();
      invoked = true;
      result = lease.mutate(kind, Object.freeze(paths));
      if (result !== true) refuse();
      return true;
    });
  } catch { refuse(); } finally { accepting = false; }
  if (!invoked || result !== true) refuse();
  return true;
}

module.exports = { runKioskMutation };
