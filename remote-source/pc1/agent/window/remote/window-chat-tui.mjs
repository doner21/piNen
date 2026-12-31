import {createRequire} from 'node:module';
let renderPeer;
function peerLine(e){
  if(e?.type!=='custom_message'||!e.customType?.startsWith?.('pinen-peer-'))return;
  try{renderPeer??=createRequire(import.meta.url)('./peer-window.mjs').peerLine;return renderPeer(e);}catch{}
}
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,createPublicKey,randomUUID} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {canonicalPath,publisherOrigin} from './gate.mjs';
import {pinFeature} from './feature-switch.mjs';
import {exact,id,unb64} from './protocol.mjs';
import {ownerReply} from './tool-details.mjs';
import {conversation,replyParts} from './capture.mjs';
import {windowStep,STEP_BYTES} from './window-chat-wire.mjs';
import {redact} from './redact.mjs';
import {CHAT_MAX,needsIdle} from './window-chat-wire.mjs';
import {windowTools} from './window-tools.mjs';
import {QUESTION_FRAME} from './web/phone-question-wire.mjs';
import {windowMedia} from './window-media.mjs';
import {sentSources} from './sent-source.mjs';
import {mediaRow} from './media-wire.mjs';
import {listenChat,counterMs} from './window-chat-local.mjs';
import {discoveredStop} from './discovered-stop.mjs';
import {prepareOne,projectPhotos} from './photo-project.mjs';
import {sameImage,literalUser,phoneOrigin} from './phone-turn.mjs';

