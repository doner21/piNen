import { AsyncLocalStorage } from 'node:async_hooks';

const actions = new Set(['inspect', 'continue', 'accept', 'pause', 'cancel']);
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id);
const refused = () => { throw Error('HOST_DISPATCH_REFUSED: only eligible operations on the initial run are permitted'); };

function commandParams(args) {
  // Deliberately narrow canonical lifecycle grammar. Reject task/route/resume
  // flags, duplicate options and ambiguous escaping before the product parser.
  let rest = args.trim(); const tokens = [];
  while (rest) {
    const match = /^("[^"\\]*"|'[^'\\]*'|[^\s"'\\]+)(?:\s+|$)/.exec(rest);
    if (!match) return refused();
    tokens.push(match[1].replace(/^(["'])(.*)\1$/, '$2')); rest = rest.slice(match[0].length);
  }
  const params = {};
  if (actions.has(tokens[0])) params.action = tokens.shift();
  const flags = { '--action': 'action', '--run-id': 'runId', '--approval-token': 'approvalToken', '--token': 'approvalToken', '--reason': 'reason' };
  while (tokens.length) {
    const key = flags[tokens.shift()], value = tokens.shift();
    if (!key || params[key] !== undefined || !value || value.startsWith('--')) return refused();
    params[key] = value;
  }
  return params;
}

// Reject unknown keys (including symbols/nonenumerables), accessors and custom
// prototypes. Read descriptors only; malformed facts remain absent, never false.
function exactObservationRecord(value, keys) {
  try {
    if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    Object.setPrototypeOf(descriptors, null);
    if (Reflect.ownKeys(descriptors).some(key => !keys.includes(key) || !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable)) return undefined;
    return descriptors;
  } catch { return undefined; }
}
function verifierDecisionRecord(value) {
  const keys = ["anyRootFail", "allRootsPass", "anyCriterionFail", "blockingInvalidVerifierJson", "blockingIncompleteRecoveredVerdict", "numericGateFailed"];
  const descriptors = exactObservationRecord(value, keys);
  if (!descriptors || keys.some(key => typeof descriptors[key]?.value !== 'boolean')) return undefined;
  return { anyRootFail: descriptors.anyRootFail.value, allRootsPass: descriptors.allRootsPass.value, anyCriterionFail: descriptors.anyCriterionFail.value, blockingInvalidVerifierJson: descriptors.blockingInvalidVerifierJson.value, blockingIncompleteRecoveredVerdict: descriptors.blockingIncompleteRecoveredVerdict.value, numericGateFailed: descriptors.numericGateFailed.value };
}

export function createHostDispatch(command, { continuing = false, runId: continuationId } = {}) {
  let initialUsed = false, runId = continuing ? continuationId : undefined, initial, latest;
  let supervisionOpen = !continuing;
  let dispatchObservation, verifierObservation, currentEligible = false;
  // Async ancestry alone cannot identify an SDK-queued message flushed by a
  // sibling. After overlap or a handler settling without delivery, unbound
  // command observations stay unknown for this host. Tool bindings stay local.
  const invocation = new AsyncLocalStorage();
  let activeCommands = 0, commandAttributionUnknown = false;
  const commandContext = () => {
    const operation = invocation.getStore();
    if (!operation || commandAttributionUnknown) return undefined;
    operation.observed = true;
    return operation;
  };
  // One bounded category snapshot in the existing facts/completion publication.
  // Descriptor-only reads: no arguments, tokens, prose, paths or callbacks.
  const own = (value, key) => value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
  const project = (stage, details, refusalCategory = 'none', operation) => {
    verifierObservation = undefined;
    try {
      const status = own(details, 'status'), terminal = own(details, 'terminalOutcome');
      const origin = own(operation, 'origin'), action = own(operation, 'action');
      const kind = own(own(details, 'checkpoint'), 'kind') ?? own(own(details, 'checkpointState'), 'kind');
      // Separate lossy diagnostic, never consulted by dispatch. Only an actual
      // terminal verifier result can carry producer facts; host failures cannot.
      try { if (stage === 'observe' && refusalCategory === 'none' && status === 'terminal' && kind === 'verifier') {
        const producer = ['command', 'tool'].includes(origin) && (actions.has(action) || action === 'run')
          ? own(details, 'verifierObservation') : undefined;
        const record = exactObservationRecord(producer, ['reason', 'reviewerCreation', 'decisionInputs']);
        const reason = record?.reason?.value, creation = record?.reviewerCreation?.value;
        const decisionInputs = verifierDecisionRecord(record?.decisionInputs?.value);
        verifierObservation = {
          reason: ['pass', 'verdict_rejected', 'workspace_integrity', 'resource_closure', 'role_recovery'].includes(reason) ? reason : 'unknown',
          reviewerCreation: ['not_requested', 'released_unknown', 'root_observed'].includes(creation) ? creation : 'unknown',
          ...(decisionInputs ? { decisionInputs } : {}),
        };
      } } catch { verifierObservation = undefined; }
      dispatchObservation = {
        origin: ['command', 'tool'].includes(origin) ? origin : 'unknown',
        action: actions.has(action) || action === 'run' ? action : 'unknown', stage: ['guard', 'execute', 'observe'].includes(stage) ? stage : 'execute',
        returnedStatus: details === undefined ? 'not_returned' : ['pass', 'fail', 'error', 'incomplete', 'cancelled', 'paused', 'blocked_infrastructure', 'terminal', 'awaiting_supervisor', 'plan_checkpoint'].includes(status) ? status : 'unknown',
        terminalOutcome: ['pass', 'fail', 'accepted_with_reason', 'cancelled'].includes(terminal) ? terminal : 'none',
        checkpointKind: ['plan', 'executor', 'verifier'].includes(kind) ? kind : 'none',
        eligible: currentEligible, refusalCategory: ['none', 'guard_refused', 'execution_threw', 'tool_is_error', 'run_identity_mismatch', 'host_refused'].includes(refusalCategory) ? refusalCategory : 'host_refused',
      };
    } catch { dispatchObservation = undefined; verifierObservation = undefined; /* Never retain a stale category or change dispatch/errors. */ }
  };
  const outcome = details => {
    if (!details || typeof details !== 'object') return 'missing';
    if (['pass', 'fail', 'error', 'incomplete', 'cancelled', 'paused', 'blocked_infrastructure'].includes(details.status)) return details.status;
    if (details.status === 'terminal') return ['pass', 'fail', 'accepted_with_reason', 'cancelled'].includes(details.terminalOutcome) ? details.terminalOutcome : 'unknown';
    return ['awaiting_supervisor', 'plan_checkpoint'].includes(details.status) ? 'awaiting_supervisor' : 'unknown';
  };
  const eligible = details => details && validId(details.runId) && details.runId === runId &&
    ['awaiting_supervisor', 'plan_checkpoint'].includes(details.status) && validId(details.checkpoint?.id) &&
    ['plan', 'executor', 'verifier'].includes(details.checkpoint?.kind) &&
    Array.isArray(details.allowedNextActions) && details.allowedNextActions.some(a => ['continue', 'accept', 'pause', 'cancel'].includes(a));
  const observe = (details, operation = commandContext()) => {
    // The actual returned result is private authority, not its sanitized disk mirror.
    if (initial === undefined) {
      initial = details ?? null;
      if (!continuing && validId(details?.runId)) runId = details.runId;
    }
    if (details?.runId && details.runId !== runId) { supervisionOpen = false; currentEligible = false; latest = { status: 'error' }; project('observe', details, 'run_identity_mismatch', operation); return; }
    // Inspect omits checkpoint but identifies the saved checkpoint. Retain only
    // the already-validated identity, never old actions or closed authority.
    if (supervisionOpen && eligible(latest) && details?.checkpoint === undefined &&
      details?.runId === runId && details.status === latest.status &&
      details.checkpointState?.kind === latest.checkpoint.kind &&
      typeof latest.savedArtifacts?.checkpoint === 'string' && latest.savedArtifacts.checkpoint.length > 0 &&
      details.savedArtifacts?.checkpoint === latest.savedArtifacts.checkpoint) {
      details = { ...details, checkpoint: latest.checkpoint };
    }
    latest = details ?? null;
    currentEligible = Boolean(eligible(latest));
    if (!currentEligible) supervisionOpen = false;
    currentEligible = supervisionOpen && currentEligible;
    project('observe', details, 'none', operation);
  };
  const refuse = (category = 'host_refused', details, stage = 'execute', operation) => {
    supervisionOpen = false; currentEligible = false;
    latest = { status: 'error' };
    if (initial === undefined) initial = latest;
    project(stage, details, category, operation);
  };
  const guard = (params, operation) => {
    if (!params || Object.keys(params).some(k => !['action', 'runId', 'approvalToken', 'reason'].includes(k))) return refused();
    const action = params.action ?? 'run'; // omitted action is also a new dispatch
    operation.action = actions.has(action) || action === 'run' ? action : 'unknown';
    if (!actions.has(action) || !validId(runId) || params.runId !== runId) return refused();
    if (action !== 'inspect' && (!supervisionOpen || !eligible(latest) || !latest.allowedNextActions.includes(action))) return refused();
  };
  const extensionsOverride = loaded => ({ ...loaded, extensions: loaded.extensions.map(extension => {
    const commands = new Map(extension.commands), tools = new Map(extension.tools);
    const registered = commands.get('orchestrate');
    if (registered) commands.set('orchestrate', { ...registered, handler: async (args, ctx) => {
      const operation = { origin: 'command', action: 'unknown' };
      if (activeCommands) commandAttributionUnknown = true;
      try {
        if (!initialUsed && args === command.slice('/orchestrate '.length)) { initialUsed = true; operation.action = 'run'; }
        else guard(commandParams(args), operation);
      } catch (error) { project('guard', undefined, 'guard_refused', operation); throw error; }
      project('execute', undefined, 'none', operation);
      activeCommands++;
      try { return await invocation.run(operation, () => registered.handler(args, ctx)); }
      catch (error) { refuse('execution_threw', undefined, 'execute', operation); throw error; }
      finally {
        activeCommands--;
        if (!operation.observed) commandAttributionUnknown = true;
      }
    } });
    const tool = tools.get('orchestrate');
    if (tool) tools.set('orchestrate', { ...tool, definition: { ...tool.definition, execute: async (...args) => {
      const operation = { origin: 'tool', action: 'unknown' };
      if (activeCommands) commandAttributionUnknown = true;
      try { guard(args[1], operation); }
      catch (error) { project('guard', undefined, 'guard_refused', operation); throw error; }
      project('execute', undefined, 'none', operation);
      try {
        const result = await tool.definition.execute(...args);
        if (!result?.isError) observe(result?.details, operation);
        else {
          refuse('tool_is_error', undefined, 'observe', operation);
          // Observation-only extraction must not evaluate a details accessor or
          // turn the original returned error object into a thrown exception.
          try { project('observe', own(result, 'details'), 'tool_is_error', operation); }
          catch { dispatchObservation = undefined; verifierObservation = undefined; }
        }
        return result;
      } catch (error) { refuse('execution_threw', undefined, 'execute', operation); throw error; }
    } } });
    return { ...extension, commands, tools };
  }) });
  return {
    extensionsOverride, observe, refuse,
    // Commands already queue checkpoint wake-ups. Consume those inputs so only
    // the host's explicitly bound supervisor prompt starts a model turn.
    extension: pi => pi.on('input', event => event.source === 'extension' ? { action: 'handled' } : undefined),
    shouldSupervise: () => initialUsed && supervisionOpen && eligible(latest),
    facts: () => ({ runId, initialOutcome: outcome(initial), orchestrationOutcome: outcome(latest),
      ...(dispatchObservation ? { dispatchObservation: { ...dispatchObservation } } : {}),
      ...(verifierObservation ? { verifierObservation: { reason: verifierObservation.reason, reviewerCreation: verifierObservation.reviewerCreation, ...(verifierObservation.decisionInputs ? { decisionInputs: verifierDecisionRecord(verifierObservation.decisionInputs) } : {}) } } : {}) }),
  };
}
