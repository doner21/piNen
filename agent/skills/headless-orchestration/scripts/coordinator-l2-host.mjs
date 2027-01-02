import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { childEnvironment, admitSharedSelection, validateSharedSelection, validateSharedRuntime, assertHostRoute, startupOutput, startupFailure, validateRuntimeFreshness } from './launch.mjs';
import { L2_HELPER_REQUEST_CONTRACT } from './l2-helper-request-contract.mjs';
const require = createRequire(import.meta.url);
const timing = require('../../../../pi-orchestrator-extension/src/startup-timing.cjs');
const { createCapture, projectSnapshot, hashId, createDiagnosticAuthority } = require('../../../extensions/lib/helper-diagnostics.cjs');
const { physical, runtimeIdentity, createRuntimeAuthority } = require('../../../extensions/lib/runtime-freshness.cjs');
const { assertComposition, assertHelperRequest } = require('../../../extensions/lib/l2-request-binding.cjs');
const { resolvePattern, reviewTask, validateVerdict, requiredTestsPass, smokeTask, smokeCoverage, recheckBlind, blindTask, validateBlindVerdict, blindCoverage, canonicalJSON, recheckDiagnosis, finalDiagnosisCandidate, validateDiagnosis, validateWriterAck, diagnosisTests, diagnosisTask } = require('../../../extensions/lib/headless-patterns.cjs');
const { decode: decodeOwnership, historyAgrees } = require('../../../extensions/lib/l2-ownership-receipt.cjs');
const { project: projectStandardTests, identityDigests: standardIdentityDigests, collectionBound: standardCollectionBound } = require('../../../extensions/lib/standard-test-operations.cjs');
const { sanitizeWorkerValue, sanitizeWorkerText, safeTerminalFacts } = require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const { validProgress } = require('../../../extensions/lib/test-progress.cjs');
const { isRoute, DEFAULTS } = require('../../../extensions/lib/model-routes.cjs');

