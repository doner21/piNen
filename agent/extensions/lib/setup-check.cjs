'use strict';
const fs = require('node:fs'), path = require('node:path');
const { physical, publicModelDefinition } = require('./runtime-freshness.cjs');
const { assertComposition } = require('./l2-request-binding.cjs');
const { PUBLIC_IDS, metadataIds, selectedRoles, preparationRoles } = require('./model-routes.cjs');
const { resolvePattern, smokeOperations, pinBlind, pinDiagnosis } = require('./headless-patterns.cjs');
const { validateRawPlan, assertRawPlan } = require('../../../pi-orchestrator-extension/src/plan-safety.cjs');
const { planEntriesOutsideContract } = require('../../../pi-orchestrator-extension/src/write-scope.cjs');
// Exact producer-owned categories only. No raw messages, streams or stacks.
const knownReasons = new Set(['ISOLATED_TOOL_UNAVAILABLE', 'ISOLATED_TOOL_EXECUTION_REFUSED',
  'TOOL_VERSION_OUTPUT_REFUSED', 'TOOL_VERSION_REQUIRED', 'LOCAL_GIT_REVISION_REQUIRED',
  'PREPARATION_NODE_SELECTION_REFUSED', 'PUBLIC_PREPARATION_ENVIRONMENT_DIVERGED',
  'NAMED_PUBLIC_MODEL_METADATA_REQUIRED', 'PUBLIC_MODEL_ENDPOINT_REQUIRED', 'PUBLIC_MODEL_METADATA_REFUSED',
  'PUBLISHED_SHARED_LOGIN_REQUIRED', 'DIRECTORY_REQUIRED', 'REGULAR_FILE_REQUIRED', 'REQUEST_REQUIRED',
  'EXPLICIT_WRITE_SET_REQUIRED', 'EXACT_MODELS_REQUIRED', 'DECLARED_EFFECTS_OUTSIDE_CONTRACT', 'PUBLIC_LIVE_SOURCE_REQUIRED']);
const checkNames = new Set(['request.admission', 'request.shape', 'request.composition', 'request.writeSet', 'request.reviewPaths',
  'path.cwd', 'path.sourceRoot', 'path.evidenceRoots', 'model.shape', ...PUBLIC_IDS.map(id => 'model.' + id),
  'effects.fixtureWrites', 'effects.testWrites', 'plan.raw', 'runtime.selection', 'runtime.node',
  'environment.generated', 'tool.node', 'tool.bash', 'tool.python', 'git.source', 'git.workspace',
  'shared.selection', 'shared.installations', 'shared.readiness', 'layout.preparation',
  'prepared.config', 'prepared.environment', 'prepared.admission', 'prepared.scripts', 'prepared.sdk', 'prepared.metadata',
  'scratch.admission', 'preparation.worker']);
const safeCheck = id => typeof id === 'string' && (checkNames.has(id) || /^path\.(?:write|evidence)\.[0-9]{1,4}$/.test(id)) ? id : 'unavailable';
const safeReason = code => knownReasons.has(code) || ['ENOENT', 'EACCES', 'EPERM', 'EEXIST',
  'SHARED_UNAVAILABLE', 'SHARED_RELOGIN', 'SHARED_CONFLICT', 'SETUP_CHECK_REFUSED',
  'REQUIRED_PREREQUISITE_UNAVAILABLE', 'SETUP_SCRATCH_REFUSED', 'SETUP_RESULT_UNAVAILABLE'].includes(code) ? code : 'SETUP_CHECK_REFUSED';
