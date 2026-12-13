'use strict';
// Exact public routes only. Explicit legacy selection is DATA, never a retry.
const PROVIDER = 'openai-codex';
const DEFAULTS = Object.freeze({ host: 'gpt-6.3-astra', planner: 'gpt-6.3-astra', coder: 'gpt-6.2-sol', reviewer: 'gpt-6.3-astra' });
const LEGACY = Object.freeze({ host: 'gpt-6-astra', planner: 'gpt-6-astra', coder: 'gpt-6.1-sol', reviewer: 'gpt-6-astra' });
const PUBLIC_IDS = Object.freeze(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.1-sol']);
const LEGACY_IDS = Object.freeze(['gpt-6-astra', 'gpt-6.1-sol']);
const PREVIOUS = Object.freeze({ host: 'gpt-6.2-astra', planner: 'gpt-6.2-astra', coder: 'gpt-6.2-sol', reviewer: 'gpt-6.2-astra' });
const PREVIOUS_IDS = Object.freeze([...new Set([...Object.values(PREVIOUS), ...LEGACY_IDS])]);
function roleModel(role, model) {
  return Object.hasOwn(DEFAULTS, role) && [DEFAULTS[role], LEGACY[role], PREVIOUS[role]].includes(model);
}
function isRoute(role, provider, model, effort) {
  return provider === PROVIDER && effort === 'high' && roleModel(role, model);
}
function route(agent, model = DEFAULTS[agent]) {
  if (!['planner', 'coder', 'reviewer'].includes(agent) || !roleModel(agent, model)) throw Error('L2_REQUESTED_ROUTE_REFUSED');
  return Object.freeze({ agent, provider: PROVIDER, model, thinkingLevel: 'high' });
}
// Older windows may carry either prior complete export, never a mixed set.
// Preserve the route those windows captured; they upgrade on a fresh start.
function metadataIds(models) {
  const ids = Array.isArray(models) && models.map(m => m?.id);
  for (const known of [PUBLIC_IDS, PREVIOUS_IDS, LEGACY_IDS]) {
    if (ids && ids.length === known.length && new Set(ids).size === ids.length
      && known.every(id => ids.includes(id))) return known;
  }
  throw Error('NAMED_PUBLIC_MODEL_METADATA_REQUIRED');
}
function selectedRoles(helpers, defaults = DEFAULTS) {
  const roles = { ...defaults };
  for (const helper of helpers || []) {
    if (!['planner', 'coder', 'reviewer'].includes(helper.agent) || !isRoute(helper.agent, helper.provider, helper.model, helper.thinkingLevel)) throw Error('L2_REQUESTED_ROUTE_REFUSED');
    roles[helper.agent] = helper.model;
  }
  return Object.freeze(roles);
}
function preparationRoles(models, helpers) {
  const ids = metadataIds(models);
  const roles = selectedRoles(helpers, ids === LEGACY_IDS ? LEGACY : ids === PREVIOUS_IDS ? PREVIOUS : DEFAULTS);
  if (Object.values(roles).some(id => !ids.includes(id))) throw Error('NAMED_PUBLIC_MODEL_METADATA_REQUIRED');
  return roles;
}
module.exports = { PROVIDER, DEFAULTS, LEGACY, PUBLIC_IDS, PREVIOUS_IDS, LEGACY_IDS, roleModel, isRoute, route, metadataIds, selectedRoles, preparationRoles };
