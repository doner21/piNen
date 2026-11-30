/** Safe terminal facts. No provider prose, reasoning, errors or credentials. */
export type WorkerStopCategory = "stop" | "length" | "error" | "aborted" | "tool_use" | "unknown";
export interface WorkerTerminal {
  stopCategory: WorkerStopCategory;
  reportPresent: boolean;
  finalState: "reported" | "incomplete";
}
export class WorkerTerminalState {
  static isReported(value: unknown): value is WorkerTerminal {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const terminal = value as Partial<WorkerTerminal>;
    return Object.keys(terminal).length === 3 && terminal.stopCategory === "stop"
      && terminal.reportPresent === true && terminal.finalState === "reported";
  }
  private terminal: WorkerTerminal = { stopCategory: "unknown", reportPresent: false, finalState: "incomplete" };
  reset(): void { this.terminal = { stopCategory: "unknown", reportPresent: false, finalState: "incomplete" }; }
  observe(event: any): void {
    if (event?.type === "agent_start" || event?.type === "agent_end" && event.willRetry === true
      || event?.type === "message_start" && event.message?.role === "assistant") this.reset();
    if (event?.type !== "message_end" || event.message?.role !== "assistant") return;
    const reason = String(event.message.stopReason ?? event.stopReason ?? "").toLowerCase();
    const stopCategory: WorkerStopCategory = ["stop", "end_turn", "completed"].includes(reason) ? "stop"
      : ["length", "max_tokens", "context_length", "context_exhausted"].includes(reason) ? "length"
      : reason === "error" ? "error" : reason === "aborted" ? "aborted" : ["tool_use", "tooluse"].includes(reason) ? "tool_use" : "unknown";
    const content = event.message.content;
    const reportPresent = (typeof content === "string" ? content : Array.isArray(content)
      ? content.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("") : "").trim().length > 0;
    const failed = Boolean(event.message.errorMessage || event.errorMessage || event.message.error || event.error);
    this.terminal = { stopCategory, reportPresent, finalState: stopCategory === "stop" && reportPresent && !failed ? "reported" : "incomplete" };
  }
  current(): WorkerTerminal { return { ...this.terminal }; }
  incompleteReason(): string {
    return `INCOMPLETE: worker stop=${this.terminal.stopCategory}; final_report=${this.terminal.reportPresent ? "present" : "absent"}. Preserve settled work; no writer replay.`;
  }
}
export class IncompleteWorkerReportError extends Error {
  readonly info = { code: "incomplete_worker_report" as const, retryAllowed: false, retryEligible: false, retryAttempted: false, mutationAmbiguous: true };
  constructor(readonly terminal: WorkerTerminal) {
    super(`INCOMPLETE: worker stop=${terminal.stopCategory}; final_report=${terminal.reportPresent ? "present" : "absent"}. Preserve settled work; no writer replay.`);
    this.name = "IncompleteWorkerReportError";
  }
}
