import {projectInput as lifecycleInput,projectRefusal,projectOffer} from './project-wire.mjs';
import {CHAT_PATH,CHAT_REQUEST_MAX,CHAT_MAX,CHAT_MEDIA_MAX,CHAT_MS,clipOne,sentAllowed,attachmentEnabled,chatInput,chatOutput,stopAction} from './window-chat-wire.mjs';
import { access } from './access.mjs';
import {pageAssigned} from './assignments.mjs';
import { frame, id, exact, startOwner } from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {manage} from './pc-management.mjs';
import { sameEpoch, lifeOwner, assignedBot, assignedPcPage, attachmentGrant, botAtPath, botGrant, configuredBots, devicePage, enabledPc, pcRegistry, questionGrant, registeredBot } from './bot-routing.mjs';
import { BOT_AFTER_HEADER, BOT_PAGE_SIZE, BOT_STATUS_HEADER, FIRST_PC_PAGE, OWNER_STEP_HEADER, botStatus, ownerVersion, resume } from './web/display.mjs';
import { PHONE_TEXT_FRAME, PHONE_PATH, phoneInput } from './phone-message.mjs';
import { ONE_SEND_FRAME, ONE_SEND_HEADER, ONE_FILE_FRAME, ONE_FILE_HEADER, needsOneFile } from './web/one-send-wire.mjs';
import { mediaId,MEDIA_HEADER } from './media-wire.mjs';
import { mediaRights,enabledMedia,mediaBit,mediaMask } from './media-admission.mjs';
import { QUESTION_CARD_HEADER } from './web/phone-question-wire.mjs';
import { stopInput } from './phone-stop.mjs';
import { handset, pushEnabled, PUSH_PATH, PUSH_SW, PUSH_BOUND } from './push-handset.mjs';

export const response = (code, body = null) => new Response(body, { status: code, headers: {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
} });
export const denied = () => response(403);
// Only after fresh owner verification, to distinguish local withdrawal from Access loss.
function deviceDenied(pc){const r=denied();r.headers.set('X-Pinen-Device-Denied',pc);return r;}
// Relay time never crosses into a comparison with a device clock. Keep the
// original body for older pages; current pages require the bounded lifetime.
function timedResponse(data){
  const result=jsonResponse(data);
  result.headers.set('X-Pinen-Remaining-Ms',String(Math.max(0,data.until-Date.now())));
  return result;
}
export const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data),{status,
  headers:{...Object.fromEntries(response(200).headers),'Content-Type':'application/json'}});
export const ws = (r) => r.headers.get('Upgrade')?.toLowerCase() === 'websocket';
import { NEWBOT_BODY, NEWBOT_ENABLED, PC_CATALOG, PC_CHANNEL, PC_PAGE_SIZE, PROJECT_OFFERS, projectInput, START_BOT, START_STATUS, startInput, startStatusInput, pcEntry } from './web/newbot-wire.mjs';

export const NEWBOT_PC = 'X-Pinen-Start-Pc';
export const pcRelay = (env, pc) => relay(env, `start:${pc}`);
export const WATCH_CONTEXT = 'X-Pinen-Watch';
export const MUTATION_BOT = 'X-Pinen-Mutation-Bot';
const DELETE_PATH = '/delete-conversation';
export const REVOKE_CONTROLS = '/revoke-controls';
export const RELAY_STATUS = 'https://relay.invalid/status';
const workerOrigin = (s) => typeof s === 'string' && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(s);
const viewerAlias = s => typeof s === 'string' && s.length <= 253 &&
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s) && !s.endsWith('.workers.dev');
const viewOrigin = (env,origin) => workerOrigin(env.VIEW_ORIGIN) && origin !== env.PUBLISH_ORIGIN &&
  (origin === env.VIEW_ORIGIN || (viewerAlias(env.VIEW_ALIAS) && origin === env.VIEW_ALIAS));
