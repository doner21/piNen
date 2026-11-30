import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createRequire } from "node:module";
const { selection } = createRequire(import.meta.url)("../../agent/shared-login/selector.cjs");
import { atomicWriteJsonSync } from "./run-state";
import { observeHostPublication } from "./host-publications";
import { readRunProcessTrees, type RetryPredecessorEvidence } from "./process-generation";
import { sanitizeWorkerFailureDiagnostics } from "./streaming-redactor.cjs";
import type { ActionEvidenceLedger } from "./action-evidence";

/** Positive host effect proof, not a role name or a net diff. Unused bash is
 * harmless; executed bash needs an authenticated confined-operation receipt.
 * Auth, rate limiting, protocol/response failures and policy refusals are not
 * transport replacements. Diagnostics are allowlisted host observations. */
export function eligibleToolTransportReplacement(input: {
  diagnostics: unknown; telemetryComplete: boolean;
  tools: { total: number; mutating: number }; enforcedReadOnly: boolean;
  actionEvidence?: ActionEvidenceLedger;
}): boolean {
  const facts = sanitizeWorkerFailureDiagnostics(input.diagnostics), ledger = input.actionEvidence;
  const safety = ledger?.replacementSafety;
  const monotonic = safety?.schemaVersion === 1 && !!safety.launchId && !safety.unsafe && !safety.unknown
    && safety.started === input.tools.total && safety.completed === input.tools.total
    && safety.safeReads + safety.confinedChecks === input.tools.total && input.tools.mutating <= safety.confinedChecks;
  const completeTools = safety ? monotonic : ledger?.schemaVersion === 1 && ledger.source === "host-jsonl-tool-events"
    && ledger.incompleteEntries === 0 && ledger.omittedEntries === 0 && ledger.omittedCompletedEntries === 0
    && ledger.totalEntries === input.tools.total && ledger.totalCompletedEntries === input.tools.total
    && ledger.entries.length === input.tools.total && ledger.entries.every(entry => entry.status === "completed" && ["read", "grep", "find", "ls"].includes(entry.toolName));
  return completeTools === true && input.enforcedReadOnly && input.telemetryComplete && input.tools.total > 0 && (monotonic || input.tools.mutating === 0)
    && facts?.structuredMetadata === "present" && !transportRetryExcluded(facts)
    && facts.httpStatus === undefined && facts.diagnostics.length > 0
    && facts.diagnostics.at(-1)?.type === "provider_transport_failure" && facts.diagnostics.at(-1)?.fallbackTransport === undefined;
}

/** An excluded structured category wins over contradictory transport prose. */
export function transportRetryExcluded(diagnostics: unknown): boolean {
  const facts = sanitizeWorkerFailureDiagnostics(diagnostics);
  if (!facts) return false;
  return facts.retryExcluded === true || [facts, ...facts.diagnostics].some(item =>
    item.httpStatus !== undefined || /Authentication|PermissionDenied|RateLimit|BadRequest|Abort|Protocol|Syntax/.test(item.errorName ?? "")
    || /auth|api_key|permission|rate_limit|usage_limit|quota|policy|context_length|invalid_request|ABORT/.test(item.errorCode ?? ""));
}

export class SubagentTransportReplacementError extends Error {
  readonly info = { code: "worker_transport_replacement", retryAllowed: false, retryEligible: true, retryAttempted: false, mutationAmbiguous: false };
  constructor() { super("PROVIDER_TRANSPORT_FAILURE: first tool-using read-only attempt lost its report; preserve failure; only one fresh same-route replacement after proven whole-tree closure."); this.name = "SubagentTransportReplacementError"; }
}

export interface InfrastructureRetryOptions {
  /** Stable original phase/task identity, not a continuation's prompt or spawn index. */
  identity?: string;
  file?: string;
  /** Compatibility with prompt-keyed PEV claims: never replenish a same-attempt claim. */
  legacyClaim?: { file: string; identity: string; phaseName: string };
}
/** One logical operation owns every predecessor, including mixed policy/auth
 * attempts. Consumption is committed only at the final synchronous spawn seam. */
