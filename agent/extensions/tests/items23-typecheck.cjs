'use strict';
const fs=require('node:fs'),path=require('node:path');
const frozen=process.env.ITEMS23_FROZEN,root=process.env.ITEMS23_SOURCE;
if(!frozen||!root)throw Error('EXPLICIT_PUBLIC_INPUTS_REQUIRED');
const ts=require(path.join(frozen,'node_modules/typescript/lib/typescript.js'));
const options={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,allowImportingTsExtensions:true,strict:true,allowJs:true,checkJs:false,noEmit:true,skipLibCheck:true,types:['node'],typeRoots:[path.join(frozen,'node_modules/@types')],baseUrl:frozen,paths:{'*':['node_modules/*'],'@sinclair/typebox':['node_modules/typebox']},esModuleInterop:true,ignoreDeprecations:'6.0'};
const host=ts.createCompilerHost(options);host.writeFile=()=>{throw Error('NO_EMIT_REQUIRED');};
const files=['pi-orchestrator-extension/src/index.ts','pi-orchestrator-extension/src/substrate.ts','pi-orchestrator-extension/src/child-launch.ts','agent/extensions/subagent.ts','agent/extensions/lib/pi-child-launch.ts','agent/extensions/headless-coordinator/index.ts','agent/extensions/agent-scheduler/index.ts'].map(p=>path.join(root,p));
const program=ts.createProgram(files,options,host),diagnostics=ts.getPreEmitDiagnostics(program);
for(const d of diagnostics){const p=d.file&&d.file.getLineAndCharacterOfPosition(d.start||0);console.error((d.file?path.relative(root,d.file.fileName)+':'+(p.line+1)+':'+(p.character+1)+': ':'')+ts.flattenDiagnosticMessageText(d.messageText,'\n'));}
console.log('Focused noEmit diagnostics: '+diagnostics.length);if(diagnostics.length)process.exitCode=1;
