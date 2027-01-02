import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "@sinclair/typebox";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { killOwnedProcessTree, resolvePiChildCommand } from "./lib/pi-child-launch.ts";
import { NO_FORCE_KILL_GUARD_READY_MARKER } from "../../pi-orchestrator-extension/src/worker-execution-constraints.ts";
import { standardHelperToolingArguments } from "../../pi-orchestrator-extension/src/worker-test-tooling.ts";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const publicRequire = createRequire(import.meta.url);
const startupTiming = publicRequire('../../pi-orchestrator-extension/src/startup-timing.cjs');
const { observeRuntime, resolveRuntime, sameRuntime, freshnessLine, withFreshness, toolBoundary } = publicRequire("./lib/runtime-freshness.cjs");
const { createCapture } = publicRequire("./lib/helper-diagnostics.cjs");
const { createCollector } = publicRequire("./lib/standard-test-operations.cjs");
const { createTestProgress } = publicRequire("./lib/test-progress.cjs");
const { scrubWindowsKeys } = publicRequire("./lib/windows-environment.cjs");

// Finite event-source seam: production consumes the real child JSON SDK events;
// provider-free checks supply only events from the real bound SDK operation.
export function createStandardTestRetention(binding: any, runtime: any, retain: (value: any) => void) {
	const collector = createCollector(binding, runtime);
	return { event: collector.event, finish() { const value = collector.snapshot(); retain(value); return value; } };
}
const { sanitizeWorkerText, sanitizeWorkerValue } = publicRequire("../../pi-orchestrator-extension/src/streaming-redactor.cjs");

interface AgentDef {
	name: string;
	description: string;
	systemPrompt: string;
	provider?: string;
	model?: string;
	tools?: string[];
	skills?: string[];
	agencyLevel?: "read-only" | "research" | "write-enabled";
	sourceFile: string;
}

interface JsonEventMessage {
	role?: string;
	content?: Array<{ type: string; text?: string }>;
	errorMessage?: string;
	stopReason?: string;
	error?: { message?: string };
}

interface ResolvedModelSelection {
	provider?: string;
	model?: string;
	thinkingLevel?: string;
}

interface SubagentOverride {
	runtime?: { cli: string; sourceRoot: string; reason: string };
	model?: string;
	provider?: string;
	thinkingLevel?: string;
}

const agentsDir = join(getAgentDir(), "agents");
const skillsDir = join(getAgentDir(), "skills");
function resolveCliPath(runtime?: SubagentOverride["runtime"]): string {
	return resolveRuntime(runtime).cli;
}

const agencyProfiles = {
	"read-only": {
		label: "read-only",
		description: "Can inspect files only. No edits.",
		tools: ["read", "grep", "find", "ls"],
	},
	research: {
		label: "research",
		description: "Read-only plus bash for investigation and web/search workflows.",
		tools: ["read", "bash", "grep", "find", "ls"],
	},
	"write-enabled": {
		label: "write-enabled",
		description: "Can inspect, run bash, and modify files.",
		tools: ["read", "bash", "edit", "write"],
	},
} as const;

type AgencyLevel = keyof typeof agencyProfiles;

function ensureCliPath(runtime?: SubagentOverride["runtime"]): string {
	return resolveCliPath(runtime);
}

function parseFrontmatter(content: string): { data: Record<string, string>; body: string } | null {
	if (!content.startsWith("---\n")) return null;
	const end = content.indexOf("\n---\n", 4);
	if (end === -1) return null;
	const raw = content.slice(4, end);
	const body = content.slice(end + 5);
	const data: Record<string, string> = {};
	for (const line of raw.split(/\r?\n/)) {
		const idx = line.indexOf(":");
		if (idx === -1) continue;
		const key = line.slice(0, idx).trim();
		const value = line.slice(idx + 1).trim();
		if (key) data[key] = value;
	}
	return { data, body };
}

function normalizeAgencyLevel(level?: string): AgencyLevel | undefined {
	if (!level) return undefined;
	if (level === "read-only" || level === "research" || level === "write-enabled") return level;
	return undefined;
}

function normalizeTools(raw?: string | string[], agencyLevel?: AgencyLevel): string[] {
	if (Array.isArray(raw)) return raw.map((v) => v.trim()).filter(Boolean);
	if (typeof raw === "string" && raw.trim()) return raw.split(",").map((v) => v.trim()).filter(Boolean);
	if (agencyLevel) return [...agencyProfiles[agencyLevel].tools];
	return [];
}

function loadJsonAgent(path: string, onError?: (error: unknown) => void): AgentDef | null {
	try {
		const raw = JSON.parse(readFileSync(path, "utf-8")) as {
			name?: string;
			description?: string;
			systemPrompt?: string;
			provider?: string;
			model?: string;
			tools?: string | string[];
			skills?: string[];
			agencyLevel?: string;
		};
		if (!raw.name || !raw.description || !raw.systemPrompt) return null;
		const agencyLevel = normalizeAgencyLevel(raw.agencyLevel);
		return {
			name: raw.name,
			description: raw.description,
			systemPrompt: raw.systemPrompt,
			provider: raw.provider,
			model: raw.model,
			tools: normalizeTools(raw.tools, agencyLevel),
			skills: raw.skills ?? [],
			agencyLevel,
			sourceFile: path,
		};
	} catch (error) {
		onError?.(error);
		return null;
	}
}

function loadMarkdownAgent(path: string, onError?: (error: unknown) => void): AgentDef | null {
	try {
		const parsed = parseFrontmatter(readFileSync(path, "utf-8"));
		if (!parsed) return null;
		const { data, body } = parsed;
		if (!data.name || !data.description) return null;
		const agencyLevel = normalizeAgencyLevel(data.agencyLevel);
		return {
			name: data.name,
			description: data.description,
			systemPrompt: body.trim(),
			provider: data.provider,
			model: data.model,
			tools: normalizeTools(data.tools, agencyLevel),
			skills: data.skills?.split(",").map((v) => v.trim()).filter(Boolean) ?? [],
			agencyLevel,
			sourceFile: path,
		};
	} catch (error) {
		onError?.(error);
		return null;
	}
}

