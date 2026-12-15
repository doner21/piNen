import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	type WriteDiagnosticsOptions,
	createReplacementObservation,
	writeDiagnostics as writeCanonicalDiagnostics,
} from "./diagnostics.ts";

/**
 * Agent-operated "new session" bridge — public command-dispatch +
 * session_shutdown confirmation edition (v4, bundled-runtime fix).
 *
 * Pi 0.84.2+ supports dispatching registered extension commands through
 * pi.sendUserMessage(..., { expandPromptTemplates: true }). We deliberately
 * invoke that public path only after the idle poll settles. This avoids the
 * private pi.executeCommand core patch, which patched dist/core/* while the
 * 0.84.3+ CLI actually runs dist/bundle/cli.js.
 *
 * Fixes false `agent_new_session` failure diagnostics (RUN_20260627-164912):
 * - session_shutdown:new is authoritative. Once confirmed, later
 *   hard-timeout/rejection must NOT overwrite final diagnostics to failure.
 * - Dual-timeout pattern eliminated: single cancellable timeout handle.
 * - Atomic writes via temp-file + rename.
 * - Success-preserving diagnostics merge: confirmation dominance enforced in
 *   every write.
 * - Late confirmation grace window: hard-timeout without confirmation enters
 *   "verifying" and waits for bounded shutdown confirmation before terminal
 *   failure.
 *
 * Diagnostics: ONE canonical Pi-home location at
 * `<PI_HOME>/agent/agent-new-session-diagnostics.json` (`~/.pi/agent/...` by
 * default), regardless of the active project cwd.
 */

const NEW_SESSION_COMMAND = "agent-new-session";
const POLL_INTERVAL_MS = 500;
const IDLE_TICKS_REQUIRED = 2;
const VERIFICATION_TIMEOUT_MS = 10_000;
const EXECUTE_COMMAND_HARD_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// Lifecycle-race-fix constants
// ---------------------------------------------------------------------------

/** Authoritative success signal emitted by session_shutdown handler. */
const NEW_SESSION_CONFIRMATION = "session_shutdown:new";

/**
 * How long to wait after executeCommand hard-timeout (no confirmation yet)
 * before writing terminal failure and resetting. During this window the
 * shutdown confirmation may still arrive.
 */
const LATE_CONFIRMATION_GRACE_MS = 20_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Phase = "idle" | "polling" | "command-in-flight" | "verifying" | "done" | "failed" | "cancelled";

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

interface NewSessionDiagnostics {
	// Identity
	requestId?: string;
	phase: Phase;

	// Timing
	scheduled?: number;
	requested?: number;
	idleDetected?: number;
	newSessionInvoked?: number;
	executeCommandResolved?: number;
	executeCommandDurationMs?: number;
	confirmedAt?: number;
	lastUpdated?: string;

	// Success fields (canonical)
	newSessionConfirmed?: boolean;
	confirmedBy?: string;

	// Failure fields
	executeCommandRejected?: boolean;
	hardTimeout?: boolean;
	newSessionSilentlyFailed?: boolean;
	newSessionCancelled?: boolean;
	timeout?: boolean;
	error?: string;

	// Late-overwrite audit fields (lifecycle-race-fix)
	lateExecuteCommandRejectedAfterConfirmation?: boolean;
	lateHardTimeoutAfterConfirmation?: boolean;
	lateErrorAfterConfirmation?: string;
	executeCommandTimedOut?: boolean;

	// Retry
	retried?: boolean;
	retryCount?: number;

	// Counters / metadata
	attempts: number;
	cwd: string;
	executeCommandAvailable: boolean;

	// Logs
	executeEntries?: ExecuteEntry[];
	tickLog?: TickEntry[];
}

/** Minimal required fields for a canonical diagnostics document. */
interface CanonicalDefaults {
	requestId?: string;
	phase: Phase;
	attempts: number;
	cwd: string;
	executeCommandAvailable: boolean;
	newSessionConfirmed: boolean;
	newSessionSilentlyFailed: boolean;
	executeCommandRejected: boolean;
	hardTimeout: boolean;
	confirmedBy?: string;
	lastUpdated: string;
}

