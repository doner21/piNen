/**
 * contract-types.ts — Executor Recovery Contract Types & Continuation Helpers
 * ==========================================================================
 *
 * Layer: src/executor-recovery/ (shape-adjacent, not substrate)
 *
 * Defines the structured handoff contracts that enable recovery when an
 * executor agent exhausts its context window. Two contract flavors exist:
 *
 *   1. ExecutorContinuationContract — proactive, written by the executor itself
 *      before total failure. Contains completed work, remaining work, files
 *      touched, decisions made, notes.
 *
 *   2. RecoveryMetadata — reactive, derived by the orchestrator from partial
 *      output when the executor is too far gone to write its own contract.
 *
 * RecoveryEntry tracks every recovery attempt so the orchestrator can enforce
 * depth limits and prevent infinite recovery loops.
 *
 * Shared host-bound routing, physical validation and prompt/readback helpers.
 * Does not import substrate, shapes or dispatch/recovery authority.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// ── Core contract types ────────────────────────────────────────────────────

/**
 * Structured handoff contract an executor agent writes proactively before
 * context exhaustion. Written to a temp file by the executor via the
 * continuation guardrail injected into its system prompt.
 *
 * The receiving (continuation) executor validates claimed files against
 * disk state before proceeding. Any file not found on disk is reported as
 * a discrepancy and the continuation executor may redo that work.
 */
export interface ExecutorContinuationContract {
  /** Always "EXECUTOR_CONTINUATION_CONTRACT". */
  artifactType: "EXECUTOR_CONTINUATION_CONTRACT";
  /** The task ID from the plan this contract covers. */
  taskId: string;
  /** Host-bound routing identity, never dispatch/continuation authority. */
  runId?: string;
  handoffId?: string;
  /** ISO-8601 timestamp when this contract was written. */
  timestamp: string;
  /** Estimated context saturation percent at time of writing (0-100). */
  contextSaturation: number;

  /** Objectives the executor believes are fully completed. */
  completed: string[];
  /** Objectives that remain to be done. */
  remaining: string[];
  /** File paths the executor has created or modified. */
  filesTouched: string[];
  /** Key decisions made and their rationale. */
  decisions: Array<{
    decision: string;
    rationale: string;
    alternativesConsidered?: string[];
  }>;
  /** Free-form notes for the continuation executor. */
  notes: string;

  /** File-level detail for validation against disk state. */
  fileDetails?: Array<{
    path: string;
    action: "created" | "modified" | "deleted";
    lineRange?: string;
    summary: string;
  }>;
}

/**
 * Recovery metadata derived by the orchestrator when the executor could
 * not write its own continuation contract. Produced by scanning partial
 * output text with regex heuristics.
 */
export interface RecoveryMetadata {
  /** The task ID this recovery metadata covers. */
  taskId: string;
  /** Original task description from the plan. */
  taskDescription: string;
  /** Any partial output the failing executor produced. */
  partialOutput: string;
  /** File paths mentioned in the partial output (regex-extracted, best-effort). */
  filesMentioned: string[];
  /** How this metadata was produced. */
  derivationMethod: "executor_contract" | "regex_scan" | "fallback_empty";
  /** Best-effort list of sub-objectives that may have been completed. */
  completedObjectives: string[];
  /** Best-effort list of sub-objectives that likely remain. */
  remainingObjectives: string[];
  /** The tier at which this recovery metadata was produced. */
  recoveryTier: RecoveryTier;
  /** Depth of the recovery chain for this task. */
  recoveryDepth: number;
}

/** Types of recovery action attempted by the tiered escalation system. */
export type RecoveryTier =
  | "CONTINUE"       // Handoff continuation (Approach A)
  | "SPLIT"          // Split-and-respawn (Approach B)
  | "REPLAN"         // Replan-with-learning (Approach C)
  | "SCOPE_REDUCE";  // Progressive scope reduction (Approach D)

/**
 * A single recovery attempt entry, recorded in OrchestrationState.recoveryLog.
 * Enables depth enforcement and aggregate pattern reporting.
 */
