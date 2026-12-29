import {homeLine,pickIcon} from './web/bots-wire.mjs';
import {redact,redactDraft} from './redact.mjs';
import {frame,MAX_RECORD_FRAME} from './protocol.mjs';
import keywords from './icon-keywords.mjs';

export const knownIcon=id=>Object.hasOwn(keywords,id);
// Screen complete existing shared display records, not owner-only details,
// in-flight text, paths, tool outputs, user input, or media. A non-prose or
// partially masked line is not useful as a home preview.
export function homePreview(item){
  if(item?.kind!=='assistant'||typeof item.text!=='string'||redact(item.text)!==item.text)return;
  const s=item.text.replace(/\s+/gu,' ').trim();
  if(!s||redactDraft(`${s} `)!==s)return;
  const words=s.length<=120?s:s.slice(0,119).replace(/\s+\S*$/u,'').trimEnd()+'…';
  return homeLine(words,120)?words:undefined;
}

export function botIcon(sql,subject,label,choice){
  sql.exec(`CREATE TABLE IF NOT EXISTS bot_icon (subject TEXT PRIMARY KEY NOT NULL, icon TEXT NOT NULL)`);
  const current=[...sql.exec('SELECT icon FROM bot_icon WHERE subject=?',subject)][0]?.icon;
  const icon=pickIcon(label,'',choice??current,keywords);
  if(current!==icon)sql.exec('INSERT OR REPLACE INTO bot_icon (subject,icon) VALUES (?,?)',subject,icon);
  return icon;
}

export function homeActivity(sql,base,exp,now){
  const rows=[...sql.exec('SELECT item,received FROM display WHERE n>? ORDER BY n DESC LIMIT 16',base)];
  const at=rows[0]?.received??0;
  const preview=rows.map(({item})=>homePreview(frame(item,MAX_RECORD_FRAME))).find(Boolean);
  return {exp,at:Number.isSafeInteger(at)&&at>=0&&at<=now?at:0,...(preview?{preview}:{})};
}
