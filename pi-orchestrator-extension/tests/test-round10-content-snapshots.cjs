'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..');
(async()=>{
 const load=require(path.join(ROOT,'node_modules/jiti'))(__filename,{interopDefault:true,fsCache:false});const api=await load.import(path.join(ROOT,'src/write-set.ts'));
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'round10-snapshots-')),workspace=path.join(base,'workspace'),outside=path.join(base,'outside');fs.mkdirSync(workspace);fs.mkdirSync(outside);
 try{
  for(let i=0;i<2002;i++)fs.writeFileSync(path.join(workspace,'f-'+i+'.txt'),'before');
  const block=Buffer.alloc(1024*1024,65);for(let i=0;i<9;i++){const fd=fs.openSync(path.join(workspace,'large-'+i+'.bin'),'wx');try{for(let j=0;j<9;j++)fs.writeSync(fd,block);}finally{fs.closeSync(fd);}}
  fs.mkdirSync(path.join(workspace,'build'));fs.writeFileSync(path.join(workspace,'build/out.txt'),'before');
  const legacy=api.captureContentSignatureSnapshot(workspace);assert.equal(legacy.truncated,true,'historical bounded mode remains bounded');
  let maxRead=0;const original=fs.readSync;fs.readSync=(...args)=>{maxRead=Math.max(maxRead,args[3]??args[1]?.byteLength??0);return original(...args);};
  let before;try{before=api.captureContentSignatureSnapshot(workspace,{mode:'streaming-complete'});}finally{fs.readSync=original;}
  assert.equal(before.truncated,false,'complete mode handles >2000 files, >8MiB files and >64MiB total');assert.equal(before.fileCount,2012);assert.equal(before.limits.mode,'streaming-complete');assert.ok(maxRead>0&&maxRead<=256*1024,'bounded hash working buffer');
  api.assertCompleteContentObservation(before);
  fs.writeFileSync(path.join(workspace,'f-1.txt'),'AFTER!');fs.unlinkSync(path.join(workspace,'f-2.txt'));fs.writeFileSync(path.join(workspace,'outside-scope.txt'),'new');fs.writeFileSync(path.join(workspace,'build/out.txt'),'AFTER!');
  const after=api.captureContentSignatureSnapshot(workspace,{mode:'streaming-complete'}),changes=api.diffContentSignatureSnapshots(before,after);
  for(const [file,kind]of [['f-1.txt','modified'],['f-2.txt','deleted'],['outside-scope.txt','added'],['build/out.txt','modified']])assert.ok(changes.some(c=>c.path===file&&c.kind===kind),'complete outside-scope detection '+file);
  assert.throws(()=>api.assertCompleteContentObservation(legacy),/CONTENT_OBSERVATION_UNAVAILABLE/,'historical partial evidence is never upgraded');
  fs.symlinkSync(outside,path.join(workspace,'link'),'junction');const linked=api.captureContentSignatureSnapshot(workspace,{mode:'streaming-complete'});assert.throws(()=>api.assertCompleteContentObservation(linked),/link.*symlink|symlink.*link/,'named unsupported coverage refuses at admission');fs.unlinkSync(path.join(workspace,'link'));
  const open=fs.openSync;fs.openSync=(file,...args)=>{if(file===path.join(workspace,'large-0.bin'))throw Error('synthetic-private-diagnostic');return open(file,...args);};let unreadable;try{unreadable=api.captureContentSignatureSnapshot(workspace,{mode:'streaming-complete'});}finally{fs.openSync=open;}
  assert.throws(()=>api.assertCompleteContentObservation(unreadable),/large-0\.bin.*unreadable|unreadable.*large-0\.bin/);assert.ok(!JSON.stringify(unreadable).includes('synthetic-private-diagnostic'));
 }finally{fs.rmSync(base,{recursive:true,force:true});}
 console.log('PASS streaming complete snapshots, bounded hash memory, outside-scope dirty edits/additions/deletions, named coverage refusal and preserved historical limits');
})().catch(()=>{console.error('ROUND10_CONTENT_SNAPSHOTS_FAILED (safe categories only)');process.exitCode=1;});
