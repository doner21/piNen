// New cache-isolated fixture against the unchanged public pre-repair helper;
// never starts/adopts an old terminal or executes its old fixture launcher.
process.env.REPAIR05_HELPER_RED='1';
await import('./test-coordinator-packaging.mjs');
