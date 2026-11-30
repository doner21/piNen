// Model-free COMPONENT proof. No SDK/service/worker imports or subprocesses.
// Evaluate exact production functions and the plan expression in the ACTUAL
// fresh runVisibleMainLifecycle construction, not a fabricated successful plan.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';

const [targetArg, publicArg, outputArg] = process.argv.slice(2);
function physical(p) {
  p = path.resolve(p);
  for (let q = p; ; q = path.dirname(q)) {
    assert.equal(fs.lstatSync(q).isSymbolicLink(), false);
    if (q === path.dirname(q)) break;
  }
  assert.equal(fs.realpathSync.native(p), p);
  return p;
}
const target = physical(targetArg), source = physical(publicArg), output = physical(outputArg);
assert.equal(physical(process.cwd()), output);
for (const input of [target, source]) assert.ok(!output.startsWith(input + path.sep));
for (const key of ['HOME','USERPROFILE','APPDATA','TEMP','TMP','TMPDIR','XDG_CACHE_HOME']) {
  assert.ok(physical(process.env[key]).startsWith(output + path.sep), key);
}
assert.ok(path.resolve(process.env.PSModuleAnalysisCachePath).startsWith(output + path.sep));
const text = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const ts = (root, rel) => stripTypeScriptTypes(text(root, rel), { mode: 'transform', sourceMap: false });
function fn(code, name) {
  const m = code.match(new RegExp('^(?:export )?(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm'));
  assert.ok(m, 'exact function not found: ' + name);
  return m[0].replace(/^export /, '');
}
function constant(code, name) {
  const m = code.match(new RegExp('^(?:export )?const ' + name + ' = [^\\n]+', 'm'));
  assert.ok(m, 'exact constant not found: ' + name);
  return m[0].replace(/^export /, '');
}
const index = ts(target, 'pi-orchestrator-extension/src/index.ts');
const supervision = ts(source, 'pi-orchestrator-extension/src/supervision.ts');
const writeSet = ts(source, 'pi-orchestrator-extension/src/write-set.ts');
const judgment = ts(source, 'pi-orchestrator-extension/src/judgment.ts');
const preparer = text(source, 'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs');
const normalizationFunctions = [
  'parseOrchestrateCommandArgs','splitCommandLine','normalizeParams','parseProtectedAreaForecast',
  'optionalString','stringParam','clampInt','normalizePublicAdaptiveSupervisionMode',
  'normalizeExternalEvidenceRootBindings','normalizeNumericAcceptanceGateBindings',
  'inferModelRoutingFromTask','splitRoutingSentences','findModelAliases','genericModelFromRoutingSentence',
  'localRoutingClauseForAlias','routingRolesInText','runtimeRoutingRolesInText','surroundingText',
  'applyRoutingAlias','applyRuntimeRoutingAlias','inferOrchestrationControlsFromTask',
  'firstNumberMatch','parseNaturalNumber','extractNamedPerspectives',
  'parsePlan','normalizePlanTask','inferDefaultExpectsFileChange','parseExpectsFileChange',
  'classifyPlanTaskEffects','planEffectClauses','planProhibitedObject','stringArray',
  'extractJson','extractFenceContents','extractBalancedObject',
];
const effectConstants = index.slice(index.indexOf('const SUPERVISED_MUTATION_VERB ='), index.indexOf('const SUPERVISED_NO_MUTATION_CONTRACT ='));
assert.match(effectConstants, /SUPERVISED_ANALYSIS_CONTRACT/);
const body = [
  effectConstants,
  ...normalizationFunctions.map(name => fn(index, name)),
  ...['DEFAULT_MAX_SUBAGENTS','MAX_SUBAGENTS_LIMIT'].map(name => constant(index, name)),
  ...['parseWriteSetInput','normalizeWriteSetEntry','isWindowsReservedDevicePath'].map(name => fn(writeSet, name)),
  constant(writeSet, 'WINDOWS_RESERVED_DEVICE_BASENAME'),
  fn(judgment, 'normalizeHardGatesMode'), constant(judgment, 'DEFAULT_HARD_GATES_MODE'),
  fn(preparer, 'physicalBudget'), fn(preparer, 'literalCommand'),
  ...['isProtectedNativePath','protectedScopeCovers','excludesNativeObservation',
    'decideProtectedAreaPermission','checkProtectedAreaForecast'].map(name => fn(supervision, name)),
].join('\n');
const api = new Function('path', body + '\nreturn {parseOrchestrateCommandArgs,normalizeParams,physicalBudget,literalCommand,checkProtectedAreaForecast,parseProtectedAreaForecast,parsePlan};')(path);

