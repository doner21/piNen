'use strict';
// Finite root-contract regression, NOT host/bridge/loaded-session qualification.
// Evaluate the actual public producer, physical() and ESM startupOutput. A
// filesystem relocation seam backs ONLY the fixed Windows Temp namespace with
// this check's own physical scratch; canonical/link/freshness guards still run.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { randomUUID } = require('node:crypto');
const { syncBuiltinESMExports } = require('node:module');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { EventEmitter } = require('node:events');
const cp = require('node:child_process');
const source = path.resolve(process.env.SOURCE_UNDER_TEST || path.join(__dirname, '../../..'));
const scratch = path.resolve(process.env.CHECK_ROOT);
assert.equal(process.platform, 'win32', 'Windows regression; no platform impersonation');
assert.ok(path.isAbsolute(process.env.CHECK_ROOT));
assert.equal(fs.existsSync(scratch), false, 'fresh check scratch required');
fs.mkdirSync(scratch);
const real = Object.fromEntries(['lstatSync','statSync','realpathSync','existsSync','mkdirSync','readFileSync','writeFileSync','openSync','closeSync'].map(k=>[k,fs[k]]));
const realNative = fs.realpathSync.native;
for(let p=scratch;;p=path.dirname(p)) { assert.equal(real.lstatSync(p).isSymbolicLink(),false); if(path.dirname(p)===p)break; }
assert.equal(path.relative(realNative(scratch),scratch),'');
const inheritedTmp=os.tmpdir();
assert.ok(insideOwnCheck(inheritedTmp), 'fresh inherited TMP must be in own check allocation');
function insideOwnCheck(p) { const r=path.relative(path.dirname(scratch),p); return r!==''&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)&&!r.startsWith('baseline'+path.sep); }
assert.equal(path.relative(realNative(inheritedTmp),path.resolve(inheritedTmp)),'');
const admitted = path.resolve('C:/Users/you/AppData/Local/Temp');
const backing = path.join(scratch,'admitted-temp');
const workspace = path.join(scratch,'workspace'), evidence = path.join(scratch,'evidence');
for(const p of [backing,workspace,evidence]) real.mkdirSync(p);
const inside = (a,b)=>{const r=path.relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const map = p => { if(p instanceof URL)p=fileURLToPath(p); return typeof p==='string'&&inside(admitted,path.resolve(p)) ? path.join(backing,path.relative(admitted,path.resolve(p))) : p; }; 
const unmap = p => inside(backing,p)?path.join(admitted,path.relative(backing,p)):p;
let noncanonical, deniedEffects=0, spawnCalls=0;
const denied = ()=>{deniedEffects++;throw Error('FORBIDDEN_PROCESS_NETWORK_OR_WORKER_EFFECT');};
for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=denied;
require('node:worker_threads').Worker = class { constructor(){denied();} };
require('node:net').createServer=denied;
require('node:net').connect=denied;
require('node:http').request=denied;
require('node:https').request=denied;
globalThis.fetch=denied;
const nativeRefusal = p=>{if(typeof p==='string'&&/[\\/]native(?:[\\/]|$)/i.test(p))denied();};
for(const name of ['lstatSync','statSync','existsSync','readFileSync']) fs[name]=function(p,...a){nativeRefusal(p);return real[name].call(fs,map(p),...a);};
for(const name of ['mkdirSync','writeFileSync','openSync']) fs[name]=function(p,...a){
  if(typeof p!=='number'){
    nativeRefusal(p);
    const reading=name==='openSync'&&['r','rs','sr'].includes(a[0]);
    if(!reading)assert.ok([scratch,inheritedTmp].some(root=>inside(root,path.resolve(map(p)))),'write outside own scratch: '+p);
  }
  return real[name].call(fs,map(p),...a);
};
fs.realpathSync=function(p,...a){nativeRefusal(p);return unmap(real.realpathSync(map(p),...a));};
fs.realpathSync.native=function(p,...a){nativeRefusal(p);if(noncanonical&&path.resolve(p)===noncanonical)return workspace;return unmap(realNative(map(p),...a));};
syncBuiltinESMExports();
assert.ok(!inside(admitted,inheritedTmp),'caller TMP must genuinely be outside admitted Temp');
const originalTemp={TMP:process.env.TMP,TEMP:process.env.TEMP,TMPDIR:process.env.TMPDIR};
function temp(p){process.env.TMP=p;process.env.TEMP=p;process.env.TMPDIR=p;}
process.env.PI_LIVE_SOURCE_ROOT=source;
// No CLI import/discovery is needed: product only physical-checks this public
// literal before handing it to the denied creation seam. It is never executed.
process.env.PI_LIVE_CLI_PATH=path.join(source,'agent/extensions/headless-coordinator/launch.cjs');
const launch=require(path.join(source,'agent/extensions/headless-coordinator/launch.cjs'));
const models=['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:1000,maxTokens:100}));
function input(extra={}) {return {level:3,task:'Offline public launch root contract only.',writeSet:['allowed.txt'],sourceRoot:source,cwd:workspace,evidenceRoots:[evidence],ownerSessionFile:path.join(scratch,'NONAUTH-owner.jsonl'),publicModels:models,launchId:randomUUID(),...extra};}
const consumer = import(pathToFileURL(path.join(source,'agent/skills/headless-orchestration/scripts/launch.mjs')).href);
const observations=[];
function spawnSeam(command,args,options){
  spawnCalls++;
  assert.equal(options.windowsHide,true);assert.equal(options.detached,false);
  assert.equal(options.stdio[0],'ignore');
  for(const fd of options.stdio.slice(1)) assert.equal(typeof fd,'number');
  assert.equal(options.env.LOCALAPPDATA,'C:/Users/you/AppData/Local');
  assert.equal(options.env.ProgramFiles,'C:/Program Files');
  assert.equal(path.isAbsolute(options.env.PSModuleAnalysisCachePath),true);
  assert.equal(inside(options.cwd,options.env.PSModuleAnalysisCachePath),true);
  assert.equal(options.env.NODE_OPTIONS,undefined);assert.equal(options.env.OPENAI_API_KEY,undefined);
  const child=new EventEmitter();child.pid=undefined;
  // No OS child. A later manual close only checks bridge-only bookkeeping.
  spawnSeam.last={child,fds:options.stdio.slice(1),command,args,options};return child;
}
function request(extra={}) {const r=launch.launchRequest(input(extra),{ownLaunch:false,spawnChild:spawnSeam});assert.equal(typeof r.then,'undefined');assert.equal(r.startup,'not-confirmed');for(const fd of spawnSeam.last.fds)assert.throws(()=>fs.fstatSync(fd),{code:'EBADF'});spawnSeam.last.child.emit('close',0,null);return r;}

test('Windows fresh inherited TMP outside admitted Temp cannot redirect the public request',async()=>{
  temp(inheritedTmp);
  const supplied=path.join(scratch,'misleading-runDir');
  const r=request({runDir:supplied});
  const {startupOutput}=await consumer;
  let accepted, refusal;
  try{accepted=startupOutput(path.join(r.runDir,'request.json'));}catch(e){refusal=e.message;}
  observations.push({case:'external-TMP',inheritedTmp,selected:r.runDir,consumerAccepted:accepted||null,consumerRefusal:refusal||null});
  assert.equal(fs.existsSync(supplied),false);
  // Baseline causally fails here with OWNED_EXTERNAL_STARTUP_OUTPUT_REQUIRED.
  assert.equal(refusal,undefined,'actual startupOutput rejected actual producer root');
  assert.equal(accepted,r.runDir);assert.equal(path.dirname(r.runDir),admitted);
  const stored=JSON.parse(fs.readFileSync(path.join(r.runDir,'request.json'),'utf8'));
  assert.equal(stored.runDir,r.runDir);assert.equal(stored.level,3);
});

test('admitted parent, generated UUID, misleading runDir ignored; consumer retains strict boundary',async()=>{
  temp(admitted);
  const {startupOutput}=await consumer;
  const r=request({launchId:undefined,runDir:path.join(evidence,'DO-NOT-USE')});
  assert.match(path.basename(r.runDir),/^pi-headless-[a-f0-9-]{36}$/);
  assert.equal(path.dirname(r.runDir),admitted);
  assert.equal(startupOutput(path.join(r.runDir,'request.json')),r.runDir);
  assert.throws(()=>startupOutput(path.join(admitted,'request.json')),/OWNED_EXTERNAL_STARTUP_OUTPUT_REQUIRED/);
  assert.throws(()=>startupOutput(path.join(workspace,'request.json')),/OWNED_EXTERNAL_STARTUP_OUTPUT_REQUIRED/);
  assert.throws(()=>startupOutput('relative/request.json'),/ABSOLUTE_PATH_REQUIRED/);
});

test('workspace/source/evidence overlap and existing UUID refuse before scratch writes or creation',()=>{
  temp(admitted);
  function refused(i,code){const root=path.join(admitted,'pi-headless-'+i.launchId),before=spawnCalls;assert.equal(fs.existsSync(root),false);assert.throws(()=>launch.launchRequest(i,{ownLaunch:false,spawnChild:spawnSeam}),code);assert.equal(fs.existsSync(root),false);assert.equal(spawnCalls,before);}
  refused(input({cwd:admitted}),/EXTERNAL_SCRATCH_OVERLAP/);
  refused(input({evidenceRoots:[admitted]}),/EXTERNAL_SCRATCH_OVERLAP/);
  process.env.PI_LIVE_SOURCE_ROOT=admitted;
  try{refused(input({sourceRoot:admitted}),/EXTERNAL_SCRATCH_OVERLAP/);}finally{process.env.PI_LIVE_SOURCE_ROOT=source;}
  const id=randomUUID(),root=path.join(admitted,'pi-headless-'+id);fs.mkdirSync(root);fs.writeFileSync(path.join(root,'sentinel'),'unchanged');
  const before=spawnCalls;assert.throws(()=>launch.launchRequest(input({launchId:id}),{ownLaunch:false,spawnChild:spawnSeam}),/NEW_EXTERNAL_SCRATCH_REQUIRED/);
  assert.equal(fs.readFileSync(path.join(root,'sentinel'),'utf8'),'unchanged');assert.equal(spawnCalls,before);
  refused(input({launchId:'not-a-uuid'}),/VALID_LAUNCH_ID_REQUIRED/);
});

test('linked/noncanonical inputs still refuse through actual physical and consumer guards',async()=>{
  temp(admitted);
  const linked=path.join(scratch,'linked-workspace');fs.symlinkSync(workspace,linked,'junction');
  assert.throws(()=>launch.validateLaunchInput(input({cwd:linked})),/RUNTIME_LINK_REFUSED/);
  const alias=path.join(scratch,'noncanonical');fs.mkdirSync(alias);noncanonical=alias;
  const {startupOutput}=await consumer;
  try{assert.throws(()=>launch.validateLaunchInput(input({cwd:alias})),/RUNTIME_NONCANONICAL/);assert.throws(()=>startupOutput(path.join(alias,'request.json')),/NONCANONICAL_PATH_REFUSED/);}finally{noncanonical=undefined;}
  assert.throws(()=>startupOutput(path.join(linked,'request.json')),/LINKED_PATH_REFUSED/);
  assert.throws(()=>launch.validateLaunchInput(input({cwd:'relative'})),/RUNTIME_ABSOLUTE_PATH_REQUIRED/);
});

test('default ownership route returns without waiting; denied loader never creates a worker',async()=>{
  temp(admitted);let loads=0,creations=0;
  const r=launch.launchRequest(input(),{spawnChild(){creations++;throw Error('UNEXPECTED_UNOWNED_ROUTE');},loadOwnership:async()=>{loads++;throw Object.assign(Error('FINITE_LOADER_REFUSAL'),{code:'EACCES'});}});
  assert.equal(typeof r.then,'undefined');assert.equal(r.startup,'not-confirmed');assert.equal(loads,1);
  await Promise.resolve();
  const failure=JSON.parse(fs.readFileSync(path.join(r.runDir,'launch-failed.json'),'utf8'));
  assert.equal(failure.stage,'load-ownership');assert.equal(failure.errorCode,'EACCES');assert.equal(failure.ownedHandleReturned,false);assert.equal(creations,0);
  assert.equal(fs.existsSync(path.join(r.runDir,'prepare-bridge.stdout.log')),false);
});

after(()=>{
  temp(originalTemp.TMP);for(const [k,v]of Object.entries(originalTemp))if(v===undefined)delete process.env[k];else process.env[k]=v;
  assert.equal(deniedEffects,0);
  fs.writeFileSync(path.join(scratch,'observations.json'),JSON.stringify({observations,spawnSeamCalls:spawnCalls,deniedEffects,realChildren:0,scope:'relocated finite producer/consumer root contract only'},null,2),{flag:'wx'});
});
