// Builtins-only physical preparation. Invoke through the NEW test wrapper.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const candidate=path.resolve(process.argv[2]),scratch=path.resolve(process.argv[3]);
// All roots are explicit; never reuse a historical wrapper or SDK implicitly.
const [wrapperArg,frozenArg,inputsArg]=process.argv.slice(4,7);
assert.ok(wrapperArg&&frozenArg&&inputsArg,'usage: prepare-round9-tests.mjs candidate scratch wrapper frozen inputs [mode]');
const wrapper=path.resolve(wrapperArg),frozen=path.resolve(frozenArg),inputs=path.resolve(inputsArg);
const parent=path.join(path.dirname(wrapper),'tests','followup-03');
const within=(a,b)=>{const r=path.relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
function physical(p){assert.ok(path.isAbsolute(p));for(let q=p;;q=path.dirname(q)){const s=fs.lstatSync(q,{bigint:true});assert.ok(!s.isSymbolicLink());if(s.isFile())assert.equal(s.nlink,1n);if(q===path.dirname(q))break;}assert.equal(fs.realpathSync.native(p),path.resolve(p));}
physical(candidate);physical(parent);physical(wrapper);physical(frozen);physical(inputs);
assert.ok(within(parent,scratch)&&scratch!==parent&&!within(candidate,scratch)&&!within(scratch,candidate));
for(const protectedRoot of [frozen,inputs])assert.ok(!within(protectedRoot,scratch)&&!within(scratch,protectedRoot));
const mode=process.argv[7];
assert.ok(!mode || ['--tests-only','--source-only'].includes(mode));
const roots=mode==='--tests-only'?['pi-orchestrator-extension/tests']:['pi-orchestrator-extension/src','pi-orchestrator-extension/tests','pi-orchestrator-extension/tools','agent/skills/headless-orchestration',...(fs.existsSync(path.join(candidate,'agent/extensions/agent-scheduler'))?['agent/extensions/agent-scheduler']:[])];
function validate(p){physical(p);if(fs.lstatSync(p).isDirectory())for(const n of fs.readdirSync(p))validate(path.join(p,n));}
for(const root of roots)validate(path.join(candidate,root));
// Validate the immediate parent before the first content/directory write.
physical(path.dirname(scratch));
if(!fs.existsSync(scratch))fs.mkdirSync(scratch);physical(scratch);
const copy=path.join(scratch,'copy');if(!fs.existsSync(copy))fs.mkdirSync(copy);
function copyTree(a,b){physical(a);if(fs.lstatSync(a).isDirectory()){if(!fs.existsSync(b))fs.mkdirSync(b,{recursive:true});physical(b);for(const n of fs.readdirSync(a))copyTree(path.join(a,n),path.join(b,n));}else{if(fs.existsSync(b))physical(b);else fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(a,b);physical(b);const x=fs.statSync(a,{bigint:true}),y=fs.statSync(b,{bigint:true});assert.ok(x.dev!==y.dev||x.ino!==y.ino);assert.ok(fs.readFileSync(a).equals(fs.readFileSync(b)));}}
for(const root of roots)copyTree(path.join(candidate,root),path.join(copy,root));
// Preserve the shared launch module and package boundaries, not dependency trees.
// Small ordinary mirrors omit the unchanged shared launcher. Resolve that
// dependency from the explicitly supplied read-only frozen tree, not live.
const sharedLaunch='agent/extensions/lib/pi-child-launch.ts';
copyTree(path.join(fs.existsSync(path.join(candidate,sharedLaunch))?candidate:frozen,sharedLaunch),path.join(copy,sharedLaunch));
if(mode!=='--tests-only')for(const helper of ['host-context.cjs','host-dispatch.mjs'])assert.ok(fs.existsSync(path.join(copy,'agent/skills/headless-orchestration/scripts',helper)),'copied host dependency missing: '+helper);
for(const name of fs.readdirSync(path.join(candidate,'pi-orchestrator-extension')).filter(n=>/^(?:package.*\.json|tsconfig.*\.json|README\.md|PARADIGMS\.md)$/.test(n)))copyTree(path.join(candidate,'pi-orchestrator-extension',name),path.join(copy,'pi-orchestrator-extension',name));
// Retired SSI receipts are optional historical material, not admission inputs.
// The selected SSI test now checks current source/catalog/registration/behavior.
// Preserve absence in metadata; never manufacture historical success.
const missingOperationalInputs=[];
for(const name of ['shape-builder-lifecycle/ssi-single-writer-exclusive-lane.json','shape-builder-lifecycle/ssi-single-writer-exclusive-lane-OPERATIONS.md']){
 const source=path.join(candidate,'pi-orchestrator-extension',name);
 if(fs.existsSync(source))copyTree(source,path.join(copy,'pi-orchestrator-extension',name));
 else missingOperationalInputs.push(name);
}
if(!fs.existsSync(path.join(scratch,'runs')))fs.mkdirSync(path.join(scratch,'runs'));
// The scheduler is a sibling package: resolve its type-only dependencies from
// this physical SDK copy rather than the owner's installation or global cache.
const extension=path.join(copy,'pi-orchestrator-extension'),schedulerConfig=path.join(scratch,'scheduler-typecheck.json');
const modules=path.join(frozen,'node_modules');physical(modules);
const rootsConfig=path.join(scratch,'qualification-roots.json');
if(fs.existsSync(rootsConfig))physical(rootsConfig);
fs.writeFileSync(rootsConfig,JSON.stringify({schemaVersion:1,wrapper,frozen,inputs}));
const compilerOptions={paths:{'*':[path.join(modules,'*')]},typeRoots:[path.join(modules,'@types')]};
fs.writeFileSync(path.join(scratch,'product-typecheck.json'),JSON.stringify({extends:path.join(extension,'tsconfig.next.json'),compilerOptions}));
if(fs.existsSync(schedulerConfig))physical(schedulerConfig);
fs.writeFileSync(schedulerConfig,JSON.stringify({extends:path.join(extension,'tsconfig.next.json'),compilerOptions,include:[path.join(copy,'agent/extensions/agent-scheduler/index.ts')]}));
fs.writeFileSync(path.join(scratch,'prepared.json'),JSON.stringify({candidate,copy,missingOperationalInputs,at:new Date().toISOString()}));
console.log('PASS physical independent current-source test copy; existing frozen dependencies are read in place');
