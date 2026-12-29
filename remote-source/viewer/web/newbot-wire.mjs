import { exact, id, validLabels } from './display.mjs';

export const NEWBOT_ENABLED = 'X-Pinen-Newbot';
export const START_RECEIPT = 'X-Pinen-Start-Receipt';
export const PC_CATALOG = '/newbot/pcs';
export const PROJECT_OFFERS = '/newbot/projects';
export const START_BOT = '/newbot/start';
export const START_STATUS = '/newbot/start-status';
export const PC_CHANNEL = '/newbot/connect';
// PC1's ordinary shared-login launch took 49 s through first-ready. Only a
// managed start gets the wider completion budget, not project discovery.
export const START_LAUNCH_MS = 180_000;
export const START_RESPONSE_MS = START_LAUNCH_MS + 10_000;
export const NEWBOT_BODY = 8192;
export const NEWBOT_WIRE = 32768;
export const PC_PAGE_SIZE = 64;
export const PROJECT_LIMIT = 128;
export const INSTRUCTION_LIMIT = 1536;
export const opaque = x => typeof x === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
export function confirmedStart(receipt, request) {
  if (typeof receipt !== 'string' || !opaque(request) || !receipt.startsWith(`${request}:bot-`)) return null;
  const bot = receipt.slice(request.length+1);
  return opaque(bot.slice(4)) ? bot : null;
}
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|windows|winnt|system32|syswow64|program files(?: \(x86\))?|programdata|appdata|recovery|system volume information)$/i;
export const projectLabel = x => typeof x === 'string' && x.length <= 64 &&
  /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(x) && !/[. ]$/.test(x) && !reserved.test(x.split('.')[0].trim());
export const newProjectName = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(x) && projectLabel(x);
export const pcEntry = x => exact(x,['id','name']) && id(x.id) && validLabels({bot:'Bot',pc:x.name});
export const botName = x => validLabels({bot:x,pc:'PC'});
export const instruction = x => typeof x === 'string' && x.length <= INSTRUCTION_LIMIT &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(x);
export const projectChoice = x => (exact(x,['folder']) && opaque(x.folder)) ||
  (exact(x,['root','name']) && opaque(x.root) && newProjectName(x.name));
export const startInput = x => exact(x,['pc','id','project','name','instruction']) && id(x.pc) && opaque(x.id) &&
  projectChoice(x.project) && botName(x.name) && instruction(x.instruction);
export const projectInput = x => exact(x,['pc']) && id(x.pc);
export const startStatusInput = x => exact(x,['pc','id']) && id(x.pc) && opaque(x.id);
export function offers(x) {
  if (!exact(x,['roots','folders']) || !Array.isArray(x.roots) || !Array.isArray(x.folders) ||
      x.roots.length + x.folders.length > PROJECT_LIMIT) return false;
  const ids = new Set(), labels = new Set();
  for (const row of x.roots) {
    if (!exact(row,['id','label']) || !opaque(row.id) || ids.has(row.id) || !projectLabel(row.label)) return false;
    const label = row.label.toUpperCase();
    if (labels.has(label)) return false;
    labels.add(label);
    ids.add(row.id);
  }
  const roots = new Set(ids);
  for (const row of x.folders) {
    if (!exact(row,['id','root','label']) || !opaque(row.id) || ids.has(row.id) || !roots.has(row.root) || !projectLabel(row.label)) return false;
    ids.add(row.id);
  }
  return true;
}
