import { startService } from '../service.mjs';
const directory = process.argv[2];
let release;
const gate = new Promise(resolve => { release = resolve; });
let refreshes = 0;
const fake = { type: 'oauth', access: 'fixture-access-CANARY', refresh: 'fixture-refresh-CANARY', accountId: 'fixture-account', expires: 1 };
const service = await startService({ directory, fixture: true, initialCredential: fake,
  adapter: { refresh: async () => {
    refreshes++; process.send({ event: 'refresh-start', refreshes }); await gate;
    return { ...fake, access: 'fixture-renewed', refresh: 'fixture-rotated', expires: Date.now() + 3600000 };
  } } });
process.on('message', async msg => {
  if (msg === 'release') release();
  if (msg === 'close') { await service.close(); process.send({ event: 'closed', refreshes }); process.disconnect(); }
});
process.send({ event: 'ready' });
