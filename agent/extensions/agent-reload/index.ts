import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { promises as fsp } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

/**
 * Agent-operated Pi reload bridge — public command-dispatch +
 * session_shutdown confirmation edition (v4, bundled-runtime fix).
 *
 * Design (see FIX_PLAN.md):
 * - The LLM-callable `agent_reload_runtime` tool schedules a background idle
 *   poll that waits for `ctx.isIdle() && !ctx.hasPendingMessages()` (2 stable
 *   ticks), then dispatches `/agent-reload-runtime` through Pi 0.84.2+'s public
 *   `pi.sendUserMessage(..., { expandPromptTemplates: true })` path.
 * - Success is confirmed via the `session_shutdown` event with reason
 *   "reload" (fires in the still-alive OLD instance, correct cwd, before
 *   teardown). NOT session_start (cwd-fragile in the rebuilt instance,
 *   module state reset).
 * - An explicit phase machine guards against double-fire and stuck state.
 * - A verification timer affirms FAILURE only (on success the process is
 *   rebuilt; the timer's purpose collapses). On silent failure, one bounded
 *   autonomous retry is attempted (the agent has stopped; only the timer
 *   can retry).
 * - Diagnostics merge on every write (audit trail across polls/reloads).
 *
 * This no longer depends on the private `pi.executeCommand` patch. Pi 0.84.3+
 * launches a bundled CLI, so patching only dist/core/* cannot affect the live
 * CLI runtime. Public command expansion survives npm updates and works in the
 * actual bundled runtime.
 *
 * Diagnostics: ONE canonical location at `~/.pi/agent/agent-reload-diagnostics.json`
 * regardless of session cwd. Atomic writes (temp + rename). Write failures
 * are logged to stderr (never swallowed silently).
 */
const RELOAD_COMMAND = "agent-reload-runtime";
const POLL_INTERVAL_MS = 500;
const IDLE_TICKS_REQUIRED = 2;
const VERIFICATION_TIMEOUT_MS = 6_000;
const EXECUTE_COMMAND_HARD_TIMEOUT_MS = 25_000;
const RETRY_DELAY_MS = 2_000;
const MAX_RETRIES = 1;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Phase = "idle" | "polling" | "command-in-flight" | "verifying" | "done" | "failed";

interface ExecuteEntry {
	ts: number;
	phase: Phase;
	requestId?: string;
	executeCommandAvailable: boolean;
	cwd: string;
	coalesced: boolean;
}

interface TickEntry {
	ts: number;
	isIdle: boolean;
	hasPendingMessages: boolean;
	stableIdle: boolean;
	idleTicks: number;
}

interface ReloadDiagnostics {
	requestId?: string;
	phase: Phase;
	scheduled?: number;
	requested?: number;
	idleDetected?: number;
	reloadInvoked?: number;
	executeCommandResolved?: number;
	executeCommandDurationMs?: number;
	executeCommandRejected?: boolean;
	reloadConfirmed?: boolean;
	confirmedAt?: number;
	confirmedBy?: string;
	reloadSilentlyFailed?: boolean;
	retried?: boolean;
	retryCount?: number;
	timeout?: boolean;
	hardTimeout?: boolean;
	error?: string;
	attempts: number;
	cwd: string;
	executeCommandAvailable: boolean;
	lastUpdated?: string;
	executeEntries?: ExecuteEntry[];
	tickLog?: TickEntry[];
}

// ---------------------------------------------------------------------------
// Diagnostics — canonical path, atomic write, success-preserving, stderr-aware
// ---------------------------------------------------------------------------

const USER_HOME = process.env.USERPROFILE ?? process.env.HOME ?? process.cwd();
const PI_HOME_DIR = process.env.PI_HOME
	? resolve(process.env.PI_HOME)
	: resolve(USER_HOME, ".pi");
