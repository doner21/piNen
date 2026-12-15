import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareInstallation, applyInstallation } from '../patches/install.mjs';
import { canonical } from './run.mjs';
export const installed = path.resolve(process.env.SHARED_LOGIN_TEST_SDK ?? 'C:/Users/you/pi-orch-round10.3-item1-repair-l3-06/evidence/public-sdk');
// Compatibility name for finite installer unit fixtures; same declared public
// input, never a historical frozen/runtime tree.
export const frozen = installed;
export async function prepareGraphs(root, patched = true) {
  const owned = process.env.SHARED_LOGIN_TEST_ROOT;
  const relative = owned && path.relative(canonical(owned), root);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep) || fs.existsSync(root)) throw Error('NEW_OWNED_SCRATCH_REQUIRED');
  canonical(path.dirname(root)); canonical(installed);
  // A physical complete public installation, preserving original relative
  // imports and both bridge locations. Never rewrite module specifiers.
  fs.cpSync(installed, root, { recursive: true, errorOnExist: true, force: false,
    filter(source) { const st = fs.lstatSync(source); if (st.isSymbolicLink() || !(st.isDirectory() || st.isFile())) throw Error('PUBLIC_LINK_REFUSED'); return true; } });
  canonical(root);
  // Public evidence is read-only. Only these newly owned physical fixture
  // files become writable; never alter evidence attributes or ACLs.
  const writable = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name); if (entry.isDirectory()) writable(file); else fs.chmodSync(file, 0o600);
  } };
  writable(root);
  const stage = root + '-stage';
  let manifest;
  if (patched) { manifest = prepareInstallation(root, stage); await applyInstallation(root, stage); }
  const url = rel => pathToFileURL(path.join(root, rel)).href;
  return { root, stage, manifest, modular: url('dist/core/model-runtime.js'), bundle: url('dist/bundle/chunks/chunk-OJP47DM6.js'),
    sdk: url('dist/index.js'), ai: url('node_modules/@earendil-works/pi-ai/dist/models.js'),
    cli: path.join(root, 'dist/bundle/cli.js'), modularCli: path.join(root, 'dist/cli.js') };
}