function loadAgents(onError?: (error: unknown) => void): AgentDef[] {
	if (!existsSync(agentsDir)) return [];
	const map = new Map<string, AgentDef>();
	for (const entry of readdirSync(agentsDir)) {
		const path = join(agentsDir, entry);
		const agent = entry.endsWith(".json")
			? loadJsonAgent(path, onError)
			: entry.endsWith(".md")
				? loadMarkdownAgent(path, onError)
				: null;
		if (agent) map.set(agent.name, agent);
	}
	return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function getAssistantText(message: JsonEventMessage): string {
	if (message.role !== "assistant" || !Array.isArray(message.content)) return "";
	return message.content
		.filter((part) => part?.type === "text" && typeof part.text === "string")
		.map((part) => part.text)
		.join("\n")
		.trim();
}

// History is for FAILED/partial-work diagnostics only, never successful output.
function getFinalAssistantText(messages: JsonEventMessage[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const text = getAssistantText(messages[i]);
		if (text) return text;
	}
	return "";
}

function getLastErrorMessage(messages: JsonEventMessage[]): string | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].errorMessage) return messages[i].errorMessage;
	}
	return undefined;
}

function toSafeFileStem(name: string): string {
	const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
	return cleaned || "agent";
}

function isLocalModel(provider?: string, model?: string): boolean {
	const p = (provider || "").toLowerCase();
	const m = (model || "").toLowerCase();
	return p === "ollama" || m.includes("llama") || m.includes("gemma");
}

function resolveModelSelection(agent: AgentDef, ctx: any, allowLocalModel?: boolean, overrides?: SubagentOverride): ResolvedModelSelection {
	const provider = overrides?.provider ?? agent.provider ?? ctx.model?.provider;
	const model = overrides?.model ?? agent.model ?? ctx.model?.id;
	const thinkingLevel = overrides?.thinkingLevel;
	if (!allowLocalModel && isLocalModel(provider, model)) {
		const source = agent.provider || agent.model ? "subagent config" : "current parent session model";
		throw new Error(
			[
				`Local model blocked for subagent '${agent.name}'.`,
				`Resolved model: ${provider || "unknown"}/${model || "unknown"}`,
				`Source: ${source}`,
				"Subagents do not use local Ollama/Llama/Gemma models unless explicitly allowed.",
				"To proceed, either:",
				"1. switch the parent session to a non-local model, or",
				"2. run '/subagents spawn --allow-local <agent> <task>', or",
				"3. call the subagent tool with allowLocalModel=true",
			].join("\n"),
		);
	}
	return { provider, model, thinkingLevel };
}

function saveAgent(agent: Omit<AgentDef, "sourceFile">): { filePath: string; agent: AgentDef } {
	const base = toSafeFileStem(agent.name);
	let candidate = base;
	let index = 1;
	while (existsSync(join(agentsDir, `${candidate}.json`)) || existsSync(join(agentsDir, `${candidate}.md`))) {
		candidate = `${base}-${index++}`;
	}
	const filePath = join(agentsDir, `${candidate}.json`);
	writeFileSync(
		filePath,
		JSON.stringify(
			{
				name: agent.name,
				description: agent.description,
				systemPrompt: agent.systemPrompt,
				provider: agent.provider,
				model: agent.model,
				tools: agent.tools ?? [],
				skills: agent.skills ?? [],
				agencyLevel: agent.agencyLevel,
			},
			null,
			2,
		),
		"utf-8",
	);
	return { filePath, agent: { ...agent, sourceFile: filePath } };
}

// Shared full production JSON line consumer, including terminal/retry bookkeeping.
// The ordinary producer and finite provider-free fixture use this same function.
export function createSubagentLineConsumer(diagnostic?: any, standardTests?: { event: (event: any) => void }, progress?: { event: (event: any) => void }) {
	const messages: JsonEventMessage[] = [];
	let agentEnded = false;
	let terminalAssistant: { text: string; stopReason?: string; errorMessage?: string } | undefined;
	const assistantFailures: string[] = [];
	const recoveredFailures: string[] = [];
	const parseLine = (line: string) => {
		if (!line.trim()) return;
		try {
			const event = JSON.parse(line) as {
				type?: string;
				message?: JsonEventMessage;
				stopReason?: string;
				errorMessage?: string;
				error?: { message?: string };
			};
			// Authoritative delivery precedes all fallible observation. The collector
			// owns its exception latch; diagnostic failures cannot skip bookkeeping.
			standardTests?.event(event);
			try { progress?.event(event); } catch { /* Observation only; no collector snapshot. */ }
			try { diagnostic?.event(event); } catch { /* Observation only. */ }
			// A later run/assistant turn makes every older answer partial work,
			// not the terminal answer eligible to unlock the next role.
			if (event.type === "agent_start" || event.type === "message_start" && event.message?.role === "assistant") {
				terminalAssistant = undefined;
				try { diagnostic?.resetAssistant(); } catch { /* Observation only. */ }
				agentEnded = false;
			}
			// F3: Track agent_end so post-termination message_end is not
			// mistaken for a failure (mirrors substrate.ts event-tracking).
			// WS-BUG fix (§4.1): respect the child's retry lifecycle. When
			// agent_end carries willRetry=true the child AgentSession is
			// about to auto-retry the errored turn (agent-session.js
			// _handlePostAgentRun/_prepareRetry), so this run's latched
			// failures are transient: park them and keep tracking the next run.
			if (event.type === "agent_end") {
				if ((event as { willRetry?: boolean }).willRetry === true) {
					terminalAssistant = undefined;
					try { diagnostic?.resetAssistant(); diagnostic?.recoverAssistant(); } catch { /* Observation only. */ }
					recoveredFailures.push(...assistantFailures);
					assistantFailures.length = 0;
					agentEnded = false;
				} else {
					agentEnded = true;
				}
			}

			// WS-BUG fix (§4.1, belt-and-braces): a successful auto_retry_end
			// also means earlier latched failures were recovered.
			if (event.type === "auto_retry_end" && (event as { success?: boolean }).success === true) {
				try { diagnostic?.recoverAssistant(); } catch { /* Selected completion remains current. */ }
				recoveredFailures.push(...assistantFailures);
				assistantFailures.length = 0;
			}

			if (event.type === "message_end" && event.message) {
				messages.push(event.message);

				// F3: Extract stopReason / errorMessage from assistant
				// message_end events before agent_end (mirrors
				// substrate.ts failure-detection machinery).
				if (event.message.role === "assistant" && !agentEnded) {
					terminalAssistant = undefined;
					const stopReason =
						event.message.stopReason ??
						event.stopReason;
					const errorMessage =
						event.message.errorMessage ??
						event.errorMessage ??
						event.message.error?.message ??
						event.error?.message;
					terminalAssistant = { text: getAssistantText(event.message), stopReason, errorMessage };
					try {
						diagnostic?.selectAssistant({ ...event.message, stopReason, errorMessage, error: event.message.error ?? event.error });
					} catch { /* Structured observations cannot alter terminal selection. */ }
					const normalizedStopReason = typeof stopReason === "string" ? stopReason.toLowerCase() : undefined;
					if (normalizedStopReason === "error" || normalizedStopReason === "aborted") {
						assistantFailures.push(`assistant stopReason=${stopReason}`);
					}
					if (errorMessage) assistantFailures.push(`assistant errorMessage=${errorMessage}`);
				}
			}
		} catch {}
	};
	return { parseLine, messages, assistantFailures, recoveredFailures,
		get terminalAssistant() { return terminalAssistant; }, get agentEnded() { return agentEnded; } };
}

