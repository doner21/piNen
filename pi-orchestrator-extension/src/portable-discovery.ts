import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createRequire } from "node:module";
const { discover } = createRequire(import.meta.url)("./portable-discovery.cjs");
/** Explicitly loaded into ordinary hosts/helpers. Always use the portable path,
 * so missing optional rg/fd cannot trigger a failed subprocess or model change.
 * This bounded fallback does not claim identical ignore/glob/context semantics. */
export default function portableDiscovery(pi: ExtensionAPI): void {
  for (const name of ["grep", "find"] as const) pi.registerTool({
    name, label: name === "grep" ? "Portable Grep" : "Portable Find",
    description: "Bounded read-only Node filesystem discovery; no rg/fd required. Skips links, native, dependencies and private configuration. Glob supports *, ** and ?; output is limited; no .gitignore or context-line parity claim.",
    parameters: Type.Object({ pattern: Type.String(), path: Type.Optional(Type.String()),
      ...(name === "grep" ? { glob: Type.Optional(Type.String()), ignoreCase: Type.Optional(Type.Boolean()), literal: Type.Optional(Type.Boolean()) } : {}),
      limit: Type.Optional(Type.Number()),
    }),
    async execute(_id, params, _signal, _update, ctx) {
      const result = discover(ctx.cwd, params, name);
      return { content: [{ type: "text" as const, text: result.matches.join("\n") || "No matches." }], details: result };
    },
  });
}
