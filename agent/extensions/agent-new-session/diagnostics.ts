import { promises as fsp, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

export type Phase = "idle" | "polling" | "command-in-flight" | "verifying" | "done" | "failed" | "cancelled";

export interface ExecuteEntry {
	ts: number;
	phase: Phase;
	requestId?: string;
	executeCommandAvailable: boolean;
	cwd: string;
	coalesced: boolean;
}

export interface TickEntry {
	ts: number;
	isIdle: boolean;
	hasPendingMessages: boolean;
	stableIdle: boolean;
	idleTicks: number;
}

export interface NewSessionDiagnostics {
	requestId?: string;
	phase: Phase;
	scheduled?: number;
	requested?: number;
	idleDetected?: number;
	newSessionInvoked?: number;
	executeCommandResolved?: number;
	executeCommandDurationMs?: number;
	confirmedAt?: number;
	lastUpdated?: string;
	newSessionConfirmed?: boolean;
	confirmedBy?: string;
	executeCommandRejected?: boolean;
	hardTimeout?: boolean;
	newSessionSilentlyFailed?: boolean;
	newSessionCancelled?: boolean;
	timeout?: boolean;
	error?: string;
	lateExecuteCommandRejectedAfterConfirmation?: boolean;
	lateHardTimeoutAfterConfirmation?: boolean;
	lateErrorAfterConfirmation?: string;
	executeCommandTimedOut?: boolean;
	retried?: boolean;
	retryCount?: number;
	attempts: number;
	cwd: string;
	executeCommandAvailable: boolean;
	executeEntries?: ExecuteEntry[];
	tickLog?: TickEntry[];
}

const NEW_SESSION_CONFIRMATION = "session_shutdown:new";
const DIAGNOSTICS_FILE = "agent-new-session-diagnostics.json";
const REFRESH_DIRECTORY = "agent-new-session-refreshes";

const LEGACY_REPLACEMENT_STAGES = ["before-switch", "preparation", "retirement", "construction", "apply", "setup", "rebind", "with-session"] as const;
const REPLACEMENT_STAGES = ["guard", "before-switch", "preparation", "construction", "setup", "rebind", "startup", "receiver", "apply", "retirement", "activation", "with-session"] as const;
type ReplacementStage = typeof REPLACEMENT_STAGES[number];
type ReplacementOutcome = "pending" | "fulfilled" | "rejected" | "cancelled" | "warning";
const failureCodes = new Set(['guard-refused', 'installation-unverified', 'installation-busy', 'scheduler-drain', 'veto', 'deadline', 'rejected', 'topic-refused', 'topic-unconfirmed', 'retirement-warning', 'activation-warning', 'kickoff-rejected']);
type RefreshVeto = { extension: string; handler: number };
type KickoffOutcome = "unobserved" | "not-requested" | "submitted" | "accepted" | "failed";
interface ReplacementObservation {
	schemaVersion: 1 | 2;
	requestId: string;
	sequence: number;
	stage: ReplacementStage | "host";
	outcome: ReplacementOutcome;
	host: ReplacementOutcome;
	stages: Partial<Record<ReplacementStage, ReplacementOutcome>>;
	kickoff: KickoffOutcome;
	actualWork: "unobserved";
	failure?: "lifecycle-rejected" | "kickoff-rejected";
	failureCode?: string;
	veto?: RefreshVeto;
	committed?: boolean;
}

/** One exact-request bounded snapshot, separate from legacy shutdown diagnostics
 * and its exclusive receipt. No reset/backfill, payloads, errors or capabilities.
 * Synchronous best-effort persistence is intentional: a host failure notification
 * must land BEFORE fatal presentation can terminate the process. No observer
 * promise or write failure is awaited/allowed to control the lifecycle.
 */
export function createReplacementObservation(requestId: string, hasKickoff: boolean) {
	const row: ReplacementObservation = {
		schemaVersion: 1, requestId, sequence: 0, stage: "host", outcome: "pending", host: "pending",
		stages: {}, kickoff: hasKickoff ? "unobserved" : "not-requested", actualWork: "unobserved",
	};
	let rank = -1;
	let started = false;
	let terminalStage: "rejected" | "cancelled" | undefined;
	// Private continuity, established only AFTER this closure's successful write.
	// Neither a larger local counter nor matching recovered facts confer ownership.
	let persistedBytes: string | undefined;
	const persist = () => {
		if (requestId.length > 96 || !/^new-\d+-[a-z0-9-]{0,64}$/i.test(requestId)) return;
		let tmp: string | undefined;
		try {
			const dir = resolve(dirname(resolveCanonicalNewSessionDiagnosticsPath()), "agent-new-session-outcomes");
			const file = resolve(dir, `${requestId}.json`);
			try {
				// Refuse ALL competing/recovered snapshots, including identical facts
				// and missing stages. Never merge/adopt another recorder's progress.
				const previous = readFileSync(file, "utf8");
				if (persistedBytes === undefined || previous !== persistedBytes) return;
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code !== "ENOENT" || persistedBytes !== undefined) return;
			}
			mkdirSync(dir, { recursive: true });
			tmp = resolve(dir, `.outcome-${randomUUID()}.tmp`);
			const bytes = `${JSON.stringify(row)}\n`;
			writeFileSync(tmp, bytes, { encoding: "utf8", flag: "wx" });
			renameSync(tmp, file);
			tmp = undefined;
			persistedBytes = bytes;
		} catch { /* unavailable evidence, not success or a new fatal error */ }
		finally { if (tmp) { try { unlinkSync(tmp); } catch { /* best effort */ } } }
	};
	const onProgress = (event: { readonly stage: ReplacementStage | "host"; readonly outcome: ReplacementOutcome; readonly veto?: RefreshVeto; readonly failure?: { code: string; committed: boolean } }) => {
		// Explicit allowlists, never spread or stringify caller values.
		const { stage, outcome } = event;
		if (!["pending", "fulfilled", "rejected", "cancelled", "warning"].includes(outcome) || row.host !== "pending") return;
		if (stage === "guard") row.schemaVersion = 2;
		if (event.failure && failureCodes.has(event.failure.code) && typeof event.failure.committed === 'boolean') {
			row.failureCode = event.failure.code;
			row.committed = event.failure.committed;
		}
		if (event.veto && /^[a-zA-Z0-9_./-]{1,128}$/.test(event.veto.extension) && Number.isSafeInteger(event.veto.handler) && event.veto.handler > 0) {
			row.veto = { extension: event.veto.extension, handler: event.veto.handler };
		}
		if (stage === "host") {
			if ((outcome === "pending" && started) || (terminalStage && outcome !== terminalStage)) return;
			started = true;
			row.host = outcome;
		} else {
			const next = (row.schemaVersion === 2 ? REPLACEMENT_STAGES : LEGACY_REPLACEMENT_STAGES as readonly string[]).indexOf(stage);
			if (!started || terminalStage || next < 0 || next < rank || row.stages[stage] === outcome ||
				(row.stages[stage] && row.stages[stage] !== "pending")) return;
			rank = next;
			row.stages[stage] = outcome;
			if (outcome === "rejected" || outcome === "cancelled") terminalStage = outcome;
		}
		row.stage = stage;
		row.outcome = outcome;
		if (outcome === "rejected") row.failure = "lifecycle-rejected";
		row.sequence++;
		persist();
	};
	const kickoff = (outcome: "submitted" | "accepted" | "failed") => {
		if (!["submitted", "accepted", "failed"].includes(outcome) || !hasKickoff || !started || row.kickoff === "failed" ||
			(outcome === "submitted" && (row.kickoff !== "unobserved" || row.host !== "pending")) ||
			(outcome === "accepted" && row.kickoff !== "submitted") ||
			(outcome === "failed" && row.kickoff !== "submitted" && row.kickoff !== "accepted")) return;
		row.kickoff = outcome;
		if (outcome === "failed") row.failure = "kickoff-rejected";
		row.sequence++;
		persist();
	};
	return { onProgress, kickoff };
}

