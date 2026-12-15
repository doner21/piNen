import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {withSettleCleanup} from './settle-cleanup.mjs';
const root=process.env.PI_WINDOW_SDK_ROOT || fileURLToPath(new URL('../runtime/node_modules/@earendil-works/pi-coding-agent',import.meta.url));
const url=pathToFileURL(path.join(root,'dist/core/agent-session.js')).href;
// The isolated test process imports one candidate module from memory. Leave disk and the running SDK untouched.
test('settle exceptions remain visible without stranding independent deferred actions or idle waiters',async()=>{
 const baseline=await import(url);
 const source=fs.readFileSync(fileURLToPath(url),'utf8');assert.throws(()=>withSettleCleanup(source+'\n'),/Unknown/);
 const target=url+'?settle-cleanup-fixture';
 const hook=registerHooks({load(spec,ctx,next){return spec===target?{format:'module',source:withSettleCleanup(source),shortCircuit:true}:next(spec,ctx);}});
 let candidate;try{candidate=await import(target);}finally{hook.deregister();}
 const first=new Error('fixture settle listener'),second=new Error('fixture deferred action');
 function scenario(){const calls=[];const session={_isAgentRunActive:true,_extensionRunner:{async emit(){calls.push('listener');throw first;}},_emit(){calls.push('notify');},
 _deferredSettledActions:[async()=>{calls.push('action1');throw second;},async()=>{calls.push('action2');}],_resolveIdleWaitIfIdle(){calls.push('idle');}};return {session,calls};}
 const before=scenario();await assert.rejects(baseline.AgentSession.prototype._emitAgentSettled.call(before.session),err=>err===first);assert.deepEqual(before.calls,['listener']);
 const after=scenario();await assert.rejects(candidate.AgentSession.prototype._emitAgentSettled.call(after.session),err=>err instanceof AggregateError&&err.cause===first&&err.errors.length===2&&err.errors[1]===second);
 assert.deepEqual(after.calls,['listener','notify','action1','action2','idle']);assert.equal(after.session._deferredSettledActions.length,0);assert.equal(after.session._isEmittingAgentSettled,false);assert.equal(after.session._isAgentRunActive,false);
});
