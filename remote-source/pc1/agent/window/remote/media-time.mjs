import {MEDIA_PC_FRAME,MEDIA_TOTAL_MS,mediaPcFrame} from './media-wire.mjs';

// The proved socket is the only source of a relay budget. Stamp it locally
// before crossing IPC. hrtime is the same system counter in both processes.
export const ticks=()=>Number(process.hrtime.bigint()/1000000n);
const duration=ms=>Number.isSafeInteger(ms)&&ms>0&&ms<=MEDIA_TOTAL_MS;
export function receiveMedia(raw){
  const received=ticks();
  if(typeof raw!=='string'||raw.length>MEDIA_PC_FRAME||!raw.startsWith('{"t":"media-pc",'))return null;
  try{
    const {remainingMs,...packet}=JSON.parse(raw);
    if(!duration(remainingMs)||!mediaPcFrame(packet))return null;
    return {...packet,expiresAt:received+remainingMs};
  }catch{return null;}
}
export function mediaBudget(input){
  if(!input)return 0;
  const {expiresAt,...packet}=input;
  if(!Number.isSafeInteger(expiresAt)||!mediaPcFrame(packet))return 0;
  const left=expiresAt-ticks();return duration(left)?left:0;
}