// Used by the production host AND the real registered SDK fixture. It owns
// dispatch/result transitions, never infers success from a launch record.
export function createL2Guard(cfg, { beforeDispatch,
  readTask = () => fs.readFileSync(path.join(cfg.runDir, 'task.md'), 'utf8'), publish: publishInput = () => {}, diagnostic = () => {} } = {}) {
  let publicationFailure = false, fixedPolicy;
  const fixed = cfg.pattern === 'write-review-fix-v1';
  const fixedCallIds = new Set();
  const handoff = require('../../../extensions/lib/completed-writer-handoff.cjs');
  const completed = cfg.returnAfter === 'writer' || Boolean(cfg.resolvedCompletedWriter);
  const completedAuthority = completed ? canonicalJSON({endpoint:cfg.completedWriterEndpoint,lineage:cfg.resolvedCompletedWriter,original:cfg.completedWriterOriginal}) : undefined;
  const validateCompleted = () => {
    if (!completed) return;
    if (canonicalJSON({endpoint:cfg.completedWriterEndpoint,lineage:cfg.resolvedCompletedWriter,original:cfg.completedWriterOriginal}) !== completedAuthority) throw Error('COMPLETED_WRITER_REFUSED');
    handoff.endpoint(cfg);
  };
  const publish = (name, value) => {
    try { return publishInput(name, value); }
    catch (error) {
      publicationFailure = true;
      if (fixed || completed) { fixedPolicy?.stop(); state.helperFailure = true; state.reviewerVerdict = 'UNKNOWN'; }
      if (cfg.pattern === 'blind-diagnosis-repair-v1') {
        state.helperFailure = true; state.reviewerVerdict = 'UNKNOWN'; qualifiedStages.clear();
      }
      throw error;
    }
  };
  const boundary = Object.freeze({ cwd: physical(cfg.cwd), writeSet: Object.freeze([...cfg.writeSet]),
    evidenceRoots: Object.freeze(cfg.evidenceRoots.map(p => physical(p))) });
  if (!boundary.writeSet.length) throw Error('L2_EXPLICIT_SCOPE_REQUIRED');
  const authority = createRuntimeAuthority(cfg);
  const originalTask = readTask(); // Capture original bytes once, never rebase at dispatch.
  const validateRuntime = () => { authority.assertConfig(); validateRuntimeFreshness(cfg); authority.assertConfig(); validateCompleted(); };
  const admission = beforeDispatch || (async () => { validateRuntime(); await admitSharedSelection(cfg); validateRuntime(); validateSharedRuntime(cfg); });
  const helpers = assertComposition(cfg);
  const named = resolvePattern(cfg, { internal: true });
  const smoke = named?.pattern === 'smoke-v1';
  const blind = named?.pattern === 'milestone-blind-v1';
  const repair = named?.pattern === 'blind-diagnosis-repair-v1';
  const reviewerOnly = ['review-only-v1', 'smoke-v1', 'milestone-blind-v1'].includes(named?.pattern);
  const diagnosisPins = repair ? JSON.parse(JSON.stringify(cfg.diagnosisPins)) : undefined;
  const diagnosisConfig = repair ? canonicalJSON({ task: cfg.task, diagnosisRepair: cfg.diagnosisRepair, diagnosisPins: cfg.diagnosisPins,
    cwd: cfg.cwd, writeSet: cfg.writeSet, evidenceRoots: cfg.evidenceRoots }) : undefined;
  let repairPhase = 'initial', canonicalDiagnosis, finalCandidate;
  const qualifiedStages = new Map();
  const validateRepair = () => {
    if (!repair) return;
    if (publicationFailure) throw Error('DIAGNOSIS_PUBLICATION_REFUSED');
    if (readTask() !== originalTask || cfg.task !== originalTask || canonicalJSON({ task: cfg.task, diagnosisRepair: cfg.diagnosisRepair,
      diagnosisPins: cfg.diagnosisPins, cwd: cfg.cwd, writeSet: cfg.writeSet, evidenceRoots: cfg.evidenceRoots }) !== diagnosisConfig) throw Error('DIAGNOSIS_AUTHORITY_DRIFT');
    recheckDiagnosis(cfg, repairPhase === 'final' ? finalCandidate.pins : diagnosisPins, repairPhase, finalCandidate?.contract);
  };
  // Capture host-prepared authority once; every endpoint compares, never rebases.
  const blindPins = blind ? JSON.parse(JSON.stringify(cfg.blindPins)) : undefined;
  const blindConfig = blind ? canonicalJSON({ task: cfg.task, blindReview: cfg.blindReview, blindPins: cfg.blindPins }) : undefined;
  const validateBlind = () => {
    validateCompleted();
    fixedPolicy?.validate();
    if (fixed && readTask() !== originalTask) throw Error('WRITE_REVIEW_FIX_AUTHORITY_DRIFT');
    validateRepair();
    if (!blind) return;
    if (readTask() !== originalTask || cfg.task !== originalTask
      || canonicalJSON({ task: cfg.task, blindReview: cfg.blindReview, blindPins: cfg.blindPins }) !== blindConfig) throw Error('BLIND_AUTHORITY_DRIFT');
    recheckBlind({ ...cfg, task: originalTask }, blindPins);
  };
  validateBlind();
  const acceptedComposition = JSON.stringify(cfg.compositionIntent);
  const ordinaryRetryAgentDir = cfg.level === 2 && cfg.pattern === undefined && !cfg.returnAfter
    && !cfg.resolvedCompletedWriter && cfg.credentialRenewalOwner === 'shared-login-service' && path.isAbsolute(cfg.runDir || '')
    ? path.join(cfg.runDir, 'runtime', 'agent') : undefined;
  const serialized = JSON.stringify(boundary);
  const planMatches = () => {
    try { return JSON.stringify(assertComposition(cfg)) === JSON.stringify(helpers)
      && JSON.stringify(cfg.compositionIntent) === acceptedComposition; }
    catch { return false; }
  };
  const state = { helperFailure: false, active: null, reservations: [], completedWriterIdentities: [], launched: new Set(), succeeded: new Set(), reviewerVerdict: 'unknown', helpers: [], results: [], lastFailure: null, calls: new Map(),
    plannerReport: { status: repair ? 'not-applicable' : helpers.some(v => v.agent === 'planner') ? 'pending' : 'not-requested', reference: null },
    ...(repair ? { diagnosisRepair: { schemaVersion: 1, pattern: named.pattern, stage: 'diagnosis', status: 'pending', verdict: 'UNKNOWN', history: [] } } : {}),
    ...(smoke ? { smokeCoverage: smokeCoverage(named.smokeChecks, null, { cwd: boundary.cwd }) } : {}),
    ...(blind ? { blindReview: blindCoverage(named.blindReview, blindPins, null, { cwd: boundary.cwd }) } : {}) };
  if (fixed) {
    fixedPolicy = require('../../../extensions/lib/write-review-fix-policy.cjs').create(cfg, { originalTask, boundary, publish });
    state.writeReviewFix = fixedPolicy.state;
    state.plannerReport = { status: 'not-applicable', reference: null };
  }
  // Only an accepted finalized planner result reaches the host publisher. No
  // model-selected destination or general write privilege. Overflow refuses
  // the complete report rather than presenting a truncated diagnosis.
  const deliverPlannerReport = message => {
    const refuse = code => { state.plannerReport = { status: 'refused', reference: null, code }; return code; };
    if (message.content.length > 256) return refuse('PLANNER_REPORT_OVERFLOW');
    const blocks = []; let bytes = 0;
    for (const block of message.content) {
      if (block.type !== 'text' || typeof block.text !== 'string' || block.text.startsWith('Runtime freshness:')) continue;
      if (block.text.length > 65536) return refuse('PLANNER_REPORT_OVERFLOW');
      bytes += Buffer.byteLength(block.text, 'utf8') + (blocks.length ? 1 : 0);
      if (bytes > 65536) return refuse('PLANNER_REPORT_OVERFLOW');
      blocks.push(block.text);
    }
    const text = sanitizeWorkerText(blocks.join('\n'));
    if (!text.trim()) return refuse('PLANNER_REPORT_EMPTY');
    if (Buffer.byteLength(text, 'utf8') > 65536) return refuse('PLANNER_REPORT_OVERFLOW');
    try {
      const receipt = publish('planner-report.md', text);
      if (receipt?.published !== true || receipt.reference !== 'planner-report.md') throw Error('UNCONFIRMED');
      state.plannerReport = { status: 'delivered', reference: 'planner-report.md' };
      return 'ACCEPTED';
    } catch { return refuse('PLANNER_REPORT_PUBLICATION_FAILED'); }
  };
  // Finalized ordinary results are authoritative, not worker-authored status
  // prose. Correlate their existing evidence; do not invent terminal/L3 fields.
  const pick = (v, keys) => Object.fromEntries(keys.filter(k => v?.[k] !== undefined).map(k => [k, v[k]]));
  const runtime = runtimeIdentity;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const admittedRuntime = v => v && ['live', 'intentional-freeze'].includes(v.state)
    && ['cli', 'sourceRoot', 'piVersion', 'orchestratorVersion', 'revision', 'cliSha256', 'sdkSha256', 'sourceSha256'].every(k => typeof v[k] === 'string' && v[k].length > 0)
    && v.dependencies && typeof v.dependencies === 'object' && Array.isArray(v.errors) && !v.errors.length;
  const scopeMatches = () => {
    try { return same({ cwd: physical(cfg.cwd), writeSet: cfg.writeSet, evidenceRoots: cfg.evidenceRoots.map(p => physical(p)) }, boundary); }
    catch { return false; }
  };
  // Complete typed history and event/result agreement are authoritative. A
  // compact display is never substituted for this receipt.
  const decide = (m, call) => {
    if (!call || state.active !== m.toolCallId || !state.launched.has(call.seat || call.agent)) return 'UNBOUND_RESULT';
    if (m.isError !== false || state.helperFailure) return 'HELPER_FAILED';
    if (!scopeMatches() || !same(call.scope, serialized)) return 'SCOPE_CHANGED';
    if (!planMatches()) return 'COMPOSITION_CHANGED';
    try { validateBlind(); } catch { return 'BLIND_AUTHORITY_DRIFT'; }
    const d = m.details, f = d?.runtimeFreshness;
    try { authority.assertConfig(); } catch { return 'RUNTIME_UNPROVEN'; }
    if (d?.agent !== call.agent || d?.provider !== call.provider || d?.model !== call.model) return 'ROLE_MISMATCH';
    if (!admittedRuntime(f) || !admittedRuntime(cfg.runtimeFreshness) || !same(runtime(f), call.runtime)
      || !same(runtime(cfg.runtimeFreshness), call.runtime)) return 'RUNTIME_UNPROVEN';
    const finalReceipt = decodeOwnership(d?.processTree);
    if (!finalReceipt.value) return finalReceipt.reason;
    const c = finalReceipt.value, l = call.ownership?.launch, closed = call.ownership?.closure;
    if (!c || !l || !closed || !same(c, closed) || c.stage !== 'closure'
      || !Number.isSafeInteger(c.pid) || c.pid <= 0 || l.pid !== c.pid || l.launchId !== c.launchId
      || !c.launchId || c.agent !== call.agent || c.provider !== call.provider || c.model !== call.model || c.thinkingLevel !== call.thinkingLevel
      || l.agent !== c.agent || l.provider !== c.provider || l.model !== c.model || l.thinkingLevel !== c.thinkingLevel
      || !same(runtime(l.runtimeFreshness), call.runtime) || !same(runtime(c.runtimeFreshness), call.runtime)
      || c.exitCode !== 0 || c.signal !== null) return 'CLOSURE_UNBOUND';
    const t = c.processTree, j = t?.nativeJob, lt = l.processTree;
    if (!t || t.status !== 'clean' || t.schemaVersion !== 1 || t.ownership !== 'windows-job-v1'
      || t.launchId !== c.launchId || t.rootPid !== c.pid || !t.rootBorn || !t.phaseId
      || lt?.rootPid !== t.rootPid || lt?.rootBorn !== t.rootBorn || lt?.launchId !== t.launchId || lt?.phaseId !== t.phaseId
      || !Array.isArray(t.members) || !t.members.some(v => v.pid === t.rootPid && v.born === t.rootBorn && v.parentPid === j?.observer?.pid)
      || !Array.isArray(t.survivors) || t.survivors.length || !Array.isArray(t.unknown) || t.unknown.length
      || !j || j.schemaVersion !== 1 || j.launchId !== t.launchId || j.phaseId !== t.phaseId || !j.attemptId
      || j.attemptId !== lt?.nativeJob?.attemptId || j.root?.pid !== t.rootPid || j.root?.born !== t.rootBorn
      || j.root?.parentPid !== j.observer?.pid || !Number.isSafeInteger(j.observer?.pid) || j.observer.pid <= 0 || j.observer.pid === t.rootPid || !j.observer.born
      || !Number.isSafeInteger(j.sequence) || j.sequence <= 0 || !Number.isSafeInteger(j.total) || j.total < t.members.length
      || j.active !== 0 || j.rootClosed !== true || j.empty !== true || j.observerEnded !== true) return 'CLOSURE_UNPROVEN';
    if (!historyAgrees(l, c)) return 'CLOSURE_HISTORY_CONFLICT';
    if (!Array.isArray(m.content) || !m.content.some(b => b.type === 'text' && typeof b.text === 'string' && b.text.trim() && !b.text.startsWith('Runtime freshness:'))) return 'RESULT_MALFORMED';
    return 'ACCEPTED';
  };
  // Composition-only ordinary execute handoff, never pi.events or details.
  const retainStandardTests = (agent, id, value) => {
    const call = state.calls.get(id);
    if (!call || state.active !== id || call.agent !== agent) return;
    try {
      if(!standardCollectionBound(value)){call.standardInvalid=true;return;}
      const safe = sanitizeWorkerValue(value);
      if (!same(safe,value) || JSON.stringify(value).length > 131072) { call.standardInvalid = true; return; }
      call.standardAuthority = JSON.parse(JSON.stringify(safe));
    } catch { call.standardInvalid = true; }
  };
  const standardIdentities = new Map(); // At most five fixed seats (ordinary: three); never public.
  const publishHelpers = () => publish('helpers.json', { observedAt: new Date().toISOString(), active: state.active,
    activeRole: state.calls.get(state.active)?.agent || null, helpers: state.helpers, results: state.results, lastFailure: state.lastFailure, wholeLaunch: 'unknown' });
  // Composition-only consumer check, before runtime/provider/child effects.
  // A model cannot submit this authority as a tool field or extension event.
  const authorizeProducer = (id, params, receiveVerifier) => {
    authority.assertConfig();
    validateBlind();
    const call = state.calls.get(id);
    if (!call || state.active !== id || state.helperFailure || !scopeMatches() || !planMatches()
      || !same(runtime(cfg.runtimeFreshness), call.runtime)) throw Error('L2_PRODUCER_BINDING_REFUSED');
    assertHelperRequest(call, params);
    if (params.task !== call.task || params.cwd !== boundary.cwd || !same(params.writeSet, boundary.writeSet)
      || !same(params.evidenceRoots, boundary.evidenceRoots) || params.runtime !== undefined) throw Error('L2_PRODUCER_SCOPE_REFUSED');
    receiveVerifier?.(authority.verify, cfg.level === 2 && cfg.pattern === undefined && !cfg.returnAfter
      && !cfg.resolvedCompletedWriter && cfg.credentialRenewalOwner === 'shared-login-service'
      && path.join(cfg.runDir || '', 'runtime', 'agent') === ordinaryRetryAgentDir ? ordinaryRetryAgentDir : undefined);
    return Object.freeze({ ...params, writeSet: boundary.writeSet, evidenceRoots: boundary.evidenceRoots });
  };
  const factory = pi => {
    pi.events.on('subagent:ownership', event => {
      const call = state.calls.get(state.active);
      if (!call || event?.agent !== call.agent) return;
      const decoded = decodeOwnership(event), h = decoded.value;
      if (!h) { call.invalidOwnership ||= decoded.reason; publishHelpers(); return; }
      call.ownership ||= {};
      // A rootless pre-creation launch is informational, never launch proof.
      if (h.stage === 'launch' && !(Number.isSafeInteger(h.pid) && h.pid > 0)) return;
      if (call.ownership[h.stage] && !same(call.ownership[h.stage], h)) {
        call.invalidOwnership ||= 'OWNERSHIP_CONFLICTING_STAGE';
        publishHelpers(); return; // Never replace original stage authority with a convenient later packet.
      }
      call.ownership[h.stage] = h;
      if (h.stage === 'launch' && h.pid === h.processTree?.rootPid) timing.workerCreated(call.agent === 'coder' ? 'writer' : call.agent, h.pid, h.processTree.rootBorn);
      const index = state.helpers.findIndex(v => v.toolCallId === state.active && v.stage === h.stage);
      const row = { ...h, toolCallId: state.active };
      if (index < 0) state.helpers.push(row); else state.helpers[index] = row;
      publishHelpers();
    });
    pi.on('tool_call', async event => {
      if (event.toolName !== 'subagent') return;
      const p = event.input;
      const refuse = reason => { diagnostic(event.toolCallId, p?.agent, 'dispatch'); return { block: true, reason: 'L2_ROLE_DISPATCH_REFUSED: ' + reason }; };
      if (!p || Object.keys(p).sort().join(',') !== 'agent,model,provider,task,thinkingLevel') return refuse('five exclusive request fields required');
      if (!planMatches() || JSON.stringify({ cwd: physical(cfg.cwd), writeSet: cfg.writeSet, evidenceRoots: cfg.evidenceRoots.map(p => physical(p)) }) !== serialized) return refuse('authorized boundary or requested composition changed');
      const seat = fixed ? fixedPolicy.next() : null;
      const expected = fixed ? helpers[require('../../../extensions/lib/write-review-fix-policy.cjs').seats.indexOf(seat)] : helpers[state.launched.size];
      try { assertHelperRequest(expected, p); } catch { return refuse('original caller requested a different role/route'); }
      if ((p.cwd !== undefined && physical(p.cwd) !== boundary.cwd)
        || (p.writeSet !== undefined && JSON.stringify(p.writeSet) !== JSON.stringify(boundary.writeSet))
        || (p.evidenceRoots !== undefined && JSON.stringify(p.evidenceRoots) !== JSON.stringify(boundary.evidenceRoots)) || p.runtime !== undefined) return refuse('workspace/scope/runtime substitution');
      if (!['planner', 'coder', 'reviewer'].includes(p.agent) || !isRoute(p.agent, p.provider, p.model, p.thinkingLevel)
        || state.active || state.helperFailure || (fixed ? !seat || fixedCallIds.has(event.toolCallId) : state.launched.has(p.agent))
        || (!fixed && p.agent === 'reviewer' && !reviewerOnly && (repair ? !qualifiedStages.has('coder') : !state.succeeded.has('coder')))
        || (repair && p.agent === 'coder' && !qualifiedStages.has('planner')) || (!fixed && p.agent === 'planner' && state.launched.size)) return refuse('exact sequential fresh roles; successful writer required; no fallback/replay');
      // Reserve synchronously, before the asynchronous admission boundary.
      state.active = event.toolCallId;
      state.reservations.push({seat:seat||p.agent,agent:p.agent,id:event.toolCallId});
      if (fixed) fixedCallIds.add(event.toolCallId);
      state.calls.set(event.toolCallId, { ...(fixed ? { seat } : {}), agent: p.agent, provider: p.provider, model: p.model, thinkingLevel: p.thinkingLevel, scope: serialized, runtime: authority.identity });
      try {
        authority.assertConfig();
        validateBlind();
        await admission();
        authority.assertConfig();
        validateBlind();
        assertHelperRequest(expected, p);
        if (!planMatches() || JSON.stringify({ cwd: physical(cfg.cwd), writeSet: cfg.writeSet, evidenceRoots: cfg.evidenceRoots.map(p => physical(p)) }) !== serialized) throw Error('L2_SCOPE_DRIFT');
        p.cwd = boundary.cwd; p.writeSet = [...boundary.writeSet]; p.evidenceRoots = [...boundary.evidenceRoots];
        if (fixed) fixedPolicy.admit();
        p.task = fixed ? fixedPolicy.task() : repair ? diagnosisTask(originalTask, boundary, p.agent === 'reviewer' ? finalCandidate.contract : named.diagnosisRepair,
          p.agent === 'reviewer' ? finalCandidate.pins : diagnosisPins, p.agent, canonicalDiagnosis) : blind ? blindTask(originalTask, boundary, named.blindReview, blindPins) : smoke ? smokeTask(originalTask, boundary, named.smokeChecks) : named ? reviewTask(originalTask, boundary, named.reviewChecks) : 'Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): ' + serialized
          + '\nComplete original owner brief:\n' + originalTask + '\nRole-specific task:\n' + p.task;
        state.calls.get(event.toolCallId).task = p.task;
        Object.freeze(p);
        state.launched.add(seat || p.agent);
        if (repair && p.agent === 'coder') repairPhase = 'writer';
        publishHelpers();
      } catch (error) { diagnostic(event.toolCallId, p.agent, 'admission', error); state.helperFailure = true; state.active = null; publishHelpers(); return refuse('admission or immutable scope changed'); }
    });
    pi.on('message_end', event => {
      const m = event.message;
      if (m.role !== 'toolResult' || m.toolName !== 'subagent') return;
      const call = state.calls.get(m.toolCallId);
      if (call?.agent === 'planner' && call.ownership?.launch) timing.plannerFinished(m.isError === false);
      let reason = call?.invalidOwnership || decide(m, call);
      if (!fixed && !repair && reason === 'ACCEPTED' && call.agent === 'planner') reason = deliverPlannerReport(m);
      let accepted = reason === 'ACCEPTED';
      let decision = accepted ? call.agent === 'coder' ? 'ELIGIBLE_FOR_INDEPENDENT_REVIEW' : 'HELPER_ACCEPTED' : 'UNKNOWN';
      if (!accepted) {
        state.helperFailure = true;
        if (fixed && !call) { fixedPolicy.stop(); state.reviewerVerdict = 'UNKNOWN'; }
        if (state.plannerReport.status === 'pending') state.plannerReport = { status: 'refused', reference: null, code: 'PLANNER_RESULT_UNQUALIFIED' };
      } else if (!fixed && !repair) state.succeeded.add(call.agent);
      if (state.active === m.toolCallId) state.active = null;
      state.calls.delete(m.toolCallId);
      const standardValue = call && !call.standardInvalid && standardCollectionBound(m.details?.standardTestOperations)
        && same(call.standardAuthority,m.details.standardTestOperations) ? call.standardAuthority : null;
      const result = { ...pick(call, ['seat', 'agent', 'provider', 'model', 'thinkingLevel']),
        toolCallId: m.toolCallId, observedAt: new Date().toISOString(), isError: !accepted,
        dispatchReserved: Boolean(call), code: accepted ? 'HELPER_COMPLETED' : m.isError ? call?.ownership?.launch ? 'HELPER_FAILED' : call ? 'HELPER_ADMISSION_OR_STARTUP_FAILED' : 'HELPER_DISPATCH_REFUSED' : 'HELPER_RESULT_UNQUALIFIED',
        decision, reason, runtimeFreshness: runtime(call?.runtime),
        // Finalized details must still agree with the separately saved producer
        // authority. No assistant references, arbitrary bash details or bus
        // snapshots can provide operation provenance, including on failure.
        standardTestOperations: projectStandardTests(standardValue,
          { ...boundary, role: call?.agent, helperCallId: m.toolCallId, sourceRoot: call?.runtime?.sourceRoot }, call?.runtime) };
      // Inner SDK call IDs are unique across the whole bounded role sequence,
      // not merely unique inside one helper. Keep both observations, fence both
      // readbacks, and never select away an extra/cross-role invocation.
      const originalBinding = { ...boundary, role: call?.agent, helperCallId: m.toolCallId, sourceRoot: call?.runtime?.sourceRoot };
      const ids = standardValue ? standardIdentityDigests(standardValue,originalBinding,call.runtime) : null;
      const complete = ids!==null && result.standardTestOperations.overflow===0;
      if (cfg.returnAfter==='writer')state.completedWriterIdentities=complete?[...ids]:[];
      if (cfg.resolvedCompletedWriter && (!handoff.freshOperations(cfg.resolvedCompletedWriter,result.standardTestOperations)
        || !complete || ids.some(id=>cfg.resolvedCompletedWriter.producerIdentities.includes(id)))) {
        result.standardTestOperations.code='COMPLETED_WRITER_IDENTITY_REUSED';
        accepted=false;state.helperFailure=true;
      }
      for (const prior of state.results) {
        const previous = standardIdentities.get(prior);
        // Missing/overflowed identity domains cannot establish disjointness.
        // Conservatively fence both rather than clear a possibly omitted ID.
        const uncertain = !complete || !previous?.complete;
        const collision = ids && previous && ids.some(id => previous.ids.has(id));
        if (uncertain || collision) {
          for (const collection of [prior.standardTestOperations,result.standardTestOperations]) {
            if (Number.isSafeInteger(collection.invalidEvents)) collection.invalidEvents=Math.min(Number.MAX_SAFE_INTEGER,collection.invalidEvents+1);
            collection.code = collision ? 'INNER_CALL_ID_REUSED' : 'PRODUCER_AUTHORITY_UNQUALIFIED';
          }
        }
      }
      if(call)standardIdentities.set(result,{ids:new Set(ids || []),complete});
      if (call) state.results.push(result); // At most the reserved seats; no agent-name deduplication.
      if (fixed && call) {
        const text = Array.isArray(m.content) && m.content.every(b => b.type === 'text' && typeof b.text === 'string')
          ? m.content.filter(b => !b.text.startsWith('Runtime freshness:')).map(b => b.text).join('\n') : undefined;
        // Keep the ordinary bounded decision even when fixed-stage refusal
        // supplies its own reason. Never use worker prose or exception text.
        result.helperQualificationReason = reason;
        const outcome = fixedPolicy.finish({ seat: call.seat, text, accepted, collection: result.standardTestOperations,
          helperCallId: m.toolCallId, producerQualified: Boolean(standardValue && complete && !state.results.some(r => r.standardTestOperations.code)) });
        ({ accepted, decision, reason } = outcome);
        if (outcome.qualificationStage) result.qualificationStage = outcome.qualificationStage;
        state.reviewerVerdict = fixedPolicy.state.verdict;
        if (accepted) state.succeeded.add(call.seat); else state.helperFailure = true;
        Object.assign(result, { isError: !accepted, decision, reason, code: accepted ? 'HELPER_COMPLETED' : 'HELPER_RESULT_UNQUALIFIED' });
      }
      if (repair && call) {
        let checked, review;
        // Code-owned position only: never derive diagnostics from rejected text
        // or exception messages. Other patterns and terminal decisions are unchanged.
        let qualificationStage = 'DIAGNOSIS_REVIEW_ANSWER_VALIDATION';
        try {
          if (!Array.isArray(m.content) || m.content.some(b => b.type !== 'text' || typeof b.text !== 'string')) throw Error('DIAGNOSIS_JSON_REQUIRED');
          const text = m.content.filter(b => !b.text.startsWith('Runtime freshness:')).map(b => b.text).join('\n');
          // Parse semantic findings even if execution qualification fails. They
          // remain history, not authority; later contradictions never erase FAIL.
          if (call.agent === 'planner') checked = validateDiagnosis(text, named.diagnosisRepair, diagnosisPins, originalTask, boundary.writeSet);
          else if (call.agent === 'coder') checked = validateWriterAck(text, named.diagnosisRepair, diagnosisPins, boundary.writeSet);
          else checked = validateBlindVerdict(text, finalCandidate.contract, finalCandidate.pins, originalTask);
          if (call.agent === 'reviewer') state.diagnosisRepair.semanticVerdict = checked.verdict;
          qualificationStage = 'DIAGNOSIS_REVIEW_CONTINUITY';
          validateRepair();
          qualificationStage = 'DIAGNOSIS_REVIEW_EXECUTION_QUALIFICATION';
          if (!accepted) throw Error('DIAGNOSIS_PRODUCER_UNQUALIFIED');
          qualificationStage = 'DIAGNOSIS_REVIEW_PRODUCER_QUALIFICATION';
          if (!standardValue || !complete || state.results.some(r => r.standardTestOperations.code)
            || !diagnosisTests(call.agent === 'reviewer' ? finalCandidate.contract : named.diagnosisRepair,
              result.standardTestOperations, { cwd: boundary.cwd, helperCallId: m.toolCallId, role: call.agent })) throw Error('DIAGNOSIS_PRODUCER_UNQUALIFIED');
          if (call.agent === 'planner' && checked.status !== 'READY' || call.agent === 'coder' && checked.status !== 'DONE') throw Error('DIAGNOSIS_STAGE_BLOCKED');
          // Initial writable pins are deliberately NOT rechecked during repair.
          // Final content/physical pins are computed ONCE, after qualification.
          if (call.agent === 'coder') {
            if (finalCandidate) throw Error('DIAGNOSIS_CANDIDATE_ALREADY_PINNED');
            finalCandidate = finalDiagnosisCandidate(cfg, diagnosisPins);
          }
          if (call.agent === 'reviewer') review = blindCoverage(finalCandidate.contract, finalCandidate.pins, result.standardTestOperations,
            { cwd: boundary.cwd, helperCallId: m.toolCallId, accepted: true, checked });
          const stage = { schemaVersion: 1, pattern: named.pattern, role: call.agent, status: checked.status || checked.verdict,
            contractSha256: call.agent === 'reviewer' ? finalCandidate.pins.contractSha256 : diagnosisPins.contractSha256,
            answer: checked, ...(finalCandidate && call.agent === 'coder' ? { candidate: finalCandidate } : {}),
            standardTestOperations: result.standardTestOperations, ...(review ? { review } : {}) };
          const reference = call.agent === 'planner' ? 'diagnosis-result.json' : call.agent === 'coder' ? 'repair-result.json' : 'reviewer-verdict.json';
          qualificationStage = 'DIAGNOSIS_REVIEW_PUBLICATION';
          const receipt = publish(reference, { ...stage, ...(review ? { verdict: review.verdict, blindReview: review } : {}) });
          if (receipt?.published !== true || receipt.reference !== reference) throw Error('DIAGNOSIS_PUBLICATION_REFUSED');
          qualifiedStages.set(call.agent, result);
          if (call.agent === 'planner') canonicalDiagnosis = checked;
          if (call.agent === 'coder') repairPhase = 'final';
          if (call.agent === 'reviewer') state.reviewerVerdict = review.verdict;
          decision = call.agent === 'planner' ? 'ELIGIBLE_FOR_REPAIR' : call.agent === 'coder' ? 'ELIGIBLE_FOR_INDEPENDENT_REVIEW' : 'HELPER_ACCEPTED';
          reason = 'ACCEPTED';
          // Publication confirmation, not state.succeeded or model prose, is
          // the last prerequisite for the next finite phase.
          state.succeeded.add(call.agent);
        } catch (error) {
          accepted = false; decision = 'UNKNOWN'; reason = ['DIAGNOSIS_STAGE_BLOCKED', 'DIAGNOSIS_PUBLICATION_REFUSED'].includes(error.message) ? error.message : 'DIAGNOSIS_STAGE_UNQUALIFIED';
          if (call.agent === 'reviewer') result.qualificationStage = qualificationStage;
          state.helperFailure = true; state.reviewerVerdict = 'UNKNOWN'; qualifiedStages.clear();
        }
        Object.assign(result, { isError: !accepted, decision, reason, code: accepted ? 'HELPER_COMPLETED' : 'HELPER_RESULT_UNQUALIFIED' });
        state.diagnosisRepair.history.push({ role: call.agent, decision, reason, ...(result.qualificationStage ? { qualificationStage: result.qualificationStage } : {}), answer: checked || null, standardTestOperations: result.standardTestOperations });
        Object.assign(state.diagnosisRepair, { stage: call.agent, status: accepted ? 'accepted' : 'stopped', verdict: state.reviewerVerdict,
          ...(finalCandidate ? { contractSha256: finalCandidate.pins.contractSha256, artifactManifestSha256: finalCandidate.pins.artifactManifestSha256 } : {}) });
        publish('diagnosis-repair-result.json', state.diagnosisRepair);
      }
      if (!accepted) state.lastFailure = result;
      if (smoke && call?.agent === 'reviewer') {
        const text = Array.isArray(m.content) && m.content.every(b => b.type === 'text' && typeof b.text === 'string')
          ? m.content.filter(b => !b.text.startsWith('Runtime freshness:')).map(b => b.text).join('\n') : undefined;
        state.smokeCoverage = smokeCoverage(named.smokeChecks, result.standardTestOperations,
          { cwd: boundary.cwd, helperCallId: m.toolCallId, accepted: accepted && standardValue != null && !standardValue.code, acknowledgement: text });
        publish('smoke-result.json', { observedAt: result.observedAt, smokeCoverage: state.smokeCoverage,
          runtimeFreshness: result.runtimeFreshness, taskVerdict: 'unknown', cleanup: 'unknown; outside whole-launch reconciliation required' });
      }
      if (blind && call?.agent === 'reviewer') {
        let checked;
        try {
          if (!Array.isArray(m.content) || m.content.some(b => b.type !== 'text')) throw Error('BLIND_JSON_REQUIRED');
          checked = validateBlindVerdict(m.content.filter(b => !b.text.startsWith('Runtime freshness:')).map(b => b.text).join('\n'), named.blindReview, blindPins, originalTask);
        } catch { /* Malformed output retains UNKNOWN criterion rows. */ }
        let continuous = false;
        try { validateBlind(); continuous = true; } catch { /* Never rebaseline. */ }
        state.blindReview = blindCoverage(named.blindReview, blindPins, result.standardTestOperations,
          { cwd: boundary.cwd, helperCallId: m.toolCallId, accepted: accepted && continuous && standardValue != null && !standardValue.code, helperAccepted: accepted, checked });
        state.reviewerVerdict = state.blindReview.verdict;
        const receipt=publish('reviewer-verdict.json', { observedAt: result.observedAt, verdict: state.reviewerVerdict, blindReview: state.blindReview,
          runtimeFreshness: result.runtimeFreshness, cleanup: 'unknown; outside whole-launch reconciliation required' });
        if (cfg.resolvedCompletedWriter && (receipt?.published!==true||receipt.reference!=='reviewer-verdict.json')) {state.helperFailure=true;state.reviewerVerdict='UNKNOWN';}
      }
      if (!fixed && !repair && !blind && !smoke && call?.agent === 'reviewer' && accepted && (named || state.succeeded.has('coder'))) {
        let checked, reviewCode;
        try {
          if (named) {
            if (m.content.some(b => b.type !== 'text')) throw Error('NAMED_JSON_REQUIRED');
            const text = m.content.filter(b => !b.text.startsWith('Runtime freshness:')).map(b => b.text).join('\n');
            checked = validateVerdict(text, named.reviewChecks);
            if (checked.verdict === 'PASS' && !requiredTestsPass(named.reviewChecks, result.standardTestOperations,
              { cwd: boundary.cwd, helperCallId: m.toolCallId })) throw Error('REQUIRED_TEST_UNQUALIFIED');
            state.reviewerVerdict = checked.verdict;
          } else {
            const text = m.content.find(b => b.type === 'text' && !b.text.startsWith('Runtime freshness:'))?.text;
            const verdict = JSON.parse(text).verdict;
            if (verdict === 'PASS' || verdict === 'FAIL') state.reviewerVerdict = verdict;
          }
        } catch { checked = undefined; reviewCode = 'REVIEW_RESULT_UNQUALIFIED'; /* Unknown is never PASS. */ }
        publish('reviewer-verdict.json', { observedAt: result.observedAt, verdict: state.reviewerVerdict,
          ...(named ? { schemaVersion: 1, pattern: named.pattern, findings: checked?.findings || [], code: reviewCode || null } : {}),
          runtimeFreshness: result.runtimeFreshness, cleanup: 'unknown; outside whole-launch reconciliation required' });
      }
      publishHelpers();
      // Always append LAST at the finalized-message boundary, after producer
      // tool_result restoration. Worker-authored copies cannot grant admission.
      const notice = 'L2 guard decision: ' + JSON.stringify({ role: call?.agent || 'unknown', decision, reason, ...(result.qualificationStage ? { qualificationStage: result.qualificationStage } : {}),
        ...(fixed ? { helperQualificationReason: result.helperQualificationReason, seat: call?.seat, nextSeat: fixedPolicy.next(), writeReviewFix: { stage: fixedPolicy.state.stage, verdict: fixedPolicy.state.verdict, firstReviewVerdict: fixedPolicy.state.firstReviewVerdict } } : {}),
        taskVerdict: state.reviewerVerdict, ...(smoke ? { smokeCoverage: state.smokeCoverage } : {}), ...(blind ? { blindReview: state.blindReview } : {}), ...(repair ? { diagnosisRepair: { stage: state.diagnosisRepair.stage, status: state.diagnosisRepair.status, verdict: state.diagnosisRepair.verdict } } : {}), ...(call?.agent === 'planner' ? { plannerReport: state.plannerReport } : {}), instruction: fixed ? accepted && fixedPolicy.next() ? 'Dispatch only the guard-authored nextSeat on its fixed route. Pending task verdict UNKNOWN is not a qualification fault when explicit eligibility is granted.' : 'Terminal or unqualified: stop; no extra helper, fallback or replay.' : accepted && call.agent === 'coder' ? 'Dispatch one fresh independent reviewer; eligibility is not task PASS.' : 'No task PASS is implied. Stop on UNKNOWN; no fallback or replay.' });
      return { message: { ...m, isError: !accepted, content: [...(Array.isArray(m.content) ? m.content : []), { type: 'text', text: notice }] } };
    });
    pi.on('tool_result', event => {
      if (event.toolName === 'subagent' && event.isError) state.helperFailure = true;
      // Success/admission and publication share the finalized message decision.
    });
  };
  const finalizePublication = () => {
    try { validateCompleted(); } catch { state.helperFailure=true;state.reviewerVerdict='UNKNOWN'; }
    if (fixed) {
      if (cfg.returnAfter==='writer' && (state.reservations.length!==1||state.reservations[0].seat!=='write-0'||state.reservations[0].agent!=='coder'))state.helperFailure=true;
      if (state.helperFailure || state.active) fixedPolicy.stop();
      if (!fixedPolicy.finalize()) state.helperFailure = true;
      state.reviewerVerdict = fixedPolicy.state.verdict;
    }
    if (repair) {
      try {
        validateRepair();
        if (state.helperFailure || qualifiedStages.size !== 3 || state.results.some(r => r.standardTestOperations.code)) throw Error('DIAGNOSIS_FINAL_UNQUALIFIED');
      } catch {
        state.helperFailure = true; state.reviewerVerdict = 'UNKNOWN'; qualifiedStages.clear();
        Object.assign(state.diagnosisRepair, { status: 'stopped', verdict: 'UNKNOWN' });
        publish('reviewer-verdict.json', { verdict: 'UNKNOWN', diagnosisRepair: state.diagnosisRepair });
      }
      publish('diagnosis-repair-result.json', state.diagnosisRepair);
    }
    if (!blind) return;
    try { validateBlind(); if(cfg.resolvedCompletedWriter && (state.helperFailure||publicationFailure||state.reservations.length!==1||state.active||state.succeeded.size!==1||state.results.some(r=>r.standardTestOperations.code)))throw Error('COMPLETED_WRITER_REFUSED'); } catch {
      const checked = state.blindReview.semanticVerdict === 'UNKNOWN' ? undefined
        : { verdict: state.blindReview.semanticVerdict, findings: state.blindReview.findings };
      state.blindReview = blindCoverage(named.blindReview, blindPins, null,
        { cwd: boundary.cwd, helperAccepted: state.blindReview.helperAcceptance === 'ACCEPTED', checked });
      state.reviewerVerdict = 'UNKNOWN';
      publish('reviewer-verdict.json', { verdict: 'UNKNOWN', blindReview: state.blindReview,
        cleanup: 'unknown; outside whole-launch reconciliation required' });
    }
  };
  const dispatch = () => ({closed:state.active===null,active:state.active,reservations:state.reservations.length,reviewerReservations:state.reservations.filter(r=>r.agent==='reviewer').length,seats:state.reservations.map(r=>r.seat)});
  return { factory, state, boundary, dispatch, retainStandardTests, authorizeProducer, validateRuntime, finalizePublication, originalTask, requestedHelpers: helpers };
}

