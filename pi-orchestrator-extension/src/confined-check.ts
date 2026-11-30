import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, createHmac, randomBytes } from "node:crypto";

// This is a finite host primitive, NOT a shell grammar, sandbox or product-code
// runner. Its reserved command is intercepted before native bash execution.
export const CONFINED_CHECK_PREFIX = "pi-host-check ";
export const CONFINED_CHECK_INSTRUCTIONS = 'Optional host-confined bash check: pi-host-check {"operation":"json-sha256","inputs":["<canonical absolute JSON file>"],"output":"summary.json"}. Inputs must be declared regular files (at most 16, 1 MiB each); output is optional and newly created only in host-owned external scratch. No shell, imports, scripts or product code execute. Unsupported/ordinary bash remains available but is never transport-replacement-safe. Omit timeout. A replacement is never permission to rerun mutating work.';
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const within = (root: string, value: string) => {
  const rel = path.relative(root, value);
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
};
function physical(value: string): fs.Stats {
  if (!path.isAbsolute(value) || path.resolve(value) !== value || fs.realpathSync.native(value) !== value) throw new Error("CONFINED_CHECK_CANONICAL_PHYSICAL_REQUIRED");
  for (let current = value;; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error("CONFINED_CHECK_LINK_REFUSED");
    if (current === path.dirname(current)) break;
  }
  return fs.lstatSync(value);
}
interface Policy { version: 1; launchId: string; roots: string[]; scratch: string; receipts: string; }
interface Request { operation: "json-sha256"; inputs: string[]; output?: string; }
function parse(command: string): Request {
  if (!command.startsWith(CONFINED_CHECK_PREFIX) || command.length > 16384) throw new Error("CONFINED_CHECK_UNSUPPORTED_COMMAND");
  const request = JSON.parse(command.slice(CONFINED_CHECK_PREFIX.length));
  if (!request || request.operation !== "json-sha256" || Object.keys(request).some(key => !["operation", "inputs", "output"].includes(key))
    || !Array.isArray(request.inputs) || !request.inputs.length || request.inputs.length > 16 || new Set(request.inputs).size !== request.inputs.length
    || request.inputs.some((input: unknown) => typeof input !== "string")
    || request.output !== undefined && (typeof request.output !== "string" || !/^[a-zA-Z0-9_-]{1,64}\.json$/.test(request.output))) throw new Error("CONFINED_CHECK_REQUEST_REFUSED");
  return request;
}
function inspect(file: string, roots: string[]) {
  if (!roots.some(root => within(root, file))) throw new Error("CONFINED_CHECK_UNDECLARED_INPUT");
  const stat = physical(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error("CONFINED_CHECK_REGULAR_BOUNDED_INPUT_REQUIRED");
  const fd = fs.openSync(file, "r");
  try {
    const opened = fs.fstatSync(fd), bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw new Error("CONFINED_CHECK_INPUT_SHORT_READ");
      offset += count;
    }
    if (fs.readSync(fd, Buffer.alloc(1), 0, 1, bytes.length) !== 0) throw new Error("CONFINED_CHECK_INPUT_GREW");
    const after = fs.fstatSync(fd), current = physical(file);
    const identity = (s: fs.Stats) => JSON.stringify([s.dev, s.ino, s.birthtimeMs, s.ctimeMs, s.size]);
    if (identity(stat) !== identity(opened) || identity(stat) !== identity(after) || identity(stat) !== identity(current) || bytes.length !== stat.size) throw new Error("CONFINED_CHECK_INPUT_CHANGED");
    JSON.parse(bytes.toString("utf8"));
    return { file, identity: identity(stat), sha256: sha(bytes), bytes: bytes.length };
  } finally { fs.closeSync(fd); }
}
const receiptFile = (policy: Policy, toolCallId: string) => path.join(policy.receipts, sha(toolCallId) + ".json");
function execute(policy: Policy, key: string, toolCallId: string, command: string) {
  const request = parse(command);
  physical(policy.scratch); physical(policy.receipts);
  const inputs = request.inputs.map(file => inspect(file, policy.roots));
  const summary = JSON.stringify(inputs.map(({ file, sha256, bytes }) => ({ file, sha256, bytes })));
  let output: ReturnType<typeof inspect> | undefined;
  if (request.output) {
    const file = path.join(policy.scratch, request.output);
    // No overwrite, aliases, product execution, imports, subprocesses or shell.
    fs.writeFileSync(file, summary, { flag: "wx", mode: 0o600 });
    output = inspect(file, [policy.scratch]);
  }
  const payload = { version: 1, launchId: policy.launchId, toolCallId, commandSha256: sha(command), inputs, output };
  const serialized = JSON.stringify(payload);
  fs.writeFileSync(receiptFile(policy, toolCallId), JSON.stringify({ payload, mac: createHmac("sha256", key).update(serialized).digest("hex") }), { flag: "wx", mode: 0o600 });
  return { content: [{ type: "text" as const, text: summary }], details: undefined };
}

