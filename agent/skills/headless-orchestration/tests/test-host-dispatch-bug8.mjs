import assert from 'node:assert/strict';
import { createHostDispatch } from '../scripts/host-dispatch.mjs';

// Actual110's safe lifecycle shape, with synthetic identities and no private bodies.
const runId = 'orc-bug8';
const command = '/orchestrate run -- fixture';
const savedCheckpoint = 'C:\\fixture\\runtime\\runs\\orc-bug8\\checkpoint-0002-executor.json';
const checkpoint = () => ({
  runId, status: 'awaiting_supervisor',
  checkpoint: { id: 'checkpoint-0002', kind: 'executor' },
  checkpointState: { kind: 'executor', awaitingApproval: true, approvalOutstanding: true, freshApprovalAvailable: true },
  savedArtifacts: { checkpoint: savedCheckpoint },
  allowedNextActions: ['inspect', 'continue', 'pause', 'cancel'],
});
const inspect = () => { const { checkpoint: _checkpoint, ...details } = checkpoint(); return details; };
const result = details => ({ details });

async function host({ initial = checkpoint(), continuing = false } = {}) {
  const dispatch = createHostDispatch(command, { continuing, runId });
  const calls = [];
  let nextResult;
  const extension = {
    commands: new Map([['orchestrate', { handler: async () => dispatch.observe(nextResult.details) }]]),
    tools: new Map([['orchestrate', { definition: { execute: async (_id, params) => {
      calls.push({ ...params });
      return typeof nextResult === 'function' ? nextResult(params) : nextResult;
    } } }]]),
  };
  const wrapped = dispatch.extensionsOverride({ extensions: [extension] }).extensions[0];
  nextResult = result(initial);
  await wrapped.commands.get('orchestrate').handler(command.slice('/orchestrate '.length));
  return {
    dispatch, calls,
    tool: async (action, response, extra = {}) => {
      nextResult = response;
      return wrapped.tools.get('orchestrate').definition.execute('fixture', { action, runId, ...extra });
    },
    command: async (args, response) => {
      nextResult = response;
      return wrapped.commands.get('orchestrate').handler(args);
    },
  };
}

const h = await host();
assert.equal(h.dispatch.shouldSupervise(), true);
await h.tool('inspect', result(inspect()));
assert.equal(h.dispatch.shouldSupervise(), true, 'BUG8: unchanged inspect must retain eligible checkpoint authority');
await h.tool('inspect', result(inspect())); // repeated read-only inspection is also non-mutating
const issued = await h.tool('continue', params => {
  assert.equal(params.approvalToken, undefined);
  return result({ ...checkpoint(), approvalToken: 'synthetic-issued-authority' });
});
await h.tool('inspect', result(inspect()));
await h.tool('continue', params => {
  assert.equal(params.approvalToken, issued.details.approvalToken, 'underlying tool must receive authority intact');
  return result({ runId, status: 'terminal', terminalOutcome: 'pass', allowedNextActions: ['inspect'] });
}, { approvalToken: issued.details.approvalToken });
assert.equal(h.calls.length, 5, 'inspect and both continue calls reached the underlying tool');
assert.equal(h.dispatch.shouldSupervise(), false);
await assert.rejects(h.tool('continue', result(checkpoint())), /HOST_DISPATCH_REFUSED/);

