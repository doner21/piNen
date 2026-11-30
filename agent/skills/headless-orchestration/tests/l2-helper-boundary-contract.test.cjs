'use strict';
// Provider/service-denied regression. Reuses the existing controlled ownership
// fixture verbatim: its synthetic identities are NOT real process receipts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { StringDecoder } = require('node:string_decoder');
const { stripTypeScriptTypes } = require('node:module');
const { randomUUID, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const source = path.resolve(__dirname, '../../../..');
const scripts = path.join(source, 'agent/skills/headless-orchestration/scripts');
const SDKROOT = 'C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent';
const { physical, withFreshness, freshnessLine, toolBoundary } = require(path.join(source, 'agent/extensions/lib/runtime-freshness.cjs'));
const { sanitizeWorkerValue, sanitizeWorkerText } = require(path.join(source, 'pi-orchestrator-extension/src/streaming-redactor.cjs'));
const { createCapture, projectSnapshot, hashId } = require(path.join(source, 'agent/extensions/lib/helper-diagnostics.cjs'));
const checked = require(path.join(scripts, 'run-node-file.cjs'));
const deny = () => { throw Error('PROVIDER_SERVICE_OR_PROCESS_ACCESS_DENIED'); };
// Reuse the existing preparation fixture's import-capability seam as well.
const toolingFixture = fs.readFileSync(path.join(__dirname, 'l2-role-tooling.test.cjs'), 'utf8');
const importsOff = vm.runInNewContext(one(toolingFixture, /^function importsOff\(text\) \{.*\}$/gm) + '\nimportsOff;');
const brief = 'Complete original owner brief.\nOnly sum.cjs and sum.test.cjs; evidence read-only.\nHIGH, no fallback, no install or native access.\nUnicode ✓; quote " and slash \\.\nEND immutable acceptance and exclusions.';
const expected = { planner: ['read','bash','grep','find','ls'], coder: ['read','bash','edit','write'], reviewer: ['read','bash','grep','find','ls'] };
function mkdir(p) { fs.mkdirSync(p); return physical(p); }
function put(p, value) { fs.writeFileSync(p, value, { flag: 'wx', encoding: 'utf8' }); }
function one(text, pattern) { const m = [...text.matchAll(pattern)]; assert.equal(m.length, 1); return m[0][0]; }
function assertContract(text) {
  for (const fragment of ['only these five exclusive fields: agent, provider, model, thinkingLevel, task',
    'Omit cwd, writeSet, evidenceRoots and runtime', 'original immutable cwd/writeSet/evidence boundary',
    'Reviewer read-only behavior comes from its role tools and brief, never from writeSet:[]',
    'a scratch cwd, added scratch evidenceRoots or a restated runtime',
    'External scratch/report authority is separate and unchanged']) assert.ok(text.includes(fragment), 'L2_EXCLUSIVE_BOUNDARY_CONTRACT_MISSING: ' + fragment);
}
async function prepare(root, contract) {
  const run = mkdir(path.join(root, 'preparation'));
  const workspace = mkdir(path.join(root, 'workspace'));
  const request = { runDir: run, launchId: randomUUID(), level: 2, cwd: workspace, sourceRoot: source,
    writeSet: ['sum.cjs','sum.test.cjs'], evidenceRoots: [], task: brief };
  const file = path.join(run, 'request.json'); put(file, JSON.stringify(request));
  const runtime = { cli: path.join(SDKROOT, 'dist/cli.js'), packageRoot: SDKROOT, state: 'fixture-no-admission' };
  const library = { physical, resolveRuntime: () => runtime, publicModelMetadata: x => x,
    coordinatorPreparationInputs: () => ({ agentDir: path.join(run, 'run/runtime/agent') }),
    validateCoordinatorEnvironment() {}, createDiagnosticAuthority: () => undefined,
    createCapture: () => ({ fail() {}, snapshot: () => ({}) }), sanitizeWorkerValue: x => x };
  let code = importsOff(fs.readFileSync(path.join(scripts, 'prepare-coordinator.mjs'), 'utf8'))
    .replace('const require = createRequire(import.meta.url);', '')
    .replace(/export /g, '').replace(/^if \(process\.argv\[1\].*$/m, '')
    .replace("await import(pathToFileURL(path.join(scripts, 'launch.mjs')).href)", 'launchBoundary');
  const context = vm.createContext({ fs, path, performance, Buffer, L2_HELPER_REQUEST_CONTRACT: contract,
    require: () => library, startupOutput: () => run, startupFailure: () => ({ code: 'INERT_FAILURE' }),
    process: { pid: process.pid, execPath: process.execPath, argv: [], env: {}, stdout: { write() {} }, stderr: { write() {} } },
    launchBoundary: { childEnvironment: () => ({}), admitSharedSelection: deny, validateSharedRuntime: deny, startPreparedHost: deny } });
  vm.runInContext(code + '\nglobalThis.prepare = prepareCoordinator;', context);
  let cfg;
  await context.prepare(file, { selection: async () => 'INERT-NONAUTH-SELECTION', admit: async () => {},
    loadMetadataSdk: async () => ({ ModelRuntime: { create: async () => ({ getModel: (_p,id) => ({ id }) }) } }),
    startHost: (_file, value) => { cfg = value; } });
  assert.ok(cfg, 'full production preparation must reach inert host seam');
  assert.equal(fs.existsSync(path.join(run, 'failed.json')), false);
  assert.equal(fs.readFileSync(path.join(cfg.runDir, 'task.md'), 'utf8'), brief);
  const roles = Object.fromEntries(Object.keys(expected).map(name => [name, JSON.parse(fs.readFileSync(path.join(cfg.runDir, 'runtime/agent/agents', name + '.json'), 'utf8'))]));
  for (const name of Object.keys(expected)) {
    assert.deepEqual(roles[name].tools, expected[name]);
    assert.ok(roles[name].systemPrompt.includes('run-node-file.cjs'));
    assert.ok(roles[name].systemPrompt.includes('spawnerror/setupError null'));
    assert.ok(roles[name].systemPrompt.includes(name === 'coder' ? 'Coder may write/edit only' : 'No write/edit tools.'));
  }
  return { cfg, roles };
}
async function main() {
  assert.equal(process.argv.length, 2, 'no custom test argv');
  assert.equal(process.platform, 'win32');
  const temp = physical(process.env.TEMP);
  assert.deepEqual(fs.readdirSync(temp), [], 'checked launcher must supply fresh TEMP');
  for (const key of ['HOME','USERPROFILE','APPDATA','TEMP','TMP','TMPDIR','XDG_CACHE_HOME','npm_config_cache']) {
    const p = physical(process.env[key]);
    for (const boundary of [source, 'C:\\Users\\you\\.pi', SDKROOT]) assert.equal(checked.overlaps(p, boundary), false);
  }
  assert.ok(path.isAbsolute(process.env.PSModuleAnalysisCachePath));
  assert.equal(path.dirname(process.env.PSModuleAnalysisCachePath), physical(process.env.XDG_CACHE_HOME));
  const root = mkdir(path.join(temp, 'l2-boundary-' + randomUUID()));
  process.env.PI_CODING_AGENT_DIR = mkdir(path.join(root, 'sdk-agent'));
  globalThis.fetch = deny;
  const { L2_HELPER_REQUEST_CONTRACT: contract } = await import(pathToFileURL(path.join(scripts, 'l2-helper-request-contract.mjs')).href);
  const generation = await prepare(root, contract);
  const system = fs.readFileSync(generation.cfg.systemFile, 'utf8');
  const hostText = fs.readFileSync(path.join(scripts, 'coordinator-l2-host.mjs'), 'utf8');
  let hostPrompt;
  vm.runInNewContext(one(hostText, /^    await session\.prompt\(.*;$/gm).replace('await ', ''), {
    L2_HELPER_REQUEST_CONTRACT: contract, session: { prompt: text => { hostPrompt = text; } }, fs, path, cfg: generation.cfg });
  assert.ok(system.includes(contract)); assert.ok(hostPrompt.includes(contract)); assert.ok(hostPrompt.endsWith(brief));
  // This is the causal RED assertion on the exact selected beforeimage.
  assertContract(system); assertContract(hostPrompt);
  const canonical = text => Object.fromEntries(text.split('\n').filter(s => s.startsWith('{"agent":')).map(s => { const r=JSON.parse(s); assert.deepEqual(Object.keys(r), ['agent','provider','model','thinkingLevel','task']); return [r.agent,r]; }));
  const requests = canonical(system); assert.deepEqual(canonical(hostPrompt), requests);
  assert.deepEqual(Object.keys(requests), ['planner','coder','reviewer']);
  for (const [role, r] of Object.entries(requests)) { assert.equal(r.provider, 'openai-codex'); assert.equal(r.model, generation.roles[role].model); assert.equal(r.thinkingLevel, 'high'); }
  const begin = hostText.indexOf('export function createL2Guard('), end = hostText.indexOf('\nexport async function runL2Host(', begin);
  const createL2Guard = vm.runInNewContext(hostText.slice(begin,end).replaceAll('export function','function') + '\ncreateL2Guard;', { physical, sanitizeWorkerValue, createCapture, projectSnapshot, hashId });
  const sdk = await import(pathToFileURL(path.join(SDKROOT,'dist/index.js')).href);
  const { Type } = await import(pathToFileURL(path.join(SDKROOT,'node_modules/typebox/build/index.mjs')).href);
  const fixtureText = fs.readFileSync(path.join(source,'agent/extensions/tests/l2-helper-qualification-seam.test.mjs'),'utf8');
  // Reuse existing producer/ownership completion seam unchanged, not a second
  // receipt implementation or seeded guard state. Only add observation and
  // replace synthetic role IO with the actual newly generated JSON role files.
  const producerCode = fixtureText.slice(fixtureText.indexOf('function producer('),fixtureText.indexOf('\nasync function sessionFor('));
  const freshnessLineText = one(fixtureText, /^const freshness = .*;$/gm);
  const freshness = vm.runInNewContext(freshnessLineText + '\nfreshness;');
  const model = { provider:'fixture', id:'offline', api:'offline', name:'offline', reasoning:false, input:['text'], contextWindow:100000, maxTokens:1000 };
  const usage = { input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0} };
  const wire = text => JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}})+'\n{"type":"agent_end"}\n';
  async function sessionFor(label) {
    const observations = { inputs:[],children:0,closes:0,streamCloses:0,activations:0,execute:[],argv:[],events:[] };
    const compiler = { runInNewContext(code, bindings, options) {
      const originalRequire = bindings.createRequire;
      bindings.toolBoundary = (pi,name,execute) => toolBoundary(pi,name,async (...args) => {
        try { return await execute(...args); } catch(error) { observations.setupFailure=String(error.stack); throw error; }
      },()=>structuredClone(freshness));
      bindings.getAgentDir = () => path.join(generation.cfg.runDir,'runtime/agent');
      bindings.existsSync = fs.existsSync; bindings.readdirSync = fs.readdirSync; bindings.readFileSync = fs.readFileSync;
      bindings.createRequire = (...a) => {
        const make = originalRequire(...a);
        return (...b) => { const makeJiti=make(...b); return (...c) => { const loader=makeJiti(...c); return { import: async (...d) => {
          const ownership = await loader.import(...d);
          return { ...ownership, prepareOwnedWorker(command,argv,options,...rest) {
            observations.argv.push({command,argv:[...argv],cwd:options.cwd});
            return ownership.prepareOwnedWorker(command,argv,options,...rest);
          } };
        } }; }; };
      };
      assert.ok(code.endsWith('subagentExtension;'));
      return vm.runInNewContext(code.replace(/subagentExtension;$/, 'createSubagentExtension(undefined);'), bindings, options);
    } };
    const factory = vm.runInNewContext(producerCode+'\nproducer;', { assert,fs,path,vm:compiler,stripTypeScriptTypes,source,EventEmitter,PassThrough,StringDecoder,randomUUID,createHash,pathToFileURL,
      Buffer,console,structuredClone,Type,createCapture,withFreshness,freshnessLine,toolBoundary,sanitizeWorkerValue,sanitizeWorkerText,process,
      preparedRoleDefinitions:generation.roles,freshness,wire })('valid', observations);
    let admissions=0;
    const cfg={...generation.cfg,runtimeFreshness:structuredClone(freshness)};
    const published=[];
    const guard=createL2Guard(cfg,{beforeDispatch:async()=>{admissions++;},readTask:()=>fs.readFileSync(path.join(cfg.runDir,'task.md'),'utf8'),publish:(name,value)=>published.push({name,value:structuredClone(value)})});
    assert.equal(guard.state.succeeded.size,0);
    const settingsManager=sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0},cacheWarming:'off'});
    const modelRuntime=new Proxy({}, {get(_o,key){if(key==='getModel')return()=>model;if(['getAvailable','getAll'].includes(key))return()=>[];return deny;}});
    const loader=new sdk.DefaultResourceLoader({cwd:cfg.cwd,agentDir:process.env.PI_CODING_AGENT_DIR,settingsManager,
      noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,systemPrompt:system,
      extensionFactories:[guard.factory,pi=>factory({...pi,registerTool(tool){pi.registerTool({...tool,async execute(...args){observations.execute.push(structuredClone(args[1]));return tool.execute(...args);}});}})]});
    await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
    const {session}=await sdk.createAgentSession({cwd:cfg.cwd,agentDir:process.env.PI_CODING_AGENT_DIR,modelRuntime,model,settingsManager,resourceLoader:loader,tools:['subagent'],sessionManager:sdk.SessionManager.inMemory(cfg.cwd)});
    const unsubscribe=session.subscribe(e=>{if(['tool_execution_start','tool_execution_end','message_end'].includes(e.type))observations.events.push({type:e.type,toolCallId:e.toolCallId||e.message?.toolCallId});});
    await session.bindExtensions({mode:'json',onError:deny});
    assert.ok(session.systemPrompt.includes(contract));assertContract(session.systemPrompt);
    async function drive(request,id) {
      let turn=0;
      session.agent.streamFunction=(_model,context)=>{
        assert.ok(JSON.stringify(context).includes(JSON.stringify(contract).slice(1,-1)), 'contract delivered at real SDK request');
        assert.ok(JSON.stringify(context).includes(JSON.stringify(brief).slice(1,-1)), 'complete host brief at request');
        const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),usage,stopReason:turn++?'stop':'toolUse',content:[]};
        if(message.stopReason==='toolUse')message.content=[{type:'toolCall',id,name:'subagent',arguments:structuredClone(request)}];
        return {async *[Symbol.asyncIterator](){yield {type:'done',reason:message.stopReason,message};},result:async()=>message};
      };
      await session.agent.prompt(hostPrompt);
      assert.equal(observations.streamCloses,observations.children*3);
      assert.equal(observations.closes,observations.children);
      return session.messages.findLast(m=>m.role==='toolResult'&&m.toolCallId===id);
    }
    return {session,guard,observations,published,drive,admissions:()=>admissions,close(){unsubscribe();session.dispose();},label};
  }
  const summaries=[];
  for(const negative of [false,true]) {
    const s=await sessionFor(negative?'negative':'canonical');
    try {
      const writer=await s.drive(requests.coder,'writer');assert.equal(writer.isError,false,JSON.stringify({writer,setupFailure:s.observations.setupFailure}));
      assert.equal(s.guard.state.succeeded.has('coder'),true);
      assert.equal(s.guard.state.results[0].decision,'ELIGIBLE_FOR_INDEPENDENT_REVIEW');
      assert.equal(s.guard.state.reviewerVerdict,'unknown');
      const reviewer=await s.drive(negative?{...requests.reviewer,writeSet:[]}:requests.reviewer,'reviewer');
      if(negative) {
        assert.equal(reviewer.isError,true);
        assert.match(reviewer.content.map(c=>c.text||'').join('\n'),/workspace\/scope\/runtime substitution/);
        assert.equal(s.admissions(),1);assert.equal(s.observations.children,1);assert.equal(s.observations.execute.length,1);
        assert.equal(s.guard.state.launched.has('reviewer'),false);assert.equal(s.guard.state.calls.size,0);
        assert.equal(s.guard.state.lastFailure.reason,'UNBOUND_RESULT');
        assert.equal(s.guard.state.lastFailure.dispatchReserved,false);
        assert.equal(s.guard.state.lastFailure.code,'HELPER_DISPATCH_REFUSED');
      } else {
        assert.equal(reviewer.isError,false);assert.equal(s.admissions(),2);
        assert.equal(s.observations.children,2);assert.equal(s.guard.state.reviewerVerdict,'PASS');
      }
      for(const [i,args] of s.observations.execute.entries()) {
        const role=i===0?'coder':'reviewer',argv=s.observations.argv[i];
        assert.equal(args.agent,role);assert.equal(args.cwd,generation.cfg.cwd);
        assert.deepEqual(args.writeSet,['sum.cjs','sum.test.cjs']);assert.deepEqual(args.evidenceRoots,[]);
        assert.equal(Object.hasOwn(args,'runtime'),false);
        assert.ok(args.task.includes(brief));assert.ok(s.observations.inputs[i].includes(brief));
        assert.ok(s.observations.inputs[i].includes(JSON.stringify({cwd:generation.cfg.cwd,writeSet:['sum.cjs','sum.test.cjs'],evidenceRoots:[]})));
        assert.equal(argv.cwd,generation.cfg.cwd);
        for(const [flag,value] of [['--tools',expected[role].join(',')],['--thinking','high'],['--provider','openai-codex'],['--model',generation.roles[role].model],['--append-system-prompt',generation.roles[role].systemPrompt]])assert.equal(argv.argv[argv.argv.indexOf(flag)+1],value);
        const start=s.observations.events.findIndex(e=>e.type==='tool_execution_start'&&e.toolCallId===(i?'reviewer':'writer'));
        const end=s.observations.events.findIndex(e=>e.type==='tool_execution_end'&&e.toolCallId===(i?'reviewer':'writer'));
        assert.ok(start>=0&&end>start,'real SDK execution ordering retained');
      }
      summaries.push({fixture:s.label,admissions:s.admissions(),...s.observations});
    } finally{s.close();}
  }
  put(path.join(root,'boundary-summary.json'),JSON.stringify({fixtureOnly:true,brief,original:{cwd:generation.cfg.cwd,writeSet:generation.cfg.writeSet,evidenceRoots:generation.cfg.evidenceRoots},summaries},null,2)+'\n');
  console.log('GREEN production preparation/system + host prompt; real SDK reload/create/await-bind, completed inert writer -> canonical reviewer; mutated execute args/argv/brief/tool loadout; independent writeSet:[] refused before admission/spawn with UNBOUND_RESULT; all controlled streams closed.');
  console.log('Fixture-only observations: '+path.join(root,'boundary-summary.json'));
}
main().catch(error=>{process.stderr.write(String(error.stack)+'\n');process.exitCode=1;});