// Installation copy of the existing Worker PUBLIC verification pin only.
// No launcher profile, CNG access, session files or project-selected paths.
const file=fileURLToPath(new URL('../window-chat-public.json',import.meta.url));
function publicConfig(){
  if(!canonicalPath(file,'file'))return;
  const st=lstatSync(file);if(st.nlink!==1||st.size>2048)return;
  const text=readFileSync(file,'utf8');if(text.length>2048)return;
  return text;
}
// An extension source string (even paired with identical text) does not
// identify our dispatch. Keep only a one-use ticket in the SDK async chain.
const dispatchScope=new AsyncLocalStorage();
function ordinary(pi,ctx){
  return ctx.mode==='tui'&&ctx.hasUI===true&&!process.env.PI_WINDOW_REMOTE_CHANNEL&&
    !process.argv.some(s=>/^--pinen-watch(?:=|$)/.test(s))&&!pi.getFlag('pinen-watch')&&
    !pi.getCommands().some(c=>['pinen-watch-on','pinen-watch-off','pinen-handoff'].includes(c.name));
}
function visible(message){
  const content=message.role==='user'&&typeof message.content==='string'?[{type:'text',text:message.content}]:message.content;
  if(!Array.isArray(content))return null;
  let value='',photo=false;
  for(const block of content){
    if(block?.type==='text'&&typeof block.text==='string')value+=block.text;
    else if(message.role==='user'&&block?.type==='image')photo=true;
    else if(message.role==='assistant'&&['thinking','toolCall'].includes(block?.type))continue;
    else return null;
  }
  if(message.role==='user'){
    value=value.replace(/(^|\n\n)Attached file: \.remote-(?:uploads|media)\/[a-f0-9-]{36}\.(?:pdf|mp4|bin)$/,'$1File attached.');
    if(photo&&value!=='Image attached.')value=value?`${value}\n\nImage attached.`:'Image attached.';
  }
  return value;
}
// Only finalized visible text on the current SDK branch. Apply the owner
// credential screen to complete messages BEFORE splitting (including repeats).
export function history(manager,admitted,sources){
  const {earlier,lines}=projection(manager,null,admitted,sources);return {earlier,lines};
}
// Reuse only a byte-identical prefix of the visible branch, including the
// fingerprints of messages that have rolled out of the display. Never trust
// object identity, leaf continuity or a matching label for screening.
export function projection(manager,previous,admitted,sources,settled=true){
  const hash=createHash('sha256'),branch=manager.getBranch(),bindings=new Map();
  const rebuild=()=>projection(manager,null,admitted,sources,settled);
  // Retries remain in raw SDK history. Project at most the final assistant
  // failure notice per user segment. Never forward provider errors, partial
  // failed text or tool arguments.
  const notices=new Map();
  let sawOutcome=false,activeSegment=true,terminalNotice;
  for(let i=branch.length-1;i>=0;i--){
    const entry=branch[i],m=entry.type==='message'?entry.message:null;
    if(m?.role==='user'){sawOutcome=false;activeSegment=false;}
    else if(m?.role==='assistant'&&!sawOutcome){
      sawOutcome=true;
      const text=m.stopReason==='error'?'The bot hit an error.':
        m.stopReason==='aborted'?'The bot stopped before finishing.':null;
      if(!text)continue;
      if(activeSegment){
        // Working can start before the next user entry. Retain only the
        // already-settled notice on the same branch prefix. This is tentative:
        // if the digest or attachment checks fail, rebuild without evidence.
        const prior=previous?.terminalNotice;
        if(!settled&&(!entry.id||prior?.id!==entry.id||prior.index!==i||prior.text!==text||
          !prior.tip||branch[previous.count-1]?.id!==prior.tip))continue;
        terminalNotice={id:entry.id,index:i,text,tip:branch.at(-1)?.id};
      }
      notices.set(i,text);
    }
  }
  let lines=[],known=new Set(),bytes=0,earlier=false,start=0;
  const add=(role,raw)=>hash.update(JSON.stringify([role,raw])).update('\n');
  function visibleEntry(entry,index){
    if(notices.has(index))return {role:'assistant',raw:notices.get(index)};
    if(entry.type!=='message')return peerLine(entry);
    const m=entry.message,role=m?.role;
    if(role!=='user'&&(role!=='assistant'||!['stop','toolUse','length'].includes(m.stopReason)))return;
    const raw=visible(m);if(raw)return {role,raw};
  }
  if(previous&&branch.length>=previous.count){
    for(;start<previous.count;start++){
      const item=visibleEntry(branch[start],start);if(item)add(item.peer??item.role,item.raw);
    }
    if(hash.copy().digest('hex')!==previous.digest||previous.sources!==sources)return rebuild();
    // Equal captions are not an attachment identity. A new branch must
    // recover its own handles even if all displayed strings match.
    for(const [line,b] of previous.bindings){
      if(branch[b.index]?.message!==b.message||b.message.content?.[1]?.data!==b.data||
         b.message.content?.[1]?.mimeType!==b.mime||admitted?.get(b.message)!==line.sent)return rebuild();
      bindings.set(line,b);
    }
    lines=previous.lines.slice();known=new Set(previous.known);bytes=previous.bytes;earlier=previous.earlier;
  }
  for(let i=start;i<branch.length;i++){
    const item=visibleEntry(branch[i],i);if(!item)continue;
    const {role,raw,peer}=item;add(peer??role,raw);
    const safe=ownerReply(raw,known);
    for(const fp of safe.fingerprints)known.add(fp);
    const chunks=replyParts(safe.text).filter(Boolean).map((part,i)=>{
      // An already masked value is not a repeat of the original secret.
      const text=redact(part)===part?part:(redact(part,{withholdRepeats:true})??'•••');
      return {role,text,...(peer?{peer}:{}),...(i?{continued:true}:{})};
    });
    const m=branch[i].message;
    if(role==='user'&&chunks.length&&admitted){
      let sent=admitted.get(m);const block=m.content?.[1];
      if(sent?.kind==='image'&&(!sources||!sources.lookup(sent.asset,()=>true))){admitted.delete(m);sent=null;}
      if(sent||block?.type==='image')bindings.set(chunks[0],{message:m,index:i,data:block?.data,mime:block?.mimeType});
      if(sent)chunks[0].sent=sent;
    }
    const size=Buffer.byteLength(JSON.stringify(chunks));
    // Keep a bounded recent conversation, dropping only whole messages.
    // A large final reply can span multiple signed round trips.
    while(lines.length&&(lines.length+chunks.length>128||bytes+size>=512000)){
      do{bindings.delete(lines[0]);bytes-=Buffer.byteLength(JSON.stringify(lines.shift()))+1;}while(lines[0]?.continued);
      earlier=true;
    }
    for(const line of chunks){bytes+=1+Buffer.byteLength(JSON.stringify(line));lines.push(line);}
  }
  // Decode only embedded normalized images in the bounded current branch.
  // A saved reference string has no authority to read a file.
  if(sources)for(const [line,{message:m,index}] of bindings){
    if(index<start||line.sent)continue;
    const info=sources.savedImage(m,()=>manager.getBranch().some(e=>e.type==='message'&&e.message===m));
    if(info){admitted.set(m,info);line.sent=info;bytes+=8+Buffer.byteLength(JSON.stringify(info));}
  }
  return {earlier,lines,known,bytes,bindings,sources,count:branch.length,digest:hash.digest('hex'),terminalNotice};
}
// Signed negotiation: nil is never a real (v4) snapshot. A v8 first
// cursor acknowledges newest-first. Old readers never send nil and old
// windows just miss the cache, returning their ordinary v4 cursor.
const newest='00000000-0000-0000-0000-000000000000';
function suffixStart(lines,reserve){
  let size=0,start=lines.length;
  for(let i=lines.length-1;i>=0&&lines.length-i<=64;i--){
    size+=1+Buffer.byteLength(JSON.stringify(lines[i]));
    if(size>=CHAT_MAX-2048-reserve)break;
    if(!lines[i].continued)start=i;
  }
  return start;
}
function nextPage(data,offset,reserve,end=data.lines.length){
  let size=0;const lines=[];
  while(offset<end&&lines.length<64){
    const line=data.lines[offset];size+=1+Buffer.byteLength(JSON.stringify(line));
    if(size>=CHAT_MAX-2048-reserve)break;
    lines.push(line);offset++;
  }
  return {lines,offset};
}
// One turn only, held in memory. Use the assigned capture's allowlist,
// matching tool IDs and redaction; the map only sees projected display items.
export function windowSteps(current){
  const rows=new Map();let capture;
  function clear(){capture?.stop();capture=undefined;rows.clear();}
  function accept(row){
    if(row.kind==='discard'){rows.delete(row.id);return true;}
    if(row.kind!=='step')return true;
    rows.delete(row.id);
    // Drop extended fields rather than weaken screening or break the chat.
    const basic={...row};delete basic.ownerShell;
    const safe=windowStep(row)&&Buffer.byteLength(JSON.stringify(row))<STEP_BYTES-2?row:basic;
    if(windowStep(safe))rows.set(row.id,safe);
    while(rows.size>16||Buffer.byteLength(JSON.stringify([...rows.values()]))>STEP_BYTES)rows.delete(rows.keys().next().value);
    return true;
  }
  return {clear,read:()=>[...rows.values()],observe(event){
    try{
      if(!current())return clear();
      if(event.type==='agent_start'){
        clear();capture=conversation(accept,{managed:true,ownerShell:true,preview:accept});
      }
      capture?.observe(event);
      if(event.type==='agent_settled'){capture?.stop();capture=undefined;}
    }catch{clear();}
  }};
}
export function publicIdentity(){
  const config=publicConfig();if(!config)return;
  const cfg=JSON.parse(config);
  if(!exact(cfg,['owner','pc','issuer','permitSpki'])||cfg.pc!=='pc1'||!id(cfg.owner)||!publisherOrigin(cfg.issuer))return;
  const permitKey=createPublicKey({key:Buffer.from(unb64(cfg.permitSpki)),format:'der',type:'spki'});
  if(permitKey.asymmetricKeyType!=='rsa'||permitKey.asymmetricKeyDetails.modulusLength!==2048)return;
  return {cfg,permitKey,current:()=>publicConfig()===config};
}
export function openChat({pi,ctx,row,selected,state,ready,turn,prompts}){
  const marker=pinFeature('chat');
  if(!marker||!ordinary(pi,ctx))return;
  const identity=publicIdentity();if(!identity)return;
  const {cfg,permitKey}=identity;
  let closed=false,attempt,epoch=0,cache;
  // Parallel read leases, one dispatch ledger. Refresh invalidates only the
  // requesting feed. Admission of an action consumes every sibling lease.
  const leases=new Map(),http={};
  function spend(token){
    const grant=[...leases.values()].find(l=>l.revision?.token===token)?.revision;
    leases.clear();return grant;
  }
  const used=new Map(),observers=new Set();
  const notify=started=>{for(const f of observers)f(started);};
  const subscribe=f=>{observers.add(f);return ()=>observers.delete(f);};
  const manager=ctx.sessionManager;
  const current=()=>{
    try{return !closed&&marker()&&selected()&&ordinary(pi,ctx)&&identity.current();}catch{return false;}
  };
  const progress=windowSteps(current);
  const idle=()=>current()&&state()==='idle'&&ctx.isIdle()===true&&ctx.hasPendingMessages()===false&&ctx.ui.getEditorText()==='';
  const interrupt=discoveredStop({turn:()=>turn?.()??0,now:counterMs,abort:()=>ctx.abort(),signal(){
    try{
      if(current()&&state()==='working'&&!prompts?.()&&typeof ctx.abort==='function'&&
        ctx.isIdle()===false&&ctx.hasPendingMessages()===false&&ctx.ui.getEditorText()==='')return ctx.signal;
    }catch{} // No turn identity or local Stop capability: no grant.
  }});
  const one=pinFeature('one'),files=one&&pinFeature('text'),photos=one&&pinFeature('photo');
  const project=()=>!!row.cwd&&ctx.cwd===row.cwd&&manager.getCwd?.()===row.cwd;
  const admitted=new WeakMap(),sources=sentSources(()=>current()&&project()&&!!one?.());
  let opaque,images;
  try{if(project()&&files)opaque=projectPhotos(row.cwd,{opaque:true,published:sources.published});}catch{}
  try{if(project()&&photos)images=projectPhotos(row.cwd);}catch{}
  const available=kind=>!!one?.()&&project()&&(kind==='file'?!!opaque&&files():
    kind==='image'&&!!images&&photos()&&ctx.model?.input?.includes('image')===true);
  const leaf=()=>manager.getLeafId();
  const imageHistory=()=>available('image')?sources:null;
  const media=windowMedia({cwd:row.cwd,one,sources,canRead:available,selected:()=>current()&&project(),turn:()=>epoch});
  let tools;
  function invalidate(){++epoch;for(const [k,l] of leases)if(l.revision)leases.delete(k);notify();}
  function dispatch(q,active,marks,subscriber=http){
    const input=q.input;
    if(!active())return null;
    if(input.stopProbe)return {stopGrant:interrupt.probe(q.until)};
    if(input.stop)return {stop:input.stop,outcome:interrupt.request(input.stop,active)};
    if(input.check)return {id:input.check,outcome:used.get(input.check)??'unknown'};
    if(input.answer){
      if(!tools||!active())return null;
      return {answer:tools.answer(input.answer)};
    }
    if(input.media){
      const deny={media:mediaRow('media-denied',input.media)};
      if(!media)return deny;
      let valid;
      if(needsIdle(input)){
        const grant=spend(input.revision);
        valid=()=>grant?.token===input.revision&&grant.stream===input.media.g&&grant.until>counterMs()&&
          grant.version===epoch&&grant.leaf===leaf()&&idle()&&active();
        if(attempt||!valid())return deny;
      }
      return media.receive(input,active,valid,async(payload,check)=>{
        if(attempt||!check())return false;
        const answer=await submit(q,active,payload,check,outcome=>outcome);
        return answer==='accepted';
      });
    }
    if(!input.id){
      const start=leaf(),version=epoch,question=tools?.show();
      for(const [k,l] of leases)if(l.until<=counterMs())leases.delete(k);
      if(input.page){
        const owner=[...leases].find(([,l])=>l.cursor?.next===input.page);
        if(!owner)return null;
        subscriber=owner[0];
      }
      const prev=leases.get(subscriber)?.cursor;leases.delete(subscriber);
      let cursor;
      const prior=cache,restore=imageHistory(),observed=state(),settled=observed==='idle';
      const changed=cache&&Array.from(cache.bindings.values()).some(b=>b.message.content?.[1]?.data!==b.data||b.message.content?.[1]?.mimeType!==b.mime);
      if(!cache||changed||start!==cache.leaf||cache.sources!==restore||cache.settled!==settled){
        const next=projection(manager,prior,admitted,restore,settled);
        // An SDK progress entry can advance the leaf between signed pages.
        // Keep only the display cursor, only on that same branch after the
        // screened prefix and attachment checks reused every original line.
        // Idle authority is still issued anew against the current leaf.
        const sameProjection=prior&&prior.leaf&&prior.count>0&&!changed&&next.earlier===prior.earlier&&next.digest===prior.digest&&
          next.lines.length===prior.lines.length&&next.lines.every((line,i)=>line===prior.lines[i])&&
          manager.getBranch()[prior.count-1]?.id===prior.leaf;
        const samePage=sameProjection&&input.page&&prev?.next===input.page&&next.count>prior.count;
        const sameLeaf=sameProjection&&start===prior.leaf&&next.count===prior.count;
        cache={leaf:start,settled,snapshot:samePage||sameLeaf?prior.snapshot:randomUUID(),...next};
      }
      const {snapshot,earlier}=cache;
      if(input.page&&(!prev||prev.next!==input.page||prev.snapshot!==snapshot||prev.until<=counterMs()))return null;
      const steps=progress.read();
      let body;
      if(input.known===snapshot)body={unchanged:snapshot};
      else{
        const reserve=(question?QUESTION_FRAME:0)+(steps.length?STEP_BYTES:0);
        // Signed rolling suffix: reuse only lines copied by the prefix check.
        // Drop whole messages, not wire chunks. Fall back to the full paged
        // snapshot for a new branch, an older reader or a very large reply.
        const at=input.tail&&prior&&input.known===prior.snapshot?prior.lines.indexOf(cache.lines[0]):-1;
        const keep=at<0?0:prior.lines.length-at;
        const delta=keep&&nextPage(cache,keep,reserve);
        let end=input.page?prev.end:cache.lines.length;
        const cut=input.known===newest?suffixStart(cache.lines,reserve):end;
        const lastFirst=cut>0&&cut<end;
        const page=delta&&delta.offset===end?delta:nextPage(cache,input.page?prev.offset:lastFirst?cut:0,reserve,end);
        body={lines:page.lines,earlier,snapshot};
        if(delta===page)body.drop=prior.lines.slice(0,at).filter(line=>!line.continued).length;
        // Keep the full immutable projection as the delta base. Resume the
        // missing prefix only, never crossing the whole-message boundary.
        if(lastFirst)end=cut;
        if(lastFirst||page.offset<end){
          const token=randomUUID();
          body.next=lastFirst?token.slice(0,14)+'8'+token.slice(15):token;
          cursor={next:body.next,snapshot,offset:lastFirst?0:page.offset,end,until:q.until};
        }
      }
      if(!active()||version!==epoch||leaf()!==start)return null;
      const one=cursor?0:(available('file')?1:0)|(available('image')?2:0);
      const stream=!cursor&&media?.info();
      const revision=!cursor&&!attempt&&idle()?{token:randomUUID(),leaf:start,version,until:q.until,one,stream:stream?.mode&1?stream.g:null}:null;
      if(cursor||revision){
        if(leases.size>=16)leases.delete(leases.keys().next().value);
        leases.set(subscriber,{cursor,revision,until:q.until});
      }
      return {...body,state:observed,revision:revision?.token??null,...(one?{one}:{}),...(stream?{stream}:{}),
        ...(!cursor&&steps.length?{steps}:{}),...(!cursor&&question?{question}:{})};
    }
    const grant=spend(input.revision);
    // A repeated id can never dispatch again, nor turn a lost positive
    // result into a definitive refusal. Store no message text in the ledger.
    if(used.has(input.id))return {id:input.id,outcome:used.get(input.id)};
    if(used.size>=4096)return {id:input.id,outcome:'refused'};
    const result=outcome=>{used.set(input.id,outcome);return {id:input.id,outcome};};
    if(!grant||grant.token!==input.revision||attempt||
       grant.until<=counterMs()||grant.version!==epoch||grant.leaf!==leaf()||!idle()||!active())return result('refused');
    if(input.attachment&&!(grant.one&(input.attachment.kind==='file'?1:2)))return result('refused');
    used.set(input.id,'unknown');
    const valid=()=>grant.until>counterMs()&&grant.version===epoch&&grant.leaf===leaf()&&idle()&&active()&&
      (!input.attachment||available(input.attachment.kind));
    const payload=input.attachment?prepareOne(input,valid,opaque):{text:input.text};
    if(!payload||!valid())return result('refused');
    return submit(q,active,payload,valid,result,marks);
  }
  function submit(q,active,payload,valid,result,marks){
    const input=q.input;
    const content=payload.image?[{type:'text',text:payload.text},{...payload.image}]:payload.text;
    return new Promise(resolve=>{
      const ticket={checked:false};
      const pending=attempt={ticket,input,active,payload,valid,marks,phase:'submitted',finish(outcome){
        if(attempt!==pending)return;
        clearTimeout(timer);attempt=null;resolve(result(outcome));
      }};
      const timer=setTimeout(()=>pending.finish('unknown'),Math.max(0,q.until-counterMs()-500));timer.unref();
      if(marks)marks.submit=counterMs();
      try{dispatchScope.run(ticket,()=>pi.sendUserMessage(content,{expandPromptTemplates:false}));}
      catch{pending.finish('unknown');}
    });
  }
  const stop=listenChat(row,{...cfg,permitKey},current,dispatch,ready,subscribe);
  if(turn&&prompts)try{tools=windowTools({pi,ctx,turn,prompts,live:()=>current()&&project(),media});}catch{} // Chat remains usable without SDK tools.
  return {current,invalidate,push:true,tail:true,
    quiet:()=>current()&&!attempt&&(!media||media.idle())&&!tools?.show(),
    step(event){
      // Only the SDK agent_start path, never input, an ID or a timer.
      const started=event.type==='agent_start'&&state()==='working';
      if(started&&attempt?.marks&&attempt.phase==='checked')attempt.marks.started??=counterMs();
      notify(started);progress.observe(event);
    },cancelQuestion:()=>tools?.cancel(),
    offer:(path,signal,intent)=>media?.offer(path,signal,intent)??'not-offered',
    beforeStart(event){
      const ticket=dispatchScope.getStore();
      if(ticket&&attempt?.ticket===ticket&&attempt.phase==='checked')return phoneOrigin(event,ticket,attempt.payload);
    },
    refusePhone(e){
      // Guard veto before admission only. Neither text nor source identifies a send.
      const a=attempt,ticket=dispatchScope.getStore();
      if(e.source!=='extension'||!ticket||ticket.checked||a?.ticket!==ticket||a.phase!=='submitted')return;
      ticket.checked=true;a.finish('refused');
    },
    input(e){
      const a=attempt,ticket=dispatchScope.getStore();
      if(!ticket||ticket.checked||e.source!=='extension'){invalidate();return;}
      ticket.checked=true;
      if(!a||a.ticket!==ticket||a.phase!=='submitted')return {action:'handled'};
      try{
        const {text,image}=a.payload;
        if(!e.streamingBehavior&&e.text===text&&(e.images?.length??0)===(image?1:0)&&
          (!image||sameImage(e.images[0],image))&&a.valid()){
          if(a.marks)a.marks.input=counterMs();
          a.phase='checked';invalidate();return;
        }
      }catch{}
      a.finish('refused');return {action:'handled'};
    },
    start(m){
      invalidate();
      const a=attempt;
      if(a?.phase==='checked'&&m?.role==='user'){
        const matched=Array.isArray(m.content)?literalUser(m,a.payload):!a.payload.image&&m.content===a.payload.text;
        const accepted=matched&&a.active()&&(!a.input.attachment||available(a.input.attachment.kind));
        if(accepted&&(a.payload.reference||a.payload.image))try{
          const original=a.payload.text;
          const selected=()=>m.role==='user'&&(typeof m.content==='string'?m.content===original:m.content?.[0]?.text===original)&&
            manager.getBranch().some(e=>e.type==='message'&&e.message===m);
          const id=a.input.id??a.input.media?.id,caption=a.input.media?a.payload.caption:!!a.input.text;
          const info=a.payload.image?sources.savedImage(m,selected,id,caption):sources.admit(a.payload,selected,id,caption);
          if(info)admitted.set(m,info);
        }catch{} // Failure to create a history card cannot repeat or refuse a turn.
        a.finish(accepted?'accepted':'unknown');
      }
    },
    stop(){closed=true;invalidate();progress.clear();tools?.cancel();attempt?.finish('unknown');sources.close();media?.dispose();stop();}
  };
}
