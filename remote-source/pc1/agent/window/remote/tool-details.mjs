// PC only. Tool events are not generalized serializers. Inspect only approved
// arguments and the visible text blocks of an eligible shell completion.
import { createHmac, randomBytes } from 'node:crypto';
import { types } from 'node:util';
import { basenameLabel, displayText, MAX_OWNER_STEP, MAX_TEXT, REDACTED, shellTool } from './web/display.mjs';
import { redact, redactOwnerShell, sensitivePathPart } from './redact.mjs';

const binary = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uFFFD]/;
const encoder = new TextEncoder();
export function field(raw) {
  if (typeof raw !== 'string' || !raw.length) return undefined;
  if (raw.length > MAX_TEXT || binary.test(raw)) return REDACTED;
  return clip(redact(raw) || REDACTED);
}
function clip(safe) {
  if (encoder.encode(safe).length <= 1536) return safe;
  let clipped = '', bytes = 0;
  for (const ch of safe) {
    bytes += encoder.encode(ch).length;
    if (bytes > 1533) break;
    clipped += ch;
  }
  return `${clipped}…`;
}
function approvedPath(path) {
  if (typeof path !== 'string' || path.length > 256 || /[^a-z0-9._/\\:-]/i.test(path)) return;
  const root = /^(?:[a-z]:[\\/]|\/(?![\\/]))/i.exec(path)?.[0] ?? '';
  const parts = path.slice(root.length).split(/[\\/]/);
  const name = parts.at(-1);
  // No traversal, dotfiles, UNC/device paths, trailing dots, or uncertain
  // components. A safe absolute path is eligible for its basename only.
  if (basenameLabel(name) && parts.every((part) => /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9_-])?$/i.test(part) &&
      !sensitivePathPart(part) && redact(part) === part)) return { name, relative: !root };
}
const textFile = /\.(?:txt|md|csv|js|ts|css|html)$/i;
// Only inspect own data properties. Accessors, inherited values and proxies
// aren't part of the visible result contract; don't invoke them to find out.
function data(object, key) {
  if (object === null || typeof object !== 'object' || types.isProxy(object)) return;
  return Object.getOwnPropertyDescriptor(object, key)?.value;
}

