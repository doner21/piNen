import { basenameLabel, fileTool, MAX_TEXT, programLabel, shellTool, tool } from './web/display.mjs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { redact, redactDraft, sensitivePathPart } from './redact.mjs';
import { finishDetails, finishOwnerShell, ownerMessage, ownerReply, startDetails } from './tool-details.mjs';
const matchKey=randomBytes(32);
const textProof=raw=>createHmac('sha256',matchKey).update(raw,'utf16le').digest('base64url');

// Read only visible text; never read thinking, tool-call arguments in model
// messages, context, user_bash, or provider events.
function visible(m, screen = redact, limit=MAX_TEXT) {
  if (m.role === 'user' && typeof m.content === 'string') return { text: screen(m.content), hasText: true };
  if (!Array.isArray(m.content)) return { text: null, hasText: true };
  let raw = '';
  let hasText = false;
  let boundary = false;
  let unclear = false;
  for (const block of m.content) {
    if (block?.type !== 'text') {
      if (hasText) boundary = true;
      if (m.role === 'user') unclear = true; // Includes image/attachment prompts.
      if (m.role === 'assistant' && !['toolCall', 'thinking'].includes(block?.type)) unclear = true;
      continue;
    }
    hasText = true;
    const text = block.text;
    if (boundary || typeof text !== 'string') return { text: null, hasText };
    if(raw.length+text.length>limit){
      if(limit===MAX_TEXT)return {text:null,hasText};
      raw+=text.slice(0,Math.max(0,limit+1-raw.length));
    }else raw+=text;
  }
  return { text: unclear ? null : screen(raw), hasText: hasText || (unclear && m.role === 'user') };
}

// Preserve the wire limits and the separate owner-only storage lane. Split
// by Unicode scalar only after screening. First record replaces the draft.
export function replyParts(text){
  if(Buffer.byteLength(text)<=MAX_TEXT)return [text];
  const parts=[];let part='',size=0;
  for(const ch of text){
    const width=Buffer.byteLength(ch);
    if(size+width>MAX_TEXT){parts.push(part);part='';size=0;}
    part+=ch;size+=width;
  }
  parts.push(part);return parts;
}

// Legacy summaries only consider the basename and never inspect file payloads.
const sensitiveName = /(?:^|[-_])(?:id|rsa)(?:[-_]|\.)/i;
function safeName(path) {
  if (typeof path !== 'string' || path.length > 4096 || /[\x00-\x1f\x7f]/.test(path) ||
      path.startsWith('\\\\?') || path.startsWith('\\\\.') || path.replace(/^[a-z]:[\\/]/i, '').includes(':')) return;
  const name = path.split(/[\\/]/).at(-1);
  if (basenameLabel(name) && !sensitiveName.test(name) && !sensitivePathPart(name) && redact(name) === name) return name;
}

function shellStep(command) {
  // A shell line is never display text. Inspect only its first plain word and
  // publish it only when it is exactly one of the fixed names in the schema.
  const first = typeof command === 'string' && /^[ \t]*([a-z][a-z0-9-]{0,15})(?=[ \t]|(?![\s\S]))/.exec(command)?.[1];
  return programLabel(first) ? { kind: 'shell', program: first } : { kind: 'shell' };
}

