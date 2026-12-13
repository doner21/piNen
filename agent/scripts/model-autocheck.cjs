'use strict';
// Read-only catalogue planner and an explicit, scratch-only account probe.
const { readFile, writeFile, mkdtemp, rm } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const { isDeepStrictEqual } = require('node:util');
const path = require('node:path');
const PROVIDER = 'openai-codex';
const SOURCE = 'https://pi.dev/api/models/providers/openai-codex';
const API = 'openai-codex-responses';
const BASE = 'https://chatgpt.com/backend-api';
const LIMIT = 1024 * 1024;
const MAX_SMOKES = 4;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const idShape = /^[a-z0-9][a-z0-9._:-]{0,99}$/;
const target = id => {
  const m = /^gpt-([1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2}))*(?:-[a-z0-9]+)*$/.exec(id);
  return m !== null && Number(m[1]) >= 6;
};
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const fail = code => { throw Error(code); };
const decode = (bytes, code) => {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail(code); }
};

function modelIndex(rows, code) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 2048) fail(code);
  const index = new Map();
  for (const row of rows) {
    if (!record(row) || typeof row.id !== 'string' || !idShape.test(row.id) || index.has(row.id)) fail(code);
    index.set(row.id, row);
  }
  return index;
}

function catalogueIndex(payload) {
  // Pi accepts arrays, a models array wrapper, or an object of model rows.
  const bad = 'CATALOGUE_SCHEMA';
  let rows = payload;
  if (record(payload)) {
    if (Object.hasOwn(payload, 'models')) rows = payload.models;
    else rows = Object.entries(payload).map(([key, row]) => row?.id === key ? row : fail(bad));
  }
  const index = modelIndex(rows, bad);
  if (rows.some(row => Object.hasOwn(row, 'provider') && row.provider !== PROVIDER)) fail(bad);
  return index;
}

// Project only the installed Pi's reviewed Codex configuration shapes. Never
// accept headers, provider credentials, fallbacks, arbitrary maps, or URLs.
const uint = x => Number.isSafeInteger(x) && x > 0;
const price = x => Number.isFinite(x) && x >= 0;
const boolean = x => typeof x === 'boolean';
const levels = ['off','minimal','low','medium','high','xhigh','max'];
const rates = Object.fromEntries(['input','output','cacheRead','cacheWrite'].map(k => [k, checked(price)]));
const compatFlags = ['supportsOpenAIGrammarTools','supportsAdditionalTools','supportsToolSearch',
  'supportsMidConvoSystemMessages','supportsMidConvoEffort'];
function project(x, spec, required = []) {
  if (!record(x) || Object.keys(x).some(k => !Object.hasOwn(spec, k)) || required.some(k => !Object.hasOwn(x, k))) {
    fail('CATALOGUE_MODEL_METADATA');
  }
  return Object.fromEntries(Object.keys(spec).filter(k => Object.hasOwn(x, k)).map(k => [k, spec[k](x[k])]));
}
function checked(predicate) { return x => predicate(x) ? x : fail('CATALOGUE_MODEL_METADATA'); }
const fields = (spec, required) => x => project(x, spec, required);
const limits = fields({ maxRequestBytes: checked(uint), images: fields({ maxPerMessage: checked(uint), maxPerRequest: checked(uint),
  resize: fields({ maxWidth: checked(uint), maxHeight: checked(uint), maxBytes: checked(uint), jpegQuality: checked(x => uint(x) && x <= 100) }) }) });
