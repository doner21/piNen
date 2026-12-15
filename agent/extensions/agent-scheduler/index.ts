/**
 * Agent Scheduler Extension
 * =========================
 *
 * Lets agents (via the `agent_scheduler` tool) and users (via slash commands)
 * schedule future wake-ups. A wake-up re-injects a user message into the active
 * Pi session with `pi.sendUserMessage()` so the agent resumes with a concrete
 * task — e.g. "check whether download X finished".
 *
 * Design highlights (see `intake.md` for the full spec):
 *
 * - Persistence: state lives in `<agentDir>/scheduler.json`. Writes go to a
 *   unique temp file then `rename()` atomically into place.
 * - Mandatory persistent namespace admission precedes every storage route.
 *   `<agentDir>/scheduler.lock` uses one exclusive attempt; busy is unavailable,
 *   never stale-age takeover. Restricted local writes are promise-serialized.
 * - cwd/session-scoped schedules: each schedule records an `originCwdKey`.
 *   `targetSessionFile` is the preferred session fence; otherwise a recorded
 *   `originSessionFile` is the fence. Only records with neither session field
 *   retain cwd-wide delivery, so legacy schedules remain compatible without
 *   leaking fenced wake-ups into another Pi window.
 * - Claim-before-deliver: firing atomically transitions a schedule
 *   `pending -> delivering` (persisted) *before* sending the message, so two
 *   timers/processes can never double-deliver the same wake-up. A `claimToken`
 *   is minted at claim time and must match before the record can be finalized
 *   as delivered/failed, so a stale recovered `delivering` record cannot be
 *   completed by a later, unrelated claim.
 * - Single session-scoped timer: at most one `setTimeout` per session, always
 *   aimed at the earliest due schedule for the current cwd. Cleared on
 *   `session_shutdown`; never started in the factory.
 * - Reason-aware `session_start` drain: a confirmed `new` session first adopts
 *   pending fences from its predecessor, whether or not the predecessor JSONL
 *   still exists (or fails them visibly when the replacement is ephemeral).
 *   `startup`/`new`/`resume`/`reload` then recover
 *   stuck deliveries, drain (deferred ~250ms) schedules due at the session-start
 *   instant, and arm any remainder. `fork` alone suppresses records due before
 *   the fork started so an old wake-up is not injected into a cloned conversation.
 * - External-store refresh: user input and every completed turn re-read the
 *   durable store and re-arm the single timer, so records inserted by another
 *   process are discovered without waiting for another session start.
 * - Orphan-fence reconciliation: every runtime store read may retire a pending
 *   fenced record only after the target file is conclusively absent and a
 *   complete process/session observation finds no live (or unknown-liveness)
 *   exact target in the origin cwd. Runtime leases protect live sessions whose
 *   JSONL file has not been flushed yet; uncertain probes fail closed.
 * - Guards: minimum-delay nudge (no immediate self-triggering loops), maximum
 *   delay cap, per-cwd pending backlog cap, terminal-record retention pruning,
 *   stuck-`delivering` recovery, and "deliver at most once" via status machine.
 *
 * The whole extension is self-contained in this one file. Pure helpers and
 * types are exported at the bottom for unit testing.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import {
	type ExtensionAPI,
	type ExtensionContext,
	type SessionEntry,
	type ExtensionCommandContext,
	type SessionStartEvent,
	type AgentBeforeSettleEvent,
	type BoundaryResult,
	type ToolCallEvent,
	type CooperativeParticipantBinding,
	type CooperativeParticipantLease,
	type ExtensionFactoryContext,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { randomBytes } from "node:crypto";
import { lstatSync, promises as rawFsp, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve, relative, isAbsolute, dirname } from "node:path";
const nativeRequire = createRequire(__filename);
const canonicalOwnerPath = realpathSync(join(dirname(__filename), "store-owner.cjs"));
const storeOwner: typeof import('./store-owner.cjs') = nativeRequire(canonicalOwnerPath);
const fsp = storeOwner.guardedSchedulerFileSystem(rawFsp);
const { isRefreshRequestId, outcomePath } = nativeRequire('../agent-new-session/outcome-path.cjs');
import { Type, type Static } from "typebox";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Minimum accepted delay. Due-at-or-before-now is nudged to this to prevent
 *  immediate self-triggering feedback loops. */
const MIN_DELAY_MS = 5_000;
/** Maximum accepted delay (caps the scheduling horizon). ~365 days. */
const MAX_DELAY_MS = 365 * 24 * 60 * 60 * 1000;
/** setTimeout clamps below ~2^31 ms; stay safely under. ~23 days. */
const MAX_TIMER_MS = 2_000_000_000;
/** How many overdue schedules a single session_start drain delivers at once. */
const MAX_DRAIN_BATCH = 10;
/** Max pending schedules per origin cwd (backlog guard). */
const MAX_PENDING_PER_CWD = 200;
/** Terminal records (delivered/cancelled/failed) are pruned after this. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Hard cap on total stored records (oldest terminal dropped first). */
const MAX_RECORDS = 1000;
/** Bound the exact-request lookups in one read-only refresh wake. */
const MAX_REFRESH_RUNS = 32;
const TERMINAL_STATUS_MESSAGE = 'Read-only terminal check-in: report current status only. No task, tool or worker replay.';
/** A `delivering` record older than this is considered crashed -> failed. */
const STUCK_DELIVERING_MS = 10 * 60 * 1000;
/** Bounded backoff for transient Windows contention while atomically replacing
 *  the store. The initial rename is immediate; these are retry delays only. */
const STORE_RENAME_RETRY_DELAYS_MS = [10, 25, 50, 100, 200] as const;
const WINDOWS_RENAME_CONTENTION_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);
/** Deferred drain delay on startup/new/resume so the UI/runtime settles first. */
const SESSION_START_DRAIN_DELAY_MS = 250;
/** Let a newly-created target flush its first session file/lease before orphan checks. */
const ORPHAN_FENCE_GRACE_MS = 5_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ScheduleStatus =
	| "pending"
	| "delivering"
	| "delivered"
	| "cancelled"
	| "failed";

/** Who created the schedule. */
export type ScheduleCreatedBy = "tool" | "slash";

export interface ScheduleRecord {
	kind?: "watchdog-v1" | "settle-inspection-v1";
	incident?: { sessionId: string; branchEntry: string; run: string; statusRoute?: string; refresh?: true; additionalRefreshRuns?: string[] };
	watchdogOwner?: { sessionKey: string; sessionId: string; workId: string };
	/** Explicit ownership, never inferred from a label. */
	recoveryOwner?: { sessionKey: string; workId: string };
	/** Existing provisional cancellation coverage; retired on successful completion. */
	recoveryConditional?: boolean;
	coordinatorOwner?: string;
	/** One bounded backup, persisted atomically before injecting this wake. */
	successorInMinutes?: number;
	successorId?: string;
	predecessorId?: string;
	id: string;
	message: string;
	label?: string;
	/** Epoch ms when the wake-up is due. */
	dueAt: number;
	/** Epoch ms when the schedule was created. */
	createdAt: number;
	status: ScheduleStatus;
	/** Normalized cwd key this schedule is scoped to. */
	originCwdKey: string;
	/** Human-readable cwd captured at creation time. */
	originCwd?: string;
	/** Session file the schedule was created in; fallback fence when no target is set. */
	originSessionFile?: string;
	/** Explicit destination session; takes precedence over the origin fallback. */
	targetSessionFile?: string;
	/** Target session id stamped by a confirmed `/new` for a locally owned wake. */
	localRetargetSessionId?: string;
	/** Whether the schedule was created via the tool or a slash command. */
	createdBy?: ScheduleCreatedBy;
	/** Epoch ms when the record was last mutated. */
	updatedAt?: number;
	/** Opaque token minted on claim; must match to finalize delivery. */
	claimToken?: string;
	/** Epoch ms when delivery was claimed. */
	triggeredAt?: number;
	/** Epoch ms when the message was actually delivered. */
	deliveredAt?: number;
	/** Unique persisted user entry observed during confirmation; never backfill legacy records. */
	deliveryEntryId?: string;
	/** Epoch ms when cancelled. */
	cancelledAt?: number;
	/** Reason for failure. */
	failureReason?: string;
	/** True when delivered after being past due (Pi was offline). */
	overdue?: boolean;
	/** Delivery attempt count. */
	attempt?: number;
}

interface WatchdogState {
	version: 1; enabled: boolean; suppressed: boolean; controlRevision: number; epoch: number;
	slots: { requestId: string; outcome: "reserved" | "queued" | "delivered" | "uncertain" | "refused"; quietMinutes: number }[];
}
interface ProgressState {
	version: 1; epoch: number; reference: string;
	history: { epoch: number; reference: string; consumed: 0 | 1; status: string }[];
}
interface WorkState {
	revision?: number;
	watchdog?: WatchdogState;
	progress?: ProgressState;
	progressDisabled?: boolean;
	watchdogDisabled?: boolean;
	sessionKey: string;
	sessionId: string;
	workId: string;
	anchor: string;
	route: string;
	state: "provisional" | "active" | "paused" | "stopped" | "done";
	nextTask: string;
	/** Explicit parent authorization and one outstanding obligation; never cleared by step/done/nextTask updates. */
	remainingObligation?: { id: string; parentScope: string; task: string };
	completedStep?: string;
	question: string;
	defaultAnswer: string;
	reminders: number;
	worker: "none" | "live" | "unknown";
	mutation: "clear" | "unknown";
	/** One action per session, never reset by another input/tool result/reload. */
	consumed: 0 | 1;
	status: string;
}

export interface SchedulerStore {
	version: 1;
	schedules: Record<string, ScheduleRecord>;
	nextSeq: number;
	recovery?: { version: 1; blocked: boolean; works: Record<string, WorkState> };
}

export type SessionFileProbe = "present" | "missing" | "unknown";
export type ProcessLiveness = "live" | "dead" | "unknown";

export interface SessionProcessObservation {
	cwd: string;
	sessionFile?: string;
	pid?: number;
	liveness: ProcessLiveness;
}

export interface SessionProcessObservationSnapshot {
	/** `unknown` means the inventory itself is incomplete and cannot prove absence. */
	certainty: "complete" | "unknown";
	observations: SessionProcessObservation[];
}

export interface SchedulerDependencies {
	probeSessionFile?: (sessionFile: string) => Promise<SessionFileProbe>;
	observeSessionProcesses?: () => Promise<SessionProcessObservationSnapshot>;
}

interface ResolvedSchedulerDependencies {
	probeSessionFile: (sessionFile: string) => Promise<SessionFileProbe>;
	observeSessionProcesses: () => Promise<SessionProcessObservationSnapshot>;
}

interface SchedulerSessionLease {
	version: 1;
	leaseId: string;
	pid: number;
	cwd: string;
	sessionFile?: string;
	updatedAt: number;
}

/** Subset of ScheduleRecord needed to render a wake-up envelope. */
export type WakeEnvelopeInput = Pick<
	ScheduleRecord,
	| "id"
	| "message"
	| "label"
	| "dueAt"
	| "originCwd"
	| "originCwdKey"
	| "originSessionFile"
	| "targetSessionFile"
	| "claimToken"
>;

interface PendingDeliveryConfirmation {
	/** Captured delivery file; participating mode always uses the binding FILE. */
	sessionFile?: string;
	claimToken: string;
	claimed: WakeEnvelopeInput;
	previousAttempt?: number;
	previousOverdue?: boolean;
	envelope?: string;
	work?: WorkState;
	incident?: ScheduleRecord['incident'];
	sent: boolean;
	preflight?: 'pending' | 'admitted' | 'rejected';
	inspectionEnded?: boolean;
}

// ---------------------------------------------------------------------------
// Tool parameter schema
// ---------------------------------------------------------------------------

const AgentSchedulerParams = Type.Object({
	action: StringEnum(["schedule", "list", "get", "cancel", "work", "inspect"] as const, {
		description:
			"schedule: create a future wake-up; list: list schedules; get: inspect one; cancel: cancel one; inspect: read-only current schedules/work snapshot.",
	}),
	workState: Type.Optional(StringEnum(["active", "paused", "stopped", "done"] as const)),
	watchdog: Type.Optional(Type.Boolean({ description: "Explicit target-owned opt-in; default OFF. Requires covered local messaging. Does not refund slots." })),
	progressRef: Type.Optional(Type.String({ description: "Finalized successful ordinary edit/write tool-result ENTRY id on this work/branch/route; requires completedStep. RESUME and bookkeeping do not qualify." })),
	workId: Type.Optional(Type.String({ description: "Explicit authorized work identity; not a budget reset." })),
	nextTask: Type.Optional(Type.String({ description: "Next explicitly authorized task. Legacy active completion must explicitly clear this; clearing never resolves a remainingObligation." })),
	remainingObligation: Type.Optional(Type.Object({
		id: Type.String({ minLength: 1, maxLength: 200 }),
		parentScope: Type.String({ minLength: 1, maxLength: 2000, description: "Already authorized parent scope, not new authorization." }),
		task: Type.String({ minLength: 1, maxLength: 2000, description: "One still-outstanding authorized obligation." }),
	}, { description: "Register with workState active before completing a step. Cannot replace an outstanding obligation; resolve its exact id first." })),
	completedStep: Type.Optional(Type.String({ maxLength: 2000, description: "Completed intermediate step only; does not resolve parent scope." })),
	resolveObligation: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "Exact outstanding id explicitly completed or withdrawn. Use with done for genuine whole-scope completion." })),
	question: Type.Optional(Type.String()),
	defaultAnswer: Type.Optional(Type.String({ description: "Default for this question; other authorized work need not wait." })),
	worker: Type.Optional(StringEnum(["none", "live", "unknown"] as const)),
	mutation: Type.Optional(StringEnum(["clear", "unknown"] as const)),
	remind: Type.Optional(Type.Boolean({ description: "Record one scheduler-owned question reminder, at most two per work/session." })),
	message: Type.Optional(
		Type.String({
			description: "Future user prompt to deliver (required for schedule).",
		}),
	),
	delaySeconds: Type.Optional(
		Type.Number({ description: "Relative countdown in seconds (schedule)." }),
	),
	delayMinutes: Type.Optional(
		Type.Number({ description: "Relative countdown in minutes (schedule)." }),
	),
	delayHours: Type.Optional(
		Type.Number({ description: "Relative countdown in hours (schedule)." }),
	),
	delayDays: Type.Optional(
		Type.Number({ description: "Relative countdown in days (schedule)." }),
	),
	at: Type.Optional(
		Type.String({
			description: "Absolute due time, ISO 8601 preferred. Local parses accepted (schedule).",
		}),
	),
	label: Type.Optional(
		Type.String({ description: "Optional human-readable purpose (schedule)." }),
	),
	successorInMinutes: Type.Optional(Type.Number({ minimum: 1, maximum: 120, description: "Book one backup wake BEFORE delivering this wake. Backup is not recurring; use current session fencing." })),
	targetSessionFile: Type.Optional(
		Type.String({
			description:
				"Exact destination session file for schedule. Use 'current' to target the creating session.",
		}),
	),
	id: Type.Optional(
		Type.String({
			description: "Schedule id or unique prefix (required for get/cancel).",
		}),
	),
	status: Type.Optional(
		StringEnum(
			["pending", "delivering", "delivered", "cancelled", "failed", "all"] as const,
			{ description: "Filter for list. Defaults to pending." },
		),
	),
	scope: Type.Optional(
		StringEnum(["current", "all"] as const, {
			description: "List scope: current cwd only (default) or all cwds.",
		}),
	),
});

export type AgentSchedulerInput = Static<typeof AgentSchedulerParams>;

// ---------------------------------------------------------------------------
// Pure helpers (exported for testing)
// ---------------------------------------------------------------------------

