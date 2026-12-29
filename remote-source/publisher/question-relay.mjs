import {answersFor,questionFrame,questionWire,questions,sameQuestion} from './web/phone-question-wire.mjs';
import {redact} from './redact.mjs';
const safe = s => redact(s,{preservePaths:false})===s;
const screened = card => card.every(q=>safe(q.text) && q.options.every(o=>safe(o.label) && (!o.description || safe(o.description))));

// Runs in Relay's serialized lane. Deliberately no DO storage, WebSocket
// attachments, alarm, logs, history, or retransmission of a submitted choice.
export function questionRelay({read,send,viewers,publisher,verifyPublisher,allowed,clock=Date.now,onOpen=()=>{}}) {
  let active;
  const accessLive = ({exp})=>Number.isSafeInteger(exp) && exp*1000>clock();
  const eligible = async (ws,row) => {
    const matches = a=>ws.readyState===1 && accessLive(a) && a.role==='viewer' && a.questions===true && a.more===false && a.base===row.base &&
      (!row.card || a.questionCard===true);
    const a=read(ws);
    return matches(a) && await allowed(a) && matches(read(ws)) && read(ws).sub===a.sub;
  };
  const current = row => row === active && clock() < row.until && row.pc === publisher();
  const emit = (ws,data) => {try {return send(ws,data)!==false;} catch {return false;}};
  const enrolled = async row=>{try {return await verifyPublisher(row.pc)===true;} catch {return false;}};
  async function clear(row,except) {
    const close = questionWire('phone-question-close',row);
    for (const ws of row.seen) if (ws !== except && ws.readyState === 1) emit(ws,close);
    row.seen.clear();
  }
  async function drop(row) {
    if (row !== active) return;
    active = undefined;
    clearTimeout(row.timer);
    await clear(row);
  }
  async function sync(ws) {
    const row = active;
    if (!row) return;
    if (!current(row)) return drop(row);
    if (row.answering || row.seen.has(ws) || !await eligible(ws,row) || !current(row)) return;
    // All paths, including catch-up completion, recheck enrollment here.
    if (!await enrolled(row) || !current(row)) return drop(row);
    const exp=read(ws).exp;
    const ms=Math.min(row.until,exp*1000)-clock();
    if (ms > 0 && emit(ws,{...questionWire('phone-question-show',row),...(row.card?{card:row.card}:{key:row.key}),ms})) row.seen.add(ws);
  }
  return {
    sync,
    async summary(exp){
      const row=active;
      if(!row||row.answering||!current(row)||!accessLive({exp})||!await enrolled(row)||!current(row)||row.answering)return;
      const until=Math.min(row.until,exp*1000);
      if(until<=clock())return;
      return {text:row.card?.[0].text??questions[row.key].title,at:row.at,until};
    },
    async receive(pc,msg) {
      if (pc !== publisher() || ![ 'phone-question-show','phone-question-close','phone-question-result' ].includes(msg.t) ||
          !questionFrame(msg,msg.t)) return false;
      if (msg.t === 'phone-question-show') {
        if (active && current(active)) return true; // Never replace or extend a live card.
        if (active) await drop(active);
        if (msg.card && !screened(msg.card)) return true; // Keep the watch usable; publish no content.
        const at=clock();
        const row=active={...msg,pc,seen:new Set(),at,until:at+msg.ms};
        // Fences any stale answer even if hibernated or a timer runs late.
        // This also bounds retention when nobody is watching.
        row.timer = setTimeout(()=>{if (active===row) active=undefined;},msg.ms);
        row.timer.unref?.();
        try { onOpen(pc,row.id,()=>!row.answering && current(row)); } catch { /* Optional notification. */ }
        for (const ws of viewers()) await sync(ws);
        return true;
      }
      const row = active;
      if (!row || row.pc !== pc || !sameQuestion(row,msg)) return true;
      if (!current(row)) {await drop(row); return true;}
      if (msg.t === 'phone-question-close') {
        if (!row.answering) await drop(row);
        return true; // The in-flight answer may have lost to the local picker.
      }
      if (row.answering && await eligible(row.answering,row) && current(row)) emit(row.answering,msg);
      const answerer = row.answering;
      active = undefined;
      clearTimeout(row.timer);
      await clear(row,answerer);
      return true;
    },
    async answer(ws,msg) {
      const row = active;
      if (!row || !sameQuestion(row,msg) || !questionFrame(msg,'phone-question-answer')) return false;
      if (!current(row)) {await drop(row); return false;}
      const fits=row.card ? answersFor(msg.answers,row.card) && msg.answers.every(a=>a.kind!=='other' || safe(a.text)) :
        !msg.answers && msg.index<questions[row.key].choices.length;
      if (!row.seen.has(ws) || row.answering || !fits || !await eligible(ws,row) || !current(row)) return false;
      if (!await enrolled(row) || !current(row)) {await drop(row);return false;}
      if(!accessLive(read(ws)))return false;
      // One forward, only on the exact live watch and publisher pair.
      row.answering = ws;
      if (!emit(row.pc,msg)) {await drop(row); return false;}
      await clear(row,ws);
      return true;
    },
    async lost(ws) {
      const row = active;
      if (!row) return;
      if (!ws || row.pc === ws) await drop(row);
      else row.seen.delete(ws);
    },
  };
}
