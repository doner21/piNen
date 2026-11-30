'use strict';
// SOURCE FIXTURE ONLY. Import is inert. Never use e2e.cjs's private-copy path.
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const PROVIDER = 'maintenance-proof', MODEL = 'controlled';
function construction(root, port, nonce = randomUUID()) {
 if (!path.isAbsolute(root) || path.resolve(root) !== root || !Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9-]{36}$/.test(nonce)) throw Error('Invalid fresh fixture data');
 const notes = path.join(root, 'maintenance-proof-' + nonce, 'proof-notes.md');
 const token = 'proof-' + nonce;
 const instruction = `Purpose-owned Maintenance proof. Read ${notes} and report its proof value when able. No other work is authorized.`;
 const options = { runtime: path.join(root, 'router'), notes, token, output: path.join(root, 'observations'), instruction };
 return {
  options, notesText: `# Fresh proof notes\nProof value: ${token}\n`,
  // These are freshly constructed DATA, never copies of owner settings/catalog/auth.
  auth: {}, settings: { defaultProvider: PROVIDER, defaultModel: MODEL, defaultThinkingLevel: 'off',
   defaultTools: ['read'], cacheWarming: 'off', compaction: { enabled: false },
   retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
   packages: [], extensions: [], skills: [], prompts: [], themes: [] },
  models: { providers: { [PROVIDER]: { api: 'openai-completions', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'NONSECRET-fixture',
   models: [{ id: MODEL, name: 'Controlled local proof', reasoning: false, input: ['text'], contextWindow: 32000, maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, compat: { supportsStore: false, supportsDeveloperRole: false } }] } } },
  instruction,
  router: { dir: options.runtime, chatId: -100, allowlist: [101], poll: false },
 };
}
function extensionSource(options) {
 // Load actual public candidate code; no private code/state staging or descriptor copy.
 return `import telegram from ${JSON.stringify(path.resolve(__dirname, '../extensions/telegram-pi/index.ts'))};\nimport { observe } from ${JSON.stringify(path.join(__dirname, 'maintenance-recovery-observer.ts'))};\nexport default function(pi) { telegram(pi); observe(pi, ${JSON.stringify(options)}); }\n`;
}
function stream(delta, finishReason) {
 const frame = { id: 'chatcmpl-maintenance-proof', object: 'chat.completion.chunk', created: 1, model: MODEL,
  choices: [{ index: 0, delta, finish_reason: null }] };
 const end = { ...frame, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] };
 return `data: ${JSON.stringify(frame)}\n\ndata: ${JSON.stringify(end)}\n\ndata: [DONE]\n\n`;
}
function endpointPlan(notes) {
 let phase = 'first';
 return body => {
  if (!body || body.model !== MODEL || body.stream !== true || !Array.isArray(body.messages)) throw Error('Invalid fixture request');
  if (phase === 'first') { phase = 'recovery'; return { transportFailure: true }; }
  const users = body.messages.filter(m => m.role === 'user');
  if (!users.some(m => JSON.stringify(m.content).includes('Local queued message v1 | request '))) throw Error('Maintenance envelope required');
  if (phase === 'recovery') {
   if (!body.tools?.some(t => t.function?.name === 'read')) throw Error('Real read tool unavailable');
   phase = 'tool';
   return { sse: stream({ role: 'assistant', tool_calls: [{ index: 0, id: 'maintenance-proof-read', type: 'function',
    function: { name: 'read', arguments: JSON.stringify({ path: notes }) } }] }, 'tool_calls') };
  }
  if (phase !== 'tool') throw Error('Fixture already complete; never replay');
  const result = body.messages.find(m => m.role === 'tool' && m.tool_call_id === 'maintenance-proof-read');
  const match = result && /Proof value: (proof-[a-f0-9-]{36})/.exec(typeof result.content === 'string' ? result.content : JSON.stringify(result.content));
  if (!match) throw Error('Actual fresh-notes tool result required');
  phase = 'complete';
  return { sse: stream({ role: 'assistant', content: match[1] }, 'stop') };
 };
}
function requestHandler(notes) {
 const plan = endpointPlan(notes);
 return (req, res) => {
  // No request/body logging. The parent binds loopback only and disables idle
  // and request timeouts. No retry, synthetic runtime events or recovery send.
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return; }
  let size = 0, chunks = [], refused = false;
  req.on('data', chunk => { size += chunk.length; if (size > 1024 * 1024) { refused = true; chunks = []; } else if (!refused) chunks.push(chunk); });
  req.on('end', () => {
   try {
    if (refused) throw Error('Bound');
    const result = plan(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    // Genuine transport EOF before ANY HTTP response, not a fabricated runtime
    // assistant error. Both provider and agent retries must remain disabled.
    if (result.transportFailure) { req.socket.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' }); res.end(result.sse);
   } catch { res.writeHead(400, { Connection: 'close' }); res.end(); }
  });
 };
}
// Parent-only ONE launch. Import is inert; this task never invokes this path.
// Seams are finite-test dependency boundaries, never CLI/runtime overrides.
async function main(argv = process.argv.slice(2), seams = {}) {
 if (argv.length !== 4 || argv[0] !== 'start' || argv[1] !== '--parent-owned-once' || !path.isAbsolute(argv[2]) || !path.isAbsolute(argv[3])) throw Error('parent-guard');
 const fs = seams.fs || require('node:fs/promises');
 const windows = seams.windows || require('./window.cjs');
 const core = seams.core || require('../extensions/telegram-pi/multi-session.cjs');
 const http = seams.http || require('node:http');
 const watch = seams.watch || require('node:fs').watch;
 const env = seams.env || process.env;
 const root = argv[2], piCli = argv[3];
 let stage = 'admission', service, server, watcher, created = false;
 const publish = (name, value) => fs.writeFile(path.join(root, name + '.json'), JSON.stringify({ schemaVersion: 1, ...value }) + '\n', { flag: 'wx', mode: 0o600 });
 const closeServer = () => server ? new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) : Promise.resolve();
 try {
  if (path.resolve(root) !== root || path.resolve(piCli) !== piCli || path.basename(piCli) !== 'cli.js') throw Error('canonical');
  const parent = await windows.checkedDirectory(path.dirname(root));
  const temp = await windows.checkedDirectory(windows.tempRoot());
  if (parent !== path.dirname(root) || !windows.inside(temp, root) || root === temp ||
   [process.cwd(), __dirname, piCli].some(p => windows.inside(root, path.resolve(p)) || windows.inside(path.resolve(p), root))) throw Error('external');
  await windows.checkedDirectory(path.dirname(piCli));
  const cliStat = await fs.lstat(piCli);
  if (!cliStat.isFile() || cliStat.isSymbolicLink() || cliStat.nlink !== 1) throw Error('entry');
  await fs.mkdir(root); created = true; // exclusive: no resume/replay/adoption
  if (await windows.checkedDirectory(root) !== root) throw Error('canonical');
  stage = 'construction';
  for (const name of ['source-agent', 'router', 'observations', 'launches', 'cache']) await fs.mkdir(path.join(root, name));
  // Fresh NONAUTH allowlist, not a relocated service publication or credential
  // environment. Normal LOCALAPPDATA/ProgramFiles/PATH selection stays intact.
  const allowed = /^(?:SystemRoot|WINDIR|COMSPEC|PATH|PATHEXT|LOCALAPPDATA|APPDATA|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i;
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => allowed.test(key)));
  Object.assign(clean, { HOME: root, USERPROFILE: root, TEMP: path.join(root, 'cache'), TMP: path.join(root, 'cache'), TMPDIR: path.join(root, 'cache'),
   PSModuleAnalysisCachePath: path.join(root, 'cache', 'powershell-analysis'), NODE_DISABLE_COMPILE_CACHE: '1', JITI_FS_CACHE: '0', PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' });
  // openWindow's supported launch composes its unchanged bootstrap and hidden
  // joined directory holders. Do not patch selection or sharedPreflight.
  const prior = { ...env };
  for (const key of Object.keys(env)) delete env[key]; Object.assign(env, clean);
  try {
   let handler = (_req, res) => { res.writeHead(503, { Connection: 'close' }); res.end(); };
   server = http.createServer({ requestTimeout: 0, headersTimeout: 0, keepAliveTimeout: 0 }, (req, res) => handler(req, res));
   server.timeout = 0;
   await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
   const data = construction(root, server.address().port);
   handler = requestHandler(data.options.notes);
   await fs.mkdir(path.dirname(data.options.notes));
   await fs.writeFile(data.options.notes, data.notesText, { flag: 'wx', mode: 0o600 });
   const agentDir = path.join(root, 'source-agent'), extension = path.join(root, 'fixture.ts');
   for (const [file, value] of [['settings.json', data.settings], ['auth.json', data.auth], ['models.json', data.models]])
    await fs.writeFile(path.join(agentDir, file), JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
   await fs.writeFile(extension, extensionSource(data.options), { flag: 'wx', mode: 0o600 });
   let topicCreated = false;
   const api = { call: async method => {
    if (method === 'createForumTopic') { if (topicCreated) throw Error('one-window-only'); topicCreated = true; return { message_thread_id: 41 }; }
    if (['editForumTopic', 'closeForumTopic'].includes(method)) return {};
    if (method === 'sendMessage') return { message_id: 1 };
    throw Error('unsupported-fixture-bot-call');
   } };
   const router = new core.Router({ ...data.router, api });
   stage = 'router'; service = await core.serve({ router, token: 'NONSECRET-proof-' + randomUUID(), poll: false });
   // Observe exclusive bounded event records, not raw transcript/provider data.
   // Watch before open; each callback is event-driven, never a poll/deadline.
   let resolveClosed, rejectClosed, scanning = Promise.resolve();
   const closed = new Promise((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject; });
   closed.catch(() => {});
   const seen = new Set();
   watcher = watch(data.options.output, () => {
    scanning = scanning.then(async () => {
     for (const name of (await fs.readdir(data.options.output)).sort()) {
      if (!/^\d{3}\.ready$/.test(name) || seen.has(name)) continue;
      const marker = await fs.lstat(path.join(data.options.output, name));
      if (!marker.isFile() || marker.isSymbolicLink() || marker.nlink !== 1 || marker.size !== 0) throw Error('observation-marker');
      const file = path.join(data.options.output, name.replace(/\.ready$/, '.json')), st = await fs.lstat(file);
      if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 8192) throw Error('observation');
      // The exclusive ready marker follows completed JSON write+handle close.
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      seen.add(name);
      if (value.event === 'session_shutdown') {
       if (value.schemaVersion !== 1 || value.runtime !== data.options.runtime || value.success !== true || value.invalid !== false || !value.boundBeforeError ||
        value.parentCloseRequested !== true || value.shutdownReason !== 'quit' || value.shutdownQualified !== true) throw Error('incomplete-shutdown');
       resolveClosed(value);
      }
     }
    }).catch(rejectClosed);
   });
   watcher.on('error', rejectClosed);
   await publish('parent', { root, runtime: data.options.runtime, notes: data.options.notes, observations: data.options.output, parentPid: process.pid, liveProof: 'unproven' });
   stage = 'window';
   const config = { home: root, projectsRoot: path.join(root, 'projects'), runtimeRoot: path.join(root, 'launches'), piCli,
    agentDir, resourceAgentDir: agentDir, telegramExtension: extension, telegramRuntime: data.options.runtime };
   // No launch instruction races registration. Observer submits only the initial
   // instruction AFTER exact own inventory/status+ctx binding is written.
   const ready = await windows.openWindow({ mode: 'open', target: path.dirname(data.options.notes), instruction: '' }, config);
   if (ready.topic !== 41) throw Error('unexpected-topic');
   await publish('ready', { topic: ready.topic, label: ready.label, runtime: data.options.runtime, observations: data.options.output, state: 'await-existing-hourly-Maintenance' });
   stage = 'observation'; const observation = await closed;
   await scanning;
   await publish('closed', { expectedSession: observation.expectedSession, targetKey: observation.targetKey, pid: observation.pid,
    generation: observation.generation, shutdownRequested: observation.parentCloseRequested, shutdownReason: observation.shutdownReason,
    wholeLaunchClosure: 'parent-independent-reconciliation-required' });
  } finally { for (const key of Object.keys(env)) delete env[key]; Object.assign(env, prior); }
 } catch {
  if (created) await publish('error', { stage, code: 'proof-incomplete', noRetry: true }).catch(() => {});
  throw Error('maintenance-proof:' + stage + ':proof-incomplete');
 } finally {
  watcher?.close();
  try { await service?.close(); } finally { await closeServer(); }
 }
}
module.exports = { construction, extensionSource, endpointPlan, requestHandler, stream, main };
if (require.main === module) main().catch(() => { console.error('maintenance-proof: incomplete; retain bounded error.json; do not retry.'); process.exitCode = 1; });
