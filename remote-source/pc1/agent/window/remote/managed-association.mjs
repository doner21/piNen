// In-process join only. The proved watch owns this relation, not an inventory
// file, project label or cwd. Nothing on disk and no command or signing API.
import {dirname,basename} from 'node:path';
import {lstatSync} from 'node:fs';
import {pinFeature} from './feature-switch.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {id,epoch} from './protocol.mjs';
import {canonicalPath,publisherOrigin} from './gate.mjs';

const watches=new WeakMap(),changes=new WeakMap();
// A notification only asks the registry to resample; it conveys no authority.
export function onWatchChange(manager,beat){
  changes.set(manager,beat);
  return ()=>{if(changes.get(manager)===beat)changes.delete(manager);};
}
function changed(manager){
  const beat=changes.get(manager);
  if(beat)queueMicrotask(()=>{if(changes.get(manager)===beat)beat();});
}
export function observeManagedWatch(local,getSession,check,host,launchLabel){
  try{
    const enabled=pinFeature('lifecycle');
    if(!enabled||typeof getSession!=='function')return;
    const {ctx,binding:b,generation,base,link}=local;
    const manager=ctx.sessionManager,session=getSession();
    if(!session||session.sessionManager!==manager||!opaque(b.session)||!opaque(b.window)||
      b.device!=='pc1'||!id(b.bot)||!publisherOrigin(b.origin)||!opaque(generation)||!epoch(base)||
      !Number.isSafeInteger(link)||link<1||!local.everReady||!local.connected||!local.signRequest)return;
    const file=manager.getSessionFile(),cwd=manager.getCwd();
    if(!file||!cwd||ctx.cwd!==cwd||manager.getSessionId()!==b.session)return;
    const identity=Object.freeze({bot:b.bot,pc:b.device,origin:b.origin,generation,base,link});
    const records=watches.get(manager)??new Set();watches.set(manager,records);
    function current(){
      try{
        return records.has(entry)&&enabled()&&local.connected===true&&local.link===link&&local.generation===generation&&
          local.base===base&&local.binding===b&&getSession()===session&&session.sessionManager===manager&&
          ctx.sessionManager===manager&&ctx.cwd===cwd&&manager.getCwd()===cwd&&manager.getSessionId()===b.session&&
          manager.getSessionFile()===file&&check(local,ctx)===true;
      }catch{return false;}
    }
    function remove(){if(records.delete(entry))changed(manager);if(!records.size&&watches.get(manager)===records)watches.delete(manager);}
    function idle(){
      if(!current()||!host||session.cooperativeReplacementIdle!==true||session.isStreaming!==false||
        !ctx.isIdle()||ctx.hasPendingMessages()!==false||(!host.observesEditor&&ctx.ui.getEditorText()!=='')||
        local.turnActive||local.prompts!==0||local.questionUI||local.pushTurn!==undefined||local.signing||
        local.handoffSelecting||local.handoffPending||local.handoffOptIn||local.handoffWrites||local.handoffOn||
        local.inflight!==0||local.previewInflight!==0||local.pushSending||local.serial!==local.acknowledged||
        local.previewIds.size||!local.child.connected||performance.now()-local.lastAlive>2500||
        local.phone&&(host.observesEditor?local.phone.retirementIdle():local.phone.canStageMedia())!==true||
        [local.attachment,local.mediaUpload,local.mediaExport].some(x=>x&&x.idle()!==true))return null;
      const revision=host.observe(session);
      if(!Array.isArray(revision)||!revision.length||!revision.every(epoch)||!current())return null;
      return JSON.stringify([local.retireEpoch,local.serial,...revision]);
    }
    // A new phone launch has a pinned SDK filename but no file until its
    // first response. Never use the pre-persistence case for retirement.
    const bornEmpty=!lstatSync(file,{throwIfNoEntry:false})&&basename(file).endsWith('_'+b.session+'.jsonl')&&
      canonicalPath(dirname(file),'directory')&&local.phone!=null;
    let persisted=!bornEmpty;
    const entry={identity,current,remove,file,cwd,session:b.session,idle,launchLabel,inspect:valid=>host.inspect(session,valid),
      beforeFirstSave(){
        if(persisted)return false;
        if(lstatSync(file,{throwIfNoEntry:false})){persisted=true;return false;}
        return canonicalPath(dirname(file),'directory');
      },
      display:card=>{if(current())local.capture?.peerCard(card);},
      peerQuiet:()=>current()&&!local.turnActive&&!local.prompts&&!local.questionUI&&!local.handoffSelecting&&!local.handoffPending&&
        !local.handoffOptIn&&!local.handoffWrites&&!local.handoffOn&&local.phone?.canStageMedia()===true&&
        [local.attachment,local.mediaUpload,local.mediaExport].every(x=>!x||x.idle()===true)&&current(),
      commit:(stable,record)=>host.commit?.(session,stable,local.child,record)===true};
    records.add(entry);changed(manager);if(!current()){remove();return;}
    return remove;
  }catch{} // Optional lifecycle has no effect on ordinary publishing.
}

export function peerLabel(manager,row){
  try{if(peerAssociation(manager,row))return [...watches.get(manager)][0].launchLabel;}catch{}
}

// This check grants no ordinary chat transport or lifecycle operation.
export function displayPeer(manager,row,identity,card){
  try{if(identity&&peerAssociation(manager,row)===identity)[...watches.get(manager)][0].display(card);}catch{}
}
export function peerQuiet(manager,row,identity){
  try{return !!identity&&peerAssociation(manager,row)===identity&&[...watches.get(manager)][0].peerQuiet();}catch{return false;}
}

// A snapshot never authorizes shutdown. Re-observe across the asynchronous
// scheduler read, then repeat this entire check on any subsequent commitment.
export async function managedIdle(manager,row,identity,valid,onSchedulerRefusal){
  try{
    const [entry]=watches.get(manager)??[];
    const current=()=>valid()&&!!identity&&managedAssociation(manager,row)===identity&&entry.identity===identity;
    if(!current())return null;
    const before=entry.idle();if(!before)return null;
    const stable=()=>current()&&entry.idle()===before&&current();
    let inspected=false;
    try{inspected=await entry.inspect(stable)===true;}catch{} // Never turn a failed observation into permission.
    if(!inspected){if(stable())onSchedulerRefusal?.();return null;}
    if(!stable())return null;
    return {before,stable,commit:record=>stable()&&entry.commit(stable,record)};
  }catch{return null;}
}

// The SDK may allocate a filename before its first persisted turn. A watch
// alone is insufficient for retirement until there is a saved conversation.
export const managedAssociation=(manager,row)=>association(manager,row,false);
export const peerAssociation=(manager,row)=>association(manager,row,true);
function association(manager,row,peer){
  try{
    const records=watches.get(manager);if(records?.size!==1)return null;
    const [entry]=records;
    if(!entry.current()||row.id!==entry.session||row.sessionFile!==entry.file||row.cwd!==entry.cwd||
      !(peer&&entry.beforeFirstSave()||canonicalPath(entry.file,'file'))||!canonicalPath(entry.cwd,'directory')||!entry.current())return null;
    return entry.identity;
  }catch{return null;}
}
