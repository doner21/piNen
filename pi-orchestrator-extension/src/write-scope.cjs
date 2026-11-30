'use strict';
// Existing write-set matcher, shared with the model-free raw-data gate.
const path = require('node:path');
function normalizeWriteSetEntry(entry) {
  let normalized = String(entry ?? '').trim().replace(/\\/g, '/');
  while (normalized.startsWith('./')) normalized = normalized.slice(2);
  return normalized.replace(/\/{2,}/g, '/');
}
function isWindowsReservedDevicePath(entry, platform = process.platform) {
  return platform === 'win32' && normalizeWriteSetEntry(entry).split('/').filter(Boolean).some(s => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}
const absolute = entry => path.isAbsolute(entry) || /^[a-zA-Z]:\//.test(entry);
function relativeVariant(entry, cwd) {
  const normalized = normalizeWriteSetEntry(entry);
  if (!absolute(normalized)) return undefined;
  const trailing = normalized.endsWith('/');
  const native = value => value.replace(/\//g, path.sep);
  const file = path.resolve(native(trailing ? normalized.slice(0, -1) : normalized)), root = path.resolve(native(normalizeWriteSetEntry(cwd)));
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !rel || rel === '.') return undefined;
  return normalizeWriteSetEntry(rel) + (trailing ? '/' : '');
}
function matches(entry, file) {
  const normalized = normalizeWriteSetEntry(entry).toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('*')) {
    const pattern = normalized.split(/(\*\*|\*)/).map(part => part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('');
    return new RegExp('^' + pattern + '$').test(file);
  }
  return normalized.endsWith('/') ? file.startsWith(normalized) : file === normalized;
}
function fileMatchesWriteSet(file, allowed, cwd) {
  const normalized = normalizeWriteSetEntry(file).toLowerCase();
  if (!normalized || isWindowsReservedDevicePath(normalized)) return true;
  return allowed.some(entry => matches(entry, normalized) || cwd && relativeVariant(entry, cwd) && matches(relativeVariant(entry, cwd), normalized));
}
function planEntriesOutsideContract(planSet, contractSet) {
  const contract = contractSet.map(entry => normalizeWriteSetEntry(entry).toLowerCase());
  return planSet.map(normalizeWriteSetEntry).filter(entry => entry && !isWindowsReservedDevicePath(entry))
    .filter(entry => !fileMatchesWriteSet(entry, contractSet) && !contract.includes(entry.toLowerCase()));
}
module.exports = { normalizeWriteSetEntry, isWindowsReservedDevicePath, fileMatchesWriteSet, planEntriesOutsideContract };
