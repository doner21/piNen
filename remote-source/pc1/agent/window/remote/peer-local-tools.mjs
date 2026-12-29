import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {exact} from './protocol.mjs';
import {redact,screenPhone,sensitivePathPart} from './redact.mjs';

const cap=64*1024, stat=p=>lstatSync(p,{throwIfNoEntry:false});
const textType=/\.(?:txt|md|csv|js|mjs|cjs|ts|tsx|jsx|css|html|py)$/i;
const reserved=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const controlFile=/^(?:agents|claude|gemini|board|system|settings|resume|config|credentials)(?:[.-]|$)/i;
const text=value=>typeof value==='string'&&Buffer.byteLength(value)<=cap&&
  !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value.replace(/[\t\r\n]/g,''))&&
  screenPhone(value)===value&&redact(value,{preservePaths:true})===value;

// Admission only; the regular Pi tool performs the operation. This is not
// a shell sandbox or a guard against another process replacing the project.
export function allowsLocalTool(pi,root,tool,input){
  try{
    if(!['read','write','edit'].includes(tool))return false;
    const tools=pi.getAllTools().filter(t=>t.name===tool);
    if(tools.length!==1||tools[0].sourceInfo?.source!=='builtin'||tools[0].sourceInfo.path!==`<builtin:${tool}>`)return false;
    const path=input?.path;
    if(typeof path!=='string'||!path.length||path.length>240)return false;
    const parts=path.split('/'),leaf=parts.at(-1);
    if(parts.some(x=>!(/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,79}$/).test(x)||/[. ]$/.test(x)||reserved.test(x)||
      sensitivePathPart(x)||/^(?:node_modules|vendor|extensions|skills|prompts|workflows)$/i.test(x))||
      !textType.test(leaf)||controlFile.test(leaf))return false;
    if(!stat(root)?.isDirectory()||realpathSync.native(root)!==root)return false;
    let file=root;
    for(const part of parts.slice(0,-1)){
      file=join(file,part);
      if(!stat(file)?.isDirectory()||realpathSync.native(file)!==file)return false;
    }
    file=join(file,leaf);const existing=stat(file);
    if(existing&&(!existing.isFile()||existing.nlink!==1||existing.size>cap||realpathSync.native(file)!==file))return false;
    if(tool==='write')return !existing&&exact(input,['path','content'])&&text(input.content);
    if(!existing)return false;
    if(tool==='read'){
      if(!exact(input,['path',...(input.offset===undefined?[]:['offset']),...(input.limit===undefined?[]:['limit'])])||
        [input.offset,input.limit].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<1)))return false;
    }else if(!exact(input,['path','edits'])||!Array.isArray(input.edits)||!input.edits.length||input.edits.length>16||
      !input.edits.every(e=>exact(e,['oldText','newText'])&&e.oldText.length>0&&text(e.oldText)&&text(e.newText)))return false;
    const source=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file));
    return text(source);
  }catch{return false;}
}
