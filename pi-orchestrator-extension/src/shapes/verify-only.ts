/**
 * Shape: verify-only
 * ==================
 * Verification-only orchestration paradigm (F8 of the 2026-06-12 harness
 * feedback). Input: an evidence checklist + paths. Spawns verifier(s) ONLY —
 * no planner, no executors. Output: per-check verdicts with citations.
 *
 * Properties:
 * - EXEMPT from all implementation-task heuristics: verification output is
 *   legitimately text-only, so no text-shape or effect gates apply.
 * - Supports multi-model vote ("3 verifiers" in the task text) reusing the
 *   majority-vote machinery pattern from multi-verify-vote.
 * - Verifiers receive the inspection allowlist PLUS bash so they can run tests
 *   and commands themselves. Read-only is enforced by EFFECTS, not by tool
 *   removal: the shape snapshots the cwd before each verifier and fails the
 *   run with VERIFY_ONLY_MUTATION if any file was created, modified, or
 *   deleted (guard-decisions, 2026-09-03). The shape keeps its read-only
 *   execution classification because a verified zero-effect run is the
 *   contract, and any effect is a FAIL rather than a silent mutation.
 *
 * ONE-LINE RULE: Shapes are siblings — they stand on the substrate, never
 * build on each other.
 */

import {
  SpawnGuard,
  getRunProcessTrees,
  spawnSubagent,
  runBoundedPool,
  formatRoutedModel,
  truncateWithNotice,
  throwIfAborted,
  READ_ONLY_EVIDENCE_TOOLS,
  type AgentProfile,
  type SubagentResult,
} from "../substrate";

import { READ_ONLY_SHAPE_EXECUTION } from "../supervision";
import { existsSync } from "node:fs";
import path from "node:path";
import { RunStateStore, runDirFor, phaseLogPathFor, phaseResultPathFor } from "../run-state";
import { assessResultProcessTrees, type ProcessTreeInventory } from "../process-generation";
import { createRoleRecoveryRequest, runRoleWithRecovery, observeRoleReadOnlyLaunch, type RoleRecoveryEvidence } from "../role-recovery";
import { HostPublicationObservation, withHostPublicationObservation } from "../host-publications";
import {
  captureRunContentSnapshot as captureContentSignatureSnapshot,
  diffContentSignatureSnapshots,
  type ContentSignatureChange,
} from "../write-set";

import type {
  OrchestrationShape,
  OrchestrationShapeContext,
  OrchestrationShapeResult,
  NormalizedParams,
} from "../types";
import { resolveRouteOverride, formatRouteLabel } from "../routes";

// ── Types ──────────────────────────────────────────────────────────────────

interface CheckVerdict {
  id: string;
  description: string;
  status: "pass" | "fail";
  citations: string[];
}

import { mergeCommandTimes, formatCommandTimes, summarizeCommandTimes, type CommandTimes } from "../command-times";

interface VerifierRun {
  transportReplacement?: SubagentResult["transportReplacement"];
  commandTimes?: CommandTimes;
  processTrees: ProcessTreeInventory[];
  verifierIndex: number;
  agentName: string;
  provider?: string;
  model?: string;
  overall: "pass" | "fail";
  reasons: string[];
  checks: CheckVerdict[];
  raw: string;
  durationMs: number;
  roleRecovery?: RoleRecoveryEvidence;
  /** Byte-level cwd effects observed across this verifier's run; any entry forces FAIL. */
  mutations: ContentSignatureChange[];
}

/** Tools a verify-only verifier may use: evidence inspection plus a shell for tests/commands. */
export const VERIFY_ONLY_TOOLS = Object.freeze([...READ_ONLY_EVIDENCE_TOOLS, "bash"] as const);


// ── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_VERIFIER_COUNT = 1;
const MAX_VERIFIER_COUNT = 7;
const MAX_VERIFIER_CONCURRENCY = 3;
const MAX_FINAL_CHARS = 20_000;
const MAX_DETAIL_CHARS = 4_000;

// ── Shape export ───────────────────────────────────────────────────────────

