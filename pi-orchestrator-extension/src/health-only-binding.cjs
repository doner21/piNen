'use strict';
// Public launch authority, not task prose. No auth/native IO and no cached authority.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const { isRoute, selectedRoles } = require('../../agent/extensions/lib/model-routes.cjs');
const ENV = 'PI_OWNER917_HEALTH_BINDING';
const fail = () => { throw Error('HEALTH_ONLY_PREPARATION_BINDING_REFUSED'); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (a,b) => { const r=path.relative(a,b); return r==='' || r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r); };
function physical(p) {
 if(typeof p!=='string'||!path.isAbsolute(p)||path.resolve(p)!==p) return fail();
 for(let a=p;;a=path.dirname(a)){if(fs.lstatSync(a).isSymbolicLink())return fail();if(path.dirname(a)===a)break;}
 if(fs.realpathSync.native(p)!==p)return fail();return p;
}
function file(p){physical(p);const s=fs.lstatSync(p);if(!s.isFile()||s.nlink!==1)return fail();return fs.readFileSync(p);}
function separate(roots){roots.forEach(physical);for(let i=0;i<roots.length;i++)for(const b of roots.slice(i+1))if(inside(roots[i],b)||inside(b,roots[i]))return fail();}
function checkBound(bound,signal,now=Date.now){if(!bound||!Number.isSafeInteger(bound.started)||bound.deadline!==bound.started+300000||now()<bound.started||now()>=bound.deadline||signal?.aborted)return fail();}
function releaseHealthOnlyRoot(release,bound,signal,now=Date.now){checkBound(bound,signal,now);release();}
function publishAggregateEvidence(fd,evidence,bound,signal,now=Date.now){
 checkBound(bound,signal,now);
 // The durable artifact is expressly evidence, NEVER an accepted:true verdict.
 fs.writeFileSync(fd,JSON.stringify(evidence,null,2)+'\n',{encoding:'utf8'});fs.closeSync(fd);
 const closedAt=now();checkBound(bound,signal,()=>closedAt);return closedAt;
}
function validatePreparationRoots(request,root){
 separate([root,request.sourceRoot,request.cwd,...request.evidenceRoots]);
 if(request.runDir!==root||!/^[a-f0-9-]{36}$/.test(request.launchId))return fail();
}
function createBinding(cfg,request,bound,files){
 checkBound(bound);validatePreparationRoots(request,physical(path.dirname(cfg.runDir)));
 separate([cfg.runDir,cfg.frozenRoot,cfg.cwd,request.sourceRoot,...cfg.evidenceRoots]);
 const publicFiles=files.filter(f=>!/(?:^|\/)native\//.test(f.relative));
 if(!publicFiles.some(f=>f.relative==='pi-orchestrator-extension/src/health-only-binding.cjs'))return fail();
 const binding={schemaVersion:1,kind:'owner917-health-only',launchId:cfg.launchId,bound,
  configPath:path.join(cfg.runDir,'config.json'),configSha256:hash(file(path.join(cfg.runDir,'config.json'))),
  command:file(cfg.commandFile).toString('utf8'),commandSha256:hash(file(cfg.commandFile)),
  sourceRoot:cfg.frozenRoot,originalSource:request.sourceRoot,workspace:cfg.cwd,evidenceRoots:cfg.evidenceRoots,
  modelRoutes:{host:cfg.model,planner:cfg.plannerModel,coder:cfg.executorModel,reviewer:cfg.verifierModel},
  runDir:cfg.runDir,runsRoot:path.join(cfg.runDir,'runtime/runs'),revision:cfg.runtimeFreshness.revision,files:publicFiles};
 // Reserve publication capability before any ownership or health admission.
 const fd=fs.openSync(path.join(cfg.runDir,'health-only-local.json'),'wx',0o600);fs.closeSync(fd);
 fs.writeFileSync(cfg.healthOnlyBinding,JSON.stringify(binding,null,2)+'\n',{flag:'wx',encoding:'utf8',mode:0o600});
 return binding;
}
function validateBinding(bindingPath,{environment=process.env,signal,now=Date.now,command,cwd,sourceRoot}={}){
 const b=JSON.parse(file(bindingPath).toString('utf8'));checkBound(b.bound,signal,now);
 if(b.schemaVersion!==1||b.kind!=='owner917-health-only'||!/^[a-f0-9-]{36}$/.test(b.launchId))return fail();
 const cfgBytes=file(b.configPath),cfg=JSON.parse(cfgBytes.toString('utf8'));
 if(hash(cfgBytes)!==b.configSha256||cfg.healthOnlyBinding!==bindingPath||cfg.launchId!==b.launchId
  ||cfg.frozenRoot!==b.sourceRoot||cfg.cwd!==b.workspace||cfg.runDir!==b.runDir
  ||JSON.stringify(cfg.evidenceRoots)!==JSON.stringify(b.evidenceRoots)||cfg.runtimeFreshness?.revision!==b.revision
  ||!isRoute('host',cfg.provider,cfg.model,cfg.thinkingLevel)
  ||JSON.stringify(b.modelRoutes)!==JSON.stringify({host:cfg.model,planner:cfg.plannerModel,coder:cfg.executorModel,reviewer:cfg.verifierModel})
  ||cfg.budget?.minimum!==5||cfg.budget?.ceiling!==12||cfg.budget?.sameRoleContinuationSlots!==7
  ||cfg.budget?.maxRetries!==0||cfg.budget?.preflight!==true)return fail();
 if(!b.modelRoutes||Object.entries(b.modelRoutes).some(([role,model])=>!isRoute(role,cfg.provider,model,cfg.thinkingLevel)))return fail();
 selectedRoles(['planner','coder','reviewer'].map(agent=>({agent,provider:cfg.provider,model:b.modelRoutes[agent],thinkingLevel:cfg.thinkingLevel})));
 separate([b.runDir,b.sourceRoot,b.originalSource,b.workspace,...b.evidenceRoots]);
 if(bindingPath!==path.join(b.runDir,'health-only-binding.json')||b.configPath!==path.join(b.runDir,'config.json')
  ||b.runsRoot!==path.join(b.runDir,'runtime/runs')||environment[ENV]!==bindingPath
  ||environment.PI_ORCHESTRATOR_RUNS_ROOT!==b.runsRoot||environment.PI_RUNTIME_SOURCE_ROOT!==b.sourceRoot
  ||(sourceRoot!==undefined&&sourceRoot!==b.sourceRoot)||(cwd!==undefined&&cwd!==b.workspace))return fail();
 const actual=file(cfg.commandFile);if(actual.toString('utf8')!==b.command||hash(actual)!==b.commandSha256
  ||(command!==undefined&&command!==b.command)||!b.command.startsWith('/orchestrate run ')||!b.command.includes(' -- '))return fail();
 if(!Array.isArray(b.files)||!b.files.length)return fail();
 for(const f of b.files){if(typeof f.relative!=='string'||! /^(?:pi-orchestrator-extension\/(?:src\/|package\.json$)|agent\/)/.test(f.relative)
  ||f.relative.includes('..')||/(?:^|[\\/])(?:native|node_modules)(?:[\\/]|$)/.test(f.relative))return fail();
  const p=path.resolve(b.sourceRoot,f.relative);if(!inside(b.sourceRoot,p)||hash(file(p))!==f.sha256)return fail();}
 if(fs.existsSync(path.join(b.runDir,'health-only-consumed.json')))return fail();
 checkBound(b.bound,signal,now);return b;
}
// Branch selection only: a hint is never accepted or cached validation authority.
function preparedIntent(environment=process.env){
 const input=environment[ENV];
 if(input!==undefined&&(typeof input!=='string'||!input))return fail();
 if(!input&&environment.PI_ORCHESTRATOR_RUNS_ROOT){
  const cfgPath=path.resolve(environment.PI_ORCHESTRATOR_RUNS_ROOT,'../../config.json');
  if(fs.existsSync(cfgPath)){const cfg=JSON.parse(file(cfgPath).toString('utf8'));if(cfg.healthOnlyBinding)return fail();}
 }
 return !!input;
}
function preparedSession(sourceRoot,environment=process.env){
 if(!preparedIntent(environment))return undefined;
 const input=environment[ENV];
 const revalidate=(extra={})=>validateBinding(input,{environment,sourceRoot,...extra});
 const hostIdentity=b=>{
  const host=path.join(b.runDir,'host/orchestrate-host.mjs');
  if(process.argv.length!==3||process.argv[1]!==host||process.argv[2]!==b.configPath||process.cwd()!==b.workspace)return fail();
  for(const name of ['launch.mjs','orchestrate-host.mjs','host-context.cjs','host-dispatch.mjs'])
   if(!file(path.join(b.runDir,'host',name)).equals(file(path.join(b.sourceRoot,'agent/skills/headless-orchestration/scripts',name))))return fail();
 };
 const initial=revalidate();hostIdentity(initial);
 return { initial, claim(command,cwd,signal){const b=revalidate({command,cwd,signal});hostIdentity(b);
  fs.writeFileSync(path.join(b.runDir,'health-only-consumed.json'),JSON.stringify({launchId:b.launchId,pid:process.pid,birth:new Date(performance.timeOrigin).toISOString()}),{flag:'wx',mode:0o600});
  return b;
 }};
}
// Fixed public diagnostics only, never arbitrary Error.message/stack/payload.
function diagnostic(stage,error,publicPath){return {stage,systemCode:['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EIO','ENOSPC'].includes(error?.code)?error.code:null,...(publicPath?{publicPath}:{} )};}
module.exports={ENV,physical,separate,checkBound,releaseHealthOnlyRoot,publishAggregateEvidence,validatePreparationRoots,createBinding,validateBinding,preparedIntent,preparedSession,diagnostic};
