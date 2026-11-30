'use strict';
const fs=require('node:fs');
const cfg=JSON.parse(fs.readFileSync(process.env.ROUND10_OWNERSHIP_CONFIG,'utf8'));
process.env.ROUND10_NATIVE_PIPE=cfg.pipe;
process.env.ROUND10_FIXTURE_OWNERSHIP='1';
require('./round10-native-job-child.cjs').fixtureMain({ownership:true});