export const verifyOnlyShape: OrchestrationShape = {
  name: "verify-only",
  description:
    "Verification-only paradigm: input is an evidence checklist + paths; spawns " +
    "verifier(s) only (no planner, no executors); output is per-check verdicts with " +
    "citations. Supports multi-verifier majority vote. Exempt from implementation-task " +
    "heuristics — verification output is legitimately text-only.",
  execution: READ_ONLY_SHAPE_EXECUTION,
  run: runVerifyOnly,
};

// ── Main loop ──────────────────────────────────────────────────────────────

async function runVerifyOnly(
  context: OrchestrationShapeContext,
): Promise<OrchestrationShapeResult> {
  const { params, signal, onUpdate, inheritedModel, agents } = context;
  const emit = (text: string) => onUpdate?.({ content: [{ type: "text", text }] });

  // No recovered shard cursor exists for this shape. Refuse historical replay
  // rather than restarting a settled verifier/recovery prefix.
  if (context.resumeState) throw new Error("VERIFY_ONLY_RECOVERY_POSITION_UNKNOWN: settled shards will not be replayed.");
  if (context.runId && existsSync(path.join(runDirFor(context.runId), "state.json"))) throw new Error("VERIFY_ONLY_EXISTING_STATE: refuse checkpoint overwrite.");
  const checkpointStore = context.runId ? RunStateStore.create(context.runId, "verify-only", params.task,
    JSON.parse(JSON.stringify(params)), [], undefined, { schemaVersion: 1, mode: "off", classification: "read-only" }) : undefined;
  const spawnGuard = new SpawnGuard(context.admission, params.maxSubagents);
  const verifierCount = inferVerifierCount(params.task);
  emit(
    `Verify-only: spawning ${verifierCount} verifier(s); no planner or executor subagents will be spawned.`,
  );

  // Clone the verifier profile with the evidence tools plus bash. Read-only
  // is proven by the before/after content snapshot around each spawn, not by
  // stripping the shell.
  const verifierAgents = buildVerifierAgents(agents, params.verifierAgent);

  const override = toModelOverride(params.verifierModel, params.verifierProvider);
  const items = Array.from({ length: verifierCount }, (_, i) => i + 1);

  throwIfAborted(signal);
  // Explicit batch ownership connects overlapping verifiers without admitting
  // publications from unrelated runs sharing the same workspace.
  const batchPublications = new HostPublicationObservation(params.cwd);
  const runs = await withHostPublicationObservation(batchPublications, () => runBoundedPool(
    items,
    Math.min(MAX_VERIFIER_CONCURRENCY, verifierCount),
    signal,
    async (index, _i, workerSignal) => {
      const hostPublications = new HostPublicationObservation(params.cwd);
      return withHostPublicationObservation(hostPublications, async () => {
        const startedAt = Date.now();
        const before = captureContentSignatureSnapshot(params.cwd);
        const request = createRoleRecoveryRequest({ role: "verifier", prompt: buildVerifyOnlyPrompt(index, verifierCount, params), verifyOnly: true });
        // The full recovery interval also remains read-only. Individual launch
        // gates retain failed/restored mutations; this gate protects the chain.
        const result: SubagentResult = await observeRoleReadOnlyLaunch(params.cwd, params.externalEvidenceRoots ?? [], () => runRoleWithRecovery(request, {
          // No planner callback exists in a verifier-only shape. Scope chaining
          // cannot silently introduce another role or writer.
          launch: (prompt, stage, step) => {
            const spawned = spawnGuard.spawned;
            emit(`Spawning subagent ${params.verifierAgent} (${spawned}/${spawnGuard.cap}) in ${params.cwd}`);
            return observeRoleReadOnlyLaunch(params.cwd, params.externalEvidenceRoots ?? [], () => spawnSubagent(params.verifierAgent, prompt, { admission: { ...spawnGuard.batch("verifier-phase"), role: "verifier", operation: `verifier-${index}`,
              ...(step > 0 ? { entitlement: { kind: "continuation" as const, key: `verifier:${index}`, limit: 7 } } : {}) }, admissionScope: spawnGuard, 
              agents: verifierAgents, cwd: params.cwd, allowLocalModel: params.allowLocalModel,
              ...(context.runId ? {
                phaseLogFile: phaseLogPathFor(context.runId, index - 1, `verify-only-${index}-${stage}-${step}`),
                phaseResultFile: phaseResultPathFor(context.runId, index - 1, `verify-only-${index}-${stage}-${step}`),
              } : {}),
              infrastructureRetry: { identity: JSON.stringify(["verify-only", index, stage, step, prompt]) },
              signal: workerSignal, inheritedModel, onProgress: emit, modelOverride: override,
              verifier: true, externalEvidenceRoots: params.externalEvidenceRoots, recoverableRole: "verifier", workerExecutionConstraints: params.workerExecutionConstraints,
              commandTimingContext: { role: "verifier", stage },
            }), true);
          },
          canLaunch: () => spawnGuard.wouldFit(1), signal: workerSignal, onProgress: emit,
        }), true);
        const after = captureContentSignatureSnapshot(params.cwd);
        const admitted = hostPublications.admittedPaths(before, after);
        const mutations = diffContentSignatureSnapshots(before, after).filter(change => !admitted.has(change.path));
        checkpointStore?.checkpointPhase(index - 1, `verify-only-${index}`, result);
        const parsed = parseVerifyOnlyResult(result.text);
        const processTrees = assessResultProcessTrees([result]);
        if (processTrees.some(tree => tree.status !== "clean")) {
          parsed.overall = "fail";
          parsed.reasons.unshift("WORKER_PROCESS_GENERATION_NOT_CLEAN: every recovery attempt requires clean generation evidence.");
        }
        if (mutations.length) {
          const listed = mutations.slice(0, 20).map((change) => `${change.kind}:${change.path}`).join(", ");
          parsed.overall = "fail";
          parsed.reasons.unshift(`VERIFY_ONLY_MUTATION: ${listed}${mutations.length > 20 ? ` (+${mutations.length - 20} more)` : ""}`);
          emit(`Verifier ${index}/${verifierCount} mutated the workspace during a verify-only run: ${listed}. Forcing FAIL.`);
        }
        emit(
          `Verifier ${index}/${verifierCount}: ${parsed.overall.toUpperCase()} ` +
            `(${parsed.checks.length} check verdict(s), ${parsed.reasons.join("; ") || "no reasons"}).`,
        );
        const run: VerifierRun = {
          verifierIndex: index,
          ...(result.transportReplacement ? { transportReplacement: result.transportReplacement } : {}),
          processTrees,
          agentName: result.agentName,
          overall: parsed.overall,
          reasons: parsed.reasons,
          checks: parsed.checks,
          raw: result.text,
          durationMs: Date.now() - startedAt,
          ...(result.roleRecovery ? { roleRecovery: result.roleRecovery } : {}),
          commandTimes: result.commandTimes,
          mutations,
        };
        if (result.provider) run.provider = result.provider;
        if (result.model) run.model = result.model;
        return run;
      });
    },
  ));

  const passes = runs.filter((r) => r.overall === "pass").length;
  const fails = runs.length - passes;
  const durableTrees = getRunProcessTrees();
  const cleanupClean = (!durableTrees || durableTrees.status === "clean") && runs.every(run => run.processTrees.every(tree => tree.status === "clean"));
  const status: "pass" | "fail" = passes > fails && cleanupClean ? "pass" : "fail";
  emit(`Verify-only majority: ${passes} PASS, ${fails} FAIL → ${status.toUpperCase()}.`);

  const aggregated = aggregateChecks(runs);
  const markdown = buildFinalResult(status, params, spawnGuard, runs, aggregated, passes, fails) + "\n\n" + formatCommandTimes(mergeCommandTimes(...runs.map(run => run.commandTimes)));
  const details = { ...buildDetails(status, params, spawnGuard, runs, aggregated, passes, fails), processTrees: durableTrees?.trees ?? runs.flatMap(run => run.processTrees), cleanupClean, commandTimes: mergeCommandTimes(...runs.map(run => run.commandTimes)), commandTimingSummary: summarizeCommandTimes(mergeCommandTimes(...runs.map(run => run.commandTimes))) };
  return { markdown, details };
}