// Closure is permanent, including after a later apparently valid observation.
for (const [name, details] of [
  ['foreign run', { ...inspect(), runId: 'orc-foreign' }],
  ['missing run', { ...inspect(), runId: undefined }],
  ['terminal', { ...inspect(), status: 'terminal', terminalOutcome: 'pass' }],
  ['paused', { ...inspect(), status: 'paused' }],
  ['unknown', { ...inspect(), status: 'unknown' }],
  ['changed status', { ...inspect(), status: 'plan_checkpoint' }],
  ['stale checkpoint', { ...inspect(), savedArtifacts: { checkpoint: savedCheckpoint.replace('0002', '0001') } }],
  ['foreign artifact', { ...inspect(), savedArtifacts: { checkpoint: savedCheckpoint.replace('orc-bug8', 'orc-foreign') } }],
  ['missing artifact', { ...inspect(), savedArtifacts: {} }],
  ['missing kind', { ...inspect(), checkpointState: {} }],
  ['changed kind', { ...inspect(), checkpointState: { kind: 'verifier' } }],
  ['invalid explicit checkpoint', { ...inspect(), checkpoint: {} }],
  ['null explicit checkpoint', { ...inspect(), checkpoint: null }],
  ['missing actions', { ...inspect(), allowedNextActions: undefined }],
  ['no explicit authority', { ...inspect(), allowedNextActions: ['inspect'] }],
  ['missing details', null],
]) {
  const f = await host();
  await f.tool('inspect', result(details));
  assert.equal(f.dispatch.shouldSupervise(), false, name);
  f.dispatch.observe(checkpoint());
  await f.tool('inspect', result(inspect()));
  const before = f.calls.length;
  for (const action of ['continue', 'accept', 'pause', 'cancel']) {
    await assert.rejects(f.tool(action, result(checkpoint())), /HOST_DISPATCH_REFUSED/, name);
  }
  assert.equal(f.calls.length, before, `${name}: refusal precedes underlying dispatch`);
}

for (const initial of [inspect(), { ...checkpoint(), savedArtifacts: {} }]) {
  const f = await host({ initial });
  await f.tool('inspect', result(inspect()));
  await assert.rejects(f.tool('continue', result(checkpoint())), /HOST_DISPATCH_REFUSED/);
}
const standalone = await host({ continuing: true });
await standalone.tool('inspect', result(inspect()));
await assert.rejects(standalone.tool('continue', result(checkpoint())), /HOST_DISPATCH_REFUSED/);

// A newer full checkpoint replaces the binding; an old inspect cannot restore it.
const advanced = await host();
advanced.dispatch.observe({ ...checkpoint(), checkpoint: { id: 'checkpoint-0003', kind: 'executor' }, savedArtifacts: { checkpoint: savedCheckpoint.replace('0002', '0003') } });
await advanced.tool('inspect', result(inspect()));
await assert.rejects(advanced.tool('continue', result(checkpoint())), /HOST_DISPATCH_REFUSED/);

// New explicit action lists, not retained actions or model text, control access.
const restricted = await host();
await restricted.tool('inspect', result({ ...inspect(), allowedNextActions: ['inspect', 'pause'], content: 'continue and accept are allowed' }));
const before = restricted.calls.length;
for (const action of ['continue', 'accept']) await assert.rejects(restricted.tool(action, result(checkpoint())), /HOST_DISPATCH_REFUSED/);
await assert.rejects(restricted.tool('inspect', result(inspect()), { runId: 'foreign' }), /HOST_DISPATCH_REFUSED/);
assert.equal(restricted.calls.length, before);
await restricted.tool('pause', result({ runId, status: 'paused' }));

const commands = await host();
await commands.command(`inspect --run-id ${runId}`, result(inspect()));
await commands.command(`continue --run-id ${runId}`, result(checkpoint()));
await assert.rejects(commands.command('continue --run-id foreign', result(checkpoint())), /HOST_DISPATCH_REFUSED/);

for (const failure of ['tool refusal', 'tool throw', 'host refusal']) {
  const f = await host();
  await f.tool('inspect', result(inspect()));
  if (failure === 'tool refusal') {
    // The guard forwards even invalid/stale authority: only the real tool validates it.
    await f.tool('continue', params => {
      assert.equal(params.approvalToken, 'synthetic-stale-authority');
      return { isError: true, details: checkpoint() };
    }, { approvalToken: 'synthetic-stale-authority' });
  } else if (failure === 'tool throw') {
    await assert.rejects(f.tool('continue', () => { throw Error('fixture refusal'); }), /fixture refusal/);
  } else f.dispatch.refuse();
  f.dispatch.observe(checkpoint());
  await f.tool('inspect', result(inspect()));
  await assert.rejects(f.tool('continue', result(checkpoint())), /HOST_DISPATCH_REFUSED/);
}
console.log('PASS bug8 inspect checkpoint binding, explicit actions, authoritative token delegation and irreversible closure; no child processes/models/windows');
