import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { activeToolPatches } from './active-tool-patches.mjs';
import { launchHiddenConsole } from './hidden-console-launch.mjs';
const [installed,patched,observerModule,observerExe,python]=process.argv.slice(2).map(p=>path.resolve(p));
const {startObserver,key,EVENTS}=createRequire(import.meta.url)(observerModule);
const here=path.dirname(fileURLToPath(import.meta.url));
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'urgent-rgfd-real-'));
const fixture=path.join(scratch,'fixture');fs.mkdirSync(fixture);fs.writeFileSync(path.join(fixture,'sample.txt'),'owned-rgfd-needle\n');
const bundle=activeToolPatches(installed)[0].file;
const pipe='\\\\.\\pipe\\urgent-rgfd-'+randomUUID();
const configFile=path.join(scratch,'worker.json');
fs.writeFileSync(configFile,JSON.stringify({pipe,python,fixture,replacements:['dist/core/tools/grep.js','dist/core/tools/find.js',bundle].map(f=>[path.join(installed,f),path.join(patched,f)]),runtimes:[['modular',pathToFileURL(path.join(installed,'dist/index.js')).href],['active-bundle',pathToFileURL(path.join(installed,bundle)).href]]}));
const o=await startObserver({mode:'known-actors',exe:observerExe});
const events=[],registrations=[],registrationErrors=[];let worker,result,consoleMetadata,hostThreadProbe;
const server=net.createServer();
const connected=new Promise(resolve=>server.once('connection',resolve));
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
let bridge,bridgeClosed,observerClosure;
try {
 bridge=launchHiddenConsole({executable:process.execPath,args:[path.join(here,'real-tools-worker.mjs'),configFile],cwd:scratch,env:{...process.env,PI_OFFLINE:'1'},stdout:path.join(scratch,'stdout.log'),stderr:path.join(scratch,'stderr.log'),launchFile:path.join(scratch,'launch.json')});
 let bridgeError='';bridge.stderr.on('data',b=>bridgeError+=b);
 bridgeClosed=new Promise((resolve,reject)=>{bridge.once('error',reject);bridge.once('close',(code,signal)=>resolve({code,signal,stderr:bridgeError}));});
 const bridgeIdentity=await o.identity(bridge.pid);await o.registerActor({identity:bridgeIdentity,executable:'hidden PowerShell launch bridge'});
 const socket=await connected;server.close();
 const completed=new Promise((resolve,reject)=>{
  let buffer='';socket.setEncoding('utf8');socket.on('error',reject);
  socket.on('data',chunk=>{buffer+=chunk;let index;while((index=buffer.indexOf('\n'))>=0){const e=JSON.parse(buffer.slice(0,index));buffer=buffer.slice(index+1);events.push(e);
   if(e.type==='ready'){
    worker=e.pid;registrations.push((async()=>{const identity=await o.identity(e.pid);await o.registerActor({identity,executable:process.execPath});socket.write('go\n');})().catch(error=>{registrationErrors.push(error.message);socket.write('refused\n');}));
   }
   if(e.type==='spawn')registrations.push((async()=>{const identity=await o.identity(e.pid);await o.registerActor({identity,executable:e.command});})().catch(error=>registrationErrors.push({pid:e.pid,error:error.message})));
   if(e.type==='console-metadata'){
    consoleMetadata=e;
    const hostCreate=o.ledger.events.find(w=>w.type==='window'&&w.event===EVENTS.CREATE&&w.hwnd===e.hwnd&&w.eventThread);
    registrations.push((async()=>{
     assert(hostCreate,'helper console CREATE missing');
     const probe=spawnSync(python,[path.join(here,'console-metadata.py'),'event-thread',String(hostCreate.eventThread)],{windowsHide:true,encoding:'utf8'});
     hostThreadProbe={pid:probe.pid,code:probe.status,signal:probe.signal};
     assert.equal(probe.status,0,probe.stderr);assert.equal(probe.signal,null);
     const owner=JSON.parse(probe.stdout);assert(owner.pid&&owner.pid!==e.ownedPid,'raw WinEvent generator must identify console host, not overridden HWND client');
     const identity=await o.identity(owner.pid);await o.registerActor({identity,executable:'raw WinEvent CREATE-thread owner (OS console host)'});
     socket.write('tools-go\n');
    })().catch(error=>{registrationErrors.push({consoleHost:error.message});socket.write('refused\n');}));
   }
   if(e.type==='result')result=e;
  }});socket.on('end',resolve);
 });
 await completed;await Promise.all(registrations);
 const closed=await bridgeClosed;assert.deepEqual({code:closed.code,signal:closed.signal},{code:0,signal:null},closed.stderr+'\n'+fs.readFileSync(path.join(scratch,'stderr.log'),'utf8'));
 assert(result,'real worker result missing');assert.equal(result.loaded.length,3);
 assert.equal(result.outputs.length,4);assert(result.launches.every(l=>l.closed&&l.code===0&&l.signal===null));
 await o.barrier();
 // Exact retained OS handles establish natural closure, never process counts.
 await o.ledger.waitFor(l=>[...l.owned()].every(id=>l.closed.has(id)));
} finally {
 if(server.listening)server.close();
 if(bridgeClosed)await bridgeClosed;
 observerClosure=await o.dispose({control:true});
 fs.writeFileSync(path.join(scratch,'closure.json'),JSON.stringify({observerClosure,summary:o.ledger.summary()},null,2));
 fs.writeFileSync(path.join(scratch,'window-events.json'),JSON.stringify(o.ledger.events,null,2));
}
const summary=o.ledger.summary();
const consoleRows=o.ledger.classify().filter(e=>e.type==='window'&&(e.hwnd===consoleMetadata?.hwnd||e.snapshot?.suspectedProcessKind==='OpenConsole'||/Console/i.test(e.snapshot?.className||'')||[EVENTS.CONSOLE_START,EVENTS.CONSOLE_END].includes(e.event)));
const scopedShows=summary.ownedUnexpectedShows;
const report={scratch,worker,result,registrationErrors,hostThreadProbe,observerReady:o.ready,observerClosure,summary,consoleRows,allToolChildCloses:result?.launches.filter(l=>/[/\\](rg|fd)\.exe$/i.test(l.command)),livePackageUntouched:true};
fs.writeFileSync(path.join(scratch,'report.json'),JSON.stringify(report,null,2));fs.writeFileSync(path.join(scratch,'window-events.json'),JSON.stringify(o.ledger.events,null,2));
console.log(JSON.stringify({scratch,outputs:result?.outputs,consoleMetadata,registrationErrors,ownedShows:scopedShows.length,unresolvedShows:summary.unresolvedCounts.shows,consoleRows:consoleRows.length,registered:summary.knownActorCoverage.registered,confirmedClosed:summary.knownActorCoverage.confirmedClosed,observerClosure}));
assert(consoleRows.some(e=>e.event===EVENTS.CREATE&&e.newCreate),'helper console CREATE observed');
assert(consoleRows.some(e=>e.event===EVENTS.DESTROY&&e.hwnd===consoleMetadata.hwnd),'helper console DESTROY observed');
// Unknown outside registered scope stays unknown in the report, never zero.
assert.equal(registrationErrors.length,0,'exact child registration unavailable');
assert.equal(scopedShows.filter(e=>e.snapshot?.className!=='PseudoConsoleWindow').length,0,'unexpected owned SHOW');
