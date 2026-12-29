import { fork } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { managedSwitch, publisherOrigin } from './gate.mjs';
import { pinFeature } from './feature-switch.mjs';
import { capability, epoch, exact, frame, id, item, proofText, PROOF_MS, seq, startControls } from './protocol.mjs';
import { live } from './web/display.mjs';
import {observeManagedWatch} from './managed-association.mjs';
import { textEvents, sessionId } from './window.mjs';
import { phoneAddress, phoneCatalog, phoneOffer, phonePermit, phoneText } from './phone-message.mjs';
import { phoneTurn } from './phone-turn.mjs';
import { managedMediaUpload } from './managed-media-upload.mjs';
import { managedMediaExport, mediaExportParameters, fileIntent } from './managed-media-export.mjs';
import { mediaProject } from './media-project.mjs';
import { managedSent } from './managed-sent.mjs';
import { redact } from './redact.mjs';
import { phoneCommands } from './phone-commands.mjs';
import { guardSessionCommands, remoteOffCommand } from './sdk-turn-guard.mjs';
import { phoneStop, stopFrame, stopPermit } from './phone-stop.mjs';
import { phoneQuestion, pickQuestionCard, questionParameters, questionResult } from './phone-question.mjs';
import {bindConfirmation} from './owner-confirm.mjs';
import {scratchPng} from './scratch-png.mjs';
import { prepareOne } from './photo-project.mjs';
import { attachmentLocal } from './attachment-local.mjs';
import { projectPhotos } from './photo-project.mjs';
import { questionFrame, questionWire } from './web/phone-question-wire.mjs';
import { conversation } from './capture.mjs';
import { MAX_PENDING_RECORDS } from './pc.mjs';
import { handoffBot, handoffFrame, handoffKind, handoffKinds, handoffMs } from './handoff-wire.mjs';

const worker = new URL('./managed-worker.mjs', import.meta.url);
const spawn = () => fork(fileURLToPath(worker), [], {cwd:fileURLToPath(new URL('.',worker)),
  env:{}, execArgv:[], stdio:['ignore','ignore','ignore','ipc'], windowsHide:true});
const interactive = ctx => ctx?.mode === 'tui' && ctx.hasUI === true;
const ready = ctx => interactive(ctx) && ctx.isIdle() === true && ctx.hasPendingMessages() === false;
const lifecycle = ['session_before_switch','session_before_fork','session_before_tree','session_shutdown','session_start'];
const MAX_PREVIEW_SLOTS = 32;
const bounded = x => typeof x === 'string' && x.length > 0 && x.length <= 512;
const fields = ['window','directory','origin','bot','device','session','branch','runtime'];
const same = (a,b) => !!a && !!b && fields.every(k=>a[k] === b[k]);
const selectedBinding = x => Object.freeze(Object.fromEntries(fields.map(k=>[k,x?.[k]])));

// Private capability handed to the trusted launcher, not serialized to a
// project or derived from a phone value. The launcher binds only the fresh
// window's first selection and passes `optIn` through its isolated broker.
export function createLaunchOptIn({bot,device,origin,controls,commands,questions,admit,admitSpawn,signal,now = Date.now, expires = now()+45_000}) {
  // The trusted PC relay passes the verified signed deadline. Do not start a
  // second clock at ticket creation or let the ticket outlive that permit.
  let bound, claimed = false, sealed = false, current;
  const live = () => !sealed && now() < expires;
  const optIn = Object.freeze({
    consume(binding) {
      if (!live() || claimed || !same(bound,binding)) return false;
      claimed = true;
      return true;
    },
    confirm(binding, enabled) {
      if (!live() || !claimed || current || !same(bound,binding) || enabled() !== true) return false;
      current = enabled;
      return true;
    }
  });
  return Object.freeze({adapter:Object.freeze({bot,device,origin,signal,controls,questions:questions===true&&controls===startControls,commands:commands===true&&controls===startControls,
    admit:()=>live() && admit() === true,
    admitSpawn:()=>live() && admitSpawn?.() === true,
    bind(selection) {
      const b = selectedBinding(selection);
      if (!live() || bound || !fields.every(k=>bounded(b[k])) || b.bot !== bot || b.device !== device || b.origin !== origin) return null;
      bound = b;
      return optIn;
    }}), confirmed:()=>live() && current?.() === true, seal:()=>{sealed=true;} });
}

