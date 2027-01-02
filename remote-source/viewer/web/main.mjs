import { newBotSheet,deviceDirectory } from './newbot.mjs';
import { retiredView } from './retired.mjs';
import { botsHome,pcManager } from './bots-home.mjs';
import { BOT_HOME_HEADER, BOT_ICON_PATH, homeEntry, INVENTORY_HEADER, INVENTORY_MS, windowList, remainingMs, sampleRelay, relayNow } from './bots-wire.mjs';
import { NEWBOT_ENABLED, PC_PAGE_SIZE, pcEntry } from './newbot-wire.mjs';
import { viewModel } from './model.mjs';
import { viewRefresh } from './view-refresh.mjs';
import { phoneCompose } from './phone-compose.mjs';
import { CATALOG_FRAME } from './phone-command-wire.mjs';
import { withinQuestionFrame } from './phone-question-wire.mjs';
import { questionCard } from './phone-question.mjs';
import { attachmentCompose } from './attachment-compose.mjs';
import { attachmentControls } from './attachment-controls.mjs';
import { fileLabel,mediaBytes,mediaView } from './media-ui.mjs';
import { DOWN_FRAME as MEDIA_FRAME } from './media-wire.mjs';
import { sentWatch } from './sent-watch.mjs';
import { hook,mountRemote,sessionFetch,signIn } from './remote-templates.mjs';
import { ATTACH_FRAME } from './attachment-wire.mjs';
import { notificationSettings } from './notification-settings.mjs';
import { BOT_AFTER_HEADER, BOT_PAGE_SIZE, BOT_STATUS_HEADER, FIRST_PC_PAGE, botStates, botStatus, defaultLabels, detailFields, exact, fileText, fileTool, MAX_RECORD_FRAME, MAX_SNAPSHOT_FRAME, REDACTED, shellText, shellTool, tools, withheld, id, validLabels } from './display.mjs';

const main=document.querySelector('main.pr-remote');
const {clone,dock,form,hasMedia,progress,initialIndex,initialWindows}=await mountRemote(main);
const imageViewer=hasMedia?clone('image-viewer'):null;
const mediaDocument=hasMedia?crypto.randomUUID():null;
let fullImageOpener;
if(imageViewer){
  main.append(imageViewer);
  hook(imageViewer,'viewer-close').addEventListener('click',()=>imageViewer.close());
  imageViewer.addEventListener('close',()=>{hook(imageViewer,'full-image').removeAttribute('src');fullImageOpener?.focus({preventScroll:true});fullImageOpener=undefined;});
}
const model = viewModel(relayNow);
const byId = (id) => document.getElementById(id);
const thread = byId('thread');
const notice = byId('notice');
const dots = [byId('dot'), byId('side-dot')];
const reconnect = byId('reconnect');
const deleteButton = byId('delete-conversation');
const options = byId('conversation-options'), toggle = byId('options-toggle'), panel = byId('options-panel');
function showOptions(open, focus = false) {
  panel.hidden = !open;
  toggle.setAttribute('aria-expanded',String(open));
  if (focus && !options.hidden) (open ? deleteButton : toggle).focus();
}
const dialog = byId('delete-dialog');
const deleteResult = byId('delete-result');
let deleting = false;
let confirmation;
let shownItems;
let shownRows = [];
const details = byId('step-dialog');
const sections = byId('step-sections');
const copyResult = byId('copy-result');
let selection;
let shownGap = false;
let socket;
let authorizedSocket;
let ping;
let retry;
let backoff = 1000;
let hideRetained = false,paused=false,offline=false,failedAt,warningTimer,expiryTimer,watchProbe;
const page=document;
let signedOut=false;
const showing=()=>!signedOut && !paused && !page.hidden;
function failure(continued=false){
  offline=true;
  if(!showing())return;
  if(failedAt===undefined){
    failedAt=performance.now();
    warningTimer=setTimeout(()=>{if(offline && showing())drawWatchStatus();},2_010);
  }
  if(continued && performance.now()-failedAt>10_000)reconnect.dataset.retry='1';
}
function quiet(){
  clearTimeout(warningTimer);offline=false;failedAt=undefined;delete reconnect.dataset.retry;
}
function expireRetained(){
  clearTimeout(expiryTimer);
  const exp=model.state.exp;
  if(exp){
    expiryTimer=setTimeout(()=>{
      if(globalThis.document===page && model.state.exp===exp && !model.hasAccess())endAccess(socket);
    },Math.max(1,exp*1000-relayNow()+2));
    expiryTimer?.unref?.(); // Node-only DOM fixtures must not outlive their document.
  }
}
const botsToggle = byId('bots-toggle'), botsMenu = byId('bots-menu'), botsClose = byId('bots-close');
const botsList = byId('bots-list'), botsMessage = byId('bots-message');
const menuPollMs = 5000;
// Hidden pages suspend entirely. A visible but unfocused window needs no
// rapid list renewals. Chat still needs its independent live grant.
let background=document.hasFocus?.()===false;
const menuDelay=ms=>limitNotice?60000:background&&!home.chatOpen()?45000:ms;
const changeHeader='X-Pinen-Changes',observations=new WeakMap();
// Never persist previews, extend their authority or reuse a row across a
// removed selection. The next walk carries only page-local opaque stamps.
function knownRows(after){
  const start=after?botChoices.findIndex(b=>b.id===after)+1:0,prior=new Map();
  if(!listCurrent()||!start&&after)return prior;
  for(const row of botChoices.slice(start,start+32)){
    const sample=observations.get(row);
    if(sample&&sample.deadline>performance.now()&&row.home.exp*1000>relayNow()&&
       (!row.home.question||row.home.question.until>relayNow()))prior.set(sample.tag,row);
  }
  return prior;
}
let limitNotice;
// Renew both PC inventories inside the existing 12-second lease. Active
// chat keeps its independent 5-second refresh; no grant gets extended.
const aggregatePages=new WeakSet(),aggregatePollMs=9000;
// Only a complete walk can recover the catalog; independent PC reads
// cannot clear an unrelated failure, whatever their response order.
const failures=new Map();
function listAvailability(source,res){
  if(!res)failures.delete(source);
  else{
    const cause=res.headers.get('X-Pinen-List-Failure');
    if(res.status!==503||!['daily','service'].includes(cause))return;
    if(failures.get(source)!=='daily')failures.set(source,cause);
  }
  if(!failures.size){limitNotice?.remove();limitNotice=undefined;return;}
  if(!limitNotice){
    limitNotice=document.createElement('p');limitNotice.setAttribute('role','alert');
    botsMessage.before(limitNotice);
  }
  limitNotice.textContent=[...failures.values()].includes('daily')?'Daily limit reached. The remote resets at midnight UTC.':'Remote service unavailable. The daily limit may have been reached.';
}
let discovering, routedBot, shownMenuBot, menuRequest, menuTimer, botPress;
let botChoices = [], startConfirmedAt = -Infinity, routeRevision = 0;
const choiceStatuses = new Map();
let requested = location.hash ? location.hash.slice(1) : null;

let labelExpiry=Infinity,labelTimer;
const listCurrent=()=>labelExpiry===Infinity||relayNow()<labelExpiry;
// Durations only. Confirm a visible state across two frames; an unpainted
// intermediate render, stale button, Stop or queue is not a ready Send.
const messagesOnScreen=new WeakSet();
function listMarks(){
  // Slots 0–3 keep the original Screen-Ms wire format. 4/5 are PC choices only.
  const values=Array(6).fill(undefined),observed=Array(6);
  let sample,frame,timeout,observer;
  function stop(){
    sample=undefined;observer?.disconnect();clearTimeout(timeout);
    if(frame)cancelAnimationFrame(frame);frame=0;
  }
  function clear(){stop();values.fill(undefined);}
  function visible(node,clip){
    if(!node?.isConnected||node.closest('[hidden]')||node.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false)return false;
    const r=node.getBoundingClientRect();
    return Math.min(r.right,clip?.right??innerWidth,innerWidth)>Math.max(r.left,clip?.left??0,0)&&
      Math.min(r.bottom,clip?.bottom??innerHeight,innerHeight)>Math.max(r.top,clip?.top??0,0);
  }
  function schedule(){if(sample&&!frame)frame=requestAnimationFrame(check);}
  function check(){
    frame=0;
    try{
      const s=sample;if(!s||!showing()||!s.current()||performance.now()-s.start>60000)return stop();
      const record=(i,ready)=>{
        if(s.done.has(i))return;
        if(!ready){observed[i]=undefined;return;}
        if(observed[i]===undefined){observed[i]=performance.now();schedule();return;}
        const ms=Math.round(performance.now()-s.start);
        if(ms>=0&&ms<=60000){
          values[i]={ms,at:performance.now()};
          if(i===0)values[i].boot=s.boot;
          if(i===1){
            // Record what was visible at the text check, not a guess about visit order.
            if(s.log.inert)s.steps.preview=ms;
            values[i].opening=Object.values(s.steps).join(',');
          }
        }
        s.done.add(i);
      };
      if(s.log){
        if(!s.done.has(1)){
          const clip=s.log.parentElement.getBoundingClientRect();let found=false;
          for(let n=s.log.lastElementChild;n&&!found;n=n.previousElementSibling)found=messagesOnScreen.has(n)&&visible(n,clip);
          record(1,found);
        }
        record(2,s.ready()&&!s.send.disabled&&!s.send.closest('[inert]')&&visible(s.send));
        if(s.done.size===2)stop();
      }else{
        const clip=botsList.parentElement.getBoundingClientRect();
        const usable=selector=>listCurrent()&&!botsList.inert&&[...botsList.querySelectorAll(selector)].some(n=>!n.disabled&&!n.closest('[inert]')&&visible(n,clip));
        record(s.slot,usable('[data-bot],.open-window'));
        if(s.done.has(s.slot))stop();
        else if(!s.done.has(s.choice))record(s.choice,usable('.pc-choice'));
      }
    }catch{stop();}
  }
  function begin(s){
    try{
      stop();if(!richPage||!showing()||!Number.isFinite(s.start))return;
      observed.fill(undefined);sample={...s,done:new Set()};
      observer??=new MutationObserver(schedule);
      observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','inert','disabled','data-action']});
      timeout=setTimeout(stop,60001);schedule();
    }catch{stop();}
  }
  function list(slot=3){
    try{
      const start=slot===0?performance.getEntriesByType('navigation')[0]?.responseStart:performance.now();
      const boot=slot===0?Math.round(performance.now()-start):undefined;
      begin({slot,choice:slot===0?4:5,start,boot,current:()=>botsMenu.open&&!home.chatOpen()&&!document.querySelector('dialog[open]:not(#bots-menu)')});
    }catch{stop();}
  }
  function chat(log,send,current,ready){
    values[1]=values[2]=undefined;
    begin({log,send,current,ready,start:performance.now(),
      steps:{watch:'-',live:'-',post:'-',page:'-',data:'-',preview:'-'}});
  }
  // Elapsed from this selection. Never send a separate request or time an
  // unrelated watch underneath an open window. Keep only the first of each.
  function step(log,key){
    const s=sample;
    if(!s||s.log!==log||s.done.has(1)||s.steps[key]!=='-'||s.steps.data!=='-')return;
    const ms=Math.round(performance.now()-s.start);
    if(ms>=0&&ms<=60000)s.steps[key]=ms;
  }
  function headers(){
    try{
      if(!showing())return {};
      const now=performance.now(),fields=values.map(v=>v&&now-v.at<60000?v.ms:'-');
      const boot=values[0]?.boot;
      const opening=Number.isInteger(fields[1])&&values[1].opening;
      values.fill(undefined);
      const screen=fields.slice(0,4),choices=fields.slice(4);
      return {...(screen.some(Number.isInteger)?{'X-Pinen-Screen-Ms':screen.join(',')}:{}),
        ...(choices.some(Number.isInteger)?{'X-Pinen-PC-Choice-Ms':choices.join(',')}:{}),
        ...(Number.isInteger(fields[0])&&boot>=0&&boot<=fields[0]?{'X-Pinen-List-Boot-Ms':String(boot)}:{}),
        ...(opening?{'X-Pinen-Open-Ms':opening}:{})};
    }catch{return {};}
  }
  return {chat,list,stop,clear,headers,step};
}
const marks=listMarks();
const home=botsHome(botsMenu,bot=>{
  if(!listCurrent())return;
  selectWatch(bot,true);
},async (row,icon)=>{
  if(!listCurrent()||!botsMenu.open||document.hidden||!botChoices.includes(row)||!row.home||row.home.exp*1000<=relayNow())return false;
  try{
    const result=await sessionFetch(`${BOT_ICON_PATH}/${row.id}`,{method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',
      cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({icon})});
    if(result.status!==204)return false;
    stopMenuRefresh();await refreshBots();return true;
  }catch{return false;}
},{marks,listCurrent,retire:row=>retired.retire(row),project:row=>retired.project(row),clone,hasMedia,openImage:openFullImage,closeImage:closeFullImage,rows,updateRow,refreshDetails,
  clearLocal:()=>{if(selection?.local)closeDetails();},
  probeChatUpdate:valid=>updates?.probe(valid),
  applyChatUpdate:(expected,dialog,valid)=>updates?.update(expected,()=>valid()&&refreshIdle(dialog)),
},refreshWindows);
const newBot = newBotSheet(byId,{
  minimize(){ if(botsMenu.open)home.focusStart(); },
  showStart:row=>{home.start(row);if(row?.bot){startConfirmedAt=performance.now();void refreshBots();}},
  focusStart:()=>home.focusStart(),botLabel:bot=>botChoices.find(row=>row.id===bot),
  openStarted(bot){
    if(!botsMenu.open || document.hidden || deleting)return false;
    selectWatch(bot);
    return true;
  },
});

