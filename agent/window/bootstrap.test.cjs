'use strict';
// This controlled SDK inventory proves resource loading, not parity with unavailable
// owner package/skill implementations. No network or extension lifecycle is run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const w = require('./window.cjs');
const { createRuntime } = require('./bootstrap.cjs');
const deps = process.env.PI_WINDOW_FROZEN_DEPS;
async function fixture(fn) {
 const root = await w.checkedDirectory(process.env.PI_WINDOW_TEST_ROOT);
 assert.ok(path.isAbsolute(root) && w.inside(await w.checkedDirectory(w.tempRoot()), root));
 assert.ok(!w.inside(path.resolve(__dirname, '..'), root));
 const base = await fs.mkdtemp(path.join(root, 'inventory-'));
 const agentDir = path.join(base, 'agent'), folder = path.join(base, 'project'), launchDir = path.join(base, 'launch');
 for (const dir of [agentDir, folder, launchDir]) await fs.mkdir(dir);
 const telegramExtension = path.join(base, 'adapter.ts');
 await fs.writeFile(telegramExtension, `export default function(pi) { pi.registerProvider('inventory', {baseUrl:'http://unused.invalid',api:'openai-completions',apiKey:'fixture',models:[{id:'usual',name:'Controlled usual model',reasoning:true,input:['text'],contextWindow:10000,maxTokens:100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}]}); }`);
 const request = {agentDir, folder, launchDir, telegramExtension, label:'inventory', piCli:path.join(deps, '@earendil-works/pi-coding-agent/dist/cli.js')};
 try { await fn(request, base); } finally { await fs.rm(base, {recursive:true,force:true}); }
}
test('production bootstrap loads global and installed-package capabilities, resources and configured model', async () => fixture(async (request, base) => {
 const pkg = path.join(base, 'installed'); await fs.mkdir(pkg);
 await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({name:'controlled-installed', pi:{extensions:['index.ts'],skills:['skill'],prompts:['prompt.md'],themes:['theme.json']}}));
 await fs.writeFile(path.join(pkg, 'index.ts'), `export default function(pi) { pi.registerTool({name:'inventory_tool',label:'Inventory',description:'Inventory',parameters:{type:'object',properties:{}},execute:async()=>({content:[]})}); pi.registerCommand('inventory_command',{description:'Inventory',handler:async()=>{}}); }`);
 await fs.mkdir(path.join(pkg, 'skill'));
 await fs.writeFile(path.join(pkg, 'skill', 'SKILL.md'), '---\nname: inventory-skill\ndescription: Controlled skill\n---\nActual skill body.');
 await fs.writeFile(path.join(pkg, 'prompt.md'), '---\ndescription: Controlled prompt\n---\nActual prompt body.');
 const theme = JSON.parse(await fs.readFile(path.join(deps,'@earendil-works/pi-coding-agent/dist/modes/interactive/theme/dark.json'),'utf8'));
 theme.name = 'inventory-theme'; await fs.writeFile(path.join(pkg,'theme.json'),JSON.stringify(theme));
 await fs.mkdir(path.join(request.agentDir, 'extensions'));
 await fs.writeFile(path.join(request.agentDir,'extensions','global.ts'), `export default function(pi) { pi.registerCommand('global_command',{description:'Global',handler:async()=>{}}); }`);
 await fs.mkdir(path.join(request.folder,'.pi','extensions'),{recursive:true});
 await fs.writeFile(path.join(request.folder,'.pi','extensions','untrusted.ts'),'throw Error("project executed");');
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify({defaultProvider:'inventory',defaultModel:'usual',defaultThinkingLevel:'high',packages:[pkg],sessionDir:path.join(request.folder,'forbidden')}));
 const {runtime} = await createRuntime(request);
 try {
  const loader=runtime.services.resourceLoader, extensions=loader.getExtensions().extensions;
  assert.ok(extensions.some(e=>e.commands.has('inventory_command')), 'installed package command was actually registered');
  assert.ok(extensions.some(e=>e.commands.has('global_command')), 'global command was actually registered');
  assert.ok(extensions.some(e=>e.tools.has('inventory_tool')), 'installed package tool was actually registered');
  assert.deepEqual(loader.getSkills().skills.map(s=>s.name),['inventory-skill']);
  assert.match(await fs.readFile(loader.getSkills().skills[0].filePath,'utf8'),/Actual skill body/);
  assert.deepEqual(loader.getPrompts().prompts.map(s=>s.name),['prompt']);
  assert.equal(loader.getPrompts().prompts[0].content,'Actual prompt body.');
  for (const name of ['read','write','edit','bash','grep','find','ls','inventory_tool','open_window']) assert.ok(runtime.session.getAllTools().some(t=>t.name===name),'runtime tool available: '+name);
  for (const name of ['read','write','edit','bash','inventory_tool','open_window']) assert.ok(runtime.session.getActiveToolNames().includes(name),'runtime tool active: '+name);
  assert.deepEqual(loader.getThemes().themes.map(s=>s.name),['inventory-theme']);
  assert.equal(runtime.session.model.provider,'inventory'); assert.equal(runtime.session.model.id,'usual');
  assert.equal(runtime.session.thinkingLevel,'high');
  assert.equal(extensions.filter(e=>e.commands.has('window')).length,1);
  assert.equal(runtime.session.sessionManager.getHeader().parentSession,undefined);
  assert.ok(w.inside(request.launchDir,runtime.session.sessionManager.getSessionFile()));
  assert.deepEqual(await fs.readdir(request.folder),['.pi']);
 } finally { await runtime.dispose(); }
}));
test('managed npm pins and missing explicit resources refuse without install or discovery fallback', async () => fixture(async request => {
 const pkg = path.join(request.agentDir,'npm','node_modules','controlled-pin'); await fs.mkdir(pkg,{recursive:true});
 await fs.writeFile(path.join(pkg,'package.json'),JSON.stringify({name:'controlled-pin',version:'1.0.0',pi:{extensions:['index.ts']}}));
 await fs.writeFile(path.join(pkg,'index.ts'),'export default function() {}');
 const settings={defaultProvider:'inventory',defaultModel:'usual',packages:['npm:controlled-pin@2.0.0']};
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify(settings));
 await assert.rejects(createRuntime(request),/version unavailable/);
 settings.packages=['npm:controlled-pin@1.0.0'];
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify(settings));
 const {runtime}=await createRuntime(request); await runtime.dispose();
 settings.extensions=['./missing.ts'];
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify(settings));
 await assert.rejects(createRuntime(request),/ENOENT/);
}));
test('declared installed-package resource missing on disk refuses instead of dropping its capability', async () => fixture(async request => {
 const pkg=path.join(request.agentDir,'package');await fs.mkdir(pkg);
 await fs.writeFile(path.join(pkg,'package.json'),JSON.stringify({pi:{extensions:['missing.ts']}}));
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify({defaultProvider:'inventory',defaultModel:'usual',packages:[pkg]}));
 await assert.rejects(async()=>{const {runtime}=await createRuntime(request);await runtime.dispose();},/ENOENT|resource.*unavailable/i);
}));
test('supplied usual settings must not silently discard unavailable required packages', async () => fixture(async request => {
 const input = await w.checkedDirectory(process.env.PI_WINDOW_USUAL_AGENT);
 const settings = JSON.parse(await fs.readFile(path.join(input,'settings-public.json'),'utf8'));
 const inventory = JSON.parse(await fs.readFile(path.join(input,'source-inventory.json'),'utf8'));
 assert.ok(inventory.skills.length > 50 && inventory.extensions.includes('pinen-logo.ts'));
 // Model is controlled here solely to isolate the missing-package refusal.
 await fs.writeFile(path.join(request.agentDir,'settings.json'),JSON.stringify({...settings,defaultProvider:'inventory',defaultModel:'usual'}));
 await assert.rejects(async()=>{const {runtime}=await createRuntime(request);await runtime.dispose();},/required.*package|package.*unavailable/i);
}));
