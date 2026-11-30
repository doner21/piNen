'use strict';
// Plain JS objects do not have Windows process.env's case-insensitive lookup.
// Conflicting aliases are explicit ambiguity, never absence/fallback.
function windowsValue(env, name) {
  const keys = Object.keys(env).filter(key => key.toLowerCase() === name.toLowerCase());
  if (keys.some(key => env[key] !== env[keys[0]])) throw Error('WINDOWS_ENVIRONMENT_CONFLICT');
  return keys.length ? env[keys[0]] : undefined;
}
function scrubWindowsKeys(env, names) {
  const selected = new Set(names.map(name => name.toLowerCase()));
  for (const key of Object.keys(env)) if (selected.has(key.toLowerCase())) delete env[key];
  return env;
}
module.exports = { windowsValue, scrubWindowsKeys };
