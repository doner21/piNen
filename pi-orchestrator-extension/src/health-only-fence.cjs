'use strict';
// Opt-in test enclosure; never enables a product request or changes normal L3.
const { AsyncLocalStorage } = require('node:async_hooks');
const scope = new AsyncLocalStorage();
const { DEFAULTS, isRoute } = require('../../agent/extensions/lib/model-routes.cjs');
const refuse = () => { throw Error('HEALTH_ONLY_ROLE_REQUEST_REFUSED'); };
function assertHealthOnlyRequest(request) {
  const state = scope.getStore();
  if (!state) { if (process.env.PI_OWNER917_HEALTH_BINDING) return refuse(); return; }
  if (typeof request === 'function') request = request();
  state.requests++;
  if (request.agentName !== 'preflight' || request.role !== 'health') state.realRoleRequests++;
  const p = request.profile, route = request.route;
  const key = `${route?.provider}/${route?.model}`;
  const admittedOptions = ['admission', 'agents', 'cwd', 'allowLocalModel', 'signal', 'modelOverride', 'disableProviderRefusalRetry', 'waitForSettlement', 'phaseMutates'];
  if (!Array.isArray(request.optionKeys) || request.optionKeys.some(key => !admittedOptions.includes(key))
    || request.allowLocalModel !== false || route?.modelIsPiDefault === true || route?.providerIsPiDefault === true
    || !state.open || request.agentName !== 'preflight' || request.task !== 'Reply with the single word: pong'
    || request.role !== 'health' || request.batchKind !== 'health' || request.entitlement !== undefined
    || request.phaseMutates !== false || request.waitForSettlement !== true || request.disableProviderRefusalRetry !== true
    || request.infrastructureRetry !== undefined || request.verifier === true
    || !p || p.name !== 'preflight' || !Array.isArray(p.tools) || p.tools.length !== 0 || p.skills?.length || p.systemPrompt
    || !state.expected.has(key)
    || state.routes.has(key)) return refuse();
  state.routes.add(key);
}
async function withHealthOnlyFence(operation, routes = DEFAULTS) {
  if (scope.getStore() || !isRoute('planner', 'openai-codex', routes.planner, 'high')
    || !isRoute('coder', 'openai-codex', routes.coder, 'high')) return refuse();
  const expected = new Set([routes.planner, routes.coder].map(model => `openai-codex/${model}:high`));
  const state = { open: true, expected, routes: new Set(), requests: 0, realRoleRequests: 0 };
  return scope.run(state, async () => {
    try { const value = await operation(); return { value, facts: Object.freeze({ requests: state.requests, admittedHealthRequests: state.routes.size, realRoleRequests: state.realRoleRequests }) }; }
    finally { state.open = false; }
  });
}
function assertHealthOnlyHost(ctx) {
  if (!isRoute('host', ctx.model?.provider, ctx.model?.id, ctx.thinkingLevel)) {
    throw Error('HEALTH_ONLY_EXACT_ASTRA_HIGH_REQUIRED');
  }
}
module.exports = { withHealthOnlyFence, assertHealthOnlyRequest, assertHealthOnlyHost };
