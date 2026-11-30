/** Sole physical admission authority. No PID leases, inferred freshness, refunds,
 * mutable counters, or sidecar-based recovery. IO uncertainty closes admission. */
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { readLegacyAdmission } from "./legacy-admission";
import type { ProcessTreeInventory } from "./process-generation";
import { observeHostPublication } from "./host-publications";

export const ADMISSION_VERSION = 1;
export const ADMISSION_OWNER = randomUUID(); // process incarnation, never adopted
export type LaunchState = "preparing" | "observer_attached" | "authorized" | "started" | "settling" | "settled" | "refused" | "uncertain";
export type ModelOutcome = "not_dispatched" | "pending" | "success" | "failure" | "unknown";
export type AdmissionFact = Readonly<{ sequence: number; attemptId?: string; kind: "model" | "provider" | "host" | "closure" | "refusal" | "charge" | "creation"; code: string; detail?: unknown }>;
export interface AdmissionPolicy { cap: number; automaticCeiling: boolean; retries: number; continuations: number; healthRequired: boolean; binding: string }
export interface AdmissionBatch { id: string; kind: "health" | "work"; predecessors: string[]; members: string[]; sealed: boolean }
export interface AttemptRecord {
  id: string; batchId: string; role: string; operation: string; route?: { provider: string; model: string; thinkingLevel?: string };
  state: LaunchState; consumed: boolean; creation: "not_requested" | "released_unknown" | "root_observed";
  model: ModelOutcome; streamIntegrity: "pending" | "complete" | "invalid"; releaseClaimed: boolean; transportDrained: boolean; cleanupComplete: boolean;
  observerEnded: boolean; ownership: "no_adapter" | "observer_only" | "open" | "clean" | "unknown";
  resultFile?: string; logFile?: string; tree?: ProcessTreeInventory;
  entitlement?: { kind: "retry" | "continuation"; key: string; limit: number; predecessor?: string };
  /** Health lifecycle bound, including drain/cleanup/publication. */
  deadline?: number;
  /** Startup admission only: ceases to constrain product work on authorization. */
  admissionDeadline?: number; refusal?: string; integrityFailures: string[];
  scope?: { id: string; cap: number };
}
export interface AdmissionSnapshot {
  schemaVersion: 1; revision: number; runId: string; owner: string; policy: AdmissionPolicy;
  batches: AdmissionBatch[]; attempts: AttemptRecord[]; facts: AdmissionFact[];
  health: { state: "pending" | "accepted" | "refused" | "disabled"; batches: string[]; deadline?: number };
  stopped?: string;
}
export type AdmissionEvent =
  | { type: "batch"; batch: AdmissionBatch }
  | { type: "prepare"; attempt: AttemptRecord }
  | { type: "attach"; id: string }
  | { type: "observer_acquiring"; id: string }
  | { type: "route"; id: string; provider: string; model: string; thinkingLevel?: string }
  | { type: "authorize"; id: string }
  | { type: "release"; id: string }
  | { type: "observe"; id: string; tree: ProcessTreeInventory }
  | { type: "fact"; fact: Omit<AdmissionFact, "sequence"> }
  | { type: "model"; id: string; outcome: ModelOutcome }
  | { type: "stream"; id: string; complete: boolean }
  | { type: "settle"; id: string; transportDrained: boolean; cleanupComplete: boolean }
  | { type: "refuse"; id: string; code: string }
  | { type: "seal"; id: string }
  | { type: "health"; deadline: number; accept: boolean }
  | { type: "stop"; code: string }
  | { type: "cap"; cap: number };