import {BOT_HOME_PATH,BOT_HOME_HEADER,BOT_ICON_PATH,INVENTORY_HEADER,windowList,homeEntry,iconId} from './web/bots-wire.mjs';
const audience = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
export const relay = (env, bot = env.BOT) => env.RELAY.get(env.RELAY.idFromName(bot));
const token = (r) => r.headers.get('Cf-Access-Jwt-Assertion');
const administer = (env, bot, path, data) => relay(env, bot).fetch(new Request(`https://relay.invalid${path}`, {
  method: 'POST', body: JSON.stringify(data), headers: { [MUTATION_BOT]: bot },
}));
// One owner-only policy read. Keep both legacy flags available even when the
// complete list is too large to inline. No keys or grants in the directory.
async function inventoryHints(env,headers,owner,user,last){
  const {success,results}=await env.DB.prepare(`SELECT p.id,p.name,r.can_chat,r.can_retire
    FROM pcs p JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1
    WHERE p.enabled=1 AND (p.id<>'pc2' OR ?=1)
    AND NOT EXISTS (SELECT 1 FROM pc_retirement z WHERE z.pc=p.id AND z.retired=1)
    ORDER BY p.id NOT IN ('pc1','pc2'),p.id LIMIT ?`).bind(Number(env.PINEN_PC2==='1'),last?PC_PAGE_SIZE+1:2).all();
  if(!success||!Array.isArray(results)||!owner())return;
  const rows=results.filter(({id,name})=>pcEntry({id,name}));
  if(rows.some(x=>x.id==='pc2'))headers.set('X-Pinen-PC2','1');
  if(lifeOwner(env,user.sub)&&rows.some(x=>x.id==='pc1'&&x.can_chat===1&&x.can_retire===1))
    headers.set('X-Pinen-Retired-List',String(user.exp));
  if(!last||rows.length!==results.length||rows.length>PC_PAGE_SIZE)return;
  const labels=rows.map(({id,name})=>({id,name})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const value=JSON.stringify(labels);
  if(value.length<=4096&&/^[ -~]+$/.test(value))headers.set('X-Pinen-Device-Labels',value);
}
async function readRelayStatus(env, route) {
  // No user input or credentials cross the binding. Expose only the enum;
  // an unavailable relay must not block the list of assigned bots.
  try {
    const res = await relay(env, route.id).fetch(new Request(RELAY_STATUS,
      route.pcId ? {headers:{[MUTATION_BOT]:route.id}} : undefined));
    const status = res.ok ? await res.text() : null;
    if (botStatus(status)) return status;
  } catch {}
}
async function readBotHome(env,route,user){
  try{
    const res=await administer(env,route.id,BOT_HOME_PATH,{sub:user.sub,exp:user.exp});
    const body=res.ok?frame(await smallBody(res,2048),2048):null;
    if(homeEntry(body)&&body.exp===user.exp)return body;
  }catch{/* No preview beats a failure of the whole list. */}
}
const changeHeader='X-Pinen-Changes';
// A transient overload or a disconnected host isn't evidence of a daily cap.
function dailyLimit(error){
  const message=String(error?.message??'').slice(0,512);
  return /\bdaily\b.{0,70}\b(limit|quota|budget)\b|\b(limit|quota|budget)\b.{0,70}\b(per day|daily|today)\b|\bexceeded.{0,50}free tier.{0,50}(requests today|daily)|\b(?:error|code)[: ]+1027\b/i.test(message);
}
async function quotaResponse(res){
  if(res.headers.get('cf-error-code')==='1027')return true;
  return dailyLimit(Error(await smallBody(res,1024).catch(()=>'')));
}
export function listFailure(error){
  const result=response(503);
  result.headers.set('X-Pinen-List-Failure',dailyLimit(error)?'daily':'service');return result;
}
export async function listChanges(env,routes,user){
  if(!routes.length)return [];
  const res=await relay(env,'list:changes:v1').fetch(new Request('https://relay.invalid/internal-list-changes',{
    method:'POST',body:JSON.stringify({ids:routes.map(b=>b.id)})}));
  if(!res.ok){
    throw Error(await quotaResponse(res)?'Daily quota reached':'Change index unavailable');
  }
  const revisions=frame(await smallBody(res,2048),2048);
  if(!Array.isArray(revisions)||revisions.length!==routes.length)throw Error('Change index invalid');
  return Promise.all(routes.map(async(b,i)=>{
    const stamp=revisions[i];if(stamp!=='initial'&&!opaque(stamp))throw Error('Change stamp invalid');
    // Never send raw revision state or a route to the browser. A match can
    // omit presentation data only, never skip membership/expiry checks.
    const value=JSON.stringify([user.sub,user.exp,b,questionGrant(env,b,user.sub),stamp]);
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  }));
}
async function readRich(env,route,user,onQuota){
  try{
    const res=await relay(env,route.id).fetch(new Request(`https://relay.invalid${BOT_HOME_PATH}`,{
      method:'POST',headers:{[MUTATION_BOT]:route.id,'X-Pinen-Include-Status':'1'},body:JSON.stringify({sub:user.sub,exp:user.exp})}));
    if(!res.ok){if(await quotaResponse(res))onQuota();return {};}
    const home=frame(await smallBody(res,2048),2048);
    if(!homeEntry(home)||home.exp!==user.exp)return {};
    const status=res.headers.get('X-Pinen-Home-Status');
    // Mixed deployment: a previous Publisher has no status header. Do not
    // double the fan-out or infer offline. Let the page show unknown.
    return botStatus(status)?{home,status}:{home};
  }catch(error){if(dailyLimit(error))onQuota();return {};}
}
// Optional phone timings on the first successful owner page. Fixed positions,
// unsigned integer milliseconds only. Never log the input or affect admission.
export function openTimings(value,total){
  if(!Number.isInteger(total)||total<0||total>60000||typeof value!=='string'||value.length>35)return;
  const fields=value.split(','),sample={};
  const keys=['openWatchMs','openLiveMs','openPostMs','openPageMs','openDataMs','openPreviewMs'];
  if(fields.length!==keys.length)return;
  let last=0;
  for(const [i,s] of fields.entries()){
    if(s==='-')continue;
    if(!/^(?:0|[1-9]\d{0,4})$/.test(s)||Number(s)<last||Number(s)>total)return;
    sample[keys[i]]=last=Number(s);
  }
  if(fields[0]!=='-'&&fields.slice(1,4).some(s=>s!=='-'))return;
  if(fields[5]!=='-'&&last!==total)return;
  return sample;
}
function listTimings(r){
  try{
    const choices=r.headers.get('X-Pinen-PC-Choice-Ms');
    const value=r.headers.get('X-Pinen-Screen-Ms')??'-,-,-,-';
    if(!value||value.length>23)return;
    const fields=value.split(','),sample={};
    if(fields.length!==4)return;
    const keys=['pageToListMs','tapToTextMs','tapToSendReadyMs','backToListMs'];
    for(const [i,s] of fields.entries()){
      if(s==='-')continue;
      if(!/^(?:0|[1-9]\d{0,4})$/.test(s)||Number(s)>60000)return;
      sample[keys[i]]=Number(s);
    }
    // Optional, independent of first usable bot. An earlier report may carry
    // only the choice; malformed choices never suppress valid bot timings.
    if(choices&&choices.length<=11){
      const pair=choices.split(',');
      if(pair.length===2&&pair.every(s=>s==='-'||(/^(?:0|[1-9]\d{0,4})$/.test(s)&&Number(s)<=60000))){
        if(pair[0]!=='-')sample.pageToPcChoiceMs=Number(pair[0]);
        if(pair[1]!=='-')sample.backToPcChoiceMs=Number(pair[1]);
      }
    }
    const boot=r.headers.get('X-Pinen-List-Boot-Ms');
    if(/^(?:0|[1-9]\d{0,4})$/.test(boot)&&Number(boot)<=sample.pageToListMs)sample.listBootMs=Number(boot);
    if(Object.keys(sample).length)console.log({...sample,...openTimings(r.headers.get('X-Pinen-Open-Ms'),sample.tapToTextMs)});
  }catch{}
}
async function smallBody(r, bound = 192) {
  if (!r.body) return null;
  const reader = r.body.getReader();
  const buf = new Uint8Array(bound);
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > buf.length) {
        await reader.cancel();
        return null;
      }
      buf.set(chunk.value, size);
      size += chunk.value.length;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, size));
  } finally { reader.releaseLock(); }
}
function upgradeRelay(env, bot, path, context, bindWatch = false, card = false, ownerSteps = false) {
  // Start a fresh upgrade through the private binding. Do not copy any input
  // headers (including client-supplied watch metadata) or use a POST body.
  const headers = new Headers({ Upgrade: 'websocket' });
  if (context?.retired) {
    const {retired,...rest}=context;
    headers.set('X-Pinen-Saved-Revision',retired);context=rest;
  }
  if (context) headers.set(WATCH_CONTEXT, JSON.stringify(context));
  if (bindWatch) headers.set(MUTATION_BOT, bot);
  if (card) headers.set(QUESTION_CARD_HEADER,'2');
  if (ownerSteps) headers.set(OWNER_STEP_HEADER,ownerSteps);
  return relay(env, bot).fetch(new Request(`https://relay.invalid/${path}`, { method: 'GET', headers }));
}

async function routeAtPath(env, bots, path, base) {
  const legacy = botAtPath(bots,path,base);
  if (legacy) return legacy;
  if (path.startsWith(`${base}/`)) return registeredBot(env,path.slice(base.length + 1),bots);
}

