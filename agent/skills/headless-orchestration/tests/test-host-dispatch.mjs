import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runHost, checkpoint, assertNoPrivate, sentinels } from './fixtures/headless-sdk.mjs';

const pass = await runHost();
assert.equal(pass.initialDispatches, 1);
assert.equal(pass.supervisorCalls, 0, 'POST_TERMINAL_SUPERVISOR_CALLED');
assert.equal(pass.read('completion.json').orchestrationOutcome, 'pass');
assert.equal(pass.read('completion.json').sdkSettled, true);
assert.equal(pass.read('completion.json').finalState, 'incomplete', 'SDK report completeness is separate from actual PASS');
for (const args of [{ action: 'run' }, { resume: 'orc-fixture' }, { action: 'continue', runId: 'orc-fixture' }]) await assert.rejects(pass.tool(args), /HOST_DISPATCH_REFUSED/);
await assert.rejects(pass.command('run -- duplicate'), /HOST_DISPATCH_REFUSED/);
assert.equal(pass.initialDispatches, 1);
for (const [result, outcome] of [[{ status: 'fail' }, 'fail'], [{ status: 'error' }, 'error'], [{ status: 'incomplete' }, 'incomplete'], [{ status: 'mystery' }, 'unknown'], [null, 'missing'], [{ status: 'terminal', terminalOutcome: 'accepted_with_reason' }, 'accepted_with_reason']]) {
  const f = await runHost({ result });
  assert.equal(f.initialDispatches, 1); assert.equal(f.supervisorCalls, 0);
  assert.equal(f.read('completion.json').orchestrationOutcome, outcome);
  assert(fs.readFileSync(path.join(f.base, 'report.md'), 'utf8').includes(`Orchestration outcome: ${outcome}.`));
  assertNoPrivate(f);
}
const supervised = await runHost({ result: checkpoint(), onSupervisor: async f => {
  const before = f.operations.length;
  for (const args of [{}, { action: 'run' }, { resume: 'orc-fixture' }, { action: 'resume', runId: 'orc-fixture' }, { action: 'continue', runId: 'foreign' }, { action: 'inspect' }, { action: 'continue', runId: 'orc-fixture', task: 'new task' }]) await assert.rejects(f.tool(args), /HOST_DISPATCH_REFUSED/);
  for (const args of ['run -- duplicate', 'resume orc-fixture', 'inspect --run-id foreign', 'continue --run-id orc-fixture --resume old', '--action run -- duplicate']) await assert.rejects(f.command(args), /HOST_DISPATCH_REFUSED/);
  assert.equal(f.operations.length, before, 'REFUSAL_MUST_PRECEDE_DISPATCH');
  await f.tool({ action: 'inspect', runId: 'orc-fixture' });
  const approval = await f.tool({ action: 'continue', runId: 'orc-fixture' }); // original tool owns issuance
  assert.equal(approval.details.approvalToken, sentinels[0]);
  await f.tool({ action: 'continue', runId: 'orc-fixture', approvalToken: approval.details.approvalToken });
  assert.equal(f.operations.at(-1).approvalToken, sentinels[0], 'AUTHORITY_MUST_REACH_ORIGINAL_TOOL_INTACT');
  await f.command('inspect --run-id orc-fixture');
  await f.command('continue --run-id orc-fixture --approval-token fresh-fixture');
  assert.deepEqual(await f.extensionInput(), { action: 'handled' }, 'COMMAND_WAKE_MUST_NOT_DUPLICATE_HOST_SUPERVISION');
} });
assert.equal(supervised.initialDispatches, 1); assert.equal(supervised.supervisorCalls, 1);
assert.equal(supervised.read('completion.json').orchestrationOutcome, 'awaiting_supervisor');
for (const action of ['accept', 'pause']) {
  const f = await runHost({ result: checkpoint('verifier', ['inspect', action]), onSupervisor: async f => {
    await f.tool({ action, runId: 'orc-fixture', approvalToken: 'fresh-fixture', ...(action === 'accept' ? { reason: 'Eligible settled result' } : {}) });
  } });
  assert.equal(f.operations[1].action, action);
  assert.equal(f.read('completion.json').orchestrationOutcome, action === 'accept' ? 'accepted_with_reason' : 'paused');
  await assert.rejects(f.tool({ action: 'continue', runId: 'orc-fixture' }), /HOST_DISPATCH_REFUSED/);
}
for (const stop of ['stop', 'length', 'error', 'aborted', 'unknown']) {
  const f = await runHost({ result: checkpoint(), stop });
  assert.equal(f.read('completion.json').stopCategory, stop);
  assert.equal(f.read('completion.json').finalState, stop === 'stop' ? 'reported' : 'incomplete');
  assertNoPrivate(f);
}
for (const text of ['', '   ']) {
  const f = await runHost({ result: checkpoint(), text });
  assert.equal(f.read('completion.json').reportPresent, false); assert.equal(f.read('completion.json').finalState, 'incomplete');
}
const errorCategory = await runHost({ result: checkpoint(), stop: 'error', assistantError: 'error' });
assert.equal(errorCategory.read('completion.json').stopCategory, 'error', 'PRIVATE_TEXT_CANNOT_DESTROY_SAFE_ENUM_FACTS');
const failed = await runHost({ dispatchError: true });
assert.equal(failed.initialDispatches, 1); assert.equal(failed.supervisorCalls, 0); assert(failed.read('failed.json')); assertNoPrivate(failed);
const refused = await runHost({ dispatchError: true, swallowCommandError: true });
assert.equal(refused.initialDispatches, 1);
assert.equal(refused.supervisorCalls, 0, 'INITIAL_COMMAND_REFUSAL_MUST_NOT_START_UNBOUND_RESEARCH');
assert.equal(refused.read('completion.json').initialOutcome, 'error', 'swallowed SDK command refusal is a setup failure, not missing progress');
assert.equal(refused.read('completion.json').orchestrationOutcome, 'error');
assertNoPrivate(refused);
const standalone = await runHost({ continuing: true, result: checkpoint() });
assert.equal(standalone.initialDispatches, 0); assert.equal(standalone.supervisorCalls, 0, 'STANDALONE_CONTINUATION_MUST_NOT_TAKE_OWNERSHIP');
assertNoPrivate(supervised); assertNoPrivate(pass);
console.log('PASS actual host terminal dispatch and guarded SDK tool/command boundaries; eligible same-run supervision retained; no processes/models/windows');
