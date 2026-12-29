import {startOwner} from './protocol.mjs';
import {botGrant} from './bot-routing.mjs';

export const mediaMask=x=>x==='1'?1:x==='2'?2:x==='3'?3:0;
export const mediaBit=kind=>kind==='up'?1:kind==='down'?2:0;
export const enabledMedia=env=>(env.PINEN_ONE_SEND==='1'&&env.PINEN_MEDIA_UPLOAD==='1'?1:0)|(env.PINEN_MEDIA_EXPORT==='1'?2:0);
// The initial publisher handshake precedes Start confirmation. An offer
// describes supported protocol bits only; it grants neither direction.
export function mediaPublisherOffer(env,route){
  return route?.kind==='managed'&&route.pcId&&route.enabled===true&&startOwner(env,route.owner)?enabledMedia(env):0;
}
export function mediaRights(env,route,sub){
  if(!startOwner(env,sub)||route?.kind!=='managed'||!route.pcId||route.enabled!==true||route.confirmed!==true||
    route.owner!==sub||!botGrant(env,route,sub,'send')||!botGrant(env,route,sub,'stop'))return 0;
  return enabledMedia(env);
}