// Separate observational state: never consulted by createL2Guard/decide.
export function createL2Diagnostics(publish, diagnosticAuthority, productPaths = [], readTaskVerdict = () => 'unknown') {
  const calls = new Map(), rows = new Map();
  let total = 0;
  const publishSnapshot = () => publish('helper-diagnostics.json', { schemaVersion: 1, invocationCount: total,
    omittedInvocations: Math.max(0, total - rows.size), invocations: [...rows.values()], taskVerdict: readTaskVerdict() });
  const put = value => {
    if (!rows.has(value.call)) total++;
    if (!rows.has(value.call) && rows.size === 4) rows.delete([...rows.keys()][3]);
    rows.set(value.call, value);
    publishSnapshot();
  };
  // Copy composition-owned product roots, never a payload's asserted path.
  const ownedPaths = [...productPaths];
  const project = capture => projectSnapshot(capture.snapshot(), { ownedPaths, diagnosticAuthority });
  const reserve = (id, agent) => {
    const key = hashId(id);
    // A finalized retained row is closed, including duplicate SDK call IDs.
    if (calls.has(key) || rows.has(key) || calls.size >= 4) return;
    const call = { agent };
    call.capture = createCapture({ agent, toolCallId: id, ownedPaths, diagnosticAuthority,
      publish: () => { if (calls.get(key) === call && !call.producer) put(project(call.capture)); } });
    calls.set(key, call);
    return call;
  };
  const failure = (id, agent, step, error) => {
    try { const call = calls.get(hashId(id)) || reserve(id, agent); call?.capture.fail(step, error); }
    catch { /* Observation cannot affect guard decisions. */ }
  };
  // Only the host-composed registered execute closure gets this adapter. It
  // creates/retains the producer itself, before asynchronous helper setup. No
  // public capture handoff, nonce, bus registration or first-snapshot latch.
  const compose = (createSubagentExtension, standardAdapter, dispatchAdapter) => createSubagentExtension((agent, id) => {
    try {
      const key = hashId(id), call = calls.get(key);
      if (!call || call.agent !== agent || call.producer) return;
      const capture = createCapture({ agent, toolCallId: id, ownedPaths, diagnosticAuthority,
        publish: () => { if (calls.get(key) === call && call.producer === capture) put(project(capture)); } });
      call.producer = capture;
      return capture;
    } catch { /* Withhold diagnostics, not execution. */ }
  }, standardAdapter, dispatchAdapter);
  const factory = pi => {
    pi.on('tool_call', event => {
      if (event.toolName === 'subagent') reserve(event.toolCallId, event.input?.agent);
    });
    // Arbitrary extension events have no diagnostic authority. Neither binding
    // objects nor snapshots are consumed, even as structural producer claims.
    pi.on('message_end', event => {
      const m = event.message;
      if (m.role !== 'toolResult' || m.toolName !== 'subagent') return;
      const key = hashId(m.toolCallId), call = calls.get(key);
      if (!call) return;
      try {
        if (!call.producer && m.isError) call.capture.fail('dispatch', undefined);
        put(project(call.producer || call.capture));
      } catch { /* Retain prior durable observation on publication failure. */ }
      finally { calls.delete(key); }
    });
    pi.on('session_shutdown', () => { calls.clear(); }); // Already finalized/drained; never abort work.
  };
  const finalizePublication = () => {
    try { publishSnapshot(); } catch { /* Observation cannot affect guard decisions. */ }
  };
  return { factory, failure, compose, finalizePublication };
}

