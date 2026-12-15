import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyPrivate } from '../private-state.mjs';

// No inherited TEMP authority; validate every ancestor before the first write.
const parent = path.resolve('C:/Users/you/AppData/Local/Temp');
export function canonical(p) {
  if (!path.isAbsolute(p) || path.resolve(p) !== p) throw Error('CANONICAL_ABSOLUTE_REQUIRED');
  for (let a = p;; a = path.dirname(a)) {
    if (fs.lstatSync(a).isSymbolicLink()) throw Error('LINK_REFUSED');
    if (a === path.dirname(a)) break;
  }
  if (path.relative(fs.realpathSync.native(p), p)) throw Error('NONPHYSICAL_PATH');
  return p;
}
export function newScratch() {
  canonical(parent);
  const flag = process.argv.indexOf('--private-parent');
  const base = flag < 0 ? parent : canonical(path.resolve(process.argv[flag + 1] ?? ''));
  if (flag >= 0) verifyPrivate(base);
  const rel = path.relative(parent, base);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('EXPLICIT_TEMP_DESCENDANT_REQUIRED');
  const root = path.join(base, 'shared-login-' + randomUUID());
  const product = canonical(path.resolve(fileURLToPath(new URL('../../../', import.meta.url))));
  if (!path.relative(product, root).startsWith('..') || fs.existsSync(root)) throw Error('SCRATCH_OVERLAP');
  fs.mkdirSync(root, { mode: 0o700 });
  canonical(root);
  if (flag >= 0) verifyPrivate(root);
  return root;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const scratch = newScratch();
  const identity = fs.statSync(scratch, { bigint: true });
  const env = { SystemRoot: process.env.SystemRoot, PATH: path.dirname(process.execPath),
    TEMP: scratch, TMP: scratch, TMPDIR: scratch, HOME: scratch, USERPROFILE: scratch,
    XDG_CACHE_HOME: scratch, NODE_COMPILE_CACHE: path.join(scratch, 'compile'),
    PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1', PI_TELEMETRY: '0',
    ...(process.env.SHARED_LOGIN_TEST_SDK ? { SHARED_LOGIN_TEST_SDK: canonical(path.resolve(process.env.SHARED_LOGIN_TEST_SDK)) } : {}),
    SHARED_LOGIN_TEST_ROOT: scratch, SHARED_LOGIN_RED: process.argv.includes('--red') ? '1' : '0', SHARED_LOGIN_BUNDLE_ONLY: process.argv.includes('--bundle-only') ? '1' : '0', SHARED_LOGIN_CODE_ONLY: process.argv.includes('--code-only') ? '1' : '0' };
  const script = path.resolve(fileURLToPath(new URL(process.argv[2] ?? './service.test.mjs', import.meta.url)));
  const child = spawn(process.execPath, [script], { cwd: scratch, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
  child.once('error', () => { process.exitCode = 1; });
  child.once('close', (code, signal) => {
    let scratchRemoved = false;
    try {
      canonical(scratch); const current = fs.statSync(scratch, { bigint: true });
      if (current.ino !== identity.ino || current.dev !== identity.dev) throw Error('SCRATCH_IDENTITY_CHANGED');
      fs.rmSync(scratch, { recursive: true, force: false }); scratchRemoved = true;
    } catch { console.error('OWNED_SCRATCH_CLEANUP_FAILED'); }
    console.log(JSON.stringify({ scratch, scratchRemoved, childPid: child.pid, naturallyClosed: signal === null, code, descendants: 'test scripts declare and await every child; no opaque workers' }));
    process.exitCode = code === 0 && signal === null && scratchRemoved ? 0 : 1;
  });
}
