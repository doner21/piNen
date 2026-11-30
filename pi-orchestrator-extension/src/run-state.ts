import { checkpointPayload, type DeterministicPhaseOutput } from "./deterministic-phase";
import { RunAdmissionStore, cleanAttempt, policyForRun, type AdmissionContext, type LaunchOutcome } from "./run-admission";
/**
 * Run-state store — persistent checkpoint/resume state for orchestration runs.
 * ============================================================================
 * Substrate-level module (NOT a shape). Provides durable per-run state under
 * ~/.pi/pi-orchestrator-extension/runs/<runId>/ so that a run whose tool-call
 * AbortSignal fires mid-phase (observed: Pi core aborts hour-long silent tool
 * calls at ~44-57 min) can be resumed with `orchestrate({ resume: "<runId>" })`
 * instead of being discarded.
 *
 * See ABORT-RESUME-DESIGN.md for the full design.
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  lstatSync,
  realpathSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";

import { SubagentTerminalAmbiguousError, type SubagentResult } from "./substrate";
import { WorkerTerminalState } from "./worker-terminal";
import { captureContinuationInspection, inspectContinuationReference, type ContinuationRoute, type ContinuationInspectionReference } from "./executor-recovery/contract-types";
import { refreshLiveStatus, type LiveStatusOptions } from "./live-status";
import { observeHostPublication } from "./host-publications";
import { phaseSettlement } from "./process-generation";
import { sanitizeWorkerText, sanitizeWorkerFailureDiagnostics, type WorkerFailureDiagnostics } from "./streaming-redactor.cjs";

// ── Types ──────────────────────────────────────────────────────────────────

export type PhaseStatus = "done" | "detached" | "pending" | "ambiguous-completion" | "reused" | "not-dispatched";

/** Shared durable cursor used by generic host-owned task-boundary adapters. */
export type GenericSupervisionStage = "plan" | "executor-task" | "verifier" | "terminal";

export interface GenericSupervisionProtocolIdentity {
  protocolId: "host-task-boundary-v1";
  adapterId: string;
  adapterVersion: 1;
}

export interface GenericSupervisionCursor {
  schemaVersion: 1;
  identity: GenericSupervisionProtocolIdentity;
  stage: GenericSupervisionStage;
  /** Zero-based task position to dispatch after the next host approval. */
  nextTaskIndex: number;
  completedTaskIds: string[];
  currentTaskId?: string;
  lastCheckpointId?: string;
}

/**
 * Optional binding on historical run state. Its absence is intentionally
 * accepted for backward compatibility, but is never evidence that a resumed
 * executor-bearing shape is safe to run without an explicit policy decision.
 */
export interface HistoricalSupervisionBinding {
  schemaVersion: 1;
  mode: "visible-main" | "off";
  classification: "read-only" | "executor-bearing" | "mutating";
  identity?: GenericSupervisionProtocolIdentity;
  cursor?: GenericSupervisionCursor;
}

export type TerminalNoRetryCode =
  | "AMBIGUOUS_COMPLETION"
  | "RESULT_LOST_AFTER_MUTATION"
  | "WRITE_SET_VIOLATION"
  | "WRITE_SET_UNOBSERVABLE";

export interface TerminalNoRetryState {
  code: TerminalNoRetryCode;
  retryAllowed: false;
  resultLost: boolean;
  phaseName: string;
  phaseIndex: number;
  recordedAt: string;
  errorMessage: string;
  agentName?: string;
  exitCode?: number | null;
  spawnedCount?: number;
  verifierSpawned?: boolean;
  observed?: string[];
  violations?: string[];
  unobservableScopes?: string[];
  observationCompleteness?: "complete" | "unknown";
  candidateResultFile?: string;
  runId?: string;
  failureDiagnostics?: WorkerFailureDiagnostics;
  phaseLaunchId?: string;
  phaseTaskSha256?: string;
  /** Host-originated physical attempt, which may precede a synthetic terminal phase. */
  phaseResultFile?: string;
  taskId?: string;
}

export interface RetainedPartialHandoff {
  runId: string;
  continuation: { supported: false; code: "RETAINED_PARTIAL_CONTINUATION_REFUSED"; reason: string };
  partials: Array<{
    phaseIndex: number; phaseName: string; retryAllowed: false;
    sourcePhase?: { index: number; name: string }; taskId?: string; taskSha256?: string; launchId?: string;
    code: string; resultLost: boolean; providerTrigger: "UNPROVEN";
    observed: string[]; unobservableScopes: string[]; observationCompleteness: "complete" | "unknown";
    failureDiagnostics?: WorkerFailureDiagnostics;
    artifacts: Record<"terminal" | "result" | "log" | "checkpoint" | "candidate" | "handoff", { path?: string; status: "available" | "unavailable" }>;
    cleanup: "separate-current-process-tree-assessment-required";
  }>;
}

/** Inspection is not checkpoint success, adoption or dispatch authority. Reads
 * only bound physical siblings; unavailable/malformed references stay UNKNOWN.
 * No historical run or saved product bytes are rewritten by this handoff. */
export function inspectRetainedPartials(runId: string): RetainedPartialHandoff {
  const runDir = runDirFor(runId);
  const handoff: RetainedPartialHandoff = { runId, partials: [], continuation: {
    supported: false, code: "RETAINED_PARTIAL_CONTINUATION_REFUSED",
    reason: "Retained partial work is inspection-only: no replay, adoption or continuation of this terminal writer. Independently inspect preserved artifacts; any further work requires separately authorized NEW disposable run state and a new task, never replay of the mutating writer.",
  } };
  const reference = (file: string | undefined): { path?: string; status: "available" | "unavailable" } => {
    try {
      if (!file || path.dirname(file) !== runDir) throw new Error();
      for (let p = file;; p = path.dirname(p)) { if (lstatSync(p).isSymbolicLink()) throw new Error(); if (p === path.dirname(p)) break; }
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== path.resolve(file)) throw new Error();
      return { path: file, status: "available" };
    } catch { return { status: "unavailable" }; }
  };
  let manifest: RunStateFile;
  try {
    const ref = reference(path.join(runDir, "state.json"));
    if (ref.status !== "available") return handoff;
    manifest = validateLoadedRunState(JSON.parse(readFileSync(ref.path!, "utf8")), runId, ref.path!);
  } catch { return handoff; }
  for (const phase of manifest.phases) {
    const terminal = reference(path.join(runDir, terminalStateFileName(phase.index, phase.name)));
    if (terminal.status !== "available" && phase.status !== "ambiguous-completion") continue;
    let state: Partial<TerminalNoRetryState> = {};
    try { state = JSON.parse(readFileSync(terminal.path!, "utf8")); } catch { /* UNKNOWN */ }
    const bound = state.runId === runId && state.phaseIndex === phase.index && state.phaseName === phase.name && state.retryAllowed === false
      && ["AMBIGUOUS_COMPLETION", "RESULT_LOST_AFTER_MUTATION", "WRITE_SET_VIOLATION", "WRITE_SET_UNOBSERVABLE"].includes(String(state.code));
    const unavailable: { path?: string; status: "unavailable" } = { status: "unavailable" };
    const sourceFile = state.phaseResultFile ?? phaseResultPathFor(runId, phase.index, phase.name);
    const attempt = manifest.physicalAttempts?.find(entry => entry.resultFile === sourceFile);
    const sourcePhase = attempt ?? (typeof sourceFile === "string" ? manifest.phases.find(entry => sourceFile === phaseResultPathFor(runId, entry.index, entry.name)) : undefined);
    const sourceBound = sourcePhase !== undefined && (!attempt || attempt.launchId === state.phaseLaunchId
      && attempt.taskSha256 === state.phaseTaskSha256 && attempt.agentName === state.agentName);
    let result = bound && sourceBound ? reference(sourceFile) : unavailable;
    let diagnostics = bound ? sanitizeWorkerFailureDiagnostics(state.failureDiagnostics) : undefined;
    if (result.path) {
      try {
        const publication = JSON.parse(readFileSync(result.path, "utf8"));
        if (publication.kind !== "subagent-phase-result" || publication.schemaVersion !== 1 || publication.agentName !== state.agentName
          || !state.phaseLaunchId || publication.launchId !== state.phaseLaunchId || !state.phaseTaskSha256 || publication.taskSha256 !== state.phaseTaskSha256) throw new Error();
        diagnostics ??= sanitizeWorkerFailureDiagnostics(publication.failureDiagnostics);
      } catch { result = unavailable; }
    }
    const resultReference = (file: string | undefined) => {
      const ref = reference(file);
      try {
        if (!bound || !sourceBound || result.status !== "available" && !attempt || !ref.path) throw new Error();
        const value = JSON.parse(readFileSync(ref.path, "utf8"));
        if (value.agentName !== state.agentName || typeof value.task !== "string"
          || createHash("sha256").update(value.task).digest("hex") !== state.phaseTaskSha256) throw new Error();
        return ref;
      } catch { return unavailable; }
    };
    const strings = (value: unknown): string[] => Array.isArray(value) && value.every(item => typeof item === "string") ? value : [];
    handoff.partials.push({ phaseIndex: phase.index, phaseName: phase.name, retryAllowed: false,
      ...(bound && sourceBound && state.phaseTaskSha256 && state.phaseLaunchId ? { sourcePhase: { index: sourcePhase!.index, name: sourcePhase!.name }, taskSha256: state.phaseTaskSha256, launchId: state.phaseLaunchId,
        ...(typeof state.taskId === "string" && state.taskId ? { taskId: state.taskId } : {}) } : {}),
      code: bound ? state.code! : "UNKNOWN", resultLost: bound && state.resultLost === true, providerTrigger: "UNPROVEN",
      observed: bound ? strings(state.observed) : [], unobservableScopes: bound ? strings(state.unobservableScopes) : [],
      observationCompleteness: bound && state.observationCompleteness === "complete" && result.status === "available" && Array.isArray(state.observed) && Array.isArray(state.unobservableScopes) && state.unobservableScopes.length === 0 ? "complete" : "unknown",
      ...(diagnostics ? { failureDiagnostics: diagnostics } : {}),
      artifacts: { terminal: bound ? terminal : unavailable, result, log: bound && sourceBound && (result.status === "available" || !!attempt) ? reference(sourceFile.replace(/\.result\.json$/, ".log")) : unavailable,
        checkpoint: bound && sourceBound && (result.status === "available" || !!attempt) ? resultReference(sourceFile.replace(/\.result\.json$/, ".json")) : unavailable,
        handoff: bound && sourceBound && attempt ? inspectContinuationReference(attempt.handoff, runId, runDir) : unavailable,
        candidate: bound && state.candidateResultFile === path.join(runDir, terminalCandidateFileName(phase.index, phase.name)) ? resultReference(state.candidateResultFile) : unavailable },
      cleanup: "separate-current-process-tree-assessment-required",
    });
  }
  return handoff;
}

