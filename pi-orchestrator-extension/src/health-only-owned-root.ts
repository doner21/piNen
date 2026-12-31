/** Rehearsal infrastructure only; uses the unchanged authenticated ownership adapter.
 * Not executed by provider-free checks. Never inspects/copies/probes native assets. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { prepareOwnedWorker, activateOwnedWorker } from './worker-ownership';
import type { NativeJobTracker } from './process-generation';
import { checkBound, diagnostic, releaseHealthOnlyRoot } from './health-only-binding.cjs';
export { releaseHealthOnlyRoot } from './health-only-binding.cjs';
// Ownership invokes releaseHealthOnlyRoot AFTER asynchronous acquisition,
// immediately BEFORE configuration release. Its catch uses refuseCreation.
function physical(p: string): string {
  if (!path.isAbsolute(p) || path.resolve(p) !== p) throw Error('HEALTH_ROOT_PATH_REFUSED');
  for (let at = p;; at = path.dirname(at)) { if (fs.lstatSync(at).isSymbolicLink()) throw Error('HEALTH_ROOT_LINK_REFUSED'); if (path.dirname(at) === at) break; }
  if (fs.realpathSync.native(p) !== p) throw Error('HEALTH_ROOT_CANONICAL_REQUIRED');
  return p;
}
const inside = (a: string, b: string) => { const r = path.relative(a, b); return r === '' || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
export function validateHealthOnlyOutputParent(parent: string) {
  physical(parent);
  const sourceRoot = physical(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
  if (inside(sourceRoot, parent) || inside(parent, sourceRoot)) throw Error('HEALTH_ROOT_EXTERNAL_OUTPUT_REQUIRED');
  return parent;
}
export async function checkHealthOnlyOwnedRoot(parent: string, bound: {started:number;deadline:number}, parentSignal?: AbortSignal) {
  checkBound(bound, parentSignal);
  validateHealthOnlyOutputParent(parent);
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const root = path.join(parent, 'benign-root');
  if (fs.existsSync(root)) throw Error('HEALTH_ROOT_NEW_REQUIRED');
  const node = physical('C:\\Program Files\\nodejs\\node.exe'), fixture = physical(path.join(moduleDir, 'health-only-root.cjs'));
  fs.mkdirSync(root); physical(root);
  for (const n of ['home','appdata','temp','cache']) { fs.mkdirSync(path.join(root, n)); physical(path.join(root, n)); }
  const env = { SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')),
    HOME: path.join(root,'home'), USERPROFILE: path.join(root,'home'), APPDATA: path.join(root,'appdata'),
    TEMP: path.join(root,'temp'), TMP: path.join(root,'temp'), TMPDIR: path.join(root,'temp'), XDG_CACHE_HOME: path.join(root,'cache'),
    PSModuleAnalysisCachePath: path.join(root,'cache','ps-analysis'),
    PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };
  const launchId = randomUUID(); let tracker: NativeJobTracker | undefined;
  const handle = prepareOwnedWorker(node, [fixture], { cwd: root, env, windowsHide: true, stdio: ['ignore','pipe','pipe'] },
    { launchId, attachOwnership(t) { tracker = t; } }, release => releaseHealthOnlyRoot(release, bound, parentSignal));
  const child = handle.worker; let stdout = '', stderrBytes = 0, overflow = false, started = false;
  child.stdout!.setEncoding('utf8'); child.stdout!.on('data', chunk => { if (stdout.length + chunk.length <= 8192) stdout += chunk; else overflow = true; });
  child.stderr!.on('data', chunk => { stderrBytes += chunk.length; });
  let code: number | null = null, signal: string | null = null;
  const close = new Promise<void>(resolve => child.once('close', (c, s) => { code = c; signal = s; resolve(); }));
  activateOwnedWorker(child);
  let acquisitionFailure: ReturnType<typeof diagnostic> | undefined;
  try { await handle.started; started = true; }
  catch (error) { acquisitionFailure = diagnostic('benign-root-acquisition', error, fixture); }
  await Promise.all([close, handle.ended]);
  // Ignore-mode helper EOF belongs to ownership after authenticated started.
  // Settle caller input only after both joins, including refused acquisition.
  child.stdin!.end();
  let identity: { pid?: number; birth?: string; purpose?: string } | undefined;
  try { identity = JSON.parse(stdout); } catch { /* Never a fake root identity. */ }
  const tree = tracker?.current(), monitor = handle.monitorSnapshot();
  const accepted = started && code === 0 && signal === null && !overflow && stderrBytes === 0
    && identity?.pid === child.pid && identity?.purpose === 'health-only-benign-root' && typeof identity.birth === 'string'
    && monitor.acceptedHello && monitor.acceptedConnection && monitor.exitObserved && monitor.exitCode === 0 && monitor.signal === null
    && tree?.status === 'clean' && !tree.unknown.length && !tree.survivors.length && tree.rootPid === child.pid
    && tree.nativeJob?.rootClosed && tree.nativeJob.empty && tree.nativeJob.observerEnded && tree.nativeJob.rootExitCode === 0;
  const facts = { launchId, accepted: !!accepted, started, code, signal, acquisitionFailure, naturalCloseJoined: true,
    transportDrained: true, identity, monitor, tree };
  fs.writeFileSync(path.join(root,'closure.json'), JSON.stringify(facts, null, 2) + '\n', { flag: 'wx', encoding: 'utf8', mode: 0o600 });
  if (!accepted) throw Object.assign(Error('HEALTH_ONLY_BENIGN_ROOT_REFUSED'), { code: acquisitionFailure?.systemCode, stage: 'benign-root-acquisition', publicPath: fixture });
  checkBound(bound, parentSignal);
  return { launchId, accepted: true, closure: path.join(root,'closure.json') };
}
