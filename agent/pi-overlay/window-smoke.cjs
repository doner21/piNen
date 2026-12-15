'use strict';
// Opt-in Windows smoke. Invoke against a disposable piNen installation. The
// child is a genuine TUI in Windows Terminal; only Bot API and auth are isolated.
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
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
  const resumeLate = path.join(root, 'release-late-startup');
  const scheduler = path.join(agent, 'extensions', 'agent-scheduler', 'index.ts');
  await fs.writeFile(path.join(declaration, 'settings.json'), JSON.stringify({ defaultProvider: 'refresh-fixture', defaultModel: 'offline', packages: [], extensions: [scheduler], quietStartup: true }));
  // Use the real installed adapter and Scheduler, with a local stream so
  // wake ingress can settle normally without an external provider or Bot API.
  await fs.writeFile(fixture, `import adapter from ${JSON.stringify(adapter)};
import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createAssistantMessageEventStream} from ${JSON.stringify(path.join(pkg, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js'))};
const release = ${JSON.stringify(resumeLate)};
const trace = ${JSON.stringify(receipt)};
const emit = row => { let before = {}; try { before = JSON.parse(readFileSync(trace,'utf8')); } catch {} writeFileSync(trace,JSON.stringify({...before,...row})); };
export default function (pi) {
  adapter(pi);
  const zero = {input:0,output:0,cacheRead:0,cacheWrite:0};
  pi.registerProvider('refresh-fixture', { baseUrl:'http://unused.invalid', api:'refresh-fixture', apiKey:'offline-fixture', models:[{id:'offline',name:'Offline fixture',reasoning:false,input:['text'],contextWindow:16000,maxTokens:512,cost:zero}], streamSimple(model) {
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      const message = {role:'assistant',api:model.api,provider:model.provider,model:model.id,content:[{type:'text',text:'Fixture completed.'}],stopReason:'stop',timestamp:Date.now(),usage:{...zero,totalTokens:0,cost:{...zero,total:0}}};
      stream.push({type:'start',partial:message}); stream.push({type:'done',reason:'stop',message}); stream.end();
    });
    return stream;
  } });
  let timer, nextAttempt;
  const send = (text, ms) => { timer = setTimeout(() => pi.sendUserMessage(text, { expandPromptTemplates:true }), ms); };
  const hasTools = () => ['agent_compact','context_usage','agent_scheduler'].every(name => pi.getAllTools().some(tool => tool.name === name));
  pi.registerCommand('smoke-refresh', { handler: async (attempt, ctx) => {
    const result = await ctx.newSession({ refreshRequestId: 'new-1-smoke-' + attempt, withSession: async () => {
      let before = JSON.parse(readFileSync(trace, 'utf8'));
      emit({ kickoff: (before.kickoff ?? 0) + 1 });
    } });
    if (attempt !== 'success' && result.cancelled && !result.failure?.committed && result.failure?.stage === 'startup') {
      emit({ [attempt]: result.failure.code, ['tools-' + attempt]: hasTools() });
      send('/schedule-agent --target-session current 1s old-wake-' + attempt, 200);
      return;
    }
    if (result.failure) emit({ failure: result.failure.code, stage: result.failure.stage });
    if (result.cancelled) ctx.shutdown();
  } });
  pi.on('session_start', async (evt, ctx) => {
    const tools = hasTools();
    if (evt.reason === 'new') {
      const seen = JSON.parse(readFileSync(trace,'utf8'));
      if (!seen.reject) { emit({ rejectEntered: true }); throw Error('fixture: real startup rejection'); }
      if (!seen.timeout) {
        emit({ hanging: true });
        for (let n = 0; n < 450 && !existsSync(release); n++) await delay(100);
        emit({ lateCompleted: true });
        return;
      }
    }
    if (evt.reason === 'new') {
      emit({ pid:process.pid, successor:ctx.sessionManager.getSessionFile(), tools });
      timer = setTimeout(() => pi.sendUserMessage('/schedule-agent --target-session current 1s smoke-wake', { expandPromptTemplates:true }), 200);
    } else {
      emit({ pid:process.pid, predecessor:ctx.sessionManager.getSessionFile(), tools });
      send('/smoke-refresh reject', 1800);
    }
  });
  pi.on('session_start', evt => {
    if (evt.managedRefresh?.signal.aborted) emit({ lateDispatch: true });
  });
  pi.on('input', (event, ctx) => {
    if (event.text.startsWith('[Agent Scheduler Wake-Up]') && event.text.includes('old-wake-')) {
      const reject = event.text.includes('old-wake-reject');
      emit({ [reject ? 'wakeReject' : 'wakeTimeout']: ctx.sessionManager.getSessionFile() });
      nextAttempt = reject ? 'timeout' : 'success';
    }
    if (event.text.startsWith('[Agent Scheduler Wake-Up]') && event.text.includes('smoke-wake')) {
      let seen = 0;
      try { seen = JSON.parse(readFileSync(trace,'utf8')).wakes ?? 0; } catch {}
      emit({ wakes: seen + 1 });
      clearTimeout(timer);
      timer = setTimeout(() => ctx.shutdown(), 300);
    }
  });
  pi.on('agent_settled', () => {
    if (!nextAttempt) return;
    const attempt = nextAttempt; nextAttempt = undefined;
    send('/smoke-refresh ' + attempt, 1400);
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
    await import(pathToFileURL(path.join(pkg, 'dist', 'index.js')).href);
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
    let topicDuringHang = false, topicAfterTimeout = false;
    for (let attempt = 0; attempt < 220; attempt++) {
      let ended;
      try { ended = JSON.parse(await fs.readFile(receipt, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (ended?.hanging && !ended.timeout && !topicDuringHang) {
        const live = router.status().sessions.find(row => row.topic === 42);
        assert.equal(live?.online, true);
        assert.equal(live?.id, binding.id);
        topicDuringHang = true;
      }
      if (ended?.timeout && !topicAfterTimeout) {
        const live = router.status().sessions.find(row => row.topic === 42);
        assert.equal(live?.online, true);
        assert.equal(live?.id, binding.id);
        topicAfterTimeout = true;
        await fs.writeFile(resumeLate, 'release', { flag:'wx' });
      }
      if (ended?.closed && ended.pid === binding.pid) {
        let absent = false;
        try { process.kill(ended.pid, 0); } catch (e) { if (e.code !== 'ESRCH') throw e; absent = true; }
        if (absent) {
          assert.equal(ended.failure, undefined, ended.stage);
          assert.equal(ended.tools, true);
          assert.equal(ended.predecessor, binding.sessionFile);
          assert.ok(ended.successor && ended.successor !== ended.predecessor);
          assert.equal(ended.rejectEntered, true);
          assert.equal(ended.reject, 'rejected');
          assert.equal(ended.timeout, 'deadline');
          assert.ok(topicDuringHang && topicAfterTimeout);
          assert.ok(ended['tools-reject'] && ended['tools-timeout']);
          assert.equal(ended.wakeReject, binding.sessionFile);
          assert.equal(ended.wakeTimeout, binding.sessionFile);
          assert.equal(ended.lateCompleted, true);
          assert.equal(ended.lateDispatch, undefined);
          assert.equal(ended.kickoff, 1);
          assert.equal(ended.wakes, 1);
          assert.equal(calls.filter(method => method === 'createForumTopic').length, 1);
          console.log('PASS: installed TUI startup rejection, timeout and late fencing; predecessor tools/topic/wakes; successful retry with one kickoff, one wake and clean exit');
          return;
        }
      }
      await delay(250);
    }
    throw Error('Owned TUI shutdown not confirmed');
  } finally { await service.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
