import {createHash} from 'node:crypto';
import {opaque,botName} from './web/newbot-wire.mjs';
import {redact} from './redact.mjs';
export function discoveryName({nonce,label},type='window'){
  if(!opaque(nonce)||typeof label!=='string'||!label||label.length>255||/[\x00-\x1f\\/:*?"<>|;]/.test(label))return null;
  const suffix=createHash('sha256').update('pinen-window-label-v1:'+nonce).digest('hex').slice(0,12);
  if(botName(label)&&redact(label)===label){
    if(type!=='busy')return label;
    const distinct=`${label} ${suffix.slice(0,8)}`;
    if(botName(distinct)&&redact(distinct)===distinct)return distinct;
  }
  return `Pi ${suffix}`;
}
