import { RunAdmissionStore, cleanAttempt, resourceClosed } from "./run-admission";
/** Cumulative kernel identities, not PID-only child lists. No process control.
 * Sample at launch, tool boundaries, existing heartbeats and settlement. Known
 * descendants remain in the inventory after reparenting or root termination.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { validProcessGeneration as validMember, processInventoryRows } from "./process-inventory.cjs";

export interface ProcessGeneration { pid: number; parentPid: number; born: string }
export interface ProcessSnapshot { rows: ProcessGeneration[]; error?: string }
export interface ProcessTreeInventory {
  schemaVersion: 1;
  ownership?: "windows-job-v1";
  nativeJob?: NativeJobEvidence;
  rootPid: number;
  rootBorn?: string;
  launchId?: string;
  phaseId?: string;
  /** Host/kernel facts for individual generations, never worker assertions or
   * a parent's completion promoted to descendants. Bound to this publication. */
  settledMembers?: Array<{ member: ProcessGeneration; launchId: string; phaseId: string; observedAt: string; source: "kernel_absence" | "native_close" }>;
  observedAt: string;
  members: ProcessGeneration[];
  /** Exact generations previously observed on a kernel ancestry path outside
   * this root. Never a process-name exemption or an unseen creator claim. */
  outsideTree?: ProcessGeneration[];
  status: "clean" | "survivors" | "unknown";
  survivors: ProcessGeneration[];
  unknown: string[];
}
export interface NativeJobEvidence {
  schemaVersion: 1; launchId: string; phaseId: string; attemptId: string;
  observer: ProcessGeneration; root: ProcessGeneration; sequence: number;
  active: number; total: number; rootClosed: boolean; empty: boolean;
  observerEnded: boolean; membersSha256: string;
  /** First supplied post-root completion code. Later disagreement is sticky. */
  rootExitCode?: number;
}
const validNativeMember = (value: unknown): value is ProcessGeneration => validMember(value)
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/.test((value as ProcessGeneration).born);
const nativeTrackers = new Map<string, NativeJobTracker>();
const memberDigest = (members: ProcessGeneration[]): string => createHash("sha256").update(JSON.stringify(members)).digest("hex");
/** Retained members are in first-observation order, not a simultaneous PID
 * census. Reuse may advance to a later birth, never back to an earlier one.
 * Keep contradictory physical variants; reasons, not member deletion, fence
 * their publication even after natural job/observer closure. */
function nativeIdentityConflicts(root: ProcessGeneration, observer: ProcessGeneration, members: ProcessGeneration[]): string[] {
  const conflicts = new Set<string>();
  if (!validNativeMember(root) || !validNativeMember(observer) || root.parentPid !== observer.pid || root.pid === observer.pid
    || !bornNotBefore(root.born, observer.born)) conflicts.add("native_root_identity_conflict");
  for (const [index, member] of members.entries()) {
    // Every retained member was sampled while this creation-bound observer
    // was alive. Its PID cannot belong to the job, at any birth, during that
    // interval. Unlike ordinary members, the observer cannot be forward-reused.
    if (member.pid === observer.pid) conflicts.add(`native_observer_identity_conflict:${key(member)}`);
    if (member.parentPid > 0 && member.parentPid === member.pid) conflicts.add(`native_self_parent_identity_conflict:${key(member)}`);
    if (!validNativeMember(member) || member.parentPid < 0 || !bornNotBefore(member.born, root.born)) conflicts.add(`native_root_chronology_conflict:${key(member)}`);
    for (const prior of members.slice(0, index)) {
      if (prior.pid !== member.pid) continue;
      if (!bornNotBefore(member.born, prior.born)) conflicts.add(`native_generation_order_conflict:${member.pid}`);
      if (prior.born === member.born && prior.parentPid > 0 && member.parentPid > 0 && prior.parentPid !== member.parentPid) {
        conflicts.add(`native_parent_identity_conflict:${key(member)}`);
      }
    }
    if (key(member) === key(root) && member.parentPid > 0 && member.parentPid !== root.parentPid) conflicts.add(`native_parent_identity_conflict:${key(member)}`);
  }
  return [...conflicts];
}
/** Counts(class 1) precedes Members(class 3); buffer sizing does not freeze
 * membership. TOTAL is cumulative, CURRENT is later, and exact PID/births (not
 * rows/parent variants) are a lower bound. Only prior rows, or terminal rows
 * after kernel zero, must already be covered by a count. */
function nativeCumulativeConflicts(total: number, members: ProcessGeneration[]): string[] {
  return Number.isSafeInteger(total) && total >= 1 && total < new Set(members.map(key)).size
    ? ["native_cumulative_total_conflict"] : [];
}
/** survivors is the CURRENT sample, whereas members is cumulative history.
 * Kernel active includes the root while open; readable current identities are
 * only a lower bound, never an exact census (uncertain telemetry may omit rows).
 * Repeated rows/parent variants do not count as extra active processes. Once
 * active is zero, no job member can create a later child; nonempty enumeration
 * cannot be explained by inter-query birth and remains a contradiction. */