function transferActive(){return !!(media?.transfer.status('down') || media?.transfer.status('up'));}
// In-memory only. Reopen via a new authenticated watch in this document;
// no cross-bot transfer IDs, grants, sockets or rendered cards are reused.
const parkedTransfers=new Map();
function forgetTransfer(bot){
  const entry=parkedTransfers.get(bot);if(!entry)return;
  clearTimeout(entry.timer);parkedTransfers.delete(bot);
}
function transferOwner(){
  const {viewer,g,base}=model.state;
  return JSON.stringify([routedBot,viewer,g,base,mediaDocument]);
}
function parkTransfer(){
  if(!transferActive()||!routedBot||hideRetained||deleting||!model.hasAccess())return;
  const saved=media.transfer.park();if(!saved?.up&&!saved?.down)return;
  const bot=routedBot,entry={saved,owner:transferOwner(),until:model.state.exp*1000};
  forgetTransfer(bot);parkedTransfers.set(bot,entry);
  function sweep(){
    if(parkedTransfers.get(bot)!==entry)return;
    let left=entry.until-relayNow();
    media.transfer.sweepParked(saved);
    for(const x of [saved.up,saved.down]){
      if(x&&!x.reason)left=Math.min(left,Math.max(1,Math.min(x.idle,x.until)-performance.now()));
    }
    if(left<=0||(!saved.up&&!saved.down))return forgetTransfer(bot);
    entry.timer=setTimeout(sweep,left+1);
  }
  sweep();
}
function receiveMediaFrame(ws,m){
  if(historyCards?.frame(ws,m)||!media.transfer.frame(ws,m)||m.t!=='media-ready')return;
  const entry=parkedTransfers.get(routedBot);if(!entry)return;
  forgetTransfer(routedBot);
  if(entry.until>relayNow()&&entry.owner===transferOwner()&&currentAccess())media.transfer.restore(entry.saved);
}
// A parked view is not a watch: no socket, cursor, capabilities, cards or
// event handlers. Only owner-authorized catalog navigation may display it.
const parkedViews=new Map();
let preview,previewTimer;
function clearPreview(){
  clearTimeout(previewTimer);
  if(!preview)return;
  preview=undefined;thread.inert=false;thread.replaceChildren();
}
function forgetView(bot){
  const view=parkedViews.get(bot);if(!view)return;
  clearTimeout(view.timer);parkedViews.delete(bot);
  if(view===preview){clearPreview();render();}
}
function trimViews(rows){
  for(const bot of parkedTransfers.keys())if(!rows.some(r=>r.id===bot))forgetTransfer(bot);
  for(const [bot,v] of parkedViews){
    const row=rows.find(x=>x.id===bot);
    if(!row||row.pcId!==v.pcId||row.name!==v.name||row.pc!==v.pc||relayNow()>=v.until)forgetView(bot);
  }
}
function parkWatch(){
  const s=model.state,row=botChoices.find(x=>x.id===routedBot);
  if(!row||!s.viewer||!model.hasAccess()||hideRetained||s.more||deleting)return;
  const {id:bot,name,pc,pcId}=row,field=byId('phone-text');
  const view={name,pc,pcId,viewer:s.viewer,g:s.g,base:s.base,until:s.exp*1000,lines:[]};
  const existing=parkedViews.get(bot);
  if(existing?.draft&&existing.viewer===s.viewer&&existing.g===s.g&&existing.base===s.base&&existing.until>relayNow()){
    view.draft=existing.draft;view.until=Math.min(view.until,existing.until);
  }
  if(field.value&&!field.readOnly&&!mediaUI.hasChip()&&s.g){
    view.draft={text:field.value,start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection};
  }
  let left=65536;
  for(let i=s.items.length-1;i>=0&&view.lines.length<24;i--){
    const x=s.items[i];
    if(!['assistant','user'].includes(x.kind)||typeof x.text!=='string'||x.ownerShell)continue;
    if(x.text.length>left)break;
    left-=x.text.length;view.lines.unshift({kind:x.kind,text:x.text});
  }
  forgetView(bot);
  if(!view.draft&&!view.lines.length)return;
  const expire=()=>{
    if(parkedViews.get(bot)!==view)return;
    const ms=view.until-relayNow();if(ms<=0)return forgetView(bot);
    view.timer=setTimeout(expire,Math.min(ms+1,60000));view.timer?.unref?.();
  };
  parkedViews.set(bot,view);expire();
  const recent=[...parkedViews.values()].filter(v=>v.lines.length);
  if(recent.length>4){
    recent[0].lines=[];
    if(!recent[0].draft)for(const [key,x] of parkedViews)if(x===recent[0])forgetView(key);
  }
}
function showPreview(bot){
  trimViews(botChoices);
  const v=parkedViews.get(bot),row=botChoices.find(x=>x.id===bot);
  if(!v?.lines.length||!showing()||!row?.pcId||!(row.home?.exp*1000>relayNow()))return;
  preview=v;thread.inert=true;
  const until=Math.min(v.until,row.home.exp*1000,relayNow()+7000);
  previewTimer=setTimeout(()=>{if(preview===v){clearPreview();render();}},Math.max(1,until-relayNow()));
  for(const line of v.lines){
    const el=document.createElement('div');if(line.kind==='user')el.className='you';
    el.textContent=line.text;if(line.text)messagesOnScreen.add(el);thread.append(el);
  }
  const scroll=byId('scroll');scroll.scrollTop=scroll.scrollHeight;
}
function resumeDraft(){
  const v=parkedViews.get(routedBot);if(!v)return;
  const s=model.state,field=byId('phone-text');
  if(v.until<=relayNow()||v.viewer!==s.viewer||v.g!==s.g||v.base!==s.base)return forgetView(routedBot);
  if(!v.draft||field.hidden||field.readOnly||form.hidden||!showing()||!currentAccess())return;
  const draft=v.draft;forgetView(routedBot);
  if(field.value||mediaUI.hasChip())return;
  field.value=draft.text;field.setSelectionRange(draft.start,draft.end,draft.direction);phone.draw();
}
function selectWatch(bot,fromList=false) {
  // Returning through the rich list is not a switch. Keep the same watch,
  // socket/reconnect, document binding and pending transfer, even at 0%.
  if(bot===routedBot&&(transferActive()||parkedTransfers.has(bot))){closeBotMenu();media?.changed();return;}
  if(fromList)marks.chat(thread,byId('phone-send'),()=>!botsMenu.open&&bot===routedBot&&!document.querySelector('dialog[open]'),
    ()=>!preview&&!hideRetained&&socket&&socket===authorizedSocket&&socket.readyState===1&&model.hasAccess()&&model.state.activity==='idle'&&byId('phone-send').dataset.action==='send');
  else marks.stop();
  try{newBot.opened(bot);}catch{}
  if (bot === routedBot && socket) return closeBotMenu();
  parkWatch();parkTransfer();
  routeRevision++;
  closeBotMenu();
  closeDetails();
  showOptions(false);
  if (dialog.open) dialog.close();
  deleteResult.textContent = '';
  discardWatch();
  botsToggle.disabled = false;
  routedBot = bot;
  if(fromList)showPreview(bot);
  try { history.replaceState(null,'',`#${bot}`); } catch { /* The live view can still switch. */ }
  if(!preview)byId('scroll').scrollTop = 0;
  // Each new watch independently authenticates. Do not reuse the old cursor
  // or reload the document (which would lose an unrelated Start request).
  backoff = 1000;
  try { openWatch(bot); }
  catch { model.disconnect(false); render(); if (!document.hidden) retryLater(); }
}

