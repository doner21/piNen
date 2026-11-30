'use strict';
const fs = require('node:fs'), path = require('node:path');
const { physical, publicModelDefinition } = require('./runtime-freshness.cjs');
const { assertComposition } = require('./l2-request-binding.cjs');
const { validateRawPlan } = require('../../../pi-orchestrator-extension/src/plan-safety.cjs');
const { planEntriesOutsideContract } = require('../../../pi-orchestrator-extension/src/write-scope.cjs');
function collector() {
  const started = performance.now(), checks = [], values = new Map();
  const add = (id, status, code, extra = {}, elapsedMs = 0) => { const row = { id, status, code, ...extra, elapsedMs }; checks.push(row); return row; };
  const blocked = (id, dependencies) => add(id, 'blocked', 'REQUIRED_PREREQUISITE_UNAVAILABLE', { blockedBy: dependencies });
  const check = async (id, operation, dependencies = []) => {
    const missing = dependencies.filter(dep => !checks.some(c => c.id === dep && c.status === 'ok'));
    if (missing.length) { blocked(id, missing); return undefined; }
    const start = performance.now();
    try { const value = await operation(); values.set(id, value); add(id, 'ok', 'SETUP_CHECK_COMPLETED', {}, performance.now() - start); return value; }
    catch (error) {
      // Only bounded categories, never subprocess/service/SDK diagnostic text.
      const code = ['ENOENT', 'EACCES', 'EPERM', 'EEXIST'].includes(error?.code) ? error.code
        : ['UNAVAILABLE', 'RELOGIN', 'CONFLICT'].includes(error?.code) ? 'SHARED_' + error.code : 'SETUP_CHECK_REFUSED';
      add(id, 'error', code, {}, performance.now() - start); return undefined;
    }
  };
  const report = (extra = {}) => ({ schemaVersion: 1, mode: 'setup-dry-run', status: checks.some(c => c.status === 'error' || c.status === 'blocked') ? 'refused' : 'ready',
    checks: checks.slice(), deferred: ['generated-plan-content: checked after planning, before any executor', 'provider/model availability', 'undeclared future effects', 'future whole-launch cleanup'],
    modelRequests: 0, elapsedMs: performance.now() - started, ...extra });
  return { checks, values, add, blocked, check, report };
}
function directory(value) {
  const resolved = physical(value);
  if (!fs.lstatSync(resolved).isDirectory()) throw Error('DIRECTORY_REQUIRED');
  fs.accessSync(resolved, fs.constants.R_OK);
  return resolved;
}
function file(value) {
  const resolved = physical(value);
  if (!fs.lstatSync(resolved).isFile()) throw Error('REGULAR_FILE_REQUIRED');
  return resolved;
}
function writableScope(cwd, entry) {
  // Inspect existing ancestry of projected outputs without creating workspace
  // files. This is an access observation, not a promise about later writes.
  const normalized = entry.replaceAll('\\', '/'), wildcard = normalized.search(/[*?\[]/);
  const prefix = wildcard < 0 ? normalized : normalized.slice(0, normalized.lastIndexOf('/', wildcard) + 1);
  let target = path.resolve(cwd, prefix || '.');
  while (!fs.existsSync(target)) {
    const parent = path.dirname(target);
    if (parent === target) throw Error('WRITE_ANCESTRY_UNAVAILABLE');
    target = parent;
  }
  physical(target); fs.accessSync(target, fs.constants.W_OK);
  return target;
}
function requestPlanContract(input) {
  const plannerOnly = input.level === 2 && input.requestedHelpers?.length === 1 && input.requestedHelpers[0].agent === 'planner';
  return { singleWriter: !plannerOnly, executorAgent: plannerOnly ? 'planner' : 'coder', writeSet: input.writeSet,
    routes: plannerOnly ? { planner: { provider: 'openai-codex', model: 'gpt-6-astra:high', thinkingLevel: 'high' } }
      : { coder: { provider: 'openai-codex', model: 'gpt-6.1-sol:high', thinkingLevel: 'high' } },
    controls: { plannerCount: 1, executorConcurrency: 1, verifierCount: 1, maxRetries: 0, maxAttempts: 1, maxSubagents: 12,
      plannerAgent: 'planner', executorAgent: 'coder', verifierAgent: 'reviewer', plannerProvider: 'openai-codex', executorProvider: 'openai-codex', verifierProvider: 'openai-codex',
      plannerModel: 'gpt-6-astra:high', executorModel: 'gpt-6.1-sol:high', verifierModel: 'gpt-6-astra:high' } };
}
async function checkRequest(input, c = collector(), dependencies = {}) {
  const dir = dependencies.directory || directory, model = dependencies.model || publicModelDefinition;
  await c.check('request.shape', () => {
    if (!input || ![2, 3].includes(input.level) || typeof input.task !== 'string' || !input.task.trim()) throw Error('REQUEST_REQUIRED');
  });
  await c.check('request.composition', () => assertComposition(input));
  await c.check('request.writeSet', () => {
    if (!Array.isArray(input.writeSet) || !input.writeSet.length || input.writeSet.some(p => typeof p !== 'string' || !p || p.includes(',') || p.includes('\0') || path.isAbsolute(p) || /^[a-z]:/i.test(p) || p.replaceAll('\\', '/').split('/').includes('..'))) throw Error('EXPLICIT_WRITE_SET_REQUIRED');
  });
  for (const key of ['cwd', 'sourceRoot']) await c.check('path.' + key, () => dir(input[key]));
  if (Array.isArray(input.writeSet)) for (const [index, entry] of input.writeSet.entries()) await c.check('path.write.' + index,
    () => (dependencies.writable || writableScope)(input.cwd, entry), ['path.cwd', 'request.writeSet']);
  if (!Array.isArray(input.evidenceRoots)) c.add('path.evidenceRoots', 'error', 'DIRECTORY_LIST_REQUIRED');
  else for (const [index, root] of input.evidenceRoots.entries()) await c.check('path.evidence.' + index, () => dir(root));
  for (const id of ['gpt-6-astra', 'gpt-6.1-sol']) await c.check('model.' + id, () => model(input.publicModels?.find(m => m?.id === id), id));
  await c.check('model.shape', () => { if (!Array.isArray(input.publicModels) || input.publicModels.length !== 2) throw Error('EXACT_MODELS_REQUIRED'); });
  for (const key of ['fixtureWrites', 'testWrites']) if (input[key] !== undefined) await c.check('effects.' + key, () => {
    const writes = input[key];
    if (!Array.isArray(writes) || writes.some(p => typeof p !== 'string' || !p || p.includes('\0') || p.replaceAll('\\', '/').split('/').includes('..')) || planEntriesOutsideContract(writes, input.writeSet).length) throw Error('DECLARED_EFFECTS_OUTSIDE_CONTRACT');
  }, ['request.writeSet']);
  if (input.plan !== undefined) {
    if (!c.checks.some(row => row.id === 'request.writeSet' && row.status === 'ok')) c.blocked('plan.raw', ['request.writeSet']);
    else {
      const result = validateRawPlan(input.plan, requestPlanContract(input));
      if (result.findings.length) for (const finding of result.findings) c.add('plan.raw', 'error', finding.code, { inputRef: finding.inputRef });
      else c.add('plan.raw', 'ok', 'SUPPLIED_RAW_PLAN_CHECKED');
    }
  } else c.add('plan.raw', 'not-applicable', input.level === 2 && input.requestedHelpers?.length === 1 && input.requestedHelpers[0].agent === 'planner' ? 'NO_EXECUTOR_PLAN_APPLICABLE' : 'GENERATED_PLAN_CONTENT_DEFERRED');
  return c;
}
module.exports = { collector, checkRequest, directory, file, writableScope, requestPlanContract };
