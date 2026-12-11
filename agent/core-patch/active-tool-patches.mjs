import fs from 'node:fs';
import path from 'node:path';

// Follow the real bin graph, never select a stale chunk by its filename.
export function activeGraph(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const entry = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.pi;
  if (!entry) throw Error('ACTIVE_BIN_MISSING');
  const seen = new Map();
  function visit(file) {
    file = path.resolve(root, file);
    if (path.relative(root, file).startsWith('..') || !file.endsWith('.js')) throw Error('ACTIVE_GRAPH_OUTSIDE_PACKAGE');
    if (seen.has(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    seen.set(file, text);
    // Emitted ESM imports (static/dynamic) and the bin's createRequire bridge.
    const refs = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.[^"']+\.js)["']/g;
    for (const match of text.matchAll(refs)) visit(path.resolve(path.dirname(file), match[1]));
    for (const match of text.matchAll(/createRequire\(import\.meta\.url\)\(["'](\.[^"']+\.js)["']\)/g)) visit(path.resolve(path.dirname(file), match[1]));
  }
  visit(entry);
  return seen;
}

export function activeToolPatches(root, { includeAutocomplete = true } = {}) {
  const graph = activeGraph(root);
  const patches = [];
  for (const [tool, executable, alias] of [['Grep', 'rg', 'spawn6'], ['Find', 'fd', 'spawn5']]) {
    const definition = `function create${tool}ToolDefinition(`;
    const candidates = [...graph].filter(([, text]) => text.includes(definition));
    if (candidates.length !== 1) throw Error(`ACTIVE_${tool}_DEFINITION_AMBIGUOUS:${candidates.length}`);
    const [file, text] = candidates[0];
    // This supported maintenance case targets the CURRENT minified call shape.
    // A different binding/options/function shape must be reviewed, not guessed.
    const start = text.indexOf(definition), end = text.indexOf(`function create${tool}Tool(`, start);
    const body = text.slice(start, end);
    const find = `${alias}(${executable}Path,args,{stdio:["ignore","pipe","pipe"]})`;
    const replace = `${alias}(${executable}Path,args,{stdio:["ignore","pipe","pipe"],windowsHide:true})`;
    const calls = [...body.matchAll(new RegExp(`\\b\\w+\\(${executable}Path,args,`, 'g'))];
    if (end < start || text.split(definition).length !== 2 || calls.length !== 1 ||
        !text.includes(`import{spawn as ${alias}}from"child_process"`) ||
        !body.includes(`ensureTool("${executable}")`) ||
        !(body.includes(find) || body.includes(replace))) throw Error(`ACTIVE_${tool}_SPAWN_DRIFT`);
    let patch = patches.find(p => p.file === path.relative(root, file));
    if (!patch) { patch = { file: path.relative(root, file), edits: [] }; patches.push(patch); }
    patch.edits.push({ desc: `active bundle: ${executable} spawn windowsHide:true`, find, replace, sentinel: replace, strict: true });
  }
  if (includeAutocomplete) {
    const autocomplete = activeAutocompletePatch(root, graph);
    const target = patches.find(p => p.file === autocomplete.file);
    if (target) target.edits.push(...autocomplete.edits);
    else patches.push(autocomplete);
  }
  return patches;
}

export function activeAutocompletePatch(root, graph = activeGraph(root)) {
  const definition = 'async function walkDirectoryWithFd(';
  const candidates = [...graph].filter(([, text]) => text.includes(definition));
  if (candidates.length !== 1) throw Error(`ACTIVE_AUTOCOMPLETE_DEFINITION_AMBIGUOUS:${candidates.length}`);
  const [file, text] = candidates[0];
  const start = text.indexOf(definition);
  const end = text.indexOf('var CombinedAutocompleteProvider=class', start);
  const body = text.slice(start, end);
  const find = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"]})';
  const replace = 'spawn(fdPath,args,{stdio:["ignore","pipe","pipe"],windowsHide:true})';
  if (end <= start || text.split(definition).length !== 2 ||
      [...body.matchAll(/\b\w+\(fdPath,args,/g)].length !== 1 ||
      !/import\{spawn\}from"(?:node:)?child_process"/.test(text) ||
      !body.includes('--base-directory') || !body.includes('--max-results') ||
      !(body.includes(find) || body.includes(replace))) throw Error('ACTIVE_AUTOCOMPLETE_SPAWN_DRIFT');
  return { file: path.relative(root, file), edits: [{ desc: 'active bundle: @ autocomplete fd spawn windowsHide:true', find, replace, sentinel: replace, strict: true }] };
}