async function runSubagent(
	agent: AgentDef,
	task: string,
	cwd: string | undefined,
	ctx: any,
	signal?: AbortSignal,
	allowLocalModel?: boolean,
	modelOverride?: SubagentOverride,
	onOwnership?: (inventory: unknown) => void,
	onRuntime?: (runtime: unknown) => void,
	diagnostic?: any,
	standardScope?: { cwd: string; writeSet: string[]; evidenceRoots: string[]; helperCallId: string },
	onStandardTests?: (value: any) => void,
	verifyRuntime?: (runtime: any, command?: any) => void,
	onProgress?: (value: any) => void,
	ordinaryRetryAgentDir?: string,
): Promise<string> {
	// Cancellation is caller-owned; startup latency is not a cancellation policy.
	if (signal?.aborted) throw new Error(`Subagent ${agent.name} aborted`);
	diagnostic?.setStep("runtime-selection");
	const cli = ensureCliPath(modelOverride?.runtime);
	const resolveCommand = () => {
		// Re-observe actual ambient selection, not only the original CLI path.
		const selected = verifyRuntime ? resolveRuntime(modelOverride?.runtime) : { cli };
		if (verifyRuntime) verifyRuntime(selected);
		const value = resolvePiChildCommand(selected.cli, 'PI_CLI_PATH', { runtimeSelection: modelOverride?.runtime, verifyRuntime });
		verifyRuntime?.(value.runtimeFreshness, value);
		return value;
	};
	let command = resolveCommand();
	onRuntime?.(command.runtimeFreshness);
	if (command.env?.PI_SHARED_LOGIN_DIR) {
		const { sharedPreflight } = await import("../shared-login/client.mjs");
		if (verifyRuntime) resolveCommand();
		diagnostic?.setStep("admission");
		let readiness = false;
		try {
			await sharedPreflight({}, command.env, command.env.PI_SHARED_LOGIN_DIR);
			readiness = true;
		} finally {
			startupTiming.sharedReadinessFinished(agent.name === 'coder' ? 'writer' : agent.name, readiness);
		}
		const admitted = resolveCommand();
		if (admitted.env?.PI_SHARED_LOGIN_DIR !== command.env.PI_SHARED_LOGIN_DIR
			|| !sameRuntime(admitted.runtimeFreshness, command.runtimeFreshness)
			|| admitted.command !== command.command || admitted.launchRuntime !== command.launchRuntime) {
			throw new Error("SUBAGENT_RUNTIME_DRIFT: shared selection or runtime changed during admission; no fallback");
		}
		command = admitted;
		onRuntime?.(command.runtimeFreshness);
	}
	const noForceKill = process.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL === "1";
	const standardTests = noForceKill && standardScope ? createStandardTestRetention({ ...standardScope,
		role: agent.name, sourceRoot: String(command.runtimeFreshness?.sourceRoot) }, command.runtimeFreshness,
		value => onStandardTests?.(value)) : undefined;
	standardTests?.finish(); // Also retain an admitted no-invocation on setup failure.
	const args: string[] = [...command.argsPrefix, "--mode", "json", "-p", "--no-session",
		"--extension", join(String(command.runtimeFreshness?.sourceRoot), "pi-orchestrator-extension/src/portable-discovery.ts")];
	if (noForceKill) {
		args.push("--extension", join(String(command.runtimeFreshness?.sourceRoot), "pi-orchestrator-extension/src/worker-execution-constraints.ts"));
		if (standardScope) args.push(...standardHelperToolingArguments({ ...standardScope,
			role: agent.name, sourceRoot: String(command.runtimeFreshness?.sourceRoot) }));
	}
	diagnostic?.setStep("model-selection");
	const { provider, model, thinkingLevel } = resolveModelSelection(agent, ctx, allowLocalModel, modelOverride);
	// Only the ordinary L2 composition callback supplies the bound directory.
	// This explicit extension is not discovered, a tool field, or an env toggle.
	if (ordinaryRetryAgentDir && verifyRuntime && noForceKill && standardScope && provider === 'openai-codex'
		&& command.env?.PI_CODING_AGENT_DIR === ordinaryRetryAgentDir && command.argsPrefix[0] === cli) {
		args.push('--extension', join(String(command.runtimeFreshness?.sourceRoot), 'pi-orchestrator-extension/src/ordinary-helper-ws-retry.ts'));
	}
	if (provider) args.push("--provider", provider);
	if (model) args.push("--model", model);
	if (thinkingLevel) args.push("--thinking", thinkingLevel);
	if (agent.tools && agent.tools.length > 0) args.push("--tools", agent.tools.join(","));
	for (const skill of agent.skills ?? []) {
		const skillPath = join(skillsDir, skill);
		if (existsSync(skillPath)) args.push("--skill", skillPath);
	}
	args.push("--append-system-prompt", agent.systemPrompt);

	const childEnv = { ...(command.env ?? process.env), PI_CLI_PATH: cli, PI_RUNTIME_SOURCE_ROOT: String(command.runtimeFreshness?.sourceRoot) };
	scrubWindowsKeys(childEnv, ['PI_SESSION_FILE', 'PI_SESSION_ID', 'PI_PROVIDER', 'PI_MODEL', 'PI_REASONING_LEVEL', 'PI_CLI', 'PI_RUNTIME_FREEZE_REASON', 'NODE_OPTIONS', 'NODE_PATH', 'PI_CLI_PATH', 'PI_RUNTIME_SOURCE_ROOT']);
	Object.assign(childEnv, { PI_CLI_PATH: cli, PI_RUNTIME_SOURCE_ROOT: String(command.runtimeFreshness?.sourceRoot) });
	if (command.runtimeFreshness?.frozenReason) (childEnv as any).PI_RUNTIME_FREEZE_REASON = command.runtimeFreshness.frozenReason;
	const options = { cwd: cwd || ctx.cwd, env: childEnv,
		stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], shell: command.shell ?? false, windowsHide: true };
	let ownership: any;
	diagnostic?.setStep("ownership-load");
	if (noForceKill) {
		// Load the SAME admitted source's creation-bound observer/prebuilt. No
		// ancestry fallback, native build, second engine or cancellation control.
		const selected = command.runtimeFreshness as any;
		const makeJiti = createRequire(cli)("jiti");
		ownership = await makeJiti(cli, { interopDefault: true, fsCache: false, moduleCache: false }).import(join(selected.sourceRoot, "pi-orchestrator-extension/src/worker-ownership.ts"));
	}
	// Ordinary L2 is admitted by its registered role/scope guard and the public
	// runtime/shared binding above, not an invented L3 admission permit. Bind
	// the actual native tracker to this invocation before releasing creation.
	if (verifyRuntime) resolveCommand(); // After ownership import, before acquisition/spawn.
	const launchId = noForceKill ? randomUUID() : undefined;
	let tracker: any;
	const progress = noForceKill && standardScope ? createTestProgress({ ...standardScope, role: agent.name }, {
		helperLaunchId: launchId, getTree: () => tracker?.current(),
		publish: (value: any) => {
			const safe = sanitizeWorkerValue(value);
			if (JSON.stringify(safe) === JSON.stringify(value)) onProgress?.(safe);
		},
	}) : undefined;
	let handle: any;
	let releaseCreation: (() => void) | undefined;
	let listenersReady = false;
	let creationReleased = false;
	let setupFailure: unknown;
	const continueCreation = () => {
		if (!listenersReady || !handle || !tracker || !releaseCreation || creationReleased) return;
		if (signal?.aborted) throw Error("SUBAGENT_ABORTED_BEFORE_CREATION");
		const current = resolveCommand();
		if (!sameRuntime(current.runtimeFreshness, command.runtimeFreshness)
			|| current.command !== command.command || current.launchRuntime !== command.launchRuntime
			|| current.env?.PI_SHARED_LOGIN_DIR !== command.env?.PI_SHARED_LOGIN_DIR) throw Error("SUBAGENT_RUNTIME_DRIFT");
		creationReleased = true;
		releaseCreation();
	};
	diagnostic?.setStep("spawn");
	if (ownership) handle = ownership.prepareOwnedWorker(command.command, args, options, {
		launchId,
		attachOwnership(actual: any) {
			if (tracker) throw Error("ONE_TRACKER_PER_SUBAGENT");
			tracker = actual;
			tracker.onChange(() => progress?.observe());
		},
	}, (release: () => void) => {
		if (releaseCreation) throw Error("DUPLICATE_SUBAGENT_CREATION_CALLBACK");
		releaseCreation = release;
		continueCreation();
	});
	const child = handle ? handle.worker : spawn(command.command, args, options);
	// Observe both outcomes immediately, even when acquisition fails before
	// hello/root creation. A returned handle is not positive creation evidence.
	const started = handle?.started.then(() => ({ ok: true }), (error: unknown) => ({ ok: false, error }));
	const ended = handle?.ended.then(() => ({ ok: true }), (error: unknown) => ({ ok: false, error }));
	const publishOwnership = (stage: 'launch' | 'closure') => {
		try { onOwnership?.(sanitizeWorkerValue({ agent: agent.name, launchId, pid: child.pid, observedAt: new Date().toISOString(), stage,
			provider, model, thinkingLevel, runtimeFreshness: command.runtimeFreshness,
			exitCode: stage === 'closure' && Number.isInteger(child.exitCode) ? child.exitCode : null, signal: child.signalCode ?? null, processTree: tracker ? tracker.current() : 'unknown; no creation-bound inventory' })); } catch {}
	};
	publishOwnership('launch');
	return await new Promise<string>((resolve, rejectResult) => {
		const reject = (error: unknown) => { diagnostic?.fail(diagnostic.step, error); rejectResult(error); };

		const stdoutDecoder = new StringDecoder("utf8");
		const stderrDecoder = new StringDecoder("utf8");
		let decodersFinalized = false;
		let stdoutBuffer = "";
		let stderr = "";
		let aborted = false;
		let stdinFailed = false;
		let processEnded = false;
		const stop = () => {
			if (processEnded || aborted) return;
			aborted = true;
			// Observation-only policy: cancellation records failure, but the owned
			// tree drains and closes naturally. Never signal its root/descendants.
			if (noForceKill) return;
			try { child.kill("SIGTERM"); } catch {}
			// The launch helper already owns tree cleanup/escalation. Its existing
			// delayed callback must not act after this root exits (PID reuse).
			killOwnedProcessTree(child.pid, "abort", () => !processEnded);
		};
		const finishLifecycle = () => {
			processEnded = true;
			signal?.removeEventListener("abort", stop);
		};

		const lineConsumer = createSubagentLineConsumer(diagnostic, standardTests, progress);
		const { parseLine, messages, assistantFailures, recoveredFailures } = lineConsumer;

		child.stdout.on("data", (chunk: Buffer) => {
			stdoutBuffer += stdoutDecoder.write(chunk);
			const lines = stdoutBuffer.split(/\r?\n/);
			stdoutBuffer = lines.pop() || "";
			for (const line of lines) parseLine(line);
		});

		child.stderr.on("data", (chunk: Buffer) => {
			stderr += stderrDecoder.write(chunk);
		});

		// Root exit can precede stdio closure: stop cancellation at exit, but
		// retain close as the result boundary so trailing protocol is drained.
		child.once("exit", finishLifecycle);
		let transportFailure: Error | undefined;
		child.on("error", (error: Error) => {
			diagnostic?.fail("transport", error);
			if (handle) { transportFailure ??= error; return; }
			finishLifecycle();
			standardTests?.finish(); progress?.finish();
			reject(error);
		});
		const settleResult = async (code: number | null) => {
			finishLifecycle();
			// Only natural stdio close completes UTF-8, never root exit. Keep
			// incomplete-tail replacement semantics and finalize each stream once.
			if (!decodersFinalized) {
				decodersFinalized = true;
				stdoutBuffer += stdoutDecoder.end();
				stderr += stderrDecoder.end();
			}
			// close drains protocol; ended separately owns observer/transport end.
			// Neither rejection nor missing identity can skip that responsibility.
			diagnostic?.setStep("closure");
			const start = started ? await started : undefined;
			const end = ended ? await ended : undefined;
			publishOwnership('closure');
			if (stdoutBuffer.trim()) parseLine(stdoutBuffer);
			standardTests?.finish(); // Retain FAIL/UNKNOWN even when lifecycle fails.
			progress?.finish();
			if (setupFailure) return reject(setupFailure);
			if (start && !start.ok) { diagnostic?.setStep("start"); return reject(start.error); }
			if (end && !end.ok) return reject(end.error);
			if (transportFailure) return reject(transportFailure);
			if (ownership && (!tracker || tracker.current().status !== "clean")) return reject(Error("SUBAGENT_TREE_CLOSURE_UNPROVEN; no later role is eligible"));
			if (aborted) return reject(new Error(`Subagent ${agent.name} aborted`));
			diagnostic?.setStep("terminal");
			const finalText = lineConsumer.terminalAssistant?.text ?? "";
			const partialText = getFinalAssistantText(messages);
			const errorMessage = getLastErrorMessage(messages);

			if (code !== 0) {
				return reject(new Error(`Subagent ${agent.name} exited with code ${code ?? "unknown"}; artifacts_may_exist. ${errorMessage || ""}${partialText ? " Last assistant text: " + partialText.slice(0, 2000) : ""}`));
			}

			if (stdinFailed) return reject(new Error(`SUBAGENT_STDIN_FAILED: Subagent ${agent.name} input closed early; artifacts_may_exist.${partialText ? " Last assistant text: " + partialText.slice(0, 2000) : ""}`));
			if (noForceKill && !stderr.split(/\r?\n/).includes(NO_FORCE_KILL_GUARD_READY_MARKER)) {
				return reject(new Error(`NO_FORCE_KILL_GUARD_UNATTESTED: Subagent ${agent.name} execution guard did not load; artifacts_may_exist.${partialText ? " Last assistant text: " + partialText.slice(0, 2000) : ""}`));
			}

			// Exit 0 + no assistant text is silent-empty; stderr is not an
			// answer, and absence alone establishes no authentication/cause fact.
			if (!finalText && !partialText) {
				const failureDetail = assistantFailures.length > 0
					? assistantFailures.join("; ")
					: "no assistant text produced";
				return reject(new Error(
					`Subagent ${agent.name} produced no output despite exit code 0. ` +
					`${failureDetail}. ` +
					`Cause unknown; diagnostic metadata may be unavailable.`,
				));
			}

			// Recovery clears historical failures, not the selected completion's
			// own effective error/reason/text. Unstarted post-end tails have no
			// authority to replace these facts or the successful publication.
			const lastAssistant = lineConsumer.terminalAssistant;
			const lastStopReason = typeof lastAssistant?.stopReason === "string" ? lastAssistant.stopReason.toLowerCase() : undefined;
			const terminalError = lastStopReason !== "stop" || !finalText || Boolean(lastAssistant?.errorMessage);

			if (terminalError || assistantFailures.length > 0) {
				// Genuine unrecovered failure at end-of-run. Reject with a
				// STRUCTURED message (bug-note suggested fix): classification,
				// cwd, terminal + transient errors, and any last assistant text,
				// so the orchestrator can check the filesystem for partial work.
				const stderrSuffix = stderr.trim()
					? "\nstderr: [WITHHELD]"
					: "";
				return reject(new Error(
					[
						`Subagent ${agent.name} terminal assistant/incomplete failure despite exit code 0 — classification: artifacts_may_exist`,
						`cwd: ${cwd || ctx.cwd}`,
						`terminal error: ${lastAssistant?.errorMessage ?? errorMessage ?? "unknown"}`,
						assistantFailures.length > 0 ? `final-run failures: ${assistantFailures.join("; ")}` : "",
						recoveredFailures.length > 0 ? `earlier transient errors (auto-retried by child): ${recoveredFailures.join("; ")}` : "",
						partialText
							? `--- last assistant text before failure ---\n${partialText.slice(0, 2000)}`
							: "(no assistant text captured)",
						`ACTION REQUIRED: preserve and inspect artifacts; no completed-writer replay or retry authority is granted.${stderrSuffix}`,
					].filter(Boolean).join("\n"),
				));
			}

			// Success path. If the child auto-recovered transient stream errors
			// (e.g. "Connection error.", "WebSocket error"), annotate as a
			// footnote instead of failing the whole tool call.
			let result = finalText;
			if (recoveredFailures.length > 0 && finalText) {
				result += `\n\n[subagent transport note: transient stream error(s) auto-recovered by child retry: ${recoveredFailures.join("; ")}]`;
			}
			resolve(result);
		};
		child.on("close", (code: number | null) => { void settleResult(code).catch(reject); });

		if (signal) {
			signal.addEventListener("abort", stop, { once: true });
			// Also cover cancellation during synchronous spawn/setup.
			if (signal.aborted) stop();
		}
		// EPIPE may arrive asynchronously after end(), including after root exit.
		// Latch it until natural whole-tree close; never throw from a stream.
		child.stdin.on("error", (error: Error) => { stdinFailed = true; diagnostic?.fail("input", error); });
		const deliverInput = () => {
			try {
				if (!aborted) child.stdin.write(task);
				child.stdin.end();
			} catch (error) { stdinFailed = true; diagnostic?.fail("input", error); }
		};
		if (handle) {
			// All stream/error/close/cancellation listeners precede activation and
			// configuration release. Startup failure still ends input and drains.
			try {
				ownership.activateOwnedWorker(child);
				listenersReady = true;
				continueCreation();
			} catch (error) { setupFailure = error; diagnostic?.fail("start", error); }
			void started.then((start: any) => {
				if (start.ok && !setupFailure) { publishOwnership('launch'); deliverInput(); }
				else { try { child.stdin.end(); } catch { stdinFailed = true; } }
			});
		} else deliverInput();
	});
}