// Existing session notifications only; independent of the finalizing collector.
export function createL2Activity(guard, put) {
  let testProgress = [];
  return event => {
    if (event.type === 'tool_execution_start' && event.toolName === 'subagent') testProgress = [];
    if (event.type === 'tool_execution_update') {
      const rows = event.partialResult?.details?.testProgress;
      const call = guard.state.calls.get(event.toolCallId), launch = call?.ownership?.launch;
      if (event.toolName !== 'subagent' || guard.state.active !== event.toolCallId || !launch
        || !Array.isArray(rows) || rows.length > 4 || !rows.length
        || new Set(rows.map(row => row?.toolCallId)).size !== rows.length
        || !rows.every(row => validProgress(row) && row.helperCallId === event.toolCallId && row.role === call.agent
          && row.helperLaunchId === launch.launchId && row.helperPid === launch.pid && row.helperBorn === launch.processTree?.rootBorn)) return;
      const safe = sanitizeWorkerValue(rows);
      if (JSON.stringify(safe) !== JSON.stringify(rows)) return;
      testProgress = safe;
    } else if (!['agent_start','agent_settled','tool_execution_start','tool_execution_end'].includes(event.type)) return;
    put('activity.json', { observedAt: new Date().toISOString(), eventType: event.type, toolName: event.toolName || null,
      isError: event.isError ?? null, work: '[WITHHELD]', activeHelper: Boolean(guard.state.active),
      succeededRoles: [...guard.state.succeeded], testProgress });
  };
}

