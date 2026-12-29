import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const localRequire=createRequire(import.meta.url);
import { basename, join } from 'node:path';
import {sdkName} from './launch-origin.mjs';
import { canonicalPath, managedSwitch } from './gate.mjs';
import { connectLaunchPc } from './launch-pc.mjs';
import { installManagedWatch } from './managed-host.mjs';
import {managedAssociation} from './managed-association.mjs';
import { capability, epoch, exact, frame, proofText, PROOF_MS, seq, startControls } from './protocol.mjs';
import { opaque } from './web/newbot-wire.mjs';
import startup from './managed-startup.cjs';
import {openSaved,unchanged} from './saved-session.mjs';
import {pinFeature} from './feature-switch.mjs';

const unavailable = () => new Error('Managed Remote launch unavailable');
const sessionId = x => typeof x === 'string' && x.length > 0 && x.length <= 200;

// Installation-owned entry point, called once per enrolled PC. The platform
// supplies an isolated signer and a peer-authenticated per-window channel:
// reserve({window,directory}, dispatch, disconnected) -> {close, spawnEnv}.
// connect(route) -> {call, close, onClose} in the admitted bootstrap only.
// IDs/paths are routing data, NOT bearer credentials.
export function startManagedLaunchPc(profile, windows, dial) {
  const {windowConfig, isolation, ...config} = profile;
  if (windows?.managedRemoteVersion !== 1 || typeof windows.openWindow !== 'function' ||
      typeof windows.withPinned !== 'function' || typeof isolation?.reserve !== 'function') throw unavailable();
  const closes = new Set();
  const windowAdapter = Object.freeze({managedRemoteVersion:1, withPinned:windows.withPinned.bind(windows),
    async openWindow({target,name,instruction,instructionMode,remote,failed,mark,resume,remember}) {
      if (instructionMode !== 'literal' || !remote?.admit() || remote.signal.aborted) throw unavailable();
      const enabled=resume&&pinFeature('lifecycle');
      const saved=()=>!resume||instruction===''&&resume.cwd===target&&enabled?.()===true&&unchanged(resume,resume.head);
      if(!saved())throw unavailable();
      let supplied=false,original;
      const requestName=!resume&&typeof remember==='function'&&!!pinFeature('lifecycle');
      const {signal,bot,device,origin} = remote;
      const observe = phase => {
        try { mark?.(phase); } catch { /* A timing hook cannot reject the launch. */ }
      };
      let window, directory, switchOn, optIn, binding, generation, nonce, base, cap, release;
      let prepared = false, spawned = false, signing = false, proof = false, receivedReady = false, closed = false;
      let settle;
      const ready = new Promise(resolve=>{ settle=resolve; });
      const current = () => !closed && !signal.aborted && switchOn?.() === true;
      const close = () => {
        if (closed) return;
        closed = true;
        closes.delete(close);
        signal.removeEventListener('abort',close);
        settle(false);
        try { release?.close(); } catch {}
      };
      closes.add(close);
      signal.addEventListener('abort',close,{once:true});
      async function dispatch(method, value) {
        if (!spawned || !current()) { close(); throw unavailable(); }
        if(method==='saved'){
          if(!resume||supplied||binding||value!==window||!remote.admit()||!saved())throw unavailable();
          supplied=true;
          const {id,sessionFile,head}=resume;return {id,sessionFile,head};
        }
        if (method === 'select') {
          if (binding || !sessionId(value) || !remote.admit() || resume&&(!supplied||value!==resume.id||!saved())) throw unavailable();
          binding = Object.freeze({window,directory,bot,device,origin,session:value,branch:'initial',runtime:'initial',
            ...(resume?{successor:resume.generation}:{}),
            ...(remote.controls === startControls ? {controls:startControls,...(remote.questions === true ? {questions:true} : {}),...(remote.commands === true ? {commands:true} : {})} : {})});
          optIn = remote.bind(binding);
          if (!optIn?.consume(binding)) { close(); throw unavailable(); }
          return requestName?{...binding,identify:true}:binding;
        }
        if (!binding) throw unavailable();
        if (method === 'release' && value === generation) { close(); return true; }
        if (method === 'ready' && proof && !receivedReady && remote.admit()) {
          if(!saved())throw unavailable();
          if(resume){
            const ack=frame(value,256);
            if(!exact(ack,['generation','pid'])||ack.generation!==generation||!seq(ack.pid)||ack.pid>0x7fffffff||
               !resume.proved({generation,base,nonce,pid:ack.pid}))throw unavailable();
          }else if(value!==generation){
            const ack=frame(value,256);
            if(!requestName||!exact(ack,['generation','name'])||ack.generation!==generation||!sdkName(ack.name,binding.session))throw unavailable();
            original={bot,directory,cwd:target,session:binding.session,name:ack.name};
          }
          receivedReady = true;
          observe('managedProofMs');
          if (!optIn.confirm(binding,current)) { close(); throw unavailable(); }
          // The child reports ready only after the authenticated worker link
          // has written phone-ready. This is not the subsequent D1 grant.
          if (binding.controls === startControls) observe('firstWritableLinkMs');
          settle(true);
          return true;
        }
        if (method !== 'sign' || signing || (!receivedReady && !remote.admit())) throw unavailable();
        const x = frame(value,1024);
        const deadline = performance.now()+PROOF_MS;
        const initial = x?.[0] === 'pinen-publish-initial-v1';
        // Relay can accept a proof without the worker receiving ready. Until
        // ready, another initial proof can recover the exact same grant only.
        if (!Array.isArray(x) || x.length !== 9 || initial === receivedReady || x[1] !== origin || x[2] !== bot || x[3] !== device ||
            !opaque(x[4]) || (resume && x[4] !== resume.generation) || (generation && x[4] !== generation) || !capability(x[5]) || x[5] === nonce ||
            !seq(x[6]) || !epoch(x[7]) || !capability(x[8]) ||
            (generation && (x[7] !== base || x[8] !== cap)) || value !== proofText(origin,bot,device,x[4],x[5],x[6],x[7],x[8],initial)) throw unavailable();
        [generation,nonce,,base,cap] = x.slice(4);
        signing = true;
        try {
          const sig = await config.signCng(value);
          if (!current() || (!receivedReady && !remote.admit()) || performance.now() >= deadline) throw unavailable();
          proof = true;
          if (initial) observe('managedSignMs');
          return sig;
        } finally { signing = false; }
      }
      let childFailure = false;
      const managedRemote = Object.freeze({name, signal, ...(resume?{revive:true}:{}), current:()=>!closed && remote.admit(),
        childFailed() { if (spawned && !signal.aborted) childFailure = true; },
        async prepare(request) {
          if (prepared || closed || !remote.admit() || !opaque(request.nonce) || !canonicalPath(request.launchDir,'directory') ||
              request.folder !== target || request.instruction !== instruction || request.label !== name ||
              request.managedRevive!==(resume?1:undefined)||!saved()) throw unavailable();
          prepared = true;
          window = request.nonce;
          directory = request.launchDir;
          writeFileSync(join(directory,'remote.on'),'on\n',{flag:'wx',mode:0o600});
          switchOn = managedSwitch(directory);
          release = await isolation.reserve(Object.freeze({window,directory}),dispatch,close);
          if (typeof release?.close !== 'function' || typeof release.spawnEnv !== 'function') throw unavailable();
          if (closed) { release.close(); throw unavailable(); }
        },
        admitSpawn() {
          if (!prepared || spawned || !current() || !saved() || !remote.admitSpawn()) throw unavailable();
          spawned = true;
          return release.spawnEnv();
        }});
      try {
        // No special process path: standard window.cjs sets up the private
        // agent and TUI. Telegram registration is optional after readiness.
        await windows.openWindow({mode:'open',target,instruction},windowConfig,{managedRemote});
        if (!await ready || !current() || !saved()) throw unavailable();
        if (resume && (!await resume.published() || !current() || !saved() || !remote.admit())) throw unavailable();
        if (release.promote) {
          if (!remote.admit()) throw unavailable();
          await release.promote({origin,bot,device,generation,nonce,base,cap});
          if (!current() || !remote.admit()) throw unavailable();
          observe('promotionMs');
          // Registry owner stops tracking this lease only when launchPc settles
          // the still-current signed Start as OK. Failure still closes it.
          return () => {
            if (!current()) throw unavailable();
            closes.delete(close);
            signal.removeEventListener('abort',close);
            if(original)try{remember(original);}catch{} // Presentation cannot alter Start.
          };
        }
        // Compatibility for isolated injected adapters without a lease helper.
        signal.removeEventListener('abort',close);
      } catch (error) {
        close();
        // The window adapter owns the spawn boundary. Never use elapsed time,
        // exception text or the existence of a folder as a failure signal.
        if (!spawned) failed?.(prepared ? 'link-setup' : 'window-setup');
        else if (childFailure) failed?.('window-failed');
        throw error;
      }
    }});
  let projectAdapter;
  if(config.pc==='pc1'&&pinFeature('project')?.())try{
    const {projectAdapter:open}=localRequire('./project-launch.cjs');
    projectAdapter=open(windows);
  }catch{} // Disabled or missing store never disables managed Start.
  let stop;
  try{stop=connectLaunchPc({...config,windowAdapter,projectAdapter},dial);}
  catch(error){projectAdapter?.close();throw error;}
  return () => { stop(); projectAdapter?.close(); for (const close of closes) close(); }; 
}

