// Installed by a trusted SDK host before the initial window accepts input.
// This covers the SDK session's public inputs, not hosts that drive Agent
// directly or already retain unwrapped input methods.
const installed = new WeakMap();
const entries = ['prompt','sendUserMessage','sendCustomMessage','steer','followUp',
  'setModel','cycleModel','compact','navigateTree','reload','executeBash'];

export const remoteOffCommand = 'pinen-watch-off';
export const isRemoteOff = text => text === `/${remoteOffCommand}`;

export function guardSessionCommands(session, revoke) {
  if (!session || typeof session.cooperativeReplacementIdle !== 'boolean' ||
      !entries.every(key=>typeof session[key] === 'function')) return;
  if (installed.has(session)) return installed.get(session);
  if (!Object.isExtensible(session) || entries.some(key=>Object.hasOwn(session,key))) return;

  let held;
  const original = Object.fromEntries(entries.map(key=>[key,session[key]]));
  const wrapped = Object.fromEntries(entries.map(key=>[key,async function (...args) {
    while (held) {
      const [text, options] = args;
      // Only the exact local control can bypass the turn fence. Never run a
      // general prompt or extension command concurrently with the mutation.
      if (key === 'prompt' && this === session && revoke && isRemoteOff(text) &&
          (options?.source ?? 'interactive') === 'interactive' &&
          (options?.expandPromptTemplates ?? true) === true && !options?.images?.length) {
        revoke();
        options?.preflightResult?.(true);
        return;
      }
      await held;
    }
    return original[key].apply(this,args);
  }]));
  Object.defineProperties(session,Object.fromEntries(entries.map(key=>[key,{value:wrapped[key],configurable:true,writable:true}])));

  const idle = ctx => !held && session.sessionManager.getSessionId() === ctx.sessionManager.getSessionId() &&
    session.cooperativeReplacementIdle === true && entries.every(key=>session[key] === wrapped[key]);
  async function run(ctx,key,...args) {
    if (!idle(ctx)) return false;
    const {promise,resolve} = Promise.withResolvers();
    held = promise;
    try { await original[key].apply(session,args); return true; }
    finally { held = undefined; resolve(); }
  }
  const commands = Object.freeze({idle,setModel:(model,ctx)=>run(ctx,'setModel',model),compact:ctx=>run(ctx,'compact')});
  installed.set(session,commands);
  return commands;
}
