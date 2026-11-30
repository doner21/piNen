import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const socket=net.connect(cfg.pipe);
await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject);});
const send=event=>socket.write(JSON.stringify(event)+'\n');
let release;const released=new Promise(r=>release=r);
socket.on('data',data=>release(String(data).trim()));
send({type:'ready',pid:process.pid});
if(await released!=='go'){socket.end();throw Error('OBSERVER_REGISTRATION_REQUIRED');}
const launches=[],pending=[];const original=cp.spawn;
cp.spawn=function(command,args,options){
 assert.equal(options?.windowsHide,true,'every real test child must hide');
 const child=original.call(this,command,args,options);
 const row={command,args,options:{windowsHide:options.windowsHide,detached:options.detached??false},pid:child.pid};
 launches.push(row);send({type:'spawn',...row});
 pending.push(new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{Object.assign(row,{code,signal,closed:true});send({type:'child-close',pid:row.pid,code,signal});resolve();});}));
 return child;
};syncBuiltinESMExports();
// Override source bytes only at the installed module URLs. Relative imports and
// exports remain REAL Pi, dependencies read-only. No source extraction/mocks.
const replacements=new Map(cfg.replacements.map(([original,privateFile])=>[pathToFileURL(original).href,privateFile]));
const loaded=[];
const hooks=registerHooks({load(url,ctx,next){if(replacements.has(url)){loaded.push(url);return {format:'module',source:fs.readFileSync(replacements.get(url),'utf8'),shortCircuit:true};}return next(url,ctx);}});
let metadata='';
const inspector=cp.spawn(cfg.python,[path.join(path.dirname(fileURLToPath(import.meta.url)),'console-metadata.py'),String(process.pid)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
inspector.stdout.on('data',b=>metadata+=b);inspector.stderr.pipe(process.stderr);
await pending.at(-1);
const consoleMetadata=JSON.parse(metadata);assert.equal(consoleMetadata.attached,true);assert.equal(consoleMetadata.visible,false);assert(consoleMetadata.consoleMembers.includes(process.pid));
const hostRegistered=new Promise(r=>release=r);
send({type:'console-metadata',...consoleMetadata});
if(await hostRegistered!=='tools-go'){socket.end();throw Error('CONSOLE_HOST_REGISTRATION_REQUIRED');}
const outputs=[];
for(const [runtime,moduleURL] of cfg.runtimes){
 const api=await import(moduleURL);
 for(const [name,factory,args] of [
  ['grep','createGrepToolDefinition',{pattern:'owned-rgfd-needle',path:cfg.fixture,limit:100}],
  ['find','createFindToolDefinition',{pattern:'*.txt',path:cfg.fixture,limit:100}],
 ]){
  send({type:'tool-start',runtime,name});
  const result=await api[factory](cfg.fixture).execute('owned-'+runtime+'-'+name,args);
  const text=result.content.map(c=>c.text??'').join('\n');assert.match(text,/sample\.txt/);
  outputs.push({runtime,name,text});send({type:'tool-end',runtime,name});
 }
}
await Promise.all(pending);hooks.deregister();
assert.equal(launches.filter(l=>/[/\\](?:rg|fd)\.exe$/i.test(l.command)).length,4);
send({type:'result',consoleMetadata,outputs,launches,loaded});socket.end();
