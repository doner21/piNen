/** Startup is an explicit bounded batch, not an exception-dependent fence. */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSubagent, type AgentProfile, projectLaunchHostFailure } from "./worker-launch";
import { cleanAttempt, resourceClosed, type AdmissionContext, type AttemptRecord, type LaunchOutcome } from "./run-admission";
import { formatProviderError, type ProviderHealthError } from "./judgment";
const startupTiming = createRequire(import.meta.url)("./startup-timing.cjs");
export interface PreflightRoute { roles: string[]; provider?: string; model?: string; providerIsPiDefault?: boolean; modelIsPiDefault?: boolean }
/** Discovery uses the same override/profile/inheritance precedence as launch.
 * Canonical CLI model resolution still happens in the real health lifecycle. */
export function discoverHealthRoutes(requests: ReadonlyArray<{ role: string; agentName: string; modelOverride?: { provider?: string; model?: string }; inheritedModel?: { provider?: string; model?: string } }>,
  agents: Map<string, AgentProfile>, inheritedModel?: { provider?: string; model?: string }): PreflightRoute[] {
  return requests.map(request => {
    const profile = agents.get(request.agentName);
    const override = request.modelOverride;
    return { roles: [request.role], provider: override?.provider ?? profile?.provider ?? request.inheritedModel?.provider ?? inheritedModel?.provider,
      model: override?.model ?? profile?.model ?? request.inheritedModel?.model ?? inheritedModel?.model,
      providerIsPiDefault: override?.provider === undefined && profile?.providerIsPiDefault === true,
      modelIsPiDefault: override?.model === undefined && profile?.modelIsPiDefault === true };
  });
}
/** Local monotonic preparation-through-return observation, never admission authority.
 * A success can survive a later peer/publication refusal; it is NOT full health PASS.
 * Unadmitted routes did not start and have no elapsed observation. */
export type HealthRouteTiming = Readonly<{ operation: string; allowanceMs: number } & (
  { status: "success" | "prefix"; elapsedMs: number } | { status: "unadmitted"; elapsedMs?: never }
)>;
export interface PreflightResult extends PreflightRoute {
  ok: boolean; attempts: number; attemptIds: string[]; durationMs: number;
  /** Unlike durationMs (summarized after pair join), excludes peer waiting. */
  routeTiming: HealthRouteTiming;
  modelOutcome: "success" | "failed" | "not_dispatched" | "unknown";
  dispatchState: "dispatched" | "not_dispatched" | "unknown";
  cleanup: { status: "clean" | "survivors" | "unknown" };
  error?: ProviderHealthError;
  modelError?: ProviderHealthError;
  outcome: LaunchOutcome;
}
export class StartupHealthRefusal extends Error {
  constructor(readonly outcome: LaunchOutcome, readonly routes: readonly PreflightResult[]) {
    super("STARTUP_HEALTH_REFUSED: inspect ordered model/provider/HOST and closure facts; no successor authorized.");
    this.name = "StartupHealthRefusal";
    this.routes = Object.freeze(routes.map(route => Object.freeze({ ...route, ok: false, outcome,
      ...(route.error ? {} : { error: { type: "unknown" as const, message: "HOST STARTUP REFUSED", provider: route.provider, model: route.model } }) })));
  }
}
/** Display only: identified provider timeout plus an observed failed model
 * response, not a HOST deadline or child creation alone, supports "slow".
 * Keep the original diagnostics, route observations and ordered facts intact. */