const CANONICAL_DIAG_DIR = resolve(PI_HOME_DIR, "agent");
const CANONICAL_DIAG_PATH = resolve(CANONICAL_DIAG_DIR, "agent-reload-diagnostics.json");

/** Authoritative success signal emitted by session_shutdown handler. */
const RELOAD_CONFIRMATION = "session_shutdown:reload";

function hasRequestId(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function isConfirmed(value: Partial<ReloadDiagnostics>, current: ReloadDiagnostics): boolean {
	return hasRequestId(current.requestId) && value.requestId === current.requestId &&
		value.reloadConfirmed === true && value.confirmedBy === RELOAD_CONFIRMATION &&
		typeof value.confirmedAt === "number" && Number.isFinite(value.confirmedAt) &&
		typeof current.requested === "number" && Number.isFinite(current.requested) &&
		value.confirmedAt >= current.requested;
}

/**
 * Write diagnostics to the ONE canonical location with success-preserving
 * merge semantics (backported from agent-new-session v3 lifecycle-race-fix).
 *
 * Rules:
 *  - One canonical path: ~/.pi/agent/agent-reload-diagnostics.json always.
 *  - Atomic write: temp file + rename (survives partial-write during teardown).
 *  - Success-preserving only for a complete, same-request shutdown confirmation.
 *    A fresh scheduled request starts with clean timing and control fields.
 *  - Write failures are logged to stderr; never swallowed silently.
 *  - Merge: patch overwrites scalars; arrays append and cap.
 */
let diagnosticsWriteQueue: Promise<void> = Promise.resolve();

function writeDiagnostics(
	patch: Partial<ReloadDiagnostics> & { attempts?: number; cwd?: string; executeCommandAvailable?: boolean },
	_cwd: string,
): Promise<void> {
	const operation = diagnosticsWriteQueue.then(() => writeDiagnosticsOnce(patch, _cwd));
	diagnosticsWriteQueue = operation.catch(() => {});
	return operation;
}

async function writeDiagnosticsOnce(
	patch: Partial<ReloadDiagnostics> & { attempts?: number; cwd?: string; executeCommandAvailable?: boolean },
	_cwd: string, // kept for caller compatibility; IGNORED — always uses canonical path
): Promise<void> {
	let tmpPath: string | undefined;
	try {
		await fsp.mkdir(CANONICAL_DIAG_DIR, { recursive: true });

		const empty: ReloadDiagnostics = {
			phase: "idle", attempts: 0, cwd: _cwd, executeCommandAvailable: false,
		};
		let existing = empty;
		try {
			const parsed = JSON.parse(await fsp.readFile(CANONICAL_DIAG_PATH, "utf8"));
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && hasRequestId(parsed.requestId)) {
				existing = parsed;
			}
		} catch { /* Missing/malformed text is not confirmation evidence. */ }

		const sameRequest = hasRequestId(patch.requestId) && patch.requestId === existing.requestId;
		const freshRequest = hasRequestId(patch.requestId) && patch.phase === "polling" &&
			typeof patch.scheduled === "number" && Number.isFinite(patch.scheduled) &&
			patch.requested === patch.scheduled;
		const accepted = sameRequest || freshRequest;
		const base = freshRequest && !sameRequest ? empty : existing;
		const merged: ReloadDiagnostics = { ...base, ...(accepted ? patch : {}) };

		// Execute history spans requests; idle ticks belong to the current request.
		merged.executeEntries = [
			...(Array.isArray(existing.executeEntries) ? existing.executeEntries : []),
			...(patch.executeEntries ?? []),
		].slice(-20);
		merged.tickLog = [
			...(Array.isArray(base.tickLog) ? base.tickLog : []),
			...(accepted ? patch.tickLog ?? [] : []),
		].slice(-80);

		const confirmation = isConfirmed(base, merged) ? base :
			accepted && isConfirmed(patch, merged) ? patch : undefined;
		if (!confirmation) {
			delete merged.reloadConfirmed;
			delete merged.confirmedAt;
			delete merged.confirmedBy;
			if (merged.phase === "done") merged.phase = "failed";
		}

		merged.lastUpdated = new Date().toISOString();

		if (confirmation) {
			merged.phase = "done";
			merged.confirmedAt = confirmation.confirmedAt;
			merged.reloadConfirmed = true;
			merged.confirmedBy = RELOAD_CONFIRMATION;
			merged.reloadSilentlyFailed = false;
			merged.executeCommandRejected = false;
			delete merged.hardTimeout;
			delete merged.timeout;
			delete merged.error;
		}

		// 4. Atomic write: temp file + rename. Windows can reject replacement
		// renames briefly, so fall back to a complete copy and clean the temp.
		tmpPath = resolve(CANONICAL_DIAG_DIR, `.agent-reload-diagnostics.tmp-${randomUUID().slice(0, 8)}`);
		await fsp.writeFile(tmpPath, JSON.stringify(merged, null, 2), "utf8");
		try {
			await fsp.rename(tmpPath, CANONICAL_DIAG_PATH);
			tmpPath = undefined;
		} catch (renameError) {
			await fsp.copyFile(tmpPath, CANONICAL_DIAG_PATH);
			await fsp.unlink(tmpPath);
			tmpPath = undefined;
			void renameError;
		}
	} catch (err) {
		/* diagnostics must never throw, but MUST log to stderr */
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`[agent-reload] writeDiagnostics FAILED: ${msg}\n`);
	} finally {
		if (tmpPath) await fsp.unlink(tmpPath).catch(() => {});
	}
}