export class AdmissionRefusal extends Error {
  constructor(readonly code: string) { super(`RUN_ADMISSION_${code}`); this.name = "AdmissionRefusal"; }
}
const refuse = (code: string): never => { throw new AdmissionRefusal(code); };
const integer = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const clone = <T>(x: T): T => structuredClone(x);
const directoryKey = (directory: string): string => process.platform === "win32" ? path.resolve(directory).toLowerCase() : path.resolve(directory);
function physicalDirectory(directory: string, existing: boolean): string {
  const supplied = path.resolve(directory);
  const actual = existing ? fs.realpathSync.native(supplied) : path.join(fs.realpathSync.native(path.dirname(supplied)), path.basename(supplied));
  if (directoryKey(supplied) !== directoryKey(actual)) refuse("NONCANONICAL_RUN_DIRECTORY");
  return actual;
}
export const consumedCharge = (s: AdmissionSnapshot): number => s.attempts.filter(a => a.consumed).length;
export const observedStarts = (s: AdmissionSnapshot): number => s.attempts.filter(a => a.creation === "root_observed").length;
/** Resource closure is independent of model/protocol/HOST acceptance. */
export function resourceClosed(a: AttemptRecord): boolean {
  return a.transportDrained && a.cleanupComplete && (a.creation === "root_observed" && a.ownership === "clean" && a.observerEnded && !a.integrityFailures.length
    || !a.consumed && a.creation === "not_requested" && (a.ownership === "no_adapter" || a.ownership === "observer_only" && a.observerEnded));
}
export function cleanAttempt(a: AttemptRecord): boolean {
  return a.state === "settled" && a.transportDrained && a.cleanupComplete && a.observerEnded
    && a.ownership === "clean" && a.creation === "root_observed" && a.integrityFailures.length === 0 && a.streamIntegrity === "complete";
}
/** Includes positively closed zero controls, not absent/missing identity. */
export function closedAttempt(a: AttemptRecord): boolean {
  return cleanAttempt(a) || !a.consumed && a.creation === "not_requested" && a.state === "refused" && a.transportDrained && a.cleanupComplete
    && !a.integrityFailures.length && a.streamIntegrity !== "invalid" && (a.ownership === "no_adapter" || a.ownership === "observer_only" && a.observerEnded);
}
function assertPredecessorOutcomes(s: AdmissionSnapshot, attempt: AttemptRecord): void {
  const batch = s.batches.find(b => b.id === attempt.batchId)!;
  if (batch.kind === "health") return;
  const ancestors = new Set<string>();
  const include = (id: string): void => { if (ancestors.has(id)) return; ancestors.add(id); s.batches.find(b => b.id === id)!.predecessors.forEach(include); };
  batch.predecessors.forEach(include);
  const resolved = (a: AttemptRecord, seen = new Set<string>()): boolean => {
    if (seen.has(a.id)) return false; seen.add(a.id);
    if (attempt.entitlement?.predecessor === a.id) return true;
    if (a.model === "success" && !a.refusal && !s.facts.some(f => f.attemptId === a.id && f.code === "EXECUTOR_HANDOFF_PENDING")) return true;
    const next = s.attempts.find(p => p.consumed && p.entitlement?.predecessor === a.id);
    return !!next && closedAttempt(next) && resolved(next, seen);
  };
  if (s.attempts.some(a => ancestors.has(a.batchId) && !resolved(a))) refuse("PREDECESSOR_OUTCOME_UNRESOLVED");
}
function assertRouteHealth(s: AdmissionSnapshot, batchId: string, provider: string, model: string): void {
  const batch = s.batches.find(b => b.id === batchId) ?? refuse("MISSING_BATCH");
  if (batch.kind === "work" && s.policy.healthRequired && !s.attempts.some(h => h.role === "health" && cleanAttempt(h) && h.model === "success" && !h.refusal && h.route?.provider === provider && h.route.model === model)) refuse("ROUTE_HEALTH_UNPROVEN");
}
export function assertAdmissionSnapshot(value: unknown): asserts value is AdmissionSnapshot {
  const s = value as AdmissionSnapshot;
  if (!s || s.schemaVersion !== 1 || !integer(s.revision) || !s.runId || !s.owner || !s.policy?.binding
    || !integer(s.policy.cap) || s.policy.cap < 1 || s.policy.cap > 200 || !integer(s.policy.retries) || s.policy.retries > 200
    || typeof s.policy.automaticCeiling !== "boolean" || typeof s.policy.healthRequired !== "boolean"
    || !integer(s.policy.continuations) || s.policy.continuations > 7
    || !Array.isArray(s.attempts) || !Array.isArray(s.batches) || !Array.isArray(s.facts)
    || !["pending", "accepted", "refused", "disabled"].includes(s.health?.state) || !Array.isArray(s.health.batches)) refuse("UNKNOWN_SCHEMA");
  const ids = new Set<string>(), batchIds = new Set<string>();
  for (const b of s.batches) {
    if (!b.id || batchIds.has(b.id) || !Array.isArray(b.members) || !Array.isArray(b.predecessors)
      || !["health", "work"].includes(b.kind) || typeof b.sealed !== "boolean") refuse("INVALID_BATCH");
    batchIds.add(b.id);
  }
  for (const a of s.attempts) {
    if (!a.id || ids.has(a.id) || !batchIds.has(a.batchId) || !a.role || !a.operation
      || !Array.isArray(a.integrityFailures) || a.integrityFailures.some(r => typeof r !== "string")
      || typeof a.transportDrained !== "boolean" || typeof a.cleanupComplete !== "boolean" || typeof a.observerEnded !== "boolean"
      || !["no_adapter", "observer_only", "open", "clean", "unknown"].includes(a.ownership)
      || a.deadline !== undefined && !Number.isFinite(a.deadline)
      || a.admissionDeadline !== undefined && !Number.isFinite(a.admissionDeadline)
      || a.scope !== undefined && (!a.scope.id || !integer(a.scope.cap) || a.scope.cap < 1)
      || a.entitlement !== undefined && (!["retry", "continuation"].includes(a.entitlement.kind) || !a.entitlement.key || !integer(a.entitlement.limit) || !a.entitlement.predecessor || !ids.has(a.entitlement.predecessor))
      || typeof a.consumed !== "boolean" || typeof a.releaseClaimed !== "boolean"
      || !["preparing", "observer_attached", "authorized", "started", "settling", "settled", "refused", "uncertain"].includes(a.state)
      || !["not_requested", "released_unknown", "root_observed"].includes(a.creation)
      || !["not_dispatched", "pending", "success", "failure", "unknown"].includes(a.model)
      || !["pending", "complete", "invalid"].includes(a.streamIntegrity)
      || !s.batches.find(b => b.id === a.batchId)?.members.includes(a.id)
      || a.releaseClaimed && !a.consumed || a.creation !== "not_requested" && !a.consumed) refuse("INVALID_ATTEMPT");
    ids.add(a.id);
  }
  for (const b of s.batches) {
    if (new Set(b.members).size !== b.members.length || b.members.some(id => !ids.has(id))
      || b.predecessors.some(id => !s.batches.slice(0, s.batches.indexOf(b)).some(prior => prior.id === id))) refuse("INVALID_BATCH_BINDING");
  }
  if (s.health.batches.some(id => !s.batches.some(b => b.id === id && b.kind === "health"))) refuse("INVALID_HEALTH_BINDING");
  if (s.facts.some((f, i) => !["model", "provider", "host", "closure", "refusal", "charge", "creation"].includes(f.kind) || typeof f.code !== "string" || !f.code || f.sequence !== i + 1 || f.attemptId !== undefined && !ids.has(f.attemptId))) refuse("INVALID_FACT_ORDER");
  if (consumedCharge(s) > s.policy.cap) refuse("INVALID_CHARGE");
}
export function assertBatchAuthority(s: AdmissionSnapshot, batchId: string): void {
  if (s.stopped || s.health.state === "refused") refuse("STOPPED");
  const b = s.batches.find(b => b.id === batchId) ?? refuse("MISSING_BATCH");
  const ancestors = new Set<string>();
  const include = (id: string): void => { if (ancestors.has(id)) return; const prior = s.batches.find(b => b.id === id) ?? refuse("MISSING_PREDECESSOR"); ancestors.add(id); prior.predecessors.forEach(include); };
  b.predecessors.forEach(include);
  // Preparing peers must be explicit members of THIS batch. Neither a later
  // batch nor a second omitted predecessor cut can act as a free parallel lane.
  if (s.batches.some(other => other.id !== b.id && other.members.length && !ancestors.has(other.id))) refuse("PREDECESSOR_CUT_INCOMPLETE");
  for (const id of b.predecessors) {
    const prior = s.batches.find(b => b.id === id) ?? refuse("MISSING_PREDECESSOR");
    if (!prior.sealed || !prior.members.length || prior.members.some(id => { const a = s.attempts.find(a => a.id === id)!; return !closedAttempt(a); })) refuse("PREDECESSOR_UNSETTLED");
  }
  if (b.kind === "work" && s.policy.healthRequired && s.health.state !== "accepted") refuse("HEALTH_REQUIRED");
  if (s.health.state === "accepted") {
    if (!s.health.batches.length || s.health.batches.some(id => {
      const b = s.batches.find(b => b.id === id);
      return !b?.sealed || !b.members.length || b.members.some(id => !cleanAttempt(s.attempts.find(a => a.id === id)!))
        || [...new Set(b.members.map(id => s.attempts.find(a => a.id === id)!.operation))].some(operation => {
          const last = s.attempts.filter(a => a.batchId === b.id && a.operation === operation).at(-1)!;
          return last.model !== "success" || !!last.refusal;
        });
    })) refuse("HEALTH_AUTHORITY_LOST");
  }
}
/** Pure transition function: writer and finite independent explorer exercise the
 * same production reducer. No effect can independently increment a charge. */