export interface PolicyRetryBudget {
  entitlement?: import("./run-admission").AttemptRecord["entitlement"];
  used: boolean;
  retain: (evidence: RetryPredecessorEvidence) => void;
  beforeDispatch: () => void;
  readonly predecessors: readonly RetryPredecessorEvidence[];
  resumePolicy?: OriginalPhaseEvidence;
  transportReplacement?: boolean;
  assertRoute?: (route: RetryRoute) => void;
  assertTargets?: () => void;
  /** Production verifier operations must not enter unrelated retry mechanisms. */
  transportManaged?: boolean;
  targetBinding?: string;
}
export interface RetryRoute { provider: string; model: string; modelArgument?: string; api?: string; baseUrl?: string; }
export interface OriginalPhaseEvidence { phaseResultFile?: string; phaseLogFile?: string; }
interface RetryState {
  version: 1;
  binding: string;
  status: "running" | "waiting" | "consumed" | "settled" | "failed";
  restoration: "unconfirmed" | "refused" | "confirmed";
  originalEvidence?: OriginalPhaseEvidence;
  policyRetryConsumed?: boolean;
  predecessors?: RetryPredecessorEvidence[];
  pendingPolicy?: boolean;
  transportReplacement?: boolean;
  transportReplacementConsumed?: boolean;
  targetBinding?: string;
}

/** No worker claim, local expiry, file modification or elapsed time is proof.
 * Read ONLY an explicitly isolated store. Disable credential mutation and ambient
 * auth, then require a fresh successful no-tool response on the frozen route.
 * No provider error/response is persisted. No refresh owner is introduced. */
export async function confirmIsolatedRoute(route: RetryRoute): Promise<boolean> {
  try {
    // This legacy restoration operation cannot borrow supported broker-backed
    // SDK credentials. Shared selection (including conflicts) therefore refuses
    // before inspecting any isolated auth or constructing another auth owner.
    if (selection()) return false;
    const dir = process.env.PI_CODING_AGENT_DIR;
    if (!dir || !path.isAbsolute(dir) || /(?:^|[\\/])\.pi(?:[\\/]|$)/i.test(dir) || realpathSync(dir) !== path.resolve(dir)) return false;
    for (let p = dir;; p = path.dirname(p)) {
      if (lstatSync(p).isSymbolicLink()) return false;
      if (p === path.dirname(p)) break;
    }
    const file = path.join(dir, "auth.json"), stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return false;
    const supplied = JSON.parse(readFileSync(file, "utf8"))[route.provider];
    // This operation does not renew OAuth. Explicit manual provisioning remains
    // necessary where no independent renewal owner exists.
    if (!supplied || supplied.type === "oauth" && (!Number.isFinite(supplied.expires) || supplied.expires <= Date.now() + 300_000)) return false;
    const apiKey = supplied.type === "oauth" ? supplied.access : supplied.type === "api_key" ? supplied.key : undefined;
    if (typeof apiKey !== "string" || !apiKey) return false;
    const runtime = await ModelRuntime.create({
      credentials: { read: async (provider: string) => provider === route.provider ? structuredClone(supplied) : undefined,
        list: async () => [{ providerId: route.provider, type: supplied.type }],
        delete: async () => { throw new Error("RESTORATION_PROBE_CANNOT_MUTATE"); },
        modify: async () => { throw new Error("RESTORATION_PROBE_CANNOT_RENEW"); } },
      modelsPath: path.join(dir, "models.json"), modelsStorePath: path.join(dir, "models-store.json"),
      allowModelNetwork: false, refreshOnCreate: false,
    });
    const model = runtime.getModel(route.provider, route.model);
    if (!model || model.provider !== route.provider || model.id !== route.model
      || route.api !== undefined && model.api !== route.api || route.baseUrl !== undefined && model.baseUrl !== route.baseUrl) return false;
    const challenge = randomBytes(16).toString("hex");
    const result = await runtime.completeSimple(model, { messages: [{ role: "user", content: `Reply with exactly ${challenge}`, timestamp: Date.now() }] }, { apiKey, env: {}, maxRetries: 0 });
    return ["stop", "end_turn"].includes(result.stopReason) && !result.errorMessage
      && result.content.every(block => block.type !== "toolCall")
      && result.content.map(block => block.type === "text" ? block.text : "").join("").trim() === challenge;
  } catch { return false; }
}

