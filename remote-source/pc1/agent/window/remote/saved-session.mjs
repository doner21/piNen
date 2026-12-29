// Private PC only. A selector comes from the local SDK, never from the phone.
import {closeSync,fstatSync,lstatSync,openSync,readSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {canonicalPath} from './gate.mjs';
import {capability,exact} from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {unusedMetadata,unchangedEmptyInitialization} from './restore-unused.mjs';

export const fingerprint=text=>createHash('sha256').update(text).digest('base64url');
export const selection=b=>fingerprint(JSON.stringify([b.window,b.generation,b.id,b.sessionFile,b.cwd,b.pid,b.started]));
// With an SDK manager also require exactly the selected persisted branch. The
// standalone host independently verifies the same file and leaf before and
// after shutdown. Neither side repairs, opens via the SDK, or writes here.
export function savedHead(row,manager){
  const file=row.sessionFile;
  if(!opaque(row.id)||!file?.endsWith('_'+row.id+'.jsonl')||!canonicalPath(row.cwd,'directory')||!canonicalPath(file,'file'))return null;
  const project=lstatSync(row.cwd,{bigint:true});
  if(!project.isDirectory()||!project.ino)return null;
  const st=lstatSync(file,{bigint:true});
  const same=s=>s.isFile()&&s.nlink===1n&&s.ino!==0n&&['ino','dev','birthtimeNs','ctimeNs','mtimeNs','size'].every(k=>s[k]===st[k]);
  if(!same(st)||st.size<=0n||st.size>33554432n)return null;
  const fd=openSync(file,'r');
  try{
    const data=Buffer.alloc(Number(st.size)+1);
    if(!same(fstatSync(fd,{bigint:true}))||readSync(fd,data)!==data.length-1||!same(fstatSync(fd,{bigint:true}))||
       !same(lstatSync(file,{bigint:true}))||!canonicalPath(file,'file'))return null;
    const bytes=data.subarray(0,-1),text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(!text.endsWith('\n'))return null;
    const lines=text.slice(0,-1).split('\n'),header=JSON.parse(lines.shift());
    if(header.type!=='session'||header.version!==3||header.id!==row.id||header.cwd!==row.cwd||!lines.length)return null;
    const leaf=JSON.parse(lines.at(-1)).id;
    if(typeof leaf!=='string'||!leaf)return null;
    if(manager){
      const entries=manager.getEntries();
      // SDK restores missing thinking metadata by appending to disk. Do not
      // accept a retirement which needs any such repair on the selected branch.
      const branch=manager.getBranch();
      if(manager.getLeafId()!==leaf||entries.length!==lines.length||entries.at(-1)?.id!==leaf||
         !branch.some(e=>e.type==='thinking_level_change')||
         (!unusedMetadata(manager)&&(!branch.some(e=>e.type==='message'&&e.message?.role==='assistant')||
         !manager.buildSessionContext().messages.length)))return null;
      for(let i=0;i<entries.length;i++)if(JSON.stringify(JSON.parse(lines[i]))!==JSON.stringify(entries[i]))return null;
    }
    const after=lstatSync(row.cwd,{bigint:true});
    if(!canonicalPath(row.cwd,'directory')||!['dev','ino','birthtimeNs'].every(k=>after[k]===project[k]))return null;
    return JSON.stringify([leaf,st.dev.toString(),st.ino.toString(),st.ctimeNs.toString(),fingerprint(bytes),
      project.dev.toString(),project.ino.toString(),project.birthtimeNs.toString()]);
  }finally{closeSync(fd);}
}
export function unchanged(row,head){
  const file=savedHead(row);return !!file&&fingerprint(file)===head;
}

// Only the existing authenticated launch channel can supply this private
// descriptor. No fallback to a new session, the latest file, or a label.
export function openSaved(sdk,folder,record){
  const refuse=()=>{throw Error('Saved session unavailable');};
  if(!exact(record,['id','sessionFile','head'])||!opaque(record.id)||!capability(record.head)||
    typeof record.sessionFile!=='string'||record.sessionFile.length>1536)return refuse();
  const row=Object.freeze({cwd:folder,...record});
  if(!unchanged(row,row.head))return refuse();
  const manager=sdk.SessionManager.open(row.sessionFile);
  function check(){
    if(manager.getCwd()!==folder||manager.getSessionId()!==row.id||manager.getSessionFile()!==row.sessionFile)return refuse();
    const head=savedHead(row,manager);
    if(!head||fingerprint(head)!==row.head)return refuse();
  }
  check();
  const empty=unusedMetadata(manager);
  return Object.freeze({manager,check,...(empty?{initialize:unchangedEmptyInitialization(manager,empty,check)}:{})});
}