export interface WriteDiagnosticsOptions {
	/** Start a new request generation instead of inheriting terminal state. */
	resetForRequest?: boolean;
}

/** Serialize writes from this extension instance so older async writes cannot
 * land after newer ones. The file remains shared across Pi processes, so the
 * request-generation checks below also reject stale cross-process updates. */
let diagnosticsWriteQueue: Promise<void> = Promise.resolve();

function requestEpoch(requestId: string | undefined): number | undefined {
	const match = /^new-(\d+)(?:-|$)/.exec(requestId ?? "");
	if (!match) return undefined;
	const value = Number(match[1]);
	return Number.isFinite(value) ? value : undefined;
}

/**
 * Resolve diagnostics independently of the active project cwd. Relative
 * PI_HOME values are anchored to the OS user home, never the working directory.
 */
export function resolveCanonicalNewSessionDiagnosticsPath(
	env: Readonly<Record<string, string | undefined>> = process.env,
	userHome: string = homedir(),
): string {
	const configuredPiHome = env.PI_HOME?.trim();
	const piHome = configuredPiHome
		? resolve(userHome, configuredPiHome)
		: resolve(userHome, ".pi");
	return resolve(piHome, "agent", DIAGNOSTICS_FILE);
}

function applyCanonicalDefaults(
	merged: NewSessionDiagnostics,
	confirmationObserved: boolean,
): void {
	merged.lastUpdated = new Date().toISOString();

	if (confirmationObserved) {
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

	if (merged.newSessionConfirmed === undefined) merged.newSessionConfirmed = false;
	if (merged.newSessionSilentlyFailed === undefined) merged.newSessionSilentlyFailed = false;
	if (merged.executeCommandRejected === undefined) merged.executeCommandRejected = false;
}

function rawTextContainsConfirmation(raw: string): boolean {
	return raw.includes('"confirmedBy"') && raw.includes('"session_shutdown:new"');
}

/**
 * Write to the canonical Pi-home document. `cwd` is provenance only and is
 * deliberately ignored when selecting the storage path.
 */
export function writeDiagnostics(
	patch: Partial<NewSessionDiagnostics> & { attempts?: number; cwd?: string; executeCommandAvailable?: boolean },
	cwd: string,
	options: WriteDiagnosticsOptions = {},
): Promise<void> {
	const operation = diagnosticsWriteQueue.then(() => writeDiagnosticsOnce(patch, cwd, options));
	diagnosticsWriteQueue = operation.catch(() => {});
	return operation;
}

/** One exclusive, single-line file per confirmed request: O(1) bookkeeping,
 * including after reload and for stale confirmations. Never infer a row from
 * inherited/recovered diagnostics. No persistence flag is added to diagnostics.
 * This is not a transaction or an fsync guarantee: a crash/partial write can
 * leave an incomplete file which exclusivity deliberately does not overwrite.
 */
async function recordConfirmedRefresh(
	patch: Partial<NewSessionDiagnostics>,
	cwd: string,
): Promise<void> {
	if (
		patch.newSessionConfirmed !== true ||
		patch.confirmedBy !== NEW_SESSION_CONFIRMATION ||
		(patch.requestId?.length ?? 0) > 96 ||
		!/^new-\d+-[a-z0-9-]{0,64}$/i.test(patch.requestId ?? "") ||
		!Number.isSafeInteger(patch.confirmedAt) || patch.confirmedAt! <= 0
	) return;
	const recordCwd = patch.cwd ?? cwd;
	if (typeof recordCwd !== "string" || !recordCwd || recordCwd.length > 4096) return;
	try {
		const dir = resolve(dirname(resolveCanonicalNewSessionDiagnosticsPath()), REFRESH_DIRECTORY);
		await fsp.mkdir(dir, { recursive: true });
		// Construct the allowlist explicitly; never spread diagnostic payloads.
		const row = {
			schemaVersion: 1,
			requestId: patch.requestId,
			confirmedAt: patch.confirmedAt,
			cwd: recordCwd,
			outcome: "confirmed",
			confirmedBy: NEW_SESSION_CONFIRMATION,
		};
		await fsp.writeFile(resolve(dir, `${patch.requestId}.jsonl`), `${JSON.stringify(row)}\n`, {
			encoding: "utf8", flag: "wx",
		});
	} catch (error) {
		// EEXIST means leave the first observation untouched, not a claim that
		// its bytes are complete. All other failures stay nonfatal and private.
		if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") {
			try { process.stderr.write("[agent-new-session] refresh record not persisted\n"); }
			catch { /* Even warning delivery must remain nonfatal. */ }
		}
	}
}

