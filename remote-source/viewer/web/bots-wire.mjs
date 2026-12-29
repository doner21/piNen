import {exact,viewerKey,id} from './display.mjs';
import {botName,projectLabel,opaque} from './newbot-wire.mjs';
export const INVENTORY_HEADER='X-Pinen-Window-List';
export const INVENTORY_MS=12000;
// Every initial watch and reconnect first authenticates a catalog request.
// Charge the entire request to the signed-in page's elapsed budget. A slow
// or out-of-order sample cannot extend an earlier expiry. No device UTC.
let origin;
export function sampleRelay(response,started){
  const raw=response.headers.get('X-Pinen-Relay-Ms');
  if(!/^[1-9][0-9]{12,14}$/.test(raw)||!Number.isFinite(started)||started<0||started>performance.now())return false;
  const next=Number(raw)-started;
  origin=Math.max(origin??next,next);return true;
}
export const relayNow=()=>origin===undefined?Infinity:origin+performance.now();
// Charge the whole request and body read against the relay's remaining budget.
export function remainingMs(response,limit){
  const text=response.headers.get('X-Pinen-Remaining-Ms');
  return /^[1-9][0-9]{0,5}$/.test(text)&&Number(text)<=limit?Number(text):0;
}
// One idle tap, one real working edge on the same socket. Only local elapsed
// milliseconds leave the page. Hidden, late or interrupted samples are skipped.
export function screenMark(ws){
  if(!ws||ws.readyState!==1||document.hidden)return;
  const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
  let localMs,sendMs,done=false;
  requestAnimationFrame(()=>{if(!document.hidden)localMs=elapsed();});
  return {sent(){sendMs=elapsed();},working(current,started){
    if(done||current!==ws||sendMs===undefined)return;
    done=true;
    // Only window chat identifies a started edge vs ordinary state.
    // Managed chat omits the argument and retains the prior wire format.
    let edge;
    try{if(typeof started==='boolean')edge=elapsed();}catch{return;}
    requestAnimationFrame(()=>{
      const workingMs=elapsed();
      if(document.hidden||localMs===undefined||workingMs>30000||ws.readyState!==1||ws.bufferedAmount>65536)return;
      try{ws.send(JSON.stringify({t:'screen-ms',localMs,sendMs,workingMs,...(edge===undefined?{}:started?{pushMs:edge}:{readMs:edge})}));}catch{}
    });
  }};
}
export function windowList(data,now,pc='pc1'){
  if(!id(pc)||!exact(data,['pc','until','rows'])||data.pc!==pc||!Number.isSafeInteger(data.until)||
     data.until<=now||data.until>now+INVENTORY_MS||!Array.isArray(data.rows)||data.rows.length>1000)return false;
  const seen=new Set();
  for(const x of data.rows){
    const open=x?.chat===true&&['working','idle','waiting'].includes(x.state);
    if(pc!=='pc1'&&(x?.original!==undefined||x?.project!==undefined||x?.revision!==undefined||x?.checkPc!==undefined))return false;
    const extra=x?.type==='window'&&!x.original?(open&&x.project===true?['project']:x.state==='offline'&&opaque(x.revision)?['revision',...(x.checkPc===true?['checkPc']:[])]:[]):[];
    if(!exact(x,['target','name','folder','type','state',...extra,...(open?['chat']:[]),...(id(x?.original)?['original']:[])])||!viewerKey(x.target)||seen.has(x.target)||
       !botName(x.name)||!(x.folder===null||projectLabel(x.folder))||!['busy','duty','window'].includes(x.type)||
       !['idle','working','waiting','offline','unknown'].includes(x.state))return false;
    seen.add(x.target);
  }
  return true;
}
export const BOT_HOME_HEADER='X-Pinen-Bot-Home';
export const BOT_HOME_PATH='/internal-bot-home';
export const BOT_ICON_PATH='/bot-icon';
export const iconId=x=>typeof x==='string' && /^bi-[a-z-]{1,32}$/.test(x);
const natural=x=>Number.isSafeInteger(x)&&x>=0;
export const homeLine=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(x);
export function homeEntry(x){
  if(!exact(x,['at','exp','icon',...['preview','question','folder','type'].filter(k=>Object.hasOwn(x??{},k))])||
     !natural(x.at)||!natural(x.exp)||!iconId(x.icon)||x.at>x.exp*1000)return false;
  if(x.preview!==undefined&&!homeLine(x.preview,120))return false;
  if(x.folder!==undefined&&!projectLabel(x.folder))return false;
  if(x.type!==undefined&&!['window','duty','busy'].includes(x.type))return false;
  const q=x.question;
  return q===undefined||(exact(q,['text','at','until'])&&homeLine(q.text,320)&&natural(q.at)&&natural(q.until)&&q.until>q.at&&q.until<=x.exp*1000&&q.until-q.at<=600_000);
}
// The approved keyword scoring and the unsigned UTF-8 FNV-1a fallback.
export function pickIcon(name,purpose,override,map){
  if(Object.hasOwn(map,override))return override;
  const clean=value=>String(value??'').normalize('NFKC')
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu,'$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu,'$1 $2')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const label=clean(name),task=clean(purpose),has=(text,phrase)=>` ${text} `.includes(` ${phrase} `);
  let best=0,winners=[];
  for(const id of Object.keys(map).sort()){
    let score=0;
    for(const phrase of map[id]){
      if(label===phrase)return id;
      const length=phrase.split(' ').length;
      if(has(label,phrase))score+=3*length;
      if(has(task,phrase))score+=length;
    }
    if(score>best){best=score;winners=[];}
    if(score===best)winners.push(id);
  }
  let hash=2166136261;
  for(const byte of new TextEncoder().encode(label||String(name??'').normalize('NFKC').trim()))hash=Math.imul(hash^byte,16777619);
  return winners[(hash>>>0)%winners.length]??'bi-general';
}
