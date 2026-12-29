import {pendingLabel} from './sent-labels.mjs';
import {screenMark} from './bots-wire.mjs';
import { exact, id, seq, viewerKey } from './display.mjs';
import {ONE_SEND_HEADER,ONE_FILE_HEADER,needsOneFile} from './one-send-wire.mjs';
import {decodePhoto} from './photo-wire.mjs';

import { catalogData, catalogPage, commandResult, phoneId as uuid } from './phone-command-wire.mjs';
const unknown = '',failed='Not sent. Try again';
const encoder = new TextEncoder();

export function phoneCompose({form,field,button,result,label,activity,picker,scope,check,changed,writable,route = () => null,sendRequest=fetch,attachments,covered=()=>false,binding=()=>null}) {
  // Reject oversized pastes intact instead of silently truncating the draft.
  field.removeAttribute?.('maxlength');
  let selected, permit, stop, pending, timer, stopTimer, wasWorking, pressed, parked;
  const mediaReceipts=new Map();
  const echoes=new Map();let timing;
  // Only text that has never left this document. No permits, commands,
  // uploads or unconfirmed sends enter this queue.
  const held=[];let drainScheduled=false;
  function discardHeld(){
    for(const item of held.splice(0)){clearTimeout(item.timer);item.phase=failed;}
  }
  function drain(){
    drainScheduled=false;
    const item=held[0],s=scope();
    if(!item)return;
    if(!check()||held[0]!==item||!matches(item,s)||!matches(item,scope())||item.address!==binding()||item.target!==route()||!matches(selected,s)){
      discardHeld();changed();return;
    }
    if(document.hidden||s.activity!=='idle'||covered()||pending||!permit||s.ws.readyState!==1)return;
    held.shift();clearTimeout(item.timer);
    if(performance.now()>=item.expires){item.phase=failed;changed();return;}
    echoes.delete(item.id);
    void submit(s,item.target,item.text,undefined,undefined,true);
  }
  function queued(after){
    const address=binding(),out=[];
    for(const [id,item] of echoes){
      if(item.address!==address)continue;
      if(item.line!=null&&item.line<=after){echoes.delete(id);continue;}
      out.push(item);
    }
    return out;
  }
  let mediaTotal=0;
  function forget(n){const m=mediaReceipts.get(n);if(m?.url)URL.revokeObjectURL(m.url);if(m)mediaTotal-=m.bytes;mediaReceipts.delete(n);}
  let requests = 0;
  const fits = globalThis.CSS?.supports('field-sizing','content');
  let menu, models, modelPage, choice, request, catalogTimer, catalogError, rendered;
  function dropSend() {
    clearTimeout(timer);
    clearTimeout(catalogTimer);
    const abandoned=pending;
    discardHeld();parked=timing=undefined;echoes.clear();
    abandoned?.abort.abort();
    pending = permit = selected = menu = models = modelPage = choice = request = catalogError = rendered = undefined;
    picker?.replaceChildren();
    for(const n of mediaReceipts.keys())forget(n);field.readOnly=false;
    field.value = result.textContent = '';
    if(abandoned?.media)attachments?.finish?.('unknown');
  }
  function drop() {
    dropSend();
    clearTimeout(stopTimer);
    stop?.abort?.abort();
    stop = pressed = undefined;
  }
  function pauseSend(keepStop=false){
    const row=pending;
    discardHeld();parked={address:selected?.address};
    pending=selected=permit=menu=models=modelPage=choice=request=catalogError=rendered=undefined;
    if(!keepStop){stop=pressed=undefined;clearTimeout(stopTimer);}
    clearTimeout(timer);clearTimeout(catalogTimer);row?.abort.abort();
    if(row){result.textContent=unknown;if(row.media)attachments?.finish?.('unknown');}
  }
  const modelText = x => `/model ${x.provider}/${x.model}`;
  const slash = () => field.value.trimStart().startsWith('/');
  function prepared() {
    if (choice && field.value === modelText(choice)) return {name:'/model',...choice};
    const command = menu?.find(x=>x.name !== '/model' && x.name === field.value);
    return command && {name:command.name};
  }
  function getCatalog(page) {
    if (!permit || request || selected.ws.readyState !== 1) return;
    const {ws,g,base} = selected;
    const id = crypto.randomUUID();
    request = {id,page};
    catalogError = undefined;
    catalogTimer = setTimeout(()=>{
      catalogError = request.page;
      request = undefined;
      draw();
    },5500);
    try { ws.send(JSON.stringify({t:'phone-catalog',g,base,id,page,key:permit})); }
    catch { clearTimeout(catalogTimer); catalogError = page; request = undefined; }
  }
  function drawPicker(shown) {
    if (!picker) return;
    const text = field.value;
    const choosingModel = text === '/model' && menu?.some(x=>x.name === '/model');
    picker.hidden = !shown || !slash() || !!choice;
    if (picker.hidden) return;
    if (menu === undefined && catalogError === undefined) getCatalog(null);
    else if (choosingModel && models === undefined && catalogError === undefined) getCatalog(0);
    const catalogState = request ? ['loading',request.page] : catalogError !== undefined ? ['retry',catalogError] : ['ready'];
    const view = JSON.stringify([text,menu,choosingModel ? [modelPage,models] : null,catalogState]);
    if (view === rendered) return;
    rendered = view;
    const doc = picker.ownerDocument;
    const caption = doc.createElement('div');
    caption.className = 'phone-picker-title';
    caption.textContent = choosingModel ? 'Models on this PC' : 'Commands on this PC';
    picker.replaceChildren(caption);
    const option = (title,description,action) => {
      const item = doc.createElement('button');
      item.type = 'button';
      const name = doc.createElement('span');
      name.textContent = title;
      item.append(name);
      if (description) {
        const line = doc.createElement('small');
        line.textContent = description;
        item.append(line);
      }
      item.addEventListener('click',()=>{ if (matches(selected,scope()) && item.parentNode === picker) action(); });
      picker.append(item);
    };
    const message = text => { const row = doc.createElement('p'); row.textContent = text; picker.append(row); };
    const insert = (value,model) => { choice = model; field.value = value; field.focus(); draw(); };
    const load = page => { getCatalog(page); draw(); };
    if (request && (request.page === null || choosingModel)) message('Loading from PC…');
    else if (catalogError !== undefined && (catalogError === null || choosingModel)) option('Try loading again',null,()=>load(catalogError));
    else if (choosingModel) {
      for (const model of models?.models ?? []) option(`${model.provider}/${model.model}`,null,()=>insert(modelText(model),model));
      if (!models?.models.length) message('No available models.');
      if (modelPage > 0) option('Previous models',null,()=>load(modelPage-1));
      if (models?.more) option('More models',null,()=>load(modelPage+1));
    } else {
      const query = text.trimStart().slice(1).toLowerCase();
      const found = menu?.filter(x=>x.name.slice(1).startsWith(query) || (!!query && x.description.toLowerCase().includes(query))) ?? [];
      for (const {name,description} of found) option(name,description,()=>insert(name));
      if (!found.length) message(menu?.length ? 'No matching phone commands.' : 'No phone commands available.');
    }
  }
  const matches = (x,s) => x && s && x.ws === s.ws && x.g === s.g && x.base === s.base;
  function draw() {
    const s = scope();
    const address=binding();
    if(parked && parked.address!==address)drop();
    if (selected && !matches(selected,s)) {
      if(address && selected.address===address)pauseSend();else drop();
    }else if(stop && !matches(stop,s))drop();
    const shown = !!matches(selected,s);
    const busy = !!s && (shown || !!stop) && s.activity === 'working';
    if(timing&&busy){timing.working(s.ws);timing=undefined;}
    const hasText = shown && !!field.value.trim();
    const chip=attachments?.hasChip();
    const streaming=attachments?.streaming?.();
    const square = busy && !!stop && ((!hasText && !chip) || (streaming && !shown));
    const holding=shown&&(s.activity==='waiting'||held.length>0);
    if(held.length&&(!shown||held[0].address!==address||!matches(held[0],s)||held[0].target!==route()))discardHeld();
    if(held.length&&!drainScheduled&&shown&&s.activity==='idle'&&!covered()&&!pending&&permit&&!document.hidden){
      drainScheduled=true;queueMicrotask(drain);
    }
    form.hidden = (covered()&&!holding) || (!shown && !square && !parked && !streaming);
    field.hidden = !shown && !parked && !streaming;
    field.readOnly=!!pending?.media||!!streaming;
    label.textContent = shown ? 'Watch + Send' : stop ? 'Watch + Stop' : 'Watch only';
    field.placeholder = busy || holding ? 'Queue a message' : `Message ${s?.bot ?? 'Pi'}…`;
    field.setAttribute('aria-label', `Message ${s?.bot ?? 'Pi'}`);
    if (shown && !fits) {
      field.rows = 1;
      while (field.rows < 6 && field.scrollHeight > field.clientHeight + 1) field.rows++;
    }
    button.dataset.action = square ? 'stop' : 'send';
    const action=square?'Stop':chip?'Send attachment':slash()?'Send command':busy&&hasText?'Queue message':'Send message';
    button.setAttribute('aria-label',action);
    if(holding&&!square)button.setAttribute('aria-label','Queue message');
    button.disabled = form.hidden || (square ? !stop.key || !!stop.attempt : holding ?
      !hasText||chip||streaming||slash()||held.length>=8||!!pending?.media : !!attachments?.blocked() || !shown || !permit || !!pending ||
      (chip ? slash() || !attachments.canSend() || (attachments.isStream?.()&&(busy||s.activity==='waiting')) : !hasText || (slash() && (!prepared() || s.activity === 'working' || s.activity === 'waiting'))));
    if(shown&&selected.instant&&permit&&!form.hidden&&!pending&&!streaming)
      writable?.(s.ws,!square&&!button.disabled);
    attachments?.draw();
    drawPicker(shown&&!streaming);
    const ended=wasWorking&&!busy;wasWorking=busy;
    if (ended) {
      clearTimeout(stopTimer);
      if (result.textContent.startsWith('Stop ')) result.textContent = '';
    }
  }
  function frame(ws,x) {
    const s = scope();
    if (!s || s.ws !== ws || x.base !== s.base) return;
    if (exact(x,['t','g','base','key',...(x.instant===true?['instant']:[])]) && x.t === 'phone-cap') {
      if (x.g === null && x.key === null && (selected || parked)) {
        if(attachments?.streaming?.()){if(selected)pauseSend(true);}
        else dropSend();
      }
      else if (x.g === s.g && id(x.g) && viewerKey(x.key)) {
        selected = {...s,address:binding(),instant:x.instant===true};permit=x.key;parked=undefined;
        if(selected.instant)for(const echo of echoes.values()){
          if(!echo.instant||echo.phase||echo.confirmed||echo.line!=null||echo.address!==selected.address||echo.checked===ws||pending?.id===echo.id)continue;
          echo.checked=ws;
          // No response is expected for an expired or absent receipt. Give
          // the caught-up watch a chance to answer the ID before warning.
          try{ws.send(JSON.stringify({t:'instant-check',message:{id:echo.id,g:s.g,base:s.base}}));}catch{}
          setTimeout(()=>{
            if(echoes.get(echo.id)!==echo||echo.checked!==ws||echo.confirmed||echo.line!=null||echo.phase||
               echo.address!==binding()||scope()?.ws!==ws||ws.readyState!==1)return;
            echo.missing=true;changed();
          },1800);
        }
      }
      changed(); return;
    }
    if (exact(x,['t','g','base','id','key']) && x.t === 'phone-stop-cap') {
      // Same-turn reannouncements only rearm Stop after a failed POST.
      if ((x.g === s.g || x.g === null) && x.id === null && x.key === null) {
        stop = undefined;
      } else if (x.g === s.g && uuid(x.id) && viewerKey(x.key) && (stop?.id !== x.id || stop.attempt === 'failed')) {
        stop = {...s,id:x.id,key:x.key};
        clearTimeout(stopTimer);
        if (result.textContent.startsWith('Stop ')) result.textContent = '';
      }
      changed(); return;
    }
    if (x.t === 'phone-catalog') {
      if (!matches(selected,s) || !request || x.g !== s.g || x.id !== request.id || x.page !== request.page ||
          !exact(x,['t','g','base','id','page','data']) || !catalogPage(x.page) || !catalogData(x.page,x.data)) return;
      clearTimeout(catalogTimer);
      request = undefined;
      if (x.page === null) menu = x.data;
      else { modelPage = x.page; models = x.data; }
      changed(); return;
    }
    const keys = ['t','g','base','id','phase'];
    const received = x.phase === 'received' && !pending?.command;
    const command = x.phase === 'command' && pending?.command?.name === x.result?.name && commandResult(x.result);
    const echo=echoes.get(x.id);
    if(pending?.id!==x.id&&echo&&x.t==='phone-status'&&echo.address===binding()&&x.g===s.g&&matches(selected,s)){
      if(x.phase==='received'&&exact(x,[...keys,'line'])&&(seq(x.line)||x.line===null)){
        echo.line=x.line;echo.missing=false;echo.confirmed=true;
      }
      else if(exact(x,keys)&&x.phase==='dropped')echo.phase=failed;
      changed();return;
    }
    if (!pending || !matches(pending,s) || x.t !== 'phone-status' || x.id !== pending.id || x.g !== pending.g ||
        (!exact(x,keys) && !(received && exact(x,[...keys,'line']) && (seq(x.line) || x.line === null)) &&
          !(command && exact(x,[...keys,'result'])))) return;
    if (x.phase === 'sent') {
      if (pending.sent) return;
      pending.sent = true;
      result.textContent = pending.command ? 'Waiting for Pi…' : '';
    } else if (command && pending.sent) {
      clearTimeout(timer);
      const r = x.result;
      result.textContent = r.reason === 'too-short' ? 'Nothing to compact yet: the chat is too short.' :
        r.reason === 'already-compacted' ? 'This chat has already been compacted.' :
        !r.ok ? `${r.name} failed in Pi.` : r.name === '/model' ? `Model switched to ${pending.text.slice(7)}.` :
        r.name === '/compact' ? 'Context compacted.' :
          `Session: ${r.total} messages · ${r.users} user · ${r.assistants} assistant · ${r.toolCalls} tool calls · ${r.toolResults} tool results.`;
      pending = undefined;
    } else if (received || ['dropped','unknown'].includes(x.phase)) {
      if (received && !pending.sent) return;
      clearTimeout(timer);
      if (received && seq(x.line) && x.line > pending.after) {
        if(pending.media){
          const {body,name,bytes,w,h}=pending.media;
          const url=body.kind==='image'?URL.createObjectURL(new Blob([decodePhoto(body.data)],{type:'image/jpeg'})):undefined;
          forget(x.line);mediaReceipts.set(x.line,{kind:body.kind,name,bytes,w,h,url,text:pending.text});mediaTotal+=bytes;
          while(mediaTotal>2*1024*1024 || mediaReceipts.size>32)forget(mediaReceipts.keys().next().value);
        }
        result.textContent = '';
      } else result.textContent=x.phase==='dropped'&&pending.command?'Command refused by the PC (busy or no longer available).':'';
      if(received&&echo){echo.line=x.line;echo.confirmed=true;}
      else if(x.phase==='dropped'&&echo?.id===x.id){echo.phase=failed;timing=undefined;}
      if(pending.media){if(received && field.value===pending.text)field.value='';attachments?.finish?.(received?'received':x.phase);}
      pending = undefined;
    } else return;
    changed();
  }
  const post = (body,abort,target) => sendRequest(`/send-message${id(target) ? `/${target}` : ''}`,{method:'POST',credentials:'same-origin',mode:'same-origin',
    redirect:'error',referrerPolicy:'origin',cache:'no-store',headers:{'Content-Type':'application/json',...(body.attachment?{[ONE_SEND_HEADER]:'1'}:{}),...(needsOneFile(body.attachment)?{[ONE_FILE_HEADER]:'1'}:{})},
    body:JSON.stringify(body),signal:abort.signal});
  field.addEventListener('input',()=>{ if (choice && field.value !== modelText(choice)) choice = undefined; draw(); });
  form.addEventListener('submit',e=>e.preventDefault());
  button.addEventListener('pointerdown',()=>{ pressed = button.dataset.action === 'stop' ? stop : undefined; });
  button.addEventListener('click',async e=>{
    const tappedStop = pressed;
    pressed = undefined;
    if (!check()) return;
    draw();
    if (button.disabled) return;
    const s = scope();
    const target = route();
    if (target !== null && !id(target)) return;
    const text = matches(selected,s) ? field.value : '';
    let media;
    if(attachments?.hasChip() && button.dataset.action!=='stop'){
      if(tappedStop || button.dataset.action==='stop' || !matches(selected,s) || !permit || pending || slash())return;
      if(encoder.encode(text).length>32768){result.textContent='Enter a message of up to 32,768 UTF-8 bytes.';return;}
      if(attachments.isStream?.()){
        result.textContent=attachments.startStream(text.trim()?text:'',s.after)?'':'Could not start the transfer.';
        return; // Stream selections never reach POST, legacy offer or Stop.
      }
      media=attachments.take?.();
      // Older PC and viewer combinations retain the existing two-part path.
      if(!media){attachments.send();return;}
    }
    if (!text.trim() && !media) {
      const row = stop;
      if (s.activity !== 'working' || !row?.key || row.attempt || (e.detail > 0 && tappedStop !== row)) return;
      row.attempt = 'posted';
      row.abort = new AbortController();
      const body = {g:s.g,base:s.base,id:row.id,key:row.key};
      result.textContent = 'Stop requested…';
      stopTimer = setTimeout(()=>{
        if (matches(row,scope()) && result.textContent === 'Stop requested…') result.textContent = 'Stop not confirmed.';
        changed();
      },7000);
      changed();
      requests++;
      try {
        if ((await post(body,row.abort,target)).status !== 202) throw new Error('Stop not admitted');
      } catch {
        if (matches(row,scope()) && stop === row) {
          row.attempt = 'failed';
          clearTimeout(stopTimer);
          result.textContent = 'Stop not confirmed.';
        }
      } finally { requests--; }
      if (matches(row,scope()) && scope()?.activity !== 'working' && result.textContent === 'Stop requested…') result.textContent = '';
      changed();
      return;
    }
    if (!matches(selected,s)) return;
    if (encoder.encode(text).length > 32768) { result.textContent='Enter a message of up to 32,768 UTF-8 bytes.'; return; }
    if(s.activity==='waiting'||held.length){
      if(media||slash()||!text.trim()||held.length>=8)return;
      const item={...s,id:crypto.randomUUID(),target,address:binding(),text,phase:'Queued on phone · waiting for Pi',expires:performance.now()+600000};
      item.timer=setTimeout(()=>{
        const i=held.indexOf(item);if(i<0)return;
        held.splice(i,1);item.phase='Not sent · queue expired';changed();
      },600000);
      held.push(item);echoes.set(item.id,item);
      if(echoes.size>16)echoes.delete(echoes.keys().next().value);
      field.value='';changed();return;
    }
    if(!permit||pending)return;
    const command = slash() ? prepared() : undefined;
    if (slash() && !command) return;
    await submit(s,target,text,command,media,false);
  });
  async function submit(s,target,text,command,media,fromQueue){
    if(selected.instant&&!command&&!media&&s.activity!=='working')timing=screenMark(s.ws);
    const row = pending = {...s,id:crypto.randomUUID(),abort:new AbortController(),sent:false,text,command,media};
    if(media)pendingLabel(row.g,row.id,media.name);
    const body = {g:row.g,base:row.base,id:row.id,key:permit,...(command ? {command} : {text:media && !text.trim()?'':text}),
      ...(media?{attachment:media.body}:{})};
    permit = choice = undefined;
    clearTimeout(catalogTimer);
    request = catalogError = menu = models = modelPage = undefined;
    if(!fromQueue)field.value='';result.textContent='';
    if(!command){
      echoes.set(row.id,{text:text||media?.name||'Attachment',id:row.id,address:binding(),checked:s.ws,after:s.after,instant:selected.instant&&!media});
      if(echoes.size>16)echoes.delete(echoes.keys().next().value);
    }
    timer = setTimeout(()=>{
      if (pending !== row) return;
      pending = undefined;
      row.abort.abort();
      if(row.media)attachments?.finish?.('unknown');
      result.textContent = unknown;
      changed();
    },6*60_000);
    changed();
    requests++;
    try {
      if(selected?.instant&&!command&&!media){
        try{
          if(!matches(selected,scope())||s.ws.readyState!==1||s.ws.bufferedAmount>131072)throw Error();
          timing?.sent();s.ws.send(JSON.stringify({t:'instant-send',message:body}));
        }catch(error){
          const echo=echoes.get(row.id);if(echo)echo.phase=failed;
          if(matches(selected,scope()))permit=body.key;
          throw error;
        }
      }else if ((await post(body,row.abort,target)).status !== 202) throw new Error('Not confirmed');
    } catch {
      if (pending === row && !row.sent) {
        clearTimeout(timer);
        pending = undefined;
        if(row.media)attachments?.finish?.('unknown');
        result.textContent = unknown;
        changed();
      }
    } finally { requests--; }
  }
  function appendPhoto(ws,path) {
    if(!matches(selected,scope()) || selected.ws!==ws || !permit || pending || slash())return false;
    const next=`${field.value}${field.value && !field.value.endsWith('\n')?'\n':''}Photo: ${path}`;
    if(encoder.encode(next).length>32768)return false;
    field.value=next;
    field.setSelectionRange(next.length,next.length);
    draw();
    return true;
  }
  function completeStream(line){
    field.value='';
    result.textContent='';
    draw();
  }
  return {draw,frame,appendPhoto,completeStream,wipe:drop,canAttach:()=>!!(permit && !pending && !held.length && scope()?.activity!=='waiting' && matches(selected,scope()) && !slash()),hasActivity:()=>!activity.hidden,hasPendingAction:()=>requests > 0 || !!pending || held.length>0,
    media:n=>mediaReceipts.get(n),queued};
}
