'use strict';
// Original caller DATA, never an instruction inferred from model names or prose.
const { resolvePattern } = require('./headless-patterns.cjs');
const { route, isRoute, LEGACY } = require('./model-routes.cjs');
const standard = Object.freeze(['planner', 'coder', 'reviewer'].map(agent => route(agent)));
const legacyStandard = Object.freeze(['planner', 'coder', 'reviewer'].map(agent => route(agent, LEGACY[agent])));
function requestedHelpers(value, level = 2) {
  if (level !== 2) {
    if (value !== undefined) throw Error('L2_REQUESTED_HELPERS_LEVEL');
    return undefined;
  }
  if (value === undefined) return standard; // Documented normal PEV, never a sole-role inference.
  if (!Array.isArray(value)) throw Error('L2_REQUESTED_HELPERS_REQUIRED');
  const plan = value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).sort().join(',') !== 'agent,model,provider,thinkingLevel'
      || !['planner', 'coder', 'reviewer'].includes(item.agent)
      || !isRoute(item.agent, item.provider, item.model, item.thinkingLevel)) throw Error('L2_REQUESTED_ROUTE_REFUSED');
    return route(item.agent, item.model);
  });
  if (!['planner', 'coder,reviewer', 'planner,coder,reviewer'].includes(plan.map(v => v.agent).join(','))) throw Error('L2_REQUESTED_COMPOSITION_REFUSED');
  return Object.freeze(plan);
}
function assertHelperRequest(expected, value) {
  if (!expected || !value || !['agent','provider','model','thinkingLevel'].every(k => value[k] === expected[k])
    || typeof value.task !== 'string' || !value.task.trim()) throw Error('L2_REQUESTED_HELPER_MISMATCH');
}
// Public omission is normalized only at admission. Internal transport never defaults.
const COMPOSITION_CONTRACT = 'l2-composition-v1';
function acceptComposition(value, level, supplied = value !== undefined, input = {}) {
  const named = resolvePattern({ ...input, level });
  if (named) {
    if (supplied || value !== undefined) throw Error('COMPOSITION_INTENT_CONFLICT');
    return Object.freeze({ version: COMPOSITION_CONTRACT, level, supplied: false, ...named });
  }
  const helpers = requestedHelpers(value, level);
  return Object.freeze({ version: COMPOSITION_CONTRACT, level,
    supplied, ...(helpers ? { helpers } : {}) });
}
function assertComposition(input) {
  const intent = input.compositionIntent;
  const named = resolvePattern(input, { internal: true });
  if (named) {
    const checkKey = named.pattern === 'write-review-fix-v1' ? 'writeReviewFix' : named.pattern === 'blind-diagnosis-repair-v1' ? 'diagnosisRepair' : named.pattern === 'milestone-blind-v1' ? 'blindReview' : named.pattern === 'smoke-v1' ? 'smokeChecks' : 'reviewChecks';
    if (!intent || intent.version !== COMPOSITION_CONTRACT || intent.level !== 2 || intent.supplied !== false
      || Object.keys(intent).sort().join(',') !== ['helpers', 'level', 'pattern', checkKey, 'supplied', 'version', ...(named.returnAfter === undefined ? [] : ['returnAfter'])].sort().join(',')
      || intent.pattern !== named.pattern || intent.returnAfter !== named.returnAfter || JSON.stringify(intent[checkKey]) !== JSON.stringify(named[checkKey])
      || JSON.stringify(input.requestedHelpers) !== JSON.stringify(named.helpers)
      || JSON.stringify(intent.helpers) !== JSON.stringify(named.helpers)) throw Error('COMPOSITION_INTENT_CONFLICT');
    return named.helpers;
  }
  if (![2, 3].includes(input.level) || !intent || intent.version !== COMPOSITION_CONTRACT || intent.level !== input.level
    || typeof intent.supplied !== 'boolean'
    || Object.keys(intent).sort().join(',') !== (input.level === 2 ? 'helpers,level,supplied,version' : 'level,supplied,version')) throw Error('COMPOSITION_INTENT_REQUIRED');
  const helpers = requestedHelpers(input.requestedHelpers, input.level);
  if (input.level === 2 && (!Object.hasOwn(input, 'requestedHelpers') || input.requestedHelpers === undefined
    || JSON.stringify(helpers) !== JSON.stringify(intent.helpers)
    || !intent.supplied && ![standard, legacyStandard].some(plan => JSON.stringify(helpers) === JSON.stringify(plan)))
    || input.level !== 2 && intent.supplied) throw Error('COMPOSITION_INTENT_CONFLICT');
  return helpers;
}
module.exports = { requestedHelpers, assertHelperRequest, COMPOSITION_CONTRACT, acceptComposition, assertComposition };
