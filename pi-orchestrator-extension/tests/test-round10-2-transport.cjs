'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {scratch,loader}=require('./round10-2-support.cjs');const root=scratch();
(async()=>{try{
 const load=loader({'@earendil-works/pi-coding-agent':{ModelRuntime:{create(){throw Error('NO_MODEL_CALL');}}}}),retry=load('infrastructure-retry.ts'),gen=load('process-generation.ts');
 const diagnostics={schemaVersion:1,stage:'assistant_terminal',structuredMetadata:'present',diagnostics:[{type:'provider_transport_failure',eventsEmitted:true}]};
 const ledger={schemaVersion:1,source:'host-jsonl-tool-events',totalEntries:1,totalCompletedEntries:1,incompleteEntries:0,omittedEntries:0,omittedCompletedEntries:0,entries:[{toolName:'read',status:'completed'}]};
 const base={diagnostics,telemetryComplete:true,tools:{total:1,mutating:0,byTool:{read:1}},enforcedReadOnly:true,actionEvidence:ledger};
 assert.equal(retry.eligibleToolTransportReplacement(base),true);
 for(const change of [{actionEvidence:undefined},{actionEvidence:{...ledger,incompleteEntries:1}},{actionEvidence:{...ledger,omittedEntries:1}},{telemetryComplete:false},{tools:{total:0,mutating:0}},{enforcedReadOnly:false},{tools:{total:1,mutating:1}},{diagnostics:undefined},{diagnostics:{...diagnostics,httpStatus:429}},{diagnostics:{...diagnostics,diagnostics:[{type:'provider_response_failure'}]}}])assert.equal(retry.eligibleToolTransportReplacement({...base,...change}),false);
 for(const conflict of [{errorName:'AuthenticationError'},{errorName:'RateLimitError'},{errorCode:'content_policy_violation'},{errorCode:'permission_denied'}])assert.equal(retry.eligibleToolTransportReplacement({...base,diagnostics:{...diagnostics,...conflict}}),false);
 const actions=load('action-evidence.ts');
 const duplicate=new actions.ActionEvidenceCollector({launchId:'duplicate'});
 for(let i=0;i<2;i++){duplicate.observe({type:'tool_execution_start',toolName:'read',toolCallId:'same',args:{path:'safe'}});duplicate.observe({type:'tool_execution_end',toolName:'read',toolCallId:'same',result:{content:[]}});}
 assert.equal(retry.eligibleToolTransportReplacement({...base,tools:{total:2,mutating:0},actionEvidence:duplicate.finalize()}),false,'unknown monotonic facts cannot fall back to the display ledger');
 const collector=new actions.ActionEvidenceCollector({launchId:'long-attempt'});
 for(let i=0;i<240;i++){collector.observe({type:'tool_execution_start',toolName:'read',toolCallId:String(i),args:{path:'safe'}});collector.observe({type:'tool_execution_end',toolName:'read',toolCallId:String(i),result:{content:[]}});}
 const long=collector.finalize();assert.ok(long.omittedEntries>0);assert.equal(retry.eligibleToolTransportReplacement({...base,tools:{total:240,mutating:0},actionEvidence:long}),true);
 const unsafe=new actions.ActionEvidenceCollector({launchId:'unsafe-attempt'});
 unsafe.observe({type:'tool_execution_start',toolName:'bash',toolCallId:'unsafe',args:{command:'write-and-restore'}});unsafe.observe({type:'tool_execution_end',toolName:'bash',toolCallId:'unsafe',result:{confinedCheck:true}});
 for(let i=0;i<240;i++){unsafe.observe({type:'tool_execution_start',toolName:'read',toolCallId:String(i),args:{path:'safe'}});unsafe.observe({type:'tool_execution_end',toolName:'read',toolCallId:String(i),result:{content:[]}});}
 assert.equal(retry.eligibleToolTransportReplacement({...base,tools:{total:241,mutating:1},actionEvidence:unsafe.finalize()}),false);
 const confined=load('confined-check.ts'),product=path.join(root,'product'),privateDir=path.join(root,'private');fs.mkdirSync(product);fs.mkdirSync(privateDir);
 const input=path.join(product,'data.json');fs.writeFileSync(input,'{"valid":true}');
 const authority=confined.createConfinedCheckAuthority(privateDir,[product],'attempt'),env={...authority.env,PI_ORCHESTRATOR_WORKER_ID:'attempt'};
 const command='pi-host-check '+JSON.stringify({operation:'json-sha256',inputs:[input],output:'summary.json'});
 assert.ok(confined.runConfinedCheckFromEnvironment('real-check',command,env));assert.equal(authority.prove('real-check',command),true);assert.equal(authority.prove('real-check',command),false,'one receipt cannot prove a second execution');
 for(const request of [{operation:'shell',inputs:[input]},{operation:'json-sha256',inputs:[input],output:'../escape.json'},{operation:'json-sha256',inputs:[input],output:input},{operation:'json-sha256',inputs:[path.join(root,'claim.retry.json')]}])assert.throws(()=>confined.runConfinedCheckFromEnvironment('refused','pi-host-check '+JSON.stringify(request),env));
 assert.throws(()=>confined.runConfinedCheckFromEnvironment('suffix',command+'; arbitrary shell',env));
 assert.throws(()=>confined.runConfinedCheckFromEnvironment('wrong',command,{...env,PI_ORCHESTRATOR_WORKER_ID:'different'}));
 assert.equal(authority.prove('forged-result-field',command),false);
 const altered='pi-host-check '+JSON.stringify({operation:'json-sha256',inputs:[input]});confined.runConfinedCheckFromEnvironment('changed',altered,env);fs.writeFileSync(input,'{"changed":true}');assert.equal(authority.prove('changed',altered),false);
 assert.throws(()=>confined.createConfinedCheckAuthority(product,[product],'overlap'),/OVERLAP/);
 const claim=path.join(root,'claim.retry.json'),file=path.join(root,'phase-0-review.result.json');
 const born='2026-10-22T12:00:00.0000001Z',observer={pid:123,parentPid:1,born},member={pid:124,parentPid:123,born};
 const tree={schemaVersion:1,ownership:'windows-job-v1',rootPid:124,rootBorn:born,launchId:'launch',phaseId:file,observedAt:'2026-10-22T12:01:00.000Z',members:[member],survivors:[],unknown:[],status:'clean',nativeJob:{schemaVersion:1,launchId:'launch',phaseId:file,attemptId:'attempt',observer,root:member,sequence:1,active:0,total:1,rootClosed:true,empty:true,observerEnded:true,membersSha256:crypto.createHash('sha256').update(JSON.stringify([member])).digest('hex')}};
 const publication={schemaVersion:1,kind:'subagent-phase-result',status:'complete',settlement:'transport_read_only',launchId:'launch',agentName:'review',taskSha256:'hash',pid:124,processTree:tree,failureDiagnostics:diagnostics,actionEvidence:ledger};
 fs.writeFileSync(file,JSON.stringify(publication));
 const pin={file,launchId:'launch',agentName:'review',taskSha256:'hash',pid:124,settlement:'transport_read_only',treesSha256:gen.processTreesDigest([tree]),safetySha256:crypto.createHash('sha256').update(JSON.stringify(ledger)).digest('hex')};
 assert.equal(gen.assessRetryPredecessors([pin])[0].status,'clean');
 for(const invalid of [{nativeJob:{...tree.nativeJob,observerEnded:false}},{nativeJob:{...tree.nativeJob,active:1,empty:false}},{unknown:['UNKNOWN']}]){
  const changed={...tree,...invalid};fs.writeFileSync(file,JSON.stringify({...publication,processTree:changed}));assert.throws(()=>gen.assessRetryPredecessors([pin]));
 }
 fs.writeFileSync(file,JSON.stringify(publication));let starts=0,reserved=0;
 const route={provider:'openai-codex',model:'fixed',modelArgument:'fixed:high',api:'fixed-api',baseUrl:'https://fixed.invalid'};
 const invoke=()=>retry.withInfrastructureRetry({options:{file:claim,reserve(){reserved++;}},identity:'operation',route:async()=>route,eligible:()=>false,replacementEligible:e=>e?.replacement===true,refused:()=>Error('exhausted'),blocked:()=>false,assess:gen.assessRetryPredecessors,launch:async(replacement,e,budget)=>{
  if(!replacement){starts++;budget.retain(pin);throw Object.assign(Error('first failure preserved'),{replacement:true});}
  assert.equal(budget.transportReplacement,true);budget.beforeDispatch();starts++;return 'replacement';
 }});
 assert.equal(await invoke(),'replacement');assert.equal(starts,2);assert.equal(reserved,1);
 assert.ok(fs.readFileSync(file,'utf8').includes('provider_transport_failure'));
 await assert.rejects(invoke(),/TRANSPORT_REPLACEMENT_CONSUMED/);assert.equal(starts,2);
 assert.equal(JSON.parse(fs.readFileSync(claim)).transportReplacement,true);
 const guardApi=load('role-recovery.ts');
 const gaps=[];
 for(const scope of ['workspace','external'])for(const mutation of ['add','remove','replace','transient','roottransient']){
  const workspace=path.join(root,scope+'-'+mutation),externalRoot=workspace+'-evidence';fs.mkdirSync(workspace);fs.mkdirSync(externalRoot);
  const target=scope==='workspace'?workspace:externalRoot,nested=path.join(target,'nested');fs.mkdirSync(nested);
  const guard=guardApi.createTransportTargetGuard(workspace,[externalRoot]);
  if(mutation==='add')fs.mkdirSync(path.join(nested,'empty'));
  if(mutation==='remove')fs.rmdirSync(nested);
  if(mutation==='replace'){fs.renameSync(nested,nested+'-old');fs.mkdirSync(nested);fs.rmdirSync(nested+'-old');}
  if(mutation==='transient'||mutation==='roottransient'){const temporary=path.join(mutation==='roottransient'?target:nested,'gone');fs.writeFileSync(temporary,'transient');fs.unlinkSync(temporary);}
  try{guard.assertUnchanged();gaps.push(scope+'/'+mutation);}catch(error){assert.match(error.message,/TRANSPORT_TARGET/);}
 }
 assert.deepEqual(gaps,[],'directory/change evidence must refuse missing coverage');
 const publications=load('host-publications.ts'),store=load('run-state.ts'),snapshots=load('write-set.ts');
 for(const scenario of ['safe-read','publication','sibling','transient-sibling','unrelated-inside-publication']){
  const workspace=path.join(root,scenario);fs.mkdirSync(workspace);const read=path.join(workspace,'read.json');fs.writeFileSync(read,'{}');
  const guard=guardApi.createTransportTargetGuard(workspace,[]);
  await guard.run(async()=>{
   fs.readFileSync(read);fs.readdirSync(workspace);
   if(scenario==='sibling')fs.mkdirSync(path.join(workspace,'unattributed'));
   if(scenario==='transient-sibling'){const gone=path.join(workspace,'gone');fs.mkdirSync(gone);fs.rmdirSync(gone);}
   if(scenario==='unrelated-inside-publication')publications.observeHostPublication([read],()=>{fs.writeFileSync(read,'{"host":true}');fs.mkdirSync(path.join(workspace,'unattributed'));});
   else if(scenario!=='safe-read'){
    store.atomicWriteJsonSync(path.join(workspace,'host','status.json'),{host:1});
    store.atomicWriteJsonSync(path.join(workspace,'host','status.json'),{host:2});
   }
   if(scenario==='safe-read')guard.assertUnchanged();
   else assert.throws(guard.assertUnchanged,/TRANSPORT_TARGET_CHANGED_OR_UNKNOWN/);
  });
 }
 const unavailable=path.join(root,'unavailable');fs.mkdirSync(unavailable);
 const deficient=loader({'node:fs':{...fs,lstatSync(p,options){const s=fs.lstatSync(p,options);return options?.bigint&&path.resolve(p)===unavailable?new Proxy(s,{get(target,key){return key==='ctimeNs'?0n:target[key];}}):s;}}});
 assert.throws(deficient('role-recovery.ts').createTransportTargetGuard(unavailable,[]).assertUnchanged,/UNKNOWN\/refused.*unobservable\/unsupported/);
 let raced=false;
 const raceFacts=loader({'node:fs':{...fs,readdirSync(p,options){const entries=fs.readdirSync(p,options);if(path.resolve(p)===unavailable&&!raced){raced=true;fs.mkdirSync(path.join(unavailable,'raced'));}return entries;}}});
 assert.throws(raceFacts('role-recovery.ts').createTransportTargetGuard(unavailable,[]).assertUnchanged,/UNKNOWN\/refused/);
 assert.equal(snapshots.captureContentSignatureSnapshot(unavailable,{mode:'bounded'}).directories,undefined,'historical bounded snapshots stay bounded');
 // Independent atomic-publication control/adverse cases, including an
 // existing destination: endpoint membership and a changed descendant cannot
 // account for a sibling that was created and removed within rename I/O.
 // Owner468 scope: ALL in-target intervals refuse; only outside-root runtime
 // publications retain recovery. Ordinary review attribution remains separate.
 const publicationFailures=[];
 for(const scenario of ['atomic-control','atomic-transient','existing-control','existing-transient','lock-bookkeeping','shared-siblings','equal-endpoints','external-publication','outside-publication']){
  const workspace=path.join(root,scenario);fs.mkdirSync(workspace);
  const target=path.join(workspace,'status.json');fs.writeFileSync(target,'{}');let injected=0;
  const local=loader({'node:fs':{...fs,renameSync(from,to){
   if(scenario==='atomic-transient'&&path.resolve(to)===target){const sibling=path.join(workspace,'gone');fs.mkdirSync(sibling);fs.rmdirSync(sibling);injected++;}
   return fs.renameSync(from,to);
  }}}),api=local('role-recovery.ts'),state=local('run-state.ts'),pub=local('host-publications.ts');
  try{
   if(scenario==='shared-siblings'){
    const batch=new pub.HostPublicationObservation(workspace),first=path.join(workspace,'first.json'),second=path.join(workspace,'second.json');
    fs.writeFileSync(first,'{}');fs.writeFileSync(second,'{}');
    await batch.run(async()=>{
     const one=api.createTransportTargetGuard(workspace,[]),two=api.createTransportTargetGuard(workspace,[]);
     // Both gates are active before either finite synchronous host write.
     let release;const ready=new Promise(resolve=>{release=resolve;});
     await Promise.all([one.run(async()=>{await ready;pub.observeHostPublication([first],()=>fs.writeFileSync(first,'{"host":1}'));assert.throws(one.assertUnchanged,/TRANSPORT_TARGET/);}),two.run(async()=>{release();await ready;pub.observeHostPublication([second],()=>fs.writeFileSync(second,'{"host":2}'));assert.throws(two.assertUnchanged,/TRANSPORT_TARGET/);})]);
    });
   }else{
    const external=path.join(root,scenario+'-external');fs.mkdirSync(external);const externalFile=path.join(external,'status.json');fs.writeFileSync(externalFile,'{}');
    const guard=api.createTransportTargetGuard(workspace,scenario==='external-publication'?[external]:[]);
    await guard.run(async()=>{
     if(scenario==='outside-publication'||scenario==='external-publication')state.atomicWriteJsonSync(externalFile,{host:1});
     else if(scenario==='equal-endpoints')pub.observeHostPublication([target],()=>{});
     else if(scenario==='lock-bookkeeping')local('spawn-budget.ts').initializeRunSpawnBudget(workspace,5);
     else if(scenario.startsWith('existing-'))pub.observeHostPublication([target],()=>{
      fs.writeFileSync(target,'{"host":1}');
      if(scenario==='existing-transient'){const sibling=path.join(workspace,'gone');fs.mkdirSync(sibling);fs.rmdirSync(sibling);injected++;}
     });
     else state.atomicWriteJsonSync(target,{host:1});
     if(scenario.endsWith('-transient'))assert.equal(injected,1);
     if(scenario==='outside-publication')guard.assertUnchanged();
     else assert.throws(guard.assertUnchanged,/TRANSPORT_TARGET_CHANGED_OR_UNKNOWN/);
    });
   }
   console.log('PASS publication attribution '+scenario+' injected='+injected);
  }catch(error){publicationFailures.push(error);console.error('PUBLICATION_REGRESSION '+scenario+' injected='+injected+': '+error.message);}
 }
 if(publicationFailures.length)throw new AggregateError(publicationFailures,'publication attribution/control regressions remain unresolved');
 console.log('PASS directory membership/identity/change refusals (workspace and external), transport eligibility, bound whole closure, durable one replacement, exact route claim, exhausted refusal; zero model/child calls');
}finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
