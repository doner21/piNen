'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');

// Plain selected absolute executable; namespace spelling breaks the handshake.
// Keep source-hash identity, protocol, cwd, environment and hidden stdio intact.
function spawnObserver(nativeRoot, sourceHash, nativeAcquisitionFixture, pipeName, token, options) {
  const executable = path.join(nativeRoot, '.build', `windows-job-observer-${sourceHash}${nativeAcquisitionFixture ? '-acquisition-test' : ''}.exe`);
  return spawn(executable, [pipeName, token], {
    cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
}
module.exports = { spawnObserver };
