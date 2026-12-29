import { id } from './protocol.mjs';

export const MAX_ASSIGNMENTS = 8;
const policy = 'redacted';

// Do not trust legacy rows, broad grants, configuration defaults, or a
// partially valid set. The query bounds even corrupted/excessive results.
export async function assignments(db, bot) {
  if (!id(bot)) return null;
  const { results } = await db.prepare('SELECT subject, policy FROM viewer_assignments WHERE bot = ? LIMIT ?')
    .bind(bot, MAX_ASSIGNMENTS + 1).all();
  if (!Array.isArray(results) || results.length > MAX_ASSIGNMENTS) return null;
  const subjects = new Set();
  for (const row of results) {
    if (!id(row?.subject) || row.policy !== policy || subjects.has(row.subject)) return null;
    subjects.add(row.subject);
  }
  return subjects;
}

export async function current(db, sub, bot) {
  return id(sub) && !!(await assignments(db, bot))?.has(sub);
}

// Introduce only the one supported policy. Enforce the cap in the write as
// well as on reads. An existing assignment is idempotent, not an upgrade.
export async function assign(db, sub, bot) {
  if (!id(sub)) return false;
  const set = await assignments(db, bot);
  if (!set) return false;
  if (set.has(sub)) return true;
  if (set.size === MAX_ASSIGNMENTS) return false;
  await db.prepare(`INSERT INTO viewer_assignments (bot, subject, policy)
    SELECT ?, ?, 'redacted' WHERE (SELECT count(*) FROM viewer_assignments WHERE bot = ?) < ?
    ON CONFLICT(bot, subject) DO NOTHING`).bind(bot, sub, bot, MAX_ASSIGNMENTS).run();
  return current(db, sub, bot);
}
