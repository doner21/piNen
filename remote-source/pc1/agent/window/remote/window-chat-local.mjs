// Local Windows IPC only. Reuse the managed transport's TLS suite and the
// private installation's existing random window and generation identifiers.
// The pipe name is public. No chat content, new keys or permits on disk.
import {constants,createHash,verify} from 'node:crypto';
import tls from 'node:tls';
import {opaque} from './web/newbot-wire.mjs';
import {lifeRequest,lifeCommit,lifePermit,localAnswer,sameWatch,windowRefusal} from './lifecycle-wire.mjs';
import {unb64,frame,exact} from './protocol.mjs';
import {CHAT_FILE_MAX,CHAT_MAX,CHAT_MEDIA_MAX,CHAT_MS,chatRequest,chatPermit,chatOutput,phasesOK} from './window-chat-wire.mjs';

const suite='DHE-PSK-AES256-GCM-SHA384';
const options={minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:suite,secureOptions:constants.SSL_OP_NO_TICKET};
function digest(domain,{window,generation,id}){
  if(!opaque(window)||!opaque(generation)||!opaque(id))throw Error('No window');
  return createHash('sha256').update(JSON.stringify([domain,window,generation,id])).digest();
}
export const chatTarget=row=>digest('pinen-chat-target-v1',row).toString('base64url');
const pipe=row=>{
  if(process.platform!=='win32')throw Error('Unsupported platform');
  return '\\\\.\\pipe\\piNen-chat-'+chatTarget(row);
};
const secure=s=>!s.destroyed&&s.getCipher()?.name===suite&&!s.isSessionReused();
function one(socket,limit,receive){
  let text='',bytes=0,done=false;
  socket.setEncoding('utf8');
  socket.on('data',chunk=>{
    bytes+=Buffer.byteLength(chunk);
    if(done||bytes>limit+1)return socket.destroy();
    text+=chunk;
    const end=chunk.indexOf('\n');if(end===-1)return;
    done=true;
    if(end!==chunk.length-1)return socket.destroy();
    try{void Promise.resolve(receive(frame(text.slice(0,-1),limit))).catch(()=>socket.destroy());}catch{socket.destroy();}
    text='';
  });
}
// No registry entry, local peer or IPC request alone can grant input. Both
// participants verify the existing Worker permit, including its exact text.
// Node on Windows uses system-wide QueryPerformanceCounter for hrtime.
// Unlike performance.now(), its origin is not reset at process launch.
export const counterMs=()=>Number(process.hrtime.bigint()/1000000n);
export const deadline=q=>q.anchor+q.elapsedMs+q.remainingMs;
export async function permitted(q,{issuer,owner,permitKey},current){
  if(!chatRequest(q)||q.sub!==owner||!current())return false;
  const now=counterMs();
  if(q.anchor+q.elapsedMs>now||deadline(q)<=now)return false;
  const text=await chatPermit(issuer,'pc1',q);
  return verify('RSA-SHA256',Buffer.from(text),permitKey,unb64(q.sig))&&current()&&deadline(q)>counterMs();
}
export async function lifePermitted(q,{issuer,owner,permitKey},current){
  if(!(lifeRequest(q)||lifeCommit(q))||q.sub!==owner||!current())return false;
  const now=counterMs();
  if(q.anchor+q.elapsedMs>now||deadline(q)<=now)return false;
  const text=await lifePermit(issuer,'pc1',q);
  return verify('RSA-SHA256',Buffer.from(text),permitKey,unb64(q.sig))&&current()&&deadline(q)>counterMs();
}
// Separate pipe and key domain. Never interpret chat frames as shutdowns.
export function projectTransport(row){
  if(process.platform!=='win32')throw Error('Unsupported platform');
  const path='\\\\.\\pipe\\piNen-project-'+chatTarget(row);
  const key=()=>digest('pinen-project-ipc-v1',row);
  return {
    connect(){const psk=key(),s=tls.connect({...options,path,rejectUnauthorized:false,pskCallback:()=>({identity:'project',psk})});
      s.once('close',()=>psk.fill(0));return s;},
    listen(receive,ready){
      const psk=key(),sockets=new Set();let closed=false;
      const server=tls.createServer({...options,dhparam:'auto',handshakeTimeout:2500,
        pskCallback:(_,name)=>!closed&&name==='project'?psk:null});
      const stop=()=>{if(closed)return;closed=true;psk.fill(0);server.close();for(const s of sockets)s.destroy();};
      server.on('error',stop);server.on('connection',s=>{
        s.on('error',()=>s.destroy());if(closed||sockets.size>=4)return s.destroy();
        sockets.add(s);s.once('close',()=>sockets.delete(s));s.unref();
      });
      server.on('secureConnection',s=>{
        s.on('error',()=>s.destroy());if(!secure(s)||closed)return s.destroy();
        const timeout=setTimeout(()=>s.destroy(),7500);s.once('close',()=>clearTimeout(timeout));
        one(s,4096,q=>receive(s,q));
      });
      server.listen(path,ready);server.unref();return stop;
    },secure,one
  };
}
export const checkRetire=(row,q,active,refused)=>request(row,q,active,false,true,refused);
export const exchange=(row,q,active,legacy=false)=>request(row,q,active,legacy,false);
function request(row,q,active,legacy,retire,refused){
  if(!active()||(retire?!sameWatch(row.watch,q.input):q.input.target!==chatTarget(row)))return null;
  return new Promise(resolve=>{
    const psk=digest('pinen-chat-ipc-v1',row);
    const socket=tls.connect({...options,path:pipe(row),rejectUnauthorized:false,
      pskCallback:()=>({identity:'registry',psk})});
    const timer=setTimeout(()=>finish(),Math.max(0,deadline(q)-counterMs()));
    function finish(value){clearTimeout(timer);psk.fill(0);socket.destroy();resolve(value);}
    socket.once('error',()=>finish());socket.once('close',()=>finish());
    socket.once('secureConnect',()=>{
      if(!secure(socket)||!active())return finish();
      one(socket,retire?1024:q.input.media?CHAT_MEDIA_MAX:CHAT_MAX,x=>{
        if(retire&&windowRefusal(x)){refused?.(x.refusal);return finish(null);}
        finish(active()&&(retire?localAnswer(x,q):chatOutput(x,q.input))?x:null);
      });
      const {t,g,sub,nonce,until,input,legacySig}=q;
      socket.write(JSON.stringify(legacy?{t,g,sub,nonce,until,input,sig:legacySig}:q)+'\n');
    });
  });
}
// The persistent pipe carries sequential permits, never a standing input grant.
// Split on frame boundaries, not on TLS records (which may coalesce or split).
function records(s,max,receive){
  let tail='';s.setEncoding('utf8');
  s.on('data',chunk=>{
    try{
      const parts=(tail+chunk).split('\n');tail=parts.pop();
      if(Buffer.byteLength(tail)>max||parts.length>32)return s.destroy();
      for(const part of parts){if(s.destroyed)return;const x=frame(part,max);if(!x)return s.destroy();receive(x);}
    }catch{s.destroy();}
  });
}
export function livePipe(row,changed,ended){
  const target=chatTarget(row),psk=digest('pinen-chat-ipc-v1',row);
  const socket=tls.connect({...options,path:pipe(row),rejectUnauthorized:false,pskCallback:()=>({identity:'registry',psk})});
  let pending,watch,connected=false,closed=false;
  function close(){
    if(closed)return;closed=true;psk.fill(0);socket.destroy();clearTimeout(watch?.timer);
    pending?.finish(null);watch=null;ended?.();
  }
  function send(){
    if(!pending||!connected)return;
    const {q,active}=pending;if(!secure(socket)||!active()||deadline(q)<=counterMs())return close();
    socket.write(JSON.stringify(q)+'\n');
  }
  socket.once('error',close);socket.once('close',close);
  socket.once('secureConnect',()=>{connected=true;send();});
  records(socket,CHAT_MEDIA_MAX+512,x=>{
    if(exact(x,['nonce','output',...(x.phases?['phases']:[])])){
      const r=pending;
      if(!r||x.nonce!==r.q.nonce||!r.active()||counterMs()>=deadline(r.q)||!chatOutput(x.output,r.q.input))return close();
      if(r.q.input.follow){
        clearTimeout(watch?.timer);
        watch={q:r.q,active:r.active,n:0,known:x.output.snapshot??x.output.unchanged,
          timer:setTimeout(close,Math.max(0,deadline(r.q)-counterMs()))};
      }
      if(x.phases){
        if(!r.q.input.id||x.output.outcome!=='accepted'||!phasesOK(x.phases))return close();
        r.observe?.(x.phases);
      }
      return r.finish(x.output);
    }
    const w=watch;
    if(!w||!exact(x,['nonce','n','output'])||x.nonce!==w.q.nonce||x.n!==w.n+1||!w.active()||
      counterMs()>=deadline(w.q)||!chatOutput(x.output,{target,known:w.known,tail:w.q.input.tail}))return close();
    const prior=w.known;w.n=x.n;w.known=x.output.snapshot??x.output.unchanged;
    changed(w.q,x.n,prior,x.output);
  });
  return {close,target,request(q,active,observe){
    if(closed||pending||q.input.target!==target||!active()||(!watch&&!q.input.follow))return null;
    return new Promise(resolve=>{
      const timer=setTimeout(close,Math.max(0,deadline(q)-counterMs()));
      pending={q,active,observe,finish(value){clearTimeout(timer);pending=null;resolve(value);}};send();
    });
  }};
}
export const listenRetire=(row,identity,current,dispatch,ready)=>listen(row,identity,current,dispatch,ready,null,true);
export const listenChat=(row,identity,current,dispatch,ready,subscribe)=>listen(row,identity,current,dispatch,ready,subscribe,false);
function listen(row,identity,current,dispatch,ready,subscribe,retire){
  const path=pipe(row),target=chatTarget(row),psk=digest('pinen-chat-ipc-v1',row);
  let closed=false,busy=false;
  const seen=new Map(),sockets=new Set();
  const live=()=>!closed&&current();
  const server=tls.createServer({...options,dhparam:'auto',handshakeTimeout:2500,
    pskCallback:(_,name)=>name==='registry'&&!closed?psk:null});
  function close(){
    if(closed)return;closed=true;psk.fill(0);server.close();
    for(const s of sockets)s.destroy();seen.clear();
  }
  server.on('error',close);
  server.on('connection',s=>{
    if(closed||sockets.size>=4)return s.destroy();
    sockets.add(s);s.once('close',()=>sockets.delete(s));s.on('error',()=>s.destroy());s.unref();
  });
  server.on('secureConnection',s=>{
    s.on('error',()=>s.destroy());s.setTimeout(CHAT_MS,()=>s.destroy());
    if(!secure(s)||!live())return s.destroy();
    const subscriber={}; // Local identity only; never derived from user input.
    let running=false,stream=false,detach,dirty=false,flush,timed=false;
    s.once('close',()=>detach?.());
    function attach(q,active,first){
      detach?.();dirty=false;
      let known=first.snapshot??first.unchanged,n=0,queued=false;
      if(!known||first.next){detach=flush=undefined;return;}
      const expiry=setTimeout(()=>s.destroy(),Math.max(0,deadline(q)-counterMs()));
      const publish=started=>{
        // A real agent_start can arrive while dispatch still waits for the
        // user's message_start. Publish just the observed state under the
        // existing follow. No content, revision, result or renewed lifetime.
        if(started===true&&q.input.tail&&flush===publish){
          try{
            if(!active()||s.writableLength>CHAT_MAX*2)return s.destroy();
            const output={state:'working',revision:null,unchanged:known,started:true};
            s.write(JSON.stringify({nonce:q.nonce,n:++n,output})+'\n');
          }catch{return s.destroy();}
        }
        if(queued)return;queued=true;
        setImmediate(()=>{
          queued=false;if(flush!==publish)return;
          if(running){dirty=true;return;}
          try{
            if(!active()||s.writableLength>CHAT_MAX*2)return s.destroy();
            const input={target,known,...(q.input.tail?{tail:true}:{})};
            const output=dispatch({...q,input,until:deadline(q)},active,undefined,subscriber);
            if(!active()||!chatOutput(output,input))return s.destroy();
            s.write(JSON.stringify({nonce:q.nonce,n:++n,output})+'\n');
            known=output.snapshot??output.unchanged;
            if(output.next){detach();detach=flush=undefined;}
          }catch{s.destroy();}
        });
      };
      flush=publish;const off=subscribe(publish);
      detach=()=>{clearTimeout(expiry);off();};
    }
    if(retire)return one(s,4096,receive);
    records(s,CHAT_FILE_MAX,q=>{
      if(running)return s.destroy();running=true;
      void receive(q).catch(()=>s.destroy()).finally(()=>{running=false;if(dirty){dirty=false;flush?.();}});
    });
    async function receive(q){
      const arrival=counterMs();
      const active=()=>live()&&!s.destroyed&&counterMs()<deadline(q);
      if(busy||(retire?!sameWatch(row.watch,q?.input):q?.input?.target!==target)||
        !await (retire?lifePermitted:permitted)(q,identity,active)||busy)return s.destroy();
      for(const [key,until] of seen)if(until<=counterMs())seen.delete(key);
      if(seen.has(q.nonce)||seen.size>=512||!active())return s.destroy();
      seen.set(q.nonce,deadline(q));busy=true;
      try{
        if(retire){
          const out=await dispatch(q,active);
          if(!active()||!localAnswer(out,q)&&!windowRefusal(out))return s.destroy();
          return s.end(JSON.stringify(out)+'\n');
        }
        const marks=timed&&q.input.id&&!q.input.attachment?{arrival}:null;
        const out=await dispatch({...q,until:deadline(q)},active,marks,q.input.follow?subscriber:undefined);
        if(!active()||!chatOutput(out,q.input))return s.destroy();
        if(q.input.follow&&subscribe){stream=true;timed=q.input.tail===true;attach(q,active,out);}
        const phases=marks&&out.outcome==='accepted'&&{guardMs:marks.submit-arrival,inputMs:marks.input-marks.submit,
          startMs:marks.started-marks.input,acceptMs:counterMs()-marks.started};
        if(stream)s.write(JSON.stringify({nonce:q.nonce,output:out,...(phases&&phasesOK(phases)?{phases}:{})})+'\n');
        else s.end(JSON.stringify(out)+'\n');
      }finally{busy=false;}
    }
  });
  server.listen(path,()=>{if(live())ready();else close();});server.unref();
  return close;
}
