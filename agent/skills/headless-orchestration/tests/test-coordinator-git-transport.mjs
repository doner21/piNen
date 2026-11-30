// Model-free, finite transport contract. The RED seam NEVER executes Git.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const scripts = fileURLToPath(new URL('../scripts/', import.meta.url));
const original = JSON.parse(fs.readFileSync(new URL('./fixtures/coordinator-git-captured.json', import.meta.url), 'utf8'));
const source = process.env.ITEMS23_SOURCE;
const scratch = process.env.ITEMS23_SCRATCH;
assert.ok(source && scratch, 'use NEW prep/test-run.py');
const pin = '5c8c979c70d509720b300c19116c9c2919c4e43c';
const prepareText = fs.readFileSync(path.join(scripts, 'prepare-coordinator.mjs'), 'utf8');
const pinnedText = fs.readFileSync(path.join(scripts, 'freeze-inputs.cjs'), 'utf8');
function replaceFunction(text, replacement) {
  const start = text.indexOf('function git('), end = text.indexOf('\n}', start) + 2;
  assert.ok(start >= 0 && end > start);
  return text.slice(0, start) + replacement + text.slice(end);
}
function contract(legacy) {
  const checks = [];
  function spawnSync(_command, _args, options) {
    const regular = fd => Number.isInteger(fd) && fs.fstatSync(fd).isFile();
    checks.push(options.windowsHide === true && Array.isArray(options.stdio)
      && regular(options.stdio[1]) && regular(options.stdio[2])
      && options.stdio[1] !== options.stdio[2] && !('maxBuffer' in options)
      && !('input' in options));
    throw Object.assign(Error('NONEXECUTING_CONTRACT_STOP'), { code: 'ECONTRACT' });
  }
  const module = { exports: {} };
  vm.runInNewContext(legacy ? replaceFunction(pinnedText, original.pinned) : pinnedText,
    { module, require: name => name === 'node:child_process' ? { spawnSync } : require(name), process, Buffer });
  const pinned = module.exports;
  const text = (legacy ? replaceFunction(prepareText, original.prepare) : prepareText)
    .replace(/^import .*;\r?\n/gm, '').replace('const require = createRequire(import.meta.url);', '')
    .replaceAll('export ', '').split('if (process.argv[1]')[0];
  const injected = name => name === './freeze-inputs.cjs' ? pinned : name.includes('runtime-freshness')
    ? require('../../../extensions/lib/runtime-freshness.cjs') : name.includes('streaming-redactor')
      ? { sanitizeWorkerValue: x => x } : require(name);
  const freeze = new Function('fs', 'path', 'require', 'spawnSync', 'createRequire', text + '\nreturn freezePublic;')(fs, path, injected, spawnSync, createRequire);
  assert.throws(() => freeze({ sourceRoot: source }, {}, path.join(scratch, 'not-created')));
  assert.throws(() => pinned.readPinnedCheckoutFile(source, pin, 'pi-orchestrator-extension/package.json'));
  assert.equal(checks.length, 2, 'both ACTUAL production entrypoints reach the intercepted transport');
  return checks.every(Boolean);
}
assert.equal(contract(true), false);
console.log('CONTRACT RED: retained original production wrappers reject regular-file contract; no Git child executed; not an ENOBUFS reproduction');
if (process.env.ITEMS23_CONTRACT_RED_ONLY === '1') {
  assert.equal(contract(false), false, 'before-change ACTUAL calling path must fail the contract');
} else {
  assert.equal(contract(false), true, 'candidate ACTUAL calling paths must use independent regular-file outputs');
  console.log('CONTRACT GREEN: actual freezePublic and pinned entrypoints use regular files; no Git child executed by contract seam');
}

