'use strict';
// Run the SAME process-free resolver assertions against exact hash-checked
// PUBLIC partial resolver bytes, materialized only in fresh owned scratch.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=process.env.ITEMS23_SCRATCH;
const original='C:/Users/you/pi-orch-round10.3-items23-01/agent/extensions/lib/runtime-freshness.cjs';
const expected=JSON.parse(fs.readFileSync('C:/Users/you/pi-orch-round10.3-items23-repair-l3-03/evidence/partial18.json','utf8')).find(e=>e.relative==='agent/extensions/lib/runtime-freshness.cjs').sha256;
const {physical}=require('../lib/runtime-freshness.cjs');physical(root);const bytes=fs.readFileSync(physical(original));
assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'original public partial must be unchanged');
const copy=path.join(root,'baseline-runtime.cjs');fs.writeFileSync(copy,bytes,{flag:'wx'});const baseline=require(copy);
const file=path.join(__dirname,'runtime-freshness.test.cjs'),source=fs.readFileSync(file,'utf8');
vm.runInThisContext('(function(require,__dirname,process,console){'+source+'\n})',{filename:file})(id=>id==='../lib/runtime-freshness.cjs'?baseline:require(id),__dirname,process,console);