// Before constructing a runtime, consume the existing, launch-specific private
// channel once. The sealed request carries no session path or authority.
export async function resumeManaged(sdk,request,connect){
  const enabled=pinFeature('lifecycle');
  if(request.managedRemote!==1||request.managedRevive!==1||request.instruction!==''||request.handover||
     !opaque(request.nonce)||!canonicalPath(request.launchDir,'directory')||!enabled?.())throw unavailable();
  const route=Object.freeze({window:request.nonce,directory:request.launchDir});
  const channel=await connect(route);
  try{
    const record=await channel.call('saved',route.window);
    if(!enabled())throw unavailable();
    const {manager,check,initialize}=openSaved(sdk,request.folder,record);
    let used=false,attached=false;
    return {manager,check,connect:r=>{
      if(used||!enabled()||r.window!==route.window||r.directory!==route.directory)throw unavailable();
      used=true;check();attached=true;return channel;
    },...(initialize?{async initialize(run){
      if(!attached||!enabled())throw unavailable();
      const created=await initialize(run);
      if(!enabled()){created?.session?.dispose();throw unavailable();}
      return created;
    }}:{})};
  }catch(error){channel.close();throw error;}
}

// Called by the private bootstrap, after admitting the actual fresh scheduler
// window and creating its first SessionManager, before loading project code.
export async function attachManagedLaunch(request, manager, connect, options) {
  if (request.managedRemote !== 1 || !opaque(request.nonce) || !canonicalPath(request.launchDir,'directory')) throw unavailable();
  const route = {window:request.nonce,directory:request.launchDir};
  // The bootstrap passes the sealed, pinned window request. The broker's
  // directory is the private launch-state root, never the user's project.
  const folder=request.folder;
  const launchProject=canonicalPath(folder,'directory') && manager.getCwd?.()===folder ? folder : undefined;
  const channel = await connect(Object.freeze(route));
  let binding, startLaunch, unregister, capture, allocated, live = true;
  let settle;
  const ready = new Promise(resolve=>{ settle=resolve; });
  const close = () => {
    if (!live) return;
    live = false;
    settle(false);
    unregister?.();
    channel.close();
  };
  channel.onClose(close);
  try {
    const {identify,...selected}=await channel.call('select',manager.getSessionId());
    binding = Object.freeze(selected);
    if(identify===true&&request.managedRevive!==1&&launchProject)try{
      const file=manager.getSessionFile(),name=basename(file);
      if(sdkName(name,binding.session)&&file===join(route.directory,'sessions',name))allocated=name;
    }catch{}
    if (!live || binding.window !== route.window || binding.directory !== route.directory || binding.session !== manager.getSessionId() ||
        (request.managedRevive===1 ? !opaque(binding.successor) || binding.controls!==startControls : binding.successor!==undefined) ||
        (binding.controls !== undefined && binding.controls !== startControls) ||
        ['questions','commands'].some(key=>binding[key] !== undefined && (binding[key] !== true || binding.controls !== startControls))) throw unavailable();
    unregister = startup.registerStartup({...route,session:binding.session},async (ctx,instruction)=>{
      const current = () => {
        if (!live || manager.getSessionId() !== binding.session || !capture?.current()) throw unavailable();
      };
      try {
        if(request.managedRevive===1){
          if(instruction!==''||ctx.sessionManager!==manager||typeof options?.checkSaved!=='function')throw unavailable();
          options.checkSaved();
        }
        if (!live || ctx.sessionManager.getSessionId() !== binding.session || !startLaunch?.(ctx) || !await ready) throw unavailable();
        if(request.managedRevive===1)options.checkSaved();
        current();
        let recorded = false;
        return Object.freeze({current,accepted(message) {
          if (recorded || !instruction || message?.role !== 'user') return;
          const content = message.content;
          const text = typeof content === 'string' ? content : Array.isArray(content) && content.every(p=>p?.type==='text' && typeof p.text==='string') ?
            content.map(p=>p.text).join('') : undefined;
          if (text !== instruction) return;
          recorded = true;
          if (live && manager.getSessionId() === binding.session) capture.accepted(message);
        }});
      } catch (error) { close(); throw error; }
    });
  } catch (error) { close(); throw error; }
  return Object.freeze({close, extension(pi) {
    if (!live || startLaunch) return;
    let used = false, held;
    const launchControls = binding.controls;
    const allowControls = launchControls === startControls;
    const matches = row => live && manager.getSessionId() === binding.session &&
      Object.keys(binding).every(key=>['controls','questions','commands','successor'].includes(key) || row[key] === binding[key]);
    const launchOptIn = Object.freeze({consume(row) {
      if (used || !matches(row)) return false;
      used = true;
      return true;
    }, confirm(row,enabled,firstTurn) {
      if (!matches(row) || !held || !enabled()) return false;
      capture = firstTurn;
      void (async () => {
        try {
          const generation=held.binding.generation;
          let ack=allocated?JSON.stringify({generation,name:allocated}):generation;
          if(binding.successor){
            options.checkSaved();
            const a=managedAssociation(manager,{cwd:folder,id:binding.session,sessionFile:manager.getSessionFile()});
            if(!a||a.bot!==binding.bot||a.pc!==binding.device||a.origin!==binding.origin||a.generation!==binding.successor||
               generation!==a.generation||a.link!==1||!enabled())throw unavailable();
            ack=JSON.stringify({generation,pid:process.pid});
          }
          if (await channel.call('ready',ack) !== true || !enabled()) close();
          else if (live) settle(true);
        } catch { close(); }
      })();
      return true;
    }});
    startLaunch = installManagedWatch(pi,{
      selection:()=>live ? binding : null,
      claimLaunch(row, optIn) {
        if (!used || held || optIn !== launchOptIn || row.send !== allowControls || !matches(row)) return;
        return held = Object.freeze({binding:row,allowStop:allowControls,current:()=>matches(row),signCng:payload=>channel.call('sign',payload),
          async release() {
            try { if (live) await channel.call('release',row.generation); }
            finally { close(); }
          }});
      }
    },{...options,launchOptIn,deferLaunch:true,launchGeneration:binding.successor,launchControls,launchProject,launchLabel:request.label,launchQuestions:binding.questions === true,launchCommands:binding.commands === true});
  }});
}
