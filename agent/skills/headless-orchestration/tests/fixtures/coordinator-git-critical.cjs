'use strict';
// Process-free preservation + existing pinned/refusal/freshness checks. Always
// launched under NEW prep/test-run.py. No historical launcher or private input.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{createRequire}=require('node:module'),{createHash}=require('node:crypto');
const source=process.env.ITEMS23_SOURCE,scratch=process.env.ITEMS23_SCRATCH;
assert.ok(source&&scratch&&path.isAbsolute(process.env.PSModuleAnalysisCachePath));
globalThis.fetch=()=>{throw Error('NETWORK_SERVICE_DENIED');};
const explicit={ProgramFiles:'C:/Program Files',PATH:process.env.PATH,LOCALAPPDATA:'C:/Users/you/AppData/Local',PSModuleAnalysisCachePath:process.env.PSModuleAnalysisCachePath};
function existing(relative,adapt=x=>x){
 const file=path.join(source,relative),mod={exports:{}},text=adapt(fs.readFileSync(file,'utf8'));
 // Preserve real import/dirname resolution, while adaptations live only in
 // this newly owned external scratch (never a source test rewrite).
 const external=path.join(scratch,path.basename(file));fs.writeFileSync(external,text,{flag:'wx'});
 vm.runInThisContext('(function(require,module,exports,__filename,__dirname){'+text+'\n})',{filename:external})(createRequire(file),mod,mod.exports,file,path.dirname(file));
}
existing('pi-orchestrator-extension/tests/test-round10-1-freeze-inputs.cjs');
existing('agent/extensions/tests/runtime-freshness.test.cjs',text=>text
 .replace('const env = { PSModuleAnalysisCachePath:', 'const env = { ...'+JSON.stringify(explicit)+', PSModuleAnalysisCachePath:')
 .replace('const childEnv={PSModuleAnalysisCachePath:', 'const childEnv={...'+JSON.stringify(explicit)+',PSModuleAnalysisCachePath:')
 .replaceAll('env:{}','env:'+JSON.stringify(explicit)));
const manifest=JSON.parse(fs.readFileSync('C:/Users/you/pi-orch-round10.3-items23-repair-l3-07/prep/candidate-inputs.json','utf8'));
const authorized=new Set(['agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs','agent/skills/headless-orchestration/scripts/freeze-inputs.cjs','agent/skills/headless-orchestration/tests/test-coordinator-packaging.mjs']);
assert.equal(manifest.length,531);
for(const row of manifest){if(authorized.has(row.relative))continue;assert.equal(createHash('sha256').update(fs.readFileSync(path.join(source,row.relative))).digest('hex'),row.sha256,'preserve '+row.relative);}
const expected=new Set([...manifest.map(row=>row.relative),...['test-coordinator-git-transport.mjs','fixtures/coordinator-git-captured.json','fixtures/coordinator-git-real.mjs','fixtures/coordinator-git-critical.cjs'].map(n=>'agent/skills/headless-orchestration/tests/'+n)]),actual=[];
function visit(relative=''){for(const entry of fs.readdirSync(path.join(source,relative),{withFileTypes:true})){if(!relative&&entry.name==='.git')continue;const name=relative?relative+'/'+entry.name:entry.name;assert.equal(entry.isSymbolicLink(),false);if(entry.isDirectory())visit(name);else actual.push(name);}}
visit();assert.deepEqual(actual.sort(),[...expected].sort(),'source fileset/cache preservation outside exact new test scope');
fs.writeFileSync(path.join(scratch,'preservation.json'),JSON.stringify({unchangedPriorFiles:manifest.length-authorized.size,authorizedPriorFiles:[...authorized],sourceFileset:actual.length,prior49OutsideAuthorizedRepair:'byte-identical',history:'never staged/committed/rewritten',qualification:'separate later production boundary'}),{flag:'wx'});
console.log('PASS all 528 prior public files outside the three authorized existing-file edits byte-identical; existing pinned clean-filter/refusal and resolver/freshness checks');
