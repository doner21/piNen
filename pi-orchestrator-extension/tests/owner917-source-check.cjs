'use strict';
// Read-only compiler overlay: candidate files override current PUBLIC SOURCE.
// No installs, builds, emit, caches, native IO, SDK execution or mock SDK.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const {Script}=require('node:vm'),{createHash}=require('node:crypto');
async function main(source,candidate,output){
 for(const p of [source,candidate,path.dirname(output)]){assert.equal(path.resolve(p),p);assert.equal(fs.realpathSync.native(p),p);for(let at=p;;at=path.dirname(at)){assert(!fs.lstatSync(at).isSymbolicLink());if(path.dirname(at)===at)break;}}
 assert(!fs.existsSync(output));for(const p of [source,candidate]){const r=path.relative(p,output);assert(r==='..'||r.startsWith('..'+path.sep)||path.isAbsolute(r));}fs.mkdirSync(output);
 const ts=createRequire(path.join(source,'pi-orchestrator-extension/package.json'))('typescript');
 const options={noEmit:true,incremental:false,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,allowImportingTsExtensions:true,esModuleInterop:true,skipLibCheck:true,strict:false,strictNullChecks:true,types:['node'],typeRoots:[path.join(source,'node_modules/@types'),path.join(source,'pi-orchestrator-extension/node_modules/@types')]};
 const files=['index.ts','worker-launch.ts','startup-health.ts','health-only.ts','health-only-owned-root.ts','health-only-session.ts','health-only-collector.ts'];
 const forbidden=p=>/[\\/](?:native|\.build)[\\/]/i.test(p);
 const mapped=p=>{if(forbidden(p))return undefined;const r=path.relative(candidate,p);if(r!==''&&!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r)&&!fs.existsSync(p))return path.join(source,r);return p;};
 const host=ts.createCompilerHost(options);for(const method of ['fileExists','directoryExists','readFile','getDirectories','realpath']){const original=host[method]?.bind(host);if(original)host[method]=p=>{const m=mapped(p);return m===undefined?(method==='fileExists'||method==='directoryExists'?false:method==='getDirectories'?[]:undefined):original(m);};}
 // Preserve virtual candidate module locations; mapping realpath to source would bypass overrides.
 host.realpath=p=>p;
 const program=ts.createProgram(files.map(f=>path.join(candidate,'pi-orchestrator-extension/src',f)),options,host);
 const diagnostics=ts.getPreEmitDiagnostics(program).map(d=>({code:d.code,file:d.file?.fileName,line:d.file&&d.start!==undefined?d.file.getLineAndCharacterOfPosition(d.start).line+1:undefined,message:ts.flattenDiagnosticMessageText(d.messageText,' ')}));
 const baselineProgram=ts.createProgram(['index.ts','worker-launch.ts','startup-health.ts'].map(f=>path.join(source,'pi-orchestrator-extension/src',f)),options,host);
 const baseline=ts.getPreEmitDiagnostics(baselineProgram).map(d=>({code:d.code,file:d.file?.fileName,message:ts.flattenDiagnosticMessageText(d.messageText,' ')}));
 const key=(d,root)=>JSON.stringify([d.code,d.file?path.relative(root,d.file).split(path.sep).join('/'):null,d.message]);
 const counts=new Map();for(const d of baseline){const k=key(d,source);counts.set(k,(counts.get(k)||0)+1);}
 const introduced=diagnostics.filter(d=>{const k=key(d,candidate),n=counts.get(k)||0;if(n){counts.set(k,n-1);return false;}return true;});
 fs.writeFileSync(path.join(output,'compiler.json'),JSON.stringify({noEmit:true,diagnostics,baseline,introduced},null,2)+'\n',{flag:'wx'});
 // Whole-file syntax diagnostics for all changed/new TS and JS sources.
 const syntax=[];
 for(const f of files){const file=path.join(candidate,'pi-orchestrator-extension/src',f);const text=fs.readFileSync(file,'utf8');const r=ts.transpileModule(text,{compilerOptions:options,reportDiagnostics:true,fileName:file});syntax.push({file,diagnostics:(r.diagnostics||[]).map(d=>d.code)});}
 fs.writeFileSync(path.join(output,'syntax.json'),JSON.stringify(syntax,null,2)+'\n',{flag:'wx'});
 const manifest=[];
 function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,item.name);assert(!fs.lstatSync(file).isSymbolicLink());if(item.isDirectory()){assert(!['native','.build','node_modules'].includes(item.name));walk(file);}else{const rel=path.relative(candidate,file),bytes=fs.readFileSync(file);if(file.endsWith('.cjs'))new Script(bytes.toString('utf8'),{filename:file});if(file.endsWith('.mjs'))assert.equal(ts.createSourceFile(file,bytes.toString('utf8'),ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS).parseDiagnostics.length,0);const current=path.join(source,rel);manifest.push({relative:rel,sha256:createHash('sha256').update(bytes).digest('hex'),sourceSha256:fs.existsSync(current)?createHash('sha256').update(fs.readFileSync(current)).digest('hex'):null});}}}
 walk(candidate);
 fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 assert(syntax.every(s=>s.diagnostics.length===0),'whole-file TS syntax');
 assert(introduced.length===0,'introduced semantic diagnostics: see compiler.json');
}
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={main};
