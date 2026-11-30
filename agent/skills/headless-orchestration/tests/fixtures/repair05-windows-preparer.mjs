import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { connect } from 'node:net';
const require=createRequire(import.meta.url),source=process.env.ITEMS23_SOURCE,gate=process.env.ITEMS23_GATE;
const requestFile=process.argv[2],request=JSON.parse(fs.readFileSync(requestFile,'utf8'));
fs.writeFileSync(path.join(request.runDir,'fixture-env.json'),JSON.stringify({cache:process.env.PSModuleAnalysisCachePath,ProgramFiles:process.env.ProgramFiles,LOCALAPPDATA:process.env.LOCALAPPDATA}));
const shared=path.join(request.runDir,'fixture-shared');fs.mkdirSync(shared);
require(path.join(source,'agent/shared-login/selector.cjs')).selection=()=>shared;
require(path.join(source,'agent/shared-login/runtime-binding.cjs')).validateInstallations=()=>{};
const stock=await import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/launch.mjs')).href);
const {prepareCoordinator}=await import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs')).href);
await prepareCoordinator(requestFile,{
 selection:async()=>{await new Promise((resolve,reject)=>{const s=connect(gate);s.once('error',reject);s.once('connect',()=>s.write('prepare'));s.once('data',()=>{s.end();resolve();});});return shared;},
 admit:async()=>{},
 loadMetadataSdk:async()=>({ModelRuntime:{create:async options=>{const models=JSON.parse(fs.readFileSync(options.modelsPath,'utf8')).providers['openai-codex'].models;return{getModel:(provider,id)=>models.find(m=>m.provider===provider&&m.id===id)};}}}),
 startHost:(cfgPath,cfg)=>stock.startPreparedHost(cfgPath,cfg,process.env.ITEMS23_HOST_FIXTURE,{report(){}}),
});
