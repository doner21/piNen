'use strict';
const {createHash} = require('node:crypto');
const FIVE_MINUTES = 300000;
// Private host boundary, one instance per admitted run. The adapter must
// atomically check ownership and reuse/insert under the scheduler lock, then
// read back and prove arming. This module never sends a prompt or repeats work.
function createCheckinBoundary({now, isCurrent, isIdle, ensure, record, setTimer, clearTimer, notifyUnavailable=()=>{}}) {
 let closed=false, receipt, pendingTimer;
 function current(e) {try{return !closed && isCurrent(e)===true;}catch{return false;}}
 function observe(input) {
  if (!input || input.final!==true || !['ordinary','scheduled'].includes(input.origin) ||
      !['active','provisional','none'].includes(input.work) || !['provider-error','settle-error','uncovered-work','refresh-error'].includes(input.reason) ||
      input.reason==='uncovered-work' && (input.origin!=='scheduled' || input.work==='none') ||
      ![input.session,input.branch,input.run].every(v=>typeof v==='string'&&v.length>0&&v.length<=4096)) return;
  const e=Object.freeze({session:input.session,branch:input.branch,run:input.run,reason:input.reason,origin:input.origin,work:input.work,final:true});
  if (!current(e)) return;
  const key=createHash('sha256').update(JSON.stringify([e.session,e.branch,e.run])).digest('hex');
  if (receipt) return receipt.key===key ? receipt.promise : undefined;
  const dueAt=now()+FIVE_MINUTES;
  // Publish the reservation before invoking any async or re-entrant host hook.
  const promise=Promise.resolve().then(async()=>{
   if (!current(e)) return;
   let result;
   try {result=await ensure(e,{key,dueAt,readOnly:false});} catch { /* Unknown commit. Never resubmit. */ }
   if (!current(e)) return;
   let status='unavailable';
   if(result?.status==='verified') status='durable';
   else if(result?.status!=='ineligible') {
    let fired=false;
    const fire=async()=>{
     if(fired)return; fired=true;pendingTimer=undefined;
     // Unknown, busy or revoked sessions cannot receive even a fallback admission.
     try {if(!current(e) || isIdle?.(e)!==true)return;} catch{return;}
     try {
      // Only an explicitly proven non-write permits fresh guarded admission;
      // uncertain publication permits observation alone, even at deadline.
      const again=await ensure(e,{key,dueAt,readOnly:result?.status!=='not-written'});
      if(again?.status==='verified' || again?.status==='ineligible')return;
     }catch{/* Notify locally without formatting storage/provider error text. */}
     try {if(current(e) && isIdle(e)===true)notifyUnavailable({key,dueAt});} catch{/* No repeat after an uncertain local notification. */}
    };
    try {pendingTimer=setTimer(fire,Math.max(0,dueAt-now()));status='temporary';}catch{/* Not booked. */}
   }else return;
   record({key,reason:e.reason,dueAt,status});
  });
  receipt={key,promise};return promise;
 }
 function close(){closed=true;if(pendingTimer!==undefined)clearTimer(pendingTimer);pendingTimer=undefined;}
 return Object.freeze({observe,close});
}
module.exports={createCheckinBoundary};
