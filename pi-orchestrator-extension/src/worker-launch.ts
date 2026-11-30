/**
 * Layer A — Substrate
 * ==================
 * Role-agnostic safety and plumbing only. This module contains no
 * shape-specific orchestration concepts. It provides the bounded
 * infrastructure that every orchestration shape builds on.
 *
 * GUARANTEE: The substrate enforces hard non-negotiable caps. No shape,
 * no matter what it requests, can run forever or spawn unbounded subagents.
 * Bounded / cannot-run-forever is a **substrate guarantee**.
 *
 * SHAPE-OWNED: The *meaning* of termination (e.g. "make 3 passes",
 * "majority vote requires at least 3 passes") is **shape-owned**. The
 * substrate only enforces that whatever iterations/spawns the shape
 * requests are clamped to safe, finite limits.
 */

import {
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  createAgentSession,
  getAgentDir,
  resolveCliModel,
} from "@earendil-works/pi-coding-agent";
import { spawn, type SpawnOptions } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import type { Readable } from "node:stream";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { refreshLiveStatus, requestLiveStatusRefresh, reduceSilenceAlarms, type SilenceAlarm, type LiveStatusOptions } from "./live-status";
import { CommandTimesCollector, mergeCommandTimes, readRunCommandTimes, type CommandTimes, type CommandTimingClocks, type CommandTimingContext } from "./command-times";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const { resolveRuntime, observeRuntime, unobservedRuntime, freshnessLine, workerPreparationInputs } = createRequire(import.meta.url)("../../agent/extensions/lib/runtime-freshness.cjs");

import type { FrozenTestAuthorizationPolicy, FrozenTestAuthorizationEntrypoint, WorkerExecutionConstraints, StandardTestScope, StandardTestObservation } from "./types";
import { STANDARD_TEST_BINDING_FLAG, type StandardTestBinding } from "./worker-standard-test-dispatch.ts";
const standardTests = createRequire(import.meta.url)("../../agent/extensions/lib/standard-test-operations.cjs");
const startupTiming = createRequire(import.meta.url)("./startup-timing.cjs");
const standardBootstrap = createRequire(import.meta.url)("../../agent/skills/headless-orchestration/scripts/node-test-bootstrap.cjs");
import {
  emptyToolCallSummary,
  recordToolCall,
  parseProviderError,
  formatProviderError,
  type ToolCallSummary,
  type ProviderHealthError,
} from "./judgment";
import { getPiChildFirstJsonTimeoutMs, isPiJsonProtocolEvent, resolvePiChildCommand, resolvePiCommandOverride, revalidatePiChildCommand, resolvePiChildPreparationCommand } from "./child-launch.ts";
import { RunStateStore, atomicWriteJsonSync, phaseLogPathFor, phaseResultPathFor, runDirFor, registerPhysicalPhaseAttempt, retainTerminalWriterFailure, checkpointReportedWriterAttempt } from "./run-state";
import { RunAdmissionStore, consumedCharge, cleanAttempt, type AdmissionContext, type AttemptRecord, type LaunchOutcome } from "./run-admission";
import { readContinuationContract, type ContinuationRoute } from "./executor-recovery/contract-types";
import { assertWorkerPromptFitsCapacity, type ContextBudget } from "./executor-recovery/budget-estimator";
import { createConfinedCheckAuthority, CONFINED_CHECK_INSTRUCTIONS } from "./confined-check";
import { createTransportTargetGuard, isRoleContextExhaustion, isRoleRecoveryHandoff, RoleContextExhaustionError, type RoleRecoveryEvidence } from "./role-recovery";
import { NO_FORCE_KILL_GUARD_READY_MARKER } from "./worker-readiness";
import { NO_OUTPUT_MONITOR_READY_MARKER } from "./worker-readiness";
import { ActionEvidenceCollector as UnobservedActionEvidenceCollector, type ActionEvidenceCollectorOptions, type ActionEvidenceLedger } from "./action-evidence";
import { beginHostPublication, observeHostPublication } from "./host-publications";
import { decideProtectedAreaPermission } from "./supervision";
import { prepareOwnedWorker, activateOwnedWorker, type OwnedWorkerHandle } from "./worker-ownership";
import { assertHealthOnlyRequest } from "./health-only-fence.cjs";
import { NativeJobTracker, ProcessGenerationTracker, readRunProcessTrees, assessResultProcessTrees, assessRetryPredecessors, processTreesDigest, phaseSettlement, RetryCleanupError, type RetryPredecessorEvidence, type ProcessTreeInventory } from "./process-generation";
import { withInfrastructureRetry, eligibleToolTransportReplacement, SubagentTransportReplacementError, type InfrastructureRetryOptions } from "./infrastructure-retry";
export { eligibleToolTransportReplacement, transportRetryExcluded, SubagentTransportReplacementError } from "./infrastructure-retry";
import { WorkerTerminalState, IncompleteWorkerReportError, type WorkerTerminal } from "./worker-terminal";
export { WorkerTerminalState, IncompleteWorkerReportError } from "./worker-terminal";
import { sanitizeWorkerText, sanitizeWorkerValue, WorkerProtocolSanitizer, projectWorkerFailureDiagnostics, sanitizeWorkerFailureDiagnostics, type WorkerFailureDiagnostics } from "./streaming-redactor.cjs";

/** Keep attribution at the host adapter, without changing journal authority.
 * Both legacy and substrate launchers use this collector; isolated admission
 * probes can still inject the original collector boundary unchanged. */
export class ActionEvidenceCollector extends UnobservedActionEvidenceCollector {
  private readonly publicationFile: string | undefined;

  constructor(options: ActionEvidenceCollectorOptions = {}) {
    const finishPublication = beginHostPublication([options.cancellationJournalFile]);
    try { super(options); } finally { finishPublication(); }
    this.publicationFile = options.cancellationJournalFile;
  }

  override observe(event: unknown): void {
    observeHostPublication([this.publicationFile], () => super.observe(event));
  }
}

// Only this producer can attach observations to an execution failure. Error
// properties/worker JSON are not authority, and lookup never reads a sidecar.
const standardTestFailureObservations = new WeakMap<object, StandardTestObservation[]>();
function retainStandardTestFailure<T>(error: T, observations: StandardTestObservation[] | undefined): T {
  if (error && typeof error === "object" && observations) standardTestFailureObservations.set(error, structuredClone(observations));
  return error;
}
export function standardTestOperationsForFailure(error: unknown): StandardTestObservation[] | undefined {
  const observations = error && typeof error === "object" ? standardTestFailureObservations.get(error) : undefined;
  return observations ? structuredClone(observations) : undefined;
}

// ── Re-exported agent profile (role-agnostic shape) ────────────────────────

export interface AgentProfile {
  name: string;
  description?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  /** Internal provenance retained when Pi settings supplied this route field. */
  providerIsPiDefault?: boolean;
  /** Internal provenance retained so saved model IDs use exact getModel semantics. */
  modelIsPiDefault?: boolean;
  tools?: string[];
  skills?: string[];
  agencyLevel?: string | number;
}

// ── Hard non-negotiable caps ───────────────────────────────────────────────

/**
 * Substrate-level hard limits. No shape can request more than these.
 * These are enforced at the substrate boundary before any work starts.
 *
 * - MAX_TOTAL_SPAWNS: absolute ceiling on subagent process spawns across
 *   the entire orchestration. Once hit, no further spawns are permitted.
 * - ABSOLUTE_MAX_ITERATIONS: absolute ceiling on the number of bounded
 *   iteration loops any shape may perform. The substrate clamps
 *   every shape-requested iteration value to this cap.
 */
export const SUBSTRATE_CAPS = {
  /** Absolute maximum subagent spawns (pipe ceiling). */
  MAX_TOTAL_SPAWNS: 200,
  /** Absolute maximum iterations any shape may request. Clamped here. */
  ABSOLUTE_MAX_ITERATIONS: 50,
} as const;

// ── Monotonic spawn-ceiling guard ──────────────────────────────────────────

/**
 * Monotonic spawn-ceiling guard.
 *
 * Guarantees:
 * - The total number of subagent spawns never exceeds `cap`.
 * - Spawns are counted monotonically (only increase).
 * - Checking and incrementing is atomic from the caller's perspective.
 *
 * The `cap` itself is clamped to SUBSTRATE_CAPS.MAX_TOTAL_SPAWNS on
 * construction, so even a shape that passes an absurdly high value is
 * bounded by the substrate.
 */
/** Read-only scope projection. Local shape limits are predicates in the same
 * authorization transaction, not separately consumed caller reservations. */
export class SpawnGuard {
  readonly cap: number;
  readonly admission: AdmissionContext;
  constructor(admission: AdmissionContext, requestedCap: number) {
    if (!admission) throw new Error("RUN_ADMISSION_CONTEXT_REQUIRED");
    this.admission = admission; this.cap = clampSpawnCeiling(requestedCap);
  }
  batch(key: string, operation?: string): AdmissionContext {
    return { ...this.admission.store.workBatch(`${this.admission.batchId}:${key}`), ...(operation ? { operation } : {}), scope: { id: this.admission.batchId, cap: this.cap } };
  }
  get spawned(): number { return this.admission.store.read().attempts.filter(a => (a.scope?.id === this.admission.batchId || a.batchId === this.admission.batchId) && a.consumed).length; }
  get remaining(): number { return Math.max(0, this.cap - this.spawned); }
  wouldFit(count: number): boolean { return this.spawned + count <= this.cap; }
  raiseCeiling(requestedCap: number): number {
    const cap = clampSpawnCeiling(requestedCap);
    if (cap > this.admission.store.read().policy.cap) this.admission.store.transact({ type: "cap", cap });
    if (cap > this.cap) (this as { cap: number }).cap = cap;
    return this.cap;
  }
}

// ── Clamping helpers ───────────────────────────────────────────────────────

/**
 * Clamp a shape-requested spawn ceiling through the substrate hard cap.
 * Every shape MUST pass its ceiling value through this function to
 * ensure the bounded/cannot-run-forever guarantee.
 */
export function clampSpawnCeiling(requested: number): number {
  return Math.max(1, Math.min(Math.trunc(requested), SUBSTRATE_CAPS.MAX_TOTAL_SPAWNS));
}

/**
 * Clamp a shape-requested iteration / attempt count through the
 * substrate hard cap. Shapes own the *meaning* of iterations
 * (e.g. retries, votes, rounds), but the substrate ensures they
 * cannot request an unbounded number.
 */
export function clampIterations(requested: number): number {
  return Math.max(1, Math.min(Math.trunc(requested), SUBSTRATE_CAPS.ABSOLUTE_MAX_ITERATIONS));
}

// ── Subagent result ────────────────────────────────────────────────────────

export interface SubagentResult {
  standardTestOperations?: StandardTestObservation[];
  runtimeFreshness?: Record<string, unknown>;
  runtimeFreshnessLine?: string;
  contextBudget?: ContextBudget;
  admissionAttemptId?: string;
  admissionAttemptIds?: string[];
  launchOutcome?: LaunchOutcome;
  terminal?: WorkerTerminal;
  transportReplacement?: { firstFailureResult?: string; firstFailureLog?: string; replacementResult?: string; firstFailureDiagnostics?: WorkerFailureDiagnostics };
  /** Allowlisted observations only; never success/retry/cleanup authority. */
  failureDiagnostics?: WorkerFailureDiagnostics;
  agentName: string;
  provider?: string;
  model?: string;
  task: string;
  text: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  events: number;
  /** Substantive role recovery; partial workers never become terminal results. */
  roleRecovery?: RoleRecoveryEvidence;
  /** Set by recovery/quality layer when subagent output appears truncated. */
  truncated?: boolean;
  /** Set by recovery layer when the subagent signalled context exhaustion. */
  contextExhaustionSignal?: boolean;
  /**
   * Effect-evidence telemetry: tool executions observed in the child's
   * JSONL stream. `mutating` counts write/edit/bash-class tools.
   */
  toolCalls?: ToolCallSummary;
  /** Explicit complete zero-tool observation for health-only acceptance. */
  toolTelemetryComplete?: boolean;
  /** Host-owned, chronological, secret-safe completed tool action evidence. */
  actionEvidence?: ActionEvidenceLedger;
  commandTimes?: CommandTimes;
  /** Transient assistant/transport failures cleared by the child's successful auto-retry lifecycle. */
  recoveredAssistantFailures?: string[];
  /** Cumulative kernel process generations, including reparented helpers. */
  processTree?: ProcessTreeInventory;
  processTrees?: ProcessTreeInventory[];
  /** Provider-refusal recovery telemetry, present when one safe reworded retry occurred. */
  providerRefusal?: ProviderRefusalInfo;
}

// ── spawnSubagent ──────────────────────────────────────────────────────────

/**
 * Complete capability set for inspection-only workers. Keep this list limited
 * to Pi's non-mutating built-ins: `--tools` is an allowlist across built-in,
 * extension, and custom tools, while `--no-extensions` prevents extension
 * discovery entirely.
 */
export const READ_ONLY_EVIDENCE_TOOLS = Object.freeze([
  "read",
  "grep",
  "find",
  "ls",
] as const);

/**
 * Visible-main verifier capability fence. Bash is available for machine
 * evidence collection, while edit/write and every extension/custom tool stay
 * absent. Workspace snapshots enforce the verifier's read-only effect policy.
 */
export const VERIFIER_EVIDENCE_TOOLS = Object.freeze([
  ...READ_ONLY_EVIDENCE_TOOLS,
  "bash",
] as const);

export interface SpawnSubagentOptions {
  /** Original admitted scope and semantic role, supplied only by the producer. */
  standardTestScope?: StandardTestScope;
  standardTestRole?: "coder" | "reviewer";
  admission: AdmissionContext;
  executorContinuation?: ContinuationRoute;
  /** Shape-local bound evaluated by the sole physical authorization. */
  admissionScope?: SpawnGuard;
  infrastructureRetry?: InfrastructureRetryOptions;
  commandTimingClocks?: CommandTimingClocks;
  commandTimingContext?: CommandTimingContext;
  /** Host observations retained before a defensive provider retry starts. */
  commandTimingPrior?: CommandTimes;
  /** Agent profiles map for resolving agent configuration. */
  agents: Map<string, AgentProfile>;
  /** Working directory for the spawned process. */
  cwd: string;
  /** Whether to permit local-model providers (ollama, lmstudio, etc.). */
  allowLocalModel: boolean;
  /** Callers that own a disposable cwd must retain it through native/stdio close. */
  waitForSettlement?: boolean;
  /** AbortSignal to request pause/detachment without process control. */
  signal?: AbortSignal;
  /** Optional inherited model/provider from the parent call context. */
  inheritedModel?: { provider?: string; model?: string };
  /** Optional progress callback. */
  onProgress?: (text: string) => void;
  /** Optional per-spawn model/provider override with internal default provenance. */
  modelOverride?: {
    model?: string;
    provider?: string;
    modelIsPiDefault?: boolean;
    providerIsPiDefault?: boolean;
  };
  /** Host-owned raw stdout/stderr streaming log. */
  phaseLogFile?: string;
  /** Host-owned incremental heartbeat and terminal-result publication. */
  phaseResultFile?: string;
  /**
   * Abort-survivor mode (ABORT-RESUME-DESIGN.md): when the AbortSignal fires,
   * do NOT kill the child. Instead persist a survivor manifest, reject the
   * awaiting promise with SubagentDetachedError, keep collecting the child's
   * JSONL output in the background, and write the full SubagentResult to
   * `resultFile` when the child eventually closes. Opt-in per spawn; spawns
   * without this option keep exact kill-on-abort semantics.
   */
  abortSurvival?: {
    resultFile: string;
    manifestFile: string;
    phaseName?: string;
    phaseIndex?: number;
    /** Optional reason predicate; false keeps normal kill-on-abort behavior. */
    shouldDetach?: (reason: unknown) => boolean;
    /** Keep collecting this owned child until it settles instead of detaching on host pause. */
    settleOnAbort?: boolean;
  };
  /**
   * True for phases that may mutate files. A terminal assistant/transport error
   * after such a child was launched is ambiguous: the child may already have
   * changed disk. It must surface as a no-retry result-lost/candidate state,
   * never as permission to auto-respawn the phase.
   */
  phaseMutates?: boolean;
  /**
   * Restrict the child to READ_ONLY_EVIDENCE_TOOLS regardless of its profile.
   * This is an exact allowlist: bash, write, edit, orchestration, and all
   * mutation-capable extension/custom tools remain unavailable.
   */
  readOnly?: boolean;
  /**
   * Use the verifier evidence fence (read/grep/find/ls/bash). This does not
   * grant edit/write/extensions; callers must enforce no effects by snapshot.
   */
  verifier?: boolean;
  /** Declared external read-only targets included in per-attempt retry proof. */
  externalEvidenceRoots?: string[];
  /** Internal recursion fence: provider refusals may be reworded at most once. */
  providerRefusalRetryAttempt?: 0 | 1;
  policyRetryBudget?: import("./infrastructure-retry").PolicyRetryBudget;
  /** Typed context exhaustion for planner/verifier recovery, after settlement. */
  recoverableRole?: "planner" | "verifier";
  /** Health probes must surface provider policy/refusal failures immediately. */
  disableProviderRefusalRetry?: boolean;
  /** Opt-in worker policy frozen by the orchestration mission. */
  workerExecutionConstraints?: WorkerExecutionConstraints;
}

/** Absolute explicit-extension path used only by guarded worker launches. */
export const WORKER_EXECUTION_CONSTRAINTS_EXTENSION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "worker-execution-constraints.ts",
);

/**
 * Host-owned bash monitor loaded for every worker. It preserves Pi's bash
 * schema while supervising only authenticated, directly launched test children.
 */
export const WORKER_NO_OUTPUT_MONITOR_EXTENSION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "worker-no-output-monitor.ts",
);
export const WORKER_MONITOR_BOOTSTRAP_EXTENSION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "worker-monitor-bootstrap.ts",
);

/**
 * Thrown instead of "Subagent <name> aborted." when abort-survivor mode is
 * active: the child is still running and its result will be persisted to
 * `resultFile`. Callers should persist the detachment and surface a resume
 * hint rather than treating this as a plain failure.
 */
export class SubagentDetachedError extends Error {
  readonly manifest: {
    pid: number | undefined;
    agentName: string;
    phaseName: string;
    phaseIndex: number;
    startedAt: number;
    detachedAt: string;
    resultFile: string;
  };

  constructor(agentName: string, manifest: SubagentDetachedError["manifest"]) {
    super(
      `Subagent ${agentName} detached (abort-survivor mode): child pid=${manifest.pid} continues in the background; ` +
        `its result will be written to ${manifest.resultFile}.`,
    );
    this.name = "SubagentDetachedError";
    this.manifest = manifest;
  }
}

export interface SubagentTerminalAmbiguousInfo {
  code: "AMBIGUOUS_COMPLETION" | "RESULT_LOST_AFTER_MUTATION";
  retryAllowed: false;
  resultLost: boolean;
  agentName: string;
  errorMessage: string;
  exitCode: number | null;
  stderr: string;
  assistantFailures: string[];
  phaseResultFile?: string;
  candidate?: SubagentResult;
}

