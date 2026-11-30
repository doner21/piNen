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
  await fs.writeFile(path.join(declaration, 'settings.json'), JSON.stringify({ defaultProvider: 'openai', defaultModel: 'gpt-4o-mini', packages: [], quietStartup: true }));
  // Use the real installed adapter, then shut down this exact owned test TUI.
  // No prompt or model request is issued, and no real Bot API is used.
  await fs.writeFile(fixture, `import adapter from ${JSON.stringify(adapter)};
import {writeFileSync} from 'node:fs';
export default function (pi) {
  adapter(pi);
  pi.on('session_start', (_, ctx) => {
    const timer = setTimeout(() => ctx.shutdown(), 3500);
    pi.on('session_shutdown', () => {
      clearTimeout(timer);
      writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({ pid: process.pid }), {flag:'wx'});
    });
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
      if (ended?.pid === binding.pid) {
        let absent = false;
        try { process.kill(ended.pid, 0); } catch (e) { if (e.code !== 'ESRCH') throw e; absent = true; }
        if (absent) {
          console.log('PASS: clean install /window open registered one isolated topic; owned Pi shut down');
          return;
        }
      }
      await delay(250);
    }
    throw Error('Owned TUI shutdown not confirmed');
  } finally { await service.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
