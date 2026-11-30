'use strict';
// Process-free bridge to the already reviewed helper/handoff regressions.
require('../../agent/extensions/tests/subagent-lifecycle.test.cjs');
import('../../agent/skills/headless-orchestration/tests/test-host-dispatch-bug8.mjs')
  .catch(error => { console.error(error); process.exitCode = 1; });
