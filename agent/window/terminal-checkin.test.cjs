'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {bindTerminalCheckin}=require('./terminal-checkin.cjs');
test('preceding SDK without the terminal observer keeps managed startup usable',()=>{
 const close=bindTerminalCheckin({session:{},register:undefined});assert.equal(typeof close,'function');close();
});
function fixture(result,verified){const owner={},s={extensionRunner:{participationGeneration:1},sessionManager:{getLeafId:()=> 'u',getBranch:()=>[{id:'u',type:'message',message:{role:'user',content:'fixture'}}]},sessionId:'s',sessionFile:'fixture.jsonl',model:{},thinkingLevel:'high',isIdle:true,agent:{hasQueuedMessages:()=>false}};
 let report,submits=0,reads=0;const log=[],notices=[],timers=[];
 const close=bindTerminalCheckin({session:s,owner,currentSession:()=>s,register:(subject,f)=>{assert.equal(subject,s);report=f;return ()=>{};},native:{async submitTerminalCheck(o,w){assert.equal(o,owner);assert.equal(w,s);submits++;return result;},async readTerminalCoverage(){reads++;return verified?{status:'verified',id:'settle-1-ab0123',dueAt:Date.now()+250000}:undefined;}},record:r=>log.push(r),notifyUnavailable:n=>notices.push(n),setTimer:f=>{timers.push(f);return f;},clearTimer:()=>{}});
 return {close,run:()=>report({run:'run-1',reason:'provider-error'}),log,notices,timers,counts:()=>[submits,reads]};}
test('managed callback requires independent readback; duplicate signal joins one decision',async()=>{const f=fixture('accepted',true);await Promise.all([f.run(),f.run()]);assert.deepEqual(f.counts(),[1,1]);assert.equal(f.log[0].status,'durable');assert.equal(f.timers.length,0);f.close();});
test('ack without receipt and uncertain submission allow only readback at deadline',async()=>{for(const r of ['accepted','unknown']){const f=fixture(r,false);await f.run();assert.equal(f.log[0].status,'temporary');await f.timers[0]();await f.timers[0]();assert.deepEqual(f.counts(),[1,2]);assert.equal(f.notices.length,1);f.close();}});
test('ineligible notification cannot arm even a temporary timer',async()=>{const f=fixture('ineligible',false);await f.run();assert.deepEqual(f.counts(),[1,0]);assert.equal(f.log.length+f.timers.length,0);f.close();});
