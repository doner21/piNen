/** Creation-bound native adapter. The lifecycle handle precedes every effect;
 * acquisition failure never transfers observer/transport responsibility. */
import type { SpawnOptions, ChildProcess } from "node:child_process";
import { spawnObserver } from "./observer-launch-inputs.cjs";
import { EventEmitter } from "node:events";
import { AsyncResource } from "node:async_hooks";
import { PassThrough } from "node:stream";
import { createServer, type Socket } from "node:net";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { NativeJobTracker } from "./process-generation";
interface Recorder { readonly launchId: string; readonly file?: string; attachOwnership(tracker: NativeJobTracker): void; observerAcquiring?(): void }
export type OwnedWorker = ChildProcess & { ownership: NativeJobTracker & { ended: Promise<void>; activate(): void } };
const activations = new WeakMap<ChildProcess, () => void>();
export function activateOwnedWorker(child: ChildProcess): void {
  const activate = activations.get(child); if (!activate) throw new Error("UNKNOWN_OWNED_WORKER"); activate();
}
export interface MonitorStartup {
  readonly acquisition: "pending" | "validation" | "source-selection" | "listen" | "observer-spawn" | "observer-returned";
  readonly validation: "UNKNOWN" | "unsupported-platform" | "unsupported-launch" | "invalid-argument";
  readonly acceptedConnection: boolean; readonly acceptedHello: boolean;
  readonly reason: "UNKNOWN" | "local-refusal" | "invalid-json" | "invalid-hello" | "handshake-processing-failed" | "pipe-error" | "incomplete-hello" | "closed-before-connection" | "closed-before-hello" | "observer-error" | "transport-error";
  readonly exitObserved: boolean; readonly exitCode: number | null; readonly signal: string | null;
}
export interface OwnedWorkerHandle {
  worker: OwnedWorker; started: Promise<OwnedWorker>; ended: Promise<void>;
  /** Adapter-owned facts only; a fresh immutable view, never closure authority. */
  monitorSnapshot(): Readonly<MonitorStartup>;
  /** Idempotent preconfiguration decision, NOT a completion/cancellation receipt. */
  refuseCreation(): "accepted" | "too-late";
}
export function prepareOwnedWorker(command: string, args: readonly string[], options: SpawnOptions, recorder: Recorder, beforeCreate: (release: () => void) => void, nativeAcquisitionFixture = false): OwnedWorkerHandle {
  const worker = new EventEmitter() as OwnedWorker;
  const stdout = new PassThrough(), stderr = new PassThrough(), input = new PassThrough(); worker.stdout = stdout; worker.stderr = stderr; worker.stdin = input;
  let resolveStart!: (child: OwnedWorker) => void, rejectStart!: (error: unknown) => void, finish!: () => void;
  const started = new Promise<OwnedWorker>((resolve, reject) => { resolveStart = resolve; rejectStart = reject; });
  const ended = new Promise<void>(resolve => { finish = resolve; }); void started.catch(() => {});
  let activated = false, rootClosed = false, exitCode: number | null = null, sentExit = false, sentClose = false;
  let stdoutEnded = false, stderrEnded = false, inputSettled = false, observationFinished = false;
  let observerProcessEnded = false, observerOk = false, channelEnded = false;
  let acquisition: MonitorStartup["acquisition"] = "pending", validation: MonitorStartup["validation"] = "UNKNOWN";
  let acceptedConnection = false, acceptedHello = false, monitorReason: MonitorStartup["reason"] = "UNKNOWN";
  let monitorExitCode: number | null = null, monitorSignal: string | null = null;
  const noteMonitorReason = (reason: MonitorStartup["reason"]) => {
    // A local refusal request must not hide a later actual handshake/close fact.
    if (monitorReason === "UNKNOWN" || monitorReason === "local-refusal" && reason !== "local-refusal") monitorReason = reason;
  };
  const monitorSnapshot = (): Readonly<MonitorStartup> => Object.freeze({ acquisition, validation, acceptedConnection, acceptedHello,
    reason: monitorReason, exitObserved: observerProcessEnded, exitCode: monitorExitCode, signal: monitorSignal });
  let channel: Socket | undefined, tracker: NativeJobTracker | undefined;
  let failureReason = "no_worker_identity", dispatchFailure: unknown, configurationReleased = false;
  Object.defineProperties(worker, { exitCode: { get: () => rootClosed ? exitCode : null }, signalCode: { value: null }, killed: { value: false } });
  worker.kill = () => { throw new Error("OBSERVATION_ONLY_WORKER_NO_PROCESS_CONTROL"); };
  const maybeClose = () => {
    if (activated && rootClosed && worker.pid && !sentExit) { sentExit = true; queueMicrotask(() => worker.emit("exit", exitCode, null)); }
    if (activated && observationFinished && stdoutEnded && stderrEnded && inputSettled && !sentClose) {
      sentClose = true; queueMicrotask(() => { worker.emit("close", exitCode, null); finish(); });
    }
  };
  stdout.once("end", () => { stdoutEnded = true; maybeClose(); }); stderr.once("end", () => { stderrEnded = true; maybeClose(); });
  const activate = () => { activated = true; maybeClose(); }; activations.set(worker, activate);
  const fail = (reason: string) => { failureReason = reason; tracker?.fail(reason); };
  let creationDecision: "pending" | "refused" | "released" = "pending";
  const refuseCreation = (): "accepted" | "too-late" => {
    if (creationDecision === "released") return "too-late";
    if (creationDecision === "refused") return "accepted";
    creationDecision = "refused";
    noteMonitorReason("local-refusal");
    dispatchFailure ??= new Error("NATIVE_PRECREATION_REFUSED");
    // A connecting observer still needs its listener. Only refuse an accepted
    // channel; retain all observation/drain joins until real resource closure.
    channel?.end();
    return "accepted";
  };
  const creationRefused = () => creationDecision === "refused";
  // Yield once so the returned handle can refuse local setup before native IO.
  void acquire().catch(error => {
    dispatchFailure = error; rejectStart(error); observationFinished = true; inputSettled = true;
    stdout.end(); stderr.end(); maybeClose();
  });
  return { worker, started, ended, refuseCreation, monitorSnapshot };
  async function acquire(): Promise<void> {
    await Promise.resolve();
    if (creationRefused()) throw dispatchFailure;
    // Fixed public validation categories only; never parse arbitrary rejection prose.
    acquisition = "validation";
    const validationError = (code: string, category: MonitorStartup["validation"]) => {
      validation = category;
      return Object.assign(new Error(`NATIVE_${code}`), { code });
    };
    if (process.platform !== "win32") throw validationError("OWNERSHIP_UNSUPPORTED_PLATFORM", "unsupported-platform");
    if (!path.isAbsolute(command) || options.shell || options.detached || options.windowsVerbatimArguments
      || !Array.isArray(options.stdio) || options.stdio.length !== 3 || !["pipe", "ignore"].includes(String(options.stdio[0]))
      || options.stdio[1] !== "pipe" || options.stdio[2] !== "pipe") throw validationError("OWNERSHIP_UNSUPPORTED_LAUNCH", "unsupported-launch");
    const env = Object.fromEntries(Object.entries(options.env ?? process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    if ([command, ...args, ...Object.keys(env), ...Object.values(env)].some(value => typeof value !== "string" || value.includes("\0"))
      || Object.keys(env).some(name => !name || name.includes("="))) throw validationError("OWNERSHIP_INVALID_ARGUMENT", "invalid-argument");
    const beforeCreateInScope = AsyncResource.bind(beforeCreate);
    const attemptId = recorder.launchId, token = randomUUID(), pipeName = `pi-worker-job-${attemptId}`;
    acquisition = "source-selection";
    const nativeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../native");
    const sourceHash = createHash("sha256").update(readFileSync(path.join(nativeRoot, "windows-job-observer.cs"))).digest("hex");
    acquisition = "listen";
    const server = createServer();
    try { await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(`\\\\.\\pipe\\${pipeName}`, resolve); }); }
    catch (error) { if (server.listening) server.close(); throw error; }
    // No observer exists yet. Release the actual listener before settling the
    // no-observer failure path, including refusal received while listen awaited.
    if (creationRefused()) {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      throw dispatchFailure;
    }
    let helper: ChildProcess;
    acquisition = "observer-spawn";
    try {
      helper = spawnObserver(nativeRoot, sourceHash, nativeAcquisitionFixture, pipeName, token, { cwd: options.cwd, env });
    } catch (error) { server.close(); throw error; }
    acquisition = "observer-returned";
    if (helper.pid) {
      try { recorder.observerAcquiring?.(); }
      catch (error) { dispatchFailure = error; }
    }
    const finishObservation = () => {
      if (observationFinished || !observerProcessEnded || channel && !channelEnded) return;
      observationFinished = true;
      try { tracker?.observerClosed(observerOk); } catch (error) { dispatchFailure ??= error; }
      if (!rootClosed && worker.pid) { fail("native_root_completion_unproven"); rootClosed = true; exitCode = null; }
      if (!worker.pid) rejectStart(dispatchFailure ?? new Error(`NATIVE_OWNERSHIP_REFUSED:${failureReason}`));
      if (server.listening) server.close(); maybeClose();
    };
    server.on("connection", socket => {
      if (channel) { socket.end(); return; }
      acceptedConnection = true;
      channel = socket; server.close(); let text = "", hello = false;
      socket.setEncoding("utf8");
      socket.on("data", chunk => {
        text += chunk; let index: number;
        while ((index = text.indexOf("\n")) >= 0) {
          const line = text.slice(0, index); text = text.slice(index + 1);
          try {
            let message;
            try { message = JSON.parse(line); }
            catch (error) { if (!hello) noteMonitorReason("invalid-json"); throw error; }
            if (!hello) {
              if (!message || message.type !== "hello" || message.token !== token || message.observer?.pid !== helper.pid) {
                noteMonitorReason("invalid-hello"); throw new Error("INVALID_NATIVE_HELLO");
              }
              hello = true; acceptedHello = true;
              tracker = new NativeJobTracker({ launchId: attemptId, phaseId: recorder.file ?? `in_memory:${attemptId}` }, attemptId, message.observer);
              worker.ownership = Object.assign(tracker, { ended, activate });
              try { recorder.attachOwnership(tracker); }
              catch (error) { dispatchFailure ??= error; refuseCreation(); continue; }
              if (dispatchFailure !== undefined || creationDecision === "refused") { refuseCreation(); socket.end(); continue; }
              try {
                beforeCreateInScope(() => {
                  // Saved callbacks cannot reopen a refused gate.
                  if (creationDecision === "refused") return;
                  if (creationDecision === "released") throw new Error("DUPLICATE_NATIVE_CONFIGURATION");
                  creationDecision = "released";
                  configurationReleased = true;
                  socket.write(JSON.stringify({ token, command, args, cwd: String(options.cwd ?? process.cwd()), env }) + "\n");
                });
              } catch (error) { dispatchFailure ??= error; refuseCreation(); }
            } else if (message.type === "started" && !worker.pid && configurationReleased) {
              tracker!.started(message.root);
              const current = tracker!.current();
              if (!current.rootPid) throw new Error("INVALID_NATIVE_ROOT");
              Object.defineProperty(worker, "pid", { value: current.rootPid, enumerable: true }); resolveStart(worker);
              if (options.stdio![0] === "ignore") helper.stdin!.end();
            } else if (message.type === "sample") {
              if (!worker.pid) tracker!.fail("native_start_acknowledgement_missing");
              tracker!.observe(message);
              if (worker.pid && message.rootClosed === true && Number.isSafeInteger(message.exitCode) && message.exitCode >= 0 && message.exitCode <= 0xFFFFFFFF) {
                // The tracker retains every later contradiction. Do not
                // replace the actual first root completion used by exit/close.
                if (!rootClosed) { rootClosed = true; exitCode = message.exitCode; }
                maybeClose();
              }
            } else if (message.type === "failure") fail(message.reason === "creation_failed" ? "creation_failed" : "native_accounting_failed");
            else throw new Error("INVALID_NATIVE_FRAME");
          } catch (error) {
            if (!configurationReleased) noteMonitorReason("handshake-processing-failed");
            dispatchFailure ??= error; fail("invalid_native_protocol");
            // After binding, keep collecting every later frame and worker byte.
            if (!configurationReleased) refuseCreation();
          }
        }
      });
      socket.on("error", () => { noteMonitorReason("pipe-error"); fail("native_pipe_error"); });
      socket.on("end", () => { if (!acceptedHello) noteMonitorReason("incomplete-hello"); if (text.length || worker.pid && !tracker?.current().nativeJob?.empty) fail("native_pipe_incomplete"); socket.end(); });
      socket.on("close", () => { if (!acceptedHello) noteMonitorReason("closed-before-hello"); channelEnded = true; finishObservation(); });
      if (creationRefused()) socket.end();
    });
    helper.once("error", error => { noteMonitorReason("observer-error"); dispatchFailure ??= error; fail("native_helper_unavailable"); if (server.listening) server.close(); });
    helper.once("close", (code, signal) => {
      observerProcessEnded = true; observerOk = code === 0 && signal === null;
      monitorExitCode = Number.isSafeInteger(code) && code! >= 0 && code! <= 0xFFFFFFFF ? code : null;
      monitorSignal = signal === null ? null : typeof signal === "string" && /^(?:SIGABRT|SIGALRM|SIGBREAK|SIGBUS|SIGCHLD|SIGCONT|SIGFPE|SIGHUP|SIGILL|SIGINT|SIGKILL|SIGPIPE|SIGQUIT|SIGSEGV|SIGSTOP|SIGTERM|SIGTRAP|SIGTSTP|SIGTTIN|SIGTTOU|SIGUSR1|SIGUSR2|SIGWINCH)$/.test(signal) ? signal : "UNKNOWN";
      if (!acceptedConnection) noteMonitorReason("closed-before-connection");
      else if (!acceptedHello) noteMonitorReason("closed-before-hello");
      // Actual helper/stdio close, not root exit: flush every retained byte even
      // after a pipe error omitted EOF. Integrity refusal remains sticky.
      if (!stdout.writableEnded) {
        helper.stdout?.unpipe(stdout);
        const bytes = helper.stdout?.readableLength ?? 0;
        if (bytes) { const retained = helper.stdout!.read(bytes); if (retained) stdout.write(retained); }
        stdout.end();
      }
      if (!stderr.writableEnded) {
        helper.stderr?.unpipe(stderr);
        const bytes = helper.stderr?.readableLength ?? 0;
        if (bytes) { const retained = helper.stderr!.read(bytes); if (retained) stderr.write(retained); }
        stderr.end();
      }
      if (!helper.stdin) inputSettled = true;
      finishObservation();
    });
    const transportError = (error: Error): void => {
      noteMonitorReason("transport-error");
      dispatchFailure ??= error;
      if (!configurationReleased) { refuseCreation(); rejectStart(error); }
      if (worker.listenerCount("error")) worker.emit("error", error);
    };
    helper.stdout?.on("error", transportError); helper.stderr?.on("error", transportError);
    helper.stdin?.on("error", error => {
      if (options.stdio![0] !== "pipe") return;
      noteMonitorReason("transport-error");
      dispatchFailure ??= error;
      if (!configurationReleased) { refuseCreation(); rejectStart(error); }
      else if (worker.listenerCount("error")) worker.emit("error", error);
    });
    helper.stdin?.once("finish", () => { inputSettled = true; maybeClose(); });
    helper.stdin?.once("close", () => {
      if (configurationReleased && options.stdio![0] === "pipe" && !helper.stdin?.writableFinished) transportError(new Error("NATIVE_PROMPT_TRANSPORT_INCOMPLETE"));
      inputSettled = true; maybeClose();
    });
    try {
      if (!helper.stdout || !helper.stderr || !helper.stdin) throw new Error("NATIVE_TRANSPORT_UNAVAILABLE");
      helper.stdout.pipe(stdout); helper.stderr.pipe(stderr); input.pipe(helper.stdin);
    } catch (error) {
      transportError(error instanceof Error ? error : new Error(String(error)));
      // No configuration can be released after acquisition failure. Keep this
      // already launched observer and its available channels draining naturally.
      helper.stdout?.resume(); helper.stderr?.resume();
    }
  }
}
