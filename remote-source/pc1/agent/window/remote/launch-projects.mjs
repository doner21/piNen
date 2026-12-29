import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, opendirSync, realpathSync } from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { PROJECT_LIMIT, projectChoice, projectLabel } from './web/newbot-wire.mjs';

const OFFER_MS = 90_000;
const system = /^(?:windows(?:\.old)?|winnt|system32|syswow64|program files(?: \(x86\))?|programdata|appdata|recovery|system volume information|\$recycle\.bin|\.pi|\.ssh|\.git)$/i;
const osRoot = /^(?:bin|sbin|etc|dev|proc|sys|run|usr|lib(?:32|64)?|boot|system|library|private|var)$/i;
const refused = () => new Error('Project unavailable');
const stat = p => lstatSync(p,{bigint:true,throwIfNoEntry:false});
const same = (a,b) => !!b?.isDirectory() && !b.isSymbolicLink() && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;

export const allowedWindowsProjectVolume = root => /^[a-ce-z]:\\$/i.test(root);

// Keep the identity of every path component, not just a prefix or the leaf.
function snapshot(path) {
  const {root} = parse(path);
  if (!root || root === path || resolve(path) !== path || (process.platform === 'win32' && !allowedWindowsProjectVolume(root))) throw refused();
  const parts = path.slice(root.length).split(sep);
  if ((process.platform !== 'win32' && osRoot.test(parts[0])) || parts.some(p=>system.test(p) || /[:;\x00-\x1f]/.test(p) || /[. ]$/.test(p))) throw refused();
  let at = root;
  const chain = [];
  for (const part of ['',...parts]) {
    at = join(at,part);
    const st = stat(at);
    if (!st?.isDirectory() || st.isSymbolicLink() || st.ino === 0n) throw refused();
    chain.push([at,st]);
  }
  if (realpathSync.native(path) !== path || !chain.every(([p,s])=>same(s,stat(p)))) throw refused();
  return {path,chain,identity:chain.at(-1)[1]};
}
function current(dir) {
  return dir.chain.every(([p,s])=>same(s,stat(p))) && realpathSync.native(dir.path) === dir.path &&
    dir.chain.every(([p,s])=>same(s,stat(p)));
}

// withPinned is the trusted local window adapter's directory holder. Its
// callback runs while the checked Windows directory and ancestors cannot be
// renamed. Rechecks alone are not a substitute for this at a side-effect edge.
export function launchProjects(roots = [], {withPinned, now = Date.now} = {}) {
  const candidates = [], paths = new Set(), labelCounts = new Map();
  for (const row of Array.isArray(roots) ? roots.slice(0,16) : []) {
    try {
      if (!projectLabel(row?.label) || typeof row.path !== 'string' || paths.has(row.path)) continue;
      candidates.push({...snapshot(row.path),label:row.label});
      paths.add(row.path);
      const key = row.label.toUpperCase();
      labelCounts.set(key,(labelCounts.get(key) ?? 0)+1);
    } catch { /* Misconfigured roots offer nothing. */ }
  }
  // Neither destination wins a duplicate label just because it was listed first.
  const configured = candidates.filter(row=>labelCounts.get(row.label.toUpperCase()) === 1);
  const byId = new Map();
  function prune() { for (const [key,row] of byId) if (row.expires <= now()) byId.delete(key); }
  function list() {
    prune();
    const result = {roots:[],folders:[]};
    const expires = now() + OFFER_MS;
    const add = (dir,role,root) => {
      const id = randomUUID();
      byId.set(id,{dir,role,expires});
      result[role === 'root' ? 'roots' : 'folders'].push({id,...(root ? {root} : {}),label:dir.label});
      return id;
    };
    for (const root of configured) {
      try { if (current(root)) add(root,'root'); } catch {}
    }
    for (const offered of result.roots) {
      const root = byId.get(offered.id).dir;
      let listing, inspected = 0;
      try {
        listing = opendirSync(root.path);
        while (result.roots.length + result.folders.length < PROJECT_LIMIT && inspected++ < 4096) {
          const ent = listing.readSync();
          if (!ent) break;
          if (!ent.isDirectory() || !projectLabel(ent.name)) continue;
          try {
            const dir = snapshot(join(root.path,ent.name));
            if (current(root)) add({...dir,label:ent.name},'folder',offered.id);
          } catch { /* A racing or aliased entry is not offered. */ }
        }
      } catch {} finally { listing?.closeSync(); }
    }
    while (byId.size > 4 * PROJECT_LIMIT) byId.delete(byId.keys().next().value);
    return result;
  }
  function select(choice) {
    if (!projectChoice(choice) || typeof withPinned !== 'function') throw refused();
    const row = byId.get(choice.folder ?? choice.root);
    if (!row || row.expires <= now() || row.role !== (choice.folder ? 'folder' : 'root') || !current(row.dir)) throw refused();
    const dest = choice.folder ? row.dir.path : join(row.dir.path,choice.name);
    if (!choice.folder && (dirname(dest) !== row.dir.path || stat(dest))) throw refused();
    return {row,dest};
  }
  return Object.freeze({list, available(choice) { try { select(choice); return true; } catch { return false; } },
    // An authenticated saved session may reuse its original, still-approved
    // immediate child directory. Revive never creates a missing project.
    async resume(path,fresh,launch){
      const root=configured.find(r=>r.path===dirname(path));
      if(!root||!projectLabel(parse(path).base)||!current(root)||!fresh()||typeof withPinned!=='function')throw refused();
      const dir=snapshot(path);
      return withPinned(path,async()=>{
        let spawned=false;
        const verify=()=>current(root)&&current(dir)&&fresh();
        const admitSpawn=()=>{if(spawned||!verify())return false;spawned=true;return true;};
        if(!verify())throw refused();
        return launch(path,verify,admitSpawn);
      },dir.identity);
    },
    async use(choice, fresh, launch) {
      const {row,dest} = select(choice);
      const check = () => fresh() && current(row.dir);
      return withPinned(row.dir.path,async () => {
        if (!check() || now() >= row.expires) throw refused();
        if (row.role === 'root') mkdirSync(dest,{mode:0o700}); // never recursive, never replace
        const dir = row.role === 'root' ? snapshot(dest) : row.dir;
        const checkedLaunch = () => {
          let spawned = false;
          const verify = () => (spawned || now() < row.expires) && check() && (dir === row.dir || current(dir));
          // The listing admits the spawn once. Bootstrap still needs the
          // live permit and the same pinned directories, not a live listing.
          const admitSpawn = () => {
            if (spawned || !verify()) return false;
            spawned = true;
            return true;
          };
          if (!verify()) throw refused();
          return launch(dest,verify,admitSpawn);
        };
        return row.role === 'root' ? withPinned(dest,checkedLaunch,dir.identity) : checkedLaunch();
      },row.dir.identity);
    },
  });
}