export interface RecoveryEntry {
  /** Unique identifier for this recovery entry. */
  id: string;
  /** The task ID being recovered. */
  taskId: string;
  /** Orchestration attempt number when this recovery was triggered. */
  attempt: number;
  /** Recovery tier attempted. */
  tier: RecoveryTier;
  /** Agent name spawned for the recovery attempt. */
  agentName: string;
  /** Whether this recovery attempt succeeded. */
  success: boolean;
  /** Number of subagent spawns consumed by this recovery. */
  spawnCount: number;
  /** Duration of the recovery attempt in ms. */
  durationMs: number;
  /** Human-readable summary of what happened. */
  summary: string;
  /** The recovery metadata used (if any). */
  metadata?: RecoveryMetadata;
}

// ── Drive minimal contract from partial output ─────────────────────────────

/**
 * Derive a minimal continuation contract from a failed executor's partial
 * output and the original task description. Used when the agent was too
 * far gone to write its own contract.
 *
 * Produces RecoveryMetadata with derivationMethod "regex_scan" (when file
 * mentions are extractable) or "fallback_empty" (when nothing useful remains).
 */
export function deriveMinimalContract(
  taskId: string,
  taskDescription: string,
  partialOutput: string,
): RecoveryMetadata {
  const filesMentioned = extractFilesMentioned(partialOutput);
  const completedObjectives = extractCompletedObjectives(partialOutput, taskDescription);
  const remainingObjectives = computeRemainingObjectives(
    taskDescription,
    completedObjectives,
  );
  const derivationMethod =
    filesMentioned.length > 0
      ? "regex_scan"
      : "fallback_empty";

  return {
    taskId,
    taskDescription,
    partialOutput,
    filesMentioned,
    derivationMethod,
    completedObjectives,
    remainingObjectives,
    recoveryTier: "CONTINUE",
    recoveryDepth: 0,
  };
}

/**
 * Convert an ExecutorContinuationContract (written proactively by executor)
 * into RecoveryMetadata for uniform handling in the recovery pipeline.
 */
export function contractToRecoveryMetadata(
  contract: ExecutorContinuationContract,
  taskDescription: string,
  depth: number,
): RecoveryMetadata {
  return {
    taskId: contract.taskId,
    taskDescription,
    partialOutput: "",
    filesMentioned: contract.filesTouched.map((p) => normalizeFilePath(p)),
    derivationMethod: "executor_contract",
    completedObjectives: contract.completed,
    remainingObjectives: contract.remaining,
    recoveryTier: "CONTINUE",
    recoveryDepth: depth,
  };
}

// ── Regex helpers for partial output scanning ──────────────────────────────

/**
 * Extract file paths mentioned in the executor's output text using patterns
 * that match common code-file references.
 */
function extractFilesMentioned(text: string): string[] {
  if (!text) return [];
  const patterns: RegExp[] = [
    // Typical code file references: src/foo.ts, lib/bar.js, etc.
    /\b(?:[\w./-]+\.(?:ts|js|json|md|py|go|rs|java|cpp|c|h|css|html|yaml|yml|toml|cjs|mjs))\b/gi,
    // Absolute paths on Windows/Unix
    /\b(?:[A-Za-z]:[\\/][\w./\\-]+\.\w+)\b/g,
    /\b(?:\/[\w./-]+\.\w+)\b/g,
  ];
  const seen = new Set<string>();
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const filePath = normalizeFilePath(match[0]);
      if (filePath && !isLikelyNonFile(filePath)) seen.add(filePath);
    }
  }
  return [...seen].slice(0, 50); // cap at 50 to prevent runaway
}

/** Normalize a file path — strip surrounding quotes, backslashes to forward. */
function normalizeFilePath(raw: string): string {
  return raw
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\\/g, "/")
    .trim();
}