export function reduceAdmission(previous: AdmissionSnapshot, e: AdmissionEvent): AdmissionSnapshot {
  assertAdmissionSnapshot(previous);
  const s = clone(previous);
  const get = (id: string) => s.attempts.find(a => a.id === id) ?? refuse("MISSING_ATTEMPT");
  switch (e.type) {
    case "batch":
      if (s.stopped || s.batches.some(b => b.id === e.batch.id) || e.batch.members.length) refuse("BATCH_REFUSED");
      s.batches.push(clone(e.batch)); break;
    case "prepare": {
      const b = s.batches.find(b => b.id === e.attempt.batchId) ?? refuse("MISSING_BATCH");
      assertBatchAuthority(s, b.id);
      if (e.attempt.entitlement) {
        const prior = s.attempts.find(a => a.id === e.attempt.entitlement!.predecessor);
        if (!prior || !closedAttempt(prior) || prior.role !== e.attempt.role || prior.operation !== e.attempt.operation) refuse("ENTITLEMENT_PREDECESSOR_UNPROVEN");
        const ent = e.attempt.entitlement;
        const limit = Math.min(ent.limit, ent.kind === "retry" ? s.policy.retries : s.policy.continuations);
        if (!integer(limit) || limit < 1 || s.attempts.filter(a => a.consumed && a.entitlement?.kind === ent.kind && (ent.kind === "continuation" || a.entitlement.key === ent.key)).length >= limit) refuse("ENTITLEMENT_EXHAUSTED");
      }
      assertPredecessorOutcomes(s, e.attempt);
      if (!e.attempt.entitlement && s.attempts.some(a => a.role === e.attempt.role && a.operation === e.attempt.operation)) refuse("LOGICAL_OPERATION_ALREADY_REGISTERED");
      if (b.sealed || s.attempts.some(a => a.id === e.attempt.id) || e.attempt.consumed || e.attempt.state !== "preparing") refuse("PREPARE_REFUSED");
      b.members.push(e.attempt.id); s.attempts.push(clone(e.attempt)); break;
    }
    case "route": {
      const a = get(e.id); if (a.state !== "preparing" || a.route || !e.provider || !e.model) refuse("ROUTE_BINDING");
      const batch = s.batches.find(b => b.id === a.batchId)!;
      assertRouteHealth(s, batch.id, e.provider, e.model);
      if (a.entitlement && (a.entitlement.kind === "continuation" || batch.kind === "health")) {
        const prior = s.attempts.find(p => p.id === a.entitlement!.predecessor)?.route;
        if (!prior || prior.provider !== e.provider || prior.model !== e.model || prior.thinkingLevel !== e.thinkingLevel) refuse("ENTITLEMENT_ROUTE_CHANGED");
      }
      a.route = { provider: e.provider, model: e.model, ...(e.thinkingLevel ? { thinkingLevel: e.thinkingLevel } : {}) }; break;
    }
    case "observer_acquiring": { const a = get(e.id); if (a.state !== "preparing") refuse("ACQUISITION_ORDER"); a.ownership = "unknown";
      s.facts.push({ sequence: s.facts.length + 1, kind: "closure", code: "OBSERVER_ACQUISITION_STARTED", attemptId: a.id }); break; }
    case "attach": { const a = get(e.id); if (a.state !== "preparing") refuse("ATTACH_ORDER"); a.state = "observer_attached"; a.ownership = "open"; break; }
    case "authorize": {
      const a = get(e.id); assertBatchAuthority(s, a.batchId); assertPredecessorOutcomes(s, a);
      if (a.consumed || a.state !== "observer_attached" || a.refusal) refuse("DUPLICATE_AUTHORIZATION");
      if (consumedCharge(s) >= s.policy.cap) refuse("CAP_EXHAUSTED");
      if (a.scope && s.attempts.filter(p => p.consumed && p.scope?.id === a.scope!.id).length >= a.scope.cap) refuse("SCOPE_CAP_EXHAUSTED");
      if (a.integrityFailures.length || a.streamIntegrity === "invalid") refuse("ATTEMPT_INTEGRITY");
      const ent = a.entitlement;
      if (ent) {
        const predecessor = s.attempts.find(p => p.id === ent.predecessor);
        if (!predecessor || !closedAttempt(predecessor) || predecessor.role !== a.role || predecessor.operation !== a.operation
          || s.attempts.some(p => p.consumed && p.entitlement?.predecessor === predecessor.id)) refuse("ENTITLEMENT_PREDECESSOR_UNPROVEN_OR_USED");
        if (s.attempts.some(p => p.id !== a.id && p.consumed && p.role === a.role && p.operation === a.operation && !closedAttempt(p))) refuse("ENTITLEMENT_PEER_UNSETTLED");
        const limit = ent.kind === "retry" ? Math.min(ent.limit, s.policy.retries) : Math.min(ent.limit, s.policy.continuations);
        if (!integer(limit) || limit < 1 || s.attempts.filter(p => p.consumed && p.entitlement?.kind === ent.kind
          && (ent.kind === "continuation" || p.entitlement.key === ent.key)).length >= limit) refuse("ENTITLEMENT_EXHAUSTED");
      }
      a.consumed = true; a.model = "pending"; a.state = "authorized";
      s.facts.push({ sequence: s.facts.length + 1, kind: "charge", code: "AUTHORIZATION_CONSUMED", attemptId: a.id }); break;
    }
    case "release": { const a = get(e.id); assertBatchAuthority(s, a.batchId); if (!a.consumed || a.releaseClaimed || a.state !== "authorized" || a.streamIntegrity === "invalid" || a.integrityFailures.length) refuse("DUPLICATE_RELEASE"); a.releaseClaimed = true; a.creation = "released_unknown";
      s.facts.push({ sequence: s.facts.length + 1, kind: "creation", code: "CONFIGURATION_RELEASE_CLAIMED", attemptId: a.id }); break; }
    case "observe": {
      const a = get(e.id), tree = clone(e.tree);
      if (tree.launchId !== a.id || a.resultFile && tree.phaseId !== a.resultFile) refuse("OBSERVATION_BINDING");
      const sticky = tree.unknown.filter(reason => reason !== "native_accounting_pending");
      a.integrityFailures = [...new Set([...a.integrityFailures, ...sticky])];
      if (a.tree?.rootPid && (a.tree.rootPid !== tree.rootPid || a.tree.rootBorn !== tree.rootBorn)) a.integrityFailures.push("root_identity_changed");
      if (!a.tree?.rootPid && tree.rootPid > 0) s.facts.push({ sequence: s.facts.length + 1, kind: "creation", code: "ROOT_OBSERVED", attemptId: a.id, detail: { pid: tree.rootPid, born: tree.rootBorn } });
      a.tree = tree;
      const p = tree.nativeJob;
      a.observerEnded = p?.observerEnded === true;
      if (tree.rootPid > 0) {
        if (!a.consumed || !a.releaseClaimed) refuse("UNAUTHORIZED_CREATION");
        a.creation = "root_observed";
        if (["authorized", "observer_attached"].includes(a.state)) a.state = "started";
        a.ownership = tree.status === "clean" && !tree.unknown.length && !a.integrityFailures.length && p?.empty && p.rootClosed && p.observerEnded ? "clean" : tree.unknown.length || a.integrityFailures.length ? "unknown" : "open";
      } else a.ownership = !a.consumed && a.observerEnded && !tree.unknown.length ? "observer_only" : "unknown";
      if (a.state === "settled" && a.ownership !== "clean") a.state = "uncertain";
      break;
    }
    case "fact": s.facts.push({ ...clone(e.fact), sequence: s.facts.length + 1 }); break;
    case "stream": { const a = get(e.id);
      if (e.complete && (!a.consumed || !a.releaseClaimed || a.streamIntegrity === "invalid")) refuse("STREAM_COMPLETION_UNPROVEN");
      a.streamIntegrity = e.complete ? "complete" : "invalid";
      if (!e.complete && a.state === "settled") a.state = "uncertain";
      break;
    }
    case "model": { const a = get(e.id); if (["settled", "refused"].includes(a.state) && a.transportDrained) refuse("MODEL_AFTER_SETTLEMENT"); if ((!a.consumed || !a.releaseClaimed) && e.outcome !== "not_dispatched") refuse("UNCREATED_MODEL"); a.model = e.outcome; if (a.state === "started") a.state = "settling"; break; }
    case "settle": {
      const a = get(e.id); if (["settled", "refused"].includes(a.state) && a.transportDrained) refuse("DUPLICATE_SETTLEMENT"); a.transportDrained = e.transportDrained; a.cleanupComplete = e.cleanupComplete;
      const closed = a.ownership === "clean" && a.observerEnded && !a.integrityFailures.length && a.streamIntegrity === "complete" || !a.consumed && (a.ownership === "no_adapter" || a.ownership === "observer_only");
      a.state = closed && a.streamIntegrity !== "invalid" && e.transportDrained && e.cleanupComplete ? a.consumed ? "settled" : "refused" : "uncertain";
      break;
    }
    case "refuse": { const a = get(e.id); a.refusal ??= e.code; if (a.creation === "not_requested") a.model = "not_dispatched"; else if (a.model === "pending") a.model = "unknown"; a.state = a.consumed ? a.state === "settled" ? "settled" : "uncertain" : "refused"; break; }
    case "seal": { const b = s.batches.find(b => b.id === e.id) ?? refuse("MISSING_BATCH"); b.sealed = true; break; }
    case "health": {
      const batches = s.batches.filter(b => b.kind === "health");
      const ok = e.accept && s.health.state !== "refused" && !s.stopped && batches.length > 0 && batches.every(b => b.sealed && b.members.length > 0
        && b.members.every(id => cleanAttempt(get(id))) && [...new Set(b.members.map(id => get(id).operation))].every(operation => {
          const last = b.members.map(get).filter(a => a.operation === operation).at(-1)!;
          return last.model === "success" && !last.refusal;
        }));
      s.health = { state: ok ? "accepted" : "refused", batches: batches.map(b => b.id), deadline: e.deadline }; break;
    }
    case "stop": s.stopped ??= e.code; break;
    case "cap": if (!s.policy.automaticCeiling || !integer(e.cap) || e.cap < s.policy.cap || e.cap > 200) refuse("CAP_CHANGED"); s.policy.cap = e.cap; break;
  }
  s.revision++;
  assertAdmissionSnapshot(s);
  return s;
}
export interface AdmissionContext { readonly store: RunAdmissionStore; readonly batchId: string; readonly role?: string; readonly operation?: string; readonly entitlement?: AttemptRecord["entitlement"]; readonly deadline?: number; readonly admissionDeadline?: number; readonly scope?: AttemptRecord["scope"] }
export interface AdmissionRouteRequest { readonly operation: string; readonly roles: readonly string[]; readonly provider?: string; readonly model?: string }
export interface LaunchOutcome { readonly primaryCause?: AdmissionFact; readonly laterCauses: readonly AdmissionFact[]; readonly routeRequests: readonly AdmissionRouteRequest[]; readonly limits: Readonly<{ cap: number; retries: number; continuations: number }>; readonly accountingKnowledge: "current" | "unknown"; readonly runId: string; readonly revision: number; readonly consumed: number; readonly observedStarts: number; readonly attempts: readonly AttemptRecord[]; readonly facts: readonly AdmissionFact[]; readonly health: AdmissionSnapshot["health"]; readonly durableRetention: "available" | "unavailable"; readonly stopped?: string }
function freeze<T>(value: T): T { if (value && typeof value === "object") { Object.freeze(value); for (const x of Object.values(value)) freeze(x); } return value; }
/** Invocation identity is transport plumbing, never admission authority. It
 * retains the actual owner even when a workflow returns no details or throws. */
