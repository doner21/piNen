import { denied, jsonResponse, MUTATION_BOT, NEWBOT_PC, RELAY_STATUS, REVOKE_CONTROLS, response, WATCH_CONTEXT, ws } from './edge.mjs';
import { assign, current, MAX_ASSIGNMENTS } from './assignments.mjs';
import {PHOTO_FRAME} from './web/photo-wire.mjs';
import {ONE_FILE_FRAME,ONE_FILE_HEADER,ONE_SEND_HEADER} from './web/one-send-wire.mjs';
import {MEDIA_HEADER,mediaId,readMediaFrame,readMediaPc} from './media-wire.mjs';
import {mediaMask,mediaRights,mediaBit,mediaPublisherOffer} from './media-admission.mjs';
import {mediaRelay} from './media-relay.mjs';
import {redact} from './redact.mjs';
import {BOT_HOME_PATH,BOT_ICON_PATH,homeEntry} from './web/bots-wire.mjs';
import {botIcon,homeActivity,knownIcon} from './bot-home.mjs';
import { hostChallenge, sameEpoch, lifeOwner, assignedBot, attachmentGrant, botGrant, commandGrant, confirmStartedBot, enabledPc, enrollStartedBot, namedObject, objectBot, pcEnrollment, questionGrant, registeredBot, revokeBotControls } from './bot-routing.mjs';
import { PHONE_FRAME, PHONE_TEXT_FRAME, PHONE_TEXT_HEADER, PHONE_BYTES, needsLongText, PHONE_PATH, phoneAddress, phoneCatalog, phoneInput, phoneText } from './phone-message.mjs';
import { phoneRelay, startRelay, startScreen } from './phone-relay.mjs';
import { readStartStatus, rememberStart, recentStart, rememberRecentStart, rememberFailure, START_FAILURE, START_ROW } from './start-status.mjs';
import { stopInput } from './phone-stop.mjs';
import { questionRelay } from './question-relay.mjs';
import { attachmentOwner, attachmentRelay } from './attachment-relay.mjs';
import { ATTACH_FRAME, ATTACH_MS, attachmentFrame, ownerAttachmentFrame, sameAttachment } from './web/attachment-wire.mjs';
import { pushRoute } from './push-handset.mjs';
import { notifyHandset } from './push-delivery.mjs';
import { handoffBot, handoffFrame, handoffKind, handoffMs, handoffPath } from './handoff-wire.mjs';
import { QUESTION_CARD_HEADER, QUESTION_ANSWER_FRAME, QUESTION_FRAME, questionFrame, questionWire, withinQuestionFrame } from './web/phone-question-wire.mjs';
import { cursor, labels, live, ownerProjectionVersion, ownerVersion, OWNER_STEP_HEADER, resume, withoutOwnerShell } from './web/display.mjs';
import { activity, b64, capability, encode, epoch, event, exact, frame, id, jwtKeyFormat, launchCommands, MAX_RECORD_FRAME, MAX_REPLAY, pcProofText, PROOF_MS, proofText, REMOTE_OFF, seq, startOwner, unb64 } from './protocol.mjs';

import {peerRelay} from './peer-relay.mjs';
import {windowChatRelay} from './window-chat-relay.mjs';
import {projectRelay} from './project-relay.mjs';
import {retireRelay} from './retire-relay.mjs';
import {LIFE_MS,SETTLE_MS,watchAddress,sameWatch,lifeAnswer} from './lifecycle-wire.mjs';
import {opaque,START_LAUNCH_MS} from './web/newbot-wire.mjs';
import {successorLink,reviveInput} from './lifecycle-wire.mjs';
import {resumeAuthority,activate} from './revive-authority.mjs';
import {exportLabel,CHAT_PATH,CHAT_REQUEST_MAX,CHAT_FILE_MAX,CHAT_MEDIA_MAX} from './window-chat-wire.mjs';
import {registryRelay,discoveryEnabled} from './registry-relay.mjs';
import {REGISTRY_PATH,REGISTRY_MAX} from './registry-wire.mjs';
import { NEWBOT_WIRE, PC_CHANNEL, PROJECT_OFFERS, START_BOT, START_RECEIPT, START_STATUS } from './web/newbot-wire.mjs';

const RECORD_COMMAND_LAUNCH = '/internal-command-launch';
const COMMAND_LAUNCH = 'command-launch-v1';
const attach = (ws) => ws.deserializeAttachment() || {};
const PC_SILENCE_MS=25_000; // PC hosts ping every 10s; tolerate a missed beat.
const send = (ws, data) => ws.send(JSON.stringify(data));
const close = (ws, code = 1008) => { try { ws.close(code, ''); } catch {} };
const nonce32 = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const viewerAllowed = async (db, bot, user, now = Date.now) => {
  try {
    const unexpired = () => seq(user.exp) && user.exp > Math.floor(now() / 1000);
    return unexpired() && !!(await current(db, user.sub, bot)) && unexpired();
  }
  catch { return false; }
};

export async function consumeProof(claim, challenge, env, replace, now = Date.now, route, staged) {
  // Replace synchronously before any await, including for malformed or expired requests.
  if (challenge.role !== 'pending') return null;
  replace({ role: 'spent' });
  const keys = ['device', 'g', 'base', 'cap', 'sig'];
  const initial = exact(claim,[...keys,'initial']) && claim.initial === true && capability(claim.cap);
  if ((!initial && !exact(claim,keys)) || !id(claim.device) || !id(claim.g) ||
      !epoch(claim.base) || claim.base !== challenge.base || (claim.cap !== null && !capability(claim.cap)) ||
      challenge.expires <= now()) return null;
  const enrolledNow=()=>staged ? initial && claim.device==='pc1' && claim.g===staged.input.generation &&
    staged.authority() : enrollment(env,claim.device,route);
  const enrolled=await enrolledNow();
  if (!enrolled) return null;
  try {
    const key = await crypto.subtle.importKey('spki', unb64(enrolled.spki), jwtKeyFormat(), false, ['verify']);
    if (key.algorithm.modulusLength < 2048) return null;
    const { device, g, base, cap } = claim;
    const payload = proofText(env.PUBLISH_ORIGIN, env.BOT, device, g, challenge.nonce, challenge.expires, base, cap,initial);
    if (!await crypto.subtle.verify(key.algorithm.name, key, unb64(claim.sig), encode(payload))) return null;
    if (route?.pcId) {
      const latest=await enrolledNow();
      if(latest?.spki!==enrolled.spki||!sameEpoch(enrolled,latest)||!sameEpoch(route,latest))return null;
    }
    if (challenge.expires > now()) return {role:'publisher', device, g, base, cap,
      ...(initial ? {initial:true} : {}), ...(route?.pcId ? {spki:enrolled.spki,...(route.pcEpoch?{pcEpoch:route.pcEpoch}:{})} : {})};
  } catch {}
  return null;
}

function enrollment(env, device, route) {
  if (route?.pcId) return pcEnrollment(env.DB,route,device);
  return env.DB.prepare('SELECT spki FROM devices WHERE device = ? AND bot = ?').bind(device, env.BOT).first();
}