function nativeCurrentConflicts(p: NativeJobEvidence, current: ProcessGeneration[], members: ProcessGeneration[]): string[] {
  const conflicts = new Set<string>();
  if (p.empty !== (p.rootClosed && p.active === 0)
    || p.active === 0 && current.length > 0
    || p.observerEnded && (!p.empty || !p.rootClosed || p.active !== 0)) conflicts.add("native_current_accounting_conflict");
  for (const member of current) {
    if (current.some(m => m.pid === member.pid && m.born !== member.born)) conflicts.add(`native_active_pid_conflict:${member.pid}`);
    if (member.pid === p.root.pid && (p.rootClosed ? member.born === p.root.born : member.born !== p.root.born)) conflicts.add(`native_current_root_identity_conflict:${key(member)}`);
    if (!members.some(m => key(m) === key(member) && m.parentPid === member.parentPid)) conflicts.add(`native_current_member_binding_conflict:${key(member)}`);
  }
  return [...conflicts];
}
/** No machine inventory is consulted for an atomically created job. Only a
 * terminal kernel zero, followed by this observer's own native close, is durable
 * clean proof. A missing observer, root close, or stale nonzero is not clean. */
function assessNativeJob(tree: ProcessTreeInventory, refresh = true): ProcessTreeInventory {
  const p = tree.nativeJob;
  if (!p) return { ...tree, status: "unknown", survivors: [], unknown: [...(Array.isArray(tree.unknown) ? tree.unknown : []), "missing_native_job_evidence"] };
  const live = nativeTrackers.get(p.attemptId);
  const identities = validNativeMember(p.root) && validNativeMember(p.observer) && Array.isArray(tree.members) && tree.members.every(validNativeMember)
    ? nativeIdentityConflicts(p.root, p.observer, tree.members) : [];
  const currentValid = Array.isArray(tree.survivors) && tree.survivors.every(validNativeMember);
  const accounting = currentValid && validNativeMember(p.root) && Array.isArray(tree.members) && tree.members.every(validNativeMember)
    && Number.isSafeInteger(p.active) && p.active >= 0 && typeof p.empty === "boolean" && typeof p.rootClosed === "boolean" && typeof p.observerEnded === "boolean"
    ? [...nativeCurrentConflicts(p, tree.survivors, tree.members),
      // An incomplete sample can retain new physical rows without updating
      // counts. Its sticky refusal remains UNKNOWN; old counts cannot assert
      // an additional affirmative contradiction against those partial rows.
      ...(p.empty && Array.isArray(tree.unknown) && !tree.unknown.includes("invalid_native_accounting") ? nativeCumulativeConflicts(p.total, tree.members) : [])] : [];
  const valid = tree.ownership === "windows-job-v1" && p.schemaVersion === 1 && Array.isArray(tree.members) && Array.isArray(tree.unknown) && !!p.attemptId && p.launchId === tree.launchId && p.phaseId === tree.phaseId
    && validNativeMember(p.root) && validNativeMember(p.observer) && p.root.pid === tree.rootPid && p.root.born === tree.rootBorn
    && p.root.parentPid === p.observer.pid && p.root.pid !== p.observer.pid && bornNotBefore(p.root.born, p.observer.born)
    && Number.isFinite(Date.parse(tree.observedAt)) && bornNotBefore(tree.observedAt, p.root.born)
    && tree.members.every(validNativeMember) && tree.members.some(m => key(m) === key(p.root) && m.parentPid === p.root.parentPid)
    && !identities.length && currentValid && !accounting.length
    && typeof p.rootClosed === "boolean" && typeof p.empty === "boolean" && typeof p.observerEnded === "boolean"
    && p.membersSha256 === memberDigest(tree.members) && Number.isSafeInteger(p.sequence) && p.sequence > 0
    && Number.isSafeInteger(p.active) && p.active >= 0 && Number.isSafeInteger(p.total) && p.total >= 1 && p.total >= p.active
    && Array.isArray(tree.unknown);
  if (valid && live && live.matches(tree)) return live.current();
  const clean = valid && !tree.unknown.length && p.active === 0 && p.rootClosed === true && p.empty === true && p.observerEnded === true;
  return { ...tree, status: clean ? "clean" : "unknown", survivors: currentValid ? tree.survivors : [], unknown: clean ? [] : [...new Set([...(Array.isArray(tree.unknown) ? tree.unknown : []), ...identities, ...accounting, valid ? "native_job_not_terminal" : "invalid_native_job_binding"])] };
}
export class NativeJobTracker {
  private tree: ProcessTreeInventory;
  private listeners = new Set<() => void>();
  constructor(binding: { launchId: string; phaseId: string }, readonly attemptId: string, observer: ProcessGeneration) {
    const root = { pid: 0, parentPid: 0, born: "" };
    this.tree = { schemaVersion: 1, ownership: "windows-job-v1", ...binding, rootPid: 0, observedAt: new Date().toISOString(), members: [], survivors: [], status: "unknown", unknown: [],
      nativeJob: { schemaVersion: 1, ...binding, attemptId, observer, root, sequence: 0, active: 0, total: 0, rootClosed: false, empty: false, observerEnded: false, membersSha256: memberDigest([]) } };
    if (!validNativeMember(observer)) this.tree.unknown.push("invalid_native_observer");
    nativeTrackers.set(attemptId, this);
  }
  matches(tree: ProcessTreeInventory): boolean {
    const p = tree.nativeJob, own = this.tree.nativeJob!;
    return tree.ownership === "windows-job-v1" && !!p && Array.isArray(tree.members) && tree.members.every(validNativeMember) && Array.isArray(tree.unknown)
      && p.attemptId === own.attemptId && tree.launchId === own.launchId && tree.phaseId === own.phaseId
      && p.launchId === own.launchId && p.phaseId === own.phaseId && p.observer?.pid === own.observer.pid && p.observer?.born === own.observer.born && p.observer?.parentPid === own.observer.parentPid
      && tree.rootPid === own.root.pid && tree.rootBorn === own.root.born && p.root?.pid === own.root.pid && p.root?.born === own.root.born && p.root?.parentPid === own.root.parentPid
      && p.membersSha256 === memberDigest(tree.members) && !tree.unknown.length;
  }
  onChange(fn: () => void): void { this.listeners.add(fn); }
  private changed(): void { this.tree.observedAt = new Date().toISOString(); for (const fn of this.listeners) fn(); }
  started(root: ProcessGeneration): void {
    if (!validNativeMember(root) || this.tree.rootPid) { this.fail("invalid_native_root"); return; }
    this.tree.rootPid = root.pid; this.tree.rootBorn = root.born; this.tree.members.push(root); this.tree.nativeJob!.root = root;
    this.tree.nativeJob!.membersSha256 = memberDigest(this.tree.members); this.changed();
  }
  observe(sample: any): void {
    const p = this.tree.nativeJob!;
    // Even malformed accounting must not discard physically supplied valid
    // variants. Missing/malformed telemetry is UNKNOWN, not invented conflict.
    const current: ProcessGeneration[] = Array.isArray(sample?.members) ? sample.members.filter(validNativeMember) : [];
    const complete = sample?.type === "sample" && Array.isArray(sample.members) && sample.members.every(validNativeMember)
      && Number.isSafeInteger(sample.sequence) && sample.sequence > 0
      && Number.isSafeInteger(sample.active) && sample.active >= 0 && Number.isSafeInteger(sample.total) && sample.total >= 1
      && typeof sample.rootClosed === "boolean" && typeof sample.empty === "boolean" && typeof sample.uncertain === "boolean";
    const conflicts = new Set(this.tree.unknown);
    if (sample?.rootClosed === true && sample.exitCode !== undefined) {
      if (!Number.isSafeInteger(sample.exitCode) || sample.exitCode < 0 || sample.exitCode > 0xFFFFFFFF) conflicts.add("invalid_native_root_exit_code");
      else if (p.rootExitCode !== undefined && p.rootExitCode !== sample.exitCode) conflicts.add("native_root_exit_code_conflict");
      else p.rootExitCode ??= sample.exitCode;
    }
    if (!complete || sample.sequence !== p.sequence + 1 || sample.total < p.total || sample.total < sample.active
      || p.rootClosed && !sample.rootClosed || p.empty || p.observerEnded) conflicts.add("invalid_native_accounting");
    // Compare BEFORE deduplication: a retained old birth reappearing after a
    // newer one is still rollback. Incomplete input cannot assert a conflict.
    if (complete) for (const reason of nativeIdentityConflicts(p.root, p.observer, [...this.tree.members, ...current])) conflicts.add(reason);
    // Counts lies BETWEEN the previous and current enumerations. A same
    // PID/birth present on both sides spans that count: it cannot die and
    // reappear as the same generation. Persistent CURRENT undercount is thus
    // affirmative, unlike newly enumerated inter-query births.
    if (complete && p.sequence > 0 && !this.tree.unknown.includes("invalid_native_accounting")
      && new Set(current.filter(member => this.tree.survivors.some(prior => key(prior) === key(member))).map(member => member.pid)).size > sample.active) {
      conflicts.add("native_current_accounting_conflict");
    }
    // The next Counts must include every generation already seen by the prior
    // enumeration, even if it has since died. A persistent undercount cannot
    // be erased by a later empty sample.
    if (complete) for (const reason of nativeCumulativeConflicts(sample.total, this.tree.members)) conflicts.add(reason);
    for (const member of current) {
      if (!this.tree.members.some(m => key(m) === key(member) && m.parentPid === member.parentPid)) this.tree.members.push(member);
    }
    p.membersSha256 = memberDigest(this.tree.members);
    if (complete) {
      const next = { ...p, sequence: sample.sequence, active: sample.active, total: sample.total, rootClosed: sample.rootClosed, empty: sample.empty };
      for (const reason of [...nativeCurrentConflicts(next, current, this.tree.members), ...(next.empty ? nativeCumulativeConflicts(next.total, this.tree.members) : [])]) conflicts.add(reason);
      Object.assign(p, next);
    } else if (Number.isSafeInteger(sample?.sequence) && sample.sequence === p.sequence + 1) {
      p.sequence = sample.sequence;
    }
    // Partial rows remain in cumulative members, but cannot be combined with
    // a previous sample's counts to invent a new atomic current snapshot.
    if (complete) this.tree.survivors = current;
    if (sample?.uncertain === true) conflicts.add("native_identity_uncertain");
    this.tree.unknown = [...conflicts];
    this.changed();
  }
  fail(reason = "native_observation_failed"): void { this.tree.unknown = [...new Set([...this.tree.unknown, reason])]; this.changed(); }
  observerClosed(ok: boolean): void {
    const p = this.tree.nativeJob!;
    // A helper may naturally end before configuration was authorized. This is
    // observer closure only, never job-empty or proof of no authorization.
    const rootless = !this.tree.rootPid && p.sequence === 0 && !this.tree.members.length;
    if (!ok || !rootless && (!p.empty || !p.rootClosed || p.active !== 0)) this.fail("native_observer_disconnected");
    p.observerEnded = ok; this.changed();
    // Terminal facts are now self-contained. Do not retain every past launch
    // in host memory or allow a live registry to override later copied fields.
    nativeTrackers.delete(this.attemptId);
  }
  sample(): ProcessTreeInventory { return this.current(); }
  rootClosed(): void { /* root completion cannot supply job-empty proof */ }
  current(): ProcessTreeInventory {
    const tree = structuredClone(this.tree), p = tree.nativeJob!;
    tree.unknown = [...new Set([...tree.unknown, ...(tree.rootPid ? nativeIdentityConflicts(p.root, p.observer, tree.members) : []), ...(p.sequence > 0 ? nativeCurrentConflicts(p, tree.survivors, tree.members) : [])])];
    // Inter-query birth/death skew is provisional. Later real counts resolve
    // it; it is not an affirmative sticky identity/accounting contradiction.
    if (p.sequence > 0 && !p.empty && (new Set(tree.survivors.map(m => m.pid)).size > p.active
      || new Set(tree.members.map(key)).size > p.total)) tree.unknown.push("native_accounting_pending");
    tree.status = tree.unknown.length ? "unknown" : p.empty && p.observerEnded ? "clean" : p.active > 0 ? "survivors" : "unknown";
    return tree;
  }
}
const validPid = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const key = (p: ProcessGeneration): string => `${p.pid}:${p.born}`;
const independentlySettled = (tree: ProcessTreeInventory, member: ProcessGeneration, laterBirth?: string): boolean =>
  !!tree.launchId && !!tree.phaseId && Array.isArray(tree.settledMembers) && tree.settledMembers.some(proof =>
    validMember(proof?.member) && key(proof.member) === key(member) && proof.member.parentPid === member.parentPid
    && proof.launchId === tree.launchId && proof.phaseId === tree.phaseId
    && ["kernel_absence", "native_close"].includes(proof.source)
    && (proof.source !== "native_close" || member.pid === tree.rootPid && member.born === tree.rootBorn)
    && Number.isFinite(Date.parse(proof.observedAt)) && Date.parse(proof.observedAt) >= Date.parse(member.born)
    && Date.parse(proof.observedAt) <= Date.parse(tree.observedAt)
    && (laterBirth === undefined || bornNotBefore(laterBirth, proof.observedAt)));
