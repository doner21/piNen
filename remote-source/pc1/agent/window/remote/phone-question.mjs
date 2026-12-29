import {randomUUID} from 'node:crypto';
import {redact} from './redact.mjs';
import {QUESTION_MS,QUESTION_COUNT,QUESTION_TEXT,OPTION_LABEL,OPTION_DESCRIPTION,answerText,answersFor,validCard} from './web/phone-question-wire.mjs';

const str = (maxLength,description) => ({type:'string',minLength:1,maxLength,description});
const obj = (properties,required) => ({type:'object',properties,required,additionalProperties:false});
const arr = (items,minItems,maxItems) => ({type:'array',items,minItems,maxItems});
export const questionParameters = obj({questions:arr(obj({
  text:str(QUESTION_TEXT,'One plain-text, non-sensitive question.'),
  options:arr(obj({label:str(OPTION_LABEL,'Short distinct label.'),description:str(OPTION_DESCRIPTION,'Optional one-line explanation.')},['label']),2,4),
  multiSelect:{type:'boolean',description:'Allow more than one listed choice; default false.'},
},['text','options']),1,QUESTION_COUNT)},['questions']);
const safe = s => redact(s,{preservePaths:false})===s;
const safeCard = card => validCard(card) && card.every(q=>safe(q.text) && q.options.every(o=>safe(o.label) && (!o.description || safe(o.description))));
const safeAnswers = (answers,card) => answersFor(answers,card) && answers.every(a=>a.kind!=='other' || safe(a.text));

// Stable result keys follow the question order, not model-supplied object keys.
export function questionResult(card,answers) {
  if (!answers) return {status:'unanswered',answers:{}};
  return {status:'answered',answers:Object.fromEntries(answers.map((a,i)=>[`q${i+1}`,
    a.kind==='options'?{kind:a.kind,labels:a.indices.map(n=>card[i].options[n].label)}:a]))};
}

// The local SDK selector remains a complete fallback. The same cancellation
// signal covers all pages and the optional input dialog. No partial result.
export async function pickQuestionCard(ui,card,signal,current) {
  const answers=[];
  const live=()=>!signal.aborted && current();
  for (const [i,q] of card.entries()) {
    const selected=new Set();
    const title=`Question ${i+1} of ${card.length} · ${q.text}`;
    const other='Something else…',skip='Skip question',done='Use selected options';
    while(live()) {
      const options=q.options.map((o,n)=>`${q.multiSelect ? (selected.has(n)?'[x] ':'[ ] ') : ''}${n+1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`);
      const choice=await ui.select(title,[...options,...(q.multiSelect && selected.size?[done]:[]),...(typeof ui.input==='function'?[other]:[]),skip],{signal});
      if (!live() || choice===undefined) return;
      if (choice===skip) {answers.push({kind:'skip'});break;}
      if (choice===other && typeof ui.input==='function') {
        const text=(await ui.input(title,'Non-sensitive answer',{signal}))?.trim();
        if (!live() || text===undefined) return;
        if (!answerText(text) || !safe(text)) {ui.notify?.('Use a short, non-sensitive answer.','warning');continue;}
        answers.push({kind:'other',text});break;
      }
      if (choice===done && selected.size && q.multiSelect) {answers.push({kind:'options',indices:[...selected].sort((a,b)=>a-b)});break;}
      const n=options.indexOf(choice);
      if(n<0) return;
      if(!q.multiSelect){answers.push({kind:'options',indices:[n]});break;}
      if(selected.has(n))selected.delete(n);else selected.add(n);
    }
    if(!live())return;
  }
  return answers;
}

export function phoneQuestion({current,publish,withdraw,pick,clock=()=>performance.now()}) {
  let pending;
  const live = row => pending===row && !row.signal?.aborted && clock()<row.expires && current();
  function finish(row,value) {
    if (row!==pending) return false;
    pending=undefined;
    clearTimeout(row.timer);
    row.signal?.removeEventListener('abort',row.abort);
    row.controller.abort();
    if(row.remote){try {withdraw(row.id);} catch { /* Already disconnected. */ }}
    row.resolve(value);
    return true;
  }
  return Object.freeze({
    ask(card,signal) {
      if(pending || !current() || signal?.aborted || !safeCard(card)) return Promise.resolve();
      const {promise,resolve}=Promise.withResolvers();
      const row=pending={id:randomUUID(),card:structuredClone(card),controller:new AbortController(),resolve,signal,expires:clock()+QUESTION_MS};
      row.abort=()=>finish(row);
      row.timer=setTimeout(row.abort,QUESTION_MS);
      row.timer.unref?.();
      signal?.addEventListener('abort',row.abort,{once:true});
      try {
        void Promise.resolve(pick(row.card,row.controller.signal,()=>live(row))).then(answers=>{
          finish(row,live(row) && safeAnswers(answers,row.card)?answers:undefined);
        },row.abort);
        if(live(row))row.remote=publish({id:row.id,card:row.card,remainingMs:Math.max(1,Math.ceil(row.expires-clock()))})===true;
      } catch {finish(row);}
      return promise;
    },
    answer(id,answers) {
      const row=pending;
      if(!row?.remote || row.id!==id || !live(row) || !safeAnswers(answers,row.card))return false;
      return finish(row,answers);
    },
    localOnly(){if(pending)pending.remote=false;},
    cancel(){if(pending)finish(pending);},
  });
}
