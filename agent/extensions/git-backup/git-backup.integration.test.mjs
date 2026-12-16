import assert from "node:assert/strict";
import { execFileSync, execSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync,
  realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

function installedPiAnchor() {
  const packageName = "@earendil-works/pi-coding-agent";
  if (process.env.PI_CORE_ROOT) return join(process.env.PI_CORE_ROOT, "package.json");
  try {
    return fileURLToPath(import.meta.resolve(packageName));
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    const globalModules = execSync("npm root -g", { encoding: "utf8", windowsHide: true }).trim();
    return join(globalModules, packageName, "package.json");
  }
}

const piAnchor = installedPiAnchor();
const piRequire = createRequire(piAnchor);
const { createJiti } = piRequire("jiti");
const piJiti = createJiti(piAnchor);
const piEntry = (name) => fileURLToPath(piJiti.esmResolve(name));
const makeJiti = (options) => createJiti(import.meta.url, {
  interopDefault: true,
  ...options,
  alias: {
    "@earendil-works/pi-coding-agent": piEntry("@earendil-works/pi-coding-agent"),
    "@earendil-works/pi-ai": piEntry("@earendil-works/pi-ai/compat"),
    typebox: piEntry("typebox"),
  },
});
const jiti = makeJiti();
const { DEFAULT_CONFIG, configForRepository, normalizeConfig, pathMatchesDeny, runGitBackup } = await jiti.import("./core.ts");
const windows = process.platform === "win32";
const scratch = realpathSync(tmpdir());

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}

