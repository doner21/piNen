import {b64,capability,encode,exact,id,seq} from './protocol.mjs';
import {opaque,botName} from './web/newbot-wire.mjs';
const peerLine=l=>exact(l,['role','peer','text'])&&l.role==='peer'&&displayText(l.text)&&redact(l.text)===l.text&&
  exact(l.peer,['action','direction','pc','bot','outcome'])&&opaque(l.peer.action)&&[l.peer.bot,l.peer.pc].every(v=>botName(v)&&redact(v)===v)&&
  (l.peer.direction==='in'?l.peer.outcome==='delivered':l.peer.direction==='out'&&['delivered','refused','unknown'].includes(l.peer.outcome));
import {displayText,item,live} from './web/display.mjs';
import {windowText,phoneText} from './phone-message.mjs';
import {ONE_FILE_FRAME,oneAttachment} from './web/one-send-wire.mjs';
import {DOWN_FRAME,mediaFrame,mediaId,sameMedia,sentInfo} from './media-wire.mjs';
export const CHAT_FILE_MAX=ONE_FILE_FRAME+1024;
export const CHAT_MEDIA_MAX=DOWN_FRAME+2048;
export const stopAction=x=>x?.stopProbe===true||opaque(x?.stop);
const stopValue=(x)=>exact(x,['id','ms'])&&opaque(x.id)&&Number.isInteger(x.ms)&&x.ms>0&&x.ms<=CHAT_MS;
export const needsIdle=x=>!!x?.id||['media-open','media-finish'].includes(x?.media?.t);
const up=['media-open','media-chunk','media-finish','media-status','media-cancel'];
const down=['media-read','media-received','media-status','media-cancel','media-sent'];
function transfer(x){
  const m=x.media;
  return mediaFrame(m)&&m.base===0&&mediaId(x.tab)&&
    (x.direction==='up'?up:x.direction==='down'?down:[]).includes(m.t)&&
    exact(x,['target','tab','direction','media',...(needsIdle(x)?['revision']:[])])&&
    (!needsIdle(x)||opaque(x.revision))&&
    (m.t!=='media-open'||redact(m.name)===m.name&&(m.text===''||phoneText(m.text)));
}
function transferReply(x,input){
  const m=x?.media,q=input.media;
  if(!exact(x,['media'])||!mediaFrame(m)||!sameMedia(m,q))return false;
  if(m.t==='media-denied'||m.t==='media-unknown')return true;
  if(m.t==='media-done')return !m.line&&['media-finish','media-received','media-status'].includes(q.t);
  if(m.t==='media-bytes')return (q.t==='media-read'||q.t==='media-sent')&&q.at===m.at&&q.wide===m.wide;
  return input.direction==='up'&&m.t==='media-ack'&&['media-chunk','media-open','media-status'].includes(q.t);
}
function streamInfo(s){
  return mediaId(s?.g)&&[1,2,3].includes(s.mode)&&(exact(s,['g','mode'])||
    !!(s.mode&2)&&exact(s,['g','mode','offer'])&&mediaFrame(s.offer)&&s.offer.t==='media-offer'&&
    s.offer.g===s.g&&s.offer.base===0&&exportLabel(s.offer.name));
}
export const attachmentEnabled=(env,kind)=>env.PINEN_ONE_SEND==='1'&&
  (kind==='image'?env.PINEN_PHOTO_UPLOADS==='1':kind==='file'&&env.PINEN_TEXT_ATTACHMENTS==='1');
