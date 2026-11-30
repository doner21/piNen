// Registered SDK tool -> existing scheduler bridge -> launchRequest -> actual
// prepareCoordinator -> stock startPreparedHost. Causal gates independently
// withhold preparation and host completion; no providers/services or timers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url), cp = require('node:child_process');
const originalSpawn = cp.spawn;
const source = process.env.ITEMS23_SOURCE, frozen = process.env.ITEMS23_FROZEN, root = process.env.ITEMS23_SCRATCH;
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const cwd = path.join(root, 'workspace'), agentDir = path.join(root, 'agent'); fs.mkdirSync(path.join(agentDir, 'agents'));
process.env.PI_LIVE_CLI_PATH = path.join(frozen, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'); process.env.PI_LIVE_SOURCE_ROOT = source;
for (const key of ['RUNS_ROOT','NEXT_RUNS_ROOT','USER_WORKFLOWS_ROOT','PROJECT_WORKFLOWS_ROOT']) { const dir=path.join(root,key);fs.mkdirSync(dir);process.env['PI_ORCHESTRATOR_'+key]=dir; }
globalThis.fetch = () => { throw Error('PROVIDER_SERVICE_ACCESS_DENIED'); };
const pipe = '\\\\.\\pipe\\items23-gates-' + randomUUID();
fs.writeFileSync(path.join(root,'fixture-gate.json'),JSON.stringify({pipe,owner:'model-free-causal-fixture',acceptance:false}),{flag:'wx'});
const server = createServer(), sockets = new Map();
let releaseAll = false, prepareConnected, hostConnected;
const preparation = new Promise(resolve => { prepareConnected=resolve; });
const completion = new Promise(resolve => { hostConnected=resolve; });
server.on('connection', socket => { let tag='';socket.on('error',()=>{});socket.on('end',()=>{if(!socket.writableEnded)socket.end();});socket.on('data',data=>{tag+=data.toString();if(!['prepare','host'].includes(tag))return;sockets.set(tag,socket);if(releaseAll)socket.end('release');if(tag==='prepare')prepareConnected(socket);else hostConnected(socket);}); });
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
let child, closed, session, loader;
cp.spawn = (command,args,options) => {
 assert.equal(options.windowsHide,true);assert.equal(options.stdio[0],'ignore');assert.ok(Number.isInteger(options.stdio[1])&&Number.isInteger(options.stdio[2]),'no caller pipes');
 assert.equal(options.env.PSModuleAnalysisCachePath,process.env.PSModuleAnalysisCachePath);
 assert.equal(options.env.ProgramFiles,'C:/Program Files');assert.ok(options.env.PATH.includes('Git/bin'));
 assert.equal(options.env.PI_SESSION_ID,undefined);assert.equal(options.env.PI_MODEL,undefined);
 const request=path.join(options.cwd,'request.json');assert.ok(fs.existsSync(request));
 child=originalSpawn(process.execPath,[path.join(fixtures,'items23-causal-preparer.mjs'),request],{...options,env:{...options.env,ITEMS23_SOURCE:source,ITEMS23_GATE:pipe,ITEMS23_HOST_FIXTURE:path.join(fixtures,'items23-causal-host.mjs')},windowsHide:true});
 closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));return child;
};
const launchModule=require('../../../extensions/headless-coordinator/launch.cjs');
const launchRequest=launchModule.launchRequest;
// This fixture isolates the nonwaiting call/preparation/completion boundaries;
// the actual creation-bound whole-launch path is checked independently.
launchModule.launchRequest=input=>launchRequest(input,{ownLaunch:false,spawnChild:cp.spawn});
try {
 const sdk=await import(pathToFileURL(path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
 const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
 const model={provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:10000,maxTokens:1000};
 const modelRuntime=new Proxy({}, {get(_t,key){if(key==='getModel')return(provider,id)=>provider==='openai-codex'?{provider,id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}:model;if(key==='getAll'||key==='getAvailable')return()=>[];return()=>{throw Error('PROVIDER_SERVICE_DENIED');};}});
 loader=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
  additionalExtensionPaths:[path.join(source,'agent/extensions/headless-coordinator/index.ts'),path.join(source,'agent/extensions/agent-scheduler/index.ts')],systemPrompt:'Offline launch fixture.'});
 await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
 ({session}=await sdk.createAgentSession({cwd,agentDir,modelRuntime,model,settingsManager,resourceLoader:loader,tools:['headless_coordinator'],sessionManager:sdk.SessionManager.create(cwd,path.join(root,'sessions'))}));
 await session.bindExtensions({mode:'json'});
 let turn=0;session.agent.streamFunction=()=>{const message={role:'assistant',api:'offline',provider:'fixture',model:'offline',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:turn++===0?'toolUse':'stop',content:[]};if(message.stopReason==='toolUse')message.content=[{type:'toolCall',id:'launch',name:'headless_coordinator',arguments:{action:'launch',level:2,task:'Complete original binding fixture brief.',cwd,sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[]}}];return{async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};};
 await session.agent.prompt('Call the registered one-call launcher.');
 const result=session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId==='launch');
 assert.equal(result.isError,false);assert.equal(result.details.startup,'not-confirmed');assert.ok(result.details.checkIn.id);
 assert.equal(fs.existsSync(path.join(result.details.runDir,'prepared.json')),false,'registered result returns BEFORE preparation');
 const publicRequest=JSON.parse(fs.readFileSync(path.join(result.details.runDir,'request.json'),'utf8'));
 assert.ok(publicRequest.publicModels?.some(m=>m.provider==='openai-codex'&&m.id==='gpt-6.1-sol'),'NAMED_PUBLIC_SOL_METADATA_MUST_CROSS_ONE_CALL_BOUNDARY');
 const gate=await Promise.race([preparation,closed.then(()=>{throw Error('PREPARER_CLOSED_BEFORE_GATE');})]);
 assert.equal(sockets.has('host'),false);gate.write('release');
 const host=await completion;
 assert.ok(fs.existsSync(path.join(result.details.runDir,'prepared.json')));assert.equal(fs.existsSync(path.join(result.details.runDir,'run/completion.json')),false,'host completion independently withheld');
 host.write('release');
 const done=await closed;assert.deepEqual(done,{code:0,signal:null});
 const store=JSON.parse(fs.readFileSync(path.join(agentDir,'scheduler.json'),'utf8'));
 const pending=Object.values(store.schedules).filter(s=>s.status==='pending');
 assert.equal(pending.length,1);assert.equal(pending[0].successorInMinutes,10);assert.ok(pending[0].targetSessionFile);
 console.log('PASS real registered one-call returns before independent preparation/host gates; actual scheduler ten-minute single session-fenced backup; DEVNULL/files');
} finally {
 launchModule.launchRequest=launchRequest;cp.spawn=originalSpawn;releaseAll=true;for(const socket of sockets.values())if(!socket.writableEnded&&!socket.destroyed)socket.end('release');
 if(child)await closed;
 if(loader)for(const ext of loader.getExtensions().extensions)for(const handler of ext.handlers?.get('session_shutdown')||[])await handler({},{});
 session?.dispose();await new Promise(resolve=>server.close(resolve));
}