// Trusted managed launcher integration (injected, never discovered via cwd,
// environment, flags or extension events). selection() is authoritative and
// synchronous; branch is a selection epoch, not the moving transcript head.
// claim(binding, localCommand, onRevoked) atomically consumes a local editor
// dispatch and binds an exclusive lease to this connection. It returns a lease
// with binding, current(), signCng(payload), release(), and optional allowStop.
// Broker cross-checks local provenance, identity, switch and active lease at
// claim/sign time, with a non-exportable CNG key behind OS isolation. A
// same-account script that can open the key is not a broker.
export function installManagedWatch(pi, broker, {spawnWorker = spawn, launchOptIn, deferLaunch = false, launchGeneration, launchControls, launchQuestions, launchCommands, launchProject, launchLabel, getSession, retirementHost} = {}) {
  let initialOptIn = launchOptIn;
  const launchExportSwitch=initialOptIn && launchControls===startControls && pinFeature('mediaExport');
  let firstStart = true;
  let active;
  let phoneOwner;
  const phoneSource = new AsyncLocalStorage();
  pi.on('before_agent_start',event=>{
    const origin=phoneOwner?.beforeStart(event);
    if(!origin||!active?.scratch)return origin;
    return {...origin,systemPrompt:origin.systemPrompt+' For small non-secret temporary PNGs, use pinen_scratch_png to create each fresh project file directly from the finished PNG bytes as base64. Do not send private images or credentials to the tool. Do not reserve an empty file, import a path or rewrite the file afterwards. For cleanup of those scratch files in this same task, use only the literal form rm -f -- first.png second.png with the names created by the tool. Wait for Donald’s decision. If creation or confirmation fails, leave the files alone.'};
  });
  const status = (ctx,text) => { try { if (interactive(ctx)) ctx.ui.setStatus('pinen-watch', text); } catch {} };
  const release = lease => {
    // Broker cleanup is best effort; neither a throw nor a rejection can interrupt Pi.
    if (!lease) return;
    try { void Promise.resolve(lease.release()).catch(()=>{}); } catch {}
  };
  let noticeTimer;
  const statusHandoff=(ctx,text)=>{
    clearTimeout(noticeTimer);
    noticeTimer=undefined;
    try{if(interactive(ctx))ctx.ui.setStatus('pinen-handoff',text);}catch{}
  };
  function showHandoffNotice(local,row){
    // Relay checked server expiry. Never compare the server wall clock with the
    // PC's wall clock: display for a bounded interval from local receipt.
    statusHandoff(local.ctx,`${handoffKinds[row.kind]} · ${row.from}`);
    const timer=noticeTimer=setTimeout(()=>{
      if(noticeTimer===timer && active===local)statusHandoff(local.ctx,undefined);
    },handoffMs);
    timer.unref?.();
  }
  function handoffEnabled(local){
    if(!local?.handoffSwitch)return false;
    if(local.handoffSwitch())return true;
    local.handoffSwitch=undefined;
    const wasOn=local.handoffOn||local.handoffOptIn;
    clearHandoffOptIn(local);
    local.handoffOn=false;
    local.handoffPending=undefined;
    local.handoffRevision=(local.handoffRevision??0)+1;
    if(wasOn&&local.connected){
      const n=local.handoffToggle=(local.handoffToggle??0)+1;
      ipc(local,{t:'handoff',link:local.link,row:{t:'handoff-enable',enabled:false,n}});
    }
    statusHandoff(local.ctx,undefined);
    return false;
  }
  function clearHandoffOptIn(local) {
    clearTimeout(local.handoffOptIn?.timer);
    local.handoffOptIn=undefined;
  }
  function expireHandoffOptIn(local) {
    clearHandoffOptIn(local);
    local.handoffOn=false;
    const n=local.handoffToggle=(local.handoffToggle??0)+1;
    ipc(local,{t:'handoff',link:local.link,row:{t:'handoff-enable',enabled:false,n}});
    statusHandoff(local.ctx,'Handoff opt-in unconfirmed · try /pinen-handoff on again');
  }
  function handoffWriteFailed(local,op,n) {
    if (op==='handoff-enable' && local.handoffOptIn?.n===n) {
      clearHandoffOptIn(local);
      statusHandoff(local.ctx,'Could not send handoff opt-in · try /pinen-handoff on again');
    } else if (op==='handoff-send' && local.handoffPending?.n===n) {
      local.handoffPending=undefined;
      statusHandoff(local.ctx,'Could not send handoff · not retried');
    }
  }
  function end(local, text = 'Remote off') {
    if (active !== local) return;
    active = undefined;
    local.unbind?.();local.unbind=undefined;
    local.releaseConfirmation?.();local.scratch?.reset();
    clearInterval(local.timer);
    clearHandoffOptIn(local);
    local.phone?.clear();
    local.stop?.clear();
    local.question?.cancel();
    local.attachment?.reset();
    local.sent?.close();
    local.mediaUpload?.dispose();
    local.mediaExport?.dispose();
    statusHandoff(local.ctx,undefined);
    local.capture?.stop();
    release(local.lease);
    const child = local.child;
    if (child && child.exitCode == null && child.signalCode == null) {
      // Allow a graceful retire, then end only this owned child if stuck.
      const kill = setTimeout(()=>{ try { child.kill(); } catch {} },1000);
      kill.unref();
      child.once('exit',()=>clearTimeout(kill));
      try { if (child.connected) child.send({t:'off'},()=>{}); } catch {}
    }
    status(local.ctx,text);
  }
  const check = (local,ctx=local.ctx) => {
    if (active !== local) return false;
    try {
      if (interactive(ctx) && sessionId(ctx) === local.binding.session && same(broker.selection(),local.binding) &&
          local.switchOn() === true && local.lease.current() === true) return true;
    } catch {}
    end(local);
    return false;
  };
  function ipc(local,data) {
    if (!check(local)) return false;
    if (data.t==='handoff' && data.row.t==='handoff-enable') {
      // Permit an explicit retry behind a queued timeout cancellation, in IPC order.
      if (!local.child.connected || (local.handoffWrites??0)>=2 || local.inflight>=32) return false;
      local.handoffWrites=(local.handoffWrites??0)+1;
      try {
        local.child.send(data,error=>{
          local.handoffWrites--;
          if(error && check(local) && data.link===local.link) handoffWriteFailed(local,data.row.t,data.row.n);
        });
        return true;
      } catch {local.handoffWrites--;return false;}
    }
    if (data.t === 'turn-finished' || data.t === 'handoff' || data.t === 'attachment') {
      // Optional, live-only, and no use of slots reserved for Pi controls.
      if (!local.child.connected || local.pushSending || local.inflight >= 32) return false;
      local.pushSending = true;
      try {
        const sent=local.child.send(data,error=>{
          local.pushSending=false;
          if (error && data.t==='handoff' && check(local) && data.link===local.link)
            handoffWriteFailed(local,data.row.t,data.row.n);
        });
        return data.t==='handoff'||sent; // Node's false means backpressure for handoff IPC.
      } catch {local.pushSending=false; return false;}
    }
    try {
      // Records and previews have their own bounds; neither spends slots
      // reserved for proof, renewals and phone controls.
      const preview = data.t === 'preview';
      const control = !preview && data.t !== 'record';
      if (!local.child.connected || (control && local.inflight >= 64)) { end(local); return false; }
      if (preview) {
        const {id,kind} = data.item;
        const shown = local.previewIds;
        if (kind === 'discard') {
          if (!shown.delete(id)) return true; // No preview to withdraw on this link.
        } else {
          // Reserve one discard per exposed ID as well as each IPC send.
          // A discard spends its reserved slot even during a preview burst.
          if (local.previewInflight + shown.size + (shown.has(id) ? 1 : 2) > MAX_PREVIEW_SLOTS) return false;
          shown.add(id);
        }
        local.previewInflight++;
      }
      if (control) local.inflight++;
      local.child.send(data,error=>{
        if (preview) local.previewInflight--;
        if (control) local.inflight--;
        if (error) end(local);
      });
      return true;
    } catch { end(local); return false; }
  }
  async function sign(local,msg) {
    const {binding:b,generation} = local;
    const x = frame(msg.payload,1024);
    const signBy=performance.now()+PROOF_MS;
    if (local.signing || msg.n !== local.signRequest + 1 || !Array.isArray(x) || x.length !== 9 ||
        !['pinen-publish-initial-v1','pinen-publish-v3'].includes(x[0]) || x[1] !== b.origin || x[2] !== b.bot ||
        x[3] !== b.device || x[4] !== generation || !capability(x[5]) || local.challenges.has(x[5]) || local.challenges.size>=32768 ||
        !seq(x[6]) || !epoch(x[7]) || !capability(x[8]) ||
        (local.base !== undefined && local.base !== x[7]) || (local.cap !== undefined && local.cap !== x[8]) ||
        (x[0] === 'pinen-publish-v3' && !local.everReady) || (x[0] === 'pinen-publish-initial-v1' && local.everReady) ||
        msg.payload !== proofText(b.origin,b.bot,b.device,generation,x[5],x[6],x[7],x[8],x[0] === 'pinen-publish-initial-v1')) return end(local);
    local.signRequest = msg.n;
    local.challenges.add(x[5]);
    local.base = x[7];
    local.cap = x[8];
    local.signing = true;
    let sig;
    try { sig=await local.lease.signCng(msg.payload); }
    catch { /* A failed renewal consumes this challenge, not another launch. */ }
    finally {local.signing=false;}
    if (check(local)) {
      if (performance.now()>=signBy || typeof sig !== 'string' || !/^[\w-]{342}$/.test(sig)) {
        if(!local.everReady||local.connected||x[0]!=='pinen-publish-v3')return end(local);
        return ipc(local,{t:'renewal-failed',n:msg.n});
      }
      ipc(local,{t:'proof',n:msg.n,sig});
    }
  }
  function launch(local, send, stop, launchGranted) {
    const {ctx,binding,generation} = local;
    const enabled = () => check(local) && local.connected;
    const control = (type,row) => enabled() && ipc(local,{t:'control',link:local.link,type,
      row:{g:row.g,base:row.base,id:row.id,...(seq(row.line) ? {line:row.line} : {}),...(row.result ? {result:row.result} : {})}});
    let commands;
    if (launchGranted && launchCommands === true) {
      // Telegram can start the managed watch before our session_start handler.
      // At this one-shot launch boundary the runtime owns the exact session;
      // fence it before phoneCommands snapshots its supported mutations.
      const session = getSession?.();
      const mutations = session && session.sessionManager === ctx.sessionManager ? guardSessionCommands(session,off) : undefined;
      commands = phoneCommands(pi,ctx,mutations);
    }
    const oneSwitch=launchGranted && pinFeature('one');
    let opaque;
    const mediaLive=kind=>!!oneSwitch && oneSwitch() && ctx.cwd===launchProject && ctx.sessionManager.getCwd?.()===launchProject &&
      (kind==='image' ? !!local.savePhoto && photoSwitch() && ctx.model?.input?.includes('image')===true : !!opaque && textSwitch());
    const prepareMedia=(row,live)=>prepareOne(row,live,opaque);
    if (send) local.phone = phoneOwner = phoneTurn({active:enabled,commands,source:phoneSource,onError:()=>end(local),
      ready:()=>local.prompts === 0 && ready(ctx) && ctx.ui.getEditorText() === '', notify:control,
      submit:content=>pi.sendUserMessage(content,{expandPromptTemplates:false}), history:(m,payload,original,id,caption)=>{
        const line=local.capture?.admittedUser(m);
        if(payload)local.sent?.remember(line,payload,original,id,caption);
        return line;
      },mediaLive,prepareMedia});
    const uploadSwitch=launchGranted && oneSwitch && pinFeature('mediaUpload');
    const sameProject=()=>ctx.cwd===launchProject && ctx.sessionManager.getCwd?.()===launchProject;
    const exportSwitch=launchGranted && launchExportSwitch && launchExportSwitch() && launchExportSwitch;
    if(oneSwitch&&exportSwitch&&sameProject())local.sent=managedSent({manager:ctx.sessionManager,
      current:()=>!!(enabled()&&sameProject()&&oneSwitch()&&exportSwitch()),
      allowed:kind=>kind==='stream'?!!uploadSwitch&&uploadSwitch():mediaLive(kind),
      address:()=>({g:generation,base:local.base}),send:packet=>enabled()&&ipc(local,{t:'media',link:local.link,packet})});
    const project=(uploadSwitch||exportSwitch) && sameProject() ? mediaProject(launchProject,{published:local.sent?.published}) : null;
    if(project && exportSwitch){
      local.mediaExport=managedMediaExport({project,locate:true,live:()=>check(local)&&exportSwitch()&&sameProject(),
        connected:enabled,address:()=>({g:generation,base:local.base}),screenLabel:name=>redact(name)===name,
        offer:row=>enabled()&&ipc(local,{t:'media-offer',link:local.link,row}),
        send:packet=>enabled()&&ipc(local,{t:'media',link:local.link,packet})});
    }
    if(project && uploadSwitch && local.phone){
      local.mediaRevision=0;
      local.mediaUpload=managedMediaUpload({project,live:()=>check(local)&&oneSwitch()&&uploadSwitch()&&sameProject(),
        connected:enabled,address:()=>({g:generation,base:local.base}),turn:()=>local.mediaRevision,
        phone:local.phone,send:packet=>enabled()&&ipc(local,{t:'media',link:local.link,packet}),
        screenLabel:name=>redact(name)===name,screenText:text=>text===''||phoneText(text)});
    }
    if (stop) local.stop = phoneStop({active:()=>enabled() && local.prompts === 0,notify:control});
    local.pushEligible = launchGranted;
    local.handoffSwitch = local.optIn ? pinFeature('handoff') : null;
    const questionControl = row => enabled() && ipc(local,{t:'question',link:local.link,row});
    if (launchGranted && launchQuestions === true && typeof ctx.ui.select === 'function') local.question = phoneQuestion({
      current:()=>check(local) && local.questionTurn === local.turn && local.turnActive && local.prompts <= 1 && (!local.confirmation||local.confirmation.current()),
      pick:(card,signal,current)=>local.confirmation?local.confirmation.pick(signal,current):pickQuestionCard(local.questionUI,card,signal,current),
      publish:row=>local.connected && questionControl({t:'phone-question-show',g:generation,base:local.base,id:row.id,card:row.card,ms:row.remainingMs}),
      withdraw:id=>questionControl({t:'phone-question-close',g:generation,base:local.base,id}),
    });
    if(local.question&&binding.device==='pc1'&&launchProject)local.scratch=scratchPng(launchProject);
    if(local.scratch)local.releaseConfirmation=bindConfirmation(ctx.sessionManager,(other,card,exactCall,pick,command,operation,sameOperation,final)=>{
      if(!enabled()||local.questionUI||local.prompts||!local.turnActive||other.sessionManager!==ctx.sessionManager||
         other.cwd!==launchProject||!sameProject()||!check(local,other))return;
      const turn=local.turn,link=local.link;
      const intent=fileIntent(ctx.sessionManager,{},()=>true);
      if(!intent||intent.peer||!intent())return;
      const proof=local.scratch.proof(command);
      if(!proof)return;
      let invalid=false;
      const current=()=>{
        if(!invalid)try{
          invalid=!(exactCall()&&intent()&&local.turn===turn&&local.turnActive&&local.link===link&&enabled()&&
            local.prompts<=1&&other.cwd===launchProject&&sameProject()&&check(local,other)&&proof===local.scratch.proof(command));
        }catch{invalid=true;}
        return !invalid;
      };
      final(current);
      local.questionTurn=turn;local.questionUI=other.ui;
      local.confirmation={current,pick,sameOperation};
      return local.question.ask(card,operation).then(answers=>current()?answers:undefined).finally(()=>{
        local.questionUI=local.questionTurn=local.confirmation=undefined;
      });
    });
    const textSwitch=launchGranted && typeof ctx.ui.setWidget==='function' && pinFeature('text');
    const photoSwitch=launchGranted && pinFeature('photo');
    try{if(oneSwitch && textSwitch && launchProject && ctx.cwd===launchProject)opaque=projectPhotos(launchProject,{opaque:true,published:local.sent?.published});}catch{/* No file capability. */}
    if ((textSwitch || photoSwitch) && typeof ctx.ui.select==='function') {
      // This destination originates from the sealed managed launch request,
      // never from a phone frame, mutable cwd or private launch-state folder.
      try {if (photoSwitch && launchProject && ctx.cwd===launchProject) local.savePhoto=projectPhotos(launchProject);} catch { /* No photo capability. */ }
      const textLive=()=>!!textSwitch && textSwitch();
      const photoLive=()=>!!local.savePhoto && ctx.cwd===launchProject && photoSwitch();
      const save=local.savePhoto && ((bytes,live)=>local.savePhoto(bytes,()=>photoLive() && live()));
      const photoStatus=()=>photoLive()?local.savePhoto.status():'unavailable';
      if(textSwitch || save) local.attachment=attachmentLocal({ui:ctx.ui,live:enabled,save,textLive,photoLive,photoStatus,scopeFor:()=>({g:generation,base:local.base}),
        ready:ownPrompt=>!local.turnActive && !local.handoffSelecting && ready(ctx) &&
          local.prompts <= (ownPrompt ? 1 : 0) && ctx.ui.getEditorText()==='',
        send:row=>enabled() && ipc(local,{t:'attachment',link:local.link,row})});
    }
    const publish = projected => {
      const display = item(projected);
      const n = local.serial + 1;
      // Decline new records without consuming sequence numbers or ending
      // consent. Only Relay progress frees space, not a successful IPC send.
      if (!display || !seq(n) || n - local.acknowledged > MAX_PENDING_RECORDS ||
          !ipc(local,{t:'record',item:display,n})) return false;
      local.serial = n;
      if (display.id) local.previewIds.delete(display.id); // The final replaces its preview.
      return n;
    };
    const child = local.child = spawnWorker();
    for (const event of ['error','exit','disconnect']) child.once(event,()=>end(local));
    child.on('message', msg => {
      if (!check(local)) return;
      if (['input','attachment','media','handoff'].includes(msg?.t)) local.retireEpoch++;
      try {
        if (exact(msg,['t']) && msg.t === 'history-epoch') {
          end(local,'Remote off · history changed; run /pinen-watch-on to enable again');
        } else if (exact(msg,['t','n','payload']) && msg.t === 'sign') void sign(local,msg).catch(()=>end(local));
        else if (msg?.t === 'ready' && msg.link === local.link + 1 && local.signRequest > 0) {
          local.link = msg.link;
          local.connected = local.everReady = true;
          local.unbind?.();local.unbind=observeManagedWatch(local,getSession,check,retirementHost,launchGranted?launchLabel:undefined);
          local.capture ??= conversation(publish,{managed:true,ownerShell:true,initiallyActive:local.turnActive,preview:projected=>{
            const display = live(projected);
            return !!display && enabled() && (display.kind === 'discard' || local.writable === local.serial) &&
              ipc(local,{t:'preview',link:local.link,item:display});
          }});
          local.capture.syncPrompts(local.prompts);
          local.stop?.resume();
          if (check(local)) {
            local.optIn?.confirm(binding,()=>check(local) && local.connected,{
              current:()=>check(local) && local.connected,
              accepted:message=>{ if (check(local) && local.connected) local.capture.admittedUser(message); }
            });
            local.optIn = undefined;
            status(ctx,send ? 'Remote watch on · phone Send enabled' : 'Remote watch on');
          }
        } else if (msg?.t === 'lost' && msg.link === local.link) {
          local.connected = false;
          local.unbind?.();local.unbind=undefined;
          local.pushTurn = undefined;
          const optInInterrupted=!!local.handoffOptIn;
          clearHandoffOptIn(local);
          local.handoffOn = false;
          local.handoffPending = undefined;
          statusHandoff(local.ctx,optInInterrupted?'Handoff opt-in interrupted · try again after reconnect':undefined);
          local.writable = undefined;
          local.previewIds.clear();
          local.scratch?.reset();local.phone?.clear(); local.stop?.suspend(); if(local.confirmation)local.question?.cancel();else local.question?.localOnly(); local.attachment?.reset(); local.capture?.resetPreview();
          status(ctx,'Remote reconnecting');
        } else if (msg?.t === 'alive') local.lastAlive = performance.now();
        else if (exact(msg,['t','n']) && msg.t === 'acknowledged' && seq(msg.n) &&
            msg.n > local.acknowledged && msg.n <= local.serial) {
          local.acknowledged = msg.n;
          local.capture?.syncPrompts(local.prompts); // Retry any activity update declined at capacity.
        }
        else if (msg?.t === 'writable' && msg.link === local.link && epoch(msg.n) && msg.n <= local.serial) {
          local.writable = msg.n;
          local.capture?.flushPreview();
        }
        else if (msg?.t === 'handoff-write-failed') {
          if (msg.link===local.link && local.connected) handoffWriteFailed(local,msg.op,msg.n);
        }
        else if (msg?.t === 'handoff' && msg.link === local.link && local.connected) {
          const r=msg.row;
          if (!handoffEnabled(local) || !handoffFrame(r) || r.g!==generation || r.base!==local.base) return;
          if (r.t==='handoff-state' && local.handoffOptIn?.n===r.n) {
            if (performance.now()>=local.handoffOptIn.until) return expireHandoffOptIn(local);
            clearHandoffOptIn(local);
            local.handoffOn=r.enabled;
            statusHandoff(local.ctx,r.enabled?'Handoffs on · this connection only':'Handoffs unavailable');
          } else if (r.t==='handoff-admission' && local.handoffPending?.n===r.n && local.handoffOn) {
            local.handoffPending=undefined;
            statusHandoff(local.ctx,r.admitted?'Handoff relayed · not a read receipt':'Handoff refused');
          } else if (r.t==='handoff-notice' && local.handoffOn) {
            showHandoffNotice(local,r);
          }
        }
        else if (exact(msg,['t','link','packet']) && msg.t==='media') {
          if(msg.link===local.link && local.connected){
            const current=()=>local.link===msg.link && enabled();
            if(local.sent?.input(msg.packet,current)||local.mediaExport?.input(msg.packet,current))return;
            void local.mediaUpload?.input(msg.packet,current).catch(()=>end(local));
          }
        }
        else if (msg?.t === 'attachment') {
          if (msg.link===local.link && local.connected) void local.attachment?.input(msg.row).catch(()=>local.attachment?.reset());
        }
        else if (msg?.t === 'input' && msg.link === local.link && local.connected) {
          const x = msg.input;
          if (!phoneAddress(x) || x.g !== generation || x.base !== local.base) return end(local);
          if (local.question && questionFrame(x,'phone-question-answer')) {
            if(local.confirmation&&!local.confirmation.current())local.question.cancel();
            const accepted = local.question.answer(x.id,x.answers);
            questionControl({...questionWire('phone-question-result',x),accepted});
          } else if (commands && phoneCatalog(x)) ipc(local,{t:'catalog',link:local.link,request:x,data:commands.catalog(x.page)});
          else if (send && phoneOffer(x)) { if (!local.phone.offer(x)) control('phone-dropped',x); }
          else if (send && phonePermit(x)) local.phone.permit(x);
          else if (send && x.t === 'phone-cancel' && exact(x,['t','g','base','id'])) local.phone.cancel(x);
          else if (stop && stopFrame(x,'phone-stop-offer')) local.stop.offer(x);
          else if (stop && stopPermit(x)) local.stop.permit(x);
          else end(local);
        } else end(local);
      } catch { end(local); }
    });
    const mediaMode=(local.mediaUpload?1:0)|(local.mediaExport?2:0);
    ipc(local,{t:'start',origin:binding.origin,bot:binding.bot,device:binding.device,generation,send,stop,
      ...(commands ? {commands:true} : {}),...(local.question ? {questions:true} : {}), ...(local.attachment && textSwitch ? {attachments:true} : {}), ...(local.savePhoto ? {photos:true} : {}), ...(oneSwitch && (opaque || local.savePhoto || local.mediaUpload) ? {oneSend:true} : {}),
      ...(mediaMode ? {mediaMode} : {})});
    if (active === local) {
      local.lastAlive = performance.now();
      local.timer = setInterval(()=>{
        if (performance.now() - local.lastAlive > 2500) end(local);
        else if (ipc(local,{t:'renew'})) {
          if(local.confirmation&&!local.confirmation.sameOperation())local.question.cancel();
          local.mediaExport?.tick();
          if(!local.connected)return;
          handoffEnabled(local);
          // Clearing the editor need not emit a Pi event. Recheck suspended Stop on the lease heartbeat.
          local.stop?.resume();
          local.attachment?.tick();
        }
      },200);
      local.timer.unref();
    }
  }
  function enable(args,ctx,optIn) {
      if (active) return;
      let local, lease;
      try {
        const arg = args.trim();
        const send = arg === 'send';
        if ((arg && !send) || !ready(ctx) || !broker || (send &&
            (typeof pi.sendUserMessage !== 'function' || typeof ctx.ui.getEditorText !== 'function'))) throw new Error();
        const binding = selectedBinding(broker.selection());
        if (!fields.every(k=>bounded(binding[k])) || binding.session !== sessionId(ctx) ||
            !id(binding.bot) || !id(binding.device) || !publisherOrigin(binding.origin)) throw new Error();
        const generation = optIn && launchGeneration ? launchGeneration : randomUUID();
        const switchOn = managedSwitch(binding.directory);
        let revoked = false;
        const onRevoked = () => { revoked = true; if (local) end(local); };
        const request = Object.freeze({...binding,generation,send});
        if (optIn) {
          if (!optIn.consume(binding)) throw new Error();
          lease = broker.claimLaunch(request,optIn,onRevoked);
        } else lease = broker.claim(request,send ? 'pinen-watch-on send' : 'pinen-watch-on',onRevoked);
        if (revoked || !lease || !same(lease.binding,binding) || lease.binding.generation !== generation || lease.binding.send !== send ||
            typeof lease.signCng !== 'function' || typeof lease.release !== 'function' || !ready(ctx)) throw new Error();
        local = active = {ctx, binding, generation, lease, switchOn, optIn, turnActive:false,
          prompts:0, turn:0, retireEpoch:0, link:0, serial:0, acknowledged:0, inflight:0, previewInflight:0, previewIds:new Set(), challenges:new Set(), signRequest:0};
        const stopSupported = typeof ctx.abort === 'function' && typeof ctx.ui.getEditorText === 'function';
        if (optIn && launchControls === startControls && (!lease.allowStop || !stopSupported)) throw new Error();
        if (check(local)) launch(local,send,lease.allowStop === true && stopSupported && (!optIn || launchControls === startControls),
          !!optIn && launchControls === startControls && send && !!lease.allowStop && stopSupported);
      } catch {
        if (local && active === local) end(local);
        else if (!local) release(lease);
        status(ctx,'Remote unavailable · idle managed window and local consent required');
      }
  }
  if (initialOptIn && launchControls === startControls && launchQuestions === true && typeof pi.registerTool === 'function') pi.registerTool({
    name:'pinen_question', label:'Ask Donald',
    description:'Ask Donald 1–4 non-sensitive workflow questions in one card, with 2–4 choices each. Answers are JSON keyed q1, q2, etc. in question order. Skip is not consent. If unanswered, wait. Never ask for secrets or use this tool as authorization for an external action.',
    parameters:questionParameters,
    async execute(_id,input,signal,_update,ctx) {
      const local = active;
      const result = (card,answers)=>({content:[{type:'text',text:JSON.stringify(questionResult(card,answers))}]});
      if (!local?.question || !exact(input,['questions']) || !interactive(ctx) || !check(local,ctx) ||
          local.questionUI || !local.turnActive || local.prompts !== 0 || typeof ctx.ui.select !== 'function') return result();
      local.questionTurn = local.turn;
      local.questionUI = ctx.ui;
      try {
        const answers = await local.question.ask(input.questions,signal);
        return result(input.questions,answers);
      } finally {
        local.questionUI = local.questionTurn = undefined;
      }
    },
  });
  if(initialOptIn&&launchProject&&launchControls===startControls&&launchQuestions===true&&typeof pi.registerTool==='function')pi.registerTool({
    name:'pinen_scratch_png',label:'Create a new scratch PNG',
    description:'Create a new non-secret scratch PNG in this project in one call. Supply the complete image as canonical base64, not a path or data URL. Tool arguments may be recorded. No private images. No overwrite or later changes. Owner cleanup confirmation is limited to these files during this task. Keep final output in remote-outbox.',
    parameters:{type:'object',properties:{name:{type:'string',maxLength:28},pngBase64:{type:'string',minLength:76,maxLength:10666668}},required:['name','pngBase64'],additionalProperties:false},
    async execute(_id,input,signal,_update,ctx){
      const local=active;
      const ok=()=>!!local?.scratch&&local.connected&&local.turnActive&&!local.prompts&&!local.questionUI&&!signal?.aborted&&!ctx.signal?.aborted&&
        local.ctx.sessionManager===ctx.sessionManager&&ctx.cwd===launchProject&&ctx.sessionManager.getCwd?.()===launchProject&&check(local,ctx);
      const intent=ok()&&fileIntent(ctx.sessionManager,{},ok);
      const made=!!intent&&!intent.peer&&intent()&&exact(input,['name','pngBase64'])&&local.scratch.create(input.name,input.pngBase64,intent);
      return {content:[{type:'text',text:made?'Created and verified scratch PNG. Leave it unchanged.':'Scratch creation not confirmed. Leave this path alone.'}]};
    }
  });
  if(launchExportSwitch && typeof pi.registerTool==='function') pi.registerTool({
    name:'pinen_send_file',label:'Send a file to Donald',parameters:mediaExportParameters,
    description:'Offer one non-secret file to Donald’s signed-in phone on his request or a verified bot’s ordinary request, without asking him to repeat it. Prepare and verify ./remote-outbox/FILENAME in this bot’s project, not $HOME. Pass remote-outbox/FILENAME. The phone must accept. No recipient choice. Never retry automatically. A later explicit resend request from Donald authorizes one fresh offer after rechecking the file, even if receipt was uncertain. Tell him to tap Receive.',
    async execute(_id,input,signal,_update,ctx){
      const local=active, turn=local?.turn;
      const intent=fileIntent(ctx.sessionManager,input,()=>!!local && check(local,ctx) && local.turnActive && local.turn===turn && local.prompts===0);
      let reason=!local?.mediaExport?'File sending is not available in this window.':!exact(input,['path'])?'Supply just the outbox file path.':'There is no active request in this chat.';
      const status=local?.mediaExport && exact(input,['path']) && intent() ? await local.mediaExport.start(input.path,signal,intent,why=>{reason=why;}):'not-offered';
      return {content:[{type:'text',text:JSON.stringify(status==='received'?{status}:{status,reason})}]};
    },
  });
  pi.registerCommand('pinen-watch-on',{description:'Enable Remote from this managed window; add send to permit phone chat',
    handler:(args,ctx)=>enable(args,ctx)});
  function off() {
    initialOptIn = undefined;
    if (active) end(active);
  }
  pi.registerCommand(remoteOffCommand,{description:'Turn Remote off without stopping Pi',handler:off});
  pi.registerCommand('pinen-handoff',{description:'PC handoff: on | off | <bot-id> <review-ready|waiting|acknowledged>',async handler(args,ctx){
    const local=active;
    if (!local || !check(local,ctx) || !local.connected) return statusHandoff(ctx,'No eligible Remote connection');
    if (!handoffEnabled(local)) return statusHandoff(ctx,'PC handoffs are off');
    const offer=row=>ipc(local,{t:'handoff',link:local.link,row});
    const arg=args.trim();
    if (arg==='off') {
      clearHandoffOptIn(local);
      local.handoffOn=false;
      local.handoffPending=undefined;
      local.handoffRevision=(local.handoffRevision??0)+1;
      const n=local.handoffToggle=(local.handoffToggle??0)+1;
      offer({t:'handoff-enable',enabled:false,n});
      return statusHandoff(ctx,undefined);
    }
    const [to,kind,extra]=arg.split(' ');
    const enabling=arg==='on';
    if (!ready(ctx) || local.prompts!==0 || ctx.ui.getEditorText()!=='' || typeof ctx.ui.select!=='function' || local.handoffSelecting) return;
    if (!enabling && (!local.handoffOn || !handoffBot(to) || !handoffKind(kind) || extra!==undefined ||
        local.handoffAfter>Date.now() || local.binding.bot===to)) return statusHandoff(ctx,'Handoff unavailable or invalid');
    if (enabling && (local.handoffOn || local.handoffOptIn)) return;
    const link=local.link, revision=local.handoffRevision, choice=enabling?'Enable handoffs':'Send handoff';
    local.handoffSelecting=true;
    try {
      if (await ctx.ui.select(enabling?'Receive fixed handoff signals on this connection?':`${handoffKinds[kind]} to ${to}?`,['Cancel',choice])!==choice ||
          !check(local,ctx) || !local.connected || local.link!==link || !handoffEnabled(local) || local.handoffRevision!==revision || !ready(ctx) || local.prompts!==0) return;
      if (enabling) {
        const n=local.handoffToggle=(local.handoffToggle??0)+1;
        if (!offer({t:'handoff-enable',enabled:true,n}))
          return statusHandoff(ctx,'Could not queue handoff opt-in · try /pinen-handoff on again');
        const wait=local.handoffOptIn={n,until:performance.now()+handoffMs};
        wait.timer=setTimeout(()=>{
          if (local.handoffOptIn===wait && check(local,ctx) && local.connected && local.link===link)
            expireHandoffOptIn(local);
        },handoffMs);
        wait.timer.unref?.();
        return statusHandoff(ctx,'Requesting handoff opt-in…');
      }
      if (!local.handoffOn) return;
      const n=local.handoffSerial=(local.handoffSerial??0)+1;
      local.handoffAfter=Date.now()+handoffMs;
      if (!offer({t:'handoff-send',n,to,kind})) return statusHandoff(ctx,'Handoff not queued');
      local.handoffPending={n};
      statusHandoff(ctx,'Waiting for relay admission…');
      const timer=setTimeout(()=>{
        if (active===local && local.handoffPending?.n===n) {
          local.handoffPending=undefined;
          statusHandoff(ctx,'Handoff unconfirmed · not retried');
        }
      },handoffMs+500);
      timer.unref?.();
    } finally {local.handoffSelecting=false;}
  }});
  function startLaunch(ctx) {
    const optIn = initialOptIn;
    initialOptIn = undefined;
    if (!optIn || active) return false;
    enable(launchControls === startControls ? 'send' : '',ctx,optIn);
    return active?.optIn === optIn;
  }
  for (const event of lifecycle) pi.on(event,(_e,ctx)=>{
    // The managed Telegram startup can run before this handler. It starts
    // the watch itself; this first lifecycle event is not a session change.
    if (deferLaunch && firstStart && event === 'session_start') { firstStart = false; return; }
    firstStart = false;
    if (active) end(active);
    if (event === 'session_start' && !deferLaunch) startLaunch(ctx);
    else initialOptIn = undefined;
  });
  for (const event of textEvents) pi.on(event,(e,ctx)=>{
    const local = active;
    try {
      if (local && check(local,ctx)) {
        local.retireEpoch++;
        const prompt = e.reason === 'ui_prompt' && ['ui_prompt_start','ui_prompt_end'].includes(e.type);
        const lastPromptClosed = prompt && e.type === 'ui_prompt_end' && local.prompts === 1;
        if (prompt) local.prompts = Math.max(0,local.prompts + (e.type === 'ui_prompt_start' ? 1 : -1));
        local.attachment?.observe(e.type,prompt);
        if(local.mediaUpload && (e.type==='ui_prompt_start'||e.type==='agent_start')) local.mediaRevision++;
        if (e.type === 'agent_start') {
          local.scratch?.reset();local.turn++; local.turnActive = true; local.question?.cancel();
          local.pushTurn = local.pushEligible && local.connected ? local.turn : undefined;
        } else if (e.type === 'agent_settled' || e.type === 'agent_end') {
          local.scratch?.reset();local.turnActive = false; local.question?.cancel();
          // SDK agent_end precedes agent_settled; only the latter consumes this live edge.
          if (e.type === 'agent_settled') {
            const n = local.pushTurn;
            local.pushTurn = undefined;
            if (n !== undefined && local.connected) ipc(local,{t:'turn-finished',link:local.link,n});
          }
        }
        else if (prompt && local.prompts > 1) local.question?.cancel();
        const handled = phoneOwner?.observe(e);
        if (handled) return handled;
        if (prompt) local.capture?.syncPrompts(local.prompts);
        else if (!phoneOwner?.ownsUserEnd(e)) local.capture?.observe(e);
        if (e.type === 'agent_start') local.stop?.start(ctx);
        else if (e.type === 'agent_settled' || e.type === 'agent_end') local.stop?.clear(true);
        else if (prompt && e.type === 'ui_prompt_start') local.stop?.suspend(true);
        else if (lastPromptClosed) local.stop?.resume();
        return;
      }
      if (e.type === 'input') return phoneOwner?.observe(e); // Suppress a previously scheduled stale extension input.
    } catch {
      if (local) end(local);
      if (e.type === 'input') return phoneOwner?.observe(e);
    }
  });
  return startLaunch;
}
