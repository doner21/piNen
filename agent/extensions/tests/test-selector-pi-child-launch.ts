import assert from 'node:assert/strict';
import { resolvePiChildCommand, resolveJavaScriptCliCommand } from '../lib/pi-child-launch.ts';
export function checkSelectorChild(cli: string, local: string, directory: string) {
 const env = { LOCALAPPDATA: local };
 for (const resolve of [() => resolvePiChildCommand(cli, 'PI_CLI_PATH', { env }), () => resolveJavaScriptCliCommand(cli, { env })]) {
  const result = resolve();
  assert.equal(result.env?.PI_SHARED_LOGIN_DIR, directory);
  assert.deepEqual(result.argsPrefix, [cli]);
  assert.equal(result.launchRuntime, 'node');
 }
 assert.throws(() => resolvePiChildCommand(cli + '.unsupported.exe', 'PI_CLI_PATH', { env }), /SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 assert.throws(() => resolvePiChildCommand(cli, 'PI_CLI_PATH', { env: { ...env, PI_SHARED_LOGIN_DISABLED: '1' } }), /SHARED_LOGIN_CONFLICT/);
}
