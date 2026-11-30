'use strict';
// Establish offline launcher metadata before any product import. Dependency
// identity is independent of the isolated HOME; never copy or substitute an SDK.
const fs = require('node:fs');
const path = require('node:path');
module.exports = function prepareLegacyOffline() {
  const home = require('./round8-owned-temp.cjs')('legacy-offline');
  const packageModules = path.resolve(__dirname, '../../node_modules');
  const siblingModules = path.resolve(__dirname, '../../../node_modules');
  const source = fs.existsSync(path.join(siblingModules, '@earendil-works/pi-coding-agent/package.json')) ? siblingModules : packageModules;
  const qualification = path.resolve(__dirname, '../../../../qualification-roots.json');
  // Explicit test provisioning only; absence preserves the historical default.
  const explicitModules = process.env.PI_ORCHESTRATOR_TEST_DEPENDENCY_ROOT;
  if (explicitModules !== undefined && (!path.isAbsolute(explicitModules) || path.resolve(explicitModules) !== explicitModules)) {
    throw new Error('SDK fixture requires absolute canonical test dependency root');
  }
  const modules = explicitModules !== undefined ? explicitModules : fs.existsSync(qualification) ? require('../../tools/round9-runtime.cjs').modules : source;
  function physical(file) {
    for (let current = file;; current = path.dirname(current)) {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw new Error('SDK fixture requires physical dependency: ' + current);
      if (current === path.dirname(current)) break;
    }
    if (fs.realpathSync.native(file) !== path.resolve(file)) throw new Error('SDK fixture requires canonical dependency: ' + file);
    return file;
  }
  physical(modules);
  const packageRoot = physical(path.join(modules, '@earendil-works/pi-coding-agent'));
  const manifest = JSON.parse(fs.readFileSync(physical(path.join(packageRoot, 'package.json')), 'utf8'));
  if (manifest.name !== '@earendil-works/pi-coding-agent') throw new Error('Authentic Pi SDK package required');
  const jitiPath = physical(require.resolve('jiti', { paths: [modules] }));
  const relative = path.relative(modules, jitiPath);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('Jiti must resolve inside physical dependencies');
  const agent = path.join(home, 'agent');
  fs.mkdirSync(agent);
  fs.writeFileSync(path.join(agent, 'auth.json'), '{}\n');
  fs.writeFileSync(path.join(agent, 'settings.json'), JSON.stringify({ defaultProvider: 'fixture', defaultModel: 'offline-worker', defaultProjectTrust: 'never', retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } } }));
  fs.writeFileSync(path.join(agent, 'models.json'), JSON.stringify({ providers: { fixture: {
    baseUrl: 'https://invalid.example', api: 'openai-completions', apiKey: 'offline',
    models: [{ id: 'offline-worker', name: 'offline-worker', reasoning: false, input: ['text'], contextWindow: 1000000, maxTokens: 8192 }],
  } } }));
  Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', JITI_FS_CACHE: '0',
    XDG_CACHE_HOME: path.join(home, 'cache'), XDG_CONFIG_HOME: path.join(home, 'config'),
    npm_config_cache: path.join(home, 'npm-cache'), NODE_COMPILE_CACHE: path.join(home, 'node-compile-cache'),
    PSModuleAnalysisCachePath: path.join(home, 'cache', 'ModuleAnalysisCache') });
  return { home, modules, packageRoot, jitiPath };
};