/** Compare canonical UTC calendar fields plus all seven 100ns digits. Date is
 * used only to reject invalid calendar fields, never to order identities. */
const birthOrderKey = (value: string): string | undefined => {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?Z$/.exec(value);
  if (!match) return undefined;
  const seconds = Date.parse(`${match[1]}Z`);
  if (!Number.isFinite(seconds) || new Date(seconds).toISOString().slice(0, 19) !== match[1]) return undefined;
  return match[1] + "." + (match[2] ?? "").padEnd(7, "0");
};
const bornNotBefore = (child: string, parent: string): boolean => {
  const c = birthOrderKey(child), p = birthOrderKey(parent);
  return c !== undefined && p !== undefined && c >= p;
};

/** Windows CIM CreationDate is the kernel generation identity. The observer
 * itself returns normally; it is not a worker or a member of the worker tree. */
export function snapshotProcesses(pid?: number): ProcessSnapshot {
  if (pid !== undefined && (!validPid(pid) || pid > 0x7fffffff)) throw new Error("INVALID_TARGET_PID");
  if (process.platform !== "win32") return { rows: [], error: "kernel_inventory_unavailable_on_platform" };
  const result = spawnSync(path.join(process.env.SystemRoot ?? "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe"), [
    "-NoProfile", "-NonInteractive", "-Command",
    `$r=@(Get-CimInstance Win32_Process ${pid === undefined ? "" : `-Filter 'ProcessId = ${pid}' `}-ErrorAction Stop | Select-Object @{n='pid';e={[int]$_.ProcessId}},@{n='parentPid';e={[int]$_.ParentProcessId}},@{n='born';e={$_.CreationDate.ToUniversalTime().ToString('o')}}); ConvertTo-Json -Compress -InputObject $r`,
  ], { encoding: "utf8", windowsHide: true });
  try {
    if (result.error || result.status !== 0 || result.signal !== null) throw new Error();
    const rows = processInventoryRows(JSON.parse(result.stdout));
    if (!rows || pid !== undefined && (rows.length > 1 || rows.some(row => row.pid !== pid))) throw new Error();
    return { rows };
  } catch { return { rows: [], error: "kernel_inventory_failed" }; }
}

