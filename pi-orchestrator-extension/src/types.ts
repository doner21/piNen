import type { AdmissionContext } from "./run-admission";
/**
 * Layer B — Orchestration Shape Interface
 * ========================================
 * Defines the contract every orchestration shape must satisfy.
 *
 * Shapes are siblings: they stand on the substrate, and they never build on
 * each other. A shape receives only normalized parameters and substrate
 * capabilities (spawnSubagent, runBoundedPool, buildExecutionWaves,
 * runWorkGraph, SpawnGuard, SUBSTRATE_CAPS, etc.).
 *
 * ONE-LINE RULE: Shapes are siblings, they stand on the substrate, they
 * never build on each other.
 */

import type { AgentProfile } from "./substrate";
import type { HardGatesMode } from "./judgment";
import type { LoadedRunState } from "./run-state";

// ── OrchestrationShape interface ───────────────────────────────────────────

/**
 * Host-visible execution risk. `read-only` is the only classification that may
 * bypass task-boundary supervision. Both executor-bearing and mutating shapes must
 * either advertise a supported host protocol or fail closed unless the caller
 * explicitly selects legacy `supervision: "off"` execution.
 */
export type ShapeExecutionClassification = "read-only" | "executor-bearing" | "mutating";

/** Stable identity of the host-owned task-boundary protocol. */
export type HostSupervisionProtocolId = "host-task-boundary-v1";

/**
 * Capability advertised by a shape. Adapter ids identify the deterministic
 * bridge that translates a shape's lifecycle to the shared host protocol;
 * they are persisted so a resumed run cannot silently switch adapters.
 */
export interface ShapeSupervisionProtocol {
  protocolId: HostSupervisionProtocolId;
  adapterId: string;
  adapterVersion: 1;
}

export interface ShapeExecutionContract {
  classification: ShapeExecutionClassification;
  supervision?: ShapeSupervisionProtocol;
}

/**
 * Every orchestration shape must implement this interface.
 *
 * Shapes are registered in the shape registry and selected via the
 * --paradigm flag (or the `paradigm` tool parameter). The default
 * paradigm is `plan-execute-verify`.
 */
export interface OrchestrationShape {
  /** Unique identifier for the shape (used with --paradigm). */
  name: string;
  /** Human-readable description shown when listing available shapes. */
  description: string;
  /**
   * Explicit execution/supervision capability. Optional only while historical
   * shapes are migrated: the shared resolver treats omission as unknown and
   * fail-closed, never as read-only. New registrations must provide it.
   */
  execution?: ShapeExecutionContract;
  /** Pure route discovery, before health or any product prompt/session prep. */
  healthRoutes?(params: NormalizedParams): Array<{ role: string; agentName: string; modelOverride?: { provider?: string; model?: string }; inheritedModel?: { provider?: string; model?: string } }>;
  /** Execute the orchestration using only substrate primitives. */
  run(context: OrchestrationShapeContext): Promise<OrchestrationShapeResult>;
}

/** Context passed to every OrchestrationShape.run() invocation. */
export interface OrchestrationShapeContext {
  admission: AdmissionContext;
  /** Normalized parameters from the tool/command invocation. */
  params: NormalizedParams;
  /** AbortSignal to cancel the entire orchestration. */
  signal?: AbortSignal;
  /** Progress callback — shapes emit text updates through this channel. */
  onUpdate?: (update: unknown) => void;
  /** Model/provider inherited from the parent Pi call context. */
  inheritedModel?: { provider?: string; model?: string };
  /** Loaded agent profiles (defaults + custom agents from ~/.pi/agent/agents). */
  agents: Map<string, AgentProfile>;
  /** Pre-computed model routing inference from the task text.
   *  This is computed during normalization before the shape is invoked
   *  so shapes do not need to re-parse routing from natural language. */
  inferredModelRouting: InferredModelRouting;
  /** Stable run identifier (used for checkpoint/resume state). */
  runId?: string;
  /** Loaded state when this dispatch is a resume of a previous run
   *  (ABORT-RESUME-DESIGN.md). Shapes that support resume restore completed
   *  phases from checkpoints and re-attach or respawn detached phases. */
  resumeState?: LoadedRunState;
}

/** Result returned by a shape after orchestration completes. */
export interface OrchestrationShapeResult {
  markdown: string;
  details: unknown;
}

// ── Shared parameter types ─────────────────────────────────────────────────

export interface FrozenTestAuthorizationEntrypoint {
  path: string;
  sha256: string;
  bytes: number;
  source: "package-test-script";
}

export interface FrozenTestAuthorizationPolicy {
  schemaVersion: 1;
  authority: "run-admission-owner-task";
  workspaceRealPath: string;
  packageJsonSha256: string | null;
  ownerTaskSha256: string;
  existingEntrypoints: FrozenTestAuthorizationEntrypoint[];
  approvedDynamicScopes: string[];
  allowedNodeOptions: string[];
  policyHash: string;
}