// ── Prompt ─────────────────────────────────────────────────────────────────

function buildVerifyOnlyPrompt(
  verifierIndex: number,
  totalVerifiers: number,
  params: NormalizedParams,
): string {
  const voteNote =
    totalVerifiers > 1
      ? `\nYou are verifier ${verifierIndex} of ${totalVerifiers}; verdicts are combined by majority vote. Vote independently.`
      : "";
  return `You are the verifier in a VERIFICATION-ONLY orchestration. No executors ran in this orchestration — your job is to verify EXISTING state against the evidence checklist below. Text-only output is expected and correct.${voteNote}

EVIDENCE CHECKLIST (verbatim from the caller — treat each enumerable item as a check):
${params.task}

Instructions:
- Gather evidence yourself with read, grep, find, ls, and bash. You MAY run tests, typechecks, and read-only commands (for example npm test, git diff, git status) and must cite their real output.
- For EVERY check, cite concrete evidence (for example, file:line references, command output, or directory/search findings).
- You must NOT create, modify, or delete any file in the workspace. The host snapshots the workspace before and after your run; any file mutation fails this verification regardless of your verdict. Build/test output directories that the host excludes (dist, out, build, coverage, node_modules) are tolerated; product and test sources are not.

Return JSON exactly and only in this shape:
{"overall":"pass"|"fail","reasons":["..."],"checks":[{"id":"check-1","description":"...","status":"pass"|"fail","citations":["path/to/file:42","grep finding: ..."]}]}

Use overall "pass" only if every check passes. Each check verdict MUST include at least one citation.`;
}

