import { fileURLToPath } from 'node:url';
import { SharedLoginClient, selection } from './client.mjs';
import { privateBrowserInteraction } from './provider.mjs';
import { sharedFailure } from './presentation.cjs';

// This command attaches to the current fenced owner. It never starts a service
// or reads, writes, copies or refreshes credentials in the client process.
export async function privateLogin(directory) {
  const interaction = privateBrowserInteraction(); // Refuse non-private/non-TTY use.
  const admitted = selection(process.env, { sharedLoginDir: directory });
  process.env.PI_SHARED_LOGIN_DIR = admitted;
  const client = new SharedLoginClient(admitted, { selected: true });
  await client.privateLogin(url => interaction.notify({ type: 'auth_url', url }));
  process.stdout.write('Shared login ready. Retry the request.\n');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await privateLogin(process.argv[2]); }
  catch (error) { throw new Error(sharedFailure(error, true)); }
}
