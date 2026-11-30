'use strict';
// Purpose-owned finite protocol. Finish is accepted before stdin/readiness,
// and EOF/error is cooperative finish, never process control.
const net=require('node:net'),cp=require('node:child_process');
function fixtureMain({ownership=process.env.ROUND10_FIXTURE_OWNERSHIP==='1'}={}){
 const role=process.argv.includes('--outsider')?'outsider':process.argv.includes('--member')?'member':process.argv.includes('--late-leaf')?'late-leaf':process.argv.includes('--leaf')?'leaf':process.argv.includes('--middle')?'middle':'worker';
 const attempt=process.env.ROUND10_FIXTURE_ATTEMPT;
 let finished=false,ready=role!=='worker',socket,announced=false,text='',protocolStarted=false;
 const startProtocol=()=>{
  if(protocolStarted)return;protocolStarted=true;
  process.stderr.write('NO_FORCE_KILL_GUARD_READY:v1\nNO_OUTPUT_MONITOR_READY:v1\n');
  console.log(JSON.stringify({type:'agent_start'}));
 };
 const record=(s,kind,extra={})=>{if(!s.writableEnded)s.write(JSON.stringify({role:kind,pid:process.pid,parentPid:process.ppid,attempt,...extra})+'\n');};
 const finish=()=>{
  if(finished)return;finished=true;
  if(role==='worker'){
   // Cooperative release is legal before stdin EOF/readiness (including a
   // retry connecting after the release latch). Still emit one finite, valid
   // fixture protocol, rather than manufacturing a monitor-loading failure.
   startProtocol();
   const refused=process.env.ROUND10_NATIVE_REFUSE==='1';
   if(refused)process.stderr.write('provider policy refused; try rephrasing\n');
   const generic=process.env.ROUND10_FIXTURE_MODE==='generic-error',unavailable=process.env.ROUND10_FIXTURE_MODE==='unavailable';
   const failed=refused||generic||unavailable;
   console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:failed?'error':'stop',content:failed?[]:[{type:'text',text:'pong'}],...(generic?{errorMessage:'fixture worker transport failure'}:unavailable?{errorMessage:'model not found'}:{})}}));
   process.stdout.write(JSON.stringify({type:'agent_end'}));
   process.stdin.unref?.();
  }
  if(role==='leaf'&&process.env.ROUND10_RETAIN_OUTPUT==='1')process.stderr.write('RETAINED_LEAF_TAIL\n');
  socket?.end();
 };
 const spawn=flag=>{
  const child=cp.spawn(process.execPath,[__filename,flag],{env:process.env,detached:flag!=='--member',stdio:process.env.ROUND10_RETAIN_OUTPUT==='1'?'inherit':'ignore',windowsHide:true});
  child.on('error',error=>record(socket,'fixture-error',{message:error.message}));
  if(flag==='--member')child.once('close',()=>record(socket,'member-closed',{pid:child.pid}));else child.unref();
 };
 const announce=()=>{
  if(!socket?.connecting&&ready&&!announced&&!finished){
   announced=true;
   const mode=process.env.ROUND10_FIXTURE_MODE;
   if(role==='worker'&&mode==='missing-readiness'||role==='member'&&mode==='missing-member')return;
   if(role==='worker'&&(mode==='refusal'||mode==='readiness-error'))record(socket,'readiness-error',{message:mode});
   else record(socket,role);
   if(role==='worker'&&mode==='blocked-result')record(socket,'blocked-result');
  }
 };
 const connect=()=>{
  socket=net.connect(process.env.ROUND10_NATIVE_PIPE);
  socket.on('error',finish);socket.on('end',finish);
  socket.on('connect',()=>{if(role==='worker')record(socket,'connected');announce();if(role==='middle'&&!ownership){spawn('--leaf');socket.end();}});
  socket.on('data',chunk=>{
   text+=chunk;let n;
   while((n=text.indexOf('\n'))>=0){const command=text.slice(0,n);text=text.slice(n+1);
    if(command==='finish'){finish();continue;}
    if(finished)continue;
    if(command==='member')spawn('--member');
    if(command==='descendant'||command==='child')spawn('--middle');
    if(command==='late-child')spawn('--late-leaf');
    if(command==='observe')console.log(JSON.stringify({type:'agent_end',willRetry:true}));
    if(ownership&&role==='middle'){spawn('--leaf');socket.end();}
   }
  });
 };
 if(role==='late-leaf'){
  // Independent gate exists before this birth. Its finish opens the main
  // channel AFTER release, exercising the server's latched late-peer path.
  const gate=net.connect(process.env.ROUND10_LATE_PIPE);let opened=false;
  const open=()=>{if(opened)return;opened=true;gate.end();connect();};
  gate.on('connect',()=>record(gate,'late-held'));
  gate.on('data',open);gate.on('end',open);gate.on('error',open);
 }else connect();
 if(role==='worker'){
  process.stdin.resume();process.stdin.on('end',()=>{
   if(finished)return;
   startProtocol();ready=true;announce();
  });
 }
}
module.exports={fixtureMain};if(require.main===module)fixtureMain();
