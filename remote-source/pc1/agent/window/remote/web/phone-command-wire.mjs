import { exact } from './display.mjs';

export const CATALOG_FRAME = 4096;
export const MODEL_PAGE_SIZE = 16;
const names = ['/model','/compact','/session'];
export const phoneId = x => typeof x === 'string' && x.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const count = x => Number.isSafeInteger(x) && x >= 0;
const providerId = x => typeof x === 'string' && x.length > 0 && x.length <= 64 && !/[^\w.-]/.test(x);
const modelId = x => typeof x === 'string' && x.length > 0 && x.length <= 128 && !/[^\w.:+/@-]/.test(x);
export const modelChoice = x => exact(x,['provider','model']) && providerId(x.provider) && modelId(x.model);
// This is a shape check, not permission. Only the PC's fixed handlers authorize execution.
export const commandInput = x => x?.name === '/model' ? exact(x,['name','provider','model']) && providerId(x.provider) && modelId(x.model) :
  exact(x,['name']) && typeof x.name === 'string' && /^\/[a-z][\w:-]{0,40}(?![\s\S])/.test(x.name);
export const catalogPage = x => x === null || (count(x) && x <= 65535);
export function catalogData(page,data) {
  if (page === null) return Array.isArray(data) && data.length <= names.length && new Set(data.map(x=>x?.name)).size === data.length &&
    data.every(x=>exact(x,['name','description']) && names.includes(x.name) && typeof x.description === 'string' && x.description.length > 0 && x.description.length <= 100 && !/[^ -~]/.test(x.description));
  return catalogPage(page) && exact(data,['models','more']) && typeof data.more === 'boolean' && Array.isArray(data.models) &&
    data.models.length <= MODEL_PAGE_SIZE && data.models.every(modelChoice) && (!data.more || (data.models.length === MODEL_PAGE_SIZE && page < 65535));
}
export function commandResult(x) {
  if (!names.includes(x?.name)) return false;
  if (x.name === '/compact' && x.ok === false && exact(x,['name','ok','reason']))
    return x.reason === 'too-short' || x.reason === 'already-compacted';
  if (x.ok === false || x.name !== '/session') return exact(x,['name','ok']) && typeof x.ok === 'boolean';
  return exact(x,['name','ok','users','assistants','toolCalls','toolResults','total']) && x.ok === true &&
    [x.users,x.assistants,x.toolCalls,x.toolResults,x.total].every(count);
}
