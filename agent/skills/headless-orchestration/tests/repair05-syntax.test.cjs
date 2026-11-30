'use strict';
const path=require('node:path'),{execFileSync}=require('node:child_process');
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_DENIED');};
const files=['agent/extensions/headless-coordinator/launch.cjs','agent/extensions/headless-coordinator/projection-worker.cjs',...['launch.mjs','orchestrate-host.mjs','coordinator-l2-host.mjs','prepare-coordinator.mjs'].map(name=>'agent/skills/headless-orchestration/scripts/'+name)];
for(const file of files)execFileSync(process.execPath,['--check',path.join(process.env.ITEMS23_SOURCE,file)],{windowsHide:true,env:{...process.env},stdio:['ignore','pipe','pipe']});
console.log('PASS syntax: six actual coordinator/stock script files; no execution/provider/service access');
