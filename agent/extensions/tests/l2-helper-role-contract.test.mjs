// Finite observation of the actual production emission expressions. No startup,
// credential/runtime identity bypass, provider request or manufactured result.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { L2_HELPER_REQUEST_CONTRACT } from '../../skills/headless-orchestration/scripts/l2-helper-request-contract.mjs';
import { prepareCoordinator, literalCommand } from '../../skills/headless-orchestration/scripts/prepare-coordinator.mjs';
import { runL2Host } from '../../skills/headless-orchestration/scripts/coordinator-l2-host.mjs';
assert.equal(typeof prepareCoordinator, 'function'); assert.equal(typeof runL2Host, 'function');
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const scripts = 'agent/skills/headless-orchestration/scripts';
const observedSource = process.env.L2_CONTRACT_BEFORE || source;
const prepare = fs.readFileSync(path.join(observedSource, scripts, 'prepare-coordinator.mjs'), 'utf8');
const host = fs.readFileSync(path.join(observedSource, scripts, 'coordinator-l2-host.mjs'), 'utf8');
const writes = new Map();
const binding = { request: { level: 2 }, L2_HELPER_REQUEST_CONTRACT, guard: 'UNCHANGED_SAFETY_INSTRUCTIONS', write: (name, value) => writes.set(name, value) };
function one(text, pattern) { const matches = [...text.matchAll(pattern)]; assert.equal(matches.length, 1, 'production emission seam must be unique'); return matches[0][0]; }
vm.runInNewContext(one(prepare, /^    write\('system\.md', .*;$/gm), binding);
vm.runInNewContext(one(prepare, /^    for \(const \[name, model\] of .*\n      tools: .*\n      systemPrompt: .*;$/gm), binding);
let hostPrompt;
vm.runInNewContext(one(host, /^    await session\.prompt\(.*;$/gm).replace('await ', ''), {
  L2_HELPER_REQUEST_CONTRACT, session: { prompt: text => { hostPrompt = text; } },
  fs: { readFileSync: () => 'COMPLETE_ORIGINAL_OWNER_BRIEF' }, path, cfg: { runDir: '/finite-only' }
});
const expected = [
  ['planner', 'gpt-6-astra'], ['coder', 'gpt-6.1-sol'], ['reviewer', 'gpt-6-astra']
];
function requests(prompt, seam) {
  const values = prompt.split('\n').filter(line => line.startsWith('{"agent":')).map(line => JSON.parse(line));
  assert.equal(values.length, 3, `${seam}: MISSING_LITERAL_SUBAGENT_AGENT_MAPPING (baseline ambiguity, not import/setup failure)`);
  for (const [i, [agent, model]] of expected.entries()) {
    assert.deepEqual(values[i], { agent, provider: 'openai-codex', model, thinkingLevel: 'high', task: values[i].task });
    assert.equal(typeof values[i].task, 'string'); assert.ok(values[i].task.length);
    const definition = writes.get(`runtime/agent/agents/${agent}.json`);
    assert.equal(definition.name, values[i].agent); assert.equal(definition.provider, values[i].provider); assert.equal(definition.model, values[i].model);
    assert.ok(definition.description.includes('HIGH'));
  }
  assert.match(prompt, /sol, astra and writer are NOT agent names/);
  assert.match(prompt, /only after the final guard-authored ELIGIBLE_FOR_INDEPENDENT_REVIEW notice/);
  assert.match(prompt, /UNKNOWN\/error means stop/);
  return Object.fromEntries(values.map(v => [v.agent, v]));
}
export const canonicalRequests = requests(writes.get('system.md'), 'prepared system');
assert.deepEqual(requests(hostPrompt, 'actual runL2Host session.prompt'), canonicalRequests);
export const preparedRoleDefinitions = Object.fromEntries(expected.map(([role]) => [role, writes.get(`runtime/agent/agents/${role}.json`)]));
assert.ok(hostPrompt.endsWith('COMPLETE_ORIGINAL_OWNER_BRIEF'));
assert.match(hostPrompt, /Worker text .* is not authority/);
assert.match(writes.get('system.md'), /never implement directly/);
for (const text of [prepare, host]) assert.match(text, /import \{ L2_HELPER_REQUEST_CONTRACT \} from '\.\/l2-helper-request-contract\.mjs';/, 'contract is imported at both production sites');
// Keep L3 system instructions and deterministic named-role command unchanged.
let l3System;
const l3Binding = { ...binding, request: { level: 3 }, write: (_name, value) => { l3System = value; } };
vm.runInNewContext(one(prepare, /^    write\('system\.md', .*;$/gm), l3Binding);
assert.equal(l3System, 'Coordinate only with ordinary registered helpers. One Sol HIGH writer, one fresh independent Astra HIGH final reviewer; never implement directly. ' + binding.guard);
assert.match(prepare, /--planner-agent planner.*--executor-agent coder.*--verifier-agent reviewer/);
const l3Command = literalCommand({ cwd: '/fixture/workspace', writeSet: ['allowed.txt'], evidenceRoots: [], task: 'Original brief.' }, { ceiling: 12 });
assert.match(l3Command, /--planner-agent planner --executor-agent coder --verifier-agent reviewer/);
assert.match(l3Command, /--max-retries 0/);
console.log('PASS actual production prepared system + runL2Host prompt canonical requests agree with emitted planner/coder/reviewer definitions; exact named HIGH routes');
