'use strict';
const { constants, createHmac, randomBytes } = require('node:crypto');
const { lstatSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const tls = require('node:tls');
const { canonicalPath } = require('./gate.mjs');
const { deviceSigner } = require('./launch.mjs');
const { exact } = require('./protocol.mjs');
const { opaque } = require('./web/newbot-wire.mjs');

const ALIAS = 'PI_WINDOW_REMOTE_CHANNEL'; // Only the fresh bootstrap's spawn environment.
const host = '127.0.0.1';
const suite = 'DHE-PSK-AES256-GCM-SHA384';
const options = {minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:suite,secureOptions:constants.SSL_OP_NO_TICKET};
const unavailable = () => new Error('Managed Remote channel unavailable');
const validRoute = r => opaque(r?.window) && canonicalPath(r.directory,'directory');
const key = (secret,{window,directory}) => createHmac('sha256',secret).update(JSON.stringify([window,directory])).digest();
const methods = new Set(['select','sign','ready','release','saved']);

// Exactly one bounded request/reply at a time on this dedicated TLS socket.
function readFrames(socket, receive) {
  let buffered = '';
  socket.setEncoding('utf8');
  socket.on('data',text=>{
    buffered += text;
    if (Buffer.byteLength(buffered) > 4096) return socket.destroy();
    if (!buffered.includes('\n')) return;
    if (buffered.indexOf('\n') !== buffered.length-1) return socket.destroy();
    const line = buffered;
    buffered = '';
    try { receive(JSON.parse(line)); } catch { socket.destroy(); }
  });
}

// Installer runs the PC signer and trusted launcher in a protected OS context.
// Loopback and request.json alone carry no authority; a distinct, in-memory
// launch key goes to the admitted bootstrap only. The transport cannot isolate
// a peer that can read the trusted launcher's/Terminal's process memory.
const isolation = Object.freeze({async reserve(route, dispatch, disconnected) {
  if (!validRoute(route)) throw unavailable();
  const secret = randomBytes(32);
  const psk = key(secret,route);
  let accepted, closed = false, issued = false;
  const pending = new Set();
  const server = tls.createServer({...options,dhparam:'auto',handshakeTimeout:3000,
    pskCallback:(_socket,id)=>!closed && issued && !accepted && id === route.window ? psk : null});
  const retireListener = () => {
    server.close();
    for (const raw of pending) raw.destroy();
    pending.clear();
    secret.fill(0); psk.fill(0);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    retireListener();
    accepted?.destroy();
  };
  server.on('connection',raw=>{
    if (closed || accepted || pending.size >= 8) return raw.destroy();
    pending.add(raw);
    raw.once('close',()=>pending.delete(raw));
  });
  server.on('secureConnection',socket=>{
    if (closed || accepted || socket.isSessionReused() || socket.getCipher().name !== suite) return socket.destroy();
    accepted = socket;
    // tls.Server supplies a wrapper around the accepted underlying connection.
    // Stop listening now. Other handshakes cannot claim the reservation.
    server.close();
    secret.fill(0); psk.fill(0);
    socket.on('error',()=>socket.destroy());
    socket.once('close',()=>{ if (!closed) { close(); disconnected(); } });
    let busy = false;
    readFrames(socket,req=>{
      if (busy || !exact(req,['method','value']) || !methods.has(req.method) || typeof req.value !== 'string') return socket.destroy();
      busy = true;
      void Promise.resolve().then(()=>dispatch(req.method,req.value)).then(
        value=>reply({ok:true,value}), ()=>reply({ok:false}));
    });
    function reply(row) {
      busy = false;
      if (!socket.destroyed) socket.write(JSON.stringify(row)+'\n');
    }
  });
  try {
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen({host,port:0,exclusive:true},resolve);
    });
  } catch { close(); throw unavailable(); }
  server.on('error',()=>{ close(); disconnected(); });
  return {close, spawnEnv() {
    if (closed || issued) throw unavailable();
    issued = true;
    const value = `${server.address().port}:${secret.toString('base64url')}`;
    secret.fill(0);
    return {[ALIAS]:value};
  }};
}});

