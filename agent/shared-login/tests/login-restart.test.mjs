import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startService } from '../service.mjs';
import { SharedLoginClient } from '../client.mjs';
import { persistState } from '../private-state.mjs';
import { net, endpoint } from '../protocol.mjs';
const root = process.env.SHARED_LOGIN_TEST_ROOT, directory = path.join(root, 'service'); fs.mkdirSync(directory);
process.env.PI_SHARED_LOGIN_DIR = directory;
const credential = { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', accountId: 'fixture-account', expires: Date.now() + 3600000 };
const url = new URL('https://auth.openai.com/oauth/authorize');
for (const [k,v] of Object.entries({response_type:'code',client_id:'app_EMoamEEZ73f0CkXaXp7hrann',redirect_uri:'http://localhost:1455/auth/callback',scope:'openid profile email offline_access',code_challenge_method:'S256',id_token_add_organizations:'true',codex_cli_simplified_flow:'true',originator:'pi',state:'a'.repeat(32),code_challenge:'b'.repeat(43)})) url.searchParams.set(k,v);
let renewals = 0, logins = 0, service;
const adapter = { refresh() { renewals++; throw Error('UNEXPECTED_REFRESH'); }, async login(interaction) { assert.equal(await interaction.prompt({type:'select'}), 'browser'); interaction.notify({ type:'auth_url', url:url.href }); logins++; return {...credential, access:'fixture-relogged-access'}; } };
const findings = [];
const stale = () => fs.writeFileSync(path.join(directory,'owner.lock'), JSON.stringify({version:1,pid:123,birth:'1',nonce:'a'.repeat(32)}), {flag:'wx'});
try {
 service = await startService({ directory, fixture:true, initialCredential:credential, adapter });
 const duplicate=net.createServer(socket=>socket.destroy());
 const duplicateResult=await new Promise(resolve=>{duplicate.once('error',error=>resolve(error.code));duplicate.listen({path:endpoint(directory)+'-owner',exclusive:true},()=>resolve('BOUND'));});
 if(duplicate.listening)await new Promise(resolve=>duplicate.close(resolve));
 assert.equal(duplicateResult,'EADDRINUSE','kernel first-instance gate must be exclusive');
 findings.push(['kernel owner gate independently proves exclusive binding',true]);
 const client = new SharedLoginClient(directory, { selected:true });
 await assert.rejects(client.login(), /SHARED_LOGIN_ADMIN/);
 let privateReady = false, urls = 0;
 try { await client.privateLogin(value => { assert.equal(value,url.href); urls++; }); privateReady = true; } catch {}
 findings.push(['owner-preserving private relogin',privateReady && urls===1 && logins===1]);
 let conflict = false; try { const other = await startService({ directory, fixture:true, observeOwner:()=> 'dead', adapter }); await other.close(); } catch { conflict=true; }
 findings.push(['kernel fence rejects a competing owner even with fixture death claim',conflict]);
 await service.close(); service=undefined;
 service = await startService({ directory, fixture:true, adapter });
 assert.equal((await new SharedLoginClient(directory).borrow()).access,privateReady?'fixture-relogged-access':credential.access);
 await service.close(); service=undefined;
 findings.push(['cooperative restart retains ready state',true]);
 stale();
 try { service = await startService({ directory, fixture:true, observeOwner:()=> 'dead', adapter }); findings.push(['proved-dead ready owner recovered', (await new SharedLoginClient(directory).borrow()).access === (privateReady?'fixture-relogged-access':credential.access)]); await service.close(); service=undefined; }
 catch { findings.push(['proved-dead ready owner recovered',false]); if(service){await service.close();service=undefined;} if(fs.existsSync(path.join(directory,'owner.lock')))fs.unlinkSync(path.join(directory,'owner.lock')); }
 persistState(directory,{version:1,generation:4,phase:'intent'}); stale();
 try { service = await startService({directory,fixture:true,observeOwner:()=> 'dead',adapter}); assert.equal((await service.status()).phase,'uncertain'); await assert.rejects(new SharedLoginClient(directory).borrow(),/SHARED_LOGIN_RELOGIN/); await new SharedLoginClient(directory).privateLogin(()=>{}); assert.equal((await service.status()).phase,'ready'); findings.push(['interrupted rotation never reuses refresh; private recovery under one owner',true]); await service.close(); service=undefined; }
 catch { findings.push(['interrupted rotation never reuses refresh; private recovery under one owner',false]); if(service){await service.close();service=undefined;} if(fs.existsSync(path.join(directory,'owner.lock')))fs.unlinkSync(path.join(directory,'owner.lock')); }
 stale();
 const race=await Promise.allSettled([startService({directory,fixture:true,observeOwner:()=> 'dead',adapter}),startService({directory,fixture:true,observeOwner:()=> 'dead',adapter})]);
 const winners=race.filter(r=>r.status==='fulfilled');
 try{assert.equal(winners.length,1);assert.equal(race.filter(r=>r.status==='rejected'&&r.reason.code==='OWNER').length,1);findings.push(['dead-owner recovery race retains exactly one fenced owner',true]);}finally{for(const winner of winners)await winner.value.close();}
 stale(); const before=fs.readFileSync(path.join(directory,'owner.lock'),'utf8');
 await assert.rejects(startService({directory,fixture:true,observeOwner:()=> 'unknown',adapter}), /SHARED_LOGIN_OWNER/);
 assert.equal(fs.readFileSync(path.join(directory,'owner.lock'),'utf8'),before); findings.push(['unknown ownership never stolen',true]);
 try { const {sharedFailure}=await import('../presentation.cjs'); const text=sharedFailure(Error('SHARED_LOGIN_RELOGIN: fixture-secret')); findings.push(['safe actionable private reason',text.includes('1.')&&text.includes('2.')&&text.includes('3.')&&text.includes('private-login.mjs')&&!text.includes('fixture-secret')]); }
 catch { findings.push(['safe actionable private reason',false]); }
 const deadDirectory=path.join(root,'naturally-dead-owner');fs.mkdirSync(deadDirectory);
 const child=spawn(process.execPath,[fileURLToPath(new URL('./owner-fixture-child.mjs',import.meta.url)),deadDirectory],{windowsHide:true,cwd:root,env:{...process.env},stdio:['ignore','pipe','pipe']});
 let childOutput='';child.stdout.on('data',b=>childOutput+=b);child.stderr.on('data',b=>childOutput+=b);
 const closed=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
 assert.deepEqual(closed,{code:0,signal:null},childOutput);
 const recovered=await startService({directory:deadDirectory,fixture:true,adapter});
 try{assert.equal((await new SharedLoginClient(deadDirectory).borrow()).access,'fixture-dead-access');findings.push(['fresh exact OS absence after natural child closure recovers ready owner',true]);}finally{await recovered.close();}
 assert.equal(renewals,0); console.log(JSON.stringify(findings));
 for(const [name,pass] of findings)assert.equal(pass,true,name);
} finally { await service?.close(); }
