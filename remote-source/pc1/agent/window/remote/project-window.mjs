// Ordinary Project TUI only. Never grant a command, launch, Stop or managed lease.
import {SETTLE_MS} from './lifecycle-wire.mjs';
import {randomUUID,verify} from 'node:crypto';
import {lstatSync,writeFileSync,readFileSync} from 'node:fs';
import {canonicalPath} from './gate.mjs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pinFeature} from './feature-switch.mjs';
import {projectFolder} from './window-classes.mjs';
import {projectPermit,projectRequest,projectResponse,OFFER_MS,plainDraft} from './project-wire.mjs';
import {selection,savedHead,fingerprint} from './saved-session.mjs';
import {publicIdentity} from './window-chat-tui.mjs';
import {chatTarget,projectTransport,counterMs,deadline} from './window-chat-local.mjs';
import {unb64} from './protocol.mjs';
const sessions=fileURLToPath(new URL('../../sessions',import.meta.url));
// Hint only. Keep the heartbeat schema readable by pre-upgrade hosts.
// A generation-specific marker is never a substitute for the TUI challenge.
const marker=row=>fileURLToPath(new URL('./windows-v1/'+chatTarget(row)+'.project',import.meta.url));
export function projectReady(row){
  try{
    const file=marker(row),st=lstatSync(file);
    return st.size===44&&st.nlink===1&&canonicalPath(file,'file')&&readFileSync(file,'utf8')===selection(row)+'\n';
  }catch{return false;}
}
export function projectPath(row){
  return !row.watch&&projectFolder('pc1',row.cwd)&&!/[;"`\r\n%]/.test(row.cwd)&&
    !!row.sessionFile&&row.sessionFile.length<=1536&&!/[;"`\r\n%]/.test(row.sessionFile)&&
    dirname(row.sessionFile)===join(sessions,'--'+row.cwd.replace(/[/\\:]/g,'-')+'--');
}
export function projectPermitted(q,{owner,issuer,permitKey},active){
  if(!projectRequest(q)||q.sub!==owner||q.anchor+q.elapsedMs>counterMs()||deadline(q)<=counterMs()||!active())return false;
  return verify('RSA-SHA256',Buffer.from(projectPermit(issuer,'pc1',q)),permitKey,unb64(q.sig))&&active()&&deadline(q)>counterMs();
}
export function askProject(row,q,active,beforeWrite=active){
  if(!projectRequest(q)||q.input.target!==chatTarget(row)||!active()||deadline(q)<=counterMs())return null;
  return new Promise(resolve=>{
    const transport=projectTransport(row),s=transport.connect();
    const timer=setTimeout(()=>finish(),Math.max(0,deadline(q)-counterMs()));
    function finish(value=null){clearTimeout(timer);s.destroy();resolve(value);}
    s.once('error',()=>finish());s.once('close',()=>finish());
    s.once('secureConnect',()=>{
      if(!transport.secure(s)||!beforeWrite()||!active()||deadline(q)<=counterMs())return finish();
      transport.one(s,1024,x=>finish(active()&&deadline(q)>counterMs()&&projectResponse(x,q)?x:null));
      s.write(JSON.stringify(q)+'\n');
    });
  });
}
export function projectWindow({ctx,row,selected,state,chat}){
  const enabled=pinFeature('project'),life=pinFeature('lifecycle');
  if(!enabled||!life||!chat||typeof ctx.shutdown!=='function'||!projectPath(row))return;
  const identity=publicIdentity();if(!identity)return;
  const auth={...identity.cfg,permitKey:identity.permitKey},manager=ctx.sessionManager,target=chatTarget(row),seat=selection(row);
  const seen=new Map();let offer,closed=false,requested=false;
  const current=()=>!closed&&enabled()&&life()&&selected()&&chat.current()&&identity.current()&&projectPath(row)&&
    ctx.mode==='tui'&&ctx.hasUI===true&&ctx.sessionManager===manager&&manager.getCwd()===row.cwd&&ctx.cwd===row.cwd&&
    manager.getSessionFile()===row.sessionFile&&manager.getSessionId()===row.id&&selection(row)===seat;
  let inputEpoch=0;
  const unsubscribe=ctx.ui.onTerminalInput?.(()=>{inputEpoch++;if(offer?.draftHash)offer=undefined;});
  const readable=()=>typeof unsubscribe==='function'&&typeof ctx.ui.setEditorText==='function';
  function refusal(expected){
    if(!current())return 'changed';
    if(ctx.hasPendingMessages()!==false)return 'queued';
    if(state()!=='idle'||ctx.isIdle()!==true||chat.quiet()!==true)return 'busy';
    if(ctx.ui.getEditorText()!==expected)return 'draft';
  }
  function handle(q,live){
    const commit=q.t==='project-close',held=offer;offer=undefined;
    // Only a new signed preflight may rearm after a failed normal quit.
    // Its host must first release the old reservation from fresh evidence.
    if(!commit&&requested&&counterMs()>=requested)requested=false;
    if(requested||commit&&(!held||held.revision!==q.input.revision||held.g!==q.g))return {refusal:'changed'};
    const epoch=inputEpoch,draft=ctx.ui.getEditorText();
    if(commit&&(!!held.draftHash!==(q.input.discard===true)||held.draftHash&&held.epoch!==epoch))return {refusal:'changed'};
    if(draft!==''&&(!readable()||!plainDraft(draft)))return {refusal:'draft'};
    // This digest stays inside this window. The independent random revision
    // is the only offer identifier. No editor data in the IPC response.
    const draftHash=draft===''?null:fingerprint(draft);
    if(commit&&held.draftHash!==draftHash)return {refusal:'draft'};
    const before=refusal(draft);if(before)return {refusal:before};
    const history=savedHead(row,manager),model=manager.buildSessionContext().model;
    if(!history||!model?.provider||!model.modelId||model.provider!==ctx.model?.provider||model.modelId!==ctx.model?.id||
       row.model!==model.provider+'/'+model.modelId)return {refusal:'history'};
    const head=fingerprint(history);
    if(commit&&head!==held.head)return {refusal:'history'};
    if(!live()||counterMs()>=deadline(q)||commit&&counterMs()>=held.end)return {refusal:'expired'};
    const last=refusal(draft);if(last)return {refusal:last};
    if(!live()||counterMs()>=deadline(q)||commit&&counterMs()>=held.end)return {refusal:'expired'};
    if(!commit){
      const revision=randomUUID();offer={revision,head,g:q.g,end:counterMs()+OFFER_MS,draftHash,epoch};
      return {revision,selection:seat,head,...(draftHash?{draft:true}:{})};
    }
    // Synchronous final gate. A request is NOT proof of exit. The PC must
    // observe the same closed registration, unchanged history AND PID absence.
    if(draft){
      if(epoch!==inputEpoch||ctx.ui.getEditorText()!==draft)return {refusal:'changed'};
      ctx.ui.setEditorText('');
      if(refusal('')||!live()||counterMs()>=deadline(q)||counterMs()>=held.end)return {refusal:'changed'};
    }
    requested=counterMs()+SETTLE_MS;
    try{ctx.shutdown();}catch{return {refusal:'not-closed'};}
    return {revision:held.revision,requested:true};
  }
  const stop=projectTransport(row).listen((socket,q)=>{
    const live=()=>!closed&&!socket.destroyed;
    if(q?.input?.target!==target||!projectPermitted(q,auth,live))return socket.destroy();
    for(const [nonce,end] of seen)if(end<=counterMs())seen.delete(nonce);
    if(seen.has(q.nonce)||seen.size>=512)return socket.destroy();
    seen.set(q.nonce,deadline(q));
    let answer;
    try{answer=handle(q,live);}catch{answer={refusal:'unavailable'};}
    if(live())socket.end(JSON.stringify(answer)+'\n');
  },()=>{
    try{if(!closed&&enabled()&&life()&&selected()&&projectPath(row))writeFileSync(marker(row),seat+'\n',{flag:'wx',mode:0o600});}catch{}
  });
  return {invalidate(){offer=undefined;},stop(){closed=true;offer=undefined;stop();if(typeof unsubscribe==='function')unsubscribe();}};
}