export function assessProcessTree(value: unknown, snapshot: ProcessSnapshot): ProcessTreeInventory {
  const tree = value as ProcessTreeInventory | undefined;
  if (tree?.nativeJob || tree?.ownership) return assessNativeJob(tree);
  const invalid = !tree || tree.schemaVersion !== 1 || !validPid(tree.rootPid) || !Array.isArray(tree.members)
    || !tree.members.length || !tree.members.every(validMember) || !Array.isArray(tree.unknown)
    || !tree.members.some(p => p.pid === tree.rootPid && p.born === tree.rootBorn)
    || tree.outsideTree !== undefined && (!Array.isArray(tree.outsideTree) || !tree.outsideTree.every(validMember)
      || tree.outsideTree.some(p => tree.members.some(member => key(member) === key(p))));
  if (invalid) return { schemaVersion: 1, rootPid: tree?.rootPid ?? 0, observedAt: new Date().toISOString(), members: [], status: "unknown", survivors: [], unknown: ["missing_or_invalid_generation_inventory"] };
  const unknown = [...tree.unknown];
  if (tree.settledMembers !== undefined && (!Array.isArray(tree.settledMembers) || tree.settledMembers.some(proof =>
    !tree.members.some(member => validMember(proof?.member) && key(member) === key(proof.member) && member.parentPid === proof.member.parentPid)
    || !independentlySettled({ ...tree, settledMembers: [proof] }, proof.member)))) unknown.push("invalid_generation_settlement_binding");
  if (snapshot.error) unknown.push(snapshot.error);
  const members = new Map(tree.members.map(member => [key(member), member]));
  if (!snapshot.error) {
    let added = true;
    while (added) {
      added = false;
      for (const row of snapshot.rows) {
        if (members.has(key(row))) continue;
        const parent = snapshot.rows.find(p => p.pid === row.parentPid);
        const historicalParent = [...members.values()].find(p => p.pid === row.parentPid && bornNotBefore(row.born, p.born));
        if (parent && members.has(key(parent)) && bornNotBefore(row.born, parent.born)) {
          members.set(key(row), row); added = true;
        } else if (!parent && historicalParent) {
          // A new child first seen after parent death is evidence, not proof of
          // clean shutdown. Preserve its kernel identity but not owned status:
          // an unseen intervening parent generation cannot be excluded.
          members.set(key(row), row); added = true;
          unknown.push(`parent_generation_unobserved:${row.parentPid}:candidate:${row.pid}`);
        }
      }
    }
  }
  // Windows retains a child's creator PID after that creator ends. A new
  // orphan born during this root generation may be a grandchild whose short
  // lived intermediary fell between samples. Its ancestry is unresolved, NOT
  // proof of ownership and NOT proof of clean shutdown. Existing inspection,
  // adoption and acceptance gates retain this uncertainty without replay.
  if (!snapshot.error && tree.rootBorn) for (const row of snapshot.rows) {
    if (!members.has(key(row)) && !tree.outsideTree?.some(outside => key(outside) === key(row)) && bornNotBefore(row.born, tree.rootBorn)
      // A settled clean sample closes this generation's observation window;
      // unrelated orphans born later cannot have created the missed ancestry.
      && !(tree.status === "clean" && Number.isFinite(Date.parse(tree.observedAt)) && !bornNotBefore(tree.observedAt, row.born))
      && row.parentPid > 0 && !snapshot.rows.some(parent => parent.pid === row.parentPid && bornNotBefore(row.born, parent.born))) {
      unknown.push(`unresolved_creator_generation:${row.parentPid}:candidate:${key(row)}`);
    }
  }
  const survivors: ProcessGeneration[] = [];
  if (!snapshot.error) for (const member of members.values()) {
    const current = snapshot.rows.find(row => row.pid === member.pid);
    if (current && current.born !== member.born) {
      if (!independentlySettled(tree, member, current.born)) unknown.push(`pid_reused:${member.pid}`);
    } else if (current) survivors.push(member);
  }
  const status = unknown.length ? "unknown" : survivors.length ? "survivors" : "clean";
  return { ...tree, members: [...members.values()], observedAt: status === "clean" && tree.status === "clean" ? tree.observedAt : new Date().toISOString(), survivors, unknown: [...new Set(unknown)], status };
}

