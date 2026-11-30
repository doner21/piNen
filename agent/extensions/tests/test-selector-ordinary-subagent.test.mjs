import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepareGraphs } from '../../shared-login/tests/graphs.mjs';
import { prepareSelection } from '../../shared-login/migration.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT; assert.ok(root); assert.equal(os.homedir(), root);
const local = path.join(root, 'local'), service = path.join(root, 'service'), app = path.join(root, 'app');
for (const dir of [path.join(local, 'PiSharedLogin'), service, path.join(app, 'npm/node_modules/@earendil-works')]) fs.mkdirSync(dir, { recursive: true });
process.env.LOCALAPPDATA = local; process.env.APPDATA = app; delete process.env.PI_SHARED_LOGIN_DIR;
const graphs = prepareGraphs(path.join(app, 'npm/node_modules/@earendil-works/pi-coding-agent'));
const agents = path.join(root, '.pi/agent/agents'), skills = path.join(root, '.pi/agent/skills/fixture');
fs.mkdirSync(agents, { recursive: true }); fs.mkdirSync(skills, { recursive: true });
for (const [name, extra] of [['profile', { provider: 'profile-provider', model: 'profile-model' }], ['inherit', {}]]) fs.writeFileSync(path.join(agents, name + '.json'), JSON.stringify({ name, description: 'fixture', systemPrompt: 'fixture-system', tools: ['read', 'ls'], skills: ['fixture'], ...extra }));
const { loadExtensions } = await import(pathToFileURL(path.join(graphs.root, 'dist/core/extensions/loader.js')).href);
const loaded = await loadExtensions([fileURLToPath(new URL('../subagent.ts', import.meta.url))], root);
assert.deepEqual(loaded.errors, []);
const extension = loaded.extensions[0], tool = extension.tools.get('subagent').definition, command = extension.commands.get('subagents');
const notifications = [], ctx = { cwd: root, model: { provider: 'parent-provider', id: 'parent-model' }, ui: { notify: message => notifications.push(message) } };
const originalSpawn = cp.spawn, originalRead = fs.readFileSync;
let attempts = [], credentialIO = 0;
cp.spawn = (exe, args, options) => {
 const record = { exe, args, options, stdin: '' }; attempts.push(record);
 // A pre-spawn witness, not a fake resolver: actual caller built this command.
 const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
 child.stdin.on('data', chunk => record.stdin += chunk);
 child.stdin.on('finish', () => queueMicrotask(() => {
  child.stdout.end(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'fixture-complete' }] } }) + '\n');
  child.stderr.end(); child.emit('exit', 0); child.emit('close', 0);
 }));
 return child;
};
fs.readFileSync = function(file, ...args) {
 if (/(?:^|[\\/])(?:auth|oauth|capability)\.(?:json|key)$/.test(String(file))) { credentialIO++; throw Error('FORBIDDEN_CREDENTIAL_IO'); }
 return originalRead.call(this, file, ...args);
}; syncBuiltinESMExports();
const execute = (params = {}, signal) => tool.execute('fixture', { agent: 'profile', task: 'task\nwith unicode Ω', cwd: root, ...params }, signal, undefined, ctx);
const failures = [];
try {
 // Missing explicit CLI remains discoverable in legacy mode.
 process.env.PI_CLI_PATH = path.join(root, 'missing.js');
 assert.equal((await execute()).content[0].text, 'fixture-complete'); assert.equal(attempts.length, 1);
 prepareSelection(path.join(local, 'PiSharedLogin/selection.json'), service, { allLegacyConsumersNaturallyDrained: true, hostClosed: true, oldRouteRetired: true });
 const unsupported = path.join(root, 'unsupported.js'), native = path.join(root, 'inert.exe'), shim = path.join(root, 'pi.cmd');
 for (const file of [unsupported, native, shim]) fs.writeFileSync(file, 'inert fixture');
 for (const explicit of [path.join(root, 'missing.js'), unsupported, native, shim]) {
  process.env.PI_CLI_PATH = explicit; attempts = [];
  const result = await execute();
  await command.handler('spawn profile fixture-task', ctx);
  try {
   assert.equal(attempts.length, 0, 'both registered entrypoints refuse explicit CLI before spawn');
   assert.match(result.content[0].text, /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
   assert.match(notifications.at(-1), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  } catch (error) { failures.push(error.message); }
 }
 process.env.PI_CLI_PATH = graphs.cli;
 for (const node of [path.join(root, 'missing', 'node.exe'), native]) {
  process.env.PI_NODE_PATH = node; attempts = [];
  const result = await execute(); await command.handler('spawn profile fixture-task', ctx);
  assert.equal(attempts.length, 0); assert.match(result.content[0].text, /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
  assert.match(notifications.at(-1), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 }
 delete process.env.PI_NODE_PATH;
 for (const cli of [undefined, graphs.modularCli, graphs.cli]) {
  if (cli) process.env.PI_CLI_PATH = cli; else delete process.env.PI_CLI_PATH;
  attempts = []; const result = await execute({ provider: 'override-provider', model: 'override-model', thinkingLevel: 'high' });
  assert.equal(result.content[0].text, 'fixture-complete'); assert.equal(attempts.length, 1);
  const launched = attempts[0];
  assert.deepEqual(launched.args, [cli || graphs.modularCli, '--mode', 'json', '-p', '--no-session', '--provider', 'override-provider', '--model', 'override-model', '--thinking', 'high', '--tools', 'read,ls', '--skill', skills, '--append-system-prompt', 'fixture-system']);
  assert.equal(launched.options.env.PI_SHARED_LOGIN_DIR, service); assert.equal(launched.options.env.APPDATA, app);
  assert.equal(launched.options.cwd, root); assert.equal(launched.options.windowsHide, true); assert.equal(launched.stdin, 'task\nwith unicode Ω');
 }
 for (const [agent, provider, model] of [['profile', 'profile-provider', 'profile-model'], ['inherit', 'parent-provider', 'parent-model']]) {
  attempts = []; await execute({ agent }); assert.ok(attempts[0].args.includes(provider)); assert.ok(attempts[0].args.includes(model));
 }
 attempts = []; await command.handler('spawn profile command-task', ctx);
 assert.equal(attempts.length, 1); assert.equal(attempts[0].stdin, 'command-task');
 assert.match(notifications.at(-1), /fixture-complete/);
 attempts = []; assert.match((await execute({}, { aborted: true })).content[0].text, /aborted/); assert.equal(attempts.length, 0);
 assert.equal(credentialIO, 0); assert.deepEqual(failures, []);
 console.log('PASS actual SDK-loaded ordinary registered tool/command, explicit refusal, absent/supported selection, arguments/environment/profile/parent/overrides/stdin/pre-cancellation; zero credential IO');
} finally { cp.spawn = originalSpawn; fs.readFileSync = originalRead; syncBuiltinESMExports(); }
