// Identical real SDK assertions with exact hash-checked PUBLIC helper partials
// materialized in fresh scratch. No original imports, model calls or replay.
process.env.ITEMS23_HELPER_BASELINE='1';
await import('./headless-sdk-boundary.test.mjs');
