import {createHash,verify,constants} from 'node:crypto';
import tls from 'node:tls';
import net from 'node:net';
import {frame,unb64,capability,exact} from './protocol.mjs';
import {windowBinding} from './peer-binding.mjs';
import {chatTarget,counterMs} from './window-chat-local.mjs';
import {challenge,proof,signature} from './peer-wire.mjs';

const suite='DHE-PSK-AES256-GCM-SHA384';
const opts={minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:suite,secureOptions:constants.SSL_OP_NO_TICKET};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest();
const pipe=name=>{if(process.platform!=='win32')throw Error('Local IPC unavailable');return '\\\\.\\pipe\\piNen-peer-'+name;};
const door=()=>pipe(hash(['wake',import.meta.url]).toString('base64url'));

const secure=s=>!s.destroyed&&s.getCipher()?.name===suite&&!s.isSessionReused();
function single(s,max,accept){
  let buf='';s.setEncoding('utf8');s.on('error',()=>s.destroy());
  s.on('data',function parse(chunk){
    buf+=chunk;if(Buffer.byteLength(buf)>max)return s.destroy();
    if(!buf.includes('\n'))return;
    s.off('data',parse);s.pause();
    try{const x=frame(buf.slice(0,-1),max);if(JSON.stringify(x)+'\n'!==buf)return s.destroy();
      void Promise.resolve(accept(x)).catch(()=>s.destroy());}catch{s.destroy();}
  });
}
function listen(server,path){
  let closed=false;const sockets=new Set();
  function stop(){if(closed)return;closed=true;server.close();for(const s of sockets)s.destroy();}
  server.on('error',stop);server.on('connection',s=>{
    s.on('error',()=>s.destroy());if(closed||sockets.size>=8)return s.destroy();
    sockets.add(s);s.unref();const timer=setTimeout(()=>s.destroy(),5500);s.once('close',()=>{clearTimeout(timer);sockets.delete(s);});
  });server.listen(path);server.unref();return stop;
}
// An untrusted doorbell contains only a public opaque target. The host
// obtains the one pending action from that exact TUI over its own TLS pipe.
export function bell(target){const s=net.connect(door());s.on('error',()=>s.destroy());s.setTimeout(500,()=>s.destroy());s.end(JSON.stringify({target})+'\n');}
export function hear(receive){
  const server=net.createServer(s=>single(s,80,x=>{s.destroy();if(exact(x,['target'])&&capability(x.target))return receive(x.target);}));
  return listen(server,door());
}
export function seat(row,receive){
  const binding=windowBinding(row),hosts=new WeakMap();
  const server=tls.createServer({...opts,handshakeTimeout:1500,dhparam:'auto',pskCallback:(s,id)=>{hosts.set(s,id);return binding.secret(id);}});
  server.on('secureConnection',s=>{
    if(!secure(s))return s.destroy();
    single(s,32768,async x=>{const out=await receive(x,()=>secure(s),hosts.get(s));if(!s.destroyed)s.end(JSON.stringify(out??null)+'\n');});
  });const close=listen(server,pipe(chatTarget(row)));return ()=>{close();binding.close();};
}
export async function exchange(row,msg,active,broker){
  const pin=await broker.bind(row,active);if(!pin||!active())return null;
  return new Promise(resolve=>{
    const psk=Buffer.from(pin.secret);const s=tls.connect({...opts,path:pipe(chatTarget(row)),rejectUnauthorized:false,pskCallback:()=>({identity:pin.host,psk})});
    const timer=setTimeout(()=>finish(null),4800);
    function finish(v){clearTimeout(timer);psk.fill(0);s.destroy();resolve(v);}
    s.once('error',()=>finish(null));s.once('close',()=>finish(null));s.once('secureConnect',()=>{
      try{if(!secure(s)||!active())return finish(null);
        single(s,32768,x=>finish(active()?x:null));s.write(JSON.stringify(msg)+'\n');
      }catch{finish(null);}
    });
  });
}
export async function verified(msg,{issuer,owner,pc,permitKey}){
  if(!signature(msg?.sig))return;
  const {sig,...body}=msg;
  if(!verify('RSA-SHA256',Buffer.from(await proof(issuer,owner,pc,body)),permitKey,unb64(sig)))return;
  if(body.t==='peer-result'||body.t==='peer-bound')return body;
  if(challenge(body)&&body.sub===owner&&body.pc===pc&&fresh(body))return body;
}
export function fresh(q){const i=q.input,now=counterMs();return !i||(i.anchor<=now&&now<i.anchor+i.budget);}