// ---------------------------------------------------------------------------
// Diagnostics — success-preserving + atomic write
// ---------------------------------------------------------------------------

/**
 * Compute canonical defaults after a merge.
 * If confirmation was observed (in existing patch or raw text recovery),
 * force top-level success fields.
 */
function applyCanonicalDefaults(
	merged: NewSessionDiagnostics,
	confirmationObserved: boolean,
): void {
	merged.lastUpdated = new Date().toISOString();

	if (confirmationObserved) {
		// Force success — confirmation is authoritative.
		merged.phase = "done";
		merged.newSessionConfirmed = true;
		merged.confirmedBy = NEW_SESSION_CONFIRMATION;
		merged.newSessionSilentlyFailed = false;
		merged.newSessionCancelled = false;
		merged.executeCommandRejected = false;
		delete merged.hardTimeout;
		delete merged.error;
		delete merged.executeCommandTimedOut;
		delete merged.timeout;
		return;
	}

	// No confirmation — ensure canonical fields exist with default false.
	if (merged.newSessionConfirmed === undefined) {
		merged.newSessionConfirmed = false;
	}
	if (merged.newSessionSilentlyFailed === undefined) {
		merged.newSessionSilentlyFailed = false;
	}
	if (merged.executeCommandRejected === undefined) {
		merged.executeCommandRejected = false;
	}
}

/**
 * Attempt to recover `confirmedBy: "session_shutdown:new"` evidence from
 * raw text when JSON parsing fails (e.g. partial write during teardown).
 */
function rawTextContainsConfirmation(raw: string): boolean {
	return raw.includes('"confirmedBy"') && raw.includes('"session_shutdown:new"');
}

/**
 * Write diagnostics atomically with success-preserving semantics.
 *
 * 1. Read existing file; parse JSON if possible.
 * 2. If parse fails, recover confirmation from raw text.
 * 3. Merge patch into existing, capping log arrays.
 * 4. If confirmation observed (existing, patch, or raw-text recovery),
 *    force canonical success: phase:"done", newSessionConfirmed:true, etc.
 * 5. Write to temp file; rename to final path.
 *
 * Must NEVER throw — best-effort diagnostics.
 */
async function writeDiagnostics(
	patch: Partial<NewSessionDiagnostics> & { attempts?: number; cwd?: string; executeCommandAvailable?: boolean },
	cwd: string,
	options?: WriteDiagnosticsOptions,
): Promise<void> {
	return writeCanonicalDiagnostics(patch, cwd, options);
}

// ---------------------------------------------------------------------------
// Phase-machine state (module-scoped; reset on in-process reload via jiti)
// ---------------------------------------------------------------------------

let phase: Phase = "idle";
let pollInterval: ReturnType<typeof setInterval> | undefined;
let hardTimer: ReturnType<typeof setTimeout> | undefined;
let verifyTimer: ReturnType<typeof setTimeout> | undefined;
let activeRequestId: string | undefined;
/** A deferred command may claim its exact generation only once. */
let commandRequestId: string | undefined;
function isCurrentRequest(requestId: string): boolean {
	return activeRequestId === requestId && phase !== "cancelled" && phase !== "idle";
}
/** Only a registered bridge command can own a shutdown confirmation. */
let switchingRequest: { requestId: string; cwd: string } | undefined;
let newSessionConfirmed = false;
let executeCommandAvailable = false;
let kickoffMessage: string | undefined;

/** Tracks whether a late-confirmation grace timer is active. */
let lateConfirmationTimer: ReturnType<typeof setTimeout> | undefined;

function clearAllTimers(): void {
	if (pollInterval) { clearInterval(pollInterval); pollInterval = undefined; }
	if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
	if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = undefined; }
	if (lateConfirmationTimer) { clearTimeout(lateConfirmationTimer); lateConfirmationTimer = undefined; }
}