export interface PhaseStateEntry {
  index: number;
  name: string;
  status: PhaseStatus;
  /** Same-run reference to original settled work; no new physical launch. */
  reusedFrom?: { index: number; name: string };
}

export interface PhysicalPhaseAttempt {
  index: number; name: string; resultFile: string;
  launchId: string; taskSha256: string; agentName: string;
  /** Host classification before dispatch; absence on historical attempts is UNKNOWN. */
  phaseMutates?: boolean;
  handoff?: ContinuationInspectionReference;
}

/** Called by the production recorder before its first publication or creation.
 * Standalone launchers without a run manifest keep their recorder evidence. */
export function registerPhysicalPhaseAttempt(file: string | undefined, binding: Pick<PhysicalPhaseAttempt, "launchId" | "taskSha256" | "agentName" | "phaseMutates">): void {
  if (!file) return;
  const match = /^phase-(\d+)-(.+)\.result\.json$/.exec(path.basename(file));
  if (!match || !existsSync(path.join(path.dirname(file), "state.json"))) return;
  const runId = path.basename(path.dirname(file));
  if (path.dirname(file) !== runDirFor(runId)) throw new Error("PHYSICAL_ATTEMPT_RUN_BINDING_REFUSED");
  if (existsSync(file)) throw new Error("PHYSICAL_ATTEMPT_ALREADY_OWNED: existing publication must not be overwritten");
  RunStateStore.open(runId).registerPhysicalAttempt({ index: Number(match[1]), name: match[2], resultFile: file, ...binding });
}

export interface RunStateFile {
  runId: string;
  paradigm: string;
  task: string;
  createdAt: string;
  /** Serializable subset of NormalizedParams needed to re-dispatch the run. */
  params: Record<string, unknown>;
  phases: PhaseStateEntry[];
  /** Read-only attempt references for artifact bindings, never admission authority. */
  physicalAttempts?: PhysicalPhaseAttempt[];
  /**
   * Optional declarative-workflow provenance. Older/native run-state files do
   * not contain this field and continue to load unchanged. Dynamic resumes
   * require it and use its pinned validated snapshot instead of re-reading a
   * possibly changed source artifact.
   */
  dynamicWorkflow?: Record<string, unknown>;
  /** Durable supervision identity/cursor for generic and historical resume. */
  supervision?: HistoricalSupervisionBinding;
}

export interface SurvivorManifest {
  pid: number | undefined;
  agentName: string;
  phaseName: string;
  phaseIndex: number;
  startedAt: number;
  detachedAt: string;
  resultFile: string;
}

export interface LoadedRunState {
  state: RunStateFile;
  /** Checkpointed results keyed by phase index. */
  checkpoints: Map<number, SubagentResult>;
  /** Survivor manifests keyed by phase index. */
  survivors: Map<number, SurvivorManifest>;
  /** Terminal no-retry states keyed by phase index (ambiguous mutating completion / result lost). */
  terminalStates: Map<number, TerminalNoRetryState>;
  /** Absolute run directory. */
  runDir: string;
}

// ── Store ──────────────────────────────────────────────────────────────────

export function runsRootDir(): string {
  const override = process.env.PI_ORCHESTRATOR_RUNS_ROOT?.trim();
  return override ? path.resolve(override) : path.join(os.homedir(), ".pi", "pi-orchestrator-extension", "runs-state");
}

export function runDirFor(runId: string): string {
  // Fail closed instead of sanitizing: replacement aliases (and especially
  // the formerly accepted "." / "..") can select a different directory.
  if (
    typeof runId !== "string" ||
    runId.length < 1 ||
    runId.length > 128 ||
    !/^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9_-])?$/.test(runId) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(runId)
  ) {
    throw new Error("Invalid orchestration run id: expected a portable 1-128 character identifier beginning with a letter or digit and not ending in a dot.");
  }
  return path.join(runsRootDir(), runId);
}

function safePhaseName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_") || "subagent";
}

function phaseFileName(index: number, name: string): string {
  return `phase-${index}-${safePhaseName(name)}.json`;
}

/** Raw streaming stdout/stderr evidence for a phase, written before settlement. */
export function phaseLogPathFor(runId: string, index: number, name: string): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("Phase log index must be a non-negative safe integer.");
  return path.join(runDirFor(runId), `phase-${index}-${safePhaseName(name)}.log`);
}

/** Incremental heartbeat and terminal-result sidecar for a launched phase. */
export function phaseResultPathFor(runId: string, index: number, name: string): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("Phase result index must be a non-negative safe integer.");
  return path.join(runDirFor(runId), `phase-${index}-${safePhaseName(name)}.result.json`);
}

function survivorFileName(index: number, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `survivor-${index}-${safe}.json`;
}

function terminalStateFileName(index: number, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `terminal-no-retry-${index}-${safe}.json`;
}

function terminalCandidateFileName(index: number, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `terminal-no-retry-${index}-${safe}.candidate.json`;
}

/**
 * Durably replace a JSON file without exposing a partially written checkpoint.
 * The sibling temporary file is flushed before rename; directory fsync is best
 * effort because Windows does not permit opening every directory as a file.
 */
export function atomicWriteJsonSync(filePath: string, value: unknown): void {
  observeHostPublication([filePath], () => atomicWriteJsonUnobserved(filePath, value));
}