/** Heuristic: filter out likely non-file references (URLs, package names). */
function isLikelyNonFile(candidate: string): boolean {
  // Exclude HTTP URLs and npm-like package references
  if (/^https?:\/\//i.test(candidate)) return true;
  if (/^@[\w-]+\/[\w-]+$/i.test(candidate)) return true;
  // Exclude single-segment "names" that look like identifiers not paths
  if (!candidate.includes("/") && !candidate.includes("\\")) {
    return candidate.length < 4 || /^[a-z]+$/i.test(candidate);
  }
  return false;
}

/**
 * Extract sub-objectives that appear to have been completed from partial
 * output text. Uses task description as a reference to understand what
 * sub-objectives exist.
 */
function extractCompletedObjectives(
  partialOutput: string,
  _taskDescription: string,
): string[] {
  if (!partialOutput) return [];
  const completed: string[] = [];

  // Patterns for "completed" signals in executor output
  const completedPatterns: RegExp[] = [
    // Explicit completion markers
    /\b(?:created|implemented|added|built|wrote|finished|completed)\s+([\w./-]+(?:\.\w+)?)\b/gi,
    // Task-specific completion: "Task X: done/completed/implemented"
    /\b(?:task\s+\S+\s*(?::|is|was)\s*(?:done|complete|implemented|finished))\b/gi,
    // File change markers
    /\b(?:modified|edited|updated|changed)\s+([\w./-]+(?:\.\w+)?)\b/gi,
    // Test passing
    /\b(?:tests?\s+(?:pass|succeed)|all\s+tests?\s+(?:pass|green))\b/gi,
  ];

  for (const pattern of completedPatterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(partialOutput)) !== null) {
      const text = match[0].trim();
      if (text && !completed.includes(text)) {
        completed.push(text);
      }
    }
  }

  return [...new Set(completed)].slice(0, 30);
}

/**
 * Compute remaining objectives as the complement of completed objectives
 * against the task description. When extraction yields nothing, returns
 * the full task description as the only remaining objective.
 */
function computeRemainingObjectives(
  taskDescription: string,
  completed: string[],
): string[] {
  if (completed.length === 0) return [taskDescription];
  // Simple heuristic: if we found completion signals, remaining is task minus
  // those. In practice the planner re-derives this; here we provide a hint.
  return [`(remaining from: ${truncate(taskDescription, 120)})`];
}

// ── Host-owned handoff routing (no workspace/default Temp inference) ────────

