import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { createRequire } from "node:module";
const requirePublic = createRequire(import.meta.url);
const producer = requirePublic("./launch.cjs");
const { launchRequest, dryRunRequest, validateLaunchInput, status } = producer;
const { acceptComposition } = requirePublic("../lib/l2-request-binding.cjs");
// Literal entry capability: an older native CJS producer must refuse BEFORE wake.
const COMPOSITION_CONTRACT = "l2-composition-v1";
const PATTERN_CONTRACT = "l2-review-only-v1";
const SMOKE_CONTRACT = "l2-smoke-v1";
const BLIND_CONTRACT = "l2-milestone-blind-v1";
const DIAGNOSIS_CONTRACT = "l2-blind-diagnosis-repair-v1";
const { unobservedRuntime, withFreshness, toolBoundary, resolveRuntime, sameRuntime } = requirePublic("../lib/runtime-freshness.cjs");

// No work is started while the resource loader is discovering the extension.
export default function headlessCoordinator(pi: ExtensionAPI) {
  const parameters = Type.Object({
      action: Type.Union([Type.Literal("launch"), Type.Literal("dry-run"), Type.Literal("status"), Type.Literal("check-in")]),
      level: Type.Optional(Type.Union([Type.Literal(2), Type.Literal(3)])),
      task: Type.Optional(Type.String({ description: "Complete binding owner brief; never copied provider context or private inputs." })),
      pattern: Type.Optional(Type.String({ description: "Level 2 blind-diagnosis-repair-v1: fixed Astra HIGH diagnosis, Sol HIGH repair, fresh Astra HIGH review; or milestone-blind-v1, review-only-v1, smoke-v1 reviewer-only. Omit requestedHelpers and plan." })),
      diagnosisRepair: Type.Optional(Type.Object({
        schemaVersion: Type.Literal(1), diagnosisId: Type.String(), ownerBriefSha256: Type.String(), symptom: Type.String(),
        criteria: Type.Array(Type.Object({ id: Type.String(), text: Type.String(), artifactIds: Type.Array(Type.String()), testArtifactId: Type.Optional(Type.String()) })),
        artifacts: Type.Array(Type.Object({ id: Type.String(), path: Type.String(), bytes: Type.Number(), sha256: Type.String() })),
      })),
      blindReview: Type.Optional(Type.Object({
        schemaVersion: Type.Literal(1), milestoneId: Type.String(), ownerBriefSha256: Type.String(),
        criteria: Type.Array(Type.Object({ id: Type.String(), text: Type.String(), artifactIds: Type.Array(Type.String()), testArtifactId: Type.Optional(Type.String()) })),
        artifacts: Type.Array(Type.Object({ id: Type.String(), path: Type.String(), bytes: Type.Number(), sha256: Type.String() })),
      })),
      smokeChecks: Type.Optional(Type.Array(Type.String({ description: "Exact code-owned name; initially only review-only-contract. No commands or paths." }))),
      reviewChecks: Type.Optional(Type.Array(Type.Object({
        id: Type.String(), requirement: Type.String(), references: Type.Array(Type.String()), test: Type.Optional(Type.String()),
      }))),
      requestedHelpers: Type.Optional(Type.Array(Type.Object({
        agent: Type.Union([Type.Literal("planner"), Type.Literal("coder"), Type.Literal("reviewer")]),
        provider: Type.Literal("openai-codex"), model: Type.String(), thinkingLevel: Type.Literal("high"),
      }), { description: "L2 immutable ordered routes. Sole diagnosis: [planner/Astra/HIGH]. PEV: [planner/Astra, coder/Sol, reviewer/Astra] or [coder/Sol, reviewer/Astra], all openai-codex/HIGH. Omitted means full PEV; prose never selects roles. Only explicit [coder/Sol, reviewer/Astra] plus plan at level 2 executes a supplied plan without a planner." })),
      cwd: Type.Optional(Type.String()),
      writeSet: Type.Optional(Type.Array(Type.String())),
      evidenceRoots: Type.Optional(Type.Array(Type.String())),
      plan: Type.Optional(Type.String({ description: "Raw plan JSON. Executed only at level 2 with explicit exact [coder/Sol HIGH, reviewer/Astra HIGH]: one coherent coder task, validated again during preparation and appended to the unchanged owner brief for both roles. Other compositions/levels remain setup validation only; no retry/fix loop. Future generated content is deferred." })),
      fixtureWrites: Type.Optional(Type.Array(Type.String({ description: "Declared workspace fixture effects; must fit writeSet." }))),
      testWrites: Type.Optional(Type.Array(Type.String({ description: "Declared workspace test effects; must fit writeSet." }))),
      sourceRoot: Type.Optional(Type.String({ description: "Public live source checkout; defaults to the live install." })),
      launchId: Type.Optional(Type.String()),
      runDir: Type.Optional(Type.String()),
    });
  // Authority starts at supported pre-validation dispatch capture, not at the
  // provider: earlier message/start handlers and a replaced host are not sandboxed.
  type Admission = { id: string; state: "pending" | "admitted" | "consumed" | "closed" | "ambiguous";
    raw?: any; snapshot?: any; intent?: any; cwd?: string; owner?: string };
  let active = true, exhausted = false;
  const admissions = new Map<string, Admission>();
  const rawOccurrences = new WeakMap<object, Admission>();
  const validatedOccurrences = new WeakMap<object, Admission>();
  const refuse = () => new Error("HEADLESS_COORDINATOR_REFUSED");
  const release = (r: Admission) => { r.raw = r.snapshot = r.intent = r.cwd = r.owner = undefined; };
  const invalidate = (r: Admission) => { r.state = "ambiguous"; release(r); };
  const detached = (value: any): any => {
    const copy = structuredClone(value);
    const freeze = (v: any): any => {
      if (v && typeof v === "object") { Object.values(v).forEach(freeze); Object.freeze(v); }
      return v;
    };
    return freeze(copy);
  };
  const assertProducer = (pattern?: string) => {
    if (producer.compositionContract !== COMPOSITION_CONTRACT
      || pattern === 'smoke-v1' && producer.smokeContract !== SMOKE_CONTRACT
      || pattern === 'milestone-blind-v1' && producer.blindContract !== BLIND_CONTRACT
      || pattern === 'blind-diagnosis-repair-v1' && producer.diagnosisContract !== DIAGNOSIS_CONTRACT
      || pattern !== undefined && !['smoke-v1', 'milestone-blind-v1', 'blind-diagnosis-repair-v1'].includes(pattern) && producer.patternContract !== PATTERN_CONTRACT) throw refuse();
  };
  const matches = (r: Admission, params: any) => isDeepStrictEqual(params, r.snapshot);
  const contextMatches = (r: Admission, ctx: ExtensionContext) => r.cwd === ctx.cwd && r.owner === ctx.sessionManager.getSessionFile();
  pi.on("tool_execution_start", (event, ctx) => {
    if (event.toolName !== "headless_coordinator" || !active) return;
    const previous = admissions.get(event.toolCallId);
    const raw = event.args;
    const reused = raw && typeof raw === "object" ? rawOccurrences.get(raw) : undefined;
    if (previous) invalidate(previous);
    if (reused) invalidate(reused);
    // Never evict duplicate/consumed fences. Exhaustion refuses this generation.
    if (admissions.size >= 65536) exhausted = true;
    if (exhausted) return;
    const r: Admission = previous || { id: event.toolCallId, state: "pending" };
    admissions.set(event.toolCallId, r);
    if (raw && typeof raw === "object") rawOccurrences.set(raw, r);
    if (previous || reused || typeof event.toolCallId !== "string" || !event.toolCallId || !raw || typeof raw !== "object" || Array.isArray(raw)) { invalidate(r); return; }
    try {
      // SDK calls are public data objects. Refuse hidden/accessor own fields
      // rather than losing their supplied/omitted provenance in structuredClone.
      if (Reflect.ownKeys(raw).some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(raw, key);
        return typeof key !== "string" || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value");
      })) throw refuse();
      r.raw = detached(raw);
      r.cwd = ctx.cwd; r.owner = ctx.sessionManager.getSessionFile();
    } catch { invalidate(r); }
  });
  const complete = (id: string) => {
    const r = admissions.get(id);
    if (r) { if (r.state !== "ambiguous") r.state = "closed"; release(r); }
  };
  pi.on("tool_execution_end", event => { if (event.toolName === "headless_coordinator") complete(event.toolCallId); });
  pi.on("message_end", event => { if (event.message.role === "toolResult" && event.message.toolName === "headless_coordinator") complete(event.message.toolCallId); });
  pi.on("agent_end", () => { for (const r of admissions.values()) complete(r.id); });
  pi.on("session_shutdown", () => { active = false; for (const r of admissions.values()) { invalidate(r); } });
  // Only fixed tool-specific error facts escape. Claimed runtimeFreshness is
  // never a reason to retain arbitrary exception text or details.
  const projectError = () => ({ isError: true, content: [{ type: "text", text: "HEADLESS_COORDINATOR_REFUSED" }], details: { going: "unknown", code: "HEADLESS_COORDINATOR_REFUSED" } });
  async function wake(ctx: ExtensionContext, launchId: string) {
    let pending: Promise<any> | undefined;
    pi.events.emit("headless-coordinator:wake", { ctx, launchId, reply: (result: Promise<any>) => { pending = result; } });
    if (!pending) throw new Error("COORDINATOR_SCHEDULER_UNAVAILABLE: load the existing agent-scheduler extension; no alternate scheduler.");
    const result = await pending;
    if (!(result.details as any)?.id) throw new Error("COORDINATOR_WAKE_REFUSED: exact persistent session fence and existing scheduler required.");
    return result.details;
  }
  pi.registerTool({
    name: "headless_coordinator",
    label: "Headless Coordinator",
    description: "Standard nonwaiting Level 2/3 launch and current status. L2 uses ordinary registered helpers on public live Pi; L3 prepares a fresh intentional public-source freeze and stock deterministic /orchestrate. Launch identity is NOT startup, verdict or cleanup.",
    parameters,
    prepareArguments: (args: any) => {
      const r = args && typeof args === "object" ? rawOccurrences.get(args) : undefined;
      try {
        if (!active || exhausted || !r || r.state !== "pending" || admissions.get(r.id) !== r || !isDeepStrictEqual(args, r.raw)) throw refuse();
        // Strict public own keys: no proof, nonce, selector or internal metadata.
        const keys = Object.keys(parameters.properties);
        if (Reflect.ownKeys(args).some(k => typeof k !== "string" || !keys.includes(k)) || Object.values(args).some(v => v === undefined || v === null)) throw refuse();
        const launching = ["launch", "dry-run"].includes(args.action);
        if (!launching && (Object.hasOwn(args, "pattern") || Object.hasOwn(args, "reviewChecks") || Object.hasOwn(args, "smokeChecks") || Object.hasOwn(args, "blindReview") || Object.hasOwn(args, "diagnosisRepair"))) throw refuse();
        const intent = launching ? acceptComposition(r.raw.requestedHelpers, r.raw.level, Object.hasOwn(r.raw, "requestedHelpers"), r.raw) : undefined;
        if (launching) {
          if (r.raw.pattern !== undefined && intent?.pattern !== r.raw.pattern || r.raw.pattern === undefined && Object.hasOwn(r.raw, "reviewChecks")) throw refuse();
          assertProducer(r.raw.pattern);
        }
        const publicArgs = { ...r.raw, ...(intent?.helpers && !intent.pattern ? { requestedHelpers: intent.helpers } : {}) };
        // The real SDK validator runs over public-only data here. Its detailed
        // exception never reaches agent-core's immediate-error formatter.
        const canonical = validateToolArguments({ name: "headless_coordinator", description: "", parameters }, { type: "toolCall", id: r.id, name: "headless_coordinator", arguments: publicArgs });
        // Coercion must not rewrite the binding task/scope or turn malformed
        // public data into a newly authorized request.
        if (!isDeepStrictEqual(canonical, publicArgs)) throw refuse();
        r.snapshot = detached(canonical); r.intent = intent; r.raw = undefined;
        r.state = "admitted";
        return structuredClone(r.snapshot);
      } catch {
        if (r) invalidate(r);
        throw refuse();
      }
    },
    execute: toolBoundary(pi, "headless_coordinator", async (id: string, params: any, signal: any, _update: any, ctx: ExtensionContext) => {
      const r = admissions.get(id);
      try {
        if (!active || exhausted || !r || r.state !== "admitted" || validatedOccurrences.get(params) !== r || !matches(r, params) || !contextMatches(r, ctx) || signal?.aborted) throw refuse();
        r.state = "consumed"; // Reserve synchronously, before ANY IO or await.
        const snapshot = r.snapshot, intent = r.intent;

        if (snapshot.action === "status" || snapshot.action === "check-in") {
          if (!snapshot.launchId || !snapshot.runDir) throw new Error("OWNED_LAUNCH_ID_AND_RUN_DIRECTORY_REQUIRED");
          // Observation never replenishes/cancels schedules. The explicit
          // check-in action validates ownership BEFORE its authorized wake.
          const current = await status(snapshot.runDir, snapshot.launchId, r.owner);
          if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) throw refuse();
          const checkIn = snapshot.action === "check-in" ? await wake(ctx, snapshot.launchId) : undefined;
          if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) throw refuse();
          return withFreshness({ content: [{ type: "text", text: `Observed ${current.observedAt}; L${current.level}; going=${current.going}; verdict=${current.durableVerdict}; work=[WITHHELD].` }], details: { ...current, checkIn } }, current.runtimeFreshness || unobservedRuntime());
        }
        if (!["launch", "dry-run"].includes(snapshot.action)) throw refuse();
        assertProducer(intent.pattern);
        const launchId = randomUUID();
        // Synchronous PUBLIC in-memory definitions only; never open the
        // host's agent/settings/catalog/auth files or resolve credentials.
        const publicModels = ['gpt-6-astra', 'gpt-6.1-sol'].map(id => {
          try { return ctx.modelRegistry.find('openai-codex', id); } catch { return undefined; }
        });
        // Keep launch identity/scope immutable across setup and scheduler awaits.
        // The setup producer allocates its own identity, never this launch root.
        const input = detached({ ...structuredClone(snapshot), compositionIntent: intent, ...(intent.helpers ? { requestedHelpers: intent.helpers } : {}), publicModels, cwd: snapshot.cwd || r.cwd, launchId, ownerSessionFile: r.owner });
        const setup = await dryRunRequest(input);
        if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) throw refuse();
        if (snapshot.action === "dry-run" || setup.status !== "ready") return withFreshness({ content: [{ type: "text", text: `Setup ${setup.status}; ${setup.checks.filter((c: any) => c.status === 'error' || c.status === 'blocked').length} required findings. No model/provider health or future cleanup certified.` }], details: setup }, setup.runtimeIdentity || unobservedRuntime());
        validateLaunchInput(input);
        const checkIn = await wake(ctx, launchId);
        assertProducer(intent.pattern);
        if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) throw refuse();
        // Setup is not admission authority. Refuse drift after the asynchronous
        // scheduler boundary; ordinary preparation/dispatch checks still repeat.
        if (!sameRuntime(resolveRuntime({ sourceRoot: input.sourceRoot || setup.sourceRuntime?.sourceRoot }), setup.sourceRuntime)) throw refuse();
        const launched = launchRequest(input);
        return withFreshness({ content: [{ type: "text", text: `Launch requested: ${launched.launchId}. Startup unconfirmed; going unknown. Status: ${launched.statusPath}` }], details: { ...launched, checkIn } }, unobservedRuntime());
      } catch {
        return withFreshness(projectError(), unobservedRuntime());
      } finally { if (r) release(r); }
    }, unobservedRuntime, projectError),
  });
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "headless_coordinator") {
      const r = admissions.get(event.toolCallId);
      try {
        if (!active || exhausted || !r || r.state !== "admitted" || validatedOccurrences.has(event.input) || !matches(r, event.input) || !contextMatches(r, ctx)) throw refuse();
        validatedOccurrences.set(event.input, r);
      } catch {
        if (r) invalidate(r);
        return { block: true, reason: "HEADLESS_COORDINATOR_REFUSED" };
      }
    }
    if ((ctx.mode === "tui" || ctx.mode === "rpc") && event.toolName === "subagent") {
      return { block: true, reason: "Long helper work would block owner messages. Use headless_coordinator({action:'launch',level:2,task,cwd,writeSet})." };
    }
    return undefined;
  });
}