function atomicWriteJsonUnobserved(filePath: string, value: unknown): void {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  mkdirSync(parent, { recursive: true });
  const serialized = JSON.stringify(value, null, 2);
  if (serialized === undefined) throw new Error(`Cannot atomically write non-JSON value to ${target}.`);
  const bytes = `${serialized}\n`;
  const temporary = path.join(
    parent,
    `.${path.basename(target)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  let fileDescriptor: number | undefined;
  try {
    fileDescriptor = openSync(temporary, "wx", 0o600);
    writeFileSync(fileDescriptor, bytes, "utf8");
    fsyncSync(fileDescriptor);
    closeSync(fileDescriptor);
    fileDescriptor = undefined;
    renameSync(temporary, target);
    try {
      const directoryDescriptor = openSync(parent, "r");
      try {
        fsyncSync(directoryDescriptor);
      } finally {
        closeSync(directoryDescriptor);
      }
    } catch {
      // Best effort on platforms (notably Windows) that reject directory fsync.
    }
  } catch (error) {
    if (fileDescriptor !== undefined) {
      try { closeSync(fileDescriptor); } catch {}
    }
    try { unlinkSync(temporary); } catch {}
    throw error;
  }
}

export function survivorResultFileName(index: number, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `survivor-${index}-${safe}.result.json`;
}

export class RunStateStore {
  readonly runDir: string;
  private state: RunStateFile;

  private constructor(runDir: string, state: RunStateFile) {
    this.runDir = runDir;
    this.state = state;
  }

  /** Create (or overwrite) the store for a fresh run. */
  static create(
    runId: string,
    paradigm: string,
    task: string,
    params: Record<string, unknown>,
    phaseNames: string[],
    dynamicWorkflow?: Record<string, unknown>,
    supervision?: HistoricalSupervisionBinding,
  ): RunStateStore {
    const runDir = runDirFor(runId);
    RunAdmissionStore.open(runDir, runId);
    if (existsSync(path.join(runDir, "state.json"))) throw new Error("RUN_STATE_ALREADY_EXISTS");
    mkdirSync(runDir, { recursive: true });
    if (supervision) validateHistoricalSupervisionBinding(supervision, `run ${runId}`);
    const state: RunStateFile = {
      runId,
      paradigm,
      task,
      createdAt: new Date().toISOString(),
      params,
      phases: phaseNames.map((name, index) => ({ index, name, status: "pending" as PhaseStatus })),
      physicalAttempts: [],
      ...(dynamicWorkflow ? { dynamicWorkflow } : {}),
      ...(supervision ? { supervision: structuredClone(supervision) } : {}),
    };
    const store = new RunStateStore(runDir, state);
    store.persist();
    return store;
  }

  /** Load a previously persisted run (throws with a clear message when absent). */
  static load(runId: string, options: LiveStatusOptions & { skipLiveStatus?: boolean } = {}): LoadedRunState {
    const runDir = runDirFor(runId);
    const stateFile = path.join(runDir, "state.json");
    if (!existsSync(stateFile)) {
      if (existsSync(runDir)) { try { refreshLiveStatus(runDir, { ...options, observationError: "state.json: missing" }); } catch {} }
      throw new Error(
        `Resume state not found for run "${runId}" (expected ${stateFile}). ` +
          `Known runs: ${listKnownRuns().slice(0, 10).join(", ") || "(none)"}.`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(stateFile, "utf8"));
    } catch (error) {
      try { refreshLiveStatus(runDir, { ...options, observationError: `state.json: ${error instanceof Error ? error.message : String(error)}` }); } catch {}
      throw new Error(`Run state ${stateFile} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    let state: RunStateFile;
    try { state = validateLoadedRunState(parsed, runId, stateFile); }
    catch (error) {
      try { refreshLiveStatus(runDir, { ...options, observationError: `state.json: ${error instanceof Error ? error.message : String(error)}` }); } catch {}
      throw error;
    }
    const checkpoints = new Map<number, SubagentResult>();
    const survivors = new Map<number, SurvivorManifest>();
    const terminalStates = new Map<number, TerminalNoRetryState>();
    for (const phase of state.phases) {
      const checkpointPath = path.join(runDir, phaseFileName(phase.index, phase.name));
      if (existsSync(checkpointPath)) {
        try {
          if (["done", "reused", "not-dispatched"].includes(phase.status)) checkpoints.set(phase.index, JSON.parse(readFileSync(checkpointPath, "utf8")) as SubagentResult);
        } catch {}
      }
      const survivorPath = path.join(runDir, survivorFileName(phase.index, phase.name));
      if (existsSync(survivorPath)) {
        try {
          survivors.set(phase.index, JSON.parse(readFileSync(survivorPath, "utf8")) as SurvivorManifest);
        } catch {}
      }
      const terminalPath = path.join(runDir, terminalStateFileName(phase.index, phase.name));
      if (existsSync(terminalPath)) {
        try {
          terminalStates.set(phase.index, JSON.parse(readFileSync(terminalPath, "utf8")) as TerminalNoRetryState);
        } catch {}
      }
    }
    if (!options.skipLiveStatus) refreshLiveStatus(runDir, options);
    return { state, checkpoints, survivors, terminalStates, runDir };
  }

  /** Re-open an existing store to continue appending checkpoints during resume. */
  static open(runId: string): RunStateStore {
    const loaded = RunStateStore.load(runId, { publish: false, skipLiveStatus: true });
    return new RunStateStore(loaded.runDir, loaded.state);
  }

  get runId(): string {
    return this.state.runId;
  }

  /** Atomically pin or advance the supervision binding on an existing run. */
  bindSupervision(binding: HistoricalSupervisionBinding): void {
    validateHistoricalSupervisionBinding(binding, `run ${this.state.runId}`);
    const existing = this.state.supervision;
    if (existing) {
      if (existing.mode !== binding.mode || existing.classification !== binding.classification) {
        throw new Error("Refusing to change the supervision mode/classification of an existing run.");
      }
      if (Boolean(existing.identity) !== Boolean(binding.identity) || (existing.identity && binding.identity && (
        existing.identity.protocolId !== binding.identity.protocolId ||
        existing.identity.adapterId !== binding.identity.adapterId ||
        existing.identity.adapterVersion !== binding.identity.adapterVersion
      ))) {
        throw new Error("Refusing to change the supervision protocol/adapter identity of an existing run.");
      }
      if (existing.cursor && binding.cursor) {
        if (binding.cursor.nextTaskIndex < existing.cursor.nextTaskIndex) {
          throw new Error("Refusing to move the generic supervision cursor backwards.");
        }
        const completed = new Set(binding.cursor.completedTaskIds);
        if (existing.cursor.completedTaskIds.some((taskId) => !completed.has(taskId))) {
          throw new Error("Refusing to remove completed tasks from the generic supervision cursor.");
        }
      }
    }
    this.state.supervision = structuredClone(binding);
    this.persist();
  }

  registerPhysicalAttempt(attempt: PhysicalPhaseAttempt): void {
    this.assertNoTerminalWriter();
    if (attempt.resultFile !== phaseResultPathFor(this.runId, attempt.index, attempt.name)
      || !attempt.launchId || !/^[a-f0-9]{64}$/.test(attempt.taskSha256) || !attempt.agentName) throw new Error("PHYSICAL_ATTEMPT_BINDING_REFUSED");
    const attempts = this.state.physicalAttempts ??= [];
    if (attempts.some(entry => entry.resultFile === attempt.resultFile)) throw new Error("PHYSICAL_ATTEMPT_ALREADY_OWNED: replay refused");
    attempts.push({ ...attempt });
    // A physical continuation may share a logical phase index. Ownership is
    // separate; never rename/complete its predecessor or advance the cursor.
    if (!this.state.phases.some(entry => entry.index === attempt.index || entry.name === attempt.name)) {
      this.state.phases.push({ index: attempt.index, name: attempt.name, status: "pending" });
    }
    this.persist();
  }

  retainContinuationInspection(file: string, prompt: string, route?: ContinuationRoute): void {
    this.refreshPhysicalOwnership();
    const attempt = this.state.physicalAttempts?.find(entry => entry.resultFile === file);
    if (!attempt || attempt.taskSha256 !== createHash("sha256").update(prompt).digest("hex") || route?.runId !== this.runId) return;
    const handoff = captureContinuationInspection(route);
    if (!handoff || attempt.handoff) return;
    attempt.handoff = handoff;
    this.persist();
  }

  checkpointDeterministicPhase(index: number, name: string, output: DeterministicPhaseOutput): void {
    if (output.deterministic !== true || !["hash-file", "verify-hash", "freeze-record", "manifest"].includes(output.op)) throw new Error("NONWORKER_CHECKPOINT_INVALID");
    this.refreshPhysicalOwnership();
    if (this.state.physicalAttempts?.some(a => a.index === index && a.name === name)) throw new Error("NONWORKER_CHECKPOINT_PHYSICAL_CONFLICT");
    atomicWriteJsonSync(path.join(this.runDir, phaseFileName(index, name)), checkpointPayload(output));
    this.setStatus(index, name, "done");
  }

  /** Physical report retention is NOT logical phase completion. In particular
   * a clean reported handoff stays pending until its controller finishes the
   * same logical role; loading this file never grants restoration authority. */
  retainPhysicalReport(index: number, name: string, result: SubagentResult): void {
    assertPhysicalAdmissionResult(this.runDir, this.state.runId, result);
    const file = path.join(this.runDir, phaseFileName(index, name));
    if (existsSync(file)) {
      if (JSON.stringify(readPhysicalJson(file)) !== JSON.stringify(result)) throw new Error("PHYSICAL_REPORT_ALREADY_RETAINED");
      return;
    }
    atomicWriteJsonSync(file, result);
  }

  checkpointPhase(index: number, name: string, result: SubagentResult): void {
    assertAdmissionResult(this.runDir, this.state.runId, result);
    this.refreshPhysicalOwnership();
    this.assertNoTerminalWriter();
    if (this.state.physicalAttempts?.some(attempt => attempt.index === index && attempt.name === name && attempt.phaseMutates === true)) {
      assertWriterPublication(this, this.state, { index, name, status: "done" }, result);
    }
    atomicWriteJsonSync(path.join(this.runDir, phaseFileName(index, name)), result);
    this.setStatus(index, name, "done");
  }

  checkpointReuse(index: number, name: string, result: SubagentResult, original: { index: number; name: string }): void {
    this.assertNoTerminalWriter();
    const phase = this.state.phases.find(entry => entry.index === original.index && entry.name === original.name && entry.status === "done");
    if (!phase || original.index >= index || !existsSync(phaseResultPathFor(this.state.runId, original.index, original.name))) {
      throw new Error("PEV_REUSE_PROVENANCE_UNKNOWN: original settled physical phase required.");
    }
    this.refreshPhysicalOwnership();
    let originalResult: SubagentResult | undefined;
    try { originalResult = readPhysicalJson(path.join(this.runDir, phaseFileName(original.index, original.name))); } catch { /* refuse below */ }
    assertWriterPublication(this, this.state, phase, originalResult);
    atomicWriteJsonSync(path.join(this.runDir, phaseFileName(index, name)), result);
    this.setStatus(index, name, "reused", original);
  }

  checkpointNotDispatched(index: number, name: string, result: SubagentResult): void {
    this.assertNoTerminalWriter();
    this.refreshPhysicalOwnership();
    const file = phaseResultPathFor(this.state.runId, index, name);
    if (this.state.physicalAttempts?.some(attempt => attempt.resultFile === file)) {
      assertWriterPublication(this, this.state, { index, name, status: "not-dispatched" }, result);
    }
    if (existsSync(file)) throw new Error("PEV_DISPATCH_EVIDENCE_CONFLICT");
    assertRestoredWriterSafety(RunStateStore.load(this.runId, { publish: false, skipLiveStatus: true }), () => false);
    atomicWriteJsonSync(path.join(this.runDir, phaseFileName(index, name)), result);
    this.setStatus(index, name, "not-dispatched");
  }

  checkpointExecutor(index: number, name: string, result: SubagentResult): void {
    assertAdmissionResult(this.runDir, this.state.runId, result);
    this.assertNoTerminalWriter();
    this.refreshPhysicalOwnership();
    assertWriterPublication(this, this.state, { index, name, status: "done" }, result);
    const publication = phaseResultPathFor(this.state.runId, index, name);
    let settlement: ReturnType<typeof phaseSettlement> = "ambiguous";
    if (existsSync(publication)) settlement = phaseSettlement(JSON.parse(readFileSync(publication, "utf8")));
    const status = settlement === "never_dispatched" ? "not-dispatched"
      : settlement === "ambiguous" ? "ambiguous-completion" : "done";
    const output = result as SubagentResult & { settledPhase?: { index: number; name: string }; dispatchState?: "not-dispatched" };
    if (status === "done") output.settledPhase = { index, name };
    else delete output.settledPhase;
    if (status === "not-dispatched") output.dispatchState = "not-dispatched";
    atomicWriteJsonSync(path.join(this.runDir, phaseFileName(index, name)), result);
    // Exact settlement remains mandatory for every actually launched phase.
    this.setStatus(index, name, status);
  }

  markDetached(index: number, name: string, manifest: SurvivorManifest): void {
    atomicWriteJsonSync(path.join(this.runDir, survivorFileName(index, name)), manifest);
    this.setStatus(index, name, "detached");
  }

  markTerminalNoRetry(index: number, name: string, state: TerminalNoRetryState, candidate?: SubagentResult): TerminalNoRetryState {
    this.refreshPhysicalOwnership();
    // Terminal no-retry is absorbing, including its original candidate bytes.
    const existingTerminal = path.join(this.runDir, terminalStateFileName(index, name));
    if (existsSync(existingTerminal)) return JSON.parse(readFileSync(existingTerminal, "utf8")) as TerminalNoRetryState;
    let candidateResultFile = state.candidateResultFile;
    if (candidate) {
      const expected = this.terminalCandidatePath(index, name);
      if (candidateResultFile && candidateResultFile !== expected) throw new Error("RETAINED_PARTIAL_REFERENCE_REFUSED");
      candidateResultFile = expected;
      atomicWriteJsonSync(candidateResultFile, candidate);
    }
    const source = state.phaseResultFile ?? phaseResultPathFor(this.runId, index, name);
    const owned = this.state.physicalAttempts?.find(attempt => attempt.resultFile === source);
    let phaseBinding: Pick<TerminalNoRetryState, "phaseLaunchId" | "phaseTaskSha256" | "failureDiagnostics"> = owned
      ? { phaseLaunchId: owned.launchId, phaseTaskSha256: owned.taskSha256 } : {};
    try {
      const sourceFile = state.phaseResultFile ?? phaseResultPathFor(this.runId, index, name);
      if (!owned && !this.state.phases.some(phase => sourceFile === phaseResultPathFor(this.runId, phase.index, phase.name))) throw new Error();
      for (let p = sourceFile;; p = path.dirname(p)) { if (lstatSync(p).isSymbolicLink()) throw new Error(); if (p === path.dirname(p)) break; }
      if (!lstatSync(sourceFile).isFile() || lstatSync(sourceFile).nlink !== 1 || realpathSync.native(sourceFile) !== path.resolve(sourceFile)) throw new Error();
      const publication = JSON.parse(readFileSync(sourceFile, "utf8"));
      if (owned && (publication.launchId !== owned.launchId || publication.taskSha256 !== owned.taskSha256 || publication.agentName !== owned.agentName)) throw new Error();
      if (publication.schemaVersion === 1 && publication.kind === "subagent-phase-result" && publication.agentName === state.agentName
        && typeof publication.launchId === "string" && publication.launchId && /^[a-f0-9]{64}$/.test(publication.taskSha256)) {
        phaseBinding = { phaseLaunchId: publication.launchId, phaseTaskSha256: publication.taskSha256,
          failureDiagnostics: sanitizeWorkerFailureDiagnostics(publication.failureDiagnostics) };
      }
    } catch { /* An unavailable sidecar is not authority or a provider diagnosis. */ }
    const payload: TerminalNoRetryState = {
      ...state,
      ...phaseBinding,
      phaseName: name,
      phaseIndex: index,
      retryAllowed: false,
      runId: this.state.runId,
      ...(candidateResultFile ? { candidateResultFile } : {}),
      ...(sanitizeWorkerFailureDiagnostics(state.failureDiagnostics ?? candidate?.failureDiagnostics)
        ? { failureDiagnostics: sanitizeWorkerFailureDiagnostics(state.failureDiagnostics ?? candidate?.failureDiagnostics) } : {}),
    };
    atomicWriteJsonSync(path.join(this.runDir, terminalStateFileName(index, name)), payload);
    this.setStatus(index, name, "ambiguous-completion");
    return payload;
  }

  survivorResultPath(index: number, name: string): string {
    return path.join(this.runDir, survivorResultFileName(index, name));
  }

  survivorManifestPath(index: number, name: string): string {
    return path.join(this.runDir, survivorFileName(index, name));
  }

  terminalStatePath(index: number, name: string): string {
    return path.join(this.runDir, terminalStateFileName(index, name));
  }

  terminalCandidatePath(index: number, name: string): string {
    return path.join(this.runDir, terminalCandidateFileName(index, name));
  }

  private assertNoTerminalWriter(): void {
    const terminalFile = readdirSync(this.runDir).find(file => /^terminal-no-retry-\d+-.*\.json$/.test(file) && !file.endsWith(".candidate.json"));
    if (!terminalFile) return;
    let terminal: Partial<TerminalNoRetryState> = {};
    try { terminal = readPhysicalJson(path.join(this.runDir, terminalFile)); } catch { /* malformed terminal evidence is still not authority */ }
    throw new SubagentTerminalAmbiguousError(terminal.agentName ?? "unknown", {
      code: terminal.code === "AMBIGUOUS_COMPLETION" ? terminal.code : "RESULT_LOST_AFTER_MUTATION",
      resultLost: terminal.resultLost !== false, phaseResultFile: terminal.phaseResultFile,
      errorMessage: "RETAINED_PARTIAL_CONTINUATION_REFUSED: durable terminal writer forbids any later dispatch or checkpoint completion.",
      exitCode: terminal.exitCode ?? null, stderr: "Inspection only; original failed writer artifacts remain unchanged.", assistantFailures: [],
    });
  }

  private setStatus(index: number, name: string, status: PhaseStatus, reusedFrom?: { index: number; name: string }): void {
    const existing = this.state.phases.find((phase) => phase.index === index);
    if (existing) {
      existing.status = status;
      existing.name = name;
      existing.reusedFrom = reusedFrom ? { ...reusedFrom } : undefined;
    } else {
      this.state.phases.push({ index, name, status, ...(reusedFrom ? { reusedFrom: { ...reusedFrom } } : {}) });
      this.state.phases.sort((a, b) => a.index - b.index);
    }
    this.persist();
  }

  private refreshPhysicalOwnership(): void {
    const file = path.join(this.runDir, "state.json");
    if (!existsSync(file)) return;
    const disk = validateLoadedRunState(JSON.parse(readFileSync(file, "utf8")), this.runId, file);
    const attempts = this.state.physicalAttempts ??= [];
    for (const attempt of disk.physicalAttempts ?? []) {
      const existing = attempts.find(entry => entry.resultFile === attempt.resultFile);
      if (existing && ["launchId", "taskSha256", "agentName", "phaseMutates"].some(key => (existing as any)[key] !== (attempt as any)[key])) throw new Error("PHYSICAL_ATTEMPT_BINDING_CHANGED");
      if (existing && attempt.handoff && !existing.handoff) existing.handoff = attempt.handoff;
      if (!existing) attempts.push(attempt);
    }
    for (const phase of disk.phases) {
      if (!this.state.phases.some(entry => entry.index === phase.index || entry.name === phase.name)) this.state.phases.push(phase);
    }
  }

  private persist(): void {
    this.refreshPhysicalOwnership();
    mkdirSync(this.runDir, { recursive: true });
    atomicWriteJsonSync(path.join(this.runDir, "state.json"), this.state);
    refreshLiveStatus(this.runDir);
  }
}

