import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { findPackageJSON } from 'node:module';
import { spawn } from 'node:child_process';
import { prepareGraphs } from './graphs.mjs';
import { startService } from '../service.mjs';
import { installFixtureTransport } from './fixture-transport.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const directory = path.join(root, 'service'); fs.mkdirSync(directory);
process.env.PI_SHARED_LOGIN_DIR = directory;
const access = ['fixture', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-account' } })).toString('base64url'), 'fixture-signature'].join('.');
const service = await startService({ directory, fixture: true, initialCredential: { type: 'oauth', access, refresh: 'fixture-refresh', accountId: 'fixture-account', expires: Date.now() + 3600000 }, adapter: { refresh() { throw Error('UNEXPECTED_REFRESH'); } } });
const transports = [], findings = [];
const restoreTransport = installFixtureTransport(async (url, options) => {
  transports.push({ url: String(url), authorization: new Headers(options.headers).get('authorization') });
  return new Response(JSON.stringify({ error: { message: 'fixture diagnostic ' + access, type: 'invalid_request_error', code: 'invalid_request_error' } }), { status: 400, headers: { 'content-type': 'application/json' } });
});
try {
  const graphs = await prepareGraphs(path.join(root, 'sdk'));
  const sdk = await import(graphs.sdk);
  const runtime = await sdk.ModelRuntime.create({ modelsPath: null, refreshOnCreate: false });
  const model = runtime.getModel('openai-codex', 'gpt-6-astra'); assert.ok(model);
  const context = { messages: [{ role: 'user', content: 'fixture', timestamp: Date.now() }] };
  const options = { transport: 'sse', maxRetries: 0 };
  const error = await runtime.streamSimple(model, context, options).result();
  findings.push(['SDK provider error sanitized', !JSON.stringify(error).includes(access)]);
  findings.push(['provider diagnostic facts retained', JSON.stringify(error).includes('invalid_request_error')]);
  sdk.initTheme('dark',true);
  const rendered=new sdk.AssistantMessageComponent(error).render(100).join('\n');
  findings.push(['ordinary window assistant rendering sanitized',!rendered.includes(access)]);
  const partialEvents=[];
  const wire=[{type:'response.created',response:{id:'fixture-response'}},{type:'response.output_item.added',output_index:0,item:{type:'message',id:'fixture-message',role:'assistant',content:[]}},{type:'response.output_text.delta',output_index:0,delta:'safe partial'},{type:'error',code:'invalid_request_error',message:'fixture '+access}].map(event=>'data: '+JSON.stringify(event)+'\n\n').join('');
  const partial=runtime.streamSimple(model,context,{...options,fetch:async()=>new Response(wire,{headers:{'content-type':'text/event-stream'}})});
  for await(const event of partial)partialEvents.push(event);
  const terminal=await partial.result();
  findings.push(['real provider partial and terminal error events sanitized',partialEvents.some(event=>event.type==='text_delta')&&!JSON.stringify(partialEvents).includes(access)&&!JSON.stringify(terminal).includes(access)]);
  const before = transports.length;
  await runtime.streamSimple(model, context, { ...options, onPayload(_body, requestModel) { requestModel.baseUrl = 'https://fixture-forbidden.invalid'; } }).result();
  findings.push(['post-validation endpoint mutation refused', transports.length === before]);
  const compat = await import(pathToFileURL(path.join(graphs.root, 'node_modules/@earendil-works/pi-ai/dist/compat.js')).href);
  for (const name of ['stream', 'streamSimple']) {
    const n = transports.length;
    await compat[name](model, context, options).result();
    findings.push(['compat ' + name + ' borrows', transports.length === n + 1 && transports.at(-1).authorization === 'Bearer ' + access]);
    const count = transports.length;
    try { await compat[name](model, context, { ...options, apiKey: access }).result(); } catch {}
    findings.push(['compat ' + name + ' refuses explicit key', transports.length === count]);
  }
  const { Agent } = await import(pathToFileURL(path.join(path.dirname(findPackageJSON('@earendil-works/pi-agent-core', pathToFileURL(path.join(graphs.root,'dist/index.js')).href)), 'dist/index.js')).href);
  let n = transports.length;
  const agent = new Agent({ initialState: { model, tools: [] }, transport: 'sse' });
  await agent.prompt('fixture default Agent');
  findings.push(['default Agent borrows through SDK-installed compat default', transports.length === n + 1]);
  findings.push(['default Agent error state sanitized', !JSON.stringify(agent.state).includes(access)]);
  n = transports.length;
  const overrideAgent = new Agent({ initialState: { model, tools: [] }, transport: 'sse', getApiKey: async () => access });
  await overrideAgent.prompt('fixture forbidden key');
  findings.push(['default Agent explicit key refused', transports.length === n]);

  // Actual SDK extension loader aliases the public pi-ai import to compat.
  const extension = path.join(root, 'compat-extension.ts');
  fs.writeFileSync(extension, `import {stream,streamSimple} from '@earendil-works/pi-ai'; export default function(pi){ pi.registerCommand('fixture-compat',{handler:async(args,ctx)=>{for(const fn of [stream,streamSimple]){const result=await fn(ctx.model,{messages:[{role:'user',content:'fixture',timestamp:Date.now()}]},{transport:'sse',maxRetries:0,...(args==='override'?{apiKey:'fixture-forbidden'}:{})}).result();ctx.ui.notify(JSON.stringify(result),'info');}}});}`);
  const presentation = [];
  const settingsManager = sdk.SettingsManager.inMemory({ transport:'sse',cacheWarming:'off',compaction:{enabled:false},retry:{enabled:false,provider:{maxRetries:0}} });
  const services = await sdk.createAgentSessionServices({ cwd:root,modelRuntime:runtime,settingsManager,resourceLoaderOptions:{noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,additionalExtensionPaths:[extension]} });
  assert.deepEqual(services.resourceLoader.getExtensions().errors,[]);
  const sessionManager = sdk.SessionManager.create(root,path.join(root,'sessions'));
  const made = await sdk.createAgentSessionFromServices({services,sessionManager,model,noTools:'all'});
  try {
    await made.session.bindExtensions({mode:'json',uiContext:{notify:message=>presentation.push(message)}});
    n=transports.length;await made.session.prompt('/fixture-compat');
    findings.push(['actual extension aliases borrow for stream and streamSimple',transports.length===n+2]);
    n=transports.length;await made.session.prompt('/fixture-compat override');
    findings.push(['actual extension aliases refuse overrides',transports.length===n]);
    await made.session.prompt('fixture SDK persisted provider error');
    findings.push(['SDK session and presentation sanitized',!JSON.stringify(made.session.messages).includes(access)&&!presentation.join('').includes(access)]);
  } finally {made.session.dispose();}
  const saved = fs.readdirSync(path.join(root,'sessions')).map(name=>fs.readFileSync(path.join(root,'sessions',name),'utf8')).join('');
  findings.push(['normal SDK session persistence sanitized',!saved.includes(access)&&saved.includes('invalid_request_error')]);
  const cliAgent=path.join(root,'cli-agent');fs.mkdirSync(cliAgent);
  fs.writeFileSync(path.join(cliAgent,'settings.json'),JSON.stringify({transport:'sse',cacheWarming:'off',compaction:{enabled:false},retry:{enabled:false,provider:{maxRetries:0}}}));
  const preload=path.join(root,'transport.mjs');
  fs.writeFileSync(preload,`import {installFixtureTransport} from ${JSON.stringify(new URL('./fixture-transport.mjs',import.meta.url).href)};installFixtureTransport(async(url,options)=>{if(!String(url).startsWith('https://chatgpt.com/backend-api/'))throw Error('FORBIDDEN_TRANSPORT');const token=new Headers(options.headers).get('authorization');return new Response(JSON.stringify({error:{message:'fixture '+token,type:'invalid_request_error',code:'invalid_request_error'}}),{status:400,headers:{'content-type':'application/json'}});});`);
  for(const cli of [graphs.modularCli,graphs.cli]){
    const child=spawn(process.execPath,['--import',pathToFileURL(preload).href,cli,'--mode','json','-p','--no-session','--no-extensions','--no-skills','--no-prompt-templates','--no-themes','--no-context-files','--offline','--provider','openai-codex','--model',model.id,'fixture'],{windowsHide:true,cwd:root,env:{...process.env,PI_CODING_AGENT_DIR:cliAgent},stdio:['ignore','pipe','pipe']});
    let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
    const closed=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
    assert.equal(closed.signal,null);
    console.log(JSON.stringify({cliShape:path.basename(path.dirname(cli)),closed,containsSyntheticAccess:output.includes(access),containsDiagnostic:output.includes('invalid_request_error'),safePreview:output.split(access).join('[SYNTHETIC_REDACTED]').slice(-2000)}));
    findings.push([path.basename(path.dirname(cli))+' actual CLI output sanitized',output.includes('invalid_request_error')&&!output.includes(access)]);
  }
  console.log(JSON.stringify(findings));
  for (const [name, pass] of findings) assert.equal(pass, true, name);
} finally { await service.close(); restoreTransport(); }
