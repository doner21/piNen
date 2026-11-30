import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { persistState, readState } from '../private-state.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT;
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const credential = () => ({ type:'oauth', access:'fixture-access', refresh:'fixture-rotated', accountId:'fixture-account', expires:Date.now()+3600000 });
for (const disconnect of [false, true]) {
  const directory = path.join(root, disconnect ? 'disconnect' : 'close'); fs.mkdirSync(directory);
  const entered = deferred(), release = deferred(), admitted = deferred();
  const servers = [], clients = [], writes = [];
  const createServer = net.createServer, connect = net.createConnection;
  net.createServer = function(...args) { const s = createServer.apply(this,args); s.on('connection', c => servers.push(c)); return s; };
  net.createConnection = function(...args) { const c = connect.apply(this,args); clients.push(c); return c; };
  let service, renewals = 0, logins = 0, progress = 0, committed = 0;
  const operations = [];
  const settle = p => { const result = p.then(value => ({value}), error => ({error})); operations.push(result); return result; };
  try {
    service = await startService({ directory, fixture:true, initialCredential:{...credential(),expires:1},
      observeAdmission: e => { if(e.op === 'private-login') { console.log('stage authenticated-private-enqueued'); admitted.resolve(); } },
      persist(d,s) { writes.push({phase:s.phase,generation:s.generation}); if(s.phase==='ready' && s.generation===2) committed++; persistState(d,s); },
      adapter: { async refresh() { renewals++; entered.resolve(); await release.promise; return credential(); },
        async login(interaction) { logins++; await interaction.prompt({type:'select'}); return credential(); } } });
    const reach = (barrier,result) => Promise.race([barrier.promise,result.then(outcome=>{throw outcome.error ?? Error('request settled before stage');})]);
    const borrow = settle(new SharedLoginClient(directory).borrow()); await reach(entered,borrow);
    console.log('stage renewal-held');
    const login = settle(new SharedLoginClient(directory).privateLogin(() => progress++)); await reach(admitted,login);
    let direct = [];
    if (disconnect) {
      const serverSocket = servers.at(-1);
      const eof = new Promise(resolve => {
        const done = () => { serverSocket.removeListener('end',done); serverSocket.removeListener('close',done); resolve(); };
        serverSocket.once('end',done); serverSocket.once('close',done);
      });
      // Client settlement can legitimately precede server EOF on named pipes.
      // Observe the server's lifecycle itself, not that cross-endpoint ordering.
      clients.at(-1).end(); await eof; console.log('stage queued-private-eof');
    } else {
      direct = [settle(service.login({})),settle(service.logout()),settle(service.status())];
      operations.push(service.close()); console.log('stage close-begun');
      direct.push(settle(service.login({})),settle(service.logout()),settle(service.status()));
    }
    release.resolve();
    const b = await borrow, l = await login;
    await Promise.all(operations);
    assert.equal(b.value.generation,2); assert.ok(l.error,'queued private login must refuse');
    for(const p of direct) assert.equal((await p).error?.code,'UNAVAILABLE');
    assert.equal(renewals,1); assert.equal(committed,1); assert.equal(logins,0); assert.equal(progress,0);
    assert.deepEqual(writes.map(s=>[s.phase,s.generation]),[['ready',1],['intent',1],['ready',2]]);
    await service.close();
    assert.equal(fs.existsSync(path.join(directory,'owner.lock')),false);
    assert.equal(readState(directory).credential.refresh,'fixture-rotated');
    service = await startService({directory,adapter:{refresh(){assert.fail('committed rotation must not be reused');}}});
    assert.equal((await new SharedLoginClient(directory).borrow()).generation,2);
    console.log('PASS queue '+(disconnect?'disconnect':'shutdown')+': exact-once commit, zero login/progress/intent, owner released and restart ready');
  } finally {
    release.resolve();
    // Fixture-owned EOF and barriers release independently of every assertion.
    for(const c of clients) c.end();
    for(const socket of servers) socket.end(()=>socket.destroy());
    await service?.close(); await Promise.allSettled(operations);
    net.createServer = createServer; net.createConnection = connect;
  }
}
