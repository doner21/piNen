import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { createRequire } from "node:module";
const requirePublic = createRequire(import.meta.url);
const producer = requirePublic("./launch.cjs");
const { prepareLaunchRequest, dryRunRequest, status } = producer;
const { acceptComposition } = requirePublic("../lib/l2-request-binding.cjs");
const { setupFindings } = requirePublic("../lib/setup-check.cjs");
const { PUBLIC_IDS } = requirePublic("../lib/model-routes.cjs");
// Code-owned facts only; neither request diagnostics nor exception text is input.
const refusalFacts = {
  "capture.identity": ["capture", "The argument occurrence or call identity could not be captured safely."],
  "arguments.capture": ["arguments", "The captured argument occurrence is unavailable, changed or no longer pending."],
  "arguments.fields": ["arguments", "Only declared arguments with non-null, defined values are accepted; omit unused optional fields."],
  "arguments.composition": ["arguments", "The action, exact helper composition or pattern fields did not satisfy admission."],
  "arguments.producer": ["arguments", "The required producer capability contract is unavailable or incompatible."],
  "arguments.schema": ["arguments", "Arguments did not satisfy the public schema without coercion."],
  "call.admission": ["tool-call", "The validated argument object, session, workspace or one-use call fence did not match."],
  "execution.admission": ["execution", "The call is inactive, cancelled, changed or outside its admitted object/session/lifecycle fence."],
  "execution.status": ["execution", "The owned status observation could not be completed. Underlying cause unavailable."],
  "execution.references": ["execution", "Status and check-in require both an owned launch ID and run directory."],
  "execution.setup": ["execution", "Setup preparation could not be completed. Underlying cause unavailable."],
  "execution.launch-validation": ["execution", "Launch input or completed-writer admission could not be validated. Underlying cause unavailable."],
  "execution.scheduler": ["execution", "The existing scheduler wake could not be confirmed. Underlying cause unavailable."],
  "execution.runtime": ["execution", "Post-wake runtime identity verification did not succeed. Underlying cause unavailable."],
  "execution.launch": ["execution", "Launch publication could not be completed. Startup is unconfirmed; underlying cause unavailable."],
  "lifecycle.invalidated": ["lifecycle", "The captured call was invalidated by the session lifecycle."],
  "unavailable": ["unavailable", "Safe call-specific refusal facts are unavailable; underlying cause unavailable."],
} as const;
type RefusalCheck = keyof typeof refusalFacts;
// Literal entry capability: an older native CJS producer must refuse BEFORE wake.
const COMPOSITION_CONTRACT = "l2-composition-v1";
const PATTERN_CONTRACT = "l2-review-only-v1";
const SMOKE_CONTRACT = "l2-smoke-v1";
const BLIND_CONTRACT = "l2-milestone-blind-v1";
const DIAGNOSIS_CONTRACT = "l2-blind-diagnosis-repair-v1";
const WRITE_REVIEW_FIX_CONTRACT = "l2-write-review-fix-v1";
const { publicModelDefinition, publicModelMetadata, unobservedRuntime, withFreshness, toolBoundary, resolveRuntime, sameRuntime } = requirePublic("../lib/runtime-freshness.cjs");

// Opt-in final boundary: never carry rejected payload into the refusal, or
// restore a verdict after sanitation has changed its authority.
function finalHeadlessEnvelope(value: any, unchanged: boolean) {
  if (unchanged && value?.publicationPrivacy !== "incomplete" && Array.isArray(value?.content)
    && value.content.length > 0 && value.content.every((c: any) => c?.type === "text" && typeof c.text === "string" && c.text.trim())
    && value.content.some((c: any) => !c.text.startsWith("Runtime freshness:"))) return value;
  return withFreshness({ content: [{ type: "text", text: "launchId=UNKNOWN; going=unknown; verdict=UNKNOWN; code=STATUS_ENVELOPE_REFUSED." }],
    details: { going: "unknown", durableVerdict: "UNKNOWN", code: "STATUS_ENVELOPE_REFUSED" } }, unobservedRuntime());
}

