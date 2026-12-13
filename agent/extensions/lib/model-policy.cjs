'use strict';
// Run after the extension runner binds the live Pi 0.87.1 ModelRegistry. That
// facade and the TUI share one runtime, but the TUI does not read the facade.
// Wrap only the instance's catalog readers. Provider registration, snapshots,
// auth, refresh, streaming and the runtime prototype are left untouched.
const installed = new WeakSet();
function retiredModel(provider, id) {
  const namespace = String(provider ?? '').trim().toLowerCase();
  const parts = String(id ?? '').trim().toLowerCase().split('/');
  if (namespace === 'openrouter' || parts.includes('openrouter')) return true;
  // Gateways may prefix IDs (for example, Bedrock uses `openai.gpt-…`
  // and Vertex uses `publishers/openai/models/gpt-…`). Match at ID boundaries.
  const model = parts.at(-1);
  return /(?:^|[.:_-])gpt[- ]?(?:[0-5](?!\d)|oss(?:[-.:]|$)|chatgpt(?:[-.:]|$))/.test(model)
    || /(?:^|[.:_-])chatgpt[- ]?[0-5](?!\d)/.test(model)
    || /(?:^|[.:_-])codex(?:-mini(?:[-.:]|$)|-[0-5](?!\d))/.test(model);
}
function installModelPolicy(registry) {
  const runtime = Object.getOwnPropertyDescriptor(registry, 'runtime')?.value;
  if (!runtime || typeof runtime !== 'object') throw Error('piNen model policy: unsupported Pi ModelRegistry');
  if (installed.has(runtime)) return;
  const proto = Object.getPrototypeOf(runtime);
  const names = ['getModels', 'getModel', 'getAvailable', 'getAvailableSnapshot'];
  const original = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(proto, name)?.value]));
  if (!Object.isExtensible(runtime) || names.some(name => Object.hasOwn(runtime, name) || typeof original[name] !== 'function')) {
    throw Error('piNen model policy: unsupported Pi ModelRuntime catalog readers');
  }
  const allowed = models => models.filter(model => !retiredModel(model.provider, model.id));
  const wrappers = {
    getModels(...args) { return allowed(original.getModels.apply(this, args)); },
    getModel(provider, id) { return retiredModel(provider, id) ? undefined : original.getModel.call(this, provider, id); },
    getAvailable(...args) { return original.getAvailable.apply(this, args).then(allowed); },
    getAvailableSnapshot(...args) { return allowed(original.getAvailableSnapshot.apply(this, args)); },
  };
  Object.defineProperties(runtime, Object.fromEntries(names.map(name => [name, { value: wrappers[name] }])));
  installed.add(runtime);
}
module.exports = { retiredModel, installModelPolicy };
