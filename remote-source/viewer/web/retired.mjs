import {viewModel} from './model.mjs';
import {relayNow} from './bots-wire.mjs';
import {sessionFetch} from './remote-templates.mjs';
import {exact,id,viewerKey,validLabels,BOT_PAGE_SIZE,MAX_SNAPSHOT_FRAME} from './display.mjs';
import {opaque,START_RESPONSE_MS} from './newbot-wire.mjs';

const post=(path,data,signal)=>sessionFetch(path,{method:'POST',credentials:'same-origin',mode:'same-origin',
  referrerPolicy:'origin',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const node=(tag,style,text)=>{const n=document.createElement(tag);n.className=style;n.textContent=text;return n;};
const check=x=>{if(!x)throw Error('Saved conversation unavailable');};
async function catalog(signal){
  const rows=[];let after=null;
  do{
    const r=await post('/bots/retired',{after},signal);check(r.status===200);
    const page=await r.json();signal.throwIfAborted();
    check(exact(page,['rows','next'])&&Array.isArray(page.rows)&&page.rows.length<=BOT_PAGE_SIZE);
    for(const b of page.rows){
      check(exact(b,['id','name','pc','pcId','revision'])&&id(b.id)&&b.id>(rows.at(-1)?.id??'')&&
        b.pcId==='pc1'&&opaque(b.revision)&&validLabels({bot:b.name,pc:b.pc}));
      rows.push(b);
    }
    after=page.next;check(after===null||(page.rows.length===BOT_PAGE_SIZE&&after===rows.at(-1).id));
  }while(after);
  return rows;
}
// This modal owns a separate history-only socket. It never changes the live
// watch, its composer, its routing hash or its retained message cursor.
export function retiredView(menu,glyph,home){
  const open=menu.querySelector('[data-pr=retired]'),panel=document.getElementById('retired-view'),confirm=document.getElementById('archive-confirm');
  const get=name=>panel.querySelector(`[data-saved=${name}]`),title=panel.querySelector('h3'),query=panel.querySelector('input');
  const back=get('back'),list=get('list'),chat=get('chat'),dock=panel.querySelector('.archiveDock'),status=get('status');
  const yes=confirm.querySelector('.destructive'),question=confirm.querySelector('h3');
  let expiry=0,deadline=0,expiryTimer,page,rows=[],selection,request,watch,busy=false,scroll=0,watchTimer,recheck;
  const authorized=()=>menu.open&&!document.hidden&&relayNow()<expiry&&performance.now()<deadline;
  const active=()=>panel.open&&authorized();
  const sheet=document.getElementById('life-confirm'),part=k=>sheet.querySelector(`[data-life=${k}]`);
  const action=part('yes'),cancel=part('back'),heading=sheet.querySelector('h3');
  const note=sheet.querySelector('#life-note'),feedback=sheet.querySelector('#life-status');
  const again=document.createElement('button');again.type='button';again.className='action primary';
  again.textContent='Check again';again.hidden=true;cancel.before(again);
  let operation;
  function dismiss(){
    again.hidden=true;
    const op=operation;operation=null;
    if(op){clearTimeout(op.timer);op.controller.abort();}
    if(sheet.open)sheet.close();
    part('glyph').replaceChildren();part('name').textContent=part('device').textContent='';
    heading.textContent=note.textContent=feedback.textContent=action.textContent='';
    action.disabled=true;cancel.disabled=false;
  }
  function current(op){return operation===op&&sheet.open&&authorized();}
  function eligible(op){
    const b=op.bot;
    return current(op)&&(op.revive?active()&&selection===b&&!dock.hidden&&watch?.readyState===1:home.idle(b));
  }
  function finish(op,message,ok=false){
    clearTimeout(op.timer);op.stage='done';op.release?.();
    heading.textContent=ok?(op.revive?'Bot revived':'Bot retired'):'Could not confirm';
    note.textContent=message;feedback.textContent='';
    cancel.disabled=false;cancel.textContent='Back to Bots';cancel.focus({preventScroll:true});
    action.hidden=action.disabled=!ok;
    action.textContent=op.revive?'Open chat':'View Retired';op.ok=ok;
  }
  const notices=new Map([
    ['match','Couldn’t match this bot to a saved chat on the PC. If this bot has never had a conversation, send it a message first and wait for the reply.'],
    ['schedule','Scheduler couldn’t confirm that scheduled work is clear. Retire is blocked.'],
    ['busy','The PC couldn’t confirm this window is ready to close. Check for drafts, transfers or scheduled work.'],
    ['history','Couldn’t verify the saved chat on the PC.'],
    ['guard','The PC couldn’t confirm a safe shutdown.'],
    ['process','Couldn’t verify that the same window is still open on the PC.'],
    ['expired','The Retire check expired. Select the bot again.'],
    ['changed','The window or connection changed during the check.']
  ]);
  const notice=r=>r.status===503?notices.get(r.headers.get('X-Pinen-Retire-Notice')):
    r.status===429?'Another check is in progress.':r.status===409?'The confirmation is no longer valid.':undefined;
  function invalidate(op,message){
    if(operation!==op||op.stage==='sending'||op.stage==='settling'||op.stage==='done'||op.stage==='stale')return;
    op.stage='stale';clearTimeout(op.timer);op.controller.abort();
    action.hidden=action.disabled=true;cancel.textContent='Back';
    feedback.textContent=message??'This bot is no longer available to retire. Check its status on the PC.';
    // Never reuse a failed check. Renew the list even if the sheet stays open.
    if(!op.revive&&current(op))queueMicrotask(()=>{if(authorized())home.refresh();});
  }
  const explanations=new Map([
    ['draft','There’s an unsent draft on this phone. Send it or clear it first.'],
    ['pc-draft','There’s unsent text in this bot’s window on the PC. Clear it there first.'],['busy','This window is busy. Wait until it’s idle.'],
    ['queued','A message is queued. Wait for it to finish.'],['changed','The window changed. Select it again in Bots.'],
    ['expired','The check expired. Select the window again.'],['history','The saved chat or model could not be verified.'],
    ['already-open','This chat is already open. Look for it in Bots.']
  ]);
  function projectClosed(op){
    finish(op,'The window closed. Your chat is in Retired and your files are unchanged.',true);
  }
  function projectFailure(op,reason){
    if(!current(op)||op.stage==='done')return;
    const sent=op.stage==='sending';
    if(sent&&!op.revive&&!explanations.has(reason)){
      // Only observe. Neither a lost reply nor a disappearance proves closure.
      const expired=()=>{if(current(op)&&op.stage==='settling')finish(op,'Check Bots and Retired. The request won’t be repeated.');};
      op.stage='settling';clearTimeout(op.timer);
      action.hidden=action.disabled=true;cancel.disabled=false;cancel.textContent='Back to Bots';
      heading.textContent='Confirming retirement…';feedback.textContent='';
      note.textContent='Bots and Retired will update automatically. The request won’t be repeated.';
      const left=op.closeEnd-performance.now();
      if(left>0)op.timer=setTimeout(expired,left);else expired();
      return;
    }
    const retry=op.stage==='checking'&&!op.revive&&[undefined,'unavailable','refresh','pending'].includes(reason);
    const detail=reason==='refresh'?'The bot list changed.':reason==='pending'?'Another check is in progress.':'The PC couldn’t confirm this window is ready.';
    finish(op,explanations.get(reason)??(retry?detail+' No close was requested. Check again from this phone.':'Check Bots and Retired. The request won’t be repeated.'));
    if(retry){op.recheck=true;again.hidden=false;}
    if(!sent&&!op.revive)queueMicrotask(()=>{if(authorized())home.refresh();});
  }
  function observe(inventory=false){
    const op=operation;
    if(active()&&!selection&&!request&&!busy)draw();
    if(op?.project){
      // Only a newly accepted PC1 inventory can corroborate this exact close.
      // Pending records carry the revision but a different, non-routable target.
      if(inventory&&!op.revive&&current(op)&&['sending','settling'].includes(op.stage)&&performance.now()<op.closeEnd){
        const matches=home.projects().filter(r=>r.revision===op.revision);
        const [row]=matches,b=op.bot;
        if(matches.length===1&&row.pcId==='pc1'&&row.target===b.target&&!row.checkPc&&row.state==='offline'&&
           row.name===b.name&&row.folder===b.folder){
          projectClosed(op);op.controller.abort(); // release any stalled phone response
        }
      }
      if(!['checking','ready'].includes(op.stage))return;
      const reason=home.projectReason(op.bot);if(reason)projectFailure(op,reason);
    }else if(op&&!op.revive&&!eligible(op))invalidate(op);
  }
  again.onclick=()=>{
    const op=operation;
    if(!op?.recheck||op.stage!=='done'||!current(op)||again.hidden)return;
    dismiss();void project(op.bot,true);
  };
  async function project(b,recheck=false){
    const revive=!!b.revision;
    if(!authorized()||operation||busy||confirm.open||(revive?!active()||selection||request:panel.open))return;
    const op=operation={project:true,bot:b,revive,controller:new AbortController(),stage:'checking'};
    part('glyph').replaceChildren(glyph(b.name));part('name').textContent=b.display??b.name;
    part('device').textContent=[b.pc,b.folder].filter(Boolean).join(' · ');
    heading.textContent=revive?'Revive this project?':'Retire this window?';
    note.textContent=revive?'Open the same saved chat, folder and model. No message will be sent.':
      'Close this window and keep its chat and files. Scheduled work or typing at the moment it closes could be missed.';
    feedback.textContent=revive?'':'Checking the window…';action.hidden=false;action.disabled=true;
    action.textContent=revive?'Revive':'Retire';cancel.textContent='Cancel';sheet.showModal();
    const reason=home.projectReason(b);if(reason)return projectFailure(op,reason);
    const start=performance.now();let revision=b.revision,release;
    if(!revive)try{
      op.timer=setTimeout(()=>{op.controller.abort();if(op.stage==='checking')projectFailure(op);},7500);
      release=await home.beforeProjectCheck(op.controller.signal,recheck);
      if(!current(op)||op.stage!=='checking')return;
      const changed=home.projectReason(b);if(changed)return projectFailure(op,changed);
      const r=await post('/bots/project',{t:'project-check',input:{target:b.target}},op.controller.signal);
      if(!current(op)||op.stage!=='checking')return;
      if(r.status!==200)return projectFailure(op,r.status===409?'refresh':r.status===429?'pending':r.status===403?'changed':undefined);
      const result=await r.json();if(!current(op)||op.stage!=='checking')return;
      if(result.refusal)return projectFailure(op,result.refusal==='draft'?'pc-draft':result.refusal);
      const draft=exact(result,['target','revision','draft'])&&result.draft===true;
      check((draft||exact(result,['target','revision']))&&result.target===b.target&&opaque(result.revision));revision=result.revision;
      if(draft){
        op.discard=true;heading.textContent='Could not confirm';
        note.textContent="There is unsent text in this bot's PC window";
        action.textContent='Discard it and retire';
      }
    }catch{if(op.stage==='checking')projectFailure(op);return;}
    finally{release?.();}
    clearTimeout(op.timer);const changed=home.projectReason(b);if(changed)return projectFailure(op,changed);
    op.stage='ready';op.revision=revision;op.end=start+45000;
    op.timer=setTimeout(()=>projectFailure(op,'expired'),Math.max(0,op.end-performance.now()));
    feedback.textContent='';action.disabled=false;
  }
  async function commitProject(op){
    if(op.stage!=='ready')return;
    const {bot:b,revive,revision}=op;
    const reason=home.projectReason(b);if(reason||performance.now()>=op.end)return projectFailure(op,reason??'expired');
    clearTimeout(op.timer);op.stage='sending';action.disabled=cancel.disabled=true;
    feedback.textContent=revive?'Opening the saved chat…':'Waiting for the window to close…';
    if(!revive)op.closeEnd=performance.now()+20000;
    else draw();
    op.timer=setTimeout(()=>op.controller.abort(),revive?START_RESPONSE_MS:20000);
    try{
      if(op.discard)note.textContent='Checking the same window and draft…';
      const r=await post('/bots/project',{t:revive?'project-revive':'project-close',input:{target:b.target,revision,...(op.discard?{discard:true}:{})}},op.controller.signal);
      check(r.status===200);const x=await r.json();if(!current(op)||op.stage!=='sending')return;
      if(x.refusal)return projectFailure(op,x.refusal==='draft'?'pc-draft':x.refusal);
      check(x.target===b.target&&x.revision===revision&&(revive?exact(x,['target','revision','successor'])&&viewerKey(x.successor)&&x.successor!==b.target:
        exact(x,['target','revision','closed'])&&x.closed===true));
      if(!revive)return projectClosed(op);
      reset();finish(op,'The same chat is open on the PC. No message was sent.',true);
      action.hidden=action.disabled=true;
    }catch{projectFailure(op);}finally{if(current(op)){if(revive&&active())draw();home.refresh();}}
  }
  async function begin(b,revive){
    if(!authorized()||operation||busy||confirm.open||b?.pcId!=='pc1')return;
    if(revive?(!active()||selection!==b||dock.hidden||watch?.readyState!==1):(!home.idle(b)||panel.open))return;
    const op=operation={bot:b,revive,controller:new AbortController(),stage:revive?'ready':'checking'};
    const label=revive?title.textContent:b.name;
    part('glyph').replaceChildren(glyph(b.name,b.home?.icon));part('name').textContent=label;
    part('device').textContent=[b.pc,b.home?.folder,`ID: ${b.id}`].filter(Boolean).join(' · ');
    heading.textContent=revive?'Revive this bot?':'Retire this bot?';
    note.textContent=revive?`Reopen this conversation on ${b.pc} without sending a message.`:
      `Close the idle window on ${b.pc} and keep the chat and project files. You can resume from Retired.`;
    feedback.textContent=revive?'':'Checking the window…';
    action.hidden=false;action.disabled=!revive;action.textContent=revive?'Revive bot':'Retire bot';
    cancel.textContent='Cancel';sheet.showModal();
    if(revive)return;
    const start=performance.now();
    op.timer=setTimeout(()=>invalidate(op,notices.get('expired')),7500);
    try{
      // Share the existing PC1 read barrier. A background poll must not
      // retire this page's own signed sample between check and confirmation.
      op.release=await home.beforeProjectCheck(op.controller.signal,true);
      if(!eligible(op)||op.stage!=='checking')return invalidate(op);
      // The window can have gone idle just before the scheduler or link
      // settles. Only repeat an explicit, uncommitted readiness refusal.
      let r;
      for(const pause of [0,250,650,1200]){
        if(pause){
          if(performance.now()+pause+1200>=start+7500)break;
          await new Promise(resolve=>setTimeout(resolve,pause));
          if(!eligible(op)||op.stage!=='checking')return invalidate(op);
        }
        r=await post('/bots/retire-check/'+b.id,{},op.controller.signal);
        if(r.status!==503||!['busy','changed'].includes(r.headers.get('X-Pinen-Retire-Notice')))break;
      }
      if(r.status!==200)return invalidate(op,notice(r));
      const grant=await r.json(),left=grant?.until-relayNow();
      check(eligible(op)&&op.stage==='checking'&&exact(grant,['revision','until'])&&opaque(grant.revision)&&
        Number.isSafeInteger(grant.until)&&left>0&&left<=7500&&grant.until<=expiry);
      op.until=grant.until;op.end=Math.min(start+7500,performance.now()+left);op.revision=grant.revision;
      clearTimeout(op.timer);op.timer=setTimeout(()=>invalidate(op,notices.get('expired')),Math.max(0,op.end-performance.now()));
      op.stage='ready';feedback.textContent='';action.disabled=false;
    }catch{invalidate(op);}
  }
  // A lost HTTP receipt can follow the transaction. The retired catalog
  // stores the exact PC-issued preflight revision. Absence is not proof.
  async function settleManaged(op,message){
    clearTimeout(op.timer);op.controller.abort();
    op.controller=new AbortController();op.stage='settling';
    const {signal}=op.controller,b=op.bot;
    op.timer=setTimeout(()=>op.controller.abort(),9000);
    heading.textContent=op.revive?'Confirming revival…':'Confirming retirement…';feedback.textContent='';
    note.textContent='Checking the saved chat. The request won’t be repeated.';
    cancel.disabled=false;cancel.textContent='Back to Bots';action.hidden=true;
    const end=performance.now()+9000;
    for(const delay of [0,300,800,1300,1700,2000,2000]){
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      if(!current(op)||signal.aborted||performance.now()>=end)break;
      try{
        if(op.revive){
          const check=await post('/bots/revived/'+b.id,{revision:b.revision},signal);
          if(!current(op)||signal.aborted||performance.now()>=end)break;
          if(check.status===204){finish(op,`The same conversation reopened on ${b.pc}. No message was sent.`,true);return;}
          if(check.status===401||check.status===403)break;
          continue;
        }
        const row=(await catalog(signal)).find(x=>x.id===b.id);
        if(!current(op)||signal.aborted||performance.now()>=end)break;
        if(row?.pcId==='pc1'&&row.pc===b.pc&&row.revision===op.revision){
          finish(op,`The window closed on ${b.pc}. The chat is in Retired and your files are unchanged.`,true);return;
        }
        if(row)break;
      }catch{if(signal.aborted)break;}
    }
    if(current(op))finish(op,message);
  }
  function leaveSheet(){if(operation?.stage!=='sending')dismiss();}
  cancel.onclick=leaveSheet;sheet.oncancel=e=>{e.preventDefault();leaveSheet();};
  sheet.onclose=()=>{if(!sheet.open)dismiss();};
  action.onclick=async()=>{
    const op=operation;if(!op||!current(op)||action.disabled)return;
    const {bot:b,revive}=op;
    if(op.stage==='done'&&op.ok){
      if(!revive){dismiss();open.click();return;}
      if(home.open(b))dismiss();else feedback.textContent='Check Bots for the live chat.';
      return;
    }
    if(op.project)return commitProject(op);
    if(op.stage!=='ready'||!eligible(op)||(!revive&&(relayNow()>=op.until||performance.now()>=op.end))){invalidate(op);return;}
    clearTimeout(op.timer);op.stage='sending';action.disabled=cancel.disabled=true;
    feedback.textContent=revive?'Checking the saved conversation…':'Waiting for the window to close…';
    const signal=op.controller.signal;
    try{
      if(revive){
        busy=true;recheck?.abort();recheck=null;
        op.timer=setTimeout(()=>op.controller.abort(),9000);
        const live=(await catalog(signal)).find(x=>x.id===b.id);
        check(eligible(op)&&live?.revision===b.revision&&live.pc===b.pc&&live.name===b.name);
        op.release=await home.beforeProjectCheck(signal,true);
        check(eligible(op));
        clearTimeout(op.timer);
        // Success closes the saved watch server-side. Detach only after the
        // fresh assignment check so its close cannot interrupt the receipt.
        reset();feedback.textContent=`Opening the saved conversation on ${b.pc}…`;
      }
      op.timer=setTimeout(()=>op.controller.abort(),revive?START_RESPONSE_MS:20000);
      const revision=revive?b.revision:op.revision;
      // Once admitted, closure and startup have independent settlement
      // deadlines. Resume polling even if the HTTP response stalls.
      setTimeout(op.release,7500);op.submitted=true;
      const result=await post(`/bots/${revive?'revive':'retire'}/${b.id}`,{revision,confirm:b.id},signal);
      if(!current(op))return;
      if(result.status!==204&&(result.status<500||!revive&&notice(result))){
        finish(op,(notice(result)??'The PC did not accept this request.')+' Check Bots and Retired. The request won’t be repeated.');return;
      }
      check(result.status===204);
      finish(op,revive?`The same conversation is open on ${b.pc}. No message was sent.`:
        `The window closed on ${b.pc}. The chat is in Retired and your files are unchanged.`,true);
    }catch{
      if(!current(op))return;
      if(revive&&panel.open)reset();
      const message='Check Bots and Retired before doing anything else. The request won’t be repeated.';
      if(op.submitted)await settleManaged(op,message);else finish(op,'The saved chat could not be checked. No request was sent.');
    }finally{if(current(op))home.refresh();}
  };
  get('revive').onclick=()=>begin(selection,true);
  function stop(){
    recheck?.abort();recheck=null;request?.abort();request=null;clearTimeout(watchTimer);
    const old=watch;watch=null;old?.close();
    if(confirm.open)confirm.close();question.textContent='';chat.replaceChildren();dock.hidden=true;
    selection=null;busy=false;yes.disabled=false;
  }
  function reset(){
    stop();rows=[];page=null;list.replaceChildren();status.textContent=query.value=get('device').textContent=get('total').textContent='';
    title.textContent='Retired';scroll=0;
    if(panel.open)panel.close();
  }
  function access(exp){
    clearTimeout(expiryTimer);expiry=exp*1000;
    const age=Math.max(0,Math.min(15000,expiry-relayNow()));deadline=performance.now()+age;
    open.hidden=!age||document.hidden||!menu.open;
    if(open.hidden){dismiss();reset();}else {
      expiryTimer=setTimeout(()=>access(0),age);
      if(panel.open&&!request&&!recheck&&!busy)void refresh();
    }
  }
  // A current owner hint is not evidence of a current assignment. While
  // browsing, recheck the exact row at the ordinary catalog cadence.
  async function refresh(){
    const r=recheck=new AbortController(),timer=setTimeout(()=>r.abort(),9000);
    try{
      const next=await catalog(r.signal);
      if(!active()||recheck!==r||busy)return;
      const same=next.length===rows.length&&next.every((b,i)=>b.id===rows[i].id&&b.revision===rows[i].revision&&b.name===rows[i].name&&b.pc===rows[i].pc);
      if(!same){
        if(selection)return access(0);
        rows=next;draw();
      }
    }catch{if(recheck===r)access(0);}finally{clearTimeout(timer);if(recheck===r)recheck=null;}
  }
  function draw(){
    const needle=query.value.trim().toLowerCase(),out=[];
    const counts=new Map(),seen=new Map();
    for(const b of rows)counts.set(b.name,(counts.get(b.name)??0)+1);
    for(const b of rows){
      const order=(seen.get(b.name)??0)+1;seen.set(b.name,order);
      if(!`${b.name} ${b.pc}`.toLowerCase().includes(needle))continue;
      const label=counts.get(b.name)>1?`${b.name} #${order}`:b.name;
      const row=node('button','record','');row.type='button';
      const copy=node('span','grow','');copy.append(node('b','title',label),node('span','line dim',b.pc));
      row.append(glyph(b.name),copy,node('span','soft','›'));
      row.addEventListener('click',()=>{if(active()&&!selection&&!request&&list.contains(row))show(b,label);});out.push(row);
    }
    const projects=home.projects?.()??[];
    for(const b of projects){
      if(!`${b.name} ${b.pc} ${b.folder??''}`.toLowerCase().includes(needle))continue;
      const row=node('button','record','');row.type='button';const copy=node('span','grow','');
      copy.append(node('b','title',b.name),node('span','line dim',[b.pc,b.folder].filter(Boolean).join(' · ')));
      const op=operation,opening=op?.project&&op.revive&&op.stage==='sending'&&current(op)&&
        b.pcId==='pc1'&&b.revision===op.revision&&b.name===op.bot.name&&b.folder===op.bot.folder&&(b.checkPc||b.target===op.bot.target);
      if(b.checkPc||opening){
        const info=node('div','record','');copy.append(node('span','line',opening?'Opening the saved chat…':'Check on the PC'));
        info.append(glyph(b.name),copy);out.push(info);continue;
      }
      row.append(glyph(b.name),copy,node('span','soft','Revive'));
      row.addEventListener('click',()=>{if(list.contains(row))void project(b);});out.push(row);
    }
    list.replaceChildren(...out);get('total').textContent=String(out.length);
    status.textContent=out.length?'':rows.length||projects.length?'No matching bots.':'Nothing retired yet.';
  }
  function browse(){
    stop();back.querySelector('span').textContent='Bots';title.textContent='Retired';get('device').textContent='';
    list.hidden=query.parentElement.hidden=get('total').hidden=false;chat.hidden=true;
    draw();list.scrollTop=scroll;back.focus({preventScroll:true});
  }
  async function load(note=''){
    browse();status.textContent='Loading retired bots…';list.replaceChildren();rows=[];
    const owner=page={},r=request=new AbortController(),timer=setTimeout(()=>r.abort(),9000);
    try{
      const data=await catalog(r.signal);if(!active()||page!==owner)return;
      rows=data;draw();list.scrollTop=scroll;if(note)status.textContent=note;
    }catch{if(page===owner)access(0);}finally{clearTimeout(timer);if(request===r)request=null;}
  }
  function show(b,label){
    scroll=list.scrollTop;selection=b;title.textContent=label;get('device').textContent=b.pc;
    back.querySelector('span').textContent='Retired';back.focus({preventScroll:true});
    list.hidden=query.parentElement.hidden=get('total').hidden=true;chat.hidden=false;status.textContent='Opening saved chat…';
    const model=viewModel(relayNow),url=new URL('/watch/'+b.id,location.origin);url.protocol=location.protocol==='https:'?'wss:':'ws:';url.searchParams.set('retired',b.revision);
    let ws;try{ws=watch=new WebSocket(url);}catch{access(0);return;}
    const current=()=>ws===watch&&selection===b&&active();
    const fail=()=>{if(watch===ws)access(0);};
    watchTimer=setTimeout(fail,9000);ws.onclose=ws.onerror=fail;
    ws.onmessage=event=>{
      if(!current())return;
      try{
        check(typeof event.data==='string'&&event.data.length<=MAX_SNAPSHOT_FRAME);
        if(event.data==='pong')return;
        const x=JSON.parse(event.data),s=model.state;
        check(x?.t==='snapshot'&&!x.online&&x.deleteBot===null&&x.labels?.bot===b.name&&x.labels.pc===b.pc&&
          (!s.viewer||(s.more&&x.viewer===s.viewer&&x.exp===s.exp&&x.base===s.base&&x.from===s.after))&&model.apply(x)&&model.hasAccess());
        check(!x.records.some(r=>Object.hasOwn(r.item,'ownerShell')));
        if(s.more){ws.send('next');return;}
        clearTimeout(watchTimer);watchTimer=setTimeout(fail,Math.min(2147483647,s.exp*1000-relayNow()));
        status.textContent=s.gap?'Some earlier messages are unavailable.':'';
        for(const item of s.items){
          if(!['user','assistant','withheld'].includes(item.kind))continue;
          chat.append(node('p',(item.role??item.kind)==='user'?'saved-user':'saved-reply',item.text??'•••'));
        }
        if(!chat.childElementCount)chat.append(node('p','dim','No messages in Remote history.'));
        dock.hidden=false;chat.scrollTop=chat.scrollHeight;
      }catch{fail();}
    };
  }
  function leave(){if(selection&&!busy)browse();else reset();}
  open.onclick=()=>{if(authorized()&&!panel.open){panel.showModal();void load();}};
  back.onclick=leave;query.oninput=()=>{if(active()&&!selection&&!request)draw();};
  panel.oncancel=e=>{e.preventDefault();leave();};
  panel.onclose=()=>{if(!panel.open)reset();};
  get('delete').onclick=()=>{
    if(!active()||busy||!selection||dock.hidden||watch?.readyState!==1)return;
    question.textContent=`Hide ${title.textContent} on ${selection.pc}?`;confirm.showModal();
  };
  confirm.querySelector('.secondary').onclick=()=>confirm.close();
  yes.onclick=async()=>{
    if(!confirm.open||!active()||busy||!selection||dock.hidden||watch?.readyState!==1)return;
    recheck?.abort();recheck=null;
    const b=selection;busy=yes.disabled=true;confirm.close();dock.hidden=true;status.textContent='Checking saved chat…';
    const r=request=new AbortController(),timer=setTimeout(()=>r.abort(),9000);
    try{
      const live=(await catalog(r.signal)).find(x=>x.id===b.id);
      check(active()&&selection===b&&request===r&&watch?.readyState===1&&live?.revision===b.revision&&live.pc===b.pc&&live.name===b.name);
      // A successful archive closes all watching tabs, including this one.
      const old=watch;watch=null;old.close();clearTimeout(watchTimer);chat.replaceChildren();
      const result=await post('/bots/archive/'+b.id,{revision:b.revision,confirm:b.id},r.signal);
      if(active()&&request===r)void load(result.status===204?'Bot hidden. Files unchanged.':'Could not confirm. Check Retired.');
    }catch{if(request===r)access(0);}finally{clearTimeout(timer);if(request===r)request=null;}
  };
  menu.addEventListener('close',()=>access(0));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)access(0);});
  addEventListener('pagehide',()=>access(0));
  return {access,observe,project,retire:b=>begin(b,false),closing:id=>!!operation&&!operation.revive&&
    operation.bot.id===id&&current(operation)&&['sending','settling','done'].includes(operation.stage)};
}
