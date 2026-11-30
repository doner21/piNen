// The common final preparation gate. Internal function dependencies are offline
// source-test seams only; neither requests nor configs select validators.
export async function checkPreparedSetup(c, operations) {
  await c.check('prepared.config', operations.config);
  await c.check('prepared.environment', operations.environment);
  await c.check('prepared.admission', operations.admission, ['prepared.environment']);
  await c.check('prepared.scripts', operations.scripts);
  await c.check('prepared.sdk', operations.sdk, ['prepared.environment', 'prepared.admission']);
  await c.check('prepared.metadata', operations.metadata, ['prepared.environment']);
  return c.report();
}
export function mayDispatchSetup(report, dryRun) {
  return dryRun !== true && report?.schemaVersion === 1 && report.status === 'ready'
    && Array.isArray(report.checks) && report.checks.every(row => ['ok', 'not-applicable'].includes(row.status));
}
