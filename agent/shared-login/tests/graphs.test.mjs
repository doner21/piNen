import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { prepareGraphs } from './graphs.mjs';
import { hash } from '../patches/transform.mjs';
import { startService } from '../service.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const red = process.env.SHARED_LOGIN_RED === '1';
const agent = path.join(root, 'agent'); fs.mkdirSync(agent);
process.env.PI_CODING_AGENT_DIR = agent; process.env.JITI_FS_CACHE = '0';
const dir = path.join(root, 'service'); fs.mkdirSync(dir, { mode: 0o700 });
process.env.PI_SHARED_LOGIN_DIR = dir;
let renewals = 0;
const service = await startService({ directory: dir, fixture: true, initialCredential: {
  type: 'oauth', access: 'fake-access-canary', refresh: 'fake-refresh-canary', accountId: 'fake-account', expires: 1,
}, adapter: { refresh: async () => { renewals++; return { type: 'oauth', access: 'renewed-access', refresh: 'renewed-refresh', accountId: 'fake-account', expires: Date.now() + 3600000 }; } } });
try {
  const graphs = await prepareGraphs(path.join(root, 'graphs'), !red);
  if (!red) for (const { rel, after } of graphs.manifest.entries) {
    assert.equal(hash(fs.readFileSync(path.join(graphs.root, rel))), after, `${rel}: graph returned before installation finished`);
  }
  const runtimes = [];
  const selectedGraphs = process.env.SHARED_LOGIN_BUNDLE_ONLY === '1' ? [['bundledCLI', graphs.bundle]] : [['modular', graphs.modular], ['bundledCLI', graphs.bundle]];
  for (const [name, url] of selectedGraphs) {
    const { ModelRuntime } = await import(url);
    const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false });
    assert.equal(fs.existsSync(path.join(agent, 'auth.json')), false, name + ': forbidden local auth storage was touched');
    const model = runtime.getModels('openai-codex')[0]; assert.ok(model, name); // Built-in public fixture catalog, no role/model call.
    const prepared = await runtime.prepareRequest(model, { reasoning: 'high' });
    assert.equal(prepared.options.apiKey, 'renewed-access');
    assert.equal(prepared.options.reasoning, 'high'); assert.deepEqual(prepared.model, model);
    assert.equal(runtime.isUsingSubscription('openai-codex'), true);
    assert.equal((await runtime.checkAuth('openai-codex')).type, 'oauth');
    assert.ok((await runtime.getAvailable('openai-codex')).some(m => m.id === model.id));
    assert.deepEqual(await runtime.listCredentials(), [{ providerId: 'openai-codex', type: 'oauth' }]);
    const catalog = await runtime.models.resolveRefreshCredential(runtime.getProvider('openai-codex'), undefined, new AbortController().signal);
    assert.equal(catalog.access, 'renewed-access'); assert.equal('refresh' in catalog, false);
    for (const opts of [{ apiKey: 'forbidden' }, { env: {} }, { headers: { Authorization: 'forbidden' } }, { transformHeaders: () => ({ Authorization: 'forbidden' }) }])
      await assert.rejects(runtime.prepareRequest(model, opts), /SHARED_LOGIN_CONFLICT/);
    await assert.rejects(runtime.setRuntimeApiKey('openai-codex', 'forbidden'), /SHARED_LOGIN_CONFLICT/);
    await assert.rejects(ModelRuntime.create({ modelsPath: null, authPath: path.join(root, 'other-auth.json') }), /SHARED_LOGIN_CONFLICT/);
    await assert.rejects(ModelRuntime.create({ modelsPath: null, credentials: { read() { throw Error('LOCAL-READ-CANARY'); } } }), /SHARED_LOGIN_CONFLICT/);
    assert.equal(fs.existsSync(path.join(root, 'other-auth.json')), false);
    assert.equal(runtime.getError(), undefined);
    runtimes.push({ runtime, model });
    console.log('PASS ' + name + ' actual runtime graph: request/catalog/availability/override/no-local-store');
  }
  // Enter the actual executable bootstrap -> cli-runtime -> patched bundled
  // main/chunk graph as well as invoking its exported runtime implementation.
  const cli = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [graphs.cli, '--list-models', 'openai-codex'], {
      windowsHide: true, cwd: root, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  assert.equal(cli.code, 0, cli.stderr); assert.equal(cli.signal, null);
  assert.match(cli.stdout, /openai-codex/); assert.doesNotMatch(cli.stdout + cli.stderr, /canary|renewed-access|renewed-refresh/i);
  assert.equal(fs.existsSync(path.join(agent, 'auth.json')), false, 'actual CLI bootstrap touched local auth');
  console.log('PASS actual bundled CLI bootstrap offline catalog; naturally closed executable child');
  assert.equal(renewals, 1);
  const { createModels } = await import(graphs.ai);
  const direct = createModels(); let clientRefreshCalls = 0, clientModifyCalls = 0, filtered = false;
  const provider = runtimes[0].runtime.getProvider('openai-codex');
  direct.credentials.modify = async () => { clientModifyCalls++; throw Error('FORBIDDEN_CLIENT_MUTATION'); };
  direct.setProvider({ ...provider, auth: { oauth: { ...provider.auth.oauth, refresh: async () => { clientRefreshCalls++; throw Error('FORBIDDEN_CLIENT_REFRESH'); } } },
    filterModels(models, credential) { assert.equal('refresh' in credential, false); filtered = true; return models; } });
  assert.equal((await direct.getAuth('openai-codex')).auth.apiKey, 'renewed-access');
  await direct.getAvailable('openai-codex'); assert.equal(filtered, true);
  await direct.resolveRefreshCredential(direct.getProvider('openai-codex'), { type: 'oauth', expires: 1 }, AbortSignal.any([]));
  assert.equal(clientRefreshCalls, 0); assert.equal(clientModifyCalls, 0);
  for (const { runtime, model } of runtimes) {
    await assert.rejects(runtime.login('openai-codex', 'oauth', { signal: AbortSignal.any([]) }), /SHARED_LOGIN_ADMIN/);
    // Models-only custom metadata/route registration remains supported.
    runtime.registerProvider('openai-codex', { models: [{ ...model, name: 'fixture-model-metadata' }] });
    assert.equal(runtime.getModel('openai-codex', model.id).name, 'fixture-model-metadata');
    await runtime.refresh({ allowNetwork: false });
    assert.equal((await runtime.prepareRequest(model, {})).options.apiKey, 'renewed-access');
  }
  await runtimes[0].runtime.logout('openai-codex');
  assert.deepEqual(await runtimes[0].runtime.listCredentials(), []);
  await service.close();
  for (const { runtime, model } of runtimes) {
    await assert.rejects(runtime.prepareRequest(model, {}), /SHARED_LOGIN_UNAVAILABLE/);
    await assert.rejects(runtime.getAvailable('openai-codex'), /SHARED_LOGIN_UNAVAILABLE/);
    assert.doesNotMatch(runtime.getError() ?? '', /CANARY/);
    assert.equal(fs.existsSync(path.join(agent, 'auth.json')), false);
  }
  console.log('PASS direct Models factory, filter metadata, client refresh/mutation zero, model registration, login/logout, unavailable nofallback');
} finally { await service.close(); }
