'use strict';
// Checked code; all invocation paths are DATA, never JavaScript source.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const fail = code => { throw Object.assign(new Error(code), { safeCode: code }); };

function spelling(p) {
  if (typeof p !== 'string' || !/^[A-Za-z]:[\\/]/.test(p) || /[\x00-\x1f]/.test(p)) fail('PATH_FORM');
  const s = p.replaceAll('/', '\\');
  if (path.win32.resolve(s) !== s || s.includes('\\\\') || s.slice(2).includes(':')) fail('PATH_FORM');
  for (const part of s.slice(3).split('\\')) {
    if (!part || /[. ]$|[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)) fail('PATH_FORM');
  }
  return s;
}
function physical(p, kind) {
  const s = spelling(p);
  let at = s.slice(0, 3);
  for (const part of s.slice(3).split('\\')) {
    at = path.join(at, part);
    if (fs.lstatSync(at).isSymbolicLink()) fail('PATH_LINK');
  }
  if (fs.realpathSync.native(s) !== s) fail('PATH_CANONICAL');
  const stat = fs.statSync(s);
  if (kind === 'dir' ? !stat.isDirectory() : !stat.isFile()) fail('PATH_KIND');
  return s;
}
function overlaps(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  return a === b || a.startsWith(b + '\\') || b.startsWith(a + '\\');
}
function absent(p) {
  try { fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  fail('OUTPUT_EXISTS');
}
function plan(args) {
  if (process.platform !== 'win32') fail('PLATFORM');
  if (args.length < 5 || args.length > 21) fail('ARGUMENTS');
  const [workspaceArg, sourceArg, fileArg, outputArg, launchId, ...evidenceArgs] = args;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(launchId)) fail('LAUNCH_ID');
  const workspace = physical(workspaceArg, 'dir');
  const source = physical(sourceArg, 'dir');
  const file = physical(fileArg, 'file');
  if (!file.toLowerCase().endsWith('.cjs')) fail('FILE_KIND');
  const relative = path.relative(workspace, file);
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) fail('FILE_OUTSIDE_WORKSPACE');
  physical(__filename, 'file');
  const boundaries = [workspace, source, file, physical(path.dirname(__filename), 'dir'),
    ...evidenceArgs.map(p => physical(p, 'dir'))];
  const output = spelling(outputArg);
  physical(path.dirname(output), 'dir');
  if (path.basename(output) !== launchId) fail('OUTPUT_ID');
  if (boundaries.some(p => overlaps(p, output))) fail('OUTPUT_OVERLAP');
  absent(output);
  const executable = physical(NODE, 'file');
  if (physical(process.execPath, 'file') !== executable) fail('NODE_NOT_ADMITTED');
  return { workspace, file, output, launchId, executable };
}
function freshEnvironment(root) {
  // root must already be exclusively created by this invocation.
  const dirs = ['home', 'profile', 'appdata', 'temp', 'cache'];
  for (const name of dirs) fs.mkdirSync(path.join(root, name));
  for (const name of dirs) physical(path.join(root, name), 'dir');
  return {
    SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local')),
    HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'profile'),
    APPDATA: path.join(root, 'appdata'), TEMP: path.join(root, 'temp'),
    TMP: path.join(root, 'temp'), TMPDIR: path.join(root, 'temp'),
    XDG_CACHE_HOME: path.join(root, 'cache'), npm_config_cache: path.join(root, 'cache'),
    PSModuleAnalysisCachePath: path.join(root, 'cache', 'ps-analysis'),
    PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',
    LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8'
  };
}
const systemCodes = new Set(['ENOENT', 'EACCES', 'EPERM', 'EINVAL', 'EMFILE', 'ENFILE', 'ENOSPC', 'EEXIST']);
function safeError(error) {
  return error && systemCodes.has(error.code) ? error.code : 'TOOLING_ERROR';
}
function accepted(r, launchId) {
  return typeof launchId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(launchId) &&
    !!r && typeof r === 'object' && !Array.isArray(r) && r.schemaVersion === 1 &&
    r.launchId === launchId && r.started === true && Number.isSafeInteger(r.pid) && r.pid > 0 &&
    r.spawnerror === null && r.setupError === null && r.closecode === 0 && r.signal === null &&
    r.joined === true && r.testPassed === true;
}
function consume(resultPath, launchId) {
  try {
    if (fs.statSync(resultPath).size > 4096) return false;
    return accepted(JSON.parse(fs.readFileSync(resultPath, 'utf8')), launchId);
  } catch { return false; }
}
async function run(args, testOnly) {
  // The seam can refuse a launch, never substitute an executable or forge success.
  const p = plan(args); // No output creation until every authority/path check passes.
  fs.mkdirSync(p.output); // Exclusive claim; never reuses an existing root.
  physical(p.output, 'dir');
  const result = { schemaVersion: 1, launchId: p.launchId, started: false, pid: null,
    spawnerror: null, setupError: null, closecode: null, signal: null, joined: false, testPassed: false };
  let out; let err;
  try {
    const env = freshEnvironment(p.output);
    out = fs.openSync(path.join(p.output, 'stdout.txt'), 'wx');
    err = fs.openSync(path.join(p.output, 'stderr.txt'), 'wx');
    const options = Object.freeze({ cwd: p.workspace, env: Object.freeze(env), shell: false,
      windowsHide: true, detached: false, stdio: Object.freeze(['ignore', out, err]) });
    if (typeof testOnly === 'function') testOnly(Object.freeze({ executable: p.executable,
      argv: Object.freeze([p.file]), options }));
    // Import-only negative seam: a fixed absent path under our new output, never CLI authority.
    const executable = testOnly === 'absent' ? path.join(p.output, 'absent-node.exe') : p.executable;
    if (testOnly === 'absent') absent(executable);
    // Only the real spawn/close path can set positive started/joined/outcome facts.
    const child = spawn(executable, [p.file], options);
    await new Promise(resolve => {
      child.once('spawn', () => { result.started = true; result.pid = child.pid; });
      child.once('error', e => { result.spawnerror = safeError(e); });
      child.once('close', (code, signal) => {
        result.closecode = code; result.signal = signal; result.joined = true;
        resolve();
      });
    });
  } catch (e) {
    result.setupError = safeError(e);
  } finally {
    for (const fd of [out, err]) {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { result.setupError = 'DESCRIPTOR_CLOSE'; }
      }
    }
  }
  result.testPassed = result.started && result.spawnerror === null && result.setupError === null &&
    result.joined && result.closecode === 0 && result.signal === null;
  fs.writeFileSync(path.join(p.output, 'result.json'), JSON.stringify(result) + '\n', { flag: 'wx', encoding: 'utf8' });
  return result;
}
if (require.main === module) {
  run(process.argv.slice(2)).then(() => {}, e => {
    // Guard failures may have no safe output authority: transport only, bounded facts.
    const code = e && /^([A-Z_]{1,40})$/.test(e.safeCode || '') ? e.safeCode : safeError(e);
    process.stderr.write(JSON.stringify({ toolingFailure: code }) + '\n');
  });
}
module.exports = { run, consume, accepted, plan, overlaps };