export class ProcessGenerationTracker {
  private tree: ProcessTreeInventory;
  // Transient prior OS observation, not another persisted machine inventory.
  private previousRows: ProcessGeneration[] = [];
  constructor(rootPid: number, private readonly snapshot: () => ProcessSnapshot = snapshotProcesses,
    binding: { launchId: string; phaseId: string } = { launchId: randomUUID(), phaseId: "in_memory" }) {
    this.tree = { schemaVersion: 1, rootPid, ...binding, observedAt: new Date().toISOString(), members: [], status: "unknown", survivors: [], unknown: [] };
    this.sample();
  }
  sample(): ProcessTreeInventory {
    const snapshot = this.snapshot();
    if (snapshot.error) this.tree.unknown.push(snapshot.error);
    else {
      const root = snapshot.rows.find(row => row.pid === this.tree.rootPid);
      if (!this.tree.rootBorn) {
        if (root) { this.tree.rootBorn = root.born; this.tree.members.push(root); }
        else this.tree.unknown.push("root_generation_not_observed");
      }
      // assessProcessTree expands matching live generations and retains
      // uncertain descendants first seen after their parent's disappearance.
    }
    if (!snapshot.error && this.tree.rootBorn) {
      const owned = new Set(this.tree.members.map(key)), outside = new Map((this.tree.outsideTree ?? []).map(row => [key(row), row]));
      const provenOutside = (row: ProcessGeneration): boolean => {
        const visited = new Set<string>();
        while (!visited.has(key(row))) {
          visited.add(key(row));
          if (owned.has(key(row))) return false;
          if (outside.has(key(row)) || !bornNotBefore(row.born, this.tree.rootBorn!)) return true;
          const parent = this.previousRows.find(p => p.pid === row.parentPid && bornNotBefore(row.born, p.born));
          if (!parent) return false;
          row = parent;
        }
        return false;
      };
      for (const row of snapshot.rows) {
        if (!bornNotBefore(row.born, this.tree.rootBorn) || owned.has(key(row)) || outside.has(key(row)) || snapshot.rows.some(p => p.pid === row.parentPid && bornNotBefore(row.born, p.born))) continue;
        const prior = this.previousRows.find(p => key(p) === key(row));
        // Only the SAME already observed generation can be excluded. A new
        // orphan with an unseen intermediary remains UNKNOWN, even if its PID
        // happens to match a former observer or other unrelated process.
        if (prior && provenOutside(prior)) outside.set(key(row), row);
      }
      if (outside.size) this.tree.outsideTree = [...outside.values()];
      this.previousRows = snapshot.rows;
    }
    // Retain PID absence BEFORE any later reuse; a different birth in this
    // sample is not an absence observation for the old generation.
    if (!snapshot.error) for (const member of this.tree.members) {
      if (!snapshot.rows.some(row => row.pid === member.pid)) this.retainSettlement(member, "kernel_absence");
    }
    this.tree = assessProcessTree(this.tree, snapshot);
    return this.current();
  }
  private retainSettlement(member: ProcessGeneration, source: "kernel_absence" | "native_close"): void {
    if (independentlySettled(this.tree, member)) return;
    const observedAt = new Date().toISOString();
    this.tree.observedAt = observedAt;
    (this.tree.settledMembers ??= []).push({ member: { ...member }, launchId: this.tree.launchId!, phaseId: this.tree.phaseId!, observedAt, source });
  }
  /** Called only from the host's matching ChildProcess close callback. */
  rootClosed(): void {
    const root = this.tree.members.find(member => member.pid === this.tree.rootPid && member.born === this.tree.rootBorn);
    if (root) this.retainSettlement(root, "native_close");
  }
  current(): ProcessTreeInventory { return structuredClone(this.tree); }
}

