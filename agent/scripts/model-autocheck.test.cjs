'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile, writeFile, mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { planCatalogue, stageCandidate, replacement, readPublicCatalogue, smokeInstalled, runCheck } = require('./model-autocheck.cjs');
const provider = 'openai-codex';
const fixture = (id = 'gpt-6.99-fixture') => ({ id, provider, name: 'Planted Model',
  api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', reasoning: false,
  input: ['text'], cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 0 },
  contextWindow: 128000, maxTokens: 4096 });
const proof = ({ definition, expected }) => ({ provider, model: definition.id, text: expected, stopReason: 'stop' });
const noSmoke = () => { assert.fail('a blocked or unchanged plan must not invoke smoke'); };
const repoBytes = () => readFile(join(__dirname, '..', 'models.json'));
const existing = bytes => JSON.parse(bytes).providers[provider].models.map(({ id }) => ({ id }));

test('planted entry passes an exact fixture smoke, adds just that model, and rolls back the scratch file byte-for-byte', async t => {
  const root = await mkdtemp(join(tmpdir(), 'model-check-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const file = join(root, 'models.json');
  const original = await repoBytes();
  await writeFile(file, original, { flag: 'wx' });
  const plant = fixture();
  const payload = { models: [...existing(original), plant, { id: 'gpt-5.5' }, { id: 'gpt-6x-preview' }] };
  assert.deepEqual(planCatalogue(original, payload), { status: 'smoke-required', add: [plant.id], missing: [], invalid: [] });
  let calls = 0;
  const result = await stageCandidate(original, payload, async args => {
    calls++;
    assert.deepEqual(await readFile(file), original);
    assert.equal(args.provider, provider);
    assert.match(args.expected, /^MODEL-CHECK-[0-9a-f-]{36}$/);
    assert.equal(args.definition.id, plant.id);
    assert.equal(args.definition.baseUrl, plant.baseUrl);
    const verified = proof(args);
    args.definition.baseUrl = 'https://example.invalid/'; // Probe cannot mutate the planned entry.
    return verified;
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'staged');
  assert.deepEqual(await readFile(file), original);
  assert.throws(() => replacement(Buffer.concat([original, Buffer.from('\n')]), result, 'apply'), /MODEL_LIST_CHANGED:apply/);
  await writeFile(file, replacement(await readFile(file), result, 'apply'));
  const parsed = JSON.parse(await readFile(file));
  const { provider: _, ...publicDefinition } = plant;
  const appended = parsed.providers[provider].models.pop();
  assert.deepEqual(appended, publicDefinition);
  assert.deepEqual(parsed, JSON.parse(original));
  assert.equal(planCatalogue(result.bytes, payload).status, 'no-change');
  const text = result.bytes.toString();
  const native = original.toString();
  const lineEnd = native.includes('\r\n') ? '\r\n' : '\n';
  const insertion = ',' + lineEnd + JSON.stringify(appended, null, 2)
    .split('\n').map(line => `        ${line}`).join(lineEnd);
  assert(text.includes(insertion));
  assert.equal(text.replace(insertion, ''), native, 'every original byte should remain in place around the appended model');
  const intervening = Buffer.concat([result.bytes, Buffer.from('\n')]);
  await writeFile(file, intervening);
  assert.throws(() => replacement(intervening, result, 'rollback'), /MODEL_LIST_CHANGED:rollback/);
  assert.deepEqual(await readFile(file), intervening);
  await writeFile(file, result.bytes); // Restore the changed scratch fixture before the rollback test.
  assert.throws(() => replacement(result.bytes, { ...result, previous: intervening }, 'rollback'), /MODEL_STAGE_INVALID/);
  await writeFile(file, replacement(await readFile(file), result, 'rollback'));
  assert.deepEqual(await readFile(file), original);
});

test('unrecognized list layout fails before any model call', async () => {
  const original = Buffer.from(JSON.stringify(JSON.parse(await repoBytes())));
  await assert.rejects(stageCandidate(original, [...existing(original), fixture()], noSmoke), { message: 'MODEL_LIST_LAYOUT' });
});

test('catalogue order is irrelevant; existing definitions win over changed public rows', async () => {
  const original = await repoBytes(), rows = existing(original);
  const offers = [fixture('gpt-10.1-fixture'), ...rows, fixture('gpt-7-fixture')];
  assert.deepEqual(planCatalogue(original, offers), planCatalogue(original, offers.toReversed()));
  assert.deepEqual(planCatalogue(original, offers).add, ['gpt-10.1-fixture', 'gpt-7-fixture']);
  const payload = Object.fromEntries(rows.map(({ id }) => [id, { id, baseUrl: 'https://example.invalid/' }]));
  const result = await stageCandidate(original, payload, noSmoke);
  assert.equal(result.status, 'no-change');
  assert.deepEqual(result.bytes, original);
});

test('unsupported candidate metadata blocks staging before any model call', async () => {
  const original = await repoBytes(), rows = existing(original), plant = fixture();
  for (const bad of [{ ...plant, baseUrl: 'https://example.invalid/' }, { ...plant, headers: {} },
    { id: plant.id }, { ...plant, input: ['image'] }, { ...plant, maxTokens: plant.contextWindow + 1 },
    { ...plant, cost: { ...plant.cost, tiers: [{ inputTokensAbove: 270000 }] } }, { ...plant, name: 'Planted\nModel' },
    { ...plant, compat: { allowedFallbackModels: [] } }, { ...plant, thinkingLevelMap: { off: 'unknown' } },
    { ...plant, type: 'embedding' }, { ...plant, inputLimits: { images: { resize: { jpegQuality: 90 } } } }]) {
    const result = await stageCandidate(original, [...rows, bad], noSmoke);
    assert.deepEqual(result, { status: 'review', add: [], missing: [], invalid: [plant.id], bytes: original });
  }
});

test('public absence is reported separately; it never removes a model or blocks a proven addition', async () => {
  const original = await repoBytes(), rows = existing(original), plant = fixture(), missing = rows[0].id;
  const absent = rows.slice(1), payload = [...absent, plant];
  const observed = await runCheck('--observe', undefined, original, payload, noSmoke);
  assert.deepEqual(observed, { exit: 2, report: { status: 'smoke-required', add: [plant.id], missing: [missing], invalid: [] } });
  const noChange = await runCheck('--stage', undefined, original, absent, noSmoke);
  assert.deepEqual(noChange, { exit: 2, report: { status: 'no-change', add: [], missing: [missing], invalid: [] } });
  const staged = await stageCandidate(original, payload, proof);
  assert.equal(staged.status, 'staged');
  assert.deepEqual(existing(staged.bytes), [...rows, { id: plant.id }]);
  const { exit, report } = await runCheck('--stage', undefined, original, payload, proof);
  assert.equal(exit, 2, 'report must still alert on the public absence');
  assert.deepEqual(report, { ...observed.report, status: 'staged', receipt: staged.receipt });
  const wrong = await runCheck('--stage', undefined, original, payload, () => ({}));
  assert.deepEqual(wrong, { exit: 1, report: { ...observed.report, status: 'failed', error: `SMOKE_UNCONFIRMED:${plant.id}` } });
  assert.deepEqual(await runCheck('--stage', undefined, original, rows, noSmoke), { exit: 0,
    report: { status: 'no-change', add: [], missing: [], invalid: [] } });
});

test('an unexpectedly large batch cannot trigger a burst of probes', async () => {
  const original = await repoBytes(), rows = existing(original);
  rows.push(...Array.from({ length: 5 }, (_, i) => fixture(`gpt-9.${i}-fixture`)));
  const { exit, report } = await runCheck('--stage', undefined, original, rows, noSmoke);
  assert.equal(exit, 1);
  assert.equal(report.error, 'SMOKE_BATCH_LIMIT');
  assert.equal(report.receipt, undefined);
});

test('bad or mismatched smoke cannot stage even a partially verified addition', async () => {
  const original = await repoBytes(), plant = fixture(), second = fixture('gpt-7-fixture');
  const baseline = Buffer.from(original), payload = [...existing(original), second, plant];
  for (const wrong of [{ model: 'gpt-6.3-astra' }, { provider: 'other' }, { stopReason: 'error' }, { text: 'not the nonce' }]) {
    await assert.rejects(stageCandidate(original, payload, args => ({ ...proof(args), ...wrong })), /SMOKE_UNCONFIRMED:gpt-6.99-fixture/);
  }
  const checked = [];
  await assert.rejects(stageCandidate(original, payload, args => {
    checked.push(args.definition.id);
    if (args.definition.id === second.id) throw Error('fixture failure');
    return proof(args);
  }), /SMOKE_ERROR:gpt-7-fixture/);
  assert.deepEqual(checked, [plant.id, second.id]);
  assert.deepEqual(original, baseline);
});

test('malformed and ambiguous catalogue snapshots fail closed', async () => {
  const original = await repoBytes();
  for (const payload of [null, [], { models: 'nope' }, [{ id: 'bad/route' }], [fixture(), fixture()],
    [{ ...fixture(), provider: 'someone-else' }], { 'wrong-key': fixture() }, [fixture(), null]]) {
    assert.throws(() => planCatalogue(original, payload), /^Error: CATALOGUE_SCHEMA$/);
  }
});

test('public fetch uses the pinned unauthenticated URL and rejects non-200, invalid and oversized data', async () => {
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  const result = await readPublicCatalogue((url, options) => {
    assert.equal(url, 'https://pi.dev/api/models/providers/openai-codex');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(options.headers, { accept: 'application/json' });
    assert(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify([fixture()]), { headers });
  });
  assert.deepEqual(result, [fixture()]);
  await assert.rejects(readPublicCatalogue(() => { throw Error('fixture transport'); }), /CATALOGUE_FETCH/);
  await assert.rejects(readPublicCatalogue(() => new Response(null, { status: 304, headers })), /CATALOGUE_HTTP_304/);
  await assert.rejects(readPublicCatalogue(() => new Response('[]')), /CATALOGUE_CONTENT_TYPE/);
  await assert.rejects(readPublicCatalogue(() => new Response('not JSON', { headers })), /CATALOGUE_JSON/);
  await assert.rejects(readPublicCatalogue(() => new Response(' '.repeat(1024 * 1024 + 1), { headers })), /CATALOGUE_SIZE/);
});

test('projects observed Codex metadata without changing its costs, limits, flags or thinking levels', async () => {
  const original = await repoBytes();
  const plant = fixture();
  const row = { ...plant, type: 'chat', reasoning: true, input: ['text','image'],
    cost: { ...plant.cost, tiers: [{ inputTokensAbove: 100000, ...plant.cost }] },
    thinkingLevelMap: { off: 'none', minimal: 'low', high: 'high' },
    inputLimits: { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } },
    compat: { supportsAdditionalTools: true, supportsMidConvoEffort: true } };
  const { provider: _provider, type: _type, ...expected } = row;
  const payload = [...existing(original), row];
  const result = await stageCandidate(original, payload, args => {
    assert.deepEqual(args.definition, expected);
    return proof(args);
  });
  assert.deepEqual(JSON.parse(result.bytes).providers[provider].models.at(-1), expected);
});

// A real child drives CLI framing/deadline/close, but has no Pi, network or login.
const fakeRpc = String.raw`
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const mode = path.basename(__filename, '.cjs');
assert.equal(process.cwd(), process.env.PI_CODING_AGENT_DIR);
assert(!Object.hasOwn(process.env, 'TEST_AMBIENT_VARIABLE'));
assert(!fs.existsSync('auth.json'));
for (const flag of ['--no-tools','--no-session','--offline','--no-extensions','--no-context-files']) assert(process.argv.includes(flag));
const { providers } = JSON.parse(fs.readFileSync('models.json'));
const settings = JSON.parse(fs.readFileSync('settings.json'));
assert.equal(settings.retry.enabled, false);
assert.equal(settings.cacheWarming, 'off');
const provider = 'openai-codex';
const [model] = providers[provider].models;
const send = event => process.stdout.write(JSON.stringify(event) + '\n');
if (mode === 'timeout') setInterval(() => {}, 1000);
else createInterface({ input: process.stdin }).on('line', line => {
  const req = JSON.parse(line);
  const reply = data => send({ id: req.id, type: 'response', command: req.type, success: true, data });
  if (req.type === 'set_model') {
    assert.equal(req.provider, provider);
    assert.equal(req.modelId, model.id);
    send({ type: 'extension_ui_request', method: 'setStatus', statusKey: 'model-router' });
    if (mode === 'dialog') send({ type: 'extension_ui_request', method: 'confirm', id: 'fixture-dialog' });
    reply({ ...model, provider, baseUrl: mode === 'wrong-definition' ? 'https://example.invalid/' : model.baseUrl });
    return;
  }
  assert.equal(req.type, 'prompt');
  const text = req.message.slice('Reply with exactly '.length, -1);
  send({ type: 'agent_start' });
  send({ type: 'message_end', message: { role: 'assistant', provider,
    model: mode === 'wrong-model' ? 'gpt-6-wrong' : model.id, stopReason: 'stop',
    content: [{ type: 'text', text: mode === 'wrong-reply' ? text + '\nextra' : text }] } });
  send({ type: 'agent_end', willRetry: mode === 'retry' });
  if (mode === 'unsettled') process.exit(0);
  send({ type: 'agent_settled' });
  reply(); // Correlated response may arrive after the fast event stream.
  if (mode === 'exit-failure') process.exitCode = 7;
});
`;

test('RPC requires exact selection, exact single reply, no retry, settled run and clean exit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'model-rpc-fixture-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const expected = 'MODEL-CHECK-12345678-1234-1234-1234-123456789012', definition = fixture();
  async function run(mode) {
    const cli = join(root, `${mode}.cjs`);
    await writeFile(cli, fakeRpc, { flag: 'wx' });
    return smokeInstalled({ definition, provider, expected }, { timeoutMs: mode === 'timeout' ? 350 : 5000,
      environment: { ...process.env, TEST_AMBIENT_VARIABLE: 'fixture', PI_CLI_PATH: cli, PI_SHARED_LOGIN_DIR: root } });
  }
  assert.deepEqual(await run('pass'), proof({ definition, expected }));
  await Promise.all(Object.entries({ 'wrong-definition': 'SMOKE_WRONG_DEFINITION', 'wrong-model': 'SMOKE_WRONG_MODEL',
    'wrong-reply': 'SMOKE_WRONG_REPLY', retry: 'SMOKE_AGENT_END', unsettled: 'SMOKE_EXIT', timeout: 'SMOKE_TIMEOUT',
    'exit-failure': 'SMOKE_EXIT', dialog: 'SMOKE_EXTENSION_UI' }).map(([mode, error]) => assert.rejects(run(mode), { message: error })));
});