// Up to two JSON bytes per accepted UTF-8 byte plus routing and signature.
export const CHAT_REQUEST_MAX=68*1024;
import {redact,sensitivePathPart} from './redact.mjs';
// Only outbound display labels: the general screen treats an entire long
// hyphenated title as opaque. Allow public calendar/edition vocabulary,
// not arbitrary token-shaped words. Upload and note screens stay separate.
const calendarWord=/^(?:January|February|March|April|May|June|July|August|September|October|November|December|Blues|Whats|On|Newsletter|Mobile|Desktop|Events|Guide|Edition|Calendar|Weekly|Monthly|Update|Poster|Flyer|Print|Digital)$/;
export function publicationTitle(name){
  if(typeof name!=='string'||name.length>120||!/[.](?:pdf|jpe?g|png)$/i.test(name)||sensitivePathPart(name))return false;
  const words=name.slice(0,name.lastIndexOf('.')).split('-');
  if(words.length<4||words.length>8||!words.some(w=>/^(?:Newsletter|Events|Calendar|Guide|Whats|Edition|Poster|Flyer)$/.test(w)))return false;
  const numbers=words.filter(w=>!calendarWord.test(w));
  if(numbers.length>1||numbers.some(w=>!/^\d{1,4}(?:st|nd|rd|th)?$/.test(w)))return false;
  const plain=name.replaceAll('-',' ');return redact(plain)===plain;
}
export const exportLabel=name=>redact(name)===name||publicationTitle(name);
import {questionFrame,withinQuestionFrame,QUESTION_ANSWER_FRAME,sameQuestion} from './web/phone-question-wire.mjs';
const safe=s=>redact(s,{preservePaths:false})===s;
function answerInput(x){
  const a=x.answer;
  return exact(x,['target','answer'])&&questionFrame(a,'phone-question-answer')&&a.base===0&&opaque(a.g)&&opaque(a.id)&&
    withinQuestionFrame(JSON.stringify(a),QUESTION_ANSWER_FRAME)&&!!a.answers&&a.answers.every(v=>v.kind!=='other'||safe(v.text));
}
function showQuestion(q){
  return questionFrame(q,'phone-question-show')&&q.base===0&&opaque(q.id)&&opaque(q.g)&&withinQuestionFrame(JSON.stringify(q))&&
    !!q.card&&q.card.every(p=>safe(p.text)&&p.options.every(o=>safe(o.label)&&(!o.description||safe(o.description))));
}
export const CHAT_PATH='/newbot/window-chat', CHAT_MS=7500, CHAT_MAX=128000;
export const signature=s=>typeof s==='string'&&/^[\w-]{342}$/.test(s);
const follow=x=>x.follow===true&&exact(x,['target','follow',...(opaque(x.known)?['known']:[]),...(x.tail===true?['tail']:[])]);
export const chatInput=x=>capability(x?.target)&&(exact(x,['target'])||follow(x)||transfer(x)||answerInput(x)||
  (x.stopProbe===true&&exact(x,['target','stopProbe']))||(opaque(x.stop)&&exact(x,['target','stop']))||
  (exact(x,['target','check'])&&opaque(x.check))||
  (exact(x,['target','page'])&&opaque(x.page))||(exact(x,['target','known'])&&opaque(x.known))||
  (opaque(x.revision)&&opaque(x.id)&&(
    (exact(x,['target','revision','id','text'])&&windowText(x.text))||
    (exact(x,['target','revision','id','text','attachment'])&&oneAttachment(x.attachment)&&(x.text===''||phoneText(x.text))))));
// The relay signs the PC's inventory sample plus a bounded duration.
// Both Windows processes use the same monotonic counter, never UTC.
export const chatRequest=q=>exact(q,['t','g','sub','nonce','until','input','sig','anchor','elapsedMs','remainingMs',...(signature(q?.legacySig)?['legacySig']:[])])&&q.t==='window-chat'&&
  seq(q.anchor)&&Number.isSafeInteger(q.elapsedMs)&&q.elapsedMs>=0&&seq(q.remainingMs)&&q.remainingMs<=CHAT_MS&&
  q.elapsedMs+q.remainingMs<=12000&&Number.isSafeInteger(q.anchor+q.elapsedMs+q.remainingMs)&&
  opaque(q.g)&&id(q.sub)&&opaque(q.nonce)&&seq(q.until)&&chatInput(q.input)&&signature(q.sig);
