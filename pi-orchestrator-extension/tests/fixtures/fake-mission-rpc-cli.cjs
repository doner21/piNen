#!/usr/bin/env node
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// The same fixture protocol serves finite CLI use and deterministic in-process I/O.
// Deliberately pending turns/idle corruption are released by explicit test barriers.
function createFakeRpc({ argv, env, cwd, pid, send, raw, end, controls = {} }) {
  const arg = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv[i + 1]; };
  const provider = arg('--provider', 'fake'), model = arg('--model', 'fake-model'), thinkingLevel = arg('--thinking', 'off');
  if (env.FAKE_RPC_ARGV_FILE) fs.writeFileSync(env.FAKE_RPC_ARGV_FILE, JSON.stringify(argv));
  if (env.FAKE_RPC_ENV_FILE) fs.writeFileSync(env.FAKE_RPC_ENV_FILE, JSON.stringify(env));
  if (env.FAKE_RPC_REJECT_PROVIDER === provider) { end(23); return { handle() {}, eof() {} }; }
  if ((env.FAKE_RPC_HANG_PROMPT || env.FAKE_RPC_IGNORE_EOF || env.FAKE_RPC_MALFORMED_IDLE_MS || env.FAKE_RPC_GRANDCHILD_PID_FILE) && !controls.simulated) {
    throw Error('RPC_FIXTURE_REQUIRES_DETERMINISTIC_TRANSPORT');
  }
  const sessionDir = path.resolve(arg('--session-dir', cwd));
  fs.mkdirSync(sessionDir, { recursive: true });
  const sessionFile = path.resolve(arg('--session', path.join(sessionDir, `fake-${crypto.randomUUID()}.jsonl`)));
  let header;
  const existing = fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, 'utf8') : '';
  if (existing) header = JSON.parse(existing.split('\n', 1)[0]);
  else {
    header = { type: 'session', version: 3, id: crypto.randomUUID(), timestamp: new Date().toISOString(), cwd };
    fs.writeFileSync(sessionFile, JSON.stringify(header) + '\n');
  }
  const entries = () => fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean).slice(1).map(JSON.parse);
  let tokens = entries().reduce((n, entry) => n + (entry.message?.usage?.totalTokens || 0), 0);
  let streaming = false, sequence = entries().length;
  function append(message) {
    const previous = entries();
    const entry = { type: 'message', id: crypto.createHash('sha256').update(`${pid}:${++sequence}`).digest('hex').slice(0, 8),
      parentId: previous.at(-1)?.id ?? null, timestamp: new Date().toISOString(), message };
    fs.appendFileSync(sessionFile, JSON.stringify(entry) + '\n');
    return entry;
  }
  const response = (command, success, data, error) => send({ id: command.id, type: 'response', command: command.type, success, ...(success ? { data } : { error }) });
  function settle(aborted = false) {
    if (!streaming) return;
    streaming = false;
    const stopReason = aborted ? 'aborted' : env.FAKE_RPC_ASSISTANT_ERROR ? 'error' : 'stop';
    const assistant = { role: 'assistant', content: [{ type: 'text', text: aborted ? 'ABORTED' : 'FAKE_RPC_OK' }], api: 'fake', provider, model,
      usage: { input: 80, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason, ...(stopReason === 'error' ? { errorMessage: 'fake provider failure' } : {}), timestamp: Date.now() };
    tokens += 120;
    append(assistant);
    send({ type: 'message_end', message: assistant });
    send({ type: 'agent_end', messages: [assistant], willRetry: false });
    send({ type: 'agent_settled' });
  }
  function handle(command) {
    if (!command || typeof command.type !== 'string' || typeof command.id !== 'string') throw Error('invalid RPC command');
    if (command.type === 'get_state') {
      response(command, true, { model: { provider, id: model }, thinkingLevel, isStreaming: streaming, isCompacting: false,
        sessionFile: env.FAKE_RPC_REPORT_MISSING_SESSION ? path.join(sessionDir, 'reported-but-missing.jsonl') : sessionFile,
        sessionId: header.id, messageCount: entries().length, pendingMessageCount: 0 });
    } else if (command.type === 'get_entries') {
      const all = entries(), index = command.since ? all.findIndex(entry => entry.id === command.since) : -1;
      if (command.since && index < 0) return response(command, false, undefined, 'unknown cursor');
      response(command, true, { entries: command.since ? all.slice(index + 1) : all, leafId: all.at(-1)?.id ?? null });
    } else if (command.type === 'get_session_stats') {
      response(command, true, { sessionFile, sessionId: header.id, totalMessages: entries().length, tokens: { total: tokens }, cost: 0 });
    } else if (command.type === 'prompt') {
      if (streaming) return response(command, false, undefined, 'already streaming');
      streaming = true;
      append({ role: 'user', content: command.message, timestamp: Date.now() });
      response(command, true, undefined);
      if (env.FAKE_RPC_MALFORMED_ON_PROMPT) { raw('{malformed rpc frame\n'); return; }
      if (env.FAKE_RPC_TORN_FRAME_ON_PROMPT) { raw(JSON.stringify({ type: 'agent_start' })); end(31); return; }
      send({ type: 'agent_start' });
      const toolName = env.FAKE_RPC_TOOL_NAME || 'read';
      send({ type: 'tool_execution_start', toolCallId: 'fake-tool-1', toolName, args: { path: 'fixture' } });
      send({ type: 'tool_execution_end', toolCallId: 'fake-tool-1', toolName, result: { content: [] }, isError: false });
      if (controls.onPrompt) controls.onPrompt({ settle });
      else if (!env.FAKE_RPC_HANG_PROMPT) settle();
    } else if (command.type === 'abort') {
      response(command, true, undefined);
      settle(true);
    } else response(command, false, undefined, `unsupported command ${command.type}`);
  }
  controls.idleCorruption = () => raw('{malformed idle rpc frame\n');
  return { handle, eof() { if (!env.FAKE_RPC_IGNORE_EOF) end(0); }, settle };
}
module.exports = { createFakeRpc };

if (require.main === module) {
  let closed = false, buffer = '';
  const rpc = createFakeRpc({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd(), pid: process.pid,
    send: value => process.stdout.write(JSON.stringify(value) + '\n'), raw: value => process.stdout.write(value),
    end: code => { closed = true; process.exitCode = code; process.stdin.pause(); } });
  if (!closed) {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => {
      buffer += chunk;
      for (;;) {
        const i = buffer.indexOf('\n');
        if (i < 0) break;
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
        if (!closed) rpc.handle(JSON.parse(line));
      }
    });
    process.stdin.on('end', () => rpc.eof());
  }
}
