'use strict';
const {fork} = require('node:child_process');
const {join} = require('node:path');
const unavailable = () => new Error('Managed watch lease unavailable');
const entry = join(__dirname,'managed-lease-worker.cjs');
const envKeys = /^(SystemRoot|WINDIR|LOCALAPPDATA|APPDATA|USERPROFILE|ProgramFiles(?:\(x86\))?|ProgramW6432|PATH|TEMP|TMP)$/i;

// Inherited IPC is the only control path. No socket/control file to rediscover,
// no secrets in argv, no launch grants in a surviving helper.
function isolatedLease(spawn = () => fork(entry,[],{
  detached:true, windowsHide:true, execArgv:[], stdio:['ignore','ignore','ignore','ipc'],
  cwd:__dirname, env:Object.fromEntries(Object.entries(process.env).filter(([k])=>envKeys.test(k))),
})) {
  return Object.freeze({async reserve(route,dispatch,disconnected) {
    const child = spawn();
    let issued, closed = false, pending, active = false, promoted = false;
    const close = () => {
      if (closed) return;
      closed = true;
      pending?.reject(unavailable());
      try { child.kill(); } catch {}
    };
    const lost = () => { if (!closed) { close(); disconnected(); } };
    child.once('exit',()=>{
      if (closed) return;
      closed = true;
      pending?.reject(unavailable());
      disconnected();
    });
    child.on('error',lost);
    child.once('disconnect',()=>{if (!promoted) lost();});
    function send(row) {
      if (closed || !child.connected) throw unavailable();
      child.send(row,err=>{if (err && !promoted) lost();});
    }
    function call(type,row,timeout) {
      if (pending || closed) throw unavailable();
      const wait = Promise.withResolvers();
      const timer = setTimeout(lost,timeout);
      pending = {type,...wait};
      try { send({type,...row}); } catch { lost(); }
      return wait.promise.finally(()=>{clearTimeout(timer);pending=undefined;});
    }
    child.on('message', row=>{
      if (closed || !row) return;
      if (pending?.type === 'reserve' && row.type === 'reserved' && /^\d{1,5}:[\w-]{43}$/.test(row.value)) {
        pending.resolve(row.value);
      } else if (pending?.type === 'commit' && row.type === 'committed') {
        promoted = true;
        pending.resolve(true);
      } else if (row.type === 'call' && !active && !promoted && typeof row.method === 'string' && typeof row.value === 'string') {
        active = true;
        void Promise.resolve().then(()=>dispatch(row.method,row.value)).then(
          value=>({type:'reply',ok:true,value}),()=>({type:'reply',ok:false})).then(reply=>{
          active = false;
          if (!closed) send(reply);
        }).catch(lost);
      } else lost();
    });
    let alias = await call('reserve',{route},8000);
    return Object.freeze({close,spawnEnv() {
      if (closed || issued || !alias) throw unavailable();
      const env = {PI_WINDOW_REMOTE_CHANNEL:alias};
      issued = true;
      alias = undefined;
      return env;
    }, async promote(binding) {
      if (!issued || active || promoted || !await call('commit',{binding},2500)) throw unavailable();
      if (child.connected) child.disconnect();
      child.unref();
      if (closed) throw unavailable();
    }});
  }});
}
module.exports = {isolatedLease};
