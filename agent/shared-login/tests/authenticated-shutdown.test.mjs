import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { endpoint, frames, send, seal, open, randomBytes, PROVIDER } from '../protocol.mjs';
import { readState } from '../private-state.mjs';
import { oauthFixture, deferred } from './interaction-fixture.mjs';
const root=process.env.SHARED_LOGIN_TEST_ROOT,directory=path.join(root,'service');fs.mkdirSync(directory);
const fixture=await oauthFixture(path.join(root,'sdk'));
const servers=[],createServer=net.createServer;
net.createServer=function(...args){const server=createServer.apply(this,args);server.on('connection',s=>servers.push(s));return server;};
let service,loginResult,shutdownResult,renewals=0;
const shutdownAdmitted=deferred(),link=deferred();
const malformed = client => new Promise((resolve,reject)=>{
  const socket=net.createConnection(endpoint(directory));let challenge,settled=false,parser;
  const done=(error,value)=>{if(settled)return;settled=true;parser?.stop();socket.destroy();error?reject(error):resolve(value);};
  socket.on('error',e=>done(e));socket.on('close',()=>{if(!settled)done(Error('unexpected close'));});
  parser=frames(socket,frame=>{if(!challenge){challenge=frame.challenge;send(socket,seal(client.key,{op:'shutdown',providerId:PROVIDER,minimum:0,generation:0,extra:true},'request:'+challenge));}
    else done(null,open(client.key,frame,'response:'+challenge));},()=>done(Error('bad frame')));
});
try {
  service=await startService({directory,adapter:{...fixture.adapter,refresh(){renewals++;assert.fail('no competing renewal');}},observeAdmission:e=>{if(e.op==='shutdown')shutdownAdmitted.resolve();}});
  const client=new SharedLoginClient(directory),wrong=new SharedLoginClient(directory);wrong.key=randomBytes(32);
  await assert.rejects(wrong.request('shutdown'),/UNAUTHORIZED|UNAVAILABLE/);
  assert.equal((await client.status()).phase,'logged-out');
  assert.equal((await malformed(client)).error.code,'MALFORMED');
  assert.equal((await client.status()).phase,'logged-out');
  const future=new SharedLoginClient(directory);future.generation=99;
  await assert.rejects(future.request('shutdown'),/CONFLICT/);
  assert.equal((await client.status()).phase,'logged-out');
  assert.equal(fixture.servers.length,0,'rejected input has no OAuth side effects');
  const owner=fs.readFileSync(path.join(directory,'owner.lock'),'utf8');
  loginResult=new SharedLoginClient(directory).privateLogin(()=>{console.log('stage private-auth-url-delivered');link.resolve();}).then(value=>({value}),error=>({error}));
  const reach = (barrier,result) => Promise.race([barrier.promise,result.then(outcome=>{throw outcome.error ?? Error('request settled before stage');})]);
  await reach(link,loginResult); assert.equal(fs.readFileSync(path.join(directory,'owner.lock'),'utf8'),owner);
  console.log('stage actual-private-interaction-waiting');
  shutdownResult=new SharedLoginClient(directory).request('shutdown').then(value=>({value}),error=>({error}));
  await reach(shutdownAdmitted,shutdownResult);console.log('stage authenticated-shutdown-admitted');
  // Deterministic microtask observation: closure admission must refuse now,
  // rather than queue this probe behind the interaction it needs to cancel.
  let refusal;const probe=service.status().then(()=>{refusal='accepted';},e=>{refusal=e.code;});
  await Promise.resolve();await Promise.resolve();assert.equal(refusal,'UNAVAILABLE');await probe;
  const shutdown=await shutdownResult,login=await loginResult;
  assert.ok(shutdown.value,'shutdown response settles without awaiting itself');assert.ok(login.error,'private login must be cancelled without a browser callback');
  await service.close();assert.ok(fixture.servers.every(s=>s.closed));assert.equal(renewals,0);
  assert.equal(fs.existsSync(path.join(directory,'owner.lock')),false);
  assert.equal(readState(directory).phase,'uncertain');
  service=await startService({directory,adapter:{refresh(){assert.fail('uncertain login must never reuse old material');}}});
  await assert.rejects(new SharedLoginClient(directory).borrow(),/RELOGIN/);
  console.log('PASS authenticated shutdown: real client/protocol/pinned OAuth, no browser completion, both responses/server/owner settle, restart failclosed; malformed and unauthenticated input inert');
} finally {
  // Purpose-owned cooperative release, independent of assertions or shutdown.
  // In particular this closes the SERVER endpoint, not only an allowHalfOpen client.
  for(const socket of servers) socket.end(()=>socket.destroy());
  await service?.close();await Promise.allSettled([loginResult,shutdownResult].filter(Boolean));
  net.createServer=createServer;fixture.dispose();
}