/**
 * Reset state to idle. Safe for confirmed sessions: confirmation flags are
 * preserved for the success-preserving writer to read.
 */
function resetToIdle(cwd: string): void {
	clearAllTimers();
	phase = "idle";
	activeRequestId = undefined;
	kickoffMessage = undefined;
	// NOTE: newSessionConfirmed is NOT cleared here. It must remain set so
	// the success-preserving writer in the shutdown handler and any late
	// write can still read it. Only clear it when explicitly starting a new
	// request cycle (scheduleIdleNewSession).
}

// ---------------------------------------------------------------------------
// Idle poll + executeCommand dispatch
// ---------------------------------------------------------------------------

function scheduleIdleNewSession(pi: ExtensionAPI, ctx: ExtensionContext, message?: string): void {
	if (phase !== "idle" && phase !== "done" && phase !== "failed" && phase !== "cancelled") {
		void writeDiagnostics({
			phase,
			error: `scheduleIdleNewSession called from non-terminal phase ${phase}; coalesced`,
			cwd: ctx.cwd,
		}, ctx.cwd);
		return;
	}

	phase = "polling";
	newSessionConfirmed = false; // Only now safe to clear.
	activeRequestId = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	kickoffMessage = message;
	commandRequestId = undefined;
	const requestId = activeRequestId;

	const startedAt = Date.now();
	const cwd = ctx.cwd;
	let idleTicks = 0;
	let attempts = 0;

	void writeDiagnostics({
		requestId: activeRequestId,
		phase: "polling",
		scheduled: startedAt,
		requested: startedAt,
		attempts: 0,
		cwd,
		executeCommandAvailable,
	}, cwd, { resetForRequest: true });

	pollInterval = setInterval(() => {
		if (activeRequestId !== requestId || phase !== "polling") return;
		attempts++;

		// No give-up deadline. An owner message or scheduler wake arriving after
		// the request starts a normal turn; the switch waits for that turn to end
		// instead of failing after a fixed window (13 Oct 2026: two refreshes were
		// lost this way and the owner had to type /agent-new-session by hand).

		let isIdle = false;
		let hasPending = false;
		try {
			isIdle = ctx.isIdle();
			hasPending = typeof (ctx as { hasPendingMessages?: () => boolean }).hasPendingMessages === "function"
				? (ctx as { hasPendingMessages: () => boolean }).hasPendingMessages()
				: false;
		} catch (e) {
			void writeDiagnostics({
				requestId: activeRequestId,
				phase: "failed",
				attempts,
				error: `isIdle/hasPendingMessages error: ${(e as Error).message}`,
				cwd,
				executeCommandAvailable,
			}, cwd);
			resetToIdle(cwd);
			return;
		}
		const stableIdle = isIdle && !hasPending;
		const previousIdleTicks = idleTicks;
		if (stableIdle) {
			idleTicks++;
		} else {
			idleTicks = 0;
		}

		// Record only state changes so an indefinite wait does not rewrite the
		// diagnostics file twice a second.
		if (attempts > 1 && stableIdle === (previousIdleTicks > 0) && idleTicks < IDLE_TICKS_REQUIRED) return;

		void writeDiagnostics({
			requestId: activeRequestId,
			phase: "polling",
			attempts,
			tickLog: [{ ts: Date.now(), isIdle, hasPendingMessages: hasPending, stableIdle, idleTicks }],
			cwd,
			executeCommandAvailable,
		}, cwd);

		if (idleTicks >= IDLE_TICKS_REQUIRED) {
			if (pollInterval) { clearInterval(pollInterval); pollInterval = undefined; }
			phase = "command-in-flight";
			void writeDiagnostics({
				requestId: activeRequestId,
				phase: "command-in-flight",
				idleDetected: Date.now(),
				attempts,
				cwd,
				executeCommandAvailable,
			}, cwd);
			fireNewSession(pi, ctx, cwd, attempts);
		}
	}, POLL_INTERVAL_MS);
}

