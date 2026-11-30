import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareGraphs } from '../../agent/shared-login/tests/graphs.mjs';
import { prepareSelection } from '../../agent/shared-login/migration.mjs';
const root=process.env.SHARED_LOGIN_TEST_ROOT, tree=fileURLToPath(new URL('../../',import.meta.url));
const require=createRequire(path.join(tree,'node_modules/@earendil-works/pi-coding-agent/package.json'));
const jiti=require('jiti')(import.meta.url,{fsCache:false,moduleCache:false});
const index=await jiti.import(path.join(tree,'pi-orchestrator-extension/src/index.ts'));
const substrate=await jiti.import(path.join(tree,'pi-orchestrator-extension/src/substrate.ts'));
const ordinary=await jiti.import(path.join(tree,'agent/extensions/lib/pi-child-launch.ts'));
const service=path.join(root,'service'),local=path.join(root,'local');fs.mkdirSync(service);fs.mkdirSync(path.join(local,'PiSharedLogin'),{recursive:true});
process.env.LOCALAPPDATA=local;
prepareSelection(path.join(local,'PiSharedLogin/selection.json'),service,{allLegacyConsumersNaturallyDrained:true,hostClosed:true,oldRouteRetired:true});
const stale=path.join(root,'stale-cli.js'),native=path.join(root,'inert.exe');fs.writeFileSync(stale,'// inert fixture');fs.writeFileSync(native,'inert fixture');
const argv=process.argv;process.argv=[process.execPath,'fixture-host'];
try {
 for(const [name,mod] of [['index',index],['substrate',substrate]]) {
  for(const [key,value] of [['PI_CLI_PATH',stale],['PI_CLI_PATH',native],['PI_CLI',stale],['PI_CLI','pi --unsupported']]) {
   delete process.env.PI_CLI_PATH;delete process.env.PI_CLI;process.env[key]=value;
   assert.throws(()=>mod.resolvePiCommand(),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/,name+' '+key+' '+path.basename(value));
  }
  delete process.env.PI_CLI_PATH;delete process.env.PI_CLI;
  assert.throws(()=>mod.resolvePiCommand(),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/,name+' unsupported PATH/default');
 }
 assert.throws(()=>ordinary.resolvePiChildCommand(stale),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 process.env.PI_CLI_PATH=stale;
 const next=await jiti.import(path.join(tree,'pi-orchestrator-extension/src/next/pi-worker.ts'));
 const progress=[],profile={name:'fixture',provider:'openai-codex',model:'gpt-6-astra',tools:[],systemPrompt:'fixture'};
 const worker=new next.PiSubprocessWorkerAdapter({agents:new Map([['fixture',profile]]),allowLocalModel:false,onProgress:message=>progress.push(message)});
 const events=[];
 for await(const event of worker.start({workerRunId:'fixture-shared-refusal',workspaceRoot:root,attempt:0,input:{fixture:true},phase:{id:'fixture',kind:'agent',role:'verifier',access:'read-only',workspace:{mode:'shared'},outputSchema:'informational-v1',agent:{...profile,fallbacks:[{provider:'openai-codex',model:'gpt-6.1-sol'}]}}}))events.push(event);
 const refused=events.find(event=>event.type==='failed');
 assert.equal(refused?.category,'launch-failure');assert.match(refused?.message??'',/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 assert.match(refused.message,/private-login.mjs/);assert.equal(progress.some(message=>message.includes('falling back')),false);
 const graphs=prepareGraphs(path.join(root,'sdk'));process.env.PI_CLI_PATH=graphs.cli;
 for(const mod of [index,substrate])assert.equal(mod.resolvePiCommand().env.PI_SHARED_LOGIN_DIR,service);
 // The child installation is supported but this host's SDK is deliberately
 // unpatched. Refuse before settings/session/credential-capable preparation.
 await assert.rejects(substrate.resolveCompleteWorkerLaunchPrompt({cwd:root,profile:{name:'fixture',provider:'openai-codex',model:'gpt-6-astra'},appendedSystemPrompt:'fixture'}),/SHARED_LOGIN_RUNTIME_UNSUPPORTED/);
 console.log('PASS BOTH actual index/substrate resolver ladders, ordinary helper, and host-SDK preparation admission');
} finally { process.argv=argv; }
