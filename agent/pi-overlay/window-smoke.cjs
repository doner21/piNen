'use strict';
// Opt-in Windows smoke. Invoke against a disposable piNen installation. The
// child is a genuine TUI in Windows Terminal; only Bot API and auth are isolated.
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
async function main() {
  if (process.platform !== 'win32' || process.argv.length !== 3) throw Error('Expected the absolute path of a disposable installed agent directory on Windows');
  const agent = await fs.realpath(process.argv[2]);
  const pkg = path.join(agent, 'runtime', 'node_modules', '@earendil-works', 'pi-coding-agent');
  const w = require(path.join(agent, 'window', 'window.cjs'));
  const core = require(path.join(agent, 'extensions', 'telegram-pi', 'multi-session.cjs'));
  const root = await fs.mkdtemp(path.join(await fs.realpath(w.tempRoot()), 'pi-overlay-smoke-'));
  const declaration = path.join(root, 'agent'), local = path.join(root, 'local'), temp = path.join(local, 'Temp'), runtimeRoot = path.join(temp, 'windows'), routerDir = path.join(root, 'topics');
  const projectsRoot = path.join(root, 'projects'), folder = path.join(projectsRoot, 'fixture-project');
  for (const dir of [projectsRoot, folder, declaration, local, temp, runtimeRoot, routerDir]) await fs.mkdir(dir);
  process.env.LOCALAPPDATA = local;
  const configFile = path.join(root, 'window.json');
  const fixture = path.join(root, 'telegram-with-owned-exit.ts');
  const adapter = path.join(agent, 'extensions', 'telegram-pi', 'index.ts');
  const receipt = path.join(root, 'child-shutdown.json');
  const scheduler = path.join(agent, 'extensions', 'agent-scheduler', 'index.ts');
  await fs.writeFile(path.join(declaration, 'settings.json'), JSON.stringify({ defaultProvider: 'openai', defaultModel: 'gpt-4o-mini', packages: [], extensions: [scheduler], quietStartup: true }));
  await fs.writeFile(path.join(declaration, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'offline-smoke-fixture' } }));
  // Use the real installed adapter, then shut down this exact owned test TUI.
  // No prompt or model request is issued, and no real Bot API is used.
  await fs.writeFile(fixture, `import adapter from ${JSON.stringify(adapter)};
import {writeFileSync,readFileSync} from 'node:fs';
const trace = ${JSON.stringify(receipt)};
const emit = row => { let before = {}; try { before = JSON.parse(readFileSync(trace,'utf8')); } catch {} writeFileSync(trace,JSON.stringify({...before,...row})); };
export default function (pi) {
  adapter(pi);
  let timer;
  pi.registerCommand('smoke-refresh', { handler: async (_, ctx) => {
    const result = await ctx.newSession({ refreshRequestId: 'new-1-smoke', withSession: async () => emit({ kickoff: true }) });
    if (result.failure) emit({ failure: result.failure.code, stage: result.failure.stage });
    if (result.cancelled) ctx.shutdown();
  } });
  pi.on('session_start', (evt, ctx) => {
    const commands = pi.getAllTools().map(tool => tool.name);
    const tools = ['agent_compact','context_usage','agent_scheduler'].every(name => commands.includes(name));
    if (evt.reason === 'new') {
      emit({ pid:process.pid, successor:ctx.sessionManager.getSessionFile(), tools });
      timer = setTimeout(() => pi.sendUserMessage('/schedule-agent --target-session current 1s smoke-wake', { expandPromptTemplates:true }), 200);
    } else {
      emit({ pid:process.pid, predecessor:ctx.sessionManager.getSessionFile(), tools });
      timer = setTimeout(() => pi.sendUserMessage('/smoke-refresh', { expandPromptTemplates:true }), 1800);
    }
  });
  pi.on('input', (event, ctx) => {
    if (event.text.startsWith('[Agent Scheduler Wake-Up]') && event.text.includes('smoke-wake')) {
      let seen = 0;
      try { seen = JSON.parse(readFileSync(trace,'utf8')).wakes ?? 0; } catch {}
      emit({ wakes: seen + 1 });
      clearTimeout(timer);
      timer = setTimeout(() => ctx.shutdown(), 300);
      return { action:'handled' }; // proves timer ingress without a provider call
    }
  });
  pi.on('session_shutdown', event => {
    clearTimeout(timer);
    if (event.reason !== 'new') emit({ closed: true });
  });
}
`);
  // Test portable CLI discovery with default configuration, then pin that
  // discovered CLI while using entirely synthetic child configuration.
  process.env.PI_CODING_AGENT_DIR = agent;
  process.env.PI_WINDOW_CONFIG = path.join(root, 'empty-window-config.json');
  await fs.writeFile(process.env.PI_WINDOW_CONFIG, '{}', { flag: 'wx' });
  delete process.env.PI_SHARED_LOGIN_DIR;
  delete process.env.PI_CLI_PATH;
  const { piCli } = await w.loadConfig();
  assert.equal(piCli.toLowerCase(), path.join(pkg, 'dist', 'cli.js').toLowerCase());
  await fs.writeFile(configFile, JSON.stringify({ piCli, home: root, projectsRoot, runtimeRoot, agentDir: declaration, resourceAgentDir: declaration,
    telegramRuntime: routerDir, telegramExtension: fixture }));
  process.env.PI_WINDOW_CONFIG = configFile;
  const calls = [];
  const router = new core.Router({ dir: routerDir, chatId: -100, allowlist: [101], api: { call: async method => {
    calls.push(method); return method === 'createForumTopic' ? { message_thread_id: 42 } : {};
  } } });
  const service = await core.serve({ router, token: 'fixture-' + randomUUID(), poll: false });
  try {
    const { createJiti } = require(require.resolve('jiti', { paths: [pkg] }));
    const jiti = createJiti(__filename, { fsCache: false, alias: { '@earendil-works/pi-coding-agent': path.join(pkg, 'dist', 'index.js'), '@earendil-works/pi-ai': path.join(pkg, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js') } });
    let command, notice;
    const { default: extension } = await jiti.import(path.join(agent, 'extensions', 'window', 'index.ts'));
    extension({ on() {}, registerTool() {}, registerCommand(name, value) { if (name === 'window') command = value; } });
    assert.ok(command?.handler);
    await command.handler(`open "${folder}"`, { ui: { notify(message, level) { notice = { message, level }; } } });
    if (notice?.level === 'warning') {
      const launch = (await fs.readdir(runtimeRoot)).find(x => x.startsWith('launch-'));
      if (launch) {
        const ready = await fs.readFile(path.join(runtimeRoot, launch, 'ready.json'), 'utf8').catch(() => '{}');
        const failure = JSON.parse(ready).error;
        if (failure) throw Error(failure); // already sanitized by bootstrap
      }
    }
    assert.deepEqual(notice, { message: 'New window topic: fixture-project', level: 'info' });
    assert.equal(calls.filter(method => method === 'createForumTopic').length, 1);
    const binding = router.status().sessions.find(row => row.topic === 42);
    assert.ok(binding && binding.id && binding.pid > 0 && binding.sessionFile);
    for (let attempt = 0; attempt < 80; attempt++) {
      let ended;
      try { ended = JSON.parse(await fs.readFile(receipt, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (ended?.closed && ended.pid === binding.pid) {
        let absent = false;
        try { process.kill(ended.pid, 0); } catch (e) { if (e.code !== 'ESRCH') throw e; absent = true; }
        if (absent) {
          assert.equal(ended.failure, undefined, ended.stage);
          assert.equal(ended.tools, true);
          assert.equal(ended.predecessor, binding.sessionFile);
          assert.ok(ended.successor && ended.successor !== ended.predecessor);
          assert.equal(ended.kickoff, true);
          assert.equal(ended.wakes, 1);
          assert.equal(calls.filter(method => method === 'createForumTopic').length, 1);
          console.log('PASS: clean install, tools, same-process/topic refresh, one kickoff, one wake ingress, clean exit');
          return;
        }
      }
      await delay(250);
    }
    throw Error('Owned TUI shutdown not confirmed');
  } finally { await service.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
