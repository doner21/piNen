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
  const fault = process.argv[3];
  if (process.platform !== 'win32' || process.argv.length < 3 || process.argv.length > 4 ||
      (fault && !['commit-save', 'commit-ack'].includes(fault))) throw Error('Expected a disposable Windows agent directory and optional commit-save or commit-ack');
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
  const bindingConfirmed = path.join(root, 'successor-online');
  const deliveryConfirmed = path.join(root, 'delivery-confirmed');
  const scheduler = path.join(agent, 'extensions', 'agent-scheduler', 'index.ts');
  await fs.writeFile(path.join(declaration, 'settings.json'), JSON.stringify({ defaultProvider: 'refresh-fixture', defaultModel: 'offline', packages: [], extensions: [scheduler], quietStartup: true }));
  // Use the real installed adapter and Scheduler, with a local stream so
  // wake ingress can settle normally without an external provider or Bot API.
  await fs.writeFile(fixture, `import adapter from ${JSON.stringify(adapter)};
import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createAssistantMessageEventStream} from ${JSON.stringify(path.join(pkg, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js'))};
const release = ${JSON.stringify(resumeLate)};
const online = ${JSON.stringify(bindingConfirmed)};
const delivered = ${JSON.stringify(deliveryConfirmed)};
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
      emit({ kickoff: (before.kickoff ?? 0) + 1, confirmedAtKickoff: existsSync(online) });
    } });
    const expectedStage = ['reject', 'timeout'].includes(attempt) ? 'startup' : 'receiver';
    if (attempt !== 'success' && result.cancelled && !result.failure?.committed && result.failure?.stage === expectedStage) {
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
      evt.managedRefresh.deferActivation(async () => {
        emit({ pid:process.pid, successor:ctx.sessionManager.getSessionFile(), successorId:ctx.sessionManager.getSessionId(), tools });
        // The parent inspects the real Router before letting this kickoff run.
        for (let n = 0; n < 100 && !existsSync(online); n++) await delay(50);
        if (!existsSync(online)) throw Error('Fixture did not observe the online successor');
        send('/schedule-agent --target-session current 1s smoke-wake', 200);
      }, 2);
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
      const attempt = ['reject', 'timeout', 'refusal', 'uncertain'].find(name => event.text.includes('old-wake-' + name));
      emit({ ['wake-' + attempt]: ctx.sessionManager.getSessionFile() });
      nextAttempt = { reject: 'timeout', timeout: 'refusal', refusal: 'uncertain', uncertain: 'success' }[attempt];
    }
    if (event.text.startsWith('[Agent Scheduler Wake-Up]') && event.text.includes('smoke-wake')) {
      let seen = 0;
      try { seen = JSON.parse(readFileSync(trace,'utf8')).wakes ?? 0; } catch {}
      emit({ wakes: seen + 1 });
    }
    if (event.text.includes('smoke-topic-ingress')) {
      const seen = JSON.parse(readFileSync(trace,'utf8'));
      emit({ inbound: (seen.inbound ?? 0) + 1, receiver: ctx.sessionManager.getSessionFile() });
      clearTimeout(timer);
      timer = setInterval(() => { if (existsSync(delivered) && ctx.isIdle()) ctx.shutdown(); }, 100);
    }
  });
  pi.on('agent_settled', () => {
    if (!nextAttempt) return;
    const attempt = nextAttempt; nextAttempt = undefined;
    send('/smoke-refresh ' + attempt, 1400);
  });
  pi.on('session_shutdown', event => {
    clearInterval(timer);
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
  const register = router.register.bind(router);
  let transfers = 0, durableDuringUnconfirmed;
  const durableTopic = async () => JSON.parse(await fs.readFile(path.join(routerDir, 'routes.json'), 'utf8')).bindings.find(row => row.topic === 42);
  router.register = async (connection, identity, inherit) => {
    if (!inherit || !identity.refreshFrom) return register(connection, identity, inherit);
    const attempt = ++transfers;
    if (attempt === 1) return null;
    const result = await register(connection, identity, inherit);
    if (attempt === 2 && result) {
      await router.serial(() => router.save()); // An intervening save must keep the incumbent recoverable after restart.
      durableDuringUnconfirmed = (await durableTopic())?.id;
      throw Error('Fixture withheld transfer acknowledgement');
    }
    return result;
  };
  const save = router.save.bind(router), commit = router.completeRefresh.bind(router);
  let attempts = 0, commitFaults = 0;
  router.save = op => {
    if (op && fault === 'commit-save' && commitFaults === 0) { commitFaults++; throw Error('Fixture failed refresh commit save'); }
    return save(op);
  };
  router.completeRefresh = async (connection, request) => {
    attempts++;
    const result = await commit(connection, request);
    if (fault === 'commit-ack' && commitFaults === 0) {
      commitFaults++;
      return new Promise(() => {}); // Suppress only the ACK; do not alter the result/state or close the socket.
    }
    return result;
  };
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
    let topicDuringHang = false, topicAfterTimeout = false, successorOnline = false, inboundSent = false, inboundConfirmed = false;
    const rolledBack = new Set();
    for (let attempt = 0; attempt < 260; attempt++) {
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
      for (const fault of ['refusal', 'uncertain']) {
        if (ended?.[fault] && !rolledBack.has(fault)) {
          const live = router.status().sessions.find(row => row.topic === 42);
          if (live?.online && live.id === binding.id && live.sessionFile === binding.sessionFile) {
            assert.equal(ended.kickoff, undefined);
            rolledBack.add(fault);
          }
        }
      }
      if (ended?.successor && !successorOnline) {
        const live = router.status().sessions.find(row => row.topic === 42);
        assert.equal(live?.online, true);
        assert.equal(live?.id, ended.successorId);
        assert.equal(live?.sessionFile, ended.successor);
        assert.equal(live?.pid, binding.pid);
        assert.equal((await durableTopic())?.id, ended.successorId);
        assert.equal(ended.kickoff, undefined);
        successorOnline = true;
        await fs.writeFile(bindingConfirmed, 'confirmed', { flag:'wx' });
      }
      if (successorOnline && ended?.kickoff && ended.wakes && !inboundSent) {
        inboundSent = true;
        assert.equal(router.refreshes.size, 0);
        assert.equal(attempts, fault ? 2 : 1);
        assert.equal(commitFaults, Number(!!fault));
        await router.update({ update_id: 1, message: { chat: { id: -100, type: 'supergroup' }, from: { id: 101 },
          message_thread_id: 42, text: 'smoke-topic-ingress' } });
      }
      if (inboundSent && ended?.inbound && !inboundConfirmed) {
        const ticket = router.state.tickets['tg-1'];
        if (['accepted', 'replied'].includes(ticket?.status)) {
          // The receiver can acknowledge ingress before Pi persists the first turn.
          const transcript = await fs.readFile(ended.successor, 'utf8').catch(error => {
            if (error.code !== 'ENOENT') throw error;
          });
          const entries = transcript?.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) ?? [];
          const inputs = entries.filter(e => e.message?.role === 'user' && e.message.content.some(p => p.text?.includes('smoke-topic-ingress')));
          if (inputs.length) {
            assert.equal(inputs.length, 1);
            assert.equal(ticket.session, ended.successorId);
            inboundConfirmed = true;
            await fs.writeFile(deliveryConfirmed, 'confirmed', { flag:'wx' });
          }
        }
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
          assert.equal(ended.refusal, 'topic-refused');
          assert.equal(ended.uncertain, 'topic-unconfirmed');
          assert.equal(transfers, 3);
          assert.equal(durableDuringUnconfirmed, binding.id);
          assert.equal(rolledBack.size, 2);
          assert.ok(successorOnline && ended.confirmedAtKickoff);
          for (const fault of ['reject', 'timeout', 'refusal', 'uncertain']) {
            assert.equal(ended['tools-' + fault], true);
            assert.equal(ended['wake-' + fault], binding.sessionFile);
          }
          assert.equal(ended.lateCompleted, true);
          assert.equal(ended.lateDispatch, undefined);
          assert.equal(ended.kickoff, 1);
          assert.equal(ended.wakes, 1);
          assert.equal(ended.inbound, 1);
          assert.equal(ended.receiver, ended.successor);
          assert.ok(inboundConfirmed);
          assert.equal(calls.filter(method => method === 'createForumTopic').length, 1);
          console.log(`PASS (${fault ?? 'no commit fault'}): installed TUI rollback, one kickoff and scheduler wake, one real topic delivery to the durable successor, clean exit`);
          return;
        }
      }
      await delay(250);
    }
    throw Error('Owned TUI shutdown not confirmed');
  } finally { await service.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
