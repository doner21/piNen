// Bound current SDK fixture against unchanged public pre-repair registration.
process.env.REPAIR05_INDEX_RED='1';
await import('./headless-sdk-boundary.test.mjs');
