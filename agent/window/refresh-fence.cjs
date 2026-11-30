'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { physical } = require('../shared-login/selector.cjs');

// Shared with the code installer. Both sides acquire before admission/readback
// and hold until their operation finishes. Never steal or age out this lock.
function tryRefreshFence(cli) {
 const parent = path.dirname(physical(cli));
 const dist = path.basename(parent) === 'bundle' ? path.dirname(parent) : parent;
 if (path.basename(dist) !== 'dist' || path.basename(cli) !== 'cli.js') throw Error('Invalid Pi installation');
 const directory = physical(path.dirname(dist));
 const lock = path.join(directory, '.shared-login-code.lock');
 let fd;
 try { fd = fs.openSync(lock, 'wx', 0o600); }
 catch (e) { if (e.code === 'EEXIST') return; throw e; }
 let released = false;
 return () => {
  if (released) return;
  released = true;
  try {
   const opened = fs.fstatSync(fd, { bigint: true });
   const found = fs.lstatSync(lock, { bigint: true });
   if (!found.isFile() || found.nlink !== 1n || opened.dev !== found.dev || opened.ino !== found.ino) throw Error('Refresh fence ownership changed');
   fs.unlinkSync(lock);
  } finally { fs.closeSync(fd); }
 };
}
module.exports = { tryRefreshFence };
