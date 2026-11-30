import { createBashToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import path from "node:path";
import { createStandardTestDispatch, STANDARD_TEST_BINDING_FLAG, type StandardTestBinding } from "./worker-standard-test-dispatch.ts";
export { STANDARD_TEST_BINDING_FLAG, parseStandardTestCommand, type StandardTestBinding } from "./worker-standard-test-dispatch.ts";
// L2's existing producer/CLI contract is unchanged. L3 composes the dispatcher
// into its monitor instead of loading this replacement.
export function standardHelperToolingArguments(binding: StandardTestBinding): string[] {
  return ["--extension", path.join(binding.sourceRoot, "pi-orchestrator-extension/src/worker-test-tooling.ts"),
    "--" + STANDARD_TEST_BINDING_FLAG, JSON.stringify(binding)];
}
export function registerStandardHelperTestTooling(pi: ExtensionAPI): void {
  const dispatch = createStandardTestDispatch(pi);
  const ordinary = createBashToolDefinition(process.cwd());
  pi.registerTool({ ...ordinary,
    async execute(id, params, signal, onUpdate, ctx) {
      const reserved = await dispatch(id, params, signal, onUpdate, ctx);
      if (reserved !== undefined) return reserved;
      return createBashToolDefinition(ctx.cwd).execute(id, params, signal, onUpdate, ctx);
    },
  });
}
export default function standardHelperTestTooling(pi: ExtensionAPI): void {
  registerStandardHelperTestTooling(pi);
}
