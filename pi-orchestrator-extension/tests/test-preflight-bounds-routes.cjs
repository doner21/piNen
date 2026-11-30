#!/usr/bin/env node
'use strict';
// Logical scheduling at the existing production timer and worker-I/O seams.
// No real worker, timer, signal, wall-clock deadline or forced exit.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os');
const ROOT=path.resolve(__dirname,'..'),cp=require('node:child_process');for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=()=>{throw Error('CHILD_CAPABILITY_DENIED');};require('node:module').syncBuiltinESMExports();
const ts=require(path.join(ROOT,'node_modules/typescript')),load=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false});
const judgment=load(path.join(ROOT,'src/judgment.ts')),sub=load(path.join(ROOT,'src/substrate.ts')),index=load(path.join(ROOT,'src/index.ts')),generation=load(path.join(ROOT,'src/process-generation.ts'));
function declaration(file,name){
 const text=fs.readFileSync(path.join(ROOT,file),'utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
 const node=ast.statements.find(n=>n.name?.text===name||n.declarationList?.declarations.some(d=>d.name?.text===name));
 assert.ok(node,'production declaration '+file+' '+name);return node.getText(ast).replace(/^export\s+/,'');
}
// This extracted preflight needs its private diagnostic closure, not a copied
// classifier. Keep one production WeakMap and the host Error identity in the
// same VM as its production writers/readers. Other fixtures stay independent.
const healthDeclarations=['providerHealthErrors','classifyProviderHealthError','withProviderHealthError'].map(name=>declaration('src/substrate.ts',name)).join('\n');
const privateDiagnostic='synthetic-private-provider-body';
async function run(extra={},options={}){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'preflight-bounds-')),agent=path.join(cwd,'agent');fs.mkdirSync(agent);
 fs.writeFileSync(path.join(agent,'settings.json'),JSON.stringify({defaultProvider:'openai-codex',defaultModel:'gpt-5.6-sol',retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}}}));
 const prior=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=agent;
 let now=0,timer;const calls=[],updates=[],schedules=[];
 class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 class Controller{signal={aborted:false,addEventListener(){},removeEventListener(){}};abort(){this.signal.aborted=true;}}
 const outer={aborted:false,addEventListener(){},removeEventListener(){}};
 const params={cwd,allowLocalModel:false,plannerAgent:'planner',executorAgent:'coder',verifierAgent:'reviewer',...extra},agents=new Map(['planner','coder','reviewer'].map(name=>[name,{name}]));
 index.resolveConfiguredRoleDefaults(params,agents);
 const context=vm.createContext({...judgment,Date:Clock,Math,Map,Number,Error,PreflightOwnershipFence:sub.PreflightOwnershipFence,SubagentInfrastructureError:sub.SubagentInfrastructureError,RetryCleanupError:generation.RetryCleanupError,AbortController:Controller,
  formatRoutedModel:(p,m)=>p+'/'+m,preflightBoundFromEnv:(name,value)=>name==='ORCHESTRATE_PREFLIGHT_TIMEOUT_MS'?options.pingMs??180:options.totalMs??700,PREFLIGHT_PING_TIMEOUT_MS:20000,PREFLIGHT_TOTAL_TIMEOUT_MS:60000,
  setTimeout:(fn,ms)=>{timer={fn,ms,unref(){}};schedules.push(ms);return timer;},clearTimeout(){},
  assessResultProcessTrees:()=>[{status:'clean'}],
  spawnSubagent:async(name,task,opts)=>{
   const route=opts.modelOverride;calls.push({...route,agentName:name,at:now});
   if(route.provider==='badprov')throw context.withProviderHealthError(Error('transport '+privateDiagnostic),context.classifyProviderHealthError('model not found; '+privateDiagnostic,route.provider,route.model));
   if(route.provider==='hangprov'){
    if(options.abort){now+=70;outer.aborted=true;throw Error('offline interrupted I/O; '+privateDiagnostic);}
    now+=timer.ms;timer.fn();throw Error('offline pending I/O settled; '+privateDiagnostic);
   }
   now++;return {text:'pong',events:3};
  }
 });
 const code=healthDeclarations+'\n'+declaration('src/substrate.ts','preflightProviderHealth')+'\n'+declaration('src/index.ts','runProviderPreflight')+';globalThis.route=runProviderPreflight;';vm.runInContext(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 let error;
 try{await context.route(params,agents,{provider:'conversation-provider',model:'conversation-model'},options.abort?outer:undefined,text=>updates.push(text));}catch(e){error=e;}
 finally{if(prior===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=prior;fs.rmSync(cwd,{recursive:true,force:true});}
 assert.ok(!JSON.stringify({updates,message:error?.message,providerError:error?.providerError}).includes(privateDiagnostic),'production public classification/progress never exposes raw provider text');
 return {params,agents,calls,updates:updates.join('\n'),error,logicalMs:now,schedules};
}
const required=['defaults','fallback','terminal','budget','abort'],executed=[];let active='defaults',completed=false;
process.exitCode=1;
process.once('beforeExit',()=>{if(!completed)console.error('PREFLIGHT_BOUNDS_ROUTES_INCOMPLETE case='+active+' completed='+executed.length+'/5');});
function finish(name){assert.equal(active,name);executed.push(name);console.log('PASS bounds case '+name);}
(async()=>{
 const defaults=await run({verifierProvider:'zai',verifierModel:'glm-5.2'});assert.equal(defaults.error,undefined);
 assert.deepEqual(defaults.calls.map(c=>[c.provider,c.model]),[['openai-codex','gpt-5.6-sol'],['zai','glm-5.2']],'configured planner/executor dedupe; explicit verifier wins');
 for(const role of ['planner','coder','reviewer'])assert.deepEqual([defaults.agents.get(role).provider,defaults.agents.get(role).model],['openai-codex','gpt-5.6-sol']);
 assert.ok(!defaults.calls.some(c=>c.provider==='conversation-provider'||c.model==='conversation-model'),'conversation decoy is not role authority');finish('defaults');
 active='fallback';
 const fallback=await run({plannerProvider:'hangprov',plannerModel:'hang-model',plannerFallbackProvider:'openai-codex',plannerFallbackModel:'gpt-5.6-sol'});assert.equal(fallback.error,undefined);assert.match(fallback.updates,/type=timeout/);assert.match(fallback.updates,/planner re-routed to fallback 1 openai-codex\/gpt-5\.6-sol/);assert.deepEqual([fallback.params.plannerProvider,fallback.params.plannerModel],['openai-codex','gpt-5.6-sol']);assert.equal(fallback.calls.filter(c=>c.provider==='hangprov').length,2);assert.ok(fallback.logicalMs<=700);
 assert.deepEqual(fallback.calls.map(c=>[c.provider,c.model]),[['hangprov','hang-model'],['hangprov','hang-model'],['openai-codex','gpt-5.6-sol'],['openai-codex','gpt-5.6-sol']],'identical primary retry, other roles, then successful configured fallback');finish('fallback');
 active='terminal';
 const failed=await run({plannerProvider:'badprov',plannerModel:'bad-primary',plannerFallbackProvider:'badprov',plannerFallbackModel:'bad-fallback'});assert.match(failed.error?.message,/PREFLIGHT FAILURE/);assert.equal(failed.calls.filter(c=>c.provider==='badprov').length,2,'both primary and fallback attempted once');assert.ok(failed.calls.every(c=>c.agentName==='preflight'),'no work dispatch after terminal preflight failure');
 assert.ok(failed.error instanceof Error,'shared host Error identity');assert.equal(failed.error.providerError?.type,'not_found','production attached unavailable diagnostic survives the private WeakMap');assert.equal(failed.error.providerError?.provider,'badprov');assert.equal(failed.error.providerError?.model,'bad-primary');assert.match(failed.updates,/fallback 1 .* also failed: .*type=not_found/);assert.deepEqual(failed.calls.filter(c=>c.provider==='badprov').map(c=>c.model),['bad-primary','bad-fallback']);assert.equal(failed.params.plannerModel,'bad-primary','terminal failure does not apply fallback');finish('terminal');
 active='budget';
 const budget=await run({plannerProvider:'hangprov',plannerModel:'primary',plannerFallbackProvider:'hangprov,hangprov',plannerFallbackModel:'fallback-1,fallback-2'},{pingMs:180,totalMs:320});assert.match(budget.error?.message,/PREFLIGHT TOTAL TIMEOUT/);assert.equal(budget.logicalMs,320);assert.deepEqual(budget.schedules.slice(0,2),[180,140],'retry uses remaining shared budget');assert.ok(!budget.calls.some(c=>c.model.startsWith('fallback-')),'exhausted total budget forbids fallback dispatch');
 assert.equal(budget.calls.length,2);assert.deepEqual(budget.schedules,[180,140],'no fresh logical budget after exhaustion');assert.equal(budget.params.plannerModel,'primary');finish('budget');
 active='abort';
 const aborted=await run({plannerProvider:'hangprov',plannerModel:'abort-me',plannerFallbackProvider:'openai-codex',plannerFallbackModel:'gpt-5.6-sol'},{pingMs:500,totalMs:900,abort:true});assert.match(aborted.error?.message,/PREFLIGHT ABORTED/);assert.equal(aborted.calls.length,1);assert.equal(aborted.logicalMs,70);assert.ok(!aborted.updates.includes('trying fallback'));
 assert.equal(aborted.params.plannerModel,'abort-me','abort cannot apply even a configured fallback');finish('abort');
 assert.deepEqual(executed,required);completed=true;process.exitCode=0;
 console.log('PASS preflight-bounds-routes 5/5: configured defaults, explicit verifier, fallback, terminal failure, timeout, abort, logical total budget; zero children/real scheduling');
})().catch(error=>{console.error('PREFLIGHT_BOUNDS_ROUTES_FAILED '+error.name+' '+error.message);process.exitCode=1;});