const sameBot=b=>botChoices.find(row=>row.id===b.id&&row.pcId===b.pcId&&row.pc===b.pc&&row.name===b.name);
const unsettled=()=>transferActive()||question.busy()||attachment.busy()||phone.hasPendingAction()||byId('phone-text').value||deleting;
const managePCs=pcManager(botsMenu,sessionFetch,home.pcState,pc=>{
  const old=menuRequest;menuRequest=undefined;old?.abort();
  withdraw(pc);secondPc=false;renewInventory=false;
  drawHome(botChoices.filter(row=>row.pcId!==pc),'',labelExpiry);
  void refreshBots();
});
const retired=retiredView(botsMenu,home.glyph,{
  projects:home.projects,projectReason:home.projectReason,
  // A signed Project check is bound to one inventory sample. Join an
  // outstanding PC1 read before checking; defer this page's next poll only
  // until the check returns. Catalog expiry and withdrawal still apply.
  async beforeProjectCheck(signal,again){
    const lane=lanes.pc1;
    if(lane.request)await lane.reading;
    else if(again)await refreshPc('pc1');
    signal.throwIfAborted();
    if(lane.request||lane.hold)throw Error('Check pending');
    const release=()=>{
      if(lane.hold!==release)return;
      lane.hold=null;signal.removeEventListener('abort',release);
      const deferred=lane.deferred;lane.deferred=null;
      if(deferred&&listCurrent())void refreshPc('pc1',deferred.catalogReady);
    };
    lane.hold=release;signal.addEventListener('abort',release,{once:true});return release;
  },
  idle(b){
    const row=sameBot(b);
    return listCurrent()&&row?.status==='idle'&&row.home?.exp*1000>relayNow()&&!row.home.question&&row.home.folder===b.home.folder&&
      (b.id!==routedBot||!unsettled());
  },
  refresh(){
    const old=menuRequest;menuRequest=undefined;old?.abort();
    void refreshBots();
  },
  open(b){
    if(!sameBot(b)||unsettled()||!showing()||!botsMenu.open)return false;
    selectWatch(b.id);return true;
  },
});
const indexHeader='X-Pinen-Bot-Index', richHeader='X-Pinen-Bot-Rich';
const richPage=document.querySelector?.('meta[name="pinen-bot-index"]')?.content==='on';
const catalogDeadlines=new WeakMap(),legacyReturnDeadlines=new WeakMap();
const validCatalog=rows=>!catalogDeadlines.has(rows)||catalogDeadlines.get(rows)>relayNow();
let firstIndex=document.querySelector?.('meta[name="pinen-bot-index"]')?.content==='on'&&!requested;
async function catalog(signal, withStatus = false, feature = ()=>{}, index) {
  const rows = [], seen = new Set();
  let after,inventory=withStatus,second=withStatus,manage=withStatus,startAllowed=true,archiveExpiry=Infinity,until=Infinity;
  const rich=richPage&&withStatus&&!index;
  let aggregate=rich;
  do {
    const prior=rich?knownRows(after):new Map();
    const first=index&&!after?initialIndex?.(signal):undefined;
    const started=first?.started??performance.now();
    const res = first?await first.response:await sessionFetch('/bots', {method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',
      referrerPolicy:'origin',signal,...(after || withStatus ? {headers:{
        ...(after ? {[BOT_AFTER_HEADER]:after} : richPage&&withStatus?marks.headers():{}),...(index?{[indexHeader]:'1'}:withStatus ? {[BOT_STATUS_HEADER]:'1',[BOT_HOME_HEADER]:'1',...(rich?{[richHeader]:'1',[changeHeader]:['v1',...prior.keys()].join(',')}:{})} : {})}} : {})});
    signal.throwIfAborted();
    if(rich&&!res.ok)listAvailability('catalog',res);
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok || !sampleRelay(res,started)) throw new Error('Bot list unavailable');
    if(index){
      // A split deployment can serve an older Worker. Restart in legacy
      // mode before accepting any partial rows or cursor from that walk.
      if(res.headers.get(indexHeader)!=='1')return null;
      const exp=Number(res.headers.get('X-Pinen-Index-Until'));
      if(!Number.isSafeInteger(exp)||exp*1000<=relayNow())throw Error('Expired index');
      index.until=Math.min(index.until,exp*1000);
    }
    const wide=rich&&res.headers.get(richHeader)==='1';
    if(wide){
      const raw=res.headers.get('X-Pinen-Rich-Until');
      if(!/^[1-9]\d{0,12}$/.test(raw)||!Number.isSafeInteger(Number(raw)*1000))throw Error('Invalid list expiry');
      until=Math.min(until,Number(raw)*1000);
      if(until<=relayNow())throw Error('Expired list');
    }
    const limit=index||wide?32:BOT_PAGE_SIZE;
    const canStart = res.headers?.get(NEWBOT_ENABLED) === '1';
    inventory=inventory&&canStart&&res.headers?.get(INVENTORY_HEADER)==='1';
    startAllowed=startAllowed&&canStart;
    const expiry=Number(res.headers?.get('X-Pinen-Retired-List'));
    archiveExpiry=Math.min(archiveExpiry,inventory&&Number.isSafeInteger(expiry)?expiry:0);
    second=second&&inventory&&(res.headers?.get('X-Pinen-Devices')==='1'?
      deviceHints(res.headers):res.headers?.get('X-Pinen-PC2')==='1');
    manage=manage&&inventory&&res.headers.get('X-Pinen-Manage-PCs')==='1';
    feature(startAllowed,inventory,archiveExpiry,second,manage);
    const page = await res.json();
    signal.throwIfAborted();
    if (index&&index.until<=relayNow()||until<=relayNow())throw Error('Expired list');
    if (!Array.isArray(page) || page.length > limit || (!canStart && !after && page.length === 0)) throw new Error('Invalid bot list');
    const tags=wide?res.headers.get(changeHeader)?.split(','):undefined;
    if(tags&&(tags.shift()!=='v1'||tags.length!==page.length||!tags.every(tag=>/^([0-9a-f]{64}|-)$/.test(tag))))throw Error('Invalid change list');
    if(!tags)aggregate=false;
    let previousId = after === FIRST_PC_PAGE ? '' : after;
    for (const [i,row] of page.entries()) {
      const keys = ['id','name','pc'];
      if (row && Object.hasOwn(row,'pcId') && id(row.pcId)) keys.push('pcId');
      if (!index && withStatus && row && Object.hasOwn(row,'status') && botStatus(row.status)) keys.push('status');
      if(!index&&withStatus&&homeEntry(row?.home))keys.push('home');
      if (!exact(row,keys) || !id(row.id) || seen.has(row.id) || !validLabels({bot:row.name,pc:row.pc}) ||
          (after && (!row.pcId || row.id <= previousId))) throw new Error('Invalid bot row');
      const tag=tags?.[i],old=prior.get(tag);
      if(old&&!Object.hasOwn(row,'status')&&!Object.hasOwn(row,'home')&&old.id===row.id&&old.pcId===row.pcId&&
         old.name===row.name&&old.pc===row.pc&&old.home.exp*1000===Number(res.headers.get('X-Pinen-Rich-Until'))*1000&&
         observations.get(old).deadline>performance.now()){
        row.home=old.home;row.status=old.status;observations.set(row,observations.get(old));
      }else{
        if(tag&&tag!=='-'&&row.home&&row.status)observations.set(row,{tag,deadline:started+300000});
      }
      previousId = row.id;
      seen.add(row.id);
      rows.push(row);
    }
    const next = res.headers?.get(BOT_AFTER_HEADER);
    if (next != null && (page.length !== limit || (next === FIRST_PC_PAGE ? !!index || wide || after !== undefined :
        !page.at(-1).pcId || next !== page.at(-1).id))) throw new Error('Invalid bot cursor');
    after = next;
  } while (after);
  if(aggregate)aggregatePages.add(rows);
  if(Number.isFinite(until))catalogDeadlines.set(rows,until);
  // A legacy catalog has no server expiry. Pin its return window once,
  // after all pages validate. A close or local redraw is never a refresh.
  else legacyReturnDeadlines.set(rows,performance.now()+30000);
  return rows;
}
function forgetRoute(){
  forgetTransfer(routedBot);discardWatch();routedBot=requested=undefined;botsClose.hidden=true;
  try{history.replaceState(null,'',location.pathname);}catch{}
}
function drawHome(rows,message='',until=catalogDeadlines.get(rows)??Infinity){
  clearTimeout(labelTimer);labelExpiry=until;
  if(Number.isFinite(until)){
    const expire=()=>{
      if(botChoices!==rows)return;
      const left=until-relayNow();
      if(left>0){labelTimer=setTimeout(expire,Math.min(left+1,60000));return;}
      if(home.chatOpen()){returnPending=true;home.suspendChat();}
      home.stale(true);drawHome([]);retired.access(0);newBot.enable(false);dropWindows();
    };
    labelTimer=setTimeout(expire,Math.min(60000,Math.max(1,until-relayNow()+1)));
  }
  trimViews(rows);botChoices=rows;
  retired.observe();
  if(botsMessage.textContent!==message)botsMessage.textContent=message;
  home.render(rows);
  home.header(routedBot,byId('header-bot').textContent,!!authorizedSocket);
}
function paintBotStatus({dot, label}, status) {
  dot.className = `dot ${status ?? 'offline'}`;
  label.textContent = botStates[status] ?? 'Status unavailable';
}
function showBotChoices(rows, message = '') {
  if (botsMessage.textContent !== message) botsMessage.textContent = message;
  const sameChoices = shownMenuBot === routedBot && rows.length === botChoices.length &&
    rows.every(({id,name,pc,pcId}, i) => id === botChoices[i].id && name === botChoices[i].name &&
      pc === botChoices[i].pc && pcId === botChoices[i].pcId);
  if (sameChoices) {
    // Preserve the actual hit targets (and focus), not just their bounds.
    rows.forEach((row, i) => {
      if (row.status !== botChoices[i].status) paintBotStatus(choiceStatuses.get(row.id), row.status);
    });
    botChoices = rows;
    return;
  }
  // A rebuilt list may place a different bot under an in-flight press.
  botPress = undefined;
  shownMenuBot = routedBot;
  botChoices = rows;
  choiceStatuses.clear();
  const focused = document.activeElement?.dataset?.bot;
  let focusRow;
  const registered = new Map();
  for (const {pc,pcId} of rows) {
    if (!pcId) continue;
    const name = pc.toUpperCase();
    if (!registered.has(name)) registered.set(name,new Map());
    registered.get(name).set(pcId,pc);
  }
  // Presentation merge only: an ambiguous label never aliases two PCs, and
  // neither the watched bot ID nor the PC chosen in Start changes.
  const groupPc = row => {
    if (row.pcId) return [row.pcId,row.pc];
    const choices = registered.get(row.pc.toUpperCase());
    return choices?.size === 1 ? choices.entries().next().value : [null,row.pc];
  };
  const groupKey = row => groupPc(row)[0] ?? `legacy:${row.pc.toUpperCase()}`;
  const headingKeys = new Map(), botNameCounts = new Map();
  for (const row of rows) {
    const groupId = groupKey(row);
    // The headings render in uppercase, so case alone cannot distinguish them.
    const name = row.pc.toUpperCase();
    if (!headingKeys.has(name)) headingKeys.set(name, new Set());
    headingKeys.get(name).add(groupId);
    if (!botNameCounts.has(groupId)) botNameCounts.set(groupId, new Map());
    const counts = botNameCounts.get(groupId);
    counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  }
  const groups = new Map();
  for (const row of rows) {
    const groupId = groupKey(row);
    let group = groups.get(groupId);
    if (!group) {
      group = document.createElement('section');
      group.className = 'bots-group';
      const heading = document.createElement('h3');
      const [pcId,label] = groupPc(row);
      heading.textContent = label;
      if (headingKeys.get(label.toUpperCase()).size > 1) {
        const qualifier = document.createElement('span');
        qualifier.className = 'bots-pc-qualifier';
        qualifier.textContent = pcId ? ` (PC ID: ${pcId})` : ' (legacy route)';
        heading.append(qualifier);
      }
      group.append(heading);
      groups.set(groupId, group);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bot-choice';
    button.dataset.bot = row.id;
    const title = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'bot-choice-name';
    name.textContent = botNameCounts.get(groupId).get(row.name) > 1 ? `${row.name} (Bot ID: ${row.id})` : row.name;
    title.append(name);
    if (row.id === routedBot) {
      button.setAttribute('aria-current', 'true');
      const current = document.createElement('span');
      current.className = 'bot-choice-current';
      current.textContent = 'Current';
      title.append(current);
    }
    const status = document.createElement('span');
    status.className = 'bot-choice-status';
    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    const controls = {dot, label};
    choiceStatuses.set(row.id, controls);
    paintBotStatus(controls, row.status);
    status.append(dot, label);
    button.append(title, status);
    button.addEventListener('click', event => {
      if (!botsMenu.open || document.hidden || !botsList.contains(button)) return;
      if (event.pointerType || event.detail > 0) {
        const press = botPress;
        botPress = undefined;
        // Touch capture can keep the event target even if the release is outside the button.
        if (press?.button !== button || (event.pointerType && event.pointerId !== press.id) ||
            !button.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
      }
      if (row.id === routedBot) { closeBotMenu(); return; }
      if (transferActive() || parkedTransfers.size || newBot.keepPage()) selectWatch(row.id);
      else {
        closeBotMenu();
        discardWatch();
        history.replaceState(null,'',`#${row.id}`);
        location.reload();
      }
    });
    group.append(button);
    if (focused === row.id) focusRow = button;
  }
  botsList.replaceChildren(...groups.values());
  if (focused) (focusRow ?? botsClose).focus({preventScroll:true});
}
// Observations never enter botChoices, route selection, Start or the watch model.
let secondPc=false,renewInventory=false,returnPending=false;
const lanes=Object.assign(Object.create(null),{pc1:{}});
let directory;
function cancelInventory(lane){
  lane.deferred=null;lane.recoveredUntil=0;clearTimeout(lane.retry);const old=lane.request;lane.request=undefined;old?.abort();
}
function stopInventories(){
  renewInventory=secondPc=false;
  directory?.abort();directory=undefined;
  for(const lane of Object.values(lanes))cancelInventory(lane);
}
function dropWindows(){stopInventories();for(const lane of Object.values(lanes))listAvailability(lane);home.windows(null);}
function withdraw(pc){
  const lane=lanes[pc];if(!lane)return;
  listAvailability(lane);cancelInventory(lane);
  // Keep PC1's project-check slot, not its authority or in-flight read.
  if(pc==='pc1')lane.removed=true;else delete lanes[pc];
  home.windows(null,0,false,false,pc);
}
// The raw string also serves as a stable comparison key across index/rich.
// Missing, invalid or oversized hints use the existing paged directory.
function deviceHints(headers){
  const raw=headers.get('X-Pinen-Device-Labels');
  if(raw&&raw.length<=4096)try{
    const rows=JSON.parse(raw);
    if(Array.isArray(rows)&&rows.length<=PC_PAGE_SIZE&&rows.every((x,i)=>pcEntry(x)&&(!i||rows[i-1].id<x.id)))return raw;
  }catch{}
  return 'directory';
}
async function secondary(enabled,refresh=false){
  if(enabled&&enabled===secondPc&&(!refresh||directory)&&!lanes.pc1.removed)return !directory;
  directory?.abort();directory=undefined;
  secondPc=enabled;
  let choices=enabled?[{id:'pc2',label:'PC2'}]:[];
  if(typeof enabled==='string'&&enabled!=='directory'){
    choices=JSON.parse(enabled);
    const counts=new Map();
    for(const row of choices)counts.set(row.name.toUpperCase(),(counts.get(row.name.toUpperCase())??0)+1);
    for(const row of choices)row.label=counts.get(row.name.toUpperCase())>1?`${row.name} (${row.id})`:row.name;
  }else if(enabled==='directory'){
    const r=directory=new AbortController();
    const timer=setTimeout(()=>r.abort(),INVENTORY_MS);
    try{
      const page=await deviceDirectory(r.signal);
      if(directory!==r||!showing()||!botsMenu.open)return false;
      if(r.signal.aborted||!page.modern)throw Error();
      choices=page.choices;
    }catch{
      if(directory===r){secondPc=false;for(const pc of Object.keys(lanes))if(pc!=='pc1')home.staleWindows(true,pc);}
      return false;
    }finally{clearTimeout(timer);if(directory===r)directory=undefined;}
  }
  // Reuse the accepted directory; choosing a group never starts an inventory.
  home.computers?.(typeof enabled==='string'?choices:null);
  if(restorePc&&typeof enabled==='string'){
    home.returnToPc(restorePc);restorePc='';rememberMenu();
  }
  const keep=new Set(choices.map(x=>x.id));
  // Only the validated complete directory can exclude PC1. Legacy hints
  // describe secondary devices only. A returning PC needs a fresh sample.
  if(typeof enabled!=='string')keep.add('pc1');
  for(const pc of Object.keys(lanes))if(!keep.has(pc))withdraw(pc);
  if(keep.has('pc1')&&lanes.pc1.removed){
    lanes.pc1.removed=false;
    if(!menuRequest||!returnPending)void refreshPc('pc1');
  }
  for(const {id,label} of choices)if(id!=='pc1'){
    const added=!lanes[id];
    const lane=lanes[id]??={};lane.label=label;
    if(added||!renewInventory||refresh!=='directory-only')void refreshPc(id);
  }
  return true;
}
function refreshWindows(catalogReady,take){
  void refreshPc('pc1',catalogReady,take);
  // Only PC1 accepts the speculative landing-page read. PC2 starts
  // after the catalog and Start checks, never on a scheduling hint.
  if(!catalogReady&&secondPc)for(const id of Object.keys(lanes))if(id!=='pc1')void refreshPc(id);
}
async function refreshPc(pc,catalogReady,take){
  const lane=lanes[pc];
  if(!lane||lane.removed||lane.request||!showing()||!botsMenu.open||(returnPending&&!catalogReady)||pc!=='pc1'&&!secondPc)return;
  if(lane.hold){lane.deferred={catalogReady:catalogReady??lane.deferred?.catalogReady};return;}
  clearTimeout(lane.retry);
  // A retry and the normal menu timer may fire in the same tick. Coalesce
  // the follow-up only while the recovered sample is still current.
  if(lane.recoveredUntil>performance.now())return;
  // Every entry point (including foregrounding and catalog renewal) shares
  // the same per-device cooldown. Never retry a speculative read without
  // the catalog and Start checks that would have released it.
  const scheduleRetry=()=>{
    if(limitNotice||background&&!home.chatOpen())return;
    lane.retry=setTimeout(async()=>{
      if(lanes[pc]!==lane||limitNotice||background&&!home.chatOpen())return;
      if(catalogReady&&!await catalogReady)return;
      if(listCurrent())void refreshPc(pc);
    },Math.max(1,Math.ceil(lane.retryAt-performance.now())));
  };
  if(lane.retryAt>performance.now()){scheduleRetry();return;}
  if(pc==='pc1')home.loading();
  let complete;lane.reading=new Promise(resolve=>{complete=resolve;});
  const request=lane.request=new AbortController(),first=take?.(request.signal),started=first?.started??performance.now();
  const active=()=>request===lane.request&&showing()&&botsMenu.open;
  const missed=offline=>{home.staleWindows(false,pc,offline);if(home.chatOpen(pc)&&!limitNotice)lane.retry=setTimeout(()=>refreshPc(pc),800);};
  const timeout=setTimeout(()=>{if(active()){lane.request=undefined;request.abort();missed();}},home.chatOpen(pc)?5500:INVENTORY_MS-(performance.now()-started));
  try{
    const response=first?await first.response:await sessionFetch('/newbot/inventory',{method:'POST',signal:request.signal,mode:'same-origin',
      credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'origin',
      headers:{'Content-Type':'application/json',...(pc==='pc1'?{'X-Pinen-Original':'1','X-Pinen-Projects':'1'}:{})},body:JSON.stringify({pc})});
    if(!active())return;
    if([401,403].includes(response.status)){
      if(pc==='pc1'&&response.status===403&&response.headers.get('X-Pinen-Device-Denied')===pc){
        home.windows(null,0,false,false,pc);
      }else if(pc!=='pc1'){
        withdraw(pc);
      }else{home.closeChat();dropWindows();}
      return;
    }
    if(response.status===503){
      if(response.headers.get('X-Pinen-PC-Offline')===pc)listAvailability(lane);
      else listAvailability(lane,response);
    }
    const data=response.status===200?await response.json():null;
    // On a multi-page list start the read early, but never publish rows
    // until every catalog page and the Start receipt check have passed.
    if(catalogReady&&!await catalogReady)return;
    if(active()&&!returnPending&&listCurrent()){
      if(response.status===429){
        lane.backoff=Math.min(60000,(lane.backoff||2500)*2);
        const seconds=response.headers.get('Retry-After');
        const wait=/^\d+$/.test(seconds)?Math.min(3600000,Number(seconds)*1000):0;
        lane.retryAt=performance.now()+Math.max(lane.backoff,wait);
        home.staleWindows(false,pc,false,true);scheduleRetry();return;
      }
      const left=remainingMs(response,INVENTORY_MS),deadline=started+left;
      const valid=left&&windowList(data,data?.until-left,pc);
      if(valid&&performance.now()<deadline){
        if(lane.backoff)lane.recoveredUntil=Math.min(deadline,performance.now()+1000);
        lane.retryAt=lane.backoff=0;
        listAvailability(lane);
        home.windows(data,deadline,response.headers.get('X-Pinen-Window-Live')==='1',false,pc,response.headers.get('X-Pinen-Window-Push'),lane.label);
        if(pc==='pc1')retired.observe(true);
      }else if(response.status===200&&!valid)home.windows(null,0,false,true,pc);
      else missed(response.status===503&&response.headers.get('X-Pinen-PC-Offline')===pc);
    }
  }catch{if(active())missed();}
  finally{clearTimeout(timeout);if(request===lane.request)lane.request=undefined;complete();}
}
function stopMenuRefresh(retain=false,suspending=false) {
  clearTimeout(menuTimer);
  const request = menuRequest;
  menuRequest = undefined;
  request?.abort();
  managePCs(false);retired.access(0);
  if(retain){
    stopInventories();
    home.staleWindows(retain==='menu',undefined,false,false,suspending);
  }else dropWindows();
}
let returnCatalog,returnTimer,pageReturnCatalog;
function cacheReturn(){
  returnCatalog=botChoices;
}
function resumeMenuList(rows){
  if(!rows||rows!==botChoices||!showing()||!botsMenu.open||!listCurrent())return;
  // Restore only the same catalog's still-valid navigation. Inventory,
  // Start and management keep their independent authorization checks.
  if(Number.isFinite(labelExpiry)){home.resumeList();return;}
  const left=(legacyReturnDeadlines.get(rows)??0)-performance.now();
  if(left<=0)return;
  home.resumeList();
  clearTimeout(returnTimer);
  returnTimer=setTimeout(()=>{
    if(botsMenu.open&&rows===botChoices&&botsList.dataset.cached==='true')home.stale(true);
  },Math.ceil(left));
}
function closeBotMenu() {
  restoreBots=false;restorePc='';
  if(botsMenu.open)rememberMenu(false);
  clearTimeout(returnTimer);
  if(botsMenu.open){
    returnCatalog=undefined;
    if(!signedOut&&!botsList.inert&&listCurrent())cacheReturn();
  }
  home.dismiss();
  botPress = undefined;
  newBot.shut();
  newBot.enable(false);
  if(!signedOut)home.stale(true);
  stopMenuRefresh(signedOut?false:'menu');
  if (botsMenu.open) botsMenu.close();
}
function openBotMenu(){
  if(signedOut||botsMenu.open)return;
  showOptions(false);
  botsClose.hidden=!routedBot;
  botsMenu.showModal();historyCards?.reset();
  // Reuse only this still-authorized catalog; never extend the original
  // expiry or enable management, new bot or expired inventory actions.
  if(routedBot)resumeMenuList(returnCatalog);
  returnCatalog=undefined;
  home.loading();
  if(routedBot){
    const pc=botChoices.find(row=>row.id===routedBot)?.pcId;
    // A restored watch can have a catalog before its first menu directory.
    // Consume this intent once, never on later refreshes after All PCs.
    if(pc && !home.hasDirectory())restorePc=pc;
    else home.returnToPc(pc);
  }
  rememberMenu();
  void refreshBots();
}
async function refreshBots() {
  if (restoreBots || !botsMenu.open || !showing() || menuRequest) return;
  clearTimeout(menuTimer);
  if(home.chatOpen()&&!returnPending){
    void refreshWindows();menuTimer=setTimeout(refreshBots,menuDelay(menuPollMs));return;
  }
  const request = menuRequest = new AbortController();
  const deadline=setTimeout(()=>request.abort(),7000);
  // Aborting is not sufficient if a reply or its JSON body already resolved.
  const active = () => menuRequest === request && botsMenu.open && showing();
  const returningChat=returnPending&&home.chatOpen();
  let denied = false,release;
  // Only renew independently inside an already validated open menu. First
  // loads, returns and re-entry after suspension still wait for every page.
  const renewing=renewInventory&&listCurrent()&&!botsList.inert;
  if(renewing)void refreshWindows();
  try {
    let canStart = false,inventory=false,expiry=0,second=false,manage=false;
    const features=(on,enabled,until,pc2,allowed)=>{
      manage=allowed;if(!manage&&active())managePCs(false);
      canStart=on;inventory=enabled;expiry=until;second=pc2;
      if(active())home.expectDirectory(second==='directory');
      if(active()&&secondPc&&!second)secondary(false);
      if(active()&&!until)retired.access(0);
      if(!enabled&&active()&&renewing)dropWindows();
      if(enabled&&active()&&!returningChat&&!renewing&&!release&&!lanes.pc1.request){
        const ready=new Promise(resolve=>{release=resolve;});
        void refreshWindows(ready);
      }
    };
    const index=firstIndex?{until:Infinity}:null;
    firstIndex=false;
    // Overlap the read only on a discovery-enabled owner landing page.
    // Keep results behind the full catalog, feature and Start receipt gate.
    if(index&&initialWindows&&!lanes.pc1.request){
      const ready=new Promise(resolve=>{release=resolve;});
      void refreshWindows(ready,initialWindows);
    }
    let rows=await catalog(request.signal,true,features,index);
    if(!active())return;
    if(index&&rows===null){
      release?.(false);release=undefined;dropWindows();
      rows=await catalog(request.signal,true,features);
    }else if(index){
      const initial=newBot.recoveryAccess(canStart,{clear:!canStart});
      await newBot.beforeCatalog(rows,request.signal,initial);
      if(!active())return;
      request.signal.throwIfAborted();
      if(index.until<=relayNow())throw Error('Expired index');
      managePCs(manage);retired.access(expiry);newBot.enable(canStart);home.stale(false);
      drawHome(rows,rows.length?'':'No bots yet.',index.until);
      if(inventory){release?.(true);secondary(second);}else dropWindows();
      // Details are ordinary, freshly checked pages. Never copy labels
      // into the watch model, or use them for edit/retire permission.
      if(!rows.length)return;
      rows=await catalog(request.signal,true,features);
    }
    if (!active()) return;
    request.signal.throwIfAborted();
    denied = rows === null;
    if(denied||!canStart)newBot.enable(false);
    if(denied)managePCs(false);
    if(denied||!expiry)retired.access(0);
    const initial=newBot.recoveryAccess(!denied&&canStart,{clear:denied||!canStart});
    if (denied) {
      home.closeChat();dropWindows();drawHome([], 'No bots available.');
      discardWatch();
      return;
    }
    // A slower receipt check must not prolong a removed assignment.
    if (routedBot && !rows.some(row => row.id === routedBot)) forgetRoute();
    const retained=botChoices.filter(choice=>rows.some(row=>row.id===choice.id&&row.pcId===choice.pcId&&row.pc===choice.pc&&row.name===choice.name));
    if(retained.length!==botChoices.length){
      // Drop withdrawn controls now. Keep the other previously authorized
      // choices live only within both deadlines; additions still wait for Start.
      if(!catalogDeadlines.has(rows)||!listCurrent())home.stale(true);
      drawHome(retained,'',Math.min(labelExpiry,catalogDeadlines.get(rows)??Infinity));
    }
    await newBot.beforeCatalog(rows,request.signal,initial);
    if(!active())return;
    request.signal.throwIfAborted();
    if(!validCatalog(rows))throw Error('Expired list');
    if(aggregatePages.has(rows))listAvailability('catalog');
    managePCs(manage);retired.access(expiry);newBot.enable(canStart);home.stale(false);
    drawHome(rows, rows.length ? '' : 'No bots yet.');
    if(returningChat&&inventory){
      // On return even PC1 must wait if the fresh catalog requires a
      // directory walk. Nothing from the last directory releases a read.
      const confirmed=await secondary(second,true);
      if(!active())return;
      request.signal.throwIfAborted();
      if(!confirmed||!validCatalog(rows))throw Error('Device list unavailable');
    }
    returnPending=false;
    renewInventory=inventory&&catalogDeadlines.has(rows);
    if(!inventory){home.closeChat();dropWindows();}
    else if(returningChat)refreshWindows();
    else{
      if(release)release(true);
      else if(!renewing)void refreshPc('pc1');
      secondary(second,typeof second==='string'&&renewing?'directory-only':!index&&!renewing);
    }
  } catch {
    if (active()) {
      stopInventories();
      managePCs(false);retired.access(0);newBot.enable(false);home.stale(true);home.staleWindows();
      botsMessage.hidden=false;botsMessage.textContent='Could not load your bots. Catching up…';
    }
  } finally {
    release?.(false);
    clearTimeout(deadline);
    if (active() && !denied) menuTimer = setTimeout(refreshBots,menuDelay(aggregatePages.has(botChoices)?aggregatePollMs:menuPollMs));
    if (menuRequest === request) menuRequest = undefined;
  }
}
botsToggle.addEventListener('click', () => {
  if (!botsToggle.disabled){marks.list();openBotMenu();}
});
botsMenu.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  const button = event.target.closest('.bot-choice');
  botPress = button ? {button, id:event.pointerId} : undefined;
});
botsMenu.addEventListener('pointercancel', event => {
  if (event.pointerId === botPress?.id) botPress = undefined;
});
botsMenu.addEventListener('close',()=>{if(routedBot&&!botsMenu.open&&showing())render();});
botsClose.addEventListener('click',()=>{if(routedBot)closeBotMenu();});
botsMenu.addEventListener('cancel',e=>{ e.preventDefault();if(home.backToComputers?.())rememberMenu();else if(routedBot)closeBotMenu(); });
botsToggle.setAttribute('aria-label','Bots');
botsToggle.textContent='‹ Bots';
let syncingMedia=false;
const media=hasMedia?mediaView({clone,room:()=>JSON.stringify(['assigned',routedBot,model.state.viewer,model.state.base]),
  position:()=>model.state.after,scope:currentAttachmentIdentity,binding:watchAddress,visible:showing,access:currentAccess,
  change:()=>{if(!syncingMedia)render();},
  uploaded:(_value,line)=>{attachment.finishStream();phone.completeStream(line);},openImage:openFullImage,
  closeImage:closeFullImage,
}):null;
function closeFullImage(url){
  const full=hook(imageViewer,'full-image');
  if(full.getAttribute('src')===url){full.removeAttribute('src');imageViewer.close();}
}
function openFullImage(button,url,name){
  if(!imageViewer||imageViewer.open)return;
  const full=hook(imageViewer,'full-image');full.src=url;full.alt=name;fullImageOpener=button;imageViewer.showModal();
}
const mediaUI=attachmentControls(form,{clone,stream:media?.transfer,canUse:()=>phone.canAttach()&&!question.busy()&&showing(),
  canControlStream:(check=true)=>showing()&&!question.busy()&&!!currentAttachmentIdentity()&&(!check||currentAccess()),changed:()=>phone.draw()});
