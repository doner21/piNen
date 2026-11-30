'use strict';
// Causal production composition, with only filesystem/process effects and
// unrelated prerequisites controlled. No actual Python or OS child is used.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
module.exports = async function pythonEnvironment(root, setup, prepared) {
  assert.equal(process.platform, 'win32', 'Windows production resolver must run, not be skipped');
  const freshness = require('../../../extensions/lib/runtime-freshness.cjs');
  const binding = require('../../../extensions/lib/l2-request-binding.cjs');
  const producer = require('../../../extensions/headless-coordinator/launch.cjs');
  const approved = 'C:/Users/you/AppData/Local/Programs/Python/Python312';
  const oldPath = 'C:/Program Files/Git/bin;C:/Program Files/Git/cmd;C:/Program Files/nodejs;C:/Windows/System32';
  const fixedPath = oldPath + ';' + approved;
  const executable = path.resolve(approved, 'python.exe');
  const launchFile = path.join(root, 'agent/extensions/headless-coordinator/launch.cjs');
  const source = fs.readFileSync(launchFile, 'utf8');
  // Exact pre-repair producer, not a guessed mapping or substituted selector.
  const baseline = source.replace("PATH: '" + fixedPath + "'", "PATH: '" + oldPath + "'");
  assert.ok(baseline.includes("PATH: '" + oldPath + "'"));
  const module = { exports: {} };
  vm.runInNewContext(baseline, { module, exports: module.exports, require: createRequire(launchFile),
    __dirname: path.dirname(launchFile), process, Buffer, performance }, { filename: launchFile });
  const parent = process.env.TEMP || process.env.TMPDIR;
  assert.ok(path.isAbsolute(parent)); freshness.physical(parent);
  const inside = (a, b) => { const r = path.relative(a, b); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
  assert.equal(inside(root, parent) || inside(parent, root), false);
  const scratch = fs.mkdtempSync(path.join(parent, 'item2-python-'));
  for (const name of ['home', 'cache']) fs.mkdirSync(path.join(scratch, name));
  freshness.physical(scratch);
  const models = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => ({ id, provider: 'openai-codex', api: 'openai-codex-responses', reasoning: true,
    input: ['text'], baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 100, maxTokens: 50 }));
  const requestedHelpers = [
    { agent: 'coder', provider: 'openai-codex', model: 'gpt-6.1-sol', thinkingLevel: 'high' },
    { agent: 'reviewer', provider: 'openai-codex', model: 'gpt-6-astra', thinkingLevel: 'high' },
  ];
  const normalize = file => path.resolve(file).toLowerCase();
  const ancestors = new Set();
  for (let p = path.dirname(executable); ; p = path.dirname(p)) { ancestors.add(normalize(p)); if (path.dirname(p) === p) break; }
  const original = { exists: fs.existsSync, stat: fs.lstatSync, realpath: fs.realpathSync.native };
  let present, attempted, spawns, closed, opened, descriptors;
  const stat = isFile => ({ isFile: () => isFile, isDirectory: () => !isFile, isSymbolicLink: () => false, nlink: 1 });
  try {
    // No installation/owner-path reads: regular canonical Python file and its
    // ancestors are virtual; actual producer scratch was physically admitted.
    fs.existsSync = file => { attempted.push(path.resolve(file)); return present && normalize(file) === normalize(executable); };
    fs.lstatSync = (file, ...args) => normalize(file) === normalize(executable) ? stat(true)
      : ancestors.has(normalize(file)) ? stat(false) : original.stat(file, ...args);
    fs.realpathSync.native = (file, ...args) => normalize(file) === normalize(executable) ? path.resolve(file) : original.realpath(file, ...args);
    for (const level of [2, 3]) for (const scenario of ['prior', 'repaired', 'absent']) {
      present = scenario !== 'absent'; attempted = []; spawns = closed = opened = 0; descriptors = new Set();
      const expectedEnvironment = producer.outerEnvironment(scratch);
      const filesystem = {
        openSync(file, flags, mode) { assert.equal(flags, 'wx'); assert.equal(mode, 0o600); assert.equal(path.dirname(file), scratch); descriptors.add(++opened); return opened; },
        closeSync(fd) { assert.ok(descriptors.delete(fd)); },
        statSync: () => ({ size: 14 }),
        readFileSync: file => file.endsWith('.stderr') ? '' : 'Python 3.12.0\n',
      };
      const request = { level, task: 'Only authorized output', cwd: root, sourceRoot: root, evidenceRoots: [], writeSet: ['out.txt'], publicModels: models,
        ...(level === 2 ? { requestedHelpers } : {}), compositionIntent: binding.acceptComposition(level === 2 ? requestedHelpers : undefined, level, level === 2), dryRun: true };
      const dependencies = {
        directory: value => value, writable: () => true,
        resolveRuntime: () => ({ cli: '/inert/cli.js', packageRoot: '/inert/runtime' }), admitPreparationNode() {},
        gitFiles: () => ({ stdout: 'inert' }), readGitOutput: () => 'a'.repeat(40),
        selection: () => '/inert/shared', validateInstallations() {}, sharedPreflight: (_cfg, _env, selected) => selected,
        probeTool(name, environment, run) {
          if (name !== 'python') return { unrelatedPrerequisite: true };
          // Keep the actual default resolver AND actual probe lifecycle.
          return setup.probeTool(name, environment, run, { filesystem,
            spawnChild(command, args, options) {
              spawns++; assert.equal(command, executable); assert.deepEqual(args, ['-I', '-S', '--version']);
              assert.equal(options.cwd, scratch); assert.deepEqual(options.env, expectedEnvironment);
              assert.equal(options.windowsHide, true); assert.equal(options.shell, false); assert.deepEqual(options.stdio, ['ignore', 1, 2]);
              const child = new EventEmitter(); child.pid = 123;
              queueMicrotask(() => { child.emit('spawn'); assert.equal(descriptors.size, 2); child.emit('close', 0, null); closed++; });
              return child;
            },
          });
        },
      };
      if (scenario === 'prior') dependencies.outerEnvironment = module.exports.outerEnvironment;
      const result = await setup.inspectSetup(request, scratch, dependencies);
      const report = result.collector.report();
      const row = report.checks.find(check => check.id === 'tool.python');
      assert.equal(report.schemaVersion, 1); assert.equal(report.modelRequests, 0);
      assert.equal(prepared.mayDispatchSetup(report, request.dryRun), false);
      assert.ok(report.checks.filter(check => check.id !== 'tool.python').every(check => ['ok', 'not-applicable'].includes(check.status)));
      const succeeds = scenario === 'repaired';
      assert.equal(row.status, succeeds ? 'ok' : 'error', level + ':' + scenario + ': real producer-to-resolver outcome');
      assert.equal(report.status, succeeds ? 'ready' : 'refused');
      assert.equal(spawns, succeeds ? 1 : 0); assert.equal(closed, spawns); assert.equal(descriptors.size, 0);
      const expectedPath = scenario === 'prior' ? oldPath : fixedPath;
      assert.equal(result.environment.PATH, expectedPath);
      assert.deepEqual(attempted, expectedPath.split(';').map(dir => path.resolve(dir, 'python.exe')));
      assert.ok(attempted.every(file => !/WindowsApps|[\\/]py\.exe$/i.test(file)));
      for (const key of ['HOME', 'USERPROFILE']) assert.equal(result.environment[key], path.join(scratch, 'home'));
      assert.equal(result.environment.APPDATA, path.join(scratch, 'home/roaming'));
      assert.equal(result.environment.XDG_CONFIG_HOME, path.join(scratch, 'home/config'));
      assert.equal(result.environment.PSModuleAnalysisCachePath, path.join(scratch, 'cache/ModuleAnalysisCache'));
      assert.equal(result.environment.PI_NODE_PATH, 'C:/Program Files/nodejs/node.exe');
      if (succeeds) {
        const value = result.collector.values.get('tool.python');
        assert.equal(value.executable, executable); assert.equal(value.version, '3.12.0');
        assert.equal(value.closeCode, 0); assert.equal(value.signal, null); assert.equal(value.pid, 123);
      } else {
        assert.equal(row.code, 'SETUP_CHECK_REFUSED'); assert.equal(opened, 0);
        assert.deepEqual(report.checks.filter(check => ['error', 'blocked'].includes(check.status)).map(check => check.id), ['tool.python']);
      }
    }
  } finally { fs.existsSync = original.exists; fs.lstatSync = original.stat; fs.realpathSync.native = original.realpath; }
};
