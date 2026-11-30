#!/usr/bin/env node
'use strict';
// Actual npm driver. Ordinary glue installs unchanged actual-worktree ownership.
// External wrapper creation/closure is reported separately, never inferred.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { selectedEntries, verifyCoverage, verifyCompiler } = require('../tests/fixtures/round10-npm-contract.cjs');
const ROOT = path.resolve(__dirname, '..');
function physical(value) {
  assert.ok(path.isAbsolute(value));
  const resolved = path.resolve(value);
  for (let p = resolved;; p = path.dirname(p)) {
    const stat = fs.lstatSync(p);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isFile()) assert.equal(stat.nlink, 1);
    if (p === path.dirname(p)) break;
  }
  assert.equal(fs.realpathSync.native(resolved), resolved);
  return resolved;
}
function sourceSafetyBlockers(relative, text) {
    const blockers = [];
    const ts = require('typescript');
    const ast = ts.createSourceFile(relative, text, ts.ScriptTarget.Latest, true);
    // Call-boundary classification: timeout keys in guard inputs, logical VM
    // bindings and workflow specifications are data, NOT OS launch options.
    // This is deliberately an admission diagnostic, not a JS safety proof.
    const admission = require('../tests/fixtures/round10-ordinary-safety.cjs').fixtureAdmission(ts, ast);
    function visit(node) {
      const reasons = [];
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(ast);
        if (/^set(?:Timeout|Interval)$/.test(callee)) reasons.push('unscoped clock boundary');
        if (/^process\.(?:exit|kill)$/.test(callee)) reasons.push('process-control boundary');
        if (/^(?:git|runGit)$/.test(callee) && !admission.gitWrapper(node.expression) && node.arguments.some(arg => ts.isStringLiteral(arg) && /^(?:commit|push)$/.test(arg.text))) reasons.push('Git mutation boundary');
        if (/^(?:fs\.)?writeFileSync$/.test(callee) && node.arguments.length >= 2) {
          const target = node.arguments[0].getText(ast), bytes = node.arguments[1].getText(ast);
          if (/(?:\.[cm]?js|worker|fake|validator|script)/i.test(target)
            && /(?:set(?:Timeout|Interval)\s*\(|process\.(?:exit|kill)\s*\(|2>NUL)/.test(bytes)) {
            if (/process\.(?:exit|kill)\s*\(/.test(bytes) || !admission.logicalWorkerWrite(node)) reasons.push('generated executable requires explicit logical boundary');
          }
        }
        if (/(?:^|\.)(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)$/.test(callee)) {
          for (const arg of node.arguments) if (ts.isObjectLiteralExpression(arg)) {
            for (const property of arg.properties) if (ts.isPropertyAssignment(property) && property.name.getText(ast) === 'timeout' && property.initializer.kind !== ts.SyntaxKind.NullKeyword) reasons.push('OS subprocess deadline');
          }
        }
      }
      if (reasons.length) blockers.push({ file: relative, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1, reasons });
      ts.forEachChild(node, visit);
    }
    visit(ast);
    return blockers;
}
function safetyBlockers(root, manifest) {
  // Keep every selected entry; this conservative diagnostic is not a JS sandbox.
  const blockers = [...selectedEntries(manifest), 'tests/fake-pi.cjs'].flatMap(relative =>
    sourceSafetyBlockers(relative, fs.readFileSync(path.join(root, relative), 'utf8')));
  for (const relative of ['src/shapes/ssi-single-writer-exclusive-lane.ts', 'src/index.ts', 'README.md', 'PARADIGMS.md']) {
    if (!fs.existsSync(path.join(root, relative))) blockers.push({ file: relative, reasons: ['required authentic operational input absent'] });
  }
  return blockers;
}
async function runOwnedNpm({ scratch, npmCli, accountant, probeVersion = false, probePretest = false }) {
  const { validateNpmCli, createLifecycleAuthority } = require('./round9-runtime.cjs');
  assert.equal(typeof probeVersion, 'boolean');
  assert.equal(typeof probePretest, 'boolean');
  assert.ok(!(probeVersion && probePretest), 'NPM_PROBE_MODE_REQUIRED');
  const config = require('./qualification-roots.cjs');
  scratch = physical(scratch); npmCli = physical(npmCli);
  validateNpmCli(npmCli);
  assert.equal(path.dirname(scratch), config.parent, 'owned prepared scratch required');
  assert.equal(JSON.parse(fs.readFileSync(physical(path.join(scratch, 'prepared.json')))).copy, path.join(scratch, 'copy'));
  assert.equal(ROOT, path.join(scratch, 'copy', 'pi-orchestrator-extension'), 'run exact prepared candidate, never actual-source writes');
  config.ownedRuntime(process.env.ROUND9_OWNED_RUNTIME);
  assert.equal(process.env.npm_config_ignore_scripts, 'true', 'wrapper lifecycle policy remains unchanged');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json')));
  const blockers = safetyBlockers(ROOT, manifest);
  assert.equal(blockers.length, 0, 'NPM_SAFETY_REPAIRS_OR_AUTHENTIC_INPUTS_PENDING: ' + JSON.stringify(blockers));
  assert.ok(accountant && typeof accountant.launch === 'function' && accountant.childPreload, 'NPM_ACCOUNTING_INTEGRATION_REQUIRED');
  const accountingPreload = physical(accountant.childPreload);
  const base = fs.mkdtempSync(path.join(physical(path.join(scratch, 'runs')), 'ordinary-npm-'));
  const ambient = path.join(base, 'ambient-agent'), trace = path.join(base, 'trace');
  fs.mkdirSync(ambient); fs.mkdirSync(trace);
  const settings = Buffer.from('{"retry":{"enabled":true,"provider":{"maxRetries":2}}}\n');
  const auth = Buffer.from('{"sentinel":"synthetic-ordinary-auth-preserve"}\n');
  fs.writeFileSync(path.join(ambient, 'settings.json'), settings, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(path.join(ambient, 'auth.json'), auth, { flag: 'wx', mode: 0o600 });
  const observer = physical(path.join(ROOT, 'tests/fixtures/round10-npm-preload.cjs'));
  const runtime = physical(path.join(ROOT, 'tools/round9-runtime.cjs'));
  const quote = value => JSON.stringify(value);
  const lifecycle = probeVersion ? undefined : createLifecycleAuthority({ scratch, owner: base, cli: npmCli, cwd: ROOT });
  const env = { ...process.env, PI_CODING_AGENT_DIR: ambient, ROUND10_NPM_PROOF: trace,
    ROUND10_NPM_CLI: npmCli,
    ...(lifecycle ? { ROUND10_NPM_LIFECYCLE_KEY: lifecycle.privateKey } : {}),
    // Opt in only in this owned npm child; never mutate the wrapper/parent env.
    npm_config_ignore_scripts: 'false',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--require ' + quote(runtime), '--require ' + quote(accountingPreload), '--require ' + quote(observer)].filter(Boolean).join(' ') };
  const rawDirectory = physical(path.join(scratch, 'accounting'));
  const rawBefore = new Set(rawDirectory ? fs.readdirSync(rawDirectory) : []);
  const launchRequest = { executable: physical(process.execPath), args: [npmCli, ...(probeVersion ? ['--version'] : probePretest ? ['run', 'pretest'] : ['test'])], owner: base,
    options: { cwd: ROOT, env, stdio: 'inherit', windowsHide: true } };
  let outcome, failure;
  try {
    outcome = await accountant.launch(launchRequest);
  } catch (error) { failure = error; }
  const records = fs.readdirSync(trace).filter(name => /^\d+\.jsonl$/.test(name)).flatMap(name => fs.readFileSync(path.join(trace, name), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)));
  records.sort((a, b) => BigInt(a.tick) < BigInt(b.tick) ? -1 : BigInt(a.tick) > BigInt(b.tick) ? 1 : 0);
  const compilerReturns = rawDirectory ? fs.readdirSync(rawDirectory).filter(name => !rawBefore.has(name)
    && /^raw-\d+-[0-9a-f-]+\.jsonl$/.test(name)).flatMap(name => {
      const journal = physical(path.join(rawDirectory, name));
      const events = fs.readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      return events.filter(event => event.kind === 'raw-return').map(event => {
        const attempts = events.filter(attempt => attempt.kind === 'raw-attempt' && attempt.attemptId === event.attemptId);
        assert.equal(attempts.length, 1, 'RAW_UNIQUE_ATTEMPT_REQUIRED');
        assert.equal(attempts[0].callerPid, Number(/^raw-(\d+)-/.exec(name)[1]), 'RAW_JOURNAL_CALLER_REQUIRED');
        return { journal, ...event, attempt: attempts[0] };
      });
    }) : [];
  const result = { launch: { executable: launchRequest.executable, args: launchRequest.args, cwd: launchRequest.options.cwd, callerPid: process.pid },
    compiler: { entry: path.join(config.frozen, 'node_modules/typescript/lib/tsc.js'), args: ['-p', path.join(scratch, 'product-typecheck.json'), '--typeRoots', path.join(config.frozen, 'node_modules/@types')] },
    code: outcome?.code ?? null, signal: outcome?.signal ?? null, npmPid: outcome?.pid, cleanup: outcome?.cleanup ?? 'unqualified', outsideCleanup: outcome?.outside ?? { wrapper: 'unqualified' }, ambientAgent: ambient,
    ambientSettingsUnchanged: fs.readFileSync(path.join(ambient, 'settings.json')).equals(settings),
    ambientAuthUnchanged: fs.readFileSync(path.join(ambient, 'auth.json')).equals(auth) };
  // Retain partial coverage and all failed/unqualified attempts. No evidence
  // deletion in a finally/exit hook. Synthetic ambient cleanup is separate.
  fs.writeFileSync(path.join(base, 'result.json'), JSON.stringify({ result, records, compilerReturns, failure: failure ? 'OWNED_NPM_LAUNCH_FAILED' : undefined }, null, 2));
  if (result.cleanup === 'qualified') {
    lifecycle?.close();
    fs.rmSync(ambient, { recursive: true, force: true });
  }
  if (failure) throw failure;
  if (probeVersion) {
    assert.equal(result.code, 0, 'ACTUAL_NPM_VERSION_LOAD_FAILED');
    assert.equal(result.signal, null);
    assert.equal(result.cleanup, 'qualified', 'NPM_PROBE_SETTLEMENT_UNQUALIFIED');
    assert.ok(result.ambientSettingsUnchanged && result.ambientAuthUnchanged);
    assert.ok(records.some(record => record.kind === 'process-entry' && record.role === 'npm'
      && record.pid === result.npmPid && record.args.length === 1 && record.args[0] === '--version'));
    return { probe: 'actual-npm-version', npmPid: result.npmPid, cleanup: result.cleanup,
      pretest: 'unexecuted', compiler: 'unexecuted', selectedTests: 0, fullCoverage: false,
      outsideCleanup: 'pending_required_outer_return', evidence: base };
  }
  if (probePretest) {
    assert.equal(result.code, 0, 'ACTUAL_NPM_PRETEST_FAILED');
    assert.equal(result.signal, null);
    assert.equal(result.cleanup, 'qualified', 'NPM_PROBE_SETTLEMENT_UNQUALIFIED');
    assert.ok(result.ambientSettingsUnchanged && result.ambientAuthUnchanged);
    const entered = (role, args) => records.find(record => record.kind === 'process-entry'
      && record.role === role && JSON.stringify(record.args) === JSON.stringify(args));
    assert.equal(entered('npm', ['run', 'pretest'])?.pid, result.npmPid);
    const nested = entered('npm', ['run', 'typecheck:next']);
    assert.ok(nested && nested.pid !== result.npmPid, 'ACTUAL_NESTED_NPM_REQUIRED');
    const typecheck = records.find(record => record.kind === 'process-entry' && record.file === 'tests/typecheck-next.cjs');
    const compiler = records.find(record => record.kind === 'process-entry' && record.role === 'typescript');
    assert.ok(typecheck && compiler, 'ACTUAL_PRETEST_COMPILER_REQUIRED');
    assert.ok(records.some(record => record.kind === 'process-complete' && record.pid === typecheck.pid && record.code === 0), 'ACTUAL_PRETEST_COMPILER_REQUIRED');
    const { raw: compilerReturn } = verifyCompiler(records, { ...result.compiler, executable: process.execPath, cwd: ROOT }, compilerReturns);
    assert.equal(path.resolve(ROOT, compiler.file), path.join(config.frozen, 'node_modules/typescript/lib/tsc.js'), 'ACTUAL_FROZEN_COMPILER_REQUIRED');
    assert.deepEqual(compiler.args, ['-p', path.join(scratch, 'product-typecheck.json'), '--typeRoots', path.join(config.frozen, 'node_modules/@types')]);
    assert.ok(!records.some(record => record.kind === 'test-entry' || record.file === 'tests/run-isolated.cjs'), 'PRETEST_PROBE_MUST_NOT_RUN_SUITE');
    return { probe: 'actual-npm-pretest', npmPid: result.npmPid, nestedNpmPid: nested.pid,
      cleanup: result.cleanup, pretest: 'passed', compiler: 'passed', compilerPid: compiler.pid,
      compilerStatusEvidence: compilerReturn?.journal || 'process-complete', selectedTests: 0, fullCoverage: false,
      outsideCleanup: 'pending_required_outer_return', evidence: base };
  }
  const coverage = verifyCoverage(manifest, records, result, compilerReturns);
  // The running wrapper cannot prove its own closure. This result qualifies
  // npm coverage ONLY. The outer creation-bound caller independently waits for
  // the wrapper, driver, preparation and every raw descendant, even on failure.
  return { ...coverage, outsideCleanup: 'pending_required_outer_return', evidence: base };
}
async function runWrappedCommand({ scratch, args, accountant }) {
  require('./round9-runtime.cjs');
  const config = require('./qualification-roots.cjs');
  const integration = require('../tests/fixtures/round10-ordinary-accounting.cjs');
  scratch = physical(scratch);
  assert.equal(path.dirname(scratch), config.parent);
  assert.equal(ROOT, path.join(scratch, 'copy', 'pi-orchestrator-extension'));
  assert.ok(Array.isArray(args) && args.length && args.every(value => typeof value === 'string'));
  const owner = fs.mkdtempSync(path.join(physical(path.join(scratch, 'runs')), 'outside-'));
  const runtime = physical(path.join(ROOT, 'tools/round9-runtime.cjs'));
  const preload = physical(path.join(ROOT, 'tests/fixtures/round10-ordinary-accounting.cjs'));
  const node = physical(process.execPath), wrapper = physical(config.wrapper);
  const command = ['--require', runtime, '--require', preload, wrapper, '--cwd', ROOT, '--', node,
    '--require', runtime, '--require', preload, ...args];
  let marker = '', environment, markerFailure = false, outcome, failure, commandResult;
  const onStdout = bytes => {
    for (const character of bytes.toString('utf8')) {
      if (character === '\n' || character === '\r') {
        const match = /^TEST_ENVIRONMENT (.{1,2048})$/.exec(marker); marker = '';
        if (match) {
          try {
            const found = config.ownedRuntime(match[1]);
            if (environment && environment !== found) throw Error('DUPLICATE_WRAPPER_MARKER');
            environment = found;
          } catch { markerFailure = true; }
        }
      } else marker = (marker + character).slice(-2070);
    }
  };
  // Outside authority is established BEFORE the unchanged wrapper is created.
  // Journals and this manifest remain available after both roots return.
  fs.writeFileSync(path.join(owner, 'command.json'), JSON.stringify({ executable: node, args: command, cleanup: 'unqualified' }), { flag: 'wx' });
  try {
    outcome = await (accountant || integration.install()).launch({ executable: node, args: command, owner,
      options: { cwd: ROOT, env: process.env, stdio: 'inherit' }, onStdout });
    assert.equal(outcome.cleanup, 'qualified', 'OUTSIDE_JOB_SETTLEMENT_UNQUALIFIED');
    assert.equal(outcome.code, 0, 'external wrapper failed');
    assert.equal(outcome.signal, null);
    assert.ok(environment && !markerFailure, 'WRAPPER_RUNTIME_UNQUALIFIED');
    const started = JSON.parse(fs.readFileSync(physical(path.join(environment, 'started.public.json'))));
    commandResult = JSON.parse(fs.readFileSync(physical(path.join(environment, 'settled.public.json'))));
    assert.equal(path.resolve(started.cwd), ROOT);
    assert.equal(path.resolve(started.executable), node);
    assert.equal(commandResult.pid, started.pid);
    assert.equal(commandResult.signal, null);
    assert.ok(Number.isInteger(commandResult.code));
    // These public records describe command status, NOT ownership. The kernel
    // journal above is the authority for the wrapper's entire creation tree.
  } catch (error) { failure = error; }
  const result = { outcome, commandResult, environment, cleanup: outcome?.cleanup || 'unqualified',
    failure: failure ? 'OUTSIDE_COMMAND_UNQUALIFIED' : undefined,
    scope: 'this new creation-bound wrapper tree and waited observer only; no historical adoption' };
  fs.writeFileSync(path.join(owner, 'outside-result.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  if (failure) throw failure;
  return { ...result, evidence: owner };
}
const runNpmVersion = options => runOwnedNpm({ ...options, probeVersion: true });
const runNpmPretest = options => runOwnedNpm({ ...options, probePretest: true });
module.exports = { runOwnedNpm, runNpmVersion, runNpmPretest, runWrappedCommand, safetyBlockers, sourceSafetyBlockers };
if (require.main === module) {
  const argv = process.argv.slice(2);
  const operation = argv[0] === '--outside'
    ? (() => { const scratch = argv[1]; return runWrappedCommand({ scratch,
      args: argv[2] === '--' ? argv.slice(3) : ['--probe-version', '--probe-pretest'].includes(argv[2])
        ? [__filename, argv[2], scratch, argv[3]] : [__filename, scratch, argv[2]] }); })()
    : (argv[0] === '--probe-version' ? runNpmVersion : argv[0] === '--probe-pretest' ? runNpmPretest : runOwnedNpm)({
      scratch: argv[0].startsWith('--probe-') ? argv[1] : argv[0],
      npmCli: argv[0].startsWith('--probe-') ? argv[2] : argv[1],
      accountant: require('../tests/fixtures/round10-ordinary-accounting.cjs').install() });
  operation.then(result => { console.log(JSON.stringify(result)); process.exitCode = result.commandResult?.code || 0; })
    .catch(error => { console.error(error?.stack || error); process.exitCode = 1; });
}
