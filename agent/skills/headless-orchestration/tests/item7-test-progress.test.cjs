'use strict';
// Built-in-only finite production-source/VM seams. All filesystem/process/clock
// effects below are in memory. No SDK/dependency copies, OS child or Max run.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { EventEmitter } = require('node:events');
const { StringDecoder } = require('node:string_decoder');
const crypto = require('node:crypto'), { pathToFileURL, fileURLToPath } = require('node:url');
const root = path.resolve(__dirname,'../../../..'), win = path.win32;
const scripts = 'agent/skills/headless-orchestration/scripts/';
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const deny = () => { throw Error('REAL_EFFECT_DENIED'); };
const sanitizer = require('../../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const safe = v => sanitizer.sanitizeWorkerValue(plain(v));
const envHelper = require('../../../extensions/lib/windows-environment.cjs');
function ts(source, bindings, tail, file = 'finite.ts') {
  const text = stripTypeScriptTypes(source,{mode:'transform'}).replace(/^import .*;\r?$/gm,'')
    .replace(/^const (?:publicRequire = createRequire|require = createRequire|\{[^\n]+\} = (?:createRequire|publicRequire))[^\n]*;\r?$/gm,'')
    .replace(/^export \{[^\n]+\}[^\n]*;\r?$/gm,'').replace(/^export default /gm,'').replace(/^export /gm,'').replaceAll('import.meta.url',JSON.stringify(pathToFileURL(file).href));
  return vm.runInNewContext(text.replace(/^export \{[^\n]+\};?\r?$/gm,'')+'\n'+tail,{ Buffer, console, ...bindings },{filename:file});
}
function cjs(source, file, bindings) {
  const module = {exports:{}};
  vm.runInNewContext(source,{ module,exports:module.exports,__filename:file,__dirname:win.dirname(file),Buffer,...bindings },{filename:file});
  return module.exports;
}
// Exact pre-edit ordinary adapter execute SOURCE (c75f625e). The surrounding
// current registration/parser and unchanged checked runner remain the working
// controls. The sole causal difference is its missing onUpdate forwarding.
const PRE_EDIT_EXECUTE = String.raw`async execute(id, params, signal, onUpdate, ctx) {
      let test: string | undefined;
      try { test = parseStandardTestCommand(params.command); }
      catch (e) { throw Error((e as Error).message); }
      if (test === undefined) return createBashToolDefinition(ctx.cwd).execute(id, params, signal, onUpdate, ctx);
      if (ownsForbiddenBashTimeoutArgument(params)) throw Error("NO_FORCE_KILL_CONSTRAINT");
      let b: StandardTestBinding;
      try { b = admittedBinding(); }
      catch { throw Error("STANDARD_TEST_BINDING_REFUSED"); }
      if (bootstrap.physical(ctx.cwd,"dir") !== b.cwd) throw Error("WORKSPACE_BINDING");
      if (signal?.aborted) throw Error("STANDARD_TEST_NOT_STARTED");
      // Once started, drain naturally. A caller cancellation never kills tests.
      const reference = await bootstrap.run(b, test, id);
      return { content: [{ type: "text" as const, text: JSON.stringify(reference) }], details: reference };
    }`;
function memory(time) {
  const nodes = new Map(), fds = new Map(); let serial = 0, fd = 0;
  const absent = () => { throw Object.assign(Error('MEMORY_ABSENT'),{code:'ENOENT'}); };
  const norm = p => win.resolve(p);
  const make = (p,dir,bytes='') => { p=norm(p); if(nodes.has(p))throw Object.assign(Error('MEMORY_EXISTS'),{code:'EEXIST'});
    nodes.set(p,{dir,bytes:Buffer.from(bytes),ino:++serial,dev:1,birthtimeMs:time.now,mtimeMs:time.now,nlink:1,link:false}); return p; };
  function parents(p) { const parent=win.dirname(p); if(parent!==p&&!nodes.has(parent))parents(parent); if(!nodes.has(p))make(p,true); }
  const node = p => nodes.get(norm(p)) || absent();
  const stat = n => ({...n,size:n.bytes.length,isFile:()=>!n.dir,isDirectory:()=>n.dir,isSymbolicLink:()=>n.link});
  const api = { constants:fs.constants, existsSync:p=>nodes.has(norm(p)), lstatSync:p=>stat(node(p)),statSync:p=>stat(node(p)),
    realpathSync:{native:p=>{node(p);return norm(p);}},
    mkdirSync(p) { make(p,true); },
    openSync(p,mode) { if(mode==='wx')make(p,false); else node(p); const id=++fd;fds.set(id,node(p));return id; },
    fstatSync:id=>stat(fds.get(id)), closeSync:id=>{assert.ok(fds.delete(id),'descriptor closes once');},
    readFileSync(p,encoding) { const b=node(p).bytes;return encoding?b.toString(encoding):Buffer.from(b); },
    writeFileSync(p,bytes,options={}) { if(options.flag==='wx')make(p,false,bytes);else {if(!nodes.has(norm(p)))make(p,false);node(p).bytes=Buffer.from(bytes);node(p).mtimeMs=time.now;} },
    copyFileSync(from,to,flags) {assert.equal(flags,fs.constants.COPYFILE_EXCL);make(to,false,node(from).bytes);},
  };
  return {api,nodes,fds,make,parents,node,norm};
}
async function ticks() { for(let i=0;i<16;i++)await Promise.resolve(); }
function world({baseline=false,spawnFailure=false,setupFailure=false,plant=false,holdTestObservation=false,parentless=false}={}) {
  const time={now:Date.parse('2026-11-09T00:00:01.000Z')};
  class Clock extends Date { constructor(...args){super(...(args.length?args:[time.now]));} static now(){return time.now;} }
  const disk=memory(time), vfs=disk.api;
  const cwd='C:\\NONAUTH-memory\\candidate', source=cwd, test=win.join(cwd,'test.cjs');
  const NODE='C:\\Program Files\\nodejs\\node.exe';
  disk.parents(cwd);disk.parents(win.dirname(NODE));disk.make(NODE,false,'finite node name only');disk.make(test,false,'finite test name only');
  for(const p of [scripts+'run-node-file.cjs',scripts+'node-test-bootstrap.cjs']){const file=win.join(source,p);disk.parents(win.dirname(file));disk.make(file,false,read(p));}
  const queue=[], launches=[], live=new Map(), helperRows=[], activityFiles=new Map(), updates=[], producerProgress=[];
  let sequence=0, pid=100, testChild, helperChild, tracker, helperLaunch, resolveStarted, resolveEnded;
  const birth=()=>new Date(time.now).toISOString().replace(/(\.\d{3})Z$/,'$10000Z');
  const observer={pid:9,parentPid:8,born:birth()}, helperMember={pid:10,parentPid:9,born:birth()};
  const NativeJobTracker=ts(read('pi-orchestrator-extension/src/process-generation.ts'),{
    fs:{},path:win,createHash:crypto.createHash,randomUUID:crypto.randomUUID,structuredClone,Date:Clock,
    validMember:require('../../../../pi-orchestrator-extension/src/process-inventory.cjs').validProcessGeneration,
    processInventoryRows:deny,spawnSync:deny,RunAdmissionStore:{},
  },'NativeJobTracker;',win.join(source,'process-generation.ts'));
  const sample=()=>tracker?.observe({type:'sample',sequence:++sequence,members:[...live.values()],active:live.size,total:1+launches.length,
    rootClosed:!live.has(10),empty:!live.size,uncertain:false});
  const modules=new Map();
  const load = file => {
    if(modules.has(file))return modules.get(file);
    const code=vfs.readFileSync(file,'utf8');
    const result=cjs(code+(file.endsWith('node-test-bootstrap.cjs')?'\nmodule.exports.runChecked=runChecked;':''),file,{
      process:{platform:'win32',execPath:NODE,argv:[]},Date:Clock,
      require(id){if(id==='node:fs')return vfs;if(id==='node:path')return win;if(id==='node:child_process')return {spawn};
        if(id==='node:crypto')return crypto;if(id==='./run-node-file.cjs')return load(win.join(win.dirname(file),id));
        if(/^[A-Z]:\\/.test(id))return load(id);throw Error('UNEXPECTED_BOOTSTRAP_IMPORT');},
    });modules.set(file,result);return result;
  };
  function spawn(command,args,options) {
    assert.equal(command,NODE);assert.equal(options.windowsHide,true);assert.equal(options.shell,false);assert.equal(options.detached,false);
    assert.equal(options.stdio[0],'ignore');assert.ok(options.stdio.slice(1).every(fd=>disk.fds.has(fd)));
    for(const key of ['NODE_OPTIONS','NODE_PATH','PI_CLI_PATH','OPENAI_API_KEY'])assert.equal(options.env[key],undefined);
    assert.ok(win.isAbsolute(options.env.PSModuleAnalysisCachePath));assert.equal(options.env.LOCALAPPDATA,'C:\\Users\\you\\AppData\\Local');
    assert.ok(options.env.PATH.includes('Git\\bin'));assert.ok(options.env.PATH.includes('Git\\cmd'));
    assert.ok(!win.relative(cwd,options.env.TEMP).startsWith('temp'));
    if(setupFailure)throw Object.assign(Error('FINITE_SETUP'),{code:'EACCES'});
    const child=Object.assign(new EventEmitter(),{pid:++pid}),parentPid=args[1]==='--run-checked'?10:args[0]==='--check'?10:launches.filter(l=>l.args[1]==='--run-checked').at(-1).child.pid;
    const member={pid:child.pid,parentPid:parentless?0:parentPid,born:birth()};
    launches.push({child,args:[...args],options,member});
    queue.push(()=>{
      if(spawnFailure){child.emit('error',Object.assign(Error('FINITE_SPAWN'),{code:'ENOENT'}));child.emit('close',null,null);return;}
      live.set(member.pid,member);
      if(!holdTestObservation || args[0]==='--check' || args[1]==='--run-checked')sample();
      child.emit('spawn');
      if(args[0]==='--check')finish(child,0);
      else if(args[1]==='--run-checked'){
        load(args[0]).runChecked(args.slice(2)).then(()=>finish(child,0),()=>finish(child,1));
      }else {testChild=child;if(plant)vfs.writeFileSync(win.join(win.dirname(options.env.HOME),'result.json'),'{}',{flag:'wx'});}
    });
    return child;
  }
  function finish(child,code) {child.emit('exit',code);live.delete(child.pid);sample();child.emit('close',code,null);}
  const bootstrap=load(win.join(source,scripts+'node-test-bootstrap.cjs'));
  const progress=cjs(read('agent/extensions/lib/test-progress.cjs'),win.join(source,'agent/extensions/lib/test-progress.cjs'),{
    require(id){if(id==='node:fs')return vfs;if(id==='node:path')return win;if(id==='node:crypto')return crypto;return bootstrap;},Date:Clock,
  });
  const runtime={state:'live',sourceRoot:source,cli:'C:\\public\\cli.js',piVersion:'1',orchestratorVersion:'1',revision:'c'.repeat(40),
    cliSha256:'a'.repeat(64),sdkSha256:'b'.repeat(64),sourceSha256:'c'.repeat(64),dependencies:{},frozenReason:null,errors:[]};
  const collectorSource=read('agent/extensions/lib/standard-test-operations.cjs')
    .replace("const { sanitizeWorkerValue } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');",
      'const sanitizeWorkerValue = v => JSON.parse(JSON.stringify(externalSanitize(v)));');
  const collection=cjs(collectorSource+`\nconst rawCreate=createCollector, rawProject=project;
    const local=v=>JSON.parse(JSON.stringify(v));
    module.exports.createCollector=(b,r)=>{const c=rawCreate(local(b),local(r));return {event:e=>c.event(local(e)),snapshot:c.snapshot};};
    module.exports.project=(s,b,r)=>rawProject(local(s),local(b),local(r));`,win.join(source,'collector.cjs'),{
    externalSanitize:safe,
    require(id){if(id==='node:path')return win;if(id==='node:crypto')return crypto;if(id==='node:fs')return vfs;
      if(id.endsWith('runtime-freshness.cjs'))return {physical:p=>bootstrap.physical(p,vfs.statSync(p).isDirectory()?'dir':'file'),runtimeIdentity:v=>v};
      if(id.endsWith('streaming-redactor.cjs'))return {sanitizeWorkerValue:safe};return load(win.join(source,scripts+'run-node-file.cjs'));},
  });
  const binding={cwd,sourceRoot:source,writeSet:['test.cjs'],evidenceRoots:[],role:'coder',helperCallId:'outer-call'};
  let ordinary=0, adapter;
  let adapterSource=read('pi-orchestrator-extension/src/worker-test-tooling.ts');
  if(baseline){const start=adapterSource.indexOf('async execute(id,'),end=adapterSource.indexOf('\n    },',start);assert.ok(start>0&&end>start);adapterSource=adapterSource.slice(0,start)+PRE_EDIT_EXECUTE+adapterSource.slice(end+6);}
  const install=ts(adapterSource,{
    createBashToolDefinition:()=>({name:'bash',execute:async()=>{ordinary++;return {content:[],details:{ordinary:true}};}}),
    process:{cwd:()=>cwd},path:win,fileURLToPath,
    require:()=>bootstrap,ownsForbiddenBashTimeoutArgument:ts(read('pi-orchestrator-extension/src/worker-execution-constraints.ts').replace(/^export \{[^\n]+\};?\r?$/gm,''),
      {NO_FORCE_KILL_GUARD_READY_MARKER:'finite'},'ownsForbiddenBashTimeoutArgument;'),
  },'registerStandardHelperTestTooling;',win.join(source,'pi-orchestrator-extension/src/worker-test-tooling.ts'));
  install({registerFlag(){},getFlag:()=>JSON.stringify(binding),registerTool:t=>{adapter=t;}});
  const guard={state:{active:'outer-call',calls:new Map([['outer-call',{agent:'coder',ownership:{}}]]),succeeded:new Set()}};
  const host=read(scripts+'coordinator-l2-host.mjs');
  const start=host.indexOf('export function createL2Activity('),end=host.indexOf('\nexport async function runL2Host(',start);
  const createActivity=vm.runInNewContext(host.slice(start,end).replace('export function','function')+'\ncreateL2Activity;',{
    validProgress:progress.validProgress,sanitizeWorkerValue:safe,Date:Clock,
  });
  const activity=createActivity(guard,(name,value)=>activityFiles.set(name,{pid:20,birth:'2026-11-09T00:00:00.000Z',launchId:'public-launch',...plain(value)}));
  const owned={
    prepareOwnedWorker(_command,_args,options,recorder,beforeCreate){
      assert.equal(options.windowsHide,true);assert.equal(options.shell,false);
      for(const key of Object.keys(options.env))assert.ok(!['node_options','node_path','pi_session_id','pi_cli'].includes(key.toLowerCase()));
      helperLaunch=recorder.launchId;tracker=new NativeJobTracker({launchId:helperLaunch,phaseId:'finite:helper'},crypto.randomUUID(),observer);
      recorder.attachOwnership(tracker);
      helperChild=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter(),stdin:Object.assign(new EventEmitter(),{write(){},end(){}})});
      const started=new Promise(resolve=>{resolveStarted=resolve;}),ended=new Promise(resolve=>{resolveEnded=resolve;});
      beforeCreate(()=>{helperChild.pid=10;live.set(10,helperMember);tracker.started(helperMember);sample();resolveStarted();});
      return {worker:helperChild,started,ended};
    },activateOwnedWorker(){assert.ok(helperChild.listenerCount('close'));},
  };
  let subagent,retained;
  const installSubagent=ts(read('agent/extensions/subagent.ts'),{
    process:{env:{PI_HEADLESS_COORDINATOR_NO_FORCE_KILL:'1',nOdE_OpTiOnS:'withheld',Pi_ClI:'withheld',Pi_SeSsIoN_Id:'withheld'},platform:'win32'},
    createRequire:()=>()=>()=>({import:async()=>owned}),randomUUID:crypto.randomUUID,
    getAgentDir:()=>win.join(source,'agent'),join:win.join,existsSync:()=>true,readdirSync:()=>['coder.json'],
    readFileSync:()=>JSON.stringify({name:'coder',description:'finite',systemPrompt:'finite'}),writeFileSync:deny,Type:new Proxy({},{get:()=> (...args)=>args}),
    StringDecoder,createCollector:collection.createCollector,createTestProgress:progress.createTestProgress,scrubWindowsKeys:envHelper.scrubWindowsKeys,
    sanitizeWorkerValue:safe,sanitizeWorkerText:sanitizer.sanitizeWorkerText,spawn:deny,killOwnedProcessTree:deny,
    observeRuntime:()=>runtime,resolveRuntime:()=>runtime,sameRuntime:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
    resolvePiChildCommand:()=>({command:NODE,argsPrefix:[runtime.cli],runtimeFreshness:runtime,env:{},shell:false}),
    NO_FORCE_KILL_GUARD_READY_MARKER:'NO_FORCE_KILL_GUARD_READY:v1',withFreshness:v=>v,toolBoundary:(_pi,_name,fn)=>fn,
    createCapture:()=>({step:'finite',setStep(){},fail(){},emit(){},snapshot:()=>({count:0}),event(){}}),Date:Clock,
    standardHelperToolingArguments:()=>[],
  },'createSubagentExtension;',win.join(source,'agent/extensions/subagent.ts'));
  const extension=installSubagent(undefined,(_agent,_id,value)=>{retained=value;});
  extension({registerTool:t=>{subagent=t;},registerCommand(){},on(){},events:{emit(name,value){
    if(name==='subagent:ownership'&&value.pid){helperRows.push({...plain(value),toolCallId:'outer-call'});guard.state.calls.get('outer-call').ownership[value.stage]=plain(value);}
  }}});
  const wire=e=>helperChild.stdout.emit('data',Buffer.from(JSON.stringify(e)+'\n'));
  const helper=subagent.execute('outer-call',{agent:'coder',task:'finite',cwd,writeSet:['test.cjs'],evidenceRoots:[]},undefined,
    partialResult=>{updates.push(plain(partialResult));activity({type:'tool_execution_update',toolName:'subagent',toolCallId:'outer-call',partialResult});},{cwd});
  const operation=async (id='test-call',params={command:'pi-test-node-file '+JSON.stringify({test}),timeout:null},signal) => {
    wire({type:'tool_execution_start',toolName:'bash',toolCallId:id,args:params});
    try {
      const result=await adapter.execute(id,params,signal,partialResult=>{producerProgress.push(plain(partialResult.details.testProgress));wire({type:'tool_execution_update',toolName:'bash',toolCallId:id,partialResult});},{cwd});
      wire({type:'tool_execution_end',toolName:'bash',toolCallId:id,isError:false,result});
      wire({type:'message_end',message:{role:'toolResult',toolName:'bash',toolCallId:id,isError:false,...result}});return result;
    } catch(error) {
      const result={content:[{type:'text',text:'REFUSED'}],details:{}};
      wire({type:'tool_execution_end',toolName:'bash',toolCallId:id,isError:true,result});
      wire({type:'message_end',message:{role:'toolResult',toolName:'bash',toolCallId:id,isError:true,...result}});throw error;
    }
  };
  async function pump(){for(let i=0;i<16;i++){while(queue.length)queue.shift()();await ticks();}}
  async function closeHelper() {
    wire({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'FINITE'}]}});
    helperChild.stderr.emit('data',Buffer.from('NO_FORCE_KILL_GUARD_READY:v1\n'));helperChild.emit('exit',0);helperChild.emit('close',0);
    await ticks();live.delete(10);sample();tracker.observerClosed(true);resolveEnded();const result=await helper;
    assert.equal(result.isError,undefined);assert.equal(disk.fds.size,0);return result;
  }
  return {time,disk,vfs,cwd,source,test,NODE,bootstrap,progress,collection,binding,runtime,launches,updates,activityFiles,helperRows,guard,activity,
    helper,operation,pump,closeHelper,wire,sample,finish,producerProgress,ordinary:()=>ordinary,tracker:()=>tracker,testChild:()=>testChild,
    unrelated(){const member={pid:800,parentPid:0,born:birth()};live.set(member.pid,member);launches.push({member});sample();live.delete(member.pid);sample();},
    reuseBootstrap(){const original=launches.find(l=>l.args?.[1]==='--run-checked').member;
      const member={...original,born:original.born.replace('0000000Z','0000001Z')};live.set(member.pid,member);launches.push({member});sample();},
    advance(ms){time.now+=ms;sample();},output(){const p=[...disk.nodes.keys()].find(p=>p.includes('test-output')&&p.endsWith('stdout.txt'));return p;},
  };
}
async function publicStatus(w,{fixed=false,mutate,probeActive=false}={}) {
  const dir='C:\\NONAUTH-memory\\public',run=win.join(dir,'run');w.disk.parents(run);w.disk.parents(win.join(dir,'home'));
  const put=(name,value)=>w.vfs.writeFileSync(win.join(dir,name),JSON.stringify(value));
  put('launch.json',{launchId:'public-launch',ownerSessionFile:'finite-owner',level:2});
  put('prepared.json',{level:2,runDir:run,runtimeFreshness:w.runtime,...(probeActive?{configPath:win.join(run,'config.json')}:{})});
  if(probeActive)put('run/config.json',{});
  const identity={pid:20,birth:'2026-11-09T00:00:00.000Z',launchId:'public-launch'};
  put('run/started.json',identity);put('run/host-launch.json',identity);
  put('run/helpers.json',{helpers:w.helperRows,results:[]});
  if(w.activityFiles.has('activity.json'))put('run/activity.json',w.activityFiles.get('activity.json'));
  if(fixed)put('request.json',{pattern:'write-review-fix-v1',launchId:'public-launch'});
  else w.disk.nodes.delete(win.join(dir,'request.json'));
  mutate?.(put);
  const realRequire=require('node:module').createRequire(path.join(root,'agent/extensions/headless-coordinator/launch.cjs'));
  const api=cjs(read('agent/extensions/headless-coordinator/launch.cjs'),win.join(w.source,'agent/extensions/headless-coordinator/launch.cjs'),{
    process:{platform:'finite',env:{}},Date:Date,
    require(id){if(id==='node:fs')return w.vfs;if(id==='node:path')return win;if(id==='node:child_process')return {spawn:deny};
      if(id==='node:worker_threads')return {Worker:class extends EventEmitter {constructor(_file,options){super();assert.equal(probeActive,true);assert.equal(options.workerData.kind,'l2');
        this.stdout=new EventEmitter();this.stderr=new EventEmitter();queueMicrotask(()=>{this.emit('message',{going:'going',basis:'finite existing projection seam'});this.emit('exit',0);});}}};
      if(id.endsWith('runtime-freshness.cjs'))return {physical:p=>w.bootstrap.physical(p,w.vfs.statSync(p).isDirectory()?'dir':'file'),
        unobservedRuntime:()=>({state:'unknown'}),liveCli:()=>w.runtime.cli,coordinatorCache:r=>win.join(r,'cache')};
      if(id.endsWith('test-progress.cjs'))return w.progress;
      if(id.endsWith('streaming-redactor.cjs'))return {sanitizeWorkerValue:safe};return realRequire(id);},
  });
  return api.status(dir,'public-launch','finite-owner');
}
// Registered execute, including admission and check-in wake; status below is
// the real CJS qualifier's result, not an authored progress-bearing substitute.
async function readable(w,action='status',options) {
  const current=await publicStatus(w,options), handlers=new Map();let tool,wakes=0;
  const producer={status:async()=>current};
  const Type=new Proxy({Object:properties=>({properties})},{get:(target,key)=>target[key]||(()=>({}))});
  const install=ts(read('agent/extensions/headless-coordinator/index.ts').replace(/^const requirePublic = .*;\r?$/m,''),{
    Type,randomUUID:crypto.randomUUID,isDeepStrictEqual:require('node:util').isDeepStrictEqual,structuredClone,
    validateToolArguments:(_schema,call)=>call.arguments,
    requirePublic:id=>id==='./launch.cjs'?producer:id.endsWith('l2-request-binding.cjs')?{acceptComposition:deny}:
      {withFreshness:v=>v,unobservedRuntime:()=>({state:'unknown'}),toolBoundary:(_pi,_name,fn)=>fn},
  },'headlessCoordinator;',win.join(w.source,'agent/extensions/headless-coordinator/index.ts'));
  install({registerTool:t=>{tool=t;},on(name,fn){handlers.set(name,fn);},events:{emit(name,value){assert.equal(name,'headless-coordinator:wake');wakes++;value.reply(Promise.resolve({details:{id:'existing-wake'}}));}}});
  const ctx={cwd:w.cwd,sessionManager:{getSessionFile:()=> 'finite-owner'}},id='readable';
  const args={action,launchId:'public-launch',runDir:'C:\\NONAUTH-memory\\public'};
  handlers.get('tool_execution_start')({toolName:tool.name,toolCallId:id,args},ctx);
  const params=tool.prepareArguments(args);
  assert.equal(handlers.get('tool_call')({toolName:tool.name,toolCallId:id,input:params},ctx),undefined);
  const response=await tool.execute(id,params,undefined,undefined,ctx);
  assert.equal(response.isError,undefined);assert.equal(wakes,action==='check-in'?1:0);
  return response;
}
const results=[];
async function check(name,fn){try{await fn();results.push({name,status:'PASS'});}catch(error){results.push({name,status:'FAIL',code:error.code||'ASSERTION_FAILED',
  detail:String(error.message).split('\n')[0].slice(0,160),location:String(error.stack).split('\n').filter(s=>/^\s+at /.test(s)).slice(0,2).map(s=>s.trim())});}}