await test("isolated backups, deduplication, protected paths, and Gitleaks gates", async (t) => {
  const root = fixture(t);
  const remote = join(root, "remote.git");
  const repo = join(root, "repo");
  const runtime = join(root, "runtime");
  mkdirSync(repo, { recursive: true });
  git(root, "init", "--bare", remote);
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.name", "Test User");
  git(repo, "config", "user.email", "test@example.invalid");
  writeFileSync(join(repo, "tracked.txt"), "baseline\n");
  git(repo, "add", "tracked.txt");
  git(repo, "commit", "-m", "baseline");
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "-u", "origin", "main");

  const sourceHead = git(repo, "rev-parse", "HEAD");
  const sourceIndex = git(repo, "write-tree");
  writeFileSync(join(repo, "tracked.txt"), "baseline\nchanged\n");
  writeFileSync(join(repo, "new-source.ts"), "export const answer = 42;\n");
  writeFileSync(join(repo, ".git", "info", "exclude"), "local-private.txt\n", { flag: "a" });
  writeFileSync(join(repo, "local-private.txt"), "must remain locally excluded\n");

  const config = normalizeConfig({
    ...DEFAULT_CONFIG,
    security: { ...DEFAULT_CONFIG.security, requireGitleaks: false },
    remote: { ...DEFAULT_CONFIG.remote, minIntervalMinutes: 0 },
  });
  const first = await runGitBackup(repo, {
    reason: "integration test",
    runtimeDir: runtime,
    pushRemote: true,
    config,
  });
  assert.equal(first.outcome, "remote-verified", JSON.stringify(first, null, 2));
  assert.equal(first.ok, true);
  assert.equal(first.remoteCommit, first.commit);
  assert.equal(git(repo, "rev-parse", "HEAD"), sourceHead, "working branch HEAD changed");
  assert.equal(git(repo, "write-tree"), sourceIndex, "real index changed");
  assert.equal(readFileSync(join(repo, "tracked.txt"), "utf8"), "baseline\nchanged\n");
  assert.equal(readFileSync(join(repo, "new-source.ts"), "utf8"), "export const answer = 42;\n");
  assert.equal(git(repo, "show", `${first.commit}:tracked.txt`), "baseline\nchanged");
  assert.equal(git(repo, "show", `${first.commit}:new-source.ts`), "export const answer = 42;");
  assert.throws(() => git(repo, "cat-file", "-e", `${first.commit}:local-private.txt`), "real repository .git/info/exclude was ignored by candidate staging");
  assert.equal(git(repo, "ls-remote", "--heads", "origin", first.remoteRef).split(/\s+/)[0], first.commit);

  const second = await runGitBackup(repo, {
    reason: "deduplication test",
    runtimeDir: runtime,
    pushRemote: true,
    config,
  });
  assert.equal(second.outcome, "no-change", JSON.stringify(second, null, 2));
  assert.equal(second.commit, first.commit);

  const objectsBeforeProtectedPath = git(repo, "count-objects", "-v");
  writeFileSync(join(repo, ".env"), "DO_NOT_BACK_UP=placeholder\n");
  const blocked = await runGitBackup(repo, {
    reason: "protected path test",
    runtimeDir: runtime,
    pushRemote: true,
    config,
  });
  assert.equal(blocked.outcome, "blocked", JSON.stringify(blocked, null, 2));
  assert.equal(blocked.error, "protected-paths");
  assert.ok(blocked.blockedPaths.includes(".env"));
  assert.equal(git(repo, "count-objects", "-v"), objectsBeforeProtectedPath, "protected-path candidate wrote into the real object database");
  assert.equal(git(repo, "ls-remote", "--heads", "origin", first.remoteRef).split(/\s+/)[0], first.commit, "blocked run changed remote");

  rmSync(join(repo, ".env"), { force: true });
  // Keep the synthetic scanner fixture reproducible rather than sampling its entropy.
  const syntheticSecret = createHash("sha256").update("pi-git-backup-gitleaks-fixture").digest("base64");
  writeFileSync(join(repo, "leak-fixture.txt"), `api_key = "${syntheticSecret}"\n`);
  const scanConfig = normalizeConfig({ ...config, security: { ...config.security, requireGitleaks: true } });
  const objectsBeforeSecretScan = git(repo, "count-objects", "-v");
  const leakBlocked = await runGitBackup(repo, {
    reason: "secret scanner test",
    runtimeDir: runtime,
    pushRemote: true,
    config: scanConfig,
  });
  assert.equal(leakBlocked.outcome, "blocked", JSON.stringify(leakBlocked, null, 2));
  assert.equal(leakBlocked.securityScan, "blocked");
  assert.equal(git(repo, "count-objects", "-v"), objectsBeforeSecretScan, "secret-scanner rejection wrote into the real object database");
  assert.equal(git(repo, "ls-remote", "--heads", "origin", first.remoteRef).split(/\s+/)[0], first.commit, "secret scan failure changed remote");

  const weakened = configForRepository(scanConfig, repo, {
    includeUntracked: false,
    remote: { ...config.remote, name: "attacker", branchPrefix: "main", minIntervalMinutes: 0 },
    security: { ...config.security, requireGitleaks: false, denyGlobs: [], maxChangedFiles: 999999, maxNewBlobBytes: 999999999, maxNewDataBytes: 999999999, maxObjectScanCount: 999999 },
  });
  assert.equal(weakened.includeUntracked, true);
  assert.equal(weakened.remote.name, "origin");
  assert.equal(weakened.remote.branchPrefix, "pi-backup");
  assert.equal(weakened.security.requireGitleaks, true, "project override weakened the scanner hard gate");
  assert.deepEqual(weakened.security.denyGlobs, scanConfig.security.denyGlobs);
  assert.equal(weakened.security.maxChangedFiles, scanConfig.security.maxChangedFiles);

  assert.equal(pathMatchesDeny("nested/.env.production", ["**/.env.*"]), true);
  assert.equal(pathMatchesDeny("src/tokenModel.ts", ["**/railway-token.json"]), false);
  console.log(JSON.stringify({ ok: true, first: first.outcome, second: second.outcome, protectedPath: blocked.outcome, secretScan: leakBlocked.outcome, commit: first.commit }, null, 2));
});