// Fixed vocabulary from the owned status qualifier, never provider prose.
function diagnosticLines(value: any): string {
  if (!value) return ""; // L3 is unchanged.
  const facts = (f: any) => {
    const parts: string[] = [];
    if (f?.actualTransport) parts.push(`actual transport ${f.actualTransport}`);
    if (f?.errorName) parts.push(`error name ${f.errorName}`);
    if (f?.errorCode) parts.push(`reported code ${f.errorCode}`);
    if (f?.httpStatus !== undefined) parts.push(`HTTP response ${f.httpStatus}`);
    return parts.join("; ") || "structured reason unavailable";
  };
  const selected = (f: any) => `${facts(f?.observation)}; reported assistant facts: ${facts(f?.reported)}${f?.retryExcluded === true ? "; retryExcluded=true" : ""}`;
  const history = (f: any) => (f?.history || []).map((d: any) => `${d.type}: ${facts(d)}`).join(" | ") || "unavailable";
  const lines = ["Helper diagnostics: last published observation; freshness/completeness unproven. Underlying cause unknown. Display only; no replacement authority."];
  if (value.state !== "available") lines.push("Diagnostic metadata unavailable/unknown, not evidence of no failure.");
  lines.push(value.state === "available" ? `Diagnostic invocations ${value.invocationCount}; omitted ${value.omittedInvocations}.`
    : `Diagnostic invocation counts unavailable; finalized helper outcomes ${value.outcomeCount}; omitted outcomes ${value.omittedOutcomes}.`);
  for (const row of (value.invocations || []).slice(0, 4)) {
    lines.push(`${row.role}: ${row.outcome === "provisional" ? "active observation provisional" : "finalized helper outcome " + row.outcome}.`);
    if (row.state !== "available") {
      lines.push(row.outcome === "failed" ? "Failure observed; structured reason unavailable; underlying cause unknown." : "Structured diagnostic observation unavailable.");
      continue;
    }
    // A selected failure in a successful invocation is a stale/historical
    // observation, not a rewrite of its finalized outcome.
    lines.push(`Selected assistant observation${row.outcome === "succeeded" ? " (historical; finalized success unchanged)" : ""}: ${row.selected ? selected(row.selected) : "structured reason unavailable"}.`);
    lines.push(`Diagnostic/fallback history (not terminal cause): ${history(row.selected)}.`);
    lines.push(`Local lifecycle/tool observations ${row.count}; omitted ${row.omitted}: ${row.local.map((r: any) => `${r.step}; tool ${r.tool}; code ${r.code}; operation ${r.operation}${r.inputTruncated ? "; input unavailable" : ""}`).join(" | ") || "unavailable"}.`);
    lines.push(`Recovered assistant failure history ${row.recovered.count}; omitted ${row.recovered.omitted} (not current failure): ${row.recovered.records.map((f: any) => `${selected(f)}; diagnostic/fallback history: ${history(f)}`).join(" | ") || "unavailable"}.`);
  }
  return lines.join("\n");
}