const phone = phoneCompose({sendRequest:sessionFetch,form,field:hook(form,'draft'),button:hook(form,'send'),attachments:mediaUI,covered:()=>question.busy(),
  writable:(ws,enabled)=>{if(!botsMenu.open&&showing())newBot.writable(routedBot,ws,enabled);},
  binding:watchAddress,result:byId('phone-status'),label:byId('watch-label'),activity:byId('phone-activity'),picker:byId('phone-picker'),check:currentAccess,changed:render,route:()=>routedBot,
  scope:()=>{
    const {g,base,after,activity,labels,online,more}=model.state;
    return !hideRetained && !deleting && online && !more && g && model.hasAccess() && authorizedSocket &&
      authorizedSocket === socket && socket.readyState === 1 ? {ws:socket,g,base,after,activity,thinking:model.thinking(),bot:labels.bot} : null;
  }});
let attachmentScope;
const historyCards=hasMedia?sentWatch({clone,scope:()=>!botsMenu.open&&showing()&&media?.transfer.available(2)?currentAttachmentIdentity():null,
  number:item=>model.number(item),change:render,openImage:openFullImage,closeImage:closeFullImage}):null;
const attachmentEnabled=document.querySelector('meta[name="pinen-text-attachments"]').content==='on';
const photoEnabled=document.querySelector('meta[name="pinen-photo-uploads"]').content==='on';
function watchAddress(){
  const {viewer,g,base}=model.state;
  return !hideRetained && !deleting && routedBot && viewer && g && model.hasAccess() ? JSON.stringify([routedBot,viewer,g,base,routeRevision]) : null;
}
function currentAttachmentIdentity(){
  const {g,base,online,more}=model.state;
  const ws=authorizedSocket,address=watchAddress();
  if(!address || !online || more || !ws || ws!==socket || ws.readyState!==1){
    attachmentScope=undefined;return null;
  }
  if(attachmentScope?.ws!==ws || attachmentScope.address!==address)
    attachmentScope=Object.freeze({ws,g,base,address,rev:routeRevision});
  return attachmentScope;
}
const attachment=attachmentCompose({
  identity:currentAttachmentIdentity,current:()=>showing()?currentAttachmentIdentity():null,binding:watchAddress,
  revision:()=>routeRevision,enabled:{text:attachmentEnabled,photo:photoEnabled},stream:media?.transfer,onChange:mediaUI.update,
  onPath:(scope,path)=>phone.appendPhoto(scope.ws,path),
});
mediaUI.bind(attachment);
// The local object keeps its row identity until the exact numbered history line arrives.

