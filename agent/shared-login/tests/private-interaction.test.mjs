import path from 'node:path';
import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners } from 'node:events';
import { privateServiceInteraction } from '../provider.mjs';
import { oauthFixture, deferred } from './interaction-fixture.mjs';
const fixture = await oauthFixture(path.join(process.env.SHARED_LOGIN_TEST_ROOT,'sdk'));
try {
  for(const phase of ['before-select','listener-setup','notify-failure','notify-disconnect','prompt-end','prompt-close','network']) {
    const socket = new EventEmitter(); socket.destroyed=false; socket.readableEnded=false;
    const stage=deferred(), fetchEntry=deferred(); const before=fixture.servers.length;
    fixture.holdListen=phase==='listener-setup'; fixture.listening=deferred();
    fixture.cleaning=false;fixture.lastLink=undefined;fixture.cancelNetwork=undefined;
    let prompts=0, pendingPrompts=0, networkAborted=false, login, result;
    const interaction=privateServiceInteraction(socket,link=>{
      fixture.lastLink=link;
      if(fixture.cleaning){fixture.callback(link);return;}
      if(phase==='notify-failure') throw Error('fixture private presentation refused');
      if(phase==='notify-disconnect') {socket.emit('end');assert.equal(interaction.signal.aborted,true);}
      if(phase==='network') fixture.callback(link);
    });
    const prompt=interaction.prompt;
    interaction.prompt=async spec=>{if(spec.type==='manual_code'){prompts++;pendingPrompts++;stage.resolve();}
      try{return await prompt(spec);}finally{if(spec.type==='manual_code')pendingPrompts--;}};
    fixture.fetch=(_url,init)=>{
      assert.equal(String(_url),'https://auth.openai.com/oauth/token');
      assert.equal(init.body.get('grant_type'),'authorization_code');
      fetchEntry.resolve();
      if(fixture.cleaning) return Promise.reject(Error('fixture transport cleanup'));
      return new Promise((_,reject)=>{
        const cancel=()=>{networkAborted=true;reject(Error('fixture transport cancelled'));};
        fixture.cancelNetwork=()=>{init.signal.removeEventListener('abort',cancel);reject(Error('fixture transport cleanup'));};
        init.signal.addEventListener('abort',cancel,{once:true});if(init.signal.aborted)cancel();
      });
    };
    try {
      if(phase==='before-select') { socket.readableEnded=true; socket.emit('end'); assert.equal(interaction.signal.aborted,true); }
      login=fixture.adapter.login(interaction); result=login.then(()=>({ok:true}),error=>({error}));
      const reach = barrier => Promise.race([barrier.promise,result.then(outcome=>{throw outcome.error ?? Error('login settled before stage');})]);
      if(phase==='listener-setup') {await reach(fixture.listening); console.log('stage callback-setup-held');socket.emit('end');assert.equal(interaction.signal.aborted,true);}
      if(phase==='prompt-end'||phase==='prompt-close') {await reach(stage);console.log('stage manual-prompt-pending');socket.emit(phase==='prompt-end'?'end':'close');assert.equal(interaction.signal.aborted,true);}
      if(phase==='network') {
        await reach(fetchEntry);
        assert.equal(pendingPrompts,1,'request scope must retain the pending prompt during token exchange');
        assert.equal(fixture.servers.at(-1).closed,false,'token exchange must remain inside callback cleanup scope');
        console.log('stage token-network-pending');socket.emit('end');assert.equal(interaction.signal.aborted,true);
      }
      const outcome=await result;assert.ok(outcome.error,'login must refuse after private disconnect/presentation failure');
      assert.equal(pendingPrompts,0,'all prompt promises must settle');
      if(phase==='before-select')assert.equal(fixture.servers.length,before);
      else assert.ok(fixture.servers.slice(before).every(s=>s.closed),'callback listener must close before login settles');
      if(phase==='network')assert.equal(networkAborted,true);
      if(phase==='notify-disconnect')assert.equal(prompts,0,'no prompt starts after notification cancellation');
      assert.equal(getEventListeners(interaction.signal,'abort').length,0,'OAuth and prompt listeners must be detached');
      console.log('PASS actual pinned OAuth private cancellation '+phase);
    } finally {
      fixture.release();socket.emit('end');socket.emit('close');interaction.dispose?.();
      await result;
      for(const server of fixture.servers.slice(before))if(!server.closed)server.close();
      assert.equal(socket.listenerCount('end'),0);assert.equal(socket.listenerCount('close'),0);
    }
  }
} finally {fixture.dispose();}