/** Recheck recorded generations with an existing identity observer (also used
 * under adoption/approval mutation fences). Unproven PID reuse stays UNKNOWN. */
export function assessTreeWithObserver(value: unknown, observe: (pid: number) => { status: string; startedAt?: number; birthIdentity?: string; evidence?: string }): ProcessTreeInventory {
  const tree = value as ProcessTreeInventory;
  if (tree?.nativeJob || tree?.ownership || !tree || !Array.isArray(tree.members)) return assessProcessTree(value, { rows: [] });
  const rows: ProcessGeneration[] = [], errors: string[] = [];
  for (const member of tree.members) {
    let observation;
    try { observation = observe(member.pid); } catch { observation = { status: "unknown" }; }
    if (observation.status === "alive" && observation.startedAt !== undefined) rows.push({ ...member, born: observation.birthIdentity ?? new Date(observation.startedAt).toISOString() });
    else if (observation.status !== "dead" || observation.evidence !== "ESRCH") errors.push(`generation_unobservable:${member.pid}`);
  }
  return assessProcessTree(value, { rows, ...(errors.length ? { error: errors.join(",") } : {}) });
}

export function assessResultProcessTrees(outputs: Array<{ admissionAttemptId?: string; admissionAttemptIds?: string[]; processTree?: ProcessTreeInventory; processTrees?: ProcessTreeInventory[] }>): ProcessTreeInventory[] {
  const inventories = outputs.flatMap(output => {
    const ids = output.admissionAttemptIds ?? (output.admissionAttemptId ? [output.admissionAttemptId] : undefined);
    if (ids) return ids.map(id => {
      try {
        const a = RunAdmissionStore.inspectAttempt(id);
        if (!cleanAttempt(a) || !a.tree) throw new Error();
        return a.tree;
      } catch { return undefined; }
    });
    return output.processTrees?.length ? output.processTrees : [output.processTree];
  });
  const snapshot = inventories.every(tree => tree?.nativeJob || tree?.ownership) ? { rows: [] } : snapshotProcesses();
  return inventories.map(tree => assessProcessTree(tree, snapshot));
}

