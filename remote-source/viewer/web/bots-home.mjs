import {windowChat} from './window-chat.mjs';
import {botStates} from './display.mjs';
import {pickIcon,relayNow} from './bots-wire.mjs';
import tints from './icon-tints.mjs';
import {opaque,pcEntry,botName,PC_PAGE_SIZE} from './newbot-wire.mjs';
function signature(use,id){
  const key=Object.hasOwn(tints,id)?id:'bi-general';
  use.setAttribute('color',tints[key]);use.setAttribute('href',`bot-icons.svg#${key}`);
}
const ns='http://www.w3.org/2000/svg';
const el=(tag,css,text)=>{
  const x=document.createElement(tag);if(css)x.className=css;if(text)x.textContent=text;return x;
};
const icon=(key,css='',sprite='bots-controls.svg')=>{
  const x=document.createElementNS(ns,'svg'),u=document.createElementNS(ns,'use');
  x.setAttribute('aria-hidden','true');if(css)x.setAttribute('class',css);
  if(sprite==='bot-icons.svg')signature(u,key);else u.setAttribute('href',`${sprite}#${key}`);
  x.append(u);return x;
};
const button=(css,text,click)=>{
  const b=el('button',css,text);b.type='button';b.addEventListener('click',click);return b;
};
const fold=s=>String(s??'').normalize('NFKC').toLowerCase();

