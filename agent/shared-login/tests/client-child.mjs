import assert from 'node:assert/strict';
import { SharedLoginClient } from '../client.mjs';
const client = new SharedLoginClient(process.argv[2]);
let started = false;
process.on('message', async message => {
  if (message !== 'borrow' || started) return;
  started = true;
  try {
    process.send({ event: 'requested' });
    const result = await client.borrow();
    assert.equal(result.access, 'fixture-renewed'); assert.equal('refresh' in result, false);
    process.send({ event: 'result', role: process.argv[3], generation: result.generation, accessOnly: true });
  } catch { process.send({ event: 'failed' }); process.exitCode = 1; }
  process.disconnect();
});
process.send({ event: 'ready' });
