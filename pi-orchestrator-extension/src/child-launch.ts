import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire, findPackageJSON } from "node:module";
const sharedRequire = createRequire(import.meta.url);
const { childBinding, validateInstallation } = sharedRequire("../../agent/shared-login/runtime-binding.cjs");
const { selection } = sharedRequire("../../agent/shared-login/selector.cjs");
const { resolveRuntime } = sharedRequire("../../agent/extensions/lib/runtime-freshness.cjs");
const { bindPreparationInstallations } = sharedRequire("./preparation-installation-admission.cjs");

export interface ResolvedPiChildCommand {
  command: string;
  argsPrefix: string[];
  shell?: boolean;
  env?: NodeJS.ProcessEnv;
  launchRuntime: "node" | "electron-as-node" | "native" | "shell";
  runtimeFreshness?: Record<string, unknown>;
}

export interface ResolvePiChildCommandOptions {
  hostExecPath?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Same synchronous resolution boundary only; never retained across awaits. */
  observedRuntime?: Record<string, unknown>;
}

const JS_CLI_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);
const DEFAULT_FIRST_JSON_TIMEOUT_MS = 60_000;

/**
 * Top-level JSONL event types emitted by Pi `--mode json` print mode.
 * The first-valid-protocol-event watchdog must fail closed: arbitrary
 * well-formed JSON such as {"type":"noise"} is not evidence that a Pi
 * child reached protocol startup.
 */
export const PI_JSON_PROTOCOL_EVENT_TYPES = new Set([
  "session",
  "agent_start",
  "agent_end",
  "agent_settled",
  "turn_start",
  "turn_end",
  "message_start",
  "message_update",
  "message_end",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "queue_update",
  "compaction_start",
  "compaction_end",
  "entry_appended",
  "session_info_changed",
  "thinking_level_changed",
  "auto_retry_start",
  "auto_retry_end",
  "summarization_retry_scheduled",
  "summarization_retry_attempt_start",
  "summarization_retry_finished",
]);

export function isPiJsonProtocolEvent(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const eventType = (value as { type?: unknown }).type;
  return typeof eventType === "string" && PI_JSON_PROTOCOL_EVENT_TYPES.has(eventType);
}

export function resolvePiChildCommand(
  cliPath: string,
  envName = "PI_CLI_PATH",
  options: ResolvePiChildCommandOptions = {},
): ResolvedPiChildCommand {
  const env = options.env ?? process.env;
  const runtimeFreshness = options.observedRuntime ?? resolveRuntime({ cli: cliPath, env, sourceRoot: env.PI_RUNTIME_SOURCE_ROOT, reason: env.PI_RUNTIME_FREEZE_REASON });
  let sharedEnv: NodeJS.ProcessEnv | undefined;
  try { sharedEnv = childBinding(cliPath, env); }
  catch (error: any) { error.runtimeFreshness = runtimeFreshness; throw error; }
  return resolveBoundPiChildCommand(cliPath, envName, options, sharedEnv, runtimeFreshness);
}

/** Initial synchronous preparation only: bind the selected CLI and the actual
 * imported SDK together, without retaining admission across an await. */
export function resolvePiChildPreparationCommand(
  cliPath: string,
  envName = "PI_CLI_PATH",
  options: ResolvePiChildCommandOptions = {},
): ResolvedPiChildCommand {
  const env = options.env ?? process.env;
  const runtimeFreshness = options.observedRuntime ?? resolveRuntime({ cli: cliPath, env, sourceRoot: env.PI_RUNTIME_SOURCE_ROOT, reason: env.PI_RUNTIME_FREEZE_REASON });
  let sharedEnv: NodeJS.ProcessEnv;
  try {
    const manifest = findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url);
    if (!manifest) throw new Error("SHARED_LOGIN_RUNTIME_UNSUPPORTED: imported SDK installation is unknown.");
    sharedEnv = bindPreparationInstallations(cliPath, path.join(path.dirname(manifest), "dist/index.js"), env);
  } catch (error: any) { error.runtimeFreshness = runtimeFreshness; throw error; }
  return resolveBoundPiChildCommand(cliPath, envName, options, sharedEnv, runtimeFreshness);
}

function resolveBoundPiChildCommand(
  cliPath: string,
  envName: string,
  options: ResolvePiChildCommandOptions,
  sharedEnv: NodeJS.ProcessEnv | undefined,
  runtimeFreshness: Record<string, unknown>,
): ResolvedPiChildCommand {
  const platform = options.platform ?? process.platform;
  if (!existsSync(cliPath)) {
    throw new Error(`${envName} points to a missing Pi CLI path: ${cliPath}`);
  }
  const ext = path.extname(cliPath).toLowerCase();
  if (!JS_CLI_EXTENSIONS.has(ext)) {
    return {
      command: cliPath,
      argsPrefix: [],
      shell: shouldUseWindowsShell(cliPath, platform),
      launchRuntime: shouldUseWindowsShell(cliPath, platform) ? "shell" : "native",
      runtimeFreshness: { ...runtimeFreshness, executable: cliPath, launchRuntime: shouldUseWindowsShell(cliPath, platform) ? 'shell' : 'native' },
    };
  }
  const command = resolveAdmittedJavaScriptCliCommand(cliPath, sharedEnv ? { ...options, env: sharedEnv } : options);
  return { ...command, runtimeFreshness: { ...runtimeFreshness, executable: command.command, launchRuntime: command.launchRuntime }, ...(sharedEnv ? { env: { ...sharedEnv, ...command.env } } : {}) };
}

