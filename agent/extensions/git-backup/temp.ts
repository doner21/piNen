import type { BigIntStats } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const STALE_MS = 6 * 60 * 60 * 1_000;
const MAX_BYTES = 1024 ** 3;
const OWNER_PREFIX = "tmp-owned-";
const RELEASE_MARKER = ".released";
const SWEEP_RETRY_MARKER = ".sweep-retry";
const ROOT_MARKERS = [RELEASE_MARKER, SWEEP_RETRY_MARKER];
const RETRY_DELAYS_MS = [50, 100, 200];
const TRANSIENT_REMOVE_ERRORS = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

export const TMP_BLOCK_MESSAGES = {
  "tmp-unsafe-root": "Git backup tmp is not a safe directory; no candidate was created.",
  "tmp-measurement-incomplete": "Could not measure Git backup tmp safely; no candidate was created.",
  "tmp-size-limit": "Git backup tmp exceeds its size limit; no candidate was created.",
  "tmp-allocation-failed": "Could not allocate Git backup tmp; no candidate was created.",
} as const;

type BlockCode = keyof typeof TMP_BLOCK_MESSAGES;
interface TempDirectory {
  path: string;
  info: BigIntStats;
}

type TempPreparation = { blocked: BlockCode } | { path: string; cleanup: () => Promise<void> };

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? "";
}

async function ifPresent<T>(operation: Promise<T>): Promise<T | undefined> {
  try {
    return await operation;
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    return undefined;
  }
}

async function entryInfo(path: string): Promise<BigIntStats | undefined> {
  return ifPresent(lstat(path, { bigint: true }));
}

function sameEntry(a: BigIntStats | undefined, b: BigIntStats): boolean {
  return a?.dev === b.dev && a.ino === b.ino;
}

// Check from the filesystem root down to reject linked ancestors before
// touching tmp. Only tmp itself may be created here; its parent is set up by
// the extension. Cooperating backups don't replace directories in this chain.
async function ensureRuntime(path: string): Promise<TempDirectory | undefined> {
  if (path === dirname(path)) return undefined;
  const components = [path];
  for (let parent = dirname(path); parent !== dirname(parent); parent = dirname(parent)) components.push(parent);
  let info: BigIntStats | undefined;
  for (const component of components.reverse()) {
    info = await entryInfo(component);
    if (!info && component === path) {
      try {
        await mkdir(component, { mode: 0o700 });
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
      }
      info = await entryInfo(component);
    }
    if (!info?.isDirectory()) return undefined; // lstat sees a junction as a link, not a directory.
  }
  return info ? { path, info } : undefined;
}

async function checkRuntime(runtime: TempDirectory): Promise<void> {
  const info = await entryInfo(runtime.path);
  if (!info?.isDirectory() || !sameEntry(info, runtime.info)) throw new Error("tmp-root-changed");
}

function isMarker(info: BigIntStats | undefined): boolean {
  return info?.isFile() === true && info.size === 0n && info.nlink === 1n;
}

async function ensureMarker(path: string): Promise<void> {
  try {
    await writeFile(path, "", { flag: "wx" });
  } catch (error) {
    if (errorCode(error) !== "EEXIST" || !isMarker(await entryInfo(path))) throw error;
  }
}

async function canSweep(path: string, info: BigIntStats, cutoff: bigint): Promise<boolean> {
  // A prior sweep may have refreshed the mtime by deleting some children.
  // This marker bypasses the age check, not the owner check below.
  if (info.mtimeMs >= cutoff && (!info.isDirectory() || !isMarker(await entryInfo(join(path, SWEEP_RETRY_MARKER))))) return false;
  const name = basename(path);
  if (!info.isDirectory() || !name.startsWith(OWNER_PREFIX)) return true;

  const pid = Number(/^tmp-owned-([1-9]\d*)-/.exec(name)?.[1]);
  if (!Number.isInteger(pid) || pid > 0x7fff_ffff) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (errorCode(error) === "ESRCH") return true;
    // Access denied, PID reuse, or any ambiguous liveness result: preserve it
    // unless the owner explicitly gave up the directory in finally.
  }
  try {
    return isMarker(await entryInfo(join(path, RELEASE_MARKER)));
  } catch {
    return false;
  }
}