export interface AdmissionInvocation { owner?: RunAdmissionStore }
const invocation = new AsyncLocalStorage<AdmissionInvocation>();
export function withAdmissionInvocation<T>(operation: (scope: AdmissionInvocation) => Promise<T>): Promise<T> {
  const scope: AdmissionInvocation = {}; return invocation.run(scope, () => operation(scope));
}
function bindInvocation(store: RunAdmissionStore): RunAdmissionStore {
  const scope = invocation.getStore();
  if (scope) { if (scope.owner && scope.owner !== store) refuse("INVOCATION_OWNER_CHANGED"); scope.owner = store; }
  return store;
}
const stores = new Map<string, RunAdmissionStore>();
const attemptStores = new Map<string, RunAdmissionStore>();
export class RunAdmissionStore {
  readonly file: string;
  private uncertain?: AdmissionSnapshot;
  private durable = true;
  private expected: string;
  private last: AdmissionSnapshot;
  private constructor(readonly directory: string, readonly runId: string, readonly owner: string, readonly binding: string, snapshot: AdmissionSnapshot, bytes: string) { this.file = path.join(directory, "admission.json"); this.expected = bytes; this.last = clone(snapshot); }
  static createFresh(directory: string, runId: string, policy: AdmissionPolicy): RunAdmissionStore {
    if (!path.isAbsolute(directory) || !runId || !integer(policy.cap) || policy.cap < 1 || policy.cap > 200) refuse("INVALID_FRESH_RUN");
    // Explicit fresh admission is the only creator. Existing run directories,
    // even empty ones, are not retrospectively converted into a fresh run.
    directory = physicalDirectory(directory, false);
    const snapshot: AdmissionSnapshot = { schemaVersion: 1, revision: 0, runId, owner: ADMISSION_OWNER, policy: clone(policy), attempts: [], batches: [], facts: [], health: { state: policy.healthRequired ? "pending" : "disabled", batches: [] } };
    assertAdmissionSnapshot(snapshot);
    const bytes = JSON.stringify(snapshot);
    const file = path.join(directory, "admission.json");
    observeHostPublication([file], () => {
      fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
      const fd = fs.openSync(file, "wx", 0o600);
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    });
    const store = new RunAdmissionStore(directory, runId, ADMISSION_OWNER, policy.binding, snapshot, bytes);
    stores.set(directoryKey(directory), store); return bindInvocation(store);
  }
  static inspectAttempt(id: string): AttemptRecord & { logicalComplete: boolean } {
    const store = attemptStores.get(id) ?? refuse("ATTEMPT_REFERENCE_UNBOUND");
    const snapshot = store.read();
    if (snapshot.stopped) refuse("ATTEMPT_AUTHORITY_STOPPED");
    const attempt = snapshot.attempts.find(a => a.id === id) ?? refuse("ATTEMPT_REFERENCE_UNBOUND");
    return { ...clone(attempt), logicalComplete: attempt.model === "success" && !attempt.refusal
      && !snapshot.facts.some(f => f.attemptId === id && f.code === "EXECUTOR_HANDOFF_PENDING") };
  }
  bindInvocation(): void { bindInvocation(this); }
  static retainedOutcome(directory: string): LaunchOutcome | undefined { return stores.get(directoryKey(directory))?.outcome(); }
  static inspectOutcome(directory: string): LaunchOutcome {
    const retained = stores.get(directoryKey(directory));
    if (retained) return retained.outcome();
    const snapshot = this.inspect(directory);
    return projectAdmissionOutcome(snapshot, "available");
  }
  static inspect(directory: string): AdmissionSnapshot {
    const own = stores.get(directoryKey(directory));
    if (own) return own.read();
    const value: unknown = JSON.parse(fs.readFileSync(path.join(directory, "admission.json"), "utf8"));
    assertAdmissionSnapshot(value); return value;
  }
  static open(directory: string, runId: string, binding?: string): RunAdmissionStore {
    directory = physicalDirectory(directory, true);
    const cached = stores.get(directoryKey(directory));
    if (cached) { const current = cached.read(); if (current.runId !== runId || binding !== undefined && current.policy.binding !== binding) refuse("OWNER_POLICY_CHANGED"); return cached; }
    const bytes = fs.readFileSync(path.join(directory, "admission.json"), "utf8"), s: unknown = JSON.parse(bytes);
    assertAdmissionSnapshot(s);
    if (s.runId !== runId || s.owner !== ADMISSION_OWNER || binding !== undefined && s.policy.binding !== binding) refuse("OWNER_POLICY_CHANGED");
    const store = new RunAdmissionStore(directory, runId, s.owner, s.policy.binding, s, bytes); stores.set(directoryKey(directory), store); for (const a of s.attempts) attemptStores.set(a.id, store); return store;
  }
  read(): AdmissionSnapshot {
    if (!this.durable && this.uncertain) return clone(this.uncertain);
    try {
      physicalDirectory(this.directory, true);
      const bytes = fs.readFileSync(this.file, "utf8"), s: unknown = JSON.parse(bytes); assertAdmissionSnapshot(s);
      if (s.runId !== this.runId || s.owner !== this.owner || s.policy.binding !== this.binding || bytes !== this.expected) refuse("AUTHORITY_CHANGED");
      this.last = clone(s); return s;
    } catch (error) {
      this.durable = false; this.uncertain = clone(this.last); this.uncertain.stopped = "AUTHORITY_UNAVAILABLE";
      throw error;
    }
  }

