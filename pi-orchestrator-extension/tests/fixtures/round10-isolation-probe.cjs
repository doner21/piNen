'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const owner=process.env.PI_ORCHESTRATOR_TEST_RUNS_OWNER,agent=process.env.PI_CODING_AGENT_DIR;
assert.ok(owner&&agent&&path.relative(owner,agent)&&!path.relative(owner,agent).startsWith('..'),'test runner owns a private agent settings directory');
const settings=JSON.parse(fs.readFileSync(path.join(agent,'settings.json'),'utf8'));
assert.equal(settings.retry.enabled,false);assert.equal(settings.retry.provider.maxRetries,0);
assert.ok(!fs.existsSync(path.join(agent,'auth.json')),'ambient login is not copied');
fs.writeFileSync(process.env.ROUND10_ISOLATION_PROBE,JSON.stringify({owner,agent}));