/** Recorder-originated pins live in the existing exclusive retry claim, not in
 * the worker publication being assessed. Matching copied fields are not authority. */
export interface RetryPredecessorEvidence {
  file?: string;
  launchId: string;
  agentName: string;
  taskSha256: string;
  pid?: number;
  settlement: "infrastructure_no_tools" | "provider_refused_read_only" | "transport_read_only";
  treesSha256: string;
  safetySha256?: string;
}
export function processTreesDigest(trees: ProcessTreeInventory[]): string {
  return createHash("sha256").update(JSON.stringify(trees)).digest("hex");
}
export class RetryCleanupError extends Error {
  // Pending dispatch, not a new zero-tool authentication claim.
  readonly info = { code: "retry_cleanup" as const, retryAllowed: true, retryEligible: true, retryAttempted: false, mutationAmbiguous: false };
  constructor() {
    super("RETRY_PREDECESSOR_CLEANUP_UNPROVEN: preserve original work and pending retry; no redispatch or repair replay.");
    this.name = "RetryCleanupError";
  }
}
/** A fresh kernel assessment AND the recorder's immutable launch pin are
 * required. Native root close never supplies descendant settlement. */
export function assessRetryPredecessors(evidence: readonly RetryPredecessorEvidence[]): ProcessTreeInventory[] {
  try {
    if (!evidence.length) throw new RetryCleanupError();
    let snapshot: ProcessSnapshot | undefined;
    const assessed: ProcessTreeInventory[] = [];
    for (const pin of evidence) {
      if (!pin.file || !path.isAbsolute(pin.file) || !pin.launchId) throw new RetryCleanupError();
      const result = JSON.parse(fs.readFileSync(pin.file, "utf8"));
      const trees = result.processTrees ?? (result.processTree ? [result.processTree] : []);
      if (result.schemaVersion !== 1 || phaseSettlement(result) !== "closed_failure" || result.status !== "complete"
        || result.settlement !== pin.settlement || result.launchId !== pin.launchId || result.agentName !== pin.agentName
        || result.taskSha256 !== pin.taskSha256 || result.pid !== pin.pid || !trees.length
        || result.pid !== trees.at(-1)?.rootPid || processTreesDigest(trees) !== pin.treesSha256) throw new RetryCleanupError();
      if (pin.settlement === "transport_read_only" && (!pin.safetySha256
        || createHash("sha256").update(JSON.stringify(result.actionEvidence)).digest("hex") !== pin.safetySha256
        || result.actionEvidence?.replacementSafety && result.actionEvidence.replacementSafety.launchId !== pin.launchId)) throw new RetryCleanupError();
      for (const tree of trees) {
        if (tree.launchId !== pin.launchId || tree.phaseId !== pin.file) throw new RetryCleanupError();
        const current = assessProcessTree(tree, tree.nativeJob || tree.ownership ? { rows: [] } : (snapshot ??= snapshotProcesses()));
        if (current.status !== "clean") throw new RetryCleanupError();
        assessed.push(current);
      }
    }
    return assessed;
  } catch { throw new RetryCleanupError(); }
}

export type PhaseSettlement = "result" | "closed_failure" | "never_dispatched" | "ambiguous";
/** Host publication settlement is not semantic success. All lifecycle consumers
 * use these same phase facts plus the independently assessed member inventory. */
