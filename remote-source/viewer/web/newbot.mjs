import { exact, id } from './display.mjs';
import {relayNow} from './bots-wire.mjs';
import { PC_CATALOG, PC_PAGE_SIZE, PROJECT_OFFERS, START_BOT, START_RECEIPT, START_RESPONSE_MS, START_STATUS, INSTRUCTION_LIMIT,
  botName, confirmedStart, instruction, newProjectName, offers, opaque, pcEntry, startInput } from './newbot-wire.mjs';
const unconfirmed = 'No confirmation. Check Bots and the PC before trying again. The window may have opened.';
const OFFER_RESPONSE_MS = 10_000;
const STATUS_GRACE_MS = 12_000;
const STATUS_INTERVAL_MS = 4_000;
const STATUS_REQUEST_MS = 3_000;
const START_MEMORY='pinen:start:v1', RECOVERY_MS=30*60_000;
const START_ROW='X-Pinen-Start-Row';
const failures = new Map([
  ['adapter-unavailable','This PC cannot open remote windows right now.'],
  ['project-offer-unavailable','The project selection changed or expired. Choose the project again.'],
  ['startup-not-invoked','The PC could not prepare the project. No window was requested.'],
  ['already-spent','This request was already used. Check Bots and the PC before starting another window.'],
  ['window-setup','The PC could not prepare Pi. The window was not opened.'],
  ['link-setup','The PC could not set up the remote link. The window was not opened.'],
  ['window-failed','The window opened but remote startup failed. Check the PC before retrying. The first instruction may have run.'],
  ['expired','Start approval expired before launch.'],
  ['approval','The PC could not verify Start approval.']
]);
export const failureReason = res => res.status===422 ? failures.get(res.headers.get('X-Pinen-Start-Failure')) : undefined;
const existingRow=res=>res.status===202 && opaque(res.headers.get(START_ROW)) ? res.headers.get(START_ROW) : null;
export const suggestedFolder=name=>String(name).toLowerCase().replace(/[^a-z0-9_-]+/g,'-').slice(0,48).replace(/^[-_]+|-+$/g,'');
function loadPending(){
  try{
    const x=JSON.parse(globalThis.sessionStorage?.getItem(START_MEMORY)??'null');
    // Age is checked in resume only after a fresh authorized catalog.
    if(exact(x,['pc','id','at']) && id(x.pc) && opaque(x.id) && Number.isSafeInteger(x.at)&&x.at>0)return x;
    globalThis.sessionStorage?.removeItem(START_MEMORY);
  }catch{/* Storage may be disabled. */}
}
function storePending(x){
  try{if(x)globalThis.sessionStorage?.setItem(START_MEMORY,JSON.stringify(x));else globalThis.sessionStorage?.removeItem(START_MEMORY);}catch{/* In-memory Start still works. */}
}
import {sessionFetch} from './remote-templates.mjs';
const only = (rows, matches) => {
  const found = rows.filter(matches);
  return found.length === 1 ? found[0].id : '';
};
async function bounded(controller, ms, run) {
  const {signal} = controller;
  signal.throwIfAborted();
  let cancel;
  const cancelled = new Promise((_,reject)=>{
    cancel = ()=>reject(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
  });
  const timer = setTimeout(()=>controller.abort(),ms);
  try { return await Promise.race([run(),cancelled]); }
  finally { clearTimeout(timer); signal.removeEventListener('abort',cancel); }
}

// An ambiguous delivery is not authority to launch again. Reconcile only the
// submitted PC/request id, with a fresh authenticated read each time.
export async function reconcileStart(post,{pc,id},sentAt,signal,onFailure) {
  const deadline=sentAt+START_RESPONSE_MS+STATUS_GRACE_MS;
  for(let tries=0;tries<26 && !signal.aborted;tries++) {
    const remaining=deadline-performance.now();
    if(remaining<=0)break;
    try {
      const r=new AbortController();
      const res=await bounded(r,Math.min(STATUS_REQUEST_MS,remaining),()=>post(START_STATUS,{pc,id},AbortSignal.any([r.signal,signal])));
      if (signal.aborted || performance.now()>=deadline) break;
      if (res.status===200) return confirmedStart(res.headers.get(START_RECEIPT),id);
      if (failureReason(res)) {onFailure?.(failureReason(res));break;}
      if (res.status===403 || res.status===401 || res.status===404 || res.status===405) break;
    } catch { /* Transient read failure; bounded loop, no mutation. */ }
    const pause=Math.min(STATUS_INTERVAL_MS,deadline-performance.now());
    if (signal.aborted || pause<=0) break;
    await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
      const timer=setTimeout(done,pause);
      signal.addEventListener('abort',done,{once:true});
    });
  }
  return null;
}

