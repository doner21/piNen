import { fileURLToPath } from 'node:url';
import { startService } from './service.mjs';
import { codexAdapter, privateBrowserInteraction } from './provider.mjs';
import { sharedFailure } from './presentation.cjs';

// Coordinator launches hidden with Node IPC and retains that cooperative
// control connection. No daemonization, task scheduler, restart, or cutover.
export async function serve(directory, sdkRoot, { loginOnly = false } = {}) {
  const adapter = await codexAdapter(sdkRoot);
  const service = await startService({ directory, adapter, onClosed() {
    if (process.connected) process.send({ event: 'closed' }, () => { if (process.connected) process.disconnect(); });
  } });
  if (loginOnly) {
    try { await service.login(privateBrowserInteraction()); }
    finally { await service.close(); }
    return;
  }
  if (process.send) process.on('message', async message => {
    if (message?.op !== 'close') return;
    await service.close();
  });
  // Production service intentionally outlives windows/controllers. Fixture
  // services use explicit close and await natural process closure instead.
  process.send?.({ event: 'ready', providerId: 'openai-codex' });
  return service;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await serve(process.argv[2], process.argv[3], { loginOnly: process.argv[4] === '--login-only' }); }
  catch (error) { console.error(sharedFailure(error, true)); process.exitCode = 1; }
}
