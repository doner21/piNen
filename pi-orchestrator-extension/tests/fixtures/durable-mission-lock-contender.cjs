'use strict';
// Explicit ready -> acquire -> held/blocked -> release protocol. No polling,
// subprocess, wall clock, hold delay, or process-liveness OS operation.
function contender({ mission, mode, targetRoot, workspace, runId, pid }) {
  let state = 'ready', handle;
  return {
    get state() { return state; },
    acquire() {
      if (state !== 'ready') throw Error('CONTENDER_NOT_READY');
      try {
        if (mode === 'lease') {
          const canonical = require('node:fs').realpathSync(workspace);
          handle = mission.FileWorkspaceLease.acquire({ leaseRoot: targetRoot, workspacePath: canonical,
            workspaceFingerprint: mission.computeWorkspaceFingerprint(canonical), runId, missionHash: 'c'.repeat(64) });
        } else if (mode === 'journal') handle = mission.FileMissionJournal.open(targetRoot, runId);
        else throw Error('UNKNOWN_CONTENDER_MODE');
        state = 'held';
        return { result: 'acquired', pid };
      } catch (error) {
        state = 'blocked';
        return { result: 'blocked', code: error.code, message: error.message, pid };
      }
    },
    release() {
      if (state !== 'held') throw Error('CONTENDER_NOT_HELD');
      if (mode === 'lease') handle.release();
      else handle.close();
      state = 'released';
    },
  };
}
module.exports = { contender };