function definition(row) {
  try {
    const r = project(row, {
      id: checked(x => typeof x === 'string' && idShape.test(x) && target(x)),
      provider: checked(x => x === PROVIDER), type: checked(x => x === 'chat'),
      name: checked(x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._+()/-]{0,95}$/.test(x)),
      api: checked(x => x === API), baseUrl: checked(x => x === BASE), reasoning: checked(boolean),
      input: checked(x => Array.isArray(x) && x.includes('text') && x.length <= 2 &&
        x.every(k => k === 'text' || k === 'image') && new Set(x).size === x.length),
      contextWindow: checked(uint), maxTokens: checked(uint),
      cost: fields({ ...rates, tiers: x => {
        if (!Array.isArray(x) || x.length > 32) fail('CATALOGUE_MODEL_METADATA');
        return x.map((tier, i) => project(tier, { inputTokensAbove: checked(n => uint(n) && (!i || n > x[i - 1].inputTokensAbove)),
          ...rates }, ['inputTokensAbove', ...Object.keys(rates)]));
      } }, Object.keys(rates)),
      thinkingLevelMap: fields(Object.fromEntries(levels.map(k => [k, checked(x => x === null || x === 'none' || levels.includes(x))]))),
      inputLimits: limits, compat: fields(Object.fromEntries(compatFlags.map(k => [k, checked(boolean)]))),
    }, ['id','name','api','baseUrl','reasoning','input','contextWindow','maxTokens','cost']);
    if (r.maxTokens > r.contextWindow || (r.inputLimits?.images && !r.input.includes('image'))) return undefined;
    const { provider, type, ...config } = r; // provider is the enclosing key; type is a catalogue annotation.
    return { ...config, input: r.input.includes('image') ? ['text', 'image'] : ['text'] };
  } catch { return undefined; }
}

function inspect(original, payload) {
  const models = decode(original, 'MODEL_LIST_JSON');
  const codex = models?.providers?.[PROVIDER];
  if (!record(codex) || Object.keys(codex).some(key => key !== 'models')) fail('MODEL_LIST_SCHEMA');
  const existing = modelIndex(codex.models, 'MODEL_LIST_SCHEMA');
  const offered = catalogueIndex(payload);
  const additions = [], invalid = [];
  for (const id of [...offered.keys()].filter(id => target(id) && !existing.has(id)).sort()) {
    const add = definition(offered.get(id));
    if (add) additions.push(add);
    else invalid.push(id);
  }
  const missing = [...existing.keys()].filter(id => target(id) && !offered.has(id)).sort();
  // Public absence is an independent alert; it never removes or reroutes an
  // existing model or blocks a separately verified batch of additions.
  const status = invalid.length ? 'review' : additions.length ? 'smoke-required' : 'no-change';
  return { plan: { status, missing, invalid, add: additions.map(x => x.id) }, codex, models, additions };
}

function planCatalogue(original, payload) { return inspect(original, payload).plan; }

// Insert only at the conventional end of the Codex array. The parse check
// also catches a renamed or nested lookalike rather than rewriting the file.
function appendModels(before, models, codex, additions) {
  const text = before.toString('utf8');
  const hits = [...text.matchAll(/^    "openai-codex": \{\r?\n      "models": \[[\s\S]*?((\r?\n)      \]\r?\n    \})/gm)];
  if (hits.length !== 1) fail('MODEL_LIST_LAYOUT');
  const [hit] = hits;
  const index = hit.index + hit[0].length - hit[1].length;
  const eol = hit[2];
  const insert = additions.map(add => JSON.stringify(add, null, 2).split('\n').map(line => `        ${line}`).join(eol));
  const bytes = Buffer.from(text.slice(0, index) + ',' + eol + insert.join(',' + eol) + text.slice(index));
  codex.models.push(...additions);
  if (!isDeepStrictEqual(decode(bytes, 'MODEL_LIST_LAYOUT'), models)) fail('MODEL_LIST_LAYOUT');
  return bytes;
}

