'use strict';
const { validateInstallations } = require('../../agent/shared-login/runtime-binding.cjs');
const { selection } = require('../../agent/shared-login/selector.cjs');

// One finite synchronous admission, not an authorization cache. Every entry is
// checked; the existing validator hashes each distinct physical root once.
function bindPreparationInstallations(cli, importedSdk, env = process.env) {
  const directory = selection(env);
  if (!directory) throw new Error('SHARED_LOGIN_SELECTION_REQUIRED: ordinary worker preparation requires the published shared binding; private-login fallback is not admitted.');
  validateInstallations([{ entry: cli }, { entry: importedSdk, kind: 'sdk' }]);
  if (selection() !== directory) throw new Error('SHARED_LOGIN_CONFLICT: preparation identity changed.');
  // Bind the host's subsequent credential adapters just as ordinary admission
  // does. The return value is command environment data, never reusable authority.
  process.env.PI_SHARED_LOGIN_DIR = directory;
  return { ...env, PI_SHARED_LOGIN_DIR: directory };
}
module.exports = { bindPreparationInstallations };
