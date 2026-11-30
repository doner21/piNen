// Offline session I/O seam; the actual frozen SessionManager persists entries.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const sdk=await import(pathToFileURL(process.env.ROUND10_HEADLESS_REAL_SDK).href);
export const SessionManager=sdk.SessionManager;
export const SettingsManager=sdk.SettingsManager;
export class ModelRuntime { static async create(){return {getModel(provider,id){return {provider,id};}};} }
export class DefaultResourceLoader {
 constructor(options){this.options=options;}
 async reload(){
  const api={on(){}};
  for(const factory of this.options.extensionFactories??[])(factory.factory??factory)(api);
  const extension={tools:new Map([['orchestrate',{definition:{name:'orchestrate'}}]]),commands:new Map([['orchestrate',{handler:async()=>{
   fs.writeFileSync(path.join(this.options.cwd,'useful-artifact.txt'),'completed writer bytes');
   fs.appendFileSync(path.join(this.options.cwd,'writer-count.txt'),'writer\n');
   return {runId:'orc-terminal-fixture',status:'awaiting_supervisor',checkpoint:{id:'cp-fixture',kind:'verifier'},allowedNextActions:['inspect','pause']};
  }}]])};
  this.loaded=this.options.extensionsOverride({extensions:[extension],errors:[]});
 }
 getExtensions(){return this.loaded;}
}
export async function createAgentSession(options){
 const messages=[],listeners=[];let prompts=0;
 const emit=event=>listeners.forEach(listener=>listener(event));
 const session={model:options.model,messages,sessionFile:options.sessionManager.getSessionFile(),
  getActiveToolNames:()=>['orchestrate'],subscribe(listener){listeners.push(listener);return ()=>{};},async bindExtensions(){},async waitForIdle(){},dispose(){},
  getLastAssistantText(){const last=[...messages].reverse().find(m=>m.role==='assistant');return last?.content.filter(b=>b.type==='text').map(b=>b.text).join('')||'';},
  async prompt(prompt){
   prompts++;emit({type:'agent_start'});
   if(prompts===1){
    if(!prompt.startsWith('/orchestrate '))throw Error('EXPECTED_INITIAL_COMMAND');
    const ext=options.resourceLoader.getExtensions().extensions[0];
    const details=await ext.commands.get('orchestrate').handler(prompt.slice(13),{});
    emit({type:'message_end',message:{role:'custom',customType:'orchestrate-result',details}});
    emit({type:'agent_end'});return;
   }
   if(prompts!==2||!prompt.startsWith('Supervise only initial run orc-terminal-fixture.'))throw Error('UNEXPECTED_WRITER_REPLAY');
   const kind=process.env.ROUND10_HEADLESS_KIND;
   const stopReason=['reported','empty','whitespace'].includes(kind)?'stop':kind==='unknown'?'provider-diagnostic-sentinel':kind;
   const text=kind==='empty'?'':kind==='whitespace'?' \n ':'Useful sanitized report. api_key=credential-sentinel';
   const message={role:'assistant',content:[{type:'thinking',thinking:'reasoning-sentinel'},{type:'text',text}],api:'offline',provider:options.model.provider,model:options.model.id,stopReason,
    rawStopReason:'provider-diagnostic-sentinel',diagnostics:[{message:'provider-diagnostic-sentinel'}],...(kind==='error'?{errorMessage:'provider-diagnostic-sentinel'}:{}),timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
   emit({type:'message_start',message:{role:'assistant'}});
   options.sessionManager.appendMessage(message);messages.push(message);session.sessionFile=options.sessionManager.getSessionFile();
   emit({type:'message_end',message});emit({type:'agent_end'});emit({type:'agent_settled'});
  }};
 return {session};
}
