'use strict';
// Source-owned fixed loader: no environment/request path, discovery, fallback
// or owner-launch compilation. Installation of this binary is a separate step.
const path = require('node:path');
const { TextDecoder } = require('node:util');
const roots = new WeakMap(), selections = new WeakMap();
let addon;
class WindowsNotesRefusal extends Error {
 constructor(code) { super('Own-notes refused.'); this.code = code; }
}
const refuse = code => { throw new WindowsNotesRefusal(code); };
function spelling(value) {
 if (typeof value !== 'string' || !value || value.length > 4096 || value.normalize('NFC') !== value ||
     !/^[A-Z]:\\/.test(value) || /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff/]/u.test(value)) refuse('unsafe-path');
 return value;
}
function native() {
 if (process.platform !== 'win32' || process.arch !== 'x64') refuse('unsupported-filesystem');
 try { return addon ||= require(path.join(__dirname, 'native', 'own-notes-win32.node')); }
 catch { refuse('unsupported-filesystem'); }
}
function call(work) {
 try { return work(); }
 catch (error) {
  if (error instanceof WindowsNotesRefusal) throw error;
  const codes = ['unsafe-path', 'unsafe-file', 'changed-file', 'read-uncertain', 'close-uncertain',
   'invalid-content', 'stale-selection', 'unsupported-filesystem', 'resource-bound'];
  refuse(codes.includes(error?.code) ? error.code : 'read-uncertain');
 }
}
function check(current) { if (current() !== true) refuse('stale-selection'); }
async function approveRoot(root, current) {
 spelling(root); check(current);
 const value = call(() => native().approveRoot(root)); check(current);
 const token = Object.freeze(Object.create(null)); roots.set(token, value); return token;
}
async function selectFile(boundary, file, current) {
 spelling(file); check(current);
 const root = roots.get(boundary); if (!root) refuse('stale-selection');
 const value = call(() => native().selectFile(root, file)); check(current);
 const token = Object.freeze(Object.create(null)); selections.set(token, { value, invalid: false }); return token;
}
async function capture(selection, current) {
 check(current);
 const record = selections.get(selection); if (!record || record.invalid) refuse('stale-selection');
 try {
  const bytes = call(() => native().capture(record.value)); check(current);
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 65536) refuse('invalid-content');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { refuse('invalid-content'); }
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)) refuse('invalid-content');
  check(current); return text;
 } catch (error) { record.invalid = true; throw error; }
}
module.exports = { approveRoot, selectFile, capture };