/**
 * Dispatch `/agent-new-session` through Pi's public extension-command path.
 * The async wrapper preserves the existing verification phase machine while
 * pi.sendUserMessage itself remains fire-and-forget on ExtensionAPI.
 *
 * Lifecycle-race-fix changes:
 * - Single timeout, not dual (no anonymous uncancellable setTimeout in race).
 * - On hard-timeout without confirmation: enter "verifying" with a
 *   late-confirmation grace window instead of immediate terminal failure.
 * - On non-hard rejection without confirmation: terminal failure.
 * - On any late rejection *after* confirmation: record as audit metadata
 *   only, do not change success status (handled by success-preserving writer).
 */
function fireNewSession(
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
		resetToIdle(cwd);
		return;
	}

	// Identity is DATA carried through the public deferred command transport.
	const args = JSON.stringify({ requestId, kickoff: kickoffMessage });
	const commandText = args
		? `/${NEW_SESSION_COMMAND} ${args}`
		: `/${NEW_SESSION_COMMAND}`;
	const executeCommand = async (): Promise<void> => {
		sendUserMessage.call(pi, commandText, { expandPromptTemplates: true });
	};

	const cmdStartedAt = Date.now();

	// Single cancellable hard-timeout handle (removed dual-timeout pattern).
	hardTimer = setTimeout(() => {
		if (!isCurrentRequest(requestId)) return;
		hardTimer = undefined;
		// Hard-timeout fired. Check if confirmation arrived before the timeout.
		if (newSessionConfirmed) {
			// Confirmation already observed — record as late audit metadata only.
			void writeDiagnostics({
				requestId,
				attempts,
				executeCommandTimedOut: true,
				lateHardTimeoutAfterConfirmation: true,
				executeCommandDurationMs: Date.now() - cmdStartedAt,
				lateErrorAfterConfirmation: `executeCommand hard-timeout after ${EXECUTE_COMMAND_HARD_TIMEOUT_MS}ms (post-confirmation)`,
				cwd,
				executeCommandAvailable,
			}, cwd);
			return; // resetToIdle handled by shutdown confirmation path.
		}

		// No confirmation yet. Write ambiguous timeout and enter late-confirmation
		// grace window. Keep activeRequestId alive.
		void writeDiagnostics({
			requestId,
			phase: "verifying",
			attempts,
			executeCommandTimedOut: true,
			executeCommandDurationMs: Date.now() - cmdStartedAt,
			executeCommandRejected: false, // Not yet — awaiting grace.
			hardTimeout: true,
			error: `executeCommand hard-timeout after ${EXECUTE_COMMAND_HARD_TIMEOUT_MS}ms (grace window active)`,
			cwd,
			executeCommandAvailable,
		}, cwd);

		phase = "verifying";

		// Late-confirmation grace: if session_shutdown:new arrives within this
		// window, it will set newSessionConfirmed=true and write canonical success.
		lateConfirmationTimer = setTimeout(() => {
			if (!isCurrentRequest(requestId)) return;
			lateConfirmationTimer = undefined;
			if (newSessionConfirmed) {
				// Confirmation arrived during grace window. Success.
				phase = "done";
				void writeDiagnostics({
					requestId,
					phase: "done",
					newSessionConfirmed: true,
					confirmedBy: NEW_SESSION_CONFIRMATION,
					executeCommandRejected: false,
					cwd,
					executeCommandAvailable,
				}, cwd);
				resetToIdle(cwd);
			} else {
				// Grace expired — no confirmation. Terminal failure.
				void writeDiagnostics({
					requestId,
					phase: "failed",
					attempts,
					executeCommandRejected: true,
					executeCommandDurationMs: Date.now() - cmdStartedAt,
					executeCommandTimedOut: true,
					hardTimeout: true,
					error: `executeCommand hard-timeout after ${EXECUTE_COMMAND_HARD_TIMEOUT_MS}ms and grace window expired`,
					cwd,
					executeCommandAvailable,
				}, cwd);
				resetToIdle(cwd);
			}
		}, LATE_CONFIRMATION_GRACE_MS);
	}, EXECUTE_COMMAND_HARD_TIMEOUT_MS);

	// Public dispatch return only acknowledges submission, not replacement.
	void executeCommand().then(
		() => {
			if (!isCurrentRequest(requestId)) return;
			if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
			const duration = Date.now() - cmdStartedAt;

			// NOTE: if newSessionConfirmed is already true (set by shutdown handler),
			// the success-preserving writer ensures phase="done" regardless of
			// what we write here. We still write the resolution data.
			void writeDiagnostics({
				requestId,
				phase: newSessionConfirmed ? "done" : "verifying",
				attempts,
				newSessionInvoked: Date.now(),
				executeCommandResolved: Date.now(),
				executeCommandDurationMs: duration,
				executeCommandRejected: false,
				newSessionConfirmed,
				cwd,
				executeCommandAvailable,
			}, cwd);

			if (newSessionConfirmed) {
				phase = "done";
				return;
			}
			phase = "verifying";
			verifyTimer = setTimeout(
				() => onVerificationTimeout(cwd, attempts, requestId),
				VERIFICATION_TIMEOUT_MS,
			);
		},
		(e: unknown) => {
			if (!isCurrentRequest(requestId)) return;
			if (hardTimer) { clearTimeout(hardTimer); hardTimer = undefined; }
			const msg = e instanceof Error ? e.message : String(e);
			const isHardTimeout = msg === "hard-timeout";

			if (newSessionConfirmed) {
				// Confirmation already observed — success dominance.
				// Record late rejection as audit metadata only.
				void writeDiagnostics({
					requestId,
					attempts,
					lateExecuteCommandRejectedAfterConfirmation: true,
					lateHardTimeoutAfterConfirmation: isHardTimeout,
					executeCommandDurationMs: Date.now() - cmdStartedAt,
					lateErrorAfterConfirmation: `executeCommand rejected after confirmation: ${msg}`,
					cwd,
					executeCommandAvailable,
				}, cwd);
				return;
			}

			// No confirmation. Non-hard rejection → terminal failure.
			// Hard rejection here is informational; the single timeout already
			// handles hard-timeout (this path is unlikely to be hit for hard-timeout).
			void writeDiagnostics({
				requestId,
				phase: "failed",
				attempts,
				executeCommandRejected: true,
				executeCommandDurationMs: Date.now() - cmdStartedAt,
				executeCommandTimedOut: isHardTimeout,
				hardTimeout: isHardTimeout,
				error: `executeCommand rejected: ${msg}`,
				cwd,
				executeCommandAvailable,
			}, cwd);
			resetToIdle(cwd);
		},
	);
}

