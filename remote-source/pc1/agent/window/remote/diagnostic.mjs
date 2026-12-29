import { closeSync, fstatSync, lstatSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalPath } from './gate.mjs';

const paths = new Set(['command', 'switch-file', 'gate', 'claim', 'session_start', 'session_before_switch', 'session_before_fork',
  'session_before_tree', 'session_shutdown', 'session-selection', 'transport-close', 'dial', 'challenge', 'signer', 'handshake',
  'heartbeat', 'protocol', 'publish-guard', 'queue-full', 'sequence', 'pump', 'capture', 'write', 'stop', 'history-epoch']);
const closeKinds = new Map([[1000, 'normal'], [1001, 'going-away'], [1005, 'no-status'], [1006, 'abnormal'], [1008, 'policy'],
  [1009, 'message-too-big'], [1011, 'server-error'], [1012, 'restart'], [1013, 'try-again'], [4001, 'peer-remote-off']]);
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const singleFile = st => st.isFile() && st.nlink === 1n;

// Wire reasons and error text are untrusted. Persist only fixed classifications and a numeric code.
export function diagnostic(path, disposition, close = undefined) {
  const code = close?.code;
  return { path: paths.has(path) ? path : 'protocol', disposition: ['retry','drop','blocked','ended','off'].includes(disposition) ? disposition : 'blocked',
    ...(path === 'transport-close' ? { code: Number.isInteger(code) && code >= 1000 && code <= 4999 ? code : null,
      reason: closeKinds.get(code) ?? 'other', peerReason: close?.reason ? 'redacted' : 'empty' } : {}) };
}

export function stateJournal(directory) {
  if (!canonicalPath(directory, 'directory')) return () => {};
  const dir = lstatSync(directory, { bigint: true });
  const dest = join(directory, 'remote-bridge.jsonl');
  return (entry) => {
    let fd;
    try {
      if (!canonicalPath(directory, 'directory') || !same(dir, lstatSync(directory, { bigint: true }))) return;
      const before = lstatSync(dest, { bigint: true, throwIfNoEntry: false });
      if (before && !singleFile(before)) return;
      fd = openSync(dest, before ? 'a' : 'ax', 0o600);
      const current = fstatSync(fd, { bigint: true });
      const after = lstatSync(dest, { bigint: true });
      if (!singleFile(current) || !singleFile(after) || !same(current, after) || (before && !same(before, current))) return;
      // Reconstruct the record at the filesystem boundary as well.
      const row = diagnostic(entry.path, entry.disposition, { code: entry.code, reason: entry.peerReason === 'redacted' });
      writeSync(fd, JSON.stringify({ time: new Date().toISOString(), ...row }) + '\n');
    } catch { /* Diagnostic failure cannot decide whether sharing continues. */ }
    finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
  };
}
