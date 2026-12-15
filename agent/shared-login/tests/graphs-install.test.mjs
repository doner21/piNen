import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prepareGraphs } from './graphs.mjs';
import { hash } from '../patches/transform.mjs';

test('patched graph fixtures return only after the real installer publishes its postimages', async t => {
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(tmpdir()), 'shared-login-graphs-'));
  const prior = process.env.SHARED_LOGIN_TEST_ROOT;
  process.env.SHARED_LOGIN_TEST_ROOT = scratch;
  t.after(() => {
    if (prior === undefined) delete process.env.SHARED_LOGIN_TEST_ROOT;
    else process.env.SHARED_LOGIN_TEST_ROOT = prior;
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const graphs = await prepareGraphs(path.join(scratch, 'sdk'));
  for (const { rel, after } of graphs.manifest.entries) {
    assert.equal(hash(fs.readFileSync(path.join(graphs.root, rel))), after, rel);
  }
});