async function removeEntry(path: string, info: BigIntStats, device: bigint, root = false): Promise<void> {
  if (info.isDirectory()) {
    if (info.dev !== device) throw new Error("tmp-mount-boundary");
    const names = await ifPresent(readdir(path));
    if (!names) return;
    // Leave the retry and owner-release markers until all payload is gone.
    const markers = root ? ROOT_MARKERS.filter((name) => names.includes(name)) : [];
    let failure: { error: unknown } | undefined;
    for (const name of names) {
      if (markers.includes(name)) continue;
      const child = join(path, name);
      try {
        const childInfo = await entryInfo(child);
        if (childInfo) await removeEntry(child, childInfo, device);
      } catch (error) {
        // Keep reclaiming siblings, and prefer a retryable error if any child needs another pass.
        if (!failure || TRANSIENT_REMOVE_ERRORS.has(errorCode(error))) failure = { error };
      }
    }
    if (failure) throw failure.error;
    const removedMarkers = [];
    try {
      for (const name of markers) {
        const marker = join(path, name);
        const markerInfo = await entryInfo(marker);
        if (!markerInfo) continue;
        await removeEntry(marker, markerInfo, device);
        if (isMarker(markerInfo)) removedMarkers.push(marker);
      }
      await ifPresent(rmdir(path));
    } catch (error) {
      try {
        if (removedMarkers.length && sameEntry(await entryInfo(path), info)) {
          await Promise.allSettled(removedMarkers.map(ensureMarker));
        }
      } catch {
        // Report the original removal failure, not a secondary marker error.
      }
      throw error;
    }
  } else {
    if (process.platform === "win32" && info.isFile() && (info.mode & 0o222n) === 0n) {
      // chmod affects every name of a hard-linked file, potentially outside tmp.
      if (info.nlink !== 1n) throw new Error("tmp-readonly-hardlink");
      await ifPresent(chmod(path, 0o600));
    }
    // Unlink a link itself, never recurse into it or chmod its target.
    await ifPresent(unlink(path));
  }
}

async function removeWithRetries(runtime: TempDirectory, entry: TempDirectory, sweep = false): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await checkRuntime(runtime);
      const current = await entryInfo(entry.path);
      if (!current) return true;
      if (!sameEntry(current, entry.info)) return false;
      if (sweep && current.isDirectory() && current.dev === runtime.info.dev) {
        // Record eligibility before any deletion so even an interrupted sweep
        // can pick up where it left off. Continue cleanup if marking fails
        // (for example, on a full disk).
        await ensureMarker(join(entry.path, SWEEP_RETRY_MARKER)).catch(() => undefined);
      }
      await removeEntry(entry.path, current, runtime.info.dev, true);
      return true;
    } catch (error) {
      if (attempt >= RETRY_DELAYS_MS.length || !TRANSIENT_REMOVE_ERRORS.has(errorCode(error))) return false;
      await delay(RETRY_DELAYS_MS[attempt]);
    }
  }
}

async function exceedsCap(runtime: TempDirectory, cap: bigint): Promise<boolean> {
  await checkRuntime(runtime);
  let remaining = cap;
  const visit = async (path: string, isRoot = false): Promise<boolean> => {
    // The runtime itself must remain readable; concurrent removal of one of
    // its children is normal. lstat counts any links, not their targets.
    const names = isRoot ? await readdir(path) : await ifPresent(readdir(path));
    for (const name of names ?? []) {
      const child = join(path, name);
      const info = await entryInfo(child);
      if (!info) continue;
      if (info.isDirectory()) {
        if (info.dev !== runtime.info.dev) throw new Error("tmp-mount-boundary");
        if (await visit(child)) return true;
      } else {
        remaining -= info.size;
        if (remaining < 0n) return true;
      }
    }
    return false;
  };
  return visit(runtime.path, true);
}

export async function prepareBackupTemp(
  runtimeDir: string,
  maxBytes: number | undefined,
  warnCleanupFailure: () => void,
): Promise<TempPreparation> {
  let runtime: TempDirectory | undefined;
  try {
    runtime = await ensureRuntime(resolve(runtimeDir));
  } catch {
    return { blocked: "tmp-measurement-incomplete" };
  }
  if (!runtime) return { blocked: "tmp-unsafe-root" };

  try {
    await checkRuntime(runtime);
    const cutoff = BigInt(Date.now() - STALE_MS);
    for (const name of await readdir(runtime.path)) {
      const path = join(runtime.path, name);
      const info = await entryInfo(path);
      if (info && await canSweep(path, info, cutoff) && !await removeWithRetries(runtime, { path, info }, true)) {
        warnCleanupFailure();
      }
    }
    // Admission check, not a reservation: active candidates can still grow
    // between measurement and allocation.
    const cap = maxBytes ?? MAX_BYTES;
    if (!Number.isSafeInteger(cap) || cap < 0) return { blocked: "tmp-measurement-incomplete" };
    if (await exceedsCap(runtime, BigInt(Math.min(cap, MAX_BYTES)))) return { blocked: "tmp-size-limit" };
    await checkRuntime(runtime);
  } catch {
    return { blocked: "tmp-measurement-incomplete" };
  }

  try {
    // mkdtemp atomically publishes the owner PID in the directory name. There
    // is no unmarked window between allocating a directory and starting work.
    const path = await mkdtemp(join(runtime.path, `${OWNER_PREFIX}${process.pid}-`));
    const info = await entryInfo(path);
    if (!info?.isDirectory()) return { blocked: "tmp-allocation-failed" };
    const directory = { path, info };
    const parent = runtime;
    return {
      path,
      async cleanup() {
        if (await removeWithRetries(parent, directory)) return;
        warnCleanupFailure();
        try {
          await checkRuntime(parent);
          const current = await entryInfo(path);
          if (current?.isDirectory() && sameEntry(current, info)) {
            await writeFile(join(path, RELEASE_MARKER), "", { flag: "wx" });
          }
        } catch {
          // Already reported. If release cannot be recorded, preserve the
          // leftover while this PID is live rather than guessing it is safe.
        }
      },
    };
  } catch {
    return { blocked: "tmp-allocation-failed" };
  }
}
