'use strict';
// One fixed conditional composition; no model-authored seats or launch controls.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const p=require('./headless-patterns.cjs');
const NAME='write-review-fix-v1',CONTRACT='l2-write-review-fix-v1';
const seats=Object.freeze(['write-0','review-0','diagnose-1','repair-1','review-1']);
const {route}=require('./model-routes.cjs');
const helpers=Object.freeze(['coder','reviewer','planner','coder','reviewer'].map(agent=>route(agent)));
const hash=v=>createHash('sha256').update(v).digest('hex');
const fail=()=>{throw Error('WRITE_REVIEW_FIX_REFUSED');};
const equal=(a,b)=>p.canonicalJSON(a)===p.canonicalJSON(b);
const clone=v=>JSON.parse(p.canonicalJSON(v));
function blind(input,contract=input.writeReviewFix){const {writeReviewFix,returnAfter,...rest}=input;const {workId,...data}=contract;return {...rest,pattern:'milestone-blind-v1',blindReview:{...data,milestoneId:workId}};}
function resolve(input,internal=false){
 const b=input.writeReviewFix;
 if(Object.hasOwn(input,'returnAfter')&&input.returnAfter!=='writer')fail();
 if(!b || Object.keys(b).sort().join(',')!=='artifacts,criteria,ownerBriefSha256,schemaVersion,workId'
  || ['diagnosisRepair','blindReview','launchId','runDir'].some(k=>!internal&&Object.hasOwn(input,k))
  || ['diagnosisRepair','blindReview','reviewChecks','smokeChecks'].some(k=>Object.hasOwn(input,k))
  || !Array.isArray(input.writeSet)||!input.writeSet.length||!input.writeSet.every(p.relative)||new Set(input.writeSet).size!==input.writeSet.length)fail();
 p.resolvePattern(blind(input),{internal});
 const tests=new Set(b.criteria.filter(c=>c.testArtifactId).map(c=>c.testArtifactId));
 if(tests.size!==1 || !input.writeSet.every(file=>b.artifacts.some(a=>a.path===file))
  || !b.artifacts.some(a=>input.writeSet.includes(a.path)&&!tests.has(a.id)))fail();
 return Object.freeze({pattern:NAME,writeReviewFix:clone(b),...(input.returnAfter===undefined?{}:{returnAfter:input.returnAfter}),helpers});
}
const testId=b=>b.criteria.find(c=>c.testArtifactId).testArtifactId;
const writable=(cfg,a)=>cfg.writeSet.includes(a.path)&&a.id!==testId(cfg.writeReviewFix);
function pin(input,contract=input.writeReviewFix){resolve({...input,writeReviewFix:contract},true);return p.pinBlind(blind(input,contract));}
function candidate(input,prior){
 continuity(input,prior,true);
 const contract=clone(prior.contract);
 for(const a of contract.artifacts.filter(a=>writable(input,a))){const file=path.resolve(input.cwd,a.path),s=fs.lstatSync(file,{bigint:true});if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1n||s.size>4n*1024n*1024n)fail();a.bytes=Number(s.size);a.sha256=hash(fs.readFileSync(file));}
 return {id:prior.id==='C0'?'C1':'C2',contract,pins:pin(input,contract)};
}
function continuity(input,current,writer=false){
 if(!writer){if(!equal(pin(input,current.contract),current.pins))fail();return;}
 // Ignore only admitted implementation bytes/identity during a writer. The
 // required test remains frozen even though adapter admission needs writeSet.
 for(const a of current.pins.artifacts.filter(a=>!writable(input,a)))if(!equal({...a,...p.openedArtifact(a.canonicalPath,a)},a))fail();
}
function create(cfg,{originalTask,boundary,publish}){
 resolve(cfg,true);
 const handoff=cfg.returnAfter==='writer';
 const frozen=p.canonicalJSON({task:cfg.task,returnAfter:cfg.returnAfter,writeReviewFix:cfg.writeReviewFix,writeReviewFixPins:cfg.writeReviewFixPins,...boundary});
 let current={id:'C0',contract:clone(cfg.writeReviewFix),pins:clone(cfg.writeReviewFixPins)},index=0,writing=false,diagnosis=null,stagePins,terminal=false,stopped=false;
 const state={schemaVersion:1,pattern:NAME,launchId:cfg.launchId,stage:seats[0],status:'pending',verdict:'UNKNOWN',firstReviewVerdict:'UNKNOWN',history:[],candidate:current};
 const validate=()=>{if(stopped||cfg.task!==originalTask||p.canonicalJSON({task:cfg.task,returnAfter:cfg.returnAfter,writeReviewFix:cfg.writeReviewFix,writeReviewFixPins:cfg.writeReviewFixPins,cwd:cfg.cwd,writeSet:cfg.writeSet,evidenceRoots:cfg.evidenceRoots})!==frozen)fail();continuity(cfg,current,writing);};
 const confirmed=(name,value)=>{const receipt=publish(name,value);if(receipt?.published!==true||receipt.reference!==name)fail();};
 const stop=()=>{stopped=true;writing=false;state.status='stopped';state.verdict='UNKNOWN';};
 const next=()=>!terminal&&!stopped&&!(handoff&&index===1)?seats[index]:null;
 const admit=()=>{validate();const seat=next();if(!seat)fail();stagePins={...current.pins,contractSha256:hash(p.canonicalJSON({originalAuthority:{task:originalTask,...boundary,contract:cfg.writeReviewFix},seat,candidate:current}))};writing=helpers[index].agent==='coder';state.stage=seat;return seat;};
 function task(){
  const seat=seats[index],role=helpers[index].agent;
  const authority='Binding authorized workspace/write scope/read-only evidence (not an OS sandbox): '+JSON.stringify(boundary)+'\nComplete original owner brief:\n'+originalTask;
  const data='\nNamed write-review-fix-v1; code-owned seat '+seat+'. No fallback/replay/adoption/cap reset or recursive launches. Original authority remains complete. Dispatch-input-only independence, not ambient secrecy.\nValidated contract:\n'+p.canonicalJSON(current.contract)+'\nPhysical pins and digests:\n'+p.canonicalJSON(stagePins);
  const test=path.resolve(cfg.cwd,current.contract.artifacts.find(a=>a.id===testId(current.contract)).path);
  const operation='\nSAME required test: bash({command:\'pi-test-node-file '+JSON.stringify({test})+'\',timeout:null}). Host alone qualifies and publishes all actual operation references; do not add receipt fields or self-certified test claims. ';
  if(role==='coder')return authority+data+'\nImplement directly; do not delegate. Only enumerated implementation files may change; acceptance test/evidence are frozen. '+(seat==='repair-1'?'ONE fresh repair; validated advisory diagnosis, never scope permission:\n'+p.canonicalJSON(diagnosis):'Initial implementation; no planner or review history is supplied.')+operation+'Retain 1-4 operations on this SAME test, finishing with qualified PASS. Qualified assertion FAIL may be fixed within this live writer; UNKNOWN stops. An edit after PASS requires fresh verification; writer receipts do not bind candidate content.\nReturn ONLY strict JSON '+p.canonicalJSON({schemaVersion:1,contractSha256:stagePins.contractSha256,status:'DONE|BLOCKED',files:['admitted writable implementation IDs']})+'; exact keys, no prose/fences/duplicate decoded keys, <=65536 UTF8 bytes.';
  if(role==='planner')return authority+data+'\nQualified independent review rejected this candidate. Read-only blind diagnosis: no added reviewer reasoning, writer/coordinator history or fix theories. No tests; qualified zero operations required. Assess entire owner authority, including safety/exclusions. Diagnosis is advisory, not truth or permission.\nReturn ONLY strict JSON {"schemaVersion":1,"contractSha256":"'+stagePins.contractSha256+'","status":"READY|BLOCKED","findings":[{"criterionId":"admitted ID or owner-authority","reason":"assessment","citations":[{"artifactId":"associated ID or owner-brief","lineStart":1,"lineEnd":1}]}],"repair":null}. Exactly every criterion plus owner-authority. READY requires repair:{artifactIds:[writable implementation IDs],steps:[nonempty advisory steps]}; BLOCKED requires null. No extra/duplicate decoded keys, prose/fences. <=65536 UTF8 bytes; <=16 steps, each reason/step <=4096 UTF8 bytes, 1-16 inclusive scoped citations per finding.';
  return authority+data+'\nRead-only fresh independent review. Assess ENTIRE original authority, safety, exclusions and all acceptance, not just checklist; omissions/conflicts FAIL owner-authority. Original-brief theories survive unchanged. No history, diagnosis or writer/test-success claims supplied.'+operation+'Independently invoke exactly ONCE on this pinned candidate; no extra operations.\nReturn ONLY strict JSON {"schemaVersion":1,"contractSha256":"'+stagePins.contractSha256+'","verdict":"PASS|FAIL","findings":[{"criterionId":"admitted ID or owner-authority","verdict":"PASS|FAIL","reason":"assessment","citations":[{"artifactId":"associated ID or owner-brief","lineStart":1,"lineEnd":1}]}]}. Exactly every criterion PLUS owner-authority. Copy the rendered seat-specific contractSha256 unchanged; do not recompute it or reuse another digest. Citations require integer inclusive line bounds: 1 <= lineStart <= lineEnd <= the pinned artifact lineCount or original owner brief line count. owner-authority may cite any admitted artifact or owner-brief; other findings only associated artifacts or owner-brief. Root PASS iff all findings PASS; FAIL requires failing finding. No extra/duplicate decoded keys, prose/fences; complete answer <=65536 UTF8 bytes, reasons <=4096 UTF8 bytes, 1-16 inclusive scoped citations each.';
 }
 function finish({seat,text,accepted,collection,helperCallId,producerQualified}){
  let checked,tests,reason='WRITE_REVIEW_FIX_UNQUALIFIED',decision='UNKNOWN';const input=current;
  // Fixed code-owned positions only; rejected text and exception content never
  // enter diagnostics. These observations do not grant any qualification.
  let qualificationStage='WRITE_REVIEW_FIX_SEAT_STATE';
  try{
   if(seat!==seats[index]||!stagePins||terminal||stopped)fail();
   const role=helpers[index].agent;
   const implementation=cfg.writeSet.filter(file=>current.contract.artifacts.some(a=>a.path===file&&writable(cfg,a)));
   qualificationStage='WRITE_REVIEW_FIX_ANSWER_VALIDATION';
   checked=role==='coder'?p.validateWriterAck(text,current.contract,stagePins,implementation):role==='planner'?p.validateDiagnosis(text,current.contract,stagePins,originalTask,implementation):p.validateBlindVerdict(text,current.contract,stagePins,originalTask);
   if(seat==='review-0')state.firstReviewVerdict=checked.verdict; // Never erase known FAIL on later uncertainty.
   qualificationStage='WRITE_REVIEW_FIX_CONTINUITY';
   validate();
   qualificationStage='WRITE_REVIEW_FIX_HELPER_QUALIFICATION';
   if(!accepted)fail();
   qualificationStage='WRITE_REVIEW_FIX_PRODUCER_TEST_QUALIFICATION';
   if(!producerQualified)fail();
   if(role==='reviewer'){
    const test=current.contract.artifacts.find(a=>a.id===testId(current.contract)).path;
    tests=p.operationCoverage([{name:'required',operation:'pi-test-node-file',test}],collection,{cwd:cfg.cwd,helperCallId,role,accepted:true});
    if(tests.coverage.status==='UNKNOWN')fail();
   }else if(!p.diagnosisTests(current.contract,collection,{cwd:cfg.cwd,helperCallId,role}))fail();
   if(role==='coder'&&checked.status!=='DONE'||role==='planner'&&checked.status!=='READY'){reason='WRITE_REVIEW_FIX_BLOCKED';fail();}
   qualificationStage='WRITE_REVIEW_FIX_CONTINUITY';
   if(role==='coder'){current=candidate(cfg,current);writing=false;decision=handoff?'WRITER_HANDOFF_COMPLETE':'ELIGIBLE_FOR_INDEPENDENT_REVIEW';}
   else if(role==='planner'){diagnosis=checked;decision='ELIGIBLE_FOR_REPAIR';}
   else if(seat==='review-0'&&checked.verdict==='FAIL'){decision='ELIGIBLE_FOR_BLIND_DIAGNOSIS';}
   else{terminal=true;state.verdict=checked.verdict==='FAIL'||tests.coverage.status==='FAIL'?'FAIL':'PASS';decision='TERMINAL_'+state.verdict;}
   const record={schemaVersion:1,pattern:NAME,launchId:cfg.launchId,seat,helperCallId,inputCandidate:input,candidate:current,contractSha256:stagePins.contractSha256,answer:checked,executionQualified:true,standardTestOperations:collection,tests:tests||null,decision};
   continuity(cfg,current);
   qualificationStage='WRITE_REVIEW_FIX_PUBLICATION';
   confirmed(seat+'-result.json',record);
   state.history.push(record);state.candidate=current;state.stage=seat;state.status=handoff&&seat==='write-0'?'handoff':terminal?'terminal':'accepted';
   confirmed('write-review-fix-result.json',state);
   if(terminal)confirmed('reviewer-verdict.json',{schemaVersion:1,pattern:NAME,launchId:cfg.launchId,verdict:state.verdict,seat,candidateSha256:current.pins.artifactManifestSha256,contractSha256:stagePins.contractSha256});
   index++;stagePins=null;
   return {accepted:true,decision,reason:'ACCEPTED'};
  }catch{
   stop();
   // Retain every actual operation and independently parsed semantic answer,
   // even when execution/publication cannot grant the next seat.
   const retained=state.history.find(r=>r.seat===seat);
   if(retained)retained.qualificationStage=qualificationStage;
   else state.history.push({seat,helperCallId,answer:checked||null,executionQualified:false,standardTestOperations:collection,decision:'UNKNOWN',reason,qualificationStage});
   state.stage=seat;
   try{confirmed('write-review-fix-result.json',state);}catch{/* stopped; no new eligibility */}
   return {accepted:false,decision:'UNKNOWN',reason,qualificationStage};
  }
 }
 function finalize(){try{validate();if(writing||state.history.length!==index||!(handoff?state.status==='handoff'&&index===1&&state.history[0].decision==='WRITER_HANDOFF_COMPLETE':terminal&&index===(state.history.length===2?2:5)))fail();confirmed('write-review-fix-result.json',state);return true;}catch{stop();try{confirmed('write-review-fix-result.json',state);}catch{}return false;}}
 validate();
 return {state,next,admit,task,validate,finish,finalize,stop,complete:()=>!stopped&&(handoff?state.status==='handoff'&&index===1:terminal&&[2,5].includes(index))};
}
module.exports={NAME,CONTRACT,seats,helpers,resolve,pin,create};
