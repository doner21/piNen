import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// A conservative admission budget, NOT a claim that every shorter executable
// works. Parent qualification must exercise the selected physical plain path.
// Keep the complete source hash and launch UUID; never try another spelling.
export const PLAIN_OBSERVER_MAX = 224; // 36 characters below legacy MAX_PATH 260.
const observerRelative = 'pi-orchestrator-extension/native/.build/windows-job-observer-' + '0'.repeat(64) + '.exe';
// Real LOCALAPPDATA first: sandboxed children override USERPROFILE/HOME but keep it.
const temp = () => process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Temp') : os.tmpdir();
const fail = () => { throw Error('FROZEN_RUNTIME_LAYOUT_REFUSED'); };
function physical(value, filesystem, paths) {
  if (typeof value !== 'string' || !paths.isAbsolute(value) || paths.resolve(value) !== value || value.includes('\0') || value.startsWith('\\\\?\\')) fail();
  for (let p = value;; p = paths.dirname(p)) {
    const stat = filesystem.lstatSync(p);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail();
    if (paths.dirname(p) === p) break;
  }
  if (filesystem.realpathSync.native(value) !== value) fail();
  return value;
}
const inside = (a, b, paths) => {
  const r = paths.relative(a, b);
  return r === '' || r !== '..' && !r.startsWith('..' + paths.sep) && !paths.isAbsolute(r);
};
function layout(request, root, { filesystem = fs, paths = path, tempRoot = temp() } = {}) {
  if (!request || request.runDir !== root || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request.launchId) || !Array.isArray(request.evidenceRoots)) fail();
  physical(tempRoot, filesystem, paths);
  // root covers unchanged home/run/cache/output mappings; cwd covers writeSet.
  const protectedRoots = [root, request.sourceRoot, request.cwd, ...request.evidenceRoots];
  protectedRoots.forEach(p => physical(p, filesystem, paths));
  const frozenRoot = paths.join(tempRoot, 'pi-fr-' + request.launchId);
  if (protectedRoots.some(p => inside(p, frozenRoot, paths) || inside(frozenRoot, p, paths))) fail();
  const projected = paths.join(frozenRoot, ...observerRelative.split('/'));
  if (projected.length > PLAIN_OBSERVER_MAX) fail();
  return { frozenRoot, filesystem, paths };
}
// Pure selection/admission: no mkdir, native lookup, hash, alias or reuse.
// filesystem/paths/tempRoot are explicit source-test seams, never request data.
export function selectFrozenRoot(request, root, dependencies) {
  const selected = layout(request, root, dependencies);
  try { selected.filesystem.lstatSync(selected.frozenRoot); }
  catch (error) { if (error.code === 'ENOENT') return selected.frozenRoot; throw error; }
  fail();
}
// Normal freezePublic remains the sole directory/content/prebuilt producer.
// Check its physical result without inspecting native source or executable.
export function validateFrozenRoot(request, root, frozenRoot, dependencies) {
  const selected = layout(request, root, dependencies);
  if (frozenRoot !== selected.frozenRoot) fail();
  return physical(frozenRoot, selected.filesystem, selected.paths);
}
