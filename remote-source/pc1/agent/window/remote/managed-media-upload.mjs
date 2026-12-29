import {mediaEndpoint} from './media-endpoint.mjs';
import {mediaBudget,ticks} from './media-time.mjs';
import {mediaPc,mediaRow} from './media-wire.mjs';

const cap=128;
const operations=new Set(['media-open','media-cancel','media-status','media-chunk','media-finish']);

// A window-owned upload endpoint. The IPC link can pause; the pinned project,
// time ceiling and relay's transfer/document binding cannot be replaced.
export function managedMediaUpload({project,live,connected,address,turn,phone,send,screenLabel,screenText,resolveLine,
  clock=ticks}){
  const scopes=new Map();
  let ended=false;
  const valid=scope=>{
    if(ended||scopes.get(scope?.id)!==scope||scope.deadline<=clock()||!live()||!project.current())return false;
    const current=address();
    return current?.g===scope.g&&current.base===scope.base;
  };
  const idle=scope=>valid(scope)&&connected()&&turn()===scope.turn&&phone.canStageMedia();
  const endpoint=mediaEndpoint({project,authority:(scope,direction)=>direction==='up'&&valid(scope),
    // Offset/idle/total calculations are monotonic even when wall time changes.
    now:clock,screenLabel,screenText,resolveLine,canSend:idle,
    submit:({scope,text,reference,onLine,live:committing})=>phone.commitMedia({id:scope.id,text,reference,onLine,
      live:()=>committing()&&valid(scope)&&connected()}),
  });
  async function input(packet,linkLive){
    if(!mediaBudget(packet)||!linkLive()||!connected()||!operations.has(packet.row.t))return false;
    const {row,binding,until}=packet;
    let scope=scopes.get(row.id);
    if(!scope){
      const current=address();
      if(row.t!=='media-open'||scopes.size>=cap||current?.g!==row.g||current.base!==row.base||!live()||!project.current())return false;
      scope={id:row.id,g:row.g,base:row.base,until,binding,turn:turn(),deadline:packet.expiresAt};
      scopes.set(row.id,scope);
    }else if(scope.binding!==binding||scope.until!==until||scope.g!==row.g||scope.base!==row.base)return false;
    scope.deadline=Math.min(scope.deadline,packet.expiresAt);
    if(!valid(scope))return false;
    const response=await endpoint.receive(scope,row);
    // An async result belongs to the request's link. Resume is explicit status
    // on the new link; no mutation or completion is replayed.
    if(!valid(scope)||!linkLive()||!connected())return false;
    const answer=response??(row.t==='media-open'?mediaRow('media-denied',row):null);
    return !!answer&&send(mediaPc(binding,until,answer));
  }
  return Object.freeze({input,idle:()=>endpoint.idle(),dispose(){ended=true;endpoint.dispose();scopes.clear();}});
}
