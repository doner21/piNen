import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, watch } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { exact, id } from './protocol.mjs';

export function canonicalPath(path, type) {
  try {
    if (typeof path !== 'string' || !isAbsolute(path) || realpathSync.native(path) !== path) return false;
    const st = lstatSync(path);
    return type === 'file' ? st.isFile() : st.isDirectory();
  } catch { return false; }
}
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const unchanged = (before, after) => after?.isFile() && after.nlink === 1n && same(before, after) &&
  after.mtimeNs === before.mtimeNs && after.size === before.size;
const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
function readSmall(path, max) {
  if (!canonicalPath(path, 'file')) throw new Error('local switch unavailable');
  const initial = lstatSync(path, { bigint: true });
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(max + 1);
    const n = readSync(fd, buffer);
    const st = fstatSync(fd, { bigint: true });
    if (!st.isFile() || st.nlink !== 1n || !same(initial, st) || !same(st, lstatSync(path, { bigint: true })) ||
        st.size !== BigInt(n) || n > max) throw new Error('local switch unavailable');
    return { st, text: buffer.toString('utf8', 0, n) };
  } finally { closeSync(fd); }
}
const originPattern = /^https:\/\/[a-z0-9-]{1,63}\.[a-z0-9-]{1,63}\.workers\.dev$/;
export const publisherOrigin = (s) => typeof s === 'string' && originPattern.test(s);

// Managed state is provisioned by the broker, not claimed by a file marker.
// Pin the switch to this consent; re-arming it never resumes an old lease.
export function managedSwitch(directory) {
  if (!canonicalPath(directory,'directory')) throw new Error('Managed state unavailable');
  const dir = stat(directory);
  const path = join(directory,'remote.on');
  const initial = readSmall(path,3);
  if (initial.text !== 'on\n') throw new Error('Remote off');
  return () => {
    try {
      const next = stat(directory);
      if (!next?.isDirectory() || !same(dir,next) || !canonicalPath(directory,'directory') || !unchanged(initial.st,stat(path))) return false;
      const current = readSmall(path,3);
      return unchanged(initial.st,current.st) && current.text === 'on\n';
    } catch { return false; }
  };
}

// The coordinator provisions a private, per-window directory and never reuses
// it. The exclusive claim is permanent (including after crashes or Remote off).
export function claimWindow(directory, cwd, agentDir, stop, watchDirectory = watch) {
  const dirs = [directory, cwd, agentDir];
  if (!dirs.every((p) => canonicalPath(p, 'directory'))) throw new Error('isolated launch required');
  const roots = dirs.map((p) => p.toLowerCase().endsWith(sep) ? p.toLowerCase() : p.toLowerCase() + sep);
  if (roots.some((a, i) => roots.some((b, j) => i !== j && a.startsWith(b)))) throw new Error('isolated launch required');
  const dir = lstatSync(directory, { bigint: true });
  const configPath = join(directory, 'window.json');
  const profile = readSmall(configPath, 2048);
  const config = JSON.parse(profile.text);
  const fields = ['cwd', 'agentDir', 'origin', 'bot', 'device', 'pwsh'];
  if ((!exact(config, fields) && !(exact(config, [...fields, 'namedRoute']) && config.namedRoute === true)) ||
      config.cwd !== cwd || config.agentDir !== agentDir ||
      !publisherOrigin(config.origin) || !id(config.bot) || !id(config.device)) throw new Error('isolated launch required');
  const switchPath = join(directory, 'remote.on');
  const original = readSmall(switchPath, 3);
  if (original.text !== 'on\n') throw new Error('Remote off');
  const claimPath = join(directory, 'claimed');
  const claimFd = openSync(claimPath, 'wx', 0o600);
  let claim;
  try { claim = fstatSync(claimFd, { bigint:true }); } finally { closeSync(claimFd); }
  let watcher;
  let latched = false;
  const closeWatcher = () => {
    const old = watcher;
    watcher = undefined;
    try { old?.close(); } catch {}
  };
  const close = () => {
    latched = true;
    closeWatcher();
  };
  const fence = (path) => {
    if (latched) return;
    close();
    stop(path);
  };
  const verify = () => {
    try {
      const currentDir = stat(directory);
      if (!currentDir || !currentDir.isDirectory() || !same(dir, currentDir)) { fence('gate'); return false; }
      if (!unchanged(original.st, stat(switchPath))) { fence('switch-file'); return false; }
      const current = readSmall(switchPath, 3);
      if (!unchanged(original.st, current.st) || current.text !== 'on\n') { fence('switch-file'); return false; }
      if (!unchanged(profile.st, stat(configPath)) || !unchanged(claim, stat(claimPath))) { fence('gate'); return false; }
      return true;
    } catch { return false; }
  };
  const enabled = () => {
    if (latched || !verify()) return false;
    if (watcher) return true;
    try {
      const current = watchDirectory(directory, { persistent: false }, (_type, name) => {
        // NTFS may notify on our own reads. Ignore access-time changes and use
        // notifications (including a missing filename) only as recheck hints.
        if (watcher === current && (typeof name !== 'string' || ['remote.on', 'window.json', 'claimed'].includes(name.toLowerCase())) &&
            !verify() && !latched) stop('gate');
      });
      watcher = current;
      const lost = () => {
        if (watcher !== current) return;
        closeWatcher();
        stop('gate'); // Block now; the next gate check can re-arm the watcher.
      };
      current.on('error', lost);
      current.on('close', lost);
    } catch { closeWatcher(); return false; }
    // A change could have happened before the new watcher was armed.
    return !!watcher && !latched && verify();
  };
  enabled(); // A temporary watch or read failure is retried by the bridge.
  return { config, enabled, close };
}
