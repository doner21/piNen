'use strict';
// Resolve installed user resources without running CLI migration, package install,
// project discovery, or trusting .pi/settings.json. SDK owns manifest/filter rules.
const fs = require('node:fs/promises');
const path = require('node:path');
const w = require('./window.cjs');
const kinds = ['extensions', 'skills', 'prompts', 'themes'];
function projectDeclarations(settings) {
 if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('Invalid declaration settings object.');
 const text = value => typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f]/.test(value);
 const list = value => Array.isArray(value) && value.every(text);
 const result = {};
 for (const kind of kinds) {
  if (!Object.hasOwn(settings, kind)) continue;
  if (!list(settings[kind])) throw Error('Invalid declaration list: ' + kind);
  result[kind] = [...settings[kind]];
 }
 if (Object.hasOwn(settings, 'packages')) {
  if (!Array.isArray(settings.packages)) throw Error('Invalid packages declarations.');
  result.packages = settings.packages.map(entry => {
   if (text(entry)) return entry;
   if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !text(entry.source) ||
    Object.keys(entry).some(key => !['source', 'autoload', ...kinds].includes(key)) ||
    Object.hasOwn(entry, 'autoload') && typeof entry.autoload !== 'boolean') throw Error('Invalid package declaration.');
   const copy = { source: entry.source };
   if (Object.hasOwn(entry, 'autoload')) copy.autoload = entry.autoload;
   for (const kind of kinds) {
    if (!Object.hasOwn(entry, kind)) continue;
    if (!list(entry[kind])) throw Error('Invalid package filter: ' + kind);
    copy[kind] = [...entry[kind]];
   }
   return copy;
  });
 }
 return result;
}
async function createDeclarationReader(request, startupSettings) {
 // Direct/older requests have no provenance. Retain their bounded snapshot;
 // never infer authority from resourceAgentDir, private state or project data.
 if (request.declarationOrigin === undefined) {
  const snapshot = projectDeclarations(startupSettings);
  return async () => projectDeclarations(snapshot);
 }
 const origin = request.declarationOrigin;
 if (!origin || typeof origin.directory !== 'string' || !path.isAbsolute(origin.directory) || typeof origin.settingsPresent !== 'boolean') throw Error('Invalid declaration origin.');
 const directory = await w.checkedDirectory(origin.directory);
 if (w.inside(request.folder, directory)) throw Error('Declaration origin overlaps the untrusted project.');
 const identity = await fs.stat(directory, { bigint: true });
 let previouslyPresent = origin.settingsPresent;
 const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
 const checkDirectory = async () => {
  if (await w.checkedDirectory(directory) !== directory || !same(identity, await fs.stat(directory, { bigint: true }))) throw Error('Declaration directory changed.');
 };
 return async () => {
  await checkDirectory();
  const file = path.join(directory, 'settings.json');
  let before;
  try { before = await fs.lstat(file, { bigint: true }); }
  catch (e) {
   if (e.code !== 'ENOENT') throw e;
   if (previouslyPresent) throw Error('Previously present declaration settings disappeared.');
   await checkDirectory();
   return {}; // Absent at launch stays empty until first observed creation.
  }
  previouslyPresent = true;
  if (!before.isFile() || before.isSymbolicLink()) throw Error('Declaration settings must be a regular non-alias file.');
  const handle = await fs.open(file, 'r');
  let contents;
  try {
   const opened = await handle.stat({ bigint: true });
   if (!opened.isFile() || !same(before, opened)) throw Error('Declaration settings changed during read.');
   contents = await handle.readFile('utf8');
   const after = await fs.lstat(file, { bigint: true });
   if (!after.isFile() || after.isSymbolicLink() || !same(opened, after)) throw Error('Declaration settings changed during read.');
  } finally { await handle.close(); }
  await checkDirectory();
  // Bind directory identity, NOT settings inode: ordinary atomic saves work.
  return projectDeclarations(JSON.parse(contents.replace(/^\uFEFF/, '')));
 };
}
async function resourcePath(file, request) {
 const absolute = path.resolve(file);
 if (w.inside(request.folder, absolute)) throw Error('Window resources must not overlap the untrusted project.');
 const st = await fs.lstat(absolute);
 if (st.isSymbolicLink()) throw Error('Resource aliases are refused.');
 await w.checkedDirectory(st.isDirectory() ? absolute : path.dirname(absolute));
 return absolute;
}
async function checkManifest(file, entry, request) {
 if (!(await fs.stat(file)).isDirectory()) return;
 const manifest = path.join(file,'package.json');
 let pkg;
 try { await resourcePath(manifest,request); pkg = JSON.parse(await fs.readFile(manifest,'utf8')); }
 catch(e) { if(e.code==='ENOENT') return; throw e; }
 for (const kind of kinds) {
  // A settings filter makes this type optional/selected. The SDK remains the
  // authority for glob/filter expansion. Unfiltered literal manifest paths are
  // required roots, not optional capabilities to silently drop when missing.
  if (typeof entry === 'object' && entry[kind] !== undefined) continue;
  for (const declared of pkg.pi?.[kind] || []) {
   if (/^[!+-]/.test(declared) || /[*?{}\[\]]/.test(declared)) continue;
   await resourcePath(path.resolve(file,declared),request);
  }
 }
}
async function installedNpm(source, agentDir, request) {
 const match = source.match(/^npm:((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+)(?:@(.+))?$/);
 if (!match) throw Error('Unsupported required npm package source.');
 const [, name, version] = match;
 // Do not invoke npm root/list (the ordinary SDK fallback spawns a console).
 // Resolve only existing managed or conventional Windows global installs.
 const candidates = [path.join(agentDir,'npm','node_modules',name)];
 if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA,'npm','node_modules',name));
 for (const file of candidates) {
  try {
   await resourcePath(file,request);
   const manifest = path.join(file,'package.json'); await resourcePath(manifest,request);
   const pkg = JSON.parse(await fs.readFile(manifest,'utf8'));
   const semver = require(require.resolve('semver',{paths:[path.dirname(request.piCli)]}));
   if (pkg.name !== name || !pkg.version || version && semver.validRange(version) && !semver.satisfies(pkg.version,version)) throw Error('Required window package version unavailable: ' + source);
   return file;
  } catch(e) { if (e.code !== 'ENOENT') throw e; }
 }
 return undefined;
}
async function discover(sdk, request, settings) {
 const agentDir = await w.checkedDirectory(request.resourceAgentDir || request.agentDir);
 const manager = sdk.SettingsManager.inMemory(settings, { projectTrusted: false });
 const packages = new sdk.DefaultPackageManager({cwd:request.folder,agentDir,settingsManager:manager});
 const installed = [];
 for (const entry of settings.packages || []) {
  const source = typeof entry === 'string' ? entry : entry.source;
  const file = source.startsWith('npm:') ? await installedNpm(source,agentDir,request) : packages.getInstalledPath(source, 'user');
  if (!file) throw Error('Required window package unavailable: ' + source);
  await resourcePath(file, request);
  await checkManifest(file,entry,request);
  installed.push(typeof entry === 'string' ? file : {...entry,source:file});
 }
 // Converting package sources to checked local installations makes the SDK's
 // resolver purely read-only even when offline mode is not set by an embedder.
 const resolvedSettings = {...settings,packages:installed};
 for (const kind of kinds) {
  for (const entry of settings[kind] || []) {
   if (/^[!+-]/.test(entry)) continue; // SDK resource selection patterns
   const file = entry.startsWith('~/') || entry.startsWith('~\\') ? path.join(require('node:os').homedir(),entry.slice(2)) : path.resolve(agentDir,entry);
   await resourcePath(file, request);
  }
 }
 // Make configured local paths absolute relative to the original user agent,
 // not the newly copied private state directory or the opened project.
 for (const kind of kinds) resolvedSettings[kind] = (settings[kind] || []).map(entry => /^[!+-]/.test(entry) ? entry : entry.startsWith('~/') || entry.startsWith('~\\') ? path.join(require('node:os').homedir(),entry.slice(2)) : path.resolve(agentDir,entry));
 const resolver = new sdk.DefaultPackageManager({cwd:request.folder,agentDir,settingsManager:sdk.SettingsManager.inMemory(resolvedSettings,{projectTrusted:false})});
 const resolved = await resolver.resolve(() => Promise.resolve('error'));
 const result = {};
 for (const kind of kinds) {
  result[kind] = [];
  for (const resource of resolved[kind].filter(r=>r.enabled)) result[kind].push(await resourcePath(resource.path,request));
 }
 const adapter = await resourcePath(request.telegramExtension,request);
 const window = await resourcePath(path.join(__dirname,'..','extensions','window','index.ts'),request);
 const compaction = await resourcePath(path.join(__dirname,'..','extensions','context-awareness.ts'),request);
 const overrides = new Set([adapter,window,compaction,path.join(agentDir,'extensions','telegram-pi','index.ts'),path.join(agentDir,'extensions','window','index.ts'),path.join(agentDir,'extensions','context-awareness.ts')].map(p=>p.toLowerCase()));
 result.extensions = [adapter,...result.extensions.filter(p=>!overrides.has(p.toLowerCase())),window,compaction];
 for (const kind of kinds) result[kind] = [...new Map(result[kind].map(p=>[p.toLowerCase(),p])).values()];
 return result;
}
function loaderOptions(base, inventory) {
 return { ...base, additionalExtensionPaths: inventory.extensions, additionalSkillPaths: inventory.skills,
  additionalPromptTemplatePaths: inventory.prompts, additionalThemePaths: inventory.themes };
}
function validateLoaded(loader) {
 if (loader.getExtensions().errors.length ||
  [loader.getSkills(), loader.getPrompts(), loader.getThemes()].some(r => r.diagnostics.some(d => d.type !== 'collision'))) {
  throw Error('Required window resources could not load.');
 }
}
async function createReloadingLoader(sdk, initial, base, rediscover, ownership, registerDisposal, lifecycle) {
 validateLoaded(initial);
 const run = (kind, callback) => ownership ? ownership.run(kind, callback) : callback();
 const ownedBase = { ...base, ...(ownership ? { hostOwnership: ownership } : {}) };
 let current = initial;
 // The bootstrap keeps this exact physical dependency's retirement callback
 // private. Never capture the mutable `current` lookup as cleanup authority.
 registerDisposal?.(() => initial.disposeExtensionLoads());
 // A fresh DefaultResourceLoader does not clear the SDK extension module cache
 // on its first reload. Keep an empty, already-loaded SDK loader solely for the
 // normal public reload cache invalidation, without executing factories twice.
 // All discovery is disabled and settings are the stripped in-memory settings.
 const cacheBoundary = new sdk.DefaultResourceLoader({ ...ownedBase, extensionHostBinding: undefined, extensionFactories: [],
  noContextFiles: true, systemPrompt: '', appendSystemPrompt: [] });
 await cacheBoundary.reload();
 const loader = {
  getExtensions: () => current.getExtensions(),
  getSkills: () => current.getSkills(),
  getPrompts: () => current.getPrompts(),
  getThemes: () => current.getThemes(),
  getAgentsFiles: () => current.getAgentsFiles(),
  getSystemPrompt: () => current.getSystemPrompt(),
  getSystemPromptSource: () => current.getSystemPromptSource(),
  getAppendSystemPrompt: () => current.getAppendSystemPrompt(),
  getAppendSystemPromptSources: () => current.getAppendSystemPromptSources(),
  extendResources: paths => run('resource-extension', () => current.extendResources(paths)),
  disposeExtensionLoads: () => run('resource-load-disposal', () => current.disposeExtensionLoads()),
  reload(options) { return reload(options, ownership); },
 };
 const reload = (options, continuationOwnership) => {
  const execute = callback => continuationOwnership ? continuationOwnership.run('resource-rediscovery-and-swap', callback) : callback();
  return execute(async () => {
   const inventory = await rediscover();
   if (lifecycle && continuationOwnership !== ownership) lifecycle.clearCache();
   else await cacheBoundary.reload();
   const candidate = new sdk.DefaultResourceLoader(loaderOptions({ ...ownedBase,
    ...(continuationOwnership ? { hostOwnership: continuationOwnership } : {}) }, inventory));
   try {
    await candidate.reload(options);
    validateLoaded(candidate);
   } catch (error) {
    try { candidate.disposeExtensionLoads(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'Resource candidate loading and disposal failed'); }
    throw error;
   }
   // Failures reject; no partial candidate or stale-success fallback is exposed.
   // Session.reload retains ownership of shutdown, provider/tool rebuild and
   // extension-supplied resources, including resetting them on the next reload.
   try { current.disposeExtensionLoads(); }
   catch (error) {
    try { candidate.disposeExtensionLoads(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'Outgoing and candidate resource disposal failed'); }
    throw error;
   }
   current = candidate;
   registerDisposal?.(() => candidate.disposeExtensionLoads(), continuationOwnership);
  });
 };
 lifecycle?.register(loader, owner => reload(undefined, owner));
 return loader;
}
module.exports = { createDeclarationReader, discover, loaderOptions, createReloadingLoader };