// Anchor to the actual fresh lifecycle, not the later deterministic/planner plan.
const lifecycle = fn(index, 'runVisibleMainLifecycle');
const constructionStart = lifecycle.indexOf('state.runtime = createGenericSupervisionRuntime({');
const constructionEnd = lifecycle.indexOf('if (!dispatchContext.resumeState)', constructionStart);
assert.ok(constructionStart > 0 && constructionEnd > constructionStart);
const construction = lifecycle.slice(constructionStart, constructionEnd);
const expression = construction.match(/\bplan: (\{\s*tasks: \[\],\s*notes: "planning",[\s\S]*?\}),\n/);
assert.ok(expression, 'exact fresh lifecycle plan expression');
const preflight = lifecycle.indexOf('runProviderPreflight(params', constructionEnd);
assert.ok(preflight > constructionEnd, 'startup plan precedes actual provider preflight');
assert.ok(lifecycle.indexOf('normalizeParams(raw,') < constructionStart);
const startupPlan = new Function('params', 'return (' + expression[1] + ');');
const failures = [];
function check(label, run) {
  try { run(); console.log('PASS ' + label); }
  catch (error) { failures.push(label); console.error('FAIL ' + label + ': ' + error.message); }
}
const request = { cwd: output, writeSet: ['ordinary/startup.ts'], evidenceRoots: [output],
  task: 'Repair ordinary startup forecast.\nPreserve the complete approved brief and scope.' };
const budget = api.physicalBudget({ healthRoutes: ['openai-codex/gpt-6-astra','openai-codex/gpt-6.1-sol'] });
const command = api.literalCommand(request, budget);
const parsed = api.parseOrchestrateCommandArgs(command.replace(/^\/orchestrate /, ''));
const params = api.normalizeParams(parsed, output);
check('normal literal/parser/normalization contract', () => {
  assert.deepEqual(parsed.protectedAreasNeeded, []);
  assert.deepEqual(params.protectedAreasNeeded, []);
  assert.deepEqual(params.workerExecutionConstraints.protectedAreaAuthorization.needed, []);
  assert.equal(parsed.automaticPlanApproval, true);
  assert.match(preparer, /thinkingLevel: 'high', automaticPlanApproval: true/);
  assert.equal(params.task, request.task); assert.equal(params.cwd, request.cwd);
  assert.deepEqual(params.predictedWriteSet, request.writeSet);
  assert.deepEqual(params.externalEvidenceRoots, request.evidenceRoots.map(p => p.replaceAll('\\', '/')));
  assert.equal(parsed.action, 'run'); assert.equal(parsed.lane, 'orchestrator-maintenance');
  assert.equal(params.supervision, 'visible-main'); assert.equal(params.paradigm, 'plan-execute-verify');
  assert.equal(params.adaptiveSupervision, 'off');
  assert.deepEqual([params.plannerAgent,params.executorAgent,params.verifierAgent], ['planner','coder','reviewer']);
  assert.deepEqual([params.plannerProvider,params.executorProvider,params.verifierProvider], Array(3).fill('openai-codex'));
  assert.deepEqual([params.plannerModel,params.executorModel,params.verifierModel], ['gpt-6-astra:high','gpt-6.1-sol:high','gpt-6-astra:high']);
  assert.deepEqual([params.plannerCount,params.concurrency,params.verifierCount], [1,1,1]);
  assert.equal(params.maxRetries, 0); assert.equal(params.preflight, true);
  assert.equal(params.workerExecutionConstraints.noForceKill, true);
  assert.equal(params.maxSubagents, 12); assert.equal(budget.minimum, 5); assert.equal(budget.ceiling, 12);
  assert.equal(budget.sameRoleContinuationSlots, 7); assert.equal(budget.maxRetries, 0); assert.equal(budget.preflight, true);
  for (const role of ['planner','executor','verifier']) {
    assert.equal(params[role + 'FallbackModel'], undefined); assert.equal(params[role + 'FallbackProvider'], undefined);
  }
});
function decision(plan, normalized = params) {
  return api.checkProtectedAreaForecast({ runtime: { plan }, tasks: [], mission: {
    cwd: normalized.cwd, protectedAreaGrants: normalized.protectedAreaGrants } });
}
const plan = startupPlan(params), admission = decision(plan);
console.log(JSON.stringify({ parsedForecast: parsed.protectedAreasNeeded, normalizedForecast: params.protectedAreasNeeded,
  startupForecastPresent: Object.hasOwn(plan, 'protectedAreasNeeded'), startupForecast: plan.protectedAreasNeeded,
  beforeHealthDecision: admission }));