/** Normalize a cwd into a stable scope key (case-insensitive on Windows). */
export function normalizeCwdKey(cwd: string): string {
	const resolved = cwd ? resolve(cwd) : "";
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Normalize a session file for routing comparisons. */
export function normalizeSessionFileKey(sessionFile: string): string {
	const resolved = sessionFile ? resolve(sessionFile) : "";
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Return the effective session fence: explicit target, then origin fallback. */
export function deliveryTargetSessionFile(
	rec: Pick<ScheduleRecord, "targetSessionFile" | "originSessionFile">,
): string | undefined {
	return rec.targetSessionFile?.trim() || rec.originSessionFile?.trim() || undefined;
}

/** Match the durable routing contract. Only records with no fence use cwd. */
export function scheduleMatchesSession(
	rec: Pick<ScheduleRecord, "originCwdKey" | "targetSessionFile" | "originSessionFile">,
	cwdKey: string,
	sessionFile?: string,
): boolean {
	const target = deliveryTargetSessionFile(rec);
	if (!target) return rec.originCwdKey === cwdKey;
	if (!sessionFile) return false;
	return normalizeSessionFileKey(target) === normalizeSessionFileKey(sessionFile);
}

/** Parse a human delay token like "10m", "2h", "1d", "90s", or "30" (seconds).
 *  Returns ms, or null if unparseable. */
export function parseDelay(input: string): number | null {
	const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(input.trim());
	if (!m) return null;
	const n = Number.parseFloat(m[1]);
	const unit = m[2] || "s";
	const mult: Record<string, number> = {
		s: 1000,
		m: 60_000,
		h: 3_600_000,
		d: 86_400_000,
	};
	const ms = n * mult[unit];
	if (!Number.isFinite(ms) || ms < 0) return null;
	return ms;
}

/** Parse an absolute time string (ISO 8601 preferred, local formats accepted).
 *  Returns epoch ms, or null if unparseable. */
export function parseAbsolute(input: string): number | null {
	const trimmed = input.trim();
	if (!trimmed) return null;
	// Accept "YYYY-MM-DD HH:MM[:SS]" by upgrading to ISO form.
	const candidate = trimmed.includes("T")
		? trimmed
		: trimmed.replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T");
	const ms = Date.parse(candidate);
	if (!Number.isFinite(ms)) return null;
	return ms;
}

/** Split on the first " -- " separator, returning [before, after] or null. */
function splitOnDashDash(s: string): [string, string] | null {
	const m = /^(.*?)\s+--\s+(.*)$/.exec(s);
	if (!m) return null;
	return [m[1], m[2]];
}

/** Parse `/schedule-agent` argument strings.
 *
 *  Supported forms:
 *  - `<delay> <message>`        e.g. `10m check the download`
 *  - `<delay> -- <message>`     e.g. `2h -- check the download`
 *  - `at <iso> <message>`       e.g. `at 2026-06-20T12:00:00Z check the download`
 *  - `at <date> <time> -- <message>`  e.g. `at 2026-06-20 12:00 -- check the download`
 *  - `at <date> <time> <message>`     e.g. `at 2026-06-20 12:00 check the download`
 *
 *  Returns the source kind plus the parsed timing and message, or null on
 *  missing message / unparseable delay or date. */
export function parseScheduleArgs(
	args: string,
):
	| { source: "relative"; delayMs: number; message: string; targetSessionFile?: string }
	| { source: "absolute"; dueAt: number; message: string; targetSessionFile?: string }
	| null {
	let trimmed = args.trim();
	if (!trimmed) return null;
	let targetSessionFile: string | undefined;
	if (trimmed.startsWith("--target-session")) {
		const option = /^--target-session(?:=("[^"]+"|'[^']+'|\S+)|\s+("[^"]+"|'[^']+'|\S+))\s+([\s\S]+)$/.exec(trimmed);
		if (!option) return null;
		const rawTarget = option[1] ?? option[2];
		targetSessionFile = rawTarget.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, "$1$2");
		if (!targetSessionFile) return null;
		trimmed = option[3].trim();
	}
	const withTarget = <T extends object>(value: T): T & { targetSessionFile?: string } =>
		targetSessionFile ? { ...value, targetSessionFile } : value;

	// Absolute form: "at <time> [--] <message>".
	const atMatch = /^at\s+/i.exec(trimmed);
	if (atMatch) {
		const rest = trimmed.slice(atMatch[0].length).trim();
		if (!rest) return null;
		let timePart: string;
		let message: string;
		const sep = splitOnDashDash(rest);
		if (sep) {
			[timePart, message] = sep;
		} else {
			// No " -- ": consume date token(s).
			const tokens = rest.split(/\s+/);
			const first = tokens[0];
			const isDate = /^\d{4}-\d{2}-\d{2}/.test(first);
			if (isDate && first.includes("T")) {
				// Single ISO token like 2026-06-20T12:00:00Z.
				timePart = first;
				message = tokens.slice(1).join(" ").trim();
			} else if (
				isDate &&
				tokens.length >= 2 &&
				/^\d{2}:\d{2}/.test(tokens[1])
			) {
				// "YYYY-MM-DD HH:MM[:SS]"
				timePart = `${first} ${tokens[1]}`;
				message = tokens.slice(2).join(" ").trim();
			} else {
				// Bare single-token absolute (e.g. a time or date); require a message.
				timePart = first;
				message = tokens.slice(1).join(" ").trim();
			}
		}
		if (!message) return null;
		const dueAt = parseAbsolute(timePart);
		if (dueAt === null) return null;
		return withTarget({ source: "absolute" as const, dueAt, message });
	}

	// Relative form.
	let delayTok: string;
	let message: string;
	const sep = splitOnDashDash(trimmed);
	if (sep) {
		[delayTok, message] = sep;
		delayTok = delayTok.trim();
		message = message.trim();
	} else {
		const space = trimmed.search(/\s/);
		if (space === -1) return null; // no message
		delayTok = trimmed.slice(0, space);
		message = trimmed.slice(space + 1).trim();
	}
	if (!delayTok || !message) return null;
	const delayMs = parseDelay(delayTok);
	if (delayMs === null) return null;
	return withTarget({ source: "relative" as const, delayMs, message });
}

/** Compute a due time (epoch ms) from tool schedule params. Exactly one timing
 *  selector must be provided, and numeric selectors must be finite & >= 0. */
export function computeDueAt(
	params: Pick<
		AgentSchedulerInput,
		"at" | "delaySeconds" | "delayMinutes" | "delayHours" | "delayDays"
	>,
	now: number,
): { dueAt: number; source: string } {
	const selectors: string[] = [];
	if (params.at) selectors.push("at");
	if (typeof params.delaySeconds === "number") selectors.push("delaySeconds");
	if (typeof params.delayMinutes === "number") selectors.push("delayMinutes");
	if (typeof params.delayHours === "number") selectors.push("delayHours");
	if (typeof params.delayDays === "number") selectors.push("delayDays");
	if (selectors.length !== 1) {
		throw new Error(
			selectors.length === 0
				? "Provide exactly one of: at, delaySeconds, delayMinutes, delayHours, delayDays."
				: `Provide exactly one timing selector; got ${selectors.length}: ${selectors.join(", ")}.`,
		);
	}
	const requireFinite = (v: number, name: string): number => {
		if (!Number.isFinite(v) || v < 0) {
			throw new Error(`${name} must be a finite non-negative number.`);
		}
		return v;
	};
	if (params.at) {
		const ms = parseAbsolute(params.at);
		if (ms === null) throw new Error(`Could not parse 'at' time: ${params.at}`);
		return { dueAt: ms, source: "absolute" };
	}
	if (typeof params.delaySeconds === "number") {
		return { dueAt: now + requireFinite(params.delaySeconds, "delaySeconds") * 1000, source: "delaySeconds" };
	}
	if (typeof params.delayMinutes === "number") {
		return { dueAt: now + requireFinite(params.delayMinutes, "delayMinutes") * 60_000, source: "delayMinutes" };
	}
	if (typeof params.delayHours === "number") {
		return { dueAt: now + requireFinite(params.delayHours, "delayHours") * 3_600_000, source: "delayHours" };
	}
	if (typeof params.delayDays === "number") {
		return { dueAt: now + requireFinite(params.delayDays, "delayDays") * 86_400_000, source: "delayDays" };
	}
	// Unreachable: exactly one selector is present and handled above.
	throw new Error("No timing selector provided.");
}

/** Enforce min/max delay bounds (loop + horizon guards). */
export function nudgeDueAt(dueAt: number, now: number): number {
	if (dueAt <= now) return now + MIN_DELAY_MS;
	if (dueAt > now + MAX_DELAY_MS) return now + MAX_DELAY_MS;
	return dueAt;
}

/** Human-readable relative delay. */
export function formatDelay(ms: number): string {
	const abs = Math.abs(ms);
	if (abs < 60_000) return `${Math.round(abs / 1000)}s`;
	if (abs < 3_600_000) return `${(abs / 60_000).toFixed(1)}m`;
	if (abs < 86_400_000) return `${(abs / 3_600_000).toFixed(1)}h`;
	return `${(abs / 86_400_000).toFixed(1)}d`;
}

/** Build the structured wake-up envelope delivered via sendUserMessage. */
export function buildWakeEnvelope(rec: WakeEnvelopeInput, deliveredAt: number): string {
	const dueIso = new Date(rec.dueAt).toISOString();
	const deliveredIso = new Date(deliveredAt).toISOString();
	const overdueByMs = Math.max(0, deliveredAt - rec.dueAt);
	const overdueBy = overdueByMs > 0 ? formatDelay(overdueByMs) : "0s";
	const originCwd = rec.originCwd ?? rec.originCwdKey ?? "(unknown)";
	const originSession = rec.originSessionFile ?? "(unavailable)";
	const targetSession = deliveryTargetSessionFile(rec);
	const targetText = targetSession ?? "(any session in origin cwd)";
	const label = rec.label ? ` (${rec.label})` : "";
	return [
		"[Agent Scheduler Wake-Up]",
		`Schedule: #${rec.id}${label}`,
		...(rec.claimToken ? [`Claim: ${rec.claimToken}`] : []),
		`Due at: ${dueIso}`,
		`Delivered at: ${deliveredIso}`,
		`Overdue by: ${overdueBy} (${overdueByMs}ms)`,
		`Origin cwd: ${originCwd}`,
		`Origin session: ${originSession}`,
		`Target session: ${targetText}`,
		...(targetSession
			? [
					"Routing guard: If the current session file does not match the target session, refuse this wake-up and do not perform the task.",
				]
			: []),
		"",
		"Task:",
		rec.message,
	].join("\n");
}

/** Format a schedule for display. */
export function formatSchedule(s: ScheduleRecord, now: number): string {
	const due = new Date(s.dueAt).toISOString();
	const delta = s.dueAt - now;
	const when =
		s.status === "pending"
			? delta > 0
				? `in ${formatDelay(delta)}`
				: `overdue by ${formatDelay(-delta)}`
			: "";
	const label = s.label ? ` ${JSON.stringify(s.label)}` : "";
	const overdue = s.overdue ? " (overdue)" : "";
	const reason = s.failureReason ? ` :: ${s.failureReason}` : "";
	const target = deliveryTargetSessionFile(s);
	const routed = target ? ` -> ${target}` : "";
	return `#${s.id} [${s.status}]${overdue} due ${due}${when ? ` (${when})` : ""}${label}${routed}${reason}`;
}

/** Return an empty store. */
export function emptyStore(): SchedulerStore {
	return { version: 1, schedules: {}, nextSeq: 1 };
}

/** No semantic inference: only a bounded, explicit authorization record is accepted. */
function validRemainingObligation(value: unknown): value is NonNullable<WorkState["remainingObligation"]> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const r = value as Record<string, unknown>;
	return Object.keys(r).length === 3 && ["id", "parentScope", "task"].every(key =>
		typeof r[key] === "string" && (r[key] as string).trim().length > 0
		&& (r[key] as string).trim() === r[key] && (r[key] as string).length <= (key === "id" ? 200 : 2000));
}

const WATCHDOG_CADENCE = 15 * 60_000;
const WATCHDOG_BODY = "you're idle with work outstanding: update RESUME.md and carry on";
function validWatchdog(w: any): w is WatchdogState {
	return !!w && w.version === 1 && typeof w.enabled === "boolean" && typeof w.suppressed === "boolean"
		&& Number.isSafeInteger(w.controlRevision) && w.controlRevision >= 0 && Number.isSafeInteger(w.epoch) && w.epoch >= 0
		&& Array.isArray(w.slots) && w.slots.length <= 2 && new Set(w.slots.map((s: any) => s?.requestId)).size === w.slots.length
		&& w.slots.every((s: any) => s && /^watchdog-[a-f0-9]{32}$/.test(s.requestId) && ["reserved", "queued", "delivered", "uncertain", "refused"].includes(s.outcome)
			&& Number.isInteger(s.quietMinutes) && s.quietMinutes >= 30 && s.quietMinutes <= 1440);
}
function validProgress(p: any): p is ProgressState {
	return !!p && p.version === 1 && Number.isSafeInteger(p.epoch) && p.epoch >= 0 && p.epoch <= 64
		&& typeof p.reference === "string" && p.reference.length <= 200 && Array.isArray(p.history) && p.history.length === p.epoch
		&& p.history.every((h: any, i: number) => h && h.epoch === i && typeof h.reference === "string" && h.reference.length <= 200
			&& (h.consumed === 0 || h.consumed === 1) && typeof h.status === "string" && h.status.length <= 200);
}

/** Validate/normalize a parsed store object, preserving new optional fields. */
export function normalizeStore(parsed: unknown): SchedulerStore {
	if (!parsed || typeof parsed !== "object") return emptyStore();
	const obj = parsed as Partial<SchedulerStore>;
	const store: SchedulerStore = {
		version: 1,
		schedules: {},
		nextSeq: typeof obj.nextSeq === "number" && obj.nextSeq > 0 ? obj.nextSeq : 1,
	};
	if (obj.recovery !== undefined) {
		const r = obj.recovery;
		const valid = r && r.version === 1 && typeof r.blocked === "boolean" && r.works && typeof r.works === "object"
			&& !Array.isArray(r.works) && Object.keys(r.works).length <= 128
			&& Object.entries(r.works).every(([key, w]) => w && w.sessionKey === key
				&& [w.sessionKey, w.sessionId, w.workId, w.anchor, w.route].every(v => typeof v === "string" && v.length > 0)
				&& ["provisional", "active", "paused", "stopped", "done"].includes(w.state)
				&& [w.nextTask, w.question, w.defaultAnswer, w.status].every(v => typeof v === "string")
				&& (w.completedStep === undefined || (typeof w.completedStep === "string" && w.completedStep.length <= 2000))
				&& (w.remainingObligation === undefined || validRemainingObligation(w.remainingObligation))
				&& ["none", "live", "unknown"].includes(w.worker) && ["clear", "unknown"].includes(w.mutation)
				&& (w.consumed === 0 || w.consumed === 1) && Number.isInteger(w.reminders) && w.reminders >= 0 && w.reminders <= 2);
		store.recovery = valid ? r : { version: 1, blocked: true, works: {} };
		if (valid) for (const w of Object.values(r.works)) {
			if (w.watchdog !== undefined && !validWatchdog(w.watchdog)) {
				w.watchdog = { version: 1, enabled: false, suppressed: true, controlRevision: 0, epoch: 0, slots: [] };
				w.progressDisabled = true; w.watchdogDisabled = true;
			}
			if (w.progress !== undefined && !validProgress(w.progress)) w.progressDisabled = true;
			if (w.revision !== undefined && (!Number.isSafeInteger(w.revision) || w.revision < 0)) { w.revision = 0; w.progressDisabled = true; if (w.watchdog) w.watchdog.suppressed = true; w.watchdogDisabled = true; }
		}
	}
	const records = obj.schedules;
	if (records && typeof records === "object") {
		for (const [id, rec] of Object.entries(records)) {
			if (!rec || typeof rec !== "object") continue;
			const r = rec as Partial<ScheduleRecord>;
			if (typeof r.id !== "string" || typeof r.dueAt !== "number") continue;
			store.schedules[id] = {
				id: r.id,
				kind: r.kind,
				incident: r.incident,
				watchdogOwner: r.watchdogOwner,
				recoveryOwner: r.recoveryOwner,
				recoveryConditional: r.recoveryConditional === true,
				coordinatorOwner: r.coordinatorOwner,
				successorInMinutes: r.successorInMinutes,
				successorId: r.successorId,
				predecessorId: r.predecessorId,
				message: typeof r.message === "string" ? r.message : "",
				label: r.label,
				dueAt: r.dueAt,
				createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(),
				status: (r.status as ScheduleStatus) || "pending",
				originCwdKey: typeof r.originCwdKey === "string" ? r.originCwdKey : "",
				originCwd: r.originCwd,
				originSessionFile: r.originSessionFile,
				targetSessionFile: r.targetSessionFile,
				localRetargetSessionId: typeof r.localRetargetSessionId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.localRetargetSessionId) ? r.localRetargetSessionId : undefined,
				createdBy: r.createdBy,
				updatedAt: r.updatedAt,
				claimToken: r.claimToken,
				triggeredAt: r.triggeredAt,
				deliveredAt: r.deliveredAt,
				deliveryEntryId: r.status === 'delivered' && typeof r.deliveryEntryId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.deliveryEntryId) ? r.deliveryEntryId : undefined,
				cancelledAt: r.cancelledAt,
				failureReason: r.failureReason,
				overdue: r.overdue,
				attempt: r.attempt,
			};
			const normalized = store.schedules[id];
			const invalidDelay = r.successorInMinutes !== undefined && (typeof r.successorInMinutes !== "number"
				|| !Number.isFinite(r.successorInMinutes) || r.successorInMinutes < 1 || r.successorInMinutes > 120
				|| ![r.targetSessionFile, r.originSessionFile].some(value => typeof value === "string" && value.trim().length > 0));
			const invalidIdentity = [r.successorId, r.predecessorId].some(value => value !== undefined
				&& (typeof value !== "string" || !value.trim() || value.trim() !== value || value === r.id));
			const settle = id.startsWith('settle-') || r.kind === 'settle-inspection-v1' || r.incident !== undefined;
			const invalidSettle = settle && !(id === r.id && id.startsWith('settle-') && r.kind === 'settle-inspection-v1'
				&& typeof r.targetSessionFile === 'string' && !!r.targetSessionFile && r.targetSessionFile === r.originSessionFile
				&& (r.incident?.refresh === true ? r.recoveryOwner === undefined && r.incident.statusRoute === undefined :
					r.incident?.refresh === undefined && r.recoveryOwner?.sessionKey === normalizeSessionFileKey(r.targetSessionFile) && typeof r.recoveryOwner.workId === 'string' && !!r.recoveryOwner.workId)
				&& r.incident && [r.incident.sessionId,r.incident.branchEntry,r.incident.run].every(v => typeof v === 'string' && v.length > 0 && v.length <= 128)
				&& (r.incident.additionalRefreshRuns === undefined || ((r.incident.refresh === true || r.incident.statusRoute !== undefined)
					&& Array.isArray(r.incident.additionalRefreshRuns)
					&& r.incident.additionalRefreshRuns.length + Number(r.incident.refresh === true) <= MAX_REFRESH_RUNS
					&& r.incident.additionalRefreshRuns.every(run => typeof run === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(run))
					&& new Set([r.incident.run, ...r.incident.additionalRefreshRuns]).size === r.incident.additionalRefreshRuns.length + 1))
				&& (r.incident.statusRoute === undefined || (typeof r.incident.statusRoute === 'string' && r.incident.statusRoute.length > 0 && r.incident.statusRoute.length <= 8192))
				&& r.watchdogOwner === undefined && r.coordinatorOwner === undefined && r.successorInMinutes === undefined && r.successorId === undefined && r.predecessorId === undefined);
			const invalidCheck = !settle && (r.kind !== undefined || r.watchdogOwner !== undefined) && (r.kind !== "watchdog-v1" || !r.watchdogOwner
				|| ![r.watchdogOwner.sessionKey, r.watchdogOwner.sessionId, r.watchdogOwner.workId].every(v => typeof v === "string" && !!v)
				|| !deliveryTargetSessionFile(r) || r.recoveryOwner !== undefined || r.successorInMinutes !== undefined);
			if (invalidDelay || invalidIdentity || invalidCheck || invalidSettle) {
				normalized.status = "failed";
				normalized.failureReason = [r.failureReason, "Invalid persisted successor contract; delivery refused."].filter(Boolean).join("; ");
				delete normalized.successorInMinutes;
				delete normalized.successorId;
				delete normalized.predecessorId;
			}
		}
	}
	return store;
}

/** Resolve a schedule id from a full id or a unique prefix.
 *  Returns `{ id }` on success or `{ error }` when missing/ambiguous. */
export function resolveScheduleId(
	store: SchedulerStore,
	input: string,
): { id: string } | { error: string } {
	const key = input.trim();
	if (!key) return { error: "id is required." };
	if (store.schedules[key]) return { id: key };
	const matches = Object.keys(store.schedules)
		.filter((id) => id.startsWith(key))
		.sort();
	if (matches.length === 1) return { id: matches[0] };
	if (matches.length === 0) return { error: `no schedule matching ${key}` };
	const shown = matches.slice(0, 5).join(", ");
	const more = matches.length > 5 ? "…" : "";
	return { error: `ambiguous id ${key}: ${shown}${more}` };
}

/** Shared by tool and command, under the existing store transaction. */
export function cancelSchedule(store: SchedulerStore, input: string): { ok: true; id: string } | { ok: false; reason: string } {
	const resolved = resolveScheduleId(store, input);
	if ("error" in resolved) return { ok: false, reason: resolved.error };
	const rec = store.schedules[resolved.id];
	if (rec.status === "cancelled") return { ok: false, reason: "already cancelled" };
	if (rec.status === "delivered") return { ok: false, reason: "already delivered" };
	if (rec.status === "delivering") return { ok: false, reason: "currently delivering" };
	const now = Date.now();
	rec.status = "cancelled";
	rec.cancelledAt = now;
	rec.updatedAt = now;
	const successor = rec.successorId ? store.schedules[rec.successorId] : undefined;
	if (successor?.status === "pending" && successor.predecessorId === rec.id
		&& successor.originCwdKey === rec.originCwdKey
		&& deliveryTargetSessionFile(successor) === deliveryTargetSessionFile(rec)) {
		successor.status = "cancelled";
		successor.cancelledAt = now;
		successor.updatedAt = now;
	}
	return { ok: true, id: resolved.id };
}

/** Prune terminal records older than RETENTION_MS and enforce MAX_RECORDS. */
export function pruneStore(store: SchedulerStore, now = Date.now()): void {
	const keep: ScheduleRecord[] = [];
	const terminal: ScheduleRecord[] = [];
	for (const rec of Object.values(store.schedules)) {
		if (rec.status === "pending" || rec.status === "delivering") {
			keep.push(rec);
		} else {
			terminal.push(rec);
		}
	}
	// Drop terminal records past retention.
	const fresh = terminal.filter((r) => {
		const ts = r.deliveredAt ?? r.cancelledAt ?? r.updatedAt ?? r.createdAt;
		return now - ts < RETENTION_MS;
	});
	// Enforce hard cap, dropping oldest terminal first.
	if (fresh.length > MAX_RECORDS) {
		fresh.sort(
			(a, b) =>
				(a.deliveredAt ?? a.cancelledAt ?? a.updatedAt ?? a.createdAt) -
				(b.deliveredAt ?? b.cancelledAt ?? b.updatedAt ?? b.createdAt),
		);
		fresh.splice(0, fresh.length - MAX_RECORDS);
	}
	const next: Record<string, ScheduleRecord> = {};
	for (const r of [...keep, ...fresh]) next[r.id] = r;
	store.schedules = next;
}

// ---------------------------------------------------------------------------
// Storage paths
// ---------------------------------------------------------------------------

/** Resolve store + lock paths under the agent dir. Exported for tests. */
export function getSchedulerPaths(): { dir: string; store: string; lock: string } {
	const dir = getAgentDir();
	return {
		dir,
		store: join(dir, "scheduler.json"),
		lock: join(dir, "scheduler.lock"),
	};
}

function randomHex(bytes: number): string {
	return randomBytes(bytes).toString("hex");
}

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

function sessionLeaseDir(): string {
	return storeOwner.storagePaths().leases;
}

async function defaultProbeSessionFile(sessionFile: string): Promise<SessionFileProbe> {
	storeOwner.assertStorage();
	if (storeOwner.isRestrictedStorage() && !storeOwner.ownsSchedulerSessionFile(sessionFile)) return "unknown";
	try {
		await fsp.access(sessionFile);
		return "present";
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		return code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unknown";
	}
}

function probeProcessLiveness(pid: number): ProcessLiveness {
	if (!Number.isSafeInteger(pid) || pid <= 0) return "unknown";
	try {
		process.kill(pid, 0);
		return "live";
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ESRCH" ? "dead" : "unknown";
	}
}

function parseSessionLease(value: unknown): SchedulerSessionLease | undefined {
	if (!value || typeof value !== "object") return undefined;
	const lease = value as Partial<SchedulerSessionLease>;
	if (
		lease.version !== 1 ||
		typeof lease.leaseId !== "string" ||
		!Number.isSafeInteger(lease.pid) ||
		typeof lease.cwd !== "string" ||
		typeof lease.updatedAt !== "number" ||
		(lease.sessionFile !== undefined && typeof lease.sessionFile !== "string")
	) return undefined;
	return lease as SchedulerSessionLease;
}

/** Find the newest replacement-session identity published by this Pi process.
 *  A second runtime in the same process can publish the lease before the
 *  session manager exposes its new JSONL path to this lifecycle callback. */
async function ownLeasedSessionFile(
	cwd: string | undefined,
	previousSessionFile: string,
): Promise<string | undefined> {
	storeOwner.assertStorage();
	if (!cwd || storeOwner.isRestrictedStorage()) return undefined;
	let names: string[];
	try {
		names = await fsp.readdir(sessionLeaseDir());
	} catch {
		return undefined;
	}
	let newest: SchedulerSessionLease | undefined;
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const lease = parseSessionLease(
				JSON.parse(await fsp.readFile(join(sessionLeaseDir(), name), "utf8")),
			);
			const candidate = lease?.sessionFile?.trim();
			if (
				!lease ||
				lease.pid !== process.pid ||
				normalizeCwdKey(lease.cwd) !== normalizeCwdKey(cwd) ||
				!candidate ||
				normalizeSessionFileKey(candidate) === normalizeSessionFileKey(previousSessionFile)
			) continue;
			if (!newest || lease.updatedAt > newest.updatedAt) newest = lease;
		} catch {
			// A partially-written or concurrently-removed lease is not authoritative.
		}
	}
	return newest?.sessionFile?.trim() || undefined;
}

/** Observe scheduler runtimes across Pi processes through their process-bound leases. */
async function observeLeasedSessionProcesses(): Promise<SessionProcessObservationSnapshot> {
	storeOwner.assertStorage();
	if (storeOwner.isRestrictedStorage()) return storeOwner.observeSchedulerGenerations();
	let names: string[];
	try {
		names = await fsp.readdir(sessionLeaseDir());
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT"
			? { certainty: "complete", observations: [] }
			: { certainty: "unknown", observations: [] };
	}
	const observations: SessionProcessObservation[] = [];
	let certainty: SessionProcessObservationSnapshot["certainty"] = "complete";
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const lease = parseSessionLease(
				JSON.parse(await fsp.readFile(join(sessionLeaseDir(), name), "utf8")),
			);
			if (!lease) {
				certainty = "unknown";
				continue;
			}
			observations.push({
				cwd: lease.cwd,
				sessionFile: lease.sessionFile,
				pid: lease.pid,
				liveness: probeProcessLiveness(lease.pid),
			});
		} catch {
			certainty = "unknown";
		}
	}
	return { certainty, observations };
}

function resolveSchedulerDependencies(
	dependencies: SchedulerDependencies,
): ResolvedSchedulerDependencies {
	return {
		probeSessionFile: dependencies.probeSessionFile ?? defaultProbeSessionFile,
		observeSessionProcesses:
			dependencies.observeSessionProcesses ?? observeLeasedSessionProcesses,
	};
}

/**
 * Mandatory admitted mutation lock. One exclusive attempt, with exact owned
 * handle/file cleanup. No polling, deadline or stale takeover.
 */
async function withLock<T>(
	lockPath: string,
	fn: () => Promise<T>,
): Promise<T> {
	return storeOwner.serializeSchedulerMutation(async () => {
		storeOwner.assertStorage();
		const fh = await fsp.open(lockPath, "wx");
		try {
			await fh.writeFile(`${process.pid}\n${Date.now()}\n`, "utf8");
			return await fn();
		} finally {
			try { await fh.close(); } finally { await fsp.unlink(lockPath); }
		}
	});
}

/** Read the store without locking (rename makes reads atomic). */
async function readStoreRaw(readOnly = false, recoveryObservation?: { available: boolean }): Promise<SchedulerStore> {
	const { store: storePath, dir } = storeOwner.storagePaths();
	if (!readOnly) try {
		await fsp.mkdir(dir, { recursive: true });
	} catch (error) {
		if (storeOwner.isStaleSchedulerEpoch(error)) throw error;
	}
	try {
		const raw = await fsp.readFile(storePath, "utf8");
		const parsed = JSON.parse(raw);
		if (!parsed || parsed.version !== 1 || !parsed.schedules || typeof parsed.schedules !== "object"
			|| !Number.isSafeInteger(parsed.nextSeq) || parsed.nextSeq < 1) throw new Error("Invalid scheduler store");
		if (Array.isArray(parsed.schedules) || Object.entries(parsed.schedules).some(([id, value]) => {
			const rec = value as Partial<ScheduleRecord> | null;
			return !rec || rec.id !== id || typeof rec.dueAt !== "number" || !Number.isFinite(rec.dueAt)
				|| !["pending", "delivering", "delivered", "cancelled", "failed"].includes(rec.status ?? "");
		})) throw new Error("Incomplete scheduler discovery");
		const recoveryBytes = JSON.stringify(parsed.recovery);
		// Validation must not normalize the observed recovery bytes (the ordinary
		// mutating reader retains its existing behavior). Schedule facts stand on
		// their own; an invalid recovery component is never an empty work ledger.
		const normalized = normalizeStore(readOnly ? JSON.parse(raw) : parsed);
		if (recoveryObservation) recoveryObservation.available = recoveryBytes === JSON.stringify(normalized.recovery);
		if (readOnly && (Object.keys(parsed).some(k => !["version", "schedules", "nextSeq", "recovery"].includes(k))
			|| Object.entries(parsed.schedules).some(([id, value]) => {
				const rec = value as ScheduleRecord, checked = normalized.schedules[id];
				return !rec.id || typeof rec.message !== "string" || !Number.isFinite(rec.createdAt) || typeof rec.originCwdKey !== "string" || !rec.originCwdKey.trim()
					|| [rec.originSessionFile, rec.targetSessionFile].some(v => v !== undefined && (typeof v !== "string" || !v.trim()))
					|| Object.entries(rec).some(([k, v]) => JSON.stringify(v) !== JSON.stringify((checked as any)[k]));
			}))) throw new Error("Unsupported scheduler observation");
		return readOnly ? parsed : normalized;
	} catch (e) {
		const err = e as NodeJS.ErrnoException;
		if (storeOwner.isStaleSchedulerEpoch(e)) throw e;
		if (!readOnly && err.code === "ENOENT") return emptyStore();
		// An established unreadable/corrupt store is NOT first use. Never replace
		// it with fresh recovery authority (or destroy ordinary schedules).
		throw new Error("Scheduler storage unavailable; automatic recovery disabled.");
	}
}

/** Rename a prepared store into place, tolerating brief Windows file contention. */
async function replaceStoreAtomic(tmp: string, storePath: string): Promise<void> {
	for (let retry = 0; ; retry += 1) {
		try {
			await fsp.rename(tmp, storePath);
			return;
		} catch (error) {
			if (storeOwner.isRestrictedStorage()) throw error;
			const code = (error as NodeJS.ErrnoException).code;
			const delay = STORE_RENAME_RETRY_DELAYS_MS[retry];
			if (
				!code ||
				!WINDOWS_RENAME_CONTENTION_CODES.has(code) ||
				delay === undefined
			) {
				throw error;
			}
			await sleep(delay);
		}
	}
}

