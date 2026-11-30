// Model-free preparation/host gates; no providers or services are admitted.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { connect } from 'node:net';
const require = createRequire(import.meta.url);
const requestFile = process.argv[2], request = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
const source = process.env.ITEMS23_SOURCE, gate = process.env.ITEMS23_GATE;
const shared = path.join(request.runDir, 'fixture-shared'); fs.mkdirSync(shared);
require(path.join(source, 'agent/shared-login/selector.cjs')).selection = () => shared;
require(path.join(source, 'agent/shared-login/runtime-binding.cjs')).validateInstallations = () => {};
const stock = await import(pathToFileURL(path.join(source, 'agent/skills/headless-orchestration/scripts/launch.mjs')).href);
const { prepareCoordinator } = await import(pathToFileURL(path.join(source, 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
let hostClosed;
await prepareCoordinator(requestFile, {
  selection: async () => {
    await new Promise((resolve, reject) => { const s = connect(gate); s.once('error', reject); s.once('connect', () => s.write('prepare')); s.once('data', () => { s.end(); resolve(); }); });
    return shared;
  },
  admit: async () => {},
  loadMetadataSdk: async () => ({ ModelRuntime: { create: async options => {
    const models = JSON.parse(fs.readFileSync(options.modelsPath, 'utf8')).providers['openai-codex'].models;
    if (models.length !== 2 || !models.some(m => m.id === 'gpt-6.1-sol') || models.some(m => m.apiKey || m.headers)) throw Error('FRESH_NONAUTH_PUBLIC_METADATA_REQUIRED');
    return { getModel: (provider, id) => models.find(m => m.provider === provider && m.id === id) };
  } } }),
  // Actual stock nonwaiting start function, with its documented platform/IO
  // seam selecting a deterministic host instead of any model-capable host.
  startHost: (cfgPath, cfg) => stock.startPreparedHost(cfgPath, cfg, process.env.ITEMS23_HOST_FIXTURE,
    { platform: 'linux', report() {}, spawnChild: (command, args, options) => {
      const child = require('node:child_process').spawn(command, args, { ...options, env: { ...options.env, ITEMS23_GATE: gate }, windowsHide: true });
      // The fixture runner retains its own child through natural completion.
      // A POSIX unref handoff on Windows is not a production route.
      child.once('spawn', () => queueMicrotask(() => child.ref()));
      hostClosed = new Promise(resolve => child.once('close', resolve));
      return child;
    } }),
});
await hostClosed;
