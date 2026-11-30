// Process-free I/O fixture: the host source, shipped SessionManager and schema stay real.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { assertHostRoute } from '../../scripts/launch.mjs';

const require = createRequire(import.meta.url);
const cp = require('node:child_process');
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[name] = () => { throw Error('CHILD_PROCESS_FORBIDDEN'); };
syncBuiltinESMExports();
export const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const frozen = path.resolve(process.argv[2]);
const physical = p => {
  assert(path.isAbsolute(p));
  for (let q = p; ; q = path.dirname(q)) { assert(!fs.lstatSync(q).isSymbolicLink()); if (q === path.dirname(q)) break; }
  assert.equal(path.relative(fs.realpathSync.native(p), p), ''); return p;
};
export function scratch() {
  const parent = physical(process.cwd());
  for (const root of [skill, frozen]) {
    const rel = path.relative(root, parent);
    assert(rel.startsWith('..') || path.isAbsolute(rel), 'EXTERNAL_SCRATCH_REQUIRED');
    assert(!root.startsWith(parent + path.sep));
  }
  const base = path.join(parent, 'check-' + randomUUID());
  assert(!fs.existsSync(base)); fs.mkdirSync(base); return physical(base);
}
export const { SessionManager } = await import(pathToFileURL(path.join(frozen, 'node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js')));
export const redactor = require(path.join(skill, '../../../pi-orchestrator-extension/src/streaming-redactor.cjs'));
const { Type } = createRequire(path.join(frozen, 'pi-orchestrator-extension/package.json'))('typebox');
const src = fs.readFileSync(path.join(skill, '../../../pi-orchestrator-extension/src/index.ts'), 'utf8');
const start = src.indexOf('const orchestrateParamsSchema = Type.Object('), end = src.indexOf('const orchestrateNextParamsSchema =', start);
assert(start > 0 && end > start);
export const schema = vm.runInNewContext(src.slice(start, end) + '\norchestrateParamsSchema;', { Type, DEFAULT_MAX_SUBAGENTS: 12, MAX_SUBAGENTS_LIMIT: 100, ORCHESTRATION_PARADIGM_NAMES: ['plan-execute-verify'] });
export const sentinels = ['private-authority-71', 'private-opaque-72', 'private-provider-73', 'private-reasoning-74', 'private-credential-75'];
export const assistant = (stopReason = 'stop', content = [{ type: 'text', text: 'Useful sanitized report.' }]) => ({ role: 'assistant', content, provider: 'fixture', model: 'fixture', api: 'fixture', stopReason, timestamp: 3, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
export function replayMessages() {
  return [
    { role: 'system', content: 'fixture', toolsAdded: [{ name: 'orchestrate', description: 'Actual product schema', parameters: schema }], timestamp: 1 },
    { role: 'toolResult', toolCallId: 'fixture', toolName: 'orchestrate', content: [{ type: 'text', text: 'Checkpoint' }], details: { approvalToken: sentinels[0], credentials: sentinels[4] }, timestamp: 2 },
    { ...assistant('error', [{ type: 'thinking', thinking: sentinels[3], thinkingSignature: sentinels[1] }]), opaqueReplay: { futureProviderField: sentinels[1] }, errorMessage: sentinels[2], diagnostics: [{ text: sentinels[2] }] },
  ];
}
export const checkpoint = (kind = 'plan', actions = ['inspect', 'continue', 'pause', 'cancel']) => ({ runId: 'orc-fixture', status: 'awaiting_supervisor', checkpoint: { id: 'cp-' + kind, kind }, allowedNextActions: actions });

export async function runHost({ result = { runId: 'orc-fixture', status: 'pass' }, onSupervisor, seed = false, stop = 'stop', text, continuing = false, fail = false, dispatchError = false, swallowCommandError = false, assistantError } = {}) {
  const base = scratch(), outputs = [], facts = { initialDispatches: 0, supervisorCalls: 0, operations: [], base, outputs };
  const cfg = { cwd: skill, runDir: base, provider: 'openai-codex', model: 'gpt-6-astra', extension: path.join(skill, '../../../pi-orchestrator-extension/src/index.ts'), sdkEntry: 'file:///fixture-sdk.mjs' };
  for (const name of ['command', 'system', 'supervisor']) { cfg[name + 'File'] = path.join(base, name + '.txt'); fs.writeFileSync(cfg[name + 'File'], name === 'command' ? '/orchestrate run -- fixture' : name); }
  fs.mkdirSync(path.join(base, 'sessions'));
  let emit, loader, manager, bound;
  const handlers = new Map();
  const observe = details => { if (details !== undefined) emit({ type: 'message_end', message: { role: 'custom', customType: 'orchestrate-result', details } }); };
  const dispatch = async params => {
    facts.operations.push(structuredClone(params));
    if ((params.action ?? 'run') === 'run') {
      facts.initialDispatches++;
      if (dispatchError) throw Error(sentinels[2]);
    }
    const details = params.action === 'run' || !params.action ? result
      : params.action === 'accept' ? { runId: 'orc-fixture', status: 'terminal', terminalOutcome: 'accepted_with_reason' }
      : params.action === 'pause' ? { runId: 'orc-fixture', status: 'paused' }
      : { ...checkpoint(), ...(params.action === 'continue' && !params.approvalToken ? { approvalToken: sentinels[0] } : {}) };
    return { content: [{ type: 'text', text: 'fixture result' }], details };
  };
  const api = { on: (name, fn) => handlers.set(name, fn) };
  const extension = { tools: new Map([['orchestrate', { definition: { name: 'orchestrate', parameters: schema, execute: async (_id, params) => dispatch(params) } }]]), commands: new Map([['orchestrate', { handler: async args => {
    if (args.startsWith('run ')) { const r = await dispatch({ action: 'run' }); observe(r.details); }
    else { facts.operations.push({ command: args }); }
  } }]]) };
  const sdk = {
    SessionManager,
    ModelRuntime: { create: async () => { if (fail) throw Error(sentinels[2]); return { getModel: () => ({ provider: cfg.provider, id: cfg.model }) }; } },
    SettingsManager: { inMemory: () => ({}) },
    DefaultResourceLoader: class {
      constructor(options) { this.options = options; loader = this; }
      async reload() { for (const factory of this.options.extensionFactories ?? []) (factory.factory ?? factory)(api); this.loaded = this.options.extensionsOverride?.({ extensions: [extension], errors: [] }) ?? { extensions: [extension], errors: [] }; }
      getExtensions() { return this.loaded; }
    },
    createAgentSession: async options => {
      manager = options.sessionManager; facts.manager = manager;
      if (seed) { facts.original = replayMessages(); facts.original.forEach(m => manager.appendMessage(m)); }
      const ext = loader.getExtensions().extensions[0];
      facts.tool = async params => { const value = await ext.tools.get('orchestrate').definition.execute('id', params); manager.appendMessage({ role: 'toolResult', toolName: 'orchestrate', toolCallId: 'id', content: value.content, details: value.details, isError: false, timestamp: 4 }); emit({ type: 'tool_execution_end', toolName: 'orchestrate', result: value }); return value; };
      facts.command = args => ext.commands.get('orchestrate').handler(args, {});
      const session = {
        model: { provider: cfg.provider, id: cfg.model }, thinkingLevel: cfg.thinkingLevel ?? 'high', get sessionFile() { return manager.getSessionFile(); },
        getActiveToolNames: () => ['orchestrate'], subscribe: fn => { emit = fn; },
        bindExtensions: async options => {
          bound = options;
          options.uiContext.notify(JSON.stringify({ approvalToken: sentinels[0], diagnostics: sentinels[2], credentials: sentinels[4] }), 'error');
          fakeProcess.stdout.write(sentinels[2].slice(0, 8)); fakeProcess.stdout.write(sentinels[2].slice(8));
          fakeProcess.stderr.write(sentinels[3]);
        },
        prompt: async prompt => {
          if (prompt.startsWith('/orchestrate ')) {
            try { await facts.command(prompt.slice(13)); }
            catch (error) {
              if (!swallowCommandError) throw error;
              // Real AgentSession catches command errors, calls onError, and
              // resolves prompt() as handled rather than rejecting it.
              bound.onError({ event: 'command', error: sentinels[2] });
            }
            return;
          }
          facts.supervisorCalls++;
          if (onSupervisor) await onSupervisor(facts);
          const message = { ...assistant(stop, text === undefined ? undefined : [{ type: 'text', text }]), ...(assistantError ? { errorMessage: assistantError } : {}) };
          manager.appendMessage(message); emit({ type: 'message_end', message });
        }, waitForIdle: async () => {}, dispose() {},
      };
      facts.extensionInput = async () => handlers.get('input')?.({ source: 'extension', text: 'checkpoint followup' });
      return { session };
    },
  };
  const fakeProcess = { argv: ['node', 'host', 'config', ...(continuing ? ['--continue', 'orc-fixture', path.join(base, 'continuation-abc')] : [])], env: { ...process.env }, pid: 1, stdout: { write: s => { outputs.push(String(s)); return true; } }, stderr: { write: s => { outputs.push(String(s)); return true; } } };
  if (continuing) fs.mkdirSync(fakeProcess.argv[5]);
  const context = vm.createContext({ process: fakeProcess, console: { error: s => fakeProcess.stderr.write(s) } });
  const module = (exports, identifier) => new vm.SyntheticModule(Object.keys(exports), function () { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); }, { context, identifier });
  const sdkModule = module(sdk, 'fixture-sdk');
  const launch = module({ assertHostRoute, validateConfig: () => ({ cfg }), childEnvironment: () => ({ ...process.env, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR }),
    admitSharedSelection: async () => {}, validateSharedSelection: () => undefined, validateSharedRuntime: () => {}, startupOutput: () => base,
    startupFailure: stage => ({ stage, code: 'HEADLESS_HOST_FAILED', verdict: 'unknown' }),
    safeHostFailure: () => 'HEADLESS_HOST_FAILED', continuationCommand: id => '/orchestrate continue --run-id ' + id }, 'fixture-launch');
  const hostFile = path.join(skill, 'scripts/orchestrate-host.mjs');
  const host = new vm.SourceTextModule(fs.readFileSync(hostFile, 'utf8'), { context, identifier: pathToFileURL(hostFile).href, initializeImportMeta: meta => { meta.url = pathToFileURL(hostFile).href; }, importModuleDynamically: async () => { if (sdkModule.status === 'unlinked') await sdkModule.link(() => {}); await sdkModule.evaluate(); return sdkModule; } });
  await host.link(async specifier => {
    if (specifier === './launch.mjs') return launch;
    const resolved = specifier.startsWith('.') ? pathToFileURL(path.resolve(path.dirname(hostFile), specifier)).href : specifier;
    const actual = await import(resolved); return module(actual, resolved);
  });
  await host.evaluate();
  await host.namespace.runStockHost('config');
  facts.read = name => JSON.parse(fs.readFileSync(path.join(continuing ? fakeProcess.argv[5] : base, name), 'utf8'));
  return facts;
}
export function assertNoPrivate(facts) {
  const sinks = [...facts.outputs];
  function scan(dir) { for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, ent.name); if (ent.isDirectory()) scan(file); else sinks.push(fs.readFileSync(file, 'utf8')); } }
  scan(facts.base);
  for (const sentinel of sentinels) assert(sinks.every(s => !s.includes(sentinel)), 'PRIVATE_BYTES_IN_PUBLIC_SINK');
}
