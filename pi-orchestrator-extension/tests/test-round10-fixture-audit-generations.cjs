'use strict';
// Run with node --permission --allow-fs-read=* (no child-process permission).
// Import the exact predicate used by caseRun, audit and --check, not a copy.
const assert=require('node:assert/strict');
const {absent}=require('./test-round10-fixture-cleanup.cjs');
const original={pid:42512,parentPid:0,born:'2026-10-19T18:08:01.5807902Z'};
// Actual review04 lifecycle root and subsequent, unrelated boundary generation.
const replacement={pid:42512,parentPid:0,born:'2026-10-19T18:08:40.6673367Z'};
let cases=0,failures=0;
function check(name,identity,rows,gone){
 cases++;
 try{assert.deepEqual(absent([identity],rows),gone?[identity]:[],name);console.log('PASS '+name);}
 catch(error){failures++;console.error('FAIL '+error.message);}
}
check('review04 validated PID reuse',original,[replacement],true);
check('original generation blocks',original,[{...original}],false);
check('native FILETIME and CIM microsecond bucket block',original,[{...original,born:'2026-10-19T18:08:01.5807900Z'}],false);
check('six fractional digits are the same CIM bucket',original,[{...original,born:'2026-10-19T18:08:01.580790Z'}],false);
check('precision equivalence is symmetric',{...original,born:'2026-10-19T18:08:01.580790Z'},[original],false);
check('last FILETIME digit alone is not replacement',original,[{...original,born:'2026-10-19T18:08:01.5807909Z'}],false);
check('different validated microsecond bucket',original,[{...original,born:'2026-10-19T18:08:01.5807910Z'}],true);
for(const born of [undefined,'','not-a-date','2026-02-30T18:08:40.6673367Z','2026-10-19T25:08:40.6673367Z','2026-10-19T18:08:40.667Z','2026-10-19T18:08:40.6673367+00:00',123]){
 check('unvalidated current birth blocks: '+String(born),original,[{...replacement,born}],false);
 check('unvalidated original birth blocks: '+String(born),{...original,born},[replacement],false);
}
check('original also present among replacement rows blocks',original,[replacement,original],false);
check('conflicting duplicate observations block',original,[replacement,{...replacement,born:'2026-10-19T18:09:40.6673367Z'}],false);
check('unidentified observation blocks',original,[{born:replacement.born}],false);
check('null observation blocks',original,[null],false);
check('missing observation blocks',original,undefined,false);
check('failed observation blocks',original,{rows:[],error:'kernel_inventory_failed'},false);
check('invalid original PID blocks',{...original,pid:undefined},[],false);
check('complete observation proves PID absent',original,[],true);
check('complete observation containing unrelated PID',original,[{...replacement,pid:42513}],true);
cases++;
try{assert.deepEqual(absent([original,replacement],[replacement]),[original],'never adopt replacement as an absent original');}
catch(error){failures++;console.error('FAIL '+error.message);}
console.log('AUDIT_GENERATIONS '+JSON.stringify({cases,failures,pid:process.pid,parentPid:process.ppid,subprocesses:0,permissionModel:process.permission?.has('child')===false?'child-process denied':'not enabled'}));
if(failures)process.exitCode=1;
