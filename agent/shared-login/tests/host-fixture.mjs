import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export async function checkHostFixture(graphs, root, local, directory, model, preload) {
 const source=fileURLToPath(new URL('../../../',import.meta.url));
 const make=p=>{fs.mkdirSync(p,{recursive:true,mode:0o700});return p;};
 const run=make(path.join(root,'host-run')),cwd=make(path.join(root,'host-project'));
 for(const name of ['sessions','runtime/agent','runtime/runs','runtime/next-runs','runtime/user-workflows','runtime/project-workflows','runtime/tmp','runtime/cache','host'])make(path.join(run,name));
 const scripts=path.join(source,'agent/skills/headless-orchestration/scripts');
 for(const name of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'])fs.copyFileSync(path.join(scripts,name),path.join(run,'host',name));
 const shared=make(path.join(graphs.root,'agent/shared-login'));
 for(const name of ['client.mjs','protocol.mjs','private-state.mjs','selector.cjs','presentation.cjs','runtime-binding.cjs'])fs.copyFileSync(path.join(source,'agent/shared-login',name),path.join(shared,name));
 make(path.join(shared,'patches'));fs.copyFileSync(path.join(source,'agent/shared-login/patches/runtime-policy.json'),path.join(shared,'patches/runtime-policy.json'));
 const extension=path.join(make(path.join(graphs.root,'fixture-extension')),'index.ts');
 const cfgPath=path.join(run,'config.json'),workerProof=path.join(run,'fixture-worker.json');
 const cfg={nodeExe:process.execPath,cwd,frozenRoot:graphs.root,runDir:run,extension,sdkEntry:path.join(graphs.root,'dist/index.js'),piCli:graphs.cli,evidenceRoots:[],provider:'openai-codex',model:'gpt-6-astra',thinkingLevel:'high',verifierModel:'gpt-6-astra',automaticPlanApproval:false,systemFile:path.join(run,'system.md'),commandFile:path.join(run,'command.txt'),supervisorFile:path.join(run,'supervisor.md')};
 const agent=path.join(run,'runtime/agent');
 fs.writeFileSync(path.join(agent,'settings.json'),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},cacheWarming:'off',compaction:{enabled:false}}));
 fs.writeFileSync(path.join(agent,'models.json'),JSON.stringify({providers:{'openai-codex':{models:[{...model,id:'gpt-6-astra',name:'fixture-only route'}]}}}));
 fs.writeFileSync(cfg.systemFile,'Fixture command only; no model calls.');fs.writeFileSync(cfg.supervisorFile,'No supervisory provider request.');
 fs.writeFileSync(cfg.commandFile,'/orchestrate run --supervision visible-main --adaptive-supervision off --planner-provider openai-codex --planner-model gpt-6-astra:high --executor-provider openai-codex --executor-model gpt-6.1-sol:high --verifier-provider openai-codex --verifier-model gpt-6-astra:high --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --paradigm plan-execute-verify --automatic-plan-approval off --no-force-kill -- "fixture command, no models"');
 fs.writeFileSync(cfgPath,JSON.stringify(cfg));
 fs.writeFileSync(path.join(path.dirname(extension),'streaming-redactor.cjs'),"exports.sanitizeWorkerValue=x=>x;exports.sanitizeWorkerText=x=>x;exports.safeTerminalFacts=()=>({stopCategory:'fixture',reportPresent:false,finalState:'incomplete'});");
 fs.writeFileSync(extension,`import fs from 'node:fs';import {spawn} from 'node:child_process';import {Type} from 'typebox';import {admitSharedSelection} from ${JSON.stringify(path.join(run,'host/launch.mjs').replaceAll('\\','/'))};import {resolvePiChildCommand} from ${JSON.stringify(path.join(source,'agent/extensions/lib/pi-child-launch.ts').replaceAll('\\','/'))};
 export default function(pi){
 pi.registerTool({name:'orchestrate',label:'fixture',description:'fixture command only',parameters:Type.Object({}),execute:async()=>({content:[{type:'text',text:'fixture'}],details:{status:'pass'}})});
 pi.registerCommand('orchestrate',{handler:async()=>{
  const cfg=JSON.parse(fs.readFileSync(${JSON.stringify(cfgPath)},'utf8'));await admitSharedSelection(cfg);
  const spec=resolvePiChildCommand(cfg.piCli);
  const child=spawn(spec.command,['--require',${JSON.stringify(preload)},...spec.argsPrefix,'--list-models','openai-codex'],{cwd:cfg.cwd,env:spec.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stdout.resume();child.stderr.resume();
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
  fs.writeFileSync(${JSON.stringify(workerProof)},JSON.stringify({...result,sharedLoginDir:spec.env.PI_SHARED_LOGIN_DIR}));
  pi.sendMessage({customType:'orchestrate-result',content:'fixture worker naturally closed',details:{runId:'fixture-run',status:'pass'},display:false});
 }});
 }`);
 // A metadata-only helper enters real CLI startup/migrations and closes
 // naturally without ever starting a provider/model request.
 const log=path.join(run,'credential-touches.txt');
 const env={...process.env,LOCALAPPDATA:local,FIXTURE_TOUCHES:log};delete env.PI_SHARED_LOGIN_DIR;
 const child=spawn(process.execPath,['--require',preload,path.join(run,'host/orchestrate-host.mjs'),cfgPath],{windowsHide:true,cwd,env,stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
 if(result.code!==0||result.signal!==null||fs.existsSync(log))throw Error('FIXTURE_HOST_OR_CREDENTIAL_TRAP_FAILED');
 if(!fs.existsSync(workerProof))throw Error('FIXTURE_HOST_WORKER_NOT_REACHED: '+output);
 const worker=JSON.parse(fs.readFileSync(workerProof,'utf8'));
 if(worker.code!==0||worker.signal!==null||worker.sharedLoginDir!==directory)throw Error('FIXTURE_WORKER_BINDING_FAILED');
 const started=JSON.parse(fs.readFileSync(path.join(run,'started.json'),'utf8'));
 if(started.extensionsBound!==true||started.model!=='gpt-6-astra')throw Error('FIXTURE_HOST_STARTUP_FAILED');
 const completion=JSON.parse(fs.readFileSync(path.join(run,'completion.json'),'utf8'));
 if(completion.orchestrationOutcome!=='pass')throw Error('FIXTURE_COMMAND_NOT_DISPATCHED');
 return {hostNaturallyClosed:result,workerNaturallyClosed:worker,fixtureOnly:true};
}