export async function runL2Host(configPath) {
  const outputDir = startupOutput(configPath);
  let cfg, diagnosticAuthority, stage = 'config-validation';
  const stdout = process.stdout.write, stderr = process.stderr.write;
  const withhold = (_chunk, encoding, callback) => { (typeof encoding === 'function' ? encoding : callback)?.(); return true; };
  process.stdout.write = process.stderr.write = withhold;
  const identity = { pid: process.pid, birth: new Date(performance.timeOrigin).toISOString() };
  const put = (name, value) => {
    if (name === 'planner-report.md') {
      // startupOutput owns this canonical run, not the workspace/writeSet.
      // Exclusive creation also refuses preexisting files/links; never follow
      // a report destination supplied by helper text or configuration.
      if (typeof value !== 'string' || physical(outputDir) !== outputDir) throw Error('PLANNER_REPORT_PUBLICATION_FAILED');
      fs.writeFileSync(path.join(outputDir, 'planner-report.md'), value, { flag: 'wx', mode: 0o600 });
      return { published: true, reference: 'planner-report.md' };
    }
    const data = { ...identity, launchId: cfg?.launchId, ...value }, safe = sanitizeWorkerValue(data);
    if ((['blind-diagnosis-repair-v1', 'write-review-fix-v1'].includes(cfg?.pattern) || cfg?.resolvedCompletedWriter) && canonicalJSON(data) !== canonicalJSON(safe)) throw Error('DIAGNOSIS_PUBLICATION_REFUSED');
    fs.writeFileSync(path.join(outputDir, name), JSON.stringify(safe, null, 2), { mode: 0o600 });
    if (cfg?.returnAfter==='writer'||cfg?.resolvedCompletedWriter) {
      const handoff=require('../../../extensions/lib/completed-writer-handoff.cjs');
      if(!handoff.equal(JSON.parse(fs.readFileSync(path.join(outputDir,name),'utf8')),data))throw Error('COMPLETED_WRITER_PUBLICATION_REFUSED');
      handoff.filePin(path.join(outputDir,name));
    }
    return { published: true, reference: name };
  };
  let session, unsubscribe, terminal = { finalState: 'incomplete' }, guard;
  try {
    cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (cfg.runDir !== outputDir || cfg.level !== 2 || cfg.credentialRenewalOwner !== 'shared-login-service' || !isRoute('host', cfg.provider, cfg.model, cfg.thinkingLevel)) throw Error('EXACT_L2_SHARED_ASTRA_HIGH_REQUIRED');
    // startupOutput validated the producer-owned output, not any env/tool root.
    try { diagnosticAuthority = createDiagnosticAuthority(path.dirname(outputDir), { launchId: cfg.launchId, cwd: cfg.cwd, sourceRoot: cfg.frozenRoot, evidenceRoots: cfg.evidenceRoots }); }
    catch { /* Unsupported diagnostic mapping withholds paths, never grants or changes admission. */ }
    const diagnostics = createL2Diagnostics(put, diagnosticAuthority, cfg.writeSet.filter(p => typeof p === 'string' && !/[?*]/.test(p)).map(p => path.join(cfg.cwd, p)), () => guard?.state.reviewerVerdict || 'unknown');
    guard = createL2Guard(cfg, { publish: put, diagnostic: diagnostics.failure });
    // Environment construction selects the shared service and can inspect ACLs.
    guard.validateRuntime();
    Object.assign(process.env, childEnvironment(cfg));
    guard.validateRuntime();
    stage = 'shared-admission';
    await admitSharedSelection(cfg); guard.validateRuntime(); validateSharedRuntime(cfg);
    stage = 'sdk-import';
    const sdk = await import(pathToFileURL(cfg.sdkEntry).href);
    guard.validateRuntime();
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    stage = 'model-runtime';
    const modelRuntime = await sdk.ModelRuntime.create({ allowModelNetwork: false, authPath: path.join(agentDir, 'auth.json'),
      modelsPath: path.join(agentDir, 'models.json'), modelsStorePath: path.join(agentDir, 'public-models-store.json') });
    guard.validateRuntime();
    const model = modelRuntime.getModel(cfg.provider, cfg.model);
    if (!model || model.provider !== cfg.provider || model.id !== cfg.model) throw Error('EXACT_ASTRA_MODEL_UNAVAILABLE');
    const settingsManager = sdk.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } }, cacheWarming: 'off' });
    // Load the same admitted ordinary source, then supply a closure-only
    // adapter via the SDK's supported inline extension factory API.
    const sdkRequire = createRequire(cfg.sdkEntry);
    const jiti = sdkRequire('jiti').createJiti(cfg.sdkEntry, { moduleCache: false, fsCache: false,
      alias: { '@earendil-works/pi-coding-agent': cfg.sdkEntry, '@sinclair/typebox': sdkRequire.resolve('typebox') } });
    const { createSubagentExtension } = await jiti.import(path.join(cfg.frozenRoot, 'agent/extensions/subagent.ts'));
    guard.validateRuntime();
    if (typeof createSubagentExtension !== 'function') throw Error('ORDINARY_HELPER_LOAD_FAILED');
    const { default: portableDiscovery } = await jiti.import(path.join(cfg.frozenRoot, 'pi-orchestrator-extension/src/portable-discovery.ts'));
    guard.validateRuntime();
    const resourceLoader = new sdk.DefaultResourceLoader({ cwd: cfg.cwd, agentDir, settingsManager,
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      systemPrompt: fs.readFileSync(cfg.systemFile, 'utf8'), extensionFactories: [portableDiscovery, diagnostics.factory, guard.factory, diagnostics.compose(createSubagentExtension, guard.retainStandardTests, guard.authorizeProducer)] });
    stage = 'resource-reload';
    await resourceLoader.reload();
    guard.validateRuntime();
    if (resourceLoader.getExtensions().errors.length) throw Error('ORDINARY_HELPER_LOAD_FAILED');
    stage = 'session-create';
    ({ session } = await sdk.createAgentSession({ cwd: cfg.cwd, agentDir, modelRuntime, model, thinkingLevel: 'high', settingsManager,
      resourceLoader, tools: ['subagent', 'read', 'grep', 'find', 'ls'], sessionManager: sdk.SessionManager.inMemory(cfg.cwd) }));
    guard.validateRuntime();
    assertHostRoute(session, cfg);
    if (!session.getActiveToolNames().includes('subagent')) throw Error('ORDINARY_HELPER_REQUIRED');
    const activity = createL2Activity(guard, put);
    unsubscribe = session.subscribe(event => {
      if (event.type === 'message_end' && event.message?.role === 'assistant') terminal = safeTerminalFacts(event.message);
      if (event.type === 'agent_start' || event.type === 'message_start' && event.message?.role === 'assistant') terminal = { finalState: 'incomplete' };
      activity(event);
    });
    stage = 'extensions-bind';
    await session.bindExtensions({ mode: 'json', onError: () => { guard.state.helperFailure = true; }, uiContext: { notify() {}, setWidget() {}, setStatus() {}, setEditorText() {} } });
    guard.validateRuntime();
    put('started.json', { at: new Date().toISOString(), provider: session.model.provider, model: session.model.id,
      thinkingLevel: session.thinkingLevel, extensionsBound: true, contextPersistence: 'memory-only', runtimeFreshness: cfg.runtimeFreshness });
    timing.refresh(path.dirname(outputDir));
    guard.validateRuntime();
    await admitSharedSelection(cfg); guard.validateRuntime(); validateSharedRuntime(cfg);
    assertHostRoute(session, cfg);
    stage = 'host-execution';
    await timing.withHost(cfg, () => session.prompt((cfg.returnAfter === 'writer' ? 'Intentional returnAfter writer: after final WRITER_HANDOFF_COMPLETE, nextSeat null, return naturally without reserving any reviewer. Handoff is durable UNKNOWN, never task PASS.\n' : '') + (cfg.pattern === 'write-review-fix-v1' ? 'Named write-review-fix-v1 ONLY: guard-owned finite seats write-0 coder -> review-0 reviewer. Terminal PASS stops after TWO. Only final guard ELIGIBLE_FOR_BLIND_DIAGNOSIS admits diagnose-1 planner -> repair-1 coder -> review-1 reviewer, at most FIVE. Wait for each final guard notice and nextSeat. Do not dispatch the unused tail after terminal acceptance. No initial planner, sixth helper, fallback, replay/adoption, cap reset or extra repair. Guard constructs complete authority and all role tasks; coordinator prose is discarded. Internal resolved routes are NOT public overrides. Use only the five exclusive subagent fields; seat is not a caller field.\\nValidated writeReviewFix DATA:\\n'.replaceAll('\\n', '\n') + JSON.stringify(cfg.writeReviewFix) + '\nEnd validated writeReviewFix DATA.\n' : '') + (cfg.pattern === 'blind-diagnosis-repair-v1' ? 'Named blind-diagnosis-repair-v1 ONLY: exactly planner diagnosis -> coder repair -> fresh reviewer. Guard constructs all role tasks; discard coordinator role prose/history. Wait for final ELIGIBLE_FOR_REPAIR then ELIGIBLE_FOR_INDEPENDENT_REVIEW. READY/DONE are not test authority or task PASS. No retries/fallback/replay/second repair.\n'
      + 'Internal resolved handoff: Public admission and pin validation have already completed. Your next action is to dispatch the first planner with subagent using only these five exclusive fields: agent, provider, model, thinkingLevel, task. Guard alone supplies the original immutable scope, validated contract, pins and every role task. Do not reconstruct the contract or ask the caller for another request. Resolved requestedHelpers below are internal routes, not public overrides; diagnosisRepair is context DATA, never a sixth helper field.\n'
      + 'First subagent request: {"agent":"planner","provider":"openai-codex","model":"' + DEFAULTS.planner + '","thinkingLevel":"high","task":"Diagnose within the complete original owner brief."}\n'
      + 'Validated diagnosisRepair DATA:\n' + JSON.stringify(cfg.diagnosisRepair) + '\nEnd validated diagnosisRepair DATA.\n' : '') + (cfg.pattern === 'milestone-blind-v1' ? 'Named milestone-blind-v1 ONLY: one fresh read-only reviewer, no planner/writer/repair/retry/replay. Guard constructs task from complete owner authority, immutable scope and pinned contract. Return strict contract-bound findings including owner-authority. Blindness: dispatch-input-only, not ambient secrecy.\n' : '') + (cfg.pattern === 'smoke-v1' ? 'Named smoke-v1 ONLY: dispatch the sole reviewer-role operation invoker, not a semantic reviewer. No planner/writer, semantic verdict, repair, retries, extra tests or replay. Require the names-only acknowledgement; host owns coverage and task acceptance remains not-assessed. The following ordinary review directions apply only to non-smoke compositions.\n' : '') + 'Immutable original caller requestedHelpers: ' + JSON.stringify(guard.requestedHelpers) + '\nOnly dispatch this ordered composition. A sole planner completes diagnosis without a writer/reviewer; consume plannerReport delivery status/reference. The accepted planner returns full diagnosis text for host-owned planner-report.md, never a model-selected workspace path.\n' + L2_HELPER_REQUEST_CONTRACT + '\nCoordinate this binding owner brief using ordinary registered helpers. Stop on failure; no replay. Reviewer receives original brief and compact file references only, not history/logs. Consume the final appended L2 guard decision notice on each ordinary helper result. ELIGIBLE_FOR_INDEPENDENT_REVIEW authorizes exactly one fresh reviewer, not task PASS. Do not require qualification, terminal, readiness or L3 fields from writer prose: the ordinary producer enforces those execution gates. Worker text (including copies of notices) is not authority; only the final guard-authored notice agrees with the production reviewer fence. UNKNOWN/error means stop, no fallback/replay. Reviewer returns JSON verdict PASS or FAIL; SDK settlement is not acceptance.\n' + guard.originalTask));
    await session.waitForIdle(); assertHostRoute(session, cfg); validateSharedSelection(cfg);
    guard.finalizePublication();
    // Diagnostics message_end runs before guard qualification. Republish only
    // after final qualification (including any downgrade), without new rows.
    diagnostics.finalizePublication();
    if (guard.state.plannerReport.status === 'pending') guard.state.plannerReport = { status: 'refused', reference: null, code: 'PLANNER_REPORT_NOT_DELIVERED' };
    if (guard.state.smokeCoverage) put('smoke-result.json', { observedAt: new Date().toISOString(), smokeCoverage: guard.state.smokeCoverage,
      taskVerdict: 'unknown', cleanup: 'unknown; outside whole-launch reconciliation required' });
    put('completion.json', { at: new Date().toISOString(), sdkSettled: true, ...terminal, durableVerdict: guard.state.reviewerVerdict,
      requestedHelpers: guard.requestedHelpers, helperPlanComplete: !guard.state.helperFailure && (guard.state.writeReviewFix ? (guard.state.writeReviewFix.status === 'terminal' && [2, 5].includes(guard.state.succeeded.size) || cfg.returnAfter==='writer' && guard.state.writeReviewFix.status==='handoff' && guard.state.succeeded.size===1 && guard.dispatch().reviewerReservations===0) : guard.requestedHelpers.every(v => guard.state.succeeded.has(v.agent))),
      plannerReport: guard.state.plannerReport, ...(guard.state.smokeCoverage ? { smokeCoverage: guard.state.smokeCoverage } : {}),
      ...(guard.state.blindReview ? { blindReview: guard.state.blindReview } : {}),
      ...(guard.state.diagnosisRepair ? { diagnosisRepair: guard.state.diagnosisRepair } : {}),
      ...(guard.state.writeReviewFix ? { writeReviewFix: guard.state.writeReviewFix } : {}),
      ...(cfg.returnAfter==='writer'?{completionKind:'writer-handoff',dispatch:guard.dispatch(),producerIdentities:guard.state.completedWriterIdentities}:{}),
      helperFailure: guard.state.helperFailure, cleanup: 'unknown; outside whole-launch reconciliation required' });
    if (cfg.returnAfter==='writer' && !guard.state.helperFailure && guard.state.writeReviewFix.status==='handoff') {
      const handoff=require('../../../extensions/lib/completed-writer-handoff.cjs');handoff.endpoint(cfg);
      put('completed-writer-proposal.json',{schemaVersion:1,protocol:handoff.CONTRACT,inputSha256:handoff.digest(cfg.completedWriterOriginal),
        summary:'write-review-fix-result.json',writer:'write-0-result.json',completion:'completion.json',dispatch:guard.dispatch(),producerIdentities:guard.state.completedWriterIdentities,
        candidateSha256:guard.state.writeReviewFix.candidate.pins.artifactManifestSha256,endpoint:cfg.completedWriterEndpoint});
    }
    const summary = sanitizeWorkerText(session.getLastAssistantText() || '');
    fs.writeFileSync(path.join(cfg.runDir, 'report.md'), 'Host coordination summary, not the planner diagnosis. See completion.json plannerReport.\n'
      + summary.slice(0, 4000) + (summary.length > 4000 ? '\n[HOST_SUMMARY_OVERFLOW: summary truncated; planner delivery is reported separately.]\n' : ''), { mode: 0o600 });
  } catch (error) {
    const diagnostic = createCapture({ toolCallId: cfg?.launchId, diagnosticAuthority }); diagnostic.fail('host-start', error);
    put('host-diagnostics.json', { stage, ...diagnostic.snapshot() });
    const failure = { at: new Date().toISOString(), ...startupFailure(stage, error), sdkSettled: false,
      durableVerdict: guard?.state.reviewerVerdict || 'unknown', plannerReport: guard?.state.plannerReport || { status: 'unavailable', reference: null }, cleanup: 'unknown', work: '[WITHHELD]' };
    put('failed.json', failure);
    if (!fs.existsSync(path.join(outputDir, 'started.json'))) put('launch-failed.json', failure);
  } finally { unsubscribe?.(); session?.dispose(); process.stdout.write = stdout; process.stderr.write = stderr; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runL2Host(process.argv[2]);