/** Atomic write: unique temp file -> rename. Caller must hold the lock. */
async function writeStoreAtomic(store: SchedulerStore, committed?: () => void): Promise<void> {
	const { store: storePath, dir } = storeOwner.storagePaths();
	pruneStore(store);
	await fsp.mkdir(dir, { recursive: true });
	const data = JSON.stringify(store, null, 2);
	const tmp = `${storePath}.${process.pid}.${randomHex(6)}.tmp`;
	try {
		await fsp.writeFile(tmp, data, "utf8");
		await replaceStoreAtomic(tmp, storePath);
		committed?.();
	} finally {
		// A successful rename consumes the temp path. On failure, remove only our
		// private temp file; refusal before acquisition has nothing to clean up.
		await fsp.discardStoreTemp(tmp);
	}
}

/** Lock + read + mutate + write. */
async function mutateStore<T>(
	fn: (store: SchedulerStore) => Promise<T> | T,
): Promise<T> {
	const { lock: lockPath } = storeOwner.storagePaths();
	let committed = false, result: T;
	try {
		return await withLock(lockPath, async () => {
			const store = await readStoreRaw();
			result = await fn(store);
			await writeStoreAtomic(store, () => { committed = true; });
			return result;
		});
	} catch (cause) {
		// Cleanup failure must still reject, without reporting a known commit as
		// not written. This disposition grants no subsequent forward permission.
		if (committed) throw Object.assign(new Error("Scheduler mutation committed; cleanup unavailable", { cause }),
			{ committed: true as const, result: result! });
		throw cause;
	}
}

/** Best-effort origin session file for new records. */
function sessionFileOf(ctx: ExtensionContext | undefined): string | undefined {
	if (!ctx) return undefined;
	try {
		return ctx.sessionManager?.getSessionFile();
	} catch {
		return undefined;
	}
}

function resolveRequestedTargetSession(
	input: string | undefined,
	ctx: ExtensionContext,
): { targetSessionFile?: string; error?: string } {
	if (input === undefined) return {};
	const trimmed = input.trim();
	if (!trimmed) return { error: "targetSessionFile must not be empty." };
	if (trimmed.toLowerCase() === "current") {
		const current = sessionFileOf(ctx);
		return current
			? { targetSessionFile: current }
			: { error: "The current session has no durable session file to target." };
	}
	return { targetSessionFile: resolve(ctx.cwd, trimmed) };
}

// ---------------------------------------------------------------------------
// Runtime (session-scoped)
// ---------------------------------------------------------------------------

const SCHEDULER_PARTICIPANT = "agent-scheduler-v1";
interface SchedulerGeneration {
	ctx: ExtensionContext;
	cwd: string;
	binding?: CooperativeParticipantBinding;
	lease?: CooperativeParticipantLease;
	manager: ExtensionContext["sessionManager"];
	id: string;
	file?: string;
	retiring: boolean;
	shutdown?: Promise<void>;
	revision: number;
	epoch: number;
	discovery: number;
	reads: number;
	known: boolean;
	due: number[];
	uncertain: boolean;
	delivering: boolean;
	owned: Set<Promise<unknown>>;
}
interface SchedulerOwner {
	generation: SchedulerGeneration;
	children: Promise<unknown>[];
	active: boolean;
	version: number;
	done: Promise<unknown>;
}

class SchedulerRuntime {
	/** Active timer handle (single, session-scoped). */
	private timer: ReturnType<typeof setTimeout> | undefined;
	/** Deferred session-start drain handle (startup/new/resume). Tracked so it
	 *  is cleared on session_shutdown like the wake timer. Not cleared in
	 *  clearTimer() so a tool rearm during the drain window can't cancel it. */
	private drainTimer: ReturnType<typeof setTimeout> | undefined;
	/** Id the current timer is aimed at, for cancellation checks. */
	private armedId: string | undefined;
	/** Current session cwd and file, captured from lifecycle/tool contexts. */
	private cwd: string | undefined;
	private sessionFile: string | undefined;
	/** Suppresses re-entrancy in the timer fire path. */
	private firing: SchedulerOwner | undefined;
	/** When set, pending records with dueAt <= this are suppressed (not armed
	 *  or timer-fired) for the rest of the session. Used only for forks, where an
	 *  old wake-up must not be injected into a cloned conversation. */
	private suppressOverdueDueAtOrBefore: number | undefined;
	/** Invalidates older overlapping async arm attempts so only one timer wins. */
	private armRevision = 0;
	/** Set as soon as ordinary input begins. A due timer must then wait for
	 *  agent_settled instead of starting an overlapping prompt during tool work. */
	private boundaryBlocked = false;
	private pendingInputs = new Set<object>();
	private wakeBoundary?: PendingDeliveryConfirmation;
	private get boundaryReserved(): boolean { return this.boundaryBlocked || !!this.wakeBoundary || this.pendingInputs.size !== 0; }
	private switchHeld: SchedulerGeneration | undefined;
	/** Claimed records remain here until their wake user entry is observable in
	 *  the durable session tree. Calling sendUserMessage is not confirmation. */
	private pendingConfirmations = new Map<string, PendingDeliveryConfirmation>();
	private leaseId: string | undefined;
	private participation: SchedulerGeneration | undefined;
	private leasePath: string | undefined;
	private leaseCleanup: (() => Promise<void>) | undefined;
	private generation = 0;
	private inputRevision = 0;
	private closed = false;

	private recoveryGuard: { generation: number; inputRevision: number; work: WorkState; terminal?: boolean; claim?: PendingDeliveryConfirmation } | undefined;
	private finalAssistant: { stopReason?: string; errorMessage?: string } | undefined;
	private established = new Set<string>();
	private recoveryUnavailable = false;
	private recoveryDiagnosticShown = false;
	private lastAcceptedUserId: string | undefined;
	private watchdogRevision = 0;
	private watchdogSuppressed = false;
	private watchdogResponse = false;
	private watchdogFailed = false;
	private noWakeWarning?: string;
	private resumeSizeWarning?: number;
	private settledStopRequested = false;
	private operations = new Map<string, { sessionKey: string; sessionId: string; workId: string; route: string; anchor: string }>();

	private bridge(action: string, data: any = {}): Promise<any> {
		let reply: Promise<any> | undefined;
		this.pi.events.emit(`item15:${action}`, { ...data, reply: (value: any) => { reply = Promise.resolve(value); } });
		return reply ?? Promise.resolve(undefined);
	}
	private failWatchdog(owner: SchedulerOwner, ctx?: ExtensionContext): void {
		if (owner.version !== this.generation || this.participation !== owner.generation) return;
		if (!this.participation || !this.valid(this.participation, ctx ?? this.participation.ctx)) return;
		this.participation.uncertain = true;
		this.watchdogFailed = true;
		this.invalidateWatchdog(true);
		try { this.pi.appendEntry("scheduler-watchdog-unavailable-v1", { sessionId: ctx?.sessionManager.getSessionId() }); } catch { /* local latch is still authoritative */ }
	}
	async stopWatchdog(owner: SchedulerOwner, ctx?: ExtensionContext): Promise<void> {
		this.invalidateWatchdog(true);
		try { await this.mutate(owner, store => {
			const key = this.sessionFile && normalizeSessionFileKey(this.sessionFile), w = key && store.recovery?.works[key];
			if (w?.watchdog) { w.watchdog.suppressed = true; w.watchdog.controlRevision++; w.revision = (w.revision ?? 0) + 1; }
			for (const s of Object.values(store.schedules)) if (s.kind === "watchdog-v1" && s.status === "pending" && this.matchesCurrentSession(s)) {
				s.status = "cancelled"; s.cancelledAt = Date.now();
			}
		}); } catch { this.failWatchdog(owner, ctx); }
	}
	private invalidateWatchdog(suppress = false, notifyBridge = true): void {
		this.watchdogRevision++;
		if (suppress) this.watchdogSuppressed = true;
		if (notifyBridge) this.pi.events.emit("item15:invalidate", { suppress });
	}

	constructor(
		private readonly pi: ExtensionAPI,
		private readonly dependencies: ResolvedSchedulerDependencies,
		private readonly directory: string,
		private readonly capability: unknown,
	) {
		storeOwner.registerSchedulerCleanup(capability, () => this.onSessionShutdown(), () => {
			this.recoveryUnavailable = true;
			const g = this.participation;
			if (g) { g.known = false; g.uncertain = true; g.revision++; }
		}, (signal?: AbortSignal) => this.holdForSwitch(signal));
		if (capability !== undefined) storeOwner.registerSettleReceiver(capability, signal => this.ensureTerminalCheck(signal), run => this.readArmedCoverage(run));
	}

	private terminalPending?: { key: string; result: Promise<'accepted' | 'unavailable' | 'ineligible'> };

	private refreshRuns(incident: NonNullable<ScheduleRecord['incident']>): string[] {
		return [...(incident.refresh ? [incident.run] : []), ...(Array.isArray(incident.additionalRefreshRuns) ? incident.additionalRefreshRuns : [])];
	}

	private refreshMessage(runs: string[]): string {
		const lookups = runs.map(run => {
			const file = outcomePath(run);
			return file ? `Refresh request: ${run}\nRead this exact outcome first: ${JSON.stringify(file)}.` :
				'Exact refresh request ID unavailable; its outcome is unknown. Do not substitute the shared diagnostics.';
		});
		return `Read-only refresh check-in: report status only.\n${lookups.join('\n')}\nVerify each record's requestId before reporting veto, publication and kickoff separately. Missing or mismatched evidence is unknown.\nShutdown does not establish kickoff or resumed work. No retry, kickoff or work replay.`;
	}
	private isLocalOrdinaryWake(rec: ScheduleRecord, ctx: ExtensionContext): boolean {
		const file = ctx.sessionManager.getSessionFile();
		return !!file && !rec.kind && !rec.incident && !rec.watchdogOwner && !rec.recoveryOwner && !rec.coordinatorOwner
			&& (rec.targetSessionFile ?? rec.originSessionFile) === file
			&& (rec.originSessionFile === file || rec.localRetargetSessionId === ctx.sessionManager.getSessionId())
			&& this.matchesCurrentSession(rec);
	}

	private confirmedOrdinaryWake(store: SchedulerStore, ctx: ExtensionContext, entry: SessionEntry | undefined): ScheduleRecord | undefined {
		if (entry?.type !== 'message' || entry.message.role !== 'user' || !entry.id) return;
		const text = this.messageText(entry.message), id = /^\[Agent Scheduler Wake-Up\]\nSchedule: #(sched-[a-z0-9]+-[a-f0-9]{6})(?:\s|$)/.exec(text)?.[1];
		const rec = id && store.schedules[id];
		if (rec && rec.id === id && rec.status === 'delivered' && rec.deliveryEntryId === entry.id
			&& rec.claimToken && rec.triggeredAt && rec.deliveredAt && this.isLocalOrdinaryWake(rec, ctx)
			&& text === buildWakeEnvelope(rec, rec.triggeredAt)) return rec;
	}

	// The envelope is a lookup hint, not a grant. Match the latest user entry
	// to an ordinary, confirmed delivery and separately verify current work.
	private scheduledSource(store: SchedulerStore, ctx: ExtensionContext): string | undefined {
		const identity = this.identity(ctx);
		const work = identity && store.recovery?.works[identity.sessionKey];
		if (!work || store.recovery?.blocked || this.recoveryUnavailable || work.state !== 'active' || work.consumed || !this.eligible(work, ctx)
			|| !(work.remainingObligation?.task.trim() || work.nextTask.trim()) || work.worker !== 'none' || work.mutation !== 'clear') return;
		const entry = ctx.sessionManager.getBranch().slice().reverse().find(e => e.type === 'message' && e.message.role === 'user');
		const rec = this.confirmedOrdinaryWake(store, ctx, entry);
		if (rec) return JSON.stringify([work.workId,rec.deliveryEntryId,rec.id,rec.claimToken]);
	}

	private ensureTerminalCheck({run, reason, startedByCustomMessage}: import('./store-owner.cjs').SchedulerSettleSignal): Promise<'accepted' | 'unavailable' | 'ineligible'> {
		const scheduled = reason === 'uncovered-work', refresh = reason === 'refresh-error';
		const customFailure = startedByCustomMessage === true && (reason === 'provider-error' || reason === 'settle-error');
		const allowed = (ctx: ExtensionContext) => customFailure || this.terminalCheckAllowed(ctx, refresh);
		const g = this.participation;
		if (!g || !this.valid(g) || this.recoveryGuard || this.switchHeld || !allowed(g.ctx)) return Promise.resolve('ineligible');
		const ctx = g.ctx, leaf = () => ctx.sessionManager.getBranch().at(-1)?.id ?? (refresh ? 'empty' : undefined), branchEntry = leaf();
		const key = JSON.stringify([this.generation,g.id,branchEntry,run,reason,customFailure]);
		if (this.terminalPending) return this.terminalPending.key === key ? this.terminalPending.result : Promise.resolve('unavailable');
		const stable = () => this.valid(g) && !this.switchHeld && !g.uncertain && !this.firing && !this.pendingConfirmations.size && !this.recoveryGuard
			&& !ctx.signal?.aborted && allowed(ctx) && leaf() === branchEntry;
		const result = (async (): Promise<'accepted' | 'unavailable' | 'ineligible'> => {
			const source = scheduled ? await this.track(ctx, async owner => {
				const store = await readStoreRaw(true); this.check(owner);
				return stable() ? this.scheduledSource(store,ctx) : undefined;
			}) : undefined;
			if (scheduled && !source) return 'ineligible';
			if (await this.readArmedCoverage(run, refresh)) return stable() ? 'accepted' : 'unavailable';
			if (!stable() || !branchEntry || !g.file) return 'unavailable';
			const id = await this.track(ctx, async owner => {
				const booked = await this.persistCurrentMutation(owner, store => {
					if (!stable()) return;
					if (scheduled && this.scheduledSource(store,ctx) !== source) return false;
					const records = Object.values(store.schedules);
					const identity = this.identity(ctx);
					const exactUnclaimed = (s: ScheduleRecord) => s.status === 'pending' && !s.claimToken && !s.triggeredAt
						&& !s.coordinatorOwner && !s.watchdogOwner && !s.successorInMinutes && !s.predecessorId && !s.successorId
						&& s.originSessionFile === g.file && s.targetSessionFile === g.file && this.matchesCurrentSession(s);
					const staleInspection = (s: ScheduleRecord) => exactUnclaimed(s) && s.kind === 'settle-inspection-v1'
						&& s.incident?.sessionId === g.id && !this.inspectionCurrent(store, s, ctx);
					const w = identity && store.recovery?.works[identity.sessionKey];
					// Legacy coverage has no incident fence. Only the exact unclaimed
					// inspection of this session's work may be replaced, not an ordinary wake.
					const legacy = records.filter(s => w && w.sessionId === g.id && w.sessionKey === identity?.sessionKey
						&& exactUnclaimed(s) && !s.kind && !s.incident
						&& s.recoveryOwner?.sessionKey === w.sessionKey && s.recoveryOwner.workId === w.workId);
					const superseded = new Set([...legacy, ...records.filter(staleInspection)]);
					const retire = (rows: Set<ScheduleRecord>, now: number) => {
						for (const s of rows) { s.status = 'cancelled'; s.cancelledAt = s.updatedAt = now; }
					};
					const now = Date.now();
					const competingWake = (s: ScheduleRecord) => s.kind !== 'watchdog-v1' && this.matchesCurrentSession(s)
						&& (s.status === 'delivering' || s.status === 'pending' && ((!refresh && s.recoveryOwner) || s.dueAt <= now + 300_000));
					if (refresh) {
						const inspections = records.filter(s => s.kind === 'settle-inspection-v1' && s.targetSessionFile === g.file
							&& this.matchesCurrentSession(s) && s.incident?.sessionId === g.id);
						const prior = inspections.find(s => this.refreshRuns(s.incident!).includes(run));
						if (prior) return prior.status === 'pending' ? prior.id : false;
						const open = inspections.find(s => exactUnclaimed(s) && s.dueAt > now && s.dueAt <= now + 300_000
							&& !!(s.incident!.refresh || s.incident!.statusRoute) && this.inspectionCurrent(store, s, ctx));
						// Ordinary tasks keep their own deadlines and cannot report an exact
						// refresh outcome. Only a refresh-only row can cross those turns.
						const ordinaryPending = (s: ScheduleRecord) => s.status === 'pending' && this.isLocalOrdinaryWake(s, ctx);
						if (legacy.length > 1 || records.some(s => s !== open && !superseded.has(s) && competingWake(s) && !ordinaryPending(s))) return;
						if (open && (open.incident!.refresh || !records.some(s => ordinaryPending(s) && s.dueAt <= open.dueAt))) {
							const incident = open.incident!;
							if (this.refreshRuns(incident).length >= MAX_REFRESH_RUNS) return;
							retire(superseded, now);
							incident.additionalRefreshRuns = [...(incident.additionalRefreshRuns ?? []), run];
							const refreshMessage = this.refreshMessage(this.refreshRuns(incident));
							open.message = incident.refresh ? refreshMessage : `${TERMINAL_STATUS_MESSAGE}\n\n${refreshMessage}`;
							open.updatedAt = now;
							return open.id; // Preserve the primary incident, original deadline and single delivery.
						}
						retire(superseded, now);
						const id = `settle-${(store.nextSeq++).toString(36)}-${randomHex(3)}`;
						store.schedules[id] = { id, kind:'settle-inspection-v1', incident:{run,sessionId:g.id,branchEntry,refresh:true},
							message:this.refreshMessage([run]), status:'pending', createdAt:now, dueAt:now+300000,
							originCwd:ctx.cwd, originCwdKey:normalizeCwdKey(ctx.cwd), originSessionFile:g.file, targetSessionFile:g.file };
						return id;
					}
					const r = this.recoveryState(store, ctx);
					if (r.blocked) return;
					if (!identity || !w || w.sessionId !== identity.sessionId || w.sessionKey !== identity.sessionKey || !identity.branch.some(e => e.id === w.anchor)) return false;
					if (scheduled ? (w.consumed || !this.eligible(w, ctx)) : !this.statusWork(w)) return false;
					const prior = records.find(s => s.incident?.run === run && s.incident.sessionId === g.id && s.incident.branchEntry === branchEntry && s.targetSessionFile === g.file);
					if (prior) return prior.status === 'pending' && prior.recoveryOwner?.workId === w.workId ? prior.id : undefined;
					// Retire only these exact unclaimed inspections in the replacement write.
					if (legacy.length > 1 || records.some(s => !superseded.has(s) && competingWake(s))) return;
					retire(superseded, now);
					const id = `settle-${(store.nextSeq++).toString(36)}-${randomHex(3)}`;
					store.schedules[id] = { id, kind:'settle-inspection-v1', incident:{run,sessionId:g.id,branchEntry,statusRoute:identity.route}, recoveryOwner:{sessionKey:w.sessionKey,workId:w.workId},
						message:TERMINAL_STATUS_MESSAGE, status:'pending', createdAt:now, dueAt:now+300000,
						originCwd:ctx.cwd, originCwdKey:normalizeCwdKey(ctx.cwd), originSessionFile:g.file, targetSessionFile:g.file };
					return id;
				});
				if (stable() && booked) await this.armTimer(owner, ctx);
				return booked;
			});
			if (id === false) return 'ineligible';
			if (!stable() || !id) return 'unavailable';
			return stable() && (await this.readArmedCoverage(run, refresh))?.id === id && stable() ? 'accepted' : 'unavailable';
		})();
		this.terminalPending = {key,result};
		const clear = () => { if (this.terminalPending?.result === result) this.terminalPending = undefined; };
		void result.then(clear,clear); return result;
	}

	// Receipt for existing coverage only. Do not arm a second timer, create
	// work, or consume a claim while checking whether a near-term wake exists.
	private async readArmedCoverage(run: string, refresh = isRefreshRequestId(run) || run.startsWith('refresh-')): Promise<{id: string; dueAt: number} | undefined> {
		const g = this.participation, timer = this.timer, id = this.armedId, revision = this.armRevision;
		if (!g || !g.file || !timer || !id) return;
		const branchEntry = g.ctx.sessionManager.getBranch().at(-1)?.id ?? 'empty';
		// Run admission is separate: readback can verify an armed incident on
		// this branch even if the latest user entry was an earlier check-in.
		const stable = () => this.valid(g) && !this.closed && !this.switchHeld && !g.uncertain && !this.firing
			&& !this.pendingConfirmations.size && !this.recoveryGuard && (!refresh || this.terminalCheckAllowed(g.ctx, true))
			&& this.armRevision === revision && this.timer === timer && this.armedId === id;
		if (!stable()) return;
		const covered = await this.track(g.ctx, async owner => {
			const store = await readStoreRaw(true);
			this.check(owner);
			const armed = this.timerCandidates(store, g.ctx);
			if (armed[0]?.id !== id) return; // Prove the current timer still covers this chain.
			// Refresh readback follows the exact incident through the timer queue.
			// Watchdogs and preceding ordinary tasks are not themselves proof.
			const rec = refresh ? armed.find(r => r.kind === 'settle-inspection-v1' && r.incident && this.refreshRuns(r.incident).includes(run))
				: armed.find(r => r.kind !== 'watchdog-v1');
			const now = Date.now();
			if (!rec || store.schedules[rec.id] !== rec || rec.coordinatorOwner
				|| rec.dueAt <= now || rec.dueAt > now + 300_000) return;
			const needsIncident = refresh || !!rec.kind || !!rec.recoveryOwner;
			// An ordinary wake defaults to its origin for delivery. Cwd-only rows
			// are not session-fenced coverage, and inspections keep their explicit target.
			const target = needsIncident ? rec.targetSessionFile : (rec.targetSessionFile ?? rec.originSessionFile);
			if (target !== g.file) return;
			if (needsIncident) {
				const incident = rec.incident;
				if (!incident || (refresh ? !this.refreshRuns(incident).includes(run) : incident.refresh || incident.run !== run)
					|| !this.inspectionCurrent(store, rec, g.ctx)) return;
			}
			return {id:rec.id, dueAt:rec.dueAt};
		});
		return stable() && (g.ctx.sessionManager.getBranch().at(-1)?.id ?? 'empty') === branchEntry ? covered : undefined;
	}

	// Hold new wake dispatch while previously admitted Scheduler work drains
	// against the still-live generation. Cancellation re-arms the same owner.
	private async holdForSwitch(signal?: AbortSignal): Promise<() => void> {
		const g = this.participation;
		if (!g || !this.valid(g) || this.switchHeld) throw new Error("Scheduler switch hold unavailable");
		this.switchHeld = g;
		const release = () => {
			if (this.switchHeld !== g) return;
			this.switchHeld = undefined;
			if (this.valid(g)) void this.external("switchResume", g.ctx, owner => this.armTimer(owner, g.ctx));
		};
		let cancel: (() => void) | undefined;
		try {
			signal?.throwIfAborted();
			const joined = Promise.allSettled([...g.owned]);
			const results = signal ? await Promise.race([joined, new Promise<never>((_, reject) => {
				cancel = () => reject(new Error('Scheduler switch drain expired'));
				signal.addEventListener('abort', cancel, { once: true });
			})]) : await joined;
			if (results.some(row => row.status === "rejected") || !this.valid(g) || g.uncertain || g.owned.size || this.pendingConfirmations.size || !this.contextIsIdle(g.ctx)) throw new Error("Scheduler switch drain not idle");
			return release;
		} catch (error) { release(); throw error; }
		finally { if (cancel) signal?.removeEventListener('abort', cancel); }
	}

	// -- lifecycle ---------------------------------------------------------

