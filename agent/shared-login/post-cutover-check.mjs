import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SharedLoginClient } from './client.mjs';

/** PREPARED ONLY. Coordinator invokes at an actual naturally reached renewal
 * boundary after cutover/review/drain. This is an auth companion to real two
 * coordinator + helper work, not a model/network-success substitute. */
export async function checkRenewal(directory, baselineGeneration) {
  if (!Number.isSafeInteger(baselineGeneration) || baselineGeneration < 1) throw Error('OBSERVED_BASELINE_REQUIRED');
  const children = Array.from({ length: 6 }, () => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--borrow', directory], {
      windowsHide: true, stdio: ['ignore','pipe','pipe','ipc'], env: { SystemRoot: process.env.SystemRoot, PI_SHARED_LOGIN_DIR: directory },
    });
    let observation, unexpected = false;
    child.on('message', m => { observation = m; });
    child.stdout.on('data', () => { unexpected = true; }); child.stderr.on('data', () => { unexpected = true; });
    return new Promise(resolve => {
      child.once('error', () => resolve({ naturalClose: false, failed: true }));
      child.once('close', (code, signal) => resolve({ pid: child.pid, naturalClose: code === 0 && signal === null, unexpected, observation }));
    });
  });
  const observations = await Promise.all(children);
  const status = await new SharedLoginClient(directory).status();
  if (status.phase !== 'ready' || status.generation !== baselineGeneration + 1
    || observations.some(o => !o.naturalClose || o.unexpected || o.observation?.generation !== status.generation || o.observation?.accessOnly !== true))
    throw Error('REAL_RENEWAL_NOT_PROVEN: preserve results; no retry or synthetic rotation is authorized.');
  return { actualProviderRenewal: 'coordinator must confirm production adapter and concurrent real work', generation: status.generation, observations };
}
if (process.argv[2] === '--borrow' && process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const result = await new SharedLoginClient(process.argv[3]).borrow();
    process.send({ generation: result.generation, accessOnly: !Object.hasOwn(result, 'refresh') });
  } catch { process.send?.({ failed: true }); process.exitCode = 1; }
  finally { process.disconnect?.(); }
}
