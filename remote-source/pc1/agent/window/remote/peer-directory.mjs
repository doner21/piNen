import {lstatSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chatTarget} from './window-chat-local.mjs';
import {peerFolder} from './window-classes.mjs';
import {profile} from './peer-wire.mjs';
import {canonicalPath} from './gate.mjs';
export const hint=b=>fileURLToPath(new URL('./windows-v1/'+chatTarget(b)+'.peer',import.meta.url));
function ready(b){try{const f=hint(b),st=lstatSync(f);return st.size===3&&st.nlink===1&&canonicalPath(f,'file')&&readFileSync(f,'utf8')==='on\n';}catch{return false;}}
export function directory({load,guard,project,pc,probe,mac,identity,observation,recent}){
  const eligible=b=>b.chat===true&&!b.watch||pc==='pc1'&&!b.chat&&!!b.watch;
  function info(b,all){
    if(!eligible(b)||!b.tick||!b.sessionFile||!b.model||!['idle','working','waiting'].includes(b.state)||!recent(b)||
       !ready(b)||!peerFolder(pc,b.cwd)||all.some(r=>r!==b&&r.state!=='closed'&&(r.id===b.id||r.sessionFile.toLowerCase()===b.sessionFile.toLowerCase()||b.watch&&r.watch?.bot===b.watch.bot)))return;
    const row=project(b,b.state);if(!row.chat&&!b.watch||row.type!=='window')return;
    const entry={key:mac('peer-seat-v1',pc,b.cwd,b.sessionFile,b.id),target:chatTarget(b),name:row.name};
    if(profile(entry))return entry;
  }
  return {
    async peers(){
      guard();const before=load(true).filter(b=>eligible(b)&&b.tick&&b.state!=='closed'&&ready(b));
      if(before.length>1000)return null;
      const known=new Set(before.map(identity)),births=before.length?await probe([...new Set(before.map(b=>b.pid))]):new Map();
      guard();const all=load(true),rows=[];
      for(const b of all)if(known.has(identity(b))&&['idle','working','waiting'].includes(observation(b,births))){const item=info(b,all);if(item)rows.push(item);}
      guard();return rows;
    },
    peerSeat(bot){
      guard();const all=load(true),matches=all.filter(b=>eligible(b)&&chatTarget(b)===bot.target);
      if(matches.length!==1)return;
      const row=matches[0],item=info(row,all);guard();if(item&&item.name===bot.name&&item.key===bot.key)return row;
    }
  };
}