/** Legacy controller phase roles, including historical records without the
 * newer host classification. Deterministic hashes/host aggregates are excluded. */
export function assertLegacyWriterResumeSafety(loaded: LoadedRunState, retain = true): void {
  const paradigm = loaded.state.paradigm;
  assertRestoredWriterSafety(loaded, phase => {
    if (/^supervised-/.test(phase.name)) return true;
    if (loaded.state.dynamicWorkflow) return true; // dynamic phases launch with phaseMutates=true
    if (paradigm === "plan-execute-verify") return /^attempt-\d+-executor-/.test(phase.name);
    if (paradigm === "dual-plan-synthesis-execute-verify") return /^executor-\d+$/.test(phase.name);
    if (paradigm === "preregistered-concurrency-spike") return phase.name === "implement" || phase.name === "measure";
    if (paradigm === "independent-replication") return /^implement-[AB]$/.test(phase.name);
    if (paradigm === "frozen-gate-fix-loop") return /^bounded-fix-/.test(phase.name);
    return false;
  }, retain);
}

/** Bind an available external handoff to its original failed physical writer.
 * It remains inspection-only even when its contract describes remaining work. */
export function retainFailedWriterHandoff(error: unknown, prompt: string, route?: ContinuationRoute): void {
  if (!(error instanceof SubagentTerminalAmbiguousError) || !error.info.phaseResultFile || !route) return;
  try { RunStateStore.open(route.runId).retainContinuationInspection(error.info.phaseResultFile, prompt, route); }
  catch { error.info.stderr += "\nHANDOFF_UNAVAILABLE: external inspection binding could not be retained; no continuation authority."; }
}

