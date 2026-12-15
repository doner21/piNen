import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { prepareGraphs } from './graphs.mjs';
import { startService } from '../service.mjs';
const root=process.env.SHARED_LOGIN_TEST_ROOT,tree=fileURLToPath(new URL('../../../',import.meta.url));
const directory=path.join(root,'service'),agent=path.join(root,'agent');fs.mkdirSync(directory);fs.mkdirSync(agent);
process.env.PI_SHARED_LOGIN_DIR=directory;process.env.PI_CODING_AGENT_DIR=agent;
fs.writeFileSync(path.join(agent,'settings.json'),JSON.stringify({defaultProvider:'openai-codex',defaultModel:'gpt-6-astra',transport:'sse',cacheWarming:'off',retry:{enabled:false,provider:{maxRetries:0}},compaction:{enabled:false}}));
const service=await startService({directory,fixture:true,initialCredential:{type:'oauth',access:'fixture-access',refresh:'fixture-refresh',accountId:'fixture-account',expires:Date.now()+3600000},adapter:{refresh(){throw Error('UNEXPECTED_REFRESH');}}});
const prelude=path.join(root,'counts.mjs');
fs.writeFileSync(prelude,`import {installFixtureTransport} from ${JSON.stringify(new URL('./fixture-transport.mjs',import.meta.url).href)};import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {pathToFileURL} from 'node:url';const record=value=>fs.appendFileSync(process.env.METRICS,JSON.stringify({phase:globalThis.fixtureMetricPhase??'cold-cli',...value})+'\\n');const spawnSync=cp.spawnSync;cp.spawnSync=function(exe,args,opts){if(opts.windowsHide!==true)throw Error('VISIBLE_CHILD');record({kind:opts.env?.PI_SHARED_ACL_PATHS?'acl':'sync-helper'});return spawnSync.call(this,exe,args,opts);};const createHash=crypto.createHash;crypto.createHash=function(...args){if(new Error().stack.includes('runtime-binding.cjs'))record({kind:'installation-hash'});return createHash.apply(this,args);};syncBuiltinESMExports();installFixtureTransport(async()=>{record({kind:'unexpected-transport'});throw Error('UNEXPECTED_STARTUP_TRANSPORT');});for(const dir of ['dist/shared-login','node_modules/@earendil-works/pi-ai/dist/shared-login']){const {SharedLoginClient}=await import(pathToFileURL(path.join(process.env.METRIC_SDKROOT,dir,'client.mjs')).href);const request=SharedLoginClient.prototype.request;SharedLoginClient.prototype.request=function(op,...args){record({kind:'broker',op});return request.call(this,op,...args);};}`);
const results=[];
async function run(name,sdkRoot,script,args=[]){
 const metrics=path.join(root,name+'.jsonl'),start=performance.now();let firstProtocolMs,buffer='',errors='';
 const child=spawn(process.execPath,['--import',pathToFileURL(prelude).href,script,...args],{windowsHide:true,cwd:root,env:{...process.env,METRICS:metrics,METRIC_SDKROOT:sdkRoot,JITI_FS_CACHE:'0',NODE_DISABLE_COMPILE_CACHE:'1'},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',chunk=>{buffer+=chunk.toString();let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);try{const value=JSON.parse(line);if(value.type==='session'&&firstProtocolMs===undefined)firstProtocolMs=performance.now()-start;}catch{}}});child.stderr.on('data',chunk=>errors+=chunk);
 const closed=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
 assert.deepEqual(closed,{code:0,signal:null},errors);
 const events=fs.existsSync(metrics)?fs.readFileSync(metrics,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
 const phases={};for(const event of events){const counts=phases[event.phase]??={};const key=event.kind==='broker'?'broker:'+event.op:event.kind;counts[key]=(counts[key]??0)+1;}
 const result={name,elapsedMs:performance.now()-start,firstProtocolMs,phases,closed};results.push(result);console.log(JSON.stringify(result));
 assert.equal(events.some(event=>event.kind==='broker'&&event.op==='borrow'),false,'noncredential startup must not borrow access');
 assert.equal(events.some(event=>event.kind==='unexpected-transport'),false,'startup must not call external transport');
 return result;
}
try{
 const graphs=await prepareGraphs(path.join(root,'sdk'));
 for(const [shape,cli]of [['modular',graphs.modularCli],['bundle',graphs.cli]]){
  await run(shape+'-list',graphs.root,cli,['--list-models','openai-codex']);
  const json=await run(shape+'-json',graphs.root,cli,['--mode','json','-p','--no-session','--no-extensions','--no-skills','--no-prompt-templates','--no-themes','--no-context-files','--offline']);
  assert.ok(json.firstProtocolMs!==undefined);
 }
 // A new complete physical host tree: ordinary production imports are kept,
 // including the REAL substrate prompt/session preparation and SDK dependency.
 const host=path.join(root,'host');fs.mkdirSync(host);
 for(const rel of ['node_modules','pi-orchestrator-extension/src','pi-orchestrator-extension/package.json','agent/shared-login'])fs.cpSync(path.join(tree,rel),path.join(host,rel),{recursive:true,errorOnExist:true,force:false,filter(p){if(fs.lstatSync(p).isSymbolicLink())throw Error('LINK_REFUSED');return path.resolve(p)!==path.resolve(path.join(tree,'node_modules/@earendil-works/pi-coding-agent'));}});
 const hostSdk=path.join(host,'node_modules/@earendil-works/pi-coding-agent');await prepareGraphs(hostSdk);
 const driver=path.join(root,'host-startup.mjs');
 fs.writeFileSync(driver,`import path from 'node:path';import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';globalThis.fixtureMetricPhase='SDK-session';const sdk=await import(pathToFileURL(${JSON.stringify(hostSdk+'/dist/index.js')}).href);const modelRuntime=await sdk.ModelRuntime.create({modelsPath:null,allowModelNetwork:false});const settingsManager=sdk.SettingsManager.inMemory({transport:'sse',cacheWarming:'off',compaction:{enabled:false},retry:{enabled:false,provider:{maxRetries:0}}});const services=await sdk.createAgentSessionServices({cwd:process.cwd(),modelRuntime,settingsManager,resourceLoaderOptions:{noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true}});const made=await sdk.createAgentSessionFromServices({services,sessionManager:sdk.SessionManager.inMemory(process.cwd()),model:modelRuntime.getModel('openai-codex','gpt-6-astra'),noTools:'all'});made.session.dispose();globalThis.fixtureMetricPhase='actual-helper-prompt';process.env.PI_CLI_PATH=${JSON.stringify(hostSdk+'/dist/cli.js')};const require=createRequire(${JSON.stringify(hostSdk+'/package.json')});const jiti=require('jiti')(import.meta.url,{fsCache:false,moduleCache:false});const substrate=await jiti.import(${JSON.stringify(host+'/pi-orchestrator-extension/src/substrate.ts')});const result=await substrate.resolveCompleteWorkerLaunchPrompt({cwd:process.cwd(),profile:{name:'fixture',provider:'openai-codex',model:'gpt-6-astra:high',tools:[]},appendedSystemPrompt:'fixture'});if(result.provider!=='openai-codex'||result.thinkingLevel!=='high')throw Error('ROUTE_CHANGED');console.log(JSON.stringify({prepared:true}));`);
 await run('session-and-real-helper',hostSdk,driver);
 const require=createRequire(path.join(tree,'node_modules/@earendil-works/pi-coding-agent/package.json'));
 const jiti=require('jiti')(import.meta.url,{fsCache:false,moduleCache:false});
 const {getPiChildFirstJsonTimeoutMs}=await jiti.import(path.join(tree,'pi-orchestrator-extension/src/child-launch.ts'));
 const guard=getPiChildFirstJsonTimeoutMs({});assert.equal(guard,60000);
 for(const result of results.filter(r=>r.name.endsWith('-json')))assert.ok(result.firstProtocolMs<guard,result.name+' first protocol exceeds unchanged guard');
 console.log(JSON.stringify({guardMs:guard,results}));
}finally{await service.close();}