function formatAgent(agent: AgentDef): string {
	const tools = agent.tools?.join(", ") || "default";
	const model = [agent.provider, agent.model].filter(Boolean).join("/") || "current model";
	const agencyLevel = agent.agencyLevel || (agent.tools?.includes("write") || agent.tools?.includes("edit") ? "write-enabled" : agent.tools?.includes("bash") ? "research" : "read-only");
	return `${agent.name} — ${agent.description}\n  agency: ${agencyLevel}\n  model: ${model}\n  tools: ${tools}`;
}

function getTemplate(choice: string): Pick<AgentDef, "description" | "systemPrompt"> & { skills: string[] } {
	if (choice.startsWith("Research")) {
		return {
			description: "Research specialist for web and codebase investigation",
			systemPrompt:
				"You are a focused research subagent. Investigate the task using available tools, gather evidence, and return a concise summary with findings, risks, and references. Do not edit files.",
			skills: ["internet-research"],
		};
	}
	if (choice.startsWith("Planner")) {
		return {
			description: "Planning specialist for scoped implementation plans",
			systemPrompt:
				"You are a planning subagent. Produce a concrete, phased plan with constraints, risks, and recommended next steps. Do not edit files.",
			skills: [],
		};
	}
	if (choice.startsWith("Reviewer")) {
		return {
			description: "Review specialist for bugs, regressions, and design issues",
			systemPrompt:
				"You are a review subagent. Inspect the task and relevant code, then return prioritized findings, risks, and recommendations. Do not edit files.",
			skills: [],
		};
	}
	if (choice.startsWith("Coder")) {
		return {
			description: "Implementation specialist that can modify files when allowed",
			systemPrompt:
				"You are a coding subagent. Implement the task cleanly and safely. Explain changes briefly, keep output concise, and verify your work before finishing.",
			skills: [],
		};
	}
	return {
		description: "Custom subagent",
		systemPrompt: "You are a helpful specialized subagent. Complete the delegated task and return a concise result.",
		skills: [],
	};
}