// Consume before sanitizing the environment or loading any project resources.
function takeWindowChannel(env = process.env) {
  const value = env[ALIAS];
  delete env[ALIAS];
  let inherited = value;
  return route=>{
    const input = inherited;
    inherited = undefined;
    return connectWindow(route,input);
  };
}

async function connectWindow(route, input) {
  const entry = typeof input === 'string' && /^(\d{1,5}):([\w-]{43})$/.exec(input);
  const port = entry && Number(entry[1]);
  if (!port || port > 65535 || !validRoute(route)) throw unavailable();
  const secret = Buffer.from(entry[2],'base64url');
  const psk = key(secret,route);
  secret.fill(0);
  let waiting, closed = false, settling, secure = false;
  const socket = tls.connect({...options,host,port,rejectUnauthorized:false,
    pskCallback:()=>({identity:route.window,psk})});
  const callbacks = new Set();
  const close = () => {
    if (closed) return;
    closed = true;
    psk.fill(0);
    socket.destroy();
    waiting?.reject(unavailable());
    settling?.(unavailable());
    waiting = settling = undefined;
    for (const fn of callbacks) fn();
    callbacks.clear();
  };
  socket.on('error',close);
  socket.once('close',close);
  socket.setTimeout(3000,()=>{ if (!secure) close(); });
  await new Promise((resolve,reject)=>{
    settling = reject;
    socket.once('secureConnect',()=>{
      // No certificate route: selecting this suite proves the server has the per-launch PSK.
      if (socket.getCipher().name !== suite || socket.isSessionReused()) return close();
      psk.fill(0);
      socket.setTimeout(0);
      secure = true;
      settling = undefined;
      resolve();
    });
  });
  readFrames(socket,row=>{
    if (!waiting || !(exact(row,['ok','value']) && row.ok === true || exact(row,['ok']) && row.ok === false)) return close();
    const {resolve,reject} = waiting;
    waiting = undefined;
    if (row.ok) resolve(row.value);
    else reject(unavailable());
  });
  let tail = Promise.resolve();
  return Object.freeze({close,onClose(fn) { if (closed) fn(); else callbacks.add(fn); },
    call(method,value) {
      const call = tail.then(()=>new Promise((resolve,reject)=>{
        if (closed || !methods.has(method) || typeof value !== 'string') return reject(unavailable());
        waiting = {resolve,reject};
        socket.write(JSON.stringify({method,value})+'\n');
      }));
      tail = call.catch(()=>{});
      return call;
    }});
}

// Installer-local, non-secret configuration. No profile contents are read by
// the window, no project has a module/path selection, and no key is exported.
function readPcIdentity() {
  const file = join(__dirname,'..','remote-pc.json');
  if (!canonicalPath(file,'file')) throw unavailable();
  const st = lstatSync(file);
  if (st.size > 16*1024 || st.nlink !== 1) throw unavailable();
  const cfg = JSON.parse(readFileSync(file,'utf8'));
  const {pc,owner,issuer,permitSpki,privateDirectory,roots,pwsh} = cfg;
  if (!exact(cfg,['pc','owner','issuer','permitSpki','privateDirectory','roots','pwsh']) ||
      !canonicalPath(privateDirectory,'directory') || !Array.isArray(roots)) throw unavailable();
  return {pc,owner,issuer,permitSpki,privateDirectory,roots,signCng:deviceSigner(pwsh,privateDirectory)};
}
async function loadPcProfile(windows) {
  const identity = readPcIdentity();
  const {isolatedLease} = require('./managed-lease.cjs');
  return {...identity,windowConfig:await windows.loadConfig(),isolation:isolatedLease()};
}
module.exports = {loadPcProfile,takeWindowChannel,isolation,readPcIdentity};
