'use strict';
// Runs with an explicitly supplied, locally installed Pi package. No live
// agent dir, Telegram, provider or credentials. Retains fixture receipts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
function state(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; } }
function absent(pid) { try { process.kill(pid, 0); return false; } catch (e) { if (e.code === 'ESRCH') return true; throw e; } }
async function main() {
 const [, , mode, input, ...extra] = process.argv;
 if (!['headless','interactive'].includes(mode) || !input || extra.length || process.platform !== 'win32') throw Error('Usage (Windows): node job-watch-smoke.cjs headless|interactive <Pi package root>');
 const pkg = fs.realpathSync(input);
 const meta = require(path.join(pkg, 'package.json'));
 assert.equal(meta.version, '0.87.1');
 const cli = path.resolve(pkg, meta.bin.pi);
 const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pi-job-watch-smoke-'));
 const agent = path.join(root, 'agent'), local = path.join(root, 'local');
 for (const dir of [agent, local, path.join(local, 'Temp'), path.join(root, 'sessions')]) fs.mkdirSync(dir);
 const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|APPDATA|USERPROFILE|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|NUMBER_OF_PROCESSORS|TERM)$/i.test(key)));
 Object.assign(env, { PI_CODING_AGENT_DIR:agent, PI_OFFLINE:'1', PI_SKIP_VERSION_CHECK:'1', LOCALAPPDATA:local, TEMP:path.join(local, 'Temp'), TMP:path.join(local, 'Temp'), NODE_DISABLE_COMPILE_CACHE:'1', JITI_FS_CACHE:'0' });
 const extension = path.resolve(__dirname, '..', 'extensions', 'job-watch', 'index.ts');
 const provider = path.join(__dirname, 'job-watch-smoke-provider.ts');
 const file = path.join(root, 'job.cjs');
 fs.writeFileSync(file, `setTimeout(() => console.log('JOB_WATCH_SMOKE_DONE'), ${mode === 'interactive' ? 5000 : 700});\n`, { flag:'wx' });
 fs.writeFileSync(path.join(root, 'fixture.json'), JSON.stringify({mode, command:`"${process.execPath}" "${file}"`}));
 const args = [cli, '--offline', '--no-extensions', '-e', provider, '-e', extension, '--no-skills', '--no-prompt-templates', '--no-themes', '--provider', 'job-watch-fixture', '--model', 'local', '--session-dir', path.join(root, 'sessions'), ...(mode === 'headless' ? ['-p'] : []), 'Run the Job Watch smoke fixture.'];
 const label = 'owned-job-watch-' + randomUUID().slice(0, 8);
 const log = fs.openSync(path.join(root, 'driver.log'), 'wx');
 console.log('Owned smoke:', root);
 let child;
 try {
  child = mode === 'headless' ? spawn(process.execPath, args, {cwd:root, env, windowsHide:true, stdio:['ignore',log,log]}) :
   spawn('wt.exe', ['-w','new','-d',root,'--title',label,'--suppressApplicationTitle','--inheritEnvironment',process.execPath,...args], {cwd:root, env, windowsHide:false, stdio:['ignore',log,log]});
 } finally { fs.closeSync(log); }
 const status = { settled:false, error:undefined, code:undefined };
 child.once('error', e => { status.error = e.code; status.settled = true; });
 child.once('close', code => { status.code = code; status.settled = true; });
 for (let i = 0; i < 128; i++) {
  const complete = state(path.join(root, 'verified.json'));
  const closed = state(path.join(root, 'closed.json'));
  const failure = state(path.join(root, 'failed.json'));
  if (status.settled && (status.error || status.code !== 0)) throw Error('Smoke launcher failed: ' + (status.error || status.code));
  if (failure && closed && absent(closed.pid)) throw Error(failure.errorMessage);
  if (complete?.verified && closed?.verified && closed.pid === complete.pid && absent(closed.pid) && status.settled && status.code === 0) {
   console.log('PASS:', mode, 'real Pi followed the job completion and exited normally.');
   return;
  }
  if (mode === 'headless' && status.settled && !complete) throw Error(failure?.errorMessage || 'Headless Pi ended without a verified result.');
  await sleep(250);
 }
 throw Error('Smoke did not confirm normal closure within 32 seconds. Inspect its owned scratch before opening another test.');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