// Candidate bytes are returned only after *all* exact-model smokes pass. No live writes here.
async function stageCandidate(original, payload, smoke) {
  const before = Buffer.from(original);
  const { plan, codex, models, additions } = inspect(before, payload);
  if (plan.status !== 'smoke-required') return { ...plan, bytes: before };
  if (additions.length > MAX_SMOKES) fail('SMOKE_BATCH_LIMIT');
  const bytes = appendModels(before, models, codex, additions);
  for (const add of additions) {
    const expected = nonce();
    let proof;
    try { proof = await smoke({ definition: structuredClone(add), provider: PROVIDER, expected }); }
    catch (error) { fail(`${error instanceof ProbeError ? error.message : 'SMOKE_ERROR'}:${add.id}`); }
    if (proof?.provider !== PROVIDER || proof.model !== add.id || proof.stopReason !== 'stop' || proof.text !== expected) {
      fail(`SMOKE_UNCONFIRMED:${add.id}`);
    }
  }
  return { ...plan, status: 'staged', bytes, previous: before, receipt: {
    baseSha256: digest(before), candidateSha256: digest(bytes), definitions: additions,
  } };
}

// Rehearsal byte fence, not a file lock or machine-quiet proof. Callers get
// bytes, never an implicit write. The CLI does not expose a live writer.
function replacement(current, stage, direction) {
  const { status, bytes, previous, receipt } = stage;
  if (status !== 'staged' || !Buffer.isBuffer(bytes) || !Buffer.isBuffer(previous) ||
      receipt?.baseSha256 !== digest(previous) || receipt.candidateSha256 !== digest(bytes)) fail('MODEL_STAGE_INVALID');
  if (direction !== 'apply' && direction !== 'rollback') fail('MODEL_STAGE_DIRECTION');
  const from = direction === 'apply' ? previous : bytes;
  if (!from.equals(current)) fail(`MODEL_LIST_CHANGED:${direction}`);
  return Buffer.from(direction === 'apply' ? bytes : previous);
}

async function readPublicCatalogue(fetcher = fetch) {
  let response;
  try {
    response = await fetcher(SOURCE, { headers: { accept: 'application/json' }, redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(7500) });
  } catch { fail('CATALOGUE_FETCH'); }
  if (response.status !== 200) fail(`CATALOGUE_HTTP_${response.status}`);
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !response.body) {
    fail('CATALOGUE_CONTENT_TYPE');
  }
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > LIMIT) break;
      chunks.push(chunk);
    }
  } catch { fail('CATALOGUE_BODY'); }
  if (length > LIMIT) fail('CATALOGUE_SIZE');
  return decode(Buffer.concat(chunks), 'CATALOGUE_JSON');
}

class ProbeError extends Error {}
const nonce = () => `MODEL-CHECK-${randomUUID()}`;

