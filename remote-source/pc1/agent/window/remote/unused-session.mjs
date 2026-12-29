// Retire design fixture only. Call at trusted fresh managed creation, never
// when attaching/re-attaching a watch or selecting an existing session.
import {closeSync,fsyncSync,linkSync,lstatSync,openSync,unlinkSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {dirname} from 'node:path';
import {canonicalPath} from './gate.mjs';
import {savedHead} from './saved-session.mjs';
import {unusedMarker} from './restore-unused.mjs';
import {opaque} from './web/newbot-wire.mjs';

const metadata = new Set(['session_info','model_change','thinking_level_change']);

export function observeUnusedAtCreation(manager) {
  const file=manager.getSessionFile(), cwd=manager.getCwd(), id=manager.getSessionId();
  let live=true;
  const parents=[cwd,typeof file==='string'?dirname(file):null];
  function identity(path){
    if(!path||!canonicalPath(path,'directory'))return null;
    const s=lstatSync(path,{bigint:true});
    if(!s.isDirectory()||!s.ino)return null;
    return [s.dev,s.ino,s.birthtimeNs].join(':');
  }
  let pins;
  try{pins=parents.map(identity);}catch{return null;}
  if(pins.includes(null)||!opaque(id)||!file.endsWith(`_${id}.jsonl`))return null;
  function stillUnused(){
    if(!live)return false;
    try{
      if(manager.getSessionFile()===file&&manager.getCwd()===cwd&&manager.getSessionId()===id&&
         parents.every((p,i)=>identity(p)===pins[i])&&
         lstatSync(file,{throwIfNoEntry:false})===undefined&&
         manager.getEntries().every(e=>metadata.has(e.type)))return true;
    }catch{}
    // A positive observation of use, persistence or identity change never
    // becomes "unused" again, even if a later read sees an absent file.
    live=false;
    return false;
  }
  return stillUnused()?stillUnused:null;
}

// Called at bootstrap creation in the integration design, before any project
// input runs. The returned closure runs once, after SDK startup adds metadata.
// BOOTSTRAP COPY ONLY. The final path is never overwritten, even between
// the final observation and publication. No chat or fake assistant entry.
export function prepareUnusedCheckpoint(manager){
  const unused=observeUnusedAtCreation(manager);
  if(!unused||!manager.isPersisted())return null;
  const row={id:manager.getSessionId(),cwd:manager.getCwd(),sessionFile:manager.getSessionFile()};
  let used=false;
  return function checkpoint(){
    if(used||!unused())return null;
    used=true;
    const header=manager.getHeader(),entries=manager.getEntries();
    const {model,thinkingLevel,messages}=manager.buildSessionContext();
    if(header?.type!=='session'||header.version!==3||header.id!==row.id||header.cwd!==row.cwd||header.parentSession||
       messages.length||!model?.provider||!model?.modelId||!entries.some(e=>e.type==='thinking_level_change'&&e.thinkingLevel===thinkingLevel)||
       !entries.length||manager.getLeafId()!==entries.at(-1).id)return null;
    const marker={type:'custom',id:randomUUID(),parentId:manager.getLeafId(),timestamp:new Date().toISOString(),customType:unusedMarker,data:true};
    const bytes=Buffer.from([header,...entries,marker].map(x=>JSON.stringify(x)).join('\n')+'\n','utf8');
    if(bytes.length>65536)return null;
    const tmp=row.sessionFile+'.'+randomUUID()+'.tmp';
    let fd,owned=false;
    try{
      fd=openSync(tmp,'wx',0o600);owned=true;
      writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;
      if(!unused())return null;
      linkSync(tmp,row.sessionFile);
    }finally{
      if(fd!==undefined)closeSync(fd);
      if(owned)unlinkSync(tmp);
    }
    const head=savedHead(row);
    if(!head)throw Error('Empty checkpoint unavailable');
    // This is the original manager and exact path; public SDK loading marks
    // the file persisted, so the first real turn appends instead of creating.
    manager.setSessionFile(row.sessionFile);
    if(savedHead(row,manager)!==head)throw Error('Empty checkpoint changed');
    return head;
  };
}