check('actual fresh lifecycle plan propagates [] and unchanged permission admits ordinary scope', () => {
  assert.deepEqual(plan.protectedAreasNeeded, []);
  assert.deepEqual(plan.tasks, []); assert.equal(plan.notes, 'planning');
  assert.deepEqual(plan.predictedWriteSet, params.predictedWriteSet);
  assert.deepEqual(plan.externalEvidenceRoots, params.externalEvidenceRoots);
  assert.equal(admission.approved, true);
});
check('missing/malformed forecasts still refuse; planner missing remains missing', () => {
  assert.equal(api.parseProtectedAreaForecast({}), undefined);
  for (const value of [undefined, null, {}, [''], [1]]) {
    const bad = { ...plan, protectedAreasNeeded: value };
    assert.equal(decision(bad).approved, false);
    assert.ok(decision(bad).reasons.includes('PLAN requires explicit protected_areas_needed: [] or named protected changes.'));
  }
  for (const value of [null, {}, [''], [1]]) assert.throws(() => api.normalizeParams({ ...parsed, protectedAreasNeeded: value }, output), /Malformed/);
  assert.throws(() => api.normalizeParams({ ...parsed, protected_areas_needed: ['different'] }, output), /Malformed/);
});
check('named forecast preserved; native path inference and named grants unchanged', () => {
  const namedCommand = command.replace('--protected-areas-needed "[]"', '--protected-areas-needed ' + JSON.stringify(JSON.stringify(['native-code:new.cpp'])));
  const namedRaw = api.parseOrchestrateCommandArgs(namedCommand.replace(/^\/orchestrate /, ''));
  const named = api.normalizeParams({ ...namedRaw, predictedWriteSet: ['new.cpp'] }, output);
  const namedPlan = startupPlan(named);
  assert.deepEqual(namedPlan.protectedAreasNeeded, ['native-code:new.cpp']);
  assert.equal(decision(namedPlan, named).approved, false);
  const granted = api.normalizeParams({ ...namedRaw, predictedWriteSet: ['new.cpp'], protectedAreaGrants: ['native-code:new.cpp'] }, output);
  assert.equal(decision(startupPlan(granted), granted).approved, true);
  const native = api.normalizeParams({ ...parsed, predictedWriteSet: ['new.cpp'] }, output);
  assert.ok(decision(startupPlan(native), native).missing.includes('native-code:new.cpp'));
  assert.equal(decision(startupPlan(native), native).approved, false);
});

