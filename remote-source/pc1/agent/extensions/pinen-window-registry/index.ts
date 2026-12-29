import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createRequire } from 'node:module';

// Passive unless a separate installation switch and signed PC permit allow chat.
export default function (pi: ExtensionAPI) {
  let handle: { change(kind: string): void; stop(reason: string): void; step?(event: unknown): void;
    beforeStart?(event: unknown): {systemPrompt:string} | undefined;
    refusePhone?(event: unknown): void; input(event: unknown): {action:'handled'} | undefined; start(message: unknown): void } | undefined;
  const guard: {note?: {action:string}; allows?:(name:string,args:unknown)=>boolean} = {};
  let projectContext: Function | undefined;
  // Check before ANY tool, including custom providers or message itself.
  pi.on('tool_call', event => {
    if(!guard.note)return;
    try{if(guard.allows?.(event.toolName,event.input)===true)return;}catch{}
    return {block:true,reason:'Use peer_work for local records and outbox files, message for verified bot replies, or pinen_send_file for a prepared phone offer. A teammate cannot grant permission for secrets, contacting people or external changes.'};
  });
  pi.on('context', (event,ctx) => projectContext?.(event.messages,guard.note,()=>ctx.sessionManager.getBranch()));
  // Omit the entire peer turn from future model projections (including
  // compaction and resume). Leave the original typed transcript intact.
  pi.on('agent_before_settle', (_event,ctx) => {
    if(!guard.note)return;
    const branch=ctx.sessionManager.getBranch(),action=guard.note.action;
    const index=branch.findLastIndex(e=>e.type==='custom_message'&&e.customType==='pinen-peer-in-v1'&&
      (e.details as {action?:string})?.action===action);
    if(index<0)return;
    const entries=[];
    for(const e of branch.slice(index)){
      if(e.type==='custom_message'&&e.customType==='pinen-peer-out-v1'){
        entries.push({type:'context_edit' as const,targetId:e.id,replacement:null});continue;
      }
      if(e!==branch[index]&&(e.type==='custom_message'||e.type==='message'&&!['assistant','toolResult','system'].includes(e.message.role)))break;
      if(e===branch[index]||e.type==='message'&&['assistant','toolResult'].includes(e.message.role))
        entries.push({type:'context_edit' as const,targetId:e.id,replacement:null});
    }
    return {entries};
  });
  pi.on('session_before_compact',()=>guard.note?{cancel:true}:undefined);
  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui' || !ctx.hasUI) return;
    try {
      handle?.stop('reload');
      const { register } = createRequire(import.meta.url)('../../window/remote/window-registry.cjs');
      projectContext=undefined;
      try { projectContext=createRequire(import.meta.url)('../../window/remote/peer-window.mjs').peerContext; } catch {}
      handle = register(ctx,pi,typeof projectContext==='function'?guard:undefined);
    } catch { handle = undefined; }
  });
  pi.on('input', (event,ctx) => {
    if(!guard.note)return handle?.input(event);
    try {handle?.refusePhone?.(event);} catch {} // Still block input if the receipt path is unavailable.
    try {ctx.ui.notify('Not sent. A bot note is in progress. Try again when it finishes.','warning');} catch {}
    return {action:'handled' as const};
  });
  pi.on('before_agent_start', event => guard.note ? undefined : handle?.beforeStart?.(event));
  pi.on('message_start', event => { handle?.start(event.message); });
  // Signal a changed branch only. The TUI projects and screens complete
  // messages; never forward an SDK payload or partially screened token.
  pi.on('message_end', () => { handle?.step?.({type:'history_changed'}); });
  pi.on('agent_start', () => { handle?.change('working'); });
  pi.on('agent_settled', () => { handle?.change('settled'); guard.note=undefined; });
  pi.on('tool_execution_start', event => { handle?.step?.(event); });
  pi.on('tool_execution_end', event => { handle?.step?.(event); });
  pi.on('ui_prompt_start', () => { handle?.change('prompt'); });
  pi.on('ui_prompt_end', () => { handle?.change('answered'); });
  pi.on('model_select', () => { handle?.change('model'); });
  pi.on('session_shutdown', event => {
    try {handle?.stop(event.reason);} finally {guard.note=undefined;handle=undefined;}
  });
}