/** Keep reported physical children (continuations/adaptive launches included)
 * inspectable even when the controller checkpoints a separate logical parent.
 * This never manufactures a report or supplies OS settlement. */
export function checkpointReportedWriterAttempt(runId: string, result: SubagentResult, sourceFile: string | undefined): void {
  // retainPhysicalReport performs the physical-admission check immediately
  // before publication below. There is no await between these same-boundary
  // checks; keep raw writer binding/restoration checks, not a second read.
  const loaded = RunStateStore.load(runId, { publish: false, skipLiveStatus: true });
  if (loaded.terminalStates.size || loaded.state.phases.some(phase => phase.status === "ambiguous-completion")) assertRestoredWriterSafety(loaded, () => false);
  const source = (result.processTrees?.at(-1) ?? result.processTree)?.phaseId ?? sourceFile;
  const attempt = loaded.state.physicalAttempts?.find(entry => entry.resultFile === source);
  if (!attempt || attempt.phaseMutates !== true || attempt.agentName !== result.agentName
    || attempt.taskSha256 !== createHash("sha256").update(result.task).digest("hex")) {
    throw new SubagentTerminalAmbiguousError(result.agentName, { code: "RESULT_LOST_AFTER_MUTATION", resultLost: true,
      phaseResultFile: sourceFile, errorMessage: "Reported writer physical ownership is unavailable or contradictory; no completion or replay.",
      exitCode: null, stderr: "UNKNOWN physical result authority.", assistantFailures: [] });
  }
  const phase = loaded.state.phases.find(entry => entry.index === attempt.index && entry.name === attempt.name);
  const store = RunStateStore.open(runId);
  // Revalidate even if another logical checkpoint already exists. A deleted or
  // changed sidecar after launcher settlement must not become silent success.
  assertWriterPublication(store, loaded.state, phase ?? { index: attempt.index, name: attempt.name, status: "pending" }, result);
  store.retainPhysicalReport(attempt.index, attempt.name, result);
}

/** Persist the original physical source at the existing terminal boundary.
 * Missing source/binding remains unavailable, never an inferred cwd artifact. */
