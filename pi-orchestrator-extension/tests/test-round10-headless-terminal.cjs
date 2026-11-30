'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..');
(async()=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'round10-headless-terminal-'));
 for(let p=base;;p=path.dirname(p)){assert.ok(!fs.lstatSync(p).isSymbolicLink());if(p===path.dirname(p))break;}
 assert.equal(fs.realpathSync.native(base),path.resolve(base));
 const frozen=path.join(base,'offline-frozen');fs.mkdirSync(frozen);
 for(const [from,to]of [['src/streaming-redactor.cjs','streaming-redactor.cjs'],['tests/fixtures/round10-headless-sdk.mjs','sdk.mjs']])fs.copyFileSync(path.join(ROOT,from),path.join(frozen,to));
 fs.writeFileSync(path.join(frozen,'index.ts'),'// offline extension load seam');fs.writeFileSync(path.join(frozen,'cli.mjs'),'// not executed');
 const realSdk=path.join(require('../tools/round9-runtime.cjs').modules,'@earendil-works/pi-coding-agent/dist/index.js');
 const failures=[];
 try{for(const kind of ['reported','empty','whitespace','length','error','aborted','unknown']){
  const run=path.join(base,kind),cwd=path.join(base,kind+'-workspace');fs.mkdirSync(run);fs.mkdirSync(cwd);
  for(const name of ['sessions','runtime/agent','runtime/runs','runtime/next-runs','runtime/user-workflows','runtime/project-workflows','runtime/tmp','runtime/cache'])fs.mkdirSync(path.join(run,name),{recursive:true});
  // Synthetic local validation only; no provisioning, renewal or credentials.
  fs.writeFileSync(path.join(run,'runtime/agent/auth.json'),JSON.stringify({'openai-codex':{type:'oauth',access:'synthetic',refresh:'synthetic',accountId:'synthetic',expires:8640000000000000}}));
  const systemFile=path.join(run,'system.txt'),commandFile=path.join(run,'command.txt'),supervisorFile=path.join(run,'supervisor.txt');
  fs.writeFileSync(systemFile,'Offline test.');fs.writeFileSync(supervisorFile,'Summarize settled work.');
  fs.writeFileSync(commandFile,'/orchestrate run --supervision visible-main --adaptive-supervision off --planner-provider openai-codex --planner-model gpt-6-astra --executor-provider openai-codex --executor-model gpt-6.1-sol --verifier-provider openai-codex --verifier-model gpt-6.1-sol --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --paradigm plan-execute-verify --no-force-kill -- Inspect fixture');
  const config=path.join(run,'config.json');fs.writeFileSync(config,JSON.stringify({nodeExe:process.execPath,cwd,frozenRoot:frozen,extension:path.join(frozen,'index.ts'),sdkEntry:path.join(frozen,'sdk.mjs'),piCli:path.join(frozen,'cli.mjs'),runDir:run,systemFile,commandFile,supervisorFile,evidenceRoots:[],provider:'openai-codex',model:'gpt-6-astra',credentialRenewalOwner:'independent-runtime-login'}));
  const child=cp.spawn(process.execPath,[path.join(ROOT,'../agent/skills/headless-orchestration/scripts/orchestrate-host.mjs'),config],{env:{...process.env,ROUND10_HEADLESS_REAL_SDK:realSdk,ROUND10_HEADLESS_KIND:kind},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let shared='';child.stdout.on('data',chunk=>shared+=chunk);child.stderr.on('data',chunk=>shared+=chunk);
  const ended=await new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  let stage='host';try{
   assert.equal(ended.signal,null);assert.equal(ended.code,0);assert.ok(!fs.existsSync(path.join(run,'failed.json')),'host completes safely');
   const completion=JSON.parse(fs.readFileSync(path.join(run,'completion.json')));
   stage='metadata';assert.equal(completion.stopCategory,['reported','empty','whitespace'].includes(kind)?'stop':kind==='unknown'?'unknown':kind);
   assert.equal(completion.reportPresent,!['empty','whitespace'].includes(kind));assert.equal(completion.finalState,kind==='reported'?'reported':'incomplete');
   assert.equal(completion.initialOutcome,'awaiting_supervisor');
   assert.equal(completion.orchestrationOutcome,'awaiting_supervisor');assert.equal(completion.runId,'orc-terminal-fixture');assert.equal(completion.sdkSettled,true);
   const dispatch=JSON.parse(fs.readFileSync(path.join(run,'command-result.json')));
   assert.equal(dispatch.checkpoint.kind,'verifier');assert.equal(dispatch.status,'awaiting_supervisor');
   assert.equal(fs.readFileSync(path.join(cwd,'writer-count.txt'),'utf8'),'writer\n','SDK completion never replays writer');
   assert.equal(fs.readFileSync(path.join(cwd,'useful-artifact.txt'),'utf8'),'completed writer bytes');
   stage='sinks';const sinks=[shared];function scan(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())scan(file);else if(!['config.json','auth.json'].includes(entry.name))sinks.push(fs.readFileSync(file,'utf8'));}}scan(run);
   for(const value of ['provider-diagnostic-sentinel','reasoning-sentinel','credential-sentinel'])assert.ok(sinks.every(sink=>!sink.includes(value)),'safe terminal and session sinks');
   const report=fs.readFileSync(path.join(run,'report.md'),'utf8');
   if(['empty','whitespace'].includes(kind)){
    assert.match(report,/INCOMPLETE: stop=stop; final_report=absent/);
    assert.ok(!report.includes('Useful sanitized report.'),'no stale report invented');
   }else assert.ok(report.includes('Useful sanitized report.'),'useful report retained');
   console.log('PASS headless terminal '+kind);
  }catch{failures.push(kind);console.error('HEADLESS_TERMINAL_REGRESSION '+kind+' '+stage);}
 }}finally{fs.rmSync(base,{recursive:true,force:true});}
 assert.equal(failures.length,0);
})().catch(()=>{console.error('ROUND10_HEADLESS_TERMINAL_FAILED (safe categories only)');process.exitCode=1;});
