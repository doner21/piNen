'use strict';
// Standard ordinary-helper operation. No shell, inline code, inherited env or
// caller-selected output/runtime. The existing checked launcher owns test facts.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const checked = require('./run-node-file.cjs');
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const refuse = code => { throw Object.assign(new Error(code), { safeCode: code }); };
function physical(p, kind) {
  if (typeof p !== 'string' || !/^[A-Za-z]:[\\/]/.test(p) || /[\x00-\x1f]/.test(p)) refuse('PATH_FORM');
  const s = p.replaceAll('/', '\\');
  if (path.resolve(s) !== s || s.includes('\\\\') || s.slice(2).includes(':')) refuse('PATH_FORM');
  let at = s.slice(0, 3);
  for (const part of s.slice(3).split('\\')) {
    if (!part || /[. ]$|[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)) refuse('PATH_FORM');
    at = path.join(at, part);
    const stat = fs.lstatSync(at);
    if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) refuse('PATH_LINK');
  }
  if (fs.realpathSync.native(s) !== s) refuse('PATH_CANONICAL');
  const st = fs.statSync(s);
  if (kind === 'dir' ? !st.isDirectory() : !st.isFile()) refuse('PATH_KIND');
  return s;
}
function errorCode(e) {
  return /^[A-Z_]{1,40}$/.test(e?.safeCode || '') ? e.safeCode
    : ['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EMFILE','ENFILE','ENOSPC'].includes(e?.code) ? e.code : 'TOOLING_ERROR';
}
function freshEnvironment(root) {
  physical(root, 'dir');
  for (const name of ['home','profile','appdata','temp','cache']) {
    fs.mkdirSync(path.join(root, name)); physical(path.join(root, name), 'dir');
  }
  return Object.freeze({ SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local')), HOME: path.join(root,'home'), USERPROFILE: path.join(root,'profile'),
    APPDATA: path.join(root,'appdata'), TEMP: path.join(root,'temp'), TMP: path.join(root,'temp'), TMPDIR: path.join(root,'temp'),
    XDG_CACHE_HOME: path.join(root,'cache'), npm_config_cache: path.join(root,'cache'),
    PSModuleAnalysisCachePath: path.join(root,'cache','ps-analysis'),
    PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
    LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' });
}
// Direct-child facts only. The existing enclosing creation-bound helper job
// remains the authority for descendant/whole-launch closure, not this record.
async function launch(root, cwd, argv, onStarted) {
  const facts = { started: false, pid: null, spawnerror: null, setupError: null,
    closecode: null, signal: null, joined: false, launchRequestedAt: new Date().toISOString() };
  let out, err;
  try {
    fs.mkdirSync(root); physical(root,'dir');
    const env = freshEnvironment(root); // Before EVERY spawn, never process.env.
    out = fs.openSync(path.join(root,'stdout.txt'),'wx');
    err = fs.openSync(path.join(root,'stderr.txt'),'wx');
    const child = spawn(NODE, argv, { cwd, env, windowsHide: true, shell: false, detached: false,
      stdio: ['ignore',out,err] });
    await new Promise(resolve => {
      child.once('spawn', () => { facts.started = true; facts.pid = child.pid;
        try { onStarted?.(child.pid); } catch { /* Observation never changes facts. */ }
      });
      child.once('error', e => { facts.spawnerror = errorCode(e); });
      child.once('close', (code, signal) => { facts.closecode = code; facts.signal = signal; facts.joined = true; resolve(); });
    });
  } catch(e) { facts.setupError = errorCode(e); }
  finally {
    for (const fd of [out,err]) if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { facts.setupError = 'DESCRIPTOR_CLOSE'; }
    }
  }
  return facts;
}
const closedOK = r => r?.started === true && Number.isSafeInteger(r.pid) && r.pid > 0
  && r.spawnerror === null && r.setupError === null && r.closecode === 0 && r.signal === null && r.joined === true;
function validateBinding(b) {
  if (!b || Object.keys(b).sort().join(',') !== 'cwd,evidenceRoots,helperCallId,role,sourceRoot,writeSet'
    || !['planner','coder','reviewer'].includes(b.role) || typeof b.helperCallId !== 'string' || !b.helperCallId.length || b.helperCallId.length > 256
    || !Array.isArray(b.writeSet) || !b.writeSet.length || !b.writeSet.every(p => typeof p === 'string' && p.length > 0)
    || !Array.isArray(b.evidenceRoots) || b.evidenceRoots.length > 16) refuse('BINDING_REQUIRED');
  const sourceRoot = physical(b.sourceRoot,'dir');
  if (sourceRoot !== physical(path.resolve(__dirname,'../../../..'),'dir')) refuse('SOURCE_BINDING');
  return Object.freeze({ ...b, sourceRoot, cwd: physical(b.cwd,'dir'), writeSet: Object.freeze([...b.writeSet]),
    evidenceRoots: Object.freeze(b.evidenceRoots.map(p => physical(p,'dir'))) });
}
async function run(binding, test, toolCallId, onProgress) {
  let stage = 'validation', root = null, runnerPid = null;
  const notify = (settled = false) => {
    try { onProgress?.({ schemaVersion: 1, role: binding.role, helperCallId: binding.helperCallId,
      toolCallId, test: reference.test, launchId: reference.launchId, stage, runnerPid, settled }); }
    catch { /* Observation is not test authority or execution policy. */ }
  };
  const reference = { operation: 'pi-test-node-file', role: binding?.role, helperCallId: binding?.helperCallId,
    toolCallId, test: null, requestedTest: test, status: 'UNKNOWN', stage, code: null, scratch: null, resultPath: null, launchId: null,
    syntax: null, bootstrapSyntax: null, runner: null, strictResult: null, testPassed: false };
  try {
    const b = validateBinding(binding);
    if (typeof toolCallId !== 'string' || !toolCallId.length || toolCallId.length > 256) refuse('CALL_BINDING');
    // Fixed producer-bound workspace sibling, never inherited HOME/TEMP,
    // caller output or a scratch override. Unwritable/overlapping parent refuses.
    const parent = physical(path.dirname(b.cwd),'dir');
    const launchId = b.role + '-' + createHash('sha256').update(b.helperCallId+'\0'+toolCallId).digest('hex').slice(0,12) + '-' + randomUUID();
    root = path.join(parent, launchId);
    const template = physical(path.join(b.sourceRoot,'agent/skills/headless-orchestration/scripts/run-node-file.cjs'),'file');
    const args = [b.cwd,b.sourceRoot,test,root,launchId,...b.evidenceRoots];
    // Reuse the authoritative path/test/Node validation BEFORE any effects.
    const planned = checked.plan(args);
    // Identity comes only from the trusted pre-effect plan, never a receipt or
    // the caller's admitted separator spelling. Keep the hardlink check too.
    const canonicalTest = physical(planned.file,'file');
    reference.test = canonicalTest;
    physical(NODE,'file');
    if ([b.cwd,b.sourceRoot,...b.evidenceRoots].some(p => checked.overlaps(p,root))) refuse('OUTPUT_OVERLAP');
    fs.mkdirSync(root); physical(root,'dir'); // Exclusive role/call-specific claim.
    reference.scratch = root; reference.launchId = launchId;
    stage = 'checked-copy'; notify();
    const code = path.join(root,'checked-code'); fs.mkdirSync(code); physical(code,'dir');
    const copy = path.join(code,'run-node-file.cjs'); fs.copyFileSync(template,copy,fs.constants.COPYFILE_EXCL);
    physical(copy,'file');
    if (!fs.readFileSync(copy).equals(fs.readFileSync(template))) refuse('CHECKED_COPY_CHANGED');
    const bootstrapCopy = path.join(code,'node-test-bootstrap.cjs');
    fs.copyFileSync(physical(__filename,'file'),bootstrapCopy,fs.constants.COPYFILE_EXCL);
    physical(bootstrapCopy,'file');
    if (!fs.readFileSync(bootstrapCopy).equals(fs.readFileSync(__filename))) refuse('CHECKED_COPY_CHANGED');
    const output = path.join(root,'test-output'); fs.mkdirSync(output); physical(output,'dir');
    const testOutput = path.join(output,launchId);
    // The checked copy and output are disjoint siblings, not an overlap waiver.
    const runner = require(copy);
    const argv = [b.cwd,b.sourceRoot,canonicalTest,testOutput,launchId,...b.evidenceRoots];
    runner.plan(argv);
    stage = 'syntax'; notify();
    reference.syntax = await launch(path.join(root,'syntax'),b.cwd,['--check',copy]);
    if (!closedOK(reference.syntax)) refuse('SYNTAX_FAILED');
    reference.bootstrapSyntax = await launch(path.join(root,'bootstrap-syntax'),b.cwd,['--check',bootstrapCopy]);
    if (!closedOK(reference.bootstrapSyntax)) refuse('SYNTAX_FAILED');
    stage = 'runner'; notify();
    const admissionPath = path.join(root,'runner','test-admission.json');
    reference.runner = await launch(path.join(root,'runner'),b.cwd,[bootstrapCopy,'--run-checked',admissionPath,...argv],
      pid => { runnerPid = pid; notify(); });
    reference.resultPath = path.join(testOutput,'result.json');
    if (!closedOK(reference.runner)) refuse('BOOTSTRAP_FAILED');
    stage = 'test-result'; notify();
    // The fixed bootstrap child consumes the REAL return value of checked.run
    // as well as its strict result file. A worker-planted file cannot replace
    // that return value; a collision makes the checked run/outer stage fail.
    let admission;
    try {
      physical(admissionPath,'file');
      if (fs.statSync(admissionPath).size <= 8192) admission = JSON.parse(fs.readFileSync(admissionPath,'utf8'));
    } catch { /* Missing/malformed is not success. */ }
    if (admission?.launchId !== launchId || admission?.test !== canonicalTest || typeof admission?.accepted !== 'boolean'
      || admission?.result?.schemaVersion !== 1 || admission?.result?.launchId !== launchId
      || runner.consume(reference.resultPath,launchId) !== admission.accepted
      || JSON.stringify(admission.result) !== JSON.stringify(JSON.parse(fs.readFileSync(reference.resultPath,'utf8')))) refuse('TEST_RESULT_UNQUALIFIED');
    reference.testPassed = admission.accepted && runner.accepted(admission.result,launchId);
    // A real nonzero test close is FAIL; missing startup/close/errors remains
    // UNKNOWN, separately from bootstrap/syntax success.
    const actual = admission.result;
    // ONLY the already-compared real checked.run/admission/file facts. No IO
    // inference and no caller/assistant supplied outcome or extra properties.
    reference.strictResult = Object.fromEntries(['schemaVersion','launchId','started','pid','spawnerror','setupError',
      'closecode','signal','joined','testPassed'].map(key => [key, actual[key]]));
    if (!actual.started || !Number.isSafeInteger(actual.pid) || actual.pid <= 0 || actual.spawnerror !== null
      || actual.setupError !== null || !actual.joined || !Number.isInteger(actual.closecode) || actual.signal !== null) refuse('TEST_EXECUTION_UNQUALIFIED');
    reference.status = reference.testPassed ? 'PASS' : 'FAIL';
    reference.code = reference.testPassed ? null : 'TEST_NOT_PASSED';
  } catch(e) { reference.code = errorCode(e); }
  reference.stage = stage;
  if (root && reference.scratch) {
    try { fs.writeFileSync(path.join(root,'reference.json'),JSON.stringify(reference)+'\n',{flag:'wx',encoding:'utf8'}); }
    catch { reference.status = 'UNKNOWN'; reference.testPassed = false; reference.code = 'REFERENCE_WRITE_FAILED'; }
  }
  notify(true);
  return reference;
}
// Fixed checked-code CLI, never an additional caller/model-visible operation.
// No new test engine: reuse the unchanged runner and strict consumer directly.
async function runChecked(args) {
  const [admissionPath,...argv] = args;
  const p = checked.plan(argv);
  physical(path.dirname(admissionPath),'dir');
  if (path.basename(admissionPath) !== 'test-admission.json'
    || path.dirname(admissionPath) !== path.join(path.dirname(path.dirname(p.output)),'runner')) refuse('ADMISSION_PATH');
  const result = await checked.run(argv);
  const accepted = checked.accepted(result,p.launchId) && checked.consume(path.join(p.output,'result.json'),p.launchId);
  fs.writeFileSync(admissionPath,JSON.stringify({ launchId:p.launchId,test:p.file,accepted,result })+'\n',{flag:'wx',encoding:'utf8'});
}
if (require.main === module) {
  if (process.argv[2] !== '--run-checked') throw Error('UNSUPPORTED_BOOTSTRAP_OPERATION');
  runChecked(process.argv.slice(3)).catch(() => {
    // Natural nonzero completion, not process.exit or child control. A failed
    // checked invocation / receipt collision must never look like wrapper0.
    process.exitCode = 1;
  });
}
module.exports = { run, validateBinding, physical, freshEnvironment, launch, closedOK, errorCode };