function onVerificationTimeout(
	cwd: string,
	attempts: number,
	requestId: string,
): void {
	if (!isCurrentRequest(requestId)) return;
	verifyTimer = undefined;
	// Dispatch return is void, not completion. An admitted command still
	// awaiting the SDK must never be retried behind its eventual veto.
	if (switchingRequest?.requestId === requestId && !newSessionConfirmed) return;

	// Re-check confirmation before failing (lifecycle-race-fix).
	if (newSessionConfirmed) {
		phase = "done";
		void writeDiagnostics({
			requestId: activeRequestId,
			phase: "done",
			newSessionConfirmed: true,
			confirmedBy: NEW_SESSION_CONFIRMATION,
			cwd,
			executeCommandAvailable,
		}, cwd);
		resetToIdle(cwd);
		return;
	}

	void writeDiagnostics({
		requestId: activeRequestId,
		phase: "failed",
		attempts,
		newSessionSilentlyFailed: true,
		error: "public dispatch returned but session_shutdown{reason:new} was not observed — replacement is unconfirmed (not an explicit SDK veto)",
		cwd,
		executeCommandAvailable,
	}, cwd);

	// Missing confirmation is not authority to replay an uncertain request.
	resetToIdle(cwd);
}

// ---------------------------------------------------------------------------
// Extension factory
// ---------------------------------------------------------------------------

