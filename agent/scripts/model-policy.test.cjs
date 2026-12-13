'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { retiredModel, installModelPolicy } = require('../extensions/lib/model-policy.cjs');
const routes = require('../model-router.json').routes;
const providers = require('../models.json').providers;
const { DEFAULTS, LEGACY, PUBLIC_IDS, PREVIOUS_IDS, LEGACY_IDS, route, metadataIds, preparationRoles } = require('../extensions/lib/model-routes.cjs');

test('configured defaults, definitions and helpers agree', () => {
  const definition = providers['openai-codex'].models.find(m => m.id === 'gpt-6.3-astra');
  assert.equal(definition.api, 'openai-codex-responses');
  assert.equal(definition.baseUrl, 'https://chatgpt.com/backend-api');
  assert.equal(definition.thinkingLevelMap.high, 'high');
  for (const field of ['headers', 'apiKey', 'authHeader']) assert(!Object.hasOwn(definition, field));
  for (const role of ['planner', 'reviewer']) {
    assert.equal(routes[role].model, definition.id);
    assert.equal(require(`../agents/${role}.json`).model, definition.id);
    assert.equal(route(role).model, definition.id);
    assert.equal(route(role, LEGACY[role]).model, LEGACY[role]);
  }
  assert.equal(DEFAULTS.host, definition.id);
  assert.equal(routes.orchestrator.model, definition.id);
  assert.equal(routes.executor.model, 'gpt-6.2-sol');
  const publicDefinitions = providers['openai-codex'].models.filter(model => PUBLIC_IDS.includes(model.id));
  assert.equal(metadataIds(publicDefinitions), PUBLIC_IDS);
  assert.equal(publicDefinitions.find(model => model.id === LEGACY.coder).thinkingLevelMap.high, 'high');
  for (const name of ['ds4', 'llama-tq3-vulkan', 'ollama', 'zai']) assert(providers[name]);
  assert(!providers.openrouter);
  for (const [provider, entry] of Object.entries(providers)) for (const { id } of entry.models || []) assert(!retiredModel(provider, id));
  for (const { provider, model } of Object.values(routes)) assert(!retiredModel(provider, model));
});

test('a running window keeps its captured routes while future windows get 6.3', () => {
  const models = ids => ids.map(id => ({ id }));
  assert.equal(preparationRoles(models(PUBLIC_IDS)).host, 'gpt-6.3-astra');
  assert.equal(preparationRoles(models(PREVIOUS_IDS)).host, 'gpt-6.2-astra');
  assert.equal(preparationRoles(models(LEGACY_IDS)).host, LEGACY.host);
  assert.throws(() => preparationRoles(models(PUBLIC_IDS.slice(0, 3))), /NAMED_PUBLIC_MODEL_METADATA_REQUIRED/);
  assert.throws(() => preparationRoles(models(PUBLIC_IDS), [route('planner', 'gpt-6.2-astra')]), /NAMED_PUBLIC_MODEL_METADATA_REQUIRED/);
});

test('retirement is applied to the shared catalog readers, not providers or underlying snapshots', async () => {
  const old = ['gpt-5', 'GPT-5.6-sol', 'gpt-4o-mini', 'gpt-3.5-turbo-instruct', 'gpt-oss-120b', 'openai/gpt-4.1', 'codex-mini-latest', 'chatgpt-4o-latest', 'openrouter/some-model', 'openai.gpt-oss-120b-1:0', 'us.openai.gpt-5.5-1:0', 'publishers/openai/models/gpt-4.1'];
  const models = [
    ...old.map(id => ({ provider: 'fixture', id })), { provider: 'OpenRouter', id: 'anthropic/new' },
    ...['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-60', 'gpt-6.2-sol', 'openai.gpt-6.3-astra-1:0'].map(id => ({ provider: 'openai-codex', id })),
    { provider: 'ollama', id: 'glm-5.1:cloud' }, { provider: 'anthropic', id: 'claude-opus-4-20250514' },
  ];
  class Runtime {
    rows = [...models];
    getModels(provider) { return this.rows.filter(x => !provider || provider === x.provider); }
    getModel(provider, id) { return this.rows.find(x => x.provider === provider && x.id === id); }
    getAvailable(provider) { return Promise.resolve(this.rows.filter(x => !provider || provider === x.provider)); }
    getAvailableSnapshot() { return this.rows; }
    getProvider() { throw new Error('Policy touched a provider'); }
  }
  const runtime = new Runtime();
  const registry = { runtime };
  installModelPolicy(registry);
  installModelPolicy(registry);
  const expected = models.slice(old.length + 1);
  assert.deepEqual(runtime.getModels(), expected);
  assert.deepEqual(runtime.getAvailableSnapshot(), expected);
  assert.deepEqual(await runtime.getAvailable(), expected);
  assert.deepEqual(await runtime.getAvailable('OpenRouter'), []);
  for (const id of old) assert.equal(runtime.getModel('fixture', id), undefined);
  for (const model of expected) assert.equal(runtime.getModel(model.provider, model.id), model);
  runtime.rows.push({ provider: 'fixture', id: 'gpt-5.99' });
  assert.deepEqual(await runtime.getAvailable(), expected);
  assert.equal(runtime.rows.length, models.length + 1);
  assert.equal(new Runtime().getAvailableSnapshot().length, models.length);
  assert.throws(() => installModelPolicy({}), /unsupported/);
});
