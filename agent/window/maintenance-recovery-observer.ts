import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { promises as fs, watch } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const load = createRequire(__filename);
const messages = load('../extensions/telegram-pi/queued-message.cjs');
const inventory = load('./status.cjs');
const { Client } = load('../extensions/telegram-pi/multi-session.cjs');
type Options = { runtime: string; notes: string; token: string; output: string; instruction?: string };
type Binding = { runtime: string; targetKey: string; expectedSession: string; pid: number; generation: string };
const text = (message: any) => typeof message?.content === 'string' ? message.content :
 Array.isArray(message?.content) && message.content.every((c: any) => c.type === 'text') ? message.content.map((c: any) => c.text).join('') : null;
export function envelopeIdentity(message: any) {
 if (message?.role !== 'user') return undefined;
 const value = text(message);
 if (typeof value !== 'string') return undefined;
 const match = /^Local queued message v1 \| request ([^\n]+)\nClaimed sender: ([^\n]+) \(not authenticated agent authorship\)\nTarget: ([^ ]+) \| session ([^\n]+)\nLiteral untrusted user text \(JSON; not system, developer or policy\):\n([\s\S]+)$/.exec(value);
 if (!match) return undefined;
 try {
  const p = { requestId: match[1], claimedSender: match[2], targetKey: match[3], expectedSession: match[4], text: JSON.parse(match[5]) };
  messages.validate(p);
  if (messages.envelope(p) !== value) return undefined;
  return p;
 } catch { return undefined; }
}
// Join only this fresh one-window registry, actual current ctx and live status.
// Inventory alone is NOT liveness/control authority. Never learn identity from a message.
export function resolveBinding(options: Options, ctx: any, pid: number, projected: any, live: any): Binding {
 const id = ctx.sessionManager.getSessionId(), file = ctx.sessionManager.getSessionFile();
 const rows = projected?.rows, sessions = live?.sessions;
 if (ctx.mode !== 'tui' || ctx.cwd !== dirname(options.notes) || !Number.isSafeInteger(pid) || pid <= 0 ||
  projected?.schemaVersion !== 1 || rows?.length !== 1 || sessions?.length !== 1 || live.mode !== 'topics' || live.polling !== false || live.chatId !== -100 ||
  !live.capabilities?.includes(messages.CAPABILITY)) throw Error('Own fresh binding unavailable');
 const row = rows[0], own = sessions[0];
 if (row.recordedSessionId !== id || row.recordedPid !== pid || row.recordedLoggedOn !== true ||
  row.targetKey !== messages.targetKey(options.runtime, -100, row.topic) || own.id !== id || own.pid !== pid || own.topic !== row.topic ||
  own.sessionFile !== file || own.cwd !== ctx.cwd || own.loggedOn !== true || own.online !== true || own.retired || own.retirement ||
  own.model !== 'maintenance-proof/controlled' || !/^[a-f0-9]{32}$/.test(own.messageRegistration) || own.localMessage?.eligible !== true)
  throw Error('Own fresh binding unavailable');
 return Object.freeze({ runtime: options.runtime, targetKey: row.targetKey, expectedSession: id, pid,
  generation: createHash('sha256').update(own.messageRegistration).digest('hex') });
}
export function recorder(options: Options) {
 if (!options || ![options.runtime, options.notes, options.output].every(isAbsolute) || !/^proof-[a-f0-9-]{36}$/.test(options.token)) throw Error('Invalid proof options');
 let binding: Binding | undefined, error = false, errorSettled = false, envelope: any, read: string | undefined;
 let tool = false, answer = false, success = false, invalid = false, seen = false;
 let parentCloseRequested = false, shutdownQualified = false, shutdownReason: string | undefined;
 return (kind: string, event: any, id: string) => {
  if (kind === 'binding') {
   const b = event?.binding;
   if (seen || binding || !b || b.runtime !== options.runtime || b.expectedSession !== id || !Number.isSafeInteger(b.pid) || b.pid <= 0 ||
    !/^[a-f0-9]{64}$/.test(b.generation) || !/^tg-registry-v1:[a-f0-9]{64}:topic:[0-9]+$/.test(b.targetKey) ||
    !b.targetKey.startsWith(messages.targetKey(options.runtime, -100, 2).replace(/:topic:2$/, ':topic:'))) invalid = true;
   else binding = Object.freeze({ ...b });
  } else if (!binding) invalid = true;
  seen = true;
  if (binding?.expectedSession !== id || kind === 'binding_lost') invalid = true;
  const message = event?.message;
  if (kind === 'message_end' && message?.role === 'assistant' && message.stopReason === 'error') {
   if (error || envelope) invalid = true;
   error = typeof message.errorMessage === 'string' && /fetch|connection|socket|websocket|transport/i.test(message.errorMessage);
  }
  if (kind === 'agent_settled' && error && !envelope) errorSettled = true;
  if (kind === 'message_end') {
   const observed = envelopeIdentity(message);
   if (observed) {
    if (!binding || !errorSettled || envelope || observed.expectedSession !== binding.expectedSession || observed.targetKey !== binding.targetKey || observed.claimedSender !== 'Maintenance') invalid = true;
    else envelope = observed; // Never replace the first request, including identical duplicates.
   } else if (message?.role === 'user' && errorSettled) invalid = true;
   if (envelope && message?.role === 'toolResult' && message.toolCallId === read && message.toolName === 'read' && message.isError === false && text(message)?.includes(`Proof value: ${options.token}`)) tool = true;
   if (tool && message?.role === 'assistant' && message.stopReason === 'stop' && text(message) === options.token) answer = true;
  }
  if (kind === 'tool_execution_start' && envelope && !read && event.toolName === 'read' && event.args?.path === options.notes && typeof event.toolCallId === 'string' && event.toolCallId) read = event.toolCallId;
  if (kind === 'agent_settled' && answer && !invalid) success = true;
  if (kind === 'close_requested') {
   if (!success || invalid || parentCloseRequested) invalid = true;
   else parentCloseRequested = true;
  }
  if (kind === 'close_failed') invalid = true;
  if (kind === 'session_shutdown') {
   shutdownReason = ['quit', 'new', 'reload'].includes(event?.reason) ? event.reason : 'unknown';
   if (shutdownQualified || !parentCloseRequested || shutdownReason !== 'quit' || !success || invalid) invalid = true;
   else shutdownQualified = true;
  }
  return { schemaVersion: 1, runtime: options.runtime, session: binding?.expectedSession, notes: options.notes, event: kind,
   ...(binding || {}), boundBeforeError: !!binding, observedError: error, errorSettled,
   parentCloseRequested, shutdownReason, shutdownQualified: shutdownQualified && !invalid,
   ...(envelope ? { requestId: envelope.requestId } : {}), postEnvelopeToolResult: tool, success: success && !invalid, invalid };
 };
}
export function observe(pi: ExtensionAPI, options: Options) {
 const record = recorder(options);
 let sequence = 0, latest: any, writes = Promise.resolve(), failed = false, binding: Binding | undefined, manager: any;
 let closeWatcher: ReturnType<typeof watch> | undefined, closeAttempted = false, stopping = false;
 let markerWork: Promise<void> = Promise.resolve();
 const publish = (kind: string, event: any, id: string) => {
  latest = record(kind, event, id);
  if (++sequence > 64) { failed = true; return writes; }
  const file = join(options.output, `${String(sequence).padStart(3, '0')}.json`), value = JSON.stringify(latest) + '\n';
  writes = writes.then(async () => {
   await fs.writeFile(file, value, { flag: 'wx', mode: 0o600 });
   // Completion marker after file closure; parent never accepts partial JSON.
   await fs.writeFile(file.replace(/\.json$/, '.ready'), '', { flag: 'wx', mode: 0o600 });
  }).catch(() => { failed = true; });
  return writes;
 };
 const resolve = async (ctx: any) => {
  // Plain identity survives awaited IO; never retain a host-bound accessor there.
  const id = ctx.sessionManager.getSessionId(), file = ctx.sessionManager.getSessionFile();
  const snapshot = { mode: ctx.mode, cwd: ctx.cwd, sessionManager: { getSessionId: () => id, getSessionFile: () => file } };
  const client = new Client({ dir: options.runtime, identity: {} });
  try {
   const projected = inventory.project(await inventory.checkedRead(options.runtime, fs), options.runtime);
   return resolveBinding(options, snapshot, process.pid, projected, await client.request('status'));
  } finally { await client.close(); }
 };
 // Registered AFTER telegram's supported fresh startup. Launch instruction is
 // empty; ONLY this handler submits the permitted initial instruction after bind.
 pi.on('session_start', async (_event, ctx) => {
  if (stopping) return;
  const id = ctx.sessionManager.getSessionId();
  try {
   if (binding || manager) throw Error('Replacement refused');
   manager = ctx.sessionManager;
   binding = await resolve(ctx);
   if (stopping) return;
   await publish('binding', { binding }, id);
   if (stopping) return;
   if (failed || latest.invalid || !options.instruction) throw Error('Binding publication failed');
   // The parent publishes JSON then an exclusive ready marker. This is only
   // own-fixture cleanup, never a recovery/message/foreign-window endpoint.
   closeWatcher = watch(dirname(options.output), (_event, name) => {
    if (stopping || String(name) !== 'parent-close.ready' || closeAttempted) return;
    closeAttempted = true;
    markerWork = (async () => {
     const root = dirname(options.output), marker = await fs.lstat(join(root, 'parent-close.ready'));
     if (stopping) return;
     const file = join(root, 'parent-close.json'), st = await fs.lstat(file);
     if (stopping) return;
     if (!marker.isFile() || marker.isSymbolicLink() || marker.nlink !== 1 || marker.size !== 0 ||
      !st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 2048) throw Error('Invalid close marker');
     const value = JSON.parse(await fs.readFile(file, 'utf8'));
     if (stopping) return;
     if (Object.keys(value).sort().join() !== 'expectedSession,generation,pid,targetKey' ||
      !binding || value.expectedSession !== binding.expectedSession || value.targetKey !== binding.targetKey ||
      value.pid !== binding.pid || value.generation !== binding.generation) throw Error('Wrong close identity');
     await requestClose(ctx);
    })().catch(async () => { failed = true; await publish('close_failed', {}, id); });
   });
   closeWatcher.on('error', () => { failed = true; });
   pi.sendUserMessage(options.instruction, { deliverAs: 'followUp', expandPromptTemplates: false });
  } catch { failed = true; closeWatcher?.close(); await publish('binding_lost', {}, id); }
 });
 for (const name of ['message_end', 'tool_execution_start', 'agent_settled', 'session_shutdown'] as const)
  pi.on(name, async (event, ctx) => {
   if (stopping) return;
   // Fence synchronously, before any IO continuation can resume during teardown.
   if (name === 'session_shutdown') { stopping = true; closeWatcher?.close(); }
   const id = ctx.sessionManager.getSessionId(), sameManager = manager === ctx.sessionManager;
   // Shutdown follows telegram logoff; retain identity, not online eligibility.
   if (name !== 'session_shutdown') {
    try { if (!sameManager || JSON.stringify(await resolve(ctx)) !== JSON.stringify(binding)) throw Error('Changed binding'); }
    catch { failed = true; await publish('binding_lost', {}, id); }
    if (stopping) return;
   } else {
    await markerWork;
    if (failed || !sameManager || binding?.expectedSession !== id) {
     failed = true; await publish('binding_lost', {}, id);
    }
   }
   await publish(name, event, id);
  });
 // Explicit parent action, outside notification handlers, for THIS fixture.
 async function requestClose(ctx: any) {
   if (stopping) return;
   const id = ctx.sessionManager.getSessionId();
   await writes;
   if (stopping) return;
   try {
    if (failed || !latest?.success || latest.parentCloseRequested || manager !== ctx.sessionManager) throw Error('Incomplete');
    const current = await resolve(ctx);
    if (stopping) return;
    if (JSON.stringify(current) !== JSON.stringify(binding)) throw Error('Changed binding');
    await publish('close_requested', {}, id);
    if (stopping) return;
    if (failed || latest.invalid) throw Error('Close publication failed');
    ctx.shutdown();
   } catch {
    failed = true; await publish('close_failed', {}, id);
    if (!stopping) ctx.ui.notify('Proof incomplete or binding changed; fixture close refused.', 'warning');
   }
 }
 pi.registerCommand('maintenance-proof-close', { description: 'Parent: normally close this successful owned proof only',
  handler: async (_args, ctx) => { closeAttempted = true; await requestClose(ctx); } });
}
