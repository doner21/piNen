import type { AgentSessionRuntime } from '../../sdk/dist/core/agent-session-runtime.js';
import type { CooperativeReplacementRequest, CooperativeReplacementResult } from '../../sdk/dist/core/cooperative-replacement.js';
import type { ExtensionAPI } from '../../sdk/dist/core/extensions/types.js';
/** Launch configuration; NOT accepted by the own-notes recovery request. */
export interface WindowRuntimeRequest {
 folder: string;
 agentDir: string;
 launchDir: string;
 piCli: string;
 label: string;
 instruction?: string;
 /** Bounded DATA only; the launcher writes one fresh public models.json before services. */
 handover?: {
  operation: string;
  selected: Readonly<{ provider: string; id: string; api: string; baseUrl: string; thinkingLevel: string }>;
  modelDefinition: Readonly<Record<string, unknown>>;
  notes: string;
  predecessor: Readonly<Record<string, unknown>>;
 };
 sharedLoginDir?: string;
 telegramExtension?: string;
 telegramRuntime?: string;
 declarationOrigin?: Readonly<Record<string, unknown>>;
 [key: string]: unknown;
}
declare const selectionBrand: unique symbol;
/** Exact target-issued identity; copying this object's shape grants nothing. */
export interface OwnNotesSelection { readonly [selectionBrand]: never; }
export interface OwnNotesRequest {
 readonly expectedTargetId: string;
 readonly expectedSessionId: string;
 readonly selection: OwnNotesSelection;
}
export interface OwnNotesRefusal { readonly status: 'refused'; readonly reason: string; }
/** Owning target only. Paths must never be accepted from a recovery requester. */
export interface OwnNotesSelector {
 readonly targetId: string;
 readonly sessionId: string;
 select(absoluteFile: string): Promise<{ status: 'selected'; selection: OwnNotesSelection } | OwnNotesRefusal> | OwnNotesRefusal;
 revoke(): { status: 'revoked' } | OwnNotesRefusal;
}
export interface OwningWindowHost {
 runtime: AgentSessionRuntime;
 sdk: typeof import('../../sdk/dist/index.js');
 /** Source-owned initial participation; absence is ordinary unsupported mode. */
 continuationParticipation?: import('../../sdk/dist/core/cooperative-participation.js').CooperativeParticipation;
 /** Existing general owning-host API, distinct from path-free recovery. */
 replaceSessionPrepared(options?: Pick<CooperativeReplacementRequest, 'parentSession' | 'setup' | 'kickoff'>): Promise<CooperativeReplacementResult>;
 /** One explicitly approved root per current target generation; never enables recovery. */
 registerOwnNotes(absoluteDirectory: string): Promise<{ status: 'registered'; selector: OwnNotesSelector } | OwnNotesRefusal>;
 replaceSessionFromOwnNotes(request: OwnNotesRequest): Promise<CooperativeReplacementResult>;
}
export function createRuntime(request: WindowRuntimeRequest, requestFile?: string): Promise<OwningWindowHost>;
export function switchAdmission(request: WindowRuntimeRequest, expectedDirectory: string | undefined): (pi: ExtensionAPI) => void;
export function main(requestFile?: string, presentation?: { present?: (runtime: AgentSessionRuntime) => unknown | Promise<unknown> }): Promise<unknown>;
