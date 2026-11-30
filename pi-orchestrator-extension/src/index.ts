/** Same declared ES module entry and synchronous public function contracts.
 * The stock SDK awaits module initialization. Its own import/alias handling is
 * retained for ordinary implementation imports; no alternate loader is used.
 */
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { preparedIntent } from './health-only-binding.cjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerPreparedHealthOnly } from './health-only-session';
export { modelAliasFromText } from './model-aliases';
export { NATIVE_SHAPE_NAMES } from './native-shape-names';
export type { SupervisedSettlementInfo, SupervisedPauseSnapshot, PausedRunRetirementSweepResult } from './ordinary-registration';
// Intent only suppresses ordinary initialization; it accepts no session.
// Registration/claim still perform their complete, independent fresh validation.
const ordinaryModule = preparedIntent() ? undefined : await import('./ordinary-registration');
function ordinary(): typeof import('./ordinary-registration') {
  if (!ordinaryModule) throw Error('HEALTH_ONLY_SESSION_PRODUCT_WORK_REFUSED');
  return ordinaryModule;
}
export default function (pi: ExtensionAPI) {
  if (registerPreparedHealthOnly(pi, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'))) return;
  ordinary().default(pi);
}
export const createSupervisedPauseInteraction: typeof import('./ordinary-registration').createSupervisedPauseInteraction = (...args) => ordinary().createSupervisedPauseInteraction(...args);
export const retireConclusivePausedRuns: typeof import('./ordinary-registration').retireConclusivePausedRuns = (...args) => ordinary().retireConclusivePausedRuns(...args);
export const parseOrchestrateCommandArgsForTest: typeof import('./ordinary-registration').parseOrchestrateCommandArgsForTest = (...args) => ordinary().parseOrchestrateCommandArgsForTest(...args);
export const checkContextExhaustion: typeof import('./ordinary-registration').checkContextExhaustion = (...args) => ordinary().checkContextExhaustion(...args);
export const resolveConfiguredRoleDefaults: typeof import('./ordinary-registration').resolveConfiguredRoleDefaults = (...args) => ordinary().resolveConfiguredRoleDefaults(...args);
export const loadAgents: typeof import('./ordinary-registration').loadAgents = (...args) => ordinary().loadAgents(...args);
export const detectExecutorOutputQualityFailures: typeof import('./ordinary-registration').detectExecutorOutputQualityFailures = (...args) => ordinary().detectExecutorOutputQualityFailures(...args);
export const extractNumericAcceptanceTargets: typeof import('./ordinary-registration').extractNumericAcceptanceTargets = (...args) => ordinary().extractNumericAcceptanceTargets(...args);
export const deriveProductAcceptanceCriteria: typeof import('./ordinary-registration').deriveProductAcceptanceCriteria = (...args) => ordinary().deriveProductAcceptanceCriteria(...args);
export const buildNumericAwareAcceptanceCriteria: typeof import('./ordinary-registration').buildNumericAwareAcceptanceCriteria = (...args) => ordinary().buildNumericAwareAcceptanceCriteria(...args);
export const extractTaskDeliverables: typeof import('./ordinary-registration').extractTaskDeliverables = (...args) => ordinary().extractTaskDeliverables(...args);
export const buildPlanningPromptForTest: typeof import('./ordinary-registration').buildPlanningPromptForTest = (...args) => ordinary().buildPlanningPromptForTest(...args);
export const buildPlanningPrompt: typeof import('./ordinary-registration').buildPlanningPrompt = (...args) => ordinary().buildPlanningPrompt(...args);
export const buildExecutorPrompt: typeof import('./ordinary-registration').buildExecutorPrompt = (...args) => ordinary().buildExecutorPrompt(...args);
export const buildVisibleMainVerificationPrompt: typeof import('./ordinary-registration').buildVisibleMainVerificationPrompt = (...args) => ordinary().buildVisibleMainVerificationPrompt(...args);
export const buildVerificationPrompt: typeof import('./ordinary-registration').buildVerificationPrompt = (...args) => ordinary().buildVerificationPrompt(...args);
export const inferDefaultExpectsFileChange: typeof import('./ordinary-registration').inferDefaultExpectsFileChange = (...args) => ordinary().inferDefaultExpectsFileChange(...args);
export const parsePlanForTest: typeof import('./ordinary-registration').parsePlanForTest = (...args) => ordinary().parsePlanForTest(...args);
export const plannerDroppedDeliverablesForTest: typeof import('./ordinary-registration').plannerDroppedDeliverablesForTest = (...args) => ordinary().plannerDroppedDeliverablesForTest(...args);
export const assertPlannerPreservesDeliverablesForTest: typeof import('./ordinary-registration').assertPlannerPreservesDeliverablesForTest = (...args) => ordinary().assertPlannerPreservesDeliverablesForTest(...args);
export const runLegacySubagentForTest: typeof import('./ordinary-registration').runLegacySubagentForTest = (...args) => ordinary().runLegacySubagentForTest(...args);
export const resolvePiCommand: typeof import('./ordinary-registration').resolvePiCommand = (...args) => ordinary().resolvePiCommand(...args);
export const adaptiveSupervisionV1Mode: typeof import('./ordinary-registration').adaptiveSupervisionV1Mode = (...args) => ordinary().adaptiveSupervisionV1Mode(...args);
export const runAdaptiveSupervisionV1Fixture: typeof import('./ordinary-registration').runAdaptiveSupervisionV1Fixture = (...args) => ordinary().runAdaptiveSupervisionV1Fixture(...args);
