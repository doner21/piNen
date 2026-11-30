#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict'), path = require('node:path');
const { createLaunchBoundary } = require('./fixtures/round10-launch-boundary.cjs');
async function run() {
  const boundary = createLaunchBoundary();
  const protocol = require('jiti').createJiti(__filename, { fsCache: false })(path.resolve(__dirname, '../src/child-launch.ts'));
  for (const type of protocol.PI_JSON_PROTOCOL_EVENT_TYPES) assert.equal(protocol.isPiJsonProtocolEvent({ type }), true);
  for (const value of [{ type: 'noise' }, { type: '' }, {}, null]) assert.equal(protocol.isPiJsonProtocolEvent(value), false);
  for (const relative of ['src/substrate.ts', 'src/index.ts']) {
    const unknown = await boundary.exercise(relative);
    assert.ok(unknown.error, `${relative}: unknown/malformed events cannot clear startup watchdog`);
    assert.match(String(unknown.error.message), /pi_child_first_json_timeout|PI_CHILD_FIRST_JSON_TIMEOUT/);
    assert.equal(unknown.closed, true, 'observation-only child settled naturally at modeled boundary');
    assert.equal(unknown.clockPending, 0);
    const valid = await boundary.exercise(relative, { validStartup: true, readOnly: true });
    assert.ifError(valid.error);
    assert.equal(valid.value.exitCode, 0);
    const args = Array.from(valid.captured.args);
    assert.deepEqual(args[args.indexOf('--tools') + 1].split(','), ['read', 'grep', 'find', 'ls']);
    assert.equal(args.includes('--no-tools'), false);
    assert.equal(args.includes('--no-extensions'), true);
    assert.equal(valid.clockPending, 0);
  }
  console.log('PASS child-launch-protocol: both unchanged launch functions, exact evidence argv, unknown/malformed startup RED and valid startup GREEN; logical clock/process boundaries only');
}
module.exports = { run };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
