/** Early, session-wide opt-in. Registers NO product lifecycle or sweep. */
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { preparedSession } from './health-only-binding.cjs';
import { assertHealthOnlyHost } from './health-only-fence.cjs';
export function registerPreparedHealthOnly(pi: ExtensionAPI, sourceRoot: string): boolean {
  const session = preparedSession(sourceRoot);
  if (!session) return false;
  const refused = () => { throw Error('HEALTH_ONLY_SESSION_PRODUCT_WORK_REFUSED'); };
  pi.on('input', () => ({ action: 'handled' as const })); // Includes unknown slash/ordinary/extension inputs, before auth.
  pi.on('tool_call', () => ({ block: true, reason: 'HEALTH_ONLY_SESSION_PRODUCT_WORK_REFUSED' }));
  pi.on('user_bash', refused);
  pi.on('session_start', () => { pi.setActiveTools(['orchestrate']); });
  pi.registerTool({ name: 'orchestrate', label: 'Health-only closed product boundary', description: 'Product calls refused in this prepared health session.',
    parameters: Type.Object({}), execute: async () => refused() });
  pi.registerCommand('orchestrate', { description: 'One prepared health-only launch, not product work.', handler: async (args, ctx) => {
    assertHealthOnlyHost(ctx);
    const binding = session.claim('/orchestrate '+args, ctx.cwd, ctx.signal);
    const { runHealthOnly } = await import('./health-only');
    await runHealthOnly(binding, ctx.signal, details => {
      pi.sendMessage({customType:'orchestrate-result',content:'Health-only local settlement; aggregate rehearsal acceptance belongs to the outer owning collector.',details,display:true},{triggerTurn:false});
    });
  }});
  return true;
}
