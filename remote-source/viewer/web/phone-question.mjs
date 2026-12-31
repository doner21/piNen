import {answerText,answersFor,questionFrame,questionWire,questions,sameQuestion,withinQuestionFrame,ANSWER_TEXT,QUESTION_ANSWER_FRAME} from './phone-question-wire.mjs';
import {hook} from './remote-templates.mjs';

export function questionCard({dock,clone,scope,changed,status,beforeLayout}) {
  let row,timer,box,resume;
  const supported=()=>!!row && !document.hidden && performance.now()<row.until && sameScope(row,scope());
  const sameScope=(a,b)=>a.ws===b?.ws && a.g===b.g && a.base===b.base;
  function clear(message='',restore=false){
    const focus=restore && (box?.contains(document.activeElement)||resume===document.activeElement);
    const restoreScroll=box||resume?beforeLayout?.():undefined;
    clearTimeout(timer);
    row=undefined;
    box?.remove();resume?.remove();box=resume=undefined;
    changed(message,focus);
    restoreScroll?.();
  }
  function sync(){if(row && !sameScope(row,scope()))clear(row.sent?'Answer not confirmed. Check Pi.':'',true);}
  function submit(item){
    const r=row;
    if(!supported()||r.sent)return;
    const body={...questionWire('phone-question-answer',r),...item};
    const raw=JSON.stringify(body);
    if(!questionFrame(body,body.t)||!withinQuestionFrame(raw,QUESTION_ANSWER_FRAME))return;
    r.sent=true;
    paint();hook(box,'status').focus({preventScroll:true});
    try{r.ws.send(raw);}catch{clear('Answer not confirmed. Check Pi.',true);}
  }
  function paint(focus=false){
    const r=row,restore=beforeLayout?.();
    box?.remove();resume?.remove();box=resume=undefined;
    if(!r || r.collapsed){
      if(r){
        resume=clone('resume');dock.append(resume);
        resume.addEventListener('click',()=>{if(row===r && supported()){r.collapsed=false;paint(true);}});
      }
      changed('');restore?.();
      return;
    }
    box=clone('question-single');
    const part=name=>hook(box,name), options=box.querySelector('#question-options');
    const q=r.card[r.page], draft=r.pages[r.page];
    const here=()=>row===r && supported() && !r.sent && draft===r.pages[r.page];
    const go=(page)=>{r.page=page;paint(true);};
    const commit=pick=>{
      if(!here())return;
      if(r.key){submit({index:pick.indices[0]});return;}
      draft.choice=pick;
      const answers=r.pages.map(p=>p.choice);
      if(answers.every(Boolean) && answersFor(answers,r.card))submit({answers});
      else go(r.pages.findIndex((p,i)=>i>r.page && !p.choice)!==-1?r.pages.findIndex((p,i)=>i>r.page && !p.choice):r.pages.findIndex(p=>!p.choice));
    };
    box.dataset.mode=q.multiSelect?'multi':'single';
    const title=part('prompt');title.textContent=q.text;
    const prev=part('previous'),next=part('next'),page=part('page');
    prev.hidden=next.hidden=page.hidden=r.card.length===1;
    prev.disabled=r.sent || r.page===0;next.disabled=r.sent || r.page===r.card.length-1;
    page.textContent=`${r.page+1} of ${r.card.length}`;
    prev.addEventListener('click',()=>{if(here() && r.page>0)go(r.page-1);});
    next.addEventListener('click',()=>{if(here() && r.page<r.card.length-1)go(r.page+1);});
    const close=part('question-close');close.disabled=r.sent;
    close.addEventListener('click',()=>{if(!here())return;r.collapsed=true;paint();resume.focus({preventScroll:true});});
    const skip=part('skip'),other=part('other'),reply=part('reply'),answer=part('answer'),send=part('answer-send');
    // Use Astra's authored confirmation button with the authored pager; the
    // single-question multi example omits navigation.
    let confirm;
    if(q.multiSelect){
      confirm=hook(clone('question-multi'),'confirm');
      skip.after(confirm);
    }
    const selection=options=>({kind:'options',indices:[...options].sort((a,b)=>a-b)});
    const format=()=>{
      for(const [i,btn] of [...options.children].entries())btn.setAttribute('aria-pressed',String(draft.indices.has(i)));
      if(confirm)confirm.disabled=r.sent || !draft.indices.size;
      other.setAttribute('aria-expanded',String(draft.other));
      reply.hidden=!draft.other;
      send.disabled=r.sent || !answerText(answer.value.trim());
    };
    options.replaceChildren(...q.options.map(({label,description},i)=>{
      const btn=clone('option');btn.dataset.index=i;
      hook(btn,'number').textContent=String(i+1);
      hook(btn,'label').textContent=label;
      const small=hook(btn,'description');if(description)small.textContent=description;else small.remove();
      btn.disabled=r.sent;
      btn.addEventListener('click',()=>{
        if(!here())return;
        draft.other=false;
        if(q.multiSelect){if(draft.indices.has(i))draft.indices.delete(i);else draft.indices.add(i);format();}
        else{draft.indices=new Set([i]);commit(selection(draft.indices));}
      });
      return btn;
    }));
    confirm?.addEventListener('click',()=>{if(here() && draft.indices.size){draft.other=false;commit(selection(draft.indices));}});
    other.hidden=skip.hidden=!!r.key;
    other.disabled=skip.disabled=answer.disabled=r.sent;
    other.addEventListener('click',()=>{if(here()){draft.other=!draft.other;format();if(draft.other)answer.focus();}});
    answer.maxLength=ANSWER_TEXT;answer.value=draft.text;
    answer.addEventListener('input',()=>{if(here()){draft.text=answer.value;format();}});
    send.addEventListener('click',()=>{if(here() && answerText(answer.value.trim())){draft.indices.clear();commit({kind:'other',text:answer.value.trim()});}});
    skip.addEventListener('click',()=>{if(here()){draft.indices.clear();draft.other=false;commit({kind:'skip'});}});
    part('status').textContent=r.sent?'Waiting for Pi to confirm…':status();
    format();dock.append(box);changed('');
    if(focus)title.focus({preventScroll:true});
    restore?.();
  }
  return {sync,reset:(note=false)=>clear(note && row?.sent?'Answer not confirmed. Check Pi.':''),
    busy:()=>!!row,expanded:()=>!!row&&!row.collapsed,
    frame(ws,data){
      const s=scope();
      if(!s || ws!==s.ws || data.g!==s.g || data.base!==s.base || !questionFrame(data,data.t))return false;
      if(data.t==='phone-question-show'){
        if(sameQuestion(row,data))return true;
        clear();
        const old=questions[data.key];
        const card=data.card || [{text:old.title,options:old.choices.map(label=>({label}))}];
        const r=row={...data,ws,card,page:0,pages:card.map(()=>({indices:new Set(),text:'',other:false})),until:performance.now()+data.ms};
        timer=setTimeout(()=>{if(row===r)clear(r.sent?'Answer not confirmed. Check Pi.':'Question expired. Check Pi.',true);},data.ms);
        paint();return true;
      }
      if(!sameQuestion(row,data))return true;
      if(data.t==='phone-question-result' && row.sent)clear(data.accepted?'Answer accepted by Pi.':'Answer not accepted. Check Pi.',true);
      if(data.t==='phone-question-close')clear(row.sent?'Answer not confirmed. Check Pi.':'Question closed on Pi.',true);
      return true;
    }
  };
}
