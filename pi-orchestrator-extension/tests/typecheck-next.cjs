#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function main() {

function resolvePackageFile(request) {
  try {
    return require.resolve(request);
  } catch {
    return undefined;
  }
}

const projectRoot = path.resolve(__dirname, "..");
const qualificationFile = path.resolve(projectRoot, "../../qualification-roots.json");
if (fs.existsSync(qualificationFile)) require("../tools/qualification-roots.cjs");
const tsconfigPath = fs.existsSync(qualificationFile)
  ? path.resolve(projectRoot, "../../product-typecheck.json") : path.join(projectRoot, "tsconfig.next.json");
const tsconfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "tsconfig.next.json"), "utf8"));
const includes = Array.isArray(tsconfig.include) ? tsconfig.include : [];
for (const required of [
  "src/next/**/*.ts",
  "src/action-evidence.ts",
  "src/executor-recovery/budget-estimator.ts",
  "src/worker-execution-constraints.ts",
  "src/worker-no-output-monitor.ts",
  "src/worker-monitor-bootstrap.ts",
  "src/substrate.ts",
  "src/index.ts",
]) {
  if (!includes.includes(required)) {
    console.error(`typecheck-next: tsconfig.next.json must include ${required}`);
    return 1;
  }
}

const tsc = resolvePackageFile("typescript/lib/tsc.js");
if (!tsc) {
  console.error("typecheck-next: TypeScript is unavailable; run npm install in pi-orchestrator-extension");
  return 2;
}

let nodeTypes = resolvePackageFile("@types/node/package.json");
if (!nodeTypes) {
  // Pi package development check: peer dependencies may live beneath the
  // globally installed Pi package rather than this extension checkout.
  try {
    // No discovery subprocess: qualification resolves supplied dependencies via
    // the existing runtime hook. Ordinary Windows development has a fixed root.
    const globalRoot = process.platform === "win32" && process.env.APPDATA
      ? path.join(process.env.APPDATA, "npm", "node_modules") : undefined;
    if (!globalRoot) throw Error("TYPECHECK_EXPLICIT_DEPENDENCIES_REQUIRED");
    const candidate = path.join(
      globalRoot,
      "@earendil-works",
      "pi-coding-agent",
      "node_modules",
      "@types",
      "node",
      "package.json",
    );
    if (fs.existsSync(candidate)) nodeTypes = candidate;
  } catch {
    // The explicit error below explains the required setup.
  }
}
if (!nodeTypes) {
  console.error("typecheck-next: @types/node is unavailable; run npm install in pi-orchestrator-extension");
  return 2;
}

const typeRoot = path.dirname(path.dirname(nodeTypes));
const result = spawnSync(process.execPath, [
  tsc,
  "-p",
  tsconfigPath,
  "--typeRoots",
  typeRoot,
], {
  cwd: projectRoot,
  stdio: "inherit",
  windowsHide: true,
});
if (result.error || result.signal !== null) return 1;
return result.status ?? 1;
}

try { process.exitCode = main(); }
catch (error) { console.error(error?.stack || error); process.exitCode = 1; }