// ---------------------------------------------------------------------------
// Phase-machine state (module-scoped; reset on in-process reload via jiti)
// ---------------------------------------------------------------------------

let phase: Phase = "idle";
let pollInterval: ReturnType<typeof setInterval> | undefined;
let hardTimer: ReturnType<typeof setTimeout> | undefined;
let verifyTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let activeRequestId: string | undefined;
let reloadConfirmed = false;
let retryCount = 0;
let executeCommandAvailable = false;
let lastKnownCwd: string | undefined;

function clearAllTimers(): void {
	if (pollInterval) { clearInterval(pollInterval); pollInterval = undefined; }
	if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
	if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = undefined; }
	if (retryTimer) { clearTimeout(retryTimer); retryTimer = undefined; }
}

/**
 * Reset state to idle. Does NOT clear reloadConfirmed — that flag survives
 * for the success-preserving writer in session_shutdown and any late write.
 * Only clear it when starting a new request cycle (scheduleIdleReload).
 */
function resetToIdle(cwd: string, requestId: string): void {
	if (activeRequestId !== requestId) return;
	clearAllTimers();
	phase = "idle";
	activeRequestId = undefined;
	// NOTE: reloadConfirmed is NOT cleared here. See above.
}

// ---------------------------------------------------------------------------
// Idle poll + executeCommand dispatch
// ---------------------------------------------------------------------------

