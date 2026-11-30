'use strict';
// Separate V8/global environment. The stock projection adapter intentionally
// configures import-time paths; those paths must never escape into the owner.
const { parentPort, workerData } = require('node:worker_threads');
const { pathToFileURL } = require('node:url');
(async () => {
  try {
    if (workerData.kind === 'setup') {
      const fs = require('node:fs'), path = require('node:path');
      const { prepareCoordinator } = await import(pathToFileURL(path.resolve(__dirname, '../../skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
      await prepareCoordinator(workerData.requestFile);
      const report = JSON.parse(fs.readFileSync(path.join(path.dirname(workerData.requestFile), 'setup-check.json'), 'utf8'));
      parentPort.postMessage({ report });
      return;
    }
    if (workerData.kind === 'closure') {
      const path = require('node:path'), { createRequire } = require('node:module');
      const jiti = createRequire(workerData.cli)('jiti')(workerData.cli, { interopDefault: true, moduleCache: false, fsCache: false });
      const { assessProcessTree } = await jiti.import(path.join(workerData.sourceRoot, 'pi-orchestrator-extension/src/process-generation.ts'));
      parentPort.postMessage({ tree: assessProcessTree(workerData.tree, { rows: [] }) });
      return;
    }
    if (workerData.kind === 'l2') {
      const fs = require('node:fs'), path = require('node:path'), { createRequire } = require('node:module');
      const cfg = JSON.parse(fs.readFileSync(workerData.configPath, 'utf8'));
      const jiti = createRequire(cfg.sdkEntry)('jiti')(cfg.sdkEntry, { interopDefault: true, moduleCache: false, fsCache: false });
      const { snapshotProcesses } = await jiti.import(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/process-generation.ts'));
      const helpers = workerData.helpers.helpers;
      const active = helpers.filter(h => h.stage === 'launch' && !helpers.some(c => c.stage === 'closure' && c.pid === h.pid && c.agent === h.agent));
      const activeWorkers = active.map(h => {
        const tree = h.processTree;
        if (!Number.isSafeInteger(tree?.rootPid) || !tree?.rootBorn) return { agent: h.agent, liveness: 'unknown' };
        const sample = snapshotProcesses(tree.rootPid);
        const row = sample.rows.find(p => p.pid === tree.rootPid && p.born === tree.rootBorn);
        return { agent: h.agent, pid: tree.rootPid, born: tree.rootBorn, observedAt: new Date().toISOString(), liveness: row ? 'alive' : 'unknown', ...(row ? {} : { reason: sample.error || 'kernel-generation-unproven' }) };
      });
      parentPort.postMessage({ observedAt: new Date().toISOString(), going: activeWorkers.some(h => h.liveness === 'alive') ? 'going' : 'unknown', activeWorkers });
      return;
    }
    const { readCurrentProjection } = await import(pathToFileURL(workerData.adapter).href);
    const projection = await readCurrentProjection(workerData.configPath, workerData.runId);
    parentPort.postMessage({ projection });
  } catch {
    parentPort.postMessage({ error: 'CURRENT_PROJECTION_UNAVAILABLE' });
  }
})();
