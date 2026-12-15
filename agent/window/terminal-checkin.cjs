'use strict';
const {createCheckinBoundary}=require('../extensions/agent-scheduler/settle-checkin.cjs');
// Install only on a managed SDK session. No public extension event, prompt, or
// tool entry point. A read-only deadline can never dispatch a native submission.
function bindTerminalCheckin({session,owner,currentSession,register,startedJobWatchAfter,native,record,notifyUnavailable,setTimer=setTimeout,clearTimer=clearTimeout}) {
 // Managed windows may start on the preceding SDK during an upgrade. Keep
 // ordinary scheduling intact; a missing observer cannot promise a check-in.
 if(typeof register !== 'function') return ()=>{};
 let incident,scheduledDecision,releaseBinding,closed=false,refreshQueue=Promise.resolve();
 const retire=()=>{if(closed)return;closed=true;releaseBinding?.();incident?.boundary.close();};
 const notify=async signal=>{
  if(closed || currentSession()!==session || !signal || !['provider-error','settle-error','uncovered-work','refresh-error'].includes(signal.reason)) return;
  const manager=session.sessionManager, runner=session.extensionRunner, generation=runner.participationGeneration;
  const file=session.sessionFile, id=session.sessionId, model=session.model, thinking=session.thinkingLevel, leaf=manager.getLeafId();
  const latest=manager.getBranch().findLast(x=>x.type==='message' && x.message.role==='user');
  if((!latest || !leaf) && signal.reason!=='refresh-error' || !file || !id)return;
  const content=latest?.message.content,text=typeof content==='string'?content:Array.isArray(content)?content.filter(x=>x.type==='text').map(x=>x.text).join('\n'):'';
  const fromInspection=/^\[Agent Scheduler Wake-Up\]\r?\nSchedule: #settle-/.test(text);
  const customFailure=signal.startedByCustomMessage===true && (signal.reason==='provider-error' || signal.reason==='settle-error');
  // A new custom-message run or idle slash command can follow the inspection
  // without adding a user entry. Neither changes the inspection's tool guard.
  const allowed=()=>!fromInspection || customFailure || (signal.reason==='refresh-error' && session.isIdle===true &&
   !session._isEmittingAgentSettled && !session.agent.hasQueuedMessages());
  const isCurrent=()=>allowed() && !closed && currentSession()===session && session.sessionManager===manager && session.extensionRunner===runner &&
   runner.participationGeneration===generation && session.sessionId===id && session.sessionFile===file && manager.getLeafId()===leaf && session.model===model && session.thinkingLevel===thinking;
  if(!isCurrent())return;
  if(signal.reason==='uncovered-work'){
   // Unlike a terminal error this signal is not itself an incident. Unknown
   // eligibility must not displace another boundary or start a fallback timer.
   if(!text.startsWith('[Agent Scheduler Wake-Up]\nSchedule: #sched-'))return;
   if(scheduledDecision?.run===signal.run)return scheduledDecision.promise;
   const row={run:signal.run};scheduledDecision=row;
   row.promise=Promise.resolve().then(async()=>{
    if(!isCurrent())return;
    const status=await native.submitTerminalCheck(owner,session,signal);
    if(!isCurrent() || status!=='accepted')return;
    const receipt=await native.readTerminalCoverage(owner,session,signal.run);
    if(isCurrent() && receipt?.status==='verified')record({key:receipt.id,reason:signal.reason,dueAt:receipt.dueAt,status:'durable'});
   });return row.promise;
  }
  const decide=()=>{
   if(!isCurrent())return;
   if(incident?.run===signal.run)return incident.promise;
   incident?.boundary.close();
   const boundary=createCheckinBoundary({now:Date.now,isCurrent,isIdle:()=>session.isIdle===true && !session.agent.hasQueuedMessages(),record,notifyUnavailable,setTimer,clearTimer,
    ensure:async(_e,{readOnly})=>{
     if(!isCurrent())return {status:'ineligible'};
     const result=readOnly?'unknown':await native.submitTerminalCheck(owner,session,signal);
     if(result==='ineligible' || !isCurrent())return {status:'ineligible'};
     const receipt=await native.readTerminalCoverage(owner,session,signal.run);
     if(!isCurrent())return {status:'ineligible'};
     return receipt ?? {status:result==='not-written'?'not-written':'unknown'};
    }});
   const row={run:signal.run,boundary};incident=row;
   // No work authority is inferred from a host signal; native eligibility is decisive.
   row.promise=boundary.observe({session:file,branch:leaf ?? 'empty',run:signal.run,reason:signal.reason,origin:!customFailure && text.startsWith('[Agent Scheduler Wake-Up]\n')?'scheduled':'ordinary',work:'none',final:true});
   return row.promise;
  };
  if(signal.reason!=='refresh-error')return decide();
  // A second command refusal can arrive while the first is writing. Keep its
  // captured session fence and let native admission coalesce exact requests.
  const decision=refreshQueue.then(decide);
  refreshQueue=decision.catch(()=>{});
  return decision;
 };
 const unregister=register(session,notify,retire);
 try { if(!closed)releaseBinding=native.bindTerminalObserverOwner?.(owner,session,startedJobWatchAfter); }
 catch(e){unregister();throw e;}
 return Object.assign(()=>{try{retire();}finally{unregister();}}, { notify });
}
module.exports={bindTerminalCheckin};
