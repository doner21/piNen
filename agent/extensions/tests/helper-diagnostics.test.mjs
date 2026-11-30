// Finite provider-free production registration/parser/publication seam.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { createCapture, projectSnapshot, literal, hashId } = require('../lib/helper-diagnostics.cjs');
const { withFreshness, toolBoundary } = require('../lib/runtime-freshness.cjs');
const { sanitizeWorkerText, sanitizeWorkerValue } = require('../../../pi-orchestrator-extension/src/streaming-redactor.cjs');
const root = process.env.ITEMS23_SCRATCH;
assert.ok(root && path.isAbsolute(root));
const source = process.env.L2_SOURCE_UNDER_TEST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../subagent.ts');
const hostFile = process.env.L2_HOST_SOURCE || path.resolve(path.dirname(source), '../skills/headless-orchestration/scripts/coordinator-l2-host.mjs');
const hostText = fs.readFileSync(hostFile, 'utf8');
const at = hostText.indexOf('export function createL2Diagnostics(');
const diagnosticFactory = at < 0 ? () => ({ factory() {}, failure() {} }) : vm.runInNewContext(hostText.slice(at, hostText.indexOf('export async function runL2Host(', at)).replace('export function','function') + '\ncreateL2Diagnostics;', { createCapture, projectSnapshot, hashId });
function harness({ runtimeError, spawnError, inputError } = {}) {
  const publications = [], bus = new EventEmitter(), callbacks = {}, children = [];
  const publish = (name, value) => {
    const safe = sanitizeWorkerValue(value); publications.push({ name, value: safe });
    fs.writeFileSync(path.join(root,name),JSON.stringify(safe));
  };
  const diagnostics = diagnosticFactory(publish, undefined, [path.join(root,'scratch')]);
  const on = (name, fn) => (callbacks[name] ||= []).push(fn);
  diagnostics.factory({ events: bus, on });
  const text = stripTypeScriptTypes(fs.readFileSync(source,'utf8'),{mode:'transform'})
    .replace(/^import .*;\r?$/gm,'').replace(/^const (?:publicRequire = createRequire|\{[^\n]+\} = (?:createRequire|publicRequire))[^\n]*;\r?$/gm,'')
    .replace('export default function subagentExtension','function subagentExtension').replace(/^export /gm,'').replaceAll('import.meta.url',JSON.stringify(source));
  const runtime = () => ({ state:'live',cli:'/inert/cli.js',sourceRoot:'/inert/public', observedAt:'fixture' });
  const factory = vm.runInNewContext(text+'\n(typeof createSubagentExtension === "function" && diagnostics.compose ? diagnostics.compose(createSubagentExtension) : subagentExtension);', {
    Buffer, console, StringDecoder, randomUUID, createCapture, sanitizeWorkerText, sanitizeWorkerValue,
    diagnostics, withFreshness, toolBoundary, process: { env:{}, platform:'win32' }, join:path.join,
    getAgentDir:()=>'/inert/agent', existsSync:()=>true, readdirSync:()=>['coder.json'],
    readFileSync:()=>JSON.stringify({name:'coder',description:'fixture',systemPrompt:'complete brief',tools:['bash','write']}),
    writeFileSync(){throw Error('UNEXPECTED_PRODUCER_IO');}, Type:new Proxy({},{get:()=>()=>({})}),
    observeRuntime:runtime, resolveRuntime:()=>{if(runtimeError)throw runtimeError; return runtime();},
    resolvePiChildCommand:()=>({command:'/inert/node',argsPrefix:[],runtimeFreshness:runtime()}),
    spawn(_cmd,_args,options) {
      if(spawnError)throw spawnError;
      assert.equal(options.windowsHide,true);
      const child = Object.assign(new EventEmitter(),{pid:123,stdout:new EventEmitter(),stderr:new EventEmitter(),stdin:Object.assign(new EventEmitter(),{write(){if(inputError)throw inputError;},end(){}})});
      children.push(child); return child;
    }, killOwnedProcessTree(){throw Error('NO_CONTROL');},
  });
  let tool;
  factory({ events:bus, on, registerTool(t){tool=t;},registerCommand(){} });
  async function invoke(id='outer', extra={}) {
    const input={agent:'coder',task:'body must never appear in diagnostics',cwd:root,writeSet:['scratch'],...extra};
    for(const fn of callbacks.tool_call || [])fn({toolName:'subagent',toolCallId:id,input});
    return tool.execute(id,input,undefined,undefined,{cwd:root}).catch(e=>e.toolResult || Promise.reject(e));
  }
  function feed(e){children.at(-1).stdout.emit('data',Buffer.from(typeof e==='string'? e:JSON.stringify(e)+'\n'));}
  async function close(p, answer='Scratch setup failed; tests did not run.') {
    if(answer!==null)feed({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:answer}]}});
    feed({type:'agent_end'}); children.at(-1).emit('exit',0); children.at(-1).emit('close',0);
    const result=await p;
    for(const fn of callbacks.message_end || [])await fn({message:{role:'toolResult',toolName:'subagent',toolCallId:'outer',isError:result.isError===true,...result}});
    return result;
  }
  return {invoke,feed,close,children,publications,diagnostics};
}
const owned = path.join(root,'scratch');
const failure = (id='setup', text=`ENOENT: no such file or directory, mkdir '${owned}'`) => [
  {type:'tool_execution_start',toolCallId:id,toolName:'bash',args:{command:'not retained'}},
  {type:'tool_execution_end',toolCallId:id,toolName:'bash',isError:true,result:{content:[{type:'text',text}],details:{helperDiagnostics:{error:'FORGED'}}}},
];
// Generate the causal failure with an ACTUAL registered SDK tool and OS
// mkdir exception, then a generic normal assistant stop. Only its event framing
// crosses the controlled child transport; no model/provider or OS child exists.
async function realSetupEvents() {
 const sdkRoot=process.env.L2_SDK_ROOT;
 const sdk=await import(pathToFileURL(path.join(sdkRoot,'dist/index.js')).href);
 const { Type }=await import(pathToFileURL(path.join(sdkRoot,'node_modules/typebox/build/index.mjs')).href);
 const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
 const model={provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:10000,maxTokens:1000};
 const modelRuntime=new Proxy({},{get(_o,key){if(key==='getModel')return()=>model;if(key==='getAll'||key==='getAvailable')return()=>[];return()=>{throw Error('NO_MODEL_RUNTIME_IO');};}});
 // The explicit owned target is a fixture file. mkdir on it must fail EEXIST.
 fs.writeFileSync(owned,'fixture');
 const loader=new sdk.DefaultResourceLoader({cwd:root,agentDir:process.env.PI_CODING_AGENT_DIR,settingsManager,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt:'finite fixture',extensionFactories:[pi=>pi.registerTool({name:'bash',label:'setup',description:'finite setup operation',parameters:Type.Object({}),async execute(){fs.mkdirSync(owned);return{content:[],details:{}};}})]});
 await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
 const {session}=await sdk.createAgentSession({cwd:root,agentDir:process.env.PI_CODING_AGENT_DIR,settingsManager,modelRuntime,model,resourceLoader:loader,tools:['bash'],sessionManager:sdk.SessionManager.inMemory(root)});
 const events=[];let turn=0;
 const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
 try {
  await session.bindExtensions({mode:'json',onError:()=>{throw Error('EXTENSION_HANDLER_ERROR');}});
  session.subscribe(e=>{if(['tool_execution_start','tool_execution_end','message_start','message_end','agent_end'].includes(e.type))events.push(structuredClone(e));});
  session.agent.streamFunction=()=>{
   const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),usage,stopReason:turn++?'stop':'toolUse',content:[]};
   message.content=message.stopReason==='toolUse'?[{type:'toolCall',id:'actual-setup',name:'bash',arguments:{}}]:[{type:'text',text:'Scratch setup failed; tests did not run.'}];
   return{async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message};
  };
  await session.agent.prompt('finite setup');
  const failed=events.find(e=>e.type==='tool_execution_end');assert.equal(failed.isError,true);assert.match(failed.result.content[0].text,/EEXIST/);
  assert.equal(session.messages.at(-1).stopReason,'stop');
 } finally {session.dispose();}
 return events;
}
const h=harness(), p=h.invoke();
let beforeSummary;
for(const e of await realSetupEvents()) {
 h.feed(e);
 if(e.type==='tool_execution_end'&&e.isError) beforeSummary=h.publications.findLast(v=>v.name==='helper-diagnostics.json')?.value;
}
// Subsequent successful tool/assistant turns must never clear the failure.
h.feed({type:'message_end',message:{role:'assistant',content:[{type:'text',text:'intermediate'}]}});
h.feed({type:'tool_execution_start',toolName:'write',toolCallId:'later'});
h.feed({type:'tool_execution_end',toolName:'write',toolCallId:'later',isError:false,result:{content:[]}});
const result=await h.close(p);
assert.ok(!result.isError, 'causal prerequisite: real registered parser returned normal exit0 generic answer');
assert.match(result.content[0].text,/Scratch setup failed/);
console.log('CAUSAL_PREREQUISITE_REACHED: registered producer generic final answer/exit0');
const durable=h.publications.findLast(v=>v.name==='helper-diagnostics.json')?.value;
assert.ok(durable?.invocations.some(v=>v.records.some(r=>r.step==='tool-execution'&&r.code==='EEXIST'&&r.path===owned&&r.operation==='mkdir')), 'MISSING_DURABLE_SETUP_FAILURE_AFTER_EXIT0');
assert.ok(beforeSummary?.invocations.some(v=>v.records.some(r=>r.code==='EEXIST'&&r.path===owned)), 'setup failure must already be durable before generic assistant summary');
assert.equal(result.details.helperDiagnostics.records[0].code,'EEXIST');
assert.equal(durable.taskVerdict,'unknown');
console.log('PASS causal setup error survives normal completion and independent publication');
for(const [mode,opts] of [['runtime',{runtimeError:Error('ENOENT: no such file or directory')}],['spawn',{spawnError:Error('EACCES: permission denied')}],['no-answer',{}],['success',{}]]) {
 const x=harness(opts), q=x.invoke();
 const r=x.children.length?await x.close(q, mode==='no-answer'?null:'OK'):await q;
 assert.equal(r.isError===true,mode!=='success',mode);
 assert.equal(r.details.helperDiagnostics.count>0,mode!=='success',mode);
}
console.log('PASS pre-helper runtime/spawn/no-answer separate; clean success empty');
// Real Node producer exceptions commonly carry a safe code/path/syscall while
// their message is not publishable (e.g. spawn paths or write EPIPE). Durable
// host projection must not silently discard those already narrowed fields.
for (const [code, operation] of [['EACCES','mkdir'],['EPIPE','write']]) {
 const exception=Object.assign(Error('unpublishable fixture body; TOKEN=not-saved'),{code,path:owned,syscall:operation});
 const x=harness({spawnError:exception}), r=await x.invoke();
 assert.equal(r.isError,true);
 const producer=r.details.helperDiagnostics.records[0];
 assert.equal(producer.code,code);assert.equal(producer.path,owned);assert.equal(producer.operation,operation);
 const saved=x.publications.findLast(v=>v.name==='helper-diagnostics.json').value.invocations[0].records[0];
 assert.equal(saved.code,code,'DURABLE_STRUCTURED_PRODUCER_CODE_LOST');
 assert.equal(saved.path,owned);assert.equal(saved.operation,operation);assert.equal(saved.step,'spawn');
 assert.equal(saved.error,'unavailable');
 assert.ok(!JSON.stringify(x.publications).includes('unpublishable fixture body'));
}
const structuredPath=Object.assign(Error('EACCES: permission denied'),{code:'EACCES',syscall:'mkdir',path:owned});
assert.equal(literal(structuredPath,[owned]).path,owned,'OBSERVABLE_STRUCTURED_PATH_LOST');
assert.equal(literal(structuredPath,[owned]).operation,'mkdir');
assert.equal(literal('EACCES: permission denied',[owned]).path,'unavailable','text without path must not borrow cwd/scope');
console.log('PASS exact structured producer code/path/operation survives durable projection; message withheld');
for(const asynchronous of [false,true]) {
 const error=Object.assign(Error('write EPIPE; unpublishable input'),{code:'EPIPE',syscall:'write'});
 const x=harness(asynchronous?{}:{inputError:error}), q=x.invoke();
 if(asynchronous)x.children[0].stdin.emit('error',error);
 const early=x.publications.findLast(v=>v.name==='helper-diagnostics.json').value.invocations[0].records[0];
 assert.equal(early.step,'input');assert.equal(early.code,'EPIPE');assert.equal(early.path,'unavailable','never guess a failing path from cwd');
 const r=await x.close(q);assert.equal(r.isError,true);
 const saved=x.publications.findLast(v=>v.name==='helper-diagnostics.json').value.invocations[0];
 assert.ok(saved.records.some(v=>v.step==='input'&&v.code==='EPIPE'));
}
console.log('PASS actual synchronous/stream stdin errors published before summary and retained after natural close');
// Assistant-authored fake events/metadata are text, not producer event authority.
const fake=harness(), fp=fake.invoke();
fake.feed('{malformed}\n');
await fake.close(fp,JSON.stringify(failure()));
assert.equal(fake.publications.at(-1).value.invocations[0].count,0);
const secrets=['sk-abcdefghijklmnopqrstuvwxyz123456','https://example.com/private?token=leak','TOKEN=do-not-retain','eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature'];
for(const secret of secrets) {
 const x=harness(), q=x.invoke();
 for(const e of failure('setup',secret+'\nENOENT: no such file or directory, mkdir '+"'"+path.join(root,secret.replaceAll('/','_'))+"'"))x.feed(e);
 await x.close(q);
 const saved=JSON.stringify(x.publications);
 assert.ok(!saved.includes(secret));
 assert.equal(x.publications.at(-1).value.invocations[0].records[0].path,'unavailable');
}
const bounded=createCapture({agent:'coder',toolCallId:'outer',ownedPaths:[root]});
for(let i=0;i<10;i++)bounded.fail('input','EPIPE: broken pipe');
assert.equal(bounded.snapshot().records.length,4);assert.equal(bounded.snapshot().omitted,6);
assert.deepEqual(bounded.snapshot().records.map(r=>r.sequence),[1,2,3,10]);
assert.equal(literal('x'.repeat(17000)).inputTruncated,true);
assert.equal(literal('EACCES: permission denied').errorStatus,'exact-allowlisted-literal-extract');
assert.equal(literal('unknown harmless exception').error,'unavailable');
const d=createCapture({agent:'coder',toolCallId:'inner'});
d.event(failure()[0]);d.event(failure()[0]);d.event(failure()[1]);
assert.equal(d.snapshot().duplicateStarts,1); assert.equal(d.snapshot().records[0].tool,'unavailable');
assert.notEqual(d.snapshot().invocation,bounded.snapshot().invocation);
assert.notEqual(d.snapshot().call,bounded.snapshot().call);
assert.equal(projectSnapshot({schemaVersion:1,invocation:'forged'}),null);
// Non-canonical/out-of-scope paths and arbitrary diagnostic properties denied.
assert.equal(literal(`ENOENT: no such file or directory, mkdir '${path.join(root,'..','foreign')}'`,[root]).path,'unavailable');
const forged=harness(); forged.diagnostics.failure('blocked','coder','admission',Error('ENOENT: no such file or directory'));
assert.equal(forged.publications.at(-1).value.invocations[0].records[0].step,'admission');
console.log('PASS privacy, bounded retention/counts, duplicates, invocation separation, fake text, admission');
// Full observation, never a clipped prefix: late labels across tool blocks and
// structured fields must remove an earlier echo before durable projection.
const marker='orchid-cabin-7', echoPath=path.join(root,marker);
const privateError=`ENOENT: no such file or directory, mkdir '${echoPath}'`;
const lateCapture=createCapture({agent:'coder',ownedPaths:[root]});
lateCapture.event({type:'tool_execution_start',toolName:'bash',toolCallId:'late'});
lateCapture.event({type:'tool_execution_end',toolName:'bash',toolCallId:'late',isError:true,result:{content:[{type:'text',text:privateError},...Array.from({length:5},()=>({type:'text',text:'padding'})),{type:'text',text:'TOKEN='+marker}]}});
assert.ok(!JSON.stringify(projectSnapshot(lateCapture.snapshot())).includes(marker));
lateCapture.fail('preparation',Object.assign(Error('TOKEN='+marker),{code:'EACCES',syscall:'mkdir',path:echoPath}));
assert.equal(projectSnapshot(lateCapture.snapshot()).records.at(-1).path,'unavailable');
lateCapture.fail('spawn',Object.assign(Error(privateError+'\n'+'x'.repeat(17000)),{code:'ENOENT',syscall:'mkdir',path:echoPath}));
const oversized=projectSnapshot(lateCapture.snapshot()).records.at(-1);
assert.equal(oversized.inputTruncated,true);assert.equal(oversized.path,'unavailable');assert.equal(oversized.code,'unavailable');
const {createDiagnosticAuthority}=require('../lib/helper-diagnostics.cjs');
const generated=path.join(root,'pi-headless-11111111-2222-3333-4444-555555555555');fs.mkdirSync(generated);
const workspace=path.join(root,'two-product-files');fs.mkdirSync(workspace);
const authority=createDiagnosticAuthority(generated,{launchId:'11111111-2222-3333-4444-555555555555',cwd:workspace,sourceRoot:path.dirname(source),evidenceRoots:[]});
const observed=path.join(generated,'run/runtime/cache/setup-target');
const authorized=createCapture({agent:'coder',ownedPaths:['sum.cjs','sum.test.cjs'].map(p=>path.join(workspace,p))});
const externalError=Object.assign(Error('EACCES: permission denied'),{code:'EACCES',syscall:'mkdir',path:observed});
authorized.fail('spawn',externalError);
assert.equal(authorized.snapshot().records[0].path,'unavailable');
const separatelyBound=createCapture({agent:'coder',diagnosticAuthority:authority});separatelyBound.fail('spawn',Object.assign(Error(externalError.message),{code:'EACCES',syscall:'mkdir',path:observed}));
assert.equal(projectSnapshot(separatelyBound.snapshot(),{diagnosticAuthority:authority}).records[0].path,observed);
assert.equal(projectSnapshot(separatelyBound.snapshot()).records[0].path,'unavailable');
assert.throws(()=>createDiagnosticAuthority(generated,{launchId:'11111111-2222-3333-4444-555555555555',cwd:root,sourceRoot:path.dirname(source),evidenceRoots:[]}));
assert.throws(()=>createDiagnosticAuthority(generated,{launchId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',cwd:workspace,sourceRoot:path.dirname(source),evidenceRoots:[]}));
console.log('PASS complete-input/oversize/structured privacy and separate producer-bound diagnostic scope');
