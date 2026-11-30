'use strict';
// In-memory noEmit check, using only authorized frozen declarations/dependencies.
const {ROOT,FROZEN,ts}=require('./round10-2-support.cjs'),path=require('node:path');
const options={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,allowImportingTsExtensions:true,strict:true,noEmit:true,skipLibCheck:true,types:['node'],typeRoots:[path.join(FROZEN,'node_modules/@types')],baseUrl:FROZEN,paths:{'*':['node_modules/*']},esModuleInterop:true};
const host=ts.createCompilerHost(options);host.writeFile=()=>{throw Error('NO_EMIT_REQUIRED');};
const files=['index.ts','substrate.ts','run-state.ts','supervision.ts','infrastructure-retry.ts','live-status.ts','process-generation.ts'].map(n=>path.join(ROOT,'src',n));
const program=ts.createProgram(files,options,host),diagnostics=ts.getPreEmitDiagnostics(program);
for(const diagnostic of diagnostics){const p=diagnostic.file&&diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start||0);console.error((diagnostic.file?path.relative(ROOT,diagnostic.file.fileName)+':'+(p.line+1)+': ':'')+ts.flattenDiagnosticMessageText(diagnostic.messageText,'\n'));}
console.log('Focused noEmit diagnostics: '+diagnostics.length);if(diagnostics.length)process.exitCode=1;