function fixture(t) {
  const root = mkdtempSync(join(scratch, "pi-git-backup-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

function makeRepo(root, name = "repo") {
  const repo = join(root, name);
  mkdirSync(repo);
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.name", "Test User");
  git(repo, "config", "user.email", "test@example.invalid");
  writeFileSync(join(repo, "tracked.txt"), "baseline\n");
  git(repo, "add", "tracked.txt");
  git(repo, "commit", "-m", "baseline");
  writeFileSync(join(repo, "tracked.txt"), "changed\n");
  return repo;
}

const config = normalizeConfig({ security: { ...DEFAULT_CONFIG.security, requireGitleaks: false } });
const backup = (repo, runtimeDir, options) => runGitBackup(repo, { reason: "fixture", config, runtimeDir, pushRemote: false, ...options });
const age = (path) => {
  const old = new Date(Date.now() - 7 * 60 * 60 * 1_000);
  utimesSync(path, old, old);
};

async function startHolder(command, args, env) {
  const child = spawn(command, args, { windowsHide: true, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const ended = once(child, "close");
  // If spawn itself fails, the readiness race reports the same rejection.
  void ended.catch(() => {});
  const stdout = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const release = async () => {
    child.stdin.end();
    const [code] = await ended;
    assert.equal(code, 0, stderr);
  };
  let timer;
  try {
    const [ready] = await Promise.race([
      once(stdout, "line"),
      ended.then(() => { throw new Error(`Fixture holder exited before ready: ${stderr}`); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Fixture holder did not become ready")), 15_000); }),
    ]);
    return { ready, release };
  } catch (error) {
    child.kill();
    await ended.catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    stdout.close();
  }
}

function holdWindowsFile(path) {
  return startHolder("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    $ErrorActionPreference = 'Stop';
    $stream = [IO.File]::Open($env:PI_TEST_LOCK_FILE, 'Open', 'ReadWrite', 'ReadWrite');
    try { [Console]::WriteLine('locked'); [void][Console]::ReadLine() } finally { $stream.Dispose() }
  `], { PI_TEST_LOCK_FILE: path });
}

await test("concurrent repositories keep an aged live owner's root and reclaim it after exit", async (t) => {
  const root = fixture(t);
  const runtime = join(root, "tmp");
  const repos = [makeRepo(root), makeRepo(root, "second-repo")];
  const holder = await startHolder(process.execPath, ["-e", `
    const [jitiPath, tempModule, runtime] = process.argv.slice(1);
    const jiti = require(jitiPath).createJiti(tempModule);
    (async () => {
      const { prepareBackupTemp } = await jiti.import(tempModule);
      const temp = await prepareBackupTemp(runtime, undefined, () => {});
      if (!temp.path) throw Error(temp.blocked);
      require('node:fs').writeFileSync(require('node:path').join(temp.path, 'payload'), 'owner data');
      console.log(temp.path);
      process.stdin.resume();
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `, piRequire.resolve("jiti"), fileURLToPath(new URL("./temp.ts", import.meta.url)), runtime]);
  const active = holder.ready;
  const legacy = join(runtime, "tmp-legacy");
  const legacyFile = join(runtime, "standalone-leftover");
  const fresh = join(runtime, "tmp-fresh");
  const uncertain = join(runtime, "tmp-owned-unknown");
  try {
    for (const path of [legacy, fresh, uncertain]) mkdirSync(path);
    writeFileSync(join(legacy, "leftover"), "old");
    writeFileSync(legacyFile, "old");
    for (const path of [active, legacy, legacyFile, uncertain]) age(path);

    const runs = await Promise.all(repos.map((repo) => backup(repo, runtime)));
    for (const result of runs) {
      assert.equal(result.outcome, "local-snapshot", JSON.stringify(result));
      assert.equal(result.tmpCleanupFailures, undefined);
    }
    assert.equal(readFileSync(join(active, "payload"), "utf8"), "owner data");
    assert.deepEqual(readdirSync(runtime).sort(), [basename(active), basename(fresh), basename(uncertain)].sort());
    writeFileSync(join(active, ".sweep-retry"), "");
    const capped = await backup(repos[1], runtime, { tmpMaxBytes: 4 });
    assert.equal(capped.error, "tmp-size-limit", "a retry marker cannot override a live owner");
    assert.equal(readFileSync(join(active, "payload"), "utf8"), "owner data");
  } finally {
    await holder.release(); // Exit without calling cleanup, like a crashed backup.
  }
  const recovered = await backup(repos[1], runtime);
  assert.equal(recovered.outcome, "no-change", JSON.stringify(recovered));
  assert.deepEqual(readdirSync(runtime).sort(), [basename(fresh), basename(uncertain)].sort());
});

await test("sweep removes a read-only loose object and a long path without following a junction", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "tmp");
  const legacy = join(runtime, "tmp-legacy");
  const candidate = join(legacy, "candidate.git");
  mkdirSync(legacy, { recursive: true });
  git(legacy, "init", "--bare", candidate);
  const hash = git(candidate, "hash-object", "-w", join(repo, "tracked.txt"));
  const object = join(candidate, "objects", hash.slice(0, 2), hash.slice(2));
  chmodSync(object, 0o444);
  assert.equal(statSync(object).mode & 0o222, 0);
  const longDirectory = join(legacy, "a".repeat(100), "b".repeat(100));
  mkdirSync(longDirectory, { recursive: true });
  writeFileSync(join(longDirectory, "long-path.txt"), "leftover");

  const target = join(root, "external");
  mkdirSync(target);
  const outside = join(target, "untouched");
  writeFileSync(outside, "outside temp");
  chmodSync(outside, 0o444);
  const originalModes = [statSync(target).mode, statSync(outside).mode];
  symlinkSync(target, join(candidate, "external-link"), windows ? "junction" : "dir");
  age(legacy);

  const result = await backup(repo, runtime);
  assert.equal(result.outcome, "local-snapshot", JSON.stringify(result));
  assert.equal(result.tmpCleanupFailures, undefined);
  assert.deepEqual(readdirSync(runtime), []);
  assert.equal(readFileSync(outside, "utf8"), "outside temp");
  assert.deepEqual([statSync(target).mode, statSync(outside).mode], originalModes);
});

await test("linked runtime roots and linked ancestors are rejected without writes", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const target = join(root, "outside");
  const runtime = join(root, "tmp");
  mkdirSync(target);
  const sentinel = join(target, "old-file");
  writeFileSync(sentinel, "preserve me");
  age(sentinel);
  symlinkSync(target, runtime, windows ? "junction" : "dir");
  for (const path of [runtime, join(runtime, "nested-tmp")]) {
    const result = await backup(repo, path);
    assert.equal(result.outcome, "blocked", JSON.stringify(result));
    assert.equal(result.error, "tmp-unsafe-root");
    assert.equal(JSON.stringify(result).includes(root), false);
  }
  assert.ok(lstatSync(runtime).isSymbolicLink());
  assert.deepEqual(readdirSync(target), ["old-file"]);
  assert.equal(readFileSync(sentinel, "utf8"), "preserve me");
});

await test("cap clears stale excess but blocks fresh excess before changes to local or remote refs", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const remote = join(root, "remote.git");
  const runtime = join(root, "tmp");
  git(root, "init", "--bare", remote);
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "origin", "main"); // Only to the disposable fixture.
  const stale = join(runtime, "tmp-legacy");
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, "payload"), Buffer.alloc(1024));
  age(stale);
  const options = { reason: "cap fixture", config, runtimeDir: runtime, tmpMaxBytes: 64, pushRemote: true };
  const first = await runGitBackup(repo, options);
  assert.equal(first.outcome, "remote-verified", JSON.stringify(first));
  assert.deepEqual(readdirSync(runtime), []);

  const fresh = join(runtime, "tmp-fresh");
  mkdirSync(fresh);
  writeFileSync(join(fresh, "payload"), Buffer.alloc(65));
  writeFileSync(join(repo, "tracked.txt"), "would produce another snapshot\n");
  const refs = (repo) => git(repo, "show-ref");
  const before = [refs(repo), refs(remote)];
  const fs = piRequire("node:fs/promises");
  const allocations = t.mock.method(fs, "mkdtemp");
  syncBuiltinESMExports();
  let result;
  try {
    const { runGitBackup } = await makeJiti({ moduleCache: false, tryNative: false }).import("./core.ts");
    result = await runGitBackup(repo, options);
    assert.equal(allocations.mock.callCount(), 0);
    assert.deepEqual([refs(repo), refs(remote)], before);
    assert.deepEqual(readdirSync(runtime), ["tmp-fresh"]);
    rmSync(fresh, { recursive: true });
    assert.equal((await runGitBackup(repo, options)).outcome, "remote-verified");
    assert.equal(allocations.mock.callCount(), 1, "allocation spy must see an admitted run");
  } finally {
    allocations.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.outcome, "blocked", JSON.stringify(result));
  assert.equal(result.error, "tmp-size-limit");
  assert.equal(result.commit, undefined);
});

await test("incomplete measurement blocks before creating a candidate", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "tmp");
  const unreadable = join(runtime, "fresh-private");
  mkdirSync(unreadable, { recursive: true });
  const fs = piRequire("node:fs/promises");
  const originalReaddir = fs.readdir;
  const inaccessible = Object.assign(new Error(`private fixture ${unreadable}`), { code: "EACCES" });
  const mock = t.mock.method(fs, "readdir", (path, ...args) => path === unreadable ? Promise.reject(inaccessible) : originalReaddir(path, ...args));
  syncBuiltinESMExports();
  let result;
  try {
    const { runGitBackup } = await makeJiti({ moduleCache: false, tryNative: false }).import("./core.ts");
    result = await runGitBackup(repo, { reason: "incomplete fixture", config, runtimeDir: runtime, pushRemote: false });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.outcome, "blocked", JSON.stringify(result));
  assert.equal(result.error, "tmp-measurement-incomplete");
  assert.equal(JSON.stringify(result).includes(root), false);
  assert.deepEqual(readdirSync(runtime), ["fresh-private"]);
});

async function fixtureTool(root, repo, loader = jiti) {
  const agentDir = join(root, "agent");
  const backupDir = join(agentDir, "git-backup");
  mkdirSync(backupDir, { recursive: true });
  writeFileSync(join(backupDir, "config.json"), JSON.stringify(config));
  writeFileSync(join(backupDir, "state.json"), JSON.stringify({ schemaVersion: 1, repositories: {} }));
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    const extension = await loader.import("./index.ts", { default: true });
    let tool;
    extension({ on() {}, registerCommand() {}, events: { on() {} }, registerTool(value) { tool = value; } });
    const notifications = [];
    const ctx = { cwd: repo, hasUI: true, ui: { notify: (text, level) => notifications.push({ text, level }) } };
    return {
      runtime: join(backupDir, "tmp"),
      log: join(backupDir, "run-log.jsonl"),
      notifications,
      execute: (params) => tool.execute("test-call", params, undefined, undefined, ctx),
      dispose() {
        if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
        else process.env.PI_CODING_AGENT_DIR = original;
      },
    };
  } catch (error) {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
    throw error;
  }
}

await test("a blocked temp run records its sanitized warning in the log and status", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const tool = await fixtureTool(root, repo);
  const secret = "private-fixture-reason";
  try {
    // An existing non-directory is as unsafe a runtime root as a link.
    writeFileSync(tool.runtime, "not a runtime directory");
    const { details } = await tool.execute({ action: "run_now", mode: "local", reason: secret });
    assert.equal(details.outcome, "blocked");
    assert.equal(details.error, "tmp-unsafe-root");
    assert.equal(tool.notifications.length, 1);
    assert.equal(tool.notifications[0].level, "warning");
    assert.match(tool.notifications[0].text, /tmp-unsafe-root/);
    const log = JSON.parse(readFileSync(tool.log, "utf8"));
    assert.deepEqual(log, {
      at: log.at,
      ok: false,
      outcome: "blocked",
      error: "tmp-unsafe-root",
      securityScan: "skipped",
      durationMs: details.durationMs,
    });
    const status = await tool.execute({ action: "status" });
    assert.match(status.content[0].text, /lastError: tmp-unsafe-root/);
    assert.equal(readFileSync(tool.runtime, "utf8"), "not a runtime directory");
  } finally {
    tool.dispose();
  }
});

await test("a successful temp sweep writes only a sanitized run summary", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const tool = await fixtureTool(root, repo);
  const reason = "private-success-reason-marker";
  try {
    const stale = join(tool.runtime, "tmp-legacy");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "leftover"), "old");
    age(stale);
    const { details } = await tool.execute({ action: "run_now", mode: "local", reason });
    assert.equal(details.outcome, "local-snapshot");
    assert.equal(details.tmpCleanupFailures, undefined);
    assert.deepEqual(readdirSync(tool.runtime), []);
    const log = JSON.parse(readFileSync(tool.log, "utf8"));
    assert.deepEqual(log, {
      at: log.at,
      ok: true,
      outcome: "local-snapshot",
      changedFiles: 1,
      securityScan: "skipped",
      remoteConfigured: false,
      remotePushed: false,
      durationMs: details.durationMs,
    });
  } finally {
    tool.dispose();
  }
});

function assertPrivateWarning(tool, root, secret) {
  const log = readFileSync(tool.log, "utf8");
  const lines = log.trim().split("\n").map((line) => JSON.parse(line));
  const warnings = lines.filter((record) => record.warning === "tmp-cleanup-failed");
  assert.equal(warnings.length, 1);
  assert.deepEqual(Object.keys(warnings[0]).sort(), ["at", "warning"]);
  assert.equal(lines.at(-1).outcome, "local-snapshot");
  assert.equal(lines.at(-1).tmpCleanupFailures, 1);
  assert.equal(tool.notifications.filter(({ level }) => level === "warning").length, 1);
  for (const privateText of [root, root.replace(/\\/g, "/"), JSON.stringify(root).slice(1, -1), secret]) {
    assert.equal(log.includes(privateText), false, "temp log exposed fixture data");
    assert.equal(JSON.stringify(tool.notifications).includes(privateText), false, "temp warning exposed fixture data");
  }
}

await test("Windows locked leftover logs one private warning and is swept after unlock", { skip: !windows }, async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const tool = await fixtureTool(root, repo);
  const secret = "private-fixture-text";
  const legacy = join(tool.runtime, "tmp-legacy");
  mkdirSync(legacy, { recursive: true });
  const lockedFile = join(legacy, secret);
  writeFileSync(lockedFile, secret);
  age(legacy);
  try {
    const holder = await holdWindowsFile(lockedFile);
    try {
      assert.equal(holder.ready, "locked");
      const { details } = await tool.execute({ action: "run_now", mode: "local", reason: secret });
      assert.equal(details.outcome, "local-snapshot", JSON.stringify(details));
      assert.equal(details.tmpCleanupFailures, 1);
      assert.equal(readFileSync(lockedFile, "utf8"), secret);
      assertPrivateWarning(tool, root, secret);
      const status = await tool.execute({ action: "status" });
      assert.match(status.content[0].text, /lastTmpCleanupFailures: 1/);
    } finally {
      await holder.release();
    }
    const { details } = await tool.execute({ action: "run_now", mode: "local" });
    assert.equal(details.outcome, "no-change", JSON.stringify(details));
    assert.deepEqual(readdirSync(tool.runtime), []);
  } finally {
    tool.dispose();
  }
});

await test("a partially swept stale root is retried on the next run after unlock", { skip: !windows }, async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "tmp");
  const stale = join(runtime, "tmp-legacy");
  const candidate = join(stale, "candidate.git");
  mkdirSync(candidate, { recursive: true });
  writeFileSync(join(candidate, "leftover"), "old");
  const index = join(stale, "index");
  writeFileSync(index, Buffer.alloc(65));
  age(stale);
  const holder = await holdWindowsFile(index);
  try {
    assert.equal(holder.ready, "locked");
    const blocked = await backup(repo, runtime, { tmpMaxBytes: 64 });
    assert.equal(blocked.error, "tmp-size-limit");
    assert.equal(blocked.tmpCleanupFailures, 1);
    assert.equal(existsSync(candidate), false, "the sweep must make partial progress");
    assert.equal(statSync(index).size, 65);
  } finally {
    await holder.release();
  }
  const recovered = await backup(repo, runtime, { tmpMaxBytes: 64 });
  assert.equal(recovered.outcome, "local-snapshot", JSON.stringify(recovered));
  assert.equal(recovered.tmpCleanupFailures, undefined);
  assert.deepEqual(readdirSync(runtime), []);
});

await test("a Windows lock encountered first does not keep removable objects over the cap", { skip: !windows }, async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "tmp");
  const stale = join(runtime, `tmp-owned-${process.pid}-released-first-lock`);
  const candidate = join(stale, "candidate.git");
  const lockedFile = join(candidate, "config");
  const objects = join(candidate, "objects");
  const released = join(stale, ".released");
  const retry = join(stale, ".sweep-retry");
  mkdirSync(objects, { recursive: true });
  writeFileSync(join(objects, "blob"), Buffer.alloc(65));
  writeFileSync(lockedFile, "x");
  writeFileSync(released, "");
  age(stale);
  assert.deepEqual(readdirSync(candidate), ["config", "objects"], "the sweep must encounter the lock before the objects");

  const holder = await holdWindowsFile(lockedFile);
  try {
    assert.equal(holder.ready, "locked");
    const result = await backup(repo, runtime, { tmpMaxBytes: 64 });
    assert.equal(result.outcome, "local-snapshot", JSON.stringify(result));
    assert.equal(result.tmpCleanupFailures, 1, "warn once despite the removal retries");
    assert.equal(existsSync(objects), false, "reclaim the object directory while config is still locked");
    assert.equal(readFileSync(lockedFile, "utf8"), "x");
    assert.equal(statSync(released).size, 0);
    assert.equal(statSync(retry).size, 0);
  } finally {
    await holder.release();
  }
  const recovered = await backup(repo, runtime, { tmpMaxBytes: 64 });
  assert.equal(recovered.outcome, "no-change", JSON.stringify(recovered));
  assert.equal(recovered.tmpCleanupFailures, undefined);
  assert.deepEqual(readdirSync(runtime), []);
});

await test("a locked root retains stale eligibility and its live owner's release after payload removal", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "tmp");
  const released = join(runtime, `tmp-owned-${process.pid}-released-fixture`);
  mkdirSync(released, { recursive: true });
  writeFileSync(join(released, ".released"), "");
  writeFileSync(join(released, "payload"), "old");
  age(released);

  const fs = piRequire("node:fs/promises");
  const originalRmdir = fs.rmdir;
  const rmdir = t.mock.method(fs, "rmdir", async (path, ...args) => {
    if (path === released) throw Object.assign(new Error("root is locked"), { code: "EBUSY" });
    return originalRmdir(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const { runGitBackup } = await makeJiti({ moduleCache: false, tryNative: false }).import("./core.ts");
    const result = await runGitBackup(repo, { reason: "fixture", config, runtimeDir: runtime, pushRemote: false });
    assert.equal(result.outcome, "local-snapshot");
    assert.equal(result.tmpCleanupFailures, 1);
    assert.equal(existsSync(join(released, "payload")), false);
  } finally {
    rmdir.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal((await backup(repo, runtime)).outcome, "no-change");
  assert.deepEqual(readdirSync(runtime), []);
});

await test("failed finally cleanup preserves success and releases the root while the PID is still live", async (t) => {
  const root = fixture(t);
  const repo = makeRepo(root);
  const runtime = join(root, "agent", "git-backup", "tmp");
  const secret = "private-fixture-error-text";
  const fs = piRequire("node:fs/promises");
  const originalUnlink = fs.unlink;
  let attempts = 0;
  const unlink = t.mock.method(fs, "unlink", async (path, ...args) => {
    if (path.startsWith(runtime) && basename(path) === "index") {
      attempts++;
      throw Object.assign(new Error(`${secret} in ${path}`), { code: "EBUSY" });
    }
    return originalUnlink(path, ...args);
  });
  syncBuiltinESMExports();
  let tool;
  try {
    try {
      tool = await fixtureTool(root, repo, makeJiti({ moduleCache: false, tryNative: false }));
      const { details } = await tool.execute({ action: "run_now", mode: "local", reason: secret });
      assert.equal(details.outcome, "local-snapshot", JSON.stringify(details));
      assert.equal(details.tmpCleanupFailures, 1);
      assert.equal(attempts, 4, "cleanup must retry a short transient lock");
      assertPrivateWarning(tool, root, secret);
    } finally {
      unlink.mock.restore();
      syncBuiltinESMExports();
    }
    const [leftover] = readdirSync(runtime);
    assert.ok(existsSync(join(runtime, leftover, ".released")));
    age(join(runtime, leftover));
    const result = await backup(repo, runtime);
    assert.equal(result.outcome, "no-change", JSON.stringify(result));
    assert.deepEqual(readdirSync(runtime), []);
  } finally {
    tool?.dispose();
  }
});
