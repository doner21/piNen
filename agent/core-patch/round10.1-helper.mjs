import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {launchHiddenConsole} from './hidden-console-launch.mjs';
const [mode,configFile]=process.argv.slice(2);
const config=JSON.parse(fs.readFileSync(configFile,'utf8'));
if(config.provider!=='openai-codex'||!['gpt-6-astra','gpt-6.1-sol'].includes(config.model)||config.thinkingLevel!=='high')throw Error('NAMED_ROUTE_REQUIRED');
if(mode==='launch'){
 const absoluteConfig=path.resolve(configFile);
 const output=fs.openSync(absoluteConfig+'.stdout.log','wx'),error=fs.openSync(absoluteConfig+'.stderr.log','wx');
 const env={...process.env};delete env.PI_SESSION_FILE;delete env.PI_SESSION_ID;
 let child;
 if(process.platform==='win32'){
  fs.closeSync(output);fs.closeSync(error);
  child=launchHiddenConsole({executable:process.execPath,args:[fileURLToPath(import.meta.url),'run',absoluteConfig],cwd:config.cwd,env,stdout:absoluteConfig+'.stdout.log',stderr:absoluteConfig+'.stderr.log',launchFile:absoluteConfig+'.launch.json',metadata:{provider:config.provider,model:config.model,thinkingLevel:config.thinkingLevel}});
  child.stderr.on('data',data=>fs.appendFileSync(absoluteConfig+'.bridge.stderr.log',data));
 }else{
  child=spawn(process.execPath,[fileURLToPath(import.meta.url),'run',absoluteConfig],{cwd:config.cwd,env,detached:true,stdio:['ignore',output,error],windowsHide:true});
  child.once('spawn',()=>fs.writeFileSync(absoluteConfig+'.launch.json',JSON.stringify({pid:child.pid,startedAt:new Date().toISOString(),provider:config.provider,model:config.model,thinkingLevel:config.thinkingLevel})));
  fs.closeSync(output);fs.closeSync(error);
 }
 await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{fs.writeFileSync(absoluteConfig+'.launch-closed.json',JSON.stringify({code,signal}));code===0&&!signal?resolve():reject(Error('HELPER_LAUNCH_FAILED'));});});
}else if(mode==='run'){
 const {createAgentSession,createExtensionRuntime,ModelRuntime,SessionManager,SettingsManager}=await import(pathToFileURL(path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'npm/node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
 const modelRuntime=await ModelRuntime.create();
 const model=modelRuntime.getModel(config.provider,config.model);
 if(!model)throw Error('NAMED_MODEL_UNAVAILABLE');
 const readOnly=config.readOnly===true;
 const resourceLoader={getExtensions:()=>({extensions:[],errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>config.system,getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
 let session,final='',stopReason;
 const event=value=>fs.appendFileSync(configFile+'.events.jsonl',JSON.stringify({at:new Date().toISOString(),...value})+'\n');
 try{
  ({session}=await createAgentSession({cwd:config.cwd,modelRuntime,model,thinkingLevel:'high',resourceLoader,sessionManager:SessionManager.inMemory(config.cwd),settingsManager:SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},cacheWarming:'off'}),tools:readOnly?(config.canRunChecks?['read','bash','grep','find','ls']:['read','grep','find','ls']):['read','bash','edit','write','grep','find','ls']}));
  event({type:'started',pid:process.pid,provider:session.model.provider,model:session.model.id,thinkingLevel:session.thinkingLevel});
  session.subscribe(e=>{
   if(e.type==='tool_execution_start'||e.type==='tool_execution_end')event({type:e.type,tool:e.toolName});
   if(e.type==='message_end'&&e.message?.role==='assistant'){
    stopReason=e.message.stopReason;
    const text=e.message.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n');
    if(text)final=text;
    event({type:e.type,stopReason,hasText:!!text});
   }
  });
  await session.prompt(fs.readFileSync(config.taskFile,'utf8'));
  fs.writeFileSync(configFile+'.result.json',JSON.stringify({finishedAt:new Date().toISOString(),provider:session.model.provider,model:session.model.id,thinkingLevel:session.thinkingLevel,stopReason,final},null,2));
 }catch(error){fs.writeFileSync(configFile+'.failed.json',JSON.stringify({at:new Date().toISOString(),error:error.name}));process.exitCode=1;}
 finally{session?.dispose();event({type:'settled'});}
}else throw Error('MODE_REQUIRED');