export default function agentNewSession(pi: ExtensionAPI): void {
	{
		const probe = pi as Record<string, unknown>;
		// Historical diagnostics retain the executeCommandAvailable field, but
		// from v4 it represents availability of the supported command-dispatch
		// transport used by this bridge.
		executeCommandAvailable = typeof probe.sendUserMessage === "function";
	}

	// session_shutdown: the reliable SUCCESS signal for new-session.
	// teardownCurrent("new", ...) emits session_shutdown with reason "new"
	// BEFORE the old instance is torn down.
	pi.on("session_shutdown", async (event: { reason?: string; targetSessionFile?: string }) => {
		clearAllTimers();

		// An unmanaged /new (including while the idle poll is waiting) is not
		// a confirmed bridge request. Capture the command's generation/cwd.
		const request = switchingRequest;
		if (event?.reason === "new" && request && request.requestId === activeRequestId) {
			const { requestId, cwd } = request;
			newSessionConfirmed = true;
			phase = "done";

			// Join best-effort bookkeeping before teardown; do not leave a
			// detached filesystem write racing extension disposal.
			await writeDiagnostics({
				requestId,
				phase: "done",
				newSessionConfirmed: true,
				confirmedAt: Date.now(),
				confirmedBy: NEW_SESSION_CONFIRMATION,
				cwd,
				executeCommandAvailable,
			}, cwd);
		}
	});

	pi.on("session_start", (_event: { reason?: string }) => {
		// session_start NOT used for confirmation (cwd-fragile, module state reset).
	});

	pi.registerTool({
		name: "agent_new_session",
		label: "Agent New Session",
		description:
			"Start a fresh Pi session with a clean context window (equivalent to " +
			"the human /new command). Schedules a deferred new-session creation that " +
			"fires when the agent becomes idle, then dispatches /agent-new-session " +
			"through Pi's supported command-expansion API. The old session is torn " +
			"down; the agent MUST stop immediately after calling this tool. Confirms " +
			"success via session_shutdown{reason:new}. No core patch is required on " +
			"Pi 0.84.2 or newer.",
		promptSnippet:
			"Start a new Pi session with a clean context window (like /new)",
		promptGuidelines: [
			"To start a clean session: (1) write a concise continuation/kickoff " +
				"message, (2) schedule that continuation via agent_scheduler with " +
				"delayMinutes: 30 as a FALLBACK only, (3) call agent_new_session with " +
				"the same continuation as `kickoff`, (4) stop immediately. The kickoff " +
				"is delivered into the new session at the moment of the switch and is " +
				"the normal way work resumes. The switch waits as long as needed for " +
				"the agent to become idle; an owner message or wake arriving first only " +
				"delays it. Always schedule the fallback BEFORE calling agent_new_session.",
			"Correlate the exact requestId returned by this tool (including a coalesced " +
				"response). The fallback must recover that ID from the originating tool result. " +
				"Another request's global diagnostics are UNKNOWN for this request, regardless " +
				"of shared cwd/PI_HOME. Do not replay or override a legitimate cancellation.",
			"The old session and all its in-memory state will be torn down. Only " +
				"filesystem state (such as agent_scheduler schedules) survives.",
			"The scheduled continuation's FIRST action must be to READ " +
				"<PI_HOME>/agent/agent-new-session-diagnostics.json (default ~/.pi/agent/" +
				"agent-new-session-diagnostics.json) and compare requestId with the exact returned ID. " +
				"For that ID: polling means end the turn for idle; cancelled means the current " +
				"session was preserved, report once without automatic replay/override. Failed " +
				"means report the unconfirmed outcome once, not proof that replacement never happened. " +
				"A valid exact-ID record at <PI_HOME>/agent/agent-new-session-refreshes/<requestId>.jsonl " +
				"may confirm shutdown; absence/partial records are inconclusive.",
			"This bridge uses pi.sendUserMessage with expandPromptTemplates:true only " +
				"after Pi is stably idle. Do not remove that option or call it directly " +
				"from the active tool turn; otherwise the slash command may become plain " +
				"model input or run during streaming.",
			"For the exact returned request ID, newSessionConfirmed:true and " +
				"confirmedBy:'session_shutdown:new' confirm shutdown and dominate late failure " +
				"metadata. Shutdown alone does not prove successor kickoff or resumed work. " +
				"If work already resumed from that kickoff, the fallback must do nothing more.",
		],
		parameters: Type.Object(
			{
				kickoff: Type.Optional(
					Type.String({
						description:
							"The continuation message (normally beginning 'RESUME AFTER NEW " +
							"SESSION:'), delivered into the replacement session at the moment " +
							"of the switch. This is the normal way work resumes; the scheduled " +
							"wake is only a fallback.",
					}),
				),
			},
			{ additionalProperties: false },
		),
		executionMode: "sequential",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const entry: ExecuteEntry = {
				ts: Date.now(),
				phase,
				requestId: activeRequestId,
				executeCommandAvailable,
				cwd: ctx.cwd,
				coalesced: phase === "polling" || phase === "command-in-flight" || phase === "verifying",
			};
			void writeDiagnostics({
				executeEntries: [entry],
				cwd: ctx.cwd,
			}, ctx.cwd);

			if (phase === "polling" || phase === "command-in-flight" || phase === "verifying") {
				return {
					content: [{
						type: "text",
						text:
							`A new-session switch is already in progress (phase: ${phase}, ` +
							`request: ${activeRequestId}). No new switch scheduled. Wait for the ` +
							`current attempt to finish (read the canonical Pi-home file ` +
							`<PI_HOME>/agent/agent-new-session-diagnostics.json; ` +
							`~/.pi/agent/agent-new-session-diagnostics.json by default).`,
					}],
					details: { command: NEW_SESSION_COMMAND, deferred: false, coalesced: true, phase, requestId: activeRequestId },
				};
			}

			scheduleIdleNewSession(pi, ctx, params.kickoff);
			return {
				content: [
					{
						type: "text",
						text:
							"New session deferred (request: " + activeRequestId + "). A background " +
							"idle poll will dispatch /agent-new-session through Pi's public command API shortly after your turn ends " +
							"and the agent becomes idle (isIdle && !hasPendingMessages), however long " +
							"that takes; incoming messages only delay it. The old " +
							"session is torn down; the new session starts with a clean context window. " +
							"Shutdown is confirmed via session_shutdown{reason:new}, not proof of successor kickoff. STOP now — do " +
							"no further work in this runtime. Work resumes from the kickoff in the new " +
							"session; the fallback wake reads <PI_HOME>/agent/agent-new-session-diagnostics.json " +
							"first, correlates this exact returned request ID (other IDs are UNKNOWN), " +
							"and ends its turn at once if this request is still 'polling'. " +
							"Cancellation preserves the current session and must not be automatically replayed.",
					},
				],
				details: { command: NEW_SESSION_COMMAND, deferred: true, requestId: activeRequestId, phase: "polling" },
			};
		},
	});

	pi.registerCommand(NEW_SESSION_COMMAND, {
		description: "Start a clean Pi session in this window, optionally with a short goal.",
		handler: async (args, ctx) => {
			let kickoff = args || undefined;
			let dispatchRequestId: string | undefined;
			if (args) {
				try {
					const parsed = JSON.parse(args);
					if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
						const keys = Object.keys(parsed);
						// Reserve the deferred bridge's envelope, not every JSON goal with a requestId.
						if (typeof parsed.requestId === "string" && /^new-\d+-[a-z0-9]{0,6}$/.test(parsed.requestId) &&
							(keys.length === 1 || (keys.length === 2 && typeof parsed.kickoff === "string"))) {
							dispatchRequestId = parsed.requestId;
							kickoff = parsed.kickoff;
						} else if (keys.length === 1 && typeof parsed.kickoff === "string") {
							kickoff = parsed.kickoff;
						}
					}
				} catch {
					// Not JSON; keep the original goal.
				}
			}

			const internalDispatch = dispatchRequestId !== undefined;
			if (internalDispatch) {
				// Never adopt the generation that happens to be current at delivery.
				if (dispatchRequestId !== activeRequestId ||
					(phase !== "command-in-flight" && phase !== "verifying") ||
					commandRequestId === dispatchRequestId || switchingRequest) return;
			} else if (switchingRequest || phase === "polling" || phase === "command-in-flight" || phase === "verifying") {
				return; // Local coalescing also applies to a manual command.
			}

			const parentSession = ctx.sessionManager.getSessionFile();
			const cwd = ctx.cwd;

			// Manual no-arg/plain-text/JSON forms start their own generation.
			if (!internalDispatch) {
				clearAllTimers();
				const startedAt = Date.now();
				activeRequestId = `new-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
				dispatchRequestId = activeRequestId;
				phase = "command-in-flight";
				newSessionConfirmed = false;
				await writeDiagnostics({
					requestId: activeRequestId,
					phase,
					scheduled: startedAt,
					requested: startedAt,
					newSessionInvoked: startedAt,
					attempts: 1,
					cwd,
					executeCommandAvailable,
				}, cwd, { resetForRequest: true });
			}

			// The deferred tool already waits for a settled agent. A second
			// waitForIdle() inside the command adds no safety and can deadlock a
			// command-dispatch implementation that counts itself as pending.
			//
			// Most importantly, do not await a default LLM turn from withSession.
			// Awaiting sendUserMessage keeps ctx.newSession()/executeCommand open for
			// the entire new-session agent run; any later model/tool failure then
			// reaches InteractiveMode's fatal replacement handler and exits to the
			// parent shell. The scheduler continuation is the normal wake-up path.
			const request = { requestId: dispatchRequestId as string, cwd };
			if (!isCurrentRequest(request.requestId)) return;
			commandRequestId = request.requestId;
			switchingRequest = request;
			const observation = createReplacementObservation(request.requestId, Boolean(kickoff));
			let kickoffSent = false;
			let result: { cancelled: boolean; failure?: { code: string } };
			try {
				result = await ctx.newSession({
					parentSession,
					refreshRequestId: request.requestId,
					onProgress: observation.onProgress,
					withSession: kickoff
						? async (sessionCtx) => {
							if (!isCurrentRequest(request.requestId) || kickoffSent) return;
							kickoffSent = true;
							observation.kickoff("submitted");
							try {
								// A wake delivered during session_start can already be running.
								// Queue behind accepted input rather than reject the one-use kickoff.
								const pending = sessionCtx.sendUserMessage(kickoff, { deliverAs: "followUp" });
								observation.kickoff("accepted");
								// Exact captured request only, including a late rejection after
								// another request starts. Acceptance is NOT resumed work.
								void pending.catch(() => { observation.kickoff("failed"); sessionCtx.reportKickoffFailure?.(); });
							} catch (error) {
								observation.kickoff("failed");
								throw error;
							}
						}
						: undefined,
				});
			} finally {
				if (switchingRequest === request) switchingRequest = undefined;
			}

			if (result.cancelled && isCurrentRequest(request.requestId) && !newSessionConfirmed) {
				// Explicit SDK veto is terminal, not an unobserved switch. Keep the
				// session and incoming work intact; retire only this bridge's work.
				clearAllTimers();
				phase = "cancelled";
				await writeDiagnostics({
					requestId: request.requestId,
					phase: "cancelled",
					newSessionCancelled: true,
					newSessionSilentlyFailed: false,
					executeCommandRejected: false,
					error: result.failure ? "Managed refresh was refused; see exact request outcome. The current session was preserved without retry." :
						"Session switch cancelled before replacement; see exact request outcome. No automatic retry.",
					cwd,
				}, cwd);
			}
		},
	});
}