// Reserved internal object; no route, user data, previews or authority here.
// A random change stamp is only a reason to re-read the real authorised home.
const indexName='list:changes:v1',indexURL='https://relay.invalid/internal-list-changes';
export async function changeIndex(state,env,req){
  if(req.method!=='POST'||ws(req)||state.id.toString()!==env.RELAY.idFromName(indexName).toString())return denied();
  const x=frame(await req.text(),4096),store=state.storage;
  if(exact(x,['changed'])&&id(x.changed)){
    await store.put('r:'+x.changed,crypto.randomUUID());return response(204);
  }
  if(!exact(x,['ids'])||!Array.isArray(x.ids)||!x.ids.length||x.ids.length>32||!x.ids.every(v=>id(v)))return denied();
  const keys=x.ids.map(v=>'r:'+v),stamps=await store.get(keys);
  return jsonResponse(keys.map(k=>stamps.get(k)??'initial'));
}
export class Relay {
  constructor(state, env) {
    this.state = state;
    this.config = env;
    this.legacy = objectBot(state, env);
    this.#useRoute(this.legacy);
    this.tail = Promise.resolve();
    const link={env,send,read:attach,publisher:()=>this.#pcPublisher(),current:a=>this.#pcCurrent(a)};
    this.messaging=peerRelay({...link,wait:p=>state.waitUntil?.(p),remote:async(pc,d)=>{
      const res=await env.RELAY.get(env.RELAY.idFromName(`start:${pc}`)).fetch(new Request('https://relay.invalid/internal-pc-peer',{
        method:'POST',headers:{[NEWBOT_PC]:pc},body:JSON.stringify(d)}));
      if(res.ok)return frame(await res.text(),REGISTRY_MAX);
    }});
    this.chat=windowChatRelay({...link,current:a=>this.#pcCurrent(a,'chat'),send:(socket,msg)=>{
      send(socket,msg);
      // Only a change already verified and forwarded by windowChatRelay.
      try{
        if(msg.t!=='change'||msg.output?.started!==true)return;
        const mark=this.#pushTimes.get(socket);
        if(mark&&mark.route===undefined)mark.route=Math.round(performance.now()-mark.arrival);
      }catch{}
    }});
    const retirement={...link,current:a=>this.#pcCurrent(a,'retire')};
    this.lifecycle=retireRelay(retirement);
    this.projects=projectRelay(retirement);
    this.inventory=registryRelay({...link,afterLocal:this.messaging.afterLocal,observeProjects:this.projects.observe,observe:(...snapshot)=>{
      if(env.PINEN_WINDOW_CHAT==='1')this.chat.observe(...snapshot);
      if(env.PINEN_BOTS_LIFECYCLE==='1')this.lifecycle.observe(...snapshot);
    }});
    this.newbot = startRelay({env,read:attach,send,nonce:nonce32,serial:task=>this.serial(task),
      publisher:()=>this.#pcPublisher(),verifyPeer:a=>this.#launchCurrent(a),enroll:data=>enrollStartedBot(env,data),
      confirm:async data=>{
        if (data.commands) {
          // Only this PC-scoped broker path has the verified, spent permit and
          // exact completion. Publisher advertisements do not grant authority.
          const {bot,pc,sub}=data;
          const target=env.RELAY.get(env.RELAY.idFromName(bot));
          const stored=await target.fetch(new Request(`https://relay.invalid${RECORD_COMMAND_LAUNCH}`,{
            method:'POST',headers:{[MUTATION_BOT]:bot},body:JSON.stringify({pc,sub}),
          }));
          if (stored.status!==204) return false;
        }
        return await confirmStartedBot(env,data);
      },
      remember:data=>rememberStart(state.storage.sql,data),
      recordFailure:(id,sub,reason)=>rememberFailure(state.storage.sql,id,sub,reason),
      recent:(pc,sub,exp)=>recentStart(state.storage.sql,env,pc,sub,exp),
      rememberRecent:(sub,id)=>rememberRecentStart(state.storage.sql,sub,id),
      spend:id=>{
        const sql = state.storage.sql;
        sql.exec('CREATE TABLE IF NOT EXISTS newbot_attempt (id TEXT PRIMARY KEY NOT NULL)');
        return [...sql.exec('INSERT OR IGNORE INTO newbot_attempt VALUES (?) RETURNING id',id)].length === 1;
      }});
    const resolveLine=local=>{
      const {tip}=this.head();
      const n=this.history().tip-tip+local;
      return seq(local)&&local<=tip+64&&seq(n)?n:null;
    };
    this.phone = phoneRelay({oneFile:pc=>pc?.oneSend===true && pc?.oneFile===true,grants:(sub,action)=>this.#grant(sub,action),commands:sub=>this.signedCommandLaunch && commandGrant(this.env,this.bot,sub),
      media:(a,pc,kind)=>pc?.oneSend===true && this.config.PINEN_ONE_SEND==='1' && a?.composer===true &&
        a[kind==='image'?'photos':'attachments']===true && pc[kind==='image'?'photos':'attachments']===true &&
        attachmentGrant(this.env,this.bot,a.sub,kind==='image'), sockets:()=>state.getWebSockets('watch'), publisher:()=>this.#phonePublisher(),
      read:attach, write:(socket,data)=>socket.serializeAttachment(data), send, authorize:user=>this.#canWatch(user),
      verifyPeer:who=>this.#enrolled(who), nonce:nonce32, serial:task=>this.serial(task),
      line:resolveLine});
    this.questions = questionRelay({read:attach,send,viewers:()=>state.getWebSockets('watch'),
      publisher:()=>{
        const peer = this.#phonePublisher();
        return peer && attach(peer).questions === true && questionGrant(this.env,this.bot,this.bot?.owner) ? peer : null;
      },verifyPublisher:peer=>this.#enrolled(attach(peer)),allowed:user=>questionGrant(this.env,this.bot,user.sub) && this.allowed(user),
      onOpen:(peer,id,pending)=>this.#notify(peer,'needs-you',id,pending)});
    this.media=mediaRelay({resolveLine,currentPc:()=>this.#phonePublisher(),
      watchLink:(watch,kind,msg)=>this.#mediaLink(kind,msg,{watch}),
      pcLink:(pc,kind,msg,tab)=>this.#mediaLink(kind,msg,{pc,tab}),
      send:(socket,msg)=>{try{if(socket.readyState!==1)return false;send(socket,msg);return true;}catch{return false;}}
    });
    this.attachments = attachmentRelay({publisher:photo=>this.#attachmentPublisher(photo),
      verifyPublisher:pc=>this.#enrolled(attach(pc)), eligible:(watch,row)=>this.#attachmentWatch(watch,row),
      owner:(watch,row)=>attachmentOwner(this.env,this.bot,attach(watch).sub,row.photo), send});
  }

  #mediaKey(a) {
    return JSON.stringify([this.bot.id,this.bot.owner,a.device,a.spki,a.g,a.base,a.cap]);
  }
  // If the old PC has already closed, the exact still-connected phone can
  // hold the one pending checkpoint until the PC proves the same grant. This
  // is an internal socket attachment, not a frame or an authorization.
  async #parkFirst(a) {
    if(!a.firstPull||!this.matches(a,this.grant())||!await this.#enrolled(a))return;
    const p=await this.media.carry(a.firstPull,this.#mediaKey(a));
    if(!p)return;
    const candidates=this.state.getWebSockets('watch').filter(s=>{
      const b=attach(s);
      return s.readyState===1&&b.role==='viewer'&&b.sub===this.bot.owner&&b.mediaTab===p.tab&&
        b.base===p.base&&(b.mediaMode&2)&&b.exp*1000>Date.now();
    });
    if(candidates.length!==1)return;
    const viewer=candidates[0];
    if(await this.allowed(attach(viewer))&&viewer.readyState===1){
      try{viewer.serializeAttachment({...attach(viewer),parkedFirst:p});}catch{}
    }
  }
  async #takeFirst(checked) {
    const pending=[];
    for(const viewer of this.state.getWebSockets('watch')){
      const {parkedFirst:p,...b}=attach(viewer);
      if(!p)continue;
      viewer.serializeAttachment(b);
      if(viewer.readyState===1&&b.role==='viewer'&&b.sub===this.bot.owner&&b.mediaTab===p.tab&&
         b.exp*1000>Date.now()&&p.g===checked.g&&p.base===checked.base)pending.push(p);
    }
    if(pending.length===1)return this.media.carry(pending[0],this.#mediaKey(checked));
  }
  async #mediaLink(kind,msg,{pc,watch,tab}) {
    const bit=mediaBit(kind), route=this.bot;
    if(!(mediaRights(this.config,route,route?.owner)&bit)||
       (msg.name!==undefined&&(kind==='down'&&msg.t==='media-offer'?!exportLabel(msg.name):redact(msg.name)!==msg.name))||
       (msg.text!==undefined&&msg.text!==''&&!phoneText(msg.text)))return null;
    const current=this.#phonePublisher(), a=current&&attach(current);
    if(!a||(needsLongText(msg)&&a.longText!==true)||(pc&&pc!==current)||!(a.mediaMode&bit)||a.base!==msg.base||a.g!==msg.g||!await this.#enrolled(a))return null;
    const matches=this.state.getWebSockets('watch').filter(socket=>{
      const b=attach(socket);
      return socket.readyState===1&&b.role==='viewer'&&b.sub===route.owner&&b.more===false&&
        b.base===a.base&&b.phone===true&&b.stop===true&&(b.mediaMode&bit)&&mediaId(b.mediaTab)&&(!tab||b.mediaTab===tab);
    });
    const pass=[];
    for(const socket of matches)if(await this.allowed(attach(socket)))pass.push(socket);
    // Uploads belong to the initiating document, not merely an owner subject.
    // Export offers without a pinned document require a single eligible phone.
    const selected=watch?pass.find(socket=>socket===watch):pass.length===1?pass[0]:null;
    if(!selected||current!==this.#phonePublisher()||selected.readyState!==1)return null;
    const token=attach(selected).mediaTab;
    if(pass.some(s=>s!==selected&&attach(s).mediaTab===token))return null;
    const viewer=attach(selected);
    const sentAllowed=kind=>{
      if(!a.oneSend||!viewer.composer||this.config.PINEN_ONE_SEND!=='1')return false;
      if(kind==='stream')return !!(a.mediaMode&viewer.mediaMode&mediaRights(this.config,route,route.owner)&1);
      const field=kind==='image'?'photos':'attachments';
      return !!a[field]&&!!viewer[field]&&attachmentGrant(this.env,route,viewer.sub,kind==='image');
    };
    return {pc:current,elapsed:a.mediaElapsed===true,watch:selected,tab:token,sentAllowed:a.sentHistory===true?sentAllowed:null,exp:viewer.exp,key:this.#mediaKey(a)};
  }

  async #mediaSync(watch) {
    if(!attach(watch).mediaTab)return;
    const pc=this.#phonePublisher(), a=pc&&attach(pc);
    if(!a?.mediaMode)return;
    const addr={g:a.g,base:a.base};
    let mode=0;
    for(const kind of ['up','down'])if(await this.#mediaLink(kind,addr,{watch}))mode|=mediaBit(kind);
    if(mode&&watch.readyState===1)try{
      send(watch,{t:'media-ready',...addr,mode});
      if(mode&2)await this.media.readyToOffer(watch,addr);
    }catch{}
  }

  #attachmentPublisher(photo=false) {
    const pc = this.#phonePublisher();
    const a = pc && attach(pc);
    return a?.[photo?'photos':'attachments'] === true && attachmentGrant(this.env,this.bot,this.bot?.owner,photo) ? pc : null;
  }
  async #attachmentWatch(watch,row) {
    const a=attach(watch), pc=this.#attachmentPublisher(row.photo);
    return pc && watch.readyState===1 && a.role==='viewer' && a[row.photo?'photos':'attachments']===true && a.more===false && a.base===row.base &&
      attach(pc).g===row.g && attachmentGrant(this.env,this.bot,a.sub,row.photo) && await this.allowed(a);
  }
  async #attachmentSync(watch) {
    for(const photo of [false,true]){
      if(attach(watch)[photo?'photos':'attachments']!==true)continue;
      const pc=this.#attachmentPublisher(photo);
      if(!pc)continue;
      const {g,base}=attach(pc);
      if(await this.#attachmentWatch(watch,{g,base,photo}) && await this.#enrolled(attach(pc)) && pc===this.#attachmentPublisher(photo)) {
        try{send(watch,{t:'attachment-available',g,base,...(photo?{photo:true}:{})});}catch{ /* Watch departed. */ }
      }
    }
  }
  #clearAttachmentRequest(ws) {
    const row=this.attachmentRequest;
    if (!row || (ws && ws!==row.watch && ws!==row.pc)) return;
    this.attachmentRequest=undefined;
    clearTimeout(row.timer);
  }
  async #askAttachment(watch,msg) {
    const pc=this.#attachmentPublisher(msg.photo), now=Date.now();
    if (!pc || this.attachmentRequest || this.attachmentAfter>now ||
        !await this.#attachmentWatch(watch,msg) || !await this.#enrolled(attach(pc)) || pc!==this.#attachmentPublisher(msg.photo)) return;
    this.attachmentAfter=now+ATTACH_MS;
    const row=this.attachmentRequest={pc,watch,g:msg.g,base:msg.base,id:msg.id,photo:msg.photo,until:now+ATTACH_MS};
    row.timer=setTimeout(()=>{if(this.attachmentRequest===row)this.#clearAttachmentRequest();},ATTACH_MS);
    try {send(pc,msg);} catch {this.#clearAttachmentRequest();}
  }

  #notify(ws,kind,marker,pending=()=>true) {
    if (!pushRoute(this.config,this.bot) || this.#phonePublisher() !== ws || typeof this.state.waitUntil !== 'function') return;
    const peer = attach(ws);
    if (peer.noSend || !peer.stop) return;
    const scope = `${peer.g}:${peer.base}`;
    if (this.pushEdges?.scope !== scope) this.pushEdges = {scope,turn:0,questions:new Set()};
    const edges = this.pushEdges;
    if (kind === 'finished') {
      if (marker <= edges.turn) return;
      edges.turn = marker;
    } else {
      // Bounded, ephemeral, no prompt IDs in storage. If exhausted this
      // generation stops sending question notifications, not questions.
      if (edges.questions.size >= 256 || edges.questions.has(marker)) return;
      edges.questions.add(marker);
    }
    if (this.pushBusy) return;
    this.pushBusy = true;
    const env = this.config, bot = this.bot.id, at = Date.now();
    const live = () => this.#phonePublisher() === ws && attach(ws).phoneEpoch === peer.phoneEpoch && pending();
    const task = Promise.resolve().then(()=>notifyHandset({env,bot,peer,kind,at,live})).finally(()=>{this.pushBusy=false;});
    this.state.waitUntil(task);
  }

  #handoffRoute(route) {
    return this.config.PINEN_PC_HANDOFF === '1' && route?.kind === 'managed' && handoffBot(route.id) &&
      route.enabled && route.confirmed && startOwner(this.config,route.owner);
  }
  #handoffCurrent(ws,who) {
    const a=attach(ws), h=this.head();
    return !!h && !h.sealed && h.device===a.device && h.g===a.g && ws.readyState===1 && a.role==='publisher' &&
      a.registryBot===this.bot?.id && a.g===who.g && a.base===who.base && a.cap===who.cap && this.matches(a,this.grant());
  }
  async #sendHandoff(ws,a,msg) {
    let admitted=false;
    const from=this.bot.id, device=this.bot.pcId, owner=this.bot.owner;
    const live=()=>this.#handoffCurrent(ws,a) && attach(ws).handoff===true;
    if (this.#handoffRoute(this.bot) && a.handoff===true && msg.to!==from && typeof this.state.waitUntil==='function') {
      const until=Date.now()+handoffMs;
      const task=(async()=>{
        try {
          const src=await registeredBot(this.config,from), dst=await registeredBot(this.config,msg.to);
          if (live() && Date.now()<until && this.#handoffRoute(src) && this.#handoffRoute(dst) && src.pcId===device &&
              dst.pcId!==device && src.owner===owner && dst.owner===owner && await assignedBot(this.config.DB,owner,src) &&
              (await pcEnrollment(this.config.DB,src,a.device))?.spki===a.spki && live() && Date.now()<until) {
            const r=await this.config.RELAY.get(this.config.RELAY.idFromName(msg.to)).fetch(new Request(`https://relay.invalid${handoffPath}`,{
              method:'POST',headers:{[MUTATION_BOT]:msg.to},body:JSON.stringify({from,device,spki:a.spki,kind:msg.kind,until}),
              signal:AbortSignal.timeout(handoffMs),
            }));
            admitted=r.status===202;
          }
        } catch {}
        try { if (live() && Date.now()<until) send(ws,{t:'handoff-admission',g:a.g,base:a.base,n:msg.n,admitted}); } catch {}
      })();
      this.state.waitUntil(task);
      return;
    }
    if (live()) send(ws,{t:'handoff-admission',g:a.g,base:a.base,n:msg.n,admitted:false});
  }
  async #receiveHandoff(req) {
    const dst=this.bot;
    if (req.method!=='POST' || ws(req) || !this.#handoffRoute(dst)) return denied();
    const m=frame(await req.text(),1024);
    const fresh=()=>m?.until>Date.now() && m.until<=Date.now()+handoffMs;
    if (!exact(m,['from','device','spki','kind','until']) || !handoffBot(m.from) || !id(m.device) ||
        typeof m.spki!=='string' || !handoffKind(m.kind) || !seq(m.until) || !fresh()) return denied();
    const src=await registeredBot(this.config,m.from);
    if (!this.#handoffRoute(src) || src.pcId!==m.device || src.pcId===dst.pcId || src.owner!==dst.owner ||
        !await assignedBot(this.config.DB,src.owner,src) || !await assignedBot(this.config.DB,dst.owner,dst) ||
        (await pcEnrollment(this.config.DB,src,m.device))?.spki!==m.spki) return denied();
    this.#initialize();
    const peers=this.state.getWebSockets('publisher').filter(ws=>{
      const a=attach(ws);
      return this.#handoffCurrent(ws,a) && a.handoff===true && !(a.handoffAfter>Date.now());
    });
    if (peers.length!==1) return denied();
    const target=peers[0], a=attach(target);
    if (!await this.#enrolled(a) || !fresh() || !this.#handoffCurrent(target,a)) return denied();
    target.serializeAttachment({...a,handoffAfter:Date.now()+handoffMs});
    send(target,{t:'handoff-notice',g:a.g,base:a.base,from:m.from,kind:m.kind,until:m.until});
    return response(202);
  }

  #useRoute(route) {
    this.bot = route;
    this.env = route && route.kind !== 'primary' ? {...this.config,BOT:route.id,BOT_LABEL:route.labels.bot,PC_LABEL:route.labels.pc} : this.config;
  }
  async #select(bot) {
    if (this.legacy) return bot == null || bot === this.legacy.id;
    if (!namedObject(this.state,this.config,bot)) return false;
    this.#useRoute(await registeredBot(this.config,bot));
    this.signedCommandLaunch = false;
    if (commandGrant(this.env,this.bot,this.bot?.owner)) {
      const launch=await this.state.storage.get(COMMAND_LAUNCH);
      this.signedCommandLaunch = launch?.pc===this.bot.pcId && launch?.sub===this.bot.owner;
    }
    return !!this.bot;
  }
  async #enrolled(who) {
    const h=this.reviving;
    if(this.bot?.retired&&h&&who.device==='pc1'&&who.g===h.input.generation&&who.spki===h.spki&&this.bot.retired===h.input.revision){
      const row=await resumeAuthority(this.config,h.user,this.bot.id,this.bot.retired);
      return row?.spki===h.spki&&row.target===h.input.target&&row.saved===h.input.saved&&h.input.expires>Date.now();
    }
    const current = await enrollment(this.env,who.device,this.bot);
    return !!current && (!this.bot?.pcId || current.spki === who.spki && sameEpoch(current,who));
  }
  async #phoneLost(ws) {
    this.#clearAttachmentRequest(ws);
    this.attachments.lost(ws);
    await this.questions.lost(ws);
    await this.phone.lost(ws);
  }
  async #invalidatePublisher(ws) {
    ws.serializeAttachment({role:'spent'});
    close(ws);
    await this.#phoneLost(ws);
    await this.broadcast(this.presence());
  }
  async #checkPcPeers() {
    if (!this.bot?.pcId) return;
    for (const ws of this.state.getWebSockets('publisher')) {
      const a = attach(ws);
      if (ws.readyState === 1 && a.role === 'publisher' && !(await this.#enrolled(a))) await this.#invalidatePublisher(ws);
    }
  }

  #initialize() {
    if (this.sql) return;
    // Called in the serialized path only when storage is needed, including
    // after hibernation. A denied mutation must not initialize a cold object.
    const storage = this.state.storage;
    const sql = storage.sql;
    storage.transactionSync(() => {
      sql.exec('CREATE TABLE IF NOT EXISTS generation (g TEXT PRIMARY KEY, ordinal INTEGER UNIQUE NOT NULL, tip INTEGER NOT NULL, activity TEXT, sealed INTEGER NOT NULL, device TEXT NOT NULL)');
      sql.exec('CREATE TABLE IF NOT EXISTS display (n INTEGER PRIMARY KEY, item TEXT NOT NULL, received INTEGER NOT NULL)');
      sql.exec('CREATE TABLE IF NOT EXISTS owner_step (n INTEGER PRIMARY KEY REFERENCES display(n) ON DELETE CASCADE, fields TEXT NOT NULL)');
      // Legacy display keys belong to the last generation; keep every row and
      // reserve its full sequence (including gaps from old pruning).
      sql.exec('CREATE TABLE IF NOT EXISTS history (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), base INTEGER NOT NULL, tip INTEGER NOT NULL)');
      sql.exec(`INSERT OR IGNORE INTO history SELECT 1, 0, max(
        coalesce((SELECT tip FROM generation ORDER BY ordinal DESC LIMIT 1), 0),
        coalesce((SELECT max(n) FROM display), 0))`);
      // No legacy publisher is given a resume grant. Preserve the ID ledger.
      sql.exec('CREATE TABLE IF NOT EXISTS publish_grant (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), g TEXT NOT NULL, base INTEGER NOT NULL, cap TEXT NOT NULL)');
    });
    this.sql = sql;
  }

  serial(task) {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }
  head() { return [...this.sql.exec('SELECT g, ordinal, tip, activity, sealed, device FROM generation ORDER BY ordinal DESC LIMIT 1')][0]; }
  history() { return [...this.sql.exec('SELECT base, tip FROM history WHERE singleton = 1')][0]; }
  grant() { return [...this.sql.exec('SELECT g, base, cap FROM publish_grant WHERE singleton = 1')][0]; }
  matches(a, grant) {
    return !!grant && a.g === grant.g && a.base === grant.base && a.cap === grant.cap;
  }
  online(g, except) {
    if(this.bot?.retired)return false;
    const grant = this.grant();
    return grant?.g === g && this.state.getWebSockets('publisher').some((ws) => {
      if (ws === except || ws.readyState !== 1) return false;
      const a = attach(ws);
      return a.role === 'publisher' && this.matches(a, grant);
    });
  }
  #phonePublisher() {
    if(this.bot?.retired)return null;
    const head = this.head(), grant = this.grant();
    if (!head || head.sealed || grant?.g !== head.g || grant.base !== this.history().base) return null;
    const peers = this.state.getWebSockets('publisher').filter(ws=>{
      const a = attach(ws);
      return ws.readyState === 1 && a.role === 'publisher' && capability(a.phoneEpoch) && a.device === head.device && this.matches(a,grant);
    });
    return peers.length === 1 ? peers[0] : null;
  }
  #listStatus() {
    const {online,activity}=this.presence();
    return !online?'offline':activity==='idle'?'idle':
      activity==='working'||activity==='waiting'?'working':'online';
  }
  presence(head = this.head()) {
    return { t: 'presence', g: head?.g ?? null, online: !!head && !head.sealed && this.online(head.g), activity: head?.activity ?? null };
  }
  page(viewer, requested) {
    const { base, tip } = this.history();
    const from = requested?.view === viewer.viewKey && requested.base === base && requested.after <= tip ? requested.after : base;
    const readable=this.#viewerSteps(viewer);
    const rows = [...this.sql.exec(readable ? `SELECT d.n, d.item, s.fields FROM display d
      LEFT JOIN owner_step s ON d.n=s.n WHERE d.n > ? AND d.n <= ? ORDER BY d.n LIMIT ?` :
      'SELECT n, item FROM display WHERE n > ? AND n <= ? ORDER BY n LIMIT ?', from, tip, MAX_REPLAY + 1)];
    const more = rows.length > MAX_REPLAY;
    if (more) rows.pop();
    const after = more ? rows.at(-1).n : tip;
    const records = rows.map(({ n, item, fields }) => {
      const basic=frame(item,MAX_RECORD_FRAME);
      const record=event({v:2,n,item:basic?.ownerShell?withoutOwnerShell(basic):basic});
      if(readable && record && fields && this.#viewerSteps(viewer,record.item)){
        const screened=frame(fields,MAX_RECORD_FRAME);
        const full=event({...record,item:{...record.item,ownerShell:screened}});
        return full?this.#compatible(viewer,full):record;
      }
      return record;
    }).filter(Boolean);
    const { g, online, activity } = this.presence();
    const data = { t: 'snapshot', g, viewer: viewer.viewKey, exp: viewer.exp, deleteBot: viewer.deleteBot, base, from, after, more,
      records, online, activity, labels: labels(this.env) };
    return { data, viewer: { ...viewer, base, after, more } };
  }
  seal(g) {
    this.sql.exec('UPDATE generation SET activity = NULL, sealed = 1 WHERE g = ?', g);
    this.sql.exec('DELETE FROM publish_grant WHERE g = ?', g);
  }
  async retire(a) {
    if (!this.matches(a, this.grant()) || a.base !== this.history().base) return;
    this.state.storage.transactionSync(() => this.seal(a.g));
    for (const ws of this.state.getWebSockets('publisher')) {
      if (!this.matches(attach(ws), a)) continue;
      ws.serializeAttachment({ role: 'spent' });
      close(ws, REMOTE_OFF);
    }
    this.media.clear();
    await this.#phoneLost();
    await this.broadcast(this.presence());
  }
  #grant(sub, action) { return botGrant(this.env, this.bot, sub, action); }
  #canWatch(user) {
    return !!this.bot && (!user.registryBot || sameEpoch(user,this.bot)) && this.bot.confirmed !== false && (this.bot.owner === null || user.sub === this.bot.owner) && viewerAllowed(this.env.DB, this.bot.id, user);
  }
  #stepOwner(sub){
    return this.config.PINEN_READABLE_STEPS==='1' && id(sub) && sub===this.config.NEWBOT_OWNER_SUB &&
      this.bot.confirmed!==false && (this.bot.owner===null || this.bot.owner===sub);
  }
  #compatible(viewer,record){
    // Older owners can still read every part, without new join metadata.
    if(viewer.parts||!record?.item.ownerShell?.group)return record;
    return {...record,item:{...record.item,ownerShell:{text:record.item.ownerShell.text}}};
  }
  #viewerSteps(viewer,item){
    return viewer.ownerSteps===true && this.#stepOwner(viewer.sub) && viewer.exp>Math.floor(Date.now()/1000) &&
      (!item||viewer.ownerDetails===true||ownerProjectionVersion(item)==='2');
  }
  #publisherSteps(publisher,item){
    return publisher.ownerSteps===true && this.#stepOwner(this.config.NEWBOT_OWNER_SUB) &&
      (publisher.ownerDetails===true||ownerProjectionVersion(item)==='2');
  }
  allowed(viewer) {
    // A socket may outlive the D1 change if the object restarts before
    // close notifications. Bind every page, ping and broadcast to its view.
    return viewer.role === 'viewer' && typeof viewer.more === 'boolean' &&
      viewer.savedRevision === this.bot?.retired && this.#canWatch(viewer);
  }
  deliverPage(ws, { data, viewer }) {
    ws.serializeAttachment(viewer);
    send(ws, data);
    this.phone.sync(ws);
  }
  // One indication covers every change until a fresh home read starts.
  // Losing this in-memory flag on eviction only adds an indication.
  #dirty;
  #changed(){
    const bot=this.bot?.id,env=this.config;
    if(!id(bot)||env.PINEN_BOTS_HOME!=='1'||this.#dirty)return;
    const pending=this.#dirty={};
    // Never block a message/receipt on list upkeep. Missed indications are
    // repaired by a bounded client resnapshot, not per-bot heartbeats.
    const update=async()=>{
      const r=await env.RELAY.get(env.RELAY.idFromName(indexName)).fetch(new Request(indexURL,{method:'POST',body:JSON.stringify({changed:bot})}));
      await r.body?.cancel();
      if(!r.ok)throw Error('Change indication unavailable');
    };
    this.state.waitUntil?.(update().catch(()=>{if(this.#dirty===pending)this.#dirty=undefined;}));
  }
  async broadcast(data) {
    if(data?.t!=='live')this.#changed();
    for (const ws of this.state.getWebSockets('watch')) {
      if (ws.readyState !== 1) continue;
      const viewer = attach(ws);
      if (!(await this.allowed(viewer))) { close(ws); continue; }
      try {
        if (data === null) this.deliverPage(ws, this.page(viewer, null)); // Explicit deletion: replace even in-flight replay.
        else if (!viewer.more) {
          // Catch-up pages deliver these records before switching to live.
          // An extended projection never enters a common watch frame.
          const item=data.t==='live'?data.item:data.record?.item;
          if(item?.ownerShell && !this.#viewerSteps(viewer,item)){
            const basic=withoutOwnerShell(item);
            send(ws,data.t==='record'?{...data,record:{...data.record,item:basic}}:{...data,item:basic});
          }else send(ws,data.t==='record'?{...data,record:this.#compatible(viewer,data.record)}:data);
          if (data.t === 'presence') this.phone.sync(ws);
        }
      } catch { close(ws, 1011); }
    }
  }
  async upgrade(tag, data, initial) {
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server, [tag]);
    server.serializeAttachment(this.bot.pcId ? {...data, registryBot:this.bot.id,pcEpoch:this.bot.pcEpoch} : data);
    send(server, initial);
    if (tag === 'watch') {
      this.phone.sync(server);
      await this.questions.sync(server);
      await this.#attachmentSync(server);
      await this.#mediaSync(server);
    }
    return new Response(null, { status: 101, webSocket: client });
  }
  #pcScope(pc) {
    return !this.legacy && id(pc) && this.state.id.toString() === this.config.RELAY.idFromName(`start:${pc}`).toString();
  }
  #pcLinks() {
    return this.state.getWebSockets('newbot-pc').filter(s=>s.readyState===1&&attach(s).role==='newbot-pc');
  }
  #pcPublisher() {
    const peers=this.#pcLinks();
    return peers.length === 1 ? peers[0] : null;
  }
  async #pcCurrent(a,operation) {
    const policy=await enabledPc(this.config,a.pc,operation);
    return policy?.spki===a.spki && !!a.spki && sameEpoch(policy,a);
  }
  async #recheckHost(ws,a){
    const row=await hostChallenge(this.config,a.pc);
    if(row?.paused===1&&row.spki===a.spki)send(ws,{t:'pc-paused',g:a.g});
    if(!row||row.paused||row.spki!==a.spki||!sameEpoch(row,a))this.#pcClosed(ws);
  }
  async #launchCurrent(a){
    if(!a?.launcher&&a?.pc!=='pc1')return null;
    const policy=await enabledPc(this.config,a.pc,'start');
    return policy?.spki===a.spki&&a.spki&&sameEpoch(policy,a)?policy:null;
  }
  async #pcFetch(req) {
    const url = new URL(req.url), pc = req.headers.get(NEWBOT_PC);
    if (url.origin !== 'https://relay.invalid' || url.search || !this.#pcScope(pc)) return denied();
    if(url.pathname==='/internal-pc-recheck'&&pc!=='pc1'&&req.method==='POST'&&!ws(req)){
      return this.serial(async()=>{
        const peer=this.#pcPublisher();
        if(peer)await this.#recheckHost(peer,attach(peer));
        return response(204);
      });
    }
    if(url.pathname==='/internal-pc-peer'&&req.method==='POST'&&!ws(req)){
      try{
        const d=frame(await req.text(),32768);
        return jsonResponse(await this.messaging.internal(pc,d));
      }catch{return denied();}
    }
    if(url.pathname==='/internal-start-ready'){
      const who=frame(await req.text(),192);
      const valid=()=>exact(who,['sub','exp'])&&startOwner(this.config,who.sub)&&seq(who.exp)&&who.exp*1000>Date.now();
      if(req.method!=='POST'||ws(req)||!valid())return denied();
      const peer=this.#pcPublisher(),a=peer&&attach(peer);
      const device=await enabledPc(this.config,pc);
      if(!device||!valid())return denied();
      if(!peer)return jsonResponse({state:'offline'});
      if(a.pc!==pc||a.spki!==device.spki||!sameEpoch(a,device)||this.#pcPublisher()!==peer)return response(503);
      return jsonResponse({state:device.start&&a.launcher?a.launcher:device.chat&&a.chat?'chat':'unavailable'});
    }
    if (url.pathname === START_STATUS) {
      // A read cannot delay the serialized offer / permit / result lane.
      if (req.method!=='POST' || ws(req) || !await enabledPc(this.config,pc,'start')) return denied();
      const {code,receipt,reason}=await readStartStatus(this.state.storage.sql,this.config,pc,await req.text());
      const result=response(code);
      if (code===200 && receipt) result.headers.set(START_RECEIPT,receipt);
      if (code===422 && reason) result.headers.set(START_FAILURE,reason);
      return result;
    }
    const admitted = await this.serial(async () => {
      if (url.pathname === PC_CHANNEL && req.method === 'GET' && ws(req)) {
        const host=await hostChallenge(this.config,pc);
        if(!host)return {code:403};
        const peer = this.#pcPublisher();
        if (peer && !await this.#pcCurrent(attach(peer))) this.#pcClosed(peer);
        const sockets = this.state.getWebSockets('newbot-pc');
        for (const s of sockets) if (attach(s).role === 'newbot-pending' && attach(s).expires <= Date.now()) close(s);
        if (sockets.filter(s=>s.readyState === 1).length >= 4) return {code:429};
        const [client,server] = Object.values(new WebSocketPair());
        const challenge = {t:'newbot-challenge',pc,g:crypto.randomUUID(),nonce:nonce32(),expires:Date.now()+PROOF_MS};
        this.state.acceptWebSocket(server,['newbot-pc']);
        server.serializeAttachment({...challenge,role:'newbot-pending',pcEpoch:host.pcEpoch,spki:host.spki,prior:this.#pcPublisher()?.deserializeAttachment()?.g??null});
        send(server,challenge);
        return {upgrade:new Response(null,{status:101,webSocket:client})};
      }
      if (!await enabledPc(this.config,pc)) return {code:403};
      if(url.pathname==='/newbot/window-live'&&req.method==='GET'&&ws(req)){
        const d=frame(req.headers.get('X-Pinen-Window-Scope'),256);
        if(!exact(d,['sub','exp'])||!this.#windowOwner({...d,pc}))return {code:403};
        const peer=this.#pcPublisher(),a=peer&&attach(peer);
        if(!a?.chat||!a.inventory||!await this.#pcCurrent(a,'chat'))return {code:503};
        const viewers=this.state.getWebSockets('window-viewer');
        for(const s of viewers)if(!this.#windowOwner(attach(s)))close(s);
        const live=viewers.filter(s=>s.readyState===1);
        const pipe=[0,1,2,3].find(i=>!live.some(s=>(attach(s).pipe??0)===i));
        if(live.length>=4||pipe===undefined)return {code:429};
        const [client,server]=Object.values(new WebSocketPair());
        this.state.acceptWebSocket(server,['window-viewer']);
        server.serializeAttachment({role:'window-viewer',pc,sub:d.sub,exp:d.exp,g:a.g,spki:a.spki,n:0,pipe});
        return {upgrade:new Response(null,{status:101,webSocket:client})};
      }
      if(url.pathname===CHAT_PATH&&req.method==='POST'&&!ws(req))return this.chat.ask(pc,frame(await req.text(),this.config.PINEN_ONE_SEND==='1'?CHAT_FILE_MAX:CHAT_REQUEST_MAX));
      if(url.pathname==='/internal-pc-project'&&req.method==='POST'&&!ws(req))return this.projects.ask(pc,frame(await req.text(),512));
      if(url.pathname===REGISTRY_PATH&&req.method==='POST'&&!ws(req))return this.inventory.ask(pc,frame(await req.text(),192));
      if(url.pathname==='/internal-pc-revive'&&req.method==='POST'&&!ws(req))return this.lifecycle.revive(pc,frame(await req.text(),1024));
      if(['/internal-pc-retire-check','/internal-pc-retire'].includes(url.pathname)&&req.method==='POST'&&!ws(req))
        return this.lifecycle.ask(pc,frame(await req.text(),512),url.pathname==='/internal-pc-retire');
      const kind = url.pathname === START_BOT ? 'start' : url.pathname === PROJECT_OFFERS ? 'projects' : null;
      if (!kind || req.method !== 'POST' || ws(req) || !await enabledPc(this.config,pc,'start')) return {code:403};
      return this.newbot.offer(pc,kind,await req.text(),req.headers.get(START_ROW)==='1',req.headers.get('X-Pinen-After-Start'));
    });
    if (admitted.upgrade) return admitted.upgrade;
    const {code,data,receipt,startRow,reason,pushBits} = admitted.result ? await admitted.result : admitted;
    const result = data === undefined ? response(code) : jsonResponse(data,code);
    if(url.pathname===REGISTRY_PATH&&code===200&&pushBits)result.headers.set('X-Pinen-Window-Push',pushBits);
    // Only an admitted inventory miss with no proved host is an offline observation.
    if(url.pathname===REGISTRY_PATH&&admitted.code===503&&!this.#pcPublisher())result.headers.set('X-Pinen-PC-Offline',pc);
    if (code === 201 && receipt) result.headers.set(START_RECEIPT,receipt);
    if (code === 202 && startRow) result.headers.set(START_ROW,startRow);
    if (code === 422 && reason) result.headers.set(START_FAILURE,reason);
    return result;
  }
  #windowOwner(a){
    return this.#pcScope(a.pc)&&this.config.PINEN_BOTS_HOME==='1'&&discoveryEnabled(this.config,a.pc)&&
      this.config.PINEN_WINDOW_CHAT==='1'&&startOwner(this.config,a.sub)&&seq(a.exp)&&a.exp*1000>Date.now();
  }
  // At most one screen observation per new input on this authenticated socket.
  // Never log raw frames, timestamps, labels, IDs or caller-selected fields.
  #startObservations=new WeakMap();
  #startScreen(ws,a,raw){
    const count=this.#startObservations.get(ws)??0;
    if(count===2||!capability(a.phoneKey)||!this.#grant(a.sub,'send')||!this.bot.confirmed)return;
    const peer=this.#phonePublisher(),link=peer&&attach(peer);
    if(!link||link.noSend||link.phoneEpoch!==a.phoneEpoch||link.base!==a.base)return;
    const times=startScreen(raw);
    if(!times)return;
    const stage=times.firstEnabledSendMs===undefined?1:2;
    if(stage<=count)return;
    this.#startObservations.set(ws,stage);
    try{console.log(times);}catch{}
  }
  #observations=new WeakSet();
  #pushTimes=new WeakMap();
  #screen(socket,raw){
    if(!this.#observations.delete(socket))return;
    const mark=this.#pushTimes.get(socket);this.#pushTimes.delete(socket);
    const x=frame(raw,144);
    const edge=x?.pushMs!==undefined?'pushMs':x?.readMs!==undefined?'readMs':null;
    if(!exact(x,['t','localMs','sendMs','workingMs',...(edge?[edge]:[])])||x.t!=='screen-ms'||
      ![x.localMs,x.sendMs,x.workingMs].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=30000)||
      x.workingMs<x.sendMs||x.workingMs<x.localMs)return;
    if(edge&&(!mark||!Number.isSafeInteger(x[edge])||x[edge]<x.sendMs||x[edge]>x.workingMs))return;
    const route=mark?.route;
    try{console.log({localMs:x.localMs,sendMs:x.sendMs,workingMs:x.workingMs,
      ...(edge?{[edge]:x[edge]}:{}),...(edge==='pushMs'&&Number.isSafeInteger(route)&&route>=0&&route<=30000?{pushRouteMs:route}:{})});}catch{}
  }
  async #windowMessage(socket,raw,a,arrival){
    const peer=this.#pcPublisher(),binding=peer&&attach(peer);
    const valid=()=>socket.readyState===1&&this.#windowOwner(a)&&this.#pcPublisher()===peer&&binding?.g===a.g&&binding.spki===a.spki;
    if(!valid())return close(socket);
    if(a.target&&typeof raw==='string'&&raw.startsWith('{"t":"screen-ms"'))return this.#screen(socket,raw);
    const x=frame(raw,CHAT_REQUEST_MAX+256);
    const history=x?.input?.follow===true&&x.history===true;
    if(!exact(x,history?['n','input','history']:['n','input'])||x.n!==a.n+1||!x.input||x.input.media||x.input.attachment||x.input.answer||
       (!a.target&&!x.input.follow)||(a.target&&x.input.target!==a.target))return close(socket);
    socket.serializeAttachment({...a,n:x.n,target:x.input.target});
    const reply=await this.chat.ask(a.pc,{sub:a.sub,exp:a.exp,input:x.input},socket,arrival,history);
    if(x.input.id&&reply.result){this.#observations.add(socket);this.#pushTimes.set(socket,{arrival});}
    // The PC response is serialized by the same DO. Release its queue before
    // awaiting that response, and fence the return independently of input.
    void Promise.resolve(reply.result??reply).then(({code,data})=>{
      if(!valid()||code===403)return close(socket);
      if(!data||data.until<=Date.now())return send(socket,{t:'result',n:x.n,code:data?503:code});
      send(socket,{t:'result',n:x.n,code,remainingMs:data.until-Date.now(),output:data.output});
    }).catch(()=>close(socket,1011));
  }
  #pcClosed(ws) {
    const link=attach(ws);
    if(link.role==='newbot-pc')for(const viewer of this.state.getWebSockets('window-viewer'))if(attach(viewer).g===link.g)close(viewer);
    ws.serializeAttachment({role:'newbot-spent'});
    this.chat.lost(ws);
    this.inventory.lost(ws);
    this.messaging.lost(ws);
    this.lifecycle.lost(ws);
    this.projects.lost(ws);
    this.newbot.lost(ws);
    close(ws);
  }
  async #pcMessage(ws,raw,a) {
    if (!this.#pcScope(a.pc) || ws.readyState !== 1) return this.#pcClosed(ws);
    const extended=a.role==='newbot-pc'&&a.inventory&&typeof raw==='string';
    const x=frame(raw,extended&&(raw.startsWith('{"t":"inventory-answer",')||raw.startsWith('{"t":"peer-answer",'))?REGISTRY_MAX:
      extended&&a.chat&&(raw.startsWith('{"t":"window-chat-answer",')||raw.startsWith('{"t":"window-change",'))?CHAT_MEDIA_MAX:NEWBOT_WIRE);
    if (a.role === 'newbot-pending') {
      ws.serializeAttachment({role:'newbot-spent'}); // Each challenge is one use, even on failed proof.
      if (!exact(x,['t','sig']) || x.t !== 'newbot-proof' || a.expires <= Date.now()) return this.#pcClosed(ws);
      const pc = await hostChallenge(this.config,a.pc);
      if (!pc||pc.spki!==a.spki||!sameEpoch(pc,a)) return this.#pcClosed(ws);
      const key = await crypto.subtle.importKey('spki',unb64(pc.spki),jwtKeyFormat(),false,['verify']);
      const p = pcProofText(this.config.PUBLISH_ORIGIN,a.pc,a.g,a.nonce,a.expires);
      if (key.algorithm.modulusLength !== 2048 || !await crypto.subtle.verify(key.algorithm.name,key,unb64(x.sig),encode(p)) ||
          a.expires <= Date.now() || ws.readyState !== 1) return this.#pcClosed(ws);
      if(pc.paused){
        const current=await hostChallenge(this.config,a.pc);
        if(current?.paused&&current.spki===pc.spki&&sameEpoch(current,a)&&a.expires>Date.now())send(ws,{t:'pc-paused',g:a.g});
        return this.#pcClosed(ws);
      }
      if(!await this.#pcCurrent(a)||a.expires<=Date.now()||ws.readyState!==1)return this.#pcClosed(ws);
      // Inside serial(), after proof and fresh policy. A stale challenge cannot
      // displace a newer generation. Spend the old role before publishing the new.
      const links=this.#pcLinks(),now=Date.now();
      if(links.length>1)return this.#pcClosed(ws);
      if(links.length){
        const old=links[0],binding=attach(old);
        if(binding.pc!==a.pc||binding.g!==a.prior||binding.spki!==a.spki||!sameEpoch(binding,a))return this.#pcClosed(ws);
        // Pre-upgrade attachments get one grace interval. Failed challenges
        // never refresh it. Only an authenticated heartbeat renews it.
        if(!Number.isSafeInteger(binding.lastPing)||binding.lastPing>now){
          old.serializeAttachment({...binding,lastPing:now});return this.#pcClosed(ws);
        }
        if(now-binding.lastPing<PC_SILENCE_MS)return this.#pcClosed(ws);
        this.#pcClosed(old);
      }
      ws.serializeAttachment({role:'newbot-pc',pc:a.pc,g:a.g,spki:pc.spki,pcEpoch:a.pcEpoch,lastPing:now});
      send(ws,{t:'newbot-ready',g:a.g});
      return;
    }
    if (this.#pcPublisher() !== ws) return this.#pcClosed(ws);
    if (!await this.#pcCurrent(a))return this.#recheckHost(ws,a);
    if (raw === 'ping') { ws.serializeAttachment({...a,lastPing:Date.now()});ws.send('pong');return; }
    if(x?.t==='launcher-ready'&&exact(x,['t','g','mode'])&&x.g===a.g&&!a.launcher&&
        (x.mode==='existing'||x.mode==='both'&&a.pc==='pc1')){
      ws.serializeAttachment({...a,launcher:x.mode});return;
    }
    if(x?.t==='inventory-ready'&&exact(x,['t','g'])&&x.g===a.g){
      if(discoveryEnabled(this.config,a.pc))ws.serializeAttachment({...a,inventory:true});
      return;
    }
    if(a.inventory&&x?.t==='retire-check-ready'&&exact(x,['t','g'])&&x.g===a.g){
      if(a.pc==='pc1'&&lifeOwner(this.config,this.config.NEWBOT_OWNER_SUB))ws.serializeAttachment({...a,lifecycle:true});
      return;
    }
    if(a.lifecycle&&['project-answer','project-unavailable'].includes(x?.t))return this.projects.receive(ws,x);
    if(a.lifecycle&&['retire-check-answer','retire-check-unavailable','retire-commit-answer','retire-commit-unavailable','revive-answer','revive-unavailable'].includes(x?.t))return this.lifecycle.receive(ws,x);
    if(a.inventory&&x?.t==='window-chat-ready'&&exact(x,['t','g',...(x.pipes===4?['pipes']:[])])&&x.g===a.g){
      if(discoveryEnabled(this.config,a.pc)&&this.config.PINEN_WINDOW_CHAT==='1')ws.serializeAttachment({...a,chat:true,pipes:x.pipes===4});
      return;
    }
    if(a.chat&&x?.t==='peer-ready'&&exact(x,['t','g'])&&x.g===a.g){ws.serializeAttachment({...a,peer:true});return;}
    if(a.chat&&['peer-answer','peer-send','peer-claim'].includes(x?.t))return this.messaging.receive(ws,a,x);
    if(a.chat&&x?.t==='window-change')return this.chat.change(ws,x);
    if(a.chat&&(x?.t==='window-chat-answer'||x?.t==='window-chat-unavailable'))return this.chat.receive(ws,x);
    if(a.inventory&&(x?.t==='inventory-answer'||x?.t==='inventory-unavailable'))return this.inventory.receive(ws,x);
    if (!await this.newbot.receive(ws,x)) this.#pcClosed(ws);
  }
  async #idleWatch(bot,user){
    if(!lifeOwner(this.config,user.sub)||!seq(user.exp)||user.exp*1000<=Date.now()||!await this.#select(bot))return;
    const b=this.bot;
    if(!b.retire||b.kind!=='managed'||b.id!==bot||b.pcId!=='pc1'||b.retired||!b.enabled||!b.confirmed||b.owner!==user.sub||
       !this.#grant(user.sub,'send')||!this.#grant(user.sub,'stop')||!await this.#canWatch(user))return;
    this.#initialize();
    const peer=this.#phonePublisher(),a=peer&&attach(peer);
    if(!a?.stop||a.noSend||a.device!=='pc1'||!await this.#enrolled(a)||peer!==this.#phonePublisher()||user.exp*1000<=Date.now())return;
    const head=this.head(),input={bot,generation:a.g,base:a.base};
    if(head.activity!=='idle'||!watchAddress(input))return;
    return {peer,input,tip:head.tip,epoch:a.phoneEpoch,spki:a.spki};
  }
  async #retireNotice(result){
    if(result.status!==503)return response(result.status===429?429:503);
    const x=frame(await result.text(),96);
    if(!exact(x,['refusal']))return response(503);
    // Return a closed vocabulary, never PC-provided text, identifiers or proofs.
    const notice=new Map([
      ['selection','match'],['window-scheduler','schedule'],['window-busy','busy'],
      ['window-history','history'],['history','history'],['shutdown-guard','guard'],
      ...['pid-gone','pid-changed','pid-unknown','window-unavailable'].map(k=>[k,'process']),
      ...['window-expired','offer-expired','lease-expired'].map(k=>[k,'expired']),
      ...['window-offer','window-state','pc-offer','turn-changed','serial-changed','host-changed',
        'boundary-changed','scheduler-changed','window-changed','sample-changed','link-changed'].map(k=>[k,'changed'])
    ]).get(x.refusal);
    const out=response(503);if(notice)out.headers.set('X-Pinen-Retire-Notice',notice);return out;
  }
  #refuseRetire(phase,reason,status=503){
    try{console.log({retire:phase,reason});}catch{}
    return status===403?denied():response(status);
  }
  async #checkRetire(req){
    const bot=req.headers.get(MUTATION_BOT),user=frame(await req.text(),192);
    if(req.method!=='POST'||ws(req)||!namedObject(this.state,this.config,bot)||!exact(user,['sub','exp']))return this.#refuseRetire('check','request',403);
    const watch=await this.serial(async()=>{
      const w=await this.#idleWatch(bot,user);
      if(!w||this.checkingRetire||this.committingRetire)return;
      this.retireOffer=undefined;this.checkingRetire=w;return w;
    });
    if(!watch)return this.#refuseRetire('check','watch-not-idle',403);
    try{
      // Do not hold the assigned object's serial queue while the PC inspects
      // the session: local work and publisher changes must be observable.
      const ns=this.config.RELAY,pc=ns.get(ns.idFromName('start:pc1'));
      const result=await pc.fetch(new Request('https://relay.invalid/internal-pc-retire-check',{method:'POST',
        headers:{[NEWBOT_PC]:'pc1'},body:JSON.stringify({...user,input:watch.input})}));
      if(result.status!==200)return await this.#retireNotice(result);
      const x=frame(await result.text(),512);
      if(!exact(x,['until','link','output'])||!seq(x.until)||!opaque(x.link)||!lifeAnswer(x.output)||
         x.until>Math.min(Date.now()+LIFE_MS,user.exp*1000))return this.#refuseRetire('check','check-answer',403);
      return await this.serial(async()=>{
        const after=await this.#idleWatch(bot,user);
        if(!after||after.peer!==watch.peer||after.epoch!==watch.epoch||after.tip!==watch.tip||after.spki!==watch.spki||
           !sameWatch(after.input,watch.input)||x.until<=Date.now())return this.#refuseRetire('check','watch-changed',403);
        this.retireOffer={...watch,...x,sub:user.sub};
        return jsonResponse({revision:x.output.revision,until:x.until});
      });
    }finally{this.checkingRetire=undefined;}
  }
  async #commitRetire(req){
    const bot=req.headers.get(MUTATION_BOT),user=frame(await req.text(),320);
    if(req.method!=='POST'||ws(req)||!namedObject(this.state,this.config,bot)||!exact(user,['sub','exp','revision','confirm'])||
       user.confirm!==bot||!opaque(user.revision)||!lifeOwner(this.config,user.sub)||!seq(user.exp))return this.#refuseRetire('commit','request',403);
    const held=await this.serial(async()=>{
      const h=this.retireOffer;
      if(!h||this.committingRetire||this.checkingRetire||h.sub!==user.sub||h.output.revision!==user.revision||h.input.bot!==bot)return;
      this.retireOffer=undefined;
      const w=await this.#idleWatch(bot,user);
      if(!w||w.peer!==h.peer||w.epoch!==h.epoch||w.tip!==h.tip||w.spki!==h.spki||!sameWatch(w.input,h.input)||h.until<=Date.now())return;
      this.committingRetire=h;return h;
    });
    if(!held)return this.#refuseRetire('commit','watch-offer',409);
    try{
      // Do not block the normal authenticated publisher OFF or local events.
      const {sub,exp}=user,{input,link,output,spki}=held;
      const ns=this.config.RELAY,pc=ns.get(ns.idFromName('start:pc1'));
      const result=await pc.fetch(new Request('https://relay.invalid/internal-pc-retire',{method:'POST',
        headers:{[NEWBOT_PC]:'pc1'},body:JSON.stringify({sub,exp,input,link,output})}));
      if(result.status!==200)return await this.#retireNotice(result);
      const x=frame(await result.text(),512),proof=x?.output;
      if(!exact(x,['until','link','output'])||x.link!==link||!seq(x.until)||x.until>held.until||x.until>exp*1000||
         !exact(proof,['target','revision','closed','saved'])||proof.closed!==true||!capability(proof.saved)||
         proof.target!==output.target||proof.revision!==output.revision)return this.#refuseRetire('commit','closure-answer');
      const deadline=Math.min(exp*1000,x.until+SETTLE_MS);
      // A signed PC closure and the exact watch's sealed, unchanged history
      // are both required. Never infer success from loss of a socket.
      return await this.serial(async()=>{
        if(this.committingRetire!==held||!held.off||!lifeOwner(this.config,sub)||!await this.#select(bot))return this.#refuseRetire('commit',!held.off?'missing-off':'watch-authority');
        const b=this.bot,head=this.head();
        if(!b.retire||b.retired||b.pcId!=='pc1'||!b.enabled||!b.confirmed||b.owner!==sub||!this.#grant(sub,'send')||!this.#grant(sub,'stop')||
           !head?.sealed||head.g!==input.generation||head.device!=='pc1'||head.tip!==held.tip||this.history().base!==input.base||this.grant()||
           this.state.getWebSockets('publisher').some(peer=>peer.readyState===1)||!await this.#canWatch(user)||Date.now()>=deadline)return this.#refuseRetire('commit','sealed-watch');
        const changed=await this.config.DB.prepare(`INSERT INTO bot_lifecycle(bot,owner,pc,target,revision,saved,phase)
          SELECT b.bot,b.owner,p.id,?,?,?,'retired' FROM pc_bots b JOIN pcs p ON p.id=b.pc_id
          JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1 AND r.can_chat=1 AND r.can_retire=1
          JOIN devices d ON d.bot=b.bot AND d.device=p.id AND d.spki=p.spki
          JOIN viewer_assignments a ON a.bot=b.bot AND a.subject=b.owner AND a.policy='redacted'
          WHERE b.bot=? AND b.owner=? AND p.id='pc1' AND p.spki=? AND p.enabled=1 AND b.launch_confirmed=1
            AND b.can_send=1 AND b.can_stop=1 AND unixepoch('subsec')*1000<?
            AND (SELECT count(*) FROM viewer_assignments WHERE bot=b.bot)<=?
          ON CONFLICT(bot) DO UPDATE SET target=excluded.target,revision=excluded.revision,saved=excluded.saved,phase='retired'
            WHERE bot_lifecycle.phase='active' AND bot_lifecycle.owner=excluded.owner AND bot_lifecycle.pc=excluded.pc`).bind(output.target,output.revision,proof.saved,bot,sub,spki,deadline,MAX_ASSIGNMENTS).run();
        if(!changed.success||changed.meta.changes!==1)return this.#refuseRetire('commit','catalog-commit');
        for(const watch of this.state.getWebSockets('watch'))close(watch,1012);
        return response(204);
      });
    }finally{this.committingRetire=undefined;}
  }
  // Reserve in this named object's serial lane. D1 stays parked and the
  // old head stays sealed until both independently authenticated peers agree.
  async #revive(req){
    const bot=req.headers.get(MUTATION_BOT),user=frame(await req.text(),320);
    if(req.method!=='POST'||ws(req)||!namedObject(this.state,this.config,bot)||!exact(user,['sub','exp','revision','confirm'])||
       user.confirm!==bot||!opaque(user.revision)||!lifeOwner(this.config,user.sub)||!seq(user.exp))return denied();
    const {sub,exp,revision}=user;
    const held=await this.serial(async()=>{
      if(this.reviving||this.committingRetire||this.checkingRetire||!await this.#select(bot)||this.bot.retired!==revision)return;
      const row=await resumeAuthority(this.config,user,bot,revision);
      if(!row||this.state.getWebSockets('publisher').some(p=>p.readyState===1))return;
      this.#initialize();
      const head=this.head(),history=this.history(),launch=await this.state.storage.get(COMMAND_LAUNCH);
      if(!head?.sealed||head.device!=='pc1'||this.grant()||!seq(head.ordinal+1))return;
      const input={bot,name:row.name,target:row.target,saved:row.saved,revision,generation:crypto.randomUUID(),
        commands:this.config.NEWBOT_COMMANDS==='1'&&launch?.pc==='pc1'&&launch?.sub===sub,
        questions:this.config.NEWBOT_QUESTIONS==='1',expires:Math.min(exp*1000,Date.now()+START_LAUNCH_MS)};
      if(!reviveInput(input)||input.expires<=Date.now())return;
      let signal;const ready=new Promise(resolve=>signal=resolve);
      return this.reviving={input,spki:row.spki,user,head,history,ready,signal,authority:()=>resumeAuthority(this.config,user,bot,revision)};
    });
    if(!held)return response(409);
    const {input,spki,history,head}=held;
    try{
      const ns=this.config.RELAY,pc=ns.get(ns.idFromName('start:pc1'));
      const result=await pc.fetch(new Request('https://relay.invalid/internal-pc-revive',{method:'POST',
        headers:{[NEWBOT_PC]:'pc1'},body:JSON.stringify({sub,exp,input})}));
      if(result.status!==200)return response(result.status===429?429:503);
      const r=frame(await result.text(),512),x=r?.output;
      if(!exact(r,['until','link','output'])||!opaque(r.link)||!seq(r.until)||r.until>input.expires||
         !exact(x,['revision','generation','base','link'])||x.revision!==revision||x.generation!==input.generation||
         x.base!==history.base||!capability(x.link)||!held.peer||held.link!==x.link)return response(503);
      // phone-ready and the host receipt travel on separate sockets.
      let timer;
      try{await Promise.race([held.ready,new Promise(resolve=>{timer=setTimeout(resolve,Math.min(3000,Math.max(1,input.expires-Date.now())));})]);}
      finally{clearTimeout(timer);}
      return await this.serial(async()=>{
        const peer=held.peer,a=attach(peer),prior=this.head(),h=this.history();
        if(this.reviving!==held||peer.readyState!==1||a.role!=='publisher'||a.g!==input.generation||a.device!=='pc1'||a.spki!==spki||
          a.base!==history.base||!a.stop||a.noSend||!capability(a.phoneEpoch)||!prior?.sealed||prior.g!==head.g||prior.tip!==head.tip||
          h.tip!==history.tip||h.base!==history.base||this.grant()||!await this.#select(bot)||this.bot.retired!==revision||
          !await this.#enrolled(a)||peer.readyState!==1)return response(503);
        // Prepare the exact local grant while D1 still blocks every ordinary
        // publisher, viewer and control. No local write is needed after the
        // D1 visibility change. A declined activation seals the unused grant.
        this.state.storage.transactionSync(()=>{
          this.sql.exec('INSERT INTO generation VALUES (?, ?, 0, NULL, 0, ?)',a.g,head.ordinal+1,a.device);
          this.sql.exec('INSERT INTO publish_grant VALUES (1, ?, ?, ?)',a.g,a.base,a.cap);
        });
        try{
          await this.state.storage.sync();
          if(peer.readyState!==1||!await activate(this.config,sub,input,spki))return response(503);
          held.done=true;
        }finally{
          if(!held.done)this.state.storage.transactionSync(()=>this.seal(a.g));
        }
        for(const watch of this.state.getWebSockets('watch'))close(watch,1012);
        if(held.idle)void this.webSocketMessage(peer,held.idle);
        return response(204);
      });
    }finally{
      await this.serial(()=>{
        if(this.reviving===held)this.reviving=undefined;
        for(const peer of this.state.getWebSockets('publisher')){
          if(attach(peer).provisional===input.generation||peer===held.peer&&!held.done)close(peer);
        }
      });
    }
  }
  fetch(req) {
    if(req.url===indexURL)return changeIndex(this.state,this.config,req);
    if(req.url==='https://relay.invalid/internal-revive')return this.#revive(req).catch(()=>response(503));
    if (req.headers.has(NEWBOT_PC)) return this.#pcFetch(req).catch(()=>response(503));
    if(req.url==='https://relay.invalid/internal-retire')return this.#commitRetire(req).catch(()=>this.#refuseRetire('commit','relay-error'));
    if(req.url==='https://relay.invalid/internal-retire-check')return this.#checkRetire(req).catch(()=>this.#refuseRetire('check','relay-error'));
    return this.serial(async () => {
      const url = new URL(req.url);
      if (url.origin !== 'https://relay.invalid' || url.search || !(await this.#select(req.headers.get(MUTATION_BOT)))) return denied();
      if(this.bot.retired){
        if(url.pathname==='/internal-archive'){
          if(this.reviving)return response(409);
          if(req.method!=='POST'||ws(req)||req.headers.get(MUTATION_BOT)!==this.bot.id)return denied();
          const x=frame(await req.text(),256),b=this.bot;
          if(!exact(x,['sub','exp','revision','confirm'])||x.confirm!==b.id||x.revision!==b.retired||!lifeOwner(this.config,x.sub)||
             !b.enabled||b.pcId!=='pc1'||!await this.#canWatch(x)||x.exp*1000<=Date.now()||
             this.state.getWebSockets('publisher').some(peer=>peer.readyState===1))return denied();
          // Archive is a visibility change, not the separate history-admin operation.
          const changed=await this.config.DB.prepare(`UPDATE bot_lifecycle SET phase='archived'
            WHERE bot=? AND revision=? AND phase='retired' AND pc='pc1' AND owner=? AND unixepoch()<?
            AND EXISTS (SELECT 1 FROM pc_bots b JOIN pcs p ON p.id=b.pc_id
              JOIN pc_permissions r ON r.pc=p.id AND r.spki=p.spki AND r.can_list=1 AND r.can_chat=1 AND r.can_retire=1
              JOIN viewer_assignments a ON a.bot=b.bot AND a.subject=b.owner AND a.policy='redacted'
              JOIN devices d ON d.bot=b.bot AND d.device=p.id AND d.spki=p.spki
              WHERE b.bot=bot_lifecycle.bot AND b.owner=bot_lifecycle.owner AND p.id=bot_lifecycle.pc
              AND p.enabled=1 AND b.launch_confirmed=1)`).bind(b.id,b.retired,x.sub,x.exp).run();
          if(!changed.success||changed.meta.changes!==1)return denied();
          for(const watch of this.state.getWebSockets('watch'))close(watch,1012);
          return response(204);
        }
        if(url.pathname!=='/watch'&&!(url.pathname==='/publish'&&this.reviving&&!this.reviving.peer&&
          this.reviving.input.revision===this.bot.retired&&this.reviving.input.expires>Date.now()))return denied();
      }
      if (['/assign', '/revoke', '/delete-conversation'].includes(url.pathname)) {
        // Refuse before touching SQLite or inspecting sockets.
        const bot = req.headers.get(MUTATION_BOT);
        if (bot !== this.bot.id || (url.pathname !== '/delete-conversation' && this.bot.kind !== 'primary') ||
            req.method !== 'POST' || ws(req)) return denied();
        return this.#mutate(url.pathname, bot, frame(await req.text(), 192));
      }
      if (url.pathname===BOT_HOME_PATH || url.pathname===BOT_ICON_PATH) {
        if(this.config.PINEN_BOTS_HOME!=='1'||req.method!=='POST'||ws(req)||req.headers.get(MUTATION_BOT)!==this.bot.id)return denied();
        const edit=url.pathname===BOT_ICON_PATH;
        const data=frame(await req.text(),256);
        const allowed=async()=>startOwner(this.config,data?.sub)&&await this.#canWatch(data)&&data.exp*1000>Date.now();
        if(!exact(data,edit?['sub','exp','icon']:['sub','exp'])||(edit&&!knownIcon(data.icon))||!await allowed())return denied();
        this.#initialize();
        if(edit){botIcon(this.sql,data.sub,this.bot.labels.bot,data.icon);this.#changed();return response(204);}
        this.#dirty=undefined;
        await this.#checkPcPeers();
        const question=questionGrant(this.env,this.bot,data.sub)?await this.questions.summary(data.exp):undefined;
        if(!await allowed())return denied();
        const row={...homeActivity(this.sql,this.history().base,data.exp,Date.now()),icon:botIcon(this.sql,data.sub,this.bot.labels.bot),...(question?{question}:{})};
        if(!homeEntry(row))return response(503);
        const result=jsonResponse(row);
        // Same serialized observation and peer check. No second DO request.
        if(req.headers.get('X-Pinen-Include-Status')==='1')result.headers.set('X-Pinen-Home-Status',this.#listStatus());
        return result;
      }
      if (url.pathname === RECORD_COMMAND_LAUNCH) {
        // Neither public Worker forwards this path. Accept only the exact
        // provisional D1 route, before granting confirmed launch controls.
        const data=frame(await req.text(),192);
        if (req.method!=='POST' || ws(req) || this.config.NEWBOT_COMMANDS!=='1' || this.bot.confirmed!==false ||
            this.bot.enabled!==true || !exact(data,['pc','sub']) || data.pc!==this.bot.pcId ||
            this.config.NEWBOT_CONTROLS_PC!=='pc1' || data.sub!==this.bot.owner || data.sub!==this.config.NEWBOT_OWNER_SUB ||
            !(await enabledPc(this.config,data.pc,'start'))?.chat || !await pcEnrollment(this.config.DB,this.bot,data.pc)) return denied();
        await this.state.storage.put(COMMAND_LAUNCH,data);
        return response(204);
      }
      if (url.pathname === REVOKE_CONTROLS) { 
        if (req.headers.get(MUTATION_BOT)!==this.bot.id || req.method!=='POST' || ws(req)) return denied();
        const data=frame(await req.text(),192);
        if (!exact(data,['sub','exp']) || !await this.#canWatch(data) || !await revokeBotControls(this.config,this.bot,data.sub)) return denied();
        // Cancel outstanding unspent inputs, then remove tab capabilities without closing watches.
        this.#useRoute({...this.bot,grants:{...this.bot.grants,send:false,stop:false}});
        await this.#phoneLost();
        for (const viewer of this.state.getWebSockets('watch')) {
          const {phone,phoneEpoch,phoneKey,catalog,stop,stopKey,stopTurn,stopEpoch,questions,...a}=attach(viewer);
          if (a.sub!==data.sub || viewer.readyState!==1 || !await this.allowed(a)) continue;
          viewer.serializeAttachment(a);
          try {
            if (phone) send(viewer,{t:'phone-cap',g:null,base:a.base,key:null});
            if (stopKey) send(viewer,{t:'phone-stop-cap',g:null,base:a.base,id:null,key:null});
          } catch { /* Revocation is durable even when the UI receipt is lost. */ }
        }
        return response(204);
      }
      if (url.pathname === handoffPath) return this.#receiveHandoff(req);
      if (url.pathname === PHONE_PATH) {
        if (req.headers.get(MUTATION_BOT) !== this.bot.id || req.method !== 'POST' || ws(req)) return denied();
        const data = frame(await req.text(), (this.config.PINEN_ONE_SEND==='1'?ONE_FILE_FRAME:PHONE_TEXT_FRAME) + 512);
        if (!exact(data,['sub','exp','message'])) return denied();
        const action = stopInput(data.message) ? 'stop' : phoneInput(data.message) ? 'send' : null;
        if (!action || !this.#grant(data.sub,action) || (data.message.attachment &&
            (this.config.PINEN_ONE_SEND!=='1'||!attachmentGrant(this.env,this.bot,data.sub,data.message.attachment.kind==='image'))) ||
            !(await this.#canWatch(data))) return denied();
        this.#initialize();
        return await (action === 'stop' ? this.phone.stop.offer(data) : this.phone.offer(data)) ? response(202) : denied();
      }
      if (req.url === RELAY_STATUS && req.method === 'GET' && !ws(req)) {
        this.#initialize();
        await this.#checkPcPeers();
        return response(200,this.#listStatus());
      }
      const upgrade = req.method === 'GET' && ws(req);
      if (url.pathname === '/publish' && upgrade) {
        if (this.bot.enabled === false) return denied();
        const sockets = this.state.getWebSockets('publisher').filter((ws) => ws.readyState === 1);
        for (const ws of sockets) {
          const a = attach(ws);
          if (a.role === 'pending' && a.expires <= Date.now()) close(ws);
        }
        if (sockets.filter((ws) => ws.readyState === 1).length >= 4) return response(429);
        const nonce = nonce32();
        const expires = Date.now() + PROOF_MS;
        this.#initialize();
        const { base } = this.history();
        const mediaOffer=mediaMask(req.headers.get(MEDIA_HEADER))&mediaPublisherOffer(this.config,this.bot);
        const owned=this.config.PINEN_READABLE_STEPS==='1' && ownerVersion(req.headers.get(OWNER_STEP_HEADER));
        return this.upgrade('publisher', {role:'pending',nonce,expires,base,
          ...(this.bot.retired?{provisional:this.reviving.input.generation}:{}),...(mediaOffer?{mediaOffer}:{}),
          ...(req.headers.get(PHONE_TEXT_HEADER)===String(PHONE_BYTES)?{longText:true}:{}),
          ...(owned?{ownerSteps:true,...(owned==='3'?{ownerDetails:true}:{})}:{}),
          ...(this.bot.pcId && req.headers.get(QUESTION_CARD_HEADER)==='2'?{questionCard:true}:{}),
          ...(this.bot.pcId && this.config.PINEN_ONE_SEND==='1' && req.headers.get(ONE_SEND_HEADER)==='1'?{oneSend:true,...(req.headers.get(ONE_FILE_HEADER)==='1'?{oneFile:true}:{})}:{})}, {t:'challenge',nonce,expires,base});
      }
      if (url.pathname === '/watch' && upgrade) {
        if(req.headers.get('X-Pinen-Saved-Revision')!==(this.bot.retired??null))return denied();
        const data = frame(req.headers.get(WATCH_CONTEXT));
        const route = req.headers.get(MUTATION_BOT);
        if (route !== this.bot.id && (route !== null || this.bot.kind === 'managed')) return denied();
        const fields = ['sub', 'exp', 'cursor', 'deleteBot'];
        const optional = ['phone','stop','composer','questions','attachments','photos','instant'].filter(k=>data?.[k] === true);
        const withMedia=mediaId(data?.mediaTab)&&[1,2,3].includes(data.mediaMode)&&data.composer===true&&data.phone===true&&data.stop===true;
        if (!exact(data, [...fields,...optional,...(withMedia?['mediaTab','mediaMode']:[])]) || (data.composer && !data.phone && !data.stop)) return denied();
        const { sub, exp, cursor } = data;
        if(this.bot.retired&&(cursor!==null||data.deleteBot!==null||optional.length||withMedia||req.headers.has(OWNER_STEP_HEADER)))return denied();
        const mediaMode=withMedia?(data.mediaMode&mediaRights(this.config,this.bot,sub)):0;
        if (!id(sub) || !seq(exp) || (data.deleteBot !== null && data.deleteBot !== this.bot.id) ||
            (cursor !== null && !resume(cursor))) return denied();
        const ownerSteps = this.#stepOwner(sub) && ownerVersion(req.headers.get(OWNER_STEP_HEADER));
        const viewKey = b64(await crypto.subtle.digest('SHA-256', encode(JSON.stringify([this.env.VIEW_ORIGIN, this.env.BOT, sub,
          ...(ownerSteps?[`owner-steps-v${ownerSteps}`]:[])]))));
        if (!(await this.#canWatch({ sub, exp }))) return denied();
        if (this.state.getWebSockets('watch').filter((socket) => socket.readyState === 1).length >= 8) return response(429);
        this.#initialize();
        // A rollout may configure Delete on only one Worker. Hide the action
        // unless both grant it, without denying otherwise authorized watch.
        const deleteBot = data.deleteBot && this.#grant(sub,'delete') ? this.bot.id : null;
        await this.#checkPcPeers();
        const page = this.page({ role: 'viewer', sub, exp, viewKey, deleteBot, ...(this.bot.retired?{savedRevision:this.bot.retired}:{}), ...(ownerSteps?{ownerSteps:true,...(ownerSteps==='3'||ownerSteps==='4'?{ownerDetails:true}:{}),...(ownerSteps==='4'?{parts:true}:{})}:{}),
          ...(mediaMode?{mediaMode,mediaTab:data.mediaTab}:{}),
          ...(data.phone && this.#grant(sub,'send') ? {phone:true,...(data.instant&&data.composer?{instant:true}:{})} : {}),
          ...(data.stop && this.#grant(sub,'stop') ? {stop:true} : {}), ...(data.composer ? {composer:true} : {}),
          ...(data.questions && questionGrant(this.env,this.bot,sub) ? {questions:true,
            ...(req.headers.get(QUESTION_CARD_HEADER)==='2'?{questionCard:true}:{})} : {}),
          ...(data.attachments && attachmentGrant(this.env,this.bot,sub) ? {attachments:true} : {}),
          ...(data.photos && attachmentGrant(this.env,this.bot,sub,true) ? {photos:true} : {}) }, cursor);
        return this.upgrade('watch', page.viewer, page.data);
      }
      return denied();
    }).catch(() => response(503));
  }
  async #mutate(path, bot, data) {
    if (path === '/delete-conversation') {
      // Designated subject is verified by the viewer Worker; check that the
      // forwarded identity still has access when this serialized mutation runs.
      if (!exact(data, ['sub', 'exp']) || !this.#grant(data.sub,'delete') || !(await this.#canWatch(data))) return denied();
      this.#initialize();
      const base = this.history().tip + 1;
      if (!seq(base)) return response(503);
      this.state.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM display');
        this.sql.exec('UPDATE history SET base = ?, tip = ? WHERE singleton = 1', base, base);
        const head = this.head();
        if (head) this.seal(head.g);
      });
      for (const ws of this.state.getWebSockets('publisher')) {
        try { ws.serializeAttachment({ role: 'spent' }); } catch {}
        close(ws);
      }
      await this.#phoneLost();
      await this.broadcast(null);
      return response(204);
    }
    if (path === '/assign') {
      if (!exact(data, ['id']) || !id(data.id)) return denied();
      this.#initialize();
      return await assign(this.env.DB, data.id, bot) ? response(204) : denied();
    }
    if (!exact(data, ['role', 'id']) || !['viewer', 'publisher'].includes(data.role) || !id(data.id)) return denied();
    const viewer = data.role === 'viewer';
    this.#initialize();
    await this.env.DB.prepare(viewer ? 'DELETE FROM viewer_assignments WHERE subject = ? AND bot = ?' :
      'DELETE FROM devices WHERE device = ? AND bot = ?').bind(data.id, bot).run();
    for (const ws of this.state.getWebSockets(viewer ? 'watch' : 'publisher')) {
      const a = attach(ws);
      if ((viewer ? a.sub : a.device) === data.id) {
        ws.serializeAttachment({ role: 'revoked' });
        close(ws);
        await this.#phoneLost(ws);
      }
    }
    if (!viewer) {
      const head = this.head();
      if (head && !head.sealed && head.device === data.id) {
        this.state.storage.transactionSync(() => this.seal(head.g));
        await this.broadcast(this.presence());
      }
    }
    return response(204);
  }
  webSocketMessage(ws, raw) {
    const arrival=performance.now();
    return this.serial(async () => {
      const a = attach(ws);
      if(a.role==='window-viewer'){
        try{return await this.#windowMessage(ws,raw,a,arrival);}catch{return close(ws,1011);}
      }
      if (a.role === 'newbot-pc' || a.role === 'newbot-pending') {
        try { return await this.#pcMessage(ws,raw,a); } catch { return this.#pcClosed(ws); }
      }
      if (!(await this.#select(a.registryBot))||!sameEpoch(a,this.bot)) return close(ws);
      const staged=this.bot.retired&&this.reviving?.input.revision===this.bot.retired&&this.reviving.input.expires>Date.now()?this.reviving:null;
      if(a.role==='pending'&&a.provisional!==staged?.input.generation)return close(ws);
      if(this.bot.retired&&!(a.role==='viewer'&&['ping','next'].includes(raw))&&
         !(staged&&(a.role==='pending'||a.role==='publisher'&&staged.peer===ws)))return close(ws);
      if (a.role === 'viewer') {
        if (ws.readyState !== 1 || !(await this.allowed(a))) { close(ws); await this.#phoneLost(ws); return; }
        if (raw === 'ping') {
          ws.send('pong');
          this.#initialize();
          await this.#checkPcPeers();
          this.phone.sync(ws);
          await this.questions.sync(ws);
          await this.#attachmentSync(ws);
          await this.#mediaSync(ws);
          return;
        }
        if(a.instant&&a.phone&&a.composer&&!a.more&&typeof raw==='string'&&raw.startsWith('{"t":"screen-ms"')){
          if(raw.startsWith('{"t":"screen-ms","tapToRowMs":'))return this.#startScreen(ws,a,raw);
          return this.#screen(ws,raw);
        }
        if(a.instant&&a.phone&&a.composer&&!a.more&&typeof raw==='string'&&raw.startsWith('{"t":"instant-')){
          this.#initialize();
          const x=frame(raw,PHONE_TEXT_FRAME+128);
          if(!exact(x,['t','message']))return close(ws);
          if(x.t==='instant-check')return this.phone.check(ws,x.message);
          const m=x.message;
          if(x.t!=='instant-send'||!exact(m,['id','base','g','text','key'])||!phoneAddress(m)||!capability(m.key)||m.key!==a.phoneKey||m.base!==a.base)return close(ws);
          // offer() screens the entire literal. A rejected literal is not an Access denial.
          if(await this.phone.instant(ws,m,arrival))this.#observations.add(ws);
          return;
        }
        if(typeof raw==='string'&&raw.startsWith('{"t":"media-')){
          if(!a.mediaTab)return;
          const msg=readMediaFrame(raw);
          if(msg){this.#initialize();await this.media.watch(ws,msg);}
          return;
        }
        if (raw !== 'next') {
          const answer = a.questions===true && withinQuestionFrame(raw,QUESTION_ANSWER_FRAME) ? frame(raw,QUESTION_ANSWER_FRAME) : null;
          if (answer?.t==='phone-question-answer') {
            if (!questionFrame(answer,answer.t) || (answer.answers && a.questionCard!==true)) return;
            this.#initialize();
            await this.#checkPcPeers();
            const answered=await this.questions.answer(ws,answer);
            if(answered)this.#changed();
            if (!answered) {
              send(ws,{...questionWire('phone-question-result',answer),accepted:false});
            }
            return;
          }
          const request = frame(raw,a.photos===true && this.env.PINEN_PHOTO_UPLOADS==='1'?PHOTO_FRAME:Math.max(PHONE_FRAME,ATTACH_FRAME));
          if (typeof request?.t === 'string' && request.t.startsWith('attachment-')) {
            if (a[request.photo===true?'photos':'attachments']!==true || raw.length>(request.photo===true?PHOTO_FRAME:ATTACH_FRAME) || !attachmentFrame(request)) return; // No change to the underlying watch.
            this.#initialize();
            if (request.t==='attachment-request') return this.#askAttachment(ws,request);
            if (request.t==='attachment-offer' || request.t==='attachment-body') return this.attachments.fromWatch(ws,request);
            return;
          }
          if (raw.length>PHONE_FRAME || !phoneCatalog(request,'key')) return close(ws);
          this.#initialize();
          return this.phone.catalog(ws,request);
        }
        if (a.more) {
          this.#initialize();
          this.deliverPage(ws, this.page(a, { view: a.viewKey, base: a.base, after: a.after }));
          await this.questions.sync(ws);
          await this.#attachmentSync(ws);
          await this.#mediaSync(ws);
        }
        return; // A page request in flight at deletion has nothing left to do.
      }
      if (!['publisher', 'pending', 'superseded'].includes(a.role)) return close(ws);
      this.#initialize();
      const small = frame(raw);
      const large = !small && frame(raw,PHONE_FRAME);
      const fullQuestion = !small && a.role==='publisher' && a.questions===true && a.questionCard===true && withinQuestionFrame(raw,QUESTION_FRAME)
        ? (large ?? frame(raw,QUESTION_FRAME)) : null;
      const control = small ?? (phoneCatalog(large,'data') ? large :
        questionFrame(fullQuestion,'phone-question-show') && fullQuestion.card ? fullQuestion : null);
      const { base } = this.history();
      if (a.base !== base) return close(ws);
      if (a.role === 'publisher' && !(await this.#enrolled(a))) return this.#invalidatePublisher(ws);
      if(staged&&a.role==='publisher'&&!['phone-ready','watch-ping'].includes(control?.t)){
        if(!staged.idle&&exact(control,['v','n','item'])&&control.v===2&&control.n===1&&exact(control.item,['kind'])&&control.item.kind==='idle'){
          staged.idle=raw;return;
        }
        return close(ws);
      }
      if (exact(control, ['t', 'g', 'base', 'cap']) && control.t === 'retire') {
        // A bearer grant can only retire itself, even during a pending reconnect.
        // A bare close from that unauthenticated socket has no such authority.
        if (control.base !== base || !this.matches(control, this.grant()) ||
            (a.role !== 'pending' && !this.matches(a, control))) return close(ws);
        if (this.bot.pcId && (a.role === 'superseded' ? !await this.#enrolled(a) :
            a.role === 'pending' && !await enrollment(this.env,this.head()?.device,this.bot))) return close(ws);
        const held=this.committingRetire;
        if(held?.peer===ws&&a.role==='publisher'&&held.epoch===a.phoneEpoch&&a.g===held.input.generation&&a.base===held.input.base)held.off=true;
        await this.retire(control);
        return close(ws, REMOTE_OFF);
      }
      if (a.role === 'superseded') return close(ws);
      if (a.role === 'pending') {
        const proof = await consumeProof(control, a, this.env, next => ws.serializeAttachment(next), Date.now, this.bot, staged);
        if (!proof || ws.readyState !== 1) return close(ws);
        const {initial,...checked} = proof;
        const head = this.head();
        const legacy = checked.cap === null;
        const exists = (legacy || initial) && [...this.sql.exec('SELECT 1 FROM generation WHERE g = ?', checked.g)].length > 0;
        if(staged){
          if(staged.peer||!initial||exists||!head?.sealed||head.g!==staged.head.g||this.grant()||checked.g!==staged.input.generation||
             checked.device!=='pc1'||checked.spki!==staged.spki||checked.base!==staged.history.base)return close(ws);
          const row=await resumeAuthority(this.config,staged.user,this.bot.id,this.bot.retired);
          if(row?.spki!==staged.spki||row.saved!==staged.input.saved||row.target!==staged.input.target||row.name!==staged.input.name||
             staged.input.expires<=Date.now())return close(ws);
          staged.link=await successorLink(a.nonce);staged.peer=ws;
        }else if ((legacy || initial) && !exists) {
          const ordinal = (head?.ordinal ?? 0) + 1;
          if (!seq(ordinal)) return close(ws);
          checked.cap ??= nonce32();
          this.state.storage.transactionSync(() => {
            if (head) this.seal(head.g);
            this.sql.exec('INSERT INTO generation VALUES (?, ?, 0, NULL, 0, ?)', checked.g, ordinal, checked.device);
            this.sql.exec('INSERT INTO publish_grant VALUES (1, ?, ?, ?)', checked.g, base, checked.cap);
          });
        } else if (legacy || !head || head.sealed || head.g !== checked.g || head.device !== checked.device ||
            (initial && head.tip !== 0) || !this.matches(checked, this.grant())) return close(ws);
        const canCarry=!staged&&this.bot.pcId&&(a.mediaOffer&2);
        let firstPull=canCarry?await this.#takeFirst(checked):undefined;
        // An initial retry after a lost ready presents its original random
        // capability in a fresh proof. It neither creates nor resets the grant.
        for (const previous of this.state.getWebSockets('publisher')) {
          const binding = attach(previous);
          if (previous !== ws && binding.role === 'publisher') {
            // Same-grant late OFF closes still have authority to retire, but
            // the superseded socket may never append another record.
            const {firstPull:prior,...rest}=binding;
            if(canCarry&&prior&&this.matches(binding,checked)&&binding.device===checked.device&&binding.spki===checked.spki){
              firstPull=await this.media.carry(prior,this.#mediaKey(checked));
            }
            previous.serializeAttachment({ ...rest, role: 'superseded' });
            close(previous);
            await this.#phoneLost(previous);
          }
        }
        const card={...(a.mediaOffer?{mediaOffer:a.mediaOffer}:{}),...(a.ownerSteps===true && this.config.PINEN_READABLE_STEPS==='1'?{ownerSteps:true}:{}),...(a.questionCard===true && this.bot.pcId?{questionCard:true}:{}),...(a.oneSend===true && this.bot.pcId?{oneSend:true,...(a.oneFile===true?{oneFile:true}:{})}:{})};
        ws.serializeAttachment({...checked,...(firstPull?{firstPull}:{}),...(a.longText?{longText:true}:{}),...(this.bot.pcId?{registryBot:this.bot.id}:{}),...card,
          ...(card.ownerSteps && a.ownerDetails===true?{ownerDetails:true}:{})});
        send(ws, {t:'ready',base,cap:checked.cap,tip:staged?0:this.head().tip,...card});
        if(staged)return;
        await this.broadcast(this.presence());
        return;
      }
      const head = this.head();
      if (ws.readyState !== 1 || !head || (!staged&&(a.g !== head.g || head.sealed || a.device !== head.device ||
          !this.matches(a, this.grant())))) return close(ws);
      if(typeof raw==='string'&&raw.startsWith('{"t":"media-')){
        if(!a.mediaMode)return;
        const packet=readMediaPc(raw);
        if(packet)await this.media.publisher(ws,packet.row,packet.binding,packet.until);
        else {
          const msg=readMediaFrame(raw);
          if(msg?.t==='media-offer'||msg?.t==='media-locate')await this.media.publisher(ws,msg);
        }
        return;
      }
      // Heartbeats are accepted only on the proved, current, enrolled
      // publisher above. They neither touch history nor wake viewer tabs.
      if (control?.t === 'watch-ping') {
        if (!exact(control,['t','n']) || !seq(control.n)) return close(ws);
        send(ws,{t:'watch-pong',n:control.n});
        return;
      }
      if (control?.t === 'phone-ready') {
        const required = ['t','g','base'];
        const flags = [...(control.stop === true ? ['stop'] : []), ...(control.send === false && control.stop === true ? ['send'] : []),
          ...((control.commands === true || (control.commands === launchCommands && this.bot.pcId && control.stop === true)) &&
            control.send !== false ? ['commands'] : []),
          ...(control.questions === true && this.bot.pcId && control.stop && control.send !== false ? ['questions'] : []),
          ...(this.bot.pcId && control.stop === true && control.send !== false ?
            ['attachments','photos'].filter(k=>control[k]===true) : []),
          ...([1,2,3].includes(control.mediaMode)&&a.mediaOffer&&(a.mediaOffer&control.mediaMode)===control.mediaMode&&control.stop===true&&control.send!==false?['mediaMode',...(control.mediaElapsed===true?['mediaElapsed',...(control.sentHistory===true&&a.oneSend&&(control.mediaMode&2)?['sentHistory']:[])]:[])]:[])];
        if (!exact(control,[...required,...flags]) || this.bot.kind === 'extra' || control.g !== a.g || control.base !== a.base || a.phoneEpoch) return close(ws);
        ws.serializeAttachment({...a,...(control.mediaMode?{mediaMode:control.mediaMode,mediaElapsed:control.mediaElapsed===true,sentHistory:control.sentHistory===true}:{}),oneSend:a.oneSend===true && control.stop===true && control.send!==false,phoneEpoch:nonce32(),...(control.stop ? {stop:true} : {}),...(control.send === false ? {noSend:true} : {}),
          ...(control.commands === launchCommands ? {launchCommands:true} : {}), ...(control.questions ? {questions:true} : {}),
          ...(control.attachments ? {attachments:true} : {}), ...(control.photos ? {photos:true} : {})});
        if(staged){
          if(!control.stop||control.send===false||!!control.commands!==staged.input.commands||!!control.questions!==staged.input.questions)return close(ws);
          staged.signal();return;
        }
        if(control.mediaMode&2)await this.media.resume(ws);
        for (const viewer of this.state.getWebSockets('watch')) {
          if (await this.allowed(attach(viewer))) this.phone.sync(viewer);
          if (control.attachments || control.photos) await this.#attachmentSync(viewer);
          if (control.mediaMode) await this.#mediaSync(viewer);
        }
        return;
      }
      if (typeof control?.t==='string' && control.t.startsWith('attachment-')) {
        if (ws!==this.#attachmentPublisher(control.photo) ||
            (!attachmentFrame(control) && !ownerAttachmentFrame(control,'attachment-armed')) || control.g!==a.g || control.base!==a.base) return;
        if (control.t==='attachment-armed') {
          const row=this.attachmentRequest;
          if (!row || row.pc!==ws || !sameAttachment(row,control) || row.until<=Date.now()) return;
          this.#clearAttachmentRequest();
          await this.attachments.bind(ws,row.watch,control);
        } else if (control.t==='attachment-ready' || control.t==='attachment-result') {
          const row=this.attachmentRequest;
          if (control.t==='attachment-result' && !control.accepted && row?.pc===ws && sameAttachment(row,control)) {
            this.#clearAttachmentRequest();
            if (row.until>Date.now() && await this.#attachmentWatch(row.watch,row) && ws===this.#attachmentPublisher(row.photo)) {
              try {send(row.watch,control);} catch { /* Watch departed. */ }
            }
          } else await this.attachments.fromPc(ws,control);
        }
        return;
      }
      if (control?.t === 'handoff-enable' || control?.t === 'handoff-send') {
        if (!this.bot.pcId || !handoffFrame(control) || control.g!==a.g || control.base!==a.base) return close(ws);
        if (control.t==='handoff-enable') {
          if (control.n<=(a.handoffToggle??0)) return;
          ws.serializeAttachment({...a,handoffToggle:control.n,handoff:false});
          const enabled=control.enabled && this.#handoffRoute(this.bot) && !!await assignedBot(this.config.DB,this.bot.owner,this.bot);
          const latest=attach(ws);
          if (latest?.g!==a.g || latest.base!==a.base || latest.handoffToggle!==control.n) return;
          ws.serializeAttachment({...latest,handoff:enabled});
          send(ws,{t:'handoff-state',g:a.g,base:a.base,n:control.n,enabled});
        } else if (a.handoff===true && control.n>(a.handoffN??0) && !(a.handoffBefore>Date.now())) {
          ws.serializeAttachment({...a,handoffN:control.n,handoffBefore:Date.now()+handoffMs});
          await this.#sendHandoff(ws,a,control);
        }
        return;
      }
      if (control?.t === 'turn-finished') {
        if (!this.bot.pcId || !exact(control,['t','g','base','n']) || control.g !== a.g || control.base !== a.base ||
            !seq(control.n) || control.n === 0 || !capability(a.phoneEpoch) || a.noSend || !a.stop) return close(ws);
        this.#notify(ws,'finished',control.n);
        return;
      }
      if (typeof control?.t === 'string' && control.t.startsWith('phone-')) {
        if (!capability(a.phoneEpoch) || control.g !== a.g || control.base !== a.base) return close(ws);
        const worked = control.t.startsWith('phone-question-') ?
          a.questions === true && (!control.card || a.questionCard===true) && questionFrame(control,control.t) && control.t !== 'phone-question-answer' &&
            (!questionGrant(this.env,this.bot,this.bot.owner) || await this.questions.receive(ws,control)) :
          control.t === 'phone-catalog' ? await this.phone.catalogReply(ws,control) :
          control.t === 'phone-stop-want' && a.stop === true ? await this.phone.stop.want(ws,control) :
          control.t === 'phone-stop-active' || control.t === 'phone-stop-idle' ? await this.phone.stop.announce(ws,control) :
          await this.phone.receive(ws,control);
        if(worked&&control.t.startsWith('phone-question-'))this.#changed();
        if (!worked) close(ws);
        return;
      }
      const payload = frame(raw, MAX_RECORD_FRAME);
      if (exact(payload, ['t', 'item']) && payload.t === 'live') {
        const projected = live(payload.item);
        if (!projected) return close(ws);
        const item=projected.ownerShell && !this.#publisherSteps(a,projected) ?
          withoutOwnerShell(projected):projected;
        await this.broadcast({ t: 'live', g: a.g, item });
        return;
      }
      const record = event(payload);
      if (!record) return close(ws);
      if (record.n <= head.tip) { send(ws, { t: 'ack', n: record.n }); return; }
      if (record.n !== head.tip + 1) return close(ws);
      const n = this.history().tip + 1;
      if (!seq(n)) return close(ws, 1011);
      this.state.storage.transactionSync(() => {
        const {ownerShell}=record.item;
        this.sql.exec('INSERT INTO display VALUES (?, ?, ?)', n, JSON.stringify(ownerShell?withoutOwnerShell(record.item):record.item), Date.now());
        if(ownerShell && this.#publisherSteps(a,record.item))
          this.sql.exec('INSERT INTO owner_step VALUES (?, ?)',n,JSON.stringify(ownerShell));
        this.sql.exec('UPDATE history SET tip = ? WHERE singleton = 1', n);
        this.sql.exec('UPDATE generation SET tip = ?, activity = ? WHERE g = ?', record.n,
          activity(record.item.kind) ? record.item.kind : head.activity, a.g);
      });
      send(ws, { t: 'ack', n: record.n });
      const item=record.item.ownerShell && !this.#publisherSteps(a,record.item) ?
        withoutOwnerShell(record.item):record.item;
      await this.broadcast({ t: 'record', g: a.g, record: { ...record, item, n } });
    }).catch(() => close(ws, 1011));
  }
  webSocketClose(ws, code) {
    return this.serial(async () => {
      const a = attach(ws);
      if(a.role==='window-viewer'){this.chat.lost(ws);close(ws,1000);return;}
      if (a.role?.startsWith('newbot-')) return this.#pcClosed(ws);
      if (!(await this.#select(a.registryBot))||!sameEpoch(a,this.bot)) return close(ws);
      if (code !== 1006) close(ws, code >= 3000 && code <= 4999 ? code : 1000);
      if (a.role === 'viewer') { await this.#phoneLost(ws); return; }
      if (a.role !== 'publisher' && a.role !== 'superseded') return;
      this.#initialize();
      if(a.role==='publisher'&&code!==REMOTE_OFF&&a.firstPull)await this.#parkFirst(a);
      ws.serializeAttachment({ role: 'spent' });
      await this.#phoneLost(ws);
      if (!this.matches(a, this.grant())) return;
      if (code === REMOTE_OFF && (!this.bot.pcId || await this.#enrolled(a))) return this.retire(a);
      if (a.role === 'publisher' && !this.online(a.g, ws)) {
        const { activity } = this.presence();
        await this.broadcast({ t: 'presence', g: a.g, online: false, activity });
      }
    }).catch(() => {});
  }
  webSocketError(ws) { close(ws, 1011); return this.webSocketClose(ws, 1006); }
}