// Manage is independent of the bot archive. Display snapshots are never a
// capability: prepare and commit both go back to the owner-only endpoint.
export function pcManager(root,request,state,refresh){
  const toggle=root.querySelector('#manage-pcs'),toast=root.querySelector('#pc-result');
  if(!toggle)return ()=>{};
  const panel=document.getElementById('computer-list'),sheet=document.getElementById('computer-confirm');
  const title=panel.querySelector('h3'),note=panel.querySelector('p'),back=panel.querySelector('button'),list=panel.querySelector('section');
  let active,retired=false,timer,messaging=false,enabled=false;
  const available=()=>root.open&&!toggle.hidden&&!document.hidden;
  const current=run=>active===run&&available()&&panel.open;
  function clear(){clearTimeout(timer);toast.hidden=true;toast.replaceChildren();}
  function reset(){messaging=enabled=false;active?.abort();active=null;sheet.close();sheet.replaceChildren();panel.close();list.replaceChildren();note.textContent='';retired=false;title.textContent='Manage PCs';back.lastElementChild.textContent='Bots';}
  function start(){active?.abort();back.disabled=true;return active=new AbortController();}
  async function post(run,data){
    if(!current(run))throw Error();
    const r=await request('/bots/manage-pcs',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data),signal:AbortSignal.any([run.signal,AbortSignal.timeout(8000)])});
    if(!r.ok||!current(run))throw Error();
    const out=await r.json();if(!current(run))throw Error();
    enabled=r.headers.get('X-Pinen-Peer-Settings')==='1';return out;
  }
  async function directory(run){
    const rows=[];let after=null;
    do{
      const page=await post(run,{after});
      if(!Array.isArray(page.rows)||page.rows.length>PC_PAGE_SIZE||rows.length>=4096)throw Error();
      for(const row of page.rows){
        const {id,name,revision,mask,tag,retired,blocked}=row;
        if(!pcEntry({id,name})||id<=(rows.at(-1)?.id??'')||!(opaque(revision)||revision===''&&!retired)||
           !Number.isInteger(mask)||mask<1||mask>15||!(mask&1)||typeof tag!=='string'||!/^[0-9a-f]{64}$/.test(tag)||
           typeof retired!=='boolean'||typeof blocked!=='boolean'||id==='pc1'&&retired)throw Error();
        rows.push(row);
      }
      after=page.after;
      if(after!==null&&(!after||page.rows.length!==PC_PAGE_SIZE||after!==rows.at(-1).id))throw Error();
    }while(after);
    return rows;
  }
  function line(row,detail){
    const item=el('div','pc-item'),glyph=el('span','computer-icon'),info=el('div','grow');
    item.dataset.pc=row.id;glyph.append(icon('pc'));info.append(el('b','',row.name),el('small','',detail));item.append(glyph,info);return item;
  }
  function show(rows,warning=''){
    active=null;back.disabled=false;list.replaceChildren();panel.scrollTop=0;
    title.textContent=retired?'Retired PCs':'Manage PCs';back.lastElementChild.textContent=retired?'Manage PCs':'Bots';
    note.textContent=warning||(retired?'Bring a PC back with the same pairing and permissions. It may still be offline.':'Retire a PC to remove it from Bots and New bot without stopping its bots.');
    for(const row of rows.filter(x=>x.retired===retired).sort((a,b)=>Number(b.id==='pc1')-Number(a.id==='pc1'))){
      const rights=row.mask===3?'List and chat':['List',...(row.mask&2?['chat']:[]),...(row.mask&4?['start']:[]),...(row.mask&8?['retire bots']:[])].join(', ');
      const detail=retired?`ID: ${row.id} · ${rights}`:row.id==='pc1'?`This PC · ${state(row.id)}`:`${state(row.id)} · ${rights}`;
      const item=line(row,detail);
      if(!retired&&rows.some(x=>x.id!==row.id&&fold(x.name)===fold(row.name)))item.querySelector('small').append(` · ID: ${row.id}`);
      if(row.id==='pc1'){
        const lock=el('span','inline dim','Protected');lock.prepend(icon('protected'));item.append(lock);
      }else if(row.blocked)item.querySelector('small').append(' · Pairing or permissions changed. Check on the PC.');
      else item.append(button('action outline',retired?'Bring back':'Retire',()=>{if(!active&&available()&&list.contains(item))retired?change(row):confirm(row);}));
      list.append(item);
    }
    if(!retired){
      if(enabled)list.append(button('inline gold pc-archive','Bot messages',openPeers));
      const archive=button('inline gold pc-archive','Retired PCs',()=>load(true));archive.prepend(icon('box'));archive.append(icon('chevron-right'));
      const foot=el('small','inline dim','PC1 can’t be retired from the phone.');foot.prepend(icon('protected'));list.append(archive,foot);
    }else if(!list.childElementCount)list.append(el('p','dim','No retired PCs.'));
  }
  function failed(run){
    if(!current(run))return;
    active=null;back.disabled=false;list.replaceChildren(button('action outline','Check again',()=>load(retired)));
    note.textContent='Could not confirm the current list. Check again before making a change.';
  }
  async function load(saved=false){
    if(!available()||active)return;
    clear();retired=saved;if(!panel.open)panel.showModal();
    const run=start();list.replaceChildren();note.textContent='Checking PCs…';
    try{const rows=await directory(run);if(current(run))show(rows);}catch{failed(run);}
  }
  function confirm(row){
    const h=el('h3','',`Retire ${row.name}?`);h.id='computer-question';
    const cancel=button('action','Cancel',()=>sheet.close());cancel.autofocus=true;
    sheet.replaceChildren(line(row,`${state(row.id)} · ID: ${row.id}`),h,
      el('p','',`${row.name} will disappear from Bots and New bot. The phone won’t be able to reach it.`),
      el('p','','This won’t stop any bots on the PC or delete any chats or files.'),
      el('p','','You can bring it back from Retired PCs with the same pairing and permissions.'),
      button('action destructive',`Retire ${row.name}`,()=>{if(sheet.open&&!active&&available()){sheet.close();change(row);}}),cancel);
    sheet.showModal();
  }
  async function change(row){
    if(active||!available()||row.id==='pc1'||row.blocked)return;
    clear();if(!panel.open)panel.showModal();const run=start(),pc=row.id,retire=!row.retired;
    list.replaceChildren();note.textContent=retire?'Retiring PC…':'Bringing PC back…';
    let nonce;
    try{
      const offer=await post(run,{pc,retire,tag:row.tag});
      if(!opaque(offer.nonce))throw Error();
      nonce=offer.nonce;await post(run,{pc,retire,nonce});
    }catch{} // Never resubmit. Even a lost response can be proved by a fresh read.
    if(!current(run))return;
    refresh(pc);
    try{
      const rows=await directory(run);if(!current(run))return;
      const updated=rows.find(x=>x.id===pc);
      if(!nonce||updated?.revision!==nonce||updated.retired!==retire||updated.blocked){
        show(rows,'Could not confirm that change. The current list is shown below.');return;
      }
      reset();toast.replaceChildren(el('span','grow',retire?`${row.name} retired.`:`${row.name} is back. It may still be offline.`));
      if(retire)toast.append(button('gold','Undo',()=>change(updated)));
      toast.hidden=false;timer=setTimeout(clear,15000);
    }catch{failed(run);}
  }
  toggle.addEventListener('click',()=>load());
  function leave(){
    if(messaging){if(back.disabled)return;active?.abort();active=null;messaging=false;load();return;}
    if(active)return;if(retired)load(false);else reset();
  }
  async function openPeers(){
    if(!available()||active||!enabled)return;
    const run=start(),ok=()=>current(run)&&messaging;messaging=true;
    back.disabled=false;back.lastElementChild.textContent='Manage PCs';title.textContent='Bot messages';panel.scrollTop=0;
    note.textContent='A note starts a turn in an idle bot. It carries none of your permissions.';
    const groups=el('div','peer-groups'),summary=el('div','peer-summary','Checking PCs…'),save=button('action','Save',commit);
    summary.setAttribute('role','status');save.disabled=true;list.replaceChildren(groups,summary,save);
    const pcs=[],key=x=>typeof x==='string'&&/^[\w-]{43}$/.test(x);
    let locked=false;
    async function postPeers(data){
      if(!ok())throw Error();
      const r=await request('/bots/peer-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.any([run.signal,AbortSignal.timeout(14000)])});
      if(!r.ok||!ok())throw Error();const d=await r.json();if(!ok())throw Error();return d;
    }
    function changes(){return pcs.map(p=>({pc:p.id,tag:p.tag,everyone:p.all,edits:p.all?[]:(p.bots??[]).filter(b=>b.mask!==b.initial).map(({key,mask})=>({key,mask}))})).filter(x=>x.edits.length||pcs.some(p=>p.id===x.pc&&(p.everyone!==x.everyone||p.setup)));}
    function describe(){
      if(!ok()||locked)return;
      const send=[],receive=[],all=[],missing=[];
      for(const p of pcs){
        if(p.all){all.push(p.name);send.push('all on '+p.name);receive.push('all on '+p.name);continue;}
        if(!p.bots&&p.state!=='no-messaging')missing.push(p.name);
        for(const b of p.bots??[]){const who=`${b.name} on ${p.name}`;if(b.mask&1)send.push(who);if(b.mask&2)receive.push(who);}
      }
      const summaryText=send.length&&receive.length?`Send: ${send.join(', ')}. Receive: ${receive.join(', ')}. Same or different PCs, never to self.`:'No complete route shown.';
      summary.textContent=summaryText+(all.length?` New bots join automatically on ${all.join(', ')}.`:'')+(missing.length?` Saved choices still apply. Check messaging on ${missing.join(', ')} again later.`:'');
      const setup=pcs.filter(p=>p.setup).map(p=>p.name);
      if(setup.length)summary.textContent+=` Save will set up ${setup.join(', ')} with Send and Receive off.`;
      const n=changes().length;save.disabled=!n||n>16;if(n>16)summary.textContent='Save up to 16 changed PCs at once.';
    }
    function control(name,on,change){
      const sw=button('peer-toggle','',()=>{if(!ok()||locked)return;on=!on;paint();change(on);});
      function paint(){sw.setAttribute('aria-checked',String(on));sw.textContent=on?'✓':'';}
      sw.setAttribute('aria-label',name);sw.setAttribute('role','switch');paint();return sw;
    }
    function draw(p){
      const master=el('div','peer-master'),text=el('div','grow'),rows=el('div','peer-options');
      text.append(el('b','','Messaging all'),el('small','',p.all?'Send and Receive are on for all bots, including new ones. Turn off to edit saved choices.':'All available bots, including new ones.'));
      const toggle=control('Messaging all on '+p.name,p.all,on=>{p.all=on;for(const b of p.bots??[])b.mask=b.initial;draw(p);p.node.querySelector('button')?.focus({preventScroll:true});describe();});
      toggle.disabled=!p.bots&&!p.all;master.append(text,toggle);
      p.node.replaceChildren(el('h4','',p.name),master,rows);
      if(p.unconfigured&&p.state==='no-messaging'){
        const setup=el('div','peer-master'),info=el('div','grow');
        info.append(el('b','','Set up with messaging off'),el('small','','Save to prepare this PC. No bot can send or receive until you enable messaging and choose bots.'));
        setup.append(info,control('Set up with messaging off on '+p.name,false,on=>{p.setup=on;describe();}));rows.append(setup);
      }else if(!p.bots?.length)rows.append(el('small','dim',p.bots?'No available bots.':p.state==='no-messaging'?`Online · Bot messages not installed on ${p.name}`:p.state==='checking'||p.failed?'Couldn’t check bot messaging. Try again later.':'Checking bots…'));
      if(p.bots?.length&&!p.all){const labels=el('div','peer-pair dim');labels.append(el('span','','Bot'),el('span','','Send'),el('span','','Receive'));rows.append(labels);}
      for(const b of p.bots??[]){
        const line=el('div','peer-pair'),name=el('span','',b.name);line.append(name);
        if(p.all)line.append(el('small','peer-inherited','✓ On via PC'));
        else for(const [bit,label] of [[1,'Send'],[2,'Receive']])line.append(control(`${label} · ${b.name} on ${p.name}`,!!(b.mask&bit),on=>{b.mask=on?b.mask|bit:b.mask&~bit;describe();}));
        rows.append(line);
      }
    }
    async function roster(p){
      try{
        const d=await postPeers({pc:p.id,tag:p.tag});
        if(d.pc===p.id&&d.tag===p.tag&&['no-messaging','checking'].includes(d.state)){p.state=d.state;}
        else if(d.pc!==p.id||d.tag!==p.tag||!Array.isArray(d.bots)||d.bots.length>1000||!d.bots.every(b=>key(b.key)&&botName(b.name)&&[0,1,2,3].includes(b.mask))||new Set(d.bots.map(b=>b.key)).size!==d.bots.length)throw Error();
        if(!p.state)p.bots=d.bots.map(b=>({...b,initial:b.mask}));
      }catch{p.failed=true;}
      if(ok()&&!locked){draw(p);describe();}
    }
    async function commit(){
      if(!ok()||locked||save.disabled)return;
      const edits=changes();if(!edits.length||edits.length>16)return;
      locked=back.disabled=save.disabled=true;groups.inert=true;summary.textContent='Saving…';
      try{const out=await postPeers({changes:edits});if(out.saved!==true)throw Error();
        if(ok()){messaging=false;active=null;back.disabled=false;await load();}
      }catch{if(ok()){back.disabled=false;summary.textContent='Save not confirmed. Go back and check settings. Nothing will be retried.';}}
    }
    try{
      let after=null,pages=0;
      do{const page=await postPeers({after});if(++pages>128||!Array.isArray(page.pcs)||page.pcs.length>32||pcs.length>=4096)throw Error();
        for(const p of page.pcs){if(!pcEntry({id:p.id,name:p.name})||p.id<=(after??'')||p.id<=(pcs.at(-1)?.id??'')||!key(p.tag)||typeof p.everyone!=='boolean')throw Error();
          pcs.push({id:p.id,name:p.name,everyone:p.everyone,tag:p.tag,all:p.everyone,unconfigured:p.unconfigured===true&&!p.everyone,node:el('div','peer-group')});}
        if(page.after!==null&&(typeof page.after!=='string'||page.after<=(after??'')||page.after<(pcs.at(-1)?.id??'')||!pcEntry({id:page.after,name:'PC'})))throw Error();
        after=page.after;
      }while(after);
      for(const p of pcs)if(pcs.some(x=>x!==p&&fold(x.name)===fold(p.name)))p.name+=` (${p.id})`;
      for(const p of pcs){groups.append(p.node);draw(p);void roster(p);}describe();
    }catch{if(ok())summary.textContent='Settings unavailable. Go back and check again.';}
  }
  back.addEventListener('click',leave);panel.addEventListener('cancel',e=>{e.preventDefault();leave();});
  return on=>{toggle.hidden=!on;if(!on){clear();reset();}};
}
const activeHome=(row,now=relayNow())=>row?.home?.exp*1000>now?row.home:null;
const elapsed=(at,now)=>at?now-at<60_000?'now':now-at<3_600_000?`${Math.floor((now-at)/60_000)}m`:
  now-at<86_400_000?`${Math.floor((now-at)/3_600_000)}h`:`${Math.floor((now-at)/86_400_000)}d`:'';

