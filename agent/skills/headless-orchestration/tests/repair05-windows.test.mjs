// Actual Windows prepare bridge -> preparer -> stock host bridge. The existing
// native observer covers all descendants, including one created AFTER root close.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {createServer} from 'node:net';import {randomUUID} from 'node:crypto';
const require=createRequire(import.meta.url),source=process.env.ITEMS23_SOURCE,frozen=process.env.ITEMS23_FROZEN,root=process.env.ITEMS23_SCRATCH;
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_DENIED');};
process.env.PI_LIVE_SOURCE_ROOT=source;process.env.PI_LIVE_CLI_PATH=path.join(frozen,'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
const own=await createRequire(process.env.PI_LIVE_CLI_PATH)('jiti')(import.meta.url,{interopDefault:true,moduleCache:false,fsCache:false}).import(path.join(frozen,'pi-orchestrator-extension/src/worker-ownership.ts'));
const launch=require('../../../extensions/headless-coordinator/launch.cjs');
const pipe='\\\\.\\pipe\\repair05-'+randomUUID(),server=createServer(),sockets=new Map(),ready=new Map();
for(const tag of ['prepare','host','descendant'])ready.set(tag,{});
for(const r of ready.values())r.promise=new Promise(resolve=>{r.resolve=resolve;});
server.on('connection',s=>{let tag='';s.on('error',()=>{});s.on('end',()=>s.end());s.on('data',data=>{tag+=data;if(ready.has(tag)){sockets.set(tag,s);ready.get(tag).resolve(s);}});});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
const publicModels=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}));
let child,rootExit,closed,publishClosure;
const wholeClosed=new Promise(resolve=>{publishClosure=resolve;});
try{
 const result=launch.launchRequest({level:2,task:'Original approved fixture task.',cwd:path.join(root,'workspace'),sourceRoot:source,writeSet:['allowed.txt'],evidenceRoots:[],publicModels,ownerSessionFile:'fixture-owner'}, {onClosure:publishClosure,loadOwnership:async()=>({...own,spawnOwnedWorker:async(command,args,options)=>{
  assert.match(command,/WindowsPowerShell.*powershell.exe$/i);assert.equal(options.env.PSModuleAnalysisCachePath,process.env.PSModuleAnalysisCachePath);
  const script=Buffer.from(args.at(-1),'base64').toString('utf16le').replaceAll(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs'),path.join(source,'agent/skills/headless-orchestration/tests/fixtures/repair05-windows-preparer.mjs'));
  child=await own.spawnOwnedWorker(command,[...args.slice(0,-1),Buffer.from(script,'utf16le').toString('base64')],{...options,env:{...options.env,ITEMS23_SOURCE:source,ITEMS23_GATE:pipe,ITEMS23_HOST_FIXTURE:path.join(source,'agent/skills/headless-orchestration/tests/fixtures/repair05-windows-host.mjs')}});
  rootExit=new Promise(resolve=>child.once('exit',resolve));closed=new Promise(resolve=>child.once('close',resolve));return child;
 }})});
 const gate=tag=>Promise.race([ready.get(tag).promise,wholeClosed.then(()=>{throw Error('FIXTURE_CLOSED_BEFORE_GATE');})]);
 assert.equal(fs.existsSync(path.join(result.runDir,'prepared.json')),false,'returns before preparation');
 const prepare=await gate('prepare');assert.equal(sockets.has('host'),false);prepare.end('release');
 const host=await gate('host');
 assert.equal(fs.existsSync(path.join(result.runDir,'run/completion.json')),false,'host completion separately withheld');
 await rootExit;assert.equal(child.ownership.current().nativeJob.rootClosed,true);assert.notEqual(child.ownership.current().status,'clean');
 const hostPid=JSON.parse(fs.readFileSync(path.join(result.runDir,'run/started.json'),'utf8')).pid;
 // Use this launch's existing native event bridge to bind the fixture host's
 // exact generation, without a PID-only or rounded-clock liveness claim.
 const member=await new Promise(resolve=>{
  const find=()=>child.ownership.current().survivors.find(p=>p.pid===hostPid);
  const row=find();if(row)resolve(row);else child.ownership.onChange(()=>{const row=find();if(row)resolve(row);});
 });
 fs.writeFileSync(path.join(result.runDir,'run/helpers.json'),JSON.stringify({activeRole:'fixture-host',helpers:[{agent:'fixture-host',pid:hostPid,stage:'launch',processTree:{rootPid:member.pid,rootBorn:member.born}}]}));
 fs.writeFileSync(path.join(result.runDir,'run/failed.json'),JSON.stringify({code:'FIXTURE_FAILURE_DRAINING',fixture:true}));
 const active=await launch.status(result.runDir,result.launchId,'fixture-owner');assert.equal(active.going,'going','a failure sidecar cannot erase observed live descendants');
 assert.equal(active.l2Observation.basis,'existing creation-bound native observation');assert.notEqual(active.cleanup.wholeLaunch,'clean');
 host.end('spawn-after-root-close');
 const descendant=await gate('descendant');assert.notEqual(child.ownership.current().status,'clean','root close cannot prove whole tree close');descendant.end('release');
 await closed;await wholeClosed;
 const status=await launch.status(result.runDir,result.launchId,'fixture-owner');
 assert.equal(status.cleanup.wholeLaunch,'clean');assert.equal(status.durableVerdict,'unknown');assert.equal(status.going,'not going');
 const env=JSON.parse(fs.readFileSync(path.join(result.runDir,'fixture-env.json'),'utf8'));
 assert.equal(env.cache,process.env.PSModuleAnalysisCachePath);assert.equal(env.ProgramFiles,'C:/Program Files');assert.equal(env.LOCALAPPDATA,'C:/Users/you/AppData/Local');
 assert.equal(status.startedIdentity.cache,process.env.PSModuleAnalysisCachePath);
 assert.equal(JSON.parse(fs.readFileSync(path.join(result.runDir,'run/descendant-env.json'),'utf8')).cache,process.env.PSModuleAnalysisCachePath);
 const cfg=JSON.parse(fs.readFileSync(path.join(result.runDir,'run/config.json'),'utf8'));assert.equal(cfg.automaticPlanApproval,true);
 assert.match(fs.readFileSync(cfg.commandFile,'utf8'),/--automatic-plan-approval on/);
 const tree=status.cleanup.processTree;assert.equal(tree.status,'clean');assert.ok(tree.nativeJob.empty&&tree.nativeJob.observerEnded);assert.ok(tree.nativeJob.total>=6);
 fs.writeFileSync(path.join(root,'inner-trees.json'),JSON.stringify([tree]));
 console.log('PASS actual Windows bridges/cache/env, separate nonwaiting releases, post-root descendant, whole-launch closure, unknown verdict, approval ON');
}finally{for(const s of sockets.values())if(!s.destroyed&&!s.writableEnded)s.end('release');if(closed)await closed;await new Promise(resolve=>server.close(resolve));}