function scheduleIdleReload(pi: ExtensionAPI, ctx: ExtensionContext): void {
	// Only schedule from a terminal phase.
	if (phase !== "idle" && phase !== "done" && phase !== "failed") {
		// Should not reach here (execute() guards), but be safe.
		void writeDiagnostics({
			requestId: activeRequestId,
			phase,
			error: `scheduleIdleReload called from non-terminal phase ${phase}; coalesced`,
			cwd: ctx.cwd,
		}, ctx.cwd);
		return;
	}

	phase = "polling";
	reloadConfirmed = false;
	const requestId = `reload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	activeRequestId = requestId;

	const startedAt = Date.now();
	const cwd = ctx.cwd;
	let idleTicks = 0;
	let attempts = 0;

	void writeDiagnostics({
		requestId,
		phase: "polling",
		scheduled: startedAt,
		requested: startedAt,
		attempts: 0,
		cwd,
		executeCommandAvailable,
	}, cwd);

	pollInterval = setInterval(() => {
		if (activeRequestId !== requestId) return;
		attempts++;

		// --- stable idle check: isIdle AND no pending messages ---
		let isIdle = false;
		let hasPending = false;
		try {
			isIdle = ctx.isIdle();
			// hasPendingMessages may not exist on older Pi; treat absence as false.
			hasPending = typeof (ctx as { hasPendingMessages?: () => boolean }).hasPendingMessages === "function"
				? (ctx as { hasPendingMessages: () => boolean }).hasPendingMessages()
				: false;
		} catch (e) {
			void writeDiagnostics({
				requestId,
				phase: "failed",
				attempts,
				error: `isIdle/hasPendingMessages error: ${(e as Error).message}`,
				cwd,
				executeCommandAvailable,
			}, cwd);
			resetToIdle(cwd, requestId);
			return;
		}
		const stableIdle = isIdle && !hasPending;
		if (stableIdle) {
			idleTicks++;
		} else {
			idleTicks = 0;
		}

		// per-tick log (cap applied in writeDiagnostics)
		void writeDiagnostics({
			requestId,
			phase: "polling",
			attempts,
			tickLog: [{ ts: Date.now(), isIdle, hasPendingMessages: hasPending, stableIdle, idleTicks }],
			cwd,
			executeCommandAvailable,
		}, cwd);

		// --- idle confirmed: fire reload ---
		if (idleTicks >= IDLE_TICKS_REQUIRED) {
			if (pollInterval) { clearInterval(pollInterval); pollInterval = undefined; }
			phase = "command-in-flight";
			void writeDiagnostics({
				requestId,
				phase: "command-in-flight",
				idleDetected: Date.now(),
				attempts,
				cwd,
				executeCommandAvailable,
			}, cwd);
			fireReload(pi, ctx, cwd, attempts);
		}
	}, POLL_INTERVAL_MS);
}

function fireReload(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	cwd: string,
	attempts: number,
): void {
	const requestId = activeRequestId!;

	const sendUserMessage = (pi as unknown as {
		sendUserMessage?: (
			content: string,
			options?: { expandPromptTemplates?: boolean },
		) => void;
	}).sendUserMessage;
	if (typeof sendUserMessage !== "function") {
		phase = "failed";
		void writeDiagnostics({
			requestId,
			phase: "failed",
			attempts,
			error: "command dispatch error: pi.sendUserMessage is not available",
			cwd,
			executeCommandAvailable,
		}, cwd);
		resetToIdle(cwd, requestId);
		return;
	}
	const executeCommand = async (): Promise<void> => {
		sendUserMessage.call(pi, `/${RELOAD_COMMAND}`, { expandPromptTemplates: true });
	};

	// Hard timeout: if executeCommand never resolves/rejects, reset state.
	hardTimer = setTimeout(() => {
		if (activeRequestId !== requestId) return;
		void writeDiagnostics({
			requestId,
			phase: "failed",
			attempts,
			hardTimeout: true,
			error: `executeCommand hard timeout after ${EXECUTE_COMMAND_HARD_TIMEOUT_MS}ms`,
			cwd,
			executeCommandAvailable,
		}, cwd);
		// Cannot cancel the underlying promise; reset state so a new call can proceed.
		resetToIdle(cwd, requestId);
	}, EXECUTE_COMMAND_HARD_TIMEOUT_MS);

	const cmdStartedAt = Date.now();
	void Promise.resolve(
		Promise.race([
			executeCommand(),
			new Promise<void>((_, reject) =>
				setTimeout(() => reject(new Error("hard-timeout")), EXECUTE_COMMAND_HARD_TIMEOUT_MS),
			),
		]),
	).then(
		() => {
			if (activeRequestId !== requestId) return;
			// Clear the hard timer (the race resolved first).
			if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
			const duration = Date.now() - cmdStartedAt;
			void writeDiagnostics({
				requestId,
				phase: reloadConfirmed ? "done" : "verifying",
				attempts,
				reloadInvoked: Date.now(),
				executeCommandResolved: Date.now(),
				executeCommandDurationMs: duration,
				executeCommandRejected: false,
				reloadConfirmed,
				cwd,
				executeCommandAvailable,
			}, cwd);

			if (reloadConfirmed) {
				// session_shutdown already confirmed during executeCommand.
				phase = "done";
				retryCount = 0;
				return;
			}
			// executeCommand resolved but session_shutdown did NOT fire →
			// handleReloadCommand likely silently no-op'd. Start a short
			// verification backstop in case session_shutdown is delayed.
			phase = "verifying";
			verifyTimer = setTimeout(
				() => onVerificationTimeout(pi, ctx, cwd, attempts, requestId),
				VERIFICATION_TIMEOUT_MS,
			);
		},
		(e: unknown) => {
			if (activeRequestId !== requestId) return;
			if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
			const msg = e instanceof Error ? e.message : String(e);
			const isHardTimeout = msg === "hard-timeout";
			void writeDiagnostics({
				requestId,
				phase: "failed",
				attempts,
				executeCommandRejected: true,
				executeCommandDurationMs: Date.now() - cmdStartedAt,
				hardTimeout: isHardTimeout,
				error: `executeCommand rejected: ${msg}`,
				cwd,
				executeCommandAvailable,
			}, cwd);
			// A rejection is a real failure (e.g. AgentHarnessError "busy"),
			// not a silent no-op. Do not retry on rejection.
			retryCount = 0;
			resetToIdle(cwd, requestId);
		},
	);
}

function onVerificationTimeout(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	cwd: string,
	attempts: number,
	requestId: string,
): void {
	if (activeRequestId !== requestId) return;
	verifyTimer = undefined;
	if (reloadConfirmed) {
		// Confirmed late; nothing to do.
		phase = "done";
		retryCount = 0;
		return;
	}
	// Silent failure: executeCommand resolved but no session_shutdown{reason:reload}.
	void writeDiagnostics({
		requestId,
		phase: "failed",
		attempts,
		reloadSilentlyFailed: true,
		error: "executeCommand resolved but session_shutdown{reason:reload} was not observed — handleReloadCommand silently no-op'd (isStreaming/isCompacting race or swallowed error)",
		cwd,
		executeCommandAvailable,
	}, cwd);

	// Bounded autonomous retry (the agent has stopped; only the timer can retry).
	if (retryCount < MAX_RETRIES) {
		retryCount++;
		void writeDiagnostics({
			requestId,
			retried: true,
			retryCount,
			cwd,
			executeCommandAvailable,
		}, cwd);
		retryTimer = setTimeout(() => {
			if (activeRequestId !== requestId) return;
			retryTimer = undefined;
			// Re-arm the poll from the failed phase.
			phase = "idle";
			scheduleIdleReload(pi, ctx);
		}, RETRY_DELAY_MS);
	} else {
		// Terminal failure; the scheduled continuation will surface it.
		retryCount = 0;
		resetToIdle(cwd, requestId);
	}
}

// ---------------------------------------------------------------------------
// Extension factory
// ---------------------------------------------------------------------------

export default function agentReload(pi: ExtensionAPI): void {
	{
		const probe = pi as Record<string, unknown>;
		// Historical diagnostics keep this field name; v4 records availability
		// of the supported extension-command dispatch transport.
		executeCommandAvailable = typeof probe.sendUserMessage === "function";
	}

	// session_shutdown: the reliable SUCCESS signal. Fires in the still-alive
	// OLD instance (correct cwd, lastKnownCwd intact) BEFORE teardown.
	// Success-preserving: once confirmed, no later write can regress to failure.
	pi.on("session_shutdown", (event: { reason?: string; targetSessionFile?: string }) => {
		clearAllTimers();
		// A shutdown while merely waiting retires, but cannot confirm, this request.
		if (event?.reason === "reload" && phase !== "command-in-flight" && phase !== "verifying") {
			if (phase === "polling" && activeRequestId) {
				const cwd = lastKnownCwd ?? process.cwd();
				void writeDiagnostics({
					requestId: activeRequestId,
					phase: "failed",
					error: "session_shutdown:reload before reload command dispatch; request retired",
					cwd,
					executeCommandAvailable,
				}, cwd);
				resetToIdle(cwd, activeRequestId);
			}
			return;
		}
		if (event?.reason === "reload" && activeRequestId) {
			reloadConfirmed = true;
			phase = "done";
			retryCount = 0;
			const cwd = lastKnownCwd ?? process.cwd();
			void writeDiagnostics({
				requestId: activeRequestId,
				phase: "done",
				reloadConfirmed: true,
				confirmedAt: Date.now(),
				confirmedBy: RELOAD_CONFIRMATION,
				cwd,
				executeCommandAvailable,
			}, cwd);
		}
	});

	pi.on("session_start", (_event: { reason?: string }) => {
		// session_start is NOT used for confirmation (cwd-fragile in the rebuilt
		// instance, module state reset). session_shutdown is the signal.
	});

	pi.registerTool({
		name: "agent_reload_runtime",
		label: "Agent Reload Runtime",
		description:
			"Schedule a deferred Pi runtime reload that fires when the agent becomes idle. " +
			"Dispatches the registered reload command through Pi's supported command-expansion " +
			"API and confirms success via session_shutdown{reason:reload}. No private core patch " +
			"is required on Pi 0.84.2 or newer. Omitted operation or operation=reload keeps this behavior. " +
			"operation=session-switch-status instead returns a read-only CURRENT captured-validator " +
			"observation without scheduling or reloading. See the updated public operation schema " +
			"before calling status: the old tool ignores arguments and schedules a reload.",
		promptSnippet:
			"Read-only CURRENT session-switch status, or a deferred reload after the turn ends",
		promptGuidelines: [
			"For read-only status, use operation=session-switch-status only after seeing it in the public schema; no scheduler or stop is needed.",
			"For reload only, follow the remaining guidelines: call agent_scheduler first in a separate call and confirm success.",
			"Then call agent_reload_runtime with {} and stop immediately.",
			"The reload runs shortly after your turn ends and the agent becomes idle, " +
				"before the scheduled continuation arrives.",
			"The scheduled continuation's FIRST action must be to READ " +
				"agent/agent-reload-diagnostics.json and check `reloadConfirmed` / " +
				"`reloadSilentlyFailed` / `executeCommandRejected` / `phase` before relying " +
				"on any new tool actions. If reloadSilentlyFailed is true, the reload did " +
				"NOT apply — tell the user to run /agent-reload-runtime manually.",
			"The bridge must call pi.sendUserMessage with expandPromptTemplates:true only " +
				"from its settled idle poll. Omitting command expansion sends literal slash text " +
				"to the model instead of invoking the registered command.",
		],
		parameters: Type.Object({
			operation: Type.Optional(Type.Union([
				Type.Literal("reload"), Type.Literal("session-switch-status"),
			])),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
			// Read-only operation must return before any reload state, diagnostics or timers.
			if (_params.operation === "session-switch-status") {
				let result: unknown;
				try {
					// Native sibling path preserves the unchanged collector's __dirname.
					const { collectStatus } = createRequire(import.meta.url)("../session-switch-status/status.cjs");
					result = collectStatus(ctx);
				} catch {
					result = {
						schemaVersion: 1,
						observation: "CURRENT captured-validator observation",
						status: "unavailable",
						failureCode: "COLLECTOR_UNAVAILABLE",
					};
				}
				return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
			}
			if (_params.operation !== undefined && _params.operation !== "reload") {
				throw new Error("Unknown agent_reload_runtime operation.");
			}
			lastKnownCwd = ctx.cwd;

			// Top-of-execute diagnostics (runs before any guard).
			const entry: ExecuteEntry = {
				ts: Date.now(),
				phase,
				requestId: activeRequestId,
				executeCommandAvailable,
				cwd: ctx.cwd,
				coalesced: phase === "polling" || phase === "command-in-flight" || phase === "verifying",
			};
			void writeDiagnostics({
				requestId: activeRequestId,
				executeEntries: [entry],
				cwd: ctx.cwd,
			}, ctx.cwd);

			// Coalesce: reject new calls during non-terminal phases.
			if (phase === "polling" || phase === "command-in-flight" || phase === "verifying") {
				return {
					content: [{
						type: "text",
						text:
							`A reload is already in progress (phase: ${phase}, request: ${activeRequestId}). ` +
							`No new reload scheduled. Wait for the current attempt to finish ` +
							`(read agent/agent-reload-diagnostics.json for status).`,
					}],
					details: { command: RELOAD_COMMAND, deferred: false, coalesced: true, phase, requestId: activeRequestId },
				};
			}

			// Reset retry count on a fresh terminal-phase call.
			retryCount = 0;
			scheduleIdleReload(pi, ctx);
			return {
				content: [{
					type: "text",
					text:
						"Reload deferred (request: " + activeRequestId + "). A background idle poll " +
						"will dispatch /agent-reload-runtime through Pi's public command API shortly after your turn ends and the " +
						"agent becomes idle (isIdle && !hasPendingMessages). Success is confirmed " +
						"via session_shutdown{reason:reload}. STOP now — do no further work in this " +
						"runtime. The scheduled continuation should read " +
						"agent/agent-reload-diagnostics.json first to verify the reload applied.",
				}],
				details: { command: RELOAD_COMMAND, deferred: true, requestId: activeRequestId, phase: "polling" },
			};
		},
	});

	// Independent diagnostic: no collector load or observation until explicit invocation.
	pi.registerCommand("session-switch-status", {
		description:
			"Read-only CURRENT captured-validator observation. No arguments. " +
			"Not historical attribution or proof a session will switch.",
		handler: async (args, ctx) => {
			let result: unknown;
			if (args.length !== 0) {
				result = {
					schemaVersion: 1,
					observation: "CURRENT captured-validator observation",
					status: "refused",
					failureCode: "ARGUMENTS_NOT_SUPPORTED",
				};
			} else {
				try {
					// Keep the native collector at its sibling path: its __dirname is significant.
					const { collectStatus } = createRequire(import.meta.url)("../session-switch-status/status.cjs");
					result = collectStatus(ctx);
				} catch {
					result = {
						schemaVersion: 1,
						observation: "CURRENT captured-validator observation",
						status: "unavailable",
						failureCode: "COLLECTOR_UNAVAILABLE",
					};
				}
			}
			pi.sendMessage({
				customType: "session-switch-status",
				content: JSON.stringify(result),
				display: true,
				details: result,
			}, { triggerTurn: false });
		},
	});

	pi.registerCommand(RELOAD_COMMAND, {
		description:
			"Reload Pi extensions, skills, prompts, and themes for agent-initiated " +
			"continuation workflows. Terminal handler: calls ctx.reload() and returns immediately.",
		handler: async (_args, ctx) => {
			// Cheap yield: wait for any in-flight turn to settle. Only works
			// because we fire from a timer (never await executeCommand
			// synchronously inside the tool's execute — that would deadlock).
			const waitForIdle = (ctx as { waitForIdle?: () => Promise<void> }).waitForIdle;
			if (typeof waitForIdle === "function") {
				try { await waitForIdle(); } catch { /* best-effort */ }
			}
			await ctx.reload();
			return;
		},
	});
}
