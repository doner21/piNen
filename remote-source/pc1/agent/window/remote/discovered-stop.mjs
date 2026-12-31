import {randomUUID} from 'node:crypto';

// Belongs to one selected window registration. A chat snapshot/revision is not
// a running-turn identity. The caller supplies the actual local turn counter.
const maxAge=7500;
export function discoveredStop({turn,signal,abort,now}){
 let ordinal=0,grant=null,spent=null;
 function sample(){
  const current=turn();
  if(current!==ordinal){ordinal=current;grant=null;spent=null;}
  const run=Number.isSafeInteger(current)&&current>0&&signal();
  if(!run||run.aborted||grant&&grant.run!==run)grant=null;
  return run&&!run.aborted?run:null;
 }
 function probe(deadline){
  const run=sample();if(!run||spent)return null;
  const at=now();
  if(!Number.isSafeInteger(deadline)||deadline<=at)return null;
  // Preserve a still-current grant across normal read refreshes. Never extend
  // its lease implicitly. Each Stop also needs its own fresh signed request.
  if(!grant||grant.until<=at)grant={id:randomUUID(),run,until:Math.min(at+maxAge,deadline)};
  return {id:grant.id,ms:Math.min(grant.until,deadline)-at};
 }
 function request(id,active){
  if(!active()||!sample())return 'refused';
  if(spent===id)return 'unknown';
  if(!grant||grant.id!==id||grant.until<=now()||!active())return 'refused';
  spent=id;grant=null;
  try{abort();return 'requested';}catch{return 'unknown';}
 }
 return {probe,request};
}