// The directory carries labels and settings, never evidence of a live host.
export async function deviceDirectory(signal){
  const rows=[];
  let after=null,modern;
  do {
    const res=await sessionFetch(PC_CATALOG,{method:'POST',signal,referrerPolicy:'origin',
      headers:{'Content-Type':'application/json','X-Pinen-Devices':'1'},body:JSON.stringify({after})});
    if(!res.ok)throw Error();
    const page=await res.json();
    modern??=page?.devices===1;
    if(!exact(page,modern?['devices','pcs','after']:['pcs','after'])||modern&&page.devices!==1||
       !Array.isArray(page.pcs)||page.pcs.length>PC_PAGE_SIZE||page.after!==null&&
       (!id(page.after)||page.pcs.length!==PC_PAGE_SIZE||page.after!==page.pcs.at(-1)?.id))throw Error();
    for(const row of page.pcs){
      if(!exact(row,modern?['id','name','chat','start']:['id','name'])||!pcEntry({id:row.id,name:row.name})||
        row.id<=(rows.at(-1)?.id??'')||modern&&(typeof row.chat!=='boolean'||typeof row.start!=='boolean'))throw Error();
      rows.push(row);
    }
    after=page.after;
  }while(after!==null);
  const counts=new Map();
  for(const row of rows)counts.set(row.name.toUpperCase(),(counts.get(row.name.toUpperCase())??0)+1);
  return {modern,choices:rows.map(row=>({...row,label:counts.get(row.name.toUpperCase())>1?`${row.name} (${row.id})`:row.name}))};
}