export function botsHome(root,choose,changeIcon,components,renew){
  const available=()=>!staleList&&(components.listCurrent?.()??true);
  const actions=document.getElementById('bot-actions');
  const local=key=>actions.querySelector(`[data-pr="${key}"]`);
  let editing,choice;
  const retire=local('bot-retire'),hide=local('offline-hide'),confirm=local('offline-confirm');
  // A browser preference is not an archive or a routing decision. Exact
  // offline rows return in the Offline filter and whenever they go live.
  const keys=new WeakMap();
  function hidden(row){
    try{return row?.status==='offline'&&keys.has(row)&&localStorage.getItem(keys.get(row))==='1';}catch{return false;}
  }
  async function preferences(next){
    try{
      const missing=next.filter(x=>x.pcId==='pc1'&&x.status==='offline'&&activeHome(x)&&!keys.has(x));
      if(!missing.length)return;
      await Promise.all(missing.map(async x=>{
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pinen:offline:pc1:'+x.id));
        keys.set(x,'pinen:offline:'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''));
      }));
      if(rows===next)draw();
    }catch{} // Storage unavailable: keep the ordinary listing.
  }
  function offline(){
    const x=rows.find(x=>x.id===editing?.id);
    return available()&&root.open&&!document.hidden&&!root.querySelector('[data-pr=retired]').hidden&&
      x?.pcId==='pc1'&&x.status==='offline'&&x.pc===editing.pc&&x.name===editing.name&&activeHome(x)&&keys.has(x)&&
      !local('bot-icon-save').disabled?x:null;
  }
  function setHidden(x,on){
    if(!actions.open||x!==offline())return;
    try{
      if(on)localStorage.setItem(keys.get(x),'1');else localStorage.removeItem(keys.get(x));
      if(hidden(x)!==on)throw Error();
      actions.close();draw();
    }catch{confirm.hidden=true;updateRetire();local('bot-action-note').textContent='Could not save this preference on this device.';}
  }
  hide.onclick=()=>{
    const x=offline();if(!x||!actions.open)return;
    if(hidden(x))return setHidden(x,false);
    hide.hidden=true;confirm.hidden=false;
    confirm.querySelector('p').textContent=`Hide ${x.name} (${x.id}) on this device while offline? Your chat and files stay intact. Choose the Offline filter to show it again.`;
    local('offline-cancel').focus();
  };
  local('offline-yes').onclick=()=>{const x=offline();if(!confirm.hidden&&x&&!hidden(x))setHidden(x,true);};
  local('offline-cancel').onclick=()=>{confirm.hidden=true;updateRetire();hide.focus();};
  function updateRetire(){
    const row=rows.find(x=>x.id===editing?.id);
    retire.hidden=!available()||!row||row.pcId!=='pc1'||row.pc!==editing.pc||row.name!==editing.name||
      row.home?.folder!==editing.home?.folder||!activeHome(row)||root.querySelector('[data-pr=retired]').hidden;
    const candidate=offline();
    if(!candidate)confirm.hidden=true;
    hide.hidden=!candidate||!confirm.hidden;
    hide.textContent=hidden(candidate)?'Show in Offline':'Hide from Offline…';
    if(candidate)retire.hidden=true;
    retire.disabled=retire.hidden||row.status!=='idle'||!!row.home.question||local('bot-icon-save').disabled;
    retire.lastChild.textContent=retire.disabled?'Retire when idle':'Retire…';
  }
  retire.onclick=()=>{
    updateRetire();
    if(!actions.open||retire.disabled||document.hidden)return;
    const row=editing;
    actions.close();components.retire(row);
  };
  const name=document.getElementById('newbot-name'),example=document.querySelector('[data-pr=name-glyph]');
  const preview=()=>signature(example,name.value.trim()?pickIcon(name.value,'',null,map):'bi-general');
  name.addEventListener('input',preview);
  document.getElementById('newbot-dialog').addEventListener('toggle',preview);
  function chooseIcon(row){
    const current=rows.find(x=>x.id===row.id);
    if(!available()||!root.open||!activeHome(current)||!Object.keys(map).length||actions.open)return;
    confirm.hidden=true;row=editing=current;
    local('bot-actions-title').textContent=row.name;
    local('bot-action-note').textContent='';
    const select=local('bot-icon-choice');
    choice=row.home.icon;
    select.replaceChildren(...Object.keys(map).map(id=>{
      const tile=button('tap','',()=>{
        if(!actions.open||editing!==row||local('bot-icon-save').disabled)return;
        select.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        choice=id;tile.setAttribute('aria-pressed','true');
      });
      tile.setAttribute('aria-label',id.slice(3));tile.setAttribute('aria-pressed',String(choice===id));
      tile.append(glyph('',id));return tile;
    }));
    updateRetire();actions.showModal();select.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
  local('bot-action-close').addEventListener('click',()=>actions.close());
  local('bot-icon-save').addEventListener('click',async event=>{
    const b=event.currentTarget,initial=editing,icon=choice;
    const row=rows.find(x=>x.id===initial?.id&&x.pcId===initial.pcId);
    if(!available()||!activeHome(row)||!actions.open||document.hidden||!Object.hasOwn(map,icon)||b.disabled)return;
    b.disabled=true;updateRetire();
    try{
      const ok=await changeIcon(row,icon);
      if(editing===initial&&actions.open){if(ok)actions.close();else local('bot-action-note').textContent='Could not save the icon. Check and try again.';}
    }finally{b.disabled=false;updateRetire();}
  });
  actions.addEventListener('close',()=>{
    const id=editing?.id;editing=undefined;
    if(root.open&&id)(Array.from(list.querySelectorAll('[data-menu]')).find(x=>x.dataset.menu===id)??title).focus({preventScroll:true});
  });
  const get=key=>root.querySelector(`[data-pr="${key}"]`);
  const start=get('start-row'),count=get('count'),search=get('bot-search'),pc=get('pc-filter');
  const list=root.querySelector('#bots-list'),title=root.querySelector('#bots-title');
  let startRow,rows=[],key,optionsKey,map=Object.create(null),press,timer;
  const state=get('state-filter'),types=get('bot-types');
  const unknown=state.querySelector('option[value=unknown]'),message=document.getElementById('bots-message');
  const windowTargets=new WeakMap(),itemKey=new WeakMap();
  // Keep live hit targets in the document. Keys are private presentation
  // identities, not capabilities. Never reuse a local handler for a new target.
  function reconcile(parent,incoming){
    const old=new Map([...parent.children].map(node=>[itemKey.get(node),node]));
    let at=parent.firstElementChild;
    for(const next of incoming){
      const k=itemKey.get(next),prior=old.get(k);let node=next;
      if(prior&&k!==undefined){
        if(k==='recent'||k==='waiting'||k==='closed'||k==='offline'){
          if(k==='offline')prior.open=next.open;
          reconcile(prior,[...next.children]);node=prior;
        }else if(prior.isEqualNode(next))node=prior;
        else if(k.startsWith('computer:')){
          prior.dataset.byBot=next.dataset.byBot;prior.replaceChildren(...next.childNodes);node=prior;
        }
        else if(k.startsWith('bot:')){
          const hit=prior.firstElementChild,fresh=next.firstElementChild;
          if(!hit.isEqualNode(fresh))hit.replaceChildren(...fresh.childNodes);
          if(next.dataset.state)prior.dataset.state=next.dataset.state;else delete prior.dataset.state;
          const menu=prior.querySelector('[data-menu]'),replacement=next.querySelector('[data-menu]');
          if(!replacement)menu?.remove();else if(!menu)prior.append(replacement);else if(!menu.isEqualNode(replacement))menu.replaceWith(replacement);
          node=prior;
        }
      }
      if(node!==at){
        if(node.parentNode===parent&&parent.moveBefore)parent.moveBefore(node,at);
        else parent.insertBefore(node,at);
      }
      at=node.nextElementSibling;
    }
    while(at){const following=at.nextElementSibling;at.remove();at=following;}
  }
  const samples=new Map();
  // Last display is scoped to this open page and the authorized PC. No
  // action target, folder, live status, project revision or grant survives.
  const lastDisplay=new Map();
  function remember(id,rows){
    const display=rows.filter(row=>!row.revision).map(({name,type,deviceLabel,state},i)=>({
      name,type,deviceLabel,pcId:id,target:`display:${id}:${i}`,displayOnly:true,
      state:state==='offline'?'offline':'unknown',chat:false
    }));
    if(display.length)lastDisplay.set(id,display);else lastDisplay.delete(id);
  }
  const liveSample=id=>root.open&&!document.hidden&&samples.get(id)?.deadline>performance.now();
  let showClosed=false,staleList=false,finding=false,failed=false;
  const fastList=document.querySelector?.('meta[name="pinen-bot-index"]')?.content==='on';
  let slow=false,slowTimer;
  function loading(){
    if(!samples.has('pc1')&&!failed&&!finding){
      finding=true;slow=!fastList;
      if(!slow){clearTimeout(slowTimer);slowTimer=setTimeout(()=>{if(finding){slow=true;draw();}},2000);}
      draw();
    }
  }
  function resumeList(){staleList=false;list.inert=false;list.dataset.cached='true';}
  function stale(on){
    delete list.dataset.cached;
    staleList=on;list.inert=start.inert=on;
    if(on){press=undefined;if(actions.open)actions.close();}
  }
  // Failed reads are not proof that the PC is offline. A no-link observation
  // is scoped to one inventory request and ages out even if polling stops.
  const links=new Map();
  function link(id,status){
    if(!id){for(const s of links.values())clearTimeout(s.timer);links.clear();return;}
    clearTimeout(links.get(id)?.timer);links.delete(id);
    if(!status)return;
    const item={status};links.set(id,item);
    if(status==='Offline')item.timer=setTimeout(()=>{item.status='Unavailable';draw();},12000);
  }
  function staleWindows(quiet=false,id,offline=false,limited=false,suspending=false){
    link(id,id?(limited?'Retrying…':offline?'Offline':'Unavailable'):null);
    for(const key of id?[id]:samples.keys()){
      const old=samples.get(key);
      clearTimeout(old?.expires);
      // A lease may have expired before the 429 arrived. Suspension is
      // not evidence that a secondary PC or its windows went offline.
      if((limited||(!id&&key!=='pc1'))&&lastDisplay.has(key)){
        samples.set(key,{rows:lastDisplay.get(key),deadline:0});continue;
      }
      if(offline)lastDisplay.delete(key);
      if(!old)continue;
      const rows=suspending?old.rows.filter(row=>!row.revision).map(({project,...row})=>({...row,chat:false})):
        key!=='pc1'||offline?old.rows.map(row=>({...row,state:'offline',chat:false})):old.rows;
      samples.set(key,{rows,deadline:0});
    }
    if(!id||id==='pc1'){finding=false;failed=!quiet;}
    chat.inventory(false,null,false,id);draw();
  }
  const chat=windowChat(target=>{
    const id=target?.includes(':')?target.slice(0,target.indexOf(':')):'pc1';
    return available()&&liveSample(id)&&samples.get(id).rows.find(r=>r.target===target&&r.chat===true&&r.state!=='unknown');
  },components,renew,label=>glyph(label));
  function windows(data,deadline,push=false,unavailable=false,id=data?.pc,bits,deviceLabel,leaseExpired=false){
    // Only the observation timer can leave a display snapshot behind.
    // Access loss, device withdrawal and replacement also clear expired PCs.
    if(!id)lastDisplay.clear();else if(!leaseExpired)lastDisplay.delete(id);
    if(!id||id==='pc1')finding=false;
    for(const key of id?[id]:samples.keys()){
      clearTimeout(samples.get(key)?.expires);samples.delete(key);
    }
    if(data&&data.pc===id&&root.open&&!document.hidden&&deadline>performance.now()){
      // Interpret hints only in this device's validated row order. Missing hints keep live/426.
      const known=bits&&bits.length===data.rows.length&&/^[01]+$/.test(bits);
      const rows=data.rows.map((row,i)=>({...row,pcId:id,push:push&&(!known||bits[i]==='1'),deviceLabel:deviceLabel??id.toUpperCase(),target:id!=='pc1'?id+':'+row.target:row.target}));
      remember(id,rows);
      const sample={rows,deadline};
      sample.expires=setTimeout(()=>{
        if(samples.get(id)===sample)windows(null,0,false,true,id,undefined,undefined,true);
      },deadline-performance.now());
      samples.set(id,sample);
    }
    const sample=samples.get(id);
    link(id,unavailable?'Unavailable':null);
    if(!id&&devices){devices=null;resetGroup();}
    else if(!data&&!unavailable)devices?.delete(id);
    if(!id||id==='pc1')failed=unavailable;
    if(!samples.size&&!unavailable)showClosed=false;
    // Explicit withdrawal is conclusive for that device only.
    chat.inventory(!!sample&&available()||!!id&&!data&&!unavailable,
      target=>sample?.rows.some(r=>r.target===target&&r.state==='unknown'),
      available()&&push&&sample?.rows.some(r=>r.chat===true&&r.push),id);draw();
  }
  function windowRow(all,label,searching){
    const names=new Map();
    for(const x of all){
      if(!['idle','working','waiting'].includes(x.state))continue;
      const key=JSON.stringify([x.pcId,x.name]);
      if(!names.has(key))names.set(key,[]);
      names.get(key).push(JSON.stringify([x.pcId,x.target]));
    }
    const ordinals=new Map();
    for(const ids of names.values())if(ids.length>1)ids.sort().forEach((id,i)=>ordinals.set(id,i+1));
    return row=>{
      const wrapper=el('div','record-wrap');wrapper.dataset.pr='local-windows';wrapper.inert=!liveSample(row.pcId);
      wrapper.dataset.state=row.state;
      const line=el('div','record'),copy=el('div','grow'),main=el('div','title'),sub=el('div','line');
      wrapper.setAttribute('role','listitem');
      main.append(el('b','',row.name));
      const ordinal=ordinals.get(JSON.stringify([row.pcId,row.target]));
      if(ordinal)main.append(el('span','device',`#${ordinal}`));
      main.append(el('span','device pc-label',row.pcId==='pc1'?label:row.deviceLabel));
      const status=el('span',`status ${row.state==='waiting'?'gold':row.state}`,row.state==='waiting'?'Waiting for you':botStates[row.state]??'Status unavailable');
      if(row.state==='working')status.prepend(icon('pulse'));
      sub.append(status,el('i'),el('span','',({window:'Project',busy:'BusyBot',duty:'Duty'})[row.type]));
      copy.append(main,sub);
      if(searching&&row.folder){const dir=el('span','directory');dir.append(icon('folder'),el('span','',row.folder));copy.append(dir);}
      line.append(glyph(row.name,row.icon),copy);
      if(row.chat){
        const name=row.name+(ordinal?` #${ordinal}`:'');
        const open=button('action secondary open-window','Open',()=>{
          if(!wrapper.inert&&available()&&list.contains(open)&&!actions.open)chat.open(row.target,name);
        });
        windowTargets.set(open,row.target);
        open.setAttribute('aria-label',`Open ${name}`);open.setAttribute('aria-haspopup','dialog');line.append(open);
        if(row.project&&row.type==='window'&&!root.querySelector('[data-pr=retired]').hidden){
          const more=button('tap project-action','',()=>{
            if(!wrapper.inert&&available()&&list.contains(more)&&!actions.open)components.project({...row,display:name,pc:label});
          });
          more.setAttribute('aria-label',`Retire ${name}`);more.setAttribute('aria-haspopup','dialog');more.append(icon('more'));line.append(more);
        }
      }
      wrapper.append(line);return wrapper;
    };
  }
  let type='',searchActive=false;
  const choices=types.querySelectorAll('button');
  for(const choice of choices)choice.addEventListener('click',()=>{
    if(types.hidden||!root.open||document.hidden)return;
    type=choice.dataset.type;
    for(const b of choices){b.classList.toggle('on',b===choice);b.setAttribute('aria-pressed',String(b===choice));}
    draw();
  });
  search.addEventListener('focus',()=>{searchActive=true;draw();});
  root.addEventListener('close',()=>{
    // Dialog close is queued. A quick return can already be on the next view.
    if(root.open)return;
    searchActive=false;showClosed=false;key=undefined;if(devices)resetGroup();draw();
  });
  const glyph=(label,override)=>icon(Object.hasOwn(tints,override)?override:pickIcon(label,'',null,map),'glyph','bot-icons.svg');
  const badge=icon('bi-general','glyph','bot-icons.svg');badge.setAttribute('hidden','');
  document.getElementById('bots-toggle').after(badge);
  let current;
  function header(id,label,show){
    current={id,label,show};badge.toggleAttribute('hidden',!id||!show);
    const saved=activeHome(rows.find(x=>x.id===id))?.icon;
    signature(badge.firstChild,Object.hasOwn(tints,saved)?saved:pickIcon(label,'',null,map));
  }
  preview();
  function drawStart(){
    const row=startRow;
    if(!row){start.replaceChildren();return;}
    if(row.unresolved){
      const notice=el('p','gold',row.title);notice.setAttribute('role','status');
      start.replaceChildren(notice);return;
    }
    const known=rows.find(x=>x.id===row.bot),name=row.name??known?.name??'New bot';
    const question=activeHome(known)?.question;
    const block=el('div','launch');block.dataset.state=row.state;block.setAttribute('role','status');
    const top=el('div','inline'),copy=el('div','grow'),heading=el('div','title');
    heading.append(el('b','',name),el('span','device',row.pc??known?.pc));
    const ready=row.state==='ready',pending=row.state==='pending';
    if(row.launch)block.dataset.launch=row.launch;
    if(ready&&row.bot)block.dataset.bot=row.bot;
    const line=el('div',`line${ready?' ready':pending?'':' gold'}`);
    if(ready)line.append(icon('check'));
    line.append(el('span','',row.title));copy.append(heading,line);
    top.append(glyph(name,activeHome(known)?.icon),copy);
    if(pending){const spin=el('span','spinner');spin.setAttribute('aria-hidden','true');top.append(spin);}
    if(ready){
      const open=button('action primary','Open',async()=>{
        if(!available()||startRow!==row||!root.open||document.hidden||open.disabled)return;
        open.disabled=true;try{await row.open();}finally{open.disabled=false;}
      });open.dataset.pr='open-started';top.append(open);
    }
    block.append(top);
    if(question?.until>relayNow())block.append(el('p','gold',question.text));
    if(row.hint)block.append(el('p','',row.hint));
    if(row.useExisting){
      const use=button('action primary','Use existing project',()=>{
        if(!available()||startRow!==row||!root.open||document.hidden||use.disabled)return;
        use.disabled=true;row.useExisting();
      });block.append(use);
    }
    const restore=start.contains(document.activeElement);
    start.replaceChildren(block);if(restore)get('open-started')?.focus({preventScroll:true});
  }
  // Presentation only. The exact PC ID chooses a subset of already authorized
  // rows. Never derive a chat route, Start destination or grant from this UI.
  let devices,needsDirectory=false,selectedPc='',directorySearch='',directoryScroll=0,overview=false;
  function expectDirectory(on){needsDirectory=on;}
  const back=button('back pc-back','All PCs',()=>backToComputers());
  back.prepend(icon('chevron-left'));back.hidden=true;title.parentElement.before(back);
  const connection=el('span','pc-connection');connection.hidden=true;pc.before(connection);
  const normalPlaceholder=search.placeholder;
  const assignedPc=x=>x.pcId??`legacy:${x.pc}`;
  function resetGroup(id='',query=''){
    selectedPc=id;search.value=query;state.value='';type='';searchActive=showClosed=false;
    for(const b of choices){const on=b.dataset.type==='';b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));}
    key=press=undefined;list.parentElement.scrollTop=0;
  }
  function returnToPc(id){
    if(!devices?.has(id)||devices.size<2)return;
    directorySearch='';directoryScroll=0;resetGroup(id);draw();
  }
  function backToComputers(){
    if(back.hidden||!root.open||document.hidden)return false;
    const id=selectedPc;resetGroup('',directorySearch);draw();list.parentElement.scrollTop=directoryScroll;
    ([...list.querySelectorAll('.pc-choice')].find(b=>b.dataset.pc===id)??title).focus({preventScroll:true});return true;
  }
  function computers(next){
    if(!next&&!devices)return;
    if(next&&next.length===devices?.size&&next.every(({id,label})=>devices.get(id)===label))return;
    devices=next?new Map(next.map(({id,label})=>[id,label])):null;
    if(!devices)resetGroup();
    key=undefined;draw();
  }
  function pcButton(group){
    const {id,label,status,total,working,waiting,uncertain,offline}=group;
    const b=button('pc-choice','',()=>{
      if(!overview||!available()||!root.open||document.hidden||!list.contains(b))return;
      directorySearch=search.value;directoryScroll=list.parentElement.scrollTop;
      resetGroup(id,b.dataset.byBot==='true'?directorySearch:'');draw();title.focus({preventScroll:true});
    });
    b.dataset.pc=id;b.dataset.byBot=String(!group.matchName);itemKey.set(b,'computer:'+id);
    const glyph=el('span','pc-symbol');glyph.append(icon('pc'));
    const body=el('span','grow'),top=el('span','pc-top'),stats=el('span','pc-stats');
    top.append(el('b','',label),el('span','pc-connection'+(status==='Online'?' green':''),status));
    const ready=status==='Online',number=total||ready?`${total} bot${total===1?'':'s'}`:offline?`${offline} offline`:'Bots unavailable';
    stats.append(el('span','',(status==='Checking…'||status==='Retrying…')&&!total?'Finding bots…':number));
    if(ready||working){
      const work=el('span','status green',uncertain&&!working?'Checking activity…':`${working}${uncertain?'+':''} working`);
      if(!uncertain||working)work.prepend(icon('pulse'));stats.append(work);
    }
    body.append(top,stats);
    if(waiting){const ask=el('span','status gold',`${waiting} waiting for you`);ask.prepend(icon('ask'));body.append(ask);}
    b.append(glyph,body,icon('chevron-right'));return b;
  }
  function draw(){
    const snapshot=liveSample('pc1');
    chat.check();
    // Inventory can finish before the last directory page. Never render those
    // rows as a single ungrouped PC, even if the directory has to retry.
    if(needsDirectory&&!devices){
      key=press=undefined;
      if(list.textContent!=='Checking PCs…')list.textContent='Checking PCs…';
      return;
    }
    const raw=[...samples.keys()].sort().flatMap(id=>samples.get(id)?.rows??[]).filter(r=>!r.revision),label=rows.find(x=>x.pcId==='pc1')?.pc??'PC1';
    // A joined name is presentation only. Its action remains the discovered
    // window's exact target; the assigned publisher is still offline.
    const joined=new Set(),observed=raw.map(x=>{
      if(!snapshot||x.pcId!=='pc1'||!x.original||raw.some(y=>y!==x&&y.original===x.original))return x;
      const b=rows.find(b=>b.pcId==='pc1'&&b.id===x.original);
      if(!b||!activeHome(b))return x;
      // The managed registry observation still feeds retirement preflight,
      // but the assigned row already represents that very same window.
      if(!x.chat)return null;
      if(b.status!=='offline'||x.original===startRow?.bot)return x;
      joined.add(b.id);return {...x,name:b.name,icon:b.home.icon};
    }).filter(Boolean);
    unknown.hidden=!observed.length;
    if(!observed.length&&state.value==='unknown')state.value='';
    const options=[...new Map([...rows.map(x=>[x.pcId??`legacy:${x.pc}`,x.pc]),...observed.map(x=>[x.pcId,x.pcId==='pc1'?label:x.deviceLabel])])];
    const optKey=JSON.stringify(options);
    if(optKey!==optionsKey){
      optionsKey=optKey;const selected=pc.value;
      pc.replaceChildren(new Option('All PCs',''),...options.map(([value,label])=>new Option(label,value)));
      pc.value=options.some(([value])=>selected===value)?selected:'';
    }
    const groups=new Map();
    if(devices){
      for(const [id,name] of [...devices,...options])if(!groups.has(id))groups.set(id,{
        id,label:id.startsWith('legacy:')?`${name} (legacy)`:name,
        status:liveSample(id)?'Online':links.get(id)?.status??(devices.has(id)?(samples.has(id)?'Last seen':'Checking…'):'Unavailable'),
        total:0,working:0,waiting:0,offline:0,uncertain:false});
      if(selectedPc&&!groups.has(selectedPc))resetGroup();
    }
    const many=groups.size>1;
    overview=many&&!selectedPc;
    const currentPc=groups.get(selectedPc)??(!many?groups.values().next().value:null);
    const filter=devices?currentPc?.id:pc.value;
    pc.hidden=!!devices;back.hidden=!many||overview;
    list.classList.toggle('only-pc',!!currentPc);
    connection.hidden=!currentPc;
    const headingText=currentPc&&many?currentPc.label:'Bots';
    if(title.textContent!==headingText)title.textContent=headingText;
    title.title=headingText;
    if(currentPc){
      const badge=(many?'':currentPc.label+' · ')+currentPc.status;
      if(connection.textContent!==badge)connection.textContent=badge;
      connection.classList.toggle('green',currentPc.status==='Online');
    }else connection.textContent='';
    state.parentElement.hidden=overview;
    start.hidden=!!currentPc&&!!startRow?.pcId&&startRow.pcId!==currentPc.id;
    const placeholder=overview?'Find a PC or bot':devices?'Find a bot or folder':normalPlaceholder;
    if(search.placeholder!==placeholder){search.placeholder=placeholder;search.setAttribute('aria-label',placeholder);}
    const needle=fold(search.value.trim()),now=relayNow();
    const meta=x=>activeHome(x,now);
    const searching=!!needle||searchActive||!!type;
    types.hidden=overview||!searching;
    if(editing&&!rows.some(x=>x.id===editing.id&&x.pcId===editing.pcId&&meta(x)))actions.close();
    if(editing)updateRetire();
    const waiting=x=>x.status!=='offline'&&meta(x)?.question?.until>now?x.home.question:null;
    clearTimeout(timer);
    const ends=rows.flatMap(x=>[x.home?.exp*1000,x.home?.question?.until]).filter(at=>Number.isFinite(at)&&at>now);
    if(ends.length){timer=setTimeout(()=>{drawStart();draw();},Math.min(60_000,Math.min(...ends)-now+1));timer?.unref?.();}
    const showHidden=state.value==='offline'||root.querySelector('[data-pr=retired]').hidden;
    const visibleAssigned=rows.filter(x=>(showHidden||!hidden(x))&&!joined.has(x.id)&&x.id!==startRow?.bot);
    if(overview){
      for(const g of groups.values())g.matchName=!needle||[g.label,g.id].some(v=>fold(v).includes(needle));
      function increment(id,status,name,folder){
        const g=groups.get(id);
        if(status==='offline')g.offline++;else g.total++;
        if(status==='working')g.working++;else if(status==='waiting')g.waiting++;
        else if(!status||status==='unknown')g.uncertain=true;
        if(needle&&[name,folder].some(v=>fold(v).includes(needle)))g.matchBot=true;
      }
      for(const x of visibleAssigned)increment(assignedPc(x),waiting(x)?'waiting':x.status,x.name,meta(x)?.folder);
      for(const x of observed)increment(x.pcId,liveSample(x.pcId)?x.state:'offline',x.name,x.folder);
      if(startRow?.bot&&groups.has(startRow.pcId))increment(startRow.pcId,null,startRow.name);
      const matches=[...groups.values()].filter(g=>g.matchName||g.matchBot);
      const signature=JSON.stringify(['computers',needle,[...groups.values()]]);
      if(count.textContent!==`${groups.size} PCs`)count.textContent=`${groups.size} PCs`;
      if(!staleList&&message.textContent)message.textContent='';
      if(signature===key)return;key=signature;
      const h=el('div','heading');h.append(el('b','',matches.length?'Choose a PC':'No matches'));itemKey.set(h,'pc-heading');
      reconcile(list,[h,...matches.map(pcButton)]);return;
    }
    const selected=visibleAssigned.filter(x=>(!filter||assignedPc(x)===filter)&&
      (!needle||fold(x.name).includes(needle)||fold(x.pc).includes(needle)||fold(meta(x)?.folder??'').includes(needle))&&
      (!type||meta(x)?.type===type)&&
      (!state.value||(state.value==='waiting'?waiting(x):x.status===state.value)))
      .sort((a,b)=>Number(!!waiting(b))-Number(!!waiting(a))||(waiting(a)&&waiting(b)?waiting(a).at-waiting(b).at:(meta(b)?.at??0)-(meta(a)?.at??0))||a.name.localeCompare(b.name));
    // Combine presentation only. A window's target never enters the assigned
    // choices or their routing path, even for identical names on the same PC.
    // Missing folder/activity cannot prove a mismatch. Keep those names
    // separate from confirmed matches, still scoped to this PC and type.
    const uncertain=[];
    const windows=observed.filter(x=>{
      if(filter&&filter!==x.pcId||type&&x.type!==type)return false;
      const text=!needle||[x.name,x.folder,x.pcId==='pc1'?label:x.deviceLabel,x.pcId].some(v=>fold(v).includes(needle));
      if(x.displayOnly&&(!text||state.value&&x.state==='unknown')){
        uncertain.push(x);return false;
      }
      return text&&(!state.value||state.value===x.state);
    })
      .sort((a,b)=>a.name.localeCompare(b.name)||a.target.localeCompare(b.target));
    const total=rows.filter(x=>x.status!=='offline'||x.id===startRow?.bot).length+observed.filter(row=>row.state!=='offline').length+(startRow?.bot&&!rows.some(x=>x.id===startRow.bot)?1:0);
    const scoped=currentPc?visibleAssigned.filter(x=>assignedPc(x)===filter&&x.status!=='offline').length+
      observed.filter(x=>x.pcId===filter&&x.state!=='offline').length+(startRow?.bot&&!start.hidden?1:0):total;
    const tally=!scoped&&(currentPc?currentPc.status!=='Online':finding||failed)?'':currentPc&&many?`${scoped} bot${scoped===1?'':'s'}`:String(scoped);
    if(count.textContent!==tally)count.textContent=tally;
    const loadingText='Finding your bots...',failure='Could not load PC windows. Catching up…',retrying='Refreshing your bot list. Retrying shortly…';
    if(!staleList&&['','No bots yet.',loadingText,failure,retrying,'This PC is offline.'].includes(message.textContent)){
      const text=(currentPc?.status??links.get('pc1')?.status)==='Retrying…'?retrying:currentPc?(currentPc.status==='Offline'?'This PC is offline.':currentPc.status==='Unavailable'?failure:
        currentPc.status==='Checking…'?(scoped?'':loadingText):scoped||observed.some(x=>x.pcId===filter)||visibleAssigned.some(x=>assignedPc(x)===filter)?'':'No bots yet.'):
        failed?failure:finding?(slow?loadingText:''):rows.length||observed.length||startRow?'':'No bots yet.';
      if(text!==message.textContent)message.textContent=text;
    }
    // :empty hides this live region, including before the next transfer notice.
    message.hidden=false;
    const empty=!uncertain.length&&!selected.length&&!windows.length&&(currentPc?!!(needle||type||state.value):!finding&&!failed&&!!(rows.length+observed.length));
    const next=JSON.stringify([observed,label,snapshot,root.querySelector('[data-pr=retired]').hidden,[...samples.keys()].map(liveSample),finding,needle,searching,type,filter,state.value,startRow?.bot,rows.length,empty,selected.map(x=>[x.id,x.name,x.pc,x.pcId,x.status,meta(x),waiting(x)?.text,elapsed(waiting(x)?.at??meta(x)?.at,now)]),Object.keys(map).length]);
    if(next===key)return;key=next;
    const focused=document.activeElement?.dataset.bot,focusedMenu=document.activeElement?.dataset.menu,scroll=list.parentElement.scrollTop;
    const focusedWindow=windowTargets.get(document.activeElement),focusedFold=document.activeElement===list.querySelector('summary');
    const order=['waiting','working','idle','online','unknown','offline'];
    const entries=[...selected.map(row=>({row,state:waiting(row)?'waiting':row.status??'unknown'})),
      ...windows.map(row=>({row,state:row.state,local:true}))].sort((a,b)=>order.indexOf(a.state)-order.indexOf(b.state));
    const recent=el('section'),waitingBox=el('section','waiting'),archive=el('details','closed-windows'),closed=el('div');
    itemKey.set(recent,'recent');itemKey.set(waitingBox,'waiting');itemKey.set(archive,'offline');itemKey.set(closed,'closed');
    const asks=entries.filter(x=>x.state==='waiting').length,offline=entries.filter(x=>x.state==='offline').length;
    const active=entries.length-asks-offline,reveal=!!needle||state.value==='offline';
    const heading=el('div','heading');heading.append(el('b','',empty?'No matches':needle?`${entries.length} matches`:entries.some(x=>x.state==='unknown')?'Recent activity':'Active'));recent.append(heading);
    const ask=el('div','ask');ask.append(icon('ask'),el('span','','Waiting for you'),el('span','num',String(asks)));waitingBox.append(ask);
    const summary=el('summary','',`Offline - ${offline}`);archive.append(summary,closed);archive.open=reveal||showClosed;
    archive.addEventListener('toggle',()=>{if(!search.value.trim()&&state.value!=='offline'&&list.contains(archive))showClosed=archive.open;});
    itemKey.set(summary,'summary');itemKey.set(ask,'ask');itemKey.set(heading,'heading');
    for(const group of [recent,waitingBox,closed])group.setAttribute('role','list');
    const drawWindow=windowRow(observed,label,searching);

    for(const {row,state:status,local} of entries){
      const group=status==='offline'?closed:status==='waiting'?waitingBox:recent;
      if(local){
        const wrapper=drawWindow(row);itemKey.set(wrapper,'local:'+row.target);group.append(wrapper);
        continue;
      }
      const isQuestion=!!waiting(row);
      const record=button('record bot-choice','',event=>{
        if(!available()||!list.contains(record)||!root.open||document.hidden)return;
        if(event.detail>0||event.pointerType){
          const p=press;press=undefined;
          // WebKit can turn a touch release into a compatibility mouse click.
          const touchClick=p?.touchUp!==undefined&&event.pointerType==='mouse'&&performance.now()-p.touchUp<750;
          if(p?.record!==record||(event.pointerType&&event.pointerId!==p.id&&!touchClick)||
             !record.contains(document.elementFromPoint(event.clientX,event.clientY)))return;
        }
        choose(row.id);
      });
      record.dataset.bot=row.id;record.addEventListener('pointerdown',e=>{
        if(e.isPrimary&&e.button===0){
          press={record,id:e.pointerId,type:e.pointerType};
          // A preview can change underneath the pointer. Keep its original
          // button as the event target; click still checks the actual hit.
          try{record.setPointerCapture(e.pointerId);}catch{}
        }
      });
      record.addEventListener('pointerup',e=>{
        if(press?.record!==record||press.type!=='touch'||press.id!==e.pointerId)return;
        if(e.pointerType==='touch'&&record.contains(document.elementFromPoint(e.clientX,e.clientY)))press.touchUp=performance.now();
        else press=undefined;
      });
      record.addEventListener('pointercancel',e=>{if(press?.id===e.pointerId)press=undefined;});
      const copy=el('span','grow'),main=el('span','title'),line=el('span','line');
      const duplicate=rows.some(other=>other!==row&&row.name===other.name&&row.pc===other.pc);
      main.append(el('b','',row.name),el('span','device pc-label',row.pc));
      const ago=elapsed(waiting(row)?.at??meta(row)?.at,now);
      if(ago)main.append(el('time','',ago));
      if(isQuestion)line.append(el('span','',waiting(row).text));
      else {
        const status=el('span',`status ${row.status??'unknown'}`,botStates[row.status]??(fastList&&!meta(row)?'':'Status unavailable'));
        if(row.status==='working')status.prepend(icon('pulse'));
        line.append(status);if(meta(row)?.preview)line.append(el('i'),el('span','',meta(row).preview));
      }
      copy.append(main,line);
      if(searching&&meta(row)?.folder){
        const dir=el('span','directory');dir.append(icon('folder'),el('span','',meta(row).folder));copy.append(dir);
      }
      if(duplicate)copy.append(el('span','directory',`ID: ${row.id}`));
      const end=el('span','tap');end.append(icon('chevron-right'));
      record.append(glyph(row.name,meta(row)?.icon),copy);
      const wrapper=el('div','inline record-wrap');wrapper.append(record);
      if(!isQuestion)wrapper.dataset.state=row.status??'unknown';
      if(meta(row)&&Object.keys(map).length){
        const menu=button('tap','',()=>chooseIcon(row));menu.setAttribute('aria-label',`Actions for ${row.name}`);
        menu.dataset.menu=row.id;
        menu.append(icon('more'));wrapper.append(menu);
      }else record.append(end);
      itemKey.set(wrapper,'bot:'+JSON.stringify([row.id,row.pcId??null,row.pc]));
      wrapper.setAttribute('role','listitem');group.append(wrapper);
    }
    const pending=[];
    if(uncertain.length){
      const section=el('section'),heading=el('div','heading');
      heading.append(el('b','','Last known · filters pending'));section.append(heading);
      section.setAttribute('role','list');itemKey.set(section,'unconfirmed');
      for(const row of uncertain)section.append(drawWindow(row));
      pending.push(section);
    }
    reconcile(list,[...(asks?[waitingBox]:[]),...(active||empty?[recent]:[]),...pending,...(offline&&(currentPc||!finding||reveal)?[archive]:[])]);
    if(press&&!list.contains(press.record))press=undefined;
    list.parentElement.scrollTop=scroll;
    if((focused||focusedMenu||focusedWindow||focusedFold)&&!list.contains(document.activeElement)){
      const target=[...list.querySelectorAll('button,summary')].find(b=>focused&&b.dataset.bot===focused||focusedMenu&&b.dataset.menu===focusedMenu||focusedWindow&&windowTargets.get(b)===focusedWindow||focusedFold&&b.localName==='summary');
      (target??title).focus({preventScroll:true});
    }
  }
  for(const [control,event] of [[pc,'change'],[search,'input'],[state,'change']])control.addEventListener(event,draw);
  fetch('/icon-keywords.json',{credentials:'same-origin',mode:'same-origin',redirect:'error'}).then(r=>r.ok?r.json():null).then(next=>{
    if(next&&typeof next==='object'&&!Array.isArray(next)&&Object.keys(next).length===60&&Object.entries(next).every(([k,v])=>Object.hasOwn(tints,k)&&Array.isArray(v)&&v.every(s=>typeof s==='string'))){map=next;preview();if(current)header(current.id,current.label,current.show);drawStart();draw();}
  }).catch(()=>{});
  const projectRows=()=>available()&&liveSample('pc1')?samples.get('pc1').rows:[];
  const projects=()=>projectRows().filter(r=>r.revision).map(r=>({...r,pc:rows.find(b=>b.pcId==='pc1')?.pc??'PC1'}));
  function projectReason(b){
    const row=projectRows().find(r=>r.target===b.target);
    if(!row||row.type!=='window'||row.folder!==b.folder||row.name!==b.name||row.revision!==b.revision)return 'changed';
    if(b.revision)return !b.checkPc&&!row.checkPc&&row.state==='offline'?undefined:'changed';
    if(!row.chat||!row.project)return 'changed';
    const peers=projectRows().filter(r=>r.name===b.name&&['idle','working','waiting'].includes(r.state)).map(r=>r.target).sort();
    if(b.display!==b.name+(peers.length>1?' #'+(peers.indexOf(b.target)+1):''))return 'changed';
    return row.state==='idle'?chat.retireReason(b.target):'busy';
  }
  return {expectDirectory,hasDirectory:()=>!!devices,selectedPc:()=>selectedPc,resumeList,pcState:id=>liveSample(id)?'Online':links.get(id)?.status??'Checking…',projects,projectReason,header,loading,windows,glyph,stale,staleWindows,computers,backToComputers,returnToPc,hasDraft:chat.hasDraft,hasParkedMedia:chat.hasParkedMedia,chatOpen:chat.opened,suspendChat:chat.suspend,closeChat:chat.close,dismiss(){chat.close();if(actions.open)actions.close();},render(next){
    const prior=JSON.stringify(rows.find(x=>x.id===startRow?.bot));
    const known=new Map(rows.filter(x=>keys.has(x)).map(x=>[x.id,keys.get(x)]));
    for(const x of next)if(x.pcId==='pc1'&&known.has(x.id))keys.set(x,known.get(x.id));
    rows=next;void preferences(next);
    if(editing&&!rows.some(x=>x.id===editing.id&&activeHome(x)))actions.close();
    if(JSON.stringify(rows.find(x=>x.id===startRow?.bot))!==prior)drawStart();draw();
  },start(row){startRow=row;drawStart();draw();},
  focusStart(){if(start.hidden)backToComputers();start.scrollIntoView({block:'nearest'});(get('open-started')??title).focus({preventScroll:true});}};
}
