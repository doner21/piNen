/** Outer owner. Real execution is parent-only after review/integration.
 * No polling/wait timeout/process query/control; all owned generations drain.
 * The evidence FILE is never itself PASS. Only the returned after-close decision
 * can accept, after every ownership/transport/publication join under SAME bound.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { prepareOwnedWorker, activateOwnedWorker } from './worker-ownership';
import type { NativeJobTracker } from './process-generation';
import { physical, validatePreparationRoots, checkBound, publishAggregateEvidence } from './health-only-binding.cjs';
import { releaseHealthOnlyRoot } from './health-only-owned-root';
import { isRoute } from '../../agent/extensions/lib/model-routes.cjs';
// Collector-local diagnostics: data properties only, fixed primitive values.
// Neither diagnostic availability nor release invocation is creation/closure proof.
function collectorDiagnostic(stage: string, error: unknown, callsite: string) {
 let code: unknown, typeError=false;
 try { code=Object.getOwnPropertyDescriptor(error,'code')?.value; typeError=Object.getPrototypeOf(error)===TypeError.prototype; } catch {}
 const systemCode=typeof code==='string'&&['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EIO','ENOSPC'].includes(code)?code:null;
 const runtimeCategory=typeof code==='string'&&['OWNERSHIP_UNSUPPORTED_PLATFORM','OWNERSHIP_UNSUPPORTED_LAUNCH','OWNERSHIP_INVALID_ARGUMENT'].includes(code)?'adapter-validation'
  :typeof code==='string'&&['ERR_INVALID_ARG_TYPE','ERR_INVALID_ARG_VALUE','ERR_OUT_OF_RANGE'].includes(code)?'argument':typeError?'type':'UNKNOWN';
 return {stage,systemCode,runtimeCategory,callsite};
}
function collectorMonitor(handle: {monitorSnapshot(): unknown}) {
 try {
  const value=handle.monitorSnapshot(), snapshot: Record<string, any>={};
  if(!value||typeof value!=='object')return null;
  for(const key of ['acquisition','validation','acceptedConnection','acceptedHello','reason','exitObserved','exitCode','signal']) {
   const field=Object.getOwnPropertyDescriptor(value,key);
   if(!field||!Object.hasOwn(field,'value'))return null;
   snapshot[key]=field.value;
  }
  if(!['pending','validation','source-selection','listen','observer-spawn','observer-returned'].includes(snapshot.acquisition)
   ||!['UNKNOWN','unsupported-platform','unsupported-launch','invalid-argument'].includes(snapshot.validation)
   ||!['UNKNOWN','local-refusal','invalid-json','invalid-hello','handshake-processing-failed','pipe-error','incomplete-hello','closed-before-connection','closed-before-hello','observer-error','transport-error'].includes(snapshot.reason)
   ||['acceptedConnection','acceptedHello','exitObserved'].some(key=>typeof snapshot[key]!=='boolean')
   ||!(snapshot.exitCode===null||Number.isSafeInteger(snapshot.exitCode)&&snapshot.exitCode>=0&&snapshot.exitCode<=0xFFFFFFFF)
   ||!(snapshot.signal===null||typeof snapshot.signal==='string'&&/^(?:UNKNOWN|SIGABRT|SIGALRM|SIGBREAK|SIGBUS|SIGCHLD|SIGCONT|SIGFPE|SIGHUP|SIGILL|SIGINT|SIGKILL|SIGPIPE|SIGQUIT|SIGSEGV|SIGSTOP|SIGTERM|SIGTRAP|SIGTSTP|SIGTTIN|SIGTTOU|SIGUSR1|SIGUSR2|SIGWINCH)$/.test(snapshot.signal)))return null;
  return Object.freeze(snapshot);
 } catch { return null; }
}
export async function collectHealthOnlyRehearsal(requestFile: string, signal?: AbortSignal) {
 const started=Date.now(),bound={started,deadline:started+300_000};
 const root=physical(path.dirname(requestFile));physical(requestFile);
 const request=JSON.parse(fs.readFileSync(requestFile,'utf8'));
 validatePreparationRoots(request,root);
 if(request.rehearsal!=='health-only'||request.level!==3)throw Error('HEALTH_ONLY_COLLECTOR_REQUEST_REFUSED');
 const sourceRoot=physical(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'));
 if(sourceRoot!==request.sourceRoot)throw Error('HEALTH_ONLY_COLLECTOR_SOURCE_REFUSED');
 const output=path.join(root,'aggregate-evidence.json'),fd=fs.openSync(output,'wx',0o600);
 let tracker: NativeJobTracker | undefined,stage='collector-preparation';
 // Retain only bounded acquisition facts, not raw errors, across all joins/refusals.
 let acquisitionFailure: ReturnType<typeof collectorDiagnostic> | undefined;
 let monitorStartup: ReturnType<typeof collectorMonitor>=null;
 const releaseMilestones={callbackEntered:false,sameBoundPassed:false,releaseInvoked:false};
 const acquisitionPath=path.join(sourceRoot,'agent/skills/headless-orchestration/scripts/prepare-coordinator.mjs');
 let joined=false,stdoutBytes=0,stderrBytes=0,code:number|null=null,closeSignal:string|null=null;
 try {
  const scratch=path.join(root,'collector-runtime');fs.mkdirSync(scratch);
  for(const n of ['home','appdata','temp','cache'])fs.mkdirSync(path.join(scratch,n));
  const env={SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows',COMSPEC:'C:\\Windows\\System32\\cmd.exe',
   ProgramFiles:'C:\\Program Files','ProgramFiles(x86)':'C:\\Program Files (x86)',LOCALAPPDATA:path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')),
   HOME:physical(path.join(root,'home')),USERPROFILE:physical(path.join(root,'home')),APPDATA:path.join(scratch,'appdata'),
   TEMP:path.join(scratch,'temp'),TMP:path.join(scratch,'temp'),TMPDIR:path.join(scratch,'temp'),XDG_CACHE_HOME:path.join(scratch,'cache'),
   PSModuleAnalysisCachePath:path.join(physical(path.join(root,'cache')),'ModuleAnalysisCache'),JITI_FS_CACHE:'0',PI_OFFLINE:'1',PI_SKIP_VERSION_CHECK:'1',PI_TELEMETRY:'0',
   PATH:'C:\\Program Files\\nodejs;C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\cmd',LANG:'en_US.UTF-8',LC_ALL:'en_US.UTF-8',
   PI_OWNER917_HEALTH_ORIGIN:JSON.stringify(bound)};
  stage='outer-acquisition';checkBound(bound,signal);
  const launchId=randomUUID();
  const handle=prepareOwnedWorker(physical('C:\\Program Files\\nodejs\\node.exe'),
   [physical(acquisitionPath),requestFile],
   {cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']},
   {launchId,attachOwnership(t){tracker=t;}},release=>{
    releaseMilestones.callbackEntered=true;
    releaseHealthOnlyRoot(()=>{
     releaseMilestones.sameBoundPassed=true;releaseMilestones.releaseInvoked=true;
     release();
    },bound,signal);
   });
  const child=handle.worker;
  child.stdout!.on('data',b=>{stdoutBytes+=b.length;});child.stderr!.on('data',b=>{stderrBytes+=b.length;});
  const closed=new Promise<void>(resolve=>child.once('close',(c,s)=>{code=c;closeSignal=s;resolve();}));
  activateOwnedWorker(child);
  try{await handle.started;}catch(e){acquisitionFailure=collectorDiagnostic(stage,e,acquisitionPath);}
  // Never skip these joins on expiry/cancellation/acquisition failure.
  await Promise.all([closed,handle.ended]);joined=true;
  // Ignore-mode helper EOF belongs to ownership after authenticated started.
  // Settle caller input only after both joins, including refused acquisition.
  child.stdin!.end();
  // Optional projection is retained only after BOTH natural joins.
  monitorStartup=collectorMonitor(handle);
  const tree=tracker?.current(),monitor=monitorStartup;
  stage='aggregate-evaluation';checkBound(bound,signal);
  if(acquisitionFailure||code!==0||closeSignal!==null||stdoutBytes!==0||stderrBytes!==0||!monitor?.acceptedHello||!monitor.exitObserved
   ||monitor.exitCode!==0||monitor.signal!==null||tree?.status!=='clean'||tree.unknown.length||tree.survivors.length
   ||!tree.nativeJob?.empty||!tree.nativeJob.rootClosed||!tree.nativeJob.observerEnded)throw Error('HEALTH_ONLY_OUTER_CLOSURE_UNPROVEN');
  const read=(name:string)=>JSON.parse(fs.readFileSync(physical(path.join(root,'run',name)),'utf8').replace(/^\uFEFF/,''));
  for(const f of ['failed.json','launch-failed.json'])if(fs.existsSync(path.join(root,'run',f)))throw Error('HEALTH_ONLY_HOST_REFUSED');
  if(fs.existsSync(path.join(root,'failed.json')))throw Error('HEALTH_ONLY_PREPARER_REFUSED');
  const local=read('health-only-local.json'),host=read('started.json'),identity=read('host-launch.json'),completion=read('completion.json'),config=read('config.json');
  if(local.rehearsal!=='health-only'||local.localHealthSettled!==true||local.aggregateAcceptance!=='unknown'||local.launchId!==request.launchId
   ||JSON.stringify(local.bound)!==JSON.stringify(bound)||local.realRoleRequests!==0||local.realRoleStarts!==0||local.productMutation!==false
   ||local.fence?.admittedHealthRequests!==2||local.fence?.realRoleRequests!==0
   ||host.pid!==identity.pid||!isRoute('host',host.provider,host.model,host.thinkingLevel)||host.model!==config.model||!host.extensionsBound
   ||completion.pid!==host.pid||!completion.sdkSettled||completion.initialOutcome!=='incomplete'||completion.orchestrationOutcome!=='incomplete'
   ||!tree.members.some(m=>m.pid===host.pid&&m.born===identity.birth))throw Error('HEALTH_ONLY_AGGREGATE_REFUSED');
  const attempts=local.launchOutcome?.attempts,facts=local.launchOutcome?.facts;
  if(attempts?.length!==2||attempts.some((a:any)=>a.role!=='health'||a.model!=='success'||a.tree?.status!=='clean')
   ||facts?.filter((f:any)=>f.code==='HEALTH_PONG_ACCEPTED'&&f.detail?.toolTelemetryComplete===true&&f.detail?.totalTools===0).length!==2
   ||!local.benignRoot?.accepted||local.routes?.length!==2||local.routes.some((r:any)=>!r.ok||r.cleanup?.status!=='clean'))throw Error('HEALTH_ONLY_HEALTH_FACTS_UNPROVEN');
  const events=fs.readFileSync(physical(path.join(root,'run/events.jsonl')),'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
  if(events.some(e=>e.type==='agent_start'||e.type.startsWith('tool_execution')||e.type==='extension_error'))throw Error('HEALTH_ONLY_HOST_TURN_REFUSED');
  stage='aggregate-publication';checkBound(bound,signal);
  const publicationClosedAt=publishAggregateEvidence(fd,{artifactType:'HEALTH_ONLY_AGGREGATE_EVIDENCE_NOT_VERDICT',launchId:request.launchId,bound,local,host,identity,completion,
   outer:{launchId,rootPid:child.pid,tree,monitor,code,signal:closeSignal,naturalCloseJoined:joined,transportDrained:true}},bound,signal);
  return {rehearsal:'health-only',accepted:true,launchId:request.launchId,bound,publicationClosedAt,evidence:output};
 } catch(error) {
  try{fs.closeSync(fd);}catch{}
  return {rehearsal:'health-only',accepted:false,launchId:request.launchId,bound,closure:joined?'joined':'unproven',refusal:acquisitionFailure??collectorDiagnostic(stage,error,output),monitorStartup,releaseMilestones};
 }
}
