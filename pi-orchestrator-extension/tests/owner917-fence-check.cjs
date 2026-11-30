'use strict';
// Provider-free: exercises the real production fence. No SDK/host/provider or worker is created.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {AsyncResource}=require('node:async_hooks');
const {withHealthOnlyFence,assertHealthOnlyRequest,assertHealthOnlyHost}=require('../src/health-only-fence.cjs');
const valid=(model='gpt-6-astra:high')=>({optionKeys:['admission','agents','cwd','allowLocalModel','signal','modelOverride','disableProviderRefusalRetry','waitForSettlement','phaseMutates'],allowLocalModel:false,agentName:'preflight',task:'Reply with the single word: pong',profile:{name:'preflight',tools:[]},route:{provider:'openai-codex',model},role:'health',batchKind:'health',phaseMutates:false,waitForSettlement:true,disableProviderRefusalRetry:true});
async function main(output){
 assert.equal(path.resolve(output),output);const parent=path.dirname(output);assert.equal(fs.realpathSync.native(parent),parent);for(let at=parent;;at=path.dirname(at)){assert(!fs.lstatSync(at).isSymbolicLink());if(path.dirname(at)===at)break;}assert(!fs.existsSync(output));
 for(const root of [path.resolve(__dirname,'../..'), 'C:\\Users\\you\\.pi']){const r=path.relative(root,output);assert(r==='..'||r.startsWith('..'+path.sep)||path.isAbsolute(r));}
 fs.mkdirSync(output);assert.equal(fs.realpathSync.native(output),output);
 const checks=[];let creationEffects=0;
 for(const ctx of [{},{model:{provider:'fallback',id:'gpt-6-astra'},thinkingLevel:'high'},{model:{provider:'openai-codex',id:'gpt-6.1-sol'},thinkingLevel:'high'},{model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'low'}]) assert.throws(()=>assertHealthOnlyHost(ctx),/HEALTH_ONLY_EXACT_ASTRA_HIGH_REQUIRED/);
 checks.push('reject-nonexact-host-route-projections-not-host-proof');
 const requestThenCreate=r=>{assertHealthOnlyRequest(r);creationEffects++;};
 // Ordinary real-L3 calls do not evaluate even a projection when not enclosed.
 assertHealthOnlyRequest(()=>{throw Error('ordinary projection must remain unevaluated');});checks.push('normal-path-untouched');
 for(const role of ['planner','executor','verifier','coder','product','preflight']){
  await withHealthOnlyFence(async()=>{const before=creationEffects;const r={...valid(),agentName:role,role};assert.throws(()=>requestThenCreate(r),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);assert.equal(creationEffects,before);});checks.push('reject-'+role+'-before-effects');
 }
 const mutations=[r=>r.profile.tools.push('read'),r=>r.profile.tools.push('bash'),r=>r.profile.skills=['anything'],r=>r.profile.systemPrompt='custom',r=>r.phaseMutates=true,r=>r.waitForSettlement=false,r=>r.disableProviderRefusalRetry=false,r=>r.infrastructureRetry={},r=>r.verifier=true,r=>r.entitlement={kind:'retry'},r=>r.batchKind='work',r=>r.task='plan',r=>r.route.model='gpt-6-astra:low',r=>r.route.provider='fallback'];
 for(let i=0;i<mutations.length;i++){await withHealthOnlyFence(async()=>{const r=valid();mutations[i](r);const before=creationEffects;assert.throws(()=>requestThenCreate(r),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);assert.equal(creationEffects,before);});checks.push('negative-'+i);}
 for(const key of ['readOnly','workerExecutionConstraints','policyRetryBudget','phaseResultFile','abortSurvival','executorContinuation','onProgress']){await withHealthOnlyFence(async()=>{const r=valid();r.optionKeys.push(key);assert.throws(()=>requestThenCreate(r),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);});checks.push('refuse-option-'+key);}
 await withHealthOnlyFence(async()=>{const r=valid();r.route.modelIsPiDefault=true;assert.throws(()=>requestThenCreate(r),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);});checks.push('refuse-default-route-provenance');
 const qualified=await withHealthOnlyFence(async()=>{assertHealthOnlyRequest(valid());assertHealthOnlyRequest(valid('gpt-6.1-sol:high'));assert.throws(()=>assertHealthOnlyRequest(valid()),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);return 'fence-only-not-health';});
 assert.equal(qualified.facts.admittedHealthRequests,2);assert.equal(qualified.facts.realRoleRequests,0);checks.push('two-exact-routes-once-only');
 let late;await withHealthOnlyFence(async()=>{late=AsyncResource.bind(()=>requestThenCreate(valid()));});assert.throws(late,/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);checks.push('late-context-permanently-closed');
 await withHealthOnlyFence(async()=>{await assert.rejects(withHealthOnlyFence(async()=>{}),/HEALTH_ONLY_ROLE_REQUEST_REFUSED/);});checks.push('nested-fence-refused');
 assert.equal(creationEffects,0);
 const worker=fs.readFileSync(path.join(__dirname,'../src/worker-launch.ts'),'utf8');const fn=worker.slice(worker.indexOf('export async function spawnSubagent('));assert(fn.indexOf('assertHealthOnlyRequest(')<fn.indexOf('if (!options.admission)'));assert(fn.indexOf('assertHealthOnlyRequest(')<fn.indexOf('allocatePhaseEvidence('));
 const index=fs.readFileSync(path.join(__dirname,'../src/index.ts'),'utf8');const factory=index.slice(index.indexOf('export default function'));const delegation=factory.indexOf('ordinary().default(pi)');assert(delegation>=0);assert(factory.indexOf('registerPreparedHealthOnly(pi,')<delegation);
 const session=fs.readFileSync(path.join(__dirname,'../src/health-only-session.ts'),'utf8');assert(session.includes('triggerTurn:false'));assert(!session.includes('runFromParams('));
 const health=fs.readFileSync(path.join(__dirname,'../src/health-only.ts'),'utf8');assert(health.indexOf('const fd=fs.openSync(localPath,')<health.indexOf('owner=createFreshRunAdmission('));assert(health.includes('timeoutMs:88_000')&&health.includes('totalTimeoutMs:300_000')&&health.includes('absoluteDeadline:deadline')&&health.includes('maxRetries:0')&&health.includes('requirePong:true'));
 for(const token of ['setTimeout(','setInterval(','process.kill(','process.exit(','spawnSubagent("planner"'])assert(!health.includes(token));
 checks.push('production-entry-guard-placement-and-return');
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({providerFree:true,notHostOrHealthOrNativeProof:true,checks,creationEffects,passed:true},null,2)+'\n',{flag:'wx',encoding:'utf8'});
}
if(require.main===module)main(process.argv[2]).catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={main};
