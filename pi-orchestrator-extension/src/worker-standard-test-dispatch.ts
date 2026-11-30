import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ownsForbiddenBashTimeoutArgument } from "./worker-execution-constraints.ts";
const require = createRequire(import.meta.url);
const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const bootstrap = require("../../agent/skills/headless-orchestration/scripts/node-test-bootstrap.cjs");
export const STANDARD_TEST_BINDING_FLAG = "standard-helper-test-binding";
export interface StandardTestBinding {
  cwd: string; writeSet: string[]; evidenceRoots: string[];
  sourceRoot: string; role: string; helperCallId: string;
}
export function parseStandardTestCommand(command: string): string | undefined {
  if (!command.trimStart().startsWith("pi-test-node-file")) return undefined;
  const prefix = "pi-test-node-file ";
  if (!command.startsWith(prefix) || command.length > 4096) throw Error("RESERVED_COMMAND_FORM");
  const json = command.slice(prefix.length);
  // One literal key/string; no duplicate keys, shell suffix or overrides.
  if (!/^\{\s*"test"\s*:\s*"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*\}$/.test(json)) throw Error("RESERVED_COMMAND_JSON");
  const test = JSON.parse(json).test;
  if (/[`\r\n]|\$[({]|%[^%]+%/.test(test)) throw Error("RESERVED_SUBSTITUTION");
  return test;
}
// Compose into the producer's existing bash tool, never register another bash
// replacement. Undefined alone delegates to the unchanged ordinary operation.
export function createStandardTestDispatch(pi: ExtensionAPI) {
  pi.registerFlag(STANDARD_TEST_BINDING_FLAG, { type: "string", description: "Producer-owned nonsecret standard test scope" });
  let binding: StandardTestBinding | undefined;
  const admittedBinding = () => {
    if (!binding) {
      const value = JSON.parse(String(pi.getFlag(STANDARD_TEST_BINDING_FLAG)));
      const admitted = bootstrap.validateBinding(value);
      if (admitted.sourceRoot !== sourceRoot) throw Error("SOURCE_BINDING");
      binding = admitted;
    }
    return binding!;
  };
  return async (id: string, params: { command: string; timeout?: number | null }, signal: AbortSignal | undefined,
    onUpdate: ((result: any) => void) | undefined, ctx: { cwd: string }) => {
    const test = parseStandardTestCommand(params.command);
    if (test === undefined) return undefined;
    if (ownsForbiddenBashTimeoutArgument(params)) throw Error("NO_FORCE_KILL_CONSTRAINT");
    let b: StandardTestBinding;
    try { b = admittedBinding(); } catch { throw Error("STANDARD_TEST_BINDING_REFUSED"); }
    if (bootstrap.physical(ctx.cwd, "dir") !== b.cwd) throw Error("WORKSPACE_BINDING");
    if (signal?.aborted) throw Error("STANDARD_TEST_NOT_STARTED");
    // The existing checked bootstrap owns all effects/facts and natural drain.
    const reference = await bootstrap.run(b, test, id, (testProgress: unknown) => {
      onUpdate?.({ content: [], details: { testProgress } });
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(reference) }], details: reference };
  };
}
