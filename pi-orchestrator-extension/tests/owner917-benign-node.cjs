'use strict';
// Benign finite stock-Node source fixture, never an observer/protocol emulator.
const { createHash } = require('node:crypto');
process.stdin.resume();
process.stdin.once('end', () => {
  process.stdout.write(JSON.stringify({ pid: process.pid, birth: new Date(performance.timeOrigin).toISOString(), execPath: process.execPath, cwd: process.cwd(), args: process.argv.slice(1), environment: createHash('sha256').update(JSON.stringify(process.env)).digest('hex'), input: 'empty-eof' }) + '\n');
});
