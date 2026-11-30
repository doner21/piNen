import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { collector, checkRequest, file } = require('../../../extensions/lib/setup-check.cjs');
const { resolveRuntime } = require('../../../extensions/lib/runtime-freshness.cjs');
const { gitFilesAsync } = require('./freeze-inputs.cjs');

// Resolve ONLY in the environment produced for this run. Never use a parent
// PATH, Windows App Execution Alias, py launcher or caller runtime override.
export function resolveTool(name, env) {
  if (name === 'node') return file(env.PI_NODE_PATH);
  const names = process.platform === 'win32' ? [name + '.exe'] : [name];
  for (const root of (env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(root) || /WindowsApps/i.test(root)) continue;
    for (const leaf of names) {
      const candidate = path.join(root, leaf);
      if (fs.existsSync(candidate)) return file(candidate);
    }
  }
  throw Error('ISOLATED_TOOL_UNAVAILABLE');
}
export function probeVersion(name, root, filesystem = fs) {
  const output = ['stdout', 'stderr'].map(stream => {
    const file = path.join(root, 'setup-' + name + '.' + stream), size = filesystem.statSync(file).size;
    if (!Number.isSafeInteger(size) || size < 0 || size > 16384) throw Error('TOOL_VERSION_OUTPUT_REFUSED');
    return filesystem.readFileSync(file, 'utf8');
  }).join('\n');
  const pattern = name === 'node' ? /^v(\d+\.\d+\.\d+)\s*$/m : name === 'bash' ? /^GNU bash, version (\d+(?:\.\d+)+)/m : /^Python (\d+\.\d+\.\d+)/m;
  const match = pattern.exec(output);
  if (!match) throw Error('TOOL_VERSION_REQUIRED');
  return match[1];
}
export function probeTool(name, environment, root, { resolve = resolveTool, spawnChild = spawn, filesystem = fs } = {}) {
  const command = resolve(name, environment);
  // Each finite probe has exclusive file-backed output; no inherited handles,
  // shell, timer, provisioning, profiles, model or owner task commands.
  const args = name === 'python' ? ['-I', '-S', '--version'] : ['--version'];
  const fds = [];
  try {
    fds.push(filesystem.openSync(path.join(root, 'setup-' + name + '.stdout'), 'wx', 0o600));
    fds.push(filesystem.openSync(path.join(root, 'setup-' + name + '.stderr'), 'wx', 0o600));
    return new Promise((resolve, reject) => {
      let child, spawnError;
      const close = () => { let failure; for (const fd of fds.splice(0)) try { filesystem.closeSync(fd); } catch (error) { failure ||= error; } return failure; };
      try { child = spawnChild(command, args, { cwd: root, env: environment, windowsHide: true, shell: false, stdio: ['ignore', ...fds] }); }
      catch (error) { close(); reject(error); return; }
      child.once('error', error => { spawnError = error; });
      child.once('close', (code, signal) => {
        const descriptorError = close();
        if (descriptorError || spawnError || code !== 0 || signal != null || !Number.isSafeInteger(child.pid) || child.pid <= 0) reject(Error('ISOLATED_TOOL_EXECUTION_REFUSED'));
        else try { resolve({ executable: command, version: probeVersion(name, root, filesystem), pid: child.pid, closeCode: code, signal: null, closure: 'direct-child-only' }); }
        catch (error) { reject(error); }
      });
    });
  } catch (error) { for (const fd of fds) filesystem.closeSync(fd); throw error; }
}
export function admitPreparationNode(environment) {
  if (path.relative(file(environment.PI_NODE_PATH), file(process.execPath))) throw Error('PREPARATION_NODE_SELECTION_REFUSED');
}
export async function inspectSetup(request, root, dependencies = {}) {
  const c = dependencies.collector || collector();
  await checkRequest(request, c, dependencies);
  const runtime = await c.check('runtime.selection', () => (dependencies.resolveRuntime || resolveRuntime)({ cli: undefined, sourceRoot: request.sourceRoot }), ['path.sourceRoot']);
  const environment = await c.check('environment.generated', () => {
    // This is the exact outer producer mapping; childEnvironment below later
    // revalidates the final prepared mapping, never a guessed Temp kit root.
    const { outerEnvironment } = require('../../../extensions/headless-coordinator/launch.cjs');
    return (dependencies.outerEnvironment || outerEnvironment)(root);
  });
  await c.check('runtime.node', () => (dependencies.admitPreparationNode || admitPreparationNode)(environment), ['environment.generated']);
  for (const name of ['node', 'bash', 'python']) await c.check('tool.' + name, () => (dependencies.probeTool || probeTool)(name, environment, root), ['environment.generated']);
  for (const [id, repository] of [['source', request.sourceRoot], ['workspace', request.cwd]]) await c.check('git.' + id, async () => {
    const result = await (dependencies.gitFiles || gitFilesAsync)(repository, ['rev-parse', '--verify', 'HEAD^{commit}']);
    const revision = (dependencies.readGitOutput || fs.readFileSync)(result.stdout, 'utf8').trim();
    if (!/^[a-f0-9]{40,64}$/.test(revision)) throw Error('LOCAL_GIT_REVISION_REQUIRED');
    return { revision, closure: 'transport-child-only' };
  }, ['path.' + (id === 'source' ? 'sourceRoot' : 'cwd')]);
  const selected = await c.check('shared.selection', async () => {
    const select = dependencies.selection || require(path.join(request.sourceRoot, 'agent/shared-login/selector.cjs')).selection;
    const directory = await select();
    if (!directory) throw Error('PUBLISHED_SHARED_LOGIN_REQUIRED');
    return directory;
  }, ['path.sourceRoot']);
  await c.check('shared.installations', async () => {
    const validate = dependencies.validateInstallations || require(path.join(request.sourceRoot, 'agent/shared-login/runtime-binding.cjs')).validateInstallations;
    return validate([{ entry: path.join(runtime.packageRoot, 'dist/index.js'), kind: 'sdk' }, { entry: runtime.cli }]);
  }, ['runtime.selection', 'shared.selection']);
  await c.check('shared.readiness', async () => {
    const preflight = dependencies.sharedPreflight || (await import(pathToFileURL(path.join(request.sourceRoot, 'agent/shared-login/client.mjs')).href)).sharedPreflight;
    const env = { ...environment };
    const ready = await preflight({ sharedLoginDir: selected, credentialRenewalOwner: 'shared-login-service' }, env, selected);
    const select = dependencies.selection || require(path.join(request.sourceRoot, 'agent/shared-login/selector.cjs')).selection;
    if (ready !== selected || await select() !== selected) { const error = Error('SHARED_SELECTION_CHANGED'); error.code = 'CONFLICT'; throw error; }
    return selected;
  }, ['environment.generated', 'shared.selection']);
  return { collector: c, runtime, sharedLoginDir: selected, environment };
}
