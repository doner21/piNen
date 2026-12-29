// Private preflight and one-use SDK shutdown. No injected input or signals.
import {randomUUID} from 'node:crypto';
import {savedHead,fingerprint,selection} from './saved-session.mjs';
export {savedHead};
import {managedAssociation,managedIdle,peerAssociation} from './managed-association.mjs';
import {listenRetire,counterMs,deadline} from './window-chat-local.mjs';
import {publicIdentity} from './window-chat-tui.mjs';
import {pinFeature} from './feature-switch.mjs';

export function retireWindow({ctx,row,selected,state,ready,recordExit}){
  const marker=pinFeature('lifecycle'),manager=ctx.sessionManager;
  if(!marker||typeof ctx.ui.onTerminalInput!=='function')return;
  const peers=pinFeature('peers');
  const association=()=>peers?.()?peerAssociation(manager,row):managedAssociation(manager,row);
  let active,version=0,offer,done=false,committed=false;
  const invalidate=()=>{version++;offer=null;};
  const stop=()=>{invalidate();const old=active;active=null;old?.close();old?.unsubscribe();};
  function poll(){
    try{
      const watch=!done&&marker()&&selected()&&association();
      if(active&&(watch!==active.watch||!active.current()))stop();
      if(!watch)return;
      if(!active){
        const identity=publicIdentity();if(!identity||watch.origin!==identity.cfg.issuer)return;
        const {bot,generation,base}=watch,address={bot,generation,base};
        const current=()=>{
          try{return !done&&active?.watch===watch&&marker()&&selected()&&identity.current()&&association()===watch;}catch{return false;}
        };
        async function check(q,connected){
          const refuse=reason=>({refusal:reason});
          let blocked='window-busy';
          const schedulerRefused=()=>{blocked='window-scheduler';};
          if(committed)return refuse('already-committed');
          if(managedAssociation(manager,row)!==watch)return refuse('window-history');
          if(q.t==='retire-commit'){
            // Consume even a refused attempt before inspecting asynchronous state.
            const held=offer;offer=null;
            const valid=()=>!!held&&held.version===version&&held.watch===watch&&held.g===q.g&&held.revision===q.revision&&
              q.until<=held.until&&counterMs()<held.end&&current()&&connected()&&state()==='idle';
            if(!held)return refuse('window-offer');
            if(counterMs()>=held.end)return refuse('window-expired');
            if(!valid()||typeof recordExit!=='function')return refuse('window-state');
            if(savedHead(row,manager)!==held.head)return refuse('window-history');
            const idle=await managedIdle(manager,row,watch,valid,schedulerRefused);
            if(!idle)return refuse(blocked);
            if(idle.before!==held.before){
              const prior=JSON.parse(held.before),next=JSON.parse(idle.before);
              return refuse(['turn-changed','serial-changed','host-changed','scheduler-changed','boundary-changed'][prior.findIndex((x,i)=>x!==next[i])]??'window-changed');
            }
            if(!idle.stable())return refuse('window-changed');
            if(savedHead(row,manager)!==held.head)return refuse('window-history');
            const stamp={revision:q.revision,nonce:q.nonce,target:q.target,head:fingerprint(held.head)};
            if(!idle.commit(()=>recordExit(address,stamp)))return refuse('shutdown-guard');
            committed=true;
            return {revision:q.revision,accepted:true};
          }
          if(q.t!=='retire-check')return null;
          invalidate();const v=version;
          const valid=()=>version===v&&current()&&connected()&&state()==='idle';
          if(!valid())return refuse('window-state');
          const head=savedHead(row,manager);if(!head)return refuse('window-history');
          const idle=await managedIdle(manager,row,watch,valid,schedulerRefused);
          if(!idle)return refuse(blocked);
          if(!idle.stable())return refuse('window-changed');
          if(savedHead(row,manager)!==head)return refuse('window-history');
          if(!idle.stable())return refuse('window-changed');
          const revision=randomUUID();
          offer={revision,head,version:v,watch,before:idle.before,g:q.g,until:q.until,end:deadline(q)};
          return {revision,selection:selection(row),head:fingerprint(head)};
        }
        const unsubscribe=ctx.ui.onTerminalInput(()=>{invalidate();});
        if(typeof unsubscribe!=='function')return;
        active={watch,address,current,unsubscribe,close:()=>{},bound:false};
        active.close=listenRetire({...row,watch:address},{...identity.cfg,permitKey:identity.permitKey},current,check,()=>{
          if(current()){active.bound=true;ready();}
        });
      }
      return active.bound?active.address:undefined;
    }catch{stop();}
  }
  return {poll,invalidate,stop(){done=true;stop();}};
}
