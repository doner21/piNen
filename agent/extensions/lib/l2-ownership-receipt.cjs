'use strict';
// Typed projection at the ordinary producer/guard boundary. Never stringify an
// arbitrary event. Complete generation history is authoritative, not a display
// budget. There is deliberately no serialized-envelope or history-row cap.
const {createHash}=require('node:crypto');
const {sanitizeWorkerValue}=require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const SHAPE='OWNERSHIP_INVALID_SHAPE',CAPACITY='OWNERSHIP_CAPACITY_REFUSED';
const fail=reason=>{throw Object.assign(new Error(reason),{receiptReason:reason});};
const data=(o,k)=>{if(!o||typeof o!=='object'||Array.isArray(o))fail(SHAPE);const d=Object.getOwnPropertyDescriptor(o,k);if(!d||!Object.hasOwn(d,'value'))fail(SHAPE);return d.value;};
const optional=(o,k)=>Object.hasOwn(o,k)?data(o,k):undefined;
const integer=(v,min=0)=>{if(!Number.isSafeInteger(v)||v<min)fail(SHAPE);return v;};
const string=(v,max=4096)=>{if(typeof v!=='string'||!v.length||/[\x00-\x1f]/.test(v))fail(SHAPE);if(v.length>max)fail(CAPACITY);return v;};
const boolean=v=>{if(typeof v!=='boolean')fail(SHAPE);return v;};
const birth=v=>{string(v,28);const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\.(\d{7})Z$/.exec(v);if(!m||!Number.isFinite(Date.parse(m[1]+'Z'))||new Date(Date.parse(m[1]+'Z')).toISOString().slice(0,19)!==m[1])fail(SHAPE);return v;};
const time=v=>{string(v,40);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))fail(SHAPE);return v;};
const member=m=>({pid:integer(data(m,'pid'),1),parentPid:integer(data(m,'parentPid')),born:birth(data(m,'born'))});
function rows(v){if(!Array.isArray(v))fail(SHAPE);const out=[];for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value'))fail(SHAPE);out.push(member(d.value));}return out;}
function metadata(v,budget={nodes:0,chars:0},depth=0){
 if(++budget.nodes>4096||depth>12)fail(CAPACITY);
 if(v===null||typeof v==='boolean')return v;
 if(typeof v==='number'){if(!Number.isFinite(v))fail(SHAPE);return v;}
 if(typeof v==='string'){if(v.length>4096||(budget.chars+=v.length)>65536)fail(CAPACITY);return v;}
 if(!v||typeof v!=='object')fail(SHAPE);
 const out=Array.isArray(v)?[]:{};
 for(const k of Object.keys(v)){if(['__proto__','constructor','prototype'].includes(k))fail(SHAPE);if(k.length>256)fail(CAPACITY);out[k]=metadata(dataObject(v,k),budget,depth+1);}return out;
}
function dataObject(o,k){const d=Object.getOwnPropertyDescriptor(o,k);if(!d||!Object.hasOwn(d,'value'))fail(SHAPE);return d.value;}
function runtime(v){
 const out={};for(const k of ['state','cli','sourceRoot','piVersion','orchestratorVersion','revision','cliSha256','sdkSha256','sourceSha256'])out[k]=string(data(v,k));
 out.dependencies=metadata(data(v,'dependencies'));
 const frozen=optional(v,'frozenReason');if(frozen!==undefined)out.frozenReason=frozen===null?null:string(frozen);
 return out;
}
function decode(h){
 try{
  const stage=data(h,'stage');if(!['launch','closure'].includes(stage))fail(SHAPE);
  const pid=optional(h,'pid');if(!(pid===undefined||pid===null||Number.isSafeInteger(pid)&&pid>0))fail(SHAPE);
  const out={};for(const k of ['agent','launchId','provider','model','thinkingLevel'])out[k]=string(data(h,k));
  if(pid!==undefined)out.pid=pid;out.observedAt=time(data(h,'observedAt'));out.stage=stage;
  out.exitCode=data(h,'exitCode');if(!(out.exitCode===null||Number.isSafeInteger(out.exitCode)&&out.exitCode>=0&&out.exitCode<=0xFFFFFFFF))fail(SHAPE);
  out.signal=data(h,'signal');if(!(out.signal===null||typeof out.signal==='string'&&/^SIG[A-Z]{2,10}$/.test(out.signal)))fail(SHAPE);
  out.runtimeFreshness=runtime(data(h,'runtimeFreshness'));
  // Pre-creation launch is informational only. It never supplies tree proof.
  if(stage==='launch'&&!pid)return {value:{...out,processTree:null},reason:null};
  const t=data(h,'processTree'),j=data(t,'nativeJob');
  const tree={schemaVersion:data(t,'schemaVersion'),ownership:data(t,'ownership')};if(tree.schemaVersion!==1||tree.ownership!=='windows-job-v1')fail(SHAPE);
  for(const k of ['launchId','phaseId'])tree[k]=string(data(t,k));
  tree.rootPid=integer(data(t,'rootPid'));const rootBorn=optional(t,'rootBorn');if(rootBorn!==undefined)tree.rootBorn=birth(rootBorn);
  tree.observedAt=time(data(t,'observedAt'));tree.status=data(t,'status');if(!['clean','survivors','unknown'].includes(tree.status))fail(SHAPE);
  tree.members=rows(data(t,'members'));tree.survivors=rows(data(t,'survivors'));
  const unknown=data(t,'unknown');if(!Array.isArray(unknown))fail(SHAPE);for(let i=0;i<unknown.length;i++)string(dataObject(unknown,String(i)));tree.unknown=unknown.length?['unproven']:[];
  const job={schemaVersion:data(j,'schemaVersion')};if(job.schemaVersion!==1)fail(SHAPE);
  for(const k of ['launchId','phaseId','attemptId'])job[k]=string(data(j,k));
  job.observer=member(data(j,'observer'));
  const root=data(j,'root');job.root=tree.rootPid?member(root):{pid:integer(data(root,'pid')),parentPid:integer(data(root,'parentPid')),born:data(root,'born')};
  if(!tree.rootPid&&(job.root.pid!==0||job.root.parentPid!==0||job.root.born!==''))fail(SHAPE);
  for(const k of ['sequence','active','total'])job[k]=integer(data(j,k));
  for(const k of ['rootClosed','empty','observerEnded'])job[k]=boolean(data(j,k));
  job.membersSha256=string(data(j,'membersSha256'),64);if(!/^[a-f0-9]{64}$/.test(job.membersSha256))fail(SHAPE);
  const exit=optional(j,'rootExitCode');if(exit!==undefined){job.rootExitCode=integer(exit);if(exit>0xFFFFFFFF)fail(SHAPE);}
  tree.nativeJob=job;out.processTree=tree;
  const safe=sanitizeWorkerValue(out);if(JSON.stringify(safe)!==JSON.stringify(out))fail(SHAPE);
  return {value:safe,reason:null};
 }catch(e){return {value:null,reason:e?.receiptReason===CAPACITY||e instanceof RangeError?CAPACITY:SHAPE};}
}
const key=m=>m.pid+':'+m.born+':'+m.parentPid;
function historyAgrees(launch,closure){
 const l=launch.processTree,t=closure.processTree,j=t.nativeJob,lj=l.nativeJob;
 if(JSON.stringify(lj.observer)!==JSON.stringify(j.observer)||JSON.stringify(lj.root)!==JSON.stringify(j.root))return false;
 const all=new Set(t.members.map(key));if(l.members.some(m=>!all.has(key(m))))return false;
 if(createHash('sha256').update(JSON.stringify(t.members)).digest('hex')!==j.membersSha256||createHash('sha256').update(JSON.stringify(l.members)).digest('hex')!==lj.membersSha256)return false;
 const byPID=new Map(),variants=new Map(),rows=new Set();
 for(const m of t.members){
  if(rows.has(key(m)))return false;rows.add(key(m));
  if(m.born<t.rootBorn||m.pid===j.observer.pid||m.pid===m.parentPid)return false;
  const prior=byPID.get(m.pid);if(prior&&m.born<prior)return false;byPID.set(m.pid,m.born);
  const id=m.pid+':'+m.born,parents=variants.get(id)||new Set();if(m.parentPid>0)parents.add(m.parentPid);if(parents.size>1)return false;variants.set(id,parents);
 }
 // A native scalar cannot reconstruct missing generation births. Preserve the
 // discrepancy and refuse qualification; never pad rows or rewrite the total.
 return j.total===variants.size && j.root.born>=j.observer.born && (j.rootExitCode===undefined||j.rootExitCode===closure.exitCode);
}
module.exports={decode,historyAgrees};
