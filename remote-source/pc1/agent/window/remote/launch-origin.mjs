// Private presentation receipt, not a watch, lease or saved-session grant.
// The existing per-owner PC namespace authenticates the original assignment.
import fs from 'node:fs';
import {join} from 'node:path';
import {id} from './protocol.mjs';
import {opaque} from './web/newbot-wire.mjs';
import {canonicalPath} from './gate.mjs';
const store=join(import.meta.dirname,'windows-v1');
export const sdkName=(name,session)=>opaque(session)&&typeof name==='string'&&
  /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z_/.test(name)&&name.slice(25)===session+'.jsonl';
export function origins(mac,enabled){
  const digest=b=>mac('pinen-origin-index-v1',b.id,b.sessionFile,b.cwd);
  const file=k=>join(store,'.'+k+'.origin');
  const text=(k,bot)=>JSON.stringify([bot,mac('pinen-origin-label-v1',k,bot)])+'\n';
  const stat=p=>fs.lstatSync(p,{bigint:true,throwIfNoEntry:false});
  return {
    record({bot,session,directory,cwd,name}){
      try{
        if(!enabled()||!id(bot)||!sdkName(name,session)||!canonicalPath(directory,'directory')||
           !canonicalPath(cwd,'directory')||!canonicalPath(store,'directory'))return false;
        // The first manager allocates its name before it flushes a turn.
        const k=digest({id:session,sessionFile:join(directory,'sessions',name),cwd});
        fs.writeFileSync(file(k),text(k,bot),{flag:'wx',mode:0o600});return true;
      }catch{return false;}
    },
    lookup(b){
      try{
        if(!enabled()||!b.sessionFile||!opaque(b.id))return;
        const k=digest(b),path=file(k),s=stat(path);
        if(!s?.isFile()||s.nlink!==1n||s.size<1n||s.size>160n||!canonicalPath(path,'file'))return;
        const stable=x=>x?.isFile()&&x.dev===s.dev&&x.ino===s.ino&&s.ino!==0n&&x.nlink===1n&&x.size===s.size&&x.ctimeNs===s.ctimeNs;
        const fd=fs.openSync(path,'r'),buf=Buffer.alloc(Number(s.size)+1);
        try{
          if(!stable(fs.fstatSync(fd,{bigint:true}))||fs.readSync(fd,buf)!==buf.length-1||!stable(stat(path)))return;
        }finally{fs.closeSync(fd);}
        const raw=buf.toString('utf8',0,buf.length-1),[bot]=JSON.parse(raw);
        if(id(bot)&&text(k,bot)===raw&&canonicalPath(b.sessionFile,'file')&&stat(b.sessionFile)?.nlink===1n&&
           canonicalPath(b.cwd,'directory')&&enabled())return bot;
      }catch{} // Missing or ambiguous metadata leaves the two rows separate.
    }
  };
}