/** The worker extension is the sole execution boundary. Arbitrary tool result
 * fields do not confer authority; the launcher reads authenticated receipts. */
export function runConfinedCheckFromEnvironment(toolCallId: string, command: string, environment: NodeJS.ProcessEnv = process.env) {
  if (!command.startsWith("pi-host-check")) return undefined;
  const raw = environment.PI_ORCHESTRATOR_CONFINED_CHECK_POLICY, key = environment.PI_ORCHESTRATOR_CONFINED_CHECK_KEY;
  if (!raw || !key) throw new Error("CONFINED_CHECK_NOT_ADMITTED");
  const policy = JSON.parse(raw) as Policy;
  if (policy.version !== 1 || policy.launchId !== environment.PI_ORCHESTRATOR_WORKER_ID) throw new Error("CONFINED_CHECK_ATTEMPT_MISMATCH");
  return execute(policy, key, toolCallId, command);
}

export function createConfinedCheckAuthority(tempDir: string, roots: string[], launchId: string) {
  physical(tempDir);
  const parent = fs.realpathSync.native(os.tmpdir());
  if (!within(parent, tempDir) || tempDir === parent) throw new Error("CONFINED_CHECK_PRIVATE_TEMP_REQUIRED");
  roots = roots.map(value => path.resolve(value));
  for (const root of roots) {
    physical(root);
    if (within(root, tempDir) || within(tempDir, root)) throw new Error("CONFINED_CHECK_SCRATCH_OVERLAP");
  }
  const scratch = path.join(tempDir, "confined-check-output"), receipts = path.join(tempDir, "confined-check-receipts");
  fs.mkdirSync(scratch, { mode: 0o700 }); fs.mkdirSync(receipts, { mode: 0o700 });
  physical(scratch); physical(receipts);
  const policy: Policy = { version: 1, launchId, roots: [...roots], scratch, receipts };
  const key = randomBytes(32).toString("hex"), consumed = new Set<string>();
  const proof = (toolCallId: string, command: string): string | undefined => {
    try {
      if (consumed.has(toolCallId)) return undefined;
      const request = parse(command), file = receiptFile(policy, toolCallId), stat = physical(file);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024) return undefined;
      const { payload, mac } = JSON.parse(fs.readFileSync(file, "utf8"));
      if (mac !== createHmac("sha256", key).update(JSON.stringify(payload)).digest("hex") || payload.version !== 1 || payload.launchId !== launchId
        || payload.toolCallId !== toolCallId || payload.commandSha256 !== sha(command)) return undefined;
      if (JSON.stringify(payload.inputs) !== JSON.stringify(request.inputs.map(input => inspect(input, policy.roots)))) return undefined;
      if (request.output) {
        if (JSON.stringify(payload.output) !== JSON.stringify(inspect(path.join(scratch, request.output), [scratch]))) return undefined;
      } else if (payload.output !== undefined) return undefined;
      consumed.add(toolCallId);
      return sha(JSON.stringify(payload));
    } catch { return undefined; }
  };
  return {
    env: { PI_ORCHESTRATOR_CONFINED_CHECK_POLICY: JSON.stringify(policy), PI_ORCHESTRATOR_CONFINED_CHECK_KEY: key },
    proof,
    prove: (toolCallId: string, command: string) => proof(toolCallId, command) !== undefined,
  };
}
