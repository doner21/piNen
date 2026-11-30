import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startService } from '../service.mjs';
const directory=process.argv[2];
const service=await startService({directory,fixture:true,initialCredential:{type:'oauth',access:'fixture-dead-access',refresh:'fixture-dead-refresh',accountId:'fixture-account',expires:Date.now()+3600000},adapter:{refresh(){throw Error('UNEXPECTED_REFRESH');}}});
// Preserve a synthetic stale-lock artifact AFTER cooperative socket/kernel
// closure. This is not a simulated OS crash. Its real owner PID/birth must be
// freshly proved absent by the next process, without signals or forced exit.
const lock=path.join(directory,'owner.lock'),record=fs.readFileSync(lock);
await service.close();
fs.writeFileSync(lock,record,{flag:'wx'});
assert.equal(JSON.parse(record).pid,process.pid);
console.log('fixture owner naturally closed; synthetic stale lock retained');