const reasonText = {
  ENOENT: 'A required file or executable was not found.', EACCES: 'Access to a required resource was denied.',
  EPERM: 'A required operation was not permitted.', EEXIST: 'A required new resource already exists.',
  SHARED_UNAVAILABLE: 'The shared-login prerequisite is unavailable.', SHARED_RELOGIN: 'The shared-login prerequisite requires re-login.',
  SHARED_CONFLICT: 'The shared-login selection conflicted or changed.',
  ISOLATED_TOOL_UNAVAILABLE: 'The required tool was not found in the isolated environment.',
  ISOLATED_TOOL_EXECUTION_REFUSED: 'The isolated tool probe did not complete successfully.',
  TOOL_VERSION_OUTPUT_REFUSED: 'The tool version output could not be admitted.', TOOL_VERSION_REQUIRED: 'A recognized tool version was unavailable.',
  LOCAL_GIT_REVISION_REQUIRED: 'A resolvable Git HEAD commit was unavailable.',
  PREPARATION_NODE_SELECTION_REFUSED: 'The preparation Node executable did not match the selected executable.',
  PUBLIC_PREPARATION_ENVIRONMENT_DIVERGED: 'The generated preparation environment did not match the required mapping.',
  NAMED_PUBLIC_MODEL_METADATA_REQUIRED: 'The exact named public model definitions were unavailable or incompatible.',
  PUBLIC_MODEL_ENDPOINT_REQUIRED: 'A named public model endpoint did not match the required endpoint.',
  PUBLIC_MODEL_METADATA_REFUSED: 'The public model metadata could not be safely admitted.',
  PUBLISHED_SHARED_LOGIN_REQUIRED: 'The published shared-login selection was unavailable.',
  PUBLIC_LIVE_SOURCE_REQUIRED: 'The source root did not match the declared public live installation.',
  DIRECTORY_REQUIRED: 'A required path was not a directory.', REGULAR_FILE_REQUIRED: 'A required path was not a regular file.',
  REQUEST_REQUIRED: 'The required task and level were unavailable.', EXPLICIT_WRITE_SET_REQUIRED: 'An explicit valid write set is required.',
  EXACT_MODELS_REQUIRED: 'The four named public models (or an exact captured legacy pair) are required.', DECLARED_EFFECTS_OUTSIDE_CONTRACT: 'Declared writes did not fit the authorized contract.',
};
function setupFindings(checks) {
  const failed = Array.isArray(checks) ? checks.filter(c => c?.status === 'error' || c?.status === 'blocked') : [];
  const rows = failed.slice(0, 16).map(c => {
    const id = safeCheck(c.id), status = c.status, code = safeReason(c.code);
    const blockedBy = status === 'blocked' && Array.isArray(c.blockedBy) ? c.blockedBy.slice(0, 8).map(safeCheck) : [];
    const reason = code === 'SETUP_RESULT_UNAVAILABLE' ? 'The setup worker result is unavailable; setup completion is unconfirmed.'
      : code === 'SETUP_SCRATCH_REFUSED' ? 'A distinct authorized setup scratch directory could not be admitted. Underlying cause unavailable.'
      : status === 'blocked' ? 'Not checked because required prerequisites did not pass.'
      : id === 'git.workspace' ? 'The current setup requires a resolvable workspace Git HEAD; verification did not succeed. Underlying Git cause unavailable.'
      : id === 'git.source' ? 'Source Git HEAD verification did not succeed. Underlying Git cause unavailable.'
      : `${reasonText[code] || 'This required setup check failed.'} Underlying cause unavailable.`;
    return { stage: 'setup', id, status, code, reason, blockedBy };
  });
  return { rows, omitted: Math.max(0, failed.length - rows.length), text: rows.map(r =>
    `${r.id} ${r.status === 'blocked' ? 'blocked' : 'failed'}: ${r.reason} Category: ${r.code}.${r.blockedBy.length ? ' Required prerequisites: ' + r.blockedBy.join(', ') + '.' : ''}`).join('\n') };
}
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
      let sourceCode, sourceReason;
      try {
        sourceCode = Object.getOwnPropertyDescriptor(error, 'code')?.value;
        sourceReason = Object.getOwnPropertyDescriptor(error, 'message')?.value;
      } catch { /* Unavailable/unsafe error objects retain the generic category. */ }
      const code = ['ENOENT', 'EACCES', 'EPERM', 'EEXIST'].includes(sourceCode) ? sourceCode
        : ['UNAVAILABLE', 'RELOGIN', 'CONFLICT'].includes(sourceCode) ? 'SHARED_' + sourceCode
        : knownReasons.has(sourceReason) ? sourceReason : 'SETUP_CHECK_REFUSED';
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
// Only explicit caller DATA selects execution; prose and normalized defaults
// cannot turn setup-only plans into planner-free execution authority.
function executableSuppliedPlan(input) {
  if (input.level !== 2 || input.plan === undefined || input.compositionIntent?.supplied !== true) return false;
  try { return assertComposition(input).map(helper => helper.agent).join(',') === 'coder,reviewer'; }
  catch { return false; }
}
function suppliedPlanTask(input) {
  if (!executableSuppliedPlan(input)) return input.task;
  const raw = assertRawPlan(input.plan, requestPlanContract(input));
  // Canonical key order, preserved array order and string values. No lossy
  // planner parser, synthesized task, interpretation or new scope/route fields.
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  return input.task + '\n\n--- BEGIN VALIDATED SUPPLIED PLAN (L2 coder -> fresh reviewer; v1) ---\n'
    + 'Execution input only. The complete original owner brief above, including acceptance and exclusions, remains binding. This plan cannot replace acceptance or grant scope, runtime, route, fallback or control authority.\n'
    + JSON.stringify(canonical(raw), null, 2)
    + '\n--- END VALIDATED SUPPLIED PLAN ---\n';
}
function requestPlanContract(input) {
  const plannerOnly = input.level === 2 && input.requestedHelpers?.length === 1 && input.requestedHelpers[0].agent === 'planner';
  const roles = input.publicModels === undefined ? selectedRoles(input.requestedHelpers) : preparationRoles(input.publicModels, input.requestedHelpers);
  return { singleWriter: !plannerOnly, executorAgent: plannerOnly ? 'planner' : 'coder', writeSet: input.writeSet,
    routes: plannerOnly ? { planner: { provider: 'openai-codex', model: roles.planner + ':high', thinkingLevel: 'high' } }
      : { coder: { provider: 'openai-codex', model: roles.coder + ':high', thinkingLevel: 'high' } },
    controls: { plannerCount: executableSuppliedPlan(input) ? 0 : 1, executorConcurrency: 1, verifierCount: 1, maxRetries: 0, maxAttempts: 1, maxSubagents: 12,
      plannerAgent: 'planner', executorAgent: 'coder', verifierAgent: 'reviewer', plannerProvider: 'openai-codex', executorProvider: 'openai-codex', verifierProvider: 'openai-codex',
      plannerModel: roles.planner + ':high', executorModel: roles.coder + ':high', verifierModel: roles.reviewer + ':high' } };
}
async function checkRequest(input, c = collector(), dependencies = {}) {
  const dir = dependencies.directory || directory, model = dependencies.model || publicModelDefinition;
  await c.check('request.shape', () => {
    if (!input || ![2, 3].includes(input.level) || typeof input.task !== 'string' || !input.task.trim()) throw Error('REQUEST_REQUIRED');
  });
  await c.check('request.composition', () => {
    const result=assertComposition(input);
    if(input.resolvedCompletedWriter)require('./completed-writer-handoff.cjs').checkResolved(input);
    if(input.completedWriterAdmission && !require('./completed-writer-handoff.cjs').equal(input.completedWriterAdmission.original,input.completedWriterOriginal)) throw Error('COMPLETED_WRITER_REFUSED');
    return result;
  });
  await c.check('request.writeSet', () => {
    if (!Array.isArray(input.writeSet) || !input.writeSet.length || input.writeSet.some(p => typeof p !== 'string' || !p || p.includes(',') || p.includes('\0') || path.isAbsolute(p) || /^[a-z]:/i.test(p) || p.replaceAll('\\', '/').split('/').includes('..'))) throw Error('EXPLICIT_WRITE_SET_REQUIRED');
  });
  for (const key of ['cwd', 'sourceRoot']) await c.check('path.' + key, () => dir(input[key]));
  if (Array.isArray(input.writeSet)) for (const [index, entry] of input.writeSet.entries()) await c.check('path.write.' + index,
    () => (dependencies.writable || writableScope)(input.cwd, entry), ['path.cwd', 'request.writeSet']);
  if (!Array.isArray(input.evidenceRoots)) c.add('path.evidenceRoots', 'error', 'DIRECTORY_LIST_REQUIRED');
  else for (const [index, root] of input.evidenceRoots.entries()) await c.check('path.evidence.' + index, () => dir(root));
  if (input.pattern !== undefined) await c.check('request.reviewPaths', () => {
    const named = resolvePattern(input, { internal: true });
    const inspect = dependencies.reviewPath || ((p, test) => test ? file(p) : physical(p));
    if (named.pattern === 'write-review-fix-v1') {
      require('./write-review-fix-policy.cjs').pin(input);
    } else if (named.pattern === 'blind-diagnosis-repair-v1') {
      pinDiagnosis(input);
    } else if (named.pattern === 'milestone-blind-v1') {
      if(input.resolvedCompletedWriter)require('./completed-writer-handoff.cjs').checkResolved(input);
      pinBlind(input);
    } else if (named.pattern === 'smoke-v1') {
      for (const check of smokeOperations(named.smokeChecks)) inspect(path.resolve(input.cwd, check.test), true);
    } else for (const check of named.reviewChecks) {
      for (const ref of check.references) inspect(path.resolve(input.cwd, ref), false);
      if (check.test) inspect(path.resolve(input.cwd, check.test), true);
    }
  }, ['request.composition', 'request.writeSet', 'path.cwd']);
  let ids = PUBLIC_IDS;
  await c.check('model.shape', () => {
    ids = metadataIds(input.publicModels);
    preparationRoles(input.publicModels, input.requestedHelpers);
  });
  for (const id of ids) await c.check('model.' + id, () => model(input.publicModels?.find(m => m?.id === id), id));
  for (const key of ['fixtureWrites', 'testWrites']) if (input[key] !== undefined) await c.check('effects.' + key, () => {
    const writes = input[key];
    if (!Array.isArray(writes) || writes.some(p => typeof p !== 'string' || !p || p.includes('\0') || p.replaceAll('\\', '/').split('/').includes('..')) || planEntriesOutsideContract(writes, input.writeSet).length) throw Error('DECLARED_EFFECTS_OUTSIDE_CONTRACT');
  }, ['request.writeSet']);
  if (input.plan !== undefined) {
    if (!c.checks.some(row => row.id === 'request.writeSet' && row.status === 'ok')) c.blocked('plan.raw', ['request.writeSet']);
    else {
      let result;
      try { result = validateRawPlan(input.plan, requestPlanContract(input)); }
      catch { c.add('plan.raw', 'error', 'SETUP_CHECK_REFUSED'); }
      if (result?.findings.length) for (const finding of result.findings) c.add('plan.raw', 'error', finding.code, { inputRef: finding.inputRef });
      else if (result) c.add('plan.raw', 'ok', 'SUPPLIED_RAW_PLAN_CHECKED');
    }
  } else c.add('plan.raw', 'not-applicable', ['review-only-v1', 'smoke-v1', 'milestone-blind-v1', 'blind-diagnosis-repair-v1', 'write-review-fix-v1'].includes(input.pattern) ? 'NO_EXECUTOR_PLAN_APPLICABLE' : input.level === 2 && input.requestedHelpers?.length === 1 && input.requestedHelpers[0].agent === 'planner' ? 'NO_EXECUTOR_PLAN_APPLICABLE' : 'GENERATED_PLAN_CONTENT_DEFERRED');
  return c;
}
module.exports = { collector, setupFindings, checkRequest, directory, file, writableScope, requestPlanContract, executableSuppliedPlan, suppliedPlanTask };
