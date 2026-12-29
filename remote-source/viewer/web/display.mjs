// Shared display schema, not a text redactor. Only the selected PC window
// projects raw text. Queue admission, relay and browser check the same limits.
export const MAX_TEXT = 8192; // UTF-8 bytes
export const REDACTED = '•••';
export const MAX_REPLAY = 64;
export const BOT_PAGE_SIZE = 8;
export const BOT_AFTER_HEADER = 'X-Pinen-Bot-After';
// A full first page can consist entirely of compatibility routes.
export const FIRST_PC_PAGE = '~';
// JSON can expand some single-byte characters to six ASCII bytes. Leave
// room for the envelope, then for the full replay and snapshot metadata.
export const MAX_RECORD_FRAME = 6 * MAX_TEXT + 128;
export const MAX_SNAPSHOT_FRAME = MAX_REPLAY * (MAX_RECORD_FRAME + 1) + 512;
const utf8 = new TextEncoder();
export const displayText = (x) => typeof x === 'string' && x.length > 0 && x.length <= MAX_TEXT &&
  utf8.encode(x).length <= MAX_TEXT;
export const id = (x) => typeof x === 'string' && /^[a-z0-9-]{1,64}$/.test(x);
export const seq = (x) => Number.isSafeInteger(x) && x > 0;
export const cursor = (x) => x === 0 || seq(x);
export const viewerKey = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(x);
export const resume = (x) => exact(x, ['view', 'base', 'after']) && viewerKey(x.view) &&
  cursor(x.base) && cursor(x.after) && x.after >= x.base;
export const exact = (x, keys) => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  Object.keys(x).length === keys.length && keys.every((key) => Object.hasOwn(x, key));

export const tools = Object.freeze({
  read: 'Read · opened a file step', grep: 'Grep · started a content search', find: 'Find · started a file search',
  ls: 'List · started a directory listing', edit: 'Edit · started an edit', write: 'Write · started a write',
  bash: 'Ran a command', powershell: 'Ran a command',
});
export const activities = Object.freeze({ working: 'Working', idle: 'Idle', waiting: 'Waiting' });
export const withheld = REDACTED;
export const defaultLabels = Object.freeze({ bot: 'Selected Pi window', pc: 'Local PC' });
export const activity = (x) => typeof x === 'string' && Object.hasOwn(activities, x);
export const BOT_STATUS_HEADER = 'X-Pinen-Bot-Status';
export const botStates = Object.freeze({ online: 'Online', working: 'Working', idle: 'Idle', offline: 'Offline' });
export const botStatus = (x) => typeof x === 'string' && Object.hasOwn(botStates, x);
export const tool = (x) => typeof x === 'string' && Object.hasOwn(tools, x);
export const fileTool = (x) => x === 'read' || x === 'write' || x === 'edit';
export const shellTool = (x) => x === 'bash' || x === 'powershell';
const programs = new Set(['cat', 'cmd', 'dir', 'dotnet', 'echo', 'git', 'go', 'ls', 'node', 'npm', 'pnpm',
  'powershell', 'pwsh', 'pwd', 'py', 'python', 'python3', 'rg', 'yarn']);
export const programLabel = (x) => programs.has(x);
export const shellText = (item) => item.program ? `Ran ${item.program}` : 'Ran a command';

export function basenameLabel(x) {
  return typeof x === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}\.(?:txt|md|csv|png|jpg|jpeg|svg|pdf|js|ts|css|html)$/i.test(x) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(x);
}

const displayLabel = (x) => typeof x === 'string' && x.length <= 32 && /^[A-Za-z0-9]{1,16}(?: [A-Za-z0-9]{1,16}){0,3}$/.test(x);
export const botDisplayLabel = (x) => typeof x === 'string' && x.length <= 32 &&
  /^[A-Za-z0-9][A-Za-z0-9_-]*(?: [A-Za-z0-9][A-Za-z0-9_-]*){0,3}$/.test(x);
export const labels = (env) => ({ bot: botDisplayLabel(env.BOT_LABEL) ? env.BOT_LABEL : defaultLabels.bot,
  pc: displayLabel(env.PC_LABEL) ? env.PC_LABEL : defaultLabels.pc });
export const validLabels = (x) => exact(x, ['bot', 'pc']) && botDisplayLabel(x.bot) && displayLabel(x.pc);

const fileVerbs = Object.freeze({ read: ['Read', 'Read failed'], write: ['Wrote', 'Write failed'], edit: ['Edited', 'Edit failed'] });
export function fileText(item) {
  const [verb, failure] = fileVerbs[item.tool];
  return item.ok ? `${verb} ${item.name ?? 'a file'}` : failure;
}