const shellWord = /[^\s"'`“”‘’<>|;&=,!?()[\]{}]+/g;
const store = /^(?:\.(?:aws|azure|docker|kube|gnupg|netrc|npmrc|pypirc|gitconfig|envrc|pgpass)|pgpass\.conf|passwd|shadow|sam|kubeconfig|environ|id_(?:rsa|dsa|ecdsa|ed25519)(?:-sk|_sk)?(?:\.pub)?)$/i;
// PostgreSQL password-file records don't have a password label. Recognize
// the colon-separated shape, including quoted command operands, escaped
// separators and wildcard port. Boundaries avoid rescanning a long word.
const passwordFileRow = /(?:^|[\s"'`=;|&<>])(?:\\[^\r\n]|[^:\s\\"'`=;|&<>])+:(?:[0-9]{1,5}|\*):(?:\\[^\r\n]|[^:\s\\])*:(?:\\[^\r\n]|[^:\s\\])*:[^\r\n]+/;
const credentialUri = /\b[a-z][a-z\d+.-]*:\/\/[^\s/]+@|[?&](?:key|sig|signature|token|code)=/i;
const pathSyntax = /[/\\]|\.(?=\S)/;
const protectedPart = (name) => store.test(name) || sensitivePathPart(name);
function protectedPath(raw, command = false) {
  // The message redactor can substitute an absolute path's basename. Check
  // the original, including relative and naked filenames, before doing so.
  for (const { 0: word, index } of raw.matchAll(shellWord)) {
    if (store.test(word) || (pathSyntax.test(word) && word.split(/[/\\]+/).some(protectedPart))) return true;
    if (command && !word.endsWith(':') && raw[index + word.length] !== '=' && protectedPart(word)) return true;
  }
  for (const [, , name] of raw.matchAll(/(["'])([^\r\n]*?)\1/g)) {
    if (!/[=:]/.test(name.replace(/^[a-z]:/i, '')) && pathSyntax.test(name) && protectedPart(name)) return true;
  }
  // Also protect names without extensions in plain and long-form listings.
  return raw.split(/\r\n?|\n/).some((line) => {
    const text = line.trim();
    const listing = /^(?:[-dl][rwxst-]{9}|[dlarhs-]{5,})[+@.]?\s+/i.test(text);
    if (listing || /^[^=:|<>]+\.[\w-]{1,10}$/.test(text) || /[/\\][^/\\]*[ \t][^/\\]*[/\\]/.test(text)) return protectedPart(text);
    return /^[^\s=:]+$/.test(text) && protectedPart(text);
  });
}

const credentialSource = /(?:^|[\s;|&()])(?:printenv|env|setenv|Get-(?:Credential|Variable|Secret\w*|ItemProperty\w*)|cmdkey(?:\.exe)?|sshpass|chpasswd|keyring|secret-tool|pass|ConvertTo-SecureString)(?=$|[\s;|&()])|(?:^|[^\w])(?:env|variable|function|alias|hklm|hkcu):|(?:^|[\s;|&()])(?:git\s+(?:config|credential\S*)|(?:gh|az|gcloud|vault)\s+(?:auth|login|secrets?)|(?:docker|podman|npm|az|vault)\s+login|net\s+user)(?=$|[\s;|&()])/i;
const credentialOption = /(?:^|[\s(])(?:--?|\/)(?:[\w-]*(?:password|passwd|passphrase|passcode|credential|secret|token|apikey|accesskey)[\w-]*|asplaintext|authorization|cookie|bearer|user(?:name)?)(?=$|[\s=:;|&)])|\b(?:curl|wget|mysql|psql|sshpass)(?:\.exe)?\b[^\r\n;|]*\s-[up]/i;
const environmentRead = /\b(?:process\.env|os\.(?:environ|getenv)|ENV\.to_h|GetEnvironmentVariables?\s*\(|getenv\s*\()/i;
// An unchanged command can still resolve hidden values at execution time.
const expansion = /\$(?:[\w({?@!#*'"\-]|\[)|%\w+%|`|\{[^{}\r\n]*,[^{}\r\n]*\}/;
const indirectOutput = /(?:^|[\s;|&()])(?:eval|source|history|fc|Get-History|Invoke-Expression|iex|set|declare|typeset|export)(?=$|[\s;|&()])|(?:^|[\s;|&()])(?:cat|type|Get-Content|gc|more|less|head|tail|strings)(?=$|\s)[^\r\n;|]*[*?\[]/i;
// A narrow exception for a legible masked assignment, not a command
// allowlist. A partially masked compound command can have expansion, quote
// or word boundaries that are different from those in ordinary prose.
const maskedAssignment = /^(?:[a-z][\w.-]*[ \t]+)?[a-z][\w-]*[=:][ \t]*(?:•••|"•••"|'•••')[ \t]*$/i;
const plainAssignment = /^(?:[a-z][\w.-]*[ \t]+)?[a-z][\w-]*[=:][ \t]*(?:[\w.-]+|"[\w .-]+"|'[\w .-]+')[ \t]*$/i;

function shellCommand(raw, tool) {
  if (!displayText(raw) || binary.test(raw) || passwordFileRow.test(raw)) return {};
  const safe = redact(raw);
  if (!safe || protectedPath(raw, true)) return {};
  // A second view is for rejection only, never display. Shells can join
  // quoting and continuations inside a path, flag or credential label.
  const continued = raw.replace(/(?:\\|`)\r?\n/g, '');
  const folded = (tool === 'bash' ? continued.replace(/\\([^/\\])/g, '$1') : continued)
    .replace(/["'`“”‘’]/g, '');
  if (credentialUri.test(folded) || credentialSource.test(folded) || credentialOption.test(folded) ||
      environmentRead.test(folded) || protectedPath(folded, true) || passwordFileRow.test(folded)) return {};
  if (safe.includes(REDACTED)) {
    return maskedAssignment.test(safe) && plainAssignment.test(raw) ? { text: clip(safe) } : {};
  }
  if (folded !== raw && redact(folded)?.includes(REDACTED)) return {};
  return { text: clip(safe), output: safe === raw && !expansion.test(continued) && !indirectOutput.test(folded) };
}

const MAX_BLOCKS = 32;
function visibleOutput(event, limit) {
  const content = data(data(event, 'result'), 'content');
  if (types.isProxy(content) || !Array.isArray(content) || !content.length || content.length > MAX_BLOCKS) return REDACTED;
  let raw = '';
  for (let i = 0; i < content.length; i++) {
    const block = data(content, i);
    if (data(block, 'type') !== 'text') return REDACTED;
    const text = data(block, 'text');
    if (typeof text !== 'string' || raw.length + text.length > limit) return REDACTED;
    raw += text;
  }
  return raw;
}
function shellOutput(event, ok) {
  const raw = visibleOutput(event,MAX_TEXT);
  if (!raw) return ok ? 'No output' : REDACTED;
  // Screen the joined stream, not individual pieces: neither a block
  // boundary nor the display clip is a proven secret/value boundary.
  return shellText(raw);
}
function shellText(raw) {
  if (typeof raw !== 'string' || !raw.length) return undefined;
  if (!displayText(raw) || binary.test(raw) || protectedPath(raw) || credentialUri.test(raw) ||
      credentialOption.test(raw) || credentialSource.test(raw) || passwordFileRow.test(raw)) return REDACTED;
  return clip(redact(raw, { withholdRepeats: true }) || REDACTED);
}

// Owner lane only. PDF diagnostics and shell syntax are ordinary text, not
// a reason to suppress a pane. Keep the established shared lane intact.
const fingerprintKey=randomBytes(32);
const digest=s=>createHmac('sha256',fingerprintKey).update(s,'utf16le').digest('base64url');
const ownerLimit=65_536;
const sizeOf=s=>JSON.stringify(s).length-2;
function fit(s,budget,label,cut=false){
  if(!cut&&sizeOf(s)<=budget)return s;
  const suffix=`\n[${label} clipped for remote display.]`;
  budget-=sizeOf(suffix);
  let clipped='';
  for(const ch of s){
    budget-=sizeOf(ch);
    if(budget<0)break;
    clipped+=ch;
  }
  return clipped?`${clipped}${suffix}`:suffix.slice(1);
}
// Explicit known secret files and simple explicit reads of named secret
// variables. Infer no general data flow, and never open files or read env.
const secretFile=/(?:^|[\s"'=/\\:<,(])(?:\.env(?:\.(?:local|development|production|test|staging)(?:\.local)?)?|\.npmrc|\.netrc|_netrc|\.pgpass|pgpass\.conf|\.pypirc|(?:auth|credentials|secrets|service-account|service_account)\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|(?:private|signing)[_-]key\.(?:pem|key)|(?:\.aws[\\/]credentials)|(?:\.docker[\\/]config\.json)|(?:\.kube[\\/]config)|(?:etc[\\/](?:shadow|passwd)))(?=$|[\s"'\x60;&|<>,)])/i;
const fileListing=/^\s*(?:(?:ls|dir|Get-ChildItem|find|stat|basename|dirname)(?:\s|$)|git\s+(?:status|ls-files)(?:\s|$))/i;
const secretVariable=String.raw`(?:[A-Za-z0-9]+_)*(?:API_?KEY|ACCESS_?KEY(?:_ID)?|PRIVATE_?KEY|SECRET_?KEY|PASSWORD|PASSWD|TOKEN|SECRET|AUTHORIZATION|COOKIE)`;
const explicitSecretRead=new RegExp(String.raw`^\s*(?:printenv\s+["']?${secretVariable}["']?(?=\s|$)|(?:(?:echo|Write-Output)\s+|printf\s+["'][^"'\r\n]*["']\s+)["']?(?:\$(?:env:)?${secretVariable}|\$\{${secretVariable}\}|%${secretVariable}%)["']?(?=\s|$))`,'i');
const namedSecretLookup=new RegExp(String.raw`(?:\bgetenv\s*\(\s*['"]|\bprocess\.env\.|\bos\.environ\[['"]|\$env:)${secretVariable}(?!\w)`,'i');
const tokenLookup=/^\s*(?:gh\s+auth\s+token|aws\s+configure\s+get\s+(?:aws_secret_access_key|aws_session_token)|git\s+credential\s+fill|gcloud\s+auth\s+print-(?:access|identity)-token)(?:\s|$)/i;
function protectedSource(raw){
  let scoped=false;
  for(const segment of raw.replace(/(?:\\|`)\r?\n/g,'').split(/[;|&\r\n]/)){
    const folded=segment.replace(/["']/g,'');
    if((secretFile.test(segment)||secretFile.test(folded))&&(!fileListing.test(segment)||/[<>]/.test(segment)))return true;
    scoped ||= explicitSecretRead.test(segment)||namedSecretLookup.test(segment)||tokenLookup.test(segment);
  }
  return scoped;
}
function ownerPrefix(raw){
  if(raw.length<=ownerLimit)return raw;
  // Never keep an incomplete trailing line when the screening budget ends.
  const at=raw.lastIndexOf('\n',ownerLimit-1)+1;
  return raw.slice(0,at>=ownerLimit/2?at:ownerLimit);
}
const normalizeTerminal=raw=>raw.replace(/\x1b\[[0-9;:]{0,30}m/g,'').replace(/\f/g,'\n');
const bounded=(raw,{budget,label,secretFile,remember,prior,cut=false}={})=>{
  if(typeof raw!=='string'||!raw.length)return {text:cut?fit('',budget,label,true):undefined,fingerprints:[]};
  const visible=normalizeTerminal(ownerPrefix(raw));
  if(binary.test(visible))return {text:`[Binary ${label.toLowerCase()} omitted.]`,fingerprints:[]};
  const projection=redactOwnerShell(visible,{secretFile,remember,prior,digest});
  return {...projection,text:fit(projection.text,budget,label,cut||raw.length>ownerLimit)};
};
// Screen one complete final reply, not its transport fragments. Labels,
// quoted values and repeats can span both model blocks and frame boundaries.
export function ownerReply(raw,prior){
  const visible=normalizeTerminal(raw);
  if(binary.test(visible))return {text:'[Binary message omitted.]',fingerprints:[]};
  return redactOwnerShell(visible,{remember:true,prior,digest});
}
export function ownerMessage(raw,prior){
  // 2700 JSON units fits MAX_TEXT even if every unit is a 3-byte character.
  return bounded(raw,{budget:2700,label:'Message',prior,remember:true});
}
function ownerCommand(raw,prior){
  if(typeof raw!=='string'||!raw.length)return {command:'[No text command.]'};
  const prefix=normalizeTerminal(ownerPrefix(raw));
  if(binary.test(prefix))return {command:'[Binary command omitted.]'};
  const {text,fingerprints}=redactOwnerShell(prefix,{command:true,prior,digest});
  return {command:fit(text,MAX_OWNER_STEP/2-32,'Command',raw.length>ownerLimit),fingerprints,
    source:protectedSource(raw.length<=ownerLimit?raw:prefix), commandCut:raw.length>ownerLimit};
}
function ownerOutput(event){
  const content=data(data(event,'result'),'content');
  if(types.isProxy(content)||!Array.isArray(content)||!content.length)return {text:'',seen:false,cut:false};
  let text='',seen=false,cut=false;
  for(let i=0;i<Math.min(content.length,MAX_BLOCKS);i++){
    const block=data(content,i);
    if(data(block,'type')!=='text')continue;
    const raw=data(block,'text');
    if(typeof raw!=='string')continue;
    seen=true;
    const room=ownerLimit+1-text.length;
    text+=raw.slice(0,room);
    if(text.length>ownerLimit){cut=true;break;}
  }
  cut ||= content.length>MAX_BLOCKS;
  if(cut && text.length<=ownerLimit)text=text.slice(0,Math.max(0,text.lastIndexOf('\n')+1));
  return {text:ownerPrefix(text),seen,cut};
}
export function finishOwnerShell(saved,e,remember=()=>{},known=[]){
  const {text,seen,cut}=ownerOutput(e);
  const prior=new Set([...known,...(saved.ownerFingerprints??[])]);
  // Only the built-in edit's visible diff, never the generated patch or
  // any other metadata (including file bytes, provider context or getters).
  const diff=saved.ownerTool==='edit'&&data(e,'isError')===false?data(data(data(e,'result'),'details'),'diff'):undefined;
  const changes=bounded(diff,{budget:MAX_OWNER_STEP/2-128,label:'Diff',secretFile:saved.ownerFileSecret,prior,remember:true});
  remember(changes.fingerprints);
  const shownChanges=changes.text??saved.ownerChanges;
  const base={...saved.ownerShell,...(shownChanges?{changes:shownChanges}:{})};
  if(saved.ownerCommandCut)return {...base,output:'[Output clipped: command exceeded the screening limit.]'};
  const fields=bounded(text,{secretFile:saved.ownerSource,remember:true,prior,cut,label:'Output',
    budget:MAX_OWNER_STEP-JSON.stringify({...base,output:''}).length});
  remember(fields.fingerprints);
  return {...base,output:fields.text??(seen?'No output':'[No text output.]')};
}

function ownerFile(tool,args,saved,prior){
  const path=data(args,'path');
  const command=tool==='grep'?data(args,'pattern'):undefined;
  const filename=bounded(path,{budget:2048,label:'Path',remember:true,prior});
  const description=bounded(command,{budget:1024,label:'Pattern',remember:true,prior});
  const listing=tool==='ls'||tool==='find';
  if(filename.text||description.text||!listing)saved.ownerShell={...(filename.text?{filename:filename.text}:{}),
    ...(description.text?{description:description.text}:{})};
  saved.ownerShell??={};
  const secret=typeof path==='string'&&path.length<=ownerLimit&&secretFile.test(path);
  saved.ownerTool=tool;
  saved.ownerFileSecret=secret;
  saved.ownerSource=(tool==='read'||tool==='grep')&&secret;
  saved.ownerFingerprints=[...filename.fingerprints,...description.fingerprints];
  const budget=MAX_OWNER_STEP/2-128;
  const project=(raw,budget,label)=>{
    const projected=bounded(raw,{budget,label,secretFile:secret,remember:true,prior:new Set([...prior,...saved.ownerFingerprints])});
    saved.ownerFingerprints.push(...projected.fingerprints);
    return projected.text;
  };
  if(tool==='write')saved.ownerChanges=project(data(args,'content'),budget,'Written content');
  if(tool==='edit'){
    const list=data(args,'edits');
    const multi=!types.isProxy(list)&&Array.isArray(list);
    const count=multi?Math.min(list.length,8):1;
    const parts=[];
    // Select only actual visible edit operands, never hidden tool metadata.
    for(let i=0;i<count;i++){
      const entry=multi?data(list,i):args;
      const each=Math.floor((budget-256)/Math.max(1,2*count));
      const before=project(data(entry,'oldText'),each,'Before'),after=project(data(entry,'newText'),each,'After');
      if(before||after)parts.push(`Before:\n${before??''}\nAfter:\n${after??''}`);
    }
    if(multi&&list.length>count)parts.push('[Changes clipped for remote display.]');
    if(parts.length)saved.ownerChanges=fit(parts.join('\n\n'),budget,'Changes');
  }
}

export function startDetails(tool, args, owner = false, prior=[]) {
  const fields = {};
  const saved = { fields };
  if (shellTool(tool)) {
    const raw=data(args,'command');
    const { text, output } = shellCommand(raw, tool);
    fields.command = text ?? REDACTED;
    if(owner){
      const {command,fingerprints,source,commandCut}=ownerCommand(raw,prior);
      saved.ownerShell={command};
      saved.ownerFingerprints=fingerprints;
      saved.ownerSource=source;
      saved.ownerCommandCut=commandCut;
    }
    // No literal, masked argument, or raw command survives in pending state.
    if (output) saved.shellOutput = true;
    const description = shellText(data(args, 'description'));
    if (description) fields.description = description;
  } else if (['read', 'write', 'edit', 'grep', 'find', 'ls'].includes(tool)) {
    if(owner)ownerFile(tool,args,saved,prior);
    if(!['read','write','edit'].includes(tool))return saved;
    // The shared lane still omits everything but the approved basename.
    const path = approvedPath(data(args,'path'));
    if (!path) return saved;
    fields.filename = path.name;
    if (path.relative && textFile.test(path.name)) {
      if (tool === 'write') saved.changes = field(args?.content);
      if (tool === 'edit') {
        const edits = args?.edits;
        // Screen the approved before/after pair independently; they are not
        // fragments of a continuous stream. Never read a generated metadata diff.
        const pair = (edit) => {
          const before = field(edit?.oldText), after = field(edit?.newText);
          return before || after ? `Before:\n${before ?? ''}\nAfter:\n${after ?? ''}` : '';
        };
        const text = Array.isArray(edits) ? (edits.length <= 8 ? edits.map(pair).filter(Boolean).join('\n\n') : REDACTED) : pair(args);
        saved.changes = field(text);
      }
    }
  }
  return saved;
}

export function finishDetails(saved, e) {
  const fields = { ...saved.fields };
  if (!e.isError && saved.changes) fields.changes = saved.changes;
  if (['write', 'edit'].includes(e.toolName) && !fields.changes) fields.changes = REDACTED;
  if (e.toolName === 'write') {
    // Match the useful part of Pi's success summary with the already-screened
    // basename. Don't read its result, which can include the original path.
    if (!e.isError && fields.filename) fields.output = `Successfully wrote to ${fields.filename}`;
  } else {
    fields.output = REDACTED;
    if (saved.shellOutput && shellTool(e.toolName)) fields.output = shellOutput(e, !e.isError);
  }
  return fields;
}
