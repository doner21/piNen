/** LOCAL health settlement only. Never certifies later host/launch death. */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createFreshRunAdmission, runsRootDir } from './run-state';
import { preflightProviderHealth, StartupHealthRefusal, type PreflightResult } from './startup-health';
import { withSubagentPhaseLogging, withWorkerExecutionConstraints } from './worker-launch';
import { withHealthOnlyFence } from './health-only-fence.cjs';
import { checkHealthOnlyOwnedRoot } from './health-only-owned-root';
import { checkBound, diagnostic, physical } from './health-only-binding.cjs';
export async function runHealthOnly(binding: any, signal: AbortSignal | undefined, publish: (details: Record<string, unknown>) => void) {
  const {started,deadline}=binding.bound;
  checkBound(binding.bound,signal);
  if (runsRootDir()!==binding.runsRoot) throw Error('HEALTH_ONLY_PREPARED_OUTPUT_REQUIRED');
  physical(binding.runsRoot);
  const localPath=path.join(binding.runDir,'health-only-local.json');physical(localPath);
  const stat=fs.lstatSync(localPath);
  if(!stat.isFile()||stat.nlink!==1||stat.size!==0)throw Error('HEALTH_ONLY_PUBLICATION_REQUIRED');
  // Open existing reserved output BEFORE any ownership/admission. A failed open
  // cannot leave health/observer creation behind. Keep our descriptor throughout.
  const fd=fs.openSync(localPath,fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0));
  const opened=fs.fstatSync(fd);
  if(opened.dev!==stat.dev||opened.ino!==stat.ino||opened.nlink!==1||opened.size!==0){fs.closeSync(fd);throw Error('HEALTH_ONLY_PUBLICATION_REQUIRED');}
  let owner: ReturnType<typeof createFreshRunAdmission> | undefined;
  let stage='admission';
  let routeResults: readonly PreflightResult[] | undefined;
  // Existing local/aggregate publication only; no payloads or diagnostic facts.
  const routeEvidence=(r: PreflightResult)=>({roles:r.roles,provider:r.provider,model:r.model,ok:r.ok,
    cleanup:r.cleanup,attemptIds:r.attemptIds,routeTiming:r.routeTiming});
  const runId=`health-only-${randomUUID()}`;
  const base={status:'incomplete',rehearsal:'health-only',aggregateAcceptance:'unknown',launchId:binding.launchId,runId,bound:binding.bound,productMutation:false};
  try {
    checkBound(binding.bound,signal);
    owner=createFreshRunAdmission(runId,{maxSubagents:12,maxSubagentsExplicit:true,maxRetries:0,preflight:true,
      workerExecutionConstraints:{noForceKill:true,protectedAreaAuthorization:{needed:[],grants:[],paths:[]}}});
    const admission=owner;
    const {value,facts:fence}=await withHealthOnlyFence(()=>withWorkerExecutionConstraints({noForceKill:true,
      protectedAreaAuthorization:{needed:[],grants:[],paths:[]}},async()=>{
      stage='benign-root';checkBound(binding.bound,signal);
      const benignRoot=await checkHealthOnlyOwnedRoot(admission.directory,binding.bound,signal);
      stage='named-health';checkBound(binding.bound,signal);
      const routes=await withSubagentPhaseLogging(runId,()=>preflightProviderHealth([
        {roles:['planner','verifier'],provider:'openai-codex',model:binding.modelRoutes.planner+':high'},
        {roles:['executor'],provider:'openai-codex',model:binding.modelRoutes.coder+':high'},
      ],{admission:admission.batch('health'),cwd:binding.workspace,signal,allowLocalModel:false,timeoutMs:88_000,totalTimeoutMs:300_000,
        absoluteDeadline:deadline,maxRetries:0,waitForSettlement:true,requirePong:true}),12,false);
      routeResults=routes;
      return {benignRoot,routes};
    }),binding.modelRoutes);
    stage='settlement';checkBound(binding.bound,signal);
    const snapshot=owner.read();
    if(fence.requests!==2||fence.admittedHealthRequests!==2||fence.realRoleRequests!==0||snapshot.attempts.length!==2
      ||snapshot.attempts.some(a=>a.role!=='health'||a.route?.thinkingLevel!=='high')||snapshot.health.state!=='accepted')throw Error('HEALTH_ONLY_SETTLEMENT_REFUSED');
    const details={...base,localHealthSettled:true,realRoleRequests:0,realRoleStarts:0,fence,elapsedMs:Date.now()-started,
      benignRoot:value.benignRoot,launchOutcome:owner.outcome(),routes:value.routes.map(routeEvidence)};
    stage='publication';checkBound(binding.bound,signal);
    fs.writeFileSync(fd,JSON.stringify(details,null,2)+'\n',{encoding:'utf8'});
    checkBound(binding.bound,signal);publish(details);checkBound(binding.bound,signal);
    return details;
  } catch(error) {
    const facts=diagnostic(stage,error,stage==='benign-root' ? path.join(binding.sourceRoot,'pi-orchestrator-extension/src/health-only-root.cjs') : localPath);
    owner?.fact('host','HEALTH_ONLY_REFUSED',undefined,{...facts,elapsedMs:Date.now()-started});
    owner?.transact({type:'health',deadline,accept:false});
    const retainedRoutes=error instanceof StartupHealthRefusal ? error.routes : routeResults;
    const details={...base,status:'blocked_infrastructure',localHealthSettled:false,refusal:facts,elapsedMs:Date.now()-started,
      ...(retainedRoutes ? {routes:retainedRoutes.map(routeEvidence)} : {})};
    // A partially written local settlement is never final aggregate acceptance.
    fs.ftruncateSync(fd,0);fs.writeSync(fd,JSON.stringify(details,null,2)+'\n',0,'utf8');
    publish(details);return details;
  } finally {fs.closeSync(fd);}
}