// Composition-only dependency. Never supplied by tool input, results or events.
export function createSubagentExtension(diagnosticAdapter: (agent: string, id: string) => any,
	standardAdapter?: (agent: string, id: string, value: any) => void,
	dispatchAdapter?: (id: string, params: any, receiveVerifier?: (verify: any, ordinaryRetryAgentDir?: string) => void) => any) {
	return (pi: ExtensionAPI) => subagentExtension(pi, diagnosticAdapter, standardAdapter, dispatchAdapter);
}

export default function subagentExtension(pi: ExtensionAPI, diagnosticAdapter?: (agent: string, id: string) => any,
	standardAdapter?: (agent: string, id: string, value: any) => void,
	dispatchAdapter?: (id: string, params: any, receiveVerifier?: (verify: any, ordinaryRetryAgentDir?: string) => void) => any) {
	// Tool and slash share this boundary, including errors before child creation.
	let invoke: (...args: any[]) => Promise<any>;
	const register = (definition: any) => {
		const execute = definition.execute;
		invoke = async (...args: any[]) => {
			// Before runtime resolution, configuration reads or provider admission.
			// The ordinary L2 host supplies this closure; tool input cannot do so.
			let verifyRuntime: ((runtime: any, command?: any) => void) | undefined;
			let ordinaryRetryAgentDir: string | undefined;
			if (dispatchAdapter) {
				try { args[1] = dispatchAdapter(args[0], args[1], (verify, boundDir) => { verifyRuntime = verify; ordinaryRetryAgentDir = boundDir; }); }
				catch { return { isError: true, content: [{ type: 'text', text: 'L2_PRODUCER_BINDING_REFUSED' }], details: { code: 'L2_PRODUCER_BINDING_REFUSED' } }; }
			}
			let attached;
			try { attached = diagnosticAdapter?.(args[1]?.agent, args[0]); } catch { /* Observation only. */ }
			const diagnostic = attached || createCapture({ agent: args[1]?.agent, toolCallId: args[0],
                ownedPaths: Array.isArray(args[1]?.writeSet) ? args[1].writeSet.filter((v: unknown) => typeof v === 'string' && !/[?*]/.test(v as string)).map((v: string) => join(args[1]?.cwd || args[4]?.cwd, v)) : [], publish: (value: unknown) => pi.events.emit("subagent:diagnostic", value) });
            // Owned path authority is the explicit write scope, never cwd or
            // a path/metadata claim extracted from arbitrary command output.
            const observedExecute = async () => {
                const result = await execute(...args, diagnostic, verifyRuntime, ordinaryRetryAgentDir);
                if (result.isError && !diagnostic.snapshot().count) diagnostic.fail(diagnostic.step, undefined);
                return { ...result, details: { ...result.details, helperDiagnostics: diagnostic.snapshot() } };
            };
            diagnostic.emit();
            let observation = observeRuntime();
            try {
				if (args[4]?.mode === "tui" || args[4]?.mode === "rpc") { diagnostic.fail("dispatch", undefined); return withFreshness({ isError: true, content: [{ type: "text", text: "Foreground helper work refused. Use headless_coordinator({action:'launch',level:2,task,cwd,writeSet})." }], details: { code: "FOREGROUND_LONG_WORK_REFUSED", helperDiagnostics: diagnostic.snapshot() } }, observation); }
				diagnostic.setStep("runtime-selection");
				observation = resolveRuntime(args[1]?.runtime);
				verifyRuntime?.(observation);
				const result = sanitizeWorkerValue(await observedExecute());
				return withFreshness(result, result.details?.runtimeFreshness ?? observation);
			} catch (error: any) {
				diagnostic.fail(diagnostic.step, error);
				observation = error?.runtimeFreshness ?? observation;
				return withFreshness({ isError: true, content: [{ type: "text", text: "Subagent failed: " + sanitizeWorkerText(error?.message ?? "unknown failure") }], details: { helperDiagnostics: diagnostic.snapshot() } }, observation);
			}
		};
		pi.registerTool({ ...definition, execute: toolBoundary(pi, definition.name, invoke) });
	};
	register({
		name: "subagent",
		label: "Subagent",
		description: "Spawn a named subagent in its own isolated Pi context window and return its condensed result.",
		promptSnippet: "Delegate focused work to a named subagent with an isolated context window.",
		promptGuidelines: [
			"Use subagent for research, planning, review, or isolated implementation tasks that should not consume the main context window.",
			"Pass a focused task and a known agent name.",
			"Optional: pass model / provider / thinkingLevel to override the subagent's configured model per-call (e.g. model: 'gpt-6.3-astra', provider: 'openai-codex').",
		],
		parameters: Type.Object({
			agent: Type.String({ description: "The subagent name from ~/.pi/agent/agents" }),
			task: Type.String({ description: "The delegated task for the subagent" }),
			cwd: Type.Optional(Type.String({ description: "Optional working directory override" })),
			allowLocalModel: Type.Optional(Type.Boolean({ description: "Set true only when you explicitly want to allow a local Ollama/Llama/Gemma model for this subagent." })),
			model: Type.Optional(Type.String({ description: "Override model for this subagent call (e.g. gpt-6.3-astra, deepseek-v4-pro). If omitted, the agent's configured model or the parent session model is used." })),
			provider: Type.Optional(Type.String({ description: "Override provider for this subagent call (e.g. openai-codex, deepseek). If omitted, the agent's configured provider or the parent session provider is used." })),
			thinkingLevel: Type.Optional(Type.String({ description: "Optional thinking level override for this subagent call." })),
			runtime: Type.Optional(Type.Object({ cli: Type.String(), sourceRoot: Type.String(), reason: Type.String({ minLength: 1 }) })),
			writeSet: Type.Optional(Type.Array(Type.String())),
			evidenceRoots: Type.Optional(Type.Array(Type.String())),
		}),
		async execute(_toolCallId: string, params: any, signal: AbortSignal | undefined, _onUpdate: any, ctx: any, diagnostic: any, verifyRuntime?: (runtime: any, command?: any) => void, ordinaryRetryAgentDir?: string) {
			diagnostic.setStep("preparation");
			const agents = loadAgents(error => diagnostic.fail('preparation', error));
			const agent = agents.find((entry) => entry.name === params.agent);
			if (!agent) {
				const available = agents.map((entry) => entry.name).join(", ") || "none";
				return {
					content: [{ type: "text", text: `Unknown subagent: ${params.agent}. Available: ${available}` }],
					isError: true,
					details: { availableAgents: agents.map((entry) => entry.name) },
				};
			}

			// F4: Build per-call model/provider/thinkingLevel overrides.
			const modelOverride: SubagentOverride | undefined =
				params.model || params.provider || params.thinkingLevel || params.runtime
					? {
							runtime: params.runtime,
							model: params.model as string | undefined,
							provider: params.provider as string | undefined,
							thinkingLevel: params.thinkingLevel as string | undefined,
					  }
					: undefined;

			// F4: Resolve model inside try so local-model blocking errors
			// are caught by the structured error path (was outside, causing
			// unhandled promise rejections in the no-override path).
			let resolvedModel: ResolvedModelSelection;
			try {
				diagnostic.setStep("model-selection");
				resolvedModel = resolveModelSelection(agent, ctx, params.allowLocalModel, modelOverride);
			} catch (error: any) {
				diagnostic.fail("model-selection", error);
				// resolveModelSelection can throw for local-model blocking —
				// surface it through the same structured error path as runSubagent failures.
				try {
					pi.events.emit("subagent:exit", {
						agentName: params.agent,
						exitCode: 1,
						endTime: new Date().toISOString(),
						errorMessage: sanitizeWorkerText(error?.message ?? "unknown failure"),
						model: modelOverride?.model ?? agent.model ?? ctx.model?.id,
						provider: modelOverride?.provider ?? agent.provider ?? ctx.model?.provider,
					});
				} catch { /* events are best-effort */ }
				return {
					content: [{ type: "text", text: error?.message || `Subagent ${agent.name} failed` }],
					isError: true,
					details: { agent: agent.name, sourceFile: agent.sourceFile },
					metadata: { agent: agent.name, sourceFile: agent.sourceFile },
				};
			}

			// Emit subagent:spawn event for orchestration status panel
			try {
				pi.events.emit("subagent:spawn", {
					agentName: agent.name,
					task: "[WITHHELD]",
					model: resolvedModel.model ?? ctx.model?.id,
					provider: resolvedModel.provider ?? ctx.model?.provider,
					startTime: new Date().toISOString(),
				});
			} catch { /* events are best-effort; never break the main flow */ }

			let actualRuntimeFreshness: unknown;
			let processTree: unknown = 'unknown';
			let standardTestOperations: any;
			const retainStandardTests = (value: any) => {
				// Sanitize before either shared composition or tool-result IO. A
				// changed binding cannot be rescued by sanitized lookalike data.
				const safe = sanitizeWorkerValue(value);
				if (JSON.stringify(safe) !== JSON.stringify(value)) return;
				standardTestOperations = safe;
				standardAdapter?.(agent.name, _toolCallId, safe);
			};
			try {
				const scope = params.writeSet || params.evidenceRoots ? '\nBinding scope: ' + JSON.stringify({ cwd: params.cwd ?? ctx.cwd, writeSet: params.writeSet ?? [], evidenceRoots: params.evidenceRoots ?? [] }) + '\n' : '';
				const result = await runSubagent(agent, scope + params.task, params.cwd, ctx, signal, params.allowLocalModel, modelOverride, inventory => {
					processTree = inventory;
					pi.events.emit('subagent:ownership', inventory);
				}, runtime => { actualRuntimeFreshness = runtime; }, diagnostic,
					Array.isArray(params.writeSet) && params.writeSet.length && Array.isArray(params.evidenceRoots)
						? { cwd: params.cwd ?? ctx.cwd, writeSet: [...params.writeSet], evidenceRoots: [...params.evidenceRoots], helperCallId: _toolCallId }
						: undefined, retainStandardTests, verifyRuntime, testProgress => {
						_onUpdate?.({ content: [], details: { testProgress } });
					}, ordinaryRetryAgentDir);
				try {
					pi.events.emit("subagent:exit", {
						agentName: agent.name,
						exitCode: 0,
						endTime: new Date().toISOString(),
						model: resolvedModel.model ?? ctx.model?.id,
						provider: resolvedModel.provider ?? ctx.model?.provider,
					});
				} catch { /* events are best-effort */ }
				return {
					content: [{ type: "text", text: result }],
					details: {
						agent: agent.name,
						description: agent.description,
						processTree,
						standardTestOperations,
						runtimeFreshness: actualRuntimeFreshness,
						agencyLevel: agent.agencyLevel,
						model: resolvedModel.model ?? ctx.model?.id,
						provider: resolvedModel.provider ?? ctx.model?.provider,
						tools: agent.tools ?? [],
						sourceFile: agent.sourceFile,
					},
					metadata: {
						agent: agent.name,
						agencyLevel: agent.agencyLevel,
						model: resolvedModel.model ?? ctx.model?.id ?? "unknown",
						provider: resolvedModel.provider ?? ctx.model?.provider ?? "unknown",
						sourceFile: agent.sourceFile,
						resultLength: result.length,
						cwd: params.cwd ?? ctx.cwd,
					},
				};
			} catch (error: any) {
				diagnostic.fail(diagnostic.step, error);
				let observation = "";
				try { observation = diagnostic.failureSummary?.() ?? ""; } catch { /* Observation only. */ }
				const failureText = (error?.message || `Subagent ${agent.name} failed`) + (observation ? "\n" + observation : "");
				try {
					pi.events.emit("subagent:exit", {
						agentName: params.agent,
						exitCode: 1,
						endTime: new Date().toISOString(),
						errorMessage: sanitizeWorkerText(failureText),
						model: resolvedModel.model ?? ctx.model?.id,
						provider: resolvedModel.provider ?? ctx.model?.provider,
					});
				} catch { /* events are best-effort */ }
				return {
					content: [{ type: "text", text: failureText }],
					isError: true,
					details: { agent: agent.name, sourceFile: agent.sourceFile, processTree, standardTestOperations, runtimeFreshness: error?.runtimeFreshness ?? actualRuntimeFreshness },
				metadata: { agent: agent.name, sourceFile: agent.sourceFile },
				};
			}
		},
	});

	pi.registerCommand("subagents", {
		description: "Manage subagents: list, spawn, create",
		getArgumentCompletions: (prefix) => {
			const base = ["list", "spawn", "create"];
			if (!prefix || !prefix.includes(" ")) {
				return base.filter((item) => item.startsWith(prefix || "")).map((item) => ({ value: item, label: item }));
			}
			if (prefix.startsWith("spawn ")) {
				const remainder = prefix.slice(6);
				if (!remainder.includes(" ")) {
					return loadAgents()
						.filter((agent) => agent.name.startsWith(remainder))
						.map((agent) => ({ value: `spawn ${agent.name} `, label: `${agent.name} — ${agent.description}` }));
				}
			}
			return null;
		},
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			const agents = loadAgents();

			const showList = async () => {
				if (agents.length === 0) {
					ctx.ui.notify("No subagents found in ~/.pi/agent/agents", "info");
					return;
				}
				ctx.ui.notify(`Available subagents:\n\n${agents.map(formatAgent).join("\n\n")}`, "info");
			};

			const publishSlash = (text: string, code: string) => {
				const result = withFreshness({ content: [{ type: 'text', text }], details: { code } }, observeRuntime());
				pi.sendMessage({ customType: 'subagent-result', content: result.content, details: result.details, display: true });
			};
			const handleSpawn = async (agentName?: string, providedTask?: string, allowLocalModel = false) => {
				if (ctx.mode === "tui" || ctx.mode === "rpc") {
					publishSlash("Long helper work runs hidden. Use headless_coordinator({action:'launch', level:2, task,cwd,writeSet}).", 'FOREGROUND_LONG_WORK_REFUSED');
					return;
				}
				if (agentName && !agents.some(entry => entry.name === agentName)) {
					const result = await invoke("slash", { agent: agentName, task: providedTask || "", allowLocalModel }, undefined, undefined, ctx);
					pi.sendMessage({ customType: "subagent-result", content: result.content, details: result.details, display: true });
					return;
				}
				let agent = agentName ? agents.find((entry) => entry.name === agentName) : undefined;
				if (!agent) {
					const choice = await ctx.ui.select(
						"Choose a subagent",
						agents.map((entry) => `${entry.name} — ${entry.description}`),
					);
					if (!choice) { publishSlash('Subagent selection cancelled.', 'CANCELLED'); return; }
					const selectedName = choice.split(" — ")[0];
					agent = agents.find((entry) => entry.name === selectedName);
				}
				if (!agent) {
					publishSlash('Subagent not found.', 'UNKNOWN_AGENT');
					return;
				}
				const task = providedTask || (await ctx.ui.input(`Task for ${agent.name}`, "Describe the delegated task"));
				if (!task) { publishSlash('Subagent task cancelled.', 'CANCELLED'); return; }
				const result = await invoke("slash", { agent: agent.name, task, allowLocalModel }, undefined, undefined, ctx);
				pi.sendMessage({ customType: "subagent-result", content: result.content, details: result.details, display: true });
			};

			const handleCreate = async () => {
				const template =
					(await ctx.ui.select("Choose a starter template", ["Research", "Planner", "Reviewer", "Coder", "Blank"])) ||
					"Blank";
				const agencyChoice =
					(await ctx.ui.select("Choose agency level", [
						"read-only — inspect only, no writes",
						"research — read + bash, no writes",
						"write-enabled — can edit/write files",
					])) || "read-only — inspect only, no writes";
				const agencyLevel = agencyChoice.startsWith("research")
					? "research"
					: agencyChoice.startsWith("write-enabled")
						? "write-enabled"
						: "read-only";
				const seed = getTemplate(template);
				const name = await ctx.ui.input("Agent name", `e.g. ${template.toLowerCase()}-agent`);
				if (!name?.trim()) return;
				const description =
					(await ctx.ui.input("Agent description", seed.description)) || seed.description;
				const systemPrompt =
					(await ctx.ui.editor("Edit system prompt", seed.systemPrompt)) || seed.systemPrompt;
				const provider = await ctx.ui.input("Provider (blank = inherit current model at runtime)", "");
				const model = await ctx.ui.input("Model (blank = inherit current model at runtime)", "");
				const skillsText = await ctx.ui.input("Skills (comma-separated, optional)", seed.skills.join(", "));
				const skills = skillsText ? skillsText.split(",").map((v: string) => v.trim()).filter(Boolean) : [];
				const tools = [...agencyProfiles[agencyLevel as AgencyLevel].tools];
				if (isLocalModel(provider || undefined, model || undefined)) {
					const localOk = await ctx.ui.confirm(
						"Allow local model for this subagent?",
						"This agent is configured with a local/Ollama/Llama/Gemma model. It will be blocked by default unless you explicitly allow local models at runtime.",
					);
					if (!localOk) return;
				}
				const ok = await ctx.ui.confirm(
					`Create subagent ${name.trim()}?`,
					[
						`description: ${description}`,
						`agency: ${agencyLevel}`,
						`tools: ${tools.join(", ")}`,
						`provider/model: ${provider || "inherit"}/${model || "inherit"}`,
						`skills: ${skills.join(", ") || "none"}`,
					].join("\n"),
				);
				if (!ok) return;
				const saved = saveAgent({
					name: name.trim(),
					description,
					systemPrompt,
					provider: provider || undefined,
					model: model || undefined,
					tools,
					skills,
					agencyLevel: agencyLevel as AgencyLevel,
				});
				ctx.ui.notify(`Created subagent ${saved.agent.name}\nfile: ${saved.filePath}`, "info");
			};

			if (!trimmed) {
				const choice = await ctx.ui.select("Subagents", ["List", "Spawn", "Create"]);
				if (!choice) return;
				if (choice === "List") return await showList();
				if (choice === "Spawn") return await handleSpawn();
				if (choice === "Create") return await handleCreate();
				return;
			}

			if (trimmed === "list") return await showList();
			if (trimmed === "create") return await handleCreate();
			if (trimmed.startsWith("spawn")) {
				const rest = trimmed.slice(5).trim();
				const localPrefix = "--allow-local ";
				const allowLocalModel = rest.startsWith(localPrefix);
				const normalized = allowLocalModel ? rest.slice(localPrefix.length).trim() : rest;
				if (!normalized) return await handleSpawn(undefined, undefined, allowLocalModel);
				const firstSpace = normalized.indexOf(" ");
				if (firstSpace === -1) return await handleSpawn(normalized, undefined, allowLocalModel);
				const agentName = normalized.slice(0, firstSpace).trim();
				const task = normalized.slice(firstSpace + 1).trim();
				return await handleSpawn(agentName, task || undefined, allowLocalModel);
			}

			ctx.ui.notify("Usage:\n/subagents\n/subagents list\n/subagents spawn <agent> <task>\n/subagents spawn --allow-local <agent> <task>\n/subagents create", "info");
		},
	});
}
