import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import * as launcher from '../scripts/launch.mjs';
const { validateConfig, startPreparedHost } = launcher;
const require=createRequire(import.meta.url),{scratch}=require('../../../../pi-orchestrator-extension/tests/round10-2-support.cjs');
const root=scratch();
try {
 const make=n=>{const p=path.join(root,n);fs.mkdirSync(p,{recursive:true});return p;};
 const cwd=make('product'),frozenRoot=make('frozen'),runDir=make('run'),evidence1=make('evidence1'),evidence2=make('evidence2');
 const file=(p,bytes='fixture')=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,bytes);return p;};
 const cfg={nodeExe:process.execPath,cwd,frozenRoot,runDir,evidenceRoots:[evidence1],provider:'openai-codex',model:'gpt-6-astra',automaticPlanApproval:false,
 extension:file(path.join(frozenRoot,'src/index.ts')),sdkEntry:file(path.join(frozenRoot,'sdk.js')),piCli:file(path.join(frozenRoot,'cli.js')),
 systemFile:file(path.join(runDir,'system.md')),supervisorFile:file(path.join(runDir,'supervisor.md'))};
 cfg.commandFile=file(path.join(runDir,'command.txt'),'/orchestrate run --supervision visible-main --adaptive-supervision off --planner-provider openai-codex --planner-model gpt-6-astra --executor-provider openai-codex --executor-model gpt-6.1-sol --verifier-provider openai-codex --verifier-model gpt-6.1-sol --planner-count 1 --executor-concurrency 1 --verifier-count 1 --max-retries 0 --paradigm plan-execute-verify --no-force-kill -- task');
 for(const name of ['sessions','runtime/agent','runtime/runs','runtime/next-runs','runtime/user-workflows','runtime/project-workflows','runtime/tmp','runtime/cache'])make('run/'+name);
 const configPath=path.join(runDir,'config.json');const save=()=>fs.writeFileSync(configPath,JSON.stringify(cfg));
 for(const roots of [[evidence1],[evidence1,evidence2]]){cfg.evidenceRoots=roots;save();assert.deepEqual(validateConfig(configPath,{requireLogin:false}).cfg.evidenceRoots,roots);}
 for(const roots of [[evidence1,evidence1],[cwd],[path.join(root,'missing')]]){cfg.evidenceRoots=roots;save();assert.throws(()=>validateConfig(configPath,{requireLogin:false}));}
 cfg.evidenceRoots=[evidence1];save();
 const originalLstat=fs.lstatSync;
 try { fs.lstatSync=(p,...rest)=>p===evidence1?{isSymbolicLink:()=>true}:originalLstat(p,...rest);assert.throws(()=>validateConfig(configPath,{requireLogin:false}),/LINKED_PATH_REFUSED/); }
 finally { fs.lstatSync=originalLstat; }
 cfg.evidenceRoots=[];save();
 const legacyCommand=fs.readFileSync(cfg.commandFile,'utf8');
 cfg.thinkingLevel='high';cfg.verifierModel='gpt-6-astra';save();
 fs.writeFileSync(cfg.commandFile,legacyCommand.replace('gpt-6-astra','gpt-6-astra:high').replace('gpt-6.1-sol','gpt-6.1-sol:high').replace('--verifier-model gpt-6.1-sol','--verifier-model gpt-6-astra:high'));
 assert.equal(validateConfig(configPath,{requireLogin:false}).cfg.verifierModel,'gpt-6-astra');
 const highCommand=fs.readFileSync(cfg.commandFile,'utf8');
 for(const bad of [highCommand.replace('gpt-6-astra:high','gpt-6-astra:low'),highCommand.replace('--verifier-model gpt-6-astra:high','--verifier-model gpt-6.1-sol:high'),highCommand.replace('--max-retries 0','--max-retries 1'),highCommand.replace('--no-force-kill','--fallback-model other --no-force-kill')]){
  fs.writeFileSync(cfg.commandFile,bad);assert.throws(()=>validateConfig(configPath,{requireLogin:false}));
 }
 fs.writeFileSync(cfg.commandFile,highCommand);
 cfg.verifierModel='gpt-6.1-sol';save();
 fs.writeFileSync(cfg.commandFile,highCommand.replace('--verifier-model gpt-6-astra:high','--verifier-model gpt-6.1-sol:high'));
 assert.doesNotThrow(()=>validateConfig(configPath,{requireLogin:false}),'explicit HIGH Sol verifier remains supported');
 cfg.verifierModel='gpt-6-astra';save();fs.writeFileSync(cfg.commandFile,highCommand);
 launcher.assertHostRoute({model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high'},cfg);
 for(const change of [{thinkingLevel:'low'},{model:{provider:'other',id:'gpt-6-astra'}},{model:{provider:'openai-codex',id:'gpt-6.1-sol'}}])assert.throws(()=>launcher.assertHostRoute({model:{provider:'openai-codex',id:'gpt-6-astra'},thinkingLevel:'high',...change},cfg),/HOST_ROUTE_DRIFT/);
 delete cfg.thinkingLevel;delete cfg.verifierModel;fs.writeFileSync(cfg.commandFile,legacyCommand);save();
 assert.doesNotThrow(()=>validateConfig(configPath,{requireLogin:false}),'legacy bare Sol verifier remains supported');
 cfg.credentialRenewalOwner='existing-single-store-no-copy';cfg.agentDir=path.join(root,'unauthorized');save();
 assert.throws(()=>validateConfig(configPath,{requireLogin:false}),/EXACT_EXISTING_STORE_REQUIRED/,'no-login validation cannot bypass shared-store binding');
 delete cfg.credentialRenewalOwner;delete cfg.agentDir;save();
 // Real production dispatch seam; injected child has no process or settlement.
 const child=new EventEmitter();child.pid=44123;let released=false,launch;
 child.unref=()=>{released=true;};let opened=[],closed=[];
 const filesystem={...fs,openSync(...args){const fd=fs.openSync(...args);opened.push(fd);return fd;},closeSync(fd){closed.push(fd);fs.closeSync(fd);}};
 startPreparedHost(configPath,cfg,path.join(runDir,'host.mjs'),{filesystem,platform:'win32',spawnChild(command,args,options){launch={command,args,options};return child;},report(){}});
 assert.equal(launch.options.windowsHide,true);assert.equal(launch.options.detached,false);assert.equal(launch.options.stdio[0],'ignore');
 assert.equal(typeof launch.options.stdio[1],'number');assert.equal(typeof launch.options.stdio[2],'number');
 const script=Buffer.from(launch.args.at(-1),'base64').toString('utf16le');
 assert.match(script,/Start-Process/);assert.match(script,/-WindowStyle Hidden/);assert.match(script,/-RedirectStandardInput/);assert.doesNotMatch(script,/WaitForExit|DETACHED_PROCESS|\b-Wait\b/);
 assert.equal(released,false);child.emit('spawn');assert.equal(released,false,'retain Windows bridge until natural completion');assert.deepEqual(closed,opened);
 assert.equal(child.listenerCount('close'),1,'short bridge completion is not runtime settlement');
 fs.writeFileSync(path.join(runDir,'host-launch.json'),JSON.stringify({pid:44124,route:'Start-Process Hidden'}));
 child.emit('close',0,null);
 const bridgeClosed=JSON.parse(fs.readFileSync(path.join(runDir,'launch-bridge-closed.json'),'utf8'));
 assert.equal(bridgeClosed.code,0);assert.equal(bridgeClosed.hostIdentityRecorded,true);
 assert.equal(fs.existsSync(path.join(runDir,'started.json')),false,'bridge identity must not invent a host marker');
 assert.equal(fs.existsSync(path.join(runDir,'launch-failed.json')),false);
 const failedRun=make('failed');let failureClosed=[];
 const failingFs={...fs,closeSync(fd){failureClosed.push(fd);fs.closeSync(fd);}};
 assert.throws(()=>startPreparedHost(configPath,{...cfg,runDir:failedRun},path.join(runDir,'host.mjs'),{filesystem:failingFs,platform:'win32',spawnChild(){throw Error('synthetic spawn refusal');},report(){}}),/synthetic spawn refusal/);
 assert.equal(failureClosed.length,2);
 const asyncRun=make('async-error'),errorChild=new EventEmitter();let asyncClosed=0;
 startPreparedHost(configPath,{...cfg,runDir:asyncRun},path.join(runDir,'host.mjs'),{filesystem:{...fs,closeSync(fd){asyncClosed++;fs.closeSync(fd);}},platform:'win32',spawnChild(){return errorChild;},report(){}});
 const errors=[],originalError=console.error;
 try { console.error=value=>errors.push(value);errorChild.emit('error',Error('private synthetic refusal')); } finally { console.error=originalError; }
 assert.equal(errors.length,1);assert.doesNotMatch(errors[0],/private synthetic/);assert.equal(asyncClosed,2);assert.ok(fs.existsSync(path.join(asyncRun,'launch-failed.json')));assert.doesNotMatch(fs.readFileSync(path.join(asyncRun,'launch-failed.json'),'utf8'),/private synthetic/);
 try { console.error=value=>errors.push(value);errorChild.emit('close',-4058,null); } finally { console.error=originalError; }
 assert.equal(errors.length,1,'spawn error then close publishes one failure');
 assert.equal(JSON.parse(fs.readFileSync(path.join(asyncRun,'launch-failed.json'),'utf8')).stage,'process-creation');
 for(const code of [0,1]) {
  const dir=make('bridge-close-'+code),c=new EventEmitter();c.pid=44125;c.unref=()=>assert.fail('Windows bridge unref');
  startPreparedHost(configPath,{...cfg,runDir:dir},path.join(runDir,'host.mjs'),{platform:'win32',spawnChild(){return c;},report(){}});
  c.emit('spawn');
  try { console.error=()=>{};c.emit('close',code,null); } finally { console.error=originalError; }
  const failure=JSON.parse(fs.readFileSync(path.join(dir,'launch-failed.json'),'utf8'));
  assert.equal(failure.stage,'bridge-completion');assert.equal(failure.code,code);assert.equal(failure.hostIdentityRecorded,false);
 }
 const posixRun=make('posix'),posixChild=new EventEmitter();let posixReleased=false;posixChild.unref=()=>{posixReleased=true;};
 startPreparedHost(configPath,{...cfg,runDir:posixRun},path.join(runDir,'host.mjs'),{platform:'linux',spawnChild(_c,_a,opts){assert.equal(opts.detached,false);assert.equal(opts.windowsHide,true);assert.equal(opts.stdio[0],'ignore');return posixChild;},report(){}});posixChild.emit('spawn');assert.equal(posixReleased,true);
 console.log('PASS exact Astra/Sol/Astra HIGH controls and host observed-route guard, legacy Sol compatibility, mandatory store binding; evidence roots and hidden nonwaiting file-output dispatch/descriptor cleanup; zero children/models');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