// Viewer authenticates the upgrade; individual frames go straight to the DO.
async function timedUpgrade(promise,start){
  const res=await promise;
  if(res.status===101)console.log({viewerUpgradeMs:Math.max(0,Math.round(performance.now()-start))});
  return res;
}
// Diagnostics never participate in authorization, forwarding or confirmation.
export function startPageSample(value){
  if(typeof value!=='string'||value.length>13||!/^\d{1,6},\d{1,6}$/.test(value))return;
  const [tapToRowMs,requestMs]=value.split(',').map(Number);
  if(tapToRowMs<=requestMs&&requestMs<=600000)return {tapToRowMs,requestMs};
}
import {peerOn,peerSettings} from './peer-policy.mjs';
export async function viewer(r, env, verify = access) {
  const entered=performance.now();
  try {
    const url = new URL(r.url);
    const bots = configuredBots(env);
    const primary = bots[0];
    const bot = primary?.id;
    if (!primary || !viewOrigin(env,url.origin)) return denied();
    const origin = r.headers.get('Origin');
    if (origin !== null && origin !== url.origin) return denied();
    // Access may return an expired-code message before there is a valid JWT.
    // Discard it; the clean navigation still goes through normal sign-in.
    if (r.method === 'GET' && url.pathname === '/' && !ws(r) &&
        url.searchParams.size === 1 && url.searchParams.has('__cf_access_message')) {
      const redirect = response(302);
      redirect.headers.set('Location', '/');
      return redirect;
    }
    if (['/assign', '/revoke'].includes(url.pathname)) {
      // Coordinator-only Access audience on both paths; this does not grant
      // access to a watch socket, label, asset, or retained record.
      if (r.method !== 'POST' || ws(r) || url.search || origin !== url.origin || r.headers.has(MUTATION_BOT) ||
          !audience(env.ADMIN_AUD) || !audience(env.ACCESS_AUD) || env.ADMIN_AUD === env.ACCESS_AUD ||
          !id(env.COORDINATOR_SUB)) return denied();
      const admin = await verify(token(r), env.ACCESS_ISSUER, env.ADMIN_AUD);
      if (!admin || admin.sub !== env.COORDINATOR_SUB) return denied();
      const raw = await smallBody(r);
      const data = frame(raw, 192);
      if (url.pathname === '/assign') {
        // Only one explicit verified-subject ID, no policy or bot supplied by
        // the client. The grammar also rejects ambiguous duplicate keys.
        if (!exact(data, ['id']) || !id(data.id) || !/^[\t\r\n ]*\{[\t\r\n ]*"id"[\t\r\n ]*:[\t\r\n ]*"[a-z0-9-]+"[\t\r\n ]*\}[\t\r\n ]*$/.test(raw)) return denied();
      } else if (!exact(data, ['role', 'id']) || !['viewer', 'publisher'].includes(data.role) || !id(data.id)) return denied();
      // Route and bind the mutation using the same validated configuration value.
      return await administer(env, bot, url.pathname, data);
    }
    const user = await verify(token(r), env.ACCESS_ISSUER, env.ACCESS_AUD);
    if (!id(user?.sub)) return denied();
    const allowed = route => assignedBot(env.DB, user.sub, route);
    const legacyCatalog = async () => (await Promise.all(bots.map(async route => await allowed(route) ? route : null))).filter(Boolean);
    const pcPage = (after,limit) => pcRegistry(env) ? assignedPcPage(env,user.sub,after,limit,bots) : [];
    const grant = (route, action) => botGrant(env, route, user.sub, action);
    const fresh = () => Number.isSafeInteger(user.exp) && user.exp > Math.floor(Date.now() / 1000);
    const canStart = () => startOwner(env,user.sub) && fresh();
    const homeOwner=()=>env.PINEN_BOTS_HOME==='1' && canStart();
    const inventoryOwner=()=>homeOwner()&&env.PINEN_BOTS_DISCOVERY==='1'&&env.NEWBOT_CONTROLS_PC==='pc1'&&!r.signal.aborted;
    const projectOwner=()=>inventoryOwner()&&env.PINEN_PROJECT_RETIRE==='1'&&env.PINEN_WINDOW_CHAT==='1'&&lifeOwner(env,user.sub);
    if(url.pathname==='/bots/peer-settings'){
      if(!inventoryOwner()||!peerOn(env,user.sub)||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||
         r.headers.get('Content-Type')!=='application/json'||[MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)))return denied();
      const raw=await smallBody(r,98304),data=frame(raw,98304);
      if(!data||JSON.stringify(data)!==raw)return denied();
      const out=await peerSettings(env,user,data,inventoryOwner,async(pc,row)=>{
        const result=await pcRelay(env,pc).fetch(new Request('https://relay.invalid/internal-pc-peer',{
          method:'POST',headers:{[NEWBOT_PC]:pc},body:JSON.stringify({sub:user.sub,exp:user.exp,tag:row.tag})}));
        return result.ok?frame(await result.text(),384000):null;
      });
      return out&&inventoryOwner()?jsonResponse(out,out.conflict?409:200):denied();
    }
    if(url.pathname==='/bots/manage-pcs'){
      if(!inventoryOwner()||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||r.headers.get('Content-Type')!=='application/json'||
         [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)))return denied();
      const raw=await smallBody(r,384),data=frame(raw,384);
      if(!data||JSON.stringify(data)!==raw)return denied();
      const out=await manage(env,user,data,inventoryOwner);
      if(!out||!inventoryOwner())return denied();
      if(out.changed){
        // An eager disconnect is not the authority: policy + revision also
        // fence every existing peer if this notification is lost or delayed.
        try{await pcRelay(env,data.pc).fetch(new Request('https://relay.invalid/internal-pc-recheck',{
          method:'POST',headers:{[NEWBOT_PC]:data.pc}}));}catch{}
      }
      if(!inventoryOwner())return denied();
      const result=jsonResponse(out,out.conflict?409:200);
      if(peerOn(env,user.sub))result.headers.set('X-Pinen-Peer-Settings','1');
      return result;
    }
    if(url.pathname==='/bots/project'){
      if(!projectOwner()||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||r.headers.get('Content-Type')!=='application/json'||
        [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)))return denied();
      const d=frame(await smallBody(r,384),384);
      if(!exact(d,['t','input'])||!lifecycleInput(d.t==='project-revive'?'project-close':d.t,d.input)||d.t==='project-revive'&&d.input.discard)return denied();
      const device=await enabledPc(env,'pc1','retire');if(!device||!projectOwner())return denied();
      const result=await pcRelay(env,'pc1').fetch(new Request('https://relay.invalid/internal-pc-project',{
        method:'POST',headers:{[NEWBOT_PC]:'pc1'},body:JSON.stringify({...d,sub:user.sub,exp:user.exp})}));
      if(!projectOwner()||(await enabledPc(env,'pc1','retire'))?.spki!==device.spki||!projectOwner())return denied();
      if(result.status!==200)return response([409,429].includes(result.status)?result.status:503);
      const x=frame(await smallBody(result,384),384);
      const valid=projectRefusal(x)||x?.target===d.input.target&&(d.t==='project-check'?projectOffer(x):
        x.revision===d.input.revision&&(d.t==='project-close'?exact(x,['target','revision','closed'])&&x.closed===true:
        exact(x,['target','revision','successor'])&&lifecycleInput('project-check',{target:x.successor})&&x.successor!==x.target));
      if(!valid||!projectOwner())return response(503);
      return jsonResponse(x);
    }
    // Old pages keep their exact PC1 endpoint. No other query, duplicate
    // parameter, caller-supplied internal header or device fallback.
    const requested=url.search.slice(4);
    const chatPc=!url.search?'pc1':url.search.startsWith('?pc=')&&id(requested)&&requested!=='pc1'?requested:null;
    if(url.pathname==='/newbot/window-live'){
      const pc=chatPc;
      if(!pc||!inventoryOwner()||env.PINEN_WINDOW_CHAT!=='1'||r.method!=='GET'||origin!==url.origin||!ws(r)||
          [MUTATION_BOT,NEWBOT_PC,'Content-Encoding','Sec-WebSocket-Protocol'].some(h=>r.headers.has(h))||
          !await enabledPc(env,pc,'chat')||!inventoryOwner())return denied();
      return timedUpgrade(pcRelay(env,pc).fetch(new Request('https://relay.invalid/newbot/window-live',{
        headers:{Upgrade:'websocket',[NEWBOT_PC]:pc,'X-Pinen-Window-Scope':JSON.stringify({sub:user.sub,exp:user.exp})}})),entered);
    }
    if(url.pathname===CHAT_PATH){
      const allowed=()=>!!chatPc&&inventoryOwner()&&env.PINEN_WINDOW_CHAT==='1';
      if(!allowed()||r.method!=='POST'||origin!==url.origin||ws(r)||r.headers.get('Content-Type')!=='application/json'||
         [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)))return denied();
      const one=r.headers.get(ONE_SEND_HEADER),file=r.headers.get(ONE_FILE_HEADER);
      const enabled=kind=>allowed()&&attachmentEnabled(env,kind);
      if(one!==null&&(one!=='1'||(!enabled('image')&&!enabled('file'))))return denied();
      if(file!==null&&(file!=='1'||one!=='1'||!enabled('file')))return denied();
      const header=r.headers.get(MEDIA_HEADER),bit=mediaMask(header);
      if(header!==null&&(one||file||![1,2].includes(bit)||!(enabledMedia(env)&bit)))return denied();
      const max=bit?CHAT_MEDIA_MAX:file?ONE_FILE_FRAME:one?ONE_SEND_FRAME:CHAT_REQUEST_MAX;
      const input=frame(await smallBody(r,max),max);
      if(!chatInput(input)||input.follow||!allowed()||input.media?.t==='media-sent'&&!sentAllowed(env,enabledMedia(env),input.media.kind)||input.answer&&(env.NEWBOT_QUESTIONS!=='1'||r.headers.get('X-Pinen-Window-Features')!=='1')||bit!==mediaBit(input.direction)||(one?!enabled(input.attachment?.kind):input.attachment!==undefined)||
        needsOneFile(input.attachment)!==(file==='1'))return denied();
      const pc=chatPc;
      const stop=stopAction(input);
      // Compatibility never takes precedence over authorization or the device fence.
      const authorized=()=>allowed()&&(!stop||(pc==='pc1'&&r.headers.get('X-Pinen-Discovered-Stop')==='1'&&startOwner(env,user.sub)));
      const stopOff=()=>stop&&env.PINEN_DISCOVERED_STOP!=='1';
      if(!authorized())return denied();
      const device=await enabledPc(env,pc,'chat');
      if(!authorized())return denied();
      if(!device)return deviceDenied(pc);
      if(stopOff())return response(426);
      const recheck=current=>{
        if(!authorized())return denied();
        if(current?.spki!==device.spki||!sameEpoch(current,device))return deviceDenied(pc);
      };
      const result=await pcRelay(env,pc).fetch(new Request('https://relay.invalid'+CHAT_PATH,{method:'POST',
        headers:{[NEWBOT_PC]:pc},body:JSON.stringify({sub:user.sub,exp:user.exp,input})}));
      const refusal=recheck(await enabledPc(env,pc,'chat'));
      if(refusal)return refusal;
      const unavailable=stopOff();
      if(result.status!==200){
        if(unavailable||stop&&[403,426].includes(result.status))return response(426);
        return response([403,409,424,429].includes(result.status)?result.status:503);
      }
      const limit=bit?CHAT_MEDIA_MAX:CHAT_MAX;
      const x=frame(await smallBody(result,limit),limit);
      if(!exact(x,['until','output'])||!Number.isSafeInteger(x.until)||x.until>Math.min(user.exp*1000,Date.now()+CHAT_MS)||
        !chatOutput(x.output,input)||x.until<=0||!authorized())return denied();
      if(stop){
        const refusal=recheck(await enabledPc(env,pc,'chat'));
        if(refusal)return refusal;
      }
      if(x.until<=Date.now())return response(503);
      if(unavailable||stopOff())return response(426);
      const modern=r.headers.get('X-Pinen-Window-Features')==='1';
      const output=clipOne(env,x.output,modern?enabledMedia(env):0,modern,modern&&r.headers.get('X-Pinen-Window-Steps')==='1',r.headers.get('X-Pinen-Sent')==='1');
      if(output.stream?.offer?.wide&&r.headers.get('X-Pinen-Wide')!=='1')delete output.stream.offer.wide;
      if(!modern&&output.one){const {one,...legacy}=output;return timedResponse({until:x.until,output:legacy});}
      return timedResponse({until:x.until,output});
    }
    if(url.pathname.startsWith('/bots/retire-check/')||url.pathname.startsWith('/bots/retire/')){
      const commit=url.pathname.startsWith('/bots/retire/');
      const bot=url.pathname.slice((commit?'/bots/retire/':'/bots/retire-check/').length);
      const eligible=()=>inventoryOwner()&&lifeOwner(env,user.sub);
      if(!eligible()||!id(bot)||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||
         [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h))||r.headers.get('Content-Type')!=='application/json')return denied();
      const body=frame(await smallBody(r,192),192);
      if(commit?(!exact(body,['revision','confirm'])||body.confirm!==bot||!opaque(body.revision)):!exact(body,[]))return denied();
      const authorized=async()=>{
        const b=await registeredBot(env,bot,bots);
        return b?.retire&&b.pcId==='pc1'&&b.enabled&&!b.retired&&b.confirmed&&b.owner===user.sub&&grant(b,'send')&&grant(b,'stop')&&
          await allowed(b)&&eligible();
      };
      if(!await authorized())return denied();
      const refused=async r=>{
        const out=response([403,429].includes(r.status)||commit&&r.status===409?r.status:503);
        const header='X-Pinen-Retire-Notice',hint=r.headers.get(header);
        if(r.status===503&&['match','schedule','busy','history','guard','process','expired','changed'].includes(hint)&&
           user.exp*1000>Date.now()&&await authorized()&&user.exp*1000>Date.now())out.headers.set(header,hint);
        return out;
      };
      if(commit){
        const done=await administer(env,bot,'/internal-retire',{...body,sub:user.sub,exp:user.exp});
        if(done.status!==204)return refused(done);
        const b=await registeredBot(env,bot,bots);
        return eligible()&&b?.retired===body.revision&&b.enabled&&b.pcId==='pc1'&&b.owner===user.sub&&await allowed(b)&&eligible()?response(204):denied();
      }
      const result=await administer(env,bot,'/internal-retire-check',{sub:user.sub,exp:user.exp});
      if(result.status!==200)return refused(result);
      const x=frame(await smallBody(result,192),192);
      if(!exact(x,['revision','until'])||!opaque(x.revision)||!Number.isSafeInteger(x.until)||!await authorized()||
         x.until<=Date.now()||x.until>Math.min(user.exp*1000,Date.now()+7500))return denied();
      return jsonResponse(x);
    }
    const revive=url.pathname.startsWith('/bots/revive/'),observing=url.pathname.startsWith('/bots/revived/');
    if(url.pathname==='/bots/retired'||url.pathname.startsWith('/bots/archive/')||revive||observing){
      const eligible=()=>inventoryOwner()&&lifeOwner(env,user.sub);
      if(!eligible()||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||
         [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h))||r.headers.get('Content-Type')!=='application/json')return denied();
      const x=frame(await smallBody(r,256),256);
      if(url.pathname==='/bots/retired'){
        if(!exact(x,['after'])||!(x.after===null||id(x.after)))return denied();
        const page=await assignedPcPage(env,user.sub,x.after??'',BOT_PAGE_SIZE+1,bots,true);
        const rows=page.slice(0,BOT_PAGE_SIZE).map(b=>({id:b.id,name:b.labels.bot,pc:b.labels.pc,pcId:b.pcId,revision:b.retired}));
        if(!eligible())return denied();
        return jsonResponse({rows,next:page.length>rows.length?rows.at(-1).id:null});
      }
      // Activation retains the prior retired revision. Observe only this
      // exact transaction; a missing retired row or a live name proves nothing.
      if(observing){
        const bot=url.pathname.slice('/bots/revived/'.length);
        if(!id(bot)||!exact(x,['revision'])||!opaque(x.revision))return denied();
        const live=await registeredBot(env,bot,bots);
        if(live?.retired===x.revision&&live.retire&&live.pcId==='pc1'&&live.enabled&&live.confirmed&&
           live.owner===user.sub&&await allowed(live)&&eligible())return response(409);
        if(!live?.retire||live.pcId!=='pc1'||!live.enabled||!live.confirmed||live.retired||live.owner!==user.sub||
           !grant(live,'send')||!grant(live,'stop')||!await allowed(live)||!eligible())return denied();
        const done=await env.DB.prepare(`SELECT 1 AS ok FROM bot_lifecycle
          WHERE bot=? AND owner=? AND pc='pc1' AND phase='active' AND revision=?`)
          .bind(bot,user.sub,x.revision).first();
        return done?.ok===1&&eligible()&&await allowed(live)&&eligible()?response(204):denied();
      }
      const bot=url.pathname.slice((revive?'/bots/revive/':'/bots/archive/').length);
      if(!exact(x,['revision','confirm'])||!opaque(x.revision)||x.confirm!==bot||!id(bot))return denied();
      const route=await registeredBot(env,bot,bots);
      if(route?.retired!==x.revision||route.pcId!=='pc1'||!route.enabled||route.owner!==user.sub||!await allowed(route)||!eligible())return denied();
      if(revive){
        const result=await administer(env,bot,'/internal-revive',{...x,sub:user.sub,exp:user.exp});
        if(result.status!==204)return response([403,409,429].includes(result.status)?result.status:503);
        const live=await registeredBot(env,bot,bots);
        return live?.pcId==='pc1'&&live.enabled&&!live.retired&&live.confirmed&&live.owner===user.sub&&grant(live,'send')&&
          grant(live,'stop')&&await allowed(live)&&eligible()?response(204):denied();
      }
      const result=await administer(env,bot,'/internal-archive',{...x,sub:user.sub,exp:user.exp});
      return eligible()&&result.status===204?response(204):denied();
    }
    if(url.pathname==='/newbot/inventory'){
      const eligible=inventoryOwner;
      if(!eligible()||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||
        [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h))||r.headers.get('Content-Type')!=='application/json')return denied();
      const data=frame(await smallBody(r,96),96);
      if(!exact(data,['pc'])||!id(data.pc))return denied();
      const device=await enabledPc(env,data.pc);
      if(!eligible())return denied();
      if(!device)return deviceDenied(data.pc);
      let result;
      try{result=await pcRelay(env,data.pc).fetch(new Request('https://relay.invalid/newbot/inventory',{
        method:'POST',headers:{[NEWBOT_PC]:data.pc},body:JSON.stringify({sub:user.sub,exp:user.exp})}));}
      catch(error){return eligible()?listFailure(error):denied();}
      const policy=await enabledPc(env,data.pc);
      if(!eligible())return denied();
      if(policy?.spki!==device.spki||!sameEpoch(policy,device))return deviceDenied(data.pc);
      if(result.status!==200){
        if(await quotaResponse(result))return eligible()?listFailure(Error('Daily quota reached')):denied();
        const miss=response(result.status===429?429:503);
        if(result.status===503&&result.headers.get('X-Pinen-PC-Offline')===data.pc)miss.headers.set('X-Pinen-PC-Offline',data.pc);
        return miss;
      }
      const out=frame(await smallBody(result,384000),384000);
      const received=Date.now();
      // Validate the payload even when its read lease ran out in transit.
      if(!Number.isSafeInteger(out?.until)||out.until<=0||out.until>user.exp*1000||
         !windowList(out,Math.min(received,out.until-1),data.pc)||!eligible())return denied();
      if(out.until<=Date.now())return response(503);
      const join=policy.retire&&env.PINEN_WINDOW_CHAT==='1'&&lifeOwner(env,user.sub)&&r.headers.get('X-Pinen-Original')==='1';
      const projects=policy.retire&&projectOwner()&&r.headers.get('X-Pinen-Projects')==='1';
      const bits=result.headers.get('X-Pinen-Window-Push');
      const push=bits&&bits.length===out.rows.length&&/^[01]+$/.test(bits)?
        new Set(out.rows.filter((row,i)=>row.chat&&bits[i]==='1').map(row=>row.target)):null;
      if(!projects)out.rows=out.rows.filter(row=>!row.revision);
      for(const row of out.rows){
        if(!projects)delete row.project;
        if(!join)delete row.original;
        if(!policy.chat||env.PINEN_WINDOW_CHAT!=='1')delete row.chat;
      }
      const timed=timedResponse(out);
      if(policy.chat&&env.PINEN_WINDOW_CHAT==='1'){
        timed.headers.set('X-Pinen-Window-Live','1');
        if(push&&out.rows.length)timed.headers.set('X-Pinen-Window-Push',out.rows.map(row=>push.has(row.target)?'1':'0').join(''));
      }
      return timed;
    }
    if(url.pathname.startsWith(`${BOT_ICON_PATH}/`)){
      if(!homeOwner()||r.method!=='POST'||origin!==url.origin||url.search||ws(r)||r.signal.aborted||
         [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h))||r.headers.get('Content-Type')!=='application/json')return denied();
      const route=await routeAtPath(env,bots,url.pathname,BOT_ICON_PATH);
      const data=frame(await smallBody(r,96),96);
      if(!exact(data,['icon'])||!iconId(data.icon)||!await allowed(route)||!homeOwner()||r.signal.aborted)return denied();
      return await administer(env,route.id,BOT_ICON_PATH,{sub:user.sub,exp:user.exp,icon:data.icon});
    }
    if (url.pathname === PUSH_PATH) {
      if (!canStart() || origin !== url.origin || r.method !== 'POST' || ws(r) || url.search || r.signal.aborted ||
          [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const data = frame(await smallBody(r,PUSH_BOUND),PUSH_BOUND);
      const answer = await handset(env,user.sub,data,()=>fresh() && !r.signal.aborted);
      return answer ? jsonResponse(answer) : denied();
    }
    if (url.pathname === PUSH_SW && !canStart()) return denied();
    if ([PC_CATALOG,PROJECT_OFFERS,START_BOT,START_STATUS,'/newbot/ready'].includes(url.pathname)) {
      if (!canStart() || origin !== url.origin || r.method !== 'POST' || ws(r) || url.search ||
          r.signal.aborted || [NEWBOT_PC,MUTATION_BOT,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const max = url.pathname === START_STATUS ? 256 : NEWBOT_BODY;
      const data = frame(await smallBody(r,max),max);
      if (!fresh() || r.signal.aborted) return denied();
      if(url.pathname==='/newbot/ready'){
        if(!projectInput(data)||!homeOwner())return denied();
        const device=await enabledPc(env,data.pc);
        if(!fresh())return denied();
        if(!device)return deviceDenied(data.pc);
        const result=await pcRelay(env,data.pc).fetch(new Request('https://relay.invalid/internal-start-ready',{
          method:'POST',headers:{[NEWBOT_PC]:data.pc},body:JSON.stringify({sub:user.sub,exp:user.exp})}));
        if(result.status!==200)return response(503);
        const value=frame(await smallBody(result,96),96),policy=await enabledPc(env,data.pc);
        if(!fresh()||r.signal.aborted)return denied();
        if(policy?.spki!==device.spki||!sameEpoch(policy,device))return deviceDenied(data.pc);
        if(!exact(value,['state'])||!['offline','unavailable','chat','existing','both'].includes(value.state)||
           (value.state==='chat'&&!policy.chat)||(['existing','both'].includes(value.state)&&!policy.start))return response(503);
        return jsonResponse({pc:data.pc,state:value.state});
      }
      if (url.pathname === PC_CATALOG) {
        if (!exact(data,['after']) || (data.after !== null && !id(data.after))) return denied();
        const modern=r.headers.get('X-Pinen-Devices')==='1'&&homeOwner();
        const results=await devicePage(env,data.after??'',PC_PAGE_SIZE+1,modern);
        if(!fresh()||r.signal.aborted||!results.every(({id,name})=>pcEntry({id,name})))return response(503);
        const pcs = results.slice(0,PC_PAGE_SIZE);
        return jsonResponse({pcs,after:results.length > PC_PAGE_SIZE ? pcs.at(-1).id : null,...(modern?{devices:1}:{})});
      }
      if (!(url.pathname === START_STATUS ? startStatusInput(data) : url.pathname === START_BOT ? startInput(data) : projectInput(data))) return denied();
      const device=await enabledPc(env,data.pc,'start');
      if(!fresh()||r.signal.aborted)return denied();
      if(!device)return deviceDenied(data.pc);
      if(url.pathname===START_BOT)try{
        const sample=startPageSample(r.headers.get('X-Pinen-Start-Ms'));
        if(sample)console.log(sample);
      }catch{}
      try {
        const wantsRow=url.pathname!==START_STATUS && r.headers.get('X-Pinen-Start-Row')==='1';
        const after=wantsRow?r.headers.get('X-Pinen-After-Start'):null;
        const forwarded=await pcRelay(env,data.pc).fetch(new Request(`https://relay.invalid${url.pathname}`,{method:'POST',
          headers:{[NEWBOT_PC]:data.pc,...(wantsRow?{'X-Pinen-Start-Row':'1'}:{}),...(opaque(after)?{'X-Pinen-After-Start':after}:{})},
          body:JSON.stringify({sub:user.sub,exp:user.exp,data})}));
        const current=await enabledPc(env,data.pc,'start');
        if(!fresh()||r.signal.aborted)return denied();
        if(current?.spki!==device.spki||!sameEpoch(current,device))return url.pathname===START_BOT?response(504):deviceDenied(data.pc);
        return forwarded;
      } catch { return response(url.pathname === START_BOT ? 504 : 503); }
    }
    if (url.pathname === REVOKE_CONTROLS || url.pathname.startsWith(`${REVOKE_CONTROLS}/`)) {
      const botId=url.pathname.slice(REVOKE_CONTROLS.length+1);
      if (!canStart() || !id(botId) || origin!==url.origin || r.method!=='POST' || ws(r) || url.search || r.signal.aborted ||
          [NEWBOT_PC,MUTATION_BOT,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          r.headers.get('X-Pinen-Revoke-Controls')!==botId || (r.body !== null && (await smallBody(r,0))!=='')) return denied();
      const route=await registeredBot(env,botId,bots);
      if (route?.retired || route?.owner!==user.sub || route.confirmed!==true || !await allowed(route) || r.signal.aborted || !fresh()) return denied();
      return await administer(env,botId,REVOKE_CONTROLS,{sub:user.sub,exp:user.exp});
    }
    const deletion = await routeAtPath(env, bots, url.pathname, DELETE_PATH);
    const phoneBot = await routeAtPath(env, bots, url.pathname, PHONE_PATH);
    if (deletion || phoneBot) {
      const route = deletion ?? phoneBot;
      if (r.method !== 'POST' || ws(r) || url.search || origin !== url.origin || r.signal.aborted || !fresh() ||
          r.headers.has(MUTATION_BOT) || r.headers.has('Content-Encoding') || !(await allowed(route))) return denied();
      if (deletion) {
        if (!grant(route,'delete') || (r.body !== null && (await smallBody(r, 0)) !== '') || r.signal.aborted || !fresh()) return denied();
        return await administer(env, route.id, DELETE_PATH, { sub:user.sub, exp:user.exp });
      }
      if ((!grant(route,'send') && !grant(route,'stop')) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const one=r.headers.get(ONE_SEND_HEADER);
      const enabled=kind=>env.PINEN_ONE_SEND==='1' && attachmentGrant(env,route,user.sub,kind==='image');
      if(one!==null && (one!=='1' || (!enabled('image') && !enabled('file'))))return denied();
      const file=r.headers.get(ONE_FILE_HEADER);
      if(file!==null && (file!=='1' || one!=='1' || !enabled('file')))return denied();
      const max=file ? ONE_FILE_FRAME : one ? ONE_SEND_FRAME : PHONE_TEXT_FRAME;
      const data = frame(await smallBody(r,max),max);
      if(one ? !data?.attachment || !enabled(data.attachment.kind) : data?.attachment !== undefined)return denied();
      if(needsOneFile(data?.attachment)!==(file==='1'))return denied();
      const action = stopInput(data) ? 'stop' : phoneInput(data) ? 'send' : null;
      if (!action || !grant(route, action) || r.signal.aborted || !fresh()) return denied();
      return await administer(env, route.id, PHONE_PATH, { sub:user.sub, exp:user.exp, message:data });
    }
    const watchBot = await routeAtPath(env, bots, url.pathname, '/watch');
    if (watchBot && r.method === 'GET' && ws(r) && origin === url.origin) {
      if (!(await allowed(watchBot))) return denied();
      let cursor = null;
      const params = new URLSearchParams(url.search);
      if(watchBot.retired){
        if(params.size!==1||params.get('retired')!==watchBot.retired||!fresh())return denied();
        return upgradeRelay(env,watchBot.id,'watch',{sub:user.sub,exp:user.exp,cursor:null,deleteBot:null,retired:watchBot.retired},true);
      }
      const readableSteps=params.getAll('details').length===1 && ownerVersion(params.get('details'));
      if(readableSteps)params.delete('details');
      const composer = params.get('composer') === '2' && params.getAll('composer').length === 1;
      if (composer) params.delete('composer');
      const instant=composer&&params.get('instant')==='1'&&params.getAll('instant').length===1;
      if(instant)params.delete('instant');
      const questionVersion=composer && params.getAll('questions').length===1 ? params.get('questions') : null;
      const questions=(questionVersion==='1' || questionVersion==='2') && questionGrant(env,watchBot,user.sub);
      if (questionVersion==='1' || questionVersion==='2') params.delete('questions');
      const attachments = composer && params.get('attachments') === '1' && params.getAll('attachments').length === 1;
      if (attachments) params.delete('attachments');
      const photos=composer && params.get('photos')==='1' && params.getAll('photos').length===1;
      if (photos) params.delete('photos');
      const mediaTab=params.getAll('media').length===1 && params.get('media');
      if(mediaId(mediaTab))params.delete('media');
      if (params.size) {
        const number = (key) => /^(0|[1-9][0-9]{0,15})$/.test(params.get(key)) ? Number(params.get(key)) : NaN;
        cursor = { view: params.get('view'), base: number('base'), after: number('after') };
        if (params.size !== 3 || !resume(cursor)) return denied();
      }
      const phone = grant(watchBot,'send');
      const stop = composer && watchBot.kind === 'managed' && grant(watchBot,'stop');
      return timedUpgrade(upgradeRelay(env, watchBot.id, 'watch', { sub:user.sub, exp:user.exp, cursor,
        deleteBot:grant(watchBot,'delete') ? watchBot.id : null,
        ...(phone ? {phone:true} : {}), ...(stop ? {stop:true} : {}),
        ...(composer && (phone || stop) ? {composer:true} : {}),...(instant&&phone?{instant:true}:{}),
        ...(composer && mediaId(mediaTab) && mediaRights(env,watchBot,user.sub) ? {mediaTab,mediaMode:mediaRights(env,watchBot,user.sub)} : {}),
        ...(questions ? {questions:true} : {}),
        ...(attachments && attachmentGrant(env,watchBot,user.sub) ? {attachments:true} : {}),
        ...(photos && attachmentGrant(env,watchBot,user.sub,true) ? {photos:true} : {}) }, watchBot.kind === 'managed',
        questions && questionVersion==='2',user.sub===env.NEWBOT_OWNER_SUB && readableSteps),entered);
    }
    if (url.pathname === '/bots' && r.method === 'POST' && origin === url.origin && !url.search && !ws(r)) {
      const withStatus=r.headers.get(BOT_STATUS_HEADER), withHome=r.headers.get(BOT_HOME_HEADER);
      if((withHome!==null&&withHome!=='1')||(withStatus !== null && withStatus !== '1') || (r.body !== null && (await smallBody(r, 0)) !== '')) return denied();
      const after = r.headers.get(BOT_AFTER_HEADER);
      if (after !== null && (!pcRegistry(env) || (after !== FIRST_PC_PAGE && !id(after)))) return denied();
      // Opt-in first paint only. No status, preview, chat authority or new grants.
      const lite=r.headers.get('X-Pinen-Bot-Index');
      if(lite!==null&&(lite!=='1'||withStatus!==null||withHome!==null||!fresh()||r.signal.aborted))return denied();
      const richHint=r.headers.get('X-Pinen-Bot-Rich');
      if(richHint!==null&&(richHint!=='1'||withStatus!=='1'||withHome!=='1'||lite!==null||!fresh()||r.signal.aborted))return denied();
      const rich=richHint==='1'&&homeOwner();
      const start=after===FIRST_PC_PAGE?'':after??'';
      let routes, next;
      try {
        let pcs,room;
        if(lite==='1'||rich){
          // One bounded lookahead, using the identical assignment and lifecycle predicates.
          [routes,pcs]=await Promise.all([after===null?legacyCatalog():[],pcPage(start,33)]);
          if(!fresh()||r.signal.aborted)return denied();
          room=32-routes.length;
        }else{
          routes = after === null ? await legacyCatalog() : [];
          room = BOT_PAGE_SIZE - routes.length;
          pcs = await pcPage(after === FIRST_PC_PAGE ? '' : after ?? '',room + 1);
        }
        if (pcs.length > room) next = room ? pcs[room - 1].id : FIRST_PC_PAGE;
        routes.push(...pcs.slice(0,room));
      } catch { return response(503); } // A failed assignment lookup is not a denial.
      if (!routes.length && after === null && !canStart()) return denied();
      let stamps,known,matched,quota=false;
      if(rich&&r.headers.has(changeHeader)){
        const raw=r.headers.get(changeHeader);
        if(raw.length>2+32*65||!/^v1(?:,[0-9a-f]{64}){0,32}$/.test(raw))return denied();
        known=new Set(raw.split(',').slice(1));
        try{stamps=await listChanges(env,routes,user);}
        catch(error){return homeOwner()&&!r.signal.aborted?listFailure(error):denied();}
      }
      let rows = await Promise.all(routes.map(async (route,i) => {
        const {id,labels,pcId} = route;
        if(rich){
          const detail=homeOwner()&&!r.signal.aborted&&!(known&&known.has(stamps[i]))?await readRich(env,route,user,()=>{quota=true;}):{};
          return {id,name:labels.bot,pc:labels.pc,...(pcId?{pcId}:{}),...detail};
        }
        const [status,home]=await Promise.all([withStatus==='1'?readRelayStatus(env,route):undefined,
          withHome==='1'&&homeOwner()?readBotHome(env,route,user):undefined]);
        return {id,name:labels.bot,pc:labels.pc,...(pcId?{pcId}:{}),...(status?{status}:{}),...(home&&homeOwner()&&await allowed(route)?{home}:{})};
      }));
      const headers = new Headers(response(200).headers);
      if(rich){
        if(!homeOwner()||r.signal.aborted)return denied();
        // Reconcile membership after the previews. A keyset boundary can
        // move without any change of access. Refresh lookahead and cursor
        // together; a newly visible route gets labels, never another's detail.
        try{
          const managed=routes.filter(route=>route.pcId),legacy=routes.filter(route=>!route.pcId);
          const room=32-legacy.length;
          const [assigned,latest]=await Promise.all([routes.length?pageAssigned(env.DB,user.sub,routes.map(x=>x.id)):true,
            pcPage(start,room+1)]);
          if(!homeOwner()||r.signal.aborted)return denied();
          const current=latest.slice(0,room);
          next=latest.length>room?current.at(-1).id:undefined;
          if(JSON.stringify(managed)!==JSON.stringify(current)||!assigned){
            // A missing grant is excused only for an omitted, positively
            // identified lifecycle transition on this owner's original PC.
            const omitted=managed.filter(b=>!current.some(x=>x.id===b.id));
            if(omitted.length){
              const {success,results}=await env.DB.prepare(`SELECT b.bot,b.owner,b.pc_id,l.phase,l.owner AS saved_owner,l.pc AS saved_pc
                FROM pc_bots b LEFT JOIN bot_lifecycle l ON l.bot=b.bot
                WHERE b.bot IN (SELECT value FROM json_each(?)) LIMIT 33`).bind(JSON.stringify(omitted.map(b=>b.id))).all();
              if(!success||!Array.isArray(results))return response(503);
              const active=[];
              for(const old of omitted){
                const matches=results.filter(x=>x.bot===old.id),b=matches[0];
                if(matches.length!==1||b.owner!==user.sub||b.pc_id!==old.pcId)return denied();
                if(b.phase==null||b.phase==='active')active.push(old.id);
                else if(!lifeOwner(env,user.sub)||b.saved_owner!==user.sub||b.saved_pc!==old.pcId||
                  !['closing','retired','reviving','archived'].includes(b.phase))return denied();
              }
              if(active.length&&!await pageAssigned(env.DB,user.sub,active))return denied();
            }
            const final=[...legacy,...current];
            if(final.length&&!await pageAssigned(env.DB,user.sub,final.map(x=>x.id)))return denied();
            const details=new Map(routes.map((route,i)=>[JSON.stringify(route),rows[i]]));
            matched=new Set(final.filter(b=>details.has(JSON.stringify(b))).map(b=>b.id));
            rows=final.map(b=>details.get(JSON.stringify(b))??{id:b.id,name:b.labels.bot,pc:b.labels.pc,pcId:b.pcId});
          }
        }catch{return response(503);}
        if(!homeOwner()||r.signal.aborted)return denied();
        if(quota)return listFailure(Error('Daily quota reached'));
        if(stamps){
          const byId=new Map(routes.map((b,i)=>[b.id,stamps[i]]));
          headers.set(changeHeader,['v1',...rows.map(row=>matched&&!matched.has(row.id)?'-':byId.get(row.id)??'-')].join(','));
        }
        headers.set('X-Pinen-Bot-Rich','1');
        headers.set('X-Pinen-Rich-Until',String(user.exp));
      }
      if (next) headers.set(BOT_AFTER_HEADER,next);
      // Project the issuer's Access/home deadlines from this same response.
      headers.set('X-Pinen-Relay-Ms',String(Date.now()));
      if (canStart()) headers.set(NEWBOT_ENABLED,'1');
      if(lite==='1'){
        if(!fresh()||r.signal.aborted)return denied();
        headers.set('X-Pinen-Bot-Index','1');
        headers.set('X-Pinen-Index-Until',String(user.exp));
      }
      if ((withHome==='1'||lite==='1') && inventoryOwner()) {
        headers.set(INVENTORY_HEADER,'1');
        headers.set('X-Pinen-Devices','1');
        headers.set('X-Pinen-Manage-PCs','1');
        try{await inventoryHints(env,headers,inventoryOwner,user,!next);}
        catch{} // No optional hints on lookup failure; the directory still checks policy.
      }
      if(!fresh()||r.signal.aborted)return denied();
      headers.set('Content-Type', 'application/json');
      if(after===null&&homeOwner()&&!r.signal.aborted)listTimings(r);
      return new Response(JSON.stringify(rows), {headers});
    }
    const versionCheck = url.pathname === '/view-version' && r.method === 'HEAD';
    if (url.search || ws(r) || (!versionCheck && (r.method !== 'GET' || !/^\/(?:|main\.mjs|model\.mjs|display\.mjs|phone-(?:compose|command-wire|question-wire|question)\.mjs|one-send-wire\.mjs|sent-(?:cards|labels|watch)\.mjs|media-(?:limits|wire|transfer|ui|cards)\.mjs|pdf(?:-preview|(?:\.worker)?\.min)\.mjs|attachment-(?:card|compose|controls|draft|wire|screen)\.mjs|photo-(?:wire|normalize)\.mjs|view-refresh\.mjs|notification-settings\.mjs|notification-sw\.js|newbot(?:-wire)?\.mjs|remote-templates\.mjs|bots-home\.(?:mjs|css)|bots-wire\.mjs|window-chat\.mjs|retired\.mjs|(?:bots-controls|bot-icons)\.svg|icon-keywords\.json|icon-tints\.mjs|components(?:-2)?\.html|icons(?:-2)?\.svg|remote-ui(?:-2)?\.css|phase1\.css|assets\/(?:app\.css|fonts\/(?:display|body-regular|body-bold)\.woff2))$/.test(url.pathname)))) return denied();
    if (!canStart() && !(await legacyCatalog()).length && !(await pcPage('',1)).length) return denied();
    const version = env.VIEW_VERSION?.id;
    const knownVersion = typeof version === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(version);
    if (versionCheck) {
      if (!fresh() || !knownVersion) return denied();
      const check = response(204);
      check.headers.set('X-Pinen-View-Version',version);
      return check;
    }
    // Forward no cookies, credentials, or other request headers to the private asset binding.
    const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname, env.VIEW_ORIGIN)));
    const headers = new Headers(response(200).headers);
    headers.set('Content-Type', asset.headers.get('Content-Type') || 'application/octet-stream');
    headers.set('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; media-src blob:; connect-src 'self' ${url.origin.replace('https:', 'wss:')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    if (url.pathname === PUSH_SW) {
      headers.set('Content-Type','text/javascript; charset=utf-8');
      headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'none'");
    }
    // The authenticated HTML shell may be kept privately but must revalidate.
    // Signed data, service worker and denial/error responses stay no-store.
    if(r.method==='GET'&&url.pathname==='/'&&asset.status===200&&/^text\/html(?:\s*;|$)/i.test(headers.get('Content-Type'))){
      headers.set('Cache-Control','private, no-cache');
    }
    if(asset.status===200&&url.pathname!=='/'&&url.pathname!==PUSH_SW){
      const art=/\.(svg|woff2)$/.test(url.pathname);
      headers.set('Cache-Control',art?'private, max-age=86400':'private, no-cache');
      const tag=asset.headers.get('ETag')??(knownVersion?`"${version}:${url.pathname}"`:null);
      if(tag){
        headers.set('ETag',tag);
        if(r.headers.get('If-None-Match')===tag)return new Response(null,{status:304,headers});
      }
    }
    const result = new Response(asset.body, { status: asset.status, headers });
    const showPush = url.pathname === '/' && canStart() && pushEnabled(env);
    const showAttachments=url.pathname==='/' && env.PINEN_TEXT_ATTACHMENTS==='1' && user.sub===env.NEWBOT_OWNER_SUB;
    const showPhotos=url.pathname==='/' && env.PINEN_PHOTO_UPLOADS==='1' && user.sub===env.NEWBOT_OWNER_SUB;
    const showIndex=url.pathname==='/'&&pcRegistry(env)&&homeOwner();
    if (url.pathname === '/' && asset.ok && (knownVersion || showPush || showAttachments || showPhotos || showIndex)) {
      const stamp = new HTMLRewriter();
      if(showIndex)stamp.on('meta[name="pinen-bot-index"]',{element:tag=>tag.setAttribute('content','on')});
      // Scheduling hint only. Inventory still checks this owner and every switch itself.
      if(showIndex&&inventoryOwner())stamp.on('meta[name="pinen-load-windows"]',{element:tag=>tag.setAttribute('content','on')});
      if(showIndex&&inventoryOwner()&&startOwner(env,user.sub)&&env.PINEN_WINDOW_CHAT==='1'&&env.PINEN_DISCOVERED_STOP==='1')
        stamp.on('meta[name="pinen-discovered-stop"]',{element:tag=>tag.setAttribute('content','on')});
      if (knownVersion) stamp.on('meta[name="pinen-view-version"]',{element:tag=>tag.setAttribute('content',version)});
      if (showPush) stamp.on('meta[name="pinen-notifications"]',{element:tag=>tag.setAttribute('content','on')});
      if (showAttachments) stamp.on('meta[name="pinen-text-attachments"]',{element:tag=>tag.setAttribute('content','on')});
      if (showPhotos) stamp.on('meta[name="pinen-photo-uploads"]',{element:tag=>tag.setAttribute('content','on')});
      return stamp.transform(result);
    }
    return result;
  } catch { return denied(); }
}

export async function publisher(r, env) {
  const url = new URL(r.url);
  if (!workerOrigin(env.PUBLISH_ORIGIN) || url.origin !== env.PUBLISH_ORIGIN ||
      url.origin === env.VIEW_ORIGIN || url.search ||
      r.method !== 'GET' || !ws(r) || ['Origin', 'Cookie', 'Authorization', 'Cf-Access-Jwt-Assertion', 'Sec-Fetch-Site']
        .some((name) => r.headers.has(name))) return denied();
  try {
    const bots = configuredBots(env);
    if (!bots.length) return denied();
    if (url.pathname.startsWith(`${PC_CHANNEL}/`)) {
      const pc = url.pathname.slice(PC_CHANNEL.length+1);
      if (!id(env.NEWBOT_OWNER_SUB) || !env.NEWBOT_SIGNING_JWK || !(await enabledPc(env,pc))) return denied();
      return await pcRelay(env,pc).fetch(new Request(`https://relay.invalid${PC_CHANNEL}`,{
        headers:{Upgrade:'websocket',[NEWBOT_PC]:pc}}));
    }
    const route = await routeAtPath(env, bots, url.pathname, '/publish');
    if (!route || route.enabled === false) return denied();
    return await upgradeRelay(env, route.id, 'publish', null, !!route.pcId);
  } catch { return response(503); }
}