if (process.env.ITEMS23_CONTRACT_RED_ONLY !== '1') {
  globalThis.fetch = () => { throw Error('NETWORK_SERVICE_DENIED'); };
  const { gitFiles, nulRecords, readPinnedCheckoutFile, readPinnedObserver, textGit, realCheckout, runtime, installation } = await import('./fixtures/coordinator-git-real.mjs');
  const actual = realCheckout('history-transport');
  assert.equal(textGit(source, ['symbolic-ref', '--short', 'HEAD']), 'items23-repair07');
  assert.equal(textGit(source, ['rev-parse', 'HEAD']), pin);
  // Real current-sized enumeration and real pinned Git reads, not seams.
  const selected = actual.publicFiles.find(n => n === 'pi-orchestrator-extension/package.json');
  const record = readPinnedCheckoutFile(actual.root, pin, selected);
  assert.ok(record.bytes.equals(fs.readFileSync(path.join(actual.root, selected))));
  assert.equal(record.gitBlob.length, 40);
  // The real preparer publishes fixed failure-stage/code + complete transport
  // facts, never raw Git diagnostics. Shared admission/models remain unreachable.
  const { prepareCoordinator } = await import('../scripts/prepare-coordinator.mjs');
  const cp = require('node:child_process'), originalSpawn = cp.spawnSync;
  const oldCli = process.env.PI_LIVE_CLI_PATH, oldSource = process.env.PI_LIVE_SOURCE_ROOT;
  process.env.PI_LIVE_CLI_PATH = path.join(installation,'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
  process.env.PI_LIVE_SOURCE_ROOT = actual.root;
  try {
    for (const at of ['rev-parse','hash-object']) {
      const runDir=path.join(scratch,'failed-'+at); fs.mkdirSync(runDir);
      const request={runDir,launchId:require('node:crypto').randomUUID(),level:3,sourceRoot:actual.root,cwd:path.join(scratch,'workspace'),writeSet:['allowed.txt'],evidenceRoots:[],task:'Offline transport failure only.',frozenReason:'Pinned public fixture',publicModels:['gpt-6-astra','gpt-6.1-sol'].map(id=>({provider:'openai-codex',id,name:id,api:'openai-codex-responses',baseUrl:'https://chatgpt.com/backend-api',reasoning:true,input:['text'],contextWindow:10000,maxTokens:1000}))};
      const file=path.join(runDir,'request.json');fs.writeFileSync(file,JSON.stringify(request));
      cp.spawnSync=(command,args,options)=>{
        if(command!=='git'||!args.includes(at))return originalSpawn(command,args,options);
        fs.writeSync(options.stdio[1],Buffer.from('partial-out'));fs.writeSync(options.stdio[2],Buffer.from('RAW_PRIVATE_DIAGNOSTIC'));
        return {status:7,signal:null};
      };
      await prepareCoordinator(file,{selection:async()=>runDir,admit:async()=>{throw Error('ADMISSION_MUST_NOT_RUN');}});
      const bytes=fs.readFileSync(path.join(runDir,'failed.json'),'utf8'),failed=JSON.parse(bytes);
      assert.equal(failed.stage,'freeze-public');assert.equal(failed.code,at==='rev-parse'?'PUBLIC_TRACKED_SOURCE_REQUIRED':'PINNED_SOURCE_GIT_FAILED');
      assert.equal(failed.gitTransport.stage,at);assert.equal(failed.gitTransport.status,7);assert.equal(failed.gitTransport.error,null);assert.equal(failed.gitTransport.signal,null);
      assert.ok(failed.gitTransport.evidenceDirectory);assert.equal(failed.verdict,'unknown');assert.ok(!bytes.includes('RAW_PRIVATE_DIAGNOSTIC'));
      assert.equal(fs.existsSync(path.join(runDir,'prepared.json')),false);
    }
  } finally {
    cp.spawnSync=originalSpawn;
    for(const [key,value] of [['PI_LIVE_CLI_PATH',oldCli],['PI_LIVE_SOURCE_ROOT',oldSource]])if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
  const observer=readPinnedObserver(actual.root,pin),prebuilt=path.join(actual.root,observer.helper.relative);
  fs.renameSync(prebuilt,prebuilt+'.retained-refusal-fixture');
  assert.throws(()=>readPinnedObserver(actual.root,pin),/ENOENT/,'missing matching prebuilt must refuse, never rebuild');
  // Exercise the unchanged dependency-copy physical guard without copying an
  // untrusted package or creating a link in any public installation.
  const copyBody=prepareText.slice(prepareText.indexOf('function copyPublicPackage('),prepareText.indexOf('function publicPackage('));
  for(const linked of [true,false]){
    const fakeFs={lstatSync:()=>({isSymbolicLink:()=>linked,isFile:()=>!linked,nlink:2}),cpSync(_from,_to,o){o.filter('declared-file');}};
    const copy=new Function('fs','physical',copyBody+';return copyPublicPackage;')(fakeFs,()=>{});
    assert.throws(()=>copy('declared-package','uncreated-destination'),/PUBLIC_DEPENDENCY_PHYSICAL_COPY_REQUIRED/);
  }

  // Disposable MACHINE fixture objects only, no commits or candidate staging.
  const machine = path.join(scratch, 'git-machine'); fs.mkdirSync(machine);
  textGit(machine, ['init']);
  const unusual = 'literal [x] ü file.cjs', bytes = Buffer.from('one\r\ntwo\r\n');
  fs.writeFileSync(path.join(machine, '.gitattributes'), '*.cjs text eol=crlf\n');
  fs.writeFileSync(path.join(machine, unusual), bytes);
  const blob = textGit(machine, ['hash-object', '-w', '--path=' + unusual, '--stdin'], bytes);
  const tree = textGit(machine, ['mktree', '-z'], Buffer.from('100644 blob ' + blob + '\t' + unusual + '\0'));
  const pinned = readPinnedCheckoutFile(machine, tree, unusual);
  assert.deepEqual(pinned.bytes, bytes, 'literal CRLF bytes survive Git clean-filter validation');
  assert.equal(pinned.gitBlob, blob);
  const large=Buffer.alloc(1048576+17,120);fs.writeFileSync(path.join(machine,'large.cjs'),large);
  const largeBlob=textGit(machine,['hash-object','-w','--path=large.cjs','--stdin'],large);
  const largeTree=textGit(machine,['mktree','-z'],Buffer.from('100644 blob '+largeBlob+'\tlarge.cjs\0'));
  assert.deepEqual(readPinnedCheckoutFile(machine,largeTree,'large.cjs').bytes,large,'actual >1MiB pinned stdin uses a regular file');
  // A Git-valid newline name cannot be checked out on Windows; enumerate its
  // actual tree object instead. The NUL parser must never split that path.
  const newline = 'new\nline [x].cjs';
  const unusualTree = textGit(machine, ['mktree', '-z'], Buffer.from('100644 blob ' + blob + '\t' + newline + '\0'));
  assert.deepEqual([...nulRecords(gitFiles(machine, ['ls-tree', '-r', '--name-only', '-z', unusualTree]).stdout)], [newline]);
  const split = path.join(scratch, 'nul-boundary');
  fs.writeFileSync(split, Buffer.from('a'.repeat(65535) + 'ü\n[]\0last\0'));
  assert.deepEqual([...nulRecords(split)], ['a'.repeat(65535) + 'ü\n[]', 'last']);
  fs.writeFileSync(path.join(scratch, 'unterminated'), 'not-nul');
  assert.throws(() => [...nulRecords(path.join(scratch, 'unterminated'))], /NUL_REQUIRED/);
  fs.writeFileSync(path.join(machine, unusual), 'drift');
  assert.throws(() => readPinnedCheckoutFile(machine, tree, unusual), /PINNED_SOURCE_DRIFT/);
  assert.throws(() => readPinnedCheckoutFile(machine, tree, 'missing.cjs'), /ENOENT/);
  fs.writeFileSync(path.join(machine, 'untracked.cjs'), bytes);
  assert.throws(() => readPinnedCheckoutFile(machine, tree, 'untracked.cjs'), /BLOB_REQUIRED/);
  const linked = path.join(machine, 'linked.cjs'); fs.linkSync(path.join(machine, 'untracked.cjs'), linked);
  assert.throws(() => readPinnedCheckoutFile(machine, tree, 'linked.cjs'), /PHYSICAL_REQUIRED/);
  assert.throws(() => readPinnedCheckoutFile(machine, tree, '../escape'), /SCOPE_REQUIRED/);
  assert.throws(() => gitFiles(machine, ['show', 'missing-object']), e => {
    assert.equal(e.message, 'PINNED_SOURCE_GIT_FAILED'); assert.equal(e.gitTransport.status, 128);
    assert.equal(e.gitTransport.error, null); assert.equal(e.gitTransport.signal, null);
    assert.ok(e.gitTransport.stderrBytes > 0); return true;
  });
  // Separate safe NONEXECUTING accounting seams: nonzero, spawn error, thrown
  // spawn, and signal (no signal is ever sent). Preserve both partial outputs.
  for (const outcome of [{status:7,signal:null}, {status:null,signal:null}, {status:null,signal:null,error:{code:'ENOENT',message:'RAW_PRIVATE_DIAGNOSTIC'}},
    {status:0,signal:null,error:{code:'EIO'}}, 
    {status:0,signal:'SIGTERM'}, {status:null,signal:null,thrown:true}]) {
    const module = {exports:{}};
    const before = new Set(fs.readdirSync(process.env.TEMP));
    vm.runInNewContext(pinnedText, {module, process, Buffer, require: name => name === 'node:child_process' ? {spawnSync(_c,_a,o){
      fs.writeSync(o.stdio[1], Buffer.from('partial-out')); fs.writeSync(o.stdio[2], Buffer.from('partial-err'));
      if(outcome.thrown)throw Object.assign(Error('RAW_PRIVATE_DIAGNOSTIC'),{code:'EACCES'}); return outcome;
    }} : require(name)});
    assert.throws(() => module.exports.gitFiles(machine, ['status']), e => {
      assert.equal(e.gitTransport.stdoutBytes, 11); assert.equal(e.gitTransport.stderrBytes, 11);
      assert.equal(e.gitTransport.status, outcome.status); assert.equal(e.gitTransport.signal, outcome.signal);
      assert.equal(e.gitTransport.error, outcome.thrown?'EACCES':outcome.error?.code??null);
      assert.ok(!JSON.stringify(e.gitTransport).includes('RAW_PRIVATE')); return true;
    });
    const created = fs.readdirSync(process.env.TEMP).filter(n => !before.has(n)); assert.equal(created.length, 1);
    const evidence = path.join(process.env.TEMP, created[0]);
    assert.equal(fs.readFileSync(path.join(evidence,'stdout'),'utf8'),'partial-out');
    assert.equal(fs.readFileSync(path.join(evidence,'stderr'),'utf8'),'partial-err');
    assert.ok(!fs.readFileSync(path.join(evidence,'result.json'),'utf8').includes('RAW_PRIVATE'));
    if(outcome.error||outcome.thrown){
      const originalError=JSON.parse(fs.readFileSync(path.join(evidence,'spawn-error.json'),'utf8'));
      assert.equal(originalError.code,outcome.thrown?'EACCES':outcome.error.code);
      if(outcome.thrown||outcome.error.message)assert.equal(originalError.message,'RAW_PRIVATE_DIAGNOSTIC');
    }
  }
  // The independent provenance bound remains unchanged, including both axes.
  const bounded = path.join(scratch, 'bounded'); fs.mkdirSync(bounded); fs.mkdirSync(path.join(bounded,'files'));
  for(let i=0;i<8193;i++)fs.writeFileSync(path.join(bounded,'files',i+'.js'),'');
  assert.throws(() => runtime.artifactHash(bounded,['files']), /RUNTIME_ARTIFACT_BOUND_EXCEEDED/);
  const big = path.join(bounded,'big.js'), fd=fs.openSync(big,'wx'); fs.ftruncateSync(fd,128*1024*1024+1);fs.closeSync(fd);
  assert.throws(() => runtime.artifactHash(bounded,[],['big.js']), /RUNTIME_ARTIFACT_BOUND_EXCEEDED/);
  console.log('PASS real 19609-path >1MiB enumeration and >1MiB pinned stdin; preparer failure publication, clean-filter/literal/NUL/unusual paths, source/dependency/prebuilt refusals, independent stdout/stderr error/status/signal accounting, unchanged 8192/128MiB bounds');
}
