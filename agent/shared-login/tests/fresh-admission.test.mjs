import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareSelection } from '../migration.mjs';
import { startService } from '../service.mjs';
import { SharedLoginClient, sharedPreflight } from '../client.mjs';
const root=process.env.SHARED_LOGIN_TEST_ROOT;
const local=path.join(root,'local'),directory=path.join(root,'service');
fs.mkdirSync(local,{mode:0o700});fs.mkdirSync(directory,{mode:0o700});fs.mkdirSync(path.join(local,'PiSharedLogin'),{mode:0o700});
process.env.LOCALAPPDATA=local;delete process.env.PI_SHARED_LOGIN_DIR;
const file=path.join(local,'PiSharedLogin/selection.json');
prepareSelection(file,directory,{allLegacyConsumersNaturallyDrained:true,hostClosed:true,oldRouteRetired:true});
const original=fs.readFileSync(file,'utf8');
let release,started,refreshes=0;
const pending=new Promise(resolve=>release=resolve),entered=new Promise(resolve=>started=resolve);
const service=await startService({directory,fixture:true,initialCredential:{type:'oauth',access:'fake-expired',refresh:'fake-owner-only',expires:1,accountId:'fake-account'},adapter:{async refresh(){refreshes++;started();await pending;return {type:'oauth',access:'fake-renewed',refresh:'fake-next-owner-only',expires:Date.now()+3600000,accountId:'fake-account'};}}});
try{
 const client=new SharedLoginClient(directory,{selected:true});
 const borrow=client.borrow();const rejected=assert.rejects(borrow,/SHARED_LOGIN_CONFLICT/);
 await entered;
 // Admission queues behind the same service-owned renewal; it must not accept
 // the earlier publication when the authenticated response finally arrives.
 const admission=sharedPreflight();const refused=assert.rejects(admission,/SHARED_LOGIN_CONFLICT/);
 fs.writeFileSync(file,JSON.stringify({...JSON.parse(original),state:'paused',sharedLoginDisabled:true}));
 release();await rejected;await refused;
 assert.equal(process.env.PI_SHARED_LOGIN_DIR,undefined);
 fs.writeFileSync(file,original);
 const borrowers=await Promise.all(Array.from({length:6},()=>new SharedLoginClient(directory,{selected:true}).borrow()));
 assert.ok(borrowers.every(value=>value.access==='fake-renewed'&&!('refresh' in value)));
 assert.equal(refreshes,1);
 console.log('PASS publication change across actual authenticated borrow/admission awaits; six access-only borrowers, one service renewal, zero local fallback');
}finally{release();await service.close();}
