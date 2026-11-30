'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
// This is Node's cache, not the extension loader/Jiti cache. Never load either
// public host module here: absence is diagnostic information, not permission.
const nativeRequire = createRequire(__filename);
const UNSUPPORTED = 'SHARED_LOGIN_RUNTIME_UNSUPPORTED';

function sessionId(ctx) {
  try {
    const id = ctx.sessionManager.getSessionId();
    return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(id) ? id : null;
  } catch { return null; }
}
function canonical(file) {
  const resolved = path.resolve(file);
  if (fs.realpathSync.native(resolved) !== resolved) throw Error();
  return resolved;
}
function loaded(record, file, entrypoint = false) {
  return Boolean(record && record.loaded === true && record.filename === file &&
    (record.id === file || (entrypoint && record.id === '.')));
}
function publicFunction(exports, name) {
  // Do not execute export accessors or inspect private SDK state.
  const value = exports && Object.getOwnPropertyDescriptor(exports, name)?.value;
  return typeof value === 'function' ? value : undefined;
}
function unsupported(error) {
  try {
    const message = error && Object.getOwnPropertyDescriptor(error, 'message')?.value;
    return typeof message === 'string' &&
      (message === UNSUPPORTED || message.startsWith(UNSUPPORTED + ': '));
  } catch { return false; }
}

function collectStatus(ctx) {
  const result = {
    schemaVersion: 1,
    observation: 'CURRENT captured-validator observation',
    limitations: 'Not historical request correlation, a complete cancellation diagnosis, or proof a session will switch. Resource reload does not replace cached SDK/bootstrap state. The environment hint does not prove original selection.',
    process: {
      pid: Number.isSafeInteger(process.pid) && process.pid > 0 ? process.pid : null,
      sessionId: sessionId(ctx),
      entrypoint: 'unrecognized',
    },
    cache: { bootstrap: false, binding: false },
    sharedLoginEnvironmentHintPresent: process.env.PI_SHARED_LOGIN_DIR !== undefined,
    status: 'unavailable',
    failureCode: 'MODULE_IDENTITY_UNAVAILABLE',
  };
  try {
    // Exact public installation locations relative to this extension. No
    // caller paths, request-file reads, policy reads or cache-wide enumeration.
    canonical(__filename);
    const bootstrapFile = canonical(path.join(__dirname, '../../window/bootstrap.cjs'));
    const bindingFile = canonical(path.join(__dirname, '../../shared-login/runtime-binding.cjs'));
    const bootstrap = nativeRequire.cache[bootstrapFile];
    const binding = nativeRequire.cache[bindingFile];
    result.cache.bootstrap = loaded(bootstrap, bootstrapFile, true);
    result.cache.binding = loaded(binding, bindingFile);

    // argv alone is not a loaded entrypoint identity. Require both the native
    // main module and its canonical public filename to match the cached object.
    if (typeof process.argv[1] !== 'string' || canonical(process.argv[1]) !== bootstrapFile ||
        nativeRequire.main !== bootstrap || !result.cache.bootstrap) {
      result.failureCode = 'ENTRYPOINT_UNAVAILABLE';
      return result;
    }
    result.process.entrypoint = 'bootstrap';
    // Bootstrap captured this direct dependency. A replaced cache entry, absent
    // edge or duplicate edge cannot identify that captured validator safely.
    if (!result.cache.binding || !Array.isArray(bootstrap.children) ||
        bootstrap.children.filter(child => child === binding).length !== 1 ||
        bootstrap.children.some(child => child !== binding &&
          (child?.filename === bindingFile || child?.id === bindingFile))) return result;

    const validate = publicFunction(binding.exports, 'validateInstallation');
    if (!validate || !['main', 'createRuntime', 'switchAdmission'].every(name => publicFunction(bootstrap.exports, name))) {
      result.failureCode = 'CACHED_EXPORTS_UNAVAILABLE';
      return result;
    }
    const cli = process.env.PI_CLI_PATH;
    if (typeof cli !== 'string' || !cli || cli.length > 32768 || !path.isAbsolute(cli)) {
      result.failureCode = 'PI_CLI_PATH_UNAVAILABLE';
      return result;
    }
    try {
      // Only this already-loaded public callable: never validateFreshWindowTarget,
      // reload a policy, import an SDK, or invoke switchAdmission/lifecycle.
      const root = validate(cli);
      if (typeof root !== 'string' || !path.isAbsolute(root)) {
        result.failureCode = 'VALIDATOR_UNEXPECTED_ERROR';
        return result;
      }
      result.status = 'accepted';
      result.failureCode = null;
    } catch (error) {
      result.status = unsupported(error) ? 'refused' : 'unavailable';
      result.failureCode = result.status === 'refused' ? UNSUPPORTED : 'VALIDATOR_UNEXPECTED_ERROR';
    }
  } catch {
    // Path/identity/export errors remain bounded and do not leak arbitrary text.
  }
  return result;
}
module.exports = { collectStatus };