export function conversation(deliver, { preview, managed = false, ownerShell = false, initiallyActive = false, now = () => performance.now(), nextId = randomUUID,
  schedule = setTimeout, cancel = clearTimeout } = {}) {
  // Managed message text may include normal paths; tool fields keep their own stricter projection.
  const screenOptions = managed ? { withholdRepeats:true, preservePaths:true } : undefined;
  const screen = raw => redact(raw, screenOptions);
  const screenDraft = raw => redactDraft(raw, screenOptions);
  let active = initiallyActive;
  let waits = 0;
  let last;
  let pending = [];
  const known = new Set();
  const remember=rows=>{
    for(const row of rows)if(known.size<256)known.add(row);
  };
  function preferred(message){
    if(!ownerShell)return null;
    const reply=message.role==='assistant';
    const {text:raw}=visible(message,x=>x,reply?Number.MAX_SAFE_INTEGER:65_536);
    if(!raw)return null;
    const shown=reply?ownerReply(raw,known):ownerMessage(raw,known);
    remember(shown.fingerprints);
    return shown.text;
  }
  function shared(text){
    if(!ownerShell||!text)return text;
    const screened=ownerMessage(text,known).text;
    // Do not leave a known credential in the common projection when the
    // owner copy masked it. Do not use the owner's display clipping there.
    if(screened?.includes('•••')&&screened!==text)return screened;
    return text;
  }
  const ownerProjection=(text,preferred)=>preferred&&preferred!==text?{ownerShell:{text:preferred}}:{};
  const files = new Map(); // At most 64 call IDs; entries contain screened fields only.
  let draft;
  let stopped = false;
  // Only screened reply records may wait behind the adapter's ACK window.
  // A declined record consumed no sequence number. Retain the unsent tail,
  // not the raw message; never carry it across a capture stop.
  let tail=[];
  function drain(){
    while(!stopped&&tail.length){
      if(deliver(tail[0])===false)return false;
      tail.shift();
    }
    return !stopped;
  }
  const publish=row=>drain()?deliver(row):false;
  let draftTimer;
  const discard = (id) => id && preview?.({ kind: 'discard', id });
  function cancelDraftTimer() {
    if (draftTimer !== undefined) cancel(draftTimer);
    draftTimer = undefined;
  }
  function flushPreview() {
    cancelDraftTimer();
    const row = draft;
    if (stopped || !row || row.done || row.pending === undefined) return;
    const text = row.pending;
    if (text === row.text || (!text && !row.text)) { row.pending = undefined; return; }
    // A new snapshot can invalidate part of an already visible prefix. Pull
    // the row immediately if the shorter/revised projection must coalesce.
    const wait = row.at + 50 - now();
    if (text && wait > 0 && row.text && !text.startsWith(row.text)) {
      if (discard(row.id) === false || stopped || draft !== row) return;
      row.text = null;
    }
    if (text && wait > 0) {
      draftTimer = schedule(() => { if (draft === row) flushPreview(); }, Math.ceil(wait));
      return;
    }
    const sent = text ? preview({ kind: 'draft', id: row.id, text }) : discard(row.id);
    if (sent !== false && !stopped && draft === row) {
      row.pending = undefined;
      row.text = text;
      row.at = now();
    }
  }
  function clearTurn() {
    cancelDraftTimer();
    if (draft?.text) discard(draft.id);
    draft = undefined;
    for (const call of files.values()) discard(call?.id);
    files.clear();
    known.clear();
  }
  function status() {
    const kind = waits ? 'waiting' : active ? 'working' : 'idle';
    // A gate read can fail on the write itself. Don't deduplicate a status
    // the publisher explicitly declined to queue.
    if (kind !== last && publish({ kind }) !== false) last = kind;
  }
  return {
    start: () => { if (!stopped) status(); },
    syncPrompts(count) { if (drain()) { waits = count; status(); } },
    stop: () => { stopped = true; tail=[]; cancelDraftTimer(); pending = []; draft = undefined; files.clear(); known.clear(); },
    flushPreview(){ if(!stopped&&tail.length&&drain())status();if(!tail.length)flushPreview(); },
    // Called only from a matched prompt admission or a settled local send,
    // not from custom-message history. Older watch clients see a labelled
    // text fallback; neither the parties nor the note enter common history.
    peerCard(card){
      if(stopped||!managed||!ownerShell||tail.length>=64)return;
      const {direction,bot,pc,outcome,text}=card;
      const title=`${direction==='in'?'↙ From':'↗ To'} ${bot} on ${pc}`;
      const status=direction==='in'?'Bot request':outcome==='waiting'?'Pending · not delivered yet':outcome==='delivered'?'Delivered to prompt':outcome==='refused'?'Not sent · Nothing queued':'Delivery not confirmed · No automatic retry';
      const copy=ownerReply(`${title}\n${status}\n${text}`,known);remember(copy.fingerprints);
      if(!copy.text||Buffer.byteLength(copy.text)>MAX_TEXT)return;
      tail.push({kind:'withheld',role:'assistant',id:`peer-v1-${randomUUID()}`,ownerShell:{text:copy.text}});drain();
    },
    admittedUser(message) {
      // Trusted adapters call this only for an admitted, causally matched
      // message. Other extension input is ignored by watch capture.
      if (stopped || message?.role !== 'user') return;
      const { text } = visible(message, screen);
      // Only causally admitted input uses the larger phone budget. The common
      // records stay withheld for oversized input, including every continuation.
      const raw=ownerShell&&visible(message,x=>x,32768).text;
      if(raw&&Buffer.byteLength(raw)<=32768){
        const safe=ownerReply(raw,known);remember(safe.fingerprints);
        const common=shared(text);
        if(Buffer.byteLength(safe.text)>MAX_TEXT){
          const group=randomUUID();
          const rows=replyParts(safe.text).map((text,part)=>({kind:'withheld',role:'user',ownerShell:{text,group,part}}));
          const first=publish(rows[0]);
          tail.push(...rows.slice(first===false?0:1));drain();
          return first;
        }
        const extra=ownerProjection(common,safe.text);
        return publish(common?{kind:'user',text:common,...extra}:{kind:'withheld',role:'user',...extra});
      }
      const shown=preferred(message), common=shared(text), extra=ownerProjection(common,shown);
      return publish(common ? {kind:'user',text:common,...extra} : {kind:'withheld',role:'user',...extra});
    },
    resetPreview: () => {
      cancelDraftTimer();
      if (draft) Object.assign(draft, { pending: undefined, text: undefined, at: -Infinity });
    },
    observe(e) {
      if (stopped) return;
      switch (e.type) {
        case 'input':
          if (e.source !== 'interactive') return;
          if (pending.length >= 8) { pending = []; return; }
          pending.push(e.images?.length||typeof e.text!=='string'?null:{text:screen(e.text),proof:ownerShell?textProof(e.text):null});
          return;
        case 'agent_start':
          active = true;
          status();
          return;
        case 'agent_settled':
          active = false;
          pending = [];
          clearTurn();
          status();
          return;
        case 'ui_prompt_start':
          if (e.reason === 'ui_prompt') { waits++; status(); }
          return;
        case 'ui_prompt_end':
          if (e.reason === 'ui_prompt' && waits) { waits--; status(); }
          return;
        case 'message_start':
          if (!preview || !active || e.message?.role !== 'assistant') return;
          cancelDraftTimer();
          if (draft?.text) discard(draft.id);
          if (!stopped) draft = { id: nextId(), at: -Infinity, started: true };
          return;
        case 'message_update': {
          if (!preview || !active || e.message?.role !== 'assistant' || e.assistantMessageEvent?.type !== 'text_delta' || draft?.done) return;
          draft ??= { id: nextId(), at: -Infinity };
          // Keep only the latest screened projection during a burst or ACK wait.
          // A delta with no eligible text cannot consume the send budget.
          draft.pending = shared(visible(e.message, screenDraft).text);
          flushPreview();
          return;
        }
        case 'tool_execution_start': {
          if (!active || !tool(e.toolName)) return;
          if (preview) {
            const call = e.toolCallId;
            if (typeof call !== 'string' || !call || call.length > 128 || files.size >= 64 || files.has(call)) return;
            const id = nextId();
            const details = startDetails(e.toolName, e.args, ownerShell, known);
            files.set(call, { id, tool: e.toolName, details });
            if(details.ownerFingerprints)remember(details.ownerFingerprints);
            preview({ kind: 'step', id, tool: e.toolName, state: 'running', fields: details.fields,
              ...(details.ownerShell?{ownerShell:details.ownerShell}:{}) });
            return;
          }
          if (shellTool(e.toolName)) { publish(managed ? {kind:'shell'} : shellStep(e.args?.command)); return; }
          if (!fileTool(e.toolName)) { publish({ kind: 'tool', tool: e.toolName }); return; }
          const id = e.toolCallId;
          if (typeof id !== 'string' || id.length === 0 || id.length > 128 || files.size >= 64 || files.has(id)) return;
          files.set(id, { tool: e.toolName, name: managed ? undefined : safeName(e.args?.path) });
          return;
        }
        case 'tool_execution_end': {
          if (!active || !(preview ? tool(e.toolName) : fileTool(e.toolName))) return;
          const pending = files.get(e.toolCallId);
          if (pending?.tool !== e.toolName || typeof e.isError !== 'boolean') return;
          files.set(e.toolCallId, null); // Suppress duplicate starts and ends in the turn.
          const ok = !e.isError;
          if (preview) {
            const sent = publish({ kind: 'step', id: pending.id, tool: pending.tool, state: ok ? 'ok' : 'failed', fields: finishDetails(pending.details, e),
              ...(pending.details.ownerShell?{ownerShell:finishOwnerShell(pending.details,e,remember,known)}:{}) });
            if (sent === false) discard(pending.id);
          } else publish({ kind: 'file', tool: pending.tool, ok, ...(ok && pending.name ? { name: pending.name } : {}) });
          return;
        }
        case 'message_end': {
          const m = e.message;
          if (m?.role === 'user') {
            if (!pending.length) return;
            const intended = pending.shift();
            const { text } = visible(m, screen);
            const raw=ownerShell?visible(m,x=>x,65_536).text:null;
            const shown=raw&&intended?.proof===textProof(raw)?preferred(m):null;
            const common=shared(text);
            const extra=ownerProjection(common,shown);
            publish(text && intended?.text === text ? { kind: 'user', text:common,...extra } : { kind: 'withheld', role: 'user',...extra });
          } else if (active && m?.role === 'assistant') {
            if (draft?.done) return;
            const id = draft?.id;
            const shown = draft?.text;
            // A started lifecycle ends once, even if it withdrew its preview.
            // Adapters without message_start can still publish legacy finals.
            cancelDraftTimer();
            draft = draft?.started ? { done: true } : undefined;
            if (['stop', 'toolUse'].includes(m.stopReason)) {
              const { text, hasText } = visible(m, screen);
              const identity = id ? { id } : {};
              const full=hasText?preferred(m):null,common=shared(text);
              if(full&&Buffer.byteLength(full)>MAX_TEXT){
                const parts=replyParts(full),root=id??randomUUID();
                for(let i=0;i<parts.length;i++){
                  const key=i===0?root:`more-${root}-${i}`;
                  const base=i===0&&common?{kind:'assistant',text:common}:{kind:'withheld',role:'assistant'};
                  tail.push({...base,id:key,ownerShell:{text:parts[i]}});
                }
                drain();return;
              }
              const extra=ownerProjection(common,full);
              if (hasText && publish(common ? { kind: 'assistant', text:common, ...identity,...extra } :
                { kind: 'withheld', role: 'assistant', ...identity,...extra }) !== false) return;
            }
            if (shown) discard(id);
          }
        }
      }
    },
  };
}