export function formatStartupHealthRefusal(refusal: StartupHealthRefusal): string {
  const lines = ["STARTUP HEALTH REFUSED: health not established; no successor authorized."];
  for (const route of refusal.routes) {
    const diagnostic = route.modelError ?? route.error;
    const observedSlow = route.dispatchState === "dispatched" && route.modelOutcome === "failed"
      && route.modelError?.type === "timeout";
    const message = observedSlow ? "slow to answer; health not established"
      : diagnostic?.type === "timeout" ? "timeout observation; model response not established"
      : diagnostic ? formatProviderError(diagnostic) : "HOST startup refusal";
    lines.push(`${route.provider ?? "default"}/${route.model ?? "default"}: ${route.dispatchState === "not_dispatched" ? "HOST/pre-dispatch refusal; " : ""}${message}; dispatch=${route.dispatchState}; model=${route.modelOutcome}; closure=${route.cleanup.status}.`);
  }
  const hostExpiry = refusal.outcome.facts.filter(f => f.kind === "host"
    && /^(?:HEALTH_PING_EXPIRED(?:_DRAINING)?|STARTUP_EXPIRED_BEFORE_ADMISSION|STARTUP_PUBLICATION_EXPIRED)$/.test(f.code));
  for (const fact of hostExpiry) lines.push(`HOST expiry: ${fact.code}; not a model diagnosis.`);
  return lines.join("\n");
}
export interface StartupHealthOptions {
  admission: AdmissionContext; cwd: string; allowLocalModel: boolean; signal?: AbortSignal;
  onProgress?: (text: string) => void; timeoutMs?: number; totalTimeoutMs?: number;
  absoluteDeadline?: number; maxRetries?: number; waitForSettlement?: boolean;
  /** Health-only rehearsal additionally requires the real tool-free response. */
  requirePong?: boolean;
}
export async function preflightProviderHealth(routes: PreflightRoute[], options: StartupHealthOptions): Promise<PreflightResult[]> {
  if (!options.admission) throw new Error("RUN_ADMISSION_CONTEXT_REQUIRED");
  const store = options.admission.store;
  const unique = new Map<string, PreflightRoute>();
  for (const route of routes) {
    const key = JSON.stringify([route.provider, route.model, route.providerIsPiDefault === true, route.modelIsPiDefault === true]);
    const existing = unique.get(key);
    if (existing) existing.roles = [...new Set([...existing.roles, ...route.roles])];
    else unique.set(key, { ...route, roles: [...route.roles] });
  }
  const ordered = [...unique.values()];
  const timeout = Math.max(1, Math.trunc(options.timeoutMs ?? 88_000));
  const deadline = options.absoluteDeadline ?? Date.now() + Math.max(1, Math.trunc(options.totalTimeoutMs ?? 300_000));
  const maxRetries = Math.min(1, Math.max(0, Math.trunc(options.maxRetries ?? store.read().policy.retries)));
  const results: PreflightResult[] = [];
  const routeTimings = new Map<string, HealthRouteTiming>();
  const routeOperations = ordered.map(() => randomUUID());
  ordered.forEach((route, index) => store.fact("host", "HEALTH_ROUTE_REQUESTED", undefined, { operation: routeOperations[index], roles: route.roles, provider: route.provider, model: route.model }));
  if (options.signal?.aborted) store.fact("host", "STARTUP_CANCELLED_BEFORE_ADMISSION");
  else if (Date.now() >= deadline) store.fact("host", "STARTUP_EXPIRED_BEFORE_ADMISSION");
  let deliveryFailure = false;
  const report = (text: string) => {
    try { options.onProgress?.(text); }
    catch (error) { deliveryFailure = true; store.fact("host", "HEALTH_PROGRESS_DELIVERY_FAILED", undefined, projectLaunchHostFailure(error)); store.transact({ type: "stop", code: "HEALTH_PROGRESS_DELIVERY_FAILED" }); }
  };
  let predecessors: string[] = [];
  const agents = new Map<string, AgentProfile>([["preflight", { name: "preflight", description: "Provider health ping", tools: [] }]]);
  const refused = () => options.signal?.aborted || Date.now() >= deadline || deliveryFailure || !!store.read().stopped;
  const summarize = (route: PreflightRoute, operation: string, start: number): PreflightResult => {
    const outcome = store.outcome(), attempts = outcome.attempts.filter(a => a.operation === operation), last = attempts.at(-1);
    const provider = [...outcome.facts].reverse().find(f => attempts.some(a => a.id === f.attemptId) && f.kind === "provider" && f.code === "PROVIDER_DIAGNOSTIC")?.detail as ProviderHealthError | undefined;
    const clean = last !== undefined && cleanAttempt(last);
    const ok = clean && last.model === "success" && !last.refusal && !outcome.stopped && !refused();
    const error: ProviderHealthError | undefined = ok ? undefined : last?.creation === "not_requested" || !last
      ? { type: "unknown", message: "NOT DISPATCHED: STARTUP ADMISSION REFUSED", provider: route.provider, model: route.model }
      : provider ?? { type: "cleanup", message: last.model === "success" ? "MODEL SUCCESS; HOST STARTUP REFUSED" : "STARTUP OWNERSHIP/OUTCOME UNPROVEN", provider: route.provider, model: route.model };
    return Object.freeze<PreflightResult>({ ...route, ok, attempts: attempts.filter(a => a.creation === "root_observed").length, attemptIds: attempts.map(a => a.id), durationMs: Date.now() - start,
      routeTiming: routeTimings.get(operation) ?? { operation, allowanceMs: timeout, status: "unadmitted" },
      modelOutcome: last?.model === "success" ? "success" : !last || last.model === "not_dispatched" ? "not_dispatched" : last.model === "failure" ? "failed" : "unknown",
      dispatchState: !last || last.creation === "not_requested" ? "not_dispatched" : last.creation === "root_observed" ? "dispatched" : "unknown",
      cleanup: { status: last && resourceClosed(last) ? "clean" : last?.tree?.status === "survivors" ? "survivors" : last && !last.consumed && ["no_adapter", "observer_only"].includes(last.ownership) && last.cleanupComplete ? "clean" : "unknown" },
      ...(error ? { error } : {}), ...(provider ? { modelError: provider } : {}), outcome });
  };
  for (let offset = 0; offset < ordered.length; offset += 2) {
    if (refused() || results.some(r => !r.ok)) break;
    const supplied = store.read().batches.find(batch => batch.id === options.admission.batchId);
    if (offset === 0 && supplied?.kind === "health" && (supplied.members.length || supplied.sealed)) throw new Error("STARTUP_HEALTH_CONTEXT_REUSED");
    const batch = offset === 0 && supplied?.kind === "health" ? options.admission : store.batch("health", predecessors);
    const pair = ordered.slice(offset, offset + 2);
    // Allocate independent operation identities before either asynchronous prep.
    const operations = routeOperations.slice(offset, offset + pair.length);
    const starts = pair.map(() => Date.now());
    const settled = await Promise.allSettled(pair.map(async (route, index) => {
      const operation = operations[index];
      // Before progress/precreation; monotonic differences stay in this process.
      const routeStart = performance.now();
      let routeSucceeded = false;
      try {
      for (let ordinal = 0; ordinal <= maxRetries; ordinal++) {
        const pingStart = Date.now();
        const pingDeadline = Math.min(deadline, pingStart + timeout);
        const context: AdmissionContext = { ...batch, role: "health", operation, deadline: pingDeadline,
          ...(ordinal ? { entitlement: { kind: "retry", key: operation, limit: maxRetries } as const } : {}) };
        if (refused()) break;
        report(`Preflight ping: checking ${route.provider ?? "default"}/${route.model ?? "default"} (attempt=${ordinal + 1}/${maxRetries + 1}).`);
        if (refused()) break;
        const controller = new AbortController();
        const abort = () => {
          store.fact("host", "HEALTH_PARENT_CANCELLED", undefined, { operation });
          store.transact({ type: "stop", code: "CANCELLED" });
          controller.abort();
        };
        if (options.signal) { if (options.signal.aborted) abort(); else options.signal.addEventListener("abort", abort, { once: true }); }
        // Original ping bound, not a new product deadline. Never kills a tree.
        const timer = setTimeout(() => {
          store.fact("host", "HEALTH_PING_EXPIRED", undefined, { operation });
          controller.abort({ code: "HEALTH_PING_EXPIRED" });
        }, Math.max(0, pingDeadline - Date.now())); timer.unref?.();
        const previousAttempt = store.read().attempts.filter(a => a.operation === operation).at(-1)?.id;
        let returnedAndValidated = false;
        try {
          const pong = await spawnSubagent("preflight", "Reply with the single word: pong", { admission: context, agents, cwd: options.cwd,
            allowLocalModel: options.allowLocalModel, signal: controller.signal, modelOverride: route,
            disableProviderRefusalRetry: true, waitForSettlement: true, phaseMutates: false });
          if (options.requirePong) {
            if (pong.text.trim() !== "pong" || pong.toolTelemetryComplete !== true || !pong.toolCalls
              || pong.toolCalls.total !== 0 || pong.toolCalls.mutating !== 0 || Object.keys(pong.toolCalls.byTool).length !== 0) {
              store.transact({ type: "stop", code: "HEALTH_PONG_REFUSED" }); throw new Error("HEALTH_PONG_REFUSED");
            }
            store.fact("model", "HEALTH_PONG_ACCEPTED", pong.admissionAttemptId, { toolTelemetryComplete: true, totalTools: 0, mutatingTools: 0 });
          }
          returnedAndValidated = true;
        } catch (error) {
          store.fact("host", "HEALTH_ROUTE_REFUSED", undefined, { operation, ...projectLaunchHostFailure(error) });
        } finally {
          clearTimeout(timer); options.signal?.removeEventListener("abort", abort);
        }
        const result = summarize(route, operation, starts[index]);
        routeSucceeded = returnedAndValidated && result.ok && !controller.signal.aborted && Date.now() < pingDeadline;
        const last = store.read().attempts.filter(a => a.operation === operation).at(-1);
        if (last?.creation === "root_observed" && last.id !== previousAttempt && (last.model === "success" || last.model === "failure")) {
          startupTiming.pingFinished(route.provider, route.model, ordinal + 1, routeSucceeded);
        }
        if (result.ok) break;
        // Retry eligibility observes the original identified provider and exact
        // natural closure. HOST prose, partial streams or success never retry.
        const hostExpiry = store.outcome().facts.some(f => f.kind === "host" && f.code === "HEALTH_PING_EXPIRED" && (f.detail as { operation?: string } | undefined)?.operation === operation);
        if (!last || !cleanAttempt(last) || last.model === "success" || !hostExpiry && !["network", "timeout"].includes(result.modelError?.type ?? "") || refused()) break;
      }
      } finally {
        // Snapshot BEFORE Promise.allSettled's pair join, including failed prefixes.
        routeTimings.set(operation, Object.freeze({ operation, allowanceMs: timeout,
          status: routeSucceeded ? "success" : "prefix", elapsedMs: performance.now() - routeStart }));
      }
    }));
    // Never throw while an admitted route still owns descendants/observer/IO.
    for (let i = 0; i < settled.length; i++) {
      if (settled[i].status === "rejected") store.fact("host", "HEALTH_COLLECTION_FAILED", undefined, projectLaunchHostFailure((settled[i] as PromiseRejectedResult).reason));
      results.push(summarize(pair[i], operations[i], starts[i]));
    }
    store.transact({ type: "seal", id: batch.batchId }); predecessors = [batch.batchId];
  }
  for (let index = results.length; index < ordered.length; index++) {
    const route = ordered[index], operation = routeOperations[index];
    store.fact("refusal", "HEALTH_ROUTE_UNADMITTED", undefined, { operation, roles: route.roles, provider: route.provider, model: route.model });
    results.push(summarize(route, operation, Date.now()));
  }
  report(`Preflight: ${results.filter(r => r.ok).length}/${ordered.length} distinct routes completed.`);
  const accept = ordered.length > 0 && results.every(r => r.ok) && !refused();
  try { store.transact({ type: "health", deadline, accept }); }
  catch {
    store.fact("host", "HEALTH_DECISION_RETENTION_UNAVAILABLE");
    store.transact({ type: "stop", code: "DURABLE_RETENTION_UNAVAILABLE" });
    const outcome = store.outcome();
    throw new StartupHealthRefusal(outcome, Object.freeze(results.map(result => Object.freeze({ ...result, outcome }))));
  }
  if (accept && refused()) {
    store.fact("host", "HEALTH_PUBLICATION_EXPIRED");
    store.transact({ type: "health", deadline, accept: false });
  }
  const finalOutcome = store.outcome();
  const finalResults = results.map(result => Object.freeze({ ...result, outcome: finalOutcome }));
  if (!accept || finalOutcome.health.state !== "accepted") throw new StartupHealthRefusal(finalOutcome, Object.freeze(finalResults));
  return finalResults;
}
