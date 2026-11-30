'use strict';
// Fixed finite, tool-free rehearsal root. No input, SDK, auth, subprocesses or IO effects.
process.stdout.write(JSON.stringify({ pid: process.pid, birth: new Date(performance.timeOrigin).toISOString(), purpose: 'health-only-benign-root' }) + '\n');
