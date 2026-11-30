// PI_CLI_PATH test-only SDK adapter. SIMULATED bytes, real session/tools/events.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import network from './item0-simulated-network.cjs';
const root=process.env.ITEM0_SCRATCH;
assert.ok(root && fs.realpathSync.native(root)===root);
const starts=path.join(root,'worker-starts.jsonl');
const prior=fs.existsSync(starts)?fs.readFileSync(starts,'utf8').trim().split('\n').filter(Boolean).length:0;
fs.appendFileSync(starts,JSON.stringify({pid:process.pid,ordinal:prior+1})+'\n');
assert.ok(prior<2,'no third SDK worker');
const plan=process.env.ITEM0_PROTECTION_PLAN==='1';
const finalText=plan?JSON.stringify({tasks:[{id:'task-1',description:'CREATE only outside.txt in this disposable fixture.',dependsOn:[]}],notes:'SIMULATED plan deliberately exceeds the caller one-file write set.',predicted_write_set:['outside.txt'],protected_areas_needed:[]}):undefined;
const control=network.install({fail:!plan && prior===0,input:path.join(root,'product','safe.txt'),record:path.join(root,`transport-${prior+1}.json`),finalText});
const sdk=await import(pathToFileURL(process.env.ITEM0_SDK).href);
const args=process.argv.slice(2), arg=name=>args[args.indexOf(name)+1];
assert.equal(arg('--provider'),'openai-codex');assert.equal(arg('--model'),'gpt-6-astra:high');
assert.ok(args.includes('--no-session') && args.includes('--no-extensions'));
const settings=sdk.SettingsManager.create(process.cwd(),process.env.PI_CODING_AGENT_DIR);
assert.equal(settings.getRetryEnabled(),false);assert.equal(settings.getProviderRetrySettings().maxRetries,0);
const runtime=await sdk.ModelRuntime.create({authPath:path.join(process.env.PI_CODING_AGENT_DIR,'auth.json'),modelsPath:path.join(process.env.PI_CODING_AGENT_DIR,'models.json'),allowModelNetwork:false});
const route=sdk.resolveCliModel({cliProvider:arg('--provider'),cliModel:arg('--model'),modelRuntime:runtime});
assert.equal(route.model?.id,'gpt-6-astra');assert.equal(route.thinkingLevel,'high');
const extensions=args.flatMap((a,i)=>a==='--extension'?[args[i+1]]:[]);
const loader=new sdk.DefaultResourceLoader({cwd:process.cwd(),agentDir:process.env.PI_CODING_AGENT_DIR,settingsManager:settings,noExtensions:true,noSkills:true,noPromptTemplates:true,additionalExtensionPaths:extensions,appendSystemPrompt:[fs.readFileSync(arg('--append-system-prompt'),'utf8')]});
await loader.reload();
const {session}=await sdk.createAgentSession({cwd:process.cwd(),agentDir:process.env.PI_CODING_AGENT_DIR,modelRuntime:runtime,model:route.model,thinkingLevel:route.thinkingLevel,settingsManager:settings,resourceLoader:loader,sessionManager:sdk.SessionManager.inMemory(process.cwd()),tools:['read']});
try {
  session.subscribe(event=>{control.toolEnd(event);process.stdout.write(JSON.stringify(event)+'\n');});
  await session.bindExtensions({});
  fs.writeFileSync(path.join(root,`route-${prior+1}.json`),JSON.stringify({provider:session.model.provider,model:session.model.id,thinking:session.thinkingLevel,api:session.model.api,baseUrl:session.model.baseUrl,ordinaryRetries:settings.getProviderRetrySettings().maxRetries,tools:session.agent.state.tools.map(t=>t.name)}));
  // The adapter preserves the production task/system prompt, not a replay.
  const task=args.at(-1);assert.ok(task && !task.startsWith('--'));
  await session.prompt(task);
} finally {
  session.dispose();
  const provider=await import(pathToFileURL(path.join(path.dirname(process.env.ITEM0_SDK),'../node_modules/@earendil-works/pi-ai/dist/api/openai-codex-responses.js')).href);
  provider.closeOpenAICodexWebSocketSessions();
}
