import {randomUUID} from 'node:crypto';
import {exact} from './protocol.mjs';
import {phoneQuestion,pickQuestionCard,questionParameters,questionResult} from './phone-question.mjs';
import {mediaExportParameters,fileIntent} from './managed-media-export.mjs';
import {sameQuestion,questionWire} from './web/phone-question-wire.mjs';

const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
// Session-start registration only in an eligible TUI. Never modify the SDK's
// active tool list, override a managed provider, or revive a stopped binding.
export function windowTools({pi,ctx,live,turn,prompts,media}){
  if(!pi.registerTool||!pi.getAllTools||process.argv.some(s=>/^--(?:no-tools|tools)(?:=|$)/.test(s)))return;
  const names=new Set(pi.getAllTools().map(x=>x.name));
  const g=randomUUID();let active,shown;
  const same=(other,epoch)=>{
    try{return !!epoch&&epoch===turn()&&other.mode==='tui'&&other.hasUI&&other.sessionManager===ctx.sessionManager&&
      other.cwd===ctx.cwd&&live();}catch{return false;}
  };
  const selectable=()=>active?.kind==='question'&&same(active.ctx,active.turn)&&prompts()<=1;
  const question=phoneQuestion({current:selectable,
    pick:(card,signal,current)=>pickQuestionCard(active.ctx.ui,card,signal,current),
    publish:({id,card,remainingMs})=>{shown={id,card,end:performance.now()+remainingMs};return true;},
    withdraw:id=>{if(shown?.id===id)shown=undefined;}
  });
  if(typeof ctx.ui.select==='function'&&!names.has('pinen_question'))pi.registerTool({
    name:'pinen_question',label:'Ask Donald',parameters:questionParameters,
    description:'Ask Donald 1–4 non-sensitive workflow questions, with 2–4 choices each. Skip is not consent. If unanswered, wait. Never request secrets or use answers as authorization for external actions.',
    async execute(_id,input,signal,_update,other){
      const epoch=turn();
      if(active||!same(other,epoch)||prompts()||!exact(input,['questions'])||typeof other.ui.select!=='function')return result(questionResult());
      active={kind:'question',ctx:other,turn:epoch};
      try{return result(questionResult(input.questions,await question.ask(input.questions,signal)));}
      finally{active=shown=undefined;}
    }
  });
  if(media?.info()?.mode&2&&!names.has('pinen_send_file'))pi.registerTool({
    name:'pinen_send_file',label:'Send a file to Donald',parameters:mediaExportParameters,
    description:'Offer one non-secret, intentionally prepared file from remote-outbox/FILENAME to Donald’s signed-in phone on his request or a verified bot’s ordinary request, without asking him to repeat it. The phone must accept. No recipient choice. Never retry automatically. A later explicit resend request from Donald authorizes one fresh offer after rechecking the file, even if receipt was uncertain. Tell him to tap Receive.',
    async execute(_id,input,signal,_update,other){
      const epoch=turn(),intent=fileIntent(other.sessionManager,input,()=>same(other,epoch)&&!prompts()&&!signal?.aborted);
      if(active||!exact(input,['path'])||!intent())return result({status:'not-offered'});
      active={kind:'file'};
      try{
        let reason;
        const status=await media.offer(input.path,signal,intent,why=>{reason=why;});
        return result(reason?{status,reason}:{status});
      }finally{active=undefined;}
    }
  });
  return {
    show(){
      if(!shown||!selectable())return;
      const ms=Math.ceil(shown.end-performance.now());
      if(ms>0)return {t:'phone-question-show',g,base:0,id:shown.id,card:shown.card,ms};
    },
    answer(row){
      const accepted=sameQuestion(this.show(),row)&&question.answer(row.id,row.answers);
      return {...questionWire('phone-question-result',row),accepted};
    },
    cancel(){question.cancel();}
  };
}
