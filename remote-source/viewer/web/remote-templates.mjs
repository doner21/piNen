// Access redirects belong to top-level navigation only. Never follow one
// with an API body or use a Location returned by a failed request.
let ended=false;
export function signIn(reason){
  if(ended)return;
  ended=true;
  document.dispatchEvent(new Event('pinen-access-ended'));
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  const app=document.querySelector('.app');app.inert=true;app.hidden=true;
  const panel=document.createElement('section'),title=document.createElement('h2'),button=document.createElement('button');
  panel.className='pr-bots signin';title.textContent=reason==='redirect'?'Your sign-in has expired.':'Access ended.';
  button.type='button';button.className='action primary';button.textContent='Sign in again';
  button.addEventListener('click',()=>location.reload());
  panel.append(title,button);document.body.append(panel);button.focus();
}
function request(path,options){
  return fetch(path,{...options,mode:'same-origin',credentials:'same-origin',redirect:'manual',cache:'no-store'});
}
export async function sessionFetch(path,options){
  if(ended)throw new Error('Access ended');
  return checked(await request(path,options),path,options);
}
function checked(res,path,options){
  // Scope a verified device-only refusal, never an Access redirect or a generic
  // Start denial. Keep the previous secondary inventory/chat exceptions.
  const denied=res.status===403&&res.headers.get('X-Pinen-Device-Denied');
  const scoped=options?.method==='POST'&&(
    path==='/newbot/window-chat'&&denied==='pc1'||
    path==='/newbot/inventory'&&/^\{"pc":"(?!pc1")[a-z0-9-]{1,64}"\}$/.test(options.body)||
    res.status===403&&/^\/newbot\/window-chat\?pc=(?!pc1$)[a-z0-9-]{1,64}$/.test(path)||
    denied&&['/newbot/inventory','/newbot/ready','/newbot/projects','/newbot/start','/newbot/start-status'].includes(path)&&
      /^\{"pc":"([a-z0-9-]{1,64})"[,}]/.exec(options.body)?.[1]===denied);
  if(res.type==='opaqueredirect'||!scoped&&(res.status===401||res.status===403))signIn(res.type==='opaqueredirect'?'redirect':'denied');
  if(ended)throw new Error('Access ended');
  return res;
}
export const hook=(root,name)=>root.querySelector(`[data-pr="${name}"]`);

// The async module and main share one module instance. No DOM or sign-in UI
// is touched before mount. Keep each raw response for this load only.
function earlyRead(path,options){
  if(document.hidden||document.prerendering||location.hash||
     document.querySelector('meta[name="pinen-bot-index"]')?.content!=='on')return;
  const controller=new AbortController(),{signal}=controller,started=performance.now();
  const discard=()=>{controller.abort();pending=undefined;clearTimeout(timer);};
  const timer=setTimeout(discard,7000);
  document.addEventListener('visibilitychange',discard,{signal});
  for(const event of ['pagehide','hashchange'])addEventListener(event,discard,{signal});
  let pending=request(path,{method:'POST',referrerPolicy:'origin',signal,...options});
  pending.catch(()=>{}); // adoption below handles failures; abandoned reads have no UI
  return owner=>{
    if(!pending||document.hidden||location.hash||ended||performance.now()-started>=7000){discard();return;}
    const response=pending.then(res=>checked(res,path,{...options,method:'POST'}));pending=undefined;clearTimeout(timer);
    document.removeEventListener('visibilitychange',discard);
    for(const event of ['pagehide','hashchange'])removeEventListener(event,discard);
    owner.addEventListener('abort',discard,{once:true});
    return {started,response};
  };
}
function templates(){
  const load=async path=>{
    const res=await fetch(path,{mode:'same-origin',credentials:'same-origin',redirect:'error'});
    if(!res.ok)throw new Error('Remote components unavailable');
    return new DOMParser().parseFromString(await res.text(),'text/html');
  };
  return Promise.all([load('/components.html'),load('/components-2.html').catch(()=>null)]);
}
const boot=typeof document!=='undefined'&&document.querySelector?.('script[async][src="/remote-templates.mjs"]');
let takeIndex=boot&&earlyRead('/bots',{headers:{'X-Pinen-Bot-Index':'1'}});
let takeWindows=takeIndex&&document.querySelector('meta[name="pinen-load-windows"]')?.content==='on'?
  earlyRead('/newbot/inventory',{headers:{'Content-Type':'application/json','X-Pinen-Original':'1','X-Pinen-Projects':'1'},body:JSON.stringify({pc:'pc1'})}):undefined;
let loading=boot?templates():undefined;
loading?.catch(()=>{});
export async function mountRemote(main) {
  const docs=loading??templates();loading=undefined;
  const [templateDoc,extra]=await docs;
  const clone=name=>{
    const tpl=templateDoc.getElementById(`pr-${name}`)??extra?.getElementById(`pr-${name}`);
    if(tpl?.localName!=='template' || tpl.content.childElementCount!==1)throw new Error('Remote component unavailable');
    return document.importNode(tpl.content.firstElementChild,true);
  };
  const initialIndex=takeIndex,initialWindows=takeWindows;takeIndex=takeWindows=undefined;
  return {clone,initialIndex,initialWindows,...chatSurface(main,clone),hasMedia:extra?.getElementById('pr-sent-turn')?.localName==='template'};
}

// Same header, conversation, activity and composer. Only the transport and
// authorized actions differ. A second surface cannot own assigned IDs.
export function chatSurface(root,clone,local=false){
  const header=clone('header'), thread=clone('conversation'), dock=clone('dock'), form=clone('composer-rest');
  const back=hook(header,'bots'),title=hook(header,'bot-name'),draft=hook(form,'draft');
  back.textContent='‹ Bots';back.classList.add('back-bots');
  draft.removeAttribute('maxlength');
  const activity=form.querySelector('#phone-activity');activity.className='turn-activity';
  dock.prepend(activity);
  if(local){
    header.querySelector('.conversation-options').remove();
    hook(header,'reconnect').remove();back.removeAttribute('aria-haspopup');back.removeAttribute('aria-controls');
    back.setAttribute('aria-label','Back to bots');back.autofocus=true;
    for(const part of [header,thread,dock,form]){
      for(const n of [part,...part.querySelectorAll('[id],[aria-controls]')]){
        if(n.id)n.id='window-'+n.id;
        if(n.hasAttribute('aria-controls'))n.setAttribute('aria-controls','window-'+n.getAttribute('aria-controls'));
      }
    }
    title.id='window-name';draft.disabled=true;hook(form,'attach').hidden=true;
    form.addEventListener('submit',event=>event.preventDefault());
  }else{
  hook(header,'bots').disabled=true;
  hook(header,'bot-name').textContent='Selected Pi window';
  hook(header,'notice').textContent='';
  header.querySelector('#dot').classList.replace('idle','offline');
  form.hidden=true;
  }
  dock.append(form);
  root.prepend(header,thread,dock);
  let timer,started,phase;
  function tick(){
    const text=`${phase}… · ${Math.floor((performance.now()-started)/1000)}s`;
    if(activity.textContent!==text)activity.textContent=text;
  }
  function progress(busy,thinking=false){
    if(!busy){clearInterval(timer);timer=undefined;activity.hidden=true;activity.textContent='';return;}
    phase=thinking?'Thinking':'Working';
    if(timer===undefined){started=performance.now();timer=setInterval(tick,1000);timer?.unref?.();}
    activity.hidden=false;tick();
  }
  return {header,thread,dock,form,progress};
}
