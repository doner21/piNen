import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {registerHooks} from 'node:module';import * as transforms from './terminal-outcome.mjs';import offlineSession from '../extensions/tests/fixture-terminal-sdk.cjs';
const sdkRoot=process.env.PI_WINDOW_SDK_ROOT || fileURLToPath(new URL('../runtime/node_modules/@earendil-works/pi-coding-agent',import.meta.url));
const url=n=>pathToFileURL(path.join(sdkRoot,'dist',n)).href;
const patches=new Map([[url('core/agent-session.js'),transforms.withTerminalRun],[url('core/host-work.js'),transforms.withTerminalHost],[url('core/extensions/runner.js'),transforms.withRunnerSettle]]);
const hook=registerHooks({load(spec,ctx,next){const patch=patches.get(spec);return patch?{format:'module',source:patch(fs.readFileSync(fileURLToPath(spec),'utf8')),shortCircuit:true}:next(spec,ctx);}});
let sdk,host;try{sdk=await import(url('index.js'));host=await import(url('core/host-work.js'));}finally{hook.deregister();}
for(const reporterThrows of [false,true])test(`runner-caught settle exception reaches host once; reporter throws=${reporterThrows}`,async()=>{
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'settle-handler-'));let session,unbind,off;
 try{const manager=sdk.SessionManager.create(cwd,path.join(cwd,'sessions'));({session}=await offlineSession(sdkRoot,manager,cwd));
 const events=[],signals=[],first=Error('fixture listener'),second=Error('fixture reporter');
 const ext={path:'fixture',handlers:new Map([['agent_settled',[()=>{events.push('first');throw first;},()=>{events.push('next');}]]]),tools:new Map(),commands:new Map(),shortcuts:new Map(),flags:new Map()};
 session.extensionRunner.extensions.push(ext);off=session.extensionRunner.onError(e=>{events.push('reported');if(reporterThrows)throw second;});unbind=host.registerTerminalObserver(session,e=>signals.push(e));
 await assert.rejects(session.sendUserMessage('Offline settle-handler fixture.'),e=>reporterThrows?e instanceof AggregateError&&e.errors[0]===first&&e.errors[1]===second:e===first);
 assert.deepEqual(events,['first','reported','next']);assert.deepEqual(signals.map(e=>e.reason),['settle-error']);assert.deepEqual(Object.keys(signals[0]).sort(),['reason','run']);assert.equal(session.isIdle,true);
 }finally{unbind?.();off?.();session?.dispose();fs.rmSync(cwd,{recursive:true,force:true});}
});
