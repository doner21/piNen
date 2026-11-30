// Exact hash-checked original PUBLIC partial source, copied into owned scratch.
// No prior run authority, model invocation, replay/adoption or original writes.
process.env.ITEMS23_STATUS_BASELINE='1';
await import('./status-isolation.test.mjs');