export function isInfrastructureFailure(failures: string[]): boolean {
  return /type=(?:auth|rate_limit|network)\b|authentication|unauthorized|\b401\b|\b403\b|oauth|(?:token.*expired|expired.*token)|rate.limit|quota|provider.*(?:fail|unavailable)|fetch failed|econnreset/i.test(failures.join("; "));
}

/** Only a complete tool-event stream can establish that no tool ran. */
export function isNoToolInfrastructureFailure(failures: string[], tools: ToolCallSummary, telemetryComplete: boolean): boolean {
  return telemetryComplete && tools.total === 0 && tools.mutating === 0 && isInfrastructureFailure(failures);
}

/** Host-classified diagnostics only. Keep metadata separate from exception text
 * and retry authority; attaching it never makes an error retry-eligible. */

function classifyProviderHealthError(raw: string, provider?: string, model?: string): Readonly<ProviderHealthError> {
  const classified = parseProviderError(raw);
  // The classifier owns category/message policy. Copy only its safe fields,
  // bind identity to the admitted route, and reject malformed reset payloads.
  const reset = classified.resetsAt;
  const validReset = reset !== undefined && (
    /^\d{1,13}$/.test(reset) && Number.isSafeInteger(Number(reset))
    || /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i.test(reset) && Number.isFinite(Date.parse(reset))
  );
  return Object.freeze({ type: classified.type, message: classified.message,
    ...(provider ? { provider } : {}), ...(model ? { model } : {}),
    ...(validReset ? { resetsAt: reset } : {}) });
}


export class SubagentInfrastructureError extends Error {
  readonly info = { code: "worker_infrastructure" as const, retryAllowed: true, retryEligible: true, retryAttempted: false, mutationAmbiguous: false, toolTelemetryComplete: true, toolCalls: { total: 0, mutating: 0, byTool: {} } };
  constructor(attempted = false, allowed = !attempted) {
    super("WORKER_INFRASTRUCTURE: recorded auth/provider failure before any tool execution; restoration unconfirmed or the single same-role retry is exhausted.");
    this.info.retryAttempted = attempted;
    this.info.retryAllowed = allowed;
    this.name = "SubagentInfrastructureError";
  }
}

export interface ProviderRefusalInfo {
  code: "provider_refused";
  providerMessage: string;
  retryAllowed: boolean;
  retryEligible: boolean;
  retryAttempted: boolean;
  mutationAmbiguous: boolean;
}

export class ProviderRefusalError extends Error {
  readonly info: ProviderRefusalInfo & { agentName: string };

  constructor(agentName: string, info: Omit<ProviderRefusalInfo, "code">) {
    const payload = { code: "provider_refused" as const, agentName, ...sanitizeWorkerValue(info) };
    super(`Subagent ${agentName} provider refusal (code=provider_refused, retryAllowed=${payload.retryAllowed}): ${payload.providerMessage}`);
    this.name = "ProviderRefusalError";
    this.info = payload;
  }
}

/** Detect a terminal provider policy refusal without conflating context/rate/transport failures. */
export function classifyProviderRefusal(value: unknown): Pick<ProviderRefusalInfo, "code" | "providerMessage"> | undefined {
  const structured = providerRefusalMessageCandidates(value, true);
  const fallback = typeof value === "string" ? [value] : providerRefusalMessageCandidates(value, false);
  const message = [...structured, ...fallback].find(isProviderRefusalMessage);
  return message ? { code: "provider_refused", providerMessage: message.trim() } : undefined;
}

/** Capability proof used before any automatic rewording retry. */
export function isProvablyReadOnlySubagent(readOnly: boolean | undefined, tools: readonly string[] | undefined): boolean {
  if (readOnly === true) return true;
  if (!Array.isArray(tools)) return false;
  const allowed = new Set<string>(READ_ONLY_EVIDENCE_TOOLS);
  return tools.every((tool) => {
    const normalized = String(tool).trim();
    return !normalized || normalized === "orchestrate" || allowed.has(normalized);
  });
}

/** Keep frozen criteria while removing provider-triggering implementation language from a one-shot evidence review. */
export function buildProviderRefusalRetryPrompt(task: string): string {
  return [
    "EVIDENCE_ONLY_PROVIDER_REFUSAL_RETRY",
    "Perform a defensive, read-only evidence review. Do not edit files, run shell commands, write code, or provide operational misuse instructions.",
    "Preserve every frozen criterion and return only the originally requested verdict/evidence schema.",
    "BINDING ORIGINAL PROMPT (verbatim; do not reinterpret or rewrite):",
    task,
  ].join("\n\n");
}

function providerRefusalMessageCandidates(value: unknown, structuredOnly: boolean): string[] {
  if (!value || typeof value !== "object") return structuredOnly ? [] : [String(value ?? "")];
  const raw = value as Record<string, unknown>;
  const nestedMessage = raw.message && typeof raw.message === "object" ? raw.message as Record<string, unknown> : undefined;
  const nestedError = raw.error && typeof raw.error === "object" ? raw.error as Record<string, unknown> : undefined;
  const candidates = [
    raw.errorMessage,
    nestedMessage?.errorMessage,
    nestedError?.message,
    nestedMessage?.error && typeof nestedMessage.error === "object" ? (nestedMessage.error as Record<string, unknown>).message : undefined,
  ].filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  if (!structuredOnly && typeof raw.message === "string") candidates.push(raw.message);
  return candidates;
}

function isProviderRefusalMessage(message: string): boolean {
  return /content was flagged for possible (?:cybersecurity|security) risk/i.test(message)
    || /provider (?:policy )?refus(?:al|ed)[\s\S]{0,240}try rephrasing/i.test(message);
}

export class SubagentTerminalAmbiguousError extends Error {
  readonly info: SubagentTerminalAmbiguousInfo;

  constructor(agentName: string, info: Omit<SubagentTerminalAmbiguousInfo, "agentName" | "retryAllowed">) {
    const payload: SubagentTerminalAmbiguousInfo = {
      ...info,
      errorMessage: sanitizeWorkerText(info.errorMessage),
      stderr: sanitizeWorkerText(info.stderr),
      assistantFailures: info.assistantFailures.map(sanitizeWorkerText),
      ...(info.candidate ? { candidate: sanitizeSubagentResult(info.candidate) } : {}),
      agentName,
      retryAllowed: false,
    };
    super(
      `Subagent ${agentName} ended in a terminal ambiguous mutating state ` +
        `(code=${payload.code}, retryAllowed=false): ${payload.errorMessage}`,
    );
    this.name = "SubagentTerminalAmbiguousError";
    this.info = payload;
  }
}

interface SubagentPhaseLogContext {
  runId: string;
  maxSubagents?: number | (() => number);
  allowAutomaticIncrease?: boolean;
}

/** Durable attempt-wide cleanup includes planner, exhausted and refused phases. */
export function getRunProcessTrees(): ReturnType<typeof readRunProcessTrees> | undefined {
  const context = subagentPhaseLogContext.getStore();
  return context ? readRunProcessTrees(runDirFor(context.runId)) : undefined;
}

/** Read all host phase publications, including abandoned/incomplete starts. */
export function getCommandTimesForRun(runId = subagentPhaseLogContext.getStore()?.runId): CommandTimes {
  return readRunCommandTimes(runId ? path.dirname(phaseResultPathFor(runId, 0, "timing")) : undefined);
}

interface AllocatedPhaseEvidence {
  logFile?: string;
  resultFile?: string;
}

const subagentPhaseLogContext = new AsyncLocalStorage<SubagentPhaseLogContext>();
const workerExecutionConstraintContext = new AsyncLocalStorage<WorkerExecutionConstraints>();

/** Bind opt-in constraints to every substrate spawn made by a shape callback. */
export function withWorkerExecutionConstraints<T>(
  constraints: WorkerExecutionConstraints,
  operation: () => Promise<T>,
): Promise<T> {
  const snapshot: WorkerExecutionConstraints = {
    noForceKill: constraints.noForceKill === true,
    ...(constraints.protectedAreaAuthorization
      ? { protectedAreaAuthorization: JSON.parse(JSON.stringify(constraints.protectedAreaAuthorization)) as NonNullable<WorkerExecutionConstraints["protectedAreaAuthorization"]> }
      : {}),
    ...(constraints.testAuthorization
      ? { testAuthorization: JSON.parse(JSON.stringify(constraints.testAuthorization)) as FrozenTestAuthorizationPolicy }
      : {}),
  };
  if (snapshot.testAuthorization) deepFreezeValue(snapshot.testAuthorization);
  if (snapshot.protectedAreaAuthorization) deepFreezeValue(snapshot.protectedAreaAuthorization);
  return workerExecutionConstraintContext.run(Object.freeze(snapshot), operation);
}

/** Bind all substrate spawns in an orchestration dispatch to durable per-phase logs. */
export function withSubagentPhaseLogging<T>(runId: string | undefined, operation: () => Promise<T>, maxSubagents?: number | (() => number), allowAutomaticIncrease = false): Promise<T> {
  if (!runId) return operation();
  return subagentPhaseLogContext.run({ runId }, operation);
}

function allocatePhaseEvidence(agentName: string, explicitLog?: string, explicitResult?: string): AllocatedPhaseEvidence {
  if (explicitLog || explicitResult) {
    return {
      ...(explicitLog ? { logFile: explicitLog } : {}),
      ...(explicitResult
        ? { resultFile: explicitResult }
        : explicitLog?.endsWith(".log")
          ? { resultFile: `${explicitLog.slice(0, -4)}.result.json` }
          : {}),
    };
  }
  const context = subagentPhaseLogContext.getStore();
  if (!context) return {};
  const evidenceName = `${agentName}-${randomBytes(12).toString("hex")}`;
  return {
    logFile: phaseLogPathFor(context.runId, 0, evidenceName),
    resultFile: phaseResultPathFor(context.runId, 0, evidenceName),
  };
}

/** Resolve the optional byte cap for streamed phase logs. Invalid/absent values preserve unbounded behavior. */
export function configuredPhaseLogMaxBytes(environment: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = environment.PI_ORCHESTRATOR_PHASE_LOG_MAX_BYTES?.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function utf8Tail(buffer: Buffer, maxBytes: number): Buffer {
  if (buffer.length <= maxBytes) return buffer;
  let start = buffer.length - maxBytes;
  // Move past UTF-8 continuation bytes so the retained log remains valid text.
  while (start < buffer.length && (buffer[start] & 0xc0) === 0x80) start += 1;
  return buffer.subarray(start);
}

function replacePhaseLogWithTail(file: string, appended: Buffer, maxBytes: number): void {
  const existing = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
  // Compact below the ceiling to avoid rewriting a large capped file for every
  // subsequent stream event while always preserving the newest event bytes.
  const compactTarget = Math.max(1, Math.floor(maxBytes * 0.75));
  const retainedBytes = appended.byteLength >= maxBytes ? maxBytes : compactTarget;
  const retained = utf8Tail(Buffer.concat([existing, appended]), retainedBytes);
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, retained, { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } finally {
    try { if (existsSync(temporary)) rmSync(temporary, { force: true }); } catch {}
  }
}

export function appendSubagentPhaseLog(file: string | undefined, stream: "stdout" | "stderr" | "host", text: string, protocol?: WorkerProtocolSanitizer): void {
  // stderr chunks can split a credential at any byte. Withhold them rather
  // than persist a prefix before a later callback reveals the credential key.
  let safe = stream === "stderr" ? (text ? "[worker stderr withheld]" : "") : sanitizeWorkerText(text);
  if (stream === "stdout" && text) {
    try {
      const record = JSON.parse(text);
      if (!record || typeof record !== "object") throw new Error("not a protocol record");
      // Direct callers without a stream cursor cannot safely publish deltas.
      safe = JSON.stringify(protocol ? protocol.sanitize(record) : record.type === "message_update"
        ? { type: "message_update", payload: "[partial worker payload withheld]" } : sanitizeWorkerValue(record));
    } catch { safe = "[non-protocol worker stdout withheld]"; }
  }
  observeHostPublication([file], () => appendSubagentPhaseLogUnobserved(file, stream, safe));
}

function appendSubagentPhaseLogUnobserved(file: string | undefined, stream: "stdout" | "stderr" | "host", text: string): void {
  if (!file || !text) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const normalized = text.replace(/\r?\n/g, "\n");
    const terminated = normalized.endsWith("\n") ? normalized : `${normalized}\n`;
    const tagged = terminated.split("\n").slice(0, -1).map((line) => `[${stream}] ${line}\n`).join("");
    const maxBytes = configuredPhaseLogMaxBytes();
    if (maxBytes === undefined) {
      appendFileSync(file, tagged, { encoding: "utf8", mode: 0o600 });
      return;
    }
    const appended = Buffer.from(tagged, "utf8");
    const existingBytes = existsSync(file) ? statSync(file).size : 0;
    if (existingBytes + appended.byteLength <= maxBytes) {
      appendFileSync(file, appended, { mode: 0o600 });
      return;
    }
    replacePhaseLogWithTail(file, appended, maxBytes);
  } catch {
    // Streaming evidence is best-effort and must never change child settlement.
  }
}