// No work is started while the resource loader is discovering the extension.
export default function headlessCoordinator(pi: ExtensionAPI) {
  const parameters = Type.Object({
      action: Type.Union([Type.Literal("launch"), Type.Literal("dry-run"), Type.Literal("review-completed-writer"), Type.Literal("status"), Type.Literal("check-in")]),
      level: Type.Optional(Type.Union([Type.Literal(2), Type.Literal(3)])),
      task: Type.Optional(Type.String({ description: "Complete binding owner brief; never copied provider context or private inputs." })),
      pattern: Type.Optional(Type.String({ description: "Level 2 write-review-fix-v1: fixed write/review, qualified FAIL only admits blind diagnosis/one repair/final review; or blind-diagnosis-repair-v1: fixed Astra HIGH diagnosis, Sol HIGH repair, fresh Astra HIGH review; or milestone-blind-v1, review-only-v1, smoke-v1 reviewer-only. Omit requestedHelpers and plan." })),
      returnAfter: Type.Optional(Type.Literal("writer")),
      completedWriterRef: Type.Optional(Type.String()),
      writeReviewFix: Type.Optional(Type.Object({
        schemaVersion: Type.Literal(1), workId: Type.String(), ownerBriefSha256: Type.String(),
        criteria: Type.Array(Type.Object({ id: Type.String(), text: Type.String(), artifactIds: Type.Array(Type.String()), testArtifactId: Type.Optional(Type.String()) })),
        artifacts: Type.Array(Type.Object({ id: Type.String(), path: Type.String(), bytes: Type.Number(), sha256: Type.String() })),
      })),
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
      }), { description: "L2 immutable ordered routes. Defaults: gpt-6.2-astra for planning/review, gpt-6.2-sol for writing; explicit role-correct gpt-6-astra/gpt-6.1-sol legacy routes stay exact, never automatic fallback. Sole diagnosis: [planner/Astra/HIGH]. PEV: [planner/Astra, coder/Sol, reviewer/Astra] or [coder/Sol, reviewer/Astra], all openai-codex/HIGH. Omitted means full PEV; prose never selects roles. Only explicit [coder/Sol, reviewer/Astra] plus plan at level 2 executes a supplied plan without a planner." })),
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
    raw?: any; snapshot?: any; intent?: any; cwd?: string; owner?: string; diagnostic?: RefusalCheck };
  let active = true, exhausted = false;
  const admissions = new Map<string, Admission>();
  const handoffOwners = new Set<string>();
  const preparations = new Set<AbortController>();
  const rawOccurrences = new WeakMap<object, Admission>();
  const validatedOccurrences = new WeakMap<object, Admission>();
  const refuse = (check: RefusalCheck = "unavailable") => new Error(`HEADLESS_COORDINATOR_REFUSED: ${refusalFacts[check][1]}`);
  const release = (r: Admission) => { r.raw = r.snapshot = r.intent = r.cwd = r.owner = undefined; };
  const invalidate = (r: Admission) => { r.state = "ambiguous"; release(r); };
  const mark = (r: Admission | undefined, check: RefusalCheck) => { if (r) r.diagnostic = check; };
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
      || pattern === 'write-review-fix-v1' && producer.writeReviewFixContract !== WRITE_REVIEW_FIX_CONTRACT
      || pattern !== undefined && !['smoke-v1', 'milestone-blind-v1', 'blind-diagnosis-repair-v1', 'write-review-fix-v1'].includes(pattern) && producer.patternContract !== PATTERN_CONTRACT) throw refuse();
  };
  const matches = (r: Admission, params: any) => isDeepStrictEqual(params, r.snapshot);
  const contextMatches = (r: Admission, ctx: ExtensionContext) => r.cwd === ctx.cwd && r.owner === ctx.sessionManager.getSessionFile();
  pi.on("tool_execution_start", (event, ctx) => {
    if (event.toolName !== "headless_coordinator" || !active) return;
    const previous = admissions.get(event.toolCallId);
    const raw = event.args;
    const reused = raw && typeof raw === "object" ? rawOccurrences.get(raw) : undefined;
    if (previous) { mark(previous, "capture.identity"); invalidate(previous); }
    if (reused) { mark(reused, "capture.identity"); invalidate(reused); }
    // Never evict duplicate/consumed fences. Exhaustion refuses this generation.
    if (admissions.size >= 65536) exhausted = true;
    if (exhausted) return;
    const r: Admission = previous || { id: event.toolCallId, state: "pending" };
    admissions.set(event.toolCallId, r);
    if (raw && typeof raw === "object") rawOccurrences.set(raw, r);
    if (previous || reused || typeof event.toolCallId !== "string" || !event.toolCallId || !raw || typeof raw !== "object" || Array.isArray(raw)) { mark(r, "capture.identity"); invalidate(r); return; }
    try {
      // SDK calls are public data objects. Refuse hidden/accessor own fields
      // rather than losing their supplied/omitted provenance in structuredClone.
      if (Reflect.ownKeys(raw).some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(raw, key);
        return typeof key !== "string" || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value");
      })) throw refuse();
      r.raw = detached(raw);
      r.cwd = ctx.cwd; r.owner = ctx.sessionManager.getSessionFile();
      if (r.owner) handoffOwners.add(r.owner);
    } catch { mark(r, "capture.identity"); invalidate(r); }
  });
  const complete = (id: string) => {
    const r = admissions.get(id);
    if (r) { if (r.state !== "ambiguous") r.state = "closed"; release(r); }
  };
  pi.on("tool_execution_end", event => { if (event.toolName === "headless_coordinator") complete(event.toolCallId); });
  pi.on("message_end", event => { if (event.message.role === "toolResult" && event.message.toolName === "headless_coordinator") complete(event.message.toolCallId); });
  pi.on("agent_end", () => { for (const r of admissions.values()) complete(r.id); });
  pi.on("session_shutdown", () => { active = false;
    for (const preparation of preparations) preparation.abort();
    for (const owner of handoffOwners) producer.closeCompletedWriterOwner?.(owner);
    for (const r of admissions.values()) { if (!r.diagnostic) mark(r, "lifecycle.invalidated"); invalidate(r); } });
  // Only fixed tool-specific error facts escape. Claimed runtimeFreshness is
  // never a reason to retain arbitrary exception text or details.
  const projectCallError = (id?: string) => {
    const check = (id && admissions.get(id)?.diagnostic) || "unavailable";
    const [stage, reason] = refusalFacts[check];
    return { isError: true, content: [{ type: "text", text: `launchId=UNKNOWN; going=unknown; verdict=UNKNOWN; code=HEADLESS_COORDINATOR_REFUSED. ${stage}: ${reason} Check: ${check}.` }],
      details: { going: "unknown", durableVerdict: "UNKNOWN", code: "HEADLESS_COORDINATOR_REFUSED", refusal: { stage, check, reason } } };
  };
  const projectError = () => projectCallError();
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
      let check: RefusalCheck = "arguments.capture";
      try {
        if (!active || exhausted || !r || r.state !== "pending" || admissions.get(r.id) !== r || !isDeepStrictEqual(args, r.raw)) throw refuse();
        // Strict public own keys: no proof, nonce, selector or internal metadata.
        check = "arguments.fields";
        const keys = Object.keys(parameters.properties);
        if (Reflect.ownKeys(args).some(k => typeof k !== "string" || !keys.includes(k)) || Object.values(args).some(v => v === undefined || v === null)) throw refuse();
        check = "arguments.composition";
        const consuming = args.action === 'review-completed-writer';
        const launching = ["launch", "dry-run", "review-completed-writer"].includes(args.action);
        if (Object.hasOwn(args, 'completedWriterRef') !== consuming || consuming && (args.level !== 2 || args.pattern !== 'write-review-fix-v1' || args.returnAfter !== 'writer')
          || !launching && Object.hasOwn(args, 'returnAfter')) throw refuse();
        check = "arguments.producer";
        if ((consuming || Object.hasOwn(args, 'returnAfter')) && producer.completedWriterContract !== 'l2-completed-writer-v1') throw refuse();
        check = "arguments.composition";
        if (!launching && (Object.hasOwn(args, "pattern") || Object.hasOwn(args, "reviewChecks") || Object.hasOwn(args, "smokeChecks") || Object.hasOwn(args, "blindReview") || Object.hasOwn(args, "diagnosisRepair") || Object.hasOwn(args, "writeReviewFix"))) throw refuse();
        const intent = launching ? acceptComposition(r.raw.requestedHelpers, r.raw.level, Object.hasOwn(r.raw, "requestedHelpers"), consuming ? { ...r.raw, action: 'launch' } : r.raw) : undefined;
        if (launching) {
          if (r.raw.pattern !== undefined && intent?.pattern !== r.raw.pattern || r.raw.pattern === undefined && Object.hasOwn(r.raw, "reviewChecks")) throw refuse();
          check = "arguments.producer";
          assertProducer(r.raw.pattern);
        }
        const publicArgs = { ...r.raw, ...(intent?.helpers && !intent.pattern ? { requestedHelpers: intent.helpers } : {}) };
        // The real SDK validator runs over public-only data here. Its detailed
        // exception never reaches agent-core's immediate-error formatter.
        check = "arguments.schema";
        const canonical = validateToolArguments({ name: "headless_coordinator", description: "", parameters }, { type: "toolCall", id: r.id, name: "headless_coordinator", arguments: publicArgs });
        // Coercion must not rewrite the binding task/scope or turn malformed
        // public data into a newly authorized request.
        if (!isDeepStrictEqual(canonical, publicArgs)) throw refuse();
        r.snapshot = detached(canonical); r.intent = intent; r.raw = undefined;
        r.state = "admitted";
        return structuredClone(r.snapshot);
      } catch {
        if (r) { if (!r.diagnostic) mark(r, check); invalidate(r); }
        throw refuse(r?.diagnostic || check);
      }
    },
    execute: toolBoundary(pi, "headless_coordinator", async (id: string, params: any, signal: any, _update: any, ctx: ExtensionContext) => {
      const receivedAt = Date.now();
      let preparation: AbortController | undefined;
      const r = admissions.get(id);
      let check: RefusalCheck = "execution.admission";
      try {
        if (!active || exhausted || !r || r.state !== "admitted" || validatedOccurrences.get(params) !== r || !matches(r, params) || !contextMatches(r, ctx) || signal?.aborted) throw refuse();
        r.state = "consumed"; // Reserve synchronously, before ANY IO or await.
        const snapshot = r.snapshot, intent = r.intent;

        if (snapshot.action === "status" || snapshot.action === "check-in") {
          check = "execution.references";
          if (!snapshot.launchId || !snapshot.runDir) throw refuse(check);
          check = "execution.status";
          // Observation never replenishes/cancels schedules. The explicit
          // check-in action validates ownership BEFORE its authorized wake.
          const current = await status(snapshot.runDir, snapshot.launchId, r.owner);
          if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) { mark(r, "execution.admission"); throw refuse(); }
          check = "execution.scheduler";
          const checkIn = snapshot.action === "check-in" ? await wake(ctx, snapshot.launchId) : undefined;
          if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) { mark(r, "execution.admission"); throw refuse(); }
          check = "execution.status";
          // Already-qualified observations only: status time is NOT a new
          // output sample. Keep the original observer time and verdict separate.
          const progress = (current.testProgress || []).slice(0, 4).map((row: any) =>
            `${row.role} ${row.test} — ${row.stage}, ${row.status}; output age ${row.outputAgeMs === null ? "unavailable" : row.outputAgeMs + "ms"}; observer time ${row.observerObservedAt ?? "unavailable"}; test child identity ${row.childStart === "observed" ? "observed" : "unavailable"}.`
          ).join("\n");
          const diagnostics = diagnosticLines(current.helperObservations);
          // Display only the qualified observation's UUID, never request args or
          // a refused/incomplete publication. Final sanitation still owns release.
          const launchIdentity = !current.code && current.publicationPrivacy !== "incomplete"
            && typeof current.launchId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(current.launchId)
            ? current.launchId : "UNKNOWN";
          return withFreshness({ content: [{ type: "text", text: `Observed ${current.observedAt}; L${current.level}; launchId=${launchIdentity}; going=${current.going}; verdict=${current.durableVerdict};${current.code ? ` code=${current.code};` : ""} work=[WITHHELD].${progress ? "\n" + progress : ""}${diagnostics ? "\n" + diagnostics : ""}` }], details: { ...current, checkIn } }, current.runtimeFreshness || unobservedRuntime(), undefined, finalHeadlessEnvelope);
        }
        if (!["launch", "dry-run", "review-completed-writer"].includes(snapshot.action)) throw refuse();
        check = "arguments.producer";
        assertProducer(intent.pattern);
        check = "execution.setup";
        const launchId = randomUUID();
        // Synchronous PUBLIC in-memory definitions only; never open the
        // host's agent/settings/catalog/auth files or resolve credentials.
        const publicModels = PUBLIC_IDS.map((id: string) => {
          try { return publicModelDefinition(ctx.modelRegistry.find('openai-codex', id), id); }
          catch { return null; } // A failed slot, never raw registry data or a replacement route.
        });
        // Preserve the metadata gate before Item6 captures or consumes any authority.
        if (snapshot.action === 'review-completed-writer' || snapshot.action === 'launch' && snapshot.returnAfter === 'writer') publicModelMetadata(publicModels);
        // Keep launch identity/scope immutable across setup and scheduler awaits.
        const originalInput = { ...structuredClone(snapshot), compositionIntent: intent, ...(intent.helpers ? { requestedHelpers: intent.helpers } : {}), publicModels, cwd: snapshot.cwd || r.cwd, launchId, ownerSessionFile: r.owner };
        // Public authority retains its exact spelling/presence/order. Only the
        // separate execution scope crosses physical directory admission before pins.
        check = "execution.launch-validation";
        const executionInput = snapshot.returnAfter === 'writer' ? producer.normalizeCompletedWriterInput(originalInput) : originalInput;
        // The consumer burns its sole slot synchronously, BEFORE setup/wake.
        // Original public inputs are compared separately from current C1 pins.
        const input = detached(snapshot.action === 'review-completed-writer'
          ? producer.consumeCompletedWriter(snapshot, executionInput)
          : { ...executionInput, ...(snapshot.action === 'launch' && snapshot.returnAfter === 'writer'
            ? { completedWriterAdmission: producer.captureCompletedWriter(snapshot, executionInput) } : {}) });
        check = "execution.setup";
        const assertCurrent = () => {
          if (!active || exhausted || r.state !== "consumed" || !contextMatches(r, ctx) || !matches(r, params) || signal?.aborted) { mark(r, "execution.admission"); throw refuse(); }
        };
        const renderSetup = (setup: any) => {
          const findings = setupFindings(setup.checks);
          return withFreshness({ content: [{ type: "text", text: `Setup ${setup.status}; ${setup.checks.filter((c: any) => c.status === 'error' || c.status === 'blocked').length} required findings. No model/provider health or future cleanup certified.${findings.text ? "\n" + findings.text : ""}${findings.omitted ? "\nAdditional required findings omitted: " + findings.omitted + "." : ""}` }],
            details: { ...setup, failureFacts: { rows: findings.rows, omitted: findings.omitted } } }, setup.runtimeIdentity || unobservedRuntime(), undefined, finalHeadlessEnvelope);
        };
        if (snapshot.action === "dry-run") {
          const setup = await dryRunRequest(input);
          assertCurrent();
          return renderSetup(setup);
        }
        preparation = new AbortController();
        preparations.add(preparation);
        const preparationSignal = signal ? AbortSignal.any([signal, preparation.signal]) : preparation.signal;
        const { launched, checkIn, setup } = await prepareLaunchRequest(input, { receivedAt, signal: preparationSignal, async beforeRelease(setup: any, validate: () => void) {
          assertCurrent();
          check = "execution.launch-validation";
          validate();
          check = "execution.scheduler";
          const checkIn = await wake(ctx, launchId);
          check = "arguments.producer";
          assertProducer(intent.pattern);
          assertCurrent();
          check = "execution.runtime";
          if (!sameRuntime(resolveRuntime({ sourceRoot: input.sourceRoot || setup.sourceRuntime?.sourceRoot }), setup.sourceRuntime)) throw refuse();
          check = "execution.launch-validation";
          validate();
          check = "execution.launch";
          return checkIn;
        } });
        if (!launched) { assertCurrent(); return renderSetup(setup); }
        return withFreshness({ content: [{ type: "text", text: `Launch requested: ${launched.launchId}. Startup unconfirmed; going unknown. Status: ${launched.statusPath}` }], details: { ...launched, checkIn } }, unobservedRuntime());
      } catch {
        if (r && !r.diagnostic) mark(r, check);
        return withFreshness(projectCallError(id), unobservedRuntime());
      } finally {
        if (preparation) preparations.delete(preparation);
        if (r) release(r);
      }
    }, unobservedRuntime, projectError, finalHeadlessEnvelope, projectCallError),
  });
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "headless_coordinator") {
      const r = admissions.get(event.toolCallId);
      try {
        if (!active || exhausted || !r || r.state !== "admitted" || validatedOccurrences.has(event.input) || !matches(r, event.input) || !contextMatches(r, ctx)) throw refuse();
        validatedOccurrences.set(event.input, r);
      } catch {
        if (r) { if (!r.diagnostic) mark(r, "call.admission"); invalidate(r); }
        return { block: true, reason: `HEADLESS_COORDINATOR_REFUSED: ${refusalFacts[r?.diagnostic || "call.admission"][1]}` };
      }
    }
    if ((ctx.mode === "tui" || ctx.mode === "rpc") && event.toolName === "subagent") {
      return { block: true, reason: "Long helper work would block owner messages. Use headless_coordinator({action:'launch',level:2,task,cwd,writeSet})." };
    }
    return undefined;
  });
}