export function newBotSheet(get,{minimize,openStarted,showStart,focusStart,botLabel}) {
  const dialog = get('newbot-dialog'), form = get('newbot-form'), toggle = get('newbot-toggle'), close = get('newbot-close');
  const pc = get('newbot-pc'), mode = get('newbot-mode'), folder = get('newbot-folder'), root = get('newbot-root');
  const project = get('newbot-project'), name = get('newbot-name'), text = get('newbot-instruction');
  const existing = get('newbot-existing'), create = get('newbot-create');
  const start = get('newbot-start'), status = get('newbot-status');
  const fields = [pc,mode,folder,root,project,name,text];
  const picker=get('newbot-picker'),place=get('newbot-place'),folders=get('newbot-folders'),picked=get('newbot-picked');
  const button=(label,action,detail='')=>{
    const b=document.createElement('button'),body=document.createElement('span'),title=document.createElement('strong');
    b.type='button';b.className='destination';title.textContent=label;body.append(title);
    if(detail){const sub=document.createElement('small');sub.textContent=detail;body.append(sub);}
    b.append(body);b.disabled=!action;
    if(action)b.onclick=()=>{if(!busy&&!done&&dialog.open)action();};
    return b;
  };
  function changeComputer(){
    request?.abort();request=undefined;listing=issue=undefined;
    pc.value=folder.value=root.value=project.value='';folderEdited=false;mode.value='existing';
    status.textContent='';session.step='computer';paint();
  }
  function renderPicker(run){
    const ready=get('newbot-available'),other=get('newbot-unavailable');
    ready.replaceChildren();other.replaceChildren();
    for(const row of run.choices){
      const available=['both','existing'].includes(row.state);
      const detail=available?'Connected':({offline:'Offline',chat:'Chat only',unavailable:'Unavailable'})[row.state]??'Checking…';
      const b=button(row.label,available?()=>{
        if(session!==run||run.step!=='computer')return;
        pc.value=row.id;run.step='folder';run.create=row.state==='both';mode.value='existing';
        place.replaceChildren(button(row.label,changeComputer));void loadProjects();
      }:null,detail);
      (available?ready:other).append(b);
    }
    get('newbot-unavailable-title').hidden=!other.childElementCount;
  }
  async function probe(run,row){
    const ctrl=new AbortController();
    try{
      const value=await bounded(ctrl,4000,async()=>{
        const res=await post('/newbot/ready',{pc:row.id},AbortSignal.any([ctrl.signal,run.probes.signal]));
        if(res.status!==200)throw Error();return res.json();
      });
      if(!exact(value,['pc','state'])||value.pc!==row.id||!['both','existing','chat','offline','unavailable'].includes(value.state)||
         !row.start&&['both','existing'].includes(value.state)||!row.chat&&value.state==='chat')throw Error();
      row.state=value.state;
    }catch{row.state='unavailable';}
    if(session===run&&!run.probes.signal.aborted)renderPicker(run);
  }
  function stage(){
    const modern=!!session?.modern,step=session?.step;
    picker.hidden=!modern||step!=='computer';place.parentElement.hidden=!modern||step==='computer';
    folders.parentElement.hidden=!modern||step!=='folder';picked.parentElement.hidden=!modern||step!=='review';
    pc.parentElement.hidden=mode.parentElement.hidden=modern;
    existing.hidden=modern||mode.value==='new';
    create.hidden=mode.value!=='new'||modern&&step!=='review';
    name.parentElement.parentElement.hidden=text.parentElement.hidden=start.hidden=modern&&step!=='review';
    if(modern){
      start.disabled ||= step!=='review'||mode.value==='new'&&!session.create;
      get('newbot-folder-tip').textContent=session.create?'Open an existing folder or create a new one.':`${session.pcNames?.get(pc.value)??'This PC'} offers existing folders only.`;
      if(step==='review')picked.replaceChildren(button(mode.value==='new'?'Create new':folder.selectedOptions[0]?.textContent??'Choose a folder',()=>{
        session.step='folder';mode.value='existing';folder.value='';void loadProjects();
      }));
    }
  }
  get('newbot-back').onclick=()=>{if(!busy&&!done)changeComputer();};
  const reasons = ['pc','mode','folder','root','project','name','instruction'].map(key=>get(`newbot-${key}-reason`));
  let session, request, enabled = false, busy = false, submitted = false, done = false, listing, issue;
  let retained=false,confirmed,receiptRead,card,folderEdited=false,displayName,displayPc;
  let adopted=false,launchId,timing;
  const elapsed=()=>Math.round(performance.now()-timing.tap);
  // Only a locally tapped, receipt-bound launch has a monotonic origin.
  // Never reconstruct durations from session storage or a second tab.
  function writable(bot,ws,enabled){
    if(!timing||timing.bot!==bot||bot!==confirmed||timing.id!==outstanding?.id||
       timing.openMs===undefined||document.hidden||ws.readyState!==1)return;
    const ms=elapsed();
    if(ms>600000){timing=undefined;return;}
    if(timing.writableMs!==undefined&&!enabled)return;
    timing.writableMs??=ms;
    const {tapToRowMs,requestMs,receiptMs,openMs,writableMs}=timing;
    if(enabled)timing=undefined;
    try{if(ws.bufferedAmount<16384)ws.send(JSON.stringify({t:'screen-ms',tapToRowMs,requestMs,receiptMs,openMs,writableMs,...(enabled?{firstEnabledSendMs:ms}:{})}));}catch{}
  }
  let afterStart;
  const repeat=()=>busy || (outstanding && card?.state==='pending');
  let outstanding=loadPending(), background=false, recovery, tried=false, canRecover=false;
  function removeStatus(){card=undefined;showStart(null);}
  function placeStatus(){/* A Start row never moves outside Bots. */}
  function showCard(state,title,hint=''){
    if(state==='pending'){
      hint='Allow up to 3 minutes. You can keep using Bots.';
    }
    if(state==='unknown'&&card?.unresolved&&card.launch===outstanding?.id)return;
    const bot=state==='ready'?confirmed:null;
    const row=card={launch:launchId??outstanding?.id,state,title,hint,bot,pc:displayPc,pcId:outstanding?.pc??pc.value,name:!adopted?displayName:null};
    if(bot){
      if(timing&&timing.id===row.launch&&timing.requestMs!==undefined){
        timing.bot=bot;timing.receiptMs??=elapsed();
      }
      row.name=botLabel?.(bot)?.name??row.name;
      row.pc=botLabel?.(bot)?.pc??row.pc;
    }
    if(state==='ready')row.open=async()=>{
      const current=outstanding;
      if(card!==row || !bot || !current || document.hidden || !canRecover)return;
      // A displayed receipt is not authority. Read the exact binding again
      // before an explicit Open, including after assignment or device drift.
      try{
        const r=new AbortController();
        const res=await bounded(r,STATUS_REQUEST_MS,()=>post(START_STATUS,{pc:current.pc,id:current.id},r.signal));
        if(card===row && outstanding===current && canRecover && !document.hidden && res.status===200 &&
           confirmedStart(res.headers.get(START_RECEIPT),current.id)===bot && openStarted(bot)){
          // Restore the normal question row without resubmitting the launch.
          if(timing?.bot===bot)timing.openMs??=elapsed();
          showStart(null);storePending();
        }
      }catch{/* Never fall back to a different bot or issue a second Start. */}
    };
    showStart(row);
  }
  function adopt(pc,id){
    outstanding={pc,id,at:Math.floor(relayNow())};storePending(outstanding);
    timing=undefined;launchId=id;adopted=true;displayName=undefined;confirmed=undefined;tried=false;
    showCard('pending','Starting…');
  }
  const haveOffers = () => !!listing?.roots.length;
  const options = (el,placeholder,rows) => {
    const add = (value,label) => {
      const opt = document.createElement('option'); opt.value = value; opt.textContent = label; return opt;
    };
    el.replaceChildren(add('',placeholder),...rows.map(row=>add(row.id,row.label)));
    el.value = '';
  };
  const data = id => ({pc:pc.value,id,project:mode.value === 'new' ? {root:root.value,name:project.value.trim()} : {folder:folder.value},
    name:name.value.trim(),instruction:text.value});
  function fieldReasons() {
    const isNew = mode.value === 'new', known = haveOffers();
    const bot = name.value.trim(), projectName = project.value.trim();
    return [session?.loaded && !session.pcs.has(pc.value) ? 'Choose a computer.' : '',
      known && !['existing','new'].includes(mode.value) ? 'Choose whether to open or create a folder.' : '',
      known && !isNew && !listing.folders.some(x=>x.id === folder.value) ? issue?.field === folder ? issue.message :
        listing.folders.length ? 'Choose a folder.' : 'No existing folders are available. Choose Create new.' : '',
      known && isNew && !listing.roots.some(x=>x.id === root.value) ? issue?.field === root ? issue.message : 'Choose a project root.' : '',
      known && isNew && !newProjectName(projectName) ? projectName ?
        'Use up to 48 letters, numbers, hyphens or underscores. Start with a letter or number and avoid reserved folder names.' : 'Enter a new project name.' : '',
      !botName(bot) ? bot ? 'Use letters, numbers, hyphens and underscores, with single spaces. Start each word with a letter or number. Use no more than 4 words and 32 characters total.' : 'Enter a bot name.' : '',
      instruction(text.value) ? '' : text.value.length > INSTRUCTION_LIMIT ? `Use at most ${INSTRUCTION_LIMIT} characters.` : 'Remove unsupported control characters.'];
  }
  function paint() {
    const isNew = mode.value === 'new';
    existing.hidden = isNew;
    create.hidden = !isNew;
    for (const el of fields) el.disabled = busy || done;
    pc.disabled ||= !session?.loaded;
    for (const el of [mode,folder,root,project]) el.disabled ||= !haveOffers();
    folder.disabled ||= isNew;
    root.disabled ||= !isNew;
    project.disabled ||= !isNew;
    const errors = fieldReasons();
    for (const [i,el] of fields.entries()) {
      const reason = busy || done ? '' : errors[i];
      if (reasons[i].textContent !== reason) reasons[i].textContent = reason;
      reasons[i].hidden = !reason;
      el.setAttribute('aria-invalid',String(!!reason));
    }
    start.disabled = !enabled || busy || done || !haveOffers() || errors.some(Boolean) ||
      !startInput(data('00000000-0000-0000-0000-000000000000'));
    const pcName=session?.pcNames?.get(pc.value);
    start.textContent=pcName?`Start bot on ${pcName}`:'Start bot';
    toggle.disabled = false;
    close.disabled = busy;
    close.textContent = done ? 'Close' : 'Cancel';
    stage();
  }
  // Send the first two page durations with Start itself. A later Open,
  // writable watch or typed second message may never happen on this page.
  function startSample(path,body){
    if(path!==START_BOT||timing?.id!==body.id)return {};
    const {tapToRowMs:a,requestMs:b}=timing;
    return Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&a<=b&&b<=600000?
      {'X-Pinen-Start-Ms':`${a},${b}`}:{ };
  }
  const post = (path,body,signal) => sessionFetch(path,{method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',
    referrerPolicy:'origin',cache:'no-store',signal,...(path===START_BOT?{keepalive:true}:{}),headers:{'Content-Type':'application/json',...startSample(path,body),...(path!==START_STATUS && path!==PC_CATALOG ? {[START_ROW]:'1',...(afterStart?.pc===body.pc?{'X-Pinen-After-Start':afterStart.id}:{})}:{})},body:JSON.stringify(body)});
  function forget(){outstanding=undefined;storePending();}
  function failedStart(reason){
    forget();
    status.textContent=reason;
    showCard('refused','Start failed',reason);
  }
  // The catalog can observe D1 commit before the original POST returns.
  // Resolve only the exact launch receipt before painting that catalog. No
  // provisional bot ID or authority is inferred from a name or folder.
  async function beforeCatalog(rows,signal,initial){
    const current=outstanding;
    const active=()=>current&&current===outstanding&&canRecover&&!confirmed&&card?.launch===current.id&&
      ['pending','unknown'].includes(card.state)&&!document.hidden;
    if(!active()||!rows.some(x=>x.pcId===current.pc&&(card.unresolved||!botLabel?.(x.id))))return;
    // A cold resume started by this very catalog already has an exact
    // status read in flight. Older reads cannot fence a newer catalog.
    const r=new AbortController();
    const res=await (initial??bounded(r,STATUS_REQUEST_MS,()=>post(START_STATUS,{pc:current.pc,id:current.id},AbortSignal.any([signal,r.signal])))).catch(()=>null);
    signal.throwIfAborted();
    if(!active())return;
    if(res?.status===204||(res&&failureReason(res)))return;
    const bot=res?.status===200&&confirmedStart(res.headers.get(START_RECEIPT),current.id);
    if(!bot){
      // Never block an unrelated chat on a failed status read. Retain only a
      // neutral notice until the exact binding can be rechecked, not a
      // second named bot or any launch action.
      card={launch:current.id,pcId:current.pc,state:'unknown',unresolved:true,title:unconfirmed};
      showStart(card);return;
    }
    if(!rows.some(x=>x.pcId===current.pc&&x.id===bot))return;
    confirmed=bot;done=true;
    name.value=text.value=project.value='';
    // The exact authenticated receipt won the race with the original POST.
    // Detach that form before cancelling: late results cannot touch a new form.
    session?.probes?.abort();session=undefined;
    busy=submitted=retained=false;
    recovery?.abort();receiptRead?.abort();request?.abort();
    recovery=receiptRead=request=undefined;
    showCard('ready','Window ready');
  }
  async function resume(started){
    const row=outstanding;
    if(!row || !canRecover || document.hidden || busy || confirmed || recovery || tried)return;
    const age=relayNow()-row.at;
    if(age<0 || age>=RECOVERY_MS){forget();removeStatus();return;}
    tried=true;
    const r=recovery=new AbortController();
    busy=true;paint();showCard('pending','Checking your Start…');
    try{
      const read=bounded(r,STATUS_REQUEST_MS,()=>post(START_STATUS,{pc:row.pc,id:row.id},r.signal));
      started?.(read);
      const res=await read;
      if(outstanding!==row || r.signal.aborted||confirmed)return;
      if(res.status===200){
        confirmed=confirmedStart(res.headers.get(START_RECEIPT),row.id);
        if(confirmed){showCard('ready','Bot ready');return;}
      }
      if(res.status===401 || res.status===403){forget();removeStatus();return;}
      if(failureReason(res)){failedStart(failureReason(res));return;}
      if(age<START_RESPONSE_MS && res.status===204){
        let failure;
        const result=await reconcileStart(post,row,performance.now()-age,r.signal,reason=>{failure=reason;});
        if(outstanding!==row || r.signal.aborted||confirmed)return;
        confirmed=result;
        if(failure){failedStart(failure);return;}
        if(confirmed){showCard('ready','Bot ready');return;}
      }
      showCard('unknown',unconfirmed);
    }catch{if(outstanding===row&&canRecover&&!confirmed)showCard('unknown',unconfirmed);}
    finally{if(recovery===r){recovery=undefined;busy=false;paint();}}
  }
  async function fetchOffers(selected,signal) {
    const res = await post(PROJECT_OFFERS,{pc:selected},signal);
    const original=existingRow(res);
    if(original)return {original};
    if (!res.ok || res.status===202) throw new Error();
    const next = await res.json();
    if (!offers(next)) throw new Error();
    return next;
  }
  function showOffers(next) {
    listing = next;
    if(session)session.listed=performance.now();
    const roots = new Map(next.roots.map(x=>[x.id,x.label]));
    const counts = new Map();
    for (const x of next.folders) counts.set(x.label.toUpperCase(),(counts.get(x.label.toUpperCase()) ?? 0)+1);
    options(root,'Choose a project root',next.roots);
    options(folder,'Choose a folder',next.folders.map(x=>({...x,label:counts.get(x.label.toUpperCase()) > 1 ?
      `${x.label} · ${roots.get(x.root)}` : x.label})));
    if(session?.modern){
      const run=session;
      const choose=value=>{
        if(session!==run||listing!==next||run.step!=='folder')return;
        folder.value=value;mode.value=value?'existing':'new';run.step='review';issue=undefined;
        if(!value&&!folderEdited)project.value=suggestedFolder(name.value);
        paint();
      };
      folders.replaceChildren(...[...folder.options].slice(1).map(opt=>button(opt.textContent,()=>choose(opt.value))));
      if(session.create&&next.roots.length)folders.prepend(button('Create new',()=>choose('')));
    }
  }
  function freshSelection(before,after,rootId,folderId) {
    const originalFolder = before.folders.find(x=>x.id === folderId);
    const inRoot = id => before.roots.find(row=>row.id === id)?.label;
    const nextRoot = only(after.roots,x=>x.label === inRoot(rootId));
    const containing = only(after.roots,x=>x.label === inRoot(originalFolder?.root));
    const nextFolder = containing && only(after.folders,x=>x.root === containing && x.label === originalFolder.label);
    return {root:nextRoot,folder:nextFolder};
  }
  function shut(discard = false) {
    if (busy || (retained && !discard && !dialog.open)) return;
    retained = false;
    request?.abort();
    request = undefined;
    session?.probes?.abort();session = undefined;
    busy = submitted = false;
    listing = issue = undefined;
    if (dialog.open) dialog.close();
    name.value = text.value = project.value = '';
  }
  async function open() {
    if (!enabled || dialog.open) return;
    if(repeat()){if(card)showStart(card);focusStart();return;}
    if(card?.state==='ready'){
      // A fresh explicit New bot after success starts a blank form, not a replay.
      afterStart=outstanding;
      shut(true);removeStatus();confirmed=timing=launchId=undefined;forget();
    }
    folderEdited=false;
    if (retained && session) {
      retained = false;
      dialog.showModal();
      paint();
      return;
    }
    const run = session = {loaded:false,modern:true,step:'computer',probes:new AbortController()};
    run.choices=[];renderPicker(run);
    const r = request = new AbortController();
    done = false;
    listing = issue = undefined;
    mode.value = 'new';
    options(pc,'Choose a PC',[]); options(folder,'Choose a folder',[]); options(root,'Choose a project root',[]);
    status.textContent = 'Loading PCs…';
    paint();
    dialog.showModal();
    try {
      const {modern,choices}=await bounded(r,OFFER_RESPONSE_MS,()=>deviceDirectory(r.signal));
      if(session!==run)return;
      run.modern=modern;run.choices=choices;
      if(modern){renderPicker(run);for(const row of choices)void probe(run,row);}
      const rows=choices;
      options(pc,'Choose a PC',choices);
      run.pcs=new Set(rows.map(row=>row.id));run.pcNames=new Map(choices.map(row=>[row.id,row.label]));
      run.loaded = rows.length > 0;
      status.textContent = run.loaded ? modern?'':'Select the PC that should open the window.' : 'No enabled PCs.';
    } catch { if (session === run) status.textContent = 'Could not load PCs. Close and try again.'; }
    finally { if (session === run) paint(); }
  }
  async function loadProjects() {
    request?.abort();
    const r = request = new AbortController(), selected = pc.value;
    const active = () => request === r && dialog.open && pc.value === selected;
    issue = listing = undefined;
    folders.replaceChildren();
    options(folder,'Choose a folder',[]); options(root,'Choose a project root',[]);
    status.textContent = selected ? 'Asking this PC for projects…' : 'Choose a PC first.';
    paint();
    if (!session?.pcs?.has(selected)) return;
    try {
      const next = await bounded(r,OFFER_RESPONSE_MS,()=>fetchOffers(selected,r.signal));
      if (!active()) return;
      if(next.original){
        displayPc=session.pcNames.get(selected);adopt(selected,next.original);
        dialog.close();minimize();void resume();return;
      }
      showOffers(next);
      if(next.roots.length===1)root.value=next.roots[0].id;
      status.textContent = haveOffers() ? '' : 'This PC offers no project roots.';
    } catch { if (active()) status.textContent = 'Projects are unavailable. Check the PC or select it again.'; }
    finally { if (active()) paint(); }
  }
  toggle.addEventListener('click',open);
  close.addEventListener('click',()=>shut(true));
  dialog.addEventListener('cancel',event=>{ event.preventDefault(); shut(true); });
  pc.addEventListener('change',()=>{ if (!busy && !done) return loadProjects(); });
  for (const el of [mode,folder,root]) el.addEventListener('change',()=>{
    if (issue?.field === el && el.value) issue = undefined;
    paint();
  });
  project.addEventListener('input',()=>{folderEdited=true;paint();});
  name.addEventListener('input',()=>{if(!folderEdited)project.value=suggestedFolder(name.value);paint();});
  text.addEventListener('input',paint);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!dialog.open || !enabled || done || !haveOffers() || start.disabled) return;
    if(repeat()){focusStart();return;}
    const tap=performance.now(),body = data(crypto.randomUUID());
    if (!startInput(body) || fieldReasons().some(Boolean)||session.modern&&(session.step!=='review'||mode.value==='new'&&!session.create)) return;
    const run = session, before = listing, isNew = mode.value === 'new';
    timing={tap,id:body.id};launchId=body.id;displayName=body.name;displayPc=session.pcNames.get(body.pc);adopted=false;
    const [oldRoot,oldFolder] = [root.value,folder.value];
    const r = request = new AbortController(), receipt = receiptRead = new AbortController();
    busy = true;
    background=false;
    confirmed = undefined;
    showCard('pending','Starting…');
    status.textContent = '';
    paint();
    // Close only the entry form; the progress row lives in Bots.
    dialog.close();
    minimize();
    timing.tapToRowMs=elapsed();
    let botReady,sentAt,follow=false;
    const notSent = message => {
      retained = true;
      status.textContent = message;
      showCard('refused','No start was sent',`${message} Open + to review your entries.`);
    };
    try {
      const next = await bounded(r,OFFER_RESPONSE_MS,()=>fetchOffers(body.pc,r.signal));
      if (session !== run || request !== r) return;
      r.signal.throwIfAborted();
      if(next.original){adopt(body.pc,next.original);follow=true;return;}
      const fresh = freshSelection(before,next,oldRoot,oldFolder);
      if (!(isNew ? fresh.root : fresh.folder) || run.modern&&performance.now()-run.listed>=80_000) {
        if(run.modern)run.step='folder';
        showOffers(next);
        if (fresh.root) root.value = fresh.root;
        if (fresh.folder) folder.value = fresh.folder;
        issue = isNew ? {field:root,message:'That project root is no longer available. Choose a project root.'} :
          {field:folder,message:'That folder is no longer available or has an ambiguous name. Choose a folder.'};
        notSent(haveOffers() ? 'Check the selected project.' : 'This PC no longer offers any project roots.');
        return;
      }
      // Only a unique current PC offer in the selected root may be used.
      // No Start was sent, and switching from create to open is explicit.
      if(isNew){
        const matches=next.folders.filter(x=>x.root===fresh.root&&x.label.toLowerCase()===body.project.name.toLowerCase());
        if(matches.length){
          showOffers(next);root.value=fresh.root;
          const existing=matches[0];
          notSent(`A project called ${existing.label} already exists. Choose an existing folder or change the project name.`);
          if(matches.length===1){
            const row=card;
            row.title=`A project called ${existing.label} already exists.`;
            row.hint=`Use it for ${body.name} on ${displayPc}?`;
            row.useExisting=()=>{
              if(!enabled||!retained||busy||card!==row||session!==run||listing!==next||dialog.open||!canRecover)return;
              retained=false;mode.value='existing';folder.value=existing.id;
              dialog.showModal();paint();
              if(!start.disabled)form.requestSubmit(start);
            };
            showStart(row);
          }
          return;
        }
      }
      // A same-label refresh cannot replace the authority the user selected.
      // New pages submit the original token; only its issuing host can resolve
      // it, and only while its exact directory chain and lifetime still hold.
      if(!run.modern)body.project = isNew ? {root:fresh.root,name:body.project.name} : {folder:fresh.folder};
      if (!startInput(body)) throw new Error();
      // No user interaction or await between resolving the fresh choice and sending Start.
      submitted = true;
      outstanding={pc:body.pc,id:body.id,at:Math.floor(relayNow())};storePending(outstanding);
      sentAt=performance.now();timing.requestMs=elapsed();
      // Keep the same local status while the exact request is in flight.
      const {code,bot,original,reason} = await bounded(r,START_RESPONSE_MS,async()=>{
        const res = await post(START_BOT,body,r.signal);
        r.signal.throwIfAborted();
        if (res.status !== 201) return {code:res.status,original:existingRow(res),reason:failureReason(res)};
        const receipt = res.headers.get(START_RECEIPT);
        if (receipt !== null) {
          // A receipt comes only from the authenticated same-origin response,
          // after Worker confirmation. The optional legacy body cannot delay it.
          const bot = confirmedStart(receipt,body.id);
          void res.body?.cancel().catch(()=>{});
          return {code:201,bot};
        }
        const payload = await res.json(); // Rolling compatibility with the older publisher.
        return {code:201,bot:exact(payload,['bot']) && id(payload.bot) ? payload.bot : null};
      });
      if (session !== run || confirmed) return;
      r.signal.throwIfAborted();
      if(code===202 && original){adopt(body.pc,original);follow=true;return;}
      if(reason){retained=true;failedStart(reason);return;}
      if (code === 422 || code === 429 || code === 403) {
        forget();
        status.textContent = code === 422 ? 'The PC refused Start. Recheck the selected project and your permission to open it. Your entries are kept.' :
          code === 429 ? 'This PC is busy or has reached its start limit. No new window was started.' : 'Start was refused. Check your access.';
        retained = code !== 403;
        done = code === 403;
        showCard('refused','Start failed',`${status.textContent}${retained ? ' Open + to review and try again.' : ' Check the selected PC’s Start permission.'}`);
        if (!retained) name.value = text.value = project.value = '';
        return;
      }
      if (code !== 201 || !bot) throw new Error();
      botReady = bot;
      done = true;
      name.value = text.value = project.value = '';
    } catch {
      if (session !== run || confirmed) return;
      if (submitted) {
        let failure;
        botReady = await reconcileStart(post,body,sentAt,receipt.signal,reason=>{failure=reason;});
        if(session!==run || receipt.signal.aborted||confirmed)return;
        if(failure){retained=true;failedStart(failure);return;}
        done = true;
        name.value = text.value = project.value = '';
        if (!botReady) {
          status.textContent = unconfirmed;
          showCard('unknown',unconfirmed);
        }
      } else {
        notSent('Could not refresh the selected project.');
      }
    } finally {
      if (request === r) request = undefined;
      if (receiptRead === receipt) receiptRead = undefined;
      if (session === run) { busy = submitted = false; paint(); if(follow)void resume(); }
    }
    if (botReady && session === run) {
      confirmed = botReady;
      showCard('ready','Window ready');
    }else if(background && outstanding && !document.hidden){
      // Return can occur just before the original bounded reconciliation ends.
      tried=false;void resume();
    }
  });
  return {writable,opened(bot){
    if(timing?.bot===bot&&bot===confirmed&&timing.id===outstanding?.id&&!document.hidden)timing.openMs??=elapsed();
  },beforeCatalog,placeStatus,keepPage:()=>busy || retained || !!card, holdRefresh:()=>busy || retained || !!card, enable(on) {
    enabled = on;
    toggle.hidden = !on;
    paint();
  }, recoveryAccess(on,{clear=false}={}){
    canRecover=on;
    if(on){let initial;void resume(read=>{initial=read;});return initial;}
    if(clear){
      request?.abort();receiptRead?.abort();recovery?.abort();session?.probes?.abort();session=undefined;
      busy=submitted=retained=false;confirmed=timing=launchId=undefined;tried=false;
      afterStart=undefined;forget();removeStatus();shut(true);paint();
    }
  }, shut, background(){if(busy)background=true;}, foreground(){tried=false;void resume();}, pagehide() {
    if(busy){background=true;return;}
    if(dialog.open)shut(true);
  }};
}
