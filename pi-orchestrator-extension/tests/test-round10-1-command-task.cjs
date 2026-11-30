'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const file=path.resolve(__dirname,'../src/ordinary-registration.ts'),ast=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
const source=['splitCommandLine','parseOrchestrateCommandArgs'].map(name=>ast.statements.find(n=>n.name?.text===name).getText(ast)).join('\n');
const context=vm.createContext({});
vm.runInContext(ts.transpileModule(source+';globalThis.parse=parseOrchestrateCommandArgs;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
const task='Build105 — owner\n\nRead C:\\new\\test.md; literal \\n and \\u2014; "quotes", tab\tend.\n -- this is task text';
for(const encoded of [JSON.stringify(task),JSON.stringify(task).replace('—','\\u2014')]){
 const parsed=context.parse('run --cwd '+JSON.stringify('C:\\work\\test')+' -- '+encoded);
 assert.equal(parsed.task,task,'actual command parser must reproduce JSON-serialized owner task byte-for-byte');
 assert.equal(parsed.cwd,'C:\\work\\test');
}
assert.equal(context.parse('run -- plain words').task,'plain words');
assert.equal(context.parse("run -- 'single quoted task'").task,'single quoted task');
assert.equal(context.parse('run -- "quoted task" with suffix').task,'quoted task with suffix');
assert.equal(context.parse('run -- "line one\nline two"').task,'line one\nline two','legacy literal multiline remains supported');
console.log('PASS actual command task equality: JSON Unicode/newlines/tabs/backslashes/quotes, paths and legacy task quoting');
