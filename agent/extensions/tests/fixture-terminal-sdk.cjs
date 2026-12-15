'use strict';
// Disposable PC1 SDK session. No discovery, tools, provider transport or credentials.
const path = require('node:path');
const {pathToFileURL} = require('node:url');
module.exports = async function offlineSession(sdkRoot, manager, cwd, {terminalError=false,terminalFailures=terminalError?Infinity:0,stopReason='error',errorMessage='Offline fixture terminal failure',settingsManager,initialTool,initialLengthLimit=false,tools=initialTool?[initialTool]:[]}={}) {
 const sdk = await import(pathToFileURL(path.join(sdkRoot,'dist/index.js')).href);
 const model={provider:'fixture',id:'offline',api:'offline',name:'offline',reasoning:false,input:['text'],contextWindow:16000,maxTokens:512};
 const modelRuntime={hasConfiguredAuth:p=>p==='fixture',checkAuth:async p=>p==='fixture',getAvailable:()=>[],getAll:()=>[],getModel:()=>model,isUsingOAuth:()=>false};
 const resourceLoader={getExtensions:()=>({extensions:[],errors:[],runtime:sdk.createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),
  getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),
  getSystemPrompt:()=>'Offline SDK receipt fixture.',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
 const {session}=await sdk.createAgentSession({cwd,agentDir:path.join(cwd,'fixture-agent'),model,modelRuntime,resourceLoader,
  sessionManager:manager,tools,settingsManager:settingsManager??sdk.SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false},cacheWarming:'off'})});
 let calls=0, failAfter, nextTool=initialTool?{name:initialTool,arguments:{}}:undefined;
 session.agent.streamFunction=(model)=>{
  calls++;const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:Date.now(),stopReason:'stop',content:[{type:'text',text:'Fixture inspection complete.'}],
   usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
  const failed=calls<=terminalFailures || calls>failAfter;
  if(failed){message.stopReason=stopReason;message.content=[];message.errorMessage=errorMessage;}
  // Match the Responses adapter's done/length event, not a provider error.
  else if(calls===1 && initialLengthLimit){message.stopReason='length';message.usage.output=message.usage.totalTokens=model.maxTokens;}
  else if(nextTool){message.stopReason='toolUse';message.content=[{type:'toolCall',id:'call-fixture',...nextTool}];nextTool=undefined;}
  return {async *[Symbol.asyncIterator](){yield failed?{type:'error',reason:stopReason,error:message}:{type:'done',reason:message.stopReason,message};},result:async()=>message};
 };
 return {session,calls:()=>calls,useToolOnce:(name,args)=>{nextTool={name,arguments:args};},failSubsequent:()=>{failAfter=calls;},allowSuccess:()=>{terminalFailures=0;failAfter=undefined;}};
};
