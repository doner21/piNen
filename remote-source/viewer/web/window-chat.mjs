import {displayText,exact,live as preview,item} from './display.mjs';
import {chatSurface,hook,sessionFetch} from './remote-templates.mjs';
import {opaque,botName} from './newbot-wire.mjs';
import {questionCard} from './phone-question.mjs';
import {questionFrame,sameQuestion,withinQuestionFrame} from './phone-question-wire.mjs';
import {mediaView} from './media-ui.mjs';
import {pendingLabel} from './sent-labels.mjs';
import {sentCards} from './sent-cards.mjs';
import {mediaFrame,mediaId,sameMedia,sentInfo,DOWN_FRAME as MEDIA_FRAME,MEDIA_HEADER} from './media-wire.mjs';
import {attachmentCompose} from './attachment-compose.mjs';
import {attachmentControls} from './attachment-controls.mjs';
import {ONE_SEND_HEADER,ONE_FILE_HEADER,needsOneFile} from './one-send-wire.mjs';

const ttl=7500,utf8=new TextEncoder();
const states={idle:'Idle',waiting:'Waiting for a PC prompt',working:'Working'};
import {remainingMs,screenMark} from './bots-wire.mjs';
const unknown='',failed='Not sent. Try again';
const skew="PC1’s clock is wrong. Check Windows time.";
const skewSend=skew+' Check the chat before trying again.';
function literal(text){
  return text.trim()&&utf8.encode(text).length<=32768&&!/^[^\S\n]*[!/]/m.test(text)&&
    !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(text.replace(/[\t\n]/g,''));
}
const unsupportedHistory=Symbol('unsupported history row');
// Only a bounded simple typed history row is classifiable. Malformed
// known rows, unsupported packet envelopes and transport errors stay on
// their ordinary recovery path; no unknown row can reach rendering.
const futureRole=line=>exact(line,['role','text'])&&typeof line.role==='string'&&/^[a-z][a-z0-9-]{0,31}$/.test(line.role)&&
  !['user','assistant','peer'].includes(line.role)&&displayText(line.text);
export function messages(x,result=[],classify=false){
  if(!exact(x,['state','revision','earlier','lines',...(opaque(x?.snapshot)?['snapshot']:[]),...(opaque(x?.next)?['next']:[])])||
    x.next&&(!x.snapshot||x.revision!==null||!x.lines?.length)||!Object.hasOwn(states,x.state)||
    typeof x.state!=='string'||typeof x.earlier!=='boolean'||!(x.revision===null||x.state==='idle'&&opaque(x.revision))||
    !Array.isArray(x.lines)||x.lines.length>64)return null;
  let unsupported=false;
  for(const line of x.lines){
    if(classify&&futureRole(line)){unsupported=true;result.push({role:line.role});continue;}
    if(line?.role==='peer'){
      const p=line.peer;
      if(!exact(line,['role','text','peer'])||!displayText(line.text)||!exact(p,['action','direction','bot','pc','outcome'])||
         !opaque(p.action)||!botName(p.bot)||!botName(p.pc)||!(p.direction==='in'?p.outcome==='delivered':p.direction==='out'&&['delivered','refused','unknown'].includes(p.outcome)))return null;
      result.push({...line});continue;
    }
    const more=line?.continued===true;
    if(!exact(line,more?['role','text','continued']:line?.role==='user'&&sentInfo(line.sent)?['role','text','sent']:['role','text'])||!['user','assistant'].includes(line.role)||!displayText(line.text))return null;
    if(more){if(result.at(-1)?.role!==line.role)return null;result.at(-1).text+=line.text;}
    else result.push({...line});
  }
  return unsupported?unsupportedHistory:result;
}

