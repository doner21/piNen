'use strict';
// Actual production store and startup functions, with memory FS/process seams.
// No child, timer, live PID query, signal or source/dependency copy is used.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const ROOT=path.resolve(__dirname,'..'),root=path.resolve('synthetic-runs');
function extract(file,names){const text=fs.readFileSync(path.join(ROOT,file),'utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);return names.map(name=>{const node=ast.statements.find(n=>n.name?.text===name);assert(node,name);return node.getText(ast).replace(/^export\s+/,'');}).join('\n');}
const source=extract('src/supervision.ts',['SupervisionStateStore','parseHostInstanceId','deadOwningHostPauseReason','restartToPaused'])+'\n'+extract('src/ordinary-registration.ts',['retireConclusivePausedRuns','pauseSupervisedRunsAfterHostRestart']);
const files=new Map(),dirs=[],observations=[];let refreshes=0,scans=0,validations=0;
const storeFile=id=>path.join(root,id,'supervision.json');
function add(id,status,pid=12345){const value={schemaVersion:1,runId:id,status,mission:{},audit:{activeWorkers:[],detachedWorkers:[]},runtime:{hostInstanceId:pid+':1700000000000'},checkpoints:[]};dirs.push(id);files.set(storeFile(id),JSON.stringify(value));return value;}
const fakeFs={existsSync:file=>file===root||files.has(file)||dirs.some(id=>path.join(root,id)===file),readFileSync:file=>{assert(files.has(file),file);return files.get(file);},readdirSync:()=>dirs.map(name=>({name,isDirectory:()=>true}))};
const observeProcessIdentity=pid=>{observations.push(pid);if(pid===54321)return {status:'dead',evidence:'ESRCH'};scans++;return {status:'alive',startedAt:1800000000000,birthIdentity:'reused'};};
const refreshLiveStatus=(_dir,_options,state)=>{refreshes++;if(state?.runtime?.hostInstanceId)observeProcessIdentity(Number(state.runtime.hostInstanceId.split(':')[0]));};
const context=vm.createContext({path,fs:fakeFs,existsSync:fakeFs.existsSync,readdirSync:fakeFs.readdirSync,Date,Map,Number,JSON,Object,structuredClone,
 runDirFor:id=>path.join(root,id),runsRootDir:()=>root,verifyFrozenMission:()=>true,
 validateLoadedSupervisionState:(state,id)=>{validations++;assert.equal(state.schemaVersion,1);assert.equal(state.runId,id);return state;},
 atomicWriteJsonSync:(file,value)=>files.set(file,JSON.stringify(value)),refreshLiveStatus,observeProcessIdentity,
 assessPausedRunRetirement:(state,_dir,observe)=>{observe(Number(state.runtime.hostInstanceId.split(':')[0]));return {eligible:false,code:'owning_host_live',reason:'preserved'};},
});
vm.runInContext(ts.transpileModule(source+';globalThis.api={SupervisionStateStore,retireConclusivePausedRuns,pauseSupervisedRunsAfterHostRestart};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
const api=context.api;
for(let i=0;i<532;i++)add('finished-'+i,i%2?'terminal':'cancelled');
const before=new Map(files),started=performance.now();api.retireConclusivePausedRuns({rootDir:root});api.pauseSupervisedRunsAfterHostRestart();
assert.equal(refreshes,0,'finished-run startup must not refresh status before filtering');
assert.equal(scans,0,'alive/reused PIDs belonging to finished runs must spawn no scan');assert.equal(observations.length,0);
assert.deepEqual(files,before,'startup must not alter finished durable state/status');
console.log('PASS 532 finished/reused-PID states: zero process observations/scans/status refreshes; '+(performance.now()-started).toFixed(2)+'ms');
add('genuine-live','executing',12345);api.pauseSupervisedRunsAfterHostRestart();assert.deepEqual(observations,[12345],'nonterminal live/reused owner is still checked');assert.equal(JSON.parse(files.get(storeFile('genuine-live'))).status,'executing');
observations.length=0;add('genuine-dead','executing',54321);api.pauseSupervisedRunsAfterHostRestart();assert(observations.includes(54321));assert.equal(JSON.parse(files.get(storeFile('genuine-dead'))).status,'paused','conclusively dead owner still receives restart recovery');
observations.length=0;const paused=add('genuine-paused','paused',12345);api.retireConclusivePausedRuns({rootDir:root,observeProcess:observeProcessIdentity});assert(observations.includes(12345),'paused retirement keeps actual eligibility observation');assert.equal(JSON.parse(files.get(storeFile('genuine-paused'))).status,paused.status);
const store=new api.SupervisionStateStore('finished-1',root),count=refreshes;store.loadReadOnly();assert.equal(refreshes,count+1,'explicit status/inspection read still refreshes');
const count2=refreshes,validated=validations;store.loadStateOnly();assert.equal(refreshes,count2);assert.equal(validations,validated+1,'state-only read preserves durable validation');
files.set(storeFile('finished-1'),'{bad');assert.throws(()=>store.loadStateOnly());assert.equal(refreshes,count2,'malformed startup read must not launch uncertainty scans');
console.log('PASS nonterminal live/dead/paused recovery checks retained; explicit loadReadOnly refresh unchanged; state-only validation/malformed behavior');
