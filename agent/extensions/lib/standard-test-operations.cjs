'use strict';
// Ordinary producer receipt parser and L2 public projection. Not diagnostics,
// not an execution/ownership engine. Only the producer's SDK JSON stream enters
// createCollector; host composition saves its output independently of messages.
const path = require('node:path');
const { createHash } = require('node:crypto');
const { physical, runtimeIdentity } = require('./runtime-freshness.cjs');
const { sanitizeWorkerValue } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const checked = require('../../skills/headless-orchestration/scripts/run-node-file.cjs');
const CAP = 4, IDS = 256, BYTES = 16384;
const pick = (v, keys) => Object.fromEntries(keys.map(k => [k, v?.[k]]));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const hash = s => createHash('sha256').update(s).digest('hex');
// SDK call IDs are opaque (including composite IDs containing '|'), not
// filenames. Bind exact bounded non-control strings; sanitation still refuses
// changed/redacted bindings before publication. Only their digest names scratch.
const idOK = s => typeof s === 'string' && s.length>0 && s.length<=256 && !/[\uD800-\uDFFF]/u.test(s) && /^[^\x00-\x20\x7f]+$/.test(s);
const countOK = n => Number.isSafeInteger(n) && n >= 0;
// Bound strings/nodes before JSON serialization or sanitation copies. Only
// reserved receipts and composition snapshots enter this check, never read IO.
function boundedJSON(value,limit) {
  let remaining=limit,nodes=0;const active=new Set();
  function visit(v){
    if(++nodes>4096)throw Error('BOUND');
    if(typeof v==='string'){if(v.length>remaining)throw Error('BOUND');remaining-=v.length+2;}
    else if(v===null || typeof v==='boolean' || typeof v==='number'){remaining-=24;}
    else if(v && typeof v==='object'){
      if(active.has(v) || !Array.isArray(v) && ![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw Error('BOUND');
      active.add(v);remaining-=2;
      for(const k in v){if(!Object.hasOwn(v,k))throw Error('BOUND');if(k.length>remaining)throw Error('BOUND');remaining-=k.length+4;visit(v[k]);}
      active.delete(v);
    }else throw Error('BOUND');
    if(remaining<0)throw Error('BOUND');
  }
  visit(value);if(JSON.stringify(value).length>limit)throw Error('BOUND');
}
function collectionBound(v){try{boundedJSON(v,131072);return true;}catch{return false;}}
function safe(v) { const s = sanitizeWorkerValue(v); if (!same(s,v)) throw Error('REDACTED_BINDING'); return s; }
function file(p) { p=physical(p); const fs=require('node:fs'); if (!fs.statSync(p).isFile()) throw Error('FILE'); return p; }
function dir(p) { p=physical(p); if (!require('node:fs').statSync(p).isDirectory()) throw Error('DIRECTORY'); return p; }
function inside(a,b) { const r=path.relative(a,b); return r !== '' && r !== '..' && !r.startsWith('..'+path.sep) && !path.isAbsolute(r); }
function bindingFor(b,r) {
  if (!['planner','coder','reviewer'].includes(b?.role) || !idOK(b.helperCallId)
    || !Array.isArray(b.writeSet) || !b.writeSet.length || !b.writeSet.every(v=>typeof v==='string' && v.length>0 && v.length<=4096)
    || !['cwd','sourceRoot'].every(k=>typeof b[k]==='string' && b[k].length>0 && b[k].length<=4096)
    || !Array.isArray(b.evidenceRoots) || b.evidenceRoots.length>16 || !b.evidenceRoots.every(p=>typeof p==='string' && p.length>0 && p.length<=4096)
    || !r || !['live','intentional-freeze'].includes(r.state) || r.sourceRoot!==b.sourceRoot
    || !['cli','sourceRoot','piVersion','orchestratorVersion','revision','cliSha256','sdkSha256','sourceSha256'].every(k=>typeof r[k]==='string' && r[k].length>0 && r[k].length<=4096)
    || !r.dependencies || typeof r.dependencies!=='object' || !Object.hasOwn(r,'frozenReason')) throw Error('ADMISSION');
  // Both producer observations and reserved host identities use the existing
  // complete canonical identity, including dependency rows and freeze reason.
  // Saved authority must still compare exactly; no readback rescue/rewriting.
  // Bound recursive input before sorting/copying it into canonical identity.
  boundedJSON({dependencies:r.dependencies,frozenReason:r.frozenReason},131072);
  const runtime=runtimeIdentity(r);
  boundedJSON({writeSet:b.writeSet,evidenceRoots:b.evidenceRoots,runtime},131072);
  const v={role:b.role,helperCallId:b.helperCallId,cwd:dir(b.cwd),writeSet:[...b.writeSet],evidenceRoots:b.evidenceRoots.map(dir),sourceRoot:dir(b.sourceRoot),runtime};
  if(v.cwd!==b.cwd || v.sourceRoot!==b.sourceRoot || !same(v.evidenceRoots,b.evidenceRoots))throw Error('CANONICAL_BINDING');
  return JSON.parse(JSON.stringify(safe(v)));
}
const errors = new Set(['ENOENT','EACCES','EPERM','EEXIST','EINVAL','EMFILE','ENFILE','ENOSPC','TOOLING_ERROR','DESCRIPTOR_CLOSE']);
function facts(v, strict=false) {
  if (!v || typeof v!=='object' || ![true,false].includes(v.started) || !(v.pid===null || Number.isSafeInteger(v.pid)&&v.pid>0)
    || !(v.spawnerror===null || errors.has(v.spawnerror)) || !(v.setupError===null || errors.has(v.setupError))
    || !(v.closecode===null || Number.isSafeInteger(v.closecode)&&v.closecode>=0&&v.closecode<=0xFFFFFFFF)
    || !(v.signal===null || typeof v.signal==='string' && /^SIG[A-Z]{2,10}$/.test(v.signal)) || ![true,false].includes(v.joined)) throw Error('FACTS');
  const f=pick(v,['started','pid','spawnerror','setupError','closecode','signal','joined']);
  if (strict) {
    if(v.schemaVersion!==1 || typeof v.launchId!=='string' || v.launchId.length>4096 || ![true,false].includes(v.testPassed))throw Error('STRICT');
    return {schemaVersion:1,launchId:v.launchId,...f,testPassed:v.testPassed};
  }
  if (typeof v.launchRequestedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.launchRequestedAt)) throw Error('STAGE_TIME');
  return {...f,launchRequestedAt:v.launchRequestedAt};
}
const closed = v => v?.started===true && Number.isSafeInteger(v.pid)&&v.pid>0 && v.spawnerror===null && v.setupError===null && v.closecode===0 && v.signal===null && v.joined===true;
const stages = ['validation','checked-copy','syntax','runner','test-result'];
const codes = new Set(['PATH_FORM','PATH_LINK','PATH_CANONICAL','PATH_KIND','BINDING_REQUIRED','SOURCE_BINDING','CALL_BINDING','OUTPUT_OVERLAP','CHECKED_COPY_CHANGED','SYNTAX_FAILED','BOOTSTRAP_FAILED','TEST_RESULT_UNQUALIFIED','TEST_EXECUTION_UNQUALIFIED','TEST_NOT_PASSED','REFERENCE_WRITE_FAILED','FILE_OUTSIDE_WORKSPACE','FILE_KIND','NODE_NOT_ADMITTED','OUTPUT_EXISTS','OUTPUT_ID','LAUNCH_ID','ARGUMENTS','PLATFORM',...errors]);
function requestedTest(p,b) {
  if(typeof p!=='string' || p.length>4096 || /[\x00-\x1f]/.test(p) || !/^[A-Za-z]:[\\/]/.test(p))throw Error('TEST');
  const canonical=file(p);
  if(path.resolve(p)!==p.replaceAll('/','\\') || !inside(b.cwd,canonical) || !canonical.toLowerCase().endsWith('.cjs'))throw Error('TEST');
  return canonical;
}
function reference(v,b,id,requested) {
  // Inspect complete bounded details before narrowing: an extra secret label
  // must not be stripped first and leave its echoed binding publishable.
  if (!v) throw Error('RECEIPT');
  boundedJSON(v,BYTES);
  if(!idOK(v.toolCallId) || !idOK(v.helperCallId))throw Error('ID');
  for(const k of ['test','requestedTest','scratch','resultPath','launchId'])if(v[k]!==null && (typeof v[k]!=='string' || v[k].length>4096))throw Error('PATH_BOUND');
  safe(v);
  const keys=['operation','role','helperCallId','toolCallId','test','requestedTest','status','stage','code','scratch','resultPath','launchId','syntax','bootstrapSyntax','runner','strictResult','testPassed'];
  if(Object.keys(v).sort().join(',')!==keys.sort().join(','))throw Error('RECEIPT_KEYS');
  if(!v || JSON.stringify(v).length>BYTES || v.operation!=='pi-test-node-file' || v.role!==b.role || v.helperCallId!==b.helperCallId || v.toolCallId!==id
    || v.requestedTest!==requested || !['PASS','FAIL','UNKNOWN'].includes(v.status) || !stages.includes(v.stage)
    || !(v.code===null || codes.has(v.code)) || typeof v.testPassed!=='boolean')throw Error('RECEIPT');
  // No paths are copied until the original start's test has been physically
  // admitted. Failed path validation therefore publishes no asserted path.
  const canonical=requestedTest(requested,b);
  if(v.test!==canonical)throw Error('TEST_BINDING');
  let scratch=null,resultPath=null,launchId=null;
  if(v.scratch!==null || v.launchId!==null || v.resultPath!==null) {
    const prefix=b.role+'-'+hash(b.helperCallId+'\0'+id).slice(0,12)+'-';
    if(typeof v.launchId!=='string' || !new RegExp('^'+prefix+'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$').test(v.launchId))throw Error('LAUNCH');
    const expected=path.join(path.dirname(b.cwd),v.launchId);
    if(v.scratch!==expected || [b.cwd,b.sourceRoot,...b.evidenceRoots].some(p=>checked.overlaps(p,expected)))throw Error('SCRATCH');
    // Relationship first, physical IO second. A plausible filename/file is
    // never provenance: the correlated producer lifecycle is still required.
    scratch=dir(expected);launchId=v.launchId;
    if(v.resultPath!==null){
      const output=path.join(scratch,'test-output',launchId,'result.json');
      if(v.resultPath!==output)throw Error('OUTPUT');
      resultPath=file(output);
    }
  }
  const syntax=v.syntax===null?null:facts(v.syntax),bootstrapSyntax=v.bootstrapSyntax===null?null:facts(v.bootstrapSyntax),runner=v.runner===null?null:facts(v.runner);
  const strictResult=v.strictResult===null?null:facts(v.strictResult,true);
  if(strictResult && strictResult.launchId!==launchId)throw Error('STRICT_LAUNCH');
  const passed=Boolean(resultPath && closed(syntax)&&closed(bootstrapSyntax)&&closed(runner)&&checked.accepted(strictResult,launchId));
  const failed=Boolean(resultPath && closed(syntax)&&closed(bootstrapSyntax)&&closed(runner)&&strictResult?.started && strictResult.pid>0 && strictResult.spawnerror===null && strictResult.setupError===null && strictResult.joined && strictResult.signal===null && Number.isSafeInteger(strictResult.closecode) && strictResult.closecode!==0 && strictResult.testPassed===false);
  if(v.status==='PASS' && (!passed || !v.testPassed || v.stage!=='test-result' || v.code!==null)
    || v.status==='FAIL' && (!failed || v.testPassed || v.stage!=='test-result' || v.code!=='TEST_NOT_PASSED')
    || v.status==='UNKNOWN' && v.testPassed)throw Error('OUTCOME');
  return safe({operation:'pi-test-node-file',role:b.role,helperCallId:b.helperCallId,toolCallId:id,requestedTest:requested,test:canonical,
    launchId,resultPath,scratch,status:v.status,stage:v.stage,code:v.code,syntax,bootstrapSyntax,runner,strictResult,testPassed:v.testPassed});
}
function command(args) {
  if(typeof args?.command!=='string')return undefined;
  if(args.command.length>4096)throw Error('COMMAND_BOUND');
  if(!args.command.trimStart().startsWith('pi-test-node-file'))return undefined;
  if(args.command.length>4096 || !/^pi-test-node-file \{\s*"test"\s*:\s*"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*\}$/.test(args.command)
    || Object.keys(args).some(k=>!['command','timeout'].includes(k)) || args.timeout!==undefined && args.timeout!==null)throw Error('COMMAND');
  const p=JSON.parse(args.command.slice('pi-test-node-file '.length)).test;
  if(/[`\r\n]|\$[({]|%[^%]+%/.test(p))throw Error('COMMAND');
  return p;
}
const unknown = (b,id,code) => ({operation:'pi-test-node-file',role:b.role,helperCallId:b.helperCallId,toolCallId:idOK(id)&&sanitizeWorkerValue(id)===id?id:null,status:'UNKNOWN',stage:'correlation',code});
// Identity accounting is independent of test invocation accounting. Completed
// entries are helper-wide tombstones, never reset by turns or namespaced by tool.
const toolOK = s => typeof s==='string' && s.length>0 && s.length<=64 && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s);
const toolsFor = role => role==='coder'?['read','bash','edit','write','grep','find','ls']:['read','bash','grep','find','ls'];
const saturated = n => Math.min(Number.MAX_SAFE_INTEGER,n+1);
const identityKeys = 'id,invalid,phases,reserved,tool';
function identitySummary(saved,b) {
  const s=saved.identities;
  if(!s || Object.keys(s).sort().join(',')!=='entries,schemaVersion' || s.schemaVersion!==1 || !Array.isArray(s.entries) || s.entries.length>IDS)throw Error('IDENTITIES');
  const ids=new Map(),tools=new Set(toolsFor(b.role).map(hash));
  let reserved=0,invalid=0;
  for(const v of s.entries){
    if(!v || Object.keys(v).sort().join(',')!==identityKeys || typeof v.id!=='string' || v.id.length!==64 || !/^[a-f0-9]+$/.test(v.id)
      || typeof v.tool!=='string' || v.tool.length!==64 || !/^[a-f0-9]+$/.test(v.tool) || ids.has(v.id)
      || !Number.isInteger(v.phases) || v.phases<0 || v.phases>7 || typeof v.invalid!=='boolean' || typeof v.reserved!=='boolean')throw Error('IDENTITY');
    if(v.reserved && v.tool!==hash('bash') && !v.invalid)throw Error('RESERVED_IDENTITY');
    if(v.reserved)reserved++;
    if(v.invalid || v.phases!==7 || !tools.has(v.tool))invalid++;
    ids.set(v.id,v);
  }
  if(invalid>saved.invalidEvents || reserved>saved.invocationCount
    || saved.invalidEvents===0 && saved.overflow===0 && reserved!==saved.invocationCount)throw Error('IDENTITY_COUNTS');
  for(const v of saved.operations){
    if(v.toolCallId===null){if(saved.invalidEvents===0)throw Error('IDENTITY_OPERATION');continue;}
    if(!idOK(v.toolCallId))throw Error('ID');
    const i=ids.get(hash(v.toolCallId));
    if(!i && saved.overflow>0 && saved.invalidEvents>0 && v.stage==='correlation' && v.status==='UNKNOWN')continue;
    if(!i || !i.reserved || i.tool!==hash('bash') && !i.invalid)throw Error('IDENTITY_OPERATION');
    if(v.status!=='UNKNOWN' && (i.invalid || i.phases!==7 || i.tool!==hash('bash')))throw Error('IDENTITY_PASS');
  }
  return ids;
}
// Composition-owned saved authority only, never published as a tool ledger.
function identityDigests(saved,binding,runtime) {
  try {
    if(project(saved,binding,runtime).code==='PRODUCER_AUTHORITY_UNQUALIFIED')return null;
    return [...identitySummary(saved,binding).keys()];
  }catch{return null;}
}
function createCollector(binding,runtime) {
  const b=bindingFor(binding,runtime),rows=[],identities=new Map(),map=new Map();
  let invocationCount=0,overflow=0,invalidEvents=0;
  const mark=()=>{if(invalidEvents===Number.MAX_SAFE_INTEGER)overflow=saturated(overflow);invalidEvents=saturated(invalidEvents);};
  const spill=()=>{overflow=saturated(overflow);mark();};
  const attempt=()=>{if(invocationCount===Number.MAX_SAFE_INTEGER)spill();else invocationCount++;};
  const invalidate=(identity,row)=>{if(identity)identity.invalid=true;if(row)row.invalid=true;mark();};
  function collect(e) {
    const start=e?.type==='tool_execution_start',final=e?.type==='message_end' && e.message?.role==='toolResult';
    if(!start && e?.type!=='tool_execution_end' && !final)return;
    const m=final?e.message:e,id=m.toolCallId,name=m.toolName;
    // Check bounds BEFORE hashing, copying, or inspecting ordinary payloads.
    const validID=idOK(id),validName=toolOK(name),key=validID?hash(id):null;
    let identity=key?identities.get(key):undefined,row=key?map.get(key):undefined;
    const bit=start?1:final?4:2;
    if(!validID || !validName || !start && typeof m.isError!=='boolean')invalidate(identity,row);
    if(key && !identity){
      if(identities.size===IDS)spill();
      else {identity={id:key,tool:validName?hash(name):hash('invalid-tool'),phases:0,invalid:!validName,reserved:false};identities.set(key,identity);}
    }
    if(identity){
      if(!validName || identity.tool!==hash(name) || !toolsFor(b.role).includes(name)
        || start && identity.phases!==0 || !start && (identity.phases & bit)!==0
        || !start && (identity.phases & 1)===0 || final && (identity.phases & 2)===0
        || !final && !start && (identity.phases & 4)!==0)invalidate(identity,row);
      identity.phases |= bit;
    }
    if(start){
      // Nothing in end/final details, prose, ordinary tools or bus creates tests.
      if(name!=='bash')return;
      let requested,reserved=false,invalid=false;
      try{requested=command(m.args);reserved=requested!==undefined;}
      catch{invalid=true;reserved=typeof m.args?.command==='string' && m.args.command.slice(0,4096).trimStart().startsWith('pi-test-node-file');invalidate(identity,row);}
      if(!reserved)return;
      attempt();if(identity)identity.reserved=true;
      if(rows.length===CAP){spill();return;}
      // Do not retain a rejected path, even temporarily in the saved row.
      try{requestedTest(requested,b);}catch{requested=undefined;invalid=true;invalidate(identity,row);}
      const next={id:validID?id:null,requested,invalid:invalid||!identity||identity.invalid||!validID,start:true,end:false,final:false};
      rows.push(next);
      if(key && !map.has(key))map.set(key,next);else next.invalid=true;
      return;
    }
    if(!row)return; // Ordinary args/results are never copied, serialized or read.
    const field=final?'final':'end';
    if(!identity || identity.invalid || row[field] || name!=='bash' || m.isError!==false || final&&!row.end)invalidate(identity,row);
    row[field]=true;
    const result=final?m:m.result;
    try {
      boundedJSON(result,BYTES);
      if( !Array.isArray(result.content) || result.content.length!==1 || result.content[0].type!=='text'
        || typeof result.content[0].text!=='string' || result.content[0].text.length>BYTES
        || !same(JSON.parse(result.content[0].text),result.details))throw Error('DETAILS');
      const ref=reference(result.details,b,id,row.requested);
      if(final){if(!same(row.receipt,ref))throw Error('CONTRADICTION');}else row.receipt=ref;
    }catch{invalidate(identity,row);}
  }
  // The caller's JSON parser intentionally tolerates other protocol errors.
  // Collector errors MUST latch refusal before returning to that parser.
  function event(e){try{collect(e);}catch{mark();}}
  function snapshot() {
    try {
      // Production snapshots at setup (empty) and after natural stream close.
      // Once observed incomplete at that boundary, later events cannot rescue
      // the same identity or an earlier returned collection.
      for(const i of identities.values())if(i.phases!==7 && !i.invalid){i.invalid=true;const row=map.get(i.id);if(row)row.invalid=true;mark();}
      let invalid=invalidEvents;
      const entries=[...identities.values()].map(i=>{if(i.invalid || i.phases!==7){if(invalid===Number.MAX_SAFE_INTEGER)overflow=saturated(overflow);invalid=saturated(invalid);}return {...i};});
      const operations=rows.map(r=>!r.invalid&&r.start&&r.end&&r.final&&r.receipt?r.receipt:unknown(b,r.id,'SDK_CORRELATION_UNQUALIFIED'));
      const value={schemaVersion:1,binding:b,invocationCount,omitted:Math.max(0,invocationCount-rows.length),overflow,invalidEvents:invalid,identities:{schemaVersion:1,entries},operations};
      if(!collectionBound(value))throw Error('COLLECTION_BOUND');
      return safe(value);
    }catch{mark();return {schemaVersion:1,code:'PRODUCER_AUTHORITY_UNQUALIFIED'};}
  }
  return {event,snapshot};
}
function project(saved,binding,runtime) {
  try {
    const b=bindingFor(binding,runtime);
    if(!saved || !collectionBound(saved) || saved.schemaVersion!==1 || !same(saved.binding,b)
      || !['invocationCount','omitted','overflow','invalidEvents'].every(k=>countOK(saved[k])) || !Array.isArray(saved.operations)
      || saved.operations.length>CAP || saved.operations.length!==Math.min(CAP,saved.invocationCount) || saved.omitted!==saved.invocationCount-saved.operations.length)throw Error('COLLECTION');
    identitySummary(saved,b);
    const ids=new Set();
    const operations=saved.operations.map(v=>{
      if(v.stage==='correlation' && v.status==='UNKNOWN' && v.code==='SDK_CORRELATION_UNQUALIFIED') {
        if(v.operation!=='pi-test-node-file' || v.role!==b.role || v.helperCallId!==b.helperCallId || v.toolCallId!==null && !idOK(v.toolCallId))throw Error('ID');
        return unknown(b,v.toolCallId,v.code);
      }
      if(!idOK(v.toolCallId) || ids.has(v.toolCallId))throw Error('ID');ids.add(v.toolCallId);
      return reference(v,b,v.toolCallId,v.requestedTest);
    });
    return safe({schemaVersion:1,invocationCount:saved.invocationCount,omitted:saved.omitted,overflow:saved.overflow,invalidEvents:saved.invalidEvents,operations});
  }catch{return {schemaVersion:1,invocationCount:null,omitted:null,overflow:null,invalidEvents:null,operations:[],code:'PRODUCER_AUTHORITY_UNQUALIFIED'};}
}
// Strict public readback predicate, not a lifecycle/verdict/closure aggregate.
// Only use it on the guard's published collection, never assistant JSON.
function exactlyOnePASS(v) {
  if (!(v?.schemaVersion===1 && v.invocationCount===1 && v.omitted===0 && v.overflow===0 && v.invalidEvents===0 && !v.code && v.operations?.length===1)) return false;
  const r=v.operations[0];
  return r.operation==='pi-test-node-file' && ['planner','coder','reviewer'].includes(r.role) && idOK(r.helperCallId) && idOK(r.toolCallId)
    && r.status==='PASS' && r.stage==='test-result' && r.code===null && r.testPassed===true
    && typeof r.test==='string' && typeof r.requestedTest==='string' && path.resolve(r.requestedTest)===r.test
    && typeof r.launchId==='string' && typeof r.scratch==='string' && typeof r.resultPath==='string'
    && path.basename(r.scratch)===r.launchId && r.resultPath===path.join(r.scratch,'test-output',r.launchId,'result.json')
    && closed(r.syntax) && closed(r.bootstrapSyntax) && closed(r.runner) && checked.accepted(r.strictResult,r.launchId);
}
module.exports={createCollector,project,identityDigests,collectionBound,exactlyOnePASS};