  transact(event: AdmissionEvent): AdmissionSnapshot {
    const tmp = this.file + "." + randomUUID() + ".tmp";
    // Literal endpoints only; never wrap awaited worker execution or exempt a
    // directory. Include transient lock/temp membership in the host chain.
    return observeHostPublication([this.file, this.file + ".lock", tmp], () => this.transactUnobserved(event, tmp));
  }
  private transactUnobserved(event: AdmissionEvent, tmp: string): AdmissionSnapshot {
    if (!this.durable) {
      // Observation survives a failed device. No path grants admission again.
      if (["batch", "prepare", "authorize", "release", "health", "cap"].includes(event.type)) refuse("DURABLE_RETENTION_UNAVAILABLE");
      this.uncertain = reduceAdmission(this.uncertain!, event); return clone(this.uncertain);
    }
    let fd: number;
    try { fd = fs.openSync(this.file + ".lock", "wx", 0o600); }
    catch (error) {
      this.durable = false; this.uncertain = clone(this.last); this.uncertain.stopped = "EXCLUSIVE_LOCK_UNAVAILABLE";
      if (["batch", "prepare", "authorize", "release", "health", "cap"].includes(event.type)) throw error;
      this.uncertain = reduceAdmission(this.uncertain, event); return clone(this.uncertain);
    }
    let next: AdmissionSnapshot | undefined;
    try {
      let current: AdmissionSnapshot;
      try { current = this.read(); }
      catch (error) {
        if (["batch", "prepare", "authorize", "release", "health", "cap"].includes(event.type)) throw error;
        this.uncertain = reduceAdmission(this.uncertain ?? this.last, event); return clone(this.uncertain);
      }
      next = reduceAdmission(current, event);
      const bytes = JSON.stringify(next);
      try {
        const out = fs.openSync(tmp, "wx", 0o600);
        try { fs.writeFileSync(out, bytes); fs.fsyncSync(out); } finally { fs.closeSync(out); }
        fs.renameSync(tmp, this.file); this.expected = bytes; this.last = clone(next);
      } catch (cause) {
        // Preserve the consumed record even when commit acknowledgement is lost.
        this.durable = false; next.stopped = "DURABLE_RETENTION_UNAVAILABLE"; this.uncertain = next;
        if (["batch", "prepare", "authorize", "release", "health", "cap"].includes(event.type)) throw new Error("RUN_ADMISSION_DURABLE_RETENTION_UNAVAILABLE", { cause });
        return clone(next);
      }
      return next;
    } finally {
      fs.closeSync(fd);
      try { fs.unlinkSync(this.file + ".lock"); }
      catch (error) { this.durable = false; this.uncertain = clone(next ?? this.last); this.uncertain.stopped = "LOCK_RELEASE_UNCERTAIN"; throw error; }
    }
  }
  batch(kind: AdmissionBatch["kind"], predecessors: string[] = []): AdmissionContext {
    const id = randomUUID(); this.transact({ type: "batch", batch: { id, kind, predecessors: [...predecessors], members: [], sealed: false } });
    return Object.freeze({ store: this, batchId: id });
  }
  private workContext(snapshot: AdmissionSnapshot, id: string): AdmissionContext {
    // Startup admission ends at consumed product authorization, not at a
    // batch-name change. Already preparing peers retain their original bound;
    // a later same-role continuation is product work, even in the same batch.
    const initial = snapshot.health.state === "accepted" && !snapshot.attempts.some(a => a.consumed
      && snapshot.batches.some(b => b.id === a.batchId && b.kind === "work"));
    return Object.freeze({ store: this, batchId: id,
      ...(initial && snapshot.health.deadline !== undefined ? { admissionDeadline: snapshot.health.deadline } : {}) });
  }
  workBatch(key: string): AdmissionContext {
    const id = "work-" + createHash("sha256").update(key).digest("hex");
    const snapshot = this.read(), existing = snapshot.batches.find(b => b.id === id);
    if (existing) { this.assert({ store: this, batchId: id }); return this.workContext(snapshot, id); }
    const predecessors: string[] = [];
    for (const b of snapshot.batches) {
      if (!b.members.length) continue;
      if (!b.sealed) {
        if (b.members.some(id => { const a = snapshot.attempts.find(a => a.id === id); return !a || !closedAttempt(a); })) refuse("PREDECESSOR_UNSETTLED");
        this.transact({ type: "seal", id: b.id });
      }
      predecessors.push(b.id);
    }
    this.transact({ type: "batch", batch: { id, kind: "work", predecessors, members: [], sealed: false } });
    return this.workContext(snapshot, id);
  }
  prepare(context: AdmissionContext, input: { role: string; operation: string; resultFile?: string; logFile?: string; id?: string }): AttemptRecord {
    if (context.store !== this) refuse("CONTEXT_CHANGED");
    const role = context.role ?? input.role, operation = context.operation ?? input.operation;
    const previous = context.entitlement ? this.read().attempts.filter(a => a.role === role && a.operation === operation && closedAttempt(a)).at(-1) : undefined;
    if (context.entitlement && !previous) refuse("ENTITLEMENT_PREDECESSOR_REQUIRED");
    const a: AttemptRecord = { id: input.id ?? randomUUID(), batchId: context.batchId, role: context.role ?? input.role, operation: context.operation ?? input.operation,
      state: "preparing", consumed: false, streamIntegrity: "pending", releaseClaimed: false, creation: "not_requested", model: "not_dispatched", ownership: "no_adapter", observerEnded: false,
      transportDrained: false, cleanupComplete: false, integrityFailures: [], ...(context.scope ? { scope: clone(context.scope) } : {}), ...(context.entitlement ? { entitlement: { ...clone(context.entitlement), predecessor: context.entitlement.predecessor ?? previous!.id } } : {}),
      ...(context.deadline === undefined ? {} : { deadline: context.deadline }),
      ...(context.admissionDeadline === undefined ? {} : { admissionDeadline: context.admissionDeadline }), ...(input.resultFile ? { resultFile: input.resultFile } : {}), ...(input.logFile ? { logFile: input.logFile } : {}) };
    this.transact({ type: "prepare", attempt: a }); attemptStores.set(a.id, this); return clone(a);
  }
  assert(context: AdmissionContext): void { if (context.store !== this) refuse("CONTEXT_CHANGED"); assertBatchAuthority(this.read(), context.batchId); }
  assertRoute(context: AdmissionContext, provider: string, model: string): void {
    if (context.store !== this) refuse("CONTEXT_CHANGED");
    // This is discovery validation for an already registered preparing peer,
    // not new admission. Final preparation/release still assert all authority.
    assertRouteHealth(this.read(), context.batchId, provider, model);
  }
  /** Called only by the lifecycle owner, synchronously inside native hello.
   * A committed release claim precedes configuration; postcommit cancellation
   * consumes capacity but cannot release configuration or pretend it started. */
  authorize(context: AdmissionContext, id: string, validate: () => void, release: () => void, signal?: AbortSignal): void {
    const check = () => { this.assert(context);
      const attempt = this.read().attempts.find(a => a.id === id);
      if (!attempt || attempt.batchId !== context.batchId || attempt.deadline !== context.deadline || attempt.admissionDeadline !== context.admissionDeadline) refuse("ATTEMPT_CONTEXT_CHANGED");
      if (signal?.aborted) refuse("CANCELLED");
      if ([context.deadline, context.admissionDeadline].some(bound => bound !== undefined && Date.now() >= bound)) refuse("HEALTH_EXPIRED"); };
    check(); validate(); check();
    this.transact({ type: "authorize", id });
    check(); this.transact({ type: "release", id }); check(); release();
  }
  fact(kind: AdmissionFact["kind"], code: string, attemptId?: string, detail?: unknown): void { this.transact({ type: "fact", fact: { kind, code, ...(attemptId ? { attemptId } : {}), ...(detail === undefined ? {} : { detail: clone(detail) }) } }); }
  outcome(): LaunchOutcome {
    let s: AdmissionSnapshot;
    try { s = this.read(); } catch { s = this.uncertain ?? this.last; }
    return projectAdmissionOutcome(s, this.durable ? "available" : "unavailable");
  }
}
/** Deterministic immutable public/durable projection of the one snapshot. */
export function projectAdmissionOutcome(s: AdmissionSnapshot, durableRetention: LaunchOutcome["durableRetention"]): LaunchOutcome {
    const failures = s.facts.filter(f => f.kind === "provider" || f.kind === "refusal" || f.kind === "host" && !["STDERR_OBSERVED", "HEALTH_ROUTE_REQUESTED", "HEALTH_EFFECTIVE_BOUNDS", "HEALTH_PREPARATION_STARTED", "HEALTH_PREPARATION_FINISHED", "HEALTH_ACQUISITION_STARTED", "HEALTH_ACQUISITION_FINISHED"].includes(f.code));
    const routeRequests = s.facts.filter(f => f.kind === "host" && f.code === "HEALTH_ROUTE_REQUESTED").map(f => clone(f.detail) as AdmissionRouteRequest);
    return freeze({ ...(failures[0] ? { primaryCause: clone(failures[0]) } : {}), laterCauses: clone(failures.slice(1)), routeRequests, limits: { cap: s.policy.cap, retries: s.policy.retries, continuations: s.policy.continuations }, accountingKnowledge: durableRetention === "unavailable" || s.stopped ? "unknown" : "current", runId: s.runId, revision: s.revision, consumed: consumedCharge(s), observedStarts: observedStarts(s), attempts: clone(s.attempts), facts: clone(s.facts), health: clone(s.health), durableRetention: durableRetention, ...(s.stopped ? { stopped: s.stopped } : {}) });
}
export function policyForRun(params: { maxSubagents: number; maxSubagentsExplicit?: boolean; maxRetries?: number; preflight?: boolean; workerExecutionConstraints?: unknown; task?: string }): AdmissionPolicy {
  return { cap: params.maxSubagents, automaticCeiling: params.maxSubagentsExplicit === false, retries: Math.max(0, Math.min(200, Math.trunc(params.maxRetries ?? 0))), continuations: 7, healthRequired: params.preflight !== false,
    binding: createHash("sha256").update(JSON.stringify(params)).digest("hex") };
}
export function inspectRunAccounting(directory: string): { consumed?: number; observedStarts?: number; authority: "current" | "inspection_only" | "unknown" } {
  try { const s = RunAdmissionStore.inspect(directory); return { ...(consumedCharge(s) > 0 || s.owner === ADMISSION_OWNER ? { consumed: consumedCharge(s) } : {}), observedStarts: observedStarts(s), authority: s.stopped ? "unknown" : s.owner === ADMISSION_OWNER ? "current" : "inspection_only" }; }
  catch { const retained = RunAdmissionStore.retainedOutcome(directory);
    if (retained) { const legacy = readLegacyAdmission(directory); return { consumed: Math.max(retained.consumed, legacy.knownCharges ?? 0), observedStarts: retained.observedStarts, authority: "unknown" }; }
    const legacy = readLegacyAdmission(directory); return { ...(legacy.knownCharges === undefined ? {} : { consumed: legacy.knownCharges }), authority: "unknown" }; }
}
