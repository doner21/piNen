// Deterministic JSON CLI, never imports provider/service implementations.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
const mode = process.env.REPAIR05_CHILD_MODE;
const guard = process.argv[process.argv.indexOf('--extension') + 1];
if (process.argv.includes('--extension') && mode !== 'missing-guard') {
  try {
    if (mode === 'unloadable-guard') {
      const read = fs.readFileSync;
      fs.readFileSync = (file, ...args) => {
        if (String(file).replaceAll('\\', '/') === guard.replaceAll('\\', '/')) throw Object.assign(Error('Fixture guard read denied'), { code: 'EACCES' });
        return read(file, ...args);
      };
    }
    const jiti = createRequire(import.meta.url)('jiti')(import.meta.url, { interopDefault: true, moduleCache: false, fsCache: false });
    const loaded = await jiti.import(guard);
    (loaded.default || loaded)({ on() {} });
  } catch { /* An unloadable requested extension cannot attest. */ }
}
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
const answer = text => emit({ type: 'message_end', message: { role: 'assistant', stopReason: mode === 'terminal' ? 'error' : 'stop', content: [{ type: 'text', text }] } });
if (mode === 'stdin') { fs.closeSync(0); answer('partial assistant text'); }
else {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { text += chunk; });
  process.stdin.on('end', async () => {
    if (mode === 'active') await new Promise((resolve,reject) => {
      const socket=connect(process.env.REPAIR05_GATE);socket.once('error',reject);
      socket.once('connect',()=>socket.write('active'));socket.once('data',()=>{socket.end();resolve();});
    });
    const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.stdin.end();
    answer('partial assistant text ' + (text.includes('Complete original task.') && text.includes('allowed.txt') ? 'scope-bound' : 'scope-missing'));
    emit({ type: 'agent_end' });
    if (mode === 'later-agent') emit({ type: 'agent_start' });
    if (mode === 'later-message') emit({ type: 'message_start', message: { role: 'assistant', content: [] } });
    process.exitCode = Number(process.env.ITEMS23_CHILD_CODE || 7);
  });
}