export interface ContinuationRoute {
  readonly runId: string;
  readonly taskId: string;
  readonly handoffId: string;
  readonly file: string;
}
const routePins = new WeakMap<ContinuationRoute, {
  directories: Array<{ file: string; identity: string }>;
  runDir: string; workspace: string; createdAt: string; fileIdentity?: string;
}>();
const inside = (root: string, value: string) => {
  const rel = path.relative(root, value);
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
};
const identity = (stat: fs.Stats) => JSON.stringify([stat.dev, stat.ino, stat.birthtimeMs]);
function physical(file: string): fs.Stats {
  if (!path.isAbsolute(file) || path.resolve(file) !== file || fs.realpathSync.native(file) !== file) throw Error("CONTINUATION_CANONICAL_PHYSICAL_REQUIRED");
  for (let current = file;; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw Error("CONTINUATION_LINK_REFUSED");
    if (current === path.dirname(current)) break;
  }
  const stat = fs.lstatSync(file);
  if (stat.isFile() && stat.nlink !== 1) throw Error("CONTINUATION_HARDLINK_REFUSED");
  return stat;
}
function exists(file: string): boolean {
  try { fs.lstatSync(file); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
function runBinding(runDir: string, runId: string, workspace: string) {
  const file = path.join(runDir, "state.json");
  if (!physical(file).isFile()) throw Error("CONTINUATION_RUN_BINDING_REQUIRED");
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  if (state.runId !== runId || state.params?.cwd !== workspace || typeof state.createdAt !== "string") throw Error("CONTINUATION_RUN_BINDING_REFUSED");
  return state.createdAt as string;
}

/** Only the explicitly configured, existing run-state root grants scratch
 * authority. The default live runs root, arbitrary tempDir strings and worker
 * paths grant none. A unique record directory survives prompt-temp cleanup.
 * Missing/unsafe authority returns undefined BEFORE any write. */
export function prepareContinuationRoute(
  runId: string | undefined, taskId: string, workspace: string, evidenceRoots: string[] = [],
): ContinuationRoute | undefined {
  try {
    const root = process.env.PI_ORCHESTRATOR_RUNS_ROOT;
    if (!root || !runId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(runId)
      || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(taskId)) return undefined;
    if (!physical(root).isDirectory() || !physical(workspace).isDirectory()) return undefined;
    const runDir = path.join(root, runId);
    if (!physical(runDir).isDirectory()) return undefined;
    const protectedRoots = [workspace, path.join(os.homedir(), ".pi"),
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.."), ...evidenceRoots];
    for (const forbidden of protectedRoots) {
      // Evidence must itself be physically canonical; nonexistent protected
      // live roots still exclude their lexical subtree.
      if (evidenceRoots.includes(forbidden)) physical(forbidden);
      if (inside(forbidden, root) || inside(root, forbidden)) return undefined;
    }
    const createdAt = runBinding(runDir, runId, workspace);
    const directories: Array<{ file: string; identity: string }> = [];
    for (const base of [root, runDir, workspace, ...evidenceRoots]) {
      for (let file = base;; file = path.dirname(file)) {
        const stat = physical(file);
        if (!stat.isDirectory()) return undefined;
        if (!directories.some(pin => pin.file === file)) directories.push({ file, identity: identity(stat) });
        if (file === path.dirname(file)) break;
      }
    }
    const handoffId = randomUUID(), dir = path.join(runDir, `handoff-${handoffId}`);
    if (exists(dir) || directories.some(pin => identity(physical(pin.file)) !== pin.identity)
      || runBinding(runDir, runId, workspace) !== createdAt) return undefined;
    // All authority, physical path and overlap checks precede the first write.
    fs.mkdirSync(dir, { mode: 0o700 });
    directories.push({ file: dir, identity: identity(physical(dir)) });
    const route = Object.freeze({ runId, taskId, handoffId, file: path.join(dir, `continuation-${taskId}.md`) });
    routePins.set(route, { directories, runDir, workspace, createdAt });
    return validateRoute(taskId, route) ? route : undefined;
  } catch { return undefined; }
}
function validateRoute(taskId: string, route?: ContinuationRoute): route is ContinuationRoute {
  try {
    if (!route || route.taskId !== taskId) return false;
    const pins = routePins.get(route);
    if (!pins || pins.directories.some(pin => identity(physical(pin.file)) !== pin.identity)) return false;
    if (runBinding(pins.runDir, route.runId, pins.workspace) !== pins.createdAt) return false;
    if (exists(route.file)) {
      const stat = physical(route.file);
      if (!stat.isFile() || stat.size > 1024 * 1024 || pins.fileIdentity && identity(stat) !== pins.fileIdentity) return false;
    }
    return true;
  } catch { return false; }
}

/** Read ONLY the same opaque host route used by the producer; never scan cwd,
 * accept a worker path, delete the record, or turn metadata into authority. */
export function readContinuationContract(taskId: string, route?: ContinuationRoute): ExecutorContinuationContract | null {
  if (!validateRoute(taskId, route)) return null;
  try {
    const stat = physical(route.file), fd = fs.openSync(route.file, "r");
    let raw: string;
    try {
      if (identity(fs.fstatSync(fd)) !== identity(stat)) return null;
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) return null;
        offset += count;
      }
      const after = fs.fstatSync(fd);
      if (fs.readSync(fd, Buffer.alloc(1), 0, 1, bytes.length) || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs
        || after.ctimeMs !== stat.ctimeMs || identity(after) !== identity(stat) || !validateRoute(taskId, route)
        || identity(physical(route.file)) !== identity(stat)) return null;
      raw = bytes.toString("utf8");
    } finally { fs.closeSync(fd); }
    const parsed = JSON.parse(raw.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1]?.trim() ?? raw.trim());
    if (!parsed || parsed.artifactType !== "EXECUTOR_CONTINUATION_CONTRACT" || parsed.taskId !== taskId
      || parsed.runId !== route.runId || parsed.handoffId !== route.handoffId
      || typeof parsed.timestamp !== "string" || !Number.isFinite(Date.parse(parsed.timestamp))
      || !Number.isFinite(parsed.contextSaturation) || parsed.contextSaturation < 0 || parsed.contextSaturation > 100
      || ![parsed.completed, parsed.remaining, parsed.filesTouched].every(value => Array.isArray(value) && value.every(item => typeof item === "string"))
      || !Array.isArray(parsed.decisions) || !parsed.decisions.every((value: any) => value && typeof value.decision === "string" && typeof value.rationale === "string")
      || typeof parsed.notes !== "string") return null;
    routePins.get(route)!.fileIdentity = identity(stat);
    return parsed as ExecutorContinuationContract;
  } catch { return null; }
}

/** Durable inspection-only reference. It cannot populate routePins or grant a
 * continuation launch. Capture only an actually available validated handoff. */
