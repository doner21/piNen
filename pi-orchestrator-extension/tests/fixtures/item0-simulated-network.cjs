'use strict';
// SIMULATED transport only. Install before importing the physically owned SDK.
// No finished assistant/diagnostic/tool events are manufactured here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
function deny() { throw Error('ITEM0_REAL_NETWORK_DENIED'); }
function denyNetwork() {
  globalThis.fetch = deny;
  for (const [module, names] of Object.entries({ 'node:http':['request','get'], 'node:https':['request','get'], 'node:tls':['connect'], 'node:dns':['lookup','resolve'], 'node:net':['connect','createConnection'] })) {
    const api = require(module); for (const name of names) api[name] = deny;
  }
  const socket = require('node:net').Socket.prototype, original = socket.connect;
  socket.connect = function(...args) {
    // Production ownership uses a named-pipe server, not outbound sockets.
    if (typeof args[0] === 'string' && args[0].startsWith('\\\\.\\pipe\\')) return original.apply(this,args);
    return deny();
  };
}
function install({ fail, input, record, finalText = 'SIMULATED transport completion; not an independent model verdict.' }) {
  denyNetwork();
  let calls = 0, reads = 0, sockets = 0, closed = 0;
  const save = () => fs.writeFileSync(record, JSON.stringify({ traffic:'SIMULATED',calls,reads,sockets,closed }));
  class SimulatedWebSocket {
    constructor(url) {
      assert.equal(String(url), 'wss://chatgpt.com/backend-api/codex/responses');
      this.listeners = new Map(); this.readyState = 0; sockets++; save();
      queueMicrotask(() => { this.readyState=1; this.emit('open',{}); });
    }
    addEventListener(name, fn) { const list=this.listeners.get(name)||[]; list.push(fn);this.listeners.set(name,list); }
    removeEventListener(name, fn) { this.listeners.set(name,(this.listeners.get(name)||[]).filter(x=>x!==fn)); }
    emit(name, event) { for(const fn of [...(this.listeners.get(name)||[])]) fn(event); }
    event(value) { this.emit('message',{data:JSON.stringify(value)}); }
    send(text) {
      const body=JSON.parse(text); calls++;
      assert.equal(body.model,'gpt-6-astra'); assert.equal(body.reasoning.effort,'high');
      assert.ok(body.tools.some(t=>t.name==='read'));
      save();
      queueMicrotask(() => {
        this.event({type:'response.created',response:{id:'resp_simulated_'+calls}});
        if (calls===1) {
          const item={type:'function_call',id:'fc_simulated_read',call_id:'call_simulated_read',name:'read',arguments:JSON.stringify({path:input})};
          this.event({type:'response.output_item.added',output_index:0,item:{...item,arguments:''}});
          this.event({type:'response.function_call_arguments.done',output_index:0,item_id:item.id,arguments:item.arguments});
          this.event({type:'response.output_item.done',output_index:0,item});
          this.event({type:'response.completed',response:{id:'resp_simulated_1',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}});
        } else {
          // A second request may be issued only after the SDK has executed read.
          assert.equal(reads,1,'genuine tool end must precede the injected error');
          assert.ok(JSON.stringify(body).includes('ITEM0_SAFE_SENTINEL'));
          if(fail) this.emit('error',{error:Object.assign(new Error('SIMULATED transport reset'),{code:'ECONNRESET'})});
          else {
            const item={type:'message',id:'msg_simulated',role:'assistant',status:'completed',content:[{type:'output_text',text:finalText,annotations:[]}]};
            this.event({type:'response.output_item.added',output_index:0,item:{...item,content:[]}});
            this.event({type:'response.content_part.added',output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}});
            this.event({type:'response.output_text.delta',item_id:item.id,content_index:0,delta:item.content[0].text});
            this.event({type:'response.output_item.done',output_index:0,item});
            this.event({type:'response.completed',response:{id:'resp_simulated_2',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}});
          }
        }
      });
    }
    close() { if(this.readyState===3)return;this.readyState=3;closed++;save(); }
  }
  globalThis.WebSocket=SimulatedWebSocket;
  return { toolEnd(event) { if(event.type==='tool_execution_end') { assert.equal(event.toolName,'read');assert.ok(!event.isError);assert.ok(JSON.stringify(event.result).includes('ITEM0_SAFE_SENTINEL'));reads++;save(); } }, stats:()=>({calls,reads,sockets,closed}) };
}
module.exports={denyNetwork,install};
