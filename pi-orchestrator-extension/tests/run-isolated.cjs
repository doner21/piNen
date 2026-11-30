#!/usr/bin/env node
'use strict';
/** Fresh per-file state. Evidence is retained unless complete tree settlement is qualified. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const TESTS_ROOT = path.join(ROOT, 'tests');

function createRunner({ filesystem = fs, temporary = os.tmpdir, environment = process.env,
  spawn = cp.spawn, accountant, record = () => {} } = {}) {
  function physical(directory) {
    const resolved = path.resolve(directory);
    for (let current = resolved;; current = path.dirname(current)) {
      const stat = filesystem.lstatSync(current);
      if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw Error('TEST_ISOLATION_PHYSICAL_ROOT_REQUIRED');
      if (current === path.dirname(current)) break;
    }
    if (filesystem.realpathSync.native(resolved) !== resolved) throw Error('TEST_ISOLATION_CANONICAL_ROOT_REQUIRED');
    return resolved;
  }
  function resolveTest(argument) {
    const file = path.resolve(ROOT, argument), relative = path.relative(TESTS_ROOT, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || path.extname(file).toLowerCase() !== '.cjs') throw Error(`Refusing non-test entrypoint: ${argument}`);
    physical(file);
    if (!filesystem.statSync(file).isFile()) throw Error('TEST_ENTRYPOINT_NOT_FILE');
    return file;
  }
  async function run(requested) {
    if (!requested.length) throw Error('TEST_ENTRYPOINTS_REQUIRED');
    // Validate all entrypoints and temporary ancestors before the first write.
    const files = requested.map(resolveTest), parent = physical(temporary());
    if (!accountant || typeof accountant.launch !== 'function') throw Error('TEST_TREE_ACCOUNTANT_REQUIRED');
    let firstFailure = 0;
    for (const file of files) {
      const owner = filesystem.mkdtempSync(path.join(parent, `pi-orchestrator-test-${process.pid}-`));
      physical(owner);
      const agent = path.join(owner, 'agent');
      filesystem.mkdirSync(agent);
      const home = path.join(owner, 'home'), appData = path.join(home, 'AppData', 'Roaming'),
        localAppData = path.join(home, 'AppData', 'Local'), cache = path.join(owner, 'cache');
      for (const directory of [home, appData, localAppData, cache]) filesystem.mkdirSync(directory, { recursive: true });
      const settings = { defaultProjectTrust: 'never', retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
        compaction: { enabled: false }, cacheWarming: 'off' };
      filesystem.writeFileSync(path.join(agent, 'settings.json'), JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
      const env = { ...environment, PI_CODING_AGENT_DIR: agent,
        PI_ORCHESTRATOR_TEST_RUNS_OWNER: owner, PI_ORCHESTRATOR_RUNS_ROOT: path.join(owner, 'legacy'),
        PI_ORCHESTRATOR_NEXT_RUNS_ROOT: path.join(owner, 'next'), TMP: owner, TEMP: owner, TMPDIR: owner,
        HOME: home, USERPROFILE: home, APPDATA: appData, LOCALAPPDATA: localAppData,
        PSModuleAnalysisCachePath: path.join(cache, 'ModuleAnalysisCache'),
        XDG_CACHE_HOME: cache, npm_config_cache: path.join(owner, 'npm-cache'), NODE_COMPILE_CACHE: path.join(owner, 'node-compile-cache') };
      const relative = path.relative(ROOT, file).replaceAll('\\', '/');
      record({ kind: 'test-entry', file: relative, owner, agent, retry: settings.retry });
      // The adapter must account root + descendants/helpers at creation, including
      // failed launches, then independently qualify settlement. A root close is
      // not a tree proof. No exit hook deletes unqualified evidence.
      let result;
      try {
        // Only the actual ESM freeze/preparation seam needs Node's VM module API.
        const args = relative === 'tests/test-round10-1-freeze-inputs.cjs' ? ['--experimental-vm-modules', file] : [file];
        result = await accountant.launch({ executable: process.execPath, args, options: { cwd: ROOT, env, stdio: 'inherit', windowsHide: true }, spawn, owner, evidenceOwner: parent });
      } catch (error) {
        record({ kind: 'test-launch-failed', file: relative, owner, cleanup: 'unqualified' });
        throw error;
      }
      record({ kind: 'test-complete', file: relative, owner, code: result.code, signal: result.signal, cleanup: result.cleanup, rootPid: result.pid });
      if (result.cleanup !== 'qualified') throw Error(`TEST_TREE_SETTLEMENT_UNQUALIFIED:${owner}`);
      filesystem.rmSync(owner, { recursive: true, force: true });
      record({ kind: 'root-removed', owner });
      if (result.code !== 0 || result.signal !== null) {
        // Only an ordinarily failed, qualified test may continue. Launch errors
        // and unknown tree settlement above still stop and retain evidence.
        const status = typeof result.code === 'number' && result.code > 0 ? result.code : 1;
        if (!firstFailure) firstFailure = status;
        console.error(`TEST_FILE_FAILED ${relative} code=${result.code} signal=${result.signal}`);
      }
    }
    return firstFailure;
  }
  return { run, physical, resolveTest };
}

module.exports = { createRunner };
if (require.main === module) {
  // Default normal-machine CLI installs ordinary glue; no environment boolean
  // can assert native ownership or cleanup success.
  const integration = require('./fixtures/round10-ordinary-accounting.cjs').install();
  createRunner({ accountant: integration, record: integration?.record }).run(process.argv.slice(2))
    .then(code => { process.exitCode = code; })
    .catch(error => { console.error(error?.stack || error); process.exitCode = 1; });
}
