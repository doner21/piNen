import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {registerHooks} from 'node:module';
import {withTerminalRun,withTerminalHost} from './terminal-outcome.mjs';
const root=process.env.PI_WINDOW_SDK_ROOT || fileURLToPath(new URL('../runtime/node_modules/@earendil-works/pi-coding-agent',import.meta.url));
const url=name=>pathToFileURL(path.join(root,'dist/core',name)).href, host=url('host-work.js'), session=url('agent-session.js');
const hook=registerHooks({load(spec,ctx,next){const transform=spec===host?withTerminalHost:spec===session?withTerminalRun:null;return transform?{format:'module',source:transform(fs.readFileSync(fileURLToPath(spec),'utf8')),shortCircuit:true}:next(spec,ctx);}});
const {registerTerminalObserver}=await import(host), {AgentSession}=await import(session);hook.deregister();
function fixture(reasons,{flushError,settleError,drift,queue=false,reportError}={}) {
 const calls=[],updates=[];let i=0;const runner={participationGeneration:1,assertActive(){}};
 const s={extensionRunner:runner,sessionId:'fixture',sessionFile:'fixture-file',model:{id:'offline'},thinkingLevel:'high',sessionManager:{getLeafId:()=> 'anchor',getBranch:()=>[{id:'anchor'}]},
 agent:{async prompt(){s._lastAssistantMessage={stopReason:reasons[i]};},async continue(){s._lastAssistantMessage={stopReason:reasons[++i]};},hasQueuedMessages:()=>queue},
 async _handlePostAgentRun(){calls.push('post');return i<reasons.length-1;},async _runBeforeSettleBoundary(){return false;},
 _flushPendingBashMessages(){calls.push('bash');if(flushError)throw flushError;},_flushPendingCustomMessages(){calls.push('custom');},async _emitAgentSettled(){calls.push('settled');if(drift)runner.participationGeneration++;if(settleError)throw settleError;}};
 registerTerminalObserver(s,e=>{updates.push({...e});calls.push('observed');if(reportError)throw reportError;});
 return {run:()=>AgentSession.prototype._runAgentPrompt.call(s,[]),calls,updates};
}
test('post-run loop reports only a final error, never intermediate retry, success, abort, queued work or changed generation',async()=>{
 for(const [stops,opts,expected] of [[['error','stop'],{},[]],[['error','error'],{},['provider-error']],[['aborted'],{},[]],[['error'],{queue:true},[]],[['error'],{drift:true},[]]]){
 const f=fixture(stops,opts);await f.run();assert.deepEqual(f.updates.map(e=>e.reason),expected);if(expected.length){assert.deepEqual(Object.keys(f.updates[0]).sort(),['reason','run']);assert.equal(f.calls.at(-1),'observed');assert.match(f.updates[0].run,/^[a-f0-9-]{36}$/);}}
});
test('flush and settle failures survive a failing host observer and produce only one redacted notice',async()=>{const a=Error('flush'),b=Error('settle');const f=fixture(['stop'],{flushError:a,settleError:b,reportError:Error('observer')});await assert.rejects(f.run(),e=>e.cause===a&&e.errors[1]===b);assert.deepEqual(f.calls,['post','bash','custom','settled','observed']);assert.deepEqual(f.updates.map(e=>e.reason),['settle-error']);});