export interface ContinuationInspectionReference {
  route: ContinuationRoute;
  directories: Array<{ file: string; identity: string }>;
  workspace: string; createdAt: string; fileIdentity: string; sha256: string;
}
export function captureContinuationInspection(route?: ContinuationRoute): ContinuationInspectionReference | undefined {
  if (!route || !readContinuationContract(route.taskId, route)) return undefined;
  const pins = routePins.get(route)!;
  return { route: { ...route }, directories: pins.directories.map(pin => ({ ...pin })), workspace: pins.workspace,
    createdAt: pins.createdAt, fileIdentity: identity(physical(route.file)), sha256: createHash("sha256").update(fs.readFileSync(route.file)).digest("hex") };
}
export function inspectContinuationReference(value: ContinuationInspectionReference | undefined, runId: string, runDir: string): { path?: string; status: "available" | "unavailable" } {
  try {
    if (!value || value.route.runId !== runId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value.route.taskId)
      || !/^[a-f0-9-]{36}$/.test(value.route.handoffId) || process.env.PI_ORCHESTRATOR_RUNS_ROOT !== path.dirname(runDir)
      || value.route.file !== path.join(runDir, `handoff-${value.route.handoffId}`, `continuation-${value.route.taskId}.md`)
      || !Array.isArray(value.directories) || !value.directories.length
      || value.directories.some(pin => identity(physical(pin.file)) !== pin.identity)
      || runBinding(runDir, runId, value.workspace) !== value.createdAt
      || identity(physical(value.route.file)) !== value.fileIdentity
      || createHash("sha256").update(fs.readFileSync(value.route.file)).digest("hex") !== value.sha256) throw new Error();
    return { path: value.route.file, status: "available" };
  } catch { return { status: "unavailable" }; }
}

// ── Continuation guardrail ─────────────────────────────────────────────────

/**
 * Returns the guardrail text to inject into an executor's system prompt.
 * This instructs the executor to proactively write a continuation contract
 * to a temp file when it detects context pressure, increasing the chance
 * a recoverable snapshot exists before total exhaustion.
 *
 * This should be injected BEFORE the output format rules in the executor
 * prompt so it takes precedence as a background instruction.
 */
export function injectContinuationGuardrail(
  taskId: string,
  route?: ContinuationRoute,
): string {
  if (!validateRoute(taskId, route)) return "\nCONTINUATION_FILE_OUTPUT_REFUSED: no valid authorized run/task-owned external handoff destination. Do not write any continuation file (including in cwd or inferred Temp). Return remaining context inline if possible. This grants no retry, replay, extra worker or continuation authority.\n";
  const contractPath = route.file;
  return [
    "",
    "── CONTINUATION GUARDRAIL ──",
    "",
    "If you detect you are running low on context (you cannot hold the full task",
    "in mind, you are repeating yourself, or your output is being truncated),",
    "you MUST write a continuation contract BEFORE proceeding further.",
    "",
    `Write it to: \`${contractPath}\``,
    "",
    "Use this exact JSON format:",
    "```json",
    "{",
    '  "artifactType": "EXECUTOR_CONTINUATION_CONTRACT",',
    `  "taskId": ${JSON.stringify(taskId)},`,
    `  "runId": ${JSON.stringify(route.runId)},`,
    `  "handoffId": ${JSON.stringify(route.handoffId)},`,
    '  "timestamp": "<ISO-8601 now>",',
    '  "contextSaturation": <0-100>,',
    '  "completed": ["<list of completed sub-objectives>"],',
    '  "remaining": ["<list of remaining sub-objectives>"],',
    '  "filesTouched": ["<list of file paths created or modified>"],',
    '  "decisions": [',
    '    { "decision": "<what>", "rationale": "<why>" }',
    "  ],",
    '  "notes": "<free-form critical context for continuation>"',
    "}",
    "```",
    "",
    "Do NOT include this contract in your final text output.",
    "Write it ONLY to the specified file path. Retain it for host readback; do not delete it.",
    "This exact record-only scratch grant permits no other output or worker/replay/continuation dispatch.",
    "After writing the contract, proceed with your remaining work if possible.",
    "If you are fully exhausted, signal with a brief final message and stop.",
    "── END GUARDRAIL ──",
    "",
  ].join("\n");
}

/**
 * Returns the system-prompt-level guardrail variant. This is a shorter,
 * always-on instruction that can be appended to the agent's system prompt
 * (not just the task prompt) for agents configured with systemPrompt.
 */
export function injectContinuationGuardrailSystemPrompt(
  taskId: string,
  route?: ContinuationRoute,
): string {
  return injectContinuationGuardrail(taskId, route);
}

// ── Continuation prompt builder ────────────────────────────────────────────