export function retainTerminalWriterFailure(runId: string, error: unknown): void {
  if (!(error instanceof SubagentTerminalAmbiguousError)) return;
  const info = error.info;
  try {
    const loaded = RunStateStore.load(runId, { publish: false, skipLiveStatus: true });
    const owned = loaded.state.physicalAttempts?.find(attempt => attempt.resultFile === info.phaseResultFile);
    const index = owned?.index ?? Math.max(-1, ...loaded.state.phases.map(phase => phase.index)) + 1;
    const name = owned?.name ?? "writer-terminal";
    RunStateStore.open(runId).markTerminalNoRetry(index, name, { code: info.code, retryAllowed: false,
      resultLost: info.resultLost, phaseName: name, phaseIndex: index, recordedAt: new Date().toISOString(),
      phaseResultFile: info.phaseResultFile, agentName: info.agentName, errorMessage: info.errorMessage,
      exitCode: info.exitCode, verifierSpawned: false, observationCompleteness: "unknown" }, info.candidate);
  } catch {
    // Preserve the exact terminal exception if the evidence device itself
    // fails. Durable retention is UNKNOWN, never an ordinary retryable exit1.
    info.stderr += "\nRETENTION_UNAVAILABLE: durable terminal publication failed; inspect original physical ownership/evidence; no replay.";
  }
}

/** A restored report is not a new launch permit. Validate ALL writer phases
 * before any controller can skip a checkpoint, verify, or allocate a fresh
 * physical filename. Read-only and deterministic host checkpoints are selected
 * by their existing controller, not guessed from checkpoint prose. */
export function assertRestoredWriterSafety(
  loaded: LoadedRunState,
  isWriter: (phase: Pick<PhaseStateEntry, "index" | "name">) => boolean,
  retain = true,
): void {
  // A terminal writer absorbs the WHOLE run, including earlier pending
  // children. Refusal must not discover/rewrite a second failure on resume.
  const terminal = loaded.terminalStates.values().next().value;
  if (terminal || loaded.state.phases.some(phase => phase.status === "ambiguous-completion")) {
    throw new SubagentTerminalAmbiguousError(terminal?.agentName ?? "unknown", {
      code: terminal?.code === "AMBIGUOUS_COMPLETION" ? terminal.code : "RESULT_LOST_AFTER_MUTATION",
      resultLost: terminal?.resultLost ?? true, phaseResultFile: terminal?.phaseResultFile,
      errorMessage: terminal?.errorMessage ?? "Retained terminal writer evidence is UNKNOWN; inspection only, no replay.",
      exitCode: terminal?.exitCode ?? null, stderr: "Retained writer: inspection only; no checkpoint completion, redispatch or verification.", assistantFailures: [],
    });
  }
  const store = retain ? RunStateStore.open(loaded.state.runId) : undefined;
  const phases = [...loaded.state.phases];
  for (const attempt of loaded.state.physicalAttempts ?? []) {
    if (attempt.phaseMutates === true && !phases.some(phase => phase.index === attempt.index && phase.name === attempt.name)) {
      phases.push({ index: attempt.index, name: attempt.name,
        status: existsSync(attempt.resultFile.replace(/\.result\.json$/, ".json")) ? "done" : "pending" });
    }
  }
  for (const phase of phases) {
    if (!isWriter(phase) && !loaded.state.physicalAttempts?.some(attempt => attempt.index === phase.index && attempt.name === phase.name && attempt.phaseMutates === true)) continue;
    const survivor = loaded.survivors.get(phase.index);
    let candidate = loaded.checkpoints.get(phase.index);
    if (!loaded.state.phases.some(entry => entry.index === phase.index && entry.name === phase.name)) {
      try { candidate = readPhysicalJson(phaseResultPathFor(loaded.state.runId, phase.index, phase.name).replace(/\.result\.json$/, ".json")); }
      catch { candidate = undefined; }
    }
    if (!candidate && phase.status === "pending" && loaded.state.physicalAttempts?.some(a => a.index === phase.index && a.name === phase.name)) {
      try { candidate = readPhysicalJson(phaseResultPathFor(loaded.state.runId, phase.index, phase.name).replace(/\.result\.json$/, ".json")); }
      catch { /* missing physical report remains a refusal below */ }
    }
    if (survivor) {
      try {
        if (survivor.phaseIndex !== phase.index || survivor.phaseName !== phase.name
          || survivor.resultFile !== path.join(loaded.runDir, survivorResultFileName(phase.index, phase.name))) throw new Error();
        candidate = readPhysicalJson(survivor.resultFile) as SubagentResult;
      } catch { candidate = undefined; }
    }
    if (phase.status === "reused" && phase.reusedFrom) {
      const original = loaded.state.phases.find(entry => entry.index === phase.reusedFrom!.index && entry.name === phase.reusedFrom!.name);
      if (original) {
        assertWriterPublication(store, loaded.state, original, loaded.checkpoints.get(original.index));
        if (candidate && candidate.exitCode === loaded.checkpoints.get(original.index)?.exitCode) continue;
      }
    }
    assertWriterPublication(store, loaded.state, phase, candidate, !!survivor);
  }
}

function readPhysicalJson(file: string): any {
  for (let current = file;; current = path.dirname(current)) {
    if (lstatSync(current).isSymbolicLink()) throw new Error("RESTORED_WRITER_LINK_REFUSED");
    if (current === path.dirname(current)) break;
  }
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== path.resolve(file)) throw new Error("RESTORED_WRITER_PHYSICAL_REQUIRED");
  return JSON.parse(readFileSync(file, "utf8"));
}

function assertWriterPublication(store: RunStateStore | undefined, state: RunStateFile, phase: PhaseStateEntry, candidate?: SubagentResult, survivor = false): void {
  const file = phaseResultPathFor(state.runId, phase.index, phase.name);
  const attempt = state.physicalAttempts?.find(entry => entry.resultFile === file);
  // A new manifest's empty ownership is written before any launch; old absence
  // is not equivalent. Host-only not-dispatched records remain non-launches.
  if (!attempt && !existsSync(file) && !survivor && !candidate && phase.status === "pending" && state.physicalAttempts !== undefined) return;
  if (!attempt && !existsSync(file) && phase.status === "not-dispatched") return;
  let agentName = attempt?.agentName ?? candidate?.agentName ?? "unknown";
  let reason = "missing or malformed bound writer publication/checkpoint";
  try {
    const publication = readPhysicalJson(file);
    agentName = attempt?.agentName ?? publication.agentName ?? agentName;
    if (!attempt || publication.schemaVersion !== 1 || publication.kind !== "subagent-phase-result"
      || publication.agentName !== attempt.agentName || publication.launchId !== attempt.launchId || publication.taskSha256 !== attempt.taskSha256) throw new Error("physical attempt identity is missing or contradictory");
    const settlement = phaseSettlement(publication);
    if (settlement === "never_dispatched") return;
    // Preserve the existing single no-tool infrastructure policy, not a writer
    // replay permission. Only its distinct bound reported replacement can
    // settle a logical result; this predecessor never counts as a report.
    if (settlement === "closed_failure" && publication.settlement === "infrastructure_no_tools" && publication.result === undefined) {
      const replacement = state.physicalAttempts?.find(entry => entry.resultFile === file.replace(/\.result\.json$/, "-infrastructure-retry.result.json")
        && entry.agentName === attempt.agentName && entry.taskSha256 === attempt.taskSha256 && entry.launchId !== attempt.launchId);
      if (!replacement) throw new Error("infrastructure predecessor has no bound reported replacement result");
      const next = candidate ?? readPhysicalJson(replacement.resultFile.replace(/\.result\.json$/, ".json"));
      assertWriterPublication(store, state, { index: replacement.index, name: replacement.name, status: "done" }, next);
      return;
    }
    if (!["result", "closed_failure"].includes(settlement) || publication.status !== "complete"
      || !WorkerTerminalState.isReported(publication.terminal) || !WorkerTerminalState.isReported(publication.result?.terminal)
      || publication.result.agentName !== attempt.agentName || typeof publication.result.task !== "string"
      || createHash("sha256").update(publication.result.task).digest("hex") !== attempt.taskSha256
      || typeof publication.result.text !== "string" || !publication.result.text.trim()
      || !Number.isInteger(publication.result.exitCode)) throw new Error("writer termination/report remains UNKNOWN or incomplete");
    if (phase.status === "ambiguous-completion") throw new Error("terminal writer cannot become a checkpoint");
    // Pending physical continuation records have no logical checkpoint of their
    // own. Their report is evidence only; it cannot settle a missing parent.
    if (!candidate && phase.status === "pending") throw new Error("reported physical writer has no saved result; no logical redispatch authority");
    if (!candidate || candidate.agentName !== attempt.agentName || candidate.exitCode !== publication.result.exitCode) throw new Error("saved writer checkpoint is missing or contradicts its physical report");
    if (survivor && (candidate.task !== publication.result.task || candidate.text !== publication.result.text
      || !WorkerTerminalState.isReported(candidate.terminal))) throw new Error("survivor report identity/terminal contradicts its publication");
    if (candidate.terminal !== undefined && !WorkerTerminalState.isReported(candidate.terminal)) throw new Error("checkpoint terminal contradicts its publication");
    if (candidate.task === publication.result.task || candidate.terminal !== undefined) {
      if (candidate.task !== publication.result.task || candidate.text !== publication.result.text) throw new Error("raw saved report content contradicts its physical publication");
    } else if (typeof candidate.text === "string" && !candidate.text.includes(publication.result.text)) {
      throw new Error("converted saved report omits its bound physical writer output");
    }
    return; // Report proof only. Existing process-tree admission still owns OS closure.
  } catch (error) { reason = error instanceof Error ? error.message : reason; }
  const message = `RESTORED_WRITER_UNRESOLVED: ${phase.name}: ${reason}. Inspection only; no completion, verification or redispatch.`;
  store?.markTerminalNoRetry(phase.index, phase.name, { code: "RESULT_LOST_AFTER_MUTATION", retryAllowed: false,
    resultLost: true, phaseIndex: phase.index, phaseName: phase.name, recordedAt: new Date().toISOString(),
    phaseResultFile: file, agentName, errorMessage: message, exitCode: null, verifierSpawned: false,
    unobservableScopes: ["restored writer report authority"], observationCompleteness: "unknown" });
  throw new SubagentTerminalAmbiguousError(agentName, { code: "RESULT_LOST_AFTER_MUTATION", resultLost: true,
    phaseResultFile: file, errorMessage: message, exitCode: null, stderr: "UNKNOWN writer report; retained evidence is not dispatch authority.", assistantFailures: [] });
}

