import assert from 'node:assert/strict';
import net from 'node:net';
import { installFixtureTransport } from './fixture-transport.mjs';
let called=0;
const fixture=async()=>{called++;return new Response('fixture');};
const restore=installFixtureTransport(fixture);
try{
 globalThis.fetch=async()=>{throw Error('GLOBAL_OVERRIDE_ESCAPED');};
 assert.equal(globalThis.fetch,fixture);
 assert.equal(await (await fetch('https://fixture.invalid')).text(),'fixture');
 assert.equal(called,1);
 assert.throws(()=>net.connect({host:'fixture.invalid',port:443}),/FIXTURE_EXTERNAL_NETWORK_FORBIDDEN/);
 console.log('PASS persistent external-fetch fixture and independent TCP denial; no remote connection');
}finally{restore();}