/** Normalized parameters, produced before any shape is invoked. */
export interface WorkerExecutionConstraints {
  /** Reject worker bash calls that supply any own `timeout` argument key. */
  noForceKill: boolean;
  /** Immutable run-scoped authority captured before the first worker. */
  testAuthorization?: FrozenTestAuthorizationPolicy;
  /** Host/admission-owned grants; a planner may add needs, never grants. */
  protectedAreaAuthorization?: {
    needed?: string[];
    grants: string[];
    paths: string[];
    descriptions?: string[];
  };
}

/** Internal producer DATA captured from original admission, never a plan/profile. */
export interface StandardTestScope {
  readonly cwd: string;
  readonly writeSet: readonly string[];
  readonly evidenceRoots: readonly string[];
}
/** One physical worker's correlated projection; not assistant test claims. */
export interface StandardTestObservation {
  helperCallId: string;
  role: "coder" | "reviewer";
  collection: Record<string, unknown>;
}

export interface NormalizedParams {
  standardTestScope?: StandardTestScope;
  task: string;
  plannerAgent: string;
  executorAgent: string;
  verifierAgent: string;
  plannerModel?: string;
  plannerProvider?: string;
  executorModel?: string;
  executorProvider?: string;
  verifierModel?: string;
  verifierProvider?: string;
  concurrency: number;
  /** Number of planner subagents to run in parallel when requested. */
  plannerCount: number;
  /** Number of verifier subagents to run in parallel when requested. */
  verifierCount: number;
  maxRetries: number;
  /** Whether maxRetries was explicitly set by the user (--max-retries / maxRetries param).
   *  Used by the termination-policy precedence in plan-execute-verify:
   *  explicit maxRetries param > normalized natural-language loop controls > planner-proposed > default. */
  maxRetriesExplicit: boolean;
  maxSubagents: number;
  maxSubagentsExplicit: boolean;
  cwd: string;
  /** Caller-declared read-only evidence roots retained across role recovery. */
  externalEvidenceRoots?: string[];
  /** Admission forecast (explicit [] for deterministic plans) and recorded owner grants. */
  protectedAreasNeeded?: string[];
  protectedAreaGrants?: string[];
  allowLocalModel: boolean;
  /** Natural-language orchestration controls detected from the task text. */
  orchestrationControls: NaturalLanguageOrchestrationControls;
  /** Orchestration paradigm to use (defaults to plan-execute-verify). */
  paradigm?: string;
  /** Host-owned execution policy. Omission at API intake normalizes to visible-main. */
  supervision: "visible-main" | "off";
  /**
   * Hard-gate mode (F1): "advisory" (default) demotes text-shape heuristics
   * to warnings and lets the verifier verdict gate, escalating only on
   * effect-based contradictions; "strict" restores pre-verifier hard gates
   * (still immune for tasks with positive effect evidence); "off" disables
   * gates entirely (warnings only).
   */
  hardGates: HardGatesMode;
  /** Run 1-token provider health pings before spawning subagents (F5). */
  preflight: boolean;
  /** Frozen, opt-in constraints enforced inside each isolated worker process. */
  workerExecutionConstraints: WorkerExecutionConstraints;
  /** Optional per-role fallback routes for graceful degradation (F5). */
  plannerFallbackModel?: string;
  plannerFallbackProvider?: string;
  executorFallbackModel?: string;
  executorFallbackProvider?: string;
  verifierFallbackModel?: string;
  verifierFallbackProvider?: string;
  /** Comma-separated or array of file paths the contract allows the executor to mutate.
   *  Used by discovery-only mode and write-set enforcement (predict-then-write). */
  predictedWriteSet?: string[];
  /** When true, run planners and synthesis only; return the predicted write set
   *  without spawning any executor or verifier subagents. */
  discoveryOnly: boolean;
}

export interface RoleModelHint {
  model?: string;
  provider?: string;
}

export interface RuntimeRoleRoutingHint extends RoleModelHint {
  /** Canonical runtime role / agent name, e.g. "researcher". */
  role: string;
  agentName: string;
  /** Optional requested number of matching runtime-role spawns. */
  count?: number;
  /** Optional requested number of distinct perspectives for this role. */
  perspectiveCount?: number;
  /** Optional named perspectives, if the prompt supplied names. */
  perspectives?: string[];
}

export interface NaturalLanguageOrchestrationControls {
  maxSubagents?: number;
  maxSubagentsSource?: "natural_language" | "parameter" | "default";
  concurrency?: number;
  concurrencySource?: "natural_language" | "parameter" | "default";
  executorConcurrency?: number;
  executorCount?: number;
  plannerCount?: number;
  verifierCount?: number;
  roleConcurrencySource?: "natural_language" | "parameter" | "planner" | "default";
  maxAttempts?: number;
  maxRetries?: number;
  loopingSource?: "natural_language" | "parameter" | "default";
  researcherCount?: number;
  perspectiveCount?: number;
  perspectives?: string[];
  runtimeRoles: RuntimeRoleRoutingHint[];
  rawMatches: string[];
}

/**
 * Model routing inferred from natural language in the task text.
 * Produced during normalization so shapes receive it ready-made.
 */
export interface InferredModelRouting {
  planner?: RoleModelHint;
  executor?: RoleModelHint;
  verifier?: RoleModelHint;
  /** Runtime-role model hints such as "use DeepSeek V4 Pro for researchers". */
  runtimeRoles?: Record<string, RoleModelHint>;
}
