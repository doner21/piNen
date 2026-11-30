'use strict';
(async () => {
  const assert = require('node:assert/strict');
  const { runHost, assertNoPrivate, sentinels, schema, scratch, SessionManager, redactor } = await import('./fixtures/headless-sdk.mjs');
  const f = await runHost({ seed: true });
  const messages = f.manager.buildSessionContext().messages;
  const system = messages.find(m => m.role === 'system');
  assert.equal(typeof system.toolsAdded[0].parameters.properties.approvalToken, 'object', 'AUTHORITATIVE_SCHEMA_CORRUPTED');
  assert.equal(messages.find(m => m.role === 'toolResult').details.approvalToken, sentinels[0], 'APPROVAL_AUTHORITY_CORRUPTED');
  assert.equal(messages.find(m => m.role === 'assistant').opaqueReplay.futureProviderField, sentinels[1], 'OPAQUE_REPLAY_CORRUPTED');
  assert.equal(messages.find(m => m.role === 'assistant').content[0].thinking, sentinels[3]);
  assert.equal(typeof schema.properties.approvalToken, 'object');
  assert.equal(f.original[1].details.approvalToken, sentinels[0], 'LIVE_MESSAGE_MUTATED');
  assert.equal(f.manager.getSessionFile(), undefined);
  assert.equal(f.manager.isPersisted(), false);
  for (const op of [() => f.manager.setSessionFile('diagnostic-only.jsonl'), () => f.manager.newSession({ parentSession: 'diagnostic-only.jsonl' }), () => f.manager.createBranchedSession(f.manager.getLeafId()), () => { f.manager.persist = true; }]) assert.throws(op, undefined, 'MEMORY_ESCAPE_NOT_REFUSED');
  assert.equal(f.manager._setSessionFile, undefined);
  assert.equal(f.manager.constructor, undefined);
  const fs = require('node:fs'), path = require('node:path');
  const { createPrivateContextMirror, createPublicationSanitizer } = require('../scripts/host-context.cjs');
  const branchBase = scratch(), branchContext = createPrivateContextMirror(SessionManager, branchBase, path.join(branchBase, 'mirror.jsonl'), createPublicationSanitizer(redactor.sanitizeWorkerValue));
  const leaf = branchContext.sessionManager.appendMessage({ role: 'user', content: 'Private branch', timestamp: 1 });
  branchContext.sessionManager.branch(leaf);
  branchContext.sessionManager.branchWithSummary(leaf, 'Private branch summary', { opaqueReplay: sentinels[1], approvalToken: sentinels[0] });
  assert.equal(branchContext.sessionManager.getLeafEntry().details.opaqueReplay, sentinels[1]);
  assert.equal(branchContext.sessionManager.getSessionFile(), undefined);
  branchContext.close();
  assertNoPrivate({ base: branchBase, outputs: [] });
  const mirror = fs.readFileSync(path.join(f.base, 'host-diagnostic-only.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(mirror[0].artifactType, 'HOST_DIAGNOSTIC_ONLY');
  assert.equal(mirror[0].replayable, false);
  assert(mirror.every(entry => entry.type !== 'session' && !entry.message), 'DIAGNOSTICS_MUST_NOT_BE_A_REPLAY_TRANSCRIPT');
  assert.equal(f.read('started.json').contextPersistence, 'memory-only');
  assert.equal(f.read('completion.json').transcriptReplay, 'disabled-diagnostic-only');
  assertNoPrivate(f);
  assertNoPrivate(await runHost({ fail: true }));

  const rawFailure = { role: 'assistant', stopReason: 'error', content: [], errorMessage: sentinels[2],
    error: { name: 'APIError', code: 'rate_limit_exceeded', status: 429, message: sentinels[2] }, sdkVersion: '0.87.1',
    diagnostics: [{ type: 'provider_transport_failure', error: { name: 'TypeError', code: 'ECONNRESET', stack: sentinels[2] },
      details: { configuredTransport: 'auto', fallbackTransport: 'sse', eventsEmitted: true, body: sentinels[2], nested: { signature: sentinels[1] } } }] };
  const expected = { schemaVersion: 1, stage: 'assistant_terminal', structuredMetadata: 'present',
    errorName: 'APIError', errorCode: 'rate_limit_exceeded', httpStatus: 429, sdkVersion: '0.87.1', retryExcluded: true,
    diagnostics: [{ type: 'provider_transport_failure', errorName: 'TypeError', errorCode: 'ECONNRESET', configuredTransport: 'auto', fallbackTransport: 'sse', eventsEmitted: true }] };
  const publication = createPublicationSanitizer(redactor.sanitizeWorkerValue);
  publication.learn(rawFailure);
  const safe = redactor.sanitizeWorkerValue({ message: rawFailure }).message;
  assert.deepEqual(safe.failureDiagnostics, expected);
  const forgedPrivate = 'private-forged-metadata-76';
  const forged = { ...expected, errorName: forgedPrivate, errorCode: forgedPrivate, httpStatus: 999, sdkVersion: forgedPrivate,
    body: { nested: forgedPrivate }, diagnostics: [{ type: forgedPrivate, errorName: forgedPrivate, headers: { authorization: sentinels[4] } }] };
  const input = { phaseResult: { terminal: redactor.safeTerminalFacts(rawFailure), failureDiagnostics: expected },
    workerFailures: [{ failureDiagnostics: expected }], message: safe, toolResult: { details: { failureDiagnostics: expected } },
    forged: { failureDiagnostics: forged },
    invalidSchema: { failureDiagnostics: { ...expected, schemaVersion: 2 } },
    invalidStage: { failureDiagnostics: { ...expected, stage: forgedPrivate } },
    diagnostics: rawFailure.diagnostics, opaqueReplay: { failureDiagnostics: expected, private: sentinels[1] },
    echo: [sentinels[2], `nested ${sentinels[1]}`, forgedPrivate, 'TypeError ECONNRESET provider_transport_failure'],
    nested: { text: sentinels[2], error: { nested: sentinels[2] } } };
  const original = JSON.stringify(input);
  const published = publication.value(input);
  for (const facts of [published.phaseResult.failureDiagnostics, published.workerFailures[0].failureDiagnostics, published.message.failureDiagnostics, published.toolResult.details.failureDiagnostics]) assert.deepEqual(facts, expected);
  assert.deepEqual(published.phaseResult.terminal, { stopCategory: 'error', reportPresent: false, finalState: 'incomplete' });
  assert.deepEqual(published.forged.failureDiagnostics, { schemaVersion: 1, stage: 'assistant_terminal', structuredMetadata: 'unavailable', diagnostics: [], retryExcluded: true });
  assert.equal(published.invalidSchema.failureDiagnostics, undefined);
  assert.equal(published.invalidStage.failureDiagnostics, undefined);
  assert.equal(published.diagnostics, '[WITHHELD_PROVIDER_DIAGNOSTIC]');
  assert.equal(published.opaqueReplay, '[WITHHELD]');
  assert(!JSON.stringify(published.echo).includes('TypeError'), 'safe enum exemption must not extend to echoed text');
  assert(!JSON.stringify(published).includes(forgedPrivate), 'forged metadata and its echoes must be withheld');
  for (const sentinel of sentinels) assert(!JSON.stringify(published).includes(sentinel));
  assert.deepEqual(publication.value(published), published, 'repeated publication must retain safe facts');
  assert.equal(JSON.stringify(input), original, 'publication must not mutate private input');

  // Exercise actual host command/tool publication sinks after learning private
  // diagnostics; the real SDK context must retain the untouched raw message.
  const result = { runId: 'orc-fixture', status: 'awaiting_supervisor', checkpoint: { id: 'cp-plan', kind: 'plan' }, allowedNextActions: ['inspect', 'continue', 'pause', 'cancel'],
    workerFailures: [{ failureDiagnostics: expected }], diagnostics: rawFailure.diagnostics, echo: sentinels[2] };
  const host = await runHost({ seed: true, result, stop: 'error', text: '', assistantError: sentinels[2], onSupervisor: async facts => {
    facts.manager.appendMessage(rawFailure);
    await facts.tool({ action: 'inspect', runId: 'orc-fixture' });
  } });
  assert.deepEqual(host.read('command-result.json').workerFailures[0].failureDiagnostics, expected);
  assert.equal(host.read('latest-orchestrate-result.json').details.runId, 'orc-fixture');
  assert.equal(host.read('completion.json').finalState, 'incomplete');
  assert.equal(host.read('completion.json').reportPresent, false);
  const retained = host.manager.buildSessionContext().messages.find(m => m.diagnostics?.[0]?.type === 'provider_transport_failure');
  assert.deepEqual(retained, rawFailure, 'private SDK context remains authoritative and unchanged');
  assert.equal(host.manager.getSessionFile(), undefined);
  assertNoPrivate(host);
  console.log('PASS headless diagnostics: strict revalidation, hostile/nested/echoed metadata, repeated publication, actual command/tool sinks, semantic failure and private SDK context intact');
  console.log('PASS actual host + shipped SessionManager + real orchestrate schema; private replay intact, memory escapes refused, public sinks clean');
})().catch(error => { console.error(error.code === 'ERR_ASSERTION' ? error.message : 'HOST_CONTEXT_SETUP_OR_EXECUTION_FAILED'); process.exitCode = 1; });
