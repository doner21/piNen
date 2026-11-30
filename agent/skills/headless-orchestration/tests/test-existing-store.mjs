import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {validateIsolatedLogin,childEnvironment,provisionIsolatedLogin} from '../scripts/launch.mjs';
const {scratch}=createRequire(import.meta.url)('../../../../pi-orchestrator-extension/tests/round10-2-support.cjs');
const root=scratch();
try {
 const fixed='C:/Users/you/pi-orch-round10.2-l3-01/run/runtime/agent';
 const sdk=path.join(root,'sdk');fs.mkdirSync(path.join(sdk,'dist'),{recursive:true});
 fs.writeFileSync(path.join(sdk,'package.json'),JSON.stringify({version:'0.87.1'}));
 const fixture=path.join(root,'mock-agent');fs.mkdirSync(fixture);
 fs.writeFileSync(path.join(fixture,'auth.json'),'SYNTHETIC_CREDENTIAL_FIXTURE_NOT_OPENED');
 const cfg={credentialRenewalOwner:'existing-single-store-no-copy',agentDir:fixed,sdkVersion:'0.87.1',sdkEntry:path.join(sdk,'dist/index.js'),runDir:path.join(root,'run'),cwd:path.join(root,'product'),piCli:path.join(sdk,'dist/cli.js')};
 const reads=[];
 const filesystem={...fs,lstatSync(p,...args){assert.notEqual(path.basename(p),'auth.json','no credential inspection');return path.resolve(p)===path.resolve(fixed)?fs.lstatSync(fixture):fs.lstatSync(p,...args);},readFileSync(p,...args){reads.push(p);assert.notEqual(path.basename(p),'auth.json');return fs.readFileSync(p,...args);},realpathSync:{native(p){return path.resolve(p)===path.resolve(fixed)?path.resolve(fixed):fs.realpathSync.native(p);}}};
 const status=validateIsolatedLogin(cfg,{filesystem});
 assert.equal(status.credentialContentsRead,false);assert.equal(status.remoteValidity,'unverified');
 assert.equal(childEnvironment(cfg,{filesystem}).PI_CODING_AGENT_DIR,path.resolve(fixed));
 for(const change of [{agentDir:fixed+'/'},{agentDir:fixed+'/../agent'},{agentDir:path.join(root,'other')},{sdkVersion:'0.87.0'},{agentDir:undefined}])assert.throws(()=>validateIsolatedLogin({...cfg,...change},{filesystem}));
 fs.writeFileSync(path.join(sdk,'package.json'),JSON.stringify({version:'0.87.0'}));
 assert.throws(()=>validateIsolatedLogin(cfg,{filesystem}),/EXISTING_STORE_SDK_VERSION_REQUIRED/);
 fs.writeFileSync(path.join(sdk,'package.json'),JSON.stringify({version:'0.87.1'}));
 const linked={...filesystem,lstatSync(p,...args){return path.resolve(p)===path.resolve(fixed)?{isSymbolicLink:()=>true}:filesystem.lstatSync(p,...args);}};
 assert.throws(()=>validateIsolatedLogin(cfg,{filesystem:linked}),/LINKED_PATH_REFUSED/);
 // Provisioning must refuse this mode before reading any supplied material.
 const config=path.join(root,'config.json');fs.writeFileSync(config,JSON.stringify(cfg));
 await assert.rejects(provisionIsolatedLogin(config,path.join(root,'must-not-open')),/EXISTING_STORE_PROVISION_REFUSED/);
 assert.ok(reads.every(p=>path.basename(p)==='package.json'));
 assert.equal(fs.readFileSync(path.join(fixture,'auth.json'),'utf8'),'SYNTHETIC_CREDENTIAL_FIXTURE_NOT_OPENED');
 console.log('PASS exact version-bound existing store opt-in/environment; no auth inspection/copy/provision; mock filesystem only; zero children/models');
} finally {fs.rmSync(root,{recursive:true,force:true});}
