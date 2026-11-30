import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { physical } from '../selector.cjs';
import { hash } from './transform.mjs';
const feature = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./window-feature.json', import.meta.url)), 'utf8'));
const baselines = Object.entries(feature.baselines);
const expectedHash = (entry, undo) => undo ? entry.after : entry.before;
export function transformWindowFeature(relative, bytes, { undo = false } = {}) {
 const entries = baselines.map(([, baseline]) => baseline.files[relative])
  .filter(entry => entry && hash(bytes) === expectedHash(entry, undo));
 if (entries.length !== 1) throw Error('WINDOW_FEATURE_BASELINE_DRIFT');
 const [entry] = entries;
 let text = bytes.toString('utf8');
 for (const op of undo ? [...entry.edits].reverse() : entry.edits) {
  const old = undo ? op.newText : op.oldText, next = undo ? op.oldText : op.newText;
  if (text.split(old).length !== 2) throw Error('WINDOW_FEATURE_ANCHOR_DRIFT');
  text = text.replace(old, next);
 }
 if (hash(Buffer.from(text)) !== (undo ? entry.before : entry.after)) throw Error('WINDOW_FEATURE_RESULT_DRIFT');
 return Buffer.from(text);
}
// Only the two reviewed feature-bearing files. Preflight ALL bytes first;
// resource discovery and private nonauth state remain each baseline's own code.
export function applyWindowFeature(root, { undo = false } = {}) {
 root = physical(root);
 const files = Object.keys(baselines[0][1].files).map(relative => {
  const file = physical(path.join(root, relative)), st = fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1) throw Error('WINDOW_FEATURE_PHYSICAL_FILE_REQUIRED');
  return { relative, file, bytes: fs.readFileSync(file) };
 });
 // Select one complete reviewed shape, never a mixture of individually valid
 // files. Unknown bytes refuse before ANY write, in either direction.
 const matches = baselines.filter(([, baseline]) => files.every(({ relative, bytes }) =>
  baseline.files[relative] && hash(bytes) === expectedHash(baseline.files[relative], undo)));
 if (matches.length !== 1) throw Error('WINDOW_FEATURE_BASELINE_DRIFT');
 const changes = files.map(({ relative, file, bytes }) => ({ file, bytes: transformWindowFeature(relative, bytes, { undo }) }));
 for (const change of changes) fs.writeFileSync(change.file, change.bytes);
 return { featureOnly: true, undo, changedFiles: changes.length, baseline: matches[0][0] };
}