export function phaseSettlement(result: any): PhaseSettlement {
  if (result?.kind !== "subagent-phase-result") return "ambiguous";
  if (result.status === "incomplete" && result.settlement === "never_dispatched" && result.pid === undefined
    && result.processTree === undefined && result.processTrees === undefined && result.eventCount === 0 && result.result === undefined) return "never_dispatched";
  if (result.status === "incomplete" && result.settlement === "closed" && result.result === undefined) return "closed_failure";
  if (result.status === "complete") {
    if (result.settlement === "infrastructure_no_tools" || result.settlement === "provider_refused_read_only" || result.settlement === "transport_read_only") return result.result === undefined ? "closed_failure" : "ambiguous";
    if (result.settlement !== undefined || !result.result || !Number.isInteger(result.result.exitCode)) return "ambiguous";
    if (result.result.admissionAttemptId) {
      try { const attempt = RunAdmissionStore.inspectAttempt(result.result.admissionAttemptId);
        if (!cleanAttempt(attempt)) return "ambiguous";
        if (!attempt.logicalComplete) return "closed_failure";
      } catch { return "ambiguous"; }
    }
    return result.result.exitCode === 0 ? "result" : "closed_failure";
  }
  return "ambiguous";
}
export function readRunProcessTrees(runDir: string, observe?: Parameters<typeof assessTreeWithObserver>[1], options: { preDispatch?: boolean } = {}): { status: ProcessTreeInventory["status"]; trees: ProcessTreeInventory[]; reasons: string[]; phases: Array<{ file: string; settlement: PhaseSettlement; rootPids: number[] }> } {
  const trees: ProcessTreeInventory[] = [], reasons: string[] = [], phases: Array<{ file: string; settlement: PhaseSettlement; rootPids: number[] }> = [];
  // New schema projections never reinterpret nested inventories/sidecars or
  // query a global process census. Legacy history below remains read-only.
  if (fs.existsSync(path.join(runDir, "admission.json")) || RunAdmissionStore.retainedOutcome(runDir)) {
    try {
      const snapshot = RunAdmissionStore.inspect(runDir);
      for (const a of snapshot.attempts) {
        const settlement: PhaseSettlement = cleanAttempt(a) ? a.model === "success" && !a.refusal && !snapshot.facts.some(f => f.attemptId === a.id && f.code === "EXECUTOR_HANDOFF_PENDING") ? "result" : "closed_failure"
          : !a.consumed && a.transportDrained && a.cleanupComplete && ["no_adapter", "observer_only"].includes(a.ownership) ? "never_dispatched" : "ambiguous";
        phases.push({ file: a.resultFile ? path.basename(a.resultFile) : a.id, settlement, rootPids: a.tree?.rootPid ? [a.tree.rootPid] : [] });
        if (a.tree) trees.push(structuredClone(a.tree));
        if (!resourceClosed(a)) reasons.push(`${a.id}:resource_closure_unproven`);
      }
      return { status: reasons.length ? trees.some(t => t.status === "survivors") ? "survivors" : "unknown" : "clean", trees, phases, reasons };
    } catch { return { status: "unknown", trees, phases, reasons: ["admission_authority_unavailable"] }; }
  }
  try {
    const names = fs.readdirSync(runDir).filter(name => /^phase-.*\.result\.json$/i.test(name));
    if (!names.length) return { status: "unknown", trees, phases, reasons: ["missing_phase_generation_inventory"] };
    let snapshot: ProcessSnapshot | undefined;
    for (const name of names) {
      const result = JSON.parse(fs.readFileSync(path.join(runDir, name), "utf8"));
      // Only an explicit host-owned pre-spawn refusal proves no tree existed.
      // A missing PID/inventory by itself is still UNKNOWN.
      const settlement = phaseSettlement(result);
      const inventories = Array.isArray(result.processTrees) && result.processTrees.length ? result.processTrees : [result.processTree];
      phases.push({ file: name, settlement, rootPids: inventories.filter(Boolean).map((tree: ProcessTreeInventory) => tree.rootPid) });
      if (settlement === "never_dispatched") continue;
      if (result.kind !== "subagent-phase-result" || result.pid !== inventories.at(-1)?.rootPid || !["running", "complete", "incomplete"].includes(result.status)) reasons.push(`${name}:invalid_tree_binding`);
      if (settlement === "ambiguous") reasons.push(`${name}:unsettled_phase`);
      for (const inventory of inventories) {
        // Restored evidence can only consume facts from its original launch
        // and phase, not a copied settlement from another publication.
        const bound = inventory && typeof result.launchId === "string" && result.launchId.length > 0 && inventory.launchId === result.launchId && inventory.phaseId === path.join(runDir, name);
        if (!bound) reasons.push(`${name}:unbound_generation_inventory`);
        const boundInventory = inventory && { ...inventory, ...(!bound ? { settledMembers: undefined, unknown: [...(inventory.unknown ?? []), "unbound_generation_inventory"] } : {}) };
        const tree = observe ? assessTreeWithObserver(boundInventory, observe) : assessProcessTree(boundInventory, inventory?.nativeJob || inventory?.ownership ? { rows: [] } : (snapshot ??= snapshotProcesses()));
        const resultTrees = result.result?.processTrees ?? (result.result?.processTree ? [result.result.processTree] : []);
        if (resultTrees.length && !resultTrees.some((r: ProcessTreeInventory) => r.rootPid === tree.rootPid && r.rootBorn === tree.rootBorn && JSON.stringify(r.members) === JSON.stringify(tree.members))) reasons.push(`${name}:result_tree_binding_changed`);
        trees.push(tree);
        if (tree.status !== "clean") reasons.push(`${name}:${tree.status}`);
      }
    }
    let manifest: any;
    try { manifest = JSON.parse(fs.readFileSync(path.join(runDir, "state.json"), "utf8")); }
    catch (error) {
      // Visible-main publishes the planner before allocating the executor
      // manifest. Only a caller's validated pre-dispatch checkpoint permits
      // that explicit boundary; phase settlement/bindings above still apply.
      if (!options.preDispatch || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      manifest = { phases: [] };
    }
    if (!Array.isArray(manifest.phases)) reasons.push("missing_phase_manifest");
    else for (const phase of manifest.phases) if (["running", "done", "detached", "ambiguous-completion"].includes(phase.status)
      && !names.some(name => name.startsWith(`phase-${phase.index}-`))) reasons.push(`missing_phase_inventory:${phase.index}`);
  } catch { reasons.push("unreadable_phase_generation_inventory"); }
  return { status: reasons.length ? trees.some(tree => tree.status === "survivors") ? "survivors" : "unknown" : "clean", trees, phases, reasons };
}
