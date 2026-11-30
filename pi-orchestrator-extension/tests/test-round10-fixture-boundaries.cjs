'use strict';
// Additional lifecycle proof ONLY. Existing eighteen-case sources stay read-only.
// Each omitted notification has a pre-birth finite controller; window entry,
// not readiness/acquisition/root completion, initiates cooperative release.
const assert=require('node:assert/strict');
async function run(){
 const {acquisition}=require('./test-round10-native-job.cjs');
 const {production}=require('./test-round10-owned-launch.cjs');
 require('./fixtures/round8-models.cjs')(process.env.PI_CODING_AGENT_DIR);
 const results=[];
 for(const window of ['worker-readiness','member-readiness','acquisition-boundary']){
  await acquisition('disappearance',{releaseAt:window,omit:window});
  results.push('acquisition-'+window);
 }
 for(const kind of ['preflight','normal']){
  for(const window of ['worker-readiness','root-completion']){
   await production(kind,false,'boundary',{releaseAt:window,omit:window});
   results.push(kind+'-'+window);
  }
  await production(kind,true,'boundary',{releaseAt:'root-completion',omit:'root-completion',late:true});
  results.push(kind+'-blocked-root-late-peer');
  await production(kind,false,'boundary',{releaseAt:'assertion',assertion:true});
  results.push(kind+'-assertion');
  await production(kind,false,'boundary',{releaseAt:'worker-readiness',response:'generic-error'});
  results.push(kind+'-generic-response-release');
 }
 assert.equal(results.length,13);
 console.log('FIXTURE_BOUNDARIES_GREEN '+JSON.stringify({cases:results.length,results,model:'finite omitted notifications and cooperative release; not arbitrary hangs'}));
}
module.exports={run};
if(require.main===module){process.argv.push('--prebuilt','--boundaries');require('../tools/test-windows-job-observer.cjs').main().catch(error=>{console.error(error.stack);process.exitCode=1;});}