// Remove ONLY the real preparer's forecast argument, then repeat the same chain.
const forecastArgument = ' --protected-areas-needed "[]"';
assert.equal(command.split(forecastArgument).length, 2);
const omittedCommand = command.replace(forecastArgument, '');
const omittedRaw = api.parseOrchestrateCommandArgs(omittedCommand.replace(/^\/orchestrate /, ''));
const omittedNormalized = api.normalizeParams(omittedRaw, output);
const omittedPlan = startupPlan(omittedNormalized);
console.log(JSON.stringify({onlyForecastArgumentRemoved:true,
  parsedForecastPresent:Object.hasOwn(omittedRaw,'protectedAreasNeeded'),
  normalizedForecastPresent:Object.hasOwn(omittedNormalized,'protectedAreasNeeded'),
  normalizedForecast:omittedNormalized.protectedAreasNeeded,
  startupForecastPresent:Object.hasOwn(omittedPlan,'protectedAreasNeeded'), startupForecast:omittedPlan.protectedAreasNeeded,
  beforeHealthDecision:decision(omittedPlan,omittedNormalized)}));
check('removing only literal forecast preserves absence and refuses before health', () => {
  const expected = { ...parsed }; delete expected.protectedAreasNeeded;
  assert.deepEqual(omittedRaw, expected);
  const absent = omittedNormalized;
  assert.equal(Object.hasOwn(absent, 'protectedAreasNeeded'), false);
  assert.equal(Object.hasOwn(absent.workerExecutionConstraints.protectedAreaAuthorization, 'needed'), false);
  const absentPlan = startupPlan(absent);
  assert.equal(Object.hasOwn(absentPlan, 'protectedAreasNeeded'), false);
  assert.equal(absentPlan.protectedAreasNeeded, undefined);
  assert.equal(decision(absentPlan, absent).approved, false);
});
const aliases = ['protectedAreasNeeded','protected_areas_needed','protected areas needed'];
for (const alias of aliases) {
  check('direct object explicit [] alias '+alias, () => {
    const normalized = api.normalizeParams({ ...omittedRaw, [alias]: [] }, output);
    assert.deepEqual(normalized.protectedAreasNeeded, []);
    assert.equal(decision(startupPlan(normalized), normalized).approved, true);
  });
}
check('equal object aliases pass; conflicting and malformed aliases refuse', () => {
  for (const needs of [[], ['named-need']]) {
    const raw = { ...omittedRaw, ...Object.fromEntries(aliases.map(key => [key, needs])) };
    assert.deepEqual(api.normalizeParams(raw, output).protectedAreasNeeded, needs);
  }
  for (const alias of aliases) {
    for (const bad of [undefined, null, {}, [''], [1], [' untrimmed '], '[]']) {
      assert.throws(() => api.normalizeParams({ ...omittedRaw, [alias]: bad }, output), /Malformed/);
      assert.throws(() => api.normalizeParams({ ...parsed, [alias]: bad }, output), /Malformed/);
    }
    for (const other of aliases.filter(key => key !== alias)) {
      assert.throws(() => api.normalizeParams({ ...omittedRaw, [alias]: [], [other]: ['named-need'] }, output), /Malformed/);
    }
  }
});
check('normalization/re-normalization/JSON retain absence vs explicit []', () => {
  for (const raw of [omittedRaw, parsed]) {
    const declared = Object.hasOwn(raw, 'protectedAreasNeeded');
    const first = api.normalizeParams(raw, output);
    for (const input of [first, JSON.parse(JSON.stringify(first))]) {
      const again = api.normalizeParams(input, output);
      for (const normalized of [input, again]) {
        assert.equal(Object.hasOwn(normalized, 'protectedAreasNeeded'), declared);
        assert.equal(Object.hasOwn(normalized.workerExecutionConstraints.protectedAreaAuthorization, 'needed'), declared);
        assert.deepEqual(normalized.protectedAreasNeeded, declared ? [] : undefined);
        assert.deepEqual(normalized.workerExecutionConstraints.protectedAreaAuthorization.needed, declared ? [] : undefined);
        assert.equal(decision(startupPlan(normalized), normalized).approved, declared);
      }
    }
  }
});
const cliValue = value => JSON.stringify(JSON.stringify(value));
for (const [kebab,camel] of [['protected-areas-needed','protectedAreasNeeded'],['protected-area-grants','protectedAreaGrants']]) {
  const cli = (a,b) => api.parseOrchestrateCommandArgs(`--${kebab} ${a} --${camel} ${b} ordinary task`);
  check('CLI '+kebab+' repetitions validate before assignment in both orders', () => {
    for (const valid of [[], ['named-need']]) assert.deepEqual(cli(cliValue(valid),cliValue(valid))[camel], valid);
    for (const pair of [[[],['named-need']], [['first'],['second']]]) {
      for (const [a,b] of [pair,[...pair].reverse()]) assert.throws(() => cli(cliValue(a),cliValue(b)), /Conflicting/);
    }
    for (const malformed of [undefined, null, {}, [''], [1], [' untrimmed '], '[]']) {
      const bad = malformed === undefined ? JSON.stringify('[') : cliValue(malformed);
      assert.throws(() => cli(bad,cliValue([])), /requires a JSON array/);
      assert.throws(() => cli(cliValue([]),bad), /requires a JSON array/);
    }
    assert.throws(() => api.parseOrchestrateCommandArgs(`--${kebab} ${cliValue(['named-need'])} --${kebab} ${cliValue([])} task`), /Conflicting/);
  });
}
// Execute the ACTUAL frozen-forecast comparison, without resume/runtime/SDK setup.
const resumeStart = index.indexOf('const frozenNeeds = parseProtectedAreaForecast(');
const resumeEnd = index.indexOf('const frozenConstraints =', resumeStart);
assert.ok(resumeStart > 0 && resumeEnd > resumeStart);
const compareFrozen = new Function('parseProtectedAreaForecast','resumeState','overrides','resumeId', index.slice(resumeStart,resumeEnd));
check('actual resume frozen-forecast comparison distinguishes absent and []', () => {
  const compare = (frozen,overrides) => compareFrozen(api.parseProtectedAreaForecast,{state:{params:frozen}},overrides,'component');
  compare({},{}); compare({protectedAreasNeeded:[]},{}); compare({protectedAreasNeeded:[]},{protected_areas_needed:[]});
  compare({protectedAreasNeeded:['need']},{'protected areas needed':['need']});
  assert.throws(() => compare({},{protectedAreasNeeded:[]}), /forecast changed/);
  assert.throws(() => compare({protectedAreasNeeded:[]},{protectedAreasNeeded:['need']}), /forecast changed/);
  for (const malformed of [undefined,null,{},[''],[1]]) assert.throws(() => compare({},{protectedAreasNeeded:malformed}), /forecast changed/);
  assert.throws(() => compare({protectedAreasNeeded:[]},{protectedAreasNeeded:[],protected_areas_needed:['need']}), /forecast changed/);
});
const merge = lifecycle.match(/if \(parsedPlan\.protectedAreasNeeded && params\.protectedAreasNeeded\)\s*parsedPlan\.protectedAreasNeeded = [\s\S]*?;/);
assert.ok(merge, 'actual independent planner forecast merge');
const mergeAdmission = new Function('parsedPlan','params', merge[0]+'\nreturn parsedPlan;');
check('actual planner parse missing/malformed forecast remains invalid despite startup []', () => {
  const plannerInput = {tasks:[{id:'ordinary',description:'Repair ordinary startup forecast.',dependsOn:[]}],predicted_write_set:request.writeSet};
  for (const declaration of [{}, {protected_areas_needed:null}, {protected_areas_needed:{}}, {protected_areas_needed:['']},
    {protected_areas_needed:[],protectedAreasNeeded:['conflict']}]) {
    const planner = api.parsePlan(JSON.stringify({...plannerInput,...declaration}),request.task);
    assert.equal(planner.protectedAreasNeeded, undefined);
    const merged = mergeAdmission(planner,params);
    assert.equal(merged.protectedAreasNeeded, undefined);
    assert.equal(decision(merged).approved, false);
  }
  const explicit = api.parsePlan(JSON.stringify({...plannerInput,protected_areas_needed:[]}),request.task);
  assert.deepEqual(explicit.protectedAreasNeeded, []);
  assert.equal(decision(mergeAdmission(explicit,params)).approved, true);
});

