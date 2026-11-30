import fs from 'node:fs';
import path from 'node:path';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
fs.writeFileSync(path.join(cfg.runDir,'started.json'),JSON.stringify({pid:process.pid,extensionsBound:false,fixture:true,cache:process.env.PSModuleAnalysisCachePath}));
const socket=connect(process.env.ITEMS23_GATE);
await new Promise((resolve,reject)=>{socket.once('error',reject);socket.once('connect',()=>socket.write('host'));socket.once('data',()=>{socket.end();resolve();});});
// The controller releases this ONLY after the launch's PowerShell root closes.
const out=fs.openSync(path.join(cfg.runDir,'descendant.stdout.log'),'wx'),err=fs.openSync(path.join(cfg.runDir,'descendant.stderr.log'),'wx');
const child=spawn(process.execPath,['-e',`require('node:fs').writeFileSync(process.argv[1],JSON.stringify({cache:process.env.PSModuleAnalysisCachePath}));const s=require('node:net').connect(process.env.ITEMS23_GATE);s.once('connect',()=>s.write('descendant'));s.once('data',()=>s.end());`,path.join(cfg.runDir,'descendant-env.json')],{windowsHide:true,stdio:['ignore',out,err],env:{...process.env}});
// Retain the fixture's child handle through natural completion; no detached
// console lifetime is used as a gate or descendant-closure proof.
const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
fs.closeSync(out);fs.closeSync(err);
fs.writeFileSync(path.join(cfg.runDir,'descendant-result.json'),JSON.stringify({pid:child.pid,code,cache:process.env.PSModuleAnalysisCachePath}));
fs.writeFileSync(path.join(cfg.runDir,'completion.json'),JSON.stringify({sdkSettled:false,durableVerdict:'unknown',fixture:true}));