/** The physical reducer consumes retry entitlement in the same authorization as
 * its charge. Eligibility is observation-only; legacy retry files are read-only
 * and inspection-only. No writable retry claim/counter is an admission route. */
export async function withInfrastructureRetry<T>(input: {
  options?: InfrastructureRetryOptions;
  admission: import("./run-admission").AdmissionContext;
  identity: string;
  originalEvidence?: OriginalPhaseEvidence;
  launch: (retry: boolean, evidence?: OriginalPhaseEvidence, policyRetry?: PolicyRetryBudget) => Promise<T>;
  eligible: (error: unknown) => boolean;
  replacementEligible?: (error: unknown) => boolean;
  policyEligible?: (error: unknown) => boolean;
  refused: (attempted: boolean, allowed?: boolean) => Error;
  assess: (evidence: readonly RetryPredecessorEvidence[]) => unknown;
  blocked: (error: unknown) => boolean;
  transportManaged?: boolean;
  assertTargets?: () => void;
  targetBinding?: string;
}): Promise<T> {
  const context = input.admission;
  if (!context) throw new Error("RUN_ADMISSION_CONTEXT_REQUIRED");
  context.store.assert(context);
  if (input.options?.file && existsSync(input.options.file) || input.options?.legacyClaim?.file && existsSync(input.options.legacyClaim.file)) throw new Error("LEGACY_RETRY_INSPECTION_ONLY");
  const predecessors: RetryPredecessorEvidence[] = [];
  let route: RetryRoute | undefined;
  const policyRetry: PolicyRetryBudget = {
    used: false, predecessors, transportManaged: input.transportManaged, targetBinding: input.targetBinding,
    retain(pin) { predecessors.push(structuredClone(pin)); },
    beforeDispatch() { context.store.assert(context); if (predecessors.length) input.assess(predecessors); },
    // Exhaustive unchanged-target proof authorizes a transport replacement,
    // not the initial ordinary launch. Host publications within a supported
    // in-workspace run root still make replacement causation UNKNOWN.
    assertTargets() { if (policyRetry.transportReplacement) input.assertTargets?.(); },
    assertRoute(candidate) {
      if (route && JSON.stringify(route) !== JSON.stringify(candidate)) throw new Error("INFRASTRUCTURE_RETRY_ROUTE_CHANGED");
      route ??= structuredClone(candidate);
    },
  };
  try { return await input.launch(false, input.originalEvidence, policyRetry); }
  catch (error) {
    if (context.store.read().policy.retries < 1) {
      if (input.eligible(error)) throw input.refused(false, false);
      throw error;
    }
    if (input.blocked(error) || !input.options) throw error;
    const replacement = input.replacementEligible?.(error) === true;
    const policy = input.policyEligible?.(error) === true;
    if (!replacement && !policy && !input.eligible(error)) throw error;
    input.assess(predecessors);
    if (replacement) input.assertTargets?.();
    else if (!policy && (!route || !await confirmIsolatedRoute(route))) throw input.refused(false);
    input.assess(predecessors);
    policyRetry.used = true; policyRetry.transportReplacement = replacement;
    if (policy) policyRetry.resumePolicy = input.originalEvidence;
    policyRetry.entitlement = { kind: "retry", key: input.options.identity ?? input.identity, limit: 1 };
    return input.launch(true, input.originalEvidence, policyRetry);
  }
}
