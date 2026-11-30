// Real Windows startup, no SDK/auth/network. Run only through the external test wrapper.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [ownedArg, launcherArg, observerArg, mode = 'check'] = process.argv.slice(2);
assert.equal(process.platform, 'win32');
function physical(value) {
  assert.ok(value && path.isAbsolute(value));
  const p = path.resolve(value);
  for (let q = p; ; q = path.dirname(q)) {
    const s = fs.lstatSync(q); assert.ok(!s.isSymbolicLink());
    if (q === path.dirname(q)) break;
  }
  assert.equal(fs.realpathSync.native(p), p); return p;
}
const inside = (a, b) => { const r = path.relative(a, b); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
const parent = physical('C:/Users/you/AppData/Local/Temp');
const owned = physical(ownedArg), launcher = physical(launcherArg), observer = physical(observerArg);
assert.ok(owned !== parent && inside(parent, owned));
assert.ok(inside(owned, physical(process.cwd())));
const root = path.join(owned, 'windows-startup-' + randomUUID());
for (const input of [path.dirname(launcher), path.dirname(observer), 'C:/Users/you/pi-orch-round10.3', 'C:/Users/you/pi-orch-round10.3-l3-01', 'C:/Users/you/pi-orch-round10.2-l3-01', 'C:/Users/you/.pi']) {
  const p = physical(input); assert.ok(!inside(p, root) && !inside(root, p));
}
assert.ok(!fs.existsSync(root)); fs.mkdirSync(root); physical(root);
const put = (p, bytes) => fs.writeFileSync(p, bytes, { flag: 'wx' });
const json = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const psQuote = s => "'" + s.replaceAll("'", "''") + "'";
const node = physical(process.execPath);
const powershell = physical('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe');
const results = [];
for (const failure of [false, true]) {
  const base = path.join(root, failure ? 'failure' : "success Ω ' space"); fs.mkdirSync(base);
  const cwd = path.join(base, 'product'), runDir = path.join(base, 'run');
  for (const p of [cwd, runDir, path.join(runDir, 'runtime'), path.join(runDir, 'runtime/tmp'), path.join(runDir, 'runtime/cache')]) fs.mkdirSync(p);
  const cfgPath = path.join(base, 'config space.json'), host = path.join(base, "target ' Ω.mjs"), short = path.join(base, 'short.mjs');
  const cfg = { nodeExe: failure ? path.join(base, 'absent-node.exe') : node, cwd, runDir, piCli: path.join(base, 'unused-cli'), automaticPlanApproval: false };
  put(cfgPath, JSON.stringify(cfg));
  put(host, `import fs from 'node:fs';import path from 'node:path';const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));fs.writeFileSync(path.join(cfg.runDir,'target.json'),JSON.stringify({pid:process.pid,argv:process.argv.slice(1),cwd:process.cwd(),execPath:process.execPath}),{flag:'wx'});`);
  put(short, `import fs from 'node:fs';import {startPreparedHost} from ${JSON.stringify(pathToFileURL(launcher).href)};const cfg=JSON.parse(fs.readFileSync(${JSON.stringify(cfgPath)},'utf8'));startPreparedHost(${JSON.stringify(cfgPath)},cfg,${JSON.stringify(host)},{continueRunId:'finite-identity',report(){}});`);
  const input = path.join(base, 'outer.stdin'); put(input, '');
  const wrapper = path.join(base, 'outer.ps1');
  put(wrapper, `\uFEFF$ErrorActionPreference='Stop'\n$p=Start-Process -FilePath ${psQuote(node)} -ArgumentList ${psQuote('"' + short + '"')} -WorkingDirectory ${psQuote(cwd)} -WindowStyle Hidden -RedirectStandardInput ${psQuote(input)} -RedirectStandardOutput ${psQuote(path.join(base, 'launcher.stdout.log'))} -RedirectStandardError ${psQuote(path.join(base, 'launcher.stderr.log'))} -PassThru\ntry { @{pid=$p.Id;born=$p.StartTime.ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress | Set-Content -LiteralPath ${psQuote(path.join(base, 'launcher.json'))} -Encoding UTF8 } finally {$p.Dispose()}\n`);
  // Existing read-only production observer: job membership at process creation,
  // event-driven kernel accounting, no process limits or process control.
  const pipeName = 'stock-startup-' + randomUUID(), token = randomUUID();
  const pipe = '\\\\.\\pipe\\' + pipeName;
  const rows = []; let buffer = '';
  const server = net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf('\n')) >= 0;) {
        const row = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1); rows.push(row);
        if (row.type === 'hello') {
          assert.equal(row.token, token);
          socket.write(JSON.stringify({ token, command: powershell, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', wrapper], cwd, env: { ...process.env } }) + '\n');
        }
      }
    });
    socket.on('end', () => { socket.end(); server.close(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve); });
  const out = fs.openSync(path.join(base, 'observer.stdout.log'), 'wx'), err = fs.openSync(path.join(base, 'observer.stderr.log'), 'wx');
  const child = spawn(observer, [pipeName, token], { cwd, env: { ...process.env }, windowsHide: true, stdio: ['ignore', out, err] });
  const closed = await new Promise((resolve, reject) => {
    child.once('error', error => { if (server.listening) server.close(); reject(error); });
    child.once('close', (code, signal) => { if (server.listening) server.close(); resolve({ pid: child.pid, code, signal }); });
  });
  fs.closeSync(out); fs.closeSync(err);
  put(path.join(base, 'observation.json'), JSON.stringify({ rows, closed }, null, 2));
  assert.equal(closed.code, 0); assert.equal(closed.signal, null);
  assert.ok(!rows.some(r => r.type === 'failure'));
  const final = rows.filter(r => r.type === 'sample').at(-1);
  assert.equal(final.empty, true); assert.equal(final.uncertain, false); assert.equal(final.active, 0); assert.equal(final.rootClosed, true); assert.equal(final.exitCode, 0);
  assert.ok(rows.some(r => r.type === 'sample' && r.rootClosed && r.active > 0), 'hidden outer wrapper returns before its descendants finish');
  const dispatch = json(path.join(runDir, 'dispatch.json')), launcherIdentity = json(path.join(base, 'launcher.json'));
  assert.equal(dispatch.pidKind, 'short-hidden-bridge');
  assert.notEqual(dispatch.pid, launcherIdentity.pid);
  const exists = name => fs.existsSync(path.join(runDir, name));
  const target = exists('target.json') ? json(path.join(runDir, 'target.json')) : undefined;
  const identity = exists('host-launch.json') ? json(path.join(runDir, 'host-launch.json')) : undefined;
  if (target) {
    assert.deepEqual(target.argv, [host, cfgPath, '--continue', 'finite-identity', runDir]);
    assert.equal(target.cwd, cwd); assert.equal(target.execPath, node);
    assert.equal(target.pid, identity.pid); assert.equal(identity.route, 'Start-Process Hidden');
  }
  const closure = exists('launch-bridge-closed.json') ? json(path.join(runDir, 'launch-bridge-closed.json')) : undefined;
  const failed = exists('launch-failed.json') ? json(path.join(runDir, 'launch-failed.json')) : undefined;
  const result = { failure, launcherPid: launcherIdentity.pid, bridgePid: dispatch.pid, targetPid: target?.pid, targetDelivered: !!target, hostIdentity: !!identity, bridgeClosure: closure, startupFailure: failed, job: final, observer: closed };
  results.push(result);
  if (mode === 'check') {
    assert.equal(!!target, !failure); assert.equal(!!identity, !failure);
    assert.equal(closure.pid, dispatch.pid); assert.equal(closure.signal, null);
    if (failure) { assert.notEqual(closure.code, 0); assert.equal(failed.stage, 'bridge-completion'); }
    else { assert.equal(closure.code, 0); assert.equal(failed, undefined); }
  }
}
put(path.join(root, 'result.json'), JSON.stringify({ launcher, observerSha256: createHash('sha256').update(fs.readFileSync(observer)).digest('hex'), results }, null, 2));
console.log(JSON.stringify({ root, results }));