	onSessionStart(event: SessionStartEvent, ctx: ExtensionContext): Promise<unknown> {
		// Registration and the one-use owned claim MUST occur on the genuine
		// handler's synchronous prefix. Invalid supplied authority never omits.
		const binding = ctx.cooperativeParticipation;
		const g: SchedulerGeneration = { ctx, cwd: ctx.cwd, binding, manager: ctx.sessionManager,
			id: ctx.sessionManager.getSessionId(), file: sessionFileOf(ctx), retiring: false,
			revision: 0, epoch: 0, discovery: 0, reads: 0, known: false, due: [], uncertain: false, delivering: false, owned: new Set() };
		if (binding) {
			if (binding.sessionId !== g.id || binding.sessionFile !== g.file) throw new Error("Scheduler binding identity mismatch");
			g.lease = binding.register({ id: SCHEDULER_PARTICIPANT, observe: () => this.observe(g) }, { startup: "session_start" });
		}
		const initialize = (end?: () => void) => this.own(g, end, async owner => {
			const previous = this.participation;
			if (previous) await (previous.shutdown ?? this.onSessionShutdown(previous.ctx));
			this.participation = g;
			this.leaseId = `${process.pid}-${randomHex(8)}`;
			await this.initialize(owner, event, ctx);
			return this.valid(g) && g.known ? "completed" as const : "unknown" as const;
		});
		const activate = () => {
			if (g.lease?.startup) return g.lease.startup.run(() => initialize());
			return initialize(g.lease?.beginActivity());
		};
		if (event.managedRefresh) {
			// Register the exact successor now. Lease publication, branch
			// reconciliation and timer dispatch need the published generation.
			const { signal } = event.managedRefresh;
			const cancel = () => g.lease?.dispose();
			event.managedRefresh.deferActivation(async () => {
				signal.removeEventListener('abort', cancel);
				if (await activate() !== 'completed') throw Error('Scheduler receiver unavailable');
			}, 0);
			signal.addEventListener('abort', cancel, { once: true });
			return Promise.resolve();
		}
		return activate();
	}

	private async initialize(owner: SchedulerOwner, event: SessionStartEvent, ctx: ExtensionContext): Promise<void> {
		this.generation += 1;
		owner.version = this.generation;
		this.invalidateWatchdog();
		this.operations.clear();
		this.watchdogFailed ||= ctx.sessionManager.getBranch().some(e => e.type === "custom" && e.customType === "scheduler-watchdog-unavailable-v1"
			&& (e.data as any)?.sessionId === ctx.sessionManager.getSessionId());
		this.watchdogSuppressed = this.watchdogFailed;
		this.watchdogResponse = false;
		this.noWakeWarning = undefined;
		this.resumeSizeWarning = undefined;
		this.settledStopRequested = false;
		this.closed = false;
		this.clearTimer();
		if (this.drainTimer) clearTimeout(this.drainTimer);
		this.recoveryGuard = undefined;
		this.finalAssistant = undefined;
		this.pendingConfirmations.clear();
		this.lastAcceptedUserId = undefined;
		this.cwd = ctx.cwd;
		this.sessionFile = sessionFileOf(ctx);
		const generation = this.generation;
		this.pendingInputs.clear();
		this.wakeBoundary = undefined;
		this.boundaryBlocked = !this.contextIsIdle(ctx);
		const startedAt = Date.now();
		// A successful `new` is the only lifecycle event that authoritatively links
		// a predecessor to this replacement. Reconcile before publishing this
		// runtime's lease: if the context path is briefly unavailable, an existing
		// same-process lease may already contain the replacement identity.
		await this.reconcileNewSessionFences(owner, event, ctx);
		this.check(owner);
		await this.publishSessionLease(owner);
		// Reconcile before stale-delivery recovery. A prior runtime may have
		// appended the wake turn and exited before it could stamp the record.
		await this.confirmAppendedWakeups(owner, ctx);
		await this.recoverStuck(owner);
		this.check(owner);
		if (!this.current(generation, ctx)) return;
		// A fork must not inherit an old due wake-up into the cloned conversation.
		// Every other start reason, including reload, drains overdue records: a
		// reload can outlast a scheduled continuation and must not strand it.
		if (event.reason === "fork") {
			this.suppressOverdueDueAtOrBefore = startedAt - 1;
		} else {
			this.suppressOverdueDueAtOrBefore = undefined;
			const handle = setTimeout(() => {
				if (this.switchHeld || !this.current(generation, ctx) || this.drainTimer !== handle) return;
				// Refusal must not consume/claim durable work during reservation.
				return this.external("drainOverdue", ctx, async next => {
					if (this.drainTimer !== handle) return;
					this.drainTimer = undefined;
					await this.drainOverdue(next, ctx, startedAt);
					await this.armTimer(next, ctx);
				});
			}, SESSION_START_DRAIN_DELAY_MS);
			this.drainTimer = handle;
		}
		// Initialization joins discovery, NOT the delayed delivery or a model turn.
		await this.armTimer(owner, ctx);
	}

	onSessionShutdown(ctx?: ExtensionContext): Promise<void> {
		if (ctx && this.participation && (ctx.sessionManager !== this.participation.manager
			|| ctx.sessionManager.getSessionId() !== this.participation.id || sessionFileOf(ctx) !== this.participation.file)) return Promise.resolve();
		const g = this.participation;
		if (!g) return Promise.resolve();
		if (g.shutdown) return g.shutdown;
		// Publish the owned join BEFORE disposing a startup registration: its
		// native/SDK close callback may synchronously reenter session_shutdown.
		let complete!: () => void, failed!: (error: unknown) => void;
		const joining = new Promise<void>((resolve, reject) => { complete = resolve; failed = reject; });
		g.shutdown = joining;
		const errors: unknown[] = [];
		// Retirement is cleanup, not external activity (which refuses reserved).
		g.retiring = true; g.known = false; g.revision++;
		try { g.lease?.dispose(); } catch (error) { errors.push(error); }
		this.closed = true;
		this.pendingInputs.clear();
		// Native retirement has no live extension invocation; only invalidate local state there.
		try { this.invalidateWatchdog(true, ctx !== undefined); } catch (error) { errors.push(error); }
		this.operations.clear();
		this.generation += 1;
		this.recoveryGuard = undefined;
		this.armRevision += 1;
		this.clearTimer();
		if (this.drainTimer) {
			clearTimeout(this.drainTimer);
			this.drainTimer = undefined;
		}
		const cleanup = this.leaseCleanup;
		this.leasePath = undefined;
		this.leaseCleanup = undefined;
		void Promise.allSettled([...g.owned]).then(async outcomes => {
			if (cleanup) await cleanup();
			const failure = outcomes.find(row => row.status === "rejected");
			if (failure?.status === "rejected" && this.capability !== undefined) errors.push(failure.reason);
			if (errors.length) throw new AggregateError(errors, "Scheduler generation cleanup failed");
			if (this.participation !== g) return;
			this.cwd = undefined;
			this.sessionFile = undefined;
			this.boundaryBlocked = false;
			this.wakeBoundary = undefined;
			this.pendingConfirmations.clear();
			this.firing = undefined;
			this.suppressOverdueDueAtOrBefore = undefined;
			g.revision++;
		}).then(complete, failed);
		return joining;
	}

