import { commandInput, modelChoice, MODEL_PAGE_SIZE } from './web/phone-command-wire.mjs';
import { redact } from './redact.mjs';

// Keep an admitted operation exclusive even if Remote is toggled off and on
// while Pi is still finishing it. Neither a lost receipt nor reconnect retries it.
const running = new WeakSet();
// Exact built-in provider/model pairs. Editing this list is a PC release change.
const allowedModels = new Set(['gpt-6.3-astra','gpt-6.2-sol','gpt-6-astra','gpt-6.1-sol']);

// The dedicated launch loads no other extensions. Its top-level turns all
// cross before_agent_start, and retries/follow-ups stay within that turn until
// agent_settled. Do not install this guard on hosts with other turn entry points.
export function guardPromptOnlyCommands(pi) {
  let switching, starting = false, ambiguous = false;
  pi.on('before_agent_start',async ()=>{
    while (switching) await switching;
    // If preflights overlapped, settlement no longer proves that no other
    // preflight passed this hook. Fail closed for phone slash commands.
    if (starting) ambiguous = true;
    starting = true;
  });
  pi.on('agent_settled',()=>{ starting = false; });
  const idle = ctx => !switching && !starting && !ambiguous && ctx.isIdle() === true;
  const setModel = typeof pi.setModel === 'function' ? async (model,ctx) => {
    if (!idle(ctx)) return false;
    const {promise,resolve} = Promise.withResolvers();
    switching = promise;
    try { return await pi.setModel(model); }
    finally { switching = undefined; resolve(); }
  } : undefined;
  return {idle,setModel};
}

export function phoneCommands(pi,ctx,{idle,setModel,compact} = {}) {
  // Only advertise mutations the host can serialize with Pi turn admission.
  const canModel = typeof setModel === 'function' && typeof ctx.modelRegistry?.getAvailable === 'function';
  const canCompact = typeof compact === 'function' && typeof idle === 'function';
  const canStats = typeof ctx.sessionManager?.getEntries === 'function';
  const choices = () => {
    const models = new Map();
    for (const model of canModel ? ctx.modelRegistry.getAvailable() : []) {
      const choice = {provider:model.provider,model:model.id};
      if (choice.provider === 'openai-codex' && allowedModels.has(choice.model) && modelChoice(choice) &&
          Object.values(choice).every(s=>redact(s) === s)) models.set(JSON.stringify(choice),{choice,model});
    }
    return models;
  };
  const bind = (name,run) => async () => {
    running.add(pi);
    try { return {name,ok:true,...await run()}; }
    catch { return {name,ok:false}; } // No errors, paths, prompts or summaries on the wire.
    finally { running.delete(pi); }
  };
  return Object.freeze({
    busy:()=>running.has(pi),
    catalog(page) {
      if (page === null) return [
        ...(choices().size ? [{name:'/model',description:'Switch this session to an available model'}] : []),
        ...(canCompact ? [{name:'/compact',description:'Summarize older conversation to free context'}] : []),
        ...(canStats ? [{name:'/session',description:"Show this chat's message and tool counts"}] : []),
      ];
      const models = [...choices().values()];
      const from = page * MODEL_PAGE_SIZE;
      return {models:models.slice(from,from+MODEL_PAGE_SIZE).map(x=>x.choice),more:page < 65535 && models.length > from+MODEL_PAGE_SIZE};
    },
    prepare(command) {
      if (running.has(pi) || !commandInput(command)) return;
      const {name,provider,model} = command;
      if (name === '/model' && canModel && (!idle || idle(ctx))) {
        const selected = choices().get(JSON.stringify({provider,model}));
        if (selected) return bind(name,async ()=>{ if (!await setModel(selected.model,ctx)) throw new Error(); });
      } else if (name === '/compact' && canCompact && idle(ctx)) {
        return bind(name,async ()=>{
          try { if (!await compact(ctx)) throw new Error(); }
          catch (error) {
            // This SDK has no structured refusal code. Map only its exact
            // preparation errors; never forward exceptions or SDK text.
            if (error instanceof Error) {
              if (error.message === 'Nothing to compact (session too small)') return {ok:false,reason:'too-short'};
              if (error.message === 'Already compacted') return {ok:false,reason:'already-compacted'};
            }
            throw error;
          }
        });
      } else if (name === '/session' && canStats && (!idle || idle(ctx))) {
        return bind(name,()=>{
          const stats = {users:0,assistants:0,toolCalls:0,toolResults:0,total:0};
          for (const entry of ctx.sessionManager.getEntries()) {
            if (entry.type !== 'message') continue;
            stats.total++;
            const message = entry.message;
            if (message.role === 'user') stats.users++;
            else if (message.role === 'toolResult') stats.toolResults++;
            else if (message.role === 'assistant') {
              stats.assistants++;
              if (Array.isArray(message.content)) stats.toolCalls += message.content.filter(c=>c.type === 'toolCall').length;
            }
          }
          return stats;
        });
      }
    },
  });
}