const latest=w=>w.activityFiles.get('activity.json')?.testProgress?.at(-1);
async function complete(w,p,code=0){await w.pump();if(w.testChild())w.finish(w.testChild(),code);await w.pump();const result=await p;await w.closeHelper();return result;}
require('node:test').test('Item7 finite production path',async()=>{
  assert.equal(process.argv.length,2,'no argv');
  await check('parentless creation-bound named operation silence and registered readable status/check-in',async()=>{
    const w=world({parentless:true});await ticks();const p=w.operation();await w.pump();w.unrelated();
    assert.deepEqual(plain(w.tracker().current().unknown),[]);
    const runner=w.producerProgress.find(v=>v.runnerPid!==null);
    assert.deepEqual(Object.keys(runner).sort(),['schemaVersion','role','helperCallId','toolCallId','test','launchId','stage','runnerPid','settled'].sort());
    assert.equal(runner.role,'coder');assert.equal(runner.helperCallId,'outer-call');assert.equal(runner.toolCallId,'test-call');assert.equal(runner.test,w.test);assert.equal(runner.stage,'runner');assert.equal(runner.settled,false);
    assert.ok(w.tracker().current().members.filter(v=>v.pid!==10).every(v=>v.parentPid===0&&/\.\d{7}Z$/.test(v.born)));
    assert.equal(w.disk.node(w.output()).bytes.length,0);
    assert.equal(latest(w).status,'running','PARENTLESS_NAMED_OUTPUT_MISSING');assert.equal(latest(w).outputAgeMs,0);
    const requested=()=>{assert.equal(latest(w).childStart,'requested');assert.equal(latest(w).pid,null);assert.equal(latest(w).born,null);};requested();
    const before=w.updates.length,initial=plain(latest(w));
    w.time.now+=239999;assert.equal(w.updates.length,before);assert.deepEqual(latest(w),initial,'clock alone emits nothing');
    w.sample();assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,239999);
    w.time.now++;assert.equal(latest(w).status,'running');w.sample();assert.equal(latest(w).status,'silence-suspected');assert.equal(latest(w).outputAgeMs,240000);requested();
    const observedAt=latest(w).observerObservedAt;w.time.now+=30000;
    for(const action of ['status','check-in']){
      const response=await readable(w,action),text=response.content[0].text;
      assert.ok(text.includes('coder '+w.test+' — runner, silence-suspected'),'READABLE_NAMED_PROGRESS_MISSING');
      assert.ok(text.includes('output age 240000ms'));assert.ok(text.includes('observer time '+observedAt));assert.ok(text.includes('test child identity unavailable'));
      assert.equal(response.details.testProgress[0].observerObservedAt,observedAt);assert.equal(response.details.testProgress[0].outputAgeMs,240000);
      assert.ok(text.includes('verdict=unknown')||text.includes('verdict=UNKNOWN'));
    }
    w.wire({type:'tool_execution_update',toolName:'read',toolCallId:'unrelated',partialResult:{details:{heartbeat:true}}});w.activity({type:'tool_execution_end',toolName:'read'});
    assert.equal(latest(w).outputAgeMs,240000);w.sample();assert.equal(latest(w).outputAgeMs,270000);
    w.vfs.writeFileSync(w.output(),'WITHHELD');w.sample();assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,0);requested();
    // Cross the existing notification bucket; a sub-bucket observation may
    // intentionally leave the last published row unchanged.
    w.time.now+=30000;w.vfs.writeFileSync(w.output(),'WITHHELD');w.sample();assert.equal(latest(w).outputAgeMs,30000,'unchanged size/mtime activity is not output growth');
    const result=await complete(w,p);assert.equal(result.details.status,'PASS');assert.equal(latest(w).status,'settled');requested();
    // Fast result does not need in-flight child observation or coder history.
    w.activity({type:'tool_execution_start',toolName:'subagent',toolCallId:'review-call'});assert.deepEqual(w.activityFiles.get('activity.json').testProgress,[]);
  });
  await check('first parentless metadata is conservative, even after delayed observation',async()=>{
    const w=world({parentless:true,holdTestObservation:true});await ticks();const p=w.operation();await w.pump();
    assert.equal(latest(w).status,'observation-unavailable');w.time.now+=240000;w.sample();
    assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,0);assert.equal(latest(w).pid,null);
    w.advance(239999);assert.equal(latest(w).status,'running');w.advance(1);assert.equal(latest(w).status,'silence-suspected');
    assert.equal(latest(w).childStart,'requested');assert.equal(latest(w).born,null);
    await complete(w,p);
  });
  await check('parentless metadata truncation, opened identity, physical ancestry, generation, binding and clock refusals',async()=>{
    for(const kind of ['truncated','opened-replacement','linked-ancestor','ambiguous-bootstrap','helper-binding','clock-backward','mtime-future','mtime-backward']){
      const w=world({parentless:true});await ticks();const p=w.operation();await w.pump();w.sample();
      assert.equal(latest(w).status,'running');const output=w.output(),entry=w.disk.node(output);
      const tracker=w.tracker(),current=tracker.current.bind(tracker);let restore=()=>{};
      if(kind==='truncated'){
        w.vfs.writeFileSync(output,'nonempty');w.sample();w.vfs.writeFileSync(output,'');
      }else if(kind==='opened-replacement'){
        const original=w.vfs.fstatSync;w.vfs.fstatSync=id=>({...original(id),ino:999999});restore=()=>{w.vfs.fstatSync=original;};
      }else if(kind==='linked-ancestor'){
        const ancestor=w.disk.node(win.dirname(output));ancestor.link=true;restore=()=>{ancestor.link=false;};
      }else if(kind==='ambiguous-bootstrap'){
        // Real tracker accepts and retains forward same-PID births. Output
        // must not pick either generation from that healthy job history.
        w.reuseBootstrap();assert.deepEqual(plain(tracker.current().unknown),[]);
      }else if(kind==='helper-binding'){
        tracker.current=()=>{const t=current();t.nativeJob.attemptId='changed-attempt';return t;};restore=()=>{tracker.current=current;};
      }else if(kind==='clock-backward')w.time.now--;
      else if(kind==='mtime-future')entry.mtimeMs=w.time.now+1;
      else entry.mtimeMs--;
      w.sample();assert.equal(latest(w).status,'observation-unavailable',kind);assert.equal(latest(w).outputAgeMs,null);assert.equal(latest(w).pid,null);assert.equal(latest(w).born,null);
      const response=await readable(w);assert.ok(response.content[0].text.includes('output age unavailable'));assert.ok(response.content[0].text.includes('test child identity unavailable'));
      restore();await complete(w,p);
    }
  });
  await check('causal retained pre-edit SOURCE RED, working final-return control, production GREEN',async()=>{
    for(const baseline of [true,false]){
      const w=world({baseline});await ticks();const p=w.operation();await w.pump();
      assert.ok(w.testChild(),'actual checked runner finite spawn reached');
      w.advance(240000);
      const observed=await publicStatus(w);
      if(baseline){assert.throws(()=>assert.equal(observed.testProgress.at(-1)?.status,'silence-suspected','PRE_EDIT_NAMED_SILENCE_MISSING'),/PRE_EDIT_NAMED_SILENCE_MISSING/);}
      else {assert.equal(observed.testProgress.at(-1).status,'silence-suspected');assert.equal(observed.testProgress.at(-1).test,w.test);
        assert.equal(observed.testProgress.at(-1).childStart,'observed');assert.ok(observed.testProgress.at(-1).born);
        assert.equal((await publicStatus(w,{fixed:true})).testProgress.at(-1).status,'silence-suspected');}
      const result=await complete(w,p);assert.equal(result.details.status,'PASS');
      assert.equal(result.details.strictResult.started,true);assert.equal(result.details.strictResult.joined,true);
      assert.equal(w.launches.length,4);assert.equal(w.disk.fds.size,0);
      const retained=(await w.helper).details.standardTestOperations;
      assert.equal(retained.invocationCount,1);assert.equal(retained.invalidEvents,0);assert.equal(retained.operations[0].status,'PASS');
      assert.equal(w.collection.exactlyOnePASS(w.collection.project(retained,w.binding,w.runtime)),true);
      if(!baseline)assert.equal(latest(w).status,'settled');
    }
  });
  await check('output vs observer heartbeat/unrelated IO/publication and bounded live notifications',async()=>{
    const w=world();await ticks();const p=w.operation();await w.pump();
    assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,0);
    w.advance(239999);assert.equal(latest(w).status,'running');
    w.advance(1);assert.equal(latest(w).status,'silence-suspected');assert.equal(latest(w).outputAgeMs,240000);
    const before=w.updates.length;
    for(let i=0;i<50;i++){w.sample();w.wire({type:'agent_start'});}
    assert.equal(w.updates.length,before,'same observation bucket coalesced');
    w.activity({type:'tool_execution_end',toolName:'read',isError:false});
    assert.equal((await publicStatus(w)).testProgress[0].outputAgeMs,240000);
    const observedAt=latest(w).observerObservedAt;
    w.advance(30000);assert.equal(latest(w).outputAgeMs,270000);assert.notEqual(latest(w).observerObservedAt,observedAt);
    w.vfs.writeFileSync(w.output(),'SECRET_OUTPUT_NEVER_PUBLISHED');w.sample();assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,0);
    assert.ok(!JSON.stringify(w.updates).includes('SECRET_OUTPUT'));
    // Two streams can grow between observations in either timestamp order.
    w.time.now+=10000;w.vfs.writeFileSync(w.output().replace('stdout.txt','stderr.txt'),'withheld stderr');
    w.time.now+=10000;w.vfs.writeFileSync(w.output(),'SECRET_OUTPUT_NEVER_PUBLISHED more');w.sample();assert.equal(latest(w).status,'running');assert.equal(latest(w).outputAgeMs,0);
    w.advance(240000);assert.equal(latest(w).status,'silence-suspected');
    await complete(w,p);
  });
  await check('delayed first observation uses actual child birth, not observer heartbeat as silence origin',async()=>{
    const w=world({holdTestObservation:true});await ticks();const p=w.operation();await w.pump();
    assert.equal(latest(w).childStart,'requested');assert.equal(latest(w).status,'observation-unavailable');
    w.advance(240000);assert.equal(latest(w).childStart,'observed');assert.equal(latest(w).status,'silence-suspected');assert.equal(latest(w).outputAgeMs,240000);
    await complete(w,p);
  });
  await check('missing/unreadable/replaced metadata stays unavailable and never attaches stale progress',async()=>{
    const w=world({parentless:true});await ticks();const p=w.operation();await w.pump();const output=w.output(),entry=w.disk.node(output);
    const open=w.vfs.openSync;w.vfs.openSync=(file,mode)=>{if(file===output&&mode==='r')throw Object.assign(Error('FINITE_UNREADABLE'),{code:'EACCES'});return open(file,mode);};
    w.sample();assert.equal(latest(w).status,'observation-unavailable');w.vfs.openSync=open;w.sample();assert.equal(latest(w).status,'running');
    w.disk.nodes.delete(output);w.advance(240000);assert.equal(latest(w).status,'observation-unavailable');assert.equal(latest(w).outputAgeMs,null);
    const unavailableAt=latest(w).observerObservedAt;w.advance(30000);assert.equal(latest(w).status,'observation-unavailable');assert.notEqual(latest(w).observerObservedAt,unavailableAt);
    w.disk.nodes.set(output,entry);w.advance(30000);assert.equal(latest(w).status,'silence-suspected');
    entry.ino++;w.sample();assert.equal(latest(w).status,'observation-unavailable');entry.ino--;w.advance(30000);assert.equal(latest(w).status,'observation-unavailable');
    const old=plain(latest(w));w.activity({type:'tool_execution_update',toolName:'subagent',toolCallId:'later-call',partialResult:{details:{testProgress:[old]}}});
    assert.deepEqual(latest(w),old);
    const safeActivity=plain(w.activityFiles.get('activity.json'));
    for(const field of ['helperLaunchId','helperBorn','helperCallId']){const row={...old,[field]:'different'};w.activity({type:'tool_execution_update',toolName:'subagent',toolCallId:'outer-call',partialResult:{details:{testProgress:[row]}}});assert.deepEqual(w.activityFiles.get('activity.json'),safeActivity);}
    await complete(w,p);
  });
  await check('success/assertion FAIL, spawn/setup failure and planted final results retain strict authority',async()=>{
    for(const opts of [{},{spawnFailure:true},{setupFailure:true},{plant:true}]){
      const w=world(opts);await ticks();const p=w.operation();const result=await complete(w,p,opts.spawnFailure||opts.setupFailure||opts.plant?0:1);
      assert.equal(result.details.status,Object.keys(opts).length?'UNKNOWN':'FAIL');assert.equal(result.details.testPassed,false);
      assert.equal(w.disk.fds.size,0);assert.equal(latest(w).status,'settled');
      const collection=(await w.helper).details.standardTestOperations;assert.notEqual(collection.operations[0].status,'PASS');
    }
  });
  await check('pre-abort/refusal, ordinary delegation and actual raw null/absent timeout policy',async()=>{
    const w=world();await ticks();
    const ordinary=await w.operation('ordinary',{command:'finite ordinary',timeout:null});assert.equal(ordinary.details.ordinary,true);assert.equal(w.ordinary(),1);
    const c=new AbortController();c.abort();await assert.rejects(w.operation('abort',undefined,c.signal),/STANDARD_TEST_NOT_STARTED/);assert.equal(w.launches.length,0);
    for(const [id,params,code] of [
      ['suffix',{command:'pi-test-node-file {"test":"x"}; echo x'},/RESERVED_COMMAND_JSON/],
      ['duplicate',{command:'pi-test-node-file {"test":"x","test":"y"}'},/RESERVED_COMMAND_JSON/],
      ['option',{command:'pi-test-node-file '+JSON.stringify({test:w.test,env:{}})},/RESERVED_COMMAND_JSON/],
    ])await assert.rejects(w.operation(id,params),code);
    // Explicit no-argv operation without a timeout field is also admitted.
    const p=w.operation('absent',{command:'pi-test-node-file '+JSON.stringify({test:w.test})});await complete(w,p);
    assert.equal(w.launches.length,4);
  });
  await check('scratch fresh/reused/linked/overlap/noncanonical and final collector correlations',async()=>{
    const w=world();await ticks();const p=w.operation();await w.pump();const first=w.launches[0].options.env.HOME;
    const result=await complete(w,p);assert.equal(result.details.status,'PASS');
    const checkedSource=read(scripts+'run-node-file.cjs'),file=win.join(w.source,scripts+'run-node-file.cjs');
    const checked=cjs(checkedSource,file,{process:{platform:'win32',execPath:w.NODE,argv:[]},require:id=>id==='node:fs'?w.vfs:id==='node:path'?win:id==='node:child_process'?{spawn:deny}:require(id)});
    const args=[w.cwd,w.source,w.test,result.details.scratch,result.details.launchId];assert.throws(()=>checked.plan(args),/OUTPUT_EXISTS/);
    assert.throws(()=>checked.plan([w.cwd,w.source,w.test,win.join(w.cwd,'run'),'run']),/OUTPUT_OVERLAP/);
    w.disk.node(w.test).link=true;assert.throws(()=>w.bootstrap.physical(w.test,'file'),/PATH_LINK/);w.disk.node(w.test).link=false;
    assert.throws(()=>w.bootstrap.physical(w.test.replace('test.cjs','x\\..\\test.cjs'),'file'),/PATH_FORM/);
    const collector=w.collection.createCollector(w.binding,w.runtime);
    const args2={command:'pi-test-node-file '+JSON.stringify({test:w.test}),timeout:null};
    collector.event({type:'tool_execution_start',toolName:'bash',toolCallId:'unfinished',args:args2});
    // Observation cannot finalize the collector; an explicit premature final
    // snapshot does latch UNKNOWN, and later updates cannot rescue that call.
    assert.equal(collector.snapshot().operations[0].status,'UNKNOWN');
    const retained=(await w.helper).details.standardTestOperations;const ref=retained.operations[0];
    assert.deepEqual(Object.keys(ref).sort(),['operation','role','helperCallId','toolCallId','requestedTest','test','launchId','resultPath','scratch','status','stage','code','syntax','bootstrapSyntax','runner','strictResult','testPassed'].sort());
    for(const mutation of [{extra:true},{launchId:'stale'},{strictResult:{...ref.strictResult,joined:false}},{runner:{...ref.runner,closecode:1}}]){
      const copy=plain(retained);copy.operations[0]={...copy.operations[0],...mutation};assert.equal(w.collection.project(copy,w.binding,w.runtime).code,'PRODUCER_AUTHORITY_UNQUALIFIED');}
    assert.ok(!first.startsWith(w.cwd+'\\'));
  });
  await check('distinct operation scratch and retained bounded history; linked/overlap admission refuses',async()=>{
    const w=world();await ticks();const refs=[];
    for(const id of ['first','second']){const p=w.operation(id);await w.pump();w.finish(w.testChild(),0);await w.pump();refs.push((await p).details);}
    assert.notEqual(refs[0].scratch,refs[1].scratch);assert.notEqual(refs[0].launchId,refs[1].launchId);
    const count=w.launches.length;
    w.disk.node(win.dirname(w.cwd)).link=true;
    assert.equal((await w.bootstrap.run(w.binding,w.test,'linked')).status,'UNKNOWN');w.disk.node(win.dirname(w.cwd)).link=false;
    const overlap=await w.bootstrap.run({...w.binding,evidenceRoots:[win.dirname(w.cwd)]},w.test,'overlap');assert.equal(overlap.code,'OUTPUT_OVERLAP');assert.equal(w.launches.length,count);
    await w.closeHelper();const retained=(await w.helper).details.standardTestOperations;
    assert.equal(retained.invocationCount,2);assert.deepEqual(Array.from(retained.operations,r=>r.status),['PASS','PASS']);
    const collector=w.collection.createCollector(w.binding,w.runtime);
    for(let i=0;i<5;i++)collector.event({type:'tool_execution_start',toolName:'bash',toolCallId:'cap-'+i,args:{command:'pi-test-node-file '+JSON.stringify({test:w.test}),timeout:null}});
    const overflow=collector.snapshot();assert.equal(overflow.invocationCount,5);assert.equal(overflow.operations.length,4);assert.ok(overflow.overflow>0);
  });
  await check('PID reuse needs birth AND launch/creation identity; fixed status sanitation remains narrow',async()=>{
    const w=world();await ticks();const p=w.operation();await w.pump();w.advance(240000);
    const launch=w.helperRows.find(h=>h.pid===10),close=plain(launch);close.stage='closure';
    assert.equal(w.progress.sameHelperGeneration(launch,close),true);
    assert.equal((await publicStatus(w,{probeActive:true})).l2Observation.going,'going');
    const oldClose=plain(close);oldClose.processTree.rootBorn='2026-11-09T00:00:00.9990000Z';w.helperRows.push(oldClose);
    assert.equal((await publicStatus(w,{probeActive:true})).l2Observation.going,'going','actual status must not suppress a new birth with an old PID closure');
    w.helperRows.push(close);assert.equal((await publicStatus(w,{probeActive:true})).l2Observation,null,'matching generation closes active row');w.helperRows.pop();w.helperRows.pop();
    for(const mutate of [v=>v.launchId='another',v=>v.processTree.rootBorn='2026-11-09T00:00:00.9990000Z',v=>v.processTree.nativeJob.attemptId='another']){
      const other=plain(close);mutate(other);assert.equal(w.progress.sameHelperGeneration(launch,other),false);
    }
    assert.equal((await publicStatus(w,{fixed:true})).testProgress[0].status,'silence-suspected');
    for(const change of [v=>v.work='[WITHHELD foreign]',v=>v.extra='unrecognized',v=>v.testProgress[0].secret='echo',v=>v.birth='different']){
      const value=plain(w.activityFiles.get('activity.json'));change(value);
      const status=await publicStatus(w,{fixed:true,mutate:put=>put('run/activity.json',value)});assert.equal(status.code,'STATUS_PUBLICATION_REFUSED');assert.equal(status.durableVerdict,'UNKNOWN');
    }
    await complete(w,p);
    // A later invocation must not borrow an older wrapper/test generation,
    // even if a reused PID arrives before the observer learns the new birth.
    const rows=[];const consumer=w.progress.createTestProgress(w.binding,{helperLaunchId:launch.launchId,getTree:()=>w.tracker().current(),publish:v=>rows.push(plain(v))});
    consumer.event({type:'tool_execution_start',toolName:'bash',toolCallId:'next',args:{command:'pi-test-node-file '+JSON.stringify({test:w.test}),timeout:null}});
    const nextLaunch='coder-'+crypto.createHash('sha256').update('outer-call\0next').digest('hex').slice(0,12)+'-'+crypto.randomUUID();
    consumer.event({type:'tool_execution_update',toolName:'bash',toolCallId:'next',partialResult:{details:{testProgress:{schemaVersion:1,role:'coder',helperCallId:'outer-call',toolCallId:'next',test:w.test,launchId:nextLaunch,stage:'runner',runnerPid:w.launches[2].child.pid,settled:false}}}});
    assert.equal(rows.at(-1)[0].launchId,nextLaunch,'stale-wrapper fixture must reach accepted runner binding');assert.equal(rows.at(-1)[0].stage,'runner');
    assert.equal(rows.at(-1)[0].childStart,'requested');assert.equal(rows.at(-1)[0].status,'observation-unavailable');consumer.finish();
  });
  await check('case-insensitive plain Windows lookup/scrub and explicit conflict/no fallback',async()=>{
    const resolve=ts(read('agent/extensions/lib/pi-child-launch.ts'),{process:{env:{},platform:'win32',execPath:'C:\\host\\other.exe'},path:win,os:{homedir:()=> 'C:\\home'},
      windowsValue:envHelper.windowsValue,resolveRuntime:()=>({state:'live'}),childBinding:()=>undefined,spawn:deny,
      existsSync:p=>['C:\\tools\\node.exe','C:\\explicit\\node.exe','C:\\public\\cli.js'].includes(p),
    },'resolveJavaScriptCliCommand;');
    const env={pAtH:'C:\\tools',pI_sHaReD_lOgIn_DiR:'C:\\shared'};
    assert.equal(resolve('C:\\public\\cli.js',{env,platform:'win32'}).command,'C:\\tools\\node.exe');
    assert.equal(resolve('C:\\public\\cli.js',{env:{...env,pI_nOdE_pAtH:'C:\\explicit\\node.exe'},platform:'win32'}).command,'C:\\explicit\\node.exe');
    assert.throws(()=>resolve('C:\\public\\cli.js',{env:{...env,Pi_NoDe_PaTh:'C:\\missing\\node.exe'},platform:'win32'}),/explicit PI_NODE_PATH/);
    assert.throws(()=>resolve('C:\\public\\cli.js',{env:{...env,PI_NODE_PATH:'C:\\explicit\\node.exe',pi_node_path:'C:\\missing\\node.exe'},platform:'win32'}),/WINDOWS_ENVIRONMENT_CONFLICT/);
    assert.equal(resolve('C:\\public\\cli.js',{env:{PI_NODE_PATH:'C:\\explicit\\node.exe',pi_node_path:'C:\\missing\\node.exe'},platform:'linux'}).command,'C:\\explicit\\node.exe','non-Windows explicit lookup remains case-sensitive');
    const copied={nOdE_OpTiOnS:'x',NODE_OPTIONS:'x',Pi_SeSsIoN_Id:'x',normal:'keep'};envHelper.scrubWindowsKeys(copied,['NODE_OPTIONS','PI_SESSION_ID']);assert.deepEqual(copied,{normal:'keep'});
    assert.equal(envHelper.windowsValue({pRoGrAmFiLeS:'C:\\programs'},'ProgramFiles'),'C:\\programs');
  });
  await check('exit vs close and enclosing descendant/observer closure remain separate',async()=>{
    const w=world();await ticks();let settled=false;const p=w.operation().then(v=>{settled=true;return v;});await w.pump();
    const child=w.testChild();child.emit('exit',0);await ticks();assert.equal(settled,false);assert.notEqual(latest(w).status,'settled');
    w.finish(child,0);await w.pump();assert.equal((await p).details.status,'PASS');
    let helperSettled=false;w.helper.then(()=>{helperSettled=true;});await ticks();assert.equal(helperSettled,false);
    assert.notEqual(w.tracker().current().status,'clean');await w.closeHelper();assert.equal(w.tracker().current().status,'clean');
  });
  await check('existing L3 alarm reducer control (not latency proof)',async()=>{
    const src=read('pi-orchestrator-extension/src/live-status.ts');
    const reducer=ts(src,{fs:{},path:win,createHash:crypto.createHash},'reduceSilenceAlarms;');
    let alarms=reducer([],{type:'tool_execution_update',toolCallId:'tool',partialResult:{details:{noOutputAlarm:{type:'command_no_output_alarm',commandId:'command',invocationId:'invocation',noOutputMs:300000}}}});
    assert.equal(alarms.length,1);alarms=reducer(alarms,{type:'tool_execution_update',toolCallId:'other',partialResult:{details:{heartbeat:true}}});assert.equal(alarms.length,1);
    alarms=reducer(alarms,{type:'tool_execution_end',toolCallId:'tool'});assert.equal(alarms.length,0);
  });
  await check('fast parentless completion and reviewer transition have no coder-history gate',async()=>{
    const w=world({parentless:true,holdTestObservation:true});await ticks();const p=w.operation();const result=await complete(w,p);
    assert.equal(result.details.status,'PASS');assert.equal(latest(w).status,'settled');assert.equal(latest(w).pid,null);
    const old=plain(latest(w));w.guard.state.active='reviewer-call';w.guard.state.calls.set('reviewer-call',{agent:'reviewer',ownership:{launch:w.guard.state.calls.get('outer-call').ownership.launch}});
    w.activity({type:'tool_execution_start',toolName:'subagent',toolCallId:'reviewer-call'});assert.deepEqual(w.activityFiles.get('activity.json').testProgress,[]);
    const row={...old,role:'reviewer',helperCallId:'reviewer-call',toolCallId:'reviewer-test'};
    w.activity({type:'tool_execution_update',toolName:'subagent',toolCallId:'reviewer-call',partialResult:{details:{testProgress:[row]}}});
    assert.equal(latest(w).role,'reviewer');assert.equal((await publicStatus(w)).testProgress.length,0,'status still requires matching reviewer launch record');
    const helper=plain(w.helperRows.find(v=>v.stage==='launch'));helper.agent='reviewer';helper.toolCallId='reviewer-call';w.helperRows.push(helper);
    assert.equal((await publicStatus(w)).testProgress[0].role,'reviewer');
    const response=await readable(w,'check-in');assert.ok(response.content[0].text.includes('reviewer '+w.test));
    const refused=await readable(w,'status',{fixed:true,mutate:put=>{const value=plain(w.activityFiles.get('activity.json'));value.testProgress[0].secret='PRIVATE_TEXT';put('run/activity.json',value);}});
    assert.equal(refused.details.code,'STATUS_PUBLICATION_REFUSED');assert.ok(!refused.content[0].text.includes('PRIVATE_TEXT'));assert.ok(!refused.content[0].text.includes(w.test));
  });
  await check('whole changed sources parse; actual host module imports without SDK/service execution',async()=>{
    for(const file of ['agent/extensions/lib/test-progress.cjs','agent/extensions/lib/windows-environment.cjs',scripts+'node-test-bootstrap.cjs','agent/extensions/headless-coordinator/launch.cjs'])new vm.Script(read(file),{filename:file});
    const host=await import(pathToFileURL(path.join(root,scripts+'coordinator-l2-host.mjs')).href);assert.equal(typeof host.createL2Activity,'function');
  });
  console.log(JSON.stringify({groups:results,fixtureOnly:true,actualOSChildrenStarted:0,sourceRed:'parentless named-output assertion run before repair; retained c75f625e adapter control',
    limitations:'Finite source/VM effects; not SDK/provider/native/model/installed/Max or outside whole-launch proof.'}));
  assert.deepEqual(results.filter(r=>r.status!=='PASS').map(r=>r.name),[],'Item7 source checks failed');
});