	private clearTimer(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = undefined;
			this.armedId = undefined;
		}
	}

	/** Re-read durable state and re-arm after local or external state changes. */
	rearm(owner: SchedulerOwner, ctx?: ExtensionContext): void {
		if (!this.canForward(owner)) return;
		if (ctx?.cwd) this.cwd = ctx.cwd;
		if (ctx) this.sessionFile = sessionFileOf(ctx);
		void this.safeAsync(owner, "armTimer", () => this.armTimer(owner, ctx), ctx);
	}

	/** Ordinary input owns the next run. Do not race it with a due external wake. */
	onInput(owner: SchedulerOwner, event: { text?: string; source?: string; onPreflightDone?: (fn: (admitted: boolean) => void) => void }, ctx: ExtensionContext): void {
		const wake = this.wakeBoundary;
		if (wake?.sent && event.source === 'extension' && wake.envelope === event.text) {
			const generation = owner.generation;
			if (event.onPreflightDone && !wake.preflight) {
				wake.preflight = 'pending';
				event.onPreflightDone(admitted => {
					if (admitted) wake.preflight = 'admitted';
					else this.rejectWakePreflight(generation, wake);
				});
			}
			return;
		}
		const stopping = /^(?:\/?stop|\/?pause|\/?done)[.!]?$/i.test(event.text?.trim() ?? "");
		this.settledStopRequested = stopping;
		this.invalidateWatchdog(stopping);
		if (stopping) void this.nested(owner, () => this.stopWatchdog(owner, ctx));
		this.inputRevision += 1;
		// A queued input must not unguard the still-running inspection. Clear the
		// guard only when the new ordinary user entry is actually accepted below.
		this.finalAssistant = undefined;
		if (typeof event.onPreflightDone === 'function') {
			const generation = owner.generation, reservation = {};
			this.pendingInputs.add(reservation);
			event.onPreflightDone(admitted => {
				if (!this.pendingInputs.delete(reservation) || !this.valid(generation, ctx) || this.closed) return;
				// Only admission hands this reservation to the run's settle latch.
				// Rejection must not clear a different input or an in-flight run.
				if (admitted) this.boundaryBlocked = true;
				else if (!this.boundaryReserved) void this.external('inputPreflight', ctx, next => this.armTimer(next, ctx));
			});
		} else this.boundaryBlocked = true; // Older SDK: settlement is the only release signal.
		this.rearm(owner, ctx);
	}

	/** The safe delivery boundary: Pi has exhausted retries, compaction and all
	 *  already queued continuations. A due external record may now start a run. */
	async onAgentSettled(owner: SchedulerOwner, ctx: ExtensionContext): Promise<void> {
		if (this.closed) return;
		const inspection = this.isTerminalInspection(ctx);
		this.recoveryGuard = undefined;
		this.boundaryBlocked = false;
		if (!this.wakeBoundary?.preflight || this.wakeBoundary.preflight === 'admitted') this.wakeBoundary = undefined;
		const generation = this.generation;
		const inputRevision = this.inputRevision;
		const final = this.finalAssistant;
		await this.safeAsync(owner, "settledBoundary", async () => {
			// Only actual settlement closes successful provisional work. A later
			// boundary handler may have continued after our before-settle handler.
			if (!inspection && final && final.stopReason !== "error" && final.stopReason !== "aborted") {
				try { await this.mutate(owner, store => {
					if (!this.current(generation, ctx) || inputRevision !== this.inputRevision) return;
					const identity = this.identity(ctx);
					const w = identity && store.recovery?.works[identity.sessionKey];
					if (w?.state === "provisional" && this.eligible(w, ctx)) {
						w.state = "done"; w.status = "provisional work settled";
						this.retireOwned(store, w);
					}
				}); } catch { this.disableRecovery(owner, ctx); }
			}
			if (!this.current(generation, ctx) || inputRevision !== this.inputRevision) return;
			await this.confirmAppendedWakeups(owner, ctx);
			if (!this.current(generation, ctx) || inputRevision !== this.inputRevision) return;
			await this.drainOverdue(owner, ctx, Date.now());
			if (this.current(generation, ctx)) await this.armTimer(owner, ctx);
			await this.warnMissingWake(owner, ctx, generation, inputRevision);
		}, ctx);
	}

	private settledTui(ctx: ExtensionContext, generation: number, inputRevision: number): boolean {
		try {
			return !!this.participation?.file && this.current(generation, ctx)
				&& ctx.cwd === this.participation.cwd && inputRevision === this.inputRevision && ctx.mode === "tui" && ctx.hasUI && !ctx.signal?.aborted
				&& !this.closed && !this.switchHeld && this.contextIsIdle(ctx) && ctx.hasPendingMessages() === false;
		} catch { return false; }
	}

	private async warnMissingWake(owner: SchedulerOwner, ctx: ExtensionContext, generation: number, inputRevision: number): Promise<void> {
		const g = owner.generation;
		const healthy = () => !!g.binding && this.capability !== undefined && !this.boundaryReserved && this.settledTui(ctx, generation, inputRevision)
			&& !this.settledStopRequested && this.finalAssistant?.stopReason !== "aborted" && !this.recoveryUnavailable
			&& !this.watchdogFailed && g.known && !g.uncertain && !g.reads && g.owned.size === 1
			&& !this.firing && !this.pendingConfirmations.size;
		try {
			if (!healthy()) return;
			const revision = g.revision;
			const recovery = { available: false };
			const store = await readStoreRaw(true, recovery);
			this.check(owner);
			if (revision !== g.revision || !healthy() || !recovery.available || store.recovery?.blocked) return;
			const identity = this.identity(ctx);
			const work = identity && store.recovery?.works[identity.sessionKey];
			if (!identity || identity.branch.some(entry => entry.type === "custom" && entry.customType === "scheduler-recovery-unavailable"
				&& (entry.data as any)?.sessionKey === identity.sessionKey && (entry.data as any)?.sessionId === identity.sessionId)) return;
			if (!work || work.state !== "active" || !(work.remainingObligation?.task.trim() || work.nextTask.trim())) {
				this.noWakeWarning = undefined;
				return;
			}
			if (!this.eligible(work, ctx) || work.worker !== "none" || work.mutation !== "clear" || work.progressDisabled || work.watchdogDisabled) return;
			const schedules = Object.values(store.schedules);
			// A same-session claim can still feed this window, even if it was
			// claimed for older work. That unresolved boundary is not idle proof.
			if (schedules.some(rec => rec.status === "delivering" && this.matchesCurrentSession(rec))) return;
			const covered = schedules.some(rec => {
				if (rec.status !== "pending" || !this.matchesCurrentSession(rec) || this.isSuppressed(rec.dueAt)) return false;
				if (rec.kind === "watchdog-v1") return work.watchdog?.enabled && !work.watchdog.suppressed && !this.watchdogSuppressed
					&& rec.watchdogOwner?.sessionKey === work.sessionKey && rec.watchdogOwner.sessionId === work.sessionId
					&& rec.watchdogOwner.workId === work.workId && work.watchdog.slots.length < 2
					&& (work.watchdog.slots.length === 0 || work.watchdog.slots[0].outcome === "delivered");
				if (rec.kind === 'settle-inspection-v1') return this.inspectionCurrent(store, rec, ctx);
				return !rec.recoveryOwner || (!work.consumed && rec.recoveryOwner.sessionKey === work.sessionKey
					&& rec.recoveryOwner.workId === work.workId);
			});
			if (covered) { this.noWakeWarning = undefined; return; }
			const key = JSON.stringify([work.workId, work.remainingObligation?.id ?? work.nextTask]);
			if (key === this.noWakeWarning) return;
			ctx.ui.notify("Active work has no pending wake for this session. Continue it, schedule a wake for this session, or record that the work is paused or done.", "warning");
			this.noWakeWarning = key;
		} catch { /* Missing/stale evidence is not evidence of a missing wake. */ }
	}

	async settledEvent(ctx: ExtensionContext): Promise<void> {
		const generation = this.generation, inputRevision = this.inputRevision;
		// Measure while this TUI is settled, before a successful wake consumes
		// the boundary. Work and store availability do not own this warning.
		if (this.settledTui(ctx, generation, inputRevision)) this.warnResumeSize(ctx);
		await this.track(ctx, owner => this.onAgentSettled(owner, ctx));
	}

	private warnResumeSize(ctx: ExtensionContext): void {
		try {
			const cwd = resolve(ctx.cwd);
			const file = join(cwd, "RESUME.md");
			if (normalizeCwdKey(realpathSync.native(cwd)) !== normalizeCwdKey(cwd)
				|| normalizeCwdKey(realpathSync.native(file)) !== normalizeCwdKey(file)) return;
			const stat = lstatSync(file);
			if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return;
			if (stat.size <= 3072) { this.resumeSizeWarning = undefined; return; }
			if (stat.size === this.resumeSizeWarning) return;
			ctx.ui.notify(`Project RESUME.md is ${stat.size} bytes; trim it to 3072 bytes or less.`, "warning");
			this.resumeSizeWarning = stat.size;
		} catch { /* Absent or unobservable physical project copy. Never read its contents. */ }
	}

	/** `context` runs after the user message_end has been persisted and before
	 *  the provider request. This is the first deterministic confirmation point. */
	async onContext(owner: SchedulerOwner, ctx: ExtensionContext): Promise<void> {
		// message_end is finalized, but persistence ordering is not an admission
		// contract. Register accepted user work at the persisted context boundary.
		try {
			await this.onAcceptedContext(owner, ctx);
			await this.confirmAppendedWakeups(owner, ctx);
		} catch {
			this.disableRecovery(owner, ctx);
		}
	}

	private valid(g: SchedulerGeneration, ctx = g.ctx): boolean {
		try {
			return this.participation === g && !g.retiring && ctx.cwd === g.ctx.cwd
				&& ctx.sessionManager === g.manager && g.manager.getSessionId() === g.id
				&& sessionFileOf(ctx) === g.file && g.ctx.cooperativeParticipation === g.binding
				&& ctx.cooperativeParticipation === g.binding
				&& (!g.binding || (g.binding.sessionId === g.id && g.binding.sessionFile === g.file && !!g.lease));
		} catch { return false; }
	}
	private observe(g: SchedulerGeneration) {
		return { idle: this.valid(g) && g.known && !g.reads && !g.owned.size && !g.uncertain && !g.delivering
			&& !this.firing && !this.pendingConfirmations.size && !this.pendingInputs.size && !g.due.some(due => due <= Date.now()), revision: g.revision };
	}
	private check(owner: SchedulerOwner): void {
		storeOwner.assertStorage();
		this.checkLocal(owner);
	}
	private checkLocal(owner: SchedulerOwner): void {
		if (!owner.active || owner.version !== this.generation || !this.valid(owner.generation)) throw new Error("Stale scheduler operation");
	}
	private unknown(g: SchedulerGeneration): void { g.known = false; g.epoch++; g.revision++; }

	/** Establish ownership BEFORE invoking even a synchronously throwing body. */
	private own<T>(g: SchedulerGeneration, end: (() => void) | undefined, fn: (owner: SchedulerOwner) => Promise<T> | T): Promise<T> {
		let resolve!: (value: T | PromiseLike<T>) => void, reject!: (error: unknown) => void;
		const operation = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
		const owner: SchedulerOwner = { generation: g, children: [], active: true, version: this.generation, done: operation };
		g.owned.add(operation); g.revision++;
		const finish = () => { owner.active = false; g.owned.delete(operation); g.revision++; end?.(); };
		const result = storeOwner.runSchedulerStorage(this.capability, this.directory, g.manager, async () => {
			let value: T | undefined, error: unknown, failed = false;
			try { value = await fn(owner); } catch (caught) { error = caught; failed = true; }
			const joined = await Promise.allSettled(owner.children);
			const failure = joined.find(row => row.status === "rejected");
			if (failed) throw error;
			if (failure?.status === "rejected") throw failure.reason;
			if (this.valid(g) && !g.known) {
				// Native retention may revoke forward authority even after a body
				// returns a factual committed/no-replay disposition. Keep discovery
				// unknown in that exact operation; do not swallow fresh refusals.
				if (storeOwner.schedulerDiscoveryDisposition() === "retained-failure") this.unknown(g);
				else if (owner.version === this.generation) await this.readObservedStore(owner, g.ctx);
				else await this.external("finalizeDiscovery", g.ctx, async next => {
					// Cleanup may have changed durable state after the invalidating
					// event's read. Fresh authority, never an obsolete owner's version.
					if (this.timer) await this.readObservedStore(next, g.ctx);
					else await this.armTimer(next, g.ctx);
				});
			}
			return value as T;
		}, () => {
			// A changed model/tree epoch is not by itself loss of the physical owner.
			if (owner.active && owner.version !== this.generation && this.valid(g)) return false;
			this.checkLocal(owner);
		});
		void result.then(value => { finish(); resolve(value); }, error => { this.unknown(g); finish(); reject(error); });
		return operation;
	}

	track<T>(ctx: ExtensionContext | undefined, fn: (owner: SchedulerOwner) => Promise<T> | T): Promise<T> {
		const g = this.participation;
		if (!g || !this.valid(g, ctx ?? g.ctx)) throw new Error("Scheduler participation unavailable");
		const end = g.lease?.beginActivity(); // External admission is always zero-argument.
		this.unknown(g);
		return this.own(g, end, fn);
	}
	private nested<T>(owner: SchedulerOwner, fn: () => Promise<T>): Promise<T> {
		this.check(owner);
		let resolve!: (value: T | PromiseLike<T>) => void, reject!: (error: unknown) => void;
		const result = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
		owner.children.push(result);
		try { Promise.resolve(fn()).then(resolve, reject); } catch (error) { reject(error); }
		return result;
	}
	private safeAsync(owner: SchedulerOwner, label: string, fn: () => Promise<unknown>, ctx?: ExtensionContext): Promise<void> {
		return this.nested(owner, fn).then(() => {}, error => {
			this.unknown(owner.generation);
			if (this.valid(owner.generation)) this.notify(ctx, `agent-scheduler ${label} failed: ${(error as Error).message}`, "error");
		});
	}
	private external(label: string, ctx: ExtensionContext | undefined, fn: (owner: SchedulerOwner) => Promise<unknown>): Promise<void> {
		try { return this.track(ctx, fn).then(() => {}, () => {}); }
		catch { return Promise.resolve(); } // Existing next discovery boundary can rediscover durable pending work.
	}
	/** Forward permission is checked up to persistence. A successful atomic
	 * commit is an outcome, not permission for another forward effect. Each
	 * caller must separately admit subsequent forward work. */
	private async persistCurrentMutation<T>(owner: SchedulerOwner, fn: (store: SchedulerStore) => Promise<T> | T): Promise<T> {
		this.check(owner); this.unknown(owner.generation);
		return mutateStore(async store => { this.check(owner); const result = await fn(store); this.check(owner); return result; });
	}
	async mutate<T>(owner: SchedulerOwner, fn: (store: SchedulerStore) => Promise<T> | T): Promise<T> {
		return this.persistCurrentMutation(owner, fn);
	}
	canForward(owner: SchedulerOwner): boolean {
		try { this.check(owner); return true; } catch { return false; }
	}
	/** Already admitted cleanup survives numeric invalidation/retirement, but
	 * never a different physical session or a successor participation owner.
	 * No registration, forward send, budget refund or owner-version refresh. */
	private checkCleanup(owner: SchedulerOwner): void {
		const g = owner.generation;
		// Runner context getters are revoked by direct invalidate/dispose. The
		// admitted operation retains these captured facts, not that public facade.
		if (!owner.active || this.participation !== g || g.manager.getCwd() !== g.cwd
			|| g.manager.getSessionId() !== g.id || g.manager.getSessionFile() !== g.file) throw new Error("Stale scheduler cleanup");
	}
	private async reconcileClaim(owner: SchedulerOwner, id: string, pending: PendingDeliveryConfirmation, restore: boolean): Promise<void> {
		this.checkCleanup(owner);
		if (restore && pending.sent) throw new Error("Attempted scheduler claim cannot be restored");
		this.unknown(owner.generation);
		const g = owner.generation;
		if (this.pendingConfirmations.get(id) !== pending || (g.binding && pending.sessionFile !== g.file)
			|| !scheduleMatchesSession(pending.claimed, normalizeCwdKey(g.cwd), pending.sessionFile)) return;
		const reconciled = await storeOwner.reconcileSchedulerClaim(id, pending.claimToken, restore);
		// Delete only this exact receipt AFTER proven persistence. An error or
		// a different claim is not evidence that its obligation has retired.
		if (reconciled && this.participation === owner.generation && this.pendingConfirmations.get(id) === pending) {
			this.pendingConfirmations.delete(id);
			this.unknown(owner.generation);
		}
	}
	private current(generation: number, ctx?: ExtensionContext): boolean {
		return !this.closed && generation === this.generation && !!this.participation && this.valid(this.participation, ctx ?? this.participation.ctx);
	}

	invalidate(owner: SchedulerOwner): void {
		this.check(owner);
		this.invalidateWatchdog();
		this.operations.clear();
		this.generation += 1;
		owner.version = this.generation;
		this.armRevision += 1;
		// Retain an invalid guard until settlement/accepted ordinary context, so
		// changing route/tree cannot unguard a still-running owned inspection.
		this.finalAssistant = undefined;
		this.clearTimer();
	}

	// -- scoping -----------------------------------------------------------

	private cwdKey(): string | undefined {
		return this.cwd ? normalizeCwdKey(this.cwd) : undefined;
	}

	private matchesCurrentSession(rec: ScheduleRecord): boolean {
		const key = this.cwdKey();
		return Boolean(key && scheduleMatchesSession(rec, key, this.sessionFile));
	}

	private contextIsIdle(ctx?: ExtensionContext): boolean {
		if (!ctx || typeof ctx.isIdle !== "function") return false;
		try {
			return ctx.isIdle();
		} catch {
			return false;
		}
	}

	private canInjectAtBoundary(ctx?: ExtensionContext): boolean {
		return !this.closed && !this.switchHeld && !this.boundaryReserved && this.contextIsIdle(ctx);
	}

	private async publishSessionLease(owner: SchedulerOwner): Promise<void> {
		const leaseId = this.leaseId;
		if (!this.cwd || !leaseId) return;
		const dir = sessionLeaseDir();
		await fsp.mkdir(dir, { recursive: true });
		this.check(owner);
		const leasePath = join(dir, `${leaseId}.json`);
		const tmp = `${leasePath}.${randomHex(6)}.tmp`;
		const lease: SchedulerSessionLease = {
			version: 1,
			leaseId,
			pid: process.pid,
			cwd: this.cwd,
			sessionFile: this.sessionFile,
			updatedAt: Date.now(),
		};
		try {
			await fsp.writeFile(tmp, JSON.stringify(lease), "utf8");
			this.check(owner);
			await fsp.rename(tmp, leasePath);
		} catch (error) {
			try { await fsp.unlink(tmp); }
			catch (cleanup) { throw new AggregateError([error, cleanup], "Scheduler lease acquisition/publication cleanup unavailable"); }
			throw error;
		}
		if (!this.valid(owner.generation)) { await fsp.unlink(leasePath); throw new Error("Stale session lease publication"); }
		this.leasePath = leasePath;
		this.leaseCleanup = fsp.captureLease(leasePath);
	}

	/** True when a dueAt is suppressed for this session. */
	private isSuppressed(dueAt: number): boolean {
		return (
			typeof this.suppressOverdueDueAtOrBefore === "number" &&
			dueAt <= this.suppressOverdueDueAtOrBefore
		);
	}

	// -- recovery ----------------------------------------------------------

	private async conclusivelyOrphanedFenceIds(owner: SchedulerOwner, store: SchedulerStore): Promise<string[]> {
		let snapshot: SessionProcessObservationSnapshot;
		try {
			storeOwner.assertStorage();
			snapshot = await this.dependencies.observeSessionProcesses();
		} catch {
			this.unknown(owner.generation); return [];
		}
		this.check(owner);
		if (snapshot.certainty !== "complete" || !Array.isArray(snapshot.observations)) {
			this.unknown(owner.generation); return [];
		}
		const observations = [...snapshot.observations];
		if (this.cwd && this.sessionFile) {
			observations.push({
				cwd: this.cwd,
				sessionFile: this.sessionFile,
				pid: process.pid,
				liveness: "live",
			});
		}
		const orphaned: string[] = [];
		for (const rec of Object.values(store.schedules)) {
			if (rec.status !== "pending") continue;
			if (Date.now() - rec.createdAt < ORPHAN_FENCE_GRACE_MS) continue;
			const target = deliveryTargetSessionFile(rec);
			if (!target) continue;
			let fileProbe: SessionFileProbe;
			try {
				storeOwner.assertStorage();
				fileProbe = await this.dependencies.probeSessionFile(target);
			} catch {
				fileProbe = "unknown";
			}
			this.check(owner);
			if (fileProbe === "unknown") this.unknown(owner.generation);
			if (fileProbe !== "missing") continue;
			const targetKey = normalizeSessionFileKey(target);
			const matchingObservation = observations.some((observation) => {
				if (
					typeof observation?.cwd !== "string" ||
					typeof observation.sessionFile !== "string"
				) return false;
				return normalizeCwdKey(observation.cwd) === rec.originCwdKey &&
					normalizeSessionFileKey(observation.sessionFile) === targetKey &&
					observation.liveness !== "dead";
			});
			if (!matchingObservation) orphaned.push(rec.id);
		}
		return orphaned;
	}

	/**
	 * Read and conservatively reconcile orphaned fences. Candidate state is
	 * re-read and every absence/liveness fact is re-probed under the scheduler
	 * lock before persistence, so stale unlocked observations cannot retire a
	 * newly-routable record.
	 */
	private async readObservedStore(owner: SchedulerOwner, ctx?: ExtensionContext): Promise<SchedulerStore> {
		this.check(owner);
		const g = owner.generation, epoch = g.epoch, discovery = ++g.discovery;
		g.known = false; g.reads++; g.revision++;
		try {
			const store = await this.readAndReconcile(owner, ctx);
			this.check(owner);
			if (g.epoch === epoch && g.discovery === discovery) {
				const eligible = Object.values(store.schedules).filter(rec => this.matchesCurrentSession(rec));
				g.due = eligible.filter(rec => rec.status === "pending" && !this.isSuppressed(rec.dueAt)).map(rec => rec.dueAt);
				g.delivering = eligible.some(rec => rec.status === "delivering");
				g.known = true; g.revision++;
			}
			return store;
		} finally { g.reads--; g.revision++; }
	}

	private async readAndReconcile(owner: SchedulerOwner, ctx?: ExtensionContext): Promise<SchedulerStore> {
		const first = await readStoreRaw();
		this.check(owner);
		if ((await this.conclusivelyOrphanedFenceIds(owner, first)).length === 0) { this.check(owner); return first; }
		this.check(owner); this.unknown(owner.generation);
		const { lock: lockPath } = storeOwner.storagePaths();
		const result = await withLock(lockPath, async () => {
			const store = await readStoreRaw();
			const orphaned = await this.conclusivelyOrphanedFenceIds(owner, store);
			this.check(owner);
			if (orphaned.length === 0) return { store, expired: [] as string[] };
			const now = Date.now();
			for (const id of orphaned) {
				const rec = store.schedules[id];
				if (!rec || rec.status !== "pending") continue;
				const target = deliveryTargetSessionFile(rec);
				if (!target) continue;
				rec.status = "failed";
				rec.failureReason =
					`session fence expired on store read: target session file is missing (${target}) ` +
					"and no live session in the origin cwd matches that target";
				rec.updatedAt = now;
			}
			await writeStoreAtomic(store);
			return { store, expired: orphaned };
		});
		if (result.expired.length > 0 && this.canForward(owner)) {
			this.notify(
				ctx,
				`Expired ${result.expired.length} orphaned session fence(s): ` +
					result.expired.map((id) => `#${id}`).join(", ") + ".",
				"warning",
			);
		}
		return result.store;
	}

	/** On confirmed `/new`, move pending fences off the predecessor path. The
	 *  lifecycle reason is authoritative even when the predecessor JSONL remains.
	 *  Prefer the context's replacement identity; if Pi has not exposed it yet,
	 *  use a replacement already published by this process's scheduler lease.
	 *  Without either durable replacement source, fail matching records visibly. */
	private async reconcileNewSessionFences(
		owner: SchedulerOwner,
		event: SessionStartEvent,
		ctx: ExtensionContext,
	): Promise<void> {
		const previous = event.reason === "new" ? event.previousSessionFile?.trim() : undefined;
		if (!previous) return;

		const contextSessionFile = sessionFileOf(ctx)?.trim();
		const contextReplacement =
			contextSessionFile &&
			normalizeSessionFileKey(contextSessionFile) !== normalizeSessionFileKey(previous)
				? contextSessionFile
				: undefined;
		const replacement = contextReplacement ?? (owner.generation.binding ? undefined : await ownLeasedSessionFile(this.cwd, previous));
		this.check(owner);
		if (replacement && !owner.generation.binding) this.sessionFile = replacement;
		const now = Date.now();
		const expiredReason =
			`session fence expired: confirmed new session replaced (${previous}) ` +
			"but neither the session context nor this process's lease has a durable replacement session file";
		const transition = await this.mutate(owner, (store) => {
			const retargeted: string[] = [];
			const expired: string[] = [];
			for (const rec of Object.values(store.schedules)) {
				if (rec.status !== "pending") continue;
				const fence = deliveryTargetSessionFile(rec);
				if (
					!fence ||
					normalizeSessionFileKey(fence) !== normalizeSessionFileKey(previous)
				) continue;
				if (rec.recoveryOwner || rec.incident?.refresh || rec.kind === "watchdog-v1") {
					rec.status = "cancelled";
					rec.cancelledAt = now;
					rec.updatedAt = now;
					continue;
				}
				if (replacement) {
					// Preserve the historical origin. Only a wake already local to the
					// predecessor can inherit local provenance, not an explicit foreign target.
					const origin = rec.originSessionFile;
					const local = rec.localRetargetSessionId || (typeof origin === 'string' && normalizeSessionFileKey(origin) === normalizeSessionFileKey(fence));
					rec.targetSessionFile = replacement;
					rec.localRetargetSessionId = contextReplacement && local && !rec.kind && !rec.incident && !rec.watchdogOwner && !rec.coordinatorOwner
						? owner.generation.id : undefined;
					rec.updatedAt = now;
					retargeted.push(rec.id);
				} else {
					rec.status = "failed";
					rec.failureReason = expiredReason;
					rec.updatedAt = now;
					expired.push(rec.id);
				}
			}
			return { retargeted, expired };
		});

		if (!this.canForward(owner)) return;
		if (transition.retargeted.length > 0 && replacement) {
			this.notify(
				ctx,
				`Retargeted ${transition.retargeted.length} pending schedule(s) from predecessor session ` +
					`${previous} to ${replacement}.`,
				"info",
			);
		}
		if (transition.expired.length > 0) {
			const ids = transition.expired.map((id) => `#${id}`).join(", ");
			this.notify(
				ctx,
				`Expired ${transition.expired.length} pending schedule(s) ${ids}: ${expiredReason}.`,
				"warning",
			);
		}
	}

	/** Mark `delivering` records older than STUCK_DELIVERING_MS as failed. */
	private async recoverStuck(owner: SchedulerOwner): Promise<void> {
		const now = Date.now();
		await this.mutate(owner, (store) => {
			for (const rec of Object.values(store.schedules)) {
				if (
					rec.status === "delivering" &&
					typeof rec.triggeredAt === "number" &&
					now - rec.triggeredAt > STUCK_DELIVERING_MS
				) {
					rec.status = "failed";
					if (this.matchesCurrentSession(rec)) owner.generation.uncertain = true;
					rec.failureReason = "delivery timed out (stuck delivering)";
					rec.updatedAt = now;
				}
			}
		});
	}

	// -- drain -------------------------------------------------------------

	/** Deliver overdue pending schedules for the current cwd (max MAX_DRAIN_BATCH).
	 *
	 *  Only records with `dueAt <= cutoff` are drained. The unlocked read here is
	 *  safe: `claimDeliver` re-checks status and atomically claims under the
	 *  advisory lock, so concurrent sessions/timers enumerating the same records
	 *  can never double-deliver — at most one claimer wins the pending->delivering
	 *  transition for each id. */
	private async drainOverdue(owner: SchedulerOwner, ctx: ExtensionContext, cutoff: number): Promise<void> {
		const key = this.cwdKey();
		if (!key) return;
		const generation = this.generation;
		const due = await this.readObservedStore(owner, ctx);
		if (!this.current(generation, ctx)) return;
		const overdue = Object.values(due.schedules)
			.filter(
				(r) =>
					r.status === "pending" &&
					scheduleMatchesSession(r, key, this.sessionFile) &&
					r.dueAt <= cutoff && !this.isSuppressed(r.dueAt),
			)
			.sort((a, b) => a.dueAt - b.dueAt)
			.slice(0, MAX_DRAIN_BATCH);
		let queued = 0;
		for (const rec of overdue) {
			if (rec.kind !== "watchdog-v1" && !this.canInjectAtBoundary(ctx)) continue;
			if (await this.claimDeliver(owner, rec.id, true, ctx)) {
				queued += 1;
				// ExtensionAPI is fire-and-forget, so ctx may still report idle for a
				// moment. Deliver exactly one wake per settled boundary regardless.
				break;
			}
		}
		if (queued > 0) {
			this.notify(ctx, `Queued ${queued} overdue schedule(s) for confirmed delivery.`, "info");
		}
	}

	// -- delivery ----------------------------------------------------------

	private messageText(message: unknown): string {
		if (!message || typeof message !== "object") return "";
		const content = (message as { content?: unknown }).content;
		if (typeof content === "string") return content;
		if (!Array.isArray(content)) return "";
		return content
			.filter(
				(part): part is { type: "text"; text: string } =>
					Boolean(
						part &&
							typeof part === "object" &&
							(part as { type?: unknown }).type === "text" &&
							typeof (part as { text?: unknown }).text === "string",
					),
			)
			.map((part) => part.text)
			.join("\n");
	}

	/** Finalize only records whose scheduler envelope is already a persisted user
	 *  entry. sendUserMessage is intentionally fire-and-forget on ExtensionAPI. */
	private async confirmAppendedWakeups(owner: SchedulerOwner, ctx: ExtensionContext): Promise<void> {
		const generation = this.generation;
		let entries: unknown[];
		try {
			entries = ctx.sessionManager?.getBranch?.() ?? [];
		} catch {
			return;
		}
		if (entries.length === 0) return;
		const observed = new Map<string, { at: number; text: string; entryId?: string }>();
		for (const entry of entries) {
			if (!entry || typeof entry !== "object") continue;
			const candidate = entry as {
				id?: string;
				type?: string;
				timestamp?: string;
				message?: { role?: string; timestamp?: number; content?: unknown };
			};
			if (candidate.type !== "message" || candidate.message?.role !== "user") continue;
			const text = this.messageText(candidate.message);
			if (!text.startsWith("[Agent Scheduler Wake-Up]\n")) continue;
			const id = /^Schedule: #([^\s(]+)/m.exec(text)?.[1];
			if (!id) continue;
			const entryTimestamp = candidate.timestamp ? Date.parse(candidate.timestamp) : Number.NaN;
			observed.set(
				id,
				{ text, entryId: !observed.has(id) && typeof candidate.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(candidate.id) ? candidate.id : undefined, at: Math.max(
					Number.isFinite(entryTimestamp) ? entryTimestamp : 0,
					typeof candidate.message.timestamp === "number" ? candidate.message.timestamp : 0,
				) },
			);
		}
		if (observed.size === 0) return;
		const confirmedIds = await this.persistCurrentMutation(owner, (store) => {
			const confirmed: { id: string; pending: PendingDeliveryConfirmation | undefined }[] = [];
			if (!this.current(generation, ctx)) return confirmed;
			for (const [id, observation] of observed) {
				const rec = store.schedules[id];
				if (!rec || rec.status !== "delivering" || !rec.claimToken) continue;
				const pending = this.pendingConfirmations.get(id);
				if (pending && pending.claimToken !== rec.claimToken) continue;
				if (!this.matchesCurrentSession(rec) || !rec.triggeredAt
					|| observation.text !== buildWakeEnvelope(rec, rec.triggeredAt)
					|| (pending && (!pending.sent || pending.envelope !== observation.text))) continue;
				rec.status = "delivered";
				rec.deliveryEntryId = observation.entryId;
				rec.deliveredAt = Math.max(Date.now(), observation.at);
				rec.updatedAt = rec.deliveredAt;
				confirmed.push({ id, pending });
			}
			return confirmed;
		});
		// Exact successful confirmation evidence is retained across invalidation.
		// It owns only the captured receipt, never a later claim with the same id.
		for (const { id, pending } of confirmedIds) {
			if (this.participation === owner.generation && pending && this.pendingConfirmations.get(id) === pending) {
				this.pendingConfirmations.delete(id);
				this.unknown(owner.generation);
			}
		}
	}

	private rejectWakePreflight(g: SchedulerGeneration, wake: PendingDeliveryConfirmation): void {
		const { id } = wake.claimed, ctx = g.ctx;
		if (!this.valid(g) || this.closed || this.pendingConfirmations.get(id) !== wake || wake.preflight !== 'pending') return;
		// The SDK did not start this run. Stop guarding tools immediately, but
		// keep the wake's delivery reservation through durable reconciliation.
		wake.preflight = 'rejected';
		if (this.recoveryGuard?.claim === wake) this.recoveryGuard = undefined;
		void this.external('wakePreflight', ctx, async owner => {
			// The sending operation can already be closed. Use fresh authority
			// to terminalize only the still-matching claim, never restore it.
			await this.persistCurrentMutation(owner, store => {
				const rec = store.schedules[id];
				if (this.pendingConfirmations.get(id) !== wake || !rec || rec.status !== 'delivering'
					|| rec.claimToken !== wake.claimToken || !rec.triggeredAt || !this.matchesCurrentSession(rec)
					|| buildWakeEnvelope(rec, rec.triggeredAt) !== wake.envelope) return;
				rec.status = 'failed'; rec.failureReason = 'scheduled delivery rejected before run'; rec.updatedAt = Date.now();
			});
			if (this.pendingConfirmations.get(id) === wake) this.pendingConfirmations.delete(id);
		}).then(() => {
			// An overlapping input or a later admitted wake owns its own latch.
			if (this.wakeBoundary !== wake) return;
			this.wakeBoundary = undefined;
			if (!this.closed && this.valid(g) && !this.boundaryReserved)
				void this.external('wakePreflightRearm', ctx, owner => this.armTimer(owner, ctx));
		});
	}

	private async failClaim(owner: SchedulerOwner, id: string, pending: PendingDeliveryConfirmation): Promise<void> {
		if (pending.sent) owner.generation.uncertain = true;
		await this.reconcileClaim(owner, id, pending, false);
	}

	/** Input can begin while the atomic store claim is awaiting I/O. Return an
	 *  unsent claim to pending rather than stranding it in delivering. */
	private async releaseUnsentClaim(
		owner: SchedulerOwner,
		id: string,
		pending: PendingDeliveryConfirmation,
	): Promise<void> {
		await this.reconcileClaim(owner, id, pending, true);
	}

	/** Claim a pending schedule (pending -> delivering), then request injection.
	 *  The record stays delivering until `context` observes the appended user turn. */
	private async claimDeliver(
		owner: SchedulerOwner,
		id: string,
		overdue: boolean,
		ctx?: ExtensionContext,
	): Promise<boolean> {
		if (ctx && (await readStoreRaw()).schedules[id]?.kind === "watchdog-v1") {
			this.check(owner); await this.checkWatchdog(owner, id, ctx); return false;
		}
		this.check(owner);
		if (!this.canInjectAtBoundary(ctx)) return false;
		const generation = this.generation;
		const inputRevision = this.inputRevision;
		this.check(owner);
		const claimToken = randomHex(8);
		const claim = await this.persistCurrentMutation(owner, (store) => {
			const rec = store.schedules[id];
			if (!this.current(generation, ctx) || !this.canInjectAtBoundary(ctx)
				|| inputRevision !== this.inputRevision || !rec || rec.status !== "pending" || !this.matchesCurrentSession(rec)) return null;
			if (rec.kind === 'settle-inspection-v1' && (!ctx || !this.inspectionCurrent(store, rec, ctx))) {
				rec.status = 'cancelled'; rec.cancelledAt = Date.now(); return null;
			}
			let work: WorkState | undefined;
			if (rec.recoveryOwner) {
				work = store.recovery?.works[rec.recoveryOwner.sessionKey];
				if (!ctx || !work || (rec.kind !== 'settle-inspection-v1' && (this.recoveryState(store, ctx).blocked
					|| work.workId !== rec.recoveryOwner.workId || work.consumed || !this.eligible(work, ctx)))) {
					rec.status = "cancelled";
					rec.cancelledAt = Date.now();
					return null;
				}
				if (!rec.incident?.statusRoute) {
					work.consumed = 1;
					work.status = "inspection wake claimed; result may be unknown";
				}
			}
			const previousAttempt = rec.attempt;
			const previousOverdue = rec.overdue;
			rec.status = "delivering";
			rec.triggeredAt = Date.now();
			rec.attempt = (rec.attempt ?? 0) + 1;
			rec.overdue = overdue || rec.overdue;
			rec.claimToken = claimToken;
			rec.updatedAt = Date.now();
			if (rec.successorInMinutes !== undefined && !rec.successorId) {
				if (!Number.isFinite(rec.successorInMinutes) || rec.successorInMinutes < 1 || rec.successorInMinutes > 120
					|| !deliveryTargetSessionFile(rec)) throw new Error("Invalid session-fenced successor request");
				const successorId = `sched-${store.nextSeq.toString(36)}-${randomHex(3)}`;
				store.nextSeq += 1;
				store.schedules[successorId] = {
					id: successorId, predecessorId: rec.id, status: "pending", createdAt: Date.now(), updatedAt: Date.now(),
					dueAt: Date.now() + rec.successorInMinutes * 60_000,
					message: `FIRST read owner messages, URGENT first; then replenish the check-in. Inspect prior wake ${rec.id} and report any failure; do not silently idle.\n${rec.message}`,
					label: rec.label, coordinatorOwner: rec.coordinatorOwner, originCwd: rec.originCwd, originCwdKey: rec.originCwdKey,
					originSessionFile: rec.originSessionFile, targetSessionFile: rec.targetSessionFile,
					localRetargetSessionId: rec.localRetargetSessionId, createdBy: rec.createdBy,
				};
				rec.successorId = successorId;
			}
			return {
				work,
				triggeredAt: rec.triggeredAt,
				claimed: {
					id: rec.id,
					message: rec.message,
					label: rec.label,
					dueAt: rec.dueAt,
					originCwd: rec.originCwd,
					originCwdKey: rec.originCwdKey,
					originSessionFile: rec.originSessionFile,
					targetSessionFile: rec.targetSessionFile,
					claimToken,
				} satisfies WakeEnvelopeInput,
				incident: rec.incident,
				refreshLeaf: rec.incident?.refresh ? ctx?.sessionManager.getBranch().at(-1)?.id : undefined,
				previousAttempt,
				previousOverdue,
			};
		});
		if (!claim) return false; // already claimed/cancelled/missing
		this.checkCleanup(owner);
		const pending: PendingDeliveryConfirmation = {
			sessionFile: this.sessionFile,
			claimToken,
			...claim,
			sent: false,
		};
		this.pendingConfirmations.set(id, pending);
		if (!this.current(generation, ctx) || inputRevision !== this.inputRevision || !this.canInjectAtBoundary(ctx)
			// The claim already verified the refresh branch against durable wake
			// receipts. Release an unsent claim if that branch moved during the write.
			|| (claim.incident?.refresh && (!ctx || ctx.signal?.aborted || claim.refreshLeaf !== ctx.sessionManager.getBranch().at(-1)?.id))
			|| (claim.work && (!ctx || !(claim.incident?.statusRoute ? this.statusWorkCurrent(claim.work, claim.incident, ctx) : this.eligible(claim.work, ctx))))) {
			// An unsent status check can retain its deadline through a switch. A
			// consumed automatic claim is never refunded, including interrupted sends.
			if (claim.work && !claim.incident?.statusRoute) await this.failClaim(owner, id, pending);
			else await this.releaseUnsentClaim(owner, id, pending);
			return false;
		}

		this.check(owner);
		const envelope = buildWakeEnvelope(claim.claimed, claim.triggeredAt!);
		if (claim.work) this.recoveryGuard = { generation, inputRevision, work: claim.work, terminal: id.startsWith('settle-'), claim: pending };
		pending.envelope = envelope;
		pending.sent = true;
		// Sending this wake consumes the current safe boundary. Keep all other
		// due records pending until the resulting agent run settles.
		this.wakeBoundary = pending;
		try {
			// ExtensionAPI deliberately returns void here. Do not interpret return
			// from this fire-and-forget call as delivery acknowledgement.
			this.pi.sendUserMessage(envelope, { deliverAs: "followUp" });
		} catch (error) {
			await this.failClaim(owner, id, pending);
			if (this.wakeBoundary === pending) this.wakeBoundary = undefined;
			if (this.recoveryGuard?.claim === pending) this.recoveryGuard = undefined;
			return false;
		}
		return true;
	}

	// -- timer -------------------------------------------------------------

	private timerCandidates(store: SchedulerStore, ctx?: ExtensionContext, retryUnreservedBusy = false) {
		const key = this.cwdKey(), now = Date.now(), canInject = this.canInjectAtBoundary(ctx);
		if (!key) return [];
		const wakeAt = (r: ScheduleRecord) => !canInject && r.kind !== 'watchdog-v1' && r.dueAt <= now
			? now + MIN_DELAY_MS : r.dueAt;
		return Object.values(store.schedules)
			.filter(r => r.status === 'pending' && scheduleMatchesSession(r, key, this.sessionFile)
				&& !this.isSuppressed(r.dueAt) && (r.kind === 'watchdog-v1' || r.dueAt > now || canInject
					|| (retryUnreservedBusy && !this.boundaryReserved)))
			.sort((a, b) => wakeAt(a) - wakeAt(b));
	}

	/** Arm the single session timer at the earliest pending schedule for cwd. */
	private async armTimer(owner: SchedulerOwner, ctx?: ExtensionContext): Promise<void> {
		if (this.closed || this.switchHeld) return;
		const generation = this.generation;
		const revision = ++this.armRevision;
		this.clearTimer();
		const key = this.cwdKey();
		if (!key) return;
		const store = await this.readObservedStore(owner, ctx);
		if (this.switchHeld || revision !== this.armRevision || !this.current(generation, ctx)) return;
		const [earliest] = this.timerCandidates(store, ctx, true);
		if (!earliest) return;
		const now = Date.now();
		const delta = earliest.dueAt - now;
		// Ordinary busy turns re-arm at settlement. Standalone compaction can
		// make an otherwise open boundary busy without another agent_settled.
		// Retry the same overdue wake, including ordinary wakes reused as verified
		// coverage. No claim or deadline change until the session can take input.
		const blocked = delta <= 0 && earliest.kind !== 'watchdog-v1' && !this.canInjectAtBoundary(ctx);
		if (blocked && this.boundaryReserved) return;
		const delay = delta <= 0 ? (blocked ? MIN_DELAY_MS : 0) : Math.min(delta, MAX_TIMER_MS);
		this.armedId = earliest.id;
		const handle = setTimeout(() => {
			if (this.switchHeld || !this.current(generation, ctx) || revision !== this.armRevision || this.timer !== handle) return;
			return this.external("onTimerFire", ctx, next => this.onTimerFire(next, ctx));
		}, delay);
		this.timer = handle;
		// Don't keep the event loop alive solely for a wake-up timer when Pi is
		// otherwise idle in print/headless modes — but .unref would prevent
		// delivery in long-running headless runs, so we keep it referenced.
	}

	private async onTimerFire(owner: SchedulerOwner, ctx?: ExtensionContext): Promise<void> {
		if (this.closed) return;
		const arrivalRevision = this.armRevision;
		if (this.firing) {
			// A genuine newer callback can arrive before obsolete I/O settles.
			// Join that owner rather than consuming the new wake callback. Keep
			// its timer identity until handoff; a newer arm still supersedes it.
			await this.firing.done.catch(() => {});
			this.check(owner);
			if (arrivalRevision !== this.armRevision) return;
		}
		const generation = this.generation;
		this.firing = owner;
		const revision = ++this.armRevision;
		this.timer = undefined;
		this.armedId = undefined;
		try {
			const key = this.cwdKey();
			if (!key) return;
			const store = await this.readObservedStore(owner, ctx);
			if (!this.current(generation, ctx) || revision !== this.armRevision) return;
			const [earliest] = this.timerCandidates(store, ctx);
			if (!earliest) return;
			const now = Date.now();
			if (earliest.dueAt > now) {
				// Not yet due (clock drift / earlier record changed). Re-arm.
				await this.armTimer(owner, ctx);
				return;
			}
			if (earliest.kind !== "watchdog-v1" && !this.canInjectAtBoundary(ctx)) return;
			await this.claimDeliver(owner, earliest.id, false, ctx);
		} finally {
			// Lifetime cleanup belongs to this exact operation, not its revoked
			// forward version. It cannot clear a successor's latch or timer.
			if (this.firing === owner) this.firing = undefined;
			if (this.current(generation, ctx) && revision === this.armRevision) await this.armTimer(owner, ctx);
		}
	}

	// -- tool actions ------------------------------------------------------

	/** Observation never enters track/own's discovery, reconciliation or mutation.
	 * Require an already host-bound namespace: legacy shared admission may create
	 * namespace metadata and therefore cannot supply a read-only guarantee. */
	async inspectReadOnly(ctx: ExtensionContext, signal?: AbortSignal) {
		const g = this.participation;
		if (this.capability === undefined || !g || !this.valid(g, ctx) || !g.known || g.uncertain || g.owned.size || g.reads
			|| this.closed || this.watchdogFailed || this.pendingConfirmations.size || ctx.signal?.aborted || signal?.aborted)
			throw new Error("Scheduler observation unavailable");
		const revision = g.revision;
		const owner: SchedulerOwner = { generation: g, children: [], active: true, version: this.generation, done: Promise.resolve() };
		try {
			const result = await storeOwner.runSchedulerStorage(this.capability, this.directory, g.manager, async () => {
				// A refused observation is not a failed mutation. Keep its error as
				// data until the storage wrapper has joined without tainting its owner.
				let refusal = "Scheduler observation unavailable";
				try {
					this.check(owner);
					const recovery = { available: false };
					refusal = "Scheduler storage unavailable; observation refused";
					const store = await readStoreRaw(true, recovery);
					refusal = "Scheduler observation unavailable";
					this.check(owner);
					const identity = this.identity(ctx);
					if (!identity || ctx.signal?.aborted || signal?.aborted || g.revision !== revision || !g.known || g.owned.size || g.reads
						|| this.watchdogFailed || g.uncertain || this.pendingConfirmations.size) throw new Error("Scheduler observation unavailable");
					const w = recovery.available ? store.recovery?.works[identity.sessionKey] : undefined;
					const markers = identity.branch.filter(e => e.type === "custom" &&
						(e.customType === "scheduler-recovery-established" || e.customType === "scheduler-recovery-unavailable"));
					const unavailableMarker = markers.some(e => e.customType === "scheduler-recovery-unavailable"
						&& (e.data as any)?.sessionKey === identity.sessionKey && (e.data as any)?.sessionId === identity.sessionId);
					const missingEstablished = !w && (store.recovery?.blocked || this.recoveryUnavailable || this.established.has(identity.sessionKey) || unavailableMarker || markers.some(e =>
						e.customType === "scheduler-recovery-established" && (!(e.data as any)?.sessionKey
							|| (e.data as any)?.sessionKey === identity.sessionKey && (e.data as any)?.sessionId === identity.sessionId)));
					const workReason = !recovery.available ? "storage-unavailable" : missingEstablished || w &&
						(w.sessionKey !== identity.sessionKey || w.sessionId !== identity.sessionId || w.route !== identity.route
							|| !identity.branch.some(e => e.id === w.anchor)) ? "identity-unavailable"
						: w?.progressDisabled || w?.watchdogDisabled ? "control-unavailable" : "observed";
					const recoveryReason = !recovery.available ? "storage-unavailable"
						: this.recoveryUnavailable || unavailableMarker || store.recovery?.blocked ? "bookkeeping-unavailable"
						: workReason !== "observed" ? "work-unavailable" : "observed";
					const availability = {
						schedules: { available: true, reason: "observed" },
						work: { available: workReason === "observed", reason: workReason },
						recovery: { available: recoveryReason === "observed", reason: recoveryReason },
					};
					const complete = availability.work.available && availability.recovery.available;
					const summary = availability.work.available ? (w ? this.workSummary(w) : "No explicit work; scope not invented.")
						: "Scheduler work unavailable; work absence and quiescence are not established.";
					const records = Object.values(store.schedules).filter(rec => scheduleMatchesSession(rec, normalizeCwdKey(ctx.cwd), g.file));
					return { ok: true as const, value: textResult(summary + (complete ? "" :
						" Partial Scheduler observation; automatic recovery availability is not established. Handover is not authorized."), {
						schemaVersion: 1, complete, availability, pending: records.filter(r => r.status === "pending").length,
						delivering: records.filter(r => r.status === "delivering").length,
					}) };
				} catch { return { ok: false as const, error: new Error(refusal) }; }
			}, () => this.checkLocal(owner)).catch(() => { throw new Error("Scheduler observation unavailable"); });
			if (!result.ok) throw result.error;
			return result.value;
		} finally { owner.active = false; }
	}

	async inspectStore(owner: SchedulerOwner, ctx: ExtensionContext): Promise<SchedulerStore> {
		this.cwd = ctx.cwd;
		this.sessionFile = sessionFileOf(ctx);
		return this.readObservedStore(owner, ctx);
	}

	async executeTool(
		owner: SchedulerOwner,
		params: AgentSchedulerInput,
		ctx: ExtensionContext,
	): Promise<{ content: { type: "text"; text: string }[]; details: unknown }> {
		// Keep routing identity fresh even if a tool runs before session_start wired it.
		this.cwd = ctx.cwd;
		this.sessionFile = sessionFileOf(ctx);

		switch (params.action) {
			case "work":
				return this.actionWork(owner, params, ctx);
			case "schedule":
				return this.actionSchedule(owner, params, ctx);
			case "list":
				return this.actionList(owner, params, ctx);
			case "get":
				return this.actionGet(owner, params, ctx);
			case "cancel":
				return this.actionCancel(owner, params, ctx);
			default:
				return textResult(`Unknown action: ${params.action as string}`);
		}
	}

	async replenishCoordinatorWake(owner: SchedulerOwner, launchId: string, ctx: ExtensionContext) {
		if (!/^[a-f0-9-]{36}$/.test(launchId) || !sessionFileOf(ctx)) throw new Error("COORDINATOR_SESSION_FENCE_REQUIRED");
		const label = `headless:${launchId}`;
		return this.actionSchedule(owner, { action: "schedule", delayMinutes: 10,
			successorInMinutes: 10, targetSessionFile: "current", label,
			message: `FIRST read owner messages, URGENT first; then replenish this wake through headless_coordinator check-in with the owned launchId and runDir. HEADLESS_COORDINATOR_CHECK_IN ${launchId}. Status is observation-only. Refresh status, report observed time, run/level/route, going/unknown, phase/worker identity, [WITHHELD] work, blocker/alarm and next action/check-in.`,
		}, ctx, launchId);
	}

	private async actionSchedule(
		owner: SchedulerOwner,
		params: AgentSchedulerInput,
		ctx: ExtensionContext,
		coordinatorOwner?: string,
	) {
		const message = (params.message ?? "").trim();
		if (!message) return textResult("Error: message is required for schedule.");
		const target = resolveRequestedTargetSession(params.targetSessionFile, ctx);
		if (target.error) return textResult(`Error: ${target.error}`);
		const now = Date.now();
		let dueAt: number;
		try {
			const computed = computeDueAt(params, now);
			dueAt = nudgeDueAt(computed.dueAt, now);
		} catch (e) {
			return textResult(`Error: ${(e as Error).message}`);
		}
		const originCwdKey = normalizeCwdKey(ctx.cwd);
		const originSessionFile = sessionFileOf(ctx);
		if (params.successorInMinutes !== undefined && (!Number.isFinite(params.successorInMinutes)
			|| params.successorInMinutes < 1 || params.successorInMinutes > 120 || !(target.targetSessionFile ?? originSessionFile))) {
			return textResult("Error: successor requires 1..120 minutes and an exact session fence.");
		}
		const created = await this.mutate(owner, (store) => {
			// Cancellation and replacement share ONE locked atomic write. A failed
			// write leaves the previous wake durable, and parallel check-ins see
			// the preceding replacement rather than an unlocked inspect snapshot.
			// Exact owned pending replacement is also the idempotency receipt for
			// a committed write whose result was lost. Labels grant no authority.
			if (coordinatorOwner) {
				const existing = Object.values(store.schedules).find(rec => rec.status === "pending"
					&& rec.coordinatorOwner === coordinatorOwner && scheduleMatchesSession(rec, originCwdKey, originSessionFile));
				if (existing) return { id: existing.id, dueAt: existing.dueAt };
			}
			const pendingForCwd = Object.values(store.schedules).filter(
				(r) => r.status === "pending" && r.originCwdKey === originCwdKey,
			).length;
			if (pendingForCwd >= MAX_PENDING_PER_CWD) {
				return {
					error: `Backlog limit reached (${MAX_PENDING_PER_CWD} pending for this cwd).`,
				};
			}
			const id = `sched-${store.nextSeq.toString(36)}-${randomHex(3)}`;
			store.nextSeq += 1;
			const rec: ScheduleRecord = {
				id,
				message,
				coordinatorOwner,
				successorInMinutes: params.successorInMinutes,
				label: params.label,
				dueAt,
				createdAt: now,
				status: "pending",
				originCwdKey,
				originCwd: ctx.cwd,
				originSessionFile,
				targetSessionFile: target.targetSessionFile,
				createdBy: "tool",
				updatedAt: now,
			};
			store.schedules[id] = rec;
			this.ensureCoverage(store, ctx);
			return { id, dueAt };
		});
		if ("error" in created) {
			return textResult(`Error: ${created.error}`);
		}
		// A model change can finish arming from the old store while this write
		// publishes. Read the committed store under fresh authority for this
		// same participation only; never retry creation or adopt a new session.
		let refreshed = false;
		if (this.valid(owner.generation, ctx) && !this.switchHeld) {
			await this.external('afterScheduleCommit', ctx, async fresh => {
				if (fresh.generation !== owner.generation || this.switchHeld) return;
				await this.armTimer(fresh, ctx);
				refreshed = this.canForward(fresh);
			});
		}
		if (!refreshed) return textResult(`Scheduled #${created.id}; committed, timer refresh not confirmed.`, { ...created, committed: true });
		const iso = new Date(created.dueAt).toISOString();
		const inStr = formatDelay(created.dueAt - now);
		return textResult(
			`Scheduled #${created.id} for ${iso} (in ${inStr}).` +
				(params.label ? ` Label: ${JSON.stringify(params.label)}` : "") +
				`\nMessage: ${message}`,
			{
				id: created.id,
				dueAt: created.dueAt,
				label: params.label,
				targetSessionFile: target.targetSessionFile,
			},
		);
	}

	private async actionList(owner: SchedulerOwner, params: AgentSchedulerInput, ctx: ExtensionContext) {
		const status = params.status ?? "pending";
		const scope = params.scope ?? "current";
		const key = this.cwdKey();
		const store = await this.readObservedStore(owner, ctx);
		const now = Date.now();
		let records = Object.values(store.schedules).sort(
			(a, b) => a.dueAt - b.dueAt,
		);
		if (scope === "current" && key) {
			records = records.filter((r) =>
				scheduleMatchesSession(r, key, this.sessionFile),
			);
		}
		if (status !== "all") {
			records = records.filter((r) => r.status === status);
		}
		if (records.length === 0) {
			return textResult(`No ${status === "all" ? "" : status + " "}schedules${scope === "current" ? " for this cwd" : ""}.`);
		}
		const lines = records.map((r) => formatSchedule(r, now));
		return textResult(lines.join("\n"), { count: records.length });
	}

	private async actionGet(owner: SchedulerOwner, params: AgentSchedulerInput, ctx: ExtensionContext) {
		const idInput = params.id?.trim();
		if (!idInput) return textResult("Error: id is required for get.");
		const store = await this.readObservedStore(owner, ctx);
		const resolved = resolveScheduleId(store, idInput);
		if ("error" in resolved) return textResult(`Error: ${resolved.error}`);
		const rec = store.schedules[resolved.id];
		const now = Date.now();
		return textResult(
			[
				formatSchedule(rec, now),
				`message: ${rec.message}`,
				`cwd: ${rec.originCwd ?? rec.originCwdKey}`,
				`created: ${new Date(rec.createdAt).toISOString()}`,
				rec.originSessionFile ? `origin session: ${rec.originSessionFile}` : "",
				rec.targetSessionFile ? `target session: ${rec.targetSessionFile}` : "",
				rec.createdBy ? `created by: ${rec.createdBy}` : "",
				rec.triggeredAt ? `triggered: ${new Date(rec.triggeredAt).toISOString()}` : "",
				rec.deliveredAt ? `delivered: ${new Date(rec.deliveredAt).toISOString()}` : "",
				rec.cancelledAt ? `cancelled: ${new Date(rec.cancelledAt).toISOString()}` : "",
				rec.failureReason ? `failure: ${rec.failureReason}` : "",
			]
				.filter(Boolean)
				.join("\n"),
			rec,
		);
	}

	private async actionCancel(owner: SchedulerOwner, params: AgentSchedulerInput, ctx: ExtensionContext) {
		const idInput = params.id?.trim();
		if (!idInput) return textResult("Error: id is required for cancel.");
		const generation = this.generation;
		const result = await this.mutate(owner, (store) => {
			const result = cancelSchedule(store, idInput);
			if (this.current(generation, ctx)) this.ensureCoverage(store, ctx, true);
			return result;
		});
		if (result.ok) {
			if (!this.canForward(owner)) return textResult(`Cancelled schedule #${result.id}; committed, forward work retired.`, { id: result.id, committed: true });
			// A confirmed cancellation is not permission to repeat a mutation. Give
			// the following timer discovery its own storage operation so an epoch
			// change during its read is not classified as an ambiguous rename.
			let armed = false;
			await this.external('afterCancelCommit', ctx, async fresh => {
				if (fresh.generation !== owner.generation || fresh.version !== owner.version) return;
				await this.armTimer(fresh, ctx); armed = this.canForward(fresh);
			});
			if (!armed) return textResult(`Cancelled schedule #${result.id}; timer refresh not confirmed.`, {id:result.id, committed:true});
			if (this.canForward(owner)) this.notify(ctx, `Cancelled schedule #${result.id}.`, "info");
			return textResult(`Cancelled schedule #${result.id}.`, { id: result.id });
		}
		return textResult(`Cannot cancel #${idInput}: ${result.reason}.`);
	}

	// -- bounded work / inspection recovery ---------------------------------

	/** Typed checks share the ordinary scheduler's one timer, never a model wake. */
	private ensureWatchdog(store: SchedulerStore, w: WorkState, ctx: ExtensionContext): void {
		const checks = Object.values(store.schedules).filter(s => s.kind === "watchdog-v1" && s.status === "pending"
			&& s.watchdogOwner?.sessionKey === w.sessionKey);
		if (w.watchdogDisabled || !w.watchdog?.enabled || w.watchdog.suppressed || w.state !== "active" || !this.eligible(w, ctx)) {
			for (const s of checks) { s.status = "cancelled"; s.cancelledAt = Date.now(); }
			return;
		}
		if (checks.some(s => s.watchdogOwner?.sessionId === w.sessionId && s.watchdogOwner?.workId === w.workId)) return;
		const id = `sched-${(store.nextSeq++).toString(36)}-${randomHex(3)}`;
		store.schedules[id] = { id, kind: "watchdog-v1", watchdogOwner: { sessionKey: w.sessionKey, sessionId: w.sessionId, workId: w.workId },
			message: "", dueAt: Date.now() + WATCHDOG_CADENCE, createdAt: Date.now(), status: "pending",
			originCwdKey: normalizeCwdKey(ctx.cwd), originSessionFile: sessionFileOf(ctx), targetSessionFile: sessionFileOf(ctx) };
	}

	private async checkWatchdog(owner: SchedulerOwner, id: string, ctx: ExtensionContext): Promise<void> {
		const generation = this.generation, revision = this.watchdogRevision;
		let work: WorkState | undefined;
		try {
			// Commit the coalesced successor BEFORE any observation or message. No burst on reload/overdue.
			work = await this.mutate(owner, store => {
				const s = store.schedules[id], owner = s?.watchdogOwner;
				if (!s || s.kind !== "watchdog-v1" || s.status !== "pending" || s.dueAt > Date.now() || !owner
					|| !this.matchesCurrentSession(s) || !this.current(generation, ctx)) return;
				const w = store.recovery?.works[owner.sessionKey];
				if (store.recovery?.blocked || !w || w.sessionId !== owner.sessionId || w.workId !== owner.workId
					|| w.watchdogDisabled || !validWatchdog(w.watchdog) || !w.watchdog.enabled || w.watchdog.suppressed || w.state !== "active" || !this.eligible(w, ctx)) {
					s.status = "cancelled"; s.cancelledAt = Date.now(); return;
				}
				s.dueAt = Date.now() + WATCHDOG_CADENCE; s.updatedAt = Date.now();
				return JSON.parse(JSON.stringify(w)) as WorkState;
			});
			if (!work) return;
			const w = work, wd = w.watchdog!;
			const valid = () => this.current(generation, ctx) && revision === this.watchdogRevision && !this.watchdogSuppressed
				&& w.state === "active" && this.eligible(w, ctx) && !!(w.remainingObligation?.task.trim() || w.nextTask.trim())
				&& ctx.isIdle() === true && ctx.hasPendingMessages() === false && !this.boundaryReserved && !this.recoveryGuard && w.worker === "none" && w.mutation === "clear";
			if (!valid()) return;
			const observation = await this.bridge("observe", { sessionId: w.sessionId, sessionFile: sessionFileOf(ctx), facts: wd });
			if (!observation || !valid() || !observation.valid() || observation.quietMs < 30 * 60_000 || wd.slots.length >= 2
				|| (wd.slots.length && wd.slots[0].outcome !== "delivered")) return;
			const requestId = `watchdog-${randomHex(16)}`, quietMinutes = Math.min(1440, Math.floor(observation.quietMs / 60_000));
			const reserved = await this.mutate(owner, store => {
				const current = store.recovery?.works[w.sessionKey];
				if (!valid() || !observation.valid() || store.recovery?.blocked || !current || current.revision !== w.revision
					|| JSON.stringify(current.watchdog) !== JSON.stringify(wd) || !this.eligible(current, ctx)) return false;
				current.watchdog!.slots.push({ requestId, outcome: "reserved", quietMinutes });
				return true;
			});
			if (!reserved) return;
			wd.slots.push({ requestId, outcome: "reserved", quietMinutes });
			// A durable slot is never refunded, including a known refusal or lost submission result.
			if (!valid() || !observation.valid()) return;
			const result = await observation.submit({ requestId, text: WATCHDOG_BODY, facts: wd, valid });
			if (result?.status) await this.watchdogOutcome(owner, requestId, result.status, ctx);
		} catch {
			this.failWatchdog(owner, ctx); // persistence/unknown admission: local suppression, no automatic replay
		}
	}

	async watchdogOutcome(owner: SchedulerOwner, requestId: string, outcome: string, ctx: ExtensionContext): Promise<void> {
		if (!["queued", "delivered", "uncertain", "refused"].includes(outcome)) return;
		try { await this.mutate(owner, store => {
			const identity = this.identity(ctx), w = identity && store.recovery?.works[identity.sessionKey];
			const slot = w?.watchdog?.slots.find(s => s.requestId === requestId);
			if (slot && slot.outcome !== "delivered" && !(slot.outcome === "uncertain" && outcome === "queued"))
				slot.outcome = outcome as typeof slot.outcome;
		}); } catch { this.failWatchdog(owner, ctx); }
	}

	async captureOperation(owner: SchedulerOwner, event: ToolCallEvent, ctx: ExtensionContext): Promise<void> {
		if (!["edit", "write"].includes(event.toolName) || this.recoveryGuard || this.watchdogResponse) return;
		const identity = this.identity(ctx);
		if (!identity) return;
		try {
			const store = await this.readObservedStore(owner, ctx), w = store.recovery?.works[identity.sessionKey];
			if (!store.recovery?.blocked && w?.state === "active" && this.eligible(w, ctx) && (w.remainingObligation || w.nextTask.trim()))
				if (this.operations.size < 256) this.operations.set(event.toolCallId, { sessionKey: w.sessionKey, sessionId: w.sessionId, workId: w.workId, route: w.route, anchor: w.anchor });
		} catch { /* unavailable evidence cannot qualify; ordinary tool still runs */ }
	}

	private qualifyProgress(w: WorkState, reference: string | undefined, step: string | undefined, ctx: ExtensionContext): boolean {
		if (!reference || !step?.trim() || w.progressDisabled || !validProgress(w.progress) || w.progress.epoch >= 64 || this.recoveryGuard
			|| w.state !== "active" || !this.eligible(w, ctx) || !(w.remainingObligation || w.nextTask.trim())) return false;
		const identity = this.identity(ctx)!;
		const entries: any[] = identity.branch;
		const index = entries.findIndex(e => e.id === reference), floor = entries.findIndex(e => e.id === w.progress!.reference);
		const result = entries[index]?.message, captured = this.operations.get(result?.toolCallId);
		if (index <= floor || floor < 0 || index <= entries.findIndex(e => e.id === w.anchor) || !captured
			|| captured.sessionKey !== w.sessionKey || captured.sessionId !== w.sessionId || captured.workId !== w.workId
			|| captured.route !== w.route || captured.anchor !== w.anchor || result?.role !== "toolResult" || result.isError !== false
			|| !["edit", "write"].includes(result.toolName)) return false;
		const assistant = entries.slice(0, index).reverse().find(e => e.type === "message" && e.message?.role === "assistant"
			&& e.message.content?.some((c: any) => c.type === "toolCall" && c.id === result.toolCallId));
		const call = assistant?.message.content.find((c: any) => c.type === "toolCall" && c.id === result.toolCallId);
		if (!call || call.name !== result.toolName || assistant.message.stopReason !== "toolUse"
			|| assistant.message.provider !== ctx.model?.provider || assistant.message.model !== ctx.model?.id) return false;
		const args = call.arguments, file = args?.path;
		if (typeof file !== "string" || !file.trim()) return false;
		const local = relative(ctx.cwd, resolve(ctx.cwd, file)).replace(/\\/g, "/");
		if (!local || local.startsWith("../") || isAbsolute(local)
			|| /(?:^|\/)(?:RESUME\.md|AGENTS\.md|CLAUDE\.md|MEMORY\.md|TODO\.md|STATUS\.md|\.pi|\.git|node_modules|graphify-out|reference|monitor(?:ing)?|bookkeeping|logs?|receipts?|evidence|scheduler(?:\.json)?|watchdog[^/]*)(?:\/|$)/i.test(local)
			|| /(?:^|\/)(?:resume|status|progress|activity|heartbeat|notice|ledger|handoff|checkpoint|session-settings|routes)(?:[._-]|$)/i.test(local)) return false;
		if (call.name === "write" ? typeof args.content !== "string" || !args.content.trim()
			: typeof args.oldText !== "string" || typeof args.newText !== "string" || args.oldText === args.newText || !args.newText.trim()) return false;
		const p = w.progress!;
		p.history.push({ epoch: p.epoch, reference: p.reference, consumed: w.consumed, status: w.status.slice(0, 200) });
		p.epoch++; p.reference = reference;
		w.consumed = 0; // ONE current epoch, not accumulated credits; spent/failed history retained forever within bound
		this.operations.delete(result.toolCallId);
		if (w.watchdog) { w.watchdog.epoch++; w.watchdog.slots = []; }
		return true;
	}

	private identity(ctx: ExtensionContext) {
		const file = sessionFileOf(ctx);
		const sessionId = ctx.sessionManager.getSessionId();
		const branch = ctx.sessionManager.getBranch();
		const model = ctx.model;
		if (!file || !sessionId || !model || !branch.length) return undefined;
		return { sessionKey: normalizeSessionFileKey(file), sessionId, branch,
			route: JSON.stringify([model.provider, model.id, model.api, model.baseUrl, ctx.thinkingLevel ?? this.pi.getThinkingLevel()]) };
	}

	// An incident may report on an exhausted work item or a provisional item
	// just closed by the settle handler. Explicit owner revocation still wins.
	private statusWork(w: WorkState): boolean {
		return w.state === 'active' || w.state === 'provisional' || (w.state === 'done' && w.status === 'provisional work settled');
	}

	// Compaction appends to the raw branch. The tool's tagged continuation
	// (context-awareness.ts) can add its own turn, but not new owner input.
	private incidentCurrent(incident: NonNullable<ScheduleRecord['incident']>, ctx: ExtensionContext, store?: SchedulerStore): boolean {
		if (incident.sessionId !== ctx.sessionManager.getSessionId() || ctx.signal?.aborted) return false;
		const branch = ctx.sessionManager.getBranch();
		const anchor = branch.findIndex(entry => entry.id === incident.branchEntry);
		if (anchor < 0 && !(incident.refresh && incident.branchEntry === 'empty')) return false;
		let routeChanged = false, continuation = false, ordinaryWake = false;
		const continuationOutputs = new Set<string>();
		for (const entry of branch.slice(anchor + 1)) {
			if (entry.type === 'model_change' || entry.type === 'thinking_level_change') { routeChanged = true; continue; }
			if (entry.type === 'compaction' || entry.type === 'session_info' || entry.type === 'label') continue;
			// agent-reload appends this diagnostic with triggerTurn:false.
			if (entry.type === 'custom_message' && entry.customType === 'session-switch-status') continue;
			if (entry.type === 'custom_message' && entry.customType === 'context-awareness-compaction-resume') { continuation = true; continue; }
			if (entry.type === 'message' && entry.message.role === 'system') continue;
			// Only a confirmed local schedule, not a pasted envelope or owner
			// follow-up, can intervene without superseding a refresh-only report.
			if (incident.refresh && store && this.confirmedOrdinaryWake(store, ctx, entry)) { ordinaryWake = true; continue; }
			if (ordinaryWake && (entry.type === 'custom' || entry.type === 'usage')) continue;
			if ((continuation || ordinaryWake) && entry.type === 'message' && (entry.message.role === 'assistant' || entry.message.role === 'toolResult')) {
				continuationOutputs.add(entry.id); continue;
			}
			// Pi omits failed provider attempts during retries; do not allow edits
			// to the original incident or to unrelated inputs.
			if (entry.type === 'context_edit' && entry.replacement === null && continuationOutputs.has(entry.targetId)) continue;
			return false;
		}
		return routeChanged || !incident.statusRoute || this.identity(ctx)?.route === incident.statusRoute;
	}

	// Use the same branch/work proof for counting coverage and taking the claim.
	private inspectionCurrent(store: SchedulerStore, rec: ScheduleRecord, ctx: ExtensionContext): boolean {
		const incident = rec.incident;
		if (rec.kind !== 'settle-inspection-v1' || !incident) return false;
		if (incident.refresh) return this.incidentCurrent(incident, ctx, store);
		const owner = rec.recoveryOwner, w = owner && store.recovery?.works[owner.sessionKey];
		return !!w && w.workId === owner?.workId && !this.recoveryState(store, ctx).blocked
			&& (incident.statusRoute ? this.statusWorkCurrent(w, incident, ctx)
				: !w.consumed && this.eligible(w, ctx) && this.incidentCurrent(incident, ctx));
	}

	private statusWorkCurrent(w: WorkState, incident: NonNullable<ScheduleRecord['incident']>, ctx: ExtensionContext): boolean {
		const i = this.identity(ctx);
		return !!i && this.statusWork(w) && w.sessionKey === i.sessionKey && w.sessionId === i.sessionId
			&& i.branch.some(e => e.id === w.anchor) && this.incidentCurrent(incident, ctx);
	}

	private eligible(w: WorkState, ctx: ExtensionContext): boolean {
		const identity = this.identity(ctx);
		return Boolean(identity && !ctx.signal?.aborted && (w.state === "active" || w.state === "provisional")
			&& w.sessionKey === identity.sessionKey && w.sessionId === identity.sessionId && w.route === identity.route
			&& identity.branch.some(e => e.id === w.anchor));
	}

	private recoveryState(store: SchedulerStore, ctx: ExtensionContext) {
		const identity = this.identity(ctx);
		const markers = ctx.sessionManager.getBranch().flatMap(e => e.type === "custom"
			? [{ customType: e.customType, data: e.data as { sessionKey?: string; sessionId?: string } | undefined }] : []);
		const marked = markers.some(e => e.customType === "scheduler-recovery-established"
			&& (!e.data?.sessionKey || (e.data.sessionKey === identity?.sessionKey && e.data.sessionId === identity?.sessionId)));
		const unavailable = markers.some(e => e.customType === "scheduler-recovery-unavailable"
			&& e.data?.sessionKey === identity?.sessionKey && e.data?.sessionId === identity?.sessionId);
		store.recovery ??= { version: 1, blocked: false, works: {} };
		const w = identity && store.recovery.works[identity.sessionKey];
		if (this.recoveryUnavailable || unavailable || ((!w || w.sessionId !== identity?.sessionId)
			&& (marked || (identity && this.established.has(identity.sessionKey))))) store.recovery.blocked = true;
		return store.recovery;
	}

	private markEstablished(ctx: ExtensionContext): void {
		const identity = this.identity(ctx);
		if (!identity || this.established.has(identity.sessionKey)) return;
		this.established.add(identity.sessionKey);
		this.pi.appendEntry("scheduler-recovery-established", { version: 1, sessionKey: identity.sessionKey, sessionId: identity.sessionId });
	}

	private disableRecovery(owner: SchedulerOwner, ctx: ExtensionContext): void {
		if (owner.version !== this.generation || this.participation !== owner.generation) return;
		if (!this.participation || !this.valid(this.participation, ctx)) return;
		this.unknown(this.participation);
		this.recoveryUnavailable = true;
		if (this.recoveryDiagnosticShown) return;
		this.recoveryDiagnosticShown = true;
		const identity = this.identity(ctx);
		try {
			if (identity) this.pi.appendEntry("scheduler-recovery-unavailable", { version: 1, sessionKey: identity.sessionKey, sessionId: identity.sessionId });
		} catch {
			// Session persistence cannot become an ordinary tool-admission guard.
			// The local latch remains conservative; no durable guarantee is claimed.
		}
		this.notify(ctx, "Scheduler recovery bookkeeping unavailable; automatic inspection disabled. Ordinary input/tools remain available.", "warning");
	}

	private retireOwned(store: SchedulerStore, w: WorkState): void {
		for (const rec of Object.values(store.schedules)) {
			if (rec.status === "pending" && rec.recoveryOwner?.sessionKey === w.sessionKey && rec.recoveryOwner.workId === w.workId) {
				rec.status = "cancelled";
				rec.cancelledAt = rec.updatedAt = Date.now();
			}
		}
	}

	ensureCoverage(store: SchedulerStore, ctx: ExtensionContext, failedProvisional = false): void {
		const identity = this.identity(ctx);
		const recovery = this.recoveryState(store, ctx);
		const w = identity && recovery.works[identity.sessionKey];
		if (!w) return;
		const matching = Object.values(store.schedules).filter(r => (r.status === 'pending' || r.status === 'delivering')
			&& r.kind !== 'watchdog-v1' && this.matchesCurrentSession(r)
			&& (r.status === 'delivering' || r.kind !== 'settle-inspection-v1' || this.inspectionCurrent(store, r, ctx)));
		const ownedInspection = (r: ScheduleRecord) => r.kind === 'settle-inspection-v1' && r.recoveryOwner?.workId === w.workId;
		if (matching.some(r => r.status === 'pending' && ownedInspection(r))) return;
		const conditional = Object.values(store.schedules).some(rec => rec.status === "pending" && rec.recoveryConditional
			&& rec.recoveryOwner?.sessionKey === w.sessionKey && rec.recoveryOwner.workId === w.workId);
		if (recovery.blocked || !this.eligible(w, ctx) || w.consumed
			|| (w.state !== "active" && !((failedProvisional || conditional) && w.state === "provisional"))) {
			this.retireOwned(store, w);
			return;
		}
		if (matching.some(ownedInspection)) return;
		if (matching.some(r => !r.recoveryOwner)) { this.retireOwned(store, w); return; }
		if (matching.length) {
			// Refresh only an unclaimed owned inspection's context, not its due time,
			// identity or budget. A delivering envelope must stay byte-for-byte stable.
			for (const rec of matching) if (rec.status === "pending" && rec.recoveryOwner?.sessionKey === w.sessionKey
				&& rec.recoveryOwner.workId === w.workId) rec.message = this.inspectionText(w);
			return;
		}
		const id = `sched-${store.nextSeq.toString(36)}-${randomHex(3)}`;
		store.nextSeq += 1;
		store.schedules[id] = { id, message: this.inspectionText(w), dueAt: Date.now() + MIN_DELAY_MS,
			createdAt: Date.now(), updatedAt: Date.now(), status: "pending", originCwdKey: normalizeCwdKey(ctx.cwd),
			originCwd: ctx.cwd, originSessionFile: sessionFileOf(ctx), targetSessionFile: sessionFileOf(ctx),
			recoveryOwner: { sessionKey: w.sessionKey, workId: w.workId }, recoveryConditional: w.state === "provisional" };
		w.status = "bounded inspection coverage pending";
	}

	private inspectionText(w: WorkState): string {
		return `Scheduler-owned READ-ONLY inspection for work ${w.workId}. Inspect preserved context and report status/blocker or scope done. ` +
			`Next explicitly authorized task: ${w.nextTask || (w.remainingObligation ? "none selected; outstanding obligation retained" : "none; declare blocked or scope done")}. ` +
			this.obligationSummary(w) +
			`Question: ${w.question || "none"}; default: ${w.defaultAnswer || "none"}. ` +
			`Worker: ${w.worker}; mutation: ${w.mutation}. No writes, shell, worker launch/replay/adoption, collector reset or tool replay. ` +
			`Do not perform the cancelled task. Other authorized work need not wait for the question, but this automatic activity is inspection only.`;
	}

	async onMessageEnd(owner: SchedulerOwner, message: any, _ctx: ExtensionContext): Promise<void> {
		this.check(owner);
		if (message.role === "assistant" && !this.closed)
			this.finalAssistant = { stopReason: message.stopReason, errorMessage: message.errorMessage };
	}

	private async onAcceptedContext(owner: SchedulerOwner, ctx: ExtensionContext): Promise<void> {
		if (this.closed) return;
		// Only a persisted accepted user entry creates provisional authority. Input
		// admission, startup and idle by themselves never create work.
		const identity = this.identity(ctx);
		if (!identity) return;
		const entry = [...identity.branch].reverse().find(e => e.type === "message" && e.message.role === "user");
		if (!entry || entry.type !== "message" || entry.id === this.lastAcceptedUserId) return;
		this.lastAcceptedUserId = entry.id;
		const text = this.messageText(entry.message);
		const wake = this.wakeBoundary;
		// The SDK can append a queued owner follow-up before agent_settled.
		// Release only this inspection's tool guard, and only once its exact
		// envelope precedes a persisted ordinary input on this branch. Keep the
		// delivery reservation/receipt independent of tool admission.
		if (wake?.sent && wake.envelope && wake.claimed.id.startsWith('settle-') && !wake.inspectionEnded
			&& wake.preflight !== 'rejected' && !text.startsWith('[Agent Scheduler Wake-Up]\n')
			&& identity.branch.some(e => e.type === 'message' && e.message.role === 'user' && this.messageText(e.message) === wake.envelope)) {
			wake.inspectionEnded = true;
			if (this.recoveryGuard?.claim === wake) this.recoveryGuard = undefined;
		}
		if (this.isTerminalInspection(ctx, true)) return; // status-only input never reopens work
		const watchdogResponse = !!(await this.bridge("owned", { text }));
		this.check(owner);
		this.watchdogResponse = watchdogResponse;
		const pendingOwned = [...this.pendingConfirmations.values()].some(p => p.sent && p.envelope === text && p.work);
		// A positively accepted ordinary entry clears ownership, even if its
		// bookkeeping later fails. Owned receipts must first match durable state.
		if (!pendingOwned && !text.startsWith("[Agent Scheduler Wake-Up]\n")) this.recoveryGuard = undefined;
		this.finalAssistant = undefined;
		const generation = this.generation;
		const accepted = await this.mutate(owner, store => {
			if (!this.current(generation, ctx)) return false;
			// Reload can reconstruct an already-appended automatic wake without an
			// in-memory pending receipt. Do not turn that wake into ordinary authority.
			const id = text.startsWith("[Agent Scheduler Wake-Up]\n") ? /^Schedule: #([^\s(]+)/m.exec(text)?.[1] : undefined;
			const rec = id ? store.schedules[id] : undefined;
			if (rec?.recoveryOwner && rec.triggeredAt && this.matchesCurrentSession(rec) && text === buildWakeEnvelope(rec, rec.triggeredAt)) {
				const work = store.recovery?.works[rec.recoveryOwner.sessionKey];
				if (work && rec.recoveryOwner.workId === work.workId)
					this.recoveryGuard = { generation, inputRevision: this.inputRevision, work: { ...work }, terminal: rec.kind === 'settle-inspection-v1' };
				return false;
			}
			// An ordinary scheduler receipt is ordinary accepted work, not an
			// inspection. Neither its label nor a queued send grants ownership.
			this.recoveryGuard = undefined;
			const r = this.recoveryState(store, ctx);
			if (r.blocked) return false;
			const prior = r.works[identity.sessionKey];
			if (prior) {
				if (prior.state === "done" && prior.status === "provisional work settled" && prior.route === identity.route) {
					prior.state = "provisional";
					prior.anchor = entry.id;
					prior.status = "accepted provisional work";
				}
				return true;
			}
			if (Object.keys(r.works).length >= 128) return false;
			r.works[identity.sessionKey] = { sessionKey: identity.sessionKey, sessionId: identity.sessionId,
				workId: entry.id, anchor: entry.id, route: identity.route, state: "provisional", nextTask: "",
				question: "", defaultAnswer: "", reminders: 0, worker: "unknown", mutation: "unknown", consumed: 0, status: "accepted provisional work" };
			return true;
		});
		if (accepted && this.current(generation, ctx)) this.markEstablished(ctx);
	}

	async actionWork(owner: SchedulerOwner, params: AgentSchedulerInput, ctx: ExtensionContext) {
		let established = false;
		const revoking = ["paused", "stopped", "done"].includes(params.workState ?? "") || params.watchdog === false;
		const changes = params.workState !== undefined || params.watchdog !== undefined || params.completedStep !== undefined || params.remainingObligation !== undefined || params.nextTask !== undefined || params.resolveObligation !== undefined;
		if (changes) this.invalidateWatchdog(revoking);
		const file = sessionFileOf(ctx), sessionId = ctx.sessionManager.getSessionId();
		const identity = this.identity(ctx);
		if (!file || !sessionId || (!identity && !revoking)) return textResult("Work state unavailable: durable session, branch and selected route required.");
		const generation = this.generation, controlRevision = this.watchdogRevision;
		let refresh = false;
		let committedWatchdog: WatchdogState | undefined;
		let result;
		try { result = await this.mutate(owner, store => {
			if (!this.current(generation, ctx) || controlRevision !== this.watchdogRevision || sessionId !== ctx.sessionManager.getSessionId()) return textResult("Stale work operation refused.");
			// Revocation is negative authority: an exact physical session/work may
			// withdraw watchdog permission even off its activation route/branch.
			// Do not update obligations, progress, inspection coverage or budgets.
			const prior = store.recovery?.works[normalizeSessionFileKey(file)];
			if (revoking && prior?.sessionKey === normalizeSessionFileKey(file) && prior.sessionId === sessionId
				&& (!params.workId || params.workId === prior.workId)
				&& (!identity || prior.route !== identity.route || !identity.branch.some(e => e.id === prior.anchor))) {
				prior.watchdog ??= { version: 1, enabled: false, suppressed: true, controlRevision: 0, epoch: 0, slots: [] };
				prior.watchdog.suppressed = true;
				if (params.watchdog === false) prior.watchdog.enabled = false;
				prior.watchdog.controlRevision++;
				prior.revision = (prior.revision ?? 0) + 1;
				for (const s of Object.values(store.schedules)) if (s.kind === "watchdog-v1" && s.status === "pending"
					&& s.watchdogOwner?.sessionKey === prior.sessionKey && s.watchdogOwner.sessionId === prior.sessionId
					&& s.watchdogOwner.workId === prior.workId) {
					s.status = "cancelled"; s.cancelledAt = Date.now();
				}
				committedWatchdog = JSON.parse(JSON.stringify(prior.watchdog));
				return textResult("Watchdog durably suppressed; work session/branch/route authority unchanged.");
			}
			if (!identity) return textResult("Work state unavailable: durable session, branch and selected route required.");
			const r = this.recoveryState(store, ctx);
			if (r.blocked) return textResult("Automatic recovery unavailable: established state is missing/corrupt.");
			let w = r.works[identity.sessionKey];
			if (!params.workState && !params.remind && params.remainingObligation === undefined
				&& params.resolveObligation === undefined && params.completedStep === undefined && params.watchdog === undefined && params.progressRef === undefined)
				return textResult(w ? this.workSummary(w) : "No explicit work; scope not invented.");
			if (params.remainingObligation !== undefined && (!validRemainingObligation(params.remainingObligation)
				|| params.workState !== "active" || params.resolveObligation !== undefined))
				return textResult("Error: register one explicit remainingObligation {id,parentScope,task} with active; resolve separately.");
			if (params.completedStep !== undefined && (typeof params.completedStep !== "string" || params.completedStep.length > 2000))
				return textResult("Error: completedStep must be a string of at most 2000 characters.");
			if (params.resolveObligation !== undefined && (!w?.remainingObligation || params.resolveObligation !== w.remainingObligation.id))
				return textResult("Error: resolveObligation must match the exact outstanding id; nothing changed.");
			if (w?.remainingObligation && params.remainingObligation !== undefined
				&& (["id", "parentScope", "task"] as const).some(key => w!.remainingObligation![key] !== params.remainingObligation![key]))
				return textResult("Error: resolve the outstanding obligation before replacing it; nothing changed.");
			if (!w) {
				if (Object.keys(r.works).length >= 128) return textResult("Recovery ledger full; no authority evicted.");
				w = r.works[identity.sessionKey] = { sessionKey: identity.sessionKey, sessionId: identity.sessionId,
					workId: params.workId?.trim() || identity.branch[identity.branch.length - 1].id,
					anchor: identity.branch[identity.branch.length - 1].id, route: identity.route, state: "provisional",
					nextTask: "", question: "", defaultAnswer: "", reminders: 0, worker: "unknown", mutation: "unknown", consumed: 0, status: "registered" };
			}
			established = true;
			if (params.workId && w.workId !== params.workId) return textResult("Work identity mismatch; no automatic authority transferred.");
			if (w.sessionId !== identity.sessionId || w.route !== identity.route || !identity.branch.some(e => e.id === w.anchor))
				return textResult("Work session/branch/route mismatch; no authority transferred.");
			w.revision = (w.revision ?? 0) + 1;
			w.progress ??= { version: 1, epoch: 0, reference: identity.branch[identity.branch.length - 1].id, history: [] };
			w.watchdog ??= { version: 1, enabled: false, suppressed: false, controlRevision: 0, epoch: 0, slots: [] };
			if (params.watchdog !== undefined) {
				w.watchdog.enabled = params.watchdog && !w.watchdogDisabled;
				w.watchdog.suppressed = !params.watchdog;
				w.watchdog.controlRevision++;
			}
			if (["paused", "stopped", "done"].includes(params.workState ?? "")) {
				w.watchdog.suppressed = true; w.watchdog.controlRevision++;
			}
			refresh = this.qualifyProgress(w, params.progressRef, params.completedStep, ctx);
			if (refresh) this.retireOwned(store, w);
			const priorState = w.state;
			if (params.remainingObligation !== undefined) w.remainingObligation = { ...params.remainingObligation };
			if (params.resolveObligation !== undefined) delete w.remainingObligation;
			if (params.completedStep !== undefined) w.completedStep = params.completedStep.trim();
			if (params.nextTask !== undefined) w.nextTask = params.nextTask.trim().slice(0, 2000);
			let deferred = "";
			if (params.workState === "done" && (w.remainingObligation
				|| (priorState === "active" && w.nextTask && params.resolveObligation === undefined))) {
				// A step or generic done cannot erase an independent obligation. For
				// legacy active nextTask only, explicit empty nextTask still closes scope.
				w.state = priorState === "paused" || priorState === "stopped" ? priorState : "active";
				deferred = "Completion deferred: authorized work remains; resolve the exact obligation id (or explicitly clear legacy nextTask). ";
			} else if (params.workState) w.state = params.workState;
			if (params.question !== undefined) w.question = params.question.slice(0, 1000);
			if (params.defaultAnswer !== undefined) w.defaultAnswer = params.defaultAnswer.slice(0, 1000);
			if (params.worker) w.worker = params.worker;
			if (params.mutation) w.mutation = params.mutation;
			let reminder = "";
			if (params.remind && w.question && w.reminders < 2) {
				w.reminders += 1;
				reminder = `Reminder ${w.reminders}/2: ${w.question}; default: ${w.defaultAnswer || "not supplied"}. `;
			}
			w.status = w.state === "done" ? "scope done" : w.remainingObligation ? "authorized obligation outstanding"
				: w.nextTask ? "next authorized task recorded" : "blocked: no next authorized task";
			this.ensureCoverage(store, ctx);
			this.ensureWatchdog(store, w, ctx);
			committedWatchdog = JSON.parse(JSON.stringify(w.watchdog));
			return textResult(deferred + reminder + this.workSummary(w) + (params.progressRef ? (refresh ? " Qualified progress: one inspection epoch refreshed." : " Progress not qualified; no allowance or spell refunded.") : ""));
		}); } catch (error) {
			this.failWatchdog(owner, ctx);
			if ((error as { committed?: boolean }).committed) return textResult("Work mutation committed; cleanup unavailable. Do not replay.", { committed: true });
			return textResult("Work persistence unavailable; watchdog locally suppressed. Ordinary work remains available.");
		}
		if (this.current(generation, ctx) && controlRevision === this.watchdogRevision) {
			if (committedWatchdog && params.watchdog === true && !committedWatchdog.suppressed && !this.watchdogFailed) this.watchdogSuppressed = false;
			if (committedWatchdog) this.pi.events.emit("item15:control", { facts: committedWatchdog });
			if (established) this.markEstablished(ctx);
			this.rearm(owner, ctx);
		}
		return result;
	}

	private obligationSummary(w: WorkState): string {
		return (w.remainingObligation ? `Parent scope: ${w.remainingObligation.parentScope}. Outstanding obligation ${w.remainingObligation.id}: ${w.remainingObligation.task}. ` : "") +
			(w.completedStep ? `Completed step: ${w.completedStep}. ` : "");
	}

	private workSummary(w: WorkState): string {
		return `Work ${w.workId}: ${w.state}; ${w.status}. Budget consumed: ${w.consumed}/1; progress epoch ${w.progress?.epoch ?? 0}. Watchdog ${w.watchdog?.enabled && !w.watchdog.suppressed ? "enabled" : "disabled/suppressed"}; slots ${w.watchdog?.slots.length ?? 0}/2. ` +
			`Next: ${w.nextTask || (w.remainingObligation ? "none selected; outstanding obligation retained" : "none; blocked or scope done")}. Question: ${w.question || "none"}; default: ${w.defaultAnswer || "none"}; reminders ${w.reminders}/2. ` +
			this.obligationSummary(w) +
			`Worker ${w.worker}; mutation ${w.mutation}. Arbitrary prose intention, external worker closure and reminders through other tools are not mechanically known.`;
	}

	async onBeforeSettle(owner: SchedulerOwner, event: AgentBeforeSettleEvent, ctx: ExtensionContext): Promise<BoundaryResult | undefined> {
		const generation = this.generation;
		const inputRevision = this.inputRevision;
		const identity = this.identity(ctx);
		if (!identity || this.closed || this.isTerminalInspection(ctx)) return;
		// Entering this boundary is not settlement: other handlers can continue.
		const final = this.finalAssistant;
		const claim = await this.mutate(owner, store => {
			if (!this.current(generation, ctx) || inputRevision !== this.inputRevision) return;
			const r = this.recoveryState(store, ctx);
			const w = r.works[identity.sessionKey];
			if (r.blocked || !w) return;
			if (event.outcome === "aborted" || final?.stopReason === "aborted" || ctx.signal?.aborted) {
				w.state = "paused"; w.status = "aborted; automatic action suppressed"; this.retireOwned(store, w); return;
			}
			// A real managed observer makes the decision after final settlement. Never
			// spend a legacy continuation or its budget on an intermediate boundary.
			if (event.outcome === 'error' && final?.stopReason === 'error' && storeOwner.hasTerminalObserver(this.capability, ctx.sessionManager)) return;
			if (event.outcome !== "error" || final?.stopReason !== "error") {
				// Preserve existing conditional coverage through chained boundaries;
				// successful provisional authority is retired at agent_settled.
				this.ensureCoverage(store, ctx);
				return;
			}
			if (!this.eligible(w, ctx)) { this.retireOwned(store, w); return; }
			if (w.consumed) { w.status = "exhausted; inspect explicitly"; this.retireOwned(store, w); return; }
			// Narrow categories only; raw provider payload is never persisted/reported.
			const text = final.errorMessage ?? "";
			const transient = /(?:connection|websocket|network|ECONNRESET|socket|fetch failed|503|502|idle timeout)/i.test(text)
				&& !/(?:401|403|unauthor|forbidden|quota|billing|invalid.api|not.found)/i.test(text);
			if (!transient) { w.consumed = 1; w.status = "permanent or unclassified error; no automatic action"; this.retireOwned(store, w); return; }
			const ordinaryCoverage = Object.values(store.schedules).some(rec => rec.kind !== "watchdog-v1" && !rec.recoveryOwner
				&& (rec.status === "pending" || rec.status === "delivering") && this.matchesCurrentSession(rec));
			if (ordinaryCoverage) { this.retireOwned(store, w); w.status = "ordinary wake supplies coverage unchanged"; return; }
			if (!event.context.canContinue || event.continue || ctx.hasPendingMessages()) { this.ensureCoverage(store, ctx, true); return; }
			w.consumed = 1;
			w.status = "inspection continuation claimed; result may be unknown";
			this.retireOwned(store, w);
			return { ...w };
		});
		if (!claim || !this.current(generation, ctx) || inputRevision !== this.inputRevision || !this.eligible(claim, ctx)) return;
		this.recoveryGuard = { generation, inputRevision, work: claim };
		return { entries: [...event.entries, { type: "custom_message", customType: "scheduler-inspection", display: true,
			content: this.inspectionText(claim), details: { workId: claim.workId } }], continue: true };
	}

	private terminalCheckAllowed(ctx: ExtensionContext, refresh: boolean): boolean {
		// A fresh host refresh failure may follow a settled inspection without
		// appending a user entry. History still restricts tools and run reports.
		return !this.isTerminalInspection(ctx) || (refresh && !this.recoveryGuard
			&& !this.boundaryReserved && this.contextIsIdle(ctx) && !ctx.hasPendingMessages());
	}

	isTerminalInspection(ctx: ExtensionContext, acceptingUserEntry = false): boolean {
		if (this.recoveryGuard?.terminal || [...this.pendingConfirmations.values()].some(p => p.incident?.refresh && p.sent
			&& p.preflight !== 'rejected' && !p.inspectionEnded)) return true;
		// On reload the accepted entry can outlive all in-memory guards, and
		// the store may no longer be readable. A reserved inspection envelope
		// can narrow tool admission, never grant it. Do not wait for I/O to
		// restore the restriction or infer ordinary authority from a missing row.
		const entry = ctx.sessionManager?.getBranch?.().slice().reverse().find(e => e.type === 'message' && e.message.role === 'user');
		return entry?.type === 'message' && /^\[Agent Scheduler Wake-Up\]\r?\nSchedule: #settle-/.test(this.messageText(entry.message))
			&& (acceptingUserEntry || !storeOwner.isJobWatchRunAfter(this.capability, ctx.sessionManager, entry.id));
	}

	guardTool(event: ToolCallEvent, ctx: ExtensionContext) {
		if (this.isTerminalInspection(ctx)) {
			const readOnly = ['read','grep','find','ls'].includes(event.toolName)
				|| (event.toolName === 'agent_scheduler' && event.input.action === 'inspect' && Object.keys(event.input).length === 1);
			if (!readOnly) return {block:true, reason:'Terminal check-in is read-only; no work or tool replay.', terminate:true};
			return; // Status-only admission does not grant authority on the work item's original route.
		}
		const guard = this.recoveryGuard;
		if (!guard) return;
		const valid = this.current(guard.generation, ctx) && guard.inputRevision === this.inputRevision && this.eligible(guard.work, ctx);
		const inspect = ["read", "grep", "find", "ls"].includes(event.toolName)
			|| (event.toolName === "agent_scheduler" && (["get", "list"].includes(String(event.input.action))
				|| (event.input.action === "work" && !event.input.remind && event.input.remainingObligation === undefined
					&& event.input.watchdog === undefined && event.input.progressRef === undefined
					&& (event.input.workState ? ["paused", "stopped", "done"].includes(String(event.input.workState))
						: Object.keys(event.input).every(key => ["action", "workId"].includes(key))))));
		if (!valid || !inspect) return { block: true, reason: "Owned recovery is read-only inspection/status only; no tool/worker replay.", terminate: true };
	}

	async onToolCall(event: ToolCallEvent, ctx: ExtensionContext) {
		// Enforce recovery restrictions independently of optional progress bookkeeping.
		const refusal = this.guardTool(event, ctx);
		if (refusal) return refusal;
		if (event.toolName === "agent_scheduler") return; // executeTool has its own admission; inspect stays read-only.
		// Inspecting or compacting model context does not change work's mutation disposition.
		if (["read", "grep", "find", "ls", "context_usage", "agent_compact"].includes(event.toolName)) return;
		const guard = this.recoveryGuard, generation = this.participation;
		try {
			await this.track(ctx, async owner => {
				await this.captureOperation(owner, event, ctx);
				await this.noteMutation(owner, ctx);
			});
		} catch {
			// Failed bookkeeping is not evidence of progress or a clean mutation.
			this.operations.delete(event.toolCallId);
			if (generation === this.participation) this.recoveryUnavailable = true;
		}
		if (guard !== this.recoveryGuard || generation !== this.participation)
			return { block: true, reason: "Scheduler participation changed during tool admission.", terminate: true };
		return this.guardTool(event, ctx);
	}

	async noteMutation(owner: SchedulerOwner, ctx: ExtensionContext): Promise<void> {
		const identity = this.identity(ctx);
		const generation = this.generation;
		if (!identity) return;
		try {
			await this.mutate(owner, store => {
				if (!this.current(generation, ctx)) return;
				const w = this.recoveryState(store, ctx).works[identity.sessionKey];
				if (w) w.mutation = "unknown";
			});
		} catch {
			// Bookkeeping is not ordinary tool admission. Never throw here.
			this.disableRecovery(owner, ctx);
		}
	}

	// -- ui ----------------------------------------------------------------

	private notify(ctx: ExtensionContext | undefined, message: string, type: "info" | "warning" | "error"): void {
		if (!ctx) return;
		try {
			if (ctx.hasUI) ctx.ui.notify(message, type);
		} catch {
			/* ignore */
		}
	}
}

