// Causal registered status -> existing projection -> existing scheduler paths.
// Baseline entry materializes only exact hash-checked PUBLIC partial bytes into
// fresh external scratch; it never imports/runs anything in the old candidate.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
const require=createRequire(import.meta.url), actual=process.env.ITEMS23_SOURCE, frozen=process.env.ITEMS23_FROZEN, parent=process.env.ITEMS23_SCRATCH;
const {physical}=require('../lib/runtime-freshness.cjs');physical(parent);
const root=path.join(parent,'status-causal');assert.equal(fs.existsSync(root),false);fs.mkdirSync(root);physical(root);
let source=actual;
const put=(base,name,data)=>{const file=path.join(base,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));};
if(process.env.ITEMS23_STATUS_BASELINE==='1'){
 source=path.join(root,'baseline');fs.mkdirSync(source);
 const manifest=JSON.parse(fs.readFileSync('C:/Users/you/pi-orch-round10.3-items23-repair-l3-03/evidence/partial18.json','utf8'));
 for(const relative of ['agent/extensions/headless-coordinator/index.ts','agent/extensions/headless-coordinator/launch.cjs','agent/extensions/lib/runtime-freshness.cjs','agent/extensions/agent-scheduler/index.ts']){
  const file=physical(path.join('C:/Users/you/pi-orch-round10.3-items23-01',relative));
  const bytes=fs.readFileSync(file);assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.find(e=>e.relative===relative).sha256,'original public partial bytes must be unchanged');put(source,relative,bytes);
 }
 put(source,'pi-orchestrator-extension/src/streaming-redactor.cjs',fs.readFileSync(path.join(actual,'pi-orchestrator-extension/src/streaming-redactor.cjs')));
}
const cwd=path.join(root,'workspace'),agentDir=path.join(root,'agent'),run=path.join(root,'launch/run');
for(const dir of [cwd,agentDir,path.join(root,'local'),path.join(root,'sessions'),...['host','sessions','runtime/agent','runtime/runs/current','runtime/next-runs','runtime/user-workflows','runtime/project-workflows','runtime/tmp','runtime/cache'].map(d=>path.join(run,d))])fs.mkdirSync(dir,{recursive:true});
process.env.PI_CODING_AGENT_DIR=agentDir;process.env.PI_LIVE_SOURCE_ROOT=source;process.env.PI_LIVE_CLI_PATH=path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_ACCESS_DENIED');};
const sdk=await import(pathToFileURL(path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
const model={provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:10000,maxTokens:1000};
const modelRuntime=new Proxy({}, {get(_t,key){if(key==='getModel')return()=>model;if(key==='getAll'||key==='getAvailable')return()=>[];return()=>{throw Error('PROVIDER_SERVICE_DENIED');};}});
const loader=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,additionalExtensionPaths:[path.join(source,'agent/extensions/headless-coordinator/index.ts'),path.join(source,'agent/extensions/agent-scheduler/index.ts')],systemPrompt:'Offline status fixture.'});
let session;
try{
 await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
 const manager=sdk.SessionManager.create(cwd,path.join(root,'sessions'));
 ({session}=await sdk.createAgentSession({cwd,agentDir,settingsManager,modelRuntime,model,resourceLoader:loader,tools:['headless_coordinator','agent_scheduler'],sessionManager:manager}));
 await session.bindExtensions({mode:'json'});
 const launchId=randomUUID(),launch=path.dirname(run),config={nodeExe:process.execPath,cwd,frozenRoot:frozen,runDir:run,evidenceRoots:[],provider:'openai-codex',model:'gpt-6-astra',extension:path.join(frozen,'pi-orchestrator-extension/src/index.ts'),sdkEntry:path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/index.js'),piCli:process.env.PI_LIVE_CLI_PATH,systemFile:path.join(run,'system.md'),supervisorFile:path.join(run,'supervisor.md'),commandFile:path.join(run,'command.txt')};
 put(launch,'launch.json',{launchId,level:3,ownerSessionFile:manager.getSessionFile()});put(launch,'prepared.json',{level:3,runDir:run,configPath:path.join(run,'config.json')});put(run,'config.json',config);put(run,'command-result.json',{runId:'current'});put(run,'runtime/runs/current/state.json',{runId:'current',phases:[]});
 for(const name of ['system.md','supervisor.md'])put(run,name,'fixture');
 put(run,'command.txt','/orchestrate run --supervision visible-main --adaptive-supervision off --paradigm plan-execute-verify --planner-provider openai-codex --planner-model gpt-6-astra --executor-provider openai-codex --executor-model gpt-6.1-sol --verifier-provider openai-codex --verifier-model gpt-6.1-sol --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --no-force-kill -- fixture');
 put(run,'host/launch.mjs',`import {readCurrentProjection as read} from ${JSON.stringify(pathToFileURL(path.join(actual,'agent/skills/headless-orchestration/scripts/launch.mjs')).href)};export async function readCurrentProjection(...args){process.env.LOCALAPPDATA=${JSON.stringify(path.join(root,'local'))};return read(...args);}`);
 async function drive(name,args,id){let turn=0;session.agent.streamFunction=()=>{const message={role:'assistant',api:'offline',provider:'fixture',model:'offline',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:turn++===0?'toolUse':'stop',content:[]};if(message.stopReason==='toolUse')message.content=[{type:'toolCall',id,name,arguments:args}];return{async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};};await session.agent.prompt('Registered tool fixture.');return session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId===id);}
 await drive('agent_scheduler',{action:'schedule',message:'fixture',delayMinutes:10,successorInMinutes:10,targetSessionFile:'current'},'seed');
 const store=path.join(agentDir,'scheduler.json'),bytes=fs.readFileSync(store,'utf8'),env=JSON.stringify(process.env),directory=sdk.getAgentDir();
 const result=await drive('headless_coordinator',{action:'status',launchId,runDir:launch},'status');
 assert.equal(result.isError,false);assert.ok(result.details.projection?.observedAt,'existing projection must execute');
 assert.ok(JSON.stringify(process.env)===env,'REGISTERED_STATUS_MUTATED_PARENT_ENV');
 assert.equal(sdk.getAgentDir(),directory);assert.ok(fs.readFileSync(store,'utf8')===bytes,'REGISTERED_STATUS_MUTATED_SCHEDULER_STORE');
 console.log('PASS registered status causal isolation through existing real projection and scheduler store/path');
}finally{
 for(const ext of loader.getExtensions().extensions)for(const handler of ext.handlers?.get('session_shutdown')||[])await handler({},{});
 session?.dispose();
}