// Evaluate actual status(), with only external public-record filesystem inputs.
// Unrelated import/projection/privacy dependencies are NOT qualification claims.
const caller = text(target, 'agent/extensions/headless-coordinator/launch.cjs');
const forbidden = () => { throw Error('NO_SDK_OR_PROJECTION_ALLOWED'); };
const inside = (a,b) => { const r=path.relative(a,b); return !r || r !== '..' && !r.startsWith('..'+path.sep) && !path.isAbsolute(r); };
const status = new Function('fs','path','physical','inside','liveLaunches','currentLaunchTree','isolatedWorker','isolatedProjection','liveCli','sanitizeWorkerValue','unobservedRuntime',
  fn(caller,'status') + '\nreturn status;')(fs,path,physical,inside,new Map(),forbidden,forbidden,forbidden,forbidden,value=>value,()=>({state:'unobserved'}));
const cases = [ ['positive', {pid:1001}, {pid:1001}, 'confirmed'],
  ['missing-start', null, {pid:1001}, 'not-confirmed'], ['missing-identity', {pid:1001}, null, 'not-confirmed'],
  ['contradictory', {pid:1001}, {pid:1002}, 'not-confirmed'], ['invalid-pid', {pid:0}, {pid:0}, 'not-confirmed'] ];
for (const [name,started,identity,expected] of cases) {
  const root=path.join(output, 'status-'+name); fs.mkdirSync(path.join(root,'run'),{recursive:true});
  const put=(name,value)=>fs.writeFileSync(path.join(root,name),JSON.stringify(value),{flag:'wx'});
  const initial={launchId:'component-launch',ownerSessionFile:'component-owner',startup:'not-confirmed',durableVerdict:'unknown'};
  put('launch.json',initial); const immutable=fs.readFileSync(path.join(root,'launch.json'));
  put('prepared.json',{level:3,runDir:path.join(root,'run')});
  if(started)put('run/started.json',started); if(identity)put('run/host-launch.json',identity);
  put('run/completion.json',{finalState:'reported',reportPresent:true});
  const current=await status(root,initial.launchId,initial.ownerSessionFile);
  check('current status '+name,()=>{
    assert.equal(current.startup,expected);
    assert.equal(current.durableVerdict,'unknown'); assert.match(current.cleanup.wholeLaunch,/unknown/);
    assert.equal(current.going,'unknown'); assert.deepEqual(current.startedIdentity,started); assert.deepEqual(current.hostIdentity,identity);
    assert.ok(fs.readFileSync(path.join(root,'launch.json')).equals(immutable));
  });
  await assert.rejects(status(root,initial.launchId,'wrong-owner'), /OWNED_LAUNCH_AND_SESSION_ID_REQUIRED/);
}
fs.writeFileSync(path.join(output,'result.json'), JSON.stringify({componentOnly:true,failures},null,2), {flag:'wx'});
console.log('COMPONENT ONLY: no health/model/native/SDK/service dispatch or whole-launch closure claim.');
if(failures.length) { console.error('Failed checks: '+failures.join('; ')); process.exitCode=1; }
