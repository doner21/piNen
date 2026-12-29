import {cursor,exact,id} from './display.mjs';

export const LEGACY_QUESTION_MS = 60_000;
export const QUESTION_MS = 600_000;
export const QUESTION_FRAME = 16_384;
export const QUESTION_ANSWER_FRAME = 4096;
export const QUESTION_CARD_HEADER = 'X-Pinen-Question-Card';
export const QUESTION_COUNT = 4, QUESTION_TEXT = 320, OPTION_LABEL = 48, OPTION_DESCRIPTION = 160, ANSWER_TEXT = 280;
const enc = new TextEncoder();
export const withinQuestionFrame = (raw,limit=QUESTION_FRAME) => typeof raw==='string' && raw.length<=limit && enc.encode(raw).length<=limit;
// Old signed windows keep the fixed, 60-second wire shape.

export const questions = Object.freeze({
  'draft-review':Object.freeze({title:'How should Pi handle this draft?',choices:Object.freeze(['Keep as draft','Revise the draft'])}),
  'planning-depth':Object.freeze({title:'How much planning should Pi do?',choices:Object.freeze(['Brief outline','Detailed plan'])}),
});
export const questionKey = key => typeof key === 'string' && Object.hasOwn(questions,key);
export const questionAddress = row => id(row?.g) && cursor(row?.base) && typeof row?.id === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id);
const line = (s,n) => typeof s==='string' && s.length>=1 && s.length<=n && s.trim()===s &&
  !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(s) && !/(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:mailto|data|javascript|file):)/i.test(s);
export const answerText = text => line(text,ANSWER_TEXT);
export const validCard = card => Array.isArray(card) && card.length>=1 && card.length<=QUESTION_COUNT && card.every(q=>
  exact(q,['text','options',...(typeof q?.multiSelect==='boolean'?['multiSelect']:[])]) && line(q.text,QUESTION_TEXT) &&
  Array.isArray(q.options) && q.options.length>=2 && q.options.length<=4 &&
  q.options.every(o=>exact(o,['label',...(typeof o?.description==='string'?['description']:[])]) && line(o.label,OPTION_LABEL) &&
    (!Object.hasOwn(o,'description') || line(o.description,OPTION_DESCRIPTION))) &&
  new Set(q.options.map(o=>o.label.normalize('NFKC').toLowerCase())).size===q.options.length);
const validPick = a => {
  switch(a?.kind){
    case 'skip': return exact(a,['kind']);
    case 'other': return exact(a,['kind','text']) && answerText(a.text);
    case 'options': return exact(a,['kind','indices']) && Array.isArray(a.indices) && a.indices.length>=1 && a.indices.length<=4 &&
      a.indices.every((n,i)=>Number.isSafeInteger(n) && n>=0 && n<4 && (!i || a.indices[i-1]<n));
    default: return false;
  }
};
const answerList = answers => Array.isArray(answers) && answers.length>=1 && answers.length<=QUESTION_COUNT && answers.every(validPick);
export const answersFor = (answers,card) => answerList(answers) && answers.length===card.length && answers.every((a,i)=>
  a.kind!=='options' || ((card[i].multiSelect===true || a.indices.length===1) && a.indices.at(-1)<card[i].options.length));

export function questionFrame(row,type) {
  if (!questionAddress(row) || row.t !== type) return false;
  const common = ['t','g','base','id'];
  switch (type) {
    case 'phone-question-show': return Number.isSafeInteger(row.ms) && row.ms>0 && (Object.hasOwn(row,'card') ?
      exact(row,[...common,'card','ms']) && row.ms<=QUESTION_MS && validCard(row.card) :
      exact(row,[...common,'key','ms']) && row.ms<=LEGACY_QUESTION_MS && questionKey(row.key));
    case 'phone-question-answer': return Object.hasOwn(row,'answers') ? exact(row,[...common,'answers']) && answerList(row.answers) :
      exact(row,[...common,'index']) && Number.isSafeInteger(row.index) && row.index>=0 && row.index<5;
    case 'phone-question-result': return exact(row,[...common,'accepted']) && typeof row.accepted === 'boolean';
    case 'phone-question-close': return exact(row,common);
    default: return false;
  }
}
export const questionWire = (t,{g,base,id}) => ({t,g,base,id});
export const sameQuestion = (a,b) => !!a && !!b && a.g === b.g && a.base === b.base && a.id === b.id;
