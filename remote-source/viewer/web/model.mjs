import { activities, activity, cursor, defaultLabels, event, exact, id, live, MAX_REPLAY, seq, validLabels, viewerKey } from './display.mjs';

const validPresence = (x) => (x.g === null || id(x.g)) && typeof x.online === 'boolean' &&
  (x.activity === null || activity(x.activity)) && (x.g !== null || (!x.online && x.activity === null));

export function viewModel(relayNow=()=>Infinity) {
  const blank = () => ({ viewer: null, exp: null, deleteBot: null, g: null, base: 0, after: 0, more: false,
    items: [], gap: false, online: false, activity: null, responded: false, labels: defaultLabels });
  const state = { ...blank(), status: 'Connecting' };
  const interim = new Map();
  const positions = new Map();
  const numbers = new WeakMap();
  const parts = new WeakMap();
  // A phone receipt refers to the first record; adjacency uses the last.
  const receiptLines = new WeakMap();
  let retainedResponse = false;
  function resetResponse() { state.responded = retainedResponse = false; }
  function forget(id) {
    const old = interim.get(id);
    if (!old) return;
    interim.delete(id);
    state.items.splice(state.items.indexOf(old), 1);
  }
  function clearLive() {
    for (const id of interim.keys()) forget(id);
    // A fresh connection cannot carry over the response state of a lost draft.
    state.responded = retainedResponse;
  }
  function record(r) {
    if (r.n <= state.after) return;
    if (r.n !== state.after + 1) state.gap = true;
    state.after = r.n;
    const { kind } = r.item;
    if (activity(kind)) {
      if (kind === 'idle' || state.activity === 'idle') resetResponse();
      state.activity = kind;
      return;
    }
    numbers.set(r.item,r.n);
    const id = r.item.id;
    if (id && positions.has(id)) return;
    // Join only adjacent, ordered owner continuations of this exact final.
    // The numbered records themselves remain bounded for live and replay.
    const previous=state.items.at(-1);
    const part=r.item.ownerShell;
    if(kind==='withheld'&&r.item.role==='user'&&part?.part>0&&previous?.role==='user'&&
       previous.ownerShell?.group===part.group&&previous.ownerShell.part+1===part.part&&
       numbers.get(previous)===r.n-1&&parts.get(previous)===part.part){
      const joined={...previous,ownerShell:{...part,text:previous.ownerShell.text+part.text}};
      numbers.set(joined,r.n);parts.set(joined,part.part+1);
      receiptLines.set(joined,receiptLines.get(previous)??numbers.get(previous));
      state.items[state.items.length-1]=joined;return;
    }
    if(part?.part===0)parts.set(r.item,1);
    if(kind==='withheld'&&r.item.role==='assistant'&&r.item.ownerShell&&previous?.ownerShell?.text&&
       (previous.kind==='assistant'||previous.role==='assistant')&&previous.id&&numbers.get(previous)===r.n-1&&
       id===`more-${previous.id}-${parts.get(previous)??1}`){
      const joined={...previous,ownerShell:{text:previous.ownerShell.text+r.item.ownerShell.text}};
      numbers.set(joined,r.n);parts.set(joined,(parts.get(previous)??1)+1);
      positions.set(id,true);state.items[state.items.length-1]=joined;return;
    }
    if (kind === 'user' || (kind === 'withheld' && r.item.role === 'user')) resetResponse();
    // A separately attributed watch note is not an assistant response.
    if ((kind === 'assistant' || (kind==='withheld'&&r.item.role==='assistant'&&r.item.ownerShell&&!id?.startsWith('peer-v1-'))) &&
        (r.item.ownerShell?.text??r.item.text).trim() && state.activity !== 'idle') state.responded = retainedResponse = true;
    const old = interim.get(id);
    if (old) {
      state.items[state.items.indexOf(old)] = r.item;
      interim.delete(id);
    } else state.items.push(r.item);
    if (id) positions.set(id, true);
  }
  function apply(x) {
    if (exact(x, ['t', 'g', 'viewer', 'exp', 'deleteBot', 'base', 'from', 'after', 'more', 'records', 'online', 'activity', 'labels']) && x.t === 'snapshot') {
      if (!validLabels(x.labels) || !viewerKey(x.viewer) || !seq(x.exp) || (x.deleteBot !== null && !id(x.deleteBot)) || !validPresence(x) ||
          ![x.base, x.from, x.after].every(cursor) || x.base > x.from || x.from > x.after ||
          typeof x.more !== 'boolean' || (x.more && x.from === x.after) ||
          !Array.isArray(x.records) || x.records.length > MAX_REPLAY) return false;
      const records = x.records.map(event);
      if (records.some((r, i) => !r || r.n > x.after || r.n <= (i ? records[i - 1].n : x.from))) return false;
      const same = x.viewer === state.viewer;
      if (same && x.base < state.base) return false;
      if (!same || x.base !== state.base || x.from !== state.after) {
        if (x.from !== x.base) return false;
        positions.clear();
        interim.clear();
        resetResponse();
        Object.assign(state, blank(), { after: x.base });
      } else clearLive();
      if (state.g !== x.g) { state.activity = null; resetResponse(); }
      state.base = x.base;
      state.viewer = x.viewer;
      state.exp = x.exp;
      state.deleteBot = x.deleteBot;
      state.labels = { bot: x.labels.bot, pc: x.labels.pc };
      records.forEach(record);
      if (x.after > state.after) { state.gap = true; state.after = x.after; }
      state.more = x.more;
      Object.assign(state, { g: x.g, online: x.online, activity: x.activity });
    } else if (exact(x, ['t', 'g', 'record']) && x.t === 'record') {
      const r = event(x.record);
      if (!r || !id(x.g) || state.more) return false;
      if (x.g === state.g && r.n > state.after) record(r);
    } else if (exact(x, ['t', 'g', 'item']) && x.t === 'live') {
      const next = live(x.item);
      if (!next || !id(x.g) || state.more || !state.viewer) return false;
      if (x.g === state.g && state.online && !positions.has(next.id)) {
        const old = interim.get(next.id);
        if (next.kind === 'discard') forget(next.id);
        else if (old) {
          if (old.kind !== next.kind || old.tool !== next.tool) return false;
          interim.set(next.id, next);
          state.items[state.items.indexOf(old)] = next;
        } else if (interim.size < 65) { interim.set(next.id, next); state.items.push(next); }
        if (next.kind === 'draft' && interim.get(next.id) === next && next.text.trim() && state.activity === 'working') state.responded = true;
      }
    } else if (exact(x, ['t', 'g', 'online', 'activity']) && x.t === 'presence') {
      if (!validPresence(x) || state.more) return false;
      clearLive();
      if (state.g !== x.g || state.activity === 'idle') resetResponse();
      Object.assign(state, { g: x.g, online: x.online, activity: x.activity });
    } else return false;
    if (state.activity === 'idle') resetResponse();
    else if (!state.online) state.responded = false;
    state.status = state.online ? (activities[state.activity] ?? 'Online') : 'Offline';
    return true;
  }
  function disconnect(policy,{retain=false}={}) {
    if(policy || !retain)clearLive();
    if (policy) { resetResponse(); Object.assign(state, blank()); positions.clear(); }
    state.status = policy ? 'Access ended' : 'Disconnected';
    state.online = false;
    if(policy || !retain)state.exp = null;
  }
  const hasAccess = () => state.viewer !== null && state.exp > Math.floor(relayNow() / 1000);
  const thinking = () => state.online && !state.more && state.activity === 'working' && !state.responded;
  return { state, apply, disconnect, hasAccess, thinking, number:item=>receiptLines.get(item)??numbers.get(item) };
}
