import {ATTACH_MS,attachmentFrame,attachmentReply,readTextAttachment,sameAttachment} from './attachment-wire.mjs';

export function attachmentDraft({current,screen,send,onChange,read=readTextAttachment,clock=()=>performance.now(),photo=false,onSaved=()=>false}) {
  let picked,pending,reading,offered;
  let status='empty',lastScope=current();
  const view=()=>({status,available:offered===true,bytes:picked?.bytes,w:picked?.w,h:picked?.h,jpeg:picked?.jpeg,
    canOffer:offered===true && !!picked && !reading && !pending,busy:!!(pending || reading || picked),pending:!!pending});
  function show(value){status=value;onChange(view());}
  function clear(value='empty'){
    if(pending) clearTimeout(pending.timer);
    picked=pending=reading=undefined;
    show(value);
  }
  function sync(){
    const scope=current();
    if(scope!==lastScope){lastScope=scope;offered=false;clear();}
    return scope;
  }
  function write(scope,row){
    if(scope!==current() || !attachmentFrame(row)) return false;
    try {return send(scope,row)===true;} catch {return false;}
  }
  return {
    oneAvailable(scope){if(photo&&scope&&scope===sync()){offered=true;onChange(view());}},
    async pick(file,onUnsupported){
      const scope=sync();
      if(!scope || !offered || pending) return;
      const token=reading={scope};show('reading');
      let data;
      try{
        data=await read(file,()=>reading===token&&sync()===scope,onUnsupported);
        if(reading!==token || sync()!==scope) return;
        if(data && !photo && await screen(data.text)!==true) data=null;
      }catch{data=null;}
      if(reading!==token || sync()!==scope) return;
      reading=undefined;
      if(data)picked=data;
      show(data?'draft':'invalid');return !!data;
    },
    offer(){
      const scope=sync();
      if(!scope || !view().canOffer) return false;
      const req=attachmentReply('attachment-request',{...scope,id:crypto.randomUUID(),photo});
      const row=pending={scope,req,data:picked,until:clock()+ATTACH_MS,phase:'arm'};
      picked=undefined;
      row.timer=setTimeout(()=>{if(pending===row)clear('unconfirmed');},ATTACH_MS);
      if(!write(scope,req)){clear('unconfirmed');return false;}
      show('waiting');return true;
    },
    frame(scope,msg){
      if(!scope || sync()!==scope || !attachmentFrame(msg) || msg.g!==scope.g || msg.base!==scope.base || (msg.photo===true)!==photo) return false;
      if(msg.t==='attachment-available'){offered=true;onChange(view());return true;}
      const row=pending;
      if(!row || !sameAttachment(row.req,msg))return false;
      if(clock()>=row.until){clear('unconfirmed');return false;}
      if(msg.t==='attachment-armed' && row.phase==='arm'){
        row.phase='offer';
        if(!write(scope,{...attachmentReply('attachment-offer',msg),key:msg.key,bytes:row.data.bytes,sha:row.data.sha})){
          clear('unconfirmed');return false;
        }
        return true;
      }
      if(msg.t==='attachment-ready' && row.phase==='offer'){
        row.phase='body';
        const {text,jpeg}=row.data;row.data=undefined;
        if(!write(scope,{...attachmentReply('attachment-body',msg),...(photo?{jpeg}:{text})})){clear('unconfirmed');return false;}
        show('sending');return true;
      }
      if(msg.t==='attachment-result' && (row.phase==='body' || !msg.accepted)){
        const accepted=msg.accepted;
        const filed=accepted&&photo?onSaved(scope,msg.file):false;
        clear(accepted?(photo?(filed?'filed':'filed-manual'):'received'):(msg.reason==='folder-full'?'folder-full':'refused'));return true;
      }
      return false;
    },
    changed:sync,
    remove(){if(!pending)clear();},
    close(){offered=false;clear();},
    snapshot:view,
  };
}