async function writeDiagnosticsOnce(
	patch: Partial<NewSessionDiagnostics> & { attempts?: number; cwd?: string; executeCommandAvailable?: boolean },
	cwd: string,
	options: WriteDiagnosticsOptions,
): Promise<void> {
	await recordConfirmedRefresh(patch, cwd);
	let tmpPath: string | undefined;
	try {
		const diagPath = resolveCanonicalNewSessionDiagnosticsPath();
		const dir = dirname(diagPath);
		await fsp.mkdir(dir, { recursive: true });

		let raw: string | undefined;
		let existing: NewSessionDiagnostics;
		let recoveredConfirmation = false;

		try {
			raw = await fsp.readFile(diagPath, "utf8");
			existing = JSON.parse(raw as string);
		} catch {
			if (raw !== undefined && rawTextContainsConfirmation(raw)) recoveredConfirmation = true;
			existing = {
				phase: "idle",
				attempts: 0,
				cwd,
				executeCommandAvailable: false,
			};
		}

		const differentRequest = Boolean(
			patch.requestId && existing.requestId && patch.requestId !== existing.requestId,
		);
		const patchEpoch = requestEpoch(patch.requestId);
		const existingEpoch = requestEpoch(existing.requestId);
		const newerDifferentRequest =
			differentRequest &&
			patchEpoch !== undefined &&
			existingEpoch !== undefined &&
			patchEpoch > existingEpoch;
		// Explicit starts establish the generation even when two IDs share a
		// millisecond. A mismatched late update cannot confirm that generation.
		const staleDifferentRequest = differentRequest && !options.resetForRequest && !newerDifferentRequest;
		const resetForRequest = options.resetForRequest || newerDifferentRequest;

		let merged: NewSessionDiagnostics;
		if (staleDifferentRequest) {
			// An older Pi process finished after a newer request started. Keep only
			// its bounded audit entry; never let it confirm/fail the newer request.
			merged = { ...existing };
			if (patch.executeEntries) {
				merged.executeEntries = [
					...(existing.executeEntries ?? []),
					...patch.executeEntries,
				].slice(-20);
			}
		} else {
			const base: NewSessionDiagnostics = resetForRequest
				? {
					phase: "idle",
					attempts: 0,
					cwd,
					executeCommandAvailable: patch.executeCommandAvailable ?? false,
					executeEntries: existing.executeEntries,
				}
				: existing;
			merged = { ...base, ...patch };
			if (patch.executeEntries && base.executeEntries) {
				merged.executeEntries = [...base.executeEntries, ...patch.executeEntries].slice(-20);
			} else if (base.executeEntries && !patch.executeEntries) {
				merged.executeEntries = base.executeEntries;
			}
			if (!resetForRequest) {
				if (patch.tickLog && base.tickLog) {
					merged.tickLog = [...base.tickLog, ...patch.tickLog].slice(-80);
				} else if (base.tickLog && !patch.tickLog) {
					merged.tickLog = base.tickLog;
				}
			}
		}

		const confirmationObserved =
			!resetForRequest &&
			(recoveredConfirmation ||
				merged.newSessionConfirmed === true ||
				merged.confirmedBy === NEW_SESSION_CONFIRMATION);
		applyCanonicalDefaults(merged, confirmationObserved);

		tmpPath = resolve(dir, `.agent-new-session-diagnostics.tmp-${randomUUID().slice(0, 8)}`);
		await fsp.writeFile(tmpPath, JSON.stringify(merged, null, 2), "utf8");
		try {
			await fsp.rename(tmpPath, diagPath);
			tmpPath = undefined;
		} catch (renameError) {
			// Windows antivirus/indexing and competing Pi processes can briefly
			// reject replacement renames. copyFile still replaces the complete
			// destination and the finally block removes the source temp file.
			await fsp.copyFile(tmpPath, diagPath);
			await fsp.unlink(tmpPath);
			tmpPath = undefined;
			void renameError;
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`[agent-new-session] writeDiagnostics FAILED: ${msg}\n`);
	} finally {
		if (tmpPath) await fsp.unlink(tmpPath).catch(() => {});
	}
}
