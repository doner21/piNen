import {operands} from './scratch-png.mjs';

// A transport for an existing, blocking confirmation. This module has no
// command runner, tool registration or authority to originate a request.
const channels=new WeakMap();
export function bindConfirmation(manager,ask){
  if(channels.has(manager))return;
  channels.set(manager,ask);
  return ()=>{if(channels.get(manager)===ask)channels.delete(manager);};
}
export function cleanupCard(command){
  if(!operands(command))return;
  return [{text:`Dangerous command: delete files in this bot’s folder? Exact command: ${command}`,
    options:[{label:'Decline'},{label:'Allow this command once'}]}];
}
export async function ownerConfirm(event,ctx,title,body,timeout,bindFinal){
  const manager=ctx.sessionManager,ask=channels.get(manager);
  const input=event.input,id=event.toolCallId,command=input?.command;
  const original=()=>ctx.ui.confirm(title,body,{timeout});
  if(!ask||!ctx.hasUI||ctx.mode!=='tui'||event.toolName!=='bash'||typeof id!=='string'||!id||timeout!==600000)return original();
  const card=cleanupCard(command);
  const options=input.timeout;
  const exact=()=>Object.keys(input).every(k=>k==='command'||k==='timeout')&&input.timeout===options;
  if(!card||!exact())return original();
  // SDK context exposes the current operation through a getter. A new
  // operation cannot inherit a pending decision even within one turn.
  const operation=ctx.signal,until=performance.now()+timeout;
  let invalid=false;
  const sameOperation=()=>{
    try{if(ctx.signal!==operation||operation?.aborted)invalid=true;}catch{invalid=true;}
    return !invalid;
  };
  if(!sameOperation())return false;
  const current=()=>sameOperation()&&channels.get(manager)===ask&&ctx.sessionManager===manager&&ctx.hasUI&&ctx.mode==='tui'&&
    event.toolName==='bash'&&event.input===input&&exact()&&input.command===command&&event.toolCallId===id&&performance.now()<until;
  let valid=current;
  const request=ask(ctx,card,current,async(signal,live)=>{
    const ok=await ctx.ui.confirm(title,body,{timeout,signal});
    if(live()&&current())return [{kind:'options',indices:[ok===true?1:0]}];
  },command,operation,sameOperation,check=>{valid=check;});
  // No active phone route: leave the original PC interaction intact. Once
  // opened, even an error, expired link or skipped question closes it once.
  if(request===undefined)return original();
  bindFinal?.(valid);
  const answers=await request;
  return valid()&&answers?.length===1&&answers[0]?.kind==='options'&&answers[0].indices?.length===1&&answers[0].indices[0]===1;
}
