'use strict';
// Raw data gate shared by setup and both PEV consumers. Never normalize first.
const { planEntriesOutsideContract } = require('./write-scope.cjs');
const { roleModel } = require('../../agent/extensions/lib/model-routes.cjs');
const highRoleModel = (role, model) => typeof model === 'string' && roleModel(role, model.endsWith(':high') ? model.slice(0, -5) : model);
function buildExecutionWaves(items) {
  const byId = new Map();
  for (const item of items) {
    if (!item.id.trim() || byId.has(item.id)) throw Error('PLAN_DUPLICATE_OR_EMPTY_ID');
    byId.set(item.id, item);
  }
  for (const item of items) for (const id of item.dependsOn) if (!byId.has(id)) throw Error('PLAN_UNKNOWN_DEPENDENCY');
  const completed = new Set(), remaining = new Map(items.map(item => [item.id, new Set(item.dependsOn)])), waves = [];
  while (remaining.size) {
    const ready = [...remaining].filter(([, deps]) => [...deps].every(id => completed.has(id))).map(([id]) => id);
    if (!ready.length) throw Error('PLAN_DEPENDENCY_CYCLE');
    waves.push(ready.map(id => byId.get(id)));
    for (const id of ready) { remaining.delete(id); completed.add(id); }
  }
  return waves;
}
function rawPlan(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim(), fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  try { return JSON.parse(fence ? fence[1] : text); } catch { throw Error('PLAN_JSON_REQUIRED'); }
}
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const list = value => Array.isArray(value) && value.every(text);
function validateRawPlan(value, contract = {}) {
  const findings = [];
  const add = (code, inputRef) => findings.push({ code, inputRef });
  let raw;
  try { raw = rawPlan(value); } catch { add('PLAN_JSON_REQUIRED', 'plan'); return { findings, raw: null }; }
  if (!object(raw)) { add('PLAN_OBJECT_REQUIRED', 'plan'); return { findings, raw: null }; }
  const pathSet = (row, ref) => {
    for (const key of ['predicted_write_set', 'predictedWriteSet', 'fixtureWrites', 'testWrites']) if (Object.hasOwn(row, key)) {
      const entries = row[key];
      if (!list(entries)) { add('PLAN_WRITE_SET_TYPE', ref + '.' + key); continue; }
      for (const entry of entries) {
        if (entry.includes('\0') || entry.replaceAll('\\', '/').split('/').includes('..')) add('PLAN_WRITE_PATH_INVALID', ref + '.' + key);
        else if (contract.writeSet && planEntriesOutsideContract([entry], contract.writeSet).length) add('PLAN_WRITE_OUTSIDE_CONTRACT', ref + '.' + key);
      }
    }
    if (row.predicted_write_set !== undefined && row.predictedWriteSet !== undefined && JSON.stringify(row.predicted_write_set) !== JSON.stringify(row.predictedWriteSet)) add('PLAN_WRITE_ALIAS_CONFLICT', ref);
  };
  // Planner controls are suggestions only when the admitted workflow permits
  // them. An explicit frozen control can never be replaced, including aliases.
  const controls = { ...(contract.controls || {}) };
  const controlAliases = { executorCount: 'executorConcurrency', concurrency: 'executorConcurrency', verifiers: 'verifierCount', maxAttempts: 'maxAttempts' };
  const controlRows = [raw, raw.controls, raw.orchestrationControls, raw.terminationPolicy];
  for (const [index, row] of controlRows.entries()) if (row !== undefined) {
    if (!object(row)) { add('PLAN_CONTROL_TYPE', 'plan.controls.' + index); continue; }
    for (const [key, value] of Object.entries(row)) {
      const canonical = controlAliases[key] || key;
      if (Object.hasOwn(controls, canonical) && value !== controls[canonical]) add('PLAN_CONTROL_OVERRIDE', 'plan.' + key);
      else if (/(?:fallback|requestedHelpers|compositionIntent|runtime|environment|grants)/i.test(key)
        || /^(?:cwd|writeSet|sourceRoot|agent|role|model|provider|thinkingLevel|writerCount|plannerCount|executorAgent|verifierAgent|plannerAgent|.*Provider|.*Model)$/.test(key) && !Object.hasOwn(controls, canonical)) add('PLAN_AUTHORITY_OVERRIDE', 'plan.' + key);
    }
  }
  pathSet(raw, 'plan');
  if (!Array.isArray(raw.tasks) || !raw.tasks.length) { add('PLAN_TASKS_REQUIRED', 'plan.tasks'); return { findings, raw }; }
  if (contract.singleWriter && raw.tasks.length !== 1) add('PLAN_ONE_WRITER_REQUIRED', 'plan.tasks');
  const graph = [], ids = new Set();
  for (const [index, task] of raw.tasks.entries()) {
    const ref = 'plan.tasks.' + index;
    if (!object(task)) { add('PLAN_TASK_OBJECT_REQUIRED', ref); continue; }
    const validId = text(task.id), deps = task.dependsOn === undefined ? [] : task.dependsOn;
    if (!validId) add('PLAN_TASK_ID_REQUIRED', ref);
    else if (ids.has(task.id)) add('PLAN_DUPLICATE_ID', ref);
    else ids.add(task.id);
    if (typeof task.description !== 'string' || !task.description.trim()) add('PLAN_TASK_DESCRIPTION_REQUIRED', ref);
    if (!list(deps)) add('PLAN_DEPENDENCIES_TYPE', ref);
    else if (validId) graph.push({ id: task.id, dependsOn: deps });
    pathSet(task, ref);
    for (const key of ['agent', 'role', 'model', 'provider', 'thinkingLevel']) if (Object.hasOwn(task, key) && !text(task[key])) add('PLAN_ROUTE_TYPE', ref + '.' + key);
    const agent = task.agent || contract.executorAgent;
    const allowed = contract.routes?.[agent];
    if (task.agent && contract.routes && !allowed) add('PLAN_AGENT_OVERRIDE', ref + '.agent');
    for (const key of ['model', 'provider', 'thinkingLevel']) if (task[key] !== undefined && contract.routes && (!allowed || (task[key] !== allowed[key] && !(key === 'model' && typeof allowed[key] === 'string' && allowed[key].endsWith(':high') && task[key] === allowed[key].slice(0, -5))))) add('PLAN_ROUTE_OVERRIDE', ref + '.' + key);
    if (contract.singleWriter && (task.agent && task.agent !== contract.executorAgent || /review|verif/i.test(task.role || ''))) add('PLAN_REVIEWER_AS_WRITER', ref);
    for (const key of Object.keys(task)) if (/(?:count|concurrency|fallback|requestedHelpers|compositionIntent|controls|runtime|environment)/i.test(key)
      || /(?:agent|role|model|provider|thinking|writer|executor|verifier)/i.test(key) && !['agent', 'role', 'model', 'provider', 'thinkingLevel'].includes(key)) add('PLAN_TASK_AUTHORITY_OVERRIDE', ref + '.' + key);
    for (const key of ['expectsFileChange', 'expects_file_change']) if (task[key] !== undefined && typeof task[key] !== 'boolean' && !(typeof task[key] === 'string' && /^(?:true|false)$/i.test(task[key].trim()))) add('PLAN_EFFECT_TYPE', ref + '.' + key);
    if (task.effect !== undefined && (typeof task.effect !== 'string' || !['validate', 'verify', 'audit', 'implement', 'mutate'].includes(task.effect.trim().toLowerCase()))) add('PLAN_EFFECT_TYPE', ref + '.effect');
    if (task.outputType !== undefined && !['file_change', 'validation', 'analysis'].includes(task.outputType)) add('PLAN_OUTPUT_TYPE', ref);
  }
  // Preserve all independent field findings, then reuse the execution DAG gate.
  for (const task of graph) for (const dependency of task.dependsOn) if (!ids.has(dependency)) add('PLAN_UNKNOWN_DEPENDENCY', 'plan.tasks.' + task.id);
  if (graph.length === raw.tasks.length && ids.size === graph.length) {
    try { buildExecutionWaves(graph.map(task => ({ ...task, dependsOn: task.dependsOn.filter(id => ids.has(id)) }))); }
    catch (error) { add(error.message, 'plan.tasks'); }
  }
  return { findings, raw };
}
function assertRawPlan(value, contract) {
  const result = validateRawPlan(value, contract);
  if (result.findings.length) { const error = Error('RAW_PLAN_REFUSED: ' + result.findings.map(f => f.code + '@' + f.inputRef).join('; ')); error.findings = result.findings; throw error; }
  return result.raw;
}
// Only the exact bounded headless PEV contract restricts task count to one.
function pevPlanContract(params, agents) {
  const singleWriter = params.workerExecutionConstraints?.noForceKill === true
    && params.executorAgent === 'coder' && params.verifierAgent === 'reviewer'
    && params.executorProvider === 'openai-codex' && highRoleModel('coder', params.executorModel)
    && highRoleModel('planner', params.plannerModel) && highRoleModel('reviewer', params.verifierModel)
    && params.maxRetries === 0 && (params.executorConcurrency ?? params.concurrency) === 1;
  const routes = {};
  const executor = agents?.get?.(params.executorAgent) || {};
  routes[params.executorAgent] = { provider: params.executorProvider || executor.provider, model: params.executorModel || executor.model, thinkingLevel: 'high' };
  if (!singleWriter) {
    for (const [name, profile] of agents || []) routes[name] = { provider: params.executorProvider || profile.provider, model: params.executorModel || profile.model, thinkingLevel: 'high' };
    for (const role of params.orchestrationControls?.runtimeRoles || []) routes[role.agentName] = { provider: role.provider, model: role.model, thinkingLevel: 'high' };
  }
  const controls = {};
  // Count controls were historically planner-adjustable in ordinary workflows.
  // Restrict them only for the explicitly bounded single-writer contract.
  if (singleWriter) Object.assign(controls, { plannerCount: 1, executorConcurrency: 1, verifierCount: 1, maxRetries: 0, maxAttempts: 1, maxSubagents: params.maxSubagents,
    plannerAgent: params.plannerAgent, executorAgent: params.executorAgent, verifierAgent: params.verifierAgent,
    plannerProvider: params.plannerProvider, executorProvider: params.executorProvider, verifierProvider: params.verifierProvider,
    plannerModel: params.plannerModel, executorModel: params.executorModel, verifierModel: params.verifierModel });
  return { writeSet: params.predictedWriteSet, executorAgent: params.executorAgent, singleWriter, routes, controls };
}
module.exports = { rawPlan, validateRawPlan, assertRawPlan, buildExecutionWaves, pevPlanContract };
