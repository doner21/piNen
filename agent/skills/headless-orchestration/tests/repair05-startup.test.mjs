import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { prepareCoordinator, literalCommand, physicalBudget } from '../scripts/prepare-coordinator.mjs';
import { runStockHost } from '../scripts/orchestrate-host.mjs';
import { validateConfig } from '../scripts/launch.mjs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require=createRequire(import.meta.url);
const root=process.env.ITEMS23_SCRATCH;
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_DENIED');};
for(const malformed of [true,false]){
 const dir=path.join(root,malformed?'malformed':'validation');fs.mkdirSync(dir);
 fs.writeFileSync(path.join(dir,'request.json'),malformed?'{':JSON.stringify({runDir:'not-owned',launchId:'bad'}));
 await prepareCoordinator(path.join(dir,'request.json')).catch(()=>{});
 assert.ok(fs.existsSync(path.join(dir,'failed.json')),'preparer validation must publish sanitized failure');
 const failure=JSON.parse(fs.readFileSync(path.join(dir,'failed.json'),'utf8'));
 assert.equal(failure.stage,'request-validation');assert.match(failure.code,/REQUEST/);assert.equal(failure.verdict,'unknown');
}
assert.match(literalCommand({cwd:path.join(root,'workspace'),writeSet:['allowed.txt'],evidenceRoots:[],task:'Approved brief.'},physicalBudget({healthRoutes:[]})),/--automatic-plan-approval on/);
const source=process.env.ITEMS23_SOURCE,frozen=process.env.ITEMS23_FROZEN;
const selector=require(path.join(source,'agent/shared-login/selector.cjs'));selector.selection=()=>undefined;
const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}));
process.env.PI_LIVE_SOURCE_ROOT=source;process.env.PI_LIVE_CLI_PATH=path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
const rows=[];
for(const kind of ['metadata','selection','freeze','admission','metadata-load','host-launch']){
 const dir=path.join(root,'prepare-'+kind);fs.mkdirSync(dir);
 const request={runDir:dir,launchId:randomUUID(),level:kind==='freeze'?3:2,cwd:path.join(root,'workspace'),sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],task:'Original approved brief.',publicModels:kind==='metadata'?[]:models,frozenReason:'Deliberate public fixture'};
 const file=path.join(dir,'request.json');fs.writeFileSync(file,JSON.stringify(request));
 const deps={selection:async()=>kind==='selection'?undefined:dir,
  admit:async()=>{if(kind==='admission')throw Object.assign(Error('PRIVATE_PROVIDER_DIAGNOSTIC'),{code:'EACCES'});},
  freezePublic:()=>{throw Error('MATCHING_PREBUILT_OBSERVER_REQUIRED');},
  loadMetadataSdk:async()=>{if(kind==='metadata-load')throw Error('PRIVATE_PROVIDER_DIAGNOSTIC');return{ModelRuntime:{create:async()=>({getModel:(provider,id)=>models.find(m=>m.provider===provider&&m.id===id)})}};},
  startHost:()=>{throw Object.assign(Error('PRIVATE_PROVIDER_DIAGNOSTIC'),{code:'ENOENT'});}};
 await prepareCoordinator(file,deps);
 const bytes=fs.readFileSync(path.join(dir,'failed.json'),'utf8');assert.ok(!bytes.includes('PRIVATE_PROVIDER_DIAGNOSTIC'));
 const record=JSON.parse(bytes),stage={metadata:'public-model-metadata',selection:'shared-selection',freeze:'freeze-public',admission:'shared-admission','metadata-load':'public-model-metadata','host-launch':'host-launch'}[kind];
 assert.equal(record.stage,stage,kind);assert.equal(record.verdict,'unknown');assert.ok(record.code);rows.push({kind,stage:record.stage,code:record.code,systemCode:record.systemCode});
 if(fs.existsSync(path.join(dir,'run/config.json')))assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'run/config.json'),'utf8')).automaticPlanApproval,true);
}
// Actual stock-host configuration, admission, imported SDK and event-file open
// boundaries, with no AgentSession/model/service ever created.
for(const kind of ['config','admission','import','open']){
 const base=path.join(root,'stock-'+kind),runDir=path.join(base,'run'),input=path.join(base,'public');
 for(const dir of [runDir,input])fs.mkdirSync(dir,{recursive:true});
 for(const dir of ['sessions','runtime/agent','runtime/runs','runtime/next-runs','runtime/user-workflows','runtime/project-workflows','runtime/tmp','runtime/cache'])fs.mkdirSync(path.join(runDir,dir),{recursive:true});
 const extension=path.join(input,'index.ts'),sdkEntry=path.join(input,'sdk.mjs'),piCli=path.join(input,'cli.js');
 fs.mkdirSync(path.join(input,'agent/shared-login'),{recursive:true});
 fs.writeFileSync(path.join(input,'agent/shared-login/selector.cjs'),'exports.selection=()=>undefined;');
 fs.writeFileSync(extension,'export default function(){}');fs.writeFileSync(piCli,'');
 fs.writeFileSync(sdkEntry,kind==='import'?'this is not a valid module !':'export const fixture=true;');
 fs.copyFileSync(path.join(source,'pi-orchestrator-extension/src/streaming-redactor.cjs'),path.join(input,'streaming-redactor.cjs'));
 const cfg={nodeExe:process.execPath,cwd:path.join(root,'workspace'),frozenRoot:input,runDir,extension,sdkEntry,piCli,evidenceRoots:[],provider:kind==='config'?'refused':'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',verifierModel:'gpt-6-astra',automaticPlanApproval:true,
  systemFile:path.join(runDir,'system.md'),supervisorFile:path.join(runDir,'supervisor.md'),commandFile:path.join(runDir,'command.txt')};
 for(const name of ['system.md','supervisor.md'])fs.writeFileSync(path.join(runDir,name),'fixture');
 fs.writeFileSync(cfg.commandFile,literalCommand({cwd:cfg.cwd,writeSet:['allowed.txt'],evidenceRoots:[],task:'Fixture'},physicalBudget({healthRoutes:[]})));
 const file=path.join(runDir,'config.json');fs.writeFileSync(file,JSON.stringify(cfg));
 if(kind==='open')fs.writeFileSync(path.join(runDir,'events.jsonl'),'preserve');
 await runStockHost(file,{validate:file=>validateConfig(file,{requireLogin:false}),admit:async()=>{if(kind==='admission')throw Object.assign(Error('PRIVATE_PROVIDER_DIAGNOSTIC'),{code:'EACCES'});}});
 const bytes=fs.readFileSync(path.join(runDir,'launch-failed.json'),'utf8');assert.ok(!bytes.includes('PRIVATE_PROVIDER_DIAGNOSTIC'));
 const record=JSON.parse(bytes);assert.equal(record.stage,{config:'config-validation',admission:'shared-admission',import:'sdk-import',open:'events-open'}[kind]);assert.equal(record.verdict,'unknown');assert.ok(record.action);
 if(kind==='open')assert.equal(record.systemCode,'EEXIST');rows.push({kind:'stock-'+kind,stage:record.stage,code:record.code,systemCode:record.systemCode});
}
fs.writeFileSync(path.join(root,'startup-matrix.json'),JSON.stringify(rows,null,2));
console.log('PASS preparer validation/stage matrix, actual stock config/admission/SDK import/event-open failures, sanitized useful records, approved approval ON');
