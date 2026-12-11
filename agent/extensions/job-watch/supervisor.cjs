'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { directory, idOK, OWNER, readOwned, tag, writeRecord } = require('./storage.cjs');

const MAX_COMMAND = 4096;
const MAX_HANDOFF = 32 * 1024;
const MAX_MS = 24 * 60 * 60 * 1000;
const now = () => Date.now();
const clock = () => performance.now();
const errorCode = error => /^[A-Z0-9_]{1,24}$/.test(error?.code || '') ? error.code : 'JOB_WATCH_ERROR';

function terminal(dir, owner, id, fields) {
  writeRecord(path.join(dir, 'done.json'), tag(owner, id, fields));
}

// Called exactly once by the supervisor entrypoint. Only this live ChildProcess
// handle is ever eligible for a delivered signal. Receipts are not kill authority.
function runJob({ dir, owner, id, command, cwd }, io) {
  directory(dir);
  const launch = readOwned(path.join(dir, 'launch.json'), owner, id);
  if (!launch || !Number.isInteger(launch.timeoutMs) || launch.timeoutMs < 1 || launch.timeoutMs > MAX_MS) return;
  const startedAt = io.now();
  const startedTick = io.clock();
  const writeDone = (pid, exitCode, signal, status, code, deadlineSignalSent) =>
    io.terminal(dir, owner, id, { pid, exitCode, signal, status, errorCode: code, deadlineSignalSent,
      startedAt, finishedAt: io.now(), durationMs: Math.round(io.clock() - startedTick) });
  // Exclusive open is also the one-shot claim; never truncate/replay a launch.
  let fd;
  try { fd = io.openLog(path.join(dir, 'output.log')); }
  catch (e) {
    if (e.code === 'EEXIST') throw e;
    writeDone(null, null, null, 'launch_error', errorCode(e), false);
    return;
  }
  let child;
  try {
    child = io.spawn(command, { cwd, shell: true, detached: false, windowsHide: true, stdio: ['ignore', fd, fd] });
  } catch (e) {
    writeDone(null, null, null, 'launch_error', errorCode(e), false);
    return;
  } finally { io.closeLog(fd); }

  let started = false;
  let exited = false;
  let error = null;
  let deadline = false;
  let sent = false;
  let timer;
  child.once('spawn', () => {
    started = true;
    timer = io.schedule(() => {
      if (exited || child.exitCode !== null || child.signalCode !== null) return;
      deadline = true;
      try { sent = child.kill('SIGKILL'); } catch (e) { error = errorCode(e); }
    }, Math.max(0, launch.timeoutMs - (io.clock() - startedTick)));
  });
  child.once('exit', () => { exited = true; if (timer !== undefined) io.cancel(timer); });
  child.on('error', e => { error = errorCode(e); });
  child.once('close', (code, signal) => {
    if (timer !== undefined) io.cancel(timer);
    writeDone(started ? child.pid : null, started ? code : null, started ? signal : null,
      !started ? 'launch_error' : deadline ? 'deadline' : 'exit', error, sent);
  });
}

// Pi hands the command over in one bounded private stdin message. It is never
// written to launch state, used as an argument to the supervisor, or replayed.
async function receive(input) {
  const parts = [];
  let size = 0;
  for await (const part of input) {
    size += part.length;
    if (size > MAX_HANDOFF) return;
    parts.push(part);
  }
  const m = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!OWNER.test(m?.owner) || !idOK(m.id) || !path.isAbsolute(m.dir) || path.basename(m.dir) !== m.id ||
      !path.isAbsolute(m.cwd) || typeof m.command !== 'string' || !m.command.trim() ||
      m.command.length > MAX_COMMAND || m.command.includes('\0')) return;
  runJob(m, {
    now, clock, spawn, terminal, schedule: setTimeout, cancel: clearTimeout,
    openLog: file => fs.openSync(file, 'wx', 0o600), closeLog: fs.closeSync,
  });
}

function handoff(dir, owner, id, command, cwd) {
  const env = { ...process.env };
  // Do not load ambient --require/--inspect hooks in the detached helper.
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'NODE_OPTIONS') delete env[key];
  return new Promise(resolve => {
    let child;
    const failedToSpawn = e => {
      const time = now();
      terminal(dir, owner, id, { pid: null, exitCode: null, signal: null, status: 'launch_error',
        errorCode: errorCode(e), deadlineSignalSent: false, startedAt: time, finishedAt: time, durationMs: 0 });
    };
    const message = JSON.stringify({ dir, owner, id, command, cwd }) + '\n';
    try {
      if (Buffer.byteLength(message) > MAX_HANDOFF) throw Object.assign(new Error('Oversized handoff'), { code: 'HANDOFF_TOO_LARGE' });
      child = spawn(process.execPath, [__filename], {
        cwd, env, shell: false, detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
      });
    } catch (e) {
      try { failedToSpawn(e); } catch { /* Unknown on storage failure. */ }
      resolve('launch_error');
      return;
    }
    let spawned = false;
    child.on('error', e => {
      if (!spawned) {
        try { failedToSpawn(e); } catch { /* Unknown on storage failure. */ }
        resolve('launch_error');
      }
    });
    child.stdin.on('error', () => { if (spawned) resolve('handoff_unknown'); });
    child.once('spawn', () => {
      spawned = true;
      child.unref();
      child.stdin.end(message, 'utf8', e => resolve(e ? 'handoff_unknown' : 'submitted'));
    });
    child.once('close', () => resolve('handoff_unknown'));
  });
}

if (require.main === module) receive(process.stdin).catch(() => { /* No false terminal fact after I/O failure. */ });
module.exports = { runJob, handoff, MAX_COMMAND, MAX_MS };