function textResult(
	text: string,
	details?: unknown,
): { content: { type: "text"; text: string }[]; details: unknown } {
	return { content: [{ type: "text", text }], details: details ?? {} };
}

// ---------------------------------------------------------------------------
// Extension factory
// ---------------------------------------------------------------------------

function registerAgentScheduler(
	pi: ExtensionAPI,
	resolvedDependencies: ResolvedSchedulerDependencies,
	directory: string,
	capability: unknown,
): void {
	const runtime = new SchedulerRuntime(pi, resolvedDependencies, directory, capability);
	const command = (name: string, options: { description: string; handler: (args: string, ctx: ExtensionCommandContext, owner: SchedulerOwner) => Promise<void> }) =>
		pi.registerCommand(name, { ...options, handler: (args, ctx) => runtime.track(ctx, owner => options.handler(args, ctx, owner)) });

	// Bounded bridge to THIS runtime, not another scheduler. The caller gets
	// an immediate Promise reply; absence of this listener is a visible refusal.
	pi.events.on("item15:outcome", (request: any) => {
		if (request?.ctx && typeof request.requestId === "string")
			request.reply?.(runtime.track(request.ctx, owner => runtime.watchdogOutcome(owner, request.requestId, request.outcome, request.ctx)));
	});
	pi.events.on("item15:stop", (request: any) => {
		try { void runtime.track(request?.ctx, owner => runtime.stopWatchdog(owner, request?.ctx)).catch(() => {}); } catch { /* refused before effects */ }
	});
	pi.events.on("headless-coordinator:wake", (request: any) => {
		if (!request || typeof request.reply !== "function") return;
		request.reply(runtime.track(request.ctx, owner => runtime.replenishCoordinatorWake(owner, request.launchId, request.ctx)));
	});

	// session_start: capture cwd, recover stuck deliveries, then drain/arm per
	// the start reason (see onSessionStart). Never start the timer in factory.
	pi.on("session_start", async (event, ctx) => {
		await runtime.onSessionStart(event, ctx);
	});

	// session_shutdown: clear the session-scoped timer. Persisted state survives.
	pi.on("session_shutdown", async (_event, ctx) => {
		await runtime.onSessionShutdown(ctx);
	});

	// Another process can insert a schedule while this runtime has no timer for
	// it. Input reserves the boundary through preflight and, if admitted, through
	// agent_settled. A rejected input releases only its reservation. `context` confirms
	// that a scheduler wake user turn was actually appended before finalization.
	pi.on("input", (event, ctx) => runtime.track(ctx, owner => runtime.onInput(owner, event, ctx)));
	pi.on("message_end", (event, ctx) => runtime.track(ctx, owner => runtime.onMessageEnd(owner, event.message, ctx)));
	pi.on("agent_before_settle", (event, ctx) => runtime.track(ctx, owner => runtime.onBeforeSettle(owner, event, ctx)));
	pi.on("session_tree", (_event, ctx) => runtime.track(ctx, owner => { runtime.invalidate(owner); runtime.rearm(owner, ctx); }));
	pi.on("model_select", (_event, ctx) => runtime.track(ctx, owner => { runtime.invalidate(owner); runtime.rearm(owner, ctx); }));
	pi.on("thinking_level_select", (_event, ctx) => runtime.track(ctx, owner => { runtime.invalidate(owner); runtime.rearm(owner, ctx); }));
	pi.on("tool_call", (event, ctx) => runtime.onToolCall(event, ctx));
	pi.on("turn_end", (_event, ctx) => runtime.track(ctx, owner => runtime.rearm(owner, ctx)));
	pi.on("context", (_event, ctx) => runtime.track(ctx, owner => runtime.onContext(owner, ctx)));
	pi.on("agent_settled", (_event, ctx) => runtime.settledEvent(ctx));

	// LLM-callable tool.
	pi.registerTool({
		name: "agent_scheduler",
		label: "Agent Scheduler",
		description:
			"Schedule future agent wake-ups. Actions: schedule (create a future " +
			"user message via exactly one of at/delaySeconds/delayMinutes/delayHours/" +
			"delayDays + message, optionally targetSessionFile), list, get, cancel. " +
			"Schedule ids accept unique prefixes for get/cancel. Explicit targets, or the " +
			"origin session as fallback, route to one Pi window; legacy records with neither remain cwd-scoped. " +
			"inspect: explicitly read-only current schedules/work snapshot in an established host-bound namespace; unavailable components are explicit, without repair or handover authority. " +
			"work: record active/paused/stopped/done, nextTask, question/defaultAnswer, worker and mutation disposition; inspect with action work alone. " +
			"watchdog:true explicitly enables target-owned 15-minute idle checks (requires covered local messaging); false suppresses, without refunds. completedStep + progressRef (finalized successful ordinary edit/write result ENTRY id) can refresh one inspection epoch; RESUME/bookkeeping/analysis/external-worker assertions cannot. " +
			"Before an intermediate step, register remainingObligation {id,parentScope,task} with active. completedStep or done/empty nextTask cannot resolve it; " +
			"use done + resolveObligation:<exact id> for explicit completion/withdrawal. Legacy active nextTask requires explicit clearing to close. Pause/stop are immediate. remind is capped at twice.",
		promptSnippet: "Schedule delayed agent wake-ups that re-inject a user message later",
		promptGuidelines: [
			"Use agent_scheduler to wake yourself up later to check on long-running work " +
				"(downloads, subagents, builds) instead of staying active.",
			"Record already authorized parent scope and one remainingObligation before completing an intermediate step; completedStep is not whole-task completion. Resolve/withdraw the exact obligation id explicitly, never via generic done/empty nextTask. Never invent scope. Pause/stop are immediate. A question retains its default; other authorized work need not wait. Automatic recovery is read-only inspection, never writer/tool replay.",
		],
		parameters: AgentSchedulerParams,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (params.action === "inspect") {
				if (Object.keys(params).some(k => k !== "action")) throw new Error("Observation accepts no mutation or routing fields");
				return runtime.inspectReadOnly(ctx, _signal);
			}
			if (runtime.isTerminalInspection(ctx)) throw new Error('Terminal check-in permits only read-only scheduler inspect');
			return runtime.track(ctx, owner => {
				if (runtime.isTerminalInspection(ctx)) throw new Error('Terminal check-in permits only read-only scheduler inspect');
				return runtime.executeTool(owner, params, ctx);
			});
		},
	});

	command("scheduler-work", {
		description: 'Inspect work, or /scheduler-work <active|paused|stopped|done> [JSON: nextTask, remainingObligation:{id,parentScope,task}, completedStep, resolveObligation:<exact id>, question, defaultAnswer, worker, mutation]. Done cannot clear an outstanding obligation; pause/stop immediate. No budget reset.',
		handler: async (args, ctx, owner) => {
			const match = /^(active|paused|stopped|done)(?:\s+([\s\S]+))?$/.exec(args.trim());
			try {
				const fields = match?.[2] ? JSON.parse(match[2]) : {};
				if (!fields || typeof fields !== "object" || Array.isArray(fields)
					|| Object.keys(fields).some(k => !["nextTask", "question", "defaultAnswer", "worker", "mutation", "workId", "remind", "remainingObligation", "completedStep", "resolveObligation", "watchdog", "progressRef"].includes(k))
					|| ["nextTask", "question", "defaultAnswer", "workId", "completedStep", "resolveObligation", "progressRef"].some(k => fields[k] !== undefined && typeof fields[k] !== "string")
					|| (fields.remainingObligation !== undefined && !validRemainingObligation(fields.remainingObligation))
					|| (fields.worker !== undefined && !["none", "live", "unknown"].includes(fields.worker))
					|| (fields.mutation !== undefined && !["clear", "unknown"].includes(fields.mutation))
					|| (fields.watchdog !== undefined && typeof fields.watchdog !== "boolean")
					|| (fields.remind !== undefined && typeof fields.remind !== "boolean") || (args.trim() && !match)) throw new Error("Invalid work fields");
				const result = await runtime.actionWork(owner, { ...fields, action: "work", workState: match?.[1] as AgentSchedulerInput["workState"] }, ctx);
				if (runtime.canForward(owner)) ctx.ui.notify(result.content[0].text, "info");
			} catch { if (runtime.canForward(owner)) ctx.ui.notify("Usage: /scheduler-work [active|paused|stopped|done [JSON fields]]", "warning"); }
		},
	});

	// /schedule-agent <delay> <message>  e.g. /schedule-agent 10m check the download
	// Optional prefix: --target-session <session-file|current>
	// Also: /schedule-agent 2h -- check the download
	//       /schedule-agent at 2026-06-20T12:00:00Z check the download
	//       /schedule-agent at 2026-06-20 12:00 -- check the download
	command("schedule-agent", {
		description:
			"Schedule a future agent wake-up. Prefix any form with --target-session " +
			"<session-file|current>. Forms: /schedule-agent <delay> <message>, " +
			"/schedule-agent <delay> -- <message>, /schedule-agent at <iso> <message>, " +
			"/schedule-agent at <date> <time> [--] <message>. Delays like 10m, 2h, 1d, 30s.",
		handler: async (args, ctx, owner) => {
			const parsed = parseScheduleArgs(args);
			if (!parsed) {
				ctx.ui.notify(
					"Usage: /schedule-agent [--target-session <session-file|current>] " +
						"<delay> <message> | <delay> -- <message> | at <iso> <message> | " +
						"at <date> <time> [--] <message>",
					"warning",
				);
				return;
			}
			const target = resolveRequestedTargetSession(parsed.targetSessionFile, ctx);
			if (target.error) {
				ctx.ui.notify(target.error, "error");
				return;
			}
			const now = Date.now();
			const dueAt =
				parsed.source === "relative"
					? nudgeDueAt(now + parsed.delayMs, now)
					: nudgeDueAt(parsed.dueAt, now);
			const originCwdKey = normalizeCwdKey(ctx.cwd);
			const originSessionFile = sessionFileOf(ctx);
			const created = await runtime.mutate(owner, (store) => {
				const pendingForCwd = Object.values(store.schedules).filter(
					(r) => r.status === "pending" && r.originCwdKey === originCwdKey,
				).length;
				if (pendingForCwd >= MAX_PENDING_PER_CWD) {
					return { error: `Backlog limit reached (${MAX_PENDING_PER_CWD} pending).` };
				}
				const id = `sched-${store.nextSeq.toString(36)}-${randomHex(3)}`;
				store.nextSeq += 1;
				store.schedules[id] = {
					id,
					message: parsed.message,
					dueAt,
					createdAt: now,
					status: "pending",
					originCwdKey,
					originCwd: ctx.cwd,
					originSessionFile,
					targetSessionFile: target.targetSessionFile,
					createdBy: "slash",
					updatedAt: now,
				};
				runtime.ensureCoverage(store, ctx);
				return { id, dueAt };
			});
			if (!runtime.canForward(owner)) return;
			if ("error" in created) {
				ctx.ui.notify(created.error ?? "Scheduling failed", "error");
				return;
			}
			ctx.ui.notify(
				`Scheduled #${created.id} for ${new Date(created.dueAt).toISOString()} ` +
					`(in ${formatDelay(created.dueAt - now)}).`,
				"info",
			);
			runtime.rearm(owner, ctx);
		},
	});

	// /schedules [all]  — list pending (or all) schedules
	command("schedules", {
		description: "List pending schedules (or /schedules all for every status/cwd)",
		handler: async (args, ctx, owner) => {
			const wantAll = args.trim() === "all";
			const store = await runtime.inspectStore(owner, ctx);
			const now = Date.now();
			const key = normalizeCwdKey(ctx.cwd);
			const currentSessionFile = sessionFileOf(ctx);
			let records = Object.values(store.schedules).sort((a, b) => a.dueAt - b.dueAt);
			if (!wantAll) {
				records = records.filter(
					(r) =>
						r.status === "pending" &&
						scheduleMatchesSession(r, key, currentSessionFile),
				);
			}
			if (records.length === 0) {
				ctx.ui.notify(
					wantAll ? "No schedules stored." : "No pending schedules for this cwd.",
					"info",
				);
				return;
			}
			const lines = records.map((r) => formatSchedule(r, now));
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	// /cancel-schedule <id|prefix>
	command("cancel-schedule", {
		description:
			"Cancel a scheduled wake-up by id or unique prefix " +
			"(e.g. /cancel-schedule sched-abc)",
		handler: async (args, ctx, owner) => {
			const input = args.trim();
			if (!input) {
				ctx.ui.notify("Usage: /cancel-schedule <id|prefix>", "warning");
				return;
			}
			const result = await runtime.executeTool(owner, { action: "cancel", id: input }, ctx);
			if (runtime.canForward(owner)) ctx.ui.notify(result.content[0].text, "info");
		},
	});
}

export function createAgentSchedulerExtension(
	dependencies: SchedulerDependencies = {},
): (pi: ExtensionAPI, context?: ExtensionFactoryContext) => void {
	const resolvedDependencies = resolveSchedulerDependencies(dependencies);
	return (pi, context) => {
		if (context !== undefined && (!context || typeof context !== "object" || !context.source
			|| !["file", "inline"].includes(context.source.kind)
			|| (Object.hasOwn(context, "capability") && context.capability === undefined))) throw new Error("Invalid Scheduler factory context");
		const capability = context?.capability;
		if (capability !== undefined && Object.keys(dependencies).length) throw new Error("Restricted Scheduler does not admit injected dependencies");
		registerAgentScheduler(pi, resolvedDependencies, getAgentDir(), capability);
	};
}

export default createAgentSchedulerExtension();
