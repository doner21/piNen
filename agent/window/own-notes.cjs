'use strict';
// Private filesystem policy, not a JSON reader, discovery service or source of
// host authority. Only bootstrap holds these records. No pathname in errors.
const fs = require('node:fs/promises');
const { constants: C } = require('node:fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const MAX_BYTES = 64 * 1024;
const fields = ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs'];
class NotesRefusal extends Error {
 constructor(code) { super('Own-notes refused.'); this.code = code; }
}
const refuse = code => { throw new NotesRefusal(code); };
const same = (a, b) => fields.every(k => a[k] === b[k]);
function spelling(value) {
 if (typeof value !== 'string' || !value || value.length > 4096 || value.normalize('NFC') !== value ||
     /[\\:\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(value) ||
     !value.startsWith('/') || value.startsWith('//')) refuse('unsafe-path');
 const parts = value === '/' ? [] : value.slice(1).split('/');
 if (parts.length > 128 || parts.some(p => !p || p === '.' || p === '..' || /[<>"|?*]/.test(p) || /[. ]$/.test(p) ||
     /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(p))) refuse('unsafe-path');
 return value;
}
function supported() {
 // Node's Windows flags do NOT provide verified reparse/locality or handle-
 // relative no-follow traversal. Do not turn a host boolean into that guarantee.
 // Linux procfs descriptor traversal is the useful supported implementation.
 if (process.platform !== 'linux' || path.sep !== '/' ||
     ![C.O_NOFOLLOW, C.O_NONBLOCK, C.O_DIRECTORY].every(v => Number.isInteger(v) && v > 0) ||
     typeof fs.statfs !== 'function') refuse('unsupported-filesystem');
}
function regular(st, directory) {
 if (!st || fields.some(k => typeof st[k] !== 'bigint') || st.dev < 0n || st.ino <= 0n || st.nlink < 1n ||
     st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile()) || (!directory && st.nlink !== 1n)) refuse('unsafe-file');
}
// Deliberately finite local kernel filesystem types. In particular, no NFS,
// CIFS, FUSE, overlay, proc or unknown backing store can certify notes bytes.
const localTypes = new Set([0xef53n, 0x58465342n, 0x9123683en, 0x01021994n]);
function beneath(root, file) {
 spelling(file);
 if (!file.startsWith(root === '/' ? '/' : root + '/') || file === root || !/\.(?:txt|md)$/.test(file)) refuse('unsafe-path');
 return file;
}
async function walk(file, directory, current, consume) {
 supported(); spelling(file);
 const check = () => { if (current() !== true) refuse('stale-selection'); };
 const step = async work => { check(); const result = await work(); check(); return result; };
 const opened = [];
 let value, failure;
 try {
  check();
  if ((await step(() => fs.statfs('/proc/self/fd', { bigint: true }))).type !== 0x9fa0n) refuse('unsupported-filesystem');
  const names = file === '/' ? ['/'] : ['/', ...file.slice(1).split('/')];
  const entries = []; let absolute = '';
  for (let i = 0; i < names.length; i++) {
   const isDirectory = i < names.length - 1 || directory;
   absolute = i === 0 ? '/' : path.join(absolute, names[i]);
   const st = await step(() => fs.lstat(absolute, { bigint: true })); regular(st, isDirectory);
   if (await step(() => fs.realpath(absolute)) !== absolute) refuse('unsafe-path');
   // Resolve ONE component relative to a pinned checked parent. Swapping any
   // pathname ancestor cannot redirect an open into an unchecked outside tree.
   const via = i === 0 ? '/' : `/proc/self/fd/${opened[i - 1].fd}/${names[i]}`;
   check();
   const handle = await fs.open(via, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | (isDirectory ? C.O_DIRECTORY : 0));
   opened.push(handle); check(); // even stale opens are closed below
   if (!Number.isSafeInteger(handle.fd) || handle.fd < 0) refuse('unsafe-file');
   const actual = await step(() => handle.stat({ bigint: true })); regular(actual, isDirectory);
   if (!same(st, actual)) refuse('changed-file');
   const descriptor = `/proc/self/fd/${handle.fd}`;
   if (await step(() => fs.realpath(descriptor)) !== absolute) refuse('changed-file');
   if (!localTypes.has((await step(() => fs.statfs(descriptor, { bigint: true }))).type)) refuse('unsupported-filesystem');
   entries.push(Object.freeze({ path: absolute, st: Object.freeze(st) }));
  }
  const validate = async () => {
   for (let i = 0; i < entries.length; i++) {
    const e = entries[i], dir = i < entries.length - 1 || directory;
    const st = await step(() => fs.lstat(e.path, { bigint: true })); regular(st, dir);
    if (!same(e.st, st) || !same(e.st, await step(() => opened[i].stat({ bigint: true }))) ||
        await step(() => fs.realpath(e.path)) !== e.path ||
        await step(() => fs.realpath(`/proc/self/fd/${opened[i].fd}`)) !== e.path) refuse('changed-file');
   }
  };
  await validate(); check();
  value = await consume(Object.freeze(entries), opened.at(-1), step, validate);
  check(); await validate();
 } catch (error) { failure = error instanceof NotesRefusal ? error : new NotesRefusal('read-uncertain'); }
 // Join every acquired handle, including siblings after a failed close. Never
 // accept a snapshot (or throw an OS/content-bearing error) before this suffix.
 for (const handle of opened.reverse()) {
  try { await handle.close(); } catch { failure = new NotesRefusal('close-uncertain'); }
 }
 if (failure) throw failure;
 check();
 return value;
}
function contains(boundary, entries) {
 if (boundary.length > entries.length || boundary.some((e, i) => e.path !== entries[i].path || !same(e.st, entries[i].st))) refuse('changed-file');
}
async function approveRoot(root, current) {
 if (process.platform === 'win32') return windows('approveRoot', root, current);
 spelling(root);
 return walk(root, true, current, entries => Object.freeze({ root, entries }));
}
async function selectFile(boundary, file, current) {
 if (process.platform === 'win32') return windows('selectFile', boundary, file, current);
 beneath(boundary.root, file);
 return walk(file, false, current, entries => {
  contains(boundary.entries, entries);
  const size = entries.at(-1).st.size;
  if (size <= 0n || size > BigInt(MAX_BYTES)) refuse('invalid-content');
  return Object.freeze({ boundary, file, entries });
 });
}
async function capture(selection, current) {
 if (process.platform === 'win32') return windows('capture', selection, current);
 return walk(selection.file, false, current, async (entries, handle, step, validate) => {
  contains(selection.boundary.entries, entries); contains(selection.entries, entries);
  const initial = entries.at(-1).st;
  if (initial.size <= 0n || initial.size > BigInt(MAX_BYTES)) refuse('invalid-content');
  const take = async () => {
   const buffer = Buffer.alloc(MAX_BYTES + 1); let length = 0;
   while (length < buffer.length) {
    const result = await step(() => handle.read(buffer, length, buffer.length - length, length));
    const n = result?.bytesRead;
    if (!Number.isInteger(n) || n < 0 || n > buffer.length - length) refuse('read-uncertain');
    if (!n) break;
    length += n;
   }
   if (length !== Number(initial.size) || length > MAX_BYTES || !same(initial, await step(() => handle.stat({ bigint: true })))) refuse('changed-file');
   await validate();
   return buffer.subarray(0, length);
  };
  const first = await take(), second = await take();
  if (!first.equals(second)) refuse('changed-file');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(first); }
  catch { refuse('invalid-content'); }
  // Preserve accepted bytes as text, including BOM/CRLF/trailing whitespace.
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)) refuse('invalid-content');
  return text; // immutable string; never a future pathname reread
 });
}
async function windows(operation, ...args) {
 try { return await require('./own-notes-win32.cjs')[operation](...args); }
 catch (error) { throw new NotesRefusal(error?.code || 'read-uncertain'); }
}
module.exports = { MAX_BYTES, NotesRefusal, approveRoot, selectFile, capture };
