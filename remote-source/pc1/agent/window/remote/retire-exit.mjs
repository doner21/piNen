import {types} from 'node:util';

// Inspect data properties only. Don't evaluate a getter or a proxy trap on
// behalf of an optional observation, including on the default editor.
function descriptor(object,key){
  for(let o=object;o;o=Object.getPrototypeOf(o)){
    if(types.isProxy(o))return;
    const d=Object.getOwnPropertyDescriptor(o,key);
    if(d)return d;
  }
}

// The normal SDK shutdown owns terminal teardown and process exit. An
// admission, disconnection or session_shutdown event alone is not proof.
export function retirementExit(getSession){
  let requested,disposed=false;
  // Retire-only projection. Never modify the SDK counters or replace host
  // admission. Capture the SDK getter before the UI is handed to extensions.
  const reads=new WeakMap();
  function attach(mode){
    const key='createExtensionUIContext',factory=descriptor(mode,key);
    if(!factory?.writable||typeof factory.value!=='function'||!Object.isExtensible(mode))return;
    const create=factory.value,host=mode.hostOperations,editor=mode.defaultEditor;
    if(!host||!editor||mode.editor!==editor)return;
    const getText=descriptor(editor,'getText')?.value,getExpandedText=descriptor(editor,'getExpandedText')?.value;
    if(typeof getText!=='function'||typeof getExpandedText!=='function')return;
    const sdkPrototype=Object.getPrototypeOf(editor);
    function knownEditor(e){
      if(e===editor)return true;
      // The pinned /window extension subclasses the SDK editor, overriding
      // handleInput only. An unqualified factory makes host.idle false. Even
      // on an idle host, reject shadowed readers without evaluating them.
      if(!e||types.isProxy(e)||!sdkPrototype||sdkPrototype===Object.prototype)return false;
      const p=Object.getPrototypeOf(e);
      return !!p&&!types.isProxy(p)&&Object.getPrototypeOf(p)===sdkPrototype&&
        Object.getPrototypeOf(editor)===sdkPrototype&&!Object.hasOwn(editor,'getText')&&!Object.hasOwn(editor,'getExpandedText')&&
        Object.hasOwn(p,'handleInput')&&!Object.hasOwn(p,'getText')&&!Object.hasOwn(p,'getExpandedText')&&
        !Object.hasOwn(e,'getText')&&!Object.hasOwn(e,'getExpandedText');
    }
    function observedContext(...args){
      const ui=create.apply(this,args);
      if(this!==mode||!ui||types.isProxy(ui))return ui;
      const getter=Object.getOwnPropertyDescriptor(ui,'getEditorText');
      if(!getter?.writable||typeof getter.value!=='function')return ui;
      const read=getter.value,session=mode.session;
      function observedRead(...args){
        // Only a synchronous, successful empty read using the original editor
        // methods on the same open session can earn an offset. Nested work,
        // stale contexts, errors and different SDK accounting earn nothing.
        let before;
        function sample(){
          const e=mode.editor;
          if(mode.defaultEditor!==editor||mode.hostOperations!==host)return;
          const h=host.observe();
          if(h.idle!==true||!knownEditor(e))return;
          const b=session.cooperativeReplacementBoundary;
          if(!b||b.mode!=='open'||b.pending!==0||mode.session!==session||getSession()!==session||
             descriptor(editor,'getText')?.value!==getText||descriptor(editor,'getExpandedText')?.value!==getExpandedText)return;
          if([b.inputRevision,h.revision,b.revision].every(Number.isSafeInteger))
            return {b,e,input:b.inputRevision,host:h.revision,boundary:b.revision};
        }
        try{if(!args.length)before=sample();}catch{}
        const result=read.apply(this,args);
        if(before&&result==='')try{
          const after=sample();
          if(after&&after.b===before.b&&after.e===before.e&&after.input===before.input&&
             after.host-before.host===2&&after.boundary-before.boundary===2){
            reads.set(after.b,(reads.get(after.b)??0)+2);
          }
        }catch{}
        return result;
      }
      try{Object.defineProperty(ui,'getEditorText',{value:observedRead});}catch{}
      return ui;
    }
    // Single final write on an ordinary object. No setters, no partial install.
    const own=Object.getOwnPropertyDescriptor(mode,key);
    Object.defineProperty(mode,key,own?{value:observedContext}:
      {value:observedContext,writable:true,configurable:true});
  }
  function revisions(host,scheduler,boundary){
    const offset=reads.get(boundary)??0;
    return [host.revision-offset,scheduler.revision,boundary.revision-offset];
  }
  function commit(session,stable,worker,record){
    if(requested||disposed||typeof record!=='function'||!worker?.connected||
       worker.exitCode!=null||worker.signalCode!=null||getSession()!==session)return false;
    const ctx=session.extensionRunner.createContext();
    if(ctx.sessionManager!==session.sessionManager||typeof ctx.shutdown!=='function'||!stable())return false;
    // No await from the last local observation through the SDK shutdown call.
    requested={worker,record};
    try{ctx.shutdown();return true;}
    catch{requested.record=null;return false;}
  }
  async function afterDispose(){
    if(disposed)return;
    disposed=true;
    if(!requested?.record)return;
    const {worker,record}=requested;
    const clean=()=>worker.exitCode===0&&!worker.signalCode&&!worker.connected;
    if(worker.exitCode==null&&!worker.signalCode)await new Promise(resolve=>{
      const finish=()=>{clearTimeout(timer);worker.removeListener('exit',finish);resolve();};
      const timer=setTimeout(finish,1200);worker.once('exit',finish);
    });
    if(clean())process.once('exit',code=>{
      try{if(code===0&&clean())record();}catch{} // Inconclusive, never infer closure.
    });
  }
  return {commit,afterDispose,attach,revisions};
}
