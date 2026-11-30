// Rebuild the reviewed source delta from stock npm 0.87.1 and the PC2 file inventory.
// Usage: node build-manifest.mjs <stock-package-root> <PC2-inventory-directory> <new-output-dir> [tui]
import * as fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { isTarget, assertStockVersion } from './install.mjs';
const [, , stock, overlay, output, segment, ...extra] = process.argv;
const tui = segment === 'tui';
const hash = b => createHash('sha256').update(b).digest('hex');
const decode = b => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
if (!stock || !overlay || !output || (segment && !tui) || extra.length) throw new Error('Expected stock package root, PC2 inventory directory, new output directory and optional tui');
assertStockVersion(stock);
const inventory = fs.readFileSync(path.join(overlay, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/).map(line => {
  const match = /^([a-f0-9]{64}) \*\.\/(.+)$/.exec(line);
  if (!match || !isTarget(match[2])) throw new Error('Unexpected inventory row');
  return { file: match[2], after: match[1] };
});
if (inventory.length !== (tui ? 21 : 73) || new Set(inventory.map(x => x.file.toLowerCase())).size !== inventory.length) throw new Error('Unexpected inventory size or duplicate');
if (tui) {
  const primary = JSON.parse(fs.readFileSync(new URL('./manifest.json', import.meta.url)));
  for (let i = inventory.length - 1; i >= 0; i--) {
    const entry = inventory[i];
    if (!entry.file.startsWith('node_modules/@earendil-works/pi-ai/dist/shared-login/')) continue;
    const source = primary.files.find(x => 'node_modules/@earendil-works/pi-ai/' + x.file === entry.file);
    if (source?.before !== null || source.after !== entry.after || hash(fs.readFileSync(path.join(overlay, 'files', entry.file))) !== entry.after) throw new Error(`Unexpected shared-login mirror: ${entry.file}`);
    inventory.splice(i, 1);
  }
  if (inventory.length !== 16 || inventory.some(x => !x.file.startsWith('node_modules/@earendil-works/pi-tui/dist/'))) throw new Error('Unexpected pi-tui inventory');
}
const temp = fs.mkdtempSync(path.join(tmpdir(), 'pi-overlay-diff-'));
try {
  const files = inventory.map(({ file, after }) => {
    const post = fs.readFileSync(path.join(overlay, 'files', file));
    if (hash(post) !== after) throw new Error(`PC2 inventory hash mismatch: ${file}`);
    const source = path.join(stock, file);
    const pre = fs.existsSync(source) ? fs.readFileSync(source) : null;
    if (!pre) return { file, before: null, after, added: decode(post) };
    if (hash(pre) === after) throw new Error(`No difference: ${file}`);
    const oldLines = lines(decode(pre)), newLines = lines(decode(post));
    const oldFile = path.join(temp, 'before'), newFile = path.join(temp, 'after');
    fs.writeFileSync(oldFile, pre); fs.writeFileSync(newFile, post);
    const args = ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--no-textconv', '--no-ext-diff', '--unified=0', '--text', '--', oldFile, newFile];
    const diff = spawnSync('git', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    if (diff.status !== 1) throw new Error(`Git diff unavailable: ${file}`);
    // Reconstruct each hunk from the original UTF-8 bytes, not Git stdout (which can normalize line endings).
    const spans = [...diff.stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(([, oldLine, oldCount = '1', newLine, newCount = '1']) => {
      const at = Number(oldLine) - (Number(oldCount) === 0 ? 0 : 1);
      const next = Number(newLine) - (Number(newCount) === 0 ? 0 : 1);
      return { at, remove: Number(oldCount), lines: newLines.slice(next, next + Number(newCount)).join('') };
    });
    let cursor = 0, result = '';
    for (const span of spans) { result += oldLines.slice(cursor, span.at).join('') + span.lines; cursor = span.at + span.remove; }
    result += oldLines.slice(cursor).join('');
    if (!spans.length || hash(result) !== after) throw new Error(`Delta reconstruction mismatch: ${file}`);
    return { file, before: hash(pre), after, spans };
  });
  if (files.filter(x => x.before === null).length !== (tui ? 4 : 19)) throw new Error('Unexpected stock layout');
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, tui ? 'manifest-tui.json' : 'manifest.json'), JSON.stringify({ schema: 1, package: '@earendil-works/pi-coding-agent', version: '0.87.1', files }, null, 2) + '\n', { flag:'wx' });
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