export const detailFields = Object.freeze({ description: 'Description', command: 'Command', filename: 'Filename', changes: 'Written content / diff', output: 'Output' });
export const OWNER_STEP_HEADER = 'X-Pinen-Step-Details';
export const MAX_OWNER_STEP = 16_384; // JSON units for all owner-only fields on a row
export const ownerVersion = x => x==='2'||x==='3'||x==='4' ? x : undefined;
export const ownerProjectionVersion = x => x.kind==='step' && shellTool(x.tool) ? '2' : '3';
export function withoutOwnerShell({ownerShell,...step}) { return step; }
const ownerDetailText = x => typeof x==='string' && x.length>0 && x.length<=MAX_OWNER_STEP &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uFFFD]/.test(x);
export function ownerStep(x,running,name){
  if(!x||typeof x!=='object'||Array.isArray(x))return false;
  const keys=Object.keys(x);
  const allowed=shellTool(name)?['command','description']:['filename','description'];
  if(!running){allowed.push('output');if(name==='write'||name==='edit')allowed.push('changes');}
  return (!shellTool(name)||Object.hasOwn(x,'command')) && (!keys.length?running:true) &&
    keys.every(k=>allowed.includes(k)&&ownerDetailText(x[k])) && JSON.stringify(x).length<=MAX_OWNER_STEP;
}
const detailText = (x) => typeof x === 'string' && x.length <= 1536 && displayText(x) && utf8.encode(x).length <= 1536 &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uFFFD]/.test(x);
function step(x, running) {
  const extended=x?.ownerShell!==undefined;
  if (!exact(x, ['kind', 'id', 'tool', 'state', 'fields',...(extended?['ownerShell']:[])]) || x.kind !== 'step' || !id(x.id) || !tool(x.tool) ||
      (extended && !ownerStep(x.ownerShell,running,x.tool)) ||
      (running ? x.state !== 'running' : !['ok', 'failed'].includes(x.state))) return null;
  if (!x.fields || Array.isArray(x.fields) || typeof x.fields !== 'object') return null;
  const keys = Object.keys(x.fields);
  if (keys.some((k) => !Object.hasOwn(detailFields, k) || !detailText(x.fields[k]) ||
      (k === 'filename' && !basenameLabel(x.fields[k])) || (k === 'command' && !shellTool(x.tool)) ||
      (k === 'changes' && (!['write', 'edit'].includes(x.tool) || running)) || (k === 'output' && running))) return null;
  return { kind: 'step', id: x.id, tool: x.tool, state: x.state, fields: { ...x.fields },
    ...(extended?{ownerShell:{...x.ownerShell}}:{}) };
}
export function live(x) {
  if (exact(x, ['kind', 'id', 'text']) && x.kind === 'draft' && id(x.id) && displayText(x.text)) return { ...x };
  if (exact(x, ['kind', 'id']) && x.kind === 'discard' && id(x.id)) return { ...x };
  return step(x, true);
}
export function item(x) {
  if (x?.kind === 'step') return step(x, false);
  if (x && typeof x === 'object' && Object.hasOwn(x,'ownerShell')) {
    const basic = item(withoutOwnerShell(x));
    const part=basic?.kind==='withheld'&&basic.role==='user'&&exact(x.ownerShell,['text','group','part'])&&
      id(x.ownerShell.group)&&Number.isInteger(x.ownerShell.part)&&x.ownerShell.part>=0&&x.ownerShell.part<8;
    if(!basic || !['user','assistant','withheld'].includes(basic.kind) || (!part&&!exact(x.ownerShell,['text'])) ||
        !ownerDetailText(x.ownerShell.text) || !displayText(x.ownerShell.text))return null;
    return {...basic,ownerShell:{...x.ownerShell}};
  }
  if (exact(x, ['kind', 'id', 'text']) && x.kind === 'assistant' && id(x.id) && displayText(x.text)) return { ...x };
  if (exact(x, ['kind', 'id', 'role']) && x.kind === 'withheld' && x.role === 'assistant' && id(x.id)) return { ...x };
  if (exact(x, ['kind']) && activity(x.kind)) return { kind: x.kind };
  if (exact(x, ['kind', 'tool']) && x.kind === 'tool' && tool(x.tool)) return { kind: 'tool', tool: x.tool };
  if (x?.kind === 'file' && fileTool(x.tool)) {
    if (exact(x, ['kind', 'tool', 'ok']) && typeof x.ok === 'boolean') return { kind: 'file', tool: x.tool, ok: x.ok };
    if (exact(x, ['kind', 'tool', 'ok', 'name']) && x.ok === true && basenameLabel(x.name)) {
      return { kind: 'file', tool: x.tool, ok: true, name: x.name };
    }
    return null;
  }
  if (x?.kind === 'shell') {
    if (exact(x, ['kind'])) return { kind: 'shell' };
    if (exact(x, ['kind', 'program']) && programLabel(x.program)) return { kind: 'shell', program: x.program };
    return null;
  }
  if (exact(x, ['kind', 'text']) && ['user', 'assistant'].includes(x.kind) && displayText(x.text)) {
    return { kind: x.kind, text: x.text };
  }
  if (exact(x, ['kind', 'role']) && x.kind === 'withheld' && ['user', 'assistant'].includes(x.role)) {
    return { kind: 'withheld', role: x.role };
  }
  return null;
}
export function event(x) {
  if (!exact(x, ['v', 'n', 'item']) || x.v !== 2 || !seq(x.n)) return null;
  const checked = item(x.item);
  return checked && { v: 2, n: x.n, item: checked };
}
