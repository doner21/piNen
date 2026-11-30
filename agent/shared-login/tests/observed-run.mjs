import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newScratch, canonical } from './run.mjs';
const root = newScratch();
const observerSource = path.resolve('C:/Users/you/pi-orch-round10.3-item1-repair-l3-06/evidence/native-observer/windows-job-observer-22c7e76dc01a7b9b594a4d4b8b3dcd830bc30f213d6dbfba29e5126c45cd8c13.exe');
const token = randomUUID(), pipeName = 'pi-selector-' + randomUUID();
const pipe = '\\\\.\\pipe\\' + pipeName;
let observer, channel, last, failure = false, birth;
try {
 canonical(observerSource);
 const bytes = fs.readFileSync(observerSource);
 console.log('observer sha256 ' + createHash('sha256').update(bytes).digest('hex'));
 const executable = path.join(root, 'observer.exe'); fs.writeFileSync(executable, bytes, { flag: 'wx' });
 const server = net.createServer(socket => {
  channel = socket; let buffer = '';
  socket.on('data', chunk => {
   buffer += chunk.toString('utf8');
   let end;
   while ((end = buffer.indexOf('\n')) >= 0) {
    const event = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    if (event.type === 'hello') {
     if (event.token !== token) throw Error('OBSERVER_BINDING_FAILED');
     birth = event.observer;
     const env = { SystemRoot: process.env.SystemRoot, PATH: path.dirname(process.execPath), TEMP: root, TMP: root, TMPDIR: root,
      HOME: root, USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, XDG_CACHE_HOME: root, JITI_FS_CACHE: '0', NODE_DISABLE_COMPILE_CACHE: '1',
      PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1', PI_TELEMETRY: '0' };
     socket.write(JSON.stringify({ token, command: process.execPath,
      args: [fileURLToPath(new URL('./private-run.mjs', import.meta.url)), ...process.argv.slice(2)], cwd: root, env }) + '\n');
    }
    if (event.type === 'failure') { failure = true; console.error('observer failure: ' + event.reason); }
    if (event.type === 'sample') last = event;
   }
  });
  socket.on('end', () => { socket.end(); server.close(); });
 });
 await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve); });
 observer = spawn(executable, [pipeName, token], { windowsHide: true, cwd: root, env: { SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root }, stdio: ['ignore','pipe','pipe'] });
 observer.stdout.pipe(process.stdout); observer.stderr.pipe(process.stderr);
 const closed = await new Promise((resolve, reject) => { observer.once('error', reject); observer.once('close', (code, signal) => resolve({ code, signal })); });
 channel?.end(); if (server.listening) await new Promise(resolve => server.close(resolve));
 const clean = closed.code === 0 && closed.signal === null && last?.rootClosed === true && last?.active === 0 && last?.empty === true;
 console.log(JSON.stringify({ observer: birth, observerNaturallyClosed: closed, kernelWholeTreeClosed: clean, kernel: last, observationFailure: failure }));
 if (!clean || last.exitCode !== 0) process.exitCode = 1;
} finally { canonical(root); fs.rmSync(root, { recursive: true }); }