/** Host receipt written only after the alarm event reached the launcher progress seam. */
export function acknowledgeNoOutputAlarm(event: unknown, acknowledgementRoot: string): void {
  if (process.env.PI_ORCHESTRATOR_TEST_SUPPRESS_ALARM_ACK === "1") return;
  if (!event || typeof event !== "object") return;
  const raw = event as Record<string, unknown>;
  if (raw.type !== "tool_execution_update") return;
  const partial = raw.partialResult && typeof raw.partialResult === "object" ? raw.partialResult as Record<string, unknown> : undefined;
  const details = partial?.details && typeof partial.details === "object" ? partial.details as Record<string, unknown> : undefined;
  const alarm = details?.noOutputAlarm && typeof details.noOutputAlarm === "object" ? details.noOutputAlarm as Record<string, unknown> : undefined;
  const requestId = typeof alarm?.ackRequestId === "string" ? alarm.ackRequestId : "";
  if (!/^[a-f0-9]{32}$/.test(requestId)) return;
  try {
    mkdirSync(acknowledgementRoot, { recursive: true });
    writeFileSync(path.join(acknowledgementRoot, `${requestId}.ack`), `${new Date().toISOString()}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") return;
  }
}

export interface SubagentPhaseResultPublication {
  runtimeFreshness?: Record<string, unknown>;
  runtimeFreshnessLine?: string;
  schemaVersion: 1;
  kind: "subagent-phase-result";
  status: "running" | "incomplete" | "complete";
  launchId: string;
  agentName: string;
  taskSha256: string;
  startedAt: string;
  heartbeatAt: string;
  heartbeatSequence: number;
  eventCount: number;
  /** Observed child/provider lifecycle counts, not inferred hidden network requests. */
  providerAttemptEvidence?: { agentStarts: number; automaticRetries: number };
  pid?: number;
  processTree?: ProcessTreeInventory;
  processTrees?: ProcessTreeInventory[];
  completedAt?: string;
  terminal?: WorkerTerminal;
  failureDiagnostics?: WorkerFailureDiagnostics;
  incompleteReason?: string;
  /** Settled process/telemetry, NOT a successful worker result. */
  settlement?: "infrastructure_no_tools" | "provider_refused_read_only" | "transport_read_only" | "never_dispatched" | "closed";
  transportFailuresAfterResult?: string[];
  activeSilenceAlarms?: SilenceAlarm[];
  commandTimes?: CommandTimes;
  /** Observed authority retained when the worker cannot be accepted. */
  actionEvidence?: ActionEvidenceLedger;
  standardTestOperations?: StandardTestObservation[];
  result?: SubagentResult;
}

/**
 * Atomically publishes phase liveness and the last fully settled assistant
 * result. The launch binding prevents stale sidecars from an older attempt
 * being promoted. Publication failures are evidence loss only; they never
 * alter the existing conservative subprocess settlement.
 */
export class SubagentPhaseResultRecorder {
  readonly file: string | undefined;
  readonly launchId: string;
  private runtimeFreshness: Record<string, unknown> = unobservedRuntime();
  private readonly agentName: string;
  private readonly task: string;
  private readonly taskSha256: string;
  private readonly startedAt: string;
  private heartbeatSequence = 0;
  private terminal = false;
  /** Evidence loss must never become durable success or a retryable writer. */
  terminalPublicationFailed = false;
  private latestEventCount = 0;
  private agentStarts = 0;
  private automaticRetries = 0;
  private latestPid: number | undefined;
  private lastWriteAt = 0;
  private activeSilenceAlarms: SilenceAlarm[] = [];
  private commandTimes: CommandTimes | undefined;
  private standardTestOperations: StandardTestObservation[] | undefined;

  /** Called at natural transport close, including unsuccessful worker turns. */
  publishStandardTestOperations(observations: StandardTestObservation[]): void {
    if (this.terminal) return;
    this.standardTestOperations = structuredClone(observations);
    this.write({ status: "running" });
  }
  private processTracker: ProcessGenerationTracker | NativeJobTracker | undefined;
  private priorProcessTrackers: Array<ProcessGenerationTracker | NativeJobTracker> = [];
  private lastPublication: (Pick<SubagentPhaseResultPublication, "status"> & Partial<SubagentPhaseResultPublication>) | undefined;

  /** The launcher's admitted command, never ambient paths observed later. */
  bindRuntime(runtime: Record<string, unknown> | undefined): void {
    if (this.terminal) return;
    this.runtimeFreshness = structuredClone(runtime ?? unobservedRuntime());
    this.write(this.lastPublication ?? { status: 'running' });
  }
  get runtimeObservation(): Record<string, unknown> { return structuredClone(this.runtimeFreshness); }

  /** Bind before creation; even an interrupted handshake leaves UNKNOWN, not a
   * fictitious never-dispatched clean phase. Late job-empty facts update the
   * same publication after root completion without replaying any worker. */
  observerAcquiring(): void {
    this.admission?.context.store.transact({ type: "observer_acquiring", id: this.launchId });
  }
  attachOwnership(tracker: NativeJobTracker): void {
    if (this.processTracker) throw new Error("ONE_TRACKER_PER_ATTEMPT");
    this.processTracker = tracker;
    tracker.onChange(() => {
      this.admission?.context.store.transact({ type: "observe", id: this.launchId, tree: tracker.current() });
      const extra = this.lastPublication ?? { status: "running" as const };
      if (!this.admission) this.write(extra); // legacy projection only; new runs publish native facts once through admission
    });
    this.admission?.context.store.transact({ type: "attach", id: this.launchId });
    this.admission?.context.store.transact({ type: "observe", id: this.launchId, tree: tracker.current() });
  }
  private terminalState = new WorkerTerminalState();
  private failureDiagnostics: WorkerFailureDiagnostics | undefined;
  get workerTerminal(): WorkerTerminal { return this.terminalState.current(); }
  get workerFailureDiagnostics(): WorkerFailureDiagnostics | undefined { return this.failureDiagnostics ? structuredClone(this.failureDiagnostics) : undefined; }

  get processTree(): ProcessTreeInventory | undefined { return this.processTracker?.current(); }
  get processTrees(): ProcessTreeInventory[] | undefined {
    return this.priorProcessTrackers.length ? [...this.priorProcessTrackers.map(tracker => tracker.current()), ...(this.processTree ? [this.processTree] : [])] : undefined;
  }
  private sampleProcessTrees(): void {
    for (const tracker of this.priorProcessTrackers) tracker.sample();
    this.processTracker?.sample();
  }

  /** Persist starts immediately, including commands that never settle. */
  publishCommandTimes(ledger: CommandTimes): void {
    if (this.terminal) return;
    this.commandTimes = mergeCommandTimes(this.commandTimes ?? { schemaVersion: 1, entries: [] }, ledger);
    this.write({ status: "running" });
  }

  constructor(file: string | undefined, agentName: string, task: string, startedAt: number, private readonly liveStatusOptions: LiveStatusOptions = {}, commandTimingPrior?: CommandTimes, phaseMutates?: boolean, private readonly admission?: { context: AdmissionContext; id: string }) {
    this.file = file;
    this.agentName = agentName;
    this.task = task;
    this.taskSha256 = createHash("sha256").update(task).digest("hex");
    this.startedAt = new Date(startedAt).toISOString();
    this.launchId = admission?.id ?? `${process.pid}-${startedAt}-${randomBytes(8).toString("hex")}`;
    registerPhysicalPhaseAttempt(this.file, { agentName: this.agentName, launchId: this.launchId, taskSha256: this.taskSha256, ...(phaseMutates !== undefined ? { phaseMutates } : {}) });
    if (commandTimingPrior) this.commandTimes = mergeCommandTimes(commandTimingPrior);
    this.heartbeat(0);
  }

  heartbeat(eventCount: number, pid?: number): void {
    if (this.terminal) return;
    this.latestEventCount = Math.max(this.latestEventCount, Number.isSafeInteger(eventCount) && eventCount >= 0 ? eventCount : 0);
    const pidChanged = pid !== undefined && pid !== this.latestPid;
    if (pid !== undefined) this.latestPid = pid;
    this.heartbeatSequence += 1;
    if (!this.admission && pidChanged && pid !== undefined && !this.processTracker?.current().nativeJob) {
      if (this.processTracker) this.priorProcessTrackers.push(this.processTracker);
      this.processTracker = new ProcessGenerationTracker(pid, undefined, { launchId: this.launchId, phaseId: this.file ?? `in_memory:${this.launchId}` });
    }
    if (pidChanged || Date.now() - this.lastWriteAt >= 1_000) {
      if (!pidChanged) this.sampleProcessTrees();
      this.write({ status: "running" });
    }
  }

  /** Native close belongs only to this recorder's current spawned child. */
  processClosed(pid: number | undefined): void {
    if (pid !== undefined && pid === this.latestPid) this.processTracker?.rootClosed();
  }

  /** Observe matching command output/completion; unrelated heartbeats cannot clear alarms. */
  observeEvent(event: unknown, modelIdentityBound = true): void {
    if (this.terminal || !event || typeof event !== "object") return;
    const observed = event as { type?: string; message?: { role?: string }; willRetry?: boolean };
    const type = String(observed.type);
    this.terminalState.observe(event);
    // Structured provider facts precede progress and any fallible projections.
    if (type === "message_end" && observed.message?.role === "assistant") {
      const terminal = this.workerTerminal;
      this.admission?.context.store.transact({ type: "model", id: this.launchId, outcome: !modelIdentityBound ? "unknown" : terminal.finalState === "reported" ? "success" : terminal.stopCategory === "error" ? "failure" : "unknown" });
      const diagnostic = projectWorkerFailureDiagnostics(observed.message);
      if (diagnostic) {
        this.failureDiagnostics = diagnostic;
        this.admission?.context.store.fact("provider", "ASSISTANT_DIAGNOSTIC", this.launchId, sanitizeWorkerFailureDiagnostics(diagnostic));
      }
      this.admission?.context.store.fact("model", terminal.finalState === "reported" ? "MODEL_SUCCESS" : "MODEL_INCOMPLETE", this.launchId, terminal);
    }
    if (type === "agent_start" || type === "message_start" && observed.message?.role === "assistant") {
      this.admission?.context.store.transact({ type: "model", id: this.launchId, outcome: "pending" });
    }
    if (type === "agent_start") this.agentStarts++;
    if (type === "auto_retry_start") this.automaticRetries++;
    if (["tool_execution_start", "tool_execution_end", "agent_end"].includes(type)) {
      this.sampleProcessTrees();
      this.write({ status: "running" });
    } else if (type === "agent_start" || ["message_start", "message_end"].includes(type) && observed.message?.role === "assistant") {
      // Persist terminal/reset facts immediately without new process sampling.
      this.write({ status: "running" });
    }
    if (!["tool_execution_update", "tool_execution_end"].includes(type)) return;
    const next = reduceSilenceAlarms(this.activeSilenceAlarms, event);
    if (JSON.stringify(next) === JSON.stringify(this.activeSilenceAlarms)) return;
    this.activeSilenceAlarms = next;
    this.write({ status: "running" });
  }

  /** A model answer at native root exit is observable, not transport/job
   * settlement. Keep the phase running and collectors open until actual close;
   * readComplete/retry/acceptance cannot promote this provisional publication. */
  reportRootResult(result: SubagentResult): void {
    if (this.terminal || !isValidBoundPhaseResult(result, this.agentName, this.task)
      || !WorkerTerminalState.isReported(this.workerTerminal)) return;
    result.terminal = this.workerTerminal;
    result.runtimeFreshness = this.runtimeObservation;
    result.runtimeFreshnessLine = freshnessLine(result.runtimeFreshness);
    result.processTrees = this.processTrees;
    result.processTree = result.processTrees ? undefined : this.processTree;
    this.write({ status: "running", result });
  }

  complete(result: SubagentResult, transportFailuresAfterResult: string[] = []): void {
    if (this.terminal) return;
    if (!isValidBoundPhaseResult(result, this.agentName, this.task) || !WorkerTerminalState.isReported(this.workerTerminal)) {
      this.incomplete("INCOMPLETE: inconsistent or missing worker terminal facts; preserve work; no writer replay.");
      return;
    }
    result.terminal = this.workerTerminal;
    result.runtimeFreshness = this.runtimeObservation;
    result.runtimeFreshnessLine = freshnessLine(result.runtimeFreshness);
    this.sampleProcessTrees();
    result.processTrees = this.processTrees;
    result.processTree = result.processTrees ? undefined : this.processTree;
    this.latestEventCount = Math.max(this.latestEventCount, result.events);
    this.heartbeatSequence += 1;
    this.terminal = true;
    this.activeSilenceAlarms = [];
    if (result.commandTimes) this.commandTimes = mergeCommandTimes(result.commandTimes, this.commandTimes ?? { schemaVersion: 1, entries: [] });
    this.write({
      status: "complete",
      completedAt: new Date().toISOString(),
      ...(transportFailuresAfterResult.length > 0 ? { transportFailuresAfterResult: [...transportFailuresAfterResult] } : {}),
      result,
    });
  }

  incomplete(reason: string, actionEvidence?: ActionEvidenceLedger, settlement?: "never_dispatched" | "closed"): void {
    if (this.terminal) return;
    this.sampleProcessTrees();
    this.heartbeatSequence += 1;
    this.terminal = true;
    this.activeSilenceAlarms = [];
    this.write({ status: "incomplete", completedAt: new Date().toISOString(), incompleteReason: reason, ...(settlement ? { settlement } : {}), ...(actionEvidence ? { actionEvidence } : {}) });
  }

  infrastructureFailure(): void {
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: durable failure evidence unavailable; redispatch forbidden.");
    // The child is already closed and the full zero-tool protocol was checked
    // by the launcher. Keep its generation inventory without inventing output.
    // readComplete still refuses this publication because no result exists.
    this.sampleProcessTrees();
    this.terminal = true;
    this.write({ status: "complete", settlement: "infrastructure_no_tools", completedAt: new Date().toISOString(),
      incompleteReason: "Settled auth/provider failure before tools; no successful worker result." });
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: durable failure evidence unavailable; redispatch forbidden.");
  }

  transportReadOnlyFailure(actionEvidence: ActionEvidenceLedger): void {
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: replacement forbidden.");
    this.sampleProcessTrees();
    this.terminal = true;
    this.write({ status: "complete", settlement: "transport_read_only", completedAt: new Date().toISOString(),
      incompleteReason: "First provider_transport_failure after tool use; no report. Preserved failure, not success. A distinct fresh replacement may be considered only after whole-tree closure.", actionEvidence });
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: replacement forbidden.");
  }

  readOnlyProviderRefusal(actionEvidence: ActionEvidenceLedger): void {
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: durable failure evidence unavailable; redispatch forbidden.");
    // Only the launcher's complete, read-only, zero-mutation protocol proof may
    // settle a refusal. This is not a successful result and cannot replay work.
    this.sampleProcessTrees();
    this.terminal = true;
    this.activeSilenceAlarms = [];
    this.write({ status: "complete", settlement: "provider_refused_read_only", completedAt: new Date().toISOString(),
      incompleteReason: "Settled read-only provider refusal; no successful worker result.", actionEvidence });
    if (this.terminalPublicationFailed) throw new Error("TERMINAL_PUBLICATION_FAILED: durable failure evidence unavailable; redispatch forbidden.");
  }

  /** Pin the host's own facts, not fields read back from a replaceable sidecar. */
  retryEvidence(settlement: RetryPredecessorEvidence["settlement"]): RetryPredecessorEvidence {
    return { file: this.file, launchId: this.launchId, agentName: this.agentName, taskSha256: this.taskSha256,
      ...(settlement === "transport_read_only" ? { safetySha256: createHash("sha256").update(JSON.stringify(this.lastPublication?.actionEvidence)).digest("hex") } : {}),
      pid: this.latestPid, settlement, treesSha256: processTreesDigest(this.processTrees ?? (this.processTree ? [this.processTree] : [])) };
  }

  /** Return retained host bytes, never promote a replaceable sidecar. */
  readComplete(): SubagentResult | undefined {
    if (this.admission) {
      const attempt = this.admission.context.store.read().attempts.find(a => a.id === this.launchId);
      if (!attempt || !cleanAttempt(attempt) || attempt.refusal) return undefined;
    }
    return this.reportedForSettlement();
  }

  /** Inspection for the still-owning collector; never a phase-completion API. */
  reportedForSettlement(): SubagentResult | undefined {
    const result = this.lastPublication?.status === "complete" ? this.lastPublication.result : undefined;
    return result && !this.terminalPublicationFailed && isValidBoundPhaseResult(result, this.agentName, this.task) ? structuredClone(result) : undefined;
  }

  private write(extra: Pick<SubagentPhaseResultPublication, "status"> & Partial<SubagentPhaseResultPublication>): void {
    if (extra.status === "running" && !extra.result && this.lastPublication?.status === "running" && this.lastPublication.result) {
      extra = { ...extra, result: this.lastPublication.result };
    }
    this.lastPublication = extra;
    if (!this.file) return;
    const heartbeatAt = new Date().toISOString();
    const publication: SubagentPhaseResultPublication = {
      schemaVersion: 1,
      kind: "subagent-phase-result",
      runtimeFreshness: this.runtimeFreshness,
      runtimeFreshnessLine: freshnessLine(this.runtimeFreshness),
      status: extra.status,
      launchId: this.launchId,
      agentName: this.agentName,
      taskSha256: this.taskSha256,
      startedAt: this.startedAt,
      heartbeatAt,
      heartbeatSequence: this.heartbeatSequence,
      eventCount: this.latestEventCount,
      terminal: this.workerTerminal,
      ...(this.workerFailureDiagnostics ? { failureDiagnostics: this.workerFailureDiagnostics } : {}),
      providerAttemptEvidence: { agentStarts: this.agentStarts, automaticRetries: this.automaticRetries },
      activeSilenceAlarms: this.activeSilenceAlarms,
      ...(this.processTrees ? { processTrees: this.processTrees } : this.processTree ? { processTree: this.processTree } : {}),
      ...(this.commandTimes ? { commandTimes: this.commandTimes } : {}),
      ...(this.standardTestOperations ? { standardTestOperations: this.standardTestOperations } : {}),
      ...(this.latestPid === undefined ? {} : { pid: this.latestPid }),
      ...(extra.completedAt ? { completedAt: extra.completedAt } : {}),
      ...(extra.settlement ? { settlement: extra.settlement } : {}),
      ...(extra.incompleteReason ? { incompleteReason: extra.incompleteReason } : {}),
      ...(extra.transportFailuresAfterResult ? { transportFailuresAfterResult: extra.transportFailuresAfterResult } : {}),
      ...(extra.actionEvidence ? { actionEvidence: extra.actionEvidence } : {}),
      ...(extra.result ? { result: extra.result } : {}),
    };
    try {
      // Host binding fields remain verbatim; sanitize worker payloads BEFORE IO.
      if (publication.result) publication.result = sanitizeSubagentResult({ ...publication.result, processTree: undefined, processTrees: undefined, launchOutcome: undefined });
      if (publication.actionEvidence) publication.actionEvidence = sanitizeWorkerValue(publication.actionEvidence);
      if (publication.incompleteReason) publication.incompleteReason = sanitizeWorkerText(publication.incompleteReason);
      if (publication.transportFailuresAfterResult) publication.transportFailuresAfterResult = publication.transportFailuresAfterResult.map(sanitizeWorkerText);
      atomicWriteJsonSync(this.file, publication);
      this.lastWriteAt = Date.now();
      try {
        if (extra.status === "running") requestLiveStatusRefresh(path.dirname(this.file), this.liveStatusOptions);
        else refreshLiveStatus(path.dirname(this.file), this.liveStatusOptions);
      } catch { /* projection is not the authoritative publication */ }
    } catch (error) {
      this.terminalPublicationFailed = true;
      this.admission?.context.store.fact("host", "PHASE_PUBLICATION_FAILED", this.launchId, projectLaunchHostFailure(error));
      this.admission?.context.store.transact({ type: "stop", code: "PHASE_PUBLICATION_FAILED" });
    }
  }
}

/** Canonical Pi JSONL: split bytes on LF only, never Unicode separators.
 * An incomplete final record is observed for diagnostics but cannot complete
 * the protocol. No source error text containing worker bytes is published. */
function collectWorkerJsonLines(stream: Readable, line: (text: string) => void, invalid: (code: string) => void): { close(): void } {
  let pending: Buffer = Buffer.alloc(0);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const consume = (bytes: Buffer): void => {
    if (bytes.at(-1) === 13) bytes = bytes.subarray(0, -1);
    let text: string;
    try { text = decoder.decode(bytes); } catch { invalid("INVALID_WORKER_UTF8"); return; }
    line(text);
  };
  const data = (chunk: Buffer | string): void => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    pending = pending.length ? Buffer.concat([pending, bytes]) : bytes;
    let offset: number;
    while ((offset = pending.indexOf(10)) >= 0) {
      const record = pending.subarray(0, offset); pending = pending.subarray(offset + 1); consume(record);
    }
  };
  const end = (): void => { if (pending.length) { consume(pending); pending = Buffer.alloc(0); invalid("UNTERMINATED_WORKER_JSON_FRAME"); } };
  const error = (): void => invalid("WORKER_STDOUT_TRANSPORT_ERROR");
  stream.on("data", data); stream.once("end", end); stream.on("error", error);
  return { close() { stream.off("data", data); stream.off("end", end); stream.off("error", error); } };
}

function isValidBoundPhaseResult(value: unknown, agentName: string, task: string): value is SubagentResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Partial<SubagentResult>;
  return (
    result.agentName === agentName &&
    result.task === task &&
    typeof result.text === "string" && result.text.trim().length > 0 &&
    (result.terminal === undefined || WorkerTerminalState.isReported(result.terminal)) &&
    typeof result.stderr === "string" &&
    result.exitCode === 0 &&
    typeof result.durationMs === "number" && Number.isFinite(result.durationMs) && result.durationMs >= 0 &&
    Number.isSafeInteger(result.events) && Number(result.events) >= 0
  );
}

const TEST_AUTHORIZATION_NODE_OPTIONS = Object.freeze([
  "--conditions", "--enable-source-maps", "--env-file", "--import", "--loader", "--no-warnings",
  "--require", "-r", "--test", "--test-concurrency", "--test-name-pattern", "--test-only",
  "--test-reporter", "--test-reporter-destination", "--test-shard",
]);

function isWithinPath(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function packageCommandWords(value: string): string[] {
  return value.match(/"(?:\\.|[^"])*"|'[^']*'|[^\s;&|]+/g)?.map((token) => token.replace(/^["']|["']$/g, "")) ?? [];
}
function supportedLiteralTestWrapper(workspace: string, entrypoint: string): boolean {
  try {
    const file = path.resolve(workspace, entrypoint);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 256 * 1024) return false;
    const source = readFileSync(file, "utf8");
    return /process\.argv\.slice\(2\)/.test(source) && /spawn\(process\.execPath\s*,/.test(source);
  } catch { return false; }
}
function packageScriptNodeCandidates(scripts: Record<string, unknown>, workspace: string): string[] {
  const candidates: string[] = [];
  const valueOptions = new Set(["--require", "-r", "--import", "--loader", "--conditions", "--env-file"]);
  for (const [name, value] of Object.entries(scripts)) {
    if (!/^test(?::|$)/i.test(name) || typeof value !== "string") continue;
    const words = packageCommandWords(value);
    for (let index = 0; index < words.length; index += 1) {
      if (!/^(?:node|node\.exe)$/i.test(path.basename(words[index]))) continue;
      let cursor = index + 1;
      while (cursor < words.length && words[cursor].startsWith("-")) {
        const option = words[cursor++].split("=", 1)[0];
        if (valueOptions.has(option) && !words[cursor - 1].includes("=")) cursor += 1;
      }
      const entrypoint = words[cursor];
      if (!entrypoint || /[$*?{}[\]]/.test(entrypoint)) continue;
      candidates.push(entrypoint);
      if (supportedLiteralTestWrapper(workspace, entrypoint)) {
        for (const operand of words.slice(cursor + 1)) {
          if (/\.(?:cjs|mjs|js)$/i.test(operand) && !/[$*?{}[\]]/.test(operand)) candidates.push(operand);
        }
      }
    }
  }
  return candidates;
}

/** Capture immutable run-scoped test authority before planner/preflight dispatch. */
function deepFreezeValue<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreezeValue(child);
  }
  return value;
}

export function freezeRunTestAuthorizationPolicy(input: {
  cwd: string;
  ownerTask: string;
  approvedTestScopes?: string[];
  historicalWithoutAuthority?: boolean;
}): FrozenTestAuthorizationPolicy {
  const workspaceRealPath = realpathSync(input.cwd);
  const ownerTaskSha256 = createHash("sha256").update(input.ownerTask).digest("hex");
  const explicitTestProhibition = /\b(?:do\s+not|don't|never|without)\b[^.\n]{0,120}\b(?:tests?|regression\s+suite|verification\s+suite)\b/i.test(input.ownerTask)
    || /\b(?:tests?|regression\s+suite)\b[^.\n]{0,120}\bdo\s+not\s+execute\s+(?:them|it)\b/i.test(input.ownerTask)
    || /\bread\s+documentation\s+only\b/i.test(input.ownerTask)
    || /\b(?:explain|describe|document|show)\b[^.\n]{0,100}\b(?:run|execute)\s+(?:the\s+)?tests?\b/i.test(input.ownerTask)
    || /\b(?:documentation|example|quotation|quoted)\b[^.\n]{0,100}[‘'\"]?run\s+tests?[’'\"]?/i.test(input.ownerTask);
  const hasOwnerTestIntent = !input.historicalWithoutAuthority
    && !explicitTestProhibition
    && /\b(?:run|execute|add|create|write|modify|fix|repair|implement|build|verify|rerun)\b[^.\n]{0,120}\b(?:test|tests|testing|verification|validator|regression|suite)\b/i.test(input.ownerTask);
  const packageFile = path.join(workspaceRealPath, "package.json");
  let packageJsonSha256: string | null = null;
  let candidatePaths: string[] = [];
  if (hasOwnerTestIntent && existsSync(packageFile)) {
    const bytes = readFileSync(packageFile);
    if (bytes.byteLength <= 1024 * 1024) {
      packageJsonSha256 = createHash("sha256").update(bytes).digest("hex");
      const parsed = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
      candidatePaths = packageScriptNodeCandidates(
        parsed.scripts && typeof parsed.scripts === "object" && !Array.isArray(parsed.scripts)
          ? parsed.scripts as Record<string, unknown>
          : {},
        workspaceRealPath,
      );
    }
  }
  const existingEntrypoints: FrozenTestAuthorizationEntrypoint[] = [];
  const seen = new Set<string>();
  for (const candidate of candidatePaths.slice(0, 512)) {
    let canonical: string;
    try { canonical = realpathSync(path.resolve(workspaceRealPath, candidate)); } catch { continue; }
    const stat = lstatSync(canonical);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024 || !isWithinPath(workspaceRealPath, canonical) || seen.has(canonical)) continue;
    seen.add(canonical);
    existingEntrypoints.push({
      path: canonical,
      sha256: createHash("sha256").update(readFileSync(canonical)).digest("hex"),
      bytes: stat.size,
      source: "package-test-script",
    });
  }
  const approvedDynamicScopes: string[] = [];
  if (hasOwnerTestIntent) {
    const candidateParents = [...new Set(existingEntrypoints.map((entry) => path.dirname(entry.path)))];
    for (const scope of input.approvedTestScopes ?? []) {
      const absolute = path.resolve(workspaceRealPath, scope);
      if (!isWithinPath(workspaceRealPath, absolute)) continue;
      const normalized = path.normalize(absolute);
      try { if (lstatSync(normalized).isDirectory()) continue; } catch { /* a not-yet-created exact test file is allowed */ }
      if (!candidateParents.some((parent) => isWithinPath(parent, normalized))) continue;
      if (!approvedDynamicScopes.includes(normalized)) approvedDynamicScopes.push(normalized);
    }
  }
  const body = {
    schemaVersion: 1 as const,
    authority: "run-admission-owner-task" as const,
    workspaceRealPath,
    packageJsonSha256,
    ownerTaskSha256,
    existingEntrypoints: existingEntrypoints.sort((a, b) => a.path.localeCompare(b.path)),
    approvedDynamicScopes: approvedDynamicScopes.sort(),
    allowedNodeOptions: [...TEST_AUTHORIZATION_NODE_OPTIONS],
  };
  const policyHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return deepFreezeValue({ ...body, policyHash });
}

/** Write an already-frozen policy for a worker; never reread mutable package state. */
export function materializeFrozenTestAuthorizationPolicy(
  policy: FrozenTestAuthorizationPolicy | undefined,
  directory: string,
  cwd: string,
): { file: string; sha256: string } {
  const workspaceRealPath = realpathSync(cwd);
  const emptyBody = {
    schemaVersion: 1 as const,
    authority: "run-admission-owner-task" as const,
    workspaceRealPath,
    packageJsonSha256: null,
    ownerTaskSha256: createHash("sha256").update("no test authority").digest("hex"),
    existingEntrypoints: [], approvedDynamicScopes: [], allowedNodeOptions: [...TEST_AUTHORIZATION_NODE_OPTIONS],
  };
  const body = policy ?? { ...emptyBody, policyHash: createHash("sha256").update(JSON.stringify(emptyBody)).digest("hex") };
  const serialized = `${JSON.stringify(body, null, 2)}\n`;
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "worker-test-authorization.json");
  writeFileSync(file, serialized, { encoding: "utf8", mode: 0o600 });
  return { file, sha256: createHash("sha256").update(serialized).digest("hex") };
}

function assertWorkerRetryDisabled(settingsManager: ReturnType<typeof SettingsManager.create>): void {
  const isolatedRetry = settingsManager.getGlobalSettings().retry;
  // The CLI can ignore untrusted project settings. Check both trust outcomes:
  // a project override must not mask an unsafe isolated user-level default.
  if (isolatedRetry?.enabled !== false || (isolatedRetry.provider?.maxRetries ?? 0) !== 0
    || settingsManager.getRetryEnabled() || (settingsManager.getProviderRetrySettings().maxRetries ?? 0) !== 0) {
    throw new Error("WORKER_RETRY_CONFIGURATION_REQUIRED: configure isolated settings retry.enabled=false and retry.provider.maxRetries=0 before dispatch.");
  }
}

/** Resolve the exact launcher model and Pi-assembled system prompt before spawn. */
export async function resolveCompleteWorkerLaunchPrompt(input: {
  cwd: string;
  profile: AgentProfile;
  appendedSystemPrompt: string;
  workerExecutionConstraints?: WorkerExecutionConstraints;
  assertRoute?: (provider: string, model: string) => void;
}): Promise<{
  systemPrompt: string;
  agentDir: string;
  toolSchemas: unknown;
  contextWindow: number;
  maxOutputTokens: number;
  provider: string;
  model: string;
  /** Canonical child --model argument, retaining any CLI thinking suffix. */
  modelArgument: string;
  thinkingLevel?: string;
  api: string;
  baseUrl: string;
  compat: unknown;
  launchCommand: ResolvedPiCommand;
}> {
  // Refuse unsupported selection before settings/session/credential-capable
  // preparation, including direct callers from next/pi-worker and preflight.
  const runtime = resolveRuntime({ cli: process.env.PI_CLI_PATH ?? process.env.PI_CLI, sourceRoot: process.env.PI_RUNTIME_SOURCE_ROOT, reason: process.env.PI_RUNTIME_FREEZE_REASON });
  const command = resolvePiChildPreparationCommand(runtime.cli, "public live Pi runtime", { observedRuntime: runtime });
  // Snapshot the selected command environment once, before input IO. The
  // documented PI_CODING_AGENT_DIR override binds SDK and child; unsupported
  // divergent default mappings refuse rather than reading ambient inputs.
  command.env = { ...(command.env ?? process.env) };
  const preparationInputs = workerPreparationInputs(command.env, getAgentDir);
  const { agentDir, settingsPath: _settingsPath, ...modelInputs } = preparationInputs;
  const settingsManager = SettingsManager.create(input.cwd, agentDir);
  assertWorkerRetryDisabled(settingsManager);
  const explicitProvider = input.profile.provider?.trim() || undefined;
  const explicitModel = input.profile.model?.trim() || undefined;
  const settingsDefaultProvider = settingsManager.getDefaultProvider();
  const settingsDefaultModel = settingsManager.getDefaultModel();

  // Generated fresh NONAUTH coordinator inputs use the preparer's exact store
  // and no-refresh policy. Ordinary runtime catalogue restoration is unchanged.
  const modelRuntime = await ModelRuntime.create(modelInputs);
  revalidatePiChildCommand(command, resolvePiCommand);

  let model;
  let thinkingLevel: NonNullable<Parameters<typeof createAgentSession>[0]>["thinkingLevel"];
  if (!explicitModel || input.profile.modelIsPiDefault === true) {
    // Pi restores saved defaults with exact getModel(provider, id) semantics.
    // Preserve that behavior even when upstream named-role resolution copied
    // the default value into the profile for routing/preflight visibility.
    const provider = explicitProvider ?? settingsDefaultProvider;
    const modelId = explicitModel ?? settingsDefaultModel;
    if (!provider || !modelId) {
      throw new Error("BINDING_PROMPT_CAPACITY_UNRESOLVED: the launcher model route is incomplete.");
    }
    model = modelRuntime.getModel(provider, modelId);
    if (!model) {
      throw new Error(
        `BINDING_PROMPT_CAPACITY_UNRESOLVED: saved launcher model ${provider}/${modelId} was not found exactly.`,
      );
    }
  } else {
    const resolved = resolveCliModel({
      cliProvider: explicitProvider,
      cliModel: explicitModel,
      modelRuntime,
    });
    let requestedModelId = explicitModel;
    if (resolved.thinkingLevel && requestedModelId.toLowerCase().endsWith(`:${resolved.thinkingLevel}`)) {
      requestedModelId = requestedModelId.slice(0, -(resolved.thinkingLevel.length + 1));
    }
    // An ID may literally begin with its provider (for example fixture/model).
    // Preserve an exact resolved ID before interpreting provider/model syntax.
    const requestedIsExactResolvedId = resolved.model !== undefined
      && resolved.model.id.toLowerCase() === requestedModelId.toLowerCase();
    if (
      !requestedIsExactResolvedId
      && explicitProvider
      && requestedModelId.toLowerCase().startsWith(`${explicitProvider.toLowerCase()}/`)
    ) {
      requestedModelId = requestedModelId.slice(explicitProvider.length + 1);
    }
    const resolvedMatchesRequestedRoute = resolved.model !== undefined && (explicitProvider
      ? resolved.model.provider.toLowerCase() === explicitProvider.toLowerCase()
        && (
          resolved.model.id.toLowerCase() === requestedModelId.toLowerCase()
          || `${resolved.model.provider}/${resolved.model.id}`.toLowerCase() === requestedModelId.toLowerCase()
        )
      : resolved.model.id.toLowerCase() === requestedModelId.toLowerCase()
        || `${resolved.model.provider}/${resolved.model.id}`.toLowerCase() === requestedModelId.toLowerCase());
    if (
      resolved.error
      || !resolved.model
      || !resolvedMatchesRequestedRoute
      || resolved.warning?.includes("Using custom model id")
    ) {
      const requested = explicitProvider ? `${explicitProvider}/${explicitModel}` : explicitModel;
      const detail = resolved.error
        ? `: ${resolved.error}`
        : resolved.warning
          ? `: ${resolved.warning}`
          : !resolvedMatchesRequestedRoute
            ? ": CLI matching selected a different model route."
            : ".";
      throw new Error(
        `BINDING_PROMPT_CAPACITY_UNRESOLVED: launcher model ${requested} could not be resolved through Pi CLI model resolution${detail}`,
      );
    }
    model = resolved.model;
    thinkingLevel = resolved.thinkingLevel;
  }

  if (!Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0) {
    throw new Error(
      `BINDING_PROMPT_CAPACITY_UNRESOLVED: launcher model ${model.provider}/${model.id} has no valid configured contextWindow.`,
    );
  }
  if (!Number.isSafeInteger(model.maxTokens) || model.maxTokens < 0) {
    throw new Error(
      `BINDING_PROMPT_CAPACITY_UNRESOLVED: launcher model ${model.provider}/${model.id} has no valid configured maxTokens.`,
    );
  }

  // A discovered, health-proven route is required before prompt/resource or
  // session construction. Recheck after awaited preparation via route binding
  // and again under final physical authorization; never cache authority.
  input.assertRoute?.(model.provider, model.id);
  const tools = input.profile.tools
    ?.map(String)
    .map((tool) => tool.trim())
    .filter(Boolean)
    .filter((tool) => tool !== "orchestrate");
  const workerExtensionSelection: readonly (readonly [string, Exclude<WorkerExtensionIdentity, "unknown">])[] = [
    [WORKER_MONITOR_BOOTSTRAP_EXTENSION, "monitor-bootstrap"], [WORKER_NO_OUTPUT_MONITOR_EXTENSION, "no-output-monitor"],
    ...(input.workerExecutionConstraints?.noForceKill ? [[WORKER_EXECUTION_CONSTRAINTS_EXTENSION, "execution-constraints"] as const] : []),
  ];
  const resourceLoader = new DefaultResourceLoader({
    cwd: input.cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    // Admit the same mandatory extensions as the actual CLI, including the
    // no-force-kill guard when required, even though it adds no tool schema.
    additionalExtensionPaths: workerExtensionSelection.map(([file]) => file),
    additionalSkillPaths: input.profile.skills ? [...input.profile.skills] : undefined,
    appendSystemPrompt: [input.appendedSystemPrompt],
  });
  await resourceLoader.reload();
  // SDK session creation does not apply the CLI's loader diagnostic gate.
  // Refuse before session/child release; never publish raw loader messages.
  const extensionResources = resourceLoader.getExtensions();
  const extensionErrorCount = extensionResources.errors.length;
  if (extensionErrorCount > 0) {
    let extensionLoad: WorkerExtensionLoad | undefined;
    try { extensionLoad = boundedWorkerExtensionLoad(extensionResources, workerExtensionSelection, extensionErrorCount); }
    catch { /* Attribution must never replace the original refusal. */ }
    throw Object.assign(new Error("WORKER_EXTENSION_LOAD_REFUSED"), {
      category: "extension-load", count: Math.min(extensionErrorCount, 16), overflow: extensionErrorCount > 16,
      ...(extensionLoad ? { extensionLoad } : {}),
    });
  }
  revalidatePiChildCommand(command, resolvePiCommand);

  const sessionManager = SessionManager.inMemory(input.cwd);
  const { session } = await createAgentSession({
    cwd: input.cwd,
    agentDir,
    modelRuntime,
    model,
    ...(thinkingLevel ? { thinkingLevel } : {}),
    resourceLoader,
    sessionManager,
    settingsManager,
    ...(tools ? (tools.length > 0 ? { tools } : { noTools: "all" as const }) : {}),
  });
  try {
    revalidatePiChildCommand(command, resolvePiCommand);
    if (thinkingLevel && session.thinkingLevel !== thinkingLevel) throw new Error("BINDING_PROMPT_CAPACITY_UNRESOLVED: requested thinking level was not retained by the prepared SDK session.");
    const effectiveThinkingLevel = session.thinkingLevel;
    // Construct the shortest argument that the real CLI resolver proves maps
    // back to this exact model and limits. Most routes retain their bare ID.
    // Provider/model collisions may require repeated qualification (for example
    // fixture/fixture/fixture/model); the catalogue size is a finite bound on
    // the number of distinct colliding references.
    let modelReference = model.id;
    let modelArgument: string | undefined;
    const maxQualificationDepth = modelRuntime.getModels(model.provider).length + 1;
    for (let depth = 0; depth <= maxQualificationDepth; depth += 1) {
      const candidate = `${modelReference}${effectiveThinkingLevel ? `:${effectiveThinkingLevel}` : ""}`;
      const childRoute = resolveCliModel({
        cliProvider: model.provider,
        cliModel: candidate,
        modelRuntime,
      });
      if (
        !childRoute.error
        && childRoute.model?.provider === model.provider
        && childRoute.model.id === model.id
        && childRoute.model.contextWindow === model.contextWindow
        && childRoute.model.maxTokens === model.maxTokens
        && childRoute.thinkingLevel === effectiveThinkingLevel
      ) {
        modelArgument = candidate;
        break;
      }
      modelReference = `${model.provider}/${modelReference}`;
    }
    if (!modelArgument) {
      throw new Error(
        `BINDING_PROMPT_CAPACITY_UNRESOLVED: no canonical child --model argument round-trips ` +
        `to admitted model ${model.provider}/${model.id} and its configured limits.`,
      );
    }

    return {
      systemPrompt: session.systemPrompt,
      agentDir,
      toolSchemas: session.agent.state.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxTokens,
      provider: model.provider,
      model: model.id,
      modelArgument,
      ...(effectiveThinkingLevel ? { thinkingLevel: effectiveThinkingLevel } : {}),
      api: model.api,
      baseUrl: model.baseUrl,
      compat: model.compat,
      launchCommand: command,
    };
  } finally {
    session.dispose();
  }
}

/**
 * Spawn a single isolated Pi subagent process.
 *
 * This is role-agnostic plumbing: it resolves the agent profile,
 * builds a system prompt, launches Pi in JSON mode, pipes the task,
 * collects stdout events, and returns the final assistant text.
 *
 * It does NOT know about any shape-specific semantics.
 */
export function sanitizeSubagentResult<T extends SubagentResult>(result: T): T {
  const runtimeFreshness = result.runtimeFreshness ?? unobservedRuntime();
  return { ...result, runtimeFreshness, runtimeFreshnessLine: freshnessLine(runtimeFreshness), text: sanitizeWorkerText(result.text), stderr: sanitizeWorkerText(result.stderr),
    ...(result.failureDiagnostics ? { failureDiagnostics: sanitizeWorkerFailureDiagnostics(result.failureDiagnostics) } : {}),
    ...(result.recoveredAssistantFailures ? { recoveredAssistantFailures: result.recoveredAssistantFailures.map(sanitizeWorkerText) } : {}),
    ...(result.actionEvidence ? { actionEvidence: sanitizeWorkerValue(result.actionEvidence) } : {}),
    ...(result.standardTestOperations ? { standardTestOperations: sanitizeWorkerValue(result.standardTestOperations) } : {}),
    ...(result.providerRefusal ? { providerRefusal: sanitizeWorkerValue(result.providerRefusal) } : {}) };
}

export async function retryInfrastructureSubagent(agentName: string, task: string, options: SpawnSubagentOptions, launch: (retry: boolean, evidence: import("./infrastructure-retry").OriginalPhaseEvidence, policyRetry?: import("./infrastructure-retry").PolicyRetryBudget) => Promise<SubagentResult>): Promise<SubagentResult> {
  const retryOptions = options.infrastructureRetry ? { ...options.infrastructureRetry,
    identity: JSON.stringify([options.infrastructureRetry.identity ?? task, agentName, options.cwd, options.workerExecutionConstraints]) } : undefined;
  const configuredTools = options.agents.get(agentName)?.tools;
  const evidenceCapable = options.verifier || options.readOnly || Array.isArray(configuredTools)
    && configuredTools.every(tool => ([...READ_ONLY_EVIDENCE_TOOLS, "bash"] as readonly string[]).includes(tool));
  const guard = retryOptions && evidenceCapable ? createTransportTargetGuard(options.cwd, options.externalEvidenceRoots ?? []) : undefined;
  const operation = () => withInfrastructureRetry({ options: retryOptions, admission: options.admission, identity: task,
    transportManaged: options.verifier === true, assertTargets: guard?.assertUnchanged, targetBinding: guard?.binding,
    originalEvidence: { phaseResultFile: options.phaseResultFile, phaseLogFile: options.phaseLogFile },
launch: async (retry, evidence = { phaseResultFile: options.phaseResultFile, phaseLogFile: options.phaseLogFile }, policyRetry) => {
      const priorTrees: import("./process-generation").ProcessTreeInventory[] = [];
      if (retry || policyRetry?.resumePolicy) priorTrees.push(...assessRetryPredecessors(policyRetry?.predecessors ?? []));
      let result: SubagentResult;
      result = await launch(retry, evidence, policyRetry);
      if (retry && policyRetry?.transportReplacement) {
        let firstFailureDiagnostics: WorkerFailureDiagnostics | undefined;
        try { firstFailureDiagnostics = sanitizeWorkerFailureDiagnostics(JSON.parse(readFileSync(evidence.phaseResultFile!, "utf8")).failureDiagnostics); } catch { /* references retained, unavailable remains unknown */ }
        result.transportReplacement = { firstFailureResult: evidence.phaseResultFile, firstFailureLog: evidence.phaseLogFile,
          replacementResult: evidence.phaseResultFile?.replace(/\.result\.json$/, "-transport-replacement.result.json"), firstFailureDiagnostics };
        options.onProgress?.(`Transport replacement: first failure ${evidence.phaseResultFile}; replacement ${result.transportReplacement.replacementResult}.`);
      }
      if (retry || policyRetry?.resumePolicy) {
        result.admissionAttemptIds = [...(policyRetry?.predecessors.map(pin => pin.launchId) ?? []), ...(result.admissionAttemptIds ?? [])];
        result.processTrees = [...priorTrees, ...(result.processTrees ?? (result.processTree ? [result.processTree] : []))];
        result.processTree = undefined;
      }
      return result;
    }, eligible: error => error instanceof SubagentInfrastructureError,
    replacementEligible: error => guard !== undefined && error instanceof SubagentTransportReplacementError,
    policyEligible: error => !options.disableProviderRefusalRetry && error instanceof ProviderRefusalError && error.info.retryEligible && !error.info.retryAttempted,
    assess: pins => {
      const snapshot = options.admission.store.read();
      for (const pin of pins) {
        const a = snapshot.attempts.find(a => a.id === pin.launchId);
        if (!a || !cleanAttempt(a) || a.resultFile !== pin.file) throw new RetryCleanupError();
      }
      return assessRetryPredecessors(pins);
    }, blocked: error => error instanceof RetryCleanupError,
    refused: (attempted, allowed) => new SubagentInfrastructureError(attempted, allowed) });
  try { return await (guard ? guard.run(operation) : operation()); }
  catch (error) {
    if (options.phaseMutates && /PHYSICAL_ATTEMPT_|INFRASTRUCTURE_(?:RETRY_(?:CONSUMED_OR_UNCERTAIN|BINDING_CHANGED)|SEMANTIC_IDENTITY_UNKNOWN|ORIGINAL_EVIDENCE_UNKNOWN)/.test(String(error))) {
      let phaseResultFile = options.phaseResultFile;
      try {
        const original = JSON.parse(readFileSync(retryOptions!.file!, "utf8")).originalEvidence?.phaseResultFile;
        if (typeof original === "string" && path.dirname(original) === path.dirname(phaseResultFile!)) phaseResultFile = original;
      } catch { /* Missing original binding remains UNKNOWN, never fresh authority. */ }
      throw new SubagentTerminalAmbiguousError(agentName, { phaseResultFile, code: "RESULT_LOST_AFTER_MUTATION", resultLost: true,
        errorMessage: String(error), exitCode: null, stderr: "UNKNOWN prior dispatch; inspect preserved physical ownership/evidence; no replay.", assistantFailures: [] });
    }
    throw error;
  }
}

export async function spawnSubagent(agentName: string, task: string, options: SpawnSubagentOptions): Promise<SubagentResult> {
  // Test enclosure refuses BEFORE admission, preparation, publication or creation.
  assertHealthOnlyRequest(() => ({ agentName, task, optionKeys: Object.keys(options), allowLocalModel: options.allowLocalModel,
    profile: options.agents?.get(agentName), route: options.modelOverride,
    role: options.admission?.role, batchKind: options.admission?.store.read().batches.find(b => b.id === options.admission?.batchId)?.kind,
    entitlement: options.admission?.entitlement, phaseMutates: options.phaseMutates, waitForSettlement: options.waitForSettlement,
    disableProviderRefusalRetry: options.disableProviderRefusalRetry, infrastructureRetry: options.infrastructureRetry, verifier: options.verifier }));
  if (!options.admission) throw new Error("RUN_ADMISSION_CONTEXT_REQUIRED");
  options.admission.store.assert(options.admission);
  // Survivor/checkpoint identity and physical publication must name the same
  // launch. A resume must not evade logical ownership via a fresh ordinal.
  const ownerRunId = options.admission.store.runId;
  // Use the same effective classification for pre-dispatch report ownership,
  // recorder bindings and settlement. Generated/ordinary callers need not
  // repeat an explicit mutation flag to retain an inferred writer correctly.
  const phaseMutates = options.phaseMutates ?? !isProvablyReadOnlySubagent(options.readOnly || options.verifier, options.agents.get(agentName)?.tools);
  if (phaseMutates && options.admission.store.directory === runDirFor(ownerRunId)
    && !existsSync(path.join(runDirFor(ownerRunId), "state.json"))) {
    RunStateStore.create(ownerRunId, "physical-workflow", task, { cwd: options.cwd }, []);
  }
  const survival = options.abortSurvival;
  const runId = survival ? path.basename(path.dirname(survival.manifestFile)) : undefined;
  const logicalFile = survival && runId && survival.phaseIndex !== undefined && survival.phaseName && path.dirname(survival.manifestFile) === runDirFor(runId)
    ? phaseResultPathFor(runId, survival.phaseIndex, survival.phaseName) : undefined;
  const evidence = allocatePhaseEvidence(agentName, options.phaseLogFile ?? logicalFile?.replace(/\.result\.json$/, ".log"), options.phaseResultFile ?? logicalFile);
  const boundOptions = { ...options,
    admission: { ...options.admission, operation: options.admission.operation ?? createHash("sha256").update(task).digest("hex") },
    phaseMutates,
    phaseLogFile: evidence.logFile, phaseResultFile: evidence.resultFile,
    ...(options.infrastructureRetry ? { infrastructureRetry: { ...options.infrastructureRetry,
      file: options.infrastructureRetry.file ?? (evidence.resultFile ? path.join(path.dirname(evidence.resultFile), `infrastructure-${createHash("sha256").update(JSON.stringify([agentName, options.infrastructureRetry.identity ?? task])).digest("hex")}.retry.json`) : undefined) } } : {}) };
  try { const result = await retryInfrastructureSubagent(agentName, task, boundOptions, (retry, evidence, policyRetryBudget) => spawnSubagentAttempt(agentName, policyRetryBudget?.resumePolicy ? buildProviderRefusalRetryPrompt(task) : task, { ...boundOptions, policyRetryBudget,
    ...(policyRetryBudget?.resumePolicy ? { phaseLogFile: policyRetryBudget.resumePolicy.phaseLogFile?.replace(/\.log$/, "-policy-retry.log"),
      phaseResultFile: policyRetryBudget.resumePolicy.phaseResultFile?.replace(/\.result\.json$/, "-policy-retry.result.json"), providerRefusalRetryAttempt: 1 }
      : retry ? { phaseLogFile: evidence.phaseLogFile?.replace(/\.log$/, policyRetryBudget?.transportReplacement ? "-transport-replacement.log" : "-infrastructure-retry.log"),
      phaseResultFile: evidence.phaseResultFile?.replace(/\.result\.json$/, policyRetryBudget?.transportReplacement ? "-transport-replacement.result.json" : "-infrastructure-retry.result.json") } : {}),
  }));
    result.launchOutcome = options.admission.store.outcome();
    if (result.launchOutcome.stopped || result.launchOutcome.durableRetention === "unavailable") throw new Error("RUN_ADMISSION_FINAL_RETENTION_OR_AUTHORITY_REFUSAL");
    const reportedRunId = evidence.resultFile ? path.basename(path.dirname(evidence.resultFile)) : undefined;
    if (boundOptions.phaseMutates && reportedRunId && path.dirname(evidence.resultFile!) === runDirFor(reportedRunId)
      && existsSync(path.join(runDirFor(reportedRunId), "state.json"))) {
      try { checkpointReportedWriterAttempt(reportedRunId, result, evidence.resultFile); }
      catch (error) {
        options.admission.store.fact("host", "PHASE_CHECKPOINT_RETENTION_FAILED", result.admissionAttemptId, projectLaunchHostFailure(error));
        options.admission.store.transact({ type: "stop", code: "PHASE_CHECKPOINT_RETENTION_FAILED" });
        throw error;
      }
    }
    return result;
  } catch (error) {
    boundOptions.admission.store.fact("refusal", "WORKER_REQUEST_REFUSED", undefined, { operation: boundOptions.admission.operation, role: boundOptions.admission.role ?? agentName, ...projectLaunchHostFailure(error) });
    const retainedRunId = evidence.resultFile ? path.basename(path.dirname(evidence.resultFile)) : undefined;
    if (retainedRunId && path.dirname(evidence.resultFile!) === runDirFor(retainedRunId)
      && existsSync(path.join(runDirFor(retainedRunId), "state.json"))) retainTerminalWriterFailure(retainedRunId, error);
    throw error;
  }
}

async function spawnSubagentAttempt(
  agentName: string,
  task: string,
  options: SpawnSubagentOptions,
): Promise<SubagentResult> {
  // This check precedes capacity probes, log/result publication and process
  // creation. Explicit supervision=off does not bypass admission grants.
  const configuredConstraints = options.workerExecutionConstraints ?? workerExecutionConstraintContext.getStore();
  const constraints = configuredConstraints ? deepFreezeValue(structuredClone(configuredConstraints)) : undefined;
  const authorization = constraints?.protectedAreaAuthorization;
  if (!options.verifier && !isProvablyReadOnlySubagent(options.readOnly, options.agents.get(agentName)?.tools) && authorization) {
    const permission = decideProtectedAreaPermission({ ...authorization, cwd: options.cwd });
    if (!permission.approved) throw new Error(`Protected permission refused before worker launch: ${permission.reasons.join("; ")}`);
  }
  const startedAt = Date.now();
  const id = randomBytes(16).toString("hex");
  const context: AdmissionContext = { ...options.admission, ...(options.policyRetryBudget?.entitlement ? { entitlement: options.policyRetryBudget.entitlement } : {}) };
  context.store.assert(context);
  const phaseEvidence = allocatePhaseEvidence(agentName, options.phaseLogFile, options.phaseResultFile);
  const phaseLogFile = phaseEvidence.logFile;
  const attempt = context.store.prepare(context, { id, role: agentName, operation: context.operation ?? createHash("sha256").update(task).digest("hex"), resultFile: phaseEvidence.resultFile, logFile: phaseLogFile });
  appendSubagentPhaseLog(phaseLogFile, "host", `started=${new Date(startedAt).toISOString()} agent=${agentName}`);
  const loadedProfile = options.agents.get(agentName) ?? { name: agentName };
  const profile: AgentProfile = {
    ...loadedProfile,
    ...(loadedProfile.tools ? { tools: [...loadedProfile.tools] } : {}),
    ...(loadedProfile.skills ? { skills: [...loadedProfile.skills] } : {}),
    provider: options.modelOverride?.provider ?? loadedProfile.provider ?? options.inheritedModel?.provider,
    model: options.modelOverride?.model ?? loadedProfile.model ?? options.inheritedModel?.model,
    providerIsPiDefault: options.modelOverride?.provider !== undefined
      ? options.modelOverride.providerIsPiDefault === true
      : loadedProfile.provider !== undefined && loadedProfile.providerIsPiDefault === true,
    modelIsPiDefault: options.modelOverride?.model !== undefined
      ? options.modelOverride.modelIsPiDefault === true
      : loadedProfile.model !== undefined && loadedProfile.modelIsPiDefault === true,
    ...(options.verifier
      ? { tools: [...VERIFIER_EVIDENCE_TOOLS] }
      : options.readOnly ? { tools: [...READ_ONLY_EVIDENCE_TOOLS] } : {}),
  };
  let phaseResult!: SubagentPhaseResultRecorder;
  const createRecorder = () => new SubagentPhaseResultRecorder(phaseEvidence.resultFile, profile.name, task, startedAt, undefined, options.commandTimingPrior,
    options.phaseMutates ?? !isProvablyReadOnlySubagent(options.readOnly || options.verifier, profile.tools), { context, id });
  let tempDir: string | undefined;
  let pendingTransport: Promise<void> | undefined;
  let ownershipHandle: OwnedWorkerHandle | undefined;
  let cleanupComplete = true;
  let childCreated = false;
  let createAuthorized = false;
  let launchFailed = false;
  let deliveryFailed = false;
  let finalResult: SubagentResult | undefined;
  let standardTestOperations: StandardTestObservation[] | undefined;
  const observedHealthStages = new Set<string>();
  const healthStage = (stage: string): void => {
    if (context.role !== "health" || observedHealthStages.has(stage)) return;
    observedHealthStages.add(stage);
    context.store.fact("closure", "HEALTH_LIFECYCLE_OFFSET", id, { stage, origin: "attempt-start",
      offsetMs: Math.max(0, Math.min(86_400_000, Date.now() - startedAt)) });
  };
  const healthPingExpiry = () => context.role === "health" && context.deadline !== undefined && Date.now() >= context.deadline && (options.signal?.reason as { code?: string } | undefined)?.code === "HEALTH_PING_EXPIRED";
  const reportProgress = (text: string): void => {
    try { options.onProgress?.(text); }
    catch (error) {
      deliveryFailed = true;
      context.store.fact("host", "PROGRESS_DELIVERY_FAILED", id, projectLaunchHostFailure(error));
      context.store.transact({ type: "stop", code: "PROGRESS_DELIVERY_FAILED" });
    }
  };
  // Publication precedes admission. Cover every preparation failure without
  // taking terminal settlement away from a child that may still be alive.
  try {
    rejectLocalModelIfNeeded(profile, options.allowLocalModel);
    phaseResult = createRecorder();
    reportProgress(
      `Subagent ${profile.name}: using ${formatRoutedModel(profile.provider, profile.model)}.`,
    );

    const systemPrompt = buildSubagentSystemPrompt(profile) + (options.verifier ? `\n\n${CONFINED_CHECK_INSTRUCTIONS}` : "");
    const workerExecutionConstraints = constraints;
    const preparationStarted = Date.now();
    healthStage("preparation-start");
    if (context.role === "health") context.store.fact("host", "HEALTH_PREPARATION_STARTED", id, { elapsedMs: preparationStarted - startedAt });
    const launchPrompt = await resolveCompleteWorkerLaunchPrompt({
      cwd: options.cwd,
      profile,
      appendedSystemPrompt: systemPrompt,
      workerExecutionConstraints,
      assertRoute: (provider, model) => context.store.assertRoute(context, provider, model),
    });
    healthStage("preparation-finish");
    if (context.role === "health") context.store.fact("host", "HEALTH_PREPARATION_FINISHED", id, { elapsedMs: Date.now() - preparationStarted });
    context.store.transact({ type: "route", id, provider: launchPrompt.provider, model: launchPrompt.model, thinkingLevel: launchPrompt.thinkingLevel });
    context.store.assert(context);
    // Product preparation is startup admission; its authorized computation is
    // not a health lifecycle. Health retains its original end-to-end bound.
    if ([context.deadline, context.admissionDeadline].some(bound => bound !== undefined && Date.now() >= bound)) throw new Error("RUN_ADMISSION_HEALTH_EXPIRED");
    const command = launchPrompt.launchCommand;
    phaseResult.bindRuntime(command.runtimeFreshness);
    let standardBinding: StandardTestBinding | undefined;
    let standardCollector: ReturnType<typeof standardTests.createCollector> | undefined;
    if (options.standardTestScope && options.standardTestRole) {
      if (!workerExecutionConstraints?.noForceKill || options.readOnly && !options.verifier
        || options.standardTestRole !== (options.verifier ? "reviewer" : "coder")) throw Error("STANDARD_TEST_PRODUCER_REFUSED");
      standardBinding = standardBootstrap.validateBinding({ ...options.standardTestScope,
        sourceRoot: command.runtimeFreshness?.sourceRoot, role: options.standardTestRole, helperCallId: id });
      if (standardBinding!.cwd !== standardBootstrap.physical(options.cwd, "dir")) throw Error("STANDARD_TEST_WORKSPACE_REFUSED");
      standardCollector = standardTests.createCollector(standardBinding, command.runtimeFreshness);
    }
    // Use the same canonical CLI-resolved route for admission, child arguments,
    // and result evidence.
    profile.provider = launchPrompt.provider;
    profile.model = launchPrompt.model;
    const capacityBudget = assertWorkerPromptFitsCapacity({
      prompt: task,
      completeSystemPrompt: launchPrompt.systemPrompt,
      toolSchemas: launchPrompt.toolSchemas,
      contextWindow: launchPrompt.contextWindow,
      maxOutputTokens: launchPrompt.maxOutputTokens,
      modelId: `${launchPrompt.provider}/${launchPrompt.model}`,
    });
    tempDir = await mkTempDir();
    const confinedCheck = options.verifier ? createConfinedCheckAuthority(tempDir, [options.cwd, ...(options.externalEvidenceRoots ?? [])], phaseResult.launchId) : undefined;
    const testPolicy = materializeFrozenTestAuthorizationPolicy(workerExecutionConstraints?.testAuthorization, tempDir, options.cwd);
    const promptFile = path.join(tempDir, `${safeFileName(agentName)}-system-prompt.txt`);
    await writeFile(promptFile, systemPrompt, "utf8");

    revalidatePiChildCommand(command, resolvePiCommand);
    const args = [
      ...command.argsPrefix,
      "--mode",
      "json",
      "-p",
      "--no-session",
      "--no-extensions",
      "--extension",
      WORKER_MONITOR_BOOTSTRAP_EXTENSION,
      "--extension",
      WORKER_NO_OUTPUT_MONITOR_EXTENSION,
      ...(workerExecutionConstraints?.noForceKill
        ? ["--extension", WORKER_EXECUTION_CONSTRAINTS_EXTENSION]
        : []),
      ...(standardBinding ? ["--" + STANDARD_TEST_BINDING_FLAG, JSON.stringify(standardBinding)] : []),
      "--append-system-prompt",
      promptFile,
    ];

    if (profile.provider) args.push("--provider", profile.provider);
    args.push("--model", launchPrompt.modelArgument);
    if (profile.tools) {
      const tools = profile.tools
        .map(String)
        .map((tool) => tool.trim())
        .filter(Boolean)
        .filter((tool) => tool !== "orchestrate");
      if (tools.length > 0) args.push("--tools", tools.join(","));
      else args.push("--no-tools");
    }
    for (const skill of profile.skills ?? []) {
      const trimmed = String(skill).trim();
      if (trimmed) args.push("--skill", trimmed);
    }

    // Pipe the task via stdin to avoid ENAMETOOLONG on Windows.
    const safeArgLen = process.platform === "win32" ? 6000 : 128_000;
    // No-force-kill prompts use stdin so Pi can initialize its explicit guard
    // before model/tool dispatch while avoiding command-line prompt exposure.
    let pipeStdin = workerExecutionConstraints?.noForceKill === true;
    if (task.length <= safeArgLen && !pipeStdin) {
      args.push(task);
    } else {
      pipeStdin = true;
      reportProgress(
        workerExecutionConstraints?.noForceKill
          ? `Subagent ${profile.name}: piping the prompt so Pi loads the explicit no-force-kill guard before model/tool dispatch.`
          : `Subagent ${profile.name}: prompt size ${task.length} chars exceeds safe arg limit ${safeArgLen}; piping via stdin.`,
      );
    }

    reportProgress(
      `Subagent ${profile.name}: launching ${path.basename(command.command)} ${args.includes("--no-extensions") ? "--no-extensions" : ""} --mode json in ${options.cwd}`,
    );

    const workerRunId = subagentPhaseLogContext.getStore()?.runId ?? `direct-${phaseResult.launchId}`;
    const noOutputPhaseRoot = path.dirname(phaseResult.file ?? phaseLogFile ?? path.join(os.tmpdir(), phaseResult.launchId, "phase.log"));
    const noOutputAlarmAckRoot = path.join(noOutputPhaseRoot, "no-output-alarm-acks");
    const baseSpawnOptions: SpawnOptions = {
      cwd: options.cwd,
      env: {
        ...(command.env ?? process.env),
        PI_ORCHESTRATOR_RUN_ID: workerRunId,
        PI_ORCHESTRATOR_WORKER_ID: phaseResult.launchId,
        ...(confinedCheck?.env ?? {}),
        PI_ORCHESTRATOR_TEST_AUTHORIZATION_FILE: testPolicy.file,
        PI_ORCHESTRATOR_TEST_AUTHORIZATION_SHA256: testPolicy.sha256,
        PI_ORCHESTRATOR_NO_OUTPUT_EVIDENCE_ROOT: path.join(noOutputPhaseRoot, "no-output-evidence"),
        PI_ORCHESTRATOR_ALARM_ACK_ROOT: noOutputAlarmAckRoot,
      },
      stdio: [pipeStdin ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: command.shell,
    };
    const launchAttempts = [{ label: "native-hidden", command: command.command, args, options: baseSpawnOptions }];

    for (let attemptIndex = 0; attemptIndex < launchAttempts.length; attemptIndex++) {
      const launch = launchAttempts[attemptIndex];
      appendSubagentPhaseLog(phaseLogFile, "host", `launch-attempt=${attemptIndex + 1} command=${path.basename(launch.command)}`);
      const protocolSanitizer = new WorkerProtocolSanitizer(), logSanitizer = new WorkerProtocolSanitizer();
      let stderr = "";
      // Classify raw transport diagnostics before the safe sinks. Retain only
      // safe structured metadata even after stderr becomes a display label.
      let stderrProviderError: Readonly<ProviderHealthError> | undefined;
      let assistantProviderError: Readonly<ProviderHealthError> | undefined;
      let stderrPending = "";
      const observeProviderStderr = (line: string) => {
        if (!createAuthorized) return;
        try {
          const record = JSON.parse(line), error = record?.error;
          // Identified provider JSON, never incidental HOST prose or a bare 401.
          if (!error || typeof error !== "object") return;
          const identifiedType = /^(?:rate_limit_error|authentication_error|permission_error|not_found_error|model_not_found|network_error|timeout_error|api_error|provider_error|provider_transport_failure|invalid_request_error)$/.test(String(error.type ?? ""));
          const identifiedCode = /^(?:rate_limit_exceeded|invalid_api_key|insufficient_quota|context_length_exceeded|model_not_found|provider_transport_failure)$/.test(String(error.code ?? ""));
          if (!identifiedType && !identifiedCode && error.provider !== launchPrompt.provider && record.provider !== launchPrompt.provider) return;
          stderrProviderError = classifyProviderHealthError(JSON.stringify(error), launchPrompt.provider, launchPrompt.model);
          context.store.fact("provider", "PROVIDER_DIAGNOSTIC", id, stderrProviderError);
        } catch { /* Non-provider stderr remains an allowlisted HOST observation. */ }
      };
      const safeStderr = (): string => stderrProviderError
        ? `model diagnostic type=${stderrProviderError.type}: ${stderrProviderError.message}` : "";
      let lastAssistantText = "";
      let settledAssistantText: string | undefined;
      let roleContextExhausted = false;
      let eventCount = 0;
      let killedByAbort = false;
      let agentEnded = false, agentSettled = false;
      let protocolTimedOut = false;
      let workerGuardAttested = workerExecutionConstraints?.noForceKill !== true;
      let workerMonitorAttested = false;
      let guardAttestationBuffer = "";
      let taskDispatched = false;
      let firstJsonProtocolEventSeen = false;
      let firstJsonTimer: NodeJS.Timeout | undefined;
      const firstJsonTimeoutMs = getPiChildFirstJsonTimeoutMs(command.env ?? process.env);
      const markFirstJsonProtocolEvent = () => {
        if (firstJsonProtocolEventSeen) return;
        firstJsonProtocolEventSeen = true;
        if (firstJsonTimer) clearTimeout(firstJsonTimer);
      };
      const assistantFailures: string[] = [];
      let terminalProviderRefusal: ReturnType<typeof classifyProviderRefusal>;
      // Retryable failures are parked here when Pi reports that the child will
      // retry (or that its auto-retry succeeded). They remain useful telemetry,
      // but must not poison a subsequently successful child result.
      const recoveredAssistantFailures: string[] = [];
      const toolCalls = emptyToolCallSummary();
      let toolTelemetryComplete = true, sawAgentStart = false;
      const actionEvidence = new ActionEvidenceCollector({
        launchId: phaseResult.launchId, targetBinding: options.policyRetryBudget?.targetBinding, proveConfinedCheck: confinedCheck?.proof,
        cancellationJournalFile: path.join(noOutputPhaseRoot, `${phaseResult.launchId}.cancellations.jsonl`),
      });
      const commandTimes = new CommandTimesCollector({
        runId: subagentPhaseLogContext.getStore()?.runId ?? (phaseEvidence.resultFile ? path.dirname(phaseEvidence.resultFile) : undefined),
        role: options.recoverableRole ?? (options.verifier ? "verifier" : profile.name),
        phase: Number(/phase-(\d+)/.exec(path.basename(phaseEvidence.resultFile ?? ""))?.[1]),
        ...options.commandTimingContext, launchId: `${phaseResult.launchId}:${attemptIndex}`,
      }, options.commandTimingClocks);
      let collectorFailure: Error | undefined;
      let actionEvidenceFailed = false;

      const acquisitionStarted = Date.now();
      healthStage("acquisition-start");
      if (context.role === "health") context.store.fact("host", "HEALTH_ACQUISITION_STARTED", id, { elapsedMs: acquisitionStarted - startedAt });
      const handle = ownershipHandle = prepareOwnedWorker(command.command, args, baseSpawnOptions, phaseResult, release => {
        context.store.authorize(context, id, () => {
          revalidatePiChildCommand(command, resolvePiCommand);
          assertWorkerRetryDisabled(SettingsManager.create(options.cwd, launchPrompt.agentDir));
          if (!options.verifier && !isProvablyReadOnlySubagent(options.readOnly, profile.tools) && authorization) {
            const permission = decideProtectedAreaPermission({ ...authorization, cwd: options.cwd });
            if (!permission.approved) throw new Error(`Protected permission refused at configuration release: ${permission.reasons.join("; ")}`);
          }
          options.policyRetryBudget?.assertRoute?.({ provider: launchPrompt.provider, model: launchPrompt.model, modelArgument: launchPrompt.modelArgument, api: launchPrompt.api, baseUrl: launchPrompt.baseUrl });
          options.policyRetryBudget?.beforeDispatch();
          options.policyRetryBudget?.assertTargets?.();
          if (options.admissionScope && !options.admissionScope.wouldFit(1)) throw new Error("RUN_ADMISSION_SHAPE_CAP_EXHAUSTED");
        }, () => { createAuthorized = true; release(); }, options.signal);
      });
      const child = handle.worker;
      void handle.started.then(() => {
        childCreated = true;
        healthStage("acquisition-finish");
        if (context.role === "health") context.store.fact("host", "HEALTH_ACQUISITION_FINISHED", id, { elapsedMs: Date.now() - acquisitionStarted, ...handle.monitorSnapshot() });
        phaseResult.heartbeat(eventCount, child.pid);
        if (!firstJsonProtocolEventSeen) firstJsonTimer = setTimeout(() => {
          protocolTimedOut = true;
          const timeoutMessage = `PI_CHILD_FIRST_JSON_TIMEOUT: no valid JSON protocol event within ${firstJsonTimeoutMs}ms; observation-only child untouched.`;
          context.store.fact("host", "FIRST_JSON_TIMEOUT", id);
          appendSubagentPhaseLog(phaseLogFile, "host", timeoutMessage);
        }, firstJsonTimeoutMs);
        firstJsonTimer?.unref?.();
        if (context.role === "planner" || context.role === "executor" || context.role === "verifier") {
          try {
            const tree = phaseResult.processTree;
            if (tree?.rootPid === child.pid) startupTiming.workerCreated(context.role === "executor" ? "writer" : context.role === "verifier" ? "reviewer" : "planner", child.pid, tree?.rootBorn);
          } catch { /* Timing cannot change worker settlement. */ }
        }
      }, error => { context.store.fact("host", "ACQUISITION_FAILED", id, { ...projectLaunchHostFailure(error), ...(context.role === "health" ? { elapsedMs: Date.now() - acquisitionStarted, ...handle.monitorSnapshot() } : {}) }); });

      const buildResult = (code: number | null, text = lastAssistantText, terminal = true): SubagentResult => {
        const runtimeFreshness = phaseResult.runtimeObservation;
        const ledger = terminal ? actionEvidence.finalize() : actionEvidence.snapshot();
        const result: SubagentResult = {
          agentName: profile.name,
          contextBudget: capacityBudget,
          admissionAttemptId: id, admissionAttemptIds: [id], launchOutcome: context.store.outcome(),
          runtimeFreshness, runtimeFreshnessLine: freshnessLine(runtimeFreshness),
          task,
          text: sanitizeWorkerText(text.trim()),
          stderr: safeStderr(),
          exitCode: code,
          durationMs: Date.now() - startedAt,
          events: eventCount,
          terminal: phaseResult.workerTerminal,
          failureDiagnostics: phaseResult.workerFailureDiagnostics,
          toolCalls,
          ...(context.role === 'health' ? { toolTelemetryComplete: toolTelemetryComplete && sawAgentStart && agentEnded } : {}),
          processTree: phaseResult.processTrees ? undefined : phaseResult.processTree,
          processTrees: phaseResult.processTrees,
          actionEvidence: ledger,
          ...(standardTestOperations ? { standardTestOperations } : {}),
          commandTimes: mergeCommandTimes(options.commandTimingPrior ?? { schemaVersion: 1, entries: [] }, commandTimes.snapshot(ledger)),
        };
        if (profile.provider) result.provider = profile.provider;
        if (profile.model) result.model = profile.model;
        if (recoveredAssistantFailures.length > 0) result.recoveredAssistantFailures = [...recoveredAssistantFailures];
        return result;
      };
      let rootExitCode: number | null = null, rootExited = false, rootResultPublished = false;
      const transportClosed = new Promise<void>(resolve => child.once("close", () => resolve()));
      const publishRootResult = (): void => {
        const tree = phaseResult.processTree;
        if (rootResultPublished || !rootExited || rootExitCode !== 0 || !tree?.nativeJob?.rootClosed || tree.nativeJob.empty
          || settledAssistantText === undefined || phaseResult.workerTerminal.finalState !== "reported"
          || roleContextExhausted || protocolTimedOut || killedByAbort || collectorFailure || !workerMonitorAttested || !workerGuardAttested) return;
        rootResultPublished = true;
        const result = buildResult(0, settledAssistantText, false);
        phaseResult.reportRootResult(result);
      };
      child.once("exit", code => { rootExited = true; rootExitCode = code; publishRootResult(); });
      const heartbeatTimer = setInterval(() => phaseResult.heartbeat(eventCount, child.pid), 5_000);
      heartbeatTimer.unref?.();
      child.once("close", (code) => {
        if (standardCollector && standardBinding) {
          standardTestOperations = [{ helperCallId: id, role: options.standardTestRole!,
            collection: standardTests.project(standardCollector.snapshot(), standardBinding, command.runtimeFreshness) }];
          phaseResult.publishStandardTestOperations(standardTestOperations);
        }
        phaseResult.processClosed(child.pid);
        clearInterval(heartbeatTimer);
        if (code === 0 && phaseResult.workerTerminal.finalState === "reported" && settledAssistantText !== undefined && !roleContextExhausted && !protocolTimedOut && !killedByAbort && !collectorFailure && toolTelemetryComplete && sawAgentStart && agentEnded && agentSettled && workerGuardAttested && workerMonitorAttested) {
          try { phaseResult.complete(buildResult(code, settledAssistantText), assistantFailures); }
          catch (error) {
            collectorFailure = error instanceof Error ? error : new Error(String(error));
            phaseResult.incomplete(`ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`, undefined, "closed");
          }
        } else {
          const reason = collectorFailure ? `ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`
            : roleContextExhausted ? "role worker exhausted context; partial output is not terminal" : code === 0
              ? new IncompleteWorkerReportError(phaseResult.workerTerminal).message
              : `child exited with code ${String(code)}; ${new IncompleteWorkerReportError(phaseResult.workerTerminal).message}`;
          try { phaseResult.incomplete(reason, actionEvidence.finalize(), "closed"); }
          catch (error) {
            // Preserve the original rejection if final evidence is also lost.
            collectorFailure ??= error instanceof Error ? error : new Error(String(error));
            phaseResult.incomplete(`ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`, undefined, "closed");
          }
        }
      });

      const dispatchTask = (): void => {
        if (!pipeStdin || !child.stdin || taskDispatched) return;
        taskDispatched = true;
        child.stdin.on("error", error => {
          collectorFailure ??= error instanceof Error ? error : new Error(String(error));
          context.store.fact("host", "PROMPT_DELIVERY_FAILED", id, projectLaunchHostFailure(error));
          context.store.transact({ type: "stream", id, complete: false });
          context.store.transact({ type: "stop", code: "PROMPT_DELIVERY_FAILED" });
        });
        child.stdin.end(task);
      };

      const abortHandler = () => {
        context.store.fact("host", healthPingExpiry() ? "HEALTH_PING_EXPIRED_DRAINING" : "CANCELLED_DRAINING", id);
        if (!healthPingExpiry()) context.store.transact({ type: "stop", code: "CANCELLED" });
        phaseResult.heartbeat(eventCount, child.pid);
        reportProgress(`Subagent ${profile.name}: cancellation requested; waiting for natural ownership and transport settlement.`);
      };
      if (options.signal) {
        if (options.signal.aborted) abortHandler();
        else options.signal.addEventListener("abort", abortHandler, { once: true });
      }

      if (!child.stdout) throw new Error(`Subagent ${profile.name} launched without a readable stdout pipe.`);
      const onWorkerLine = (line: string): void => {
        const trimmed = line;
        let logged = false;
        try {
          if (!trimmed) { appendSubagentPhaseLog(phaseLogFile, "stdout", line, logSanitizer); return; }
          let event: any;
          try { event = JSON.parse(trimmed); } catch { throw new Error("INVALID_WORKER_JSON_OBJECT"); }
          if (!event || typeof event !== "object" || Array.isArray(event)) throw new Error("INVALID_WORKER_JSON_OBJECT");
          // Raw SDK tool lifecycle only, before fallible logging/projections.
          // Assistant text cannot create an operation or repair missing phases.
          standardCollector?.event(event);
          const assistantEnd = event.type === "message_end" && event.message?.role === "assistant";
          const observedProvider = assistantEnd ? optionalString(event.message.provider) : undefined;
          const observedModel = assistantEnd ? optionalString(event.message.model) : undefined;
          const modelIdentityBound = !assistantEnd || observedProvider === launchPrompt.provider && observedModel === launchPrompt.model;
          if (!modelIdentityBound) { toolTelemetryComplete = false; context.store.fact("host", "WORKER_MODEL_ROUTE_UNBOUND", id, { observedProvider, observedModel }); }
          // Diagnostics are memory-only classification input, never publication
          // payload. Classify BEFORE either log or protocol sanitation removes them.
          const diagnostic = assistantEnd ? optionalString(event.message.errorMessage) ?? optionalString(event.message.error?.message)
            : ["auto_retry_start", "summarization_retry_scheduled"].includes(event.type) ? optionalString(event.errorMessage) : undefined;
          const diagnosticCategory = diagnostic && createAuthorized && (!assistantEnd || observedProvider && observedModel) ? classifyProviderHealthError(diagnostic, observedProvider ?? launchPrompt.provider, observedModel ?? launchPrompt.model) : undefined;
          if (diagnosticCategory) context.store.fact("provider", "PROVIDER_DIAGNOSTIC", id, diagnosticCategory);
          const policyRefusal = classifyProviderRefusal(event)
            ? { code: "provider_refused" as const, providerMessage: "MODEL POLICY REFUSAL" } : undefined;
          appendSubagentPhaseLog(phaseLogFile, "stdout", line, logSanitizer);
          logged = true;
          const safeEvent = protocolSanitizer.sanitize(event);
          if (isPiJsonProtocolEvent(event)) markFirstJsonProtocolEvent();
          else toolTelemetryComplete = false;
          if ((event?.type === "message_start" || event?.type === "message_end") && event.message?.role === "assistant" && (!sawAgentStart || agentEnded)) toolTelemetryComplete = false;
          if (event?.type === "auto_retry_start") {
            toolTelemetryComplete = false;
            context.store.fact("host", "UNAUTHORIZED_CHILD_PROVIDER_RETRY", id);
          }
          if (event?.type === "agent_start") { sawAgentStart = true; agentEnded = false; agentSettled = false; }
          if (event?.type === "agent_settled") { if (!sawAgentStart || !agentEnded) toolTelemetryComplete = false; agentSettled = true; healthStage("agent-settled"); }
          if (event?.type === "agent_start" || event?.type === "message_start" && event.message?.role === "assistant") {
            settledAssistantText = undefined; lastAssistantText = "";
          }
          if (["tool_execution_update", "tool_execution_end"].includes(event?.type) && toolCalls.total === 0) toolTelemetryComplete = false;
          eventCount++;
          // Authority must see every event before any additive timing parser or
          // publication can fail. Timing idempotence never skips validation.
          // A transport/protocol refusal does not close observation. Only an
          // actual evidence-journal failure makes this collector unavailable;
          // all other late bytes still belong to the naturally draining turn.
          try { if (!actionEvidenceFailed) actionEvidence.observe(sanitizeWorkerValue(event)); }
          catch (error) {
            actionEvidenceFailed = true;
            collectorFailure ??= error instanceof Error ? error : new Error(String(error));
            appendSubagentPhaseLog(phaseLogFile, "host", `ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`);
          }
          phaseResult.observeEvent(event, modelIdentityBound);
          if (assistantEnd && phaseResult.workerTerminal.finalState === "reported" && modelIdentityBound) healthStage("model-success");
          let timingChanged = false;
          try { timingChanged = commandTimes.observe(event); }
          catch {
            commandTimes.markUnavailable();
            timingChanged = true;
            // Parser errors may include worker secrets; persist only safe state.
            appendSubagentPhaseLog(phaseLogFile, "host", "COMMAND_TIMES_UNAVAILABLE: timing observation failed; authoritative evidence remains required.");
          }
          if (timingChanged) phaseResult.publishCommandTimes(commandTimes.snapshot());
          const progress = describeJsonEvent(profile.name, safeEvent);
          if (!collectorFailure) acknowledgeNoOutputAlarm(event, noOutputAlarmAckRoot);
          if (event?.type === "tool_execution_start") {
            const toolName = optionalString(event.toolName) ?? optionalString(event.tool_name);
            // Every start is execution evidence, even an unidentified tool.
            recordToolCall(toolCalls, toolName || "unknown");
            if (!toolName) toolTelemetryComplete = false;
          }

          // Respect Pi's child auto-retry lifecycle. An agent_end carrying
          // willRetry=true closes only the failed attempt, not the child turn.
          // Park its failures as recovered telemetry and keep accepting the
          // retry's assistant messages. A successful auto_retry_end is a
          // belt-and-braces recovery signal for protocol variants that omit or
          // reorder willRetry.
          if (options.recoverableRole && (event?.type === "agent_start" || (event?.type === "compaction_end" && event.willRetry === true))) {
            if (roleContextExhausted) recoveredAssistantFailures.push("role_context_exhaustion_auto_recovered");
            recoveredAssistantFailures.push(...assistantFailures);
            assistantFailures.length = 0;
            assistantProviderError = undefined;
            roleContextExhausted = false;
            agentEnded = false;
            settledAssistantText = undefined;
          }
          if (event?.type === "agent_end") {
            if ((event as { willRetry?: boolean }).willRetry === true) {
              if (roleContextExhausted) recoveredAssistantFailures.push("role_context_exhaustion_auto_recovered");
              recoveredAssistantFailures.push(...assistantFailures);
              assistantFailures.length = 0;
              assistantProviderError = undefined;
              agentEnded = true;
            } else {
              agentEnded = true;
            }
          }
          if (event?.type === "auto_retry_end" && (event as { success?: boolean }).success === true) {
            if (roleContextExhausted) recoveredAssistantFailures.push("role_context_exhaustion_auto_recovered");
            recoveredAssistantFailures.push(...assistantFailures);
            assistantFailures.length = 0;
            assistantProviderError = undefined;
            roleContextExhausted = false;
          }

          if (
            event?.type === "message_end" &&
            event.message?.role === "assistant" &&
            !agentEnded
          ) {
            settledAssistantText = undefined;
            lastAssistantText = sanitizeWorkerText(extractMessageText(safeEvent.message));
            const stopReason =
              optionalString(event.message.stopReason) ??
              optionalString(event.stopReason);
            const errorMessage = diagnostic;
            const normalizedStopReason = stopReason?.toLowerCase();
            if (options.recoverableRole && (isRoleContextExhaustion(stopReason, errorMessage) || isRoleRecoveryHandoff(lastAssistantText, options.recoverableRole))) roleContextExhausted = true;
            if (normalizedStopReason === "error" || normalizedStopReason === "aborted") {
              assistantFailures.push(`assistant stopReason=${normalizedStopReason}`);
            } else if (
              lastAssistantText.trim() &&
              (normalizedStopReason === "stop" || normalizedStopReason === "end_turn" || normalizedStopReason === "completed")
            ) {
              settledAssistantText = lastAssistantText;
            }
            if (diagnosticCategory) {
              assistantProviderError = diagnosticCategory;
              assistantFailures.push(`model diagnostic type=${diagnosticCategory.type}: ${diagnosticCategory.message}`);
            }
            terminalProviderRefusal = policyRefusal ?? terminalProviderRefusal;
          }
          phaseResult.heartbeat(eventCount, child.pid);
          publishRootResult();
          if (progress) reportProgress(sanitizeWorkerText(progress));
        } catch (error) {
          collectorFailure ??= error instanceof Error ? error : new Error(String(error));
          context.store.fact("host", "PROTOCOL_COLLECTION_FAILED", id, projectLaunchHostFailure(error));
          context.store.transact({ type: "stream", id, complete: false });
          if (!logged) appendSubagentPhaseLog(phaseLogFile, "stdout", line, logSanitizer);
          // Missing/malformed telemetry can never establish zero tool execution.
          toolTelemetryComplete = false;
        }
      };
      const stdoutReader = collectWorkerJsonLines(child.stdout, onWorkerLine, code => {
        collectorFailure ??= new Error(code); toolTelemetryComplete = false;
        context.store.fact("host", code, id);
        context.store.transact({ type: "stream", id, complete: false });
      });

      child.stderr?.on("data", (chunk) => {
        const text = chunk.toString();
        const attestationCandidate = guardAttestationBuffer + text;
        if (!workerMonitorAttested && attestationCandidate.includes(NO_OUTPUT_MONITOR_READY_MARKER)) { workerMonitorAttested = true; healthStage("monitor-ready"); }
        if (!workerGuardAttested && attestationCandidate.includes(NO_FORCE_KILL_GUARD_READY_MARKER)) {
          workerGuardAttested = true;
          healthStage("guard-ready");
          dispatchTask();
        }
        guardAttestationBuffer = attestationCandidate.slice(-512);
        stderr += text;
        stderrPending += text.split(NO_OUTPUT_MONITOR_READY_MARKER).join("").split(NO_FORCE_KILL_GUARD_READY_MARKER).join("");
        let newline: number;
        while ((newline = stderrPending.indexOf("\n")) >= 0) { observeProviderStderr(stderrPending.slice(0, newline)); stderrPending = stderrPending.slice(newline + 1); }
        const diagnostic = stderr.split(NO_OUTPUT_MONITOR_READY_MARKER).join("")
          .split(NO_FORCE_KILL_GUARD_READY_MARKER).join("").trim();
        if (diagnostic) context.store.fact("host", "STDERR_OBSERVED", id, { bytes: Buffer.byteLength(diagnostic) });

        appendSubagentPhaseLog(phaseLogFile, "stderr", safeStderr());
        phaseResult.heartbeat(eventCount, child.pid);
        publishRootResult();
      });

      child.stderr?.once("end", () => { if (stderrPending.trim()) observeProviderStderr(stderrPending); stderrPending = ""; });
      dispatchTask();
      // Pi loads explicit extensions before model/tool dispatch. Releasing stdin
      // here avoids its prompt-before-extension-error startup deadlock; the host
      // still fails closed below unless the guard attests before child exit.

      let exitCode: number | null;
      try {
        exitCode = await new Promise<number | null>((resolve, reject) => {
          child.on("error", error => {
            collectorFailure ??= error instanceof Error ? error : new Error(String(error));
            context.store.fact("host", "TRANSPORT_FAILED", id, projectLaunchHostFailure(error));
            context.store.transact({ type: "stream", id, complete: false });
          });
          void handle.started.catch(reject);
          child.on("close", code => resolve(code));
          activateOwnedWorker(child);
        });
      } catch (err) {
        if (firstJsonTimer) clearTimeout(firstJsonTimer);
        if (options.signal) options.signal.removeEventListener("abort", abortHandler);
        // A generic transport error is not EOF. Retain the collectors and
        // launch directory until actual close so late terminal bytes survive.
        pendingTransport = transportClosed;
        await transportClosed;
        await handle.ended;
        throw err;
      }

      if (firstJsonTimer) clearTimeout(firstJsonTimer);
      if (options.signal) options.signal.removeEventListener("abort", abortHandler);
      stdoutReader.close();
      stderr = safeStderr();
      // Unrecognized stderr must not erase a classified assistant diagnostic.
      // Recognized stderr keeps its precedence; unknown-only failures stay unknown.
      const providerError = stderrProviderError?.type === "unknown"
        ? assistantProviderError ?? stderrProviderError
        : stderrProviderError ?? assistantProviderError;

      const buildCandidate = (): SubagentResult => buildResult(exitCode);
      const throwAmbiguousIfMutating = (errorMessage: string, observationsLost = false): void => {
        if (!observationsLost && !options.policyRetryBudget?.transportManaged && isNoToolInfrastructureFailure([...assistantFailures, stderr], toolCalls, toolTelemetryComplete && sawAgentStart && agentEnded)) {
          phaseResult.infrastructureFailure();
          options.policyRetryBudget?.retain(phaseResult.retryEvidence("infrastructure_no_tools"));
          throw new SubagentInfrastructureError();
        }
        const mutatingEvidence = options.phaseMutates === true || toolCalls.mutating > 0;
        if (!mutatingEvidence) return;
        const candidate = lastAssistantText.trim() ? buildCandidate() : undefined;
        throw new SubagentTerminalAmbiguousError(profile.name, {
          phaseResultFile: phaseResult.file,
          code: candidate ? "AMBIGUOUS_COMPLETION" : "RESULT_LOST_AFTER_MUTATION",
          resultLost: !candidate,
          errorMessage,
          exitCode,
          stderr: stderr.trim(),
          assistantFailures: [...assistantFailures],
          ...(candidate ? { candidate } : {}),
        });
      };

      context.store.transact({ type: "stream", id, complete: !collectorFailure && toolTelemetryComplete && sawAgentStart && agentEnded && agentSettled && workerMonitorAttested && workerGuardAttested && !protocolTimedOut });
      if (collectorFailure) {
        throwAmbiguousIfMutating(`ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`, true);
        throw new Error(`ACTION_EVIDENCE_PERSISTENCE_FAILED: ${collectorFailure.message}`);
      }
      if (!workerMonitorAttested) {
        throwAmbiguousIfMutating(`NO_OUTPUT_MONITOR_NOT_LOADED: ${agentName}`, true);
        throw new Error(`NO_OUTPUT_MONITOR_NOT_LOADED: ${agentName} did not attest the explicitly loaded command monitor.`);
      }
      if (!workerGuardAttested) {
        throwAmbiguousIfMutating(`NO_FORCE_KILL_GUARD_NOT_LOADED: ${agentName}`, true);
        throw new Error(`NO_FORCE_KILL_GUARD_NOT_LOADED: ${agentName} did not attest the explicitly loaded bash timeout interceptor.`);
      }
      if (!toolTelemetryComplete || !sawAgentStart || !agentEnded || !agentSettled) {
        context.store.fact("host", "PROTOCOL_LIFECYCLE_INCOMPLETE", id);
        throwAmbiguousIfMutating("WORKER_PROTOCOL_LIFECYCLE_INCOMPLETE", true);
        throw new Error("WORKER_PROTOCOL_LIFECYCLE_INCOMPLETE");
      }
      if (roleContextExhausted && !killedByAbort && !protocolTimedOut) throw new RoleContextExhaustionError(buildCandidate());
      await handle.ended;
      healthStage("ownership-and-transport-joined");
      const tree = phaseResult.processTree;
      if (!tree || tree.status !== "clean" || tree.unknown.length || !toolTelemetryComplete) {
        context.store.fact("host", "OWNERSHIP_OR_STREAM_UNPROVEN", id);
        throw new Error("WORKER_PROCESS_GENERATION_NOT_CLEAN");
      }
      if (deliveryFailed) throw new Error("HOST_PROGRESS_DELIVERY_FAILED");
      if (options.signal?.aborted) throw new Error("RUN_ADMISSION_CANCELLED");
      if (context.deadline !== undefined && Date.now() >= context.deadline) throw new Error("RUN_ADMISSION_HEALTH_EXPIRED");
      const durableResult = phaseResult.reportedForSettlement();
      if (settledAssistantText !== undefined && phaseResult.file && !durableResult && !killedByAbort && !protocolTimedOut) {
        throw new SubagentTerminalAmbiguousError(profile.name, {
          phaseResultFile: phaseResult.file,
          code: "AMBIGUOUS_COMPLETION", resultLost: false,
          errorMessage: "TERMINAL_PUBLICATION_FAILED: settled output retained but durable completion unavailable; replay forbidden.",
          exitCode, stderr, assistantFailures: [...assistantFailures], candidate: buildResult(exitCode, settledAssistantText),
        });
      }
      if (stderrProviderError || assistantFailures.length > 0 && settledAssistantText !== undefined) {
        throw new Error("WORKER_PROVIDER_OR_ASSISTANT_FAILURE_RETAINED");
      }
      if (!killedByAbort && !protocolTimedOut && durableResult) {
        if (assistantFailures.length > 0) {
          reportProgress(
            `Subagent ${profile.name}: transport failed after a complete host-owned phase result; recovered ${phaseResult.file}.`,
          );
        }
        // A proactive executor handoff is a real producer contract, not a
        // guessed truncation flag. Bind unfinished logical work BEFORE the
        // physical settlement becomes visible to any successor. It remains a
        // clean physical report; only a bounded same-role continuation can
        // discharge this obligation, never a phase-completion checkpoint.
        const handoff = options.executorContinuation && readContinuationContract(options.executorContinuation.taskId, options.executorContinuation);
        if (handoff?.remaining.some(item => item.trim())) {
          durableResult.contextExhaustionSignal = true;
          context.store.fact("model", "EXECUTOR_HANDOFF_PENDING", id,
            { taskId: handoff.taskId, handoffId: handoff.handoffId });
        }
        finalResult = durableResult;
        return finalResult;
      }
      if (killedByAbort) throw new Error(`Subagent ${agentName} aborted.`);
      if (!protocolTimedOut && phaseResult.workerTerminal.stopCategory === "error" && !terminalProviderRefusal && !classifyProviderRefusal(assistantFailures.join("; "))
        && !/type=(?:auth|rate_limit)\b|authentication|unauthorized|oauth|quota|rate.limit/i.test([...assistantFailures, stderr].join("; "))
        && eligibleToolTransportReplacement({ diagnostics: phaseResult.workerFailureDiagnostics,
          telemetryComplete: toolTelemetryComplete && sawAgentStart && agentEnded,
          tools: toolCalls, actionEvidence: actionEvidence.finalize(), enforcedReadOnly: Array.isArray(profile.tools) && profile.tools.every(tool => ([...READ_ONLY_EVIDENCE_TOOLS, "bash"] as readonly string[]).includes(tool)) })) {
        phaseResult.transportReadOnlyFailure(actionEvidence.finalize());
        options.policyRetryBudget?.retain(phaseResult.retryEvidence("transport_read_only"));
        reportProgress(`Subagent ${profile.name}: first provider_transport_failure preserved; considering ONE fresh same-route replacement, not replay.`);
        throw new SubagentTransportReplacementError();
      }
      // Authentication/infrastructure evidence takes precedence even when a
      // provider also includes policy wording. Rewording is not restoration.
      if (isInfrastructureFailure([...assistantFailures, stderr])) {
        throwAmbiguousIfMutating("WORKER_INFRASTRUCTURE: provider failed after tool execution or with unknown telemetry; redispatch refused.");
        throw new Error("WORKER_INFRASTRUCTURE: tool execution or unknown telemetry prevents automatic retry.");
      }
      const providerRefusal = terminalProviderRefusal
        ?? classifyProviderRefusal(assistantFailures.join("; "))
        ?? classifyProviderRefusal(stderr);
      if (providerRefusal) {
        const retryAttempt = options.policyRetryBudget?.used ? 1 : options.providerRefusalRetryAttempt ?? 0;
        const retryEligible = !options.policyRetryBudget?.transportManaged && !options.policyRetryBudget?.transportReplacement && isProvablyReadOnlySubagent(options.readOnly || options.verifier, profile.tools) && toolTelemetryComplete && sawAgentStart && agentEnded && toolCalls.mutating === 0;
        if (retryEligible) phaseResult.readOnlyProviderRefusal(actionEvidence.finalize());
        if (!options.disableProviderRefusalRetry && retryEligible && retryAttempt === 0) {
          options.policyRetryBudget?.retain(phaseResult.retryEvidence("provider_refused_read_only"));
        }
        throw new ProviderRefusalError(profile.name, {
          providerMessage: sanitizeWorkerText(providerRefusal.providerMessage),
          retryAllowed: false,
          retryEligible,
          retryAttempted: retryAttempt > 0,
          mutationAmbiguous: !retryEligible,
        });
      }
      if (protocolTimedOut) {
        const message = JSON.stringify({
          type: "pi_child_first_json_timeout",
          agent: agentName,
          timeoutMs: firstJsonTimeoutMs,
          pid: child.pid,
          cwd: options.cwd,
          commandBasename: path.basename(launch.command),
          launchRuntime: command.launchRuntime,
        });
        throwAmbiguousIfMutating(message);
        throw new Error(message);
      }
      if (exitCode !== 0) {
        const message = `Subagent ${agentName} exited with code ${exitCode}. stderr: ${truncateWithNotice(stderr.trim(), 2000, "stderr")}`;
        throwAmbiguousIfMutating(message);
        throw new Error(message);
      }
      if (assistantFailures.length > 0) {
        const stderrSuffix = stderr.trim()
          ? ` stderr: ${truncateWithNotice(stderr.trim(), 1000, "stderr")}`
          : "";
        const message =
          `Subagent ${agentName} reported assistant failure despite exit code 0: ` +
          `${truncateWithNotice(assistantFailures.join("; "), 2000, "assistant failure details")}.${stderrSuffix}`;
        throwAmbiguousIfMutating(message);
        throw new Error(message);
      }

      if (phaseResult.workerTerminal.finalState !== "reported") {
        const error = new IncompleteWorkerReportError(phaseResult.workerTerminal);
        throwAmbiguousIfMutating(error.message, true);
        throw error;
      }
      // No second success path may manufacture a report after the retained
      // final publication refused it. Candidate text remains inspection-only.
      throw new IncompleteWorkerReportError(phaseResult.workerTerminal);
    }
    throw new Error(`Subagent ${agentName} did not launch: no spawn attempts were available.`);
  } catch (error) {
    launchFailed = true;
    context.store.fact("host", "LAUNCH_REFUSED", id, projectLaunchHostFailure(error));
    context.store.transact({ type: "refuse", id, code: "LAUNCH_REFUSED" });
    if (!childCreated && phaseResult) phaseResult.incomplete(error instanceof Error ? error.message : String(error), undefined, createAuthorized ? undefined : "never_dispatched");
    if ((childCreated || createAuthorized) && options.phaseMutates === true
      && !(error instanceof SubagentTerminalAmbiguousError || error instanceof SubagentDetachedError
        || error instanceof SubagentInfrastructureError)) {
      throw retainStandardTestFailure(new SubagentTerminalAmbiguousError(profile.name, { phaseResultFile: phaseResult.file,
        code: "RESULT_LOST_AFTER_MUTATION", resultLost: true, errorMessage: String(error), exitCode: null,
        stderr: "Postdispatch observations unavailable; inspect preserved phase/log artifacts.", assistantFailures: [] }), standardTestOperations);
    }
    throw retainStandardTestFailure(error, standardTestOperations);
  } finally {
    // The handle exists even if acquisition never returned a worker identity.
    if (ownershipHandle) await ownershipHandle.ended;
    if (pendingTransport) await pendingTransport;
    if (tempDir !== undefined && createAuthorized && phaseResult.processTree?.status !== "clean") {
      cleanupComplete = false;
      context.store.fact("host", "LAUNCH_DIRECTORY_RETAINED_OWNERSHIP_UNPROVEN", id, { directory: tempDir });
    } else if (tempDir !== undefined) {
      try { await rm(tempDir, { recursive: true, force: true }); }
      catch (error) {
        cleanupComplete = false;
        context.store.fact("host", "REMOVE_LAUNCH_DIRECTORY_FAILED", id, projectLaunchHostFailure(error));
      }
    }
    context.store.transact({ type: "settle", id, transportDrained: true, cleanupComplete });
    const settled = context.store.outcome().attempts.find(a => a.id === id)!;
    healthStage("cleanup-and-settlement");
    context.store.fact("closure", "NATURAL_SETTLEMENT", id, { state: settled.state, ownership: settled.ownership, transportDrained: settled.transportDrained, observerEnded: settled.observerEnded, cleanupComplete });
    if (finalResult) finalResult.durationMs = Date.now() - startedAt;
    if (!launchFailed && (options.signal?.aborted || context.deadline !== undefined && Date.now() >= context.deadline)) {
      const expiry = context.deadline !== undefined && Date.now() >= context.deadline;
      context.store.fact("host", "POST_SETTLEMENT_BOUND_REFUSAL", id, { code: expiry ? "HEALTH_EXPIRED" : "CANCELLED" });
      context.store.transact({ type: "refuse", id, code: expiry ? "HEALTH_EXPIRED" : "CANCELLED" });
      if (options.signal?.aborted && !healthPingExpiry()) context.store.transact({ type: "stop", code: "CANCELLED" });
      throw retainStandardTestFailure(new Error(expiry ? "RUN_ADMISSION_HEALTH_EXPIRED" : "RUN_ADMISSION_CANCELLED"), standardTestOperations);
    }
    if (!cleanupComplete && !launchFailed) throw retainStandardTestFailure(new Error("HOST_LAUNCH_DIRECTORY_CLEANUP_FAILED"), standardTestOperations);
  }

}

export { preflightProviderHealth, type PreflightRoute, type PreflightResult } from "./startup-health";

// ── runBoundedPool ─────────────────────────────────────────────────────────

/**
 * Run a bounded pool of concurrent workers over an array of items.
 *
 * Role-agnostic: takes any items and any worker function. By itself
 * it does NOT enforce a spawn ceiling — the caller should use a
 * SpawnGuard to bound resource usage.
 */
export async function runBoundedPool<T, R>(
  items: T[],
  concurrency: number,
  outerSignal: AbortSignal | undefined,
  worker: (item: T, index: number, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const controller = new AbortController();
  let nextIndex = 0;
  let firstError: unknown;
  let failed = false;

  const abortSiblings = (error: unknown) => {
    if (!failed) { firstError = error; failed = true; }
    if (!controller.signal.aborted) controller.abort();
  };

  const outerAbortHandler = () => abortSiblings(new Error("Orchestration aborted."));
  if (outerSignal) {
    if (outerSignal.aborted) outerAbortHandler();
    else outerSignal.addEventListener("abort", outerAbortHandler, { once: true });
  }

  const workerCount = Math.min(concurrency, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (!controller.signal.aborted) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index, controller.signal);
      } catch (error) {
        abortSiblings(error);
        return;
      }
    }
  });

  try {
    await Promise.allSettled(runners);
  } finally {
    if (outerSignal) outerSignal.removeEventListener("abort", outerAbortHandler);
  }

  if (failed) throw firstError;
  throwIfAborted(outerSignal);
  return results;
}

// ── buildExecutionWaves ────────────────────────────────────────────────────

/**
 * Build a topological wave schedule from items with `id` and `dependsOn`.
 *
 * Returns an array of waves where each wave is an array of items whose
 * dependencies have all been satisfied by previous waves. Items in the
 * same wave are independent and can run concurrently.
 *
 * Throws on duplicate IDs, missing dependencies, or dependency cycles.
 *
 * This is role-agnostic — it only knows about `id` and `dependsOn` fields.
 */
export function buildExecutionWaves<T extends { id: string; dependsOn: string[] }>(
  items: T[],
): T[][] {
  const itemById = new Map<string, T>();
  for (const [index, item] of items.entries()) {
    if (!item.id.trim()) throw new Error(`Item at index ${index} has an empty id.`);
    if (itemById.has(item.id)) throw new Error(`Duplicate item id: ${item.id}`);
    itemById.set(item.id, item);
  }

  for (const item of items) {
    for (const dependencyId of item.dependsOn) {
      if (!itemById.has(dependencyId)) {
        throw new Error(`Item ${item.id} depends on unknown id: ${dependencyId}`);
      }
    }
  }

  const completed = new Set<string>();
  const remaining = new Map(items.map((item) => [item.id, new Set(item.dependsOn)]));
  const waves: T[][] = [];

  while (remaining.size > 0) {
    const readyIds = [...remaining.entries()]
      .filter(([, dependencies]) =>
        [...dependencies].every((dependencyId) => completed.has(dependencyId)),
      )
      .map(([id]) => id);

    if (readyIds.length === 0) {
      throw new Error(
        `Dependency cycle detected among item ids: ${[...remaining.keys()].join(", ")}`,
      );
    }

    const wave = readyIds.map((id) => itemById.get(id)!);
    waves.push(wave);
    for (const id of readyIds) {
      remaining.delete(id);
      completed.add(id);
    }
  }

  return waves;
}

// ── runWorkGraph ───────────────────────────────────────────────────────────

/**
 * Run a work graph (array of waves) through a bounded pool.
 *
 * Each wave runs to completion (with bounded concurrency) before the next
 * wave begins. Between waves, the abort signal is checked so a long-running
 * graph can be cancelled cooperatively.
 *
 * This is role-agnostic: it takes waves and a worker, and does not know
 * what the items represent or what the worker produces.
 */
export async function runWorkGraph<T, R>(
  waves: T[][],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T, index: number, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const outputs: R[] = [];
  for (const [waveIndex, wave] of waves.entries()) {
    throwIfAborted(signal);
    const waveOutputs = await runBoundedPool(wave, concurrency, signal, async (task, index, workerSignal) => {
      return worker(task, index, workerSignal);
    });
    outputs.push(...waveOutputs);
    if (waveIndex < waves.length - 1) throwIfAborted(signal);
  }
  return outputs;
}

// ── Utility helpers (internal plumbing) ────────────────────────────────────

interface ResolvedPiCommand {
  command: string;
  argsPrefix: string[];
  shell?: boolean;
  env?: NodeJS.ProcessEnv;
  launchRuntime?: string;
  runtimeFreshness?: Record<string, unknown>;
}

function buildSubagentSystemPrompt(profile: AgentProfile): string {
  const parts = [
    `You are the isolated Pi subagent named ${profile.name}.`,
    profile.description ? `Description: ${profile.description}` : "",
    profile.agencyLevel !== undefined ? `Agency level: ${profile.agencyLevel}` : "",
    "You receive only the task in the user prompt. Do not assume access to parent conversation history.",
    "Do not call or request a shared blackboard. Return a final concise assistant response for the orchestrator.",
    "Do not invoke the orchestrate tool or spawn additional orchestrations.",
    profile.systemPrompt ?? "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

function describeJsonEvent(agentName: string, event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const raw = event as Record<string, unknown>;
  const eventType = optionalString(raw.type);
  const assistantEvent =
    raw.assistantMessageEvent && typeof raw.assistantMessageEvent === "object"
      ? (raw.assistantMessageEvent as Record<string, unknown>)
      : undefined;
  const innerType = optionalString(assistantEvent?.type) ?? eventType;

  if (eventType === "tool_execution_update") {
    const partial = raw.partialResult && typeof raw.partialResult === "object"
      ? raw.partialResult as Record<string, unknown>
      : undefined;
    const details = partial?.details && typeof partial.details === "object"
      ? partial.details as Record<string, unknown>
      : undefined;
    const alarm = details?.noOutputAlarm && typeof details.noOutputAlarm === "object"
      ? details.noOutputAlarm as Record<string, unknown>
      : undefined;
    if (alarm?.type === "command_no_output_alarm") {
      return `COMMAND_NO_OUTPUT_ALARM ${JSON.stringify({
        agentName,
        toolCallId: raw.toolCallId,
        commandId: alarm.commandId,
        invocationId: alarm.invocationId,
        wallTime: alarm.wallTime,
        elapsedMs: alarm.elapsedMs,
        noOutputMs: alarm.noOutputMs,
        eligibility: alarm.eligibility,
      })}`;
    }
  }

  if (innerType === "tool_call_start") {
    const toolName =
      optionalString(assistantEvent?.toolName) ?? optionalString(raw.toolName) ?? "unknown-tool";
    return `Subagent ${agentName}: tool call started (${toolName})`;
  }
  if (eventType === "tool_execution_start") {
    const toolName = optionalString(raw.toolName) ?? "unknown-tool";
    return `Subagent ${agentName}: executing tool ${toolName}`;
  }
  if (eventType === "tool_execution_end") {
    const toolName = optionalString(raw.toolName) ?? "unknown-tool";
    return `Subagent ${agentName}: tool ${toolName} finished`;
  }
  if (eventType === "message_start") return `Subagent ${agentName}: assistant response started`;
  if (eventType === "message_end") return `Subagent ${agentName}: assistant response finished`;
  if (eventType === "agent_end") return `Subagent ${agentName}: process agent_end received`;
  return null;
}

function extractMessageText(message: { content?: unknown }): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && (part as Record<string, unknown>).type === "text") {
        return String((part as Record<string, unknown>).text ?? "");
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function resolvePiCommand(): ResolvedPiCommand {
  const runtime = resolveRuntime({ cli: process.env.PI_CLI_PATH ?? process.env.PI_CLI, sourceRoot: process.env.PI_RUNTIME_SOURCE_ROOT, reason: process.env.PI_RUNTIME_FREEZE_REASON });
  return resolvePiChildCommand(runtime.cli, "public live Pi runtime", { observedRuntime: runtime });
}

function resolvePiCliPath(cliPath: string, envName: string): ResolvedPiCommand {
  return resolvePiChildCommand(cliPath, envName);
}

function shouldUseWindowsShell(command: string): boolean | undefined {
  if (process.platform !== "win32") return undefined;
  return /\.(cmd|bat)(?:$|\s)/i.test(command) ? true : undefined;
}

function isExistingPiCliScript(candidate: string): boolean {
  return (
    /pi-coding-agent[\\/]dist[\\/](main|cli)\.js$/.test(candidate) && existsSync(candidate)
  );
}

function resolveInstalledPiCliScript(): string | null {
  const candidates = [
    process.env.APPDATA
      ? path.join(
          process.env.APPDATA,
          "npm",
          "node_modules",
          "@earendil-works",
          "pi-coding-agent",
          "dist",
          "cli.js",
        )
      : "",
    path.join(
      os.homedir(),
      ".npm-global",
      "lib",
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      "cli.js",
    ),
    path.join(
      os.homedir(),
      ".nvm",
      "versions",
      "node",
      "current",
      "lib",
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      "cli.js",
    ),
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Format a provider/model pair for display/logging.
 * Also exported so shapes can use it for progress messages.
 */
export function formatRoutedModel(provider?: string, model?: string): string {
  if (provider && model) return `${provider}/${model}`;
  if (model) return model;
  if (provider) return `${provider}/default`;
  return "Pi default provider/model";
}

function rejectLocalModelIfNeeded(profile: AgentProfile, allowLocalModel: boolean) {
  if (allowLocalModel) return;
  const combined = `${profile.provider ?? ""} ${profile.model ?? ""}`.toLowerCase();
  if (/\b(local|ollama|lmstudio|llama\.cpp|kobold|text-generation-webui)\b/.test(combined)) {
    throw new Error(
      `Agent ${profile.name} appears to target a local model (${profile.provider ?? ""}/${profile.model ?? ""}). Set allowLocalModel=true to permit it.`,
    );
  }
}

function writeJsonPublicationAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const safe = value && typeof value === "object" && "task" in value && "text" in value && "stderr" in value
    ? sanitizeSubagentResult(value as SubagentResult) : sanitizeWorkerValue(value);
  writeFileSync(temporary, `${JSON.stringify(safe, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, file);
}

async function mkTempDir(): Promise<string> {
  const dir = path.join(
    os.tmpdir(),
    `pi-orchestrator-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  await mkdir(dir, { recursive: true });
  return dir;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-z0-9_.-]+/gi, "_").slice(0, 80) || "agent";
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function truncateWithNotice(text: string, max: number, label: string): string {
  if (text.length <= max) return text;
  const notice = `\n\n_(${label} truncated: ${text.length - max} additional characters omitted.)_`;
  return `${text.slice(0, Math.max(0, max - notice.length))}${notice}`;
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Orchestration aborted.");
}

type WorkerExtensionIdentity = "monitor-bootstrap" | "no-output-monitor" | "execution-constraints" | "unknown";
type WorkerExtensionCategory = "missing-explicit-path" | "invalid-factory" | "load-failure" | "registration-conflict" | "unknown";
type WorkerExtensionLoad = {
  boundary: "worker-preparation/resource-loader"; count: number; overflow: boolean;
  diagnostics: { identity: WorkerExtensionIdentity; category: WorkerExtensionCategory }[];
  loaded: Exclude<WorkerExtensionIdentity, "unknown">[];
};
// Observation only. Never invoke diagnostic getters or retain arbitrary strings.
function loaderData(value: unknown, key: string): any {
  try { return Object.getOwnPropertyDescriptor(value, key)?.value; } catch { return undefined; }
}
function boundedWorkerExtensionLoad(resources: unknown, expected: readonly (readonly [string, Exclude<WorkerExtensionIdentity, "unknown">])[], total: number): WorkerExtensionLoad {
  const result: WorkerExtensionLoad = { boundary: "worker-preparation/resource-loader", count: Math.min(total, 16), overflow: total > 16, diagnostics: [], loaded: [] };
  try {
    const errors = loaderData(resources, "errors"), extensions = loaderData(resources, "extensions");
    const identity = (value: unknown): WorkerExtensionIdentity => expected.find(([selected]) => typeof value === "string" && value === selected)?.[1] ?? "unknown";
    for (let i = 0; i < result.count; i++) {
      const error = loaderData(errors, String(i)), selected = loaderData(error, "path"), message = loaderData(error, "error");
      let category: WorkerExtensionCategory = "unknown";
      if (typeof message === "string" && message.length <= 8192) {
        if (typeof selected === "string" && message === "Extension path does not exist: " + selected) category = "missing-explicit-path";
        else if (typeof selected === "string" && message === "Extension does not export a valid factory function: " + selected) category = "invalid-factory";
        else if (message.startsWith("Failed to load extension: ")) category = "load-failure";
        else if (/^(?:Tool "[^"\r\n]+"|Flag "--[^"\r\n]+") conflicts with .+$/.test(message)) category = "registration-conflict";
      }
      result.diagnostics.push({ identity: identity(selected), category });
    }
    // Only three selected expected labels, in selection order. No arbitrary
    // loaded path survives, and malformed collections simply lack attribution.
    const length = loaderData(extensions, "length");
    if (Array.isArray(extensions) && Number.isSafeInteger(length) && length <= 8192) {
      for (const [selected, label] of expected) {
        for (let i = 0; i < length; i++) if (loaderData(loaderData(extensions, String(i)), "path") === selected) { result.loaded.push(label); break; }
      }
    }
  } catch { /* Diagnostic failure cannot replace the original loader refusal. */ }
  while (result.diagnostics.length < result.count) result.diagnostics.push({ identity: "unknown", category: "unknown" });
  return result;
}
function projectWorkerExtensionLoad(error: unknown): WorkerExtensionLoad | undefined {
  try {
    const value = loaderData(error, "extensionLoad"), count = loaderData(error, "count"), overflow = loaderData(error, "overflow");
    if (!Number.isSafeInteger(count) || count < 1 || count > 16 || typeof overflow !== "boolean") return undefined;
    const result: WorkerExtensionLoad = { boundary: "worker-preparation/resource-loader", count, overflow, diagnostics: [], loaded: [] };
    const identities = ["monitor-bootstrap", "no-output-monitor", "execution-constraints"];
    const categories = ["missing-explicit-path", "invalid-factory", "load-failure", "registration-conflict", "unknown"];
    const entries = loaderData(value, "diagnostics"), loaded = loaderData(value, "loaded");
    for (let i = 0; i < count; i++) {
      const entry = loaderData(entries, String(i)), identity = loaderData(entry, "identity"), category = loaderData(entry, "category");
      result.diagnostics.push({ identity: identities.includes(identity) ? identity : "unknown", category: categories.includes(category) ? category : "unknown" });
    }
    if (Array.isArray(loaded) && loaderData(loaded, "length") <= 3) {
      for (const label of identities) for (let i = 0; i < loaded.length; i++) if (loaderData(loaded, String(i)) === label) { result.loaded.push(label as Exclude<WorkerExtensionIdentity, "unknown">); break; }
    }
    return result;
  } catch { return undefined; }
}

/** Sanitized HOST observations never enter a provider classifier. */
export function projectLaunchHostFailure(error: unknown): { message: string; code?: string; extensionLoad?: WorkerExtensionLoad } {
  if (loaderData(error, "message") === "WORKER_EXTENSION_LOAD_REFUSED") {
    const extensionLoad = projectWorkerExtensionLoad(error);
    return { message: "WORKER_EXTENSION_LOAD_REFUSED", ...(extensionLoad ? { extensionLoad } : {}) };
  }
  const e = error as { message?: unknown; code?: unknown };
  return { message: sanitizeWorkerText(typeof e?.message === "string" ? e.message : String(error)).slice(0, 1000),
    ...(typeof e?.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(e.code) ? { code: e.code } : {}) };
}

/** Own construction as well as settlement. Every started responsibility is
 * retained before the next fallible callback. Stop admission on first refusal,
 * but collect all already preparing/attached peers through natural closure. */
export async function settleLaunchBatch<I, T>(
  admission: AdmissionContext, items: readonly I[], launch: (item: I, index: number) => Promise<T>,
): Promise<T[]> {
  const launches: Promise<T>[] = [];
  let failed = false, firstError: unknown;
  const refuse = (error: unknown, index: number): void => {
    if (failed) return;
    failed = true; firstError = error;
    try { admission.store.fact("host", "LAUNCH_BATCH_REFUSED", undefined, { batchId: admission.batchId, memberIndex: index, requestedMembers: items.length, ...projectLaunchHostFailure(error) }); } catch { /* store retains persistence uncertainty; still drain */ }
    try { admission.store.transact({ type: "stop", code: "LAUNCH_BATCH_REFUSED" }); } catch { /* failure cannot abandon the batch */ }
  };
  for (const [index, item] of items.entries()) {
    if (failed) break;
    try {
      const responsibility = Promise.resolve(launch(item, index));
      launches.push(responsibility.catch(error => { refuse(error, index); throw error; }));
    } catch (error) { refuse(error, index); break; }
  }
  const settled = await Promise.allSettled(launches);
  if (failed) throw firstError;
  return settled.map(r => (r as PromiseFulfilledResult<T>).value);
}
