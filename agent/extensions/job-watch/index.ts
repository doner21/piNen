import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import runtime from "./runtime.cjs";

const timeoutMinutes = Type.Number({ minimum: 1 / 60, maximum: 1440, description: "Required timeout in minutes; fractions allowed (minimum 1 second)." });
const path = Type.String({ minLength: 1, maxLength: 1024, description: "Local path, absolute or relative to the Pi session cwd." });
const startParams = Type.Object({
  command: Type.String({ minLength: 1, maxLength: 4096, description: "Owner-authorized shell command. Do not include secrets in tool arguments." }),
  cwd: path,
  label: Type.String({ minLength: 1, maxLength: 96, description: "Short non-secret identifying label." }),
  timeoutMinutes,
}, { additionalProperties: false });

// Keep an object at the root for tool providers. The runtime enforces the XOR
// and rejects any extra fields, independently of provider schema validation.
const conditionParams = Type.Object({
  timeoutMinutes,
  jobId: Type.Optional(Type.String({ description: "Owned Job Watch jobId; use for a terminal receipt with exit status." })),
  pid: Type.Optional(Type.Integer({ minimum: 1, maximum: 0x7fffffff, description: "Observe PID disappearance only; does not stop or own it." })),
  file: Type.Optional(Type.Object({
    path,
    state: Type.Union([Type.Literal("appears"), Type.Literal("stable")]),
    stableSeconds: Type.Optional(Type.Number({ minimum: 0.5, maximum: 600, description: "Only for stable; defaults to 2 seconds." })),
  }, { additionalProperties: false })),
  log: Type.Optional(Type.Object({
    path,
    pattern: Type.String({ minLength: 1, maxLength: 256, description: "Regex tested against the last 16 KiB of the log." }),
    flags: Type.Optional(Type.String({ pattern: "^[imsu]{0,4}$" })),
  }, { additionalProperties: false })),
}, { additionalProperties: false });

const result = ({ short, details }: { short: string; details: unknown }) => ({
  content: [{ type: "text" as const, text: short }],
  details,
});

export default function jobWatch(pi: ExtensionAPI) {
  const jobs = runtime.createRuntime({
    send: pi.sendMessage.bind(pi),
    warn: (ctx: ExtensionContext, message: string) => {
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
    },
  });

  pi.on("session_start", (_event, ctx) => { jobs.attach(ctx); });
  pi.on("session_shutdown", () => { jobs.stop(); });
  pi.on("message_end", (_event, ctx) => { jobs.wake(ctx); });
  pi.on("agent_settled", (_event, ctx) => { jobs.wake(ctx); });

  pi.registerTool({
    name: "start_job", label: "Start Job",
    description: "Start an authorized hidden shell job under an independent supervisor. Does not register an alert. Prefer jobId for its terminal receipt. Only the owned shell is subject to the job deadline, not its descendants.",
    parameters: startParams,
    async execute(_id, args, signal, _update, ctx) { return result(await jobs.start(ctx, args, signal)); },
  });
  pi.registerTool({
    name: "watch_job", label: "Watch Job",
    description: "Register a background completion/timeout alert in this persistent Pi session. Supply exactly one of jobId, pid, file, or log and a timeout. Interactive delivery can start a follow-up turn. Use wait_for in an ephemeral session.",
    parameters: conditionParams,
    async execute(_id, args, signal, _update, ctx) { return result(jobs.watch(ctx, args, signal)); },
  });
  pi.registerTool({
    name: "wait_for", label: "Wait For",
    description: "Block this tool until exactly one jobId, pid, file, or log condition matches or the required timeout expires. Works headless, does not schedule an alert, and never stops jobs.",
    parameters: conditionParams,
    async execute(_id, args, signal, _update, ctx) { return result(await jobs.wait(ctx, args, signal)); },
  });
}