// Only the same screened, typed Step projections used by assigned watches.
// Never accept raw SDK events, arbitrary result objects or reasoning blocks.
export const STEP_BYTES=32000;
export function windowStep(s){
  return s?.kind==='step'&&opaque(s.id)&&!!(s.state==='running'?live(s):item(s))&&
    [s.fields,s.ownerShell??{}].every(fields=>Object.values(fields).every(value=>redact(value,{preservePaths:true})===value));
}
export function sentAllowed(env,rights,kind){
  return (rights&2)!==0&&env.PINEN_ONE_SEND==='1'&&(kind==='stream'?!!(rights&1):attachmentEnabled(env,kind));
}
export function clipOne(env,output,rights=0,modern=true,steps=true,history=false){
  if(output.lines?.some(line=>line.sent))output={...output,lines:output.lines.map(line=>{
    const {sent,...rest}=line;return sent&&history&&modern&&sentAllowed(env,rights,sent.kind)?line:rest;
  })};
  if(output.steps&&(!steps||env.PINEN_READABLE_STEPS!=='1')){const {steps:unused,...rest}=output;output=rest;}
  if(output.question&&(!modern||env.NEWBOT_QUESTIONS!=='1')){const {question,...rest}=output;output=rest;}
  if(output.stream){
    const {stream,...rest}=output,mode=stream.mode&rights;
    output=mode?{...rest,stream:{g:stream.g,mode,...(mode&2&&stream.offer?{offer:stream.offer}:{})}}:rest;
  }
  if(!output.one)return output;
  const {one,...rest}=output;
  const allowed=one&((attachmentEnabled(env,'file')?1:0)|(attachmentEnabled(env,'image')?2:0));
  return allowed?{...rest,one:allowed}:rest;
}
export const phaseFields=['guardMs','inputMs','startMs','acceptMs'];
export const phasesOK=(x,max=CHAT_MS)=>exact(x,phaseFields)&&phaseFields.every(k=>Number.isSafeInteger(x[k])&&x[k]>=0)&&phaseFields.reduce((s,k)=>s+x[k],0)<=max;
export function chatOutput(x,input){
  if(input.stopProbe)return exact(x,['stopGrant'])&&(x.stopGrant===null||stopValue(x.stopGrant));
  if(input.stop)return exact(x,['stop','outcome'])&&x.stop===input.stop&&['requested','refused','unknown'].includes(x.outcome);
  if(x?.started===true)return input.tail===true&&opaque(input.known)&&exact(x,['state','revision','unchanged','started'])&&x.state==='working'&&x.revision===null&&x.unchanged===input.known;
  if(input.check)return exact(x,['id','outcome'])&&x.id===input.check&&['accepted','refused','unknown'].includes(x.outcome);
  if(input.media)return transferReply(x,input);
  if(input.answer)return exact(x,['answer'])&&questionFrame(x.answer,'phone-question-result')&&sameQuestion(input.answer,x.answer);
  if(x?.question!==undefined){
    if(x.next||x.revision!==null||!showQuestion(x.question)||encode(JSON.stringify(x)).length>=CHAT_MAX-1024)return false;
    const {question,...rest}=x;x=rest;
  }
  if(input.id)return exact(x,['id','outcome'])&&x.id===input.id&&['accepted','refused','unknown'].includes(x.outcome);
  if(x?.steps!==undefined){
    if(x.next||!Array.isArray(x.steps)||!x.steps.length||x.steps.length>16||encode(JSON.stringify(x.steps)).length>STEP_BYTES||
       encode(JSON.stringify(x)).length>=CHAT_MAX-1024||!x.steps.every(windowStep)||new Set(x.steps.map(s=>s.id)).size!==x.steps.length)return false;
    const {steps,...body}=x;x=body;
  }
  if(x?.stream!==undefined){
    if(x.next||!streamInfo(x.stream))return false;
    const {stream,...body}=x;x=body;
  }
  if(x?.one!==undefined){
    if(![1,2,3].includes(x.one)||x.next)return false;
    const {one,...body}=x;x=body;
  }
  const next=opaque(x?.next),snapshot=opaque(x?.snapshot);
  if(x?.drop!==undefined){
    if(input.tail!==true||!opaque(input.known)||!snapshot||x.snapshot===input.known||next||!Number.isInteger(x.drop)||x.drop<0||x.drop>128||!Array.isArray(x.lines))return false;
    const {drop,...body}=x;x=body;
  }
  if(input.known&&exact(x,['state','revision','unchanged']))return x.unchanged===input.known&&
    ['idle','working','waiting'].includes(x.state)&&(x.revision===null||x.state==='idle'&&opaque(x.revision));
  return exact(x,['state','revision','earlier','lines',...(snapshot?['snapshot']:[]),...(next?['next']:[])])&&
    (!input.page||snapshot)&&(!next||snapshot&&x.revision===null&&x.lines?.length>0)&&['idle','working','waiting'].includes(x.state)&&
    (x.revision===null||(x.state==='idle'&&opaque(x.revision)))&&typeof x.earlier==='boolean'&&
    Array.isArray(x.lines)&&x.lines.length<=64&&encode(JSON.stringify(x)).length<CHAT_MAX-1024&&
    x.lines.every((l,i)=>peerLine(l)||exact(l,['role','text',...(l?.role==='user'&&!l.continued&&sentInfo(l.sent)?['sent']:[]),...(l?.continued===true&&(i>0?x.lines[i-1].role===l.role:input.page)?['continued']:[])])&&
      ['user','assistant'].includes(l.role)&&displayText(l.text)&&redact(l.text)===l.text);
}
const digest=async fields=>b64(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(fields))));
export async function chatPermit(issuer,pc,q,legacy=false){
  const {target,revision,id,text}=q.input;
  const content=[text??null,q.input.page??null,q.input.known??null];
  if(q.input.stopProbe)content.push('stop-probe-v1');
  if(q.input.stop)content.push('stop-turn-v1',q.input.stop);
  if(q.input.follow)content.push('follow');
  if(q.input.tail)content.push('tail');
  if(q.input.check)content.push('check',q.input.check);
  if(q.input.answer)content.push('answer',q.input.answer);
  if(q.input.media)content.push('media',q.input.direction,q.input.tab,q.input.media);
  if(q.input.attachment)content.push(q.input.attachment.kind,q.input.attachment.data);
  return JSON.stringify(['pinen-window-chat-permit-v1',issuer,pc,q.g,q.sub,q.nonce,q.until,...(legacy?[]:[q.anchor,q.elapsedMs,q.remainingMs]),target,revision??null,id??null,await digest(content)]);
}
// Subsequent publications belong to ONE short read lease. Bind both the
// cursor and sequence: a signed first response is never a stream update.
export async function changeProof(issuer,pc,q,n,known,output){
  return JSON.stringify(['pinen-window-change-v1',await digest([await chatPermit(issuer,pc,q),n,known,output])]);
}
export async function chatProof(issuer,pc,q,output){
  return JSON.stringify(['pinen-window-chat-answer-v1',await digest([await chatPermit(issuer,pc,q),output])]);
}
