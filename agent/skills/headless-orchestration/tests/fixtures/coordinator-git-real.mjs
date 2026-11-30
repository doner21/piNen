// Real preserved-history fixture; no source commits, substitute listings or bytes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const { gitFiles, nulRecords, readPinnedCheckoutFile, readPinnedObserver } = require('../../scripts/freeze-inputs.cjs');
export const baseline = '5c8c979c70d509720b300c19116c9c2919c4e43c';
export const source = path.resolve(process.env.ITEMS23_SOURCE);
export const installation = path.resolve(process.env.ITEMS23_FROZEN);
export const scratch = path.resolve(process.env.ITEMS23_SCRATCH);
export const runtime = require('../../../../extensions/lib/runtime-freshness.cjs');
for (const p of [source, installation, scratch, process.env.PSModuleAnalysisCachePath && path.dirname(process.env.PSModuleAnalysisCachePath)]) runtime.physical(p);
assert.equal(process.env.ProgramFiles, 'C:/Program Files');
assert.equal(process.env.LOCALAPPDATA, 'C:/Users/you/AppData/Local');
for (const p of ['Git/bin', 'Git/cmd', 'nodejs', 'System32']) assert.ok(process.env.PATH.includes(p));
export const textGit = (root, args, input) => fs.readFileSync(gitFiles(root, args, input).stdout, 'utf8').trim();
export const allowed = relative => relative === 'pi-orchestrator-extension/package.json'
  || relative.startsWith('pi-orchestrator-extension/src/')
  || relative === 'pi-orchestrator-extension/native/windows-job-observer.cs'
  || ['runtime-binding.cjs', 'client.mjs', 'selector.cjs', 'private-state.mjs', 'protocol.mjs', 'presentation.cjs', 'patches/runtime-policy.json'].some(n => relative === 'agent/shared-login/' + n)
  || /^agent\/extensions\/(?:subagent\.ts|lib\/[^/]+\.(?:ts|cjs))$/.test(relative)
  || relative.startsWith('agent/skills/headless-orchestration/scripts/');
function copyPhysical(from, to) {
  runtime.physical(from);
  fs.cpSync(from, to, { recursive: true, errorOnExist: true, force: false, filter(file) {
    runtime.physical(file); return true;
  } });
}
export function realCheckout(name) {
  const root = path.join(scratch, name); assert.equal(fs.existsSync(root), false); fs.mkdirSync(root); runtime.physical(root);
  // Independent physical copy of ALL Git history/index/refs; no shared object
  // store, shallow clone, thinning, source/index write or history transformation.
  copyPhysical(path.join(source, '.git'), path.join(root, '.git'));
  assert.equal(textGit(root, ['rev-parse', 'HEAD']), baseline);
  const listing = gitFiles(root, ['ls-tree', '-r', '--name-only', '-z', baseline]);
  assert.ok(listing.completion.stdoutBytes > 1048576, 'actual current-sized history must exceed the old captured buffer');
  const names = [...nulRecords(listing.stdout)]; assert.equal(names.length, 19609);
  const publicFiles = names.filter(allowed);
  // Checkout only public source and applicable attributes from the preserved
  // baseline, using Git's actual checkout/clean-filter semantics, never archive.
  const checkout = names.filter(n => allowed(n) || n === '.gitattributes' || n.endsWith('/.gitattributes'));
  textGit(root, ['read-tree', baseline]);
  textGit(root, ['checkout-index', '--ignore-skip-worktree-bits', '-z', '--stdin'], Buffer.from(checkout.join('\0') + '\0'));
  const observer = readPinnedCheckoutFile(root, baseline, 'pi-orchestrator-extension/native/windows-job-observer.cs');
  const helper = 'pi-orchestrator-extension/native/.build/windows-job-observer-' + observer.sha256 + '.exe';
  const from = runtime.physical(path.join(installation, helper));
  fs.mkdirSync(path.dirname(path.join(root, helper)), { recursive: true }); fs.copyFileSync(from, path.join(root, helper), fs.constants.COPYFILE_EXCL);
  const facts = { pinnedPublicBaseline: baseline, candidate: 'UNCOMMITTED repair07 transport/functions; NOT baseline HEAD code',
    trackedPaths: names.length, listingBytes: listing.completion.stdoutBytes, enumeration: listing,
    declaredPublicInstallation: installation, sourceRoot: root, publicFiles: publicFiles.length };
  fs.writeFileSync(path.join(scratch, name + '-facts.json'), JSON.stringify(facts, null, 2), { flag: 'wx' });
  return { root, facts, publicFiles };
}