function rows(items) {
  const out = [];
  for (const item of items ?? []) {
    const previous = out.at(-1);
    if (item.kind === 'step' && shellTool(item.tool) && previous?.steps?.length < 32 &&
        shellTool(previous.steps[0].tool)) previous.steps.push(item);
    else if (item.kind === 'step') out.push({ key: item.id, steps: [item] });
    else out.push({ key: item.id ?? item, item });
  }
  return out;
}
function resetSections(pick) {
  for (const pre of pick.controls?.text ?? []) pre.textContent = '';
  pick.controls = undefined;
  sections.replaceChildren();
  copyResult.textContent = '';
}
function closeDetails() {
  if (!selection) return;
  resetSections(selection);
  selection = undefined;
  if (details.open) details.close();
}
function discardWatch() {
  clearPreview();question.reset();
  if(imageViewer?.open)imageViewer.close();
  const discovery = discovering;
  discovering = undefined;
  discovery?.abort();
  clearTimeout(retry); clearInterval(ping);clearTimeout(expiryTimer);quiet();
  watchProbe=undefined;
  const ws = socket;
  socket = authorizedSocket = undefined;
  ws?.close();
  hideRetained = true;
  syncingMedia=true;
  historyCards?.reset();
  try{media?.reset();}finally{syncingMedia=false;}
  attachment.close();phone.wipe();
  model.disconnect(true);
  render();
}
function endAccess(ws) {
  if (socket !== ws) return;
  forgetTransfer(routedBot);
  if(model.state.exp && !model.hasAccess())return signIn('expired');
  closeBotMenu();
  discardWatch();
}
function currentAccess() {
  const ws = authorizedSocket;
  if (!ws || ws !== socket || hideRetained) return false;
  if (!model.hasAccess()) { endAccess(ws); return false; }
  return ws.readyState === 1;
}
function authorized(pick) {
  if(pick?.local)return pick===selection&&pick.local.valid();
  const s = model.state;
  return !!(pick && pick === selection && pick.ws === authorizedSocket && socket?.readyState === 1 &&
    !hideRetained && !deleting && model.hasAccess() && pick.viewer === s.viewer && pick.exp === s.exp && pick.base === s.base);
}
function refreshDetails() {
  const pick = selection;
  if (!authorized(pick)) { closeDetails(); return; }
  const steps = (pick.local?pick.local.rows():shownRows).find((row) => row.key === pick.key)?.steps;
  if (!steps || !details.open) { closeDetails(); return; }
  if (steps.length === pick.steps?.length && steps.every((x, i) => x === pick.steps[i])) return;
  pick.steps = steps;
  resetSections(pick);
  const controls = pick.controls = { text: [] };
  const active = () => (pick.local || currentAccess()) && details.open && authorized(pick) && pick.controls === controls;
  for (const [i, step] of steps.entries()) {
    const part = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = `${i + 1}. ${step.tool} · ${{ running: 'Running', ok: 'Complete', failed: 'Failed' }[step.state]}`;
    part.append(heading);
    for (const [key, label] of Object.entries(detailFields)) {
      const text = step.ownerShell?.[key] ?? step.fields[key];
      if (!text) continue;
      const field = document.createElement('div');
      const title = document.createElement('h4');
      title.textContent = label;
      field.append(title);
      const pre = document.createElement('pre');
      field.append(pre);
      controls.text.push(pre);
      const button = (caption, fn) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'textbtn';
        btn.textContent = caption;
        btn.setAttribute('aria-label', `${caption} · ${label}, step ${i + 1}`);
        btn.addEventListener('click', () => {
          if (active()) return fn(btn);
        });
        field.append(btn);
        return btn;
      };
      const points = [...text];
      const expansion = `${step.id}:${key}`;
      let revision = 0;
      const show = () => {
        revision++;
        const expanded = pick.expanded.has(expansion);
        pre.textContent = expanded || points.length <= 240 ? text : `${points.slice(0, 240).join('')}…`;
        return expanded;
      };
      if (points.length > 240) {
        const btn = button('Show more', (btn) => {
          if (!pick.expanded.delete(expansion)) pick.expanded.add(expansion);
          const expanded = show();
          btn.textContent = expanded ? 'Show less' : 'Show more';
          btn.setAttribute('aria-label', `${btn.textContent} · ${label}, step ${i + 1}`);
          btn.setAttribute('aria-expanded', String(expanded));
        });
        const expanded = show();
        if (expanded) {
          btn.textContent = 'Show less';
          btn.setAttribute('aria-label', `Show less · ${label}, step ${i + 1}`);
        }
        btn.setAttribute('aria-expanded', String(expanded));
      } else show();
      button('Copy', async () => {
        const shown = revision;
        let result = `${label} copied.`;
        try { await navigator.clipboard.writeText(pre.textContent); }
        catch { result = 'Copy unavailable.'; }
        if (active() && shown === revision) copyResult.textContent = result;
      });
      part.append(field);
    }
    sections.append(part);
  }
}
function makeRow(row,local) {
  if (row.steps) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'step step-open';
    node.setAttribute('aria-haspopup', 'dialog');
    node.addEventListener('click', () => {
      if (!(local?local.valid():currentAccess()) || details.open || dialog.open || node.parentNode !== (local?.thread??thread) ||
          !(local?local.rows():shownRows).some((x) => x.node === node && x.steps)) return;
      const { viewer, exp, base } = model.state;
      const pick = selection = local ? {key:row.key,local,expanded:new Set()} : { key: row.key, ws: authorizedSocket, viewer, exp, base, expanded: new Set() };
      if (!authorized(pick)) { closeDetails(); return; }
      details.showModal();
      refreshDetails();
    });
    return node;
  }
  return document.createElement('div');
}
// A display-only Markdown subset. Both source length (wire schema) and DOM
// work are capped; if the node budget is exhausted, keep all text literal.
const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const headingLine = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const listLine = /^ {0,3}(?:([-+*])|(\d{1,9})[.)])[ \t]+(.*)$/;
function markdown(node, source) {
  const fragment = document.createDocumentFragment();
  let budget = 384, formatted = false;
  const maskedAssignment = /^[ \t]*[:=]\s*/;
  const limit = Symbol('Markdown nodes');
  function add(parent, tag, text) {
    if (--budget < 0) throw limit;
    const child = document.createElement(tag);
    if (text !== undefined) child.textContent = text;
    parent.append(child);
    return child;
  }
  function inline(parent, text, depth = 0) {
    if (depth === 4) { add(parent, 'span', text); return; }
    const starts = /\\[\\`*_[\]]|`+|\*+|_+|\[/g;
    let plain = 0;
    for (let m; (m = starts.exec(text));) {
      const [marker] = m;
      const at = m.index, from = starts.lastIndex;
      let end = from, emit;
      if (marker[0] === '\\') {
        emit = () => add(parent, 'span', marker[1]);
      } else if (marker === '[') {
        const parsed = /^([^\[\]\n]{1,256})\]\(([^\s()<>]{1,512}(?:\([^\s()<>]{0,128}\)[^\s()<>]{0,128})?)\)/.exec(text.slice(from, from + 1032));
        if (parsed) {
          end += parsed[0].length;
          const [,label,raw]=parsed;
          let url;
          if(/^https?:\/\/[^/]/i.test(raw)&&!/[\\\p{C}]/u.test(raw+label)&&!raw.includes(REDACTED)){
            try{const u=new URL(raw);if(!u.username&&!u.password&&u.origin!==location.origin)url=u;}catch{}
          }
          emit = () => {
            if(!url)return add(parent,'span',`${label} (${raw})`);
            const link=add(parent,'a',label);
            link.href=url.href;link.target='_blank';link.title=url.host;
            link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
          };
        }
      } else if (marker[0] === '`') {
        const runs = /`+/g;
        runs.lastIndex = from;
        for (let run; (run = runs.exec(text)) && run.index - from <= 1024;) {
          if (run[0] !== marker) continue;
          end = runs.lastIndex;
          const tail = text.slice(end);
          const assignment = maskedAssignment.exec(tail);
          // Keep the exact delimiter of a screened assignment label.
          if (assignment && tail.startsWith(REDACTED, assignment[0].length)) starts.lastIndex = end;
          else emit = () => add(parent, 'code', text.slice(from, run.index));
          break;
        }
      } else if (marker.length <= 3 && /\S/.test(text[from] ?? '') &&
          (marker[0] !== '_' || !/[\p{L}\p{N}]/u.test(text[at - 1] ?? ''))) {
        const runs = marker[0] === '*' ? /\\.|\*+/g : /\\.|_+/g;
        runs.lastIndex = from;
        for (let run; (run = runs.exec(text)) && run.index - from <= 1024;) {
          if (run[0] !== marker || run.index === from || /\s/.test(text[run.index - 1]) ||
              (marker[0] === '_' && /[\p{L}\p{N}]/u.test(text[runs.lastIndex] ?? ''))) continue;
          end = runs.lastIndex;
          emit = () => {
            let target = add(parent, marker.length === 1 ? 'em' : 'strong');
            if (marker.length === 3) target = add(target, 'em');
            inline(target, text.slice(from, run.index), depth + 1);
          };
          break;
        }
      }
      if (!emit) continue;
      formatted = true;
      if (plain < at) add(parent, 'span', text.slice(plain, at));
      emit();
      plain = starts.lastIndex = end;
    }
    if (plain < text.length) add(parent, 'span', text.slice(plain));
  }
  try {
    const lines = source.split(/\r\n?|\n/);
    let paragraph = [], list;
    const flush = () => {
      if (paragraph.length) inline(add(fragment, 'p'), paragraph.join('\n'));
      paragraph = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], fence = fenceLine.exec(line), heading = headingLine.exec(line), entry = listLine.exec(line);
      if (fence && (fence[1][0] !== '`' || !fence[2].includes('`'))) {
        flush(); list = undefined; formatted = true;
        const code = [];
        for (i++; i < lines.length; i++) {
          const close = fenceLine.exec(lines[i]);
          if (close && close[1][0] === fence[1][0] && close[1].length >= fence[1].length && !close[2].trim()) break;
          code.push(lines[i]);
        }
        add(add(fragment, 'pre'), 'code', code.join('\n'));
      } else if (heading) {
        flush(); list = undefined; formatted = true;
        inline(add(fragment, headings[heading[1].length - 1]), heading[2].replace(/[ \t]+#+[ \t]*$/, ''));
      } else if (entry) {
        flush(); formatted = true;
        const tag = entry[2] ? 'ol' : 'ul';
        if (list?.tag !== tag) {
          const element = add(fragment, tag);
          if (tag === 'ol' && Number(entry[2]) !== 1) element.setAttribute('start', String(Number(entry[2])));
          list = { tag, element };
        }
        inline(add(list.element, 'li'), entry[3]);
      } else {
        list = undefined;
        if (line.trim()) paragraph.push(line);
        else flush();
      }
    }
    flush();
    if (formatted) {
      node.replaceChildren(fragment);
      node.className = 'assistant-markdown';
      return;
    }
  } catch (error) {
    if (error !== limit) throw error;
  }
  node.className = '';
  node.textContent = source;
}
function updateRow(row, previous,local) {
  const node = row.node = previous?.node ?? makeRow(row,local);
  if(row.received){media.drawReceived(node,row.received);return;}
  if (row.steps) {
    const count = row.steps.length;
    const running = row.steps.some((x) => x.state === 'running');
    node.classList.toggle('running',running);
    const first = row.steps[0];
    let summary;
    if (shellTool(first.tool)) summary = `${running ? 'Running' : 'Ran'} ${count} command${count === 1 ? '' : 's'}`;
    else if (fileTool(first.tool)) summary = running ?
      `${{ read: 'Reading', write: 'Writing', edit: 'Editing' }[first.tool]} ${first.fields.filename ?? 'a file'}` :
      fileText({ tool: first.tool, ok: first.state === 'ok', name: first.fields.filename });
    else summary = tools[first.tool];
    const text = `${summary} ›`;
    if (node.textContent !== text) node.textContent = text;
  } else if (row.item.kind === 'user' || (row.item.kind === 'withheld' && row.item.role === 'user')) {
    if(local?.sent&&row.item.sent){
      const caption=row.item.sent.caption&&row.item.sent.kind==='image'&&row.item.text==='Image attached.'?row.item.text:
        row.item.text.replace(/(?:^|\n\n)(?:Image|File) attached\.$/,'');
      if(local.sent.draw(node,row.item.sent,caption))return;
    }
    const line=local?undefined:model.number(row.item), sent=!local&&media?.sent(line);
    if(!local&&historyCards?.draw(node,line,row.item.ownerShell?.text??(row.item.kind==='withheld'?withheld:row.item.text)))return;
    if(node.saved){node.saved=null;node.replaceChildren();}
    const asset=!local&&hasMedia&&(sent??phone.media(line));
    if(node.media!==asset){
      node.media=asset;node.replaceChildren();node.bubble=node.receipt=undefined;
      if(asset){
        const wrap=clone('sent-turn'), area=hook(wrap,'sent-media'), caption=hook(wrap,'caption');
        caption.textContent=asset.text;caption.hidden=!asset.text;
        if(asset.kind==='video'&&asset.url){
          const video=clone('sent-video');fileLabel(hook(video,'filename'),asset.name);
          hook(video,'file-meta').textContent=mediaBytes(asset.bytes);area.append(video,media.player(asset));
        }else if(asset.kind==='image'){
          const pics=clone('thumbnails'),button=clone('image'),img=hook(button,'image');
          // Only the locally normalized JPEG tied to the exact delivered line.
          img.src=asset.url;img.alt=asset.name;img.width=asset.w;img.height=asset.h;
          button.setAttribute('aria-label',`View ${asset.name} full screen`);
          button.addEventListener('click',()=>{
            if(!currentAccess() || node.media!==asset || !node.isConnected)return;
            openFullImage(button,img.src,img.alt);
          });
          pics.append(button);area.append(pics);
        }else{
          const chip=clone('sent-chip');fileLabel(hook(chip,'filename'),asset.name);
          hook(chip,'file-meta').textContent=sent?mediaBytes(asset.bytes):asset.bytes<1024?`${asset.bytes} B`:`${(asset.bytes/1024).toFixed(1)} KB`;
          area.append(chip);
        }
        node.className=wrap.className;node.append(wrap.firstElementChild);
      }
    }
    if(asset)return;
    if (!node.bubble) {
      messagesOnScreen.add(node);node.className = 'user-turn';
      node.bubble = document.createElement('div'); node.bubble.className = 'you';
      node.receipt = document.createElement('span'); node.receipt.className = 'user-receipt';
      node.append(node.bubble); node.append(node.receipt);
    }
    const text = row.item.ownerShell?.text ?? (row.item.kind === 'withheld' ? withheld : row.item.text);
    const display=!row.phase&&!row.item.sent&&text==='Attachment sent.'?'Attachment · No longer available':text;
    if (node.bubble.textContent !== display) node.bubble.textContent = display;
    const phase = row.phase ?? null;
    node.receipt.hidden = !phase;
    if (node.receipt.textContent !== (phase ?? '')) node.receipt.textContent = phase ?? '';
  } else if (row.item !== previous?.item) {
    const item = row.item;
    if(!local&&item.kind==='withheld'&&item.role==='assistant'&&item.id?.startsWith('peer-v1-')&&item.ownerShell?.text){
      const [title,status,...lines]=item.ownerShell.text.split('\n');
      const head=document.createElement('b'),body=document.createElement('div'),state=document.createElement('small');
      head.textContent=title;body.textContent=lines.join('\n');state.textContent=status??'';
      node.className='peer-note';node.replaceChildren(head,body,state);return;
    }
    if (item.kind === 'assistant' || item.kind === 'draft' || (item.kind === 'withheld' && item.role==='assistant' && item.ownerShell?.text)) {
      const text=item.ownerShell?.text ?? item.text;
      if(text)messagesOnScreen.add(node);
      if (text !== (previous?.item?.ownerShell?.text ?? previous?.item?.text)) markdown(node, text);
      return;
    }
    node.className = item.role === 'user' ? 'you' : '';
    if (['tool', 'file', 'shell', 'withheld'].includes(item.kind)) node.classList.add('step');
    node.textContent = item.kind === 'tool' ? tools[item.tool] : item.kind === 'file' ? fileText(item) :
      item.kind === 'shell' ? shellText(item) : item.kind === 'withheld' ? withheld : item.text;
  }
}
let revealedOffer;
function render() {
  const s = model.state;
  const labels = hideRetained ? (preview?{bot:preview.name,pc:preview.pc}:defaultLabels) : s.labels;
  home.header(routedBot,labels.bot,!hideRetained&&model.hasAccess());
  for (const slot of ['header', 'side']) {
    byId(`${slot}-bot`).textContent = labels.bot;
    byId(`${slot}-pc`).textContent = labels.pc;
  }
  const scroll = byId('scroll');
  const nearBottom = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 56;
  const items = hideRetained ? null : s.items;
  if (items !== shownItems) {
    thread.replaceChildren();
    shownItems = items;
    shownRows = [];
    shownGap = false;
    if(!selection?.local)closeDetails();
  }
  syncingMedia=true;
  try{media?.changed();}finally{syncingMedia=false;}
  phone.draw();
  attachment.changed();
  historyCards?.sync(items);
  const next = rows(items);
  const incoming=media?.transfer.status('down');
  if(!hideRetained)for(const received of media?.received()??[]){
    // Track the last numbered item shown before the pending offer. On expiry
    // leave the notice there, without forcing a reader back to the bottom.
    const pending=incoming?.phase==='offered'&&incoming.id===received.id;
    if(pending)received.after=s.after;
    const at=pending?-1:next.findIndex(row=>row.item&&model.number(row.item)>received.after);
    next.splice(at<0?next.length:at,0,{key:received.key,received});
  }
  const projectedEchoes=new Set();
  if(!hideRetained)for(const queued of phone.queued(s.after)){
    // History may beat the receipt. Suppress a duplicate visually only; text
    // is not proof of acceptance and never settles the pending ID.
    const match=!queued.phase&&items?.find(item=>model.number(item)>queued.after&&!projectedEchoes.has(item)&&
        (item.kind==='user'||item.role==='user')&&(item.ownerShell?.text??item.text)===queued.text);
    if(match){projectedEchoes.add(match);continue;}
    next.push({key:queued,item:{kind:'user',text:queued.text},phase:queued.phase||(queued.missing?'May not have been sent. Try again':null)});
  }
  const old = new Map(shownRows.map((row) => [row.key, row]));
  const appendOnly = shownRows.every((row, i) => row.key === next[i]?.key);
  for (const row of next) updateRow(row, old.get(row.key));
  const messages = document.createDocumentFragment();
  if (!appendOnly) {
    // Remove discarded previews without replacing surviving rows or focus.
    const keep = new Set(next.map(({ key }) => key));
    for (const row of shownRows) if (!keep.has(row.key)) row.node.remove();
    let before = null;
    for (let i = next.length - 1; i >= 0; i--) {
      const node = next[i].node;
      if (node.parentNode !== thread || node.nextSibling !== before) thread.insertBefore(node, before);
      before = node;
    }
  } else for (const row of next.slice(shownRows.length)) messages.append(row.node);
  shownRows = next;
  refreshDetails();
  if (s.gap && !hideRetained && !shownGap) {
    const line = document.createElement('p');
    line.className = 'step';
    line.textContent = 'Some steps are no longer available.';
    thread.prepend(line);
    shownGap = true;
  }
  if (messages.childNodes.length) {
    thread.append(messages);
  }
  if (nearBottom || (appendOnly && !old.size)) scroll.scrollTop = scroll.scrollHeight;
  // A new assigned-watch offer needs a tap before it expires. Reveal its
  // row once, without following progress or restored Save again cards.
  if(incoming?.phase!=='offered'||!showing()||botsMenu.open||hideRetained||!model.hasAccess()||!media.transfer.available(2))revealedOffer=undefined;
  else if(revealedOffer!==incoming.id){
    const fresh=next.find(r=>r.received?.id===incoming.id);
    if(fresh&&fresh.node.getClientRects().length){
      revealedOffer=incoming.id;
      const card=fresh.node.getBoundingClientRect(),view=scroll.getBoundingClientRect();
      if(card.bottom>view.bottom)scroll.scrollTop+=card.bottom-view.bottom+8;
      else if(card.top<view.top)scroll.scrollTop-=view.top-card.top+8;
    }
  }
  drawWatchStatus();

  options.hidden = hideRetained || !model.hasAccess() || !routedBot || s.deleteBot !== routedBot;
  deleteButton.disabled = deleting;
  if (options.hidden || deleting) showOptions(false);
  if (dialog.open && (options.hidden || !confirmation || confirmation.viewer !== s.viewer || confirmation.base !== s.base)) dialog.close();
}

byId('step-close').addEventListener('click', closeDetails);
details.addEventListener('cancel', (e) => { e.preventDefault(); closeDetails(); });
toggle.addEventListener('click', () => {
  if (currentAccess() && !options.hidden && !deleting) showOptions(panel.hidden,true);
});
document.addEventListener('click', e => { if (!panel.hidden && !options.contains(e.target)) showOptions(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); showOptions(false,true); }
});
dialog.addEventListener('close', () => { if (!options.hidden) toggle.focus(); });
deleteButton.addEventListener('click', () => {
  const { viewer, base, deleteBot, labels } = model.state;
  if (!currentAccess() || options.hidden || panel.hidden || deleting || dialog.open || details.open || !deleteBot) return;
  showOptions(false);
  confirmation = { viewer, base, bot:routedBot };
  byId('delete-description').textContent = `Delete the saved conversation for ${labels.bot} (${deleteBot}) for all viewers? This cannot be undone.`;
  dialog.showModal();
});
byId('delete-cancel').addEventListener('click', () => dialog.close());
byId('delete-confirm').addEventListener('click', async () => {
  const { viewer, base } = model.state;
  if (!currentAccess() || !dialog.open || options.hidden || deleting || confirmation?.viewer !== viewer || confirmation.base !== base ||
      confirmation.bot !== routedBot || model.state.deleteBot !== routedBot) return;
  const target = routedBot;
  const grant = authorizedSocket;
  const report = (text) => { if (grant === authorizedSocket && currentAccess()) deleteResult.textContent = text; };
  dialog.close();
  deleting = true;
  deleteResult.textContent = '';
  render();
  try {
    const res = await sessionFetch(`/delete-conversation/${target}`, { method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', referrerPolicy:'origin' });
    if (res.status !== 204) throw new Error('Delete not confirmed');
    report('Conversation deleted for all viewers.');
  } catch { report('Could not confirm deletion. Check the conversation before trying again.'); }
  finally { deleting = false; render(); }
});
async function connect() {
  if (socket || discovering || !showing()) return;
  const discovery = discovering = new AbortController();
  // The open chat's menu owns inventory even after return validation ends.
  // Snapshot ownership: the menu can finish or lose authority during discovery.
  const menuOwnsChat=botsMenu.open&&home.chatOpen();
  const deadline=setTimeout(()=>discovery.abort(),7000);
  let denied = false;
  try {
    let canStart=false;
    let grouped=false;
    const rows=await catalog(discovery.signal,true,(on,inventory,expiry,second)=>{
      canStart=on;grouped=typeof second==='string';
    });
    if (discovering !== discovery) return;
    denied = rows === null;
    const initial=menuOwnsChat&&!denied?undefined:newBot.recoveryAccess(!denied&&canStart,{clear:denied||!canStart});
    if (denied) throw new Error('Bot list unavailable');
    const bot=routedBot??requested;
    if(menuOwnsChat&&!bot)return;
    if (bot&&!rows.some(row => row.id === bot)) {
      // The live socket may close before the retirement receipt arrives.
      if(botsMenu.open&&retired.closing(bot)){
        forgetRoute();if(!menuOwnsChat)drawHome(rows);void refreshBots();return;
      }
      closeBotMenu();
      discardWatch();
      return; // An explicit or previously connected selection never silently falls back.
    }
    if(!menuOwnsChat&&(restoreBots||!botsMenu.open||!bot)){
      await newBot.beforeCatalog(rows,discovery.signal,initial);
      if(discovering!==discovery||!showing())return;
    }
    discovery.signal.throwIfAborted();
    if(!validCatalog(rows))throw Error('Expired list');
    if(!bot){
      newBot.enable(canStart);drawHome(rows,rows.length?'':'No bots yet.');openBotMenu();return;
    }
    routedBot = bot;
    if (!menuOwnsChat&&!botsMenu.open) {home.expectDirectory(grouped);drawHome(rows);cacheReturn();}
    if (restoreBots) {restoreBots=false;botsClose.hidden=false;}
    // The menu's own complete catalog, Start check and directory own its
    // inventory lanes. A watch success must not reset or republish them.
    if (!menuOwnsChat&&botsMenu.open&&!document.hidden) {
      // Discovery rechecks assignments. Drop revoked rows and fence status replies that may predate it.
      // Keep grouping until a new authorized directory replaces it. Dropping
      // it here briefly rendered the two PCs as a single list on Back.
      stopMenuRefresh(true);
      drawHome(botChoices.filter(choice=>rows.some(row=>row.id===choice.id)),botsMessage.textContent,Math.min(labelExpiry,catalogDeadlines.get(rows)??Infinity));
      refreshBots();
    }
    openWatch(bot);
  } catch {
    if (discovering !== discovery) return;
    if (denied){closeBotMenu();discardWatch();return;}
    const retain=model.hasAccess();
    hideRetained=!retain;
    model.disconnect(false,{retain});
    failure(true);render();retryLater();
  } finally {
    clearTimeout(deadline);
    if (discovering === discovery) {
      discovering = undefined;
      botsToggle.disabled = false;
    }
  }
}
function retryLater() {
  clearTimeout(retry);
  if(!showing())return;
  retry = setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, 5000);
}
function drawWatchStatus(){
  const {viewer,online,activity,status}=model.state;
  const waiting=question.busy() && !hideRetained && online;
  const late=offline && showing() && failedAt!==undefined && performance.now()-failedAt>2_000;
  const busy=showing()&&!hideRetained&&!offline&&online&&model.hasAccess()&&!model.state.more&&!waiting&&activity==='working';
  progress(busy,model.thinking()&&!shownRows.some(row=>row.steps?.some(step=>step.state==='running')));
  const pendingFile=!waiting&&online&&!hideRetained&&!offline&&showing()&&model.hasAccess()&&media?.transfer.available(2)&&media.transfer.status('down')?.phase==='offered';
  const live=waiting?'Answer the question below':pendingFile?'File waiting · Tap Receive':online&&activity==='waiting'&&status==='Waiting'?'Waiting for a PC prompt':status;
  const text=offline?(late?'Reconnecting…':status==='Connecting'?'Connecting…':''):live==='Connecting'?'Connecting…':live;
  if(notice.textContent!==text)notice.textContent=text;
  const header=notice.closest?.('header');
  const retryVisible=late && reconnect.dataset.retry==='1';
  if(header){
    header.dataset.connection=late?(retryVisible?'retry':'pending'):'quiet';
    const mark=header.querySelector('.phone-mark');
    if(mark)mark.hidden=retryVisible;
  }
  reconnect.textContent=retryVisible?'Retry':'Reconnect';
  reconnect.hidden=status!=='Access ended' && !retryVisible;
  for(const dot of dots)dot.className=`dot ${late || (!online && !offline)?'offline':waiting||activity==='waiting'?'waiting':activity==='working'?'working':'idle'}`;
}
let questionNote='';
const question = questionCard({dock,clone,status:()=>'',changed:(note,focus)=>{
  const result=hook(form,'status');
  if(note || (questionNote && result.textContent===questionNote))result.textContent=note;
  questionNote=note;
  mediaUI.closeMenu();phone.draw();drawWatchStatus();
  if(focus && !form.hidden)hook(form,'draft').focus({preventScroll:true});
},scope:()=>{
  const {g,base,online,more}=model.state;
  return online && !more && authorizedSocket && !hideRetained && !deleting && model.hasAccess() ? {ws:authorizedSocket,g,base} : null;
}});
function openWatch(bot) {
  const url = new URL(`/watch/${bot}`, location.href);
  url.protocol = 'wss:';
  url.searchParams.set('composer','2');
  url.searchParams.set('instant','1');
  url.searchParams.set('details','4');
  url.searchParams.set('questions','2');
  if (attachmentEnabled) url.searchParams.set('attachments','1');
  if (photoEnabled) url.searchParams.set('photos','1');
  if (mediaDocument) url.searchParams.set('media',mediaDocument);
  const { viewer, base, after } = model.state;
  if (viewer) {
    url.searchParams.set('view', viewer);
    url.searchParams.set('base', String(base));
    url.searchParams.set('after', String(after));
  }
  const ws = socket = new WebSocket(url);
  let initialized = false, pongTimer;
  const snapshotTimer=setTimeout(()=>{if(socket===ws && !initialized)ws.close();},7000);
  if(!offline){model.state.status='Connecting';failure();}
  render();
  watchProbe=()=>{
    if(!showing() || socket!==ws || ws.readyState!==1 || !initialized || !currentAccess())return;
    clearTimeout(pongTimer);
    pongTimer=setTimeout(()=>{if(socket===ws && showing())ws.close();},4500);
    try{ws.send('ping');}catch{ws.close();}
  };
  ws.addEventListener('open', () => {
    if (socket !== ws) return;
    marks.step(thread,'watch');
    clearInterval(ping);
    ping = setInterval(()=>watchProbe?.(),20000);
  });
  ws.addEventListener('message', (e) => {
    if (socket !== ws || (initialized && !currentAccess())) return;
    if (e.data === 'pong'){clearTimeout(pongTimer);return;}
    try {
      if (typeof e.data !== 'string') throw new Error('record size');
      if(initialized && e.data.startsWith('{"t":"media-')){
        if(media && e.data.length<=MEDIA_FRAME)receiveMediaFrame(ws,JSON.parse(e.data));
        return;
      }
      if (e.data.length > MAX_SNAPSHOT_FRAME) throw new Error('record size');
      const frame = JSON.parse(e.data);
      if(initialized && typeof frame?.t==='string' && frame.t.startsWith('media-')){
        if(media && e.data.length<=MEDIA_FRAME)receiveMediaFrame(ws,frame);
        return;
      }
      if (initialized && typeof frame?.t==='string' && frame.t.startsWith('attachment-')) {
        if (e.data.length<=ATTACH_FRAME && (frame.t!=='attachment-one-send'||hasMedia)) attachment.receive(ws,frame);
        return;
      }
      if (initialized && typeof frame?.t === 'string' && frame.t.startsWith('phone-question-')) {
        if (!withinQuestionFrame(e.data)) throw new Error('Question frame size');
        question.frame(ws,frame);
        return;
      }
      if (initialized && ['phone-cap','phone-status','phone-stop-cap','phone-catalog'].includes(frame?.t)) {
        if (e.data.length > (frame.t === 'phone-catalog' ? CATALOG_FRAME : 512)) throw new Error('phone frame size');
        phone.frame(ws,frame);
        if(frame.t==='phone-cap'){
          if(frame.key===null)forgetView(bot);else resumeDraft();
        }
        return;
      }
      const snapshot = frame?.t === 'snapshot';
      if ((!snapshot && (!initialized || e.data.length > MAX_RECORD_FRAME + 128)) ||
          (snapshot && initialized && (frame.viewer !== model.state.viewer || frame.exp !== model.state.exp)) ||
          !model.apply(frame)) throw new Error('record format');
      initialized = true;
      clearTimeout(snapshotTimer);
      authorizedSocket = ws;
      hideRetained = false;
      if (!model.hasAccess()) { endAccess(ws); return; }
      if (snapshot || frame.t === 'presence') { if(!selection?.local)closeDetails(); question.sync(); }
      if(snapshot){
        marks.step(thread,'data');
        clearPreview();quiet();expireRetained();
        const v=parkedViews.get(bot);
        if(v&&(!v.draft||v.viewer!==frame.viewer||v.base!==frame.base||v.g!==frame.g))forgetView(bot);
        if(parkedTransfers.get(bot)?.owner!==transferOwner())forgetTransfer(bot);
      }
      backoff = 1000;
      render();
      if (snapshot && model.state.more) ws.send('next');
    } catch { endAccess(ws); }
  });
  ws.addEventListener('close', (e) => {
    clearTimeout(snapshotTimer);clearTimeout(pongTimer);
    if (socket !== ws) return;
    clearPreview();
    if(e.code===1008 || (model.state.exp && !model.hasAccess())){signIn('denied');return;}
    socket=authorizedSocket=watchProbe=undefined;
    question.reset(true);
    clearInterval(ping);
    const retain=model.hasAccess();
    model.disconnect(false,{retain});hideRetained=!retain;
    failure(true);render();retryLater();
  });
}
reconnect.addEventListener('click', () => { backoff = 1000; clearTimeout(retry); connect(); });
let needsPageReturn=document.hidden;
function returnToPage(){
  if(!showing()||!needsPageReturn)return;
  needsPageReturn=false;
  if(model.state.exp && !model.hasAccess()){endAccess(socket);return;}
  if(!home.chatOpen())resumeMenuList(pageReturnCatalog);
  pageReturnCatalog=undefined;
  newBot.foreground();
  trimViews(botChoices);
  if(authorizedSocket){if(currentAccess()){resumeDraft();watchProbe?.();}}
  else if(routedBot||requested||!botsMenu.open) {clearTimeout(retry);void connect();}
  if(media)render();else attachment.changed();
  refreshBots();
}
function suspendPage(){
  needsPageReturn=true;returnPending=true;firstIndex=false;clearPreview();
  home.suspendChat();
  marks.clear();newBot.background();clearTimeout(retry);clearTimeout(warningTimer);failedAt=undefined;delete reconnect.dataset.retry;
  if(media)render();else attachment.changed();
  if(botsMenu.open&&(paused||home.chatOpen()))home.stale(true);
  stopMenuRefresh(botsMenu.open,true);
}
addEventListener('blur',()=>{
  background=true;
  if(showing()&&botsMenu.open&&!home.chatOpen()&&!menuRequest&&menuTimer){
    clearTimeout(menuTimer);menuTimer=setTimeout(refreshBots,menuDelay(menuPollMs));
  }
});
addEventListener('focus',()=>{
  const resume=background; background=false;
  if(resume&&showing()&&botsMenu.open&&!home.chatOpen())void refreshBots();
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden){
    if(!paused)suspendPage();
  }else returnToPage();
});
addEventListener('hashchange',()=>{
  if(signedOut)return;
  const target = location.hash.slice(1);
  if (id(target) && target !== routedBot) selectWatch(target);
  else if(!transferActive()){routeRevision++;if(media)render();}
});
addEventListener('pagehide',e=>{
  if(!paused)pageReturnCatalog=e.persisted&&botsMenu.open&&!home.chatOpen()&&!botsList.inert&&listCurrent()?botChoices:undefined;
  paused=true;
  // Only a persisted document can keep its inert discovered transcript.
  if(!e.persisted)home.closeChat();
  newBot.pagehide();suspendPage();
  const ws=socket;
  socket=authorizedSocket=watchProbe=undefined;
  clearInterval(ping);
  const previous=discovering;discovering=undefined;previous?.abort();
  if(model.hasAccess()){model.disconnect(false,{retain:true});offline=true;render();}
  else if(media)discardWatch();
  ws?.close();
});
addEventListener('pageshow',e=>{if(e.persisted || paused){paused=false;returnToPage();}});
const alertSettings=notificationSettings({toggle:byId('notifications-toggle'),dialog:byId('notifications-dialog'),
  close:byId('notifications-close'),enable:byId('notifications-enable'),disable:byId('notifications-disable'),status:byId('notifications-status'),
  onOpen:opening=>{if(opening===false && !botsMenu.open)botsToggle.focus({preventScroll:true});}});
document.addEventListener('pinen-access-ended',()=>{
  signedOut=true;marks.clear();
  for(const bot of parkedTransfers.keys())forgetTransfer(bot);
  newBot.recoveryAccess(false,{clear:true});closeBotMenu();closeDetails();
  discardWatch();home.start(null);drawHome([]);routedBot=undefined;
},{once:true});
// The home list is itself a modal. Only that surface may be idle; never
// dismiss a chat, sheet, confirmation or draft to take an update.
// Persist navigation only (never rows or grants). A cold Back must wait
// for a fresh catalog, not present the routed chat or an ungrouped list.
let restoreBots=false,restorePc='';
function rememberMenu(open=true){
  try{history.replaceState(open?{pinenReturnToBots:true,pc:restorePc||home.selectedPc()}:null,'');}catch{}
}
botsMenu.addEventListener('click',e=>{
  if(botsMenu.open&&e.target.closest?.('.pc-back,.pc-choice'))rememberMenu();
});
try{
  if(history.state?.pinenReturnToBots===true){
    restoreBots=!!requested;
    if(typeof history.state.pc==='string')restorePc=history.state.pc;
  }
}catch{}
function refreshIdle(except){
  if(except && except!==byId('window-chat'))return false;
  if(signedOut || parkedTransfers.size || home.hasParkedMedia?.() || [...parkedViews.values()].some(v=>v.draft) || home.hasDraft() ||
     Array.from(document.querySelectorAll('dialog[open]:not(#bots-menu)')).some(open=>open!==except) || !panel.hidden || unsettled() ||
     newBot.holdRefresh() || alertSettings.busy() || document.activeElement===byId('phone-text') ||
     model.state.activity==='working' || performance.now()-startConfirmedAt<10_000)return false;
  const search=botsMenu.querySelector('[data-pr=bot-search]');
  return !botsMenu.open || (!search.value && document.activeElement!==search);
}
const updates=viewRefresh({loaded:document.querySelector?.('meta[name="pinen-view-version"]')?.content,
  idle:refreshIdle,
  beforeReload:()=>{
    if(routedBot)history.replaceState(botsMenu.open?{pinenReturnToBots:true,pc:home.selectedPc()}:null,'',location.hash||`#${routedBot}`);
  },
});
// Without an explicit watch, the menu owns the only initial catalog walk.
if(!requested&&showing()){
  botsToggle.disabled=false;marks.list(0);openBotMenu();
}else {
  // Paint the menu shell, not the underlying chat, while discovery checks access.
  if(restoreBots)openBotMenu();
  connect();
}