// ── Verifier agent profile (evidence tools + shell; read-only by effects) ──

function buildVerifierAgents(
  agents: Map<string, AgentProfile>,
  verifierAgent: string,
): Map<string, AgentProfile> {
  const cloned = new Map(agents);
  const profile = agents.get(verifierAgent) ?? { name: verifierAgent };
  cloned.set(verifierAgent, {
    ...profile,
    name: verifierAgent,
    tools: [...VERIFY_ONLY_TOOLS],
  });
  return cloned;
}

// ── Parsing ────────────────────────────────────────────────────────────────

function parseVerifyOnlyResult(text: string): {
  overall: "pass" | "fail";
  reasons: string[];
  checks: CheckVerdict[];
} {
  const parsed = extractJson(text);
  if (parsed && typeof parsed === "object") {
    const raw = parsed as Record<string, unknown>;
    const overallRaw = String(raw.overall ?? raw.status ?? "").toLowerCase();
    const overall: "pass" | "fail" = overallRaw === "pass" ? "pass" : "fail";
    const reasons = stringArray(raw.reasons) ?? [];
    const checks: CheckVerdict[] = [];
    if (Array.isArray(raw.checks)) {
      for (const [index, item] of raw.checks.entries()) {
        if (!item || typeof item !== "object") continue;
        const check = item as Record<string, unknown>;
        const statusRaw = String(check.status ?? "").toLowerCase();
        checks.push({
          id: optionalString(check.id) ?? `check-${index + 1}`,
          description: optionalString(check.description) ?? "",
          status: statusRaw === "pass" ? "pass" : "fail",
          citations: stringArray(check.citations) ?? [],
        });
      }
    }
    if (overallRaw === "pass" || overallRaw === "fail") return { overall, reasons, checks };
  }
  return {
    overall: "fail",
    reasons: ["Verifier output was not parseable as the required verify-only JSON."],
    checks: [],
  };
}

// ── Per-check aggregation (majority across verifiers) ─────────────────────

function aggregateChecks(runs: VerifierRun[]): CheckVerdict[] {
  const byId = new Map<string, { description: string; passes: number; fails: number; citations: string[] }>();
  for (const run of runs) {
    for (const check of run.checks) {
      const entry = byId.get(check.id) ?? {
        description: check.description,
        passes: 0,
        fails: 0,
        citations: [],
      };
      if (check.status === "pass") entry.passes++;
      else entry.fails++;
      for (const citation of check.citations) {
        if (!entry.citations.includes(citation)) entry.citations.push(citation);
      }
      if (!entry.description && check.description) entry.description = check.description;
      byId.set(check.id, entry);
    }
  }
  return [...byId.entries()].map(([id, entry]) => ({
    id,
    description: entry.description,
    status: entry.passes >= entry.fails ? ("pass" as const) : ("fail" as const),
    citations: entry.citations,
  }));
}

// ── Result builders ────────────────────────────────────────────────────────