function validateLoadedRunState(value: unknown, expectedRunId: string, stateFile: string): RunStateFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Run state ${stateFile} must be a JSON object.`);
  }
  const state = value as Partial<RunStateFile>;
  if (state.runId !== expectedRunId) {
    throw new Error(`Run state id mismatch: requested ${JSON.stringify(expectedRunId)}, stored ${JSON.stringify(state.runId)}.`);
  }
  if (typeof state.paradigm !== "string" || !state.paradigm.trim() || typeof state.task !== "string" || typeof state.createdAt !== "string") {
    throw new Error(`Run state ${stateFile} is missing required string metadata.`);
  }
  if (!state.params || typeof state.params !== "object" || Array.isArray(state.params)) {
    throw new Error(`Run state ${stateFile} has invalid params metadata.`);
  }
  if (!Array.isArray(state.phases) || state.phases.length > 10_000) {
    throw new Error(`Run state ${stateFile} has an invalid or excessive phase manifest.`);
  }
  const indices = new Set<number>();
  const names = new Set<string>();
  const statuses = new Set<PhaseStatus>(["done", "detached", "pending", "ambiguous-completion", "reused", "not-dispatched"]);
  for (const [position, phase] of state.phases.entries()) {
    if (
      !phase ||
      typeof phase !== "object" ||
      !Number.isInteger(phase.index) ||
      phase.index < 0 ||
      typeof phase.name !== "string" ||
      !phase.name ||
      phase.name.length > 512 ||
      !statuses.has(phase.status)
    ) {
      throw new Error(`Run state ${stateFile} has an invalid phase entry at position ${position}.`);
    }
    if (indices.has(phase.index) || names.has(phase.name)) {
      throw new Error(`Run state ${stateFile} has duplicate phase indices or names.`);
    }
    if (phase.status === "reused" && (!phase.reusedFrom || !state.phases.some(original =>
      original.index === phase.reusedFrom!.index && original.name === phase.reusedFrom!.name
      && original.index < phase.index && original.status === "done"))) {
      throw new Error(`Run state ${stateFile} has an invalid reuse reference.`);
    }
    indices.add(phase.index);
    names.add(phase.name);
  }
  if (state.physicalAttempts !== undefined) {
    if (!Array.isArray(state.physicalAttempts) || state.physicalAttempts.length > 10_000) throw new Error("PHYSICAL_ATTEMPT_MANIFEST_INVALID");
    const files = new Set<string>();
    for (const attempt of state.physicalAttempts) {
      if (!attempt || !Number.isSafeInteger(attempt.index) || attempt.index < 0 || typeof attempt.name !== "string" || !attempt.name
        || attempt.resultFile !== phaseResultPathFor(expectedRunId, attempt.index, attempt.name)
        || typeof attempt.launchId !== "string" || !attempt.launchId || typeof attempt.agentName !== "string" || !attempt.agentName
        || !/^[a-f0-9]{64}$/.test(attempt.taskSha256) || attempt.phaseMutates !== undefined && typeof attempt.phaseMutates !== "boolean" || files.has(attempt.resultFile)) throw new Error("PHYSICAL_ATTEMPT_MANIFEST_INVALID");
      files.add(attempt.resultFile);
    }
  }
  if (state.dynamicWorkflow !== undefined && (!state.dynamicWorkflow || typeof state.dynamicWorkflow !== "object" || Array.isArray(state.dynamicWorkflow))) {
    throw new Error(`Run state ${stateFile} has invalid dynamic workflow provenance.`);
  }
  if (state.supervision !== undefined) validateHistoricalSupervisionBinding(state.supervision, stateFile);
  return state as RunStateFile;
}

function validateHistoricalSupervisionBinding(value: unknown, label: string): asserts value is HistoricalSupervisionBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Run state ${label} has invalid supervision metadata.`);
  const binding = value as Partial<HistoricalSupervisionBinding>;
  if (
    binding.schemaVersion !== 1 ||
    (binding.mode !== "visible-main" && binding.mode !== "off") ||
    !new Set(["read-only", "executor-bearing", "mutating"]).has(String(binding.classification))
  ) {
    throw new Error(`Run state ${label} has invalid supervision metadata.`);
  }
  if (binding.identity !== undefined) validateProtocolIdentity(binding.identity, label);
  if (binding.cursor !== undefined) {
    const cursor = binding.cursor as Partial<GenericSupervisionCursor>;
    if (
      !cursor || typeof cursor !== "object" || Array.isArray(cursor) ||
      cursor.schemaVersion !== 1 ||
      !new Set(["plan", "executor-task", "verifier", "terminal"]).has(String(cursor.stage)) ||
      !Number.isSafeInteger(cursor.nextTaskIndex) || Number(cursor.nextTaskIndex) < 0 ||
      !Array.isArray(cursor.completedTaskIds) || cursor.completedTaskIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(cursor.completedTaskIds).size !== cursor.completedTaskIds.length ||
      (cursor.currentTaskId !== undefined && (typeof cursor.currentTaskId !== "string" || !cursor.currentTaskId.trim())) ||
      (cursor.lastCheckpointId !== undefined && (typeof cursor.lastCheckpointId !== "string" || !cursor.lastCheckpointId.trim()))
    ) {
      throw new Error(`Run state ${label} has an invalid generic supervision cursor.`);
    }
    validateProtocolIdentity(cursor.identity, label);
    if (binding.identity && JSON.stringify(binding.identity) !== JSON.stringify(cursor.identity)) {
      throw new Error(`Run state ${label} has mismatched supervision cursor identity.`);
    }
  }
}