// One owned Node child, with a single deadline including startup and shutdown.
// No stdout/stderr or provider error bodies escape the verifier.
function rpcProbe(cli, args, cwd, env, add, expected, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    const send = (type, extra) => child.stdin.write(JSON.stringify({ id: type, type, ...extra }) + '\n');
    let state = 'select', started = false, accepted = false, ended = false, settled = false, proof, error;
    let remainder = Buffer.alloc(0), total = 0;
    const abort = code => {
      if (error) return;
      error = code;
      child.stdin.destroy();
      child.kill();
    };
    const timer = setTimeout(() => abort('SMOKE_TIMEOUT'), timeoutMs);
    const ready = () => {
      if (settled && accepted) { state = 'closing'; child.stdin.end(); }
    };
    function message(e) {
      if (!record(e) || typeof e.type !== 'string') return abort('SMOKE_PROTOCOL');
      if (e.type === 'extension_error') return abort('SMOKE_EXTENSION');
      if (e.type === 'extension_ui_request') {
        // The loaded router emits cosmetic status on startup/model selection.
        // No dialogs or arbitrary extension requests are allowed in this run.
        if (e.method === 'setStatus' && e.statusKey === 'model-router') return;
        return abort('SMOKE_EXTENSION_UI');
      }
      if (/^(?:auto_retry_|summarization_retry_|compaction_|tool_execution_)/.test(e.type)) return abort('SMOKE_UNEXPECTED_WORK');
      if (e.type === 'response') {
        if (state === 'select' && e.id === 'set_model' && e.command === 'set_model') {
          const selected = e.data;
          if (e.success !== true) return abort('SMOKE_SELECTION_REFUSED');
          if (selected?.provider !== PROVIDER || Object.keys(add).some(k => !isDeepStrictEqual(add[k], selected[k]))) {
            return abort('SMOKE_WRONG_DEFINITION');
          }
          state = 'prompt';
          send('prompt', { message: `Reply with exactly ${expected}.` });
        } else if (state === 'prompt' && !accepted && e.id === 'prompt' && e.command === 'prompt' && e.success === true) {
          accepted = true; ready();
        } else abort('SMOKE_RPC_RESPONSE');
        return;
      }
      if (e.type === 'agent_start') {
        if (state !== 'prompt' || started) return abort('SMOKE_UNEXPECTED_WORK');
        started = true;
      } else if (e.type === 'message_end' && e.message?.role === 'assistant') {
        const m = e.message;
        if (!started || ended || proof || state !== 'prompt') return abort('SMOKE_UNEXPECTED_WORK');
        if (m.provider !== PROVIDER || m.model !== add.id) return abort('SMOKE_WRONG_MODEL');
        if (m.stopReason !== 'stop') return abort(m.stopReason === 'error' ? 'SMOKE_ASSISTANT_ERROR' : 'SMOKE_NONSTOP');
        if (!Array.isArray(m.content) || m.content.some(b => !record(b) || !['text','thinking'].includes(b.type))) return abort('SMOKE_UNEXPECTED_CONTENT');
        const text = m.content.filter(b => b.type === 'text');
        if (text.length !== 1 || text[0].text !== expected) return abort('SMOKE_WRONG_REPLY');
        proof = { provider: m.provider, model: m.model, stopReason: m.stopReason, text: expected };
      } else if (e.type === 'agent_end') {
        if (!proof || ended || e.willRetry !== false) return abort('SMOKE_AGENT_END');
        ended = true;
      } else if (e.type === 'agent_settled') {
        if (!ended || settled || state !== 'prompt') return abort('SMOKE_NOT_SETTLED');
        settled = true; ready();
      }
    }
    child.once('spawn', () => { if (!error) send('set_model', { provider: PROVIDER, modelId: add.id }); });
    child.once('error', () => abort('SMOKE_PROCESS'));
    child.stdin.on('error', () => abort('SMOKE_PIPE'));
    child.stderr.resume();
    child.stdout.on('data', chunk => {
      total += chunk.length;
      if (total > LIMIT) return abort('SMOKE_OUTPUT_LIMIT');
      if (error) return;
      remainder = Buffer.concat([remainder, chunk]);
      for (let end; (end = remainder.indexOf(10)) !== -1 && !error;) {
        const raw = remainder.subarray(0, end);
        remainder = remainder.subarray(end + 1);
        try { message(decode(raw, 'SMOKE_PROTOCOL')); } catch { abort('SMOKE_PROTOCOL'); }
      }
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (error || state !== 'closing' || remainder.length || code !== 0 || signal) reject(new ProbeError(error ?? 'SMOKE_EXIT'));
      else resolve(proof);
    });
  });
}

