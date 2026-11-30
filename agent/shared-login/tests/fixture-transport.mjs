import net from 'node:net';

// Replace ONLY external transport. CLI configureHttpDispatcher may install
// undici globals repeatedly, so a plain assignment to fetch is insufficient.
// Independently deny all TCP connects: only local named-pipe/Unix IPC survives.
export function installFixtureTransport(fetchImpl) {
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'fetch');
  const connect=net.Socket.prototype.connect;
  Object.defineProperty(globalThis,'fetch',{configurable:true,enumerable:descriptor?.enumerable??true,get:()=>fetchImpl,set(){}});
  function localPath(value,depth=0){
    if(depth>3||!value)return false;
    if(typeof value==='string')return value.startsWith('\\\\.\\pipe\\')||value.startsWith('/');
    if(Array.isArray(value))return value.some(v=>localPath(v,depth+1));
    return typeof value==='object'&&typeof value.path==='string'&&localPath(value.path,depth+1);
  }
  net.Socket.prototype.connect=function(...args){
    if(!localPath(args))throw Error('FIXTURE_EXTERNAL_NETWORK_FORBIDDEN');
    return connect.apply(this,args);
  };
  return ()=>{net.Socket.prototype.connect=connect;if(descriptor)Object.defineProperty(globalThis,'fetch',descriptor);else delete globalThis.fetch;};
}