/** Unselected shell/native commands retain their legacy behavior. Selected
 * commands must identify a physical, reviewed JS installation, never PATH or
 * a shell shim whose eventual target cannot be bound. */
export function resolvePiCommandOverride(command: string, legacy: ResolvedPiChildCommand): ResolvedPiChildCommand {
  const runtimeFreshness = resolveRuntime({ cli: command, sourceRoot: process.env.PI_RUNTIME_SOURCE_ROOT, reason: process.env.PI_RUNTIME_FREEZE_REASON });
  let sharedEnv: NodeJS.ProcessEnv | undefined;
  try { sharedEnv = childBinding(command); }
  catch (error: any) { error.runtimeFreshness = runtimeFreshness; throw error; }
  if (!sharedEnv) return { ...legacy, runtimeFreshness: { ...runtimeFreshness, executable: legacy.command, launchRuntime: legacy.launchRuntime } };
  const resolved = resolveAdmittedJavaScriptCliCommand(command, { env: sharedEnv });
  return { ...resolved, runtimeFreshness: { ...runtimeFreshness, executable: resolved.command, launchRuntime: resolved.launchRuntime }, env: { ...sharedEnv, ...resolved.env } };
}

/** Called synchronously inside the existing native beforeCreate fence, after
 * every asynchronous preparation boundary and immediately before dispatch. */
export function admitSharedPreparationRuntime(command: Pick<ResolvedPiChildCommand, "command" | "argsPrefix" | "env">): void {
  if (!command.env?.PI_SHARED_LOGIN_DIR) throw new Error("SHARED_LOGIN_SELECTION_REQUIRED: ordinary worker preparation requires the published shared binding; private-login fallback is not admitted.");
  // The command was synchronously resolved/bound by the caller immediately
  // before this operation. Do not hash that same installation twice.
  if (command.env?.PI_SHARED_LOGIN_DIR) {
    const manifest = findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url);
    if (!manifest) throw new Error("SHARED_LOGIN_RUNTIME_UNSUPPORTED: imported SDK installation is unknown.");
    validateInstallation(path.join(path.dirname(manifest), "dist/index.js"), { kind: "sdk" });
    if (selection() !== command.env.PI_SHARED_LOGIN_DIR) throw new Error("SHARED_LOGIN_CONFLICT: preparation identity changed.");
    // Bind the HOST's subsequently created credential adapters too. A changed
    // durable publication now conflicts before any capability/credential read.
    process.env.PI_SHARED_LOGIN_DIR = command.env.PI_SHARED_LOGIN_DIR;
  }
}
export function revalidatePiChildCommand(command: Pick<ResolvedPiChildCommand, "command" | "argsPrefix" | "env" | "runtimeFreshness">, resolveCurrent?: () => Pick<ResolvedPiChildCommand, "command" | "argsPrefix" | "env" | "runtimeFreshness">): void {
  const current = resolveCurrent?.() ?? (command.runtimeFreshness ? resolvePiChildCommand(command.argsPrefix[0] ?? command.command, 'bound public runtime', { env: command.env ?? process.env }) : undefined);
  if (command.runtimeFreshness && JSON.stringify({ ...command.runtimeFreshness, observedAt: null }) !== JSON.stringify({ ...current?.runtimeFreshness, observedAt: null })) {
    throw Object.assign(new Error('RUNTIME_SELECTION_CHANGED: public executable/source changed during admission; no fallback.'), { runtimeFreshness: current?.runtimeFreshness ?? command.runtimeFreshness });
  }
  const bound = current ? current.env : childBinding(command.argsPrefix[0] ?? command.command);
  if (bound?.PI_SHARED_LOGIN_DIR !== command.env?.PI_SHARED_LOGIN_DIR
    || ((bound?.PI_SHARED_LOGIN_DIR || command.env?.PI_SHARED_LOGIN_DIR) && current
      && (current.command !== command.command || JSON.stringify(current.argsPrefix) !== JSON.stringify(command.argsPrefix)))) {
    throw new Error("SHARED_LOGIN_CONFLICT: launch identity changed during preparation.");
  }
}