async function smokeInstalled({ definition: input, provider, expected }, { environment = process.env, timeoutMs = 60_000 } = {}) {
  const add = definition(input);
  if (!add || provider !== PROVIDER || !/^MODEL-CHECK-[0-9a-f-]{36}$/.test(expected)) throw new ProbeError('SMOKE_INPUT');
  const cli = environment.PI_CLI_PATH, sharedLogin = environment.PI_SHARED_LOGIN_DIR;
  if (!cli || !path.isAbsolute(cli) || !sharedLogin || !path.isAbsolute(sharedLogin)) throw new ProbeError('SMOKE_LOCAL_BINDING');
  const dir = await mkdtemp(path.join(tmpdir(), 'pinen-model-smoke-')).catch(() => { throw new ProbeError('SMOKE_SCRATCH'); });
  try {
    await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ defaultProvider: PROVIDER, defaultModel: add.id,
      defaultThinkingLevel: 'off', defaultProjectTrust: 'never', enableAnalytics: false, cacheWarming: 'off',
      compaction: { enabled: false }, retry: { enabled: false, maxRetries: 0, provider: { timeoutMs: 40_000, maxRetries: 0 } } }), { flag: 'wx' });
    await writeFile(path.join(dir, 'models.json'), JSON.stringify({ providers: { [PROVIDER]: { models: [add] } } }), { flag: 'wx' });
    const env = { PI_CODING_AGENT_DIR: dir, PI_SHARED_LOGIN_DIR: sharedLogin };
    for (const k of ['PATH','SystemRoot','WINDIR','LOCALAPPDATA','APPDATA','USERPROFILE','HOME','COMSPEC','TEMP','TMP']) {
      if (environment[k]) env[k] = environment[k];
    }
    const args = ['--offline','--mode','rpc','--no-session','--no-context-files','--no-prompt-templates','--no-skills','--no-themes',
      '--no-extensions','--no-tools','--no-approve','-e',path.resolve(__dirname, '../extensions/model-router.ts')];
    return await rpcProbe(cli, args, dir, env, add, expected, timeoutMs);
  } catch (error) {
    if (error instanceof ProbeError) throw error;
    throw new ProbeError('SMOKE_SCRATCH');
  } finally { await rm(dir, { force: true, recursive: true }).catch(() => { throw new ProbeError('SMOKE_SCRATCH_CLEANUP'); }); }
}

async function runCheck(mode, id, original, payload, smoke = smokeInstalled) {
  const { plan, additions } = inspect(original, payload);
  let report = plan;
  if (mode === '--probe') {
    const candidate = additions.find(x => x.id === id);
    if (!candidate) fail('SMOKE_NOT_VALIDATED_ADDITION');
    await smoke({ definition: candidate, provider: PROVIDER, expected: nonce() });
    report = { ...plan, status: 'account-smoke-passed', provider: PROVIDER, model: id };
  } else if (mode === '--stage') {
    try {
      const { status, receipt } = await stageCandidate(original, payload, smoke);
      report = { ...plan, status, ...(receipt ? { receipt } : {}) };
    } catch (error) {
      return { exit: 1, report: { ...plan, status: 'failed', error: error.message } };
    }
  } else if (mode !== '--observe') fail('MODEL_CHECK_MODE');
  const needsAttention = report.missing.length || !['no-change','account-smoke-passed','staged'].includes(report.status);
  return { exit: needsAttention ? 2 : 0, report };
}

if (require.main === module) {
  (async () => {
    const [mode, id, ...extra] = process.argv.slice(2);
    if (extra.length || !(['--observe','--stage'].includes(mode) && id === undefined ||
        mode === '--probe' && id && idShape.test(id) && target(id))) {
      fail('USAGE: model-autocheck.cjs --observe | --stage | --probe <new-model-id>');
    }
    const original = await readFile(path.join(__dirname, '..', 'models.json')).catch(() => fail('MODEL_LIST_READ'));
    const { exit, report } = await runCheck(mode, id, original, await readPublicCatalogue());
    console.log(JSON.stringify(report));
    process.exitCode = exit;
  })().catch(e => { console.error(e instanceof ProbeError ? `${e.message}:${process.argv[3]}` : e.message); process.exitCode = 1; });
}
function additionsFromRelease(local, release) {
  const rows = decode(Buffer.from(release), 'RELEASE_LIST_JSON')?.providers?.[PROVIDER]?.models;
  const { plan, codex, models, additions } = inspect(local, rows);
  if (plan.invalid.length) fail('RELEASE_DEFINITION_UNSUPPORTED');
  return { ids: plan.add, bytes: additions.length ? appendModels(local, models, codex, additions) : Buffer.from(local) };
}
module.exports = { planCatalogue, stageCandidate, replacement, readPublicCatalogue, smokeInstalled, runCheck, additionsFromRelease };
