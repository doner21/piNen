/** Inspection only. No migration, creation, rewriting, or authorization. Known
 * charges are retained independently of malformed/missing ownership evidence. */
import fs from "node:fs";
import path from "node:path";
export interface LegacyAdmission { readonly admission: "inspection_only"; readonly knownCharges?: number; readonly roots: readonly string[]; readonly reasons: readonly string[] }
export function readLegacyAdmission(directory: string): LegacyAdmission {
  const reasons: string[] = [], roots = new Set<string>(); let reserved: number | undefined;
  const read = (name: string): any => { try {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync.native(file).toLowerCase() !== path.resolve(file).toLowerCase()) throw new Error();
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { reasons.push(`${name}:unavailable`); return undefined; } };
  const previous = read("admission.json");
  const recordedCharges = Array.isArray(previous?.attempts) ? new Set(previous.attempts.filter((a: any) => a?.consumed === true && typeof a.id === "string" && a.id).map((a: any) => a.id)).size : 0;
  const budget = read("spawn-budget.json");
  // Preserve the positively recorded charge even when other fields are bad.
  if (Number.isSafeInteger(budget?.reserved) && budget.reserved >= 0) reserved = budget.reserved;
  if (budget?.version !== 1 || !Number.isSafeInteger(budget?.cap) || budget.cap < 1 || reserved === undefined || budget.historicalOwnershipUnproven) reasons.push("legacy_budget_unbound");
  const manifest = read("state.json");
  if (!Array.isArray(manifest?.phases)) reasons.push("legacy_manifest_unknown");
  let names: string[] = [];
  try { names = fs.readdirSync(directory).filter(n => /^phase-.*\.result\.json$/i.test(n)); } catch { reasons.push("legacy_directory_unavailable"); }
  for (const name of names) {
    const phase = read(name); if (!phase) continue;
    const trees = [...(Array.isArray(phase.processTrees) ? phase.processTrees : phase.processTree ? [phase.processTree] : []),
      ...(Array.isArray(phase.result?.processTrees) ? phase.result.processTrees : phase.result?.processTree ? [phase.result.processTree] : [])];
    for (const tree of trees) {
      if (Number.isSafeInteger(tree?.rootPid) && tree.rootPid > 0 && typeof tree.rootBorn === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/.test(tree.rootBorn)) roots.add(`${tree.rootPid}:${tree.rootBorn}`);
      else reasons.push(`${name}:unknown_identity`);
      if (!phase.launchId || tree?.launchId !== phase.launchId || tree?.phaseId !== path.join(directory, name)
        || tree?.status !== "clean" || !Array.isArray(tree.unknown) || tree.unknown.length) reasons.push(`${name}:ownership_unbound`);
    }
    if (!trees.length && !(phase.kind === "subagent-phase-result" && phase.status === "incomplete" && phase.settlement === "never_dispatched"
      && phase.eventCount === 0 && phase.pid === undefined && phase.result === undefined)) reasons.push(`${name}:dispatch_unknown`);
  }
  // Lower bound only: reservations and observed identities may describe the
  // same launches. Addition would double count; absence never fabricates zero.
  const lower = Math.max(recordedCharges, roots.size);
  const known = Math.max(reserved ?? 0, lower) > 0 ? Math.max(reserved ?? 0, lower) : undefined;
  return Object.freeze({ admission: "inspection_only", ...(known === undefined ? {} : { knownCharges: known }), roots: Object.freeze([...roots]), reasons: Object.freeze([...new Set([...reasons, "legacy_not_migrated"])]) });
}