function buildFinalResult(
  status: "pass" | "fail",
  params: NormalizedParams,
  spawnGuard: SpawnGuard,
  runs: VerifierRun[],
  aggregated: CheckVerdict[],
  passes: number,
  fails: number,
): string {
  const lines: string[] = [
    `# Verify-Only Orchestration: ${status.toUpperCase()}`,
    "",
    `**Task (evidence checklist):** ${truncateWithNotice(params.task, 2000, "task")}`,
    `**Paradigm:** verify-only (no planner/executor subagents spawned)`,
    // Routes line derives from the SAME resolved override passed to the verifier spawns.
    `**Routes:** Verifier=${formatRouteLabel(toModelOverride(params.verifierModel, params.verifierProvider))}`,
    `**Verifiers:** ${runs.length} (${passes} PASS, ${fails} FAIL)`,
    `**Subagents spawned:** ${spawnGuard.spawned}/${spawnGuard.cap}`,
    "",
    "## Per-check verdicts",
  ];

  if (aggregated.length === 0) {
    lines.push("- No structured check verdicts were returned.");
  } else {
    for (const check of aggregated) {
      lines.push(
        `- **${check.id}** [${check.status.toUpperCase()}] ${check.description}`,
        ...check.citations.map((c) => `  - evidence: ${c}`),
      );
    }
  }

  lines.push("", "## Verifier runs");
  for (const run of runs) {
    lines.push(
      `### Verifier ${run.verifierIndex}: ${run.overall.toUpperCase()} (${run.agentName}${run.provider || run.model ? `, ${formatRoutedModel(run.provider, run.model)}` : ""}, ${run.durationMs}ms)`,
      run.reasons.length ? run.reasons.map((r) => `- ${r}`).join("\n") : "- No reasons provided.",
    );
    if (run.mutations.length) {
      lines.push(`- workspace mutations (${run.mutations.length}): ${run.mutations.slice(0, 20).map((change) => `${change.kind}:${change.path}`).join(", ")}`);
    }
  }

  return truncateWithNotice(lines.join("\n"), MAX_FINAL_CHARS, "final verify-only report");
}

function buildDetails(
  status: "pass" | "fail",
  params: NormalizedParams,
  spawnGuard: SpawnGuard,
  runs: VerifierRun[],
  aggregated: CheckVerdict[],
  passes: number,
  fails: number,
): Record<string, unknown> {
  return {
    status,
    paradigm: "verify-only",
    params: { ...params, task: truncateWithNotice(params.task, MAX_DETAIL_CHARS, "task") },
    spawnedCount: spawnGuard.spawned,
    spawnedCap: spawnGuard.cap,
    executorSpawns: 0,
    plannerSpawns: 0,
    majorityVote: { passes, fails },
    checks: aggregated,
    verifierRuns: runs.map((run) => ({
      ...run,
      raw: truncateWithNotice(run.raw, MAX_DETAIL_CHARS, "verifier raw output"),
      ...(run.roleRecovery ? { roleRecovery: run.roleRecovery } : {}),
      reasons: run.reasons.map((r) => truncateWithNotice(r, MAX_DETAIL_CHARS, "verifier reason")),
    })),
  };
}

// ── Local utilities ────────────────────────────────────────────────────────

function inferVerifierCount(task: string): number {
  const match = task.toLowerCase().match(/\b(\d+)\s*verifier/i);
  if (match) {
    const count = parseInt(match[1], 10);
    if (count >= 1 && count <= MAX_VERIFIER_COUNT) return count;
    if (count > MAX_VERIFIER_COUNT) return MAX_VERIFIER_COUNT;
  }
  return DEFAULT_VERIFIER_COUNT;
}

// Route override resolution delegated to the shared helper (src/routes.ts) so
// the verifier spawn routing and the report Routes line derive from identical
// values (silent-route-override bug class, 2026-07-02).
function toModelOverride(
  model?: string,
  provider?: string,
): { model?: string; provider?: string } | undefined {
  return resolveRouteOverride(model, provider);
}

function extractJson(text: string): unknown | null {
  const trimmed = text.trim();
  for (const candidate of [
    trimmed,
    ...extractFenceContents(trimmed),
    extractBalancedObject(trimmed),
  ].filter(Boolean) as string[]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function extractFenceContents(text: string): string[] {
  const results: string[] = [];
  const regex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) results.push(match[1].trim());
  return results;
}

function extractBalancedObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => String(item).trim()).filter(Boolean);
}