/**
 * Build the prompt for a continuation executor that resumes work from a
 * prior (failed) executor. The continuation executor receives:
 *
 * 1. A preamble explaining this is a continuation, not a fresh start
 * 2. The original task to provide full context
 * 3. The continuation contract/derived metadata
 * 4. Validation instructions against disk state
 * 5. Rules to not redo completed work
 */
export function buildExecutorContinuationPrompt(params: {
  taskId: string;
  taskDescription: string;
  contract?: ExecutorContinuationContract;
  metadata?: RecoveryMetadata;
  priorOutput?: string;
}): string {
  const { taskId, taskDescription, contract, metadata, priorOutput } = params;
  const lines: string[] = [];

  // ── Preamble ──
  lines.push(
    "## EXECUTOR CONTINUATION TASK",
    "",
    `You are a CONTINUATION executor for task "${taskId}". The previous executor`,
    "exhausted its context window before completing this task. Your job is to",
    "pick up where the prior executor left off and finish ONLY the remaining work.",
    "",
  );

  // ── Original task ──
  lines.push(
    "## ORIGINAL TASK",
    "",
    taskDescription,
    "",
  );

  // ── Contract or derived metadata ──
  if (contract) {
    lines.push(
      "## CONTINUATION CONTRACT (written by prior executor)",
      "",
      "The prior executor wrote this handoff contract. It represents their best",
      "understanding of what was completed and what remains. HOWEVER, the prior",
      "executor may have hallucinated — you MUST validate against disk state.",
      "",
      "```json",
      JSON.stringify(
        {
          taskId: contract.taskId,
          completed: contract.completed,
          remaining: contract.remaining,
          filesTouched: contract.filesTouched,
          decisions: contract.decisions,
          notes: contract.notes,
          fileDetails: contract.fileDetails,
        },
        null,
        2,
      ),
      "```",
      "",
    );
  } else if (metadata) {
    lines.push(
      "## RECOVERY METADATA (derived by orchestrator from partial output)",
      "",
      "The prior executor did NOT write a continuation contract. The following",
      "metadata was derived by scanning the partial output. It may be inaccurate.",
      "You MUST validate against disk state.",
      "",
      "```json",
      JSON.stringify(
        {
          taskId: metadata.taskId,
          completedObjectives: metadata.completedObjectives,
          remainingObjectives: metadata.remainingObjectives,
          filesMentioned: metadata.filesMentioned,
          derivationMethod: metadata.derivationMethod,
        },
        null,
        2,
      ),
      "```",
      "",
    );
  }

  // ── Prior partial output (for context) ──
  if (priorOutput) {
    const capped = priorOutput.length > 4000
      ? priorOutput.slice(0, 4000) + "\n\n_(prior output truncated — see full task above)_"
      : priorOutput;
    lines.push(
      "## PRIOR EXECUTOR PARTIAL OUTPUT (for context only)",
      "",
      capped,
      "",
    );
  }

  // ── Validation instructions ──
  lines.push(
    "## CONTINUATION RULES",
    "",
    "1. FIRST — read the continuation contract/metadata above carefully.",
    "2. VALIDATE every file claim against actual disk state before trusting it.",
    "   - If a file claimed as 'touched' does NOT exist on disk, note the discrepancy.",
    "   - Use `bash` to run `ls` or `git status --short` to check what really exists.",
    "3. Do NOT redo work that is genuinely completed. If a file exists with the",
    "   expected contents, move on.",
    "4. Complete ONLY the `remaining` objectives (or `remainingObjectives`).",
    "5. If the contract/metadata is wrong about what's completed, redo that work.",
    "6. Produce a normal executor output reporting:",
    "   - What was validated from the prior work",
    "   - What new work you completed",
    "   - Files you touched",
    "   - Any discrepancies found in the handoff contract",
    "7. If you MUST use write/edit/bash tools for implementation work, do so —",
    "   a text-only report is insufficient for CREATE/IMPLEMENT/MODIFY tasks.",
    "",
  );

  // ── Output rule (preserved from standard executor prompt) ──
  lines.push(
    "Return a concise report with: changes made, files touched, validation",
    "discrepancies found, commands/tests run, and remaining issues.",
  );

  return lines.join("\n");
}

// ── Utility helpers ────────────────────────────────────────────────────────

function truncate(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : text.slice(0, maxLen - 3) + "...";
}