export function resolveJavaScriptCliCommand(
  cliPath: string,
  options: ResolvePiChildCommandOptions = {},
): ResolvedPiChildCommand {
  const env = options.env ?? process.env;
  const runtimeFreshness = resolveRuntime({ cli: cliPath, env, sourceRoot: env.PI_RUNTIME_SOURCE_ROOT, reason: env.PI_RUNTIME_FREEZE_REASON });
  let sharedEnv: NodeJS.ProcessEnv | undefined;
  try { sharedEnv = childBinding(cliPath, options.env ?? process.env); }
  catch (error: any) { error.runtimeFreshness = runtimeFreshness; throw error; }
  const command = resolveAdmittedJavaScriptCliCommand(cliPath, sharedEnv ? { ...options, env: sharedEnv } : options);
  return { ...command, runtimeFreshness: { ...runtimeFreshness, executable: command.command, launchRuntime: command.launchRuntime }, ...(sharedEnv ? { env: { ...sharedEnv, ...command.env } } : {}) };
}

function resolveAdmittedJavaScriptCliCommand(
  cliPath: string,
  options: ResolvePiChildCommandOptions,
): ResolvedPiChildCommand {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const hostExecPath = options.hostExecPath ?? process.execPath;

  const explicitNode = resolveExplicitNodePath(env);
  if (explicitNode) return { command: explicitNode, argsPrefix: [cliPath], launchRuntime: "node" };

  if (isNodeExecutable(hostExecPath) && !isElectronExecutable(hostExecPath)) {
    return { command: hostExecPath, argsPrefix: [cliPath], launchRuntime: "node" };
  }

  const pathNode = resolveNodeFromPath(env, platform);
  if (pathNode) return { command: pathNode, argsPrefix: [cliPath], launchRuntime: "node" };

  if (isElectronExecutable(hostExecPath)) {
    return {
      command: hostExecPath,
      argsPrefix: [cliPath],
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      launchRuntime: "electron-as-node",
    };
  }

  throw new Error(
    `Cannot launch JavaScript Pi CLI under a Node-compatible runtime. ` +
      `Host executable is '${path.basename(hostExecPath)}'; set PI_NODE_PATH to node.exe or use a native Pi CLI command.`,
  );
}

export function isElectronExecutable(execPath: string | undefined): boolean {
  const base = path.basename(execPath || "").toLowerCase();
  return base === "electron.exe" || base === "electron";
}

export function isNodeExecutable(execPath: string | undefined): boolean {
  const base = path.basename(execPath || "").toLowerCase();
  return base === "node.exe" || base === "node";
}

export function shouldUseWindowsShell(command: string, platform: NodeJS.Platform = process.platform): boolean | undefined {
  if (platform !== "win32") return undefined;
  return /\.(cmd|bat)(?:$|\s)/i.test(command) ? true : undefined;
}

export function getPiChildFirstJsonTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PI_CHILD_FIRST_JSON_TIMEOUT_MS;
  if (!raw) return DEFAULT_FIRST_JSON_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_FIRST_JSON_TIMEOUT_MS;
  return Math.max(250, Math.min(10 * 60_000, Math.trunc(parsed)));
}

export function killOwnedProcessTree(pid: number | undefined, reason = "pi-child-cleanup"): void {
  if (!pid || pid <= 0) return;
  try {
    if (process.platform === "win32") {
      const killer = spawn("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
        detached: true,
      });
      killer.unref?.();
      return;
    }
    try { process.kill(pid, "SIGTERM"); } catch {}
    const pkill = spawn("pkill", ["-TERM", "-P", String(pid)], { stdio: "ignore", detached: true, windowsHide: true });
    pkill.unref?.();
    setTimeout(() => {
      try { process.kill(pid, "SIGKILL"); } catch {}
      try {
        const pkillHard = spawn("pkill", ["-KILL", "-P", String(pid)], { stdio: "ignore", detached: true, windowsHide: true });
        pkillHard.unref?.();
      } catch {}
    }, 1500).unref?.();
  } catch {
    try { process.kill(pid, "SIGKILL"); } catch {}
  }
}

function resolveExplicitNodePath(env: NodeJS.ProcessEnv): string | null {
  const explicit = env.PI_NODE_PATH?.trim();
  if (explicit && existsSync(explicit) && isNodeExecutable(explicit)) return explicit;
  // childBinding already admitted shared selection. Invalid explicit selection
  // cannot be silently replaced by the otherwise usable host/PATH/Electron.
  if (env.PI_SHARED_LOGIN_DIR && env.PI_NODE_PATH !== undefined) {
    throw new Error("SHARED_LOGIN_RUNTIME_UNSUPPORTED: explicit PI_NODE_PATH must name an existing Node executable.");
  }
  return null;
}

function resolveNodeFromPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const pathValue = env.PATH ?? env.Path ?? env.path ?? "";
  const names = platform === "win32" ? ["node.exe", "node.cmd", "node.bat"] : ["node"];
  for (const dir of pathValue.split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate) && isNodeExecutable(candidate)) return candidate;
    }
  }
  if (platform === "win32") {
    const candidates = [
      path.join(env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
      path.join(env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "nodejs", "node.exe"),
      path.join(os.homedir(), "AppData", "Roaming", "npm", "node.exe"),
    ];
    return candidates.find((candidate) => existsSync(candidate) && isNodeExecutable(candidate)) ?? null;
  }
  return null;
}
