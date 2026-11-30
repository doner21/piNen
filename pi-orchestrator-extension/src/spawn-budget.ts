/** Read-only compatibility projection. Physical authorization belongs exclusively
 * to RunAdmissionStore and worker-launch. Missing evidence never means zero. */
import { inspectRunAccounting } from "./run-admission";
export function readRunSpawnCount(directory: string): number {
  const count = inspectRunAccounting(directory).consumed;
  if (count === undefined) throw new Error("RUN_ADMISSION_ACCOUNTING_UNKNOWN");
  return count;
}
