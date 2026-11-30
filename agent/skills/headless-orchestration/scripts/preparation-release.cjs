'use strict';
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const net = require('node:net');
const path = require('node:path');

// One private local channel for the owned preparer. A partial handshake,
// disconnect or EOF without the complete grant never releases a host.
const ENV = 'PI_INTERNAL_PREPARATION_RELEASE';
const REQUEST_DIGEST_ENV = 'PI_INTERNAL_PREPARATION_REQUEST_SHA256';
const address = id => process.platform === 'win32' ? `\\\\.\\pipe\\pi-preparation-${id}` : path.join('/tmp', `pi-preparation-${id}.sock`);
const proof = (key, value) => createHmac('sha256', key).update(value).digest('hex') + '\n';
async function listen() {
  const id = randomUUID(), key = randomBytes(32).toString('hex');
  const sockets = new Set();
  let sink, closed = false, settle;
  const reportReady = new Promise(resolve => { settle = resolve; });
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => { sockets.delete(socket); if (sink === socket) close(); });
    if (closed || sink) { socket.destroy(); return; }
    let hello = '';
    socket.write(proof(key, 'owner'));
    socket.on('data', bytes => {
      if (closed || sink) { socket.destroy(); return; }
      hello += bytes.toString('latin1');
      if (hello.length > 129 || !/^[0-9a-f]*\n?$/.test(hello)) { socket.destroy(); return; }
      if (!hello.endsWith('\n')) return;
      const digest = hello.slice(0, 64);
      if (digest.length !== 64 || hello !== digest + proof(key, `preparer:${digest}`)) { socket.destroy(); return; }
      sink = socket;
      for (const other of sockets) if (other !== sink) other.destroy();
      settle(digest);
    });
  });
  function close(dispatch = false) {
    if (closed) return false;
    closed = true;
    const allowed = dispatch && sink && !sink.destroyed;
    for (const socket of sockets) {
      if (allowed && socket === sink) socket.end(proof(key, 'dispatch'));
      else socket.destroy();
    }
    server.close();
    settle(false);
    return Boolean(allowed);
  }
  await new Promise((resolve, reject) => {
    const failed = () => reject(Error('PREPARATION_CHANNEL_UNAVAILABLE'));
    server.once('error', failed);
    server.listen(address(id), () => {
      server.off('error', failed);
      server.on('error', () => close());
      resolve();
    });
  });
  return { token: `${id}:${key}`, reportReady, close };
}

function awaitRelease(token, digest) {
  const match = /^([0-9a-f-]{36}):([0-9a-f]{64})$/.exec(token);
  if (!match || !/^[0-9a-f]{64}$/.test(digest)) return Promise.resolve(false);
  const [, id, key] = match;
  return new Promise(resolve => {
    const socket = net.createConnection(address(id));
    const owner = proof(key, 'owner'), grant = proof(key, 'dispatch');
    let answer = '', authenticated = false;
    socket.on('data', bytes => {
      answer += bytes.toString('latin1');
      if (!(authenticated ? grant : owner).startsWith(answer)) { socket.destroy(); return; }
      if (!authenticated && answer === owner) {
        authenticated = true;
        answer = '';
        socket.write(digest + proof(key, `preparer:${digest}`));
      }
    });
    socket.once('end', () => resolve(authenticated && answer === grant));
    socket.on('error', () => socket.destroy());
    socket.once('close', () => resolve(false));
  });
}

module.exports = { ENV, REQUEST_DIGEST_ENV, listen, awaitRelease };
