import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { net, endpoint, randomBytes, failure } from './protocol.mjs';
import { privateFile } from './private-state.mjs';

// Targeted fresh OS observations only. Absence is positive successful output;
// query failure, malformed data and PID reuse are UNKNOWN, never dead.
function processBirth(pid) {
  if (process.platform !== 'win32') return undefined;
  const script = "$ErrorActionPreference='Stop';$p=Get-Process -Id " + pid + " -ErrorAction SilentlyContinue;if($p){[Console]::Write($p.StartTime.ToUniversalTime().Ticks.ToString())}else{[Console]::Write('ABSENT')}";
  try {
    const text = execFileSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA } });
    if (text === 'ABSENT' || /^[0-9]{1,20}$/.test(text)) return text;
  } catch {}
  return undefined;
}
export function observeOwner(record) {
  const birth = processBirth(record.pid);
  return birth === 'ABSENT' ? 'dead' : birth === record.birth ? 'live' : 'unknown';
}
function readOwner(file) {
  privateFile(file);
  const identity = fs.lstatSync(file, { bigint: true });
  if (identity.size > 1024n) throw failure('OWNER');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!record || Object.keys(record).sort().join() !== 'birth,nonce,pid,version' || record.version !== 1
    || !Number.isSafeInteger(record.pid) || record.pid <= 0 || !/^[0-9]{1,20}$/.test(record.birth)
    || !/^[a-f0-9]{32}$/.test(record.nonce)) throw failure('OWNER');
  return { record, identity };
}

/** The Windows named-pipe first-instance bind is a kernel lifetime fence.
 * Every current owner keeps it until cooperative closure; process loss releases
 * it naturally. It serializes recovery without another stealable disk lock.
 * Other platforms retain the conservative exclusive-file behavior. */
export async function acquireOwner(directory, { fixture = false, observe } = {}) {
  if (observe !== undefined && !fixture) throw failure('CONFLICT');
  let gate, fd;
  const file = path.join(directory, 'owner.lock');
  const closeGate = async () => { if (gate?.listening) await new Promise(resolve => gate.close(resolve)); };
  try {
    if (process.platform === 'win32') {
      gate = net.createServer(socket => socket.destroy());
      await new Promise((resolve, reject) => {
        gate.once('error', reject);
        gate.listen({ path: endpoint(directory) + '-owner', exclusive: true }, () => { gate.removeListener('error', reject); resolve(); });
      });
    }
    try { fd = fs.openSync(file, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST' || !gate) throw failure('OWNER');
      const { record, identity } = readOwner(file);
      if ((observe ?? observeOwner)(record) !== 'dead') throw failure('OWNER');
      const current = fs.lstatSync(file, { bigint: true });
      if (identity.ino !== current.ino || identity.dev !== current.dev || current.nlink !== 1n) throw failure('OWNER');
      fs.unlinkSync(file); // Only under the held kernel gate and fresh death proof.
      fd = fs.openSync(file, 'wx', 0o600);
    }
    const identity = fs.fstatSync(fd, { bigint: true });
    const birth = processBirth(process.pid);
    if (process.platform === 'win32' && (!birth || birth === 'ABSENT')) throw failure('OWNER');
    fs.writeFileSync(fd, JSON.stringify({ version: 1, pid: process.pid, birth: birth ?? '0', nonce: randomBytes(16).toString('hex') }));
    fs.fsyncSync(fd);
    const fence = () => {
      try {
        const current = fs.lstatSync(file, { bigint: true });
        if (current.ino !== identity.ino || current.dev !== identity.dev || current.nlink !== 1n) throw 0;
      } catch { throw failure('OWNER'); }
    };
    return { fence, async close() {
      try { fence(); fs.unlinkSync(file); } finally { fs.closeSync(fd); await closeGate(); }
    } };
  } catch {
    if (fd !== undefined) fs.closeSync(fd); // Uncertain startup retains its disk fence.
    await closeGate();
    throw failure('OWNER');
  }
}