// The Bots dialog continues renewing its signed inventory underneath this
// sheet. Never borrow the active watch, its grants, URL, storage or composer.
export function windowChat(lookup,components,renew=()=>{},glyph){
  const dialog=document.getElementById('window-chat');
  const {header,thread:scroll,dock:footer,form,progress}=chatSurface(dialog,components.clone,true);
  const name=hook(header,'bot-name'),state=hook(header,'notice'),back=hook(header,'bots'),dot=header.querySelector('.dot');
  const note=footer.querySelector('.pr-feedback');note.dataset.pr='window-note';
  const log=hook(scroll,'thread'),draft=hook(form,'draft'),send=hook(form,'send');
  send.dataset.pr='window-send';log.classList.add('window');
  const sendIcon=send.querySelector('.send-glyph'),waitingLabel=document.createElement('span');
  waitingLabel.textContent='Sending…';waitingLabel.hidden=true;
  waitingLabel.setAttribute('aria-hidden','true');send.append(waitingLabel);
  function labelSend(waiting){
    if(waitingLabel.hidden===!waiting)return;
    waitingLabel.hidden=!waiting;
    send.setAttribute('aria-label',waiting?'Sending…':'Send message');
    if(sendIcon)sendIcon.style.display=waiting?'none':'';
    send.style.width=waiting?'max-content':'';
    send.style.justifySelf=waiting?'end':'';
    send.style.paddingInline=waiting?'12px':'';
  }
  const stopButton=document.createElement('button');
  stopButton.type='button';stopButton.className='pr-button';stopButton.textContent='Stop';stopButton.hidden=true;
  const resumeQueue=document.createElement('button');
  resumeQueue.type='button';resumeQueue.className='pr-button';resumeQueue.textContent='Resume queue';resumeQueue.hidden=true;
  const updateButton=document.createElement('button');
  updateButton.type='button';updateButton.className='pr-button';updateButton.textContent='Reload Remote';updateButton.hidden=true;
  header.append(stopButton,resumeQueue,updateButton);
  state.setAttribute('aria-live','polite');
  let stopTimer,stopUnsupported=!document.querySelector('meta[name="pinen-discovered-stop"][content="on"]');
  // Nil is a signed cache miss on older windows. Only a signed v8 cursor
  // in direct response to that opt-in identifies a whole-message suffix.
  const newest='00000000-0000-0000-0000-000000000000';
  const earlier=document.createElement('div'),failure=document.createElement('span'),retry=document.createElement('button');
  failure.textContent='Earlier messages did not load';
  earlier.className='pr-feedback';earlier.setAttribute('role','status');scroll.after(earlier);
  retry.type='button';retry.className='pr-button';retry.textContent='Retry';retry.setAttribute('aria-label','Retry');
  retry.onclick=()=>{
    const s=current;
    if(!s?.failedHistory||!active(s)||s.request)return;
    s.failedHistory=false;s.restarted=false;earlier.textContent='Loading earlier messages…';
    void request(s,nextRead(s));
  };
  function identify(label){
    name.textContent=label;header.querySelector('.glyph')?.remove();
    if(label)back.after(glyph(label));
    draft.placeholder=label?`Message ${label}…`:'';draft.setAttribute('aria-label',`Message ${label}`);
  }
  function resetView(){
    clearTimeout(stopTimer);stopButton.hidden=true;stopButton.disabled=true;resumeQueue.hidden=true;updateButton.hidden=true;
    progress(false);components.clearLocal();dot.className='dot offline';
    identify('');state.textContent=note.textContent=earlier.textContent='';log.replaceChildren();
  }
  let current,parked,warning,draftEdit=0;
  // Single document only. Keep complete display projections, not sessions,
  // connections, revisions, questions, pending input or transfer grants.
  const previews=new Map(),drafts=new Map();
  // Beyond the read lease retain plain display text only. Each fresh owner
  // inventory must still contain the exact window generation / session target.
  const historyText=new Map();
  let spare,tried=false,canWarm=false;
  const listLive=()=>!document.hidden&&components.listCurrent?.()===true;
  function clearText(target){
    if(target)historyText.delete(target);else historyText.clear();
    const s=current;
    if(s?.textOnly&&(!target||s.target===target)){
      s.textOnly=s.previewing=false;s.key=null;s.lines=[];s.rows=[];log.replaceChildren();
    }
  }
  function retainText(s){
    if(!listLive()||!lookup(s.target)||!s.lines.length)return;
    const lines=[];let size=0;
    for(let i=s.lines.length-1;i>=0;i--){
      const {role,text}=s.lines[i];if(size+text.length>65536)break;
      if(role==='peer')break;
      size+=text.length;lines.unshift({role,text});
    }
    if(!lines.length)return;
    historyText.delete(s.target);
    if(historyText.size>=64)historyText.delete(historyText.keys().next().value);
    historyText.set(s.target,{identity:s.identity,lines,earlier:s.earlier||lines.length<s.lines.length});
  }
  // Capture the live viewport, not a position from the moment we hid.
  // A reader may scroll the inert transcript while a fresh read is pending.
  function viewport(rows){
    const top=scroll.scrollTop,bottom=scroll.scrollHeight-scroll.clientHeight-top<56;
    const clip=scroll.getBoundingClientRect(),anchors=[];
    if(!bottom)for(const {node,item} of rows??[]){
      if(!item||node.parentNode!==log)continue;
      const rect=node.getBoundingClientRect();
      if(rect.bottom>clip.top&&rect.top<clip.bottom)anchors.push([node,rect.top-clip.top]);
    }
    return {top,bottom,anchors,replacements:new Map()};
  }
  function placeView({top,bottom,anchors,replacements}){
    if(bottom){scroll.scrollTop=scroll.scrollHeight;return;}
    for(const [old,y] of anchors){
      const node=replacements.get(old)??old;
      if(node.parentNode===log){scroll.scrollTop+=node.getBoundingClientRect().top-scroll.getBoundingClientRect().top-y;return;}
    }
    scroll.scrollTop=top;
  }
  function socket(query=''){
    const url=new URL('/newbot/window-live'+query,location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';
    return new WebSocket(url);
  }
  function discardSpare(){
    const ws=spare;spare=undefined;
    if(ws){clearTimeout(ws.idle);try{ws.close();}catch{}}
  }
  // One unbound upgrade per list visit. Never follow, name a target, read
  // history, mint a revision, send a heartbeat or retry on an idle list.
  function prepare(){
    if(!canWarm||tried||spare||dialog.open||current||parked||!listLive())return;
    tried=true;
    try{
      const ws=spare=socket();
      const drop=()=>{if(spare===ws)discardSpare();};
      ws.onerror=ws.onmessage=ws.onclose=drop;
      ws.idle=setTimeout(drop,20000);
    }catch{discardSpare();}
  }
  function saveDraft(s,needsRead,keepUpload=false){
    if(!s||!draft.value||controls.streaming()&&!keepUpload)return;
    const prior=drafts.get(s.target);
    drafts.set(s.target,{identity:s.identity,text:draft.value,start:draft.selectionStart,end:draft.selectionEnd,
      direction:draft.selectionDirection,needsRead:needsRead||prior?.identity===s.identity&&prior.needsRead});
  }
  function restoreDraft(s,authorized=false){
    const saved=drafts.get(s.target);
    if(!saved)return;
    if(saved.identity!==s.identity){drafts.delete(s.target);return;}
    if(saved.needsRead&&!authorized)return;
    drafts.delete(s.target);
    if(!draft.value){draft.value=saved.text;draft.setSelectionRange(saved.start,saved.end,saved.direction);}
  }
  function forget(target){
    for(const [key,p] of previews)if(!target||target===key){clearTimeout(p.timer);previews.delete(key);}
  }
  function waiting(s){
    if(!s||s.waiting||s.replaced||s.incompatible)return;
    // An unavailable or recovering read cannot confirm ongoing activity.
    // Hide the running timer without granting a send or discarding the queue.
    s.waiting=true;progress(false);state.textContent='';dot.className='dot offline';clearTimeout(warning);
    const stillWaiting=()=>selected(s)&&s.waiting&&!s.replaced;
    const late=()=>{if(stillWaiting())state.textContent='Catching up…';};
    // Keep fast opens free of status flashes, including an inert warm preview.
    if(s.ready)warning=setTimeout(late,2000);
    else warning=setTimeout(()=>{
      if(!stillWaiting())return;
      state.textContent='Connecting…';warning=setTimeout(late,1600);
    },400);
  }
  function remember(s){
    if(!s?.ready||!live(s)||s.partial||s.replaced||s.posting)return;
    forget(s.target);
    if(previews.size>=4)forget(previews.keys().next().value);
    const p={target:s.target,identity:s.identity,deadline:s.deadline,lines:s.lines,earlier:s.earlier,steps:s.steps,known:s.known};
    previews.set(p.target,p);
    p.timer=setTimeout(()=>{
      if(current?.previewing&&current.target===p.target){
        current.previewing=false;current.key=null;log.replaceChildren();
      }
      forget(p.target);
    },Math.max(0,Math.ceil(p.deadline-performance.now())));
  }
  function previewLast(s){
    const p=previews.get(s.target);
    if(s.ready||s.previewing)return;
    if(!p||s.identity!==p.identity||p.deadline<=performance.now()){
      const saved=historyText.get(s.target);
      if(saved?.identity===s.identity&&listLive()&&lookup(s.target)){
        s.textOnly=s.previewing=true;log.inert=true;
        render(s,saved.lines,saved.earlier);
      }
      return;
    }
    s.previewing=true;s.steps=p.steps;s.known=p.known;log.inert=true;
    render(s,p.lines,p.earlier);
  }
  const selected=s=>s&&s===current&&dialog.open&&!document.hidden;
  // Local keys include the PC for drafts, file cards, picker and reconnect.
  // Send only the opaque target over the selected PC's authenticated route.
  const route=s=>s.target.includes(':')?'?pc='+device(s.target):'';
  const packetFor=(s,input)=>{
    if(input.target!==s.target)throw Error();
    return route(s)?{...input,target:s.target.slice(s.target.indexOf(':')+1)}:input;
  };
  // The inventory target already includes the window/session generation.
  // Also require the same observed device and window identity, not a label alias.
  const identity=row=>JSON.stringify([row.pcId,row.target,row.type,row.name,row.folder]);
  const session=(target,row)=>({target,identity:identity(row),lines:[],queue:[],echo:[],failures:0,unsupported:0});
  const scope=()=>current&&active(current)&&live(current)&&!document.hidden?current:null;
  const files=document.createElement('section');files.className='window-files';log.after(files);
  let savedDownload,downloadTimer,savedUpload,uploadTimer;
  const media=components.hasMedia?mediaView({...components,scope:()=>scope()?.lane,binding:()=>scope()?.tab,
    receiveBlocked:()=>!!savedDownload&&!savedDownload.state.reason,
    room:()=>JSON.stringify(['window',current.target,current.lane.g]),position:()=>current.lines.length,
    visible:()=>!!scope(),access:()=>!!scope()&&!current.posting&&!transfer.status('up'),sendFrame,
    change:()=>{if(current&&!current.resetting){attachments.changed();drawFiles();}},
    allowUpload:()=>!savedUpload,
    uploadInterrupted:state=>showInterruptedUpload(current,state),
    uploaded:({after,text})=>{
      attachments.finishStream();
      if(after===draftEdit&&draft.value===text){draft.value='';drafts.delete(current.target);}
      current.uploadRoute=undefined;current.notice='';
    }
  }):null;
  const transfer=media?.transfer;
  const sent=media&&sentCards({...components,scope:()=>scope()?.mode&2?current.lane:null,
    async pull(lane,msg,valid){
      const s=scope(),end=performance.now()+5000;
      // Yield to the composer, pager and ordinary transfers. Renew the
      // existing stream between reads; never resume a write or a receipt.
      while(valid()&&performance.now()<end){
        if(!s||scope()!==s||s.lane!==lane||s.partial||s.failures)return;
        if(!s.request&&!s.exchange&&!s.posting&&!s.queue.length&&!controls.streaming()&&!receiving()){
          if(performance.now()-s.readAt>1950){await request(s,nextRead(s));continue;}
          return request(s,{target:s.target,tab:s.tab,direction:'down',media:msg});
        }
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    }});
  const dock=document.createElement('div');dock.className='window-questions';footer.append(dock);
  const question=components.hasMedia?questionCard({dock,clone:components.clone,scope:()=>scope()?.question,status:()=>'',beforeLayout(){
    const s=current;if(!selected(s)||!s.key)return;
    // The dock can shrink or grow on arrival, collapse or answer. Preserve
    // the viewport for a reader, and follow latest only if already there.
    const top=scroll.scrollTop,bottom=scroll.scrollHeight-scroll.clientHeight-top<56;
    return ()=>{if(selected(s))scroll.scrollTop=bottom?scroll.scrollHeight:top;};
  },changed(message){
    if(current&&message)current.notice=message;
    // Avoid ID collisions with an assigned question behind the dialog.
    for(const node of dock.querySelectorAll('[id],[aria-labelledby],[aria-controls]')){
      for(const key of ['id','aria-labelledby','aria-controls']){
        const id=node.getAttribute(key);if(id&&!id.startsWith('window-'))node.setAttribute(key,'window-'+id);
      }
    }
    check();
  }}):null;
  function validQuestion(q){
    return question&&questionFrame(q,'phone-question-show')&&q.card&&withinQuestionFrame(JSON.stringify(q))&&q.base===0&&opaque(q.g)&&opaque(q.id);
  }
  function showQuestion(s,q){
    if(!q){if(s.question){s.question=null;question?.sync();}return;}
    if(!validQuestion(q))throw Error();
    if(sameQuestion(s.question,q)){
      if(s.question.content!==JSON.stringify(q.card))throw Error();
      return;
    }
    s.notice='';controls.closeMenu();
    const ws={send(raw){
      const answer=JSON.parse(raw);
      if(scope()!==s||s.request||s.exchange||ws!==s.question?.ws||!sameQuestion(s.question,answer))throw Error();
      void request(s,{target:s.target,answer});
    }};
    s.question={ws,g:q.g,base:q.base,id:q.id,content:JSON.stringify(q.card)};
    question.frame(ws,q);
  }
  const controls=attachmentControls(form,{clone:components?.clone,stream:transfer,
    canControlStream:()=>!!scope()&&(!current.request||!transfer.status('up')?.canRetry),canUse:()=>!!scope()&&!current.posting&&!receiving(),changed:check});
  const attachments=attachmentCompose({identity:scope,current:scope,revision:()=>current,stream:transfer,
    enabled:{text:true,photo:true},onChange:controls.update});
  function receiving(){const x=transfer?.status('down');return x&&!x.reason&&x.phase!=='offered';}
  function drawFiles(){
    if(!media)return;
    const list=media.received(),nodes=new Map(Array.from(files.children,n=>[n.key,n]));
    const bottom=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<60;
    const incoming=transfer.status('down');
    let reveal;
    for(const item of list){
      let node=nodes.get(item.key);
      if(!node){
        node=document.createElement('div');node.key=item.key;files.append(node);
        // Save again belongs to an earlier receipt. Bring the new Receive
        // action into view once, by transfer id, even for identical names.
        if(incoming?.phase==='offered'&&incoming.id===item.id)reveal=node;
      }
      nodes.delete(item.key);media.drawReceived(node,item);
    }
    for(const n of nodes.values())n.remove();
    if(bottom||reveal)scroll.scrollTop=scroll.scrollHeight;
  }
  function clearFiles(){sent?.reset();media?.reset();files.item=undefined;files.replaceChildren();}
  function dropUpload(){clearTimeout(uploadTimer);uploadTimer=undefined;savedUpload=undefined;}
  document.addEventListener('pinen-access-ended',dropUpload,{once:true});
  function sweepUpload(){
    if(!savedUpload||savedUpload.state.interrupted)return;
    savedUpload.state=transfer.sweepDiscoveryUpload(savedUpload.state);
    clearTimeout(uploadTimer);uploadTimer=undefined;
    if(!savedUpload.state.interrupted)uploadTimer=setTimeout(sweepUpload,Math.max(1,transfer.discoveryUploadMs(savedUpload.state)));
  }
  function parkUpload(s){
    if(!s?.lane||!transfer)return;
    const tab=s.uploadRoute?.tab??s.tab, state=transfer.detachDiscoveryUpload();
    if(state){savedUpload={target:s.target,identity:s.identity,tab,state};sweepUpload();}
    else if(savedUpload?.target===s.target)savedUpload.proof=undefined;
  }
  function showInterruptedUpload(s,state){
    if(s!==scope())return;
    s.uploadRoute=undefined;
    if(state.committed){
      attachments.finishStream();s.notice='Upload not confirmed. Check this chat before sending again.';
    }else if(!attachments.restoreStream(state))s.notice='Upload interrupted. Choose the file again to send it.';
    else s.notice='';
    check();
  }
  function restoreUpload(s,stream,start){
    const saved=savedUpload;
    if(!saved||saved.target!==s.target||saved.proof===undefined||saved.proof>start||!active(s)||!listLive())return;
    dropUpload();
    if(saved.identity!==s.identity)return;
    if(saved.state.interrupted||stream?.g!==saved.state.g||!(stream.mode&1)||!transfer.attachDiscoveryUpload(saved.state)){
      showInterruptedUpload(s,saved.state.interrupted?saved.state:transfer.sweepDiscoveryUpload(saved.state,true));return;
    }
    s.uploadRoute={id:saved.state.id,tab:saved.tab,lane:s.lane};
  }
  function dropDownload(){clearTimeout(downloadTimer);downloadTimer=undefined;savedDownload=undefined;}
  document.addEventListener('pinen-access-ended',dropDownload,{once:true});
  function sweepDownload(){
    if(!savedDownload)return;
    savedDownload.state=transfer.sweepDiscoveryDownload(savedDownload.state);
    clearTimeout(downloadTimer);downloadTimer=undefined;
    if(!savedDownload.state.reason)downloadTimer=setTimeout(sweepDownload,Math.max(1,transfer.discoveryDownloadMs(savedDownload.state)));
    else if(current)drawFiles();
  }
  function parkDownload(s){
    if(!s?.lane||!transfer)return;
    const state=transfer.detachDiscoveryDownload();if(!state)return;
    // Receive is disabled in other chats while this document owns a
    // resumable checkpoint. Only an expired/terminal record can be replaced.
    const tab=s.downloadRoute?.id===state.id?s.downloadRoute.tab:s.tab;
    savedDownload={target:s.target,identity:s.identity,tab,state};sweepDownload();
  }
  function restoreDownload(s,stream,start){
    const saved=savedDownload;
    // A confirmed inventory for this target must precede the complete
    // history request. Ordinary polls in another chat cannot advance it.
    if(!saved||saved.target!==s.target||saved.proof===undefined||saved.proof>start||!active(s)||!listLive())return;
    if(saved.identity!==s.identity||stream?.g!==saved.state.g||!(stream.mode&2)){
      dropDownload();drawFiles();return;
    }
    // A new offer supersedes an incomplete download, not a dispatched
    // receipt. PC retains the previous exact-ID status beside its new offer.
    if(stream.offer&&stream.offer.id!==saved.state.id&&!saved.state.committed){
      dropDownload();drawFiles();return;
    }
    if(transfer.status('down')?.phase==='offered')transfer.withdrawOffer();
    s.downloadRoute={id:saved.state.id,tab:saved.tab,lane:s.lane};
    dropDownload();
    if(!transfer.attachDiscoveryDownload(saved.state)){s.downloadRoute=undefined;return;}
    if(!s.request)schedule(s);
  }
  function showDownloadOffer(s,stream){
    const offer=stream?.offer, saved=savedDownload;
    if(!offer){if(transfer?.status('down')?.phase==='offered')transfer.withdrawOffer();return;}
    if(saved?.state.committed&&saved.target===s.target&&saved.identity===s.identity&&saved.state.g===stream.g)return;
    const down=transfer.status('down');
    if(down?.committed&&s.downloadRoute?.id===down.id){
      // Keep the next offer off the previous receipt's lane. Do not cache
      // its advertisement: publish only from a complete current read once
      // the receipt is confirmed or has reached an honest unknown outcome.
      if(down.id===offer.id||down.phase!=='unconfirmed')return;
      transfer.dismiss('down',down.id);s.downloadRoute=undefined;
      s.notice='Previous file receipt not confirmed. No new saved copy was created.';
    }
    transfer.frame(s.lane.ws,offer);
  }
  // One bounded request at a time. Refresh the exact chat between chunks,
  // including a new one-use idle revision before publication. Never replay a POST.
  function sendFrame(lane,msg,direction){
    const s=scope();if(!s||s.lane!==lane)return false;
    if(s.exchange||s.request){
      if(msg.t==='media-cancel')s.cancel={lane,msg,direction};
      return false;
    }
    const fresh=msg.t==='media-open'||msg.t==='media-finish';
    if(msg.t==='media-open'&&!s.revision)return false;
    s.exchange=true;clearTimeout(s.poll);
    void exchange(s,lane,msg,direction,fresh);
    return true;
  }
  async function exchange(s,lane,msg,direction,fresh){
    const start=performance.now(),cancel=msg.t==='media-cancel';
    let answer;
    try{
      if(msg.t==='media-finish'||performance.now()-s.readAt>1950){
        do{await request(s,nextRead(s));}while(scope()===s&&s.partial);
      }
      const x=transfer.status(direction);
      if(scope()!==s||lane!==s.lane||performance.now()-start>=4900||fresh&&!s.revision||
         !cancel&&(x?.id!==msg.id||!['sending','receiving'].includes(x.phase)))return;
      if(!cancel&&!(direction==='down'?transfer.canSendDownload(msg.id):transfer.canSendUpload(msg.id)))return;
      const savedRoute=direction==='down'?s.downloadRoute:s.uploadRoute;
      const tab=savedRoute?.lane===lane&&savedRoute.id===msg.id?savedRoute.tab:s.tab;
      answer=await request(s,{target:s.target,tab,direction,media:msg,...(fresh?{revision:s.revision}:{})});
      if(answer&&!cancel&&scope()===s&&s.lane===lane)transfer.frame(lane.ws,answer);
      else if(!answer&&direction==='down'&&scope()===s&&!cancel)transfer.interrupted(lane,msg);
    }finally{
      if(!answer&&direction==='up'&&!cancel&&scope()===s&&s.lane===lane)transfer.interrupted(lane,msg);
      s.exchange=false;
      if(scope()===s){
        const x=transfer.status(direction);
        const statusSettled=msg.t==='media-status'&&direction==='down'&&(!x||x.phase==='unconfirmed');
        check();schedule(s,statusSettled||!x&&(msg.t==='media-finish'||msg.t==='media-received'));
      }
    }
  }
  // A route belongs to this document, target and socket only. Nothing in
  // the transport queues writes for reconnection. The first frame always
  // requests a fresh signed read; subsequent frames carry their own permits.
  function disconnect(s){
    const link=s.link;if(!link)return;
    s.link=null;link.pending?.reject(Error());link.ws.close();
  }
  function connect(s){
    if(spare?.readyState>1)discardSpare();
    // The unbound warm socket is on the PC1 relay. Never send PC2 a PC1 follow or vice versa.
    const ws=route(s)?socket(route(s)):spare??socket(),link=s.link={ws,n:0};
    if(ws===spare){spare=undefined;clearTimeout(ws.idle);}
    const lost=()=>{if(s.link!==link)return;disconnect(s);if(selected(s))reconnect(s);};
    ws.onerror=lost;
    ws.onclose=e=>{
      if(s.link!==link)return;
      if(e.code!==4001)return lost();
      // Legacy hosts expose only one subscription. Wait for interaction
      // instead of starting a reconnect fight between unattended tabs.
      s.replaced=s.catching=true;s.intent=s.revision=null;clearTimeout(s.poll);clearTimeout(s.expiry);
      disconnect(s);question?.reset();progress(false);dot.className='dot offline';
      state.textContent='Paused';check();
    };
    ws.onmessage=e=>{
      if(s.link!==link)return;
      try{
        if(!active(s)||typeof e.data!=='string'||utf8.encode(e.data).length>129024)throw Error();
        const x=JSON.parse(e.data);
        const valid=Number.isInteger(x.remainingMs)&&x.remainingMs>0&&x.remainingMs<=ttl;
        if(x.t==='change'){
          // A failed read revoked the subscription but not the transport.
          // Ignore its remaining changes until a fresh follow result.
          if(link.recovering)return;
          if(!valid||!exact(x,['t','n','known','remainingMs','output'])||x.n!==link.change+1||
            !live(s)||x.known!==s.known||s.partial)throw Error();
          link.change=x.n;
          if(x.output?.started===true){
            // An activity-only update does not replace Steps, media or
            // question state and cannot grant input or renew the read.
            if(!exact(x.output,['state','revision','unchanged','started'])||x.output.state!=='working'||x.output.unchanged!==s.known||x.output.revision!==null)throw Error();
            clearStop(s);s.busy=true;s.revision=null;s.timing?.working(link.ws,true);s.timing=null;
            dot.className='dot working';state.textContent=states.working;
            progress(true,true);draft.placeholder='Queue a message';check();return;
          }
          // A push is not a completed request. Reject it, but do not
          // count it as a solicited unsupported read or reuse its base.
          if(applyRead(s,{known:x.known},x.output,Math.min(s.deadline,performance.now()+x.remainingMs),performance.now()))s.unsupported=0;
          check();
          // On a slow link renew behind an already displayed reply, not
          // ahead of its tail delta or on the next tap. This is a read only.
          if(!drain(s)){
            if(s.busy&&s.link?.ready&&!s.request&&!s.exchange&&!s.partial&&!s.question&&
               x.output.lines?.at(-1)?.role==='assistant'&&s.deadline-performance.now()<4100&&
               link.followMs>180&&!s.queue.length)void request(s,nextRead(s));
            else schedule(s);
          }
          return;
        }
        const p=link.pending;
        if(!p||x.t!=='result'||x.n!==p.n||!(x.code===200?
          valid&&exact(x,['t','n','code','remainingMs','output']):[409,426,429,503].includes(x.code)&&exact(x,['t','n','code'])))throw Error();
        link.pending=null;if(p.follow&&x.code===200){link.change=0;link.ready=true;link.recovering=false;}
        p.resolve(x);
      }catch{lost();}
    };
    return link;
  }
  // Keep tap time with the unsubmitted item across a background follow.
  // Only arm the working observer when that particular text goes on wire.
  const taps=new WeakMap();
  function transmit(s,input,controller){
    const link=s.link??connect(s),{ws}=link;
    return new Promise((resolve,reject)=>{
      if(link.pending||ws.readyState>1||!link.ready&&!input.follow)return reject(Error());
      const n=++link.n;link.pending={resolve,reject,n,follow:input.follow};
      controller.signal.addEventListener('abort',()=>{if(link.pending?.n===n&&link===s.link)disconnect(s);},{once:true});
      const send=()=>{
        if(!active(s)||s.link!==link||ws.readyState!==1||ws.bufferedAmount>131072)return reject(Error());
        if(input.id){
          s.timing=taps.get(s.sending);taps.delete(s.sending);
          s.timing?.sent();
        }
        if(input.follow)components.marks?.step?.(log,'live');
        try{ws.send(JSON.stringify({n,input:packetFor(s,input),...(media&&input.follow?{history:true}:{})}));}catch{reject(Error());}
      };
      if(ws.readyState===1)send();else ws.onopen=send;
    });
  }
  const nextRead=s=>({target:s.target,...(s.partial?{page:s.partial.next}:s.known?{known:s.known}:
    !s.returning&&!s.ready&&!route(s)?{known:newest}:{})});
  function schedule(s,soon){
    if(!active(s)||s.exchange||s.request||s.failedHistory||s.incompatible)return;
    clearTimeout(s.poll);
    const cancel=s.cancel;s.cancel=null;
    if(cancel&&cancel.lane===s.lane&&sendFrame(cancel.lane,cancel.msg,cancel.direction))return;
    if(!s.partial&&!s.returning&&(transfer?.continueDiscoveryDownload()||transfer?.continueDiscoveryUpload()))return;
    const quick=s.busy||s.queue.length||s.fast>performance.now();
    // Count time spent reading toward the busy poll period. No overlap or idle speed-up.
    const gap=quick?Math.max(80,350-(s.readMs??0)):1800;
    if(s.link?.ready&&!s.failures&&!s.partial&&!s.catching&&!soon){
      // The PC's budget also pays for the signed inventory's return trip
      // and the SDK reserves 500 ms for acknowledgement. Renew the follow
      // early; a change near expiry must not keep postponing that renewal.
      s.poll=setTimeout(()=>request(s,nextRead(s)),Math.max(150,s.deadline-performance.now()-2400));return;
    }
    const delay=s.failures?Math.min(3000,300*2**Math.min(s.failures-1,4)):
      s.partial?0:s.moving?80:soon?40:Math.max(80,Math.min(gap,(s.deadline-performance.now())/2));
    s.poll=setTimeout(()=>request(s,nextRead(s)),delay);
  }
  // A native chooser can hide the browser. Its local selection must open
  // a new attachment session; never carry its old attachment token forward.
  let picker;
  controls.bind({...attachments,
    open(source){
      const token=attachments.open(source);
      if(!token)return null;
      picker={source,target:current.target,token};return picker;
    },
    picked(p,file){
      if(!p||p!==picker)return;
      if(!p.interrupted){picker=undefined;attachments.picked(p.token,file);return;}
      p.file=file;p.done=true;restorePick();
    }
  });
  function restorePick(){
    const p=picker,s=scope();
    if(!p?.interrupted||!p.done||!s||p.target!==s.target||!s.ready)return;
    picker=undefined;
    const token=attachments.open(p.source);
    if(token)attachments.picked(token,p.file);
    else if(p.file)s.notice='This window no longer accepts that attachment.';
    check();
  }
  function suspend(keepIntent=false){
    forget();discardSpare();tried=canWarm=false;
    const s=current;
    if(!s){if(parked&&!keepIntent){parked.intent=null;check();}return;}
    const view=viewport(s.rows);
    const reloadWork=!!(s.reloadWork||localReloadWork(s)||s.incompatible?.blocked);
    if(picker&&picker.target===s.target&&!s.posting){picker.interrupted=true;picker.token=null;}
    else picker=undefined;
    // Keep the painted transcript and editor in this document. The only
    // wire value retained from a complete read is its equality hint, never
    // a page cursor. A possibly submitted item can only be checked by ID.
    parked={target:s.target,identity:s.identity,key:s.key,rows:s.rows,lines:s.lines,earlier:s.earlier,steps:s.steps,
      known:(s.ready||s.returning)&&opaque(s.known)&&s.known!==newest?s.known:undefined,
      queue:s.queue.map(({id,text,role,expires,edit})=>({id,text,role,expires,edit})),
      echo:[...s.echo.map(item=>({...item})),...(s.sending?[{...s.sending,check:true}]:[])].slice(-16),
      notice:s.posting?unknown:s.notice,stopNotice:s.stopAsked?'Stop not confirmed. Check Pi.':s.stopNotice,
      intent:keepIntent?s.intent:null,reloadWork,
      incompatible:s.incompatible&&{target:s.incompatible.target,blocked:reloadWork,note:s.incompatible.note}};
    parkDownload(s);parkUpload(s);
    current=undefined;
    clearTimeout(warning);clearTimeout(stopTimer);clearTimeout(s.poll);clearTimeout(s.expiry);
    s.request?.abort();disconnect(s);
    // Old DOM handlers can still hold the detached session. Make that
    // session inert and scrub its authority as well as rejecting callbacks.
    Object.assign(s,{request:null,deadline:0,revision:null,partial:null,known:null,lane:null,tab:null,one:null,
      question:null,stopGrant:null,stopTicket:null,cancel:null,timing:null,sending:null,intent:null,queue:[],echo:[],rows:[],uploadRoute:null});
    log.inert=dock.inert=files.inert=true;
    draft.readOnly=false;updateButton.disabled=true;
    question?.reset();media?.suspend();clearFiles();controls.closeMenu();attachments.close();
    progress(false);dot.className='dot offline';state.textContent=note.textContent=earlier.textContent='';
    check();placeView(view);
  }
  function reconnect(s,readConflict=false,unsupported=false){
    if(!selected(s)||s.replaced||s.incompatible)return;
    if(!unsupported)s.unsupported=0;
    if(unsupported)s.loadingHistory=false;
    if(s.loadingHistory){
      if(!active(s))return close(false,device(s.target));
      if(readConflict&&!s.restarted&&!s.failedHistory){
        // An advancing leaf invalidates the cursor. Re-read once from a
        // new snapshot; never join its prefix to the previous suffix.
        s.restarted=true;
      }else{
        clearTimeout(s.expiry);clearTimeout(s.poll);clearTimeout(warning);
        s.failedHistory=true;s.partial=null;s.revision=null;s.catching=true;
        disconnect(s);s.request?.abort();check();
        earlier.replaceChildren(failure,retry);return;
      }
    }
    const link=s.link;
    // Only complete, transient read results are safe to recover in place.
    // A fresh follow binds the last complete snapshot. Never replay a
    // write, or reuse the failed cursor, revision, or subscription.
    if(readConflict&&link?.ws.readyState===1&&!link.pending&&(link.conflicts??0)<2){
      clearTimeout(s.expiry);link.ready=false;link.recovering=true;
      link.conflicts=(link.conflicts??0)+1;
    }else disconnect(s);
    s.revision=null;s.partial=null;s.moving=null;s.failures++;
    // Keep the exact window’s rendered snapshot, not its permission to act.
    // Explicit denial, removal and close still clear the projection.
    s.catching=true;
    if(!s.returning)waiting(s);
    if(!unsupported)components.clearLocal();
    check();
    if(!s.request)schedule(s);
  }
  const device=target=>target?.includes(':')?target.slice(0,target.indexOf(':')):'pc1';
  function inventory(confirmed,inconclusive,push=false,pc){
    const affected=key=>!pc||device(key)===pc;
    if(!document.hidden)for(const key of historyText.keys()){
      if(affected(key)&&(!confirmed||!listLive()||!lookup(key)))clearText(key);
    }
    if(!pc||pc==='pc1'){
      canWarm=!!confirmed&&push&&listLive();
      if(canWarm)prepare();else discardSpare();
      if(document.hidden)tried=false;
    }
    if(confirmed){
      for(const key of previews.keys())if(affected(key)&&!lookup(key)&&!inconclusive?.(key))forget(key);
      for(const [key,saved] of drafts){
        if(!affected(key))continue;
        const row=lookup(key);
        if(row&&saved.identity!==identity(row))drafts.delete(key);
        else if(!row&&!inconclusive?.(key))saved.needsRead=true;
      }
    }
    for(const [saved,drop] of [[savedDownload,dropDownload],[savedUpload,dropUpload]])if(saved&&affected(saved.target)){
      if(!confirmed||inconclusive?.(saved.target)||document.hidden)saved.proof=undefined;
      else{
        const match=lookup(saved.target);
        if(!match||identity(match)!==saved.identity)drop();
        else saved.proof??=performance.now();
      }
    }
    if(!dialog.open)return;
    const selection=current??parked,target=selection?.target,row=target&&lookup(target);
    if(!selection||!affected(target))return;
    if(confirmed&&!inconclusive?.(target)&&(!row||selection.identity!==identity(row)))return close(false,pc,!!row,true);
    if(document.hidden)return;
    if(!row||inconclusive?.(target)){
      if(current?.returning)suspend(true);
      else if(current)reconnect(current);
      return;
    }
    if(parked&&!current){
      if(!confirmed||!listLive())return;
      const p=parked;parked=undefined;
      const s=current=Object.assign(session(target,row),p,{returning:true,catching:true,queuePaused:!!p.queue.length});
      if(s.incompatible){
        // Keep the stopped-read/manual update state, but only after a
        // fresh exact inventory. Its previous asynchronous probe is dead.
        paintIncompatible(s);check();
        if(!s.incompatible.target)void probeChatUpdate(s,s.incompatible);
      }else void request(s,nextRead(s));
    }else if(current&&!current.incompatible&&!current.request&&!current.exchange&&(current.failures||current.queue.length&&!current.queuePaused&&row.state==='idle')){
      identify(row.name);void request(current,nextRead(current));
    }
  }
  function streamMode(stream){
    const mode=stream?.mode??0;
    if(stream&&(!media||!mediaId(stream.g)||![1,2,3].includes(mode)||
       !exact(stream,['g','mode',...(stream.offer?['offer']:[])])))throw Error();
    const offer=stream?.offer;
    if(offer&&(!(mode&2)||!mediaFrame(offer)||offer.t!=='media-offer'||offer.g!==stream.g||offer.base!==0))throw Error();
    return mode;
  }
  function capabilities(s,mask,stream,mode){
    if(s.lane?.g!==stream?.g||s.mode!==mode){
      if(!s.returning)s.key=null;
      if(transfer?.status('up')){parkUpload(s);renew();}
      s.resetting=true;clearFiles();s.resetting=false;s.one=undefined;
      s.mode=mode;s.tab=crypto.randomUUID();s.downloadRoute=s.uploadRoute=undefined;
      s.lane=mode?{g:stream.g,base:0,ws:{bufferedAmount:0}}:null;
      if(mode)transfer.frame(s.lane.ws,{t:'media-ready',g:stream.g,base:0,mode});
      drawFiles();
    }
    if(s.one!==mask){
      controls.closeMenu();attachments.close();s.one=mask;s.controlsUpdated=true;
      if(mask)attachments.oneSnapshot(s,mask);
      else attachments.changed();
    }
  }
  function close(keep=false,pc,replaced=false,inventoryOnly=false){
    clearTimeout(warning);
    const selection=current??parked;
    if(replaced)drafts.delete(selection.target);
    else saveDraft(selection,keep!==true,keep===true);
    if(keep!==true){
      // A device/global denial also affects drafts saved by earlier Back
      // taps. A confirmed inventory change only affects the missing rows.
      for(const [key,saved] of drafts)if(inventoryOnly?key===selection?.target:!pc||device(key)===pc)saved.needsRead=true;
    }
    if(keep===true){remember(current);parkDownload(current);parkUpload(current);}
    else for(const [saved,drop] of [[savedDownload,dropDownload],[savedUpload,dropUpload]]){
      if(saved&&(!pc||(inventoryOnly?saved.target===selection?.target:device(saved.target)===pc)))drop();
    }
    if(keep!==true&&pc){
      for(const key of new Set([...previews.keys(),...historyText.keys()])){
        if(device(key)===pc){forget(key);clearText(key);}
      }
      if(pc==='pc1'){discardSpare();tried=canWarm=false;}
    }else if(keep!==true){forget();clearText();discardSpare();tried=canWarm=false;}
    log.inert=false;picker=parked=undefined;
    const old=current;current=undefined;question?.reset();
    if(old){old.intent=null;disconnect(old);clearTimeout(old.poll);clearTimeout(old.expiry);old.request?.abort();}
    clearFiles();controls.closeMenu();attachments.close();
    for(const input of dialog.querySelectorAll('input[type=file]'))input.value='';
    draft.value='';draft.readOnly=false;draft.disabled=send.disabled=true;
    labelSend(false);resetView();
    if(dialog.open)dialog.close();
    if(keep===true&&old?.established&&lookup(old.target)?.push){tried=false;prepare();}
  }
  function active(s){
    const row=selected(s)&&!s.replaced&&lookup(s.target);
    return row&&s.identity===identity(row)?row:null;
  }
  const live=s=>!s.catching&&s.deadline>performance.now();
  function clearStop(s){
    s.stopGrant=null;s.stopAsked=false;s.stopTicket=null;s.stopNotice='';s.stopProbeAt=0;
  }
  function stopReady(s){return !!(s?.busy&&s.ready&&!s.partial&&!s.failedHistory&&device(s.target)==='pc1'&&active(s)&&live(s));}
  function stopFree(s){return !s.request&&!s.exchange&&!s.posting&&!s.sending&&!question?.busy();}
  function drawStop(s){
    clearTimeout(stopTimer);
    const now=performance.now(),ready=stopReady(s)&&!stopUnsupported;
    if(!ready&&s)s.stopGrant=null;
    const grant=s?.stopGrant,usable=ready&&grant?.until>now&&!s.stopAsked;
    stopButton.hidden=!usable;stopButton.disabled=!usable||!stopFree(s);
    if(!ready||s.stopAsked)return;
    if(stopFree(s)&&s.deadline-now>2500){
      const next=s.stopProbeAt??0;
      stopTimer=setTimeout(()=>{
        if(stopReady(s)&&stopFree(s)&&!s.stopAsked&&!stopUnsupported&&s.deadline-performance.now()>2500){
          s.stopProbeAt=performance.now()+5000;
          void request(s,{target:s.target,stopProbe:true});
        }
      },Math.max(0,next-now));
    }else if(usable)stopTimer=setTimeout(()=>check(),Math.ceil(grant.until-now));
  }
  stopButton.onclick=()=>{
    const s=current,grant=s?.stopGrant;
    if(!stopReady(s)||!stopFree(s)||s.stopAsked||!grant||grant.until<=performance.now())return;
    s.stopAsked=true;s.stopTicket={};s.stopGrant=null;s.stopNotice='Asking Pi to stop…';
    s.queuePaused=true;render(s);
    void request(s,{target:s.target,stop:grant.id});
  };
  resumeQueue.onclick=()=>{
    const s=current;
    if(!s?.queuePaused||!s.queue.length||s.busy||!active(s)||!live(s)||!s.revision||!stopFree(s))return;
    s.queuePaused=false;s.stopNotice='';render(s);check();drain(s);
  };
  function reportStop(s,ticket,outcome){
    if(!ticket||s.stopTicket!==ticket)return;
    ticket.outcome=outcome;
    s.stopNotice=ticket.idle?(outcome==='unknown'?'Pi is idle; Stop was not confirmed.':'Pi is idle.'):
      outcome==='requested'?'Stop requested. Waiting for Pi.':outcome==='refused'?'That turn can no longer be stopped.':'Stop not confirmed. Check Pi.';
  }
  const composeReady=(s,row)=>!!(s?.ready&&!s.returning&&!s.partial&&!s.failedHistory&&row&&live(s));
  const textBlocked=s=>!!(s.incompatible||s.replaced||s.question||question?.busy()||picker||s.exchange||
    receiving()||controls.streaming()||controls.hasChip()||controls.blocked());
  function check(){
    const s=current,editor=s??parked;
    const asking=!!question?.busy()&&!s?.incompatible;
    if(form.hidden!==asking)form.hidden=asking;
    dock.inert=!!parked||!!s?.catching||!!s?.request||!!s?.exchange;
    files.inert=!!parked||!!s?.catching||!!s?.request&&!s.exchange;
    drawStop(s);
    const row=active(s);
    resumeQueue.hidden=!(s?.queuePaused&&s.queue.length&&row&&!s.returning);
    resumeQueue.disabled=!row||s.busy||!live(s)||!s.revision||!stopFree(s);
    if(!editor)return;
    if(editor.intent&&editor.intent!==draft.value)editor.intent=null;
    if(s&&(!row||!live(s)))s.revision=null;
    const ready=composeReady(s,row),chip=controls.hasChip();
    const error=draft.value&&!literal(draft.value);
    const locked=!!(s&&!s.incompatible&&(s.posting&&!s.sending||controls.streaming()));
    if(draft.disabled)draft.disabled=false;
    if(draft.readOnly!==locked)draft.readOnly=locked;
    const disabled=!!(asking||picker||locked||editor.exchange||receiving()||error||editor.intent||
      (chip?(!ready||!s.revision||s.request||s.queue.length||!controls.canSend()||controls.blocked()||controls.isStream()&&savedUpload):
        !draft.value||editor.queue.length>=16||!ready&&textBlocked(editor)));
    if(send.disabled!==disabled)send.disabled=disabled;
    labelSend(!!editor.intent);
    if(s&&!s.returning){
      if(!s.reading||chip||!s.ready||s.controlsUpdated)controls.draw();
      s.controlsUpdated=false;
    }
    const message=editor.intent?'Sending…':error?'Use plain text up to 32,768 bytes. Commands aren’t supported.':
      (s&&(!s.returning||s.incompatible)&&(s.stopNotice||s.notice))||(editor.queue.length>=16?'Queue full. Wait for Pi.':
        chip&&!s?.revision&&!s?.request&&!controls.streaming()?'Attachments need an idle window.':'');
    if(note.textContent!==message)note.textContent=message;
  }
  function projected(p,lines){
    return Number.isInteger(p.before)&&lines.filter(x=>x.role==='user'&&x.text===p.text).length>p.before;
  }
  // Use position, not text equality, for a prefix join (duplicate rows
  // are legitimate). On a fresh snapshot reuse a surviving visible node.
  function readingAnchor(s){
    if(!s.loadingHistory||!s.rows?.length)return;
    const top=scroll.getBoundingClientRect().top;
    const i=s.rows.findIndex(r=>r.item&&r.node.getBoundingClientRect().bottom>top);
    if(i<0)return;
    const fromEnd=s.rows.length-i,node=s.rows[i].node,y=node.getBoundingClientRect().top;
    return joined=>{
      const row=joined?s.rows.filter(r=>r.item).at(-fromEnd)?.node:node;
      if(row?.parentNode===log)scroll.scrollTop+=row.getBoundingClientRect().top-y;
    };
  }
  function render(s,lines=s.lines,earlier=s.earlier,view){
    s.lines=lines;s.earlier=earlier;
    // History can beat the submission result. Suppress the extra drawing,
    // not the ID check. Repeated equal text is never proof of admission.
    const provisional=[...s.echo,...(s.sending?[s.sending]:[])];
    // A later matching history line retires the visual warning, never grants
    // an input permit. Each new line can hide only one provisional echo.
    const claimed=new Set(),pending=[];
    for(const p of provisional){
      let prior=0;
      const i=p.status||!Number.isInteger(p.before)?-1:lines.findIndex((x,n)=>x.role==='user'&&x.text===p.text&&prior++>=p.before&&!claimed.has(n));
      if(i>=0){claimed.add(i);continue;}
      pending.push(p.missing?{...p,status:'May not have been sent. Try again'}:p);
    }
    const visible=[...lines,...pending,...s.queue.map(item=>({...item,status:s.queuePaused?'Paused on phone':'Queued on phone · waiting for Pi'}))];
    const key=JSON.stringify([earlier,visible,s.steps]);
    if(s.key===key&&!(view&&s.rows?.some(r=>r.steps||r.item?.sent)))return;
    // Reuse only presentation, within this selection and grant. Consume
    // each occurrence once. Steps retain their own current detail binding;
    // attachment equality includes the complete trusted descriptor.
    const reusable=new Map();
    if(s.key)for(const row of s.rows??[]){
      if(!row.item||row.node.parentNode!==log)continue;
      const group=reusable.get(row.display)??[];group.push(row.node);reusable.set(row.display,group);
    }
    const bottom=!s.key||scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<56;
    const top=scroll.scrollTop;s.key=key;
    const nodes=[];
    if(earlier||!visible.length){
      const label=log.firstChild?.localName==='small'?log.firstChild:document.createElement('small');
      const title=earlier?'Recent messages':'No messages yet.';if(label.textContent!==title)label.textContent=title;nodes.push(label);
    }
    const context=s.context??={thread:log,valid:()=>scope()===s&&!s.failures,rows:()=>s.rows,sent};
    sent?.retain(lines.map(line=>line.sent));
    const items=visible.map(({role,text,status,sent,peer})=>({kind:role,text,status,sent,peer}));
    items.splice(lines.findLastIndex(x=>x.role==='user')+1,0,...(s.steps??[]));
    s.rows=components.rows(items);
    for(const row of s.rows){
      row.phase=row.item?.status;
      let old;
      if(row.item){
        row.display=JSON.stringify(row.item);old=reusable.get(row.display)?.shift();
        // Sent cards (like Steps) must bind fresh handlers. Never revive an
        // old effect just because its display descriptor compares equal.
        if(!view||!row.item.sent)row.node=old;
      }
      if(!row.node){
        if(row.item?.kind==='peer'){
          const {peer:p,text}=row.item,out=p.direction==='out';
          const card=row.node=document.createElement('article'),head=document.createElement('b'),body=document.createElement('div'),state=document.createElement('small');
          head.textContent=`${out?'↗ To':'↙ From'} ${p.bot} on ${p.pc}`;body.textContent=text;
          state.textContent=!out?'Bot request':p.outcome==='delivered'?'Delivered to prompt':p.outcome==='refused'?'Not sent · Nothing queued':'Delivery not confirmed · No automatic retry';
          card.className='peer-note';card.dataset.outcome=p.outcome;card.append(head,body,state);
        }else components.updateRow(row,undefined,context);
        if(row.item)row.node.classList.add(row.item.kind);
      }
      if(view&&old&&old!==row.node)view.replacements.set(old,row.node);
      nodes.push(row.node);
    }
    const keep=new Set(nodes);
    for(const child of Array.from(log.childNodes))if(!keep.has(child))child.remove();
    let next=log.firstChild;
    for(const node of nodes){
      if(node===next)next=next.nextSibling;else log.insertBefore(node,next);
    }
    if(!view)scroll.scrollTop=bottom?scroll.scrollHeight:top;
    components.refreshDetails();
  }
  // A lost result is NOT a refusal. Query the exact id, never its text or
  // the original permit. Only a newly authorised session can restore an echo.
  function reconcile(s){
    if(!s.link?.ready||s.request||s.exchange||s.partial||!live(s))return false;
    const item=s.echo.find(item=>item.check&&item.checked!==s.link);
    if(!item)return false;
    Object.defineProperty(item,'checked',{value:s.link,configurable:true});
    const ctrl=s.request=new AbortController(),timer=setTimeout(()=>ctrl.abort(),ttl);
    // Only a fresh authorized snapshot plus an unresolved ID check can
    // show this note. Keep listening: a late answer or history clears it.
    const unanswered=()=>{
      if(scope()!==s||s.request!==ctrl||s.partial||s.failures||!s.link?.ready||item.checked!==s.link||!item.check||!s.echo.includes(item))return;
      item.missing=true;render(s);
    };
    const gap=setTimeout(unanswered,1800);
    void transmit(s,{target:s.target,check:item.id},ctrl).then(x=>{
      if(!active(s)||s.request!==ctrl)return;
      if(x.code!==200){unanswered();return;}
      if(!exact(x.output,['id','outcome'])||x.output.id!==item.id)throw Error();
      item.missing=x.output.outcome==='unknown';
      if(x.output.outcome==='accepted'){
        item.check=false;if(projected(item,s.lines))s.echo=s.echo.filter(row=>row!==item);
      }
      if(x.output.outcome==='refused'){item.check=false;item.status=failed;}
      render(s);
    }).catch(()=>{if(active(s))reconnect(s);}).finally(()=>{
      clearTimeout(gap);clearTimeout(timer);if(current!==s||s.request!==ctrl)return;
      s.request=null;check();if(!reconcile(s)&&!drain(s))schedule(s);
    });return true;
  }
  // Dequeue BEFORE fetch. Only never-submitted text waits for a fresh idle grant.
  function expireQueue(s){
    while(s.queue.length&&s.queue[0].expires<=performance.now()){
      const expired=s.queue.shift();if(!draft.value)draft.value=expired.text;
      s.notice='Queue expired. Check the draft.';
    }
  }
  const textItem=text=>({id:crypto.randomUUID(),text,role:'user',expires:performance.now()+600000,edit:draftEdit});
  function drain(s,tap){
    const row=active(s);
    if(!row||s.incompatible||s.request||s.exchange||s.queuePaused||s.sending||s.partial||s.question||controls.streaming())return false;
    const queued=s.queue.length;expireQueue(s);if(s.queue.length!==queued)render(s);
    const promote=!s.queue.length&&s.intent===draft.value&&literal(draft.value)&&composeReady(s,row)&&!textBlocked(s);
    if((!s.queue.length&&!promote)||!s.revision||!live(s))return false;
    // Never submit a queued live text on the last sliver of a lease. The
    // ordinary follow timer obtains a new idle revision before dequeue.
    if(s.link?.ready&&s.deadline-performance.now()<2000)return false;
    if((!s.link?.ready&&row.state!=='idle')||s.deadline-performance.now()<250){
      if(!(s.renewAt>performance.now())){s.renewAt=performance.now()+1500;renew();}
      return false;
    }
    // Until this very dequeue the tap is not a queued item: a hide, edit
    // or close must never carry it forward as work to resume.
    if(promote){s.queue.push(textItem(s.intent));s.intent=null;draft.value='';s.notice='';}
    const item=s.sending=s.queue.shift();item.before=s.lines.filter(x=>x.role==='user'&&x.text===item.text).length;
    // Start the admitted write before layout. The echo is still drawn in
    // this same task, before any response can run.
    void request(s,{target:s.target,revision:s.revision,id:item.id,text:item.text});
    // One new plain-text tap at the end of an already drawn conversation.
    // No history or Step changed. Avoid serializing and walking the entire
    // transcript before the first frame. Reconcile normally on any result.
    if(tap===item&&s.sending===item&&s.key&&s.lines.length&&!s.queue.length&&!s.echo.length&&s.context){
      const [row]=components.rows([{kind:'user',text:item.text}]);
      row.display=JSON.stringify(row.item);components.updateRow(row,undefined,s.context);
      row.node.classList.add('user');s.rows.push(row);log.append(row.node);s.key=true;
    }else render(s);
    return true;
  }
  const incompatibleText='This chat can’t be read by this version of Remote.';
  const blockedText='Reload paused. Copy your draft or finish pending work in Pi first.';
  function samePause(s,p){return !!active(s)&&s.incompatible===p;}
  function localReloadWork(s){
    return s.queue.length>0||s.echo.some(item=>item.check)||s.exchange||s.posting||s.sending||s.cancel||
      s.stopAsked||s.stopTicket&&!s.stopTicket.idle||s.question||question?.busy()||
      picker||controls.hasChip()||controls.blocked()||controls.streaming()||transfer?.status('up')||transfer?.status('down');
  }
  function reloadSafe(s){
    // At incompatibility the parked draft is already in the editor. An
    // anchor or emptied editor isn't pending work; unresolved work is.
    return !s.incompatible?.blocked&&!s.reloadWork&&!draft.value&&!s.request&&!s.busy&&
      active(s)?.state==='idle'&&!localReloadWork(s);
  }
  function paintIncompatible(s){
    const p=s.incompatible;
    state.textContent=p.note||(p.target?'Update available, tap to reload':incompatibleText);
    updateButton.hidden=!p.target;updateButton.disabled=!!p.applying;
  }
  async function probeChatUpdate(s,p){
    const result=await components.probeChatUpdate?.(()=>samePause(s,p));
    if(!samePause(s,p))return;
    if(result?.kind==='available'){p.target=result.target;paintIncompatible(s);}
  }
  updateButton.onclick=async e=>{
    const s=current,p=s?.incompatible;
    if(!e.isTrusted||!p?.target||p.applying||!samePause(s,p))return;
    p.applying=true;p.note='';paintIncompatible(s);
    const result=await components.applyChatUpdate?.(p.target,dialog,()=>samePause(s,p)&&reloadSafe(s));
    if(!samePause(s,p)||result?.kind==='reloading')return;
    p.applying=false;
    if(result?.kind==='blocked')p.note=blockedText;
    else p.target=undefined;
    paintIncompatible(s);
  };
  function unsupportedRead(s){
    if(++s.unsupported<3){reconnect(s,false,true);return;}
    s.incompatible={};s.revision=null;s.partial=null;s.catching=true;
    clearTimeout(s.poll);clearTimeout(s.expiry);clearTimeout(warning);clearTimeout(stopTimer);
    disconnect(s);progress(false);dot.className='dot offline';
    // Never install the rejected snapshot or clear local media, question,
    // Stop/receipt state or text. Copy remains possible; writes stay fenced.
    s.intent=null;earlier.textContent='';paintIncompatible(s);
    void probeChatUpdate(s,s.incompatible);
  }
  async function request(s,input){
    if(!active(s)||s.request||s.failedHistory||s.incompatible)return;
    const packet=input.media,posting=!!input.id,stopping=!!(input.stopProbe||input.stop);
    const reading=!stopping&&!posting&&!packet&&!input.answer&&!input.check;
    if(s.returning&&!reading)return;
    const controller=s.request=new AbortController();
    const ticket=input.stop?s.stopTicket:null;
    const start=performance.now(),timer=setTimeout(()=>controller.abort(),stopping&&input.stopProbe?2200:ttl);
    clearTimeout(s.poll);if(!stopping&&(!packet||input.revision))s.revision=null;
    s.reading=reading;
    let outcome='unknown';
    if(posting){s.posting=true;s.notice='';}
    check();
    try{
      if(!active(s))return;
      let x,left;
      // A signed POST can report definitive denial; an upgrade failure
      // cannot. Rebind a live socket only after the complete fresh read.
      const follow=s.reading&&!s.returning&&!input.page&&active(s).push&&!s.legacy;
      const socket=follow||posting&&!input.attachment&&s.link?.ready;
      if(socket){
        const reply=await transmit(s,follow?{...input,follow:true,tail:true}:input,controller);
        if(!active(s)||controller.signal.aborted)return;
        if(follow&&!s.established&&reply.code===426){
          s.unsupported=0;
          disconnect(s);s.legacy=true;return;
        }
        if(posting&&[409,429].includes(reply.code)){outcome='refused';return;}
        if(follow&&[429,503].includes(reply.code))return reconnect(s,true);
        if(reply.code!==200)throw Error();
        // An older push won the race against our renewal. A response
        // relative to the superseded base cannot be spliced onto it.
        if(follow&&input.known&&input.known!==newest&&input.known!==s.known)return reconnect(s,true);
        left=reply.remainingMs;x=reply.output;
        if(performance.now()>=start+left)throw Error();
        if(follow){s.established=true;if(s.link)s.link.followMs=performance.now()-start;}
      }else{
      if(s.reading&&!input.page)components.marks?.step?.(log,'post');
      if(input.direction==='down'&&packet.t==='media-received')transfer.receiptDispatched(packet.id);
      if(input.direction==='up'&&packet.t==='media-finish'&&!transfer.finishDispatched(packet.id))return;
      const res=await sessionFetch('/newbot/window-chat'+route(s),{method:'POST',mode:'same-origin',credentials:'same-origin',
        cache:'no-store',redirect:'error',referrerPolicy:'origin',signal:controller.signal,
        headers:{'Content-Type':'application/json','X-Pinen-Window-Steps':'1','X-Pinen-Wide':'1',...(media?{'X-Pinen-Window-Features':'1','X-Pinen-Sent':'1'}:{}),
          ...(stopping?{'X-Pinen-Discovered-Stop':'1'}:{}),...(packet?{[MEDIA_HEADER]:input.direction==='up'?'1':'2'}:{}),...(input.attachment?{[ONE_SEND_HEADER]:'1'}:{}),
          ...(needsOneFile(input.attachment)?{[ONE_FILE_HEADER]:'1'}:{})},body:JSON.stringify(packetFor(s,input))});
      if(!selected(s)||controller.signal.aborted)return;
      if(stopping&&res.status===426){
        stopUnsupported=true;
        if(input.stop)reportStop(s,ticket,'unknown');
        return;
      }
      if(res.status===403||res.status===401){
        const item=s.sending;
        // Only the same explicitly denied HTTP text write can become a
        // draft. A newer edit (even a clear) wins; unknown writes stay echoes.
        if(posting&&!input.attachment&&s.request===controller&&item?.id===input.id&&item.text===input.text&&
           item.edit===draftEdit&&!draft.value&&!drafts.has(s.target)){
          drafts.set(s.target,{identity:s.identity,text:item.text,start:item.text.length,end:item.text.length,direction:'none',needsRead:true});
        }
        const pc=device(s.target);
        return close(false,res.status===403&&(route(s)||res.headers.get('X-Pinen-Device-Denied')===pc)?pc:undefined);
      }
      if(!active(s))throw Error();
      if(stopping&&res.status!==200){
        if(input.stop)reportStop(s,ticket,'unknown');
        return;
      }
      if(res.status===424){
        if(input.answer)question.reset(true);
        if(!posting&&!packet&&!input.answer)reconnect(s);
        s.notice=posting||input.answer||s.notice===skewSend||s.notice===unknown?skewSend:skew;
        return;
      }
      if(input.answer&&[409,429].includes(res.status)){question.reset();s.notice='Answer not accepted. Check Pi.';return;}
      if(posting&&[409,429].includes(res.status)){outcome='refused';return;}
      if(input.page&&[429,503].includes(res.status))return reconnect(s,true);
      if(res.status!==200)throw Error();
      const body=await res.text();if(utf8.encode(body).length>=(packet?MEDIA_FRAME+2048:128000))throw Error();
      const data=JSON.parse(body);left=remainingMs(res,ttl);
      if(!active(s))throw Error();
      if(controller.signal.aborted||!exact(data,['until','output'])||!Number.isSafeInteger(data.until)||
        !left||performance.now()>=start+left)throw Error();
      x=data.output;
      }
      if(input.stopProbe){
        if(!exact(x,['stopGrant']))throw Error();
        const g=x.stopGrant;
        if(g!==null&&(!exact(g,['id','ms'])||!opaque(g.id)||!Number.isInteger(g.ms)||g.ms<=0||g.ms>ttl))throw Error();
        if(stopReady(s)&&!s.stopAsked)s.stopGrant=g?{id:g.id,until:Math.min(start+g.ms,start+left)}:null;
        return;
      }
      if(input.stop){
        if(!exact(x,['stop','outcome'])||x.stop!==input.stop||!['requested','refused','unknown'].includes(x.outcome))throw Error();
        reportStop(s,ticket,x.outcome);
        return;
      }
      if(input.answer){
        if(!exact(x,['answer'])||!questionFrame(x.answer,'phone-question-result')||!sameQuestion(input.answer,x.answer))throw Error();
        question.frame(s.question.ws,x.answer);return;
      }
      if(packet){
        if(!exact(x,['media'])||!mediaFrame(x.media)||!sameMedia(packet,x.media)||
           !['media-ack','media-bytes','media-denied','media-done','media-unknown'].includes(x.media.t))return close();
        return x.media;
      }
      if(posting){
        if(!exact(x,['id','outcome'])||x.id!==input.id)throw Error();
        if(x.outcome==='accepted'){outcome='received';s.notice='';s.fast=performance.now()+5000;}
        else if(x.outcome==='refused'){outcome='refused';}
        else s.notice=unknown;
      }else if(!s.failedHistory&&applyRead(s,input,x,start+left,start))s.unsupported=0;
    }catch(error){
      if(current!==s)return;
      if(s.reading&&!controller.signal.aborted&&error===unsupportedHistory&&active(s)){unsupportedRead(s);return;}
      if(s.reading)s.unsupported=0;
      if(stopping){if(input.stop)reportStop(s,ticket,'unknown');}
      else if(input.answer){question.reset(true);s.notice='Answer not confirmed. Check Pi.';}
      else if(posting){s.notice='';if(s.link)reconnect(s);}
      else if(!packet)reconnect(s);
    }finally{
      clearTimeout(timer);
      if(current===s){
        s.request=null;s.posting=false;
        if(posting&&s.sending){
          const item=s.sending;s.sending=null;
          if(outcome==='refused'){item.status=failed;s.notice='';s.timing=null;}
          else if(outcome==='unknown')item.check=true;
          if(outcome!=='received'||!projected(item,s.lines))s.echo.push(item);
          if(s.echo.length>32)s.echo.shift();render(s);
        }
        if(input.attachment)controls.finish(outcome);
        check();s.reading=false;
        // A paged snapshot ends the subscription, not the socket. Resume
        // the exact cursor before draining queued input or checking IDs.
        if(input.stop&&active(s)){
          // Confirmation is a new read, not a replay, local state flip or send.
          void request(s,nextRead(s));
        }else if(input.page&&s.link&&!s.partial&&!s.failures&&active(s)&&!s.exchange){
          void request(s,nextRead(s));
        }else if(!reconcile(s)&&!drain(s))schedule(s,!!input.answer||posting&&(!s.link?.ready||outcome!=='received')||!s.ready||!!input.page);
      }
    }
  }
  function applyRead(s,input,x,deadline,start){
        const mask=x.one??0,stream=x.stream,prompt=x.question,steps=x.steps??[];
        if(Object.hasOwn(x,'steps')){
          if(x.next||!Array.isArray(x.steps)||steps.length>16||steps.some(step=>step?.kind!=='step'||!(step.state==='running'?preview(step):item(step))))throw Error();
          const {steps:unused,...rest}=x;x=rest;
        }
        if(Object.hasOwn(x,'question')){
          if(!validQuestion(prompt)||x.next||x.revision!==null||sameQuestion(s.question,prompt)&&s.question.content!==JSON.stringify(prompt.card))throw Error();
          const {question:unused,...rest}=x;x=rest;
        }
        if(Object.hasOwn(x,'stream')){
          if(!stream||x.next)throw Error();const {stream:unused,...rest}=x;x=rest;
        }
        if(Object.hasOwn(x,'one')){
          if(![1,2,3].includes(mask)||x.next)throw Error();
          const {one,...rest}=x;x=rest;
        }
        const mode=streamMode(stream);
        let lines,suffix,joined=false;
        const read=(body,base)=>messages(body,base?.map(line=>({...line})),true);
        if(input.known&&exact(x,['state','revision','unchanged'])){
          if(s.known!==input.known)throw Error();
          if(x.unchanged!==input.known||typeof x.state!=='string'||!Object.hasOwn(states,x.state)||
            !(x.revision===null||x.state==='idle'&&opaque(x.revision)))throw Error();
        }else{
          const prior=s.partial;
          if(input.page&&(!prior||prior.next!==input.page||prior.snapshot!==x.snapshot||prior.earlier!==x.earlier))throw Error();
          if(Object.hasOwn(x,'drop')){
            const {drop,...body}=x;
            if(!input.known||s.known!==input.known||prior||x.next||!opaque(x.snapshot)||x.snapshot===input.known||
               !Number.isInteger(drop)||drop<0||drop>s.lines.length)throw Error();
            const tail=read(body);
            if(tail===unsupportedHistory){if(s.lines.length-drop+body.lines.length>128)throw Error();throw unsupportedHistory;}
            if(!tail||s.lines.length-drop+tail.length>128)throw Error();
            lines=s.lines.slice(drop).concat(tail);
          }else lines=read(x,prior?.lines);
          if(!lines)throw Error();
          if(x.next){
            const seen=prior?.seen??new Set();if(seen.has(x.next)||seen.size>=128)throw Error();
            if(x.next[14]==='8'&&(input.known!==newest||prior||s.ready))throw Error();
            if(lines===unsupportedHistory)throw unsupportedHistory;
            seen.add(x.next);
            if(x.next[14]==='8'){
              suffix=lines;lines=[];
            }
            s.partial={lines,seen,next:x.next,snapshot:x.snapshot,earlier:x.earlier,suffix:suffix??prior?.suffix};
          }else{
            if(lines===unsupportedHistory)throw unsupportedHistory;
            if(prior?.suffix){
              if(!lines.length||lines.length+prior.suffix.length>128)throw Error();
              lines=lines.concat(prior.suffix);joined=true;
            }
            // Until the new complete transcript is installed, neither its
            // identity nor the superseded base can serve as an equality hint.
            s.partial=null;s.known=null;
          }
        }
        components.marks?.step?.(log,s.partial?'page':'data');
        clearTimeout(s.expiry);s.deadline=deadline;
        s.expiry=setTimeout(()=>{if(current===s&&!live(s))reconnect(s);},Math.max(0,Math.ceil(s.deadline-performance.now())));
        if(s.partial){
          if(s.link)s.link.ready=false;
          s.revision=null;
          if(s.returning)return; // No partial page can replace the retained display or grant effects.
          // A validated non-working page supersedes the last activity timer,
          // but only the complete joined read may make the composer ready.
          if(x.state!=='working')progress(false);
          if(suffix){
            const anchor=readingAnchor(s);
            clearTimeout(warning);s.waiting=false;s.loadingHistory=true;s.failures=0;
            earlier.textContent='Loading earlier messages…';log.inert=true;
            state.textContent=states[x.state];dot.className=`dot ${x.state}`;
            // Never expose attachment controls or grant state from this view.
            render(s,suffix.map(({role,text})=>({role,text})),true);
            anchor?.(false);
          }else if(!s.ready)waiting(s);
          else if(x.state==='working'){
            // Signed activity is useful before the final page. Never
            // display the partial transcript or mint a grant from it.
            s.busy=true;s.timing?.working(s.link?.ws,false);s.timing=null;
            dot.className='dot working';state.textContent=states.working;
            progress(true,!s.steps?.length);draft.placeholder='Queue a message';
            // A paged push ends its subscription. An older window can
            // append both messages and custom entries mid-turn; either
            // invalidates the page cursor. Re-follow the last COMPLETE
            // snapshot until page one is stable or the turn settles. The
            // fresh response owns the cursor; never splice across leaves.
            if(s.link&&input.known&&!input.page&&!s.exchange&&s.moving!==x.snapshot){
              s.moving=x.snapshot;s.partial=null;
            }else s.moving=null;
          }
          return;
        }
        s.failures=0;if(s.link)s.link.conflicts=0;
        const view=s.returning?viewport(s.rows):null;
        const anchor=view?undefined:readingAnchor(s);
        s.failedHistory=s.loadingHistory=false;earlier.textContent='';
        const preserve=s.previewing&&s.key&&scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop>=56?scroll.scrollTop:null;
        s.moving=null;s.textOnly=s.previewing=false;log.inert=false;forget(s.target);historyText.delete(s.target);
        clearTimeout(warning);s.waiting=false;
        s.readAt=performance.now();s.readMs=s.readAt-start;
        const caughtUp=s.catching;s.catching=false;
        capabilities(s,mask,stream,mode);
        if(caughtUp)media?.changed();
        if(x.state!=='working'){
          if(s.stopAsked&&x.state==='idle'&&s.stopTicket){
            s.stopAsked=false;s.stopGrant=null;s.stopTicket.idle=true;
            reportStop(s,s.stopTicket,s.stopTicket.outcome??'unknown');
            if(!s.queue.length)s.queuePaused=false;
          }else if(s.busy||s.stopAsked)clearStop(s);
        }else if(!s.busy)clearStop(s);
        s.busy=x.state==='working';s.steps=steps;
        if(s.busy&&s.timing){s.timing.working(s.link?.ws,false);s.timing=null;}
        progress(s.busy,!steps.length);dot.className=`dot ${x.state}`;
        const hint=s.busy?'Queue a message':`Message ${name.textContent}…`;
        if(draft.placeholder!==hint)draft.placeholder=hint;
        const caption=prompt?'Answer the question below':states[x.state];
        if(state.textContent!==caption)state.textContent=caption;
        if(s.notice===skew)s.notice='';
        s.revision=x.revision;
        if(view){expireQueue(s);s.queuePaused=!!s.queue.length;s.reloadWork=false;}
        if(lines&&JSON.stringify(lines)!==JSON.stringify(s.lines))s.echo=s.echo.filter(item=>item.status||item.check);
        render(s,lines,x.earlier,view);
        if(lines)s.known=x.snapshot;
        retainText(s);
        if(!anchor&&preserve!==null)scroll.scrollTop=preserve;
        showQuestion(s,prompt);s.ready=true;s.returning=false;restoreDraft(s,true);restorePick();anchor?.(joined);
        if(view){check();placeView(view);}
        restoreUpload(s,stream,start);
        restoreDownload(s,stream,start);
        showDownloadOffer(s,stream);
        // Only a fully applied logical snapshot (or exact unchanged) can
        // break an unsupported-read streak. A valid prefix cannot.
        return true;
  }
  send.addEventListener('click',e=>{
    check();const s=current,editor=s??parked;
    if(!editor||!dialog.open||document.hidden||send.disabled)return;
    if(!composeReady(s,active(s))){
      if(e.isTrusted&&!textBlocked(editor)&&literal(draft.value)){editor.intent=draft.value;check();}
      return;
    }
    if(!controls.hasChip()){
      const item=textItem(draft.value);
      if(!s.busy&&!s.queue.length&&!s.sending&&s.link?.ready)taps.set(item,screenMark(s.link.ws));
      s.queue.push(item);
      draft.value='';s.notice='';
      if(!drain(s,item)){render(s);schedule(s,true);}
      scroll.scrollTop=scroll.scrollHeight;check();return;
    }
    if(!active(s)||s.request||!s.revision||!live(s))return;
    if(controls.isStream()){
      s.notice='';if(!controls.startStream(draft.value,draftEdit))s.notice='Transfer not started.';check();return;
    }
    const chip=controls.hasChip(),capsule=chip?controls.take():null;
    if(chip&&!capsule)return;
    const text=draft.value,id=crypto.randomUUID();
    if(capsule)pendingLabel(s.lane?.g,id,capsule.name);
    s.sending={id,text:text||capsule.name||'Attachment',role:'user'};draft.value='';render(s);scroll.scrollTop=scroll.scrollHeight;
    void request(s,{target:s.target,revision:s.revision,id,text,...(capsule?{attachment:capsule.body}:{})});
  });
  function resumeLegacy(){
    const s=current;
    if(!s?.replaced||!selected(s)||s.posting||!lookup(s.target))return;
    // Reacquire only the read subscription. The old socket's attempted
    // writes have already been settled or marked uncertain, never replayed.
    s.replaced=false;s.waiting=false;state.textContent='Connecting…';
    reconnect(s);
  }
  window.addEventListener('focus',resumeLegacy);
  window.addEventListener('pagehide',()=>{
    // Release editor focus only on document departure, including if a
    // preceding visibility change already parked this chat.
    if(dialog.open&&document.activeElement===draft)draft.blur();
  },true);
  dialog.addEventListener('pointerdown',resumeLegacy,true);
  dialog.addEventListener('keydown',resumeLegacy,true);
  draft.addEventListener('focus',resumeLegacy);
  draft.addEventListener('input',()=>{
    draftEdit++;
    const editor=current??parked;
    if(editor){editor.intent=null;editor.notice='';drafts.delete(editor.target);}
    resumeLegacy();check();
  });
  function backToBots(){components.marks?.list();close(true);}
  back.addEventListener('click',backToBots);
  dialog.addEventListener('cancel',e=>{e.preventDefault();backToBots();});
  dialog.addEventListener('close',()=>{if(!dialog.open&&(current||parked))close();});
  function retireReason(target){
    if(drafts.has(target)||(parked?.target===target||current?.target===target)&&draft.value)return 'draft';
    if(parked?.target===target&&parked.queue?.length||current?.target===target&&current.queue.length)return 'queued';
    if(parked?.target===target||current?.target===target||dialog.open)return 'busy';
  }
  return {check,close,suspend,inventory,retireReason,hasDraft:()=>drafts.size>0,
    hasParkedMedia:()=>!!(savedDownload||savedUpload),opened:pc=>dialog.open&&(!pc||pc===device(current?.target??parked?.target)),open(target,label){
    const row=lookup(target);
    if(current||parked||!row)return;
    const s=session(target,row);
    components.marks?.chat(log,send,()=>selected(s)&&!s.replaced&&!document.querySelector('dialog[open]:not(#bots-menu):not(#window-chat)'),
      ()=>!!active(s)&&live(s)&&s.ready&&!!s.revision&&!s.request&&!s.busy&&!s.sending&&!s.queue.length);
    current=s;identify(label);restoreDraft(s);check();dialog.showModal();
    waiting(s);previewLast(s);
    if([savedDownload,savedUpload].some(saved=>saved?.target===target&&saved.proof===undefined))renew();
    void request(s,nextRead(s));
  }};
}
