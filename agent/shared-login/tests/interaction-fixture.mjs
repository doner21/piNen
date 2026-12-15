import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { prepareGraphs } from './graphs.mjs';
import { codexAdapter } from '../provider.mjs';
import { installFixtureTransport } from './fixture-transport.mjs';
export const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise,resolve}; };

// Only the callback transport and external fetch are replaced. The production
// adapter verifies the finite install hash and executes its original OAuth graph.
export async function oauthFixture(root) {
  const fixture = { servers:[], holdListen:false, listening:deferred(), fetch:null };
  globalThis.fixtureInteractionHTTP = {
    createServer(handler) {
      const server = new EventEmitter(); server.handler=handler; server.closed=false;
      server.listen = (port,host,ready) => {
        assert.equal(port,1455); assert.equal(host,'127.0.0.1');
        server.ready=()=>{if(server.started||server.closed)return;server.started=true;ready();}; fixture.listening.resolve(server);
        if(!fixture.holdListen) queueMicrotask(()=>server.ready());
        return server;
      };
      server.close = callback => { server.closed=true; queueMicrotask(()=>callback?.()); return server; };
      fixture.servers.push(server); return server;
    }
  };
  const hooks=registerHooks({load(url,ctx,next){if(url==='node:http')return {format:'module',shortCircuit:true,source:'export const createServer = (...args) => globalThis.fixtureInteractionHTTP.createServer(...args);'};return next(url,ctx);}});
  const restore=installFixtureTransport((...args)=>{if(!fixture.fetch)throw Error('FIXTURE_EXTERNAL_NETWORK_FORBIDDEN');return fixture.fetch(...args);});
  try {
    const graphs=await prepareGraphs(root); fixture.adapter=await codexAdapter(graphs.root);
    await import('node:http'); await import('node:crypto');
  } catch(error) { hooks.deregister();restore();delete globalThis.fixtureInteractionHTTP;throw error; }
  fixture.callback = link => {
    const state = new URL(link).searchParams.get('state');
    const res={statusCode:0,setHeader(){},end(){}};
    fixture.servers.at(-1).handler({url:'/auth/callback?state='+state+'&code=fixture-code'},res);
    assert.equal(res.statusCode,200);
  };
  // Independent external-transport release for assertion failure. This never
  // substitutes the adapter or satisfies an assertion: product cleanup is
  // checked BEFORE teardown. No test can strand a held listener/fetch barrier.
  fixture.release = () => {
    fixture.cleaning=true;
    fixture.cancelNetwork?.();
    for(const server of fixture.servers) server.ready?.();
    if(fixture.lastLink && fixture.servers.some(server=>!server.closed)) fixture.callback(fixture.lastLink);
  };
  fixture.dispose = () => { for(const server of fixture.servers) if(!server.closed)server.close(); hooks.deregister();restore();delete globalThis.fixtureInteractionHTTP; };
  return fixture;
}