function validateProtocolIdentity(value: unknown, label: string): asserts value is GenericSupervisionProtocolIdentity {
  const identity = value as Partial<GenericSupervisionProtocolIdentity> | undefined;
  if (
    !identity || typeof identity !== "object" || Array.isArray(identity) ||
    identity.protocolId !== "host-task-boundary-v1" ||
    identity.adapterVersion !== 1 ||
    typeof identity.adapterId !== "string" ||
    !/^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/.test(identity.adapterId)
  ) {
    throw new Error(`Run state ${label} has an invalid supervision protocol identity.`);
  }
}

export function listKnownRuns(): string[] {
  const root = runsRootDir();
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((entry) => existsSync(path.join(root, entry, "state.json")))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** True when the given PID refers to a live process. */
export function isPidAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Try to obtain the result of a detached survivor phase: read its result file
 * if present; otherwise, while its PID is alive, poll for the result file
 * (10 s interval, bounded at 25 min to stay inside the observed ~40 min
 * tool-call abort window). Returns undefined when the survivor is dead with
 * no result (caller respawns the phase). Throws when the polling budget is
 * exhausted while the survivor still runs (caller should resume again later).
 */
export async function collectSurvivorResult<TResult>(
  survivor: { pid: number | undefined; resultFile: string; phaseName: string },
  emit: (text: string) => void,
  signal: AbortSignal | undefined,
  label: string,
): Promise<TResult | undefined> {
  const POLL_INTERVAL_MS = 10_000;
  const POLL_BUDGET_MS = 25 * 60_000;
  const deadline = Date.now() + POLL_BUDGET_MS;

  const readResult = (): TResult | undefined => {
    if (!existsSync(survivor.resultFile)) return undefined;
    try {
      return JSON.parse(readFileSync(survivor.resultFile, "utf8")) as TResult;
    } catch {
      return undefined;
    }
  };

  const immediate = readResult();
  if (immediate) {
    emit(`${label}: survivor phase ${survivor.phaseName} result collected from ${survivor.resultFile}.`);
    return immediate;
  }
  if (!isPidAlive(survivor.pid)) return undefined;

  emit(`${label}: survivor phase ${survivor.phaseName} still running (pid=${survivor.pid}); polling for its result (up to 25 min).`);
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Orchestration aborted.");
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    const result = readResult();
    if (result) {
      emit(`${label}: survivor phase ${survivor.phaseName} completed while polling.`);
      return result;
    }
    if (!isPidAlive(survivor.pid)) {
      // Give the background writer one grace beat, then final read.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      return readResult();
    }
  }
  throw new Error(
    `Survivor phase ${survivor.phaseName} (pid=${survivor.pid}) is still running after the 25 min polling budget. ` +
      `Re-invoke resume later to continue waiting.`,
  );
}

/** Final public outcome projection in the actual logical checkpoint. Physical
 * admission remains solely in admission.json; this field grants no ownership,
 * resume, charge or successor authority. No historical scan or new sidecar. */
export function publishRunOutcome(runId: string, status: unknown, outcome: LaunchOutcome): void {
  const file = path.join(runDirFor(runId), "state.json");
  if (!existsSync(file)) throw new Error("RUN_OUTCOME_LOGICAL_STATE_REQUIRED");
  const state = JSON.parse(readFileSync(file, "utf8"));
  if (state.runId !== runId || outcome.runId !== runId) throw new Error("RUN_OUTCOME_BINDING_REFUSED");
  atomicWriteJsonSync(file, { ...state, runOutcome: { status, launchOutcome: outcome } });
}

/** One finalization boundary for registered results, thrown refusals and later
 * command delivery/cleanup. Shape-local phase construction still owns its
 * logical manifest; workflows with no such manifest get a final projection
 * only AFTER their lifecycles have returned. Neither path creates admission.
 * A failed checkpoint is reported unavailable, never silently skipped. */
export function finalizeRunOutcome(owner: RunAdmissionStore, requestedStatus: unknown, identity?: {
  paradigm: string; task: string; params: Record<string, unknown>;
}): { status: unknown; launchOutcome: LaunchOutcome; durableCheckpointRetention: "available" | "unavailable" } {
  let outcome = owner.outcome();
  if (requestedStatus === "fail" && !outcome.stopped) {
    owner.fact("refusal", "WORKFLOW_RESULT_FAILED");
    owner.transact({ type: "stop", code: "WORKFLOW_RESULT_FAILED" });
    outcome = owner.outcome();
  }
  let status = outcome.stopped || outcome.durableRetention === "unavailable" ? "fail" : requestedStatus;
  try {
    if (!existsSync(path.join(owner.directory, "state.json"))) {
      if (!identity || owner.directory !== runDirFor(owner.runId)) throw new Error("RUN_OUTCOME_LOGICAL_STATE_REQUIRED");
      RunStateStore.create(owner.runId, identity.paradigm, identity.task, identity.params, []);
    }
    publishRunOutcome(owner.runId, status, outcome);
    return { status, launchOutcome: outcome, durableCheckpointRetention: outcome.durableRetention };
  } catch (error) {
    owner.fact("host", "PUBLIC_CHECKPOINT_RETENTION_FAILED", undefined, {
      message: sanitizeWorkerText(error instanceof Error ? error.message : String(error)), 
    });
    owner.transact({ type: "stop", code: "PUBLIC_CHECKPOINT_RETENTION_FAILED" });
    status = "fail";
    return { status, launchOutcome: owner.outcome(), durableCheckpointRetention: "unavailable" };
  }
}

/** Call only for a genuinely NEW registered run, before any worker preparation. */
export function createFreshRunAdmission(runId: string, params: Parameters<typeof policyForRun>[0]): RunAdmissionStore {
  const directory = runDirFor(runId); mkdirSync(path.dirname(directory), { recursive: true });
  return RunAdmissionStore.createFresh(directory, runId, policyForRun(params));
}
export function admissionForRun(runId: string, phase: string): AdmissionContext {
  return RunAdmissionStore.open(runDirFor(runId), runId).workBatch(phase);
}
export function admissionOutcomeForRun(runId: string): LaunchOutcome {
  const retained = RunAdmissionStore.retainedOutcome(runDirFor(runId));
  return retained ?? RunAdmissionStore.open(runDirFor(runId), runId).outcome();
}

/** Completion consumes only current sole-authority attempt references. Legacy
 * publications remain inspectable but cannot complete a new phase API. */
function assertPhysicalAdmissionResult(directory: string, runId: string, result: unknown): ReturnType<RunAdmissionStore["read"]> {
  const snapshot = RunAdmissionStore.open(directory, runId).read();
  if (snapshot.stopped) throw new Error("RUN_ADMISSION_COMPLETION_STOPPED");
  const values = Array.isArray(result) ? result : [result];
  if (!values.length) throw new Error("RUN_ADMISSION_COMPLETION_EMPTY");
  for (const value of values) {
    const refs: unknown = value?.admissionAttemptIds ?? (value?.admissionAttemptId ? [value.admissionAttemptId] : undefined);
    if (!Array.isArray(refs) || !refs.length || refs.some(id => typeof id !== "string")) throw new Error("RUN_ADMISSION_COMPLETION_REFERENCE_REQUIRED");
    const attempts = refs.map(id => snapshot.attempts.find(a => a.id === id));
    const last = attempts.at(-1);
    if (attempts.some(a => !a || !cleanAttempt(a)) || !last || last.model !== "success" || last.refusal) throw new Error("RUN_ADMISSION_COMPLETION_UNSETTLED");
  }
  return snapshot;
}

export function assertAdmissionResult(directory: string, runId: string, result: unknown): void {
  const snapshot = assertPhysicalAdmissionResult(directory, runId, result);
  for (const value of Array.isArray(result) ? result : [result]) {
    const id = value?.admissionAttemptIds?.at(-1) ?? value?.admissionAttemptId;
    if (snapshot.facts.some(f => f.attemptId === id && f.code === "EXECUTOR_HANDOFF_PENDING")) throw new Error("RUN_ADMISSION_COMPLETION_UNFINISHED_HANDOFF");
  }
}
