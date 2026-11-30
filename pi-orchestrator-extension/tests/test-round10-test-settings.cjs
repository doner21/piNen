'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..');
(async()=>{
 // A linked temporary ancestor must refuse before creating settings or a child.
 // Inject only filesystem observations: never create an actual linked scratch.
 const vm=require('node:vm'),temporary=os.tmpdir();let writes=0,launches=0;
 const mockFs={...fs,lstatSync(file){return path.resolve(file)===path.resolve(temporary)?{isSymbolicLink:()=>true,isFile:()=>false}:fs.lstatSync(file);},mkdtempSync(){writes++;return path.join(temporary,'not-created');},mkdirSync(){writes++;},writeFileSync(){writes++;},rmSync(){}};
 const fixtureModule={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'run-isolated.cjs'),'utf8'),{__dirname,module:fixtureModule,process,console:{error(){}},require(name){if(name==='node:fs')return mockFs;if(name==='node:child_process')return {spawn(){launches++;throw Error('unexpected launch');}};return require(name);}});
 const runner=fixtureModule.exports.createRunner({filesystem:mockFs});
 await assert.rejects(runner.run(['tests/fixtures/round10-isolation-probe.cjs']),/TEST_ISOLATION_PHYSICAL_ROOT_REQUIRED/);
 assert.equal(writes,0,'physical temporary ancestors validated before first write');assert.equal(launches,0);
 // Logical runner accounting only: no injected settlement below proves actual
 // ownership. The original real CLI probes and native cleanup assertions follow.
 const {createRunner}=require('./run-isolated.cjs');
 const entries=['tests/fixtures/round10-isolation-probe.cjs','tests/test-round10-ordinary-safety.cjs','tests/test-round10-npm-test.cjs'];
 async function logicalRun(outcomes){
  const nodes=new Map(),events=[],calls=[],reports=[];let sequence=0;
  const logicalModule={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'run-isolated.cjs'),'utf8'),{__dirname,module:logicalModule,process,require,console:{error:line=>reports.push(line)}});
  const logicalFs={...fs,
   lstatSync(file){return nodes.has(file)?{isSymbolicLink:()=>false,isFile:()=>typeof nodes.get(file)==='string',nlink:1}:fs.lstatSync(file);},
   realpathSync:{native(file){return nodes.has(file)?file:fs.realpathSync.native(file);}},
   mkdtempSync(prefix){const owner=prefix+'logical-'+(++sequence);nodes.set(owner,null);return owner;},
   mkdirSync(file){nodes.set(file,null);},
   writeFileSync(file,bytes){assert.ok(!nodes.has(file));nodes.set(file,bytes);},
   rmSync(owner){events.push({kind:'logical-remove',owner});for(const file of nodes.keys())if(file===owner||file.startsWith(owner+path.sep))nodes.delete(file);}
  };
  const logical=logicalModule.exports.createRunner({filesystem:logicalFs,temporary:()=>temporary,environment:{PI_CODING_AGENT_DIR:'logical-ambient',LOGICAL_SENTINEL:'unchanged'},
   spawn(){throw Error('LOGICAL_ACCOUNTANT_MUST_NOT_SPAWN');},record:event=>events.push(event),
   accountant:{async launch(request){
    const index=calls.length;calls.push(request);
    const ownSettings=JSON.parse(nodes.get(path.join(request.options.env.PI_CODING_AGENT_DIR,'settings.json')));
    assert.equal(ownSettings.retry.enabled,false);assert.equal(ownSettings.retry.maxRetries,0);assert.equal(ownSettings.retry.provider.maxRetries,0);
    assert.equal(request.options.env.LOGICAL_SENTINEL,'unchanged');assert.equal(request.options.env.TEMP,request.owner);
    assert.notEqual(request.options.env.PI_CODING_AGENT_DIR,'logical-ambient');
    assert.equal(events.filter(e=>e.kind==='logical-remove').length,index,'qualified predecessor removed before next launch');
    if(outcomes[index] instanceof Error)throw outcomes[index];
    return {...outcomes[index],pid:100+index};
   }}});
  let code,error;try{code=await logical.run(entries.slice(0,outcomes.length));}catch(caught){error=caught;}
  return {code,error,nodes,events,calls,reports};
 }
 const qualified=(code,signal=null)=>({code,signal,cleanup:'qualified'});
 const failureFirst=await logicalRun([qualified(7),qualified(0)]);
 console.log('LOGICAL suite failure-first: executed '+failureFirst.calls.length+'/2, status '+failureFirst.code);
 assert.equal(failureFirst.error,undefined);assert.equal(failureFirst.code,7,'ordinary failure stays nonzero');
 assert.deepEqual(failureFirst.calls.map(c=>path.relative(ROOT,c.args[0]).replaceAll('\\','/')),entries.slice(0,2),'qualified failure must not suppress later selected file');
 assert.equal(failureFirst.nodes.size,0,'both qualified logical owners removed');
 assert.deepEqual(failureFirst.reports,['TEST_FILE_FAILED '+entries[0]+' code=7 signal=null']);
 for(const [name,outcomes,expected]of [
  ['multiple failures',[qualified(7),qualified(3),qualified(0)],7],
  ['signal failure',[qualified(null,'SIGTERM'),qualified(9),qualified(0)],1],
  ['all success',[qualified(0),qualified(0),qualified(0)],0]
 ]){
  const result=await logicalRun(outcomes);assert.equal(result.error,undefined);assert.equal(result.code,expected,name);
  assert.deepEqual(result.calls.map(c=>path.relative(ROOT,c.args[0]).replaceAll('\\','/')),entries);
  assert.equal(new Set(result.calls.map(c=>c.owner)).size,3,'fresh per-file owners');
  assert.equal(result.nodes.size,0,'qualified logical roots removed');
  assert.deepEqual(result.events.filter(e=>e.kind==='test-complete').map(e=>[e.file,e.code,e.signal,e.cleanup]),outcomes.map((o,i)=>[entries[i],o.code,o.signal,o.cleanup]),'each file outcome remains identifiable');
  assert.equal(result.events.filter(e=>e.kind==='root-removed').length,3);
  assert.deepEqual(result.reports,outcomes.flatMap((o,i)=>o.code!==0||o.signal!==null?['TEST_FILE_FAILED '+entries[i]+' code='+o.code+' signal='+o.signal]:[]),'normal CLI diagnostics identify every failed file');
  console.log('PASS LOGICAL suite '+name+'; all selected entries in order; status '+result.code);
 }
 for(const [name,outcomes,launched]of [
  ['unsafe cleanup',[{code:7,signal:null,cleanup:'unqualified'},qualified(0)],1],
  ['unsafe cleanup after ordinary failure',[qualified(7),{code:0,signal:null,cleanup:'unqualified'},qualified(0)],2],
  ['launch failure',[Error('LOGICAL_LAUNCH_REFUSED'),qualified(0)],1]
 ]){
  const result=await logicalRun(outcomes);assert.match(result.error?.message||'',/TEST_TREE_SETTLEMENT_UNQUALIFIED|LOGICAL_LAUNCH_REFUSED/,name);
  assert.equal(result.calls.length,launched,'no successor after unsafe launch/settlement');
  const retained=result.calls.at(-1).owner;
  assert.ok(result.nodes.has(path.join(retained,'agent','settings.json')),'unqualified evidence retained');
  assert.ok(!result.events.some(e=>e.kind==='root-removed'&&e.owner===retained));
  assert.equal(result.events.filter(e=>e.kind==='root-removed').length,launched-1);
  assert.equal(result.reports.length,launched-1,'unsafe result is not reported as ordinary failure');
  console.log('PASS LOGICAL suite '+name+' failclosed; evidence retained');
 }
 // Admission refusals still precede every settings write and launch.
 const refused=createRunner({filesystem:{...fs,mkdtempSync(){throw Error('UNEXPECTED_WRITE');}},temporary:()=>temporary});
 await assert.rejects(refused.run([]),/TEST_ENTRYPOINTS_REQUIRED/);
 await assert.rejects(refused.run(['package.json']),/Refusing non-test entrypoint/);
 await assert.rejects(refused.run([entries[0]]),/TEST_TREE_ACCOUNTANT_REQUIRED/);
 const configFile=path.resolve(ROOT,'../../qualification-roots.json');
 if(fs.existsSync(configFile)){
  const config=require('../tools/qualification-roots.cjs');
  assert.equal(config.parent,path.join(path.dirname(config.wrapper),'tests','followup-03'),'test-owned paths restricted to this attempt');
 }
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'round10-test-settings-')),agent=path.join(base,'ambient-agent'),workspace=path.join(base,'workspace');
 fs.mkdirSync(agent);fs.mkdirSync(workspace);
 const settings=Buffer.from(JSON.stringify({retry:{enabled:true,provider:{maxRetries:2}}})),auth=Buffer.from(JSON.stringify({sentinel:'synthetic-login-must-remain-untouched'}));
 fs.writeFileSync(path.join(agent,'settings.json'),settings);fs.writeFileSync(path.join(agent,'auth.json'),auth);
 let failure;
 try{
  for(let attempt=0;attempt<2;attempt++){
   const probe=path.join(base,'probe-'+attempt+'.json');
   const child=cp.spawn(process.execPath,[path.join(__dirname,'run-isolated.cjs'),'tests/fixtures/round10-isolation-probe.cjs'],{env:{...process.env,PI_CODING_AGENT_DIR:agent,ROUND10_ISOLATION_PROBE:probe},stdio:['ignore','pipe','pipe'],windowsHide:true});child.stdout.resume();child.stderr.resume();
   const ended=await new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));assert.equal(ended.signal,null);assert.equal(ended.code,0,'main test entrypoint works under ambient retry-enabled settings');
   const result=JSON.parse(fs.readFileSync(probe));assert.notEqual(result.agent,agent);assert.ok(!fs.existsSync(result.owner),'owned temporary settings cleaned after native closure');
  }
 }catch(error){failure=error;}
 try{
  // Real-run admission must continue to read the actual effective settings,
  // not test overrides or an ambient variable that disables the safety check.
  const prior=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=agent;
  try{const load=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false});const sub=await load.import(path.join(ROOT,'src/substrate.ts'));
   await assert.rejects(sub.resolveCompleteWorkerLaunchPrompt({cwd:workspace,profile:{name:'coder',provider:'openai-codex',model:'gpt-6.1-sol:high'},appendedSystemPrompt:''}),/WORKER_RETRY_CONFIGURATION_REQUIRED/);
  }finally{if(prior===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=prior;}
  assert.ok(fs.readFileSync(path.join(agent,'settings.json')).equals(settings));assert.ok(fs.readFileSync(path.join(agent,'auth.json')).equals(auth));
 }finally{fs.rmSync(base,{recursive:true,force:true});}
 if(failure)throw failure;
 console.log('PASS private test settings under retry-enabled ambient configuration; unsafe real-run admission refuses; ambient settings/login unchanged');
})().catch(()=>{console.error('ROUND10_TEST_SETTINGS_FAILED (safe categories only)');process.exitCode=1;});
