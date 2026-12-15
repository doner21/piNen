import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ai = 'node_modules/@earendil-works/pi-ai/';
const hash = value => createHash('sha256').update(value).digest('hex');
const manifest = ['manifest.json', 'manifest-tui.json'].flatMap(file =>
  JSON.parse(fs.readFileSync(new URL(file, import.meta.url))).files);
export const bundle = 'dist/bundle/chunks/chunk-OJP47DM6.js';
export const rawFd = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"]})';
export const hiddenFd = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"],windowsHide:true})';
export const overlayFiles = [...manifest, ...['client.mjs','presentation.cjs','private-state.mjs','protocol.mjs','selector.cjs'].map(name => {
  const row = manifest.find(entry => entry.file === `dist/shared-login/${name}`);
  return { ...row, file: ai + row.file };
})];

// Build the reviewed hand patch without going through either installer or
// creating a receipt. The older console-hiding fix changed only one chunk.
export function writePreviousOverlay(root, { hideAutocomplete = false } = {}) {
  for (const { file, before, after, added, spans } of overlayFiles) {
    const target = path.join(root, file);
    let text = added;
    if (before === null) assert.ok(!fs.existsSync(target), file);
    else {
      const stock = fs.readFileSync(target);
      assert.equal(hash(stock), before, file);
      const lines = stock.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
      for (const span of [...spans].reverse()) lines.splice(span.at, span.remove, span.lines);
      text = lines.join('');
    }
    assert.equal(hash(text), after, file);
    if (hideAutocomplete && file === bundle) {
      assert.equal(text.split(rawFd).length, 2);
      text = text.replace(rawFd, hiddenFd);
      assert.equal(hash(text), 'c2760700994ad3c3f1727c90e6dbfb8856b6a423e833faa480a27a86edbc41e1');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
}
