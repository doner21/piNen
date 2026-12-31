import {createHash,verify} from 'node:crypto';
import {closeSync,fstatSync,lstatSync,openSync,readSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {canonicalPath} from './gate.mjs';
import {exact,unb64} from './protocol.mjs';
import {pcRefusal,reviveRequest,revivedAnswer,lifePermit,completionEnd,successorLink,lifeAnswer,lifeCommit,lifeProof,lifeRequest,sameWatch,closedAnswer,SETTLE_MS} from './lifecycle-wire.mjs';
import {projectRequest,projectRevive,projectOutput,projectProof,projectPermit} from './project-wire.mjs';
import {processStarts,projectStarts,inventoryProbe} from './registry-process.mjs';
import {selection,unchanged} from './saved-session.mjs';
import {createRequire} from 'node:module';
import {pinFeature} from './feature-switch.mjs';
import {needsIdle,stopAction,chatOutput,chatProof,changeProof,signature} from './window-chat-wire.mjs';
import {counterMs,deadline,exchange,permitted,livePipe,checkRetire,lifePermitted} from './window-chat-local.mjs';
import {inventoryText,REGISTRY_MS,requestOK,rowsOK} from './registry-wire.mjs';
const file=fileURLToPath(new URL('../registry-source.json',import.meta.url));
export function source(){
  try{
    if(!canonicalPath(file,'file'))return null;
    const st=lstatSync(file,{bigint:true});
    const same=s=>s.isFile()&&s.nlink===1n&&['dev','ino','ctimeNs','mtimeNs','size'].every(k=>s[k]===st[k]);
    if(!same(st)||st.size<=0n||st.size>32768n)return null;
    const fd=openSync(file,'r');
    try{
      const buf=Buffer.alloc(Number(st.size)+1);
      if(!same(fstatSync(fd,{bigint:true}))||readSync(fd,buf)!==buf.length-1||!same(fstatSync(fd,{bigint:true}))||
        !same(lstatSync(file,{bigint:true}))||!canonicalPath(file,'file'))return null;
      return buf.toString('utf8',0,buf.length-1);
    }finally{closeSync(fd);}
  }catch{return null;}
}
export async function registryNamespace({issuer,owner,pc,signCng}){
  const domain='pinen-discovery-namespace-v1';
  const context=createHash('sha256').update(JSON.stringify([domain,issuer,owner,pc])).digest('base64url');
  const sig=await signCng(JSON.stringify([domain,context]));
  if(typeof sig!=='string'||!/^[-\w]{342}$/.test(sig))return;
  return createHash('sha256').update(sig).digest();
}
// The network supplies no paths,
// session selectors, executable names, or parameters for the process check.
export function registryClient({pc,owner,issuer,g,permitKey,signCng,current,send,launchSaved,project,now=counterMs}){
  if(pc!=='pc1'||!current())return null;
  const text=source();if(!text)return null;
  let config;try{config=JSON.parse(text);}catch{return null;}
  if(!exact(config,['pc','owner','roster'])||config.pc!==pc||config.owner!==owner||!Array.isArray(config.roster))return null;
  let reader,pending=false,closed=false;
  const live=()=>!closed&&current()&&source()===text;
  const marker=pinFeature('chat');
  const enabled=()=>!!permitKey&&!!marker?.()&&live();
  let answering=false,eligible=new Set(),until=0,anchor,leaseEnd=0,crossing;
  const spent=new Map(),lane=signCng.chatLane?.();
  const signChat=lane?.sign??signCng;
  const inventoryLane=signCng.inventoryLane?.();
  const processes=inventoryLane?inventoryProbe({list:true}):undefined;
  let peerProcesses;
  // A capped inventory read may still own its sampler at delivery. Sample
  // fresh in a separate, lazy helper; keep the same limits and no PID cache.
  const peerProbe=processes?pids=>live()?(peerProcesses??=inventoryProbe({list:true})).probe(pids):Promise.resolve(new Map()):undefined;
  const signInventory=inventoryLane?.sign??signCng;
  const channels=new Map();
  function open(row,slot){
    channels.get(slot)?.pipe.close();
    const c={queue:Promise.resolve(),depth:0,slot};
    const ended=()=>{if(channels.get(slot)===c)channels.delete(slot);};
    c.pipe=livePipe(row,(q,n,known,output)=>{
      const valid=()=>channels.get(slot)===c&&c.watch===q&&c.active()&&reader.select(q.input.target,false);
      if(++c.depth>8)return c.pipe.close();
      c.queue=c.queue.then(async()=>{
        if(!valid())return;
        const proof=await changeProof(issuer,pc,q,n,known,output);
        if(!valid())return;
        const sig=await signChat(proof);
        if(!signature(sig)||!valid())return c.pipe.close();
        c.idle=output.state==='idle'?output.revision:null;
        send({t:'window-change',g,nonce:q.nonce,n,known,output,sig});
      }).catch(()=>c.pipe.close()).finally(()=>{c.depth--;});
    },ended);
    channels.set(slot,c);return c;
  }
  async function answerChat(q,slot){
    const target=q.input?.target,arrived=now();
    // Validate against the exact signed inventory at admission. A replacement
    // observation can withdraw the target but cannot move an admitted deadline.
    // Inventory and chat travel in opposite directions. A live text send
    // crossing the immediately preceding sample still has to consume the
    // exact idle revision published on this same authenticated follow.
    const latest=anchor,prior=q.anchor===latest?null:crossing;
    const match=c=>c.pipe.target===target;
    const feeds=[...channels.values()].filter(match);
    const feed=feeds.find(c=>c.idle&&c.idle===q.input.revision);
    const liveText=()=>feed&&channels.get(feed.slot)===feed&&feed.idle&&feed.idle===q.input.revision&&
      feed.active()&&q.until<=feed.watch.until&&exact(q.input,['target','id','revision','text']);
    const crossedWrite=prior&&needsIdle(q.input);
    // Only the read-only thumbnail fetch, never a download, receipt,
    // upload, or attachment action. permitted() validates the entire frame.
    const preview=q.input?.direction==='down'&&q.input.media?.t==='media-sent'&&q.input.media.preview===true;
    if(q.anchor!==latest){
      if(!prior||q.anchor!==prior.anchor||arrived<latest||!prior.eligible.has(target))return;
      if(crossedWrite){
        // A signed text permit consumes its own still-live feed grant,
        // strictly inside both leases, even if signing took over a second.
        if(!liveText())return;
      }else if(arrived-latest>=1000||!preview&&!Object.keys(q.input).every(k=>['target','known','page','follow','tail'].includes(k)))return;
    }
    const end=prior?Math.min(prior.end,leaseEnd):leaseEnd,issuedUntil=prior?Math.min(prior.until,until):until;
    const active=()=>enabled()&&q.g===g&&eligible.has(target)&&now()<deadline(q)&&now()<end&&q.until<=issuedUntil;
    if(!await permitted(q,{owner,issuer,permitKey},active)||!active())return;
    if(crossedWrite&&!liveText())return;
    // A crossed follow can issue a new idle revision before the relay
    // receives the new inventory. Close the overlap on proof the relay
    // has advanced, not on use of the older sample. Nonces remain one-use.
    if(!prior&&latest===anchor)crossing=null;
    for(const [nonce,end] of spent)if(end<=now())spent.delete(nonce);
    if(spent.has(q.nonce)||spent.size>=512)return;
    spent.set(q.nonce,deadline(q));
    const row=reader?.select(target,needsIdle(q.input));
    if(!row||!active()||(!row.tick)!==!!q.legacySig)return;
    if((q.input.follow||q.input.check)&&!row.push||q.input.tail&&!row.tail)return;
    let c=feed??feeds[0];
    if(needsIdle(q.input))for(const f of feeds)f.idle=null;
    if(q.input.follow){
      c=feeds.find(f=>f.slot===slot)??open(row,slot);c.watch=q;c.active=active;c.idle=null;
      // Keep the first response ahead of any immediately following change.
      const gate=Promise.withResolvers();c.queue=gate.promise;c.release=gate.resolve;
    }
    const dispatchAt=now();
    let phases;
    const output=c&&!stopAction(q.input)?await c.pipe.request(q,active,x=>{phases=x;}):await exchange(row,q,active,!row.tick);
    const acceptedAt=now();
    if(!active()||!output||!chatOutput(output,q.input)||!reader.select(target,false))return;
    const proof=await chatProof(issuer,pc,q,output);if(!active())return;
    const sig=await signChat(proof);
    if(!signature(sig)||!active()||!reader.select(target,false))return;
    if(c&&c.watch===q)c.idle=output.state==='idle'?output.revision:null;
    const measured=c&&q.input.id&&output.outcome==='accepted';
    send({t:'window-chat-answer',g,nonce:q.nonce,output,sig,...(measured?{hostMs:dispatchAt-arrived,windowMs:acceptedAt-dispatchAt,proofMs:now()-acceptedAt,...(phases?{phases}:{})}:{})});return true;
  }
  const life=pinFeature('lifecycle');
  let offer,retiring=false,idleTargets=new Set();
  const connected=q=>!!life?.()&&live()&&q.g===g;
  const fresh=q=>connected(q)&&q.anchor===anchor&&q.until<=until&&q.anchor+q.elapsedMs<=now()&&
    now()<Math.min(leaseEnd,deadline(q));
  const diagnostic=(q,reason)=>!connected(q)?'link-changed':q.anchor!==anchor?'sample-changed':
    now()>=Math.min(leaseEnd,deadline(q))?'lease-expired':reason;
  async function consume(q){
    if(!reader||!await lifePermitted(q,{owner,issuer,permitKey},()=>fresh(q))||!fresh(q))return diagnostic(q,'permit');
    for(const [nonce,end] of spent)if(end<=now())spent.delete(nonce);
    if(spent.has(q.nonce)||spent.size>=512)return 'replay';
    spent.set(q.nonce,deadline(q));return true;
  }
  function selected(q,{row,target}){
    if(!fresh(q)||!idleTargets.has(target))return false;
    const match=reader.managed(q.input);
    return match?.target===target&&selection(match.row)===selection(row)&&fresh(q);
  }
  async function preflight(q){
    const auth=await consume(q);if(auth!==true)return auth;
    offer=null;
    const match=reader.managed(q.input);if(!match||!selected(q,match))return diagnostic(q,'selection');
    const {row,target}=match;
    let reason='window-unavailable';
    const result=await checkRetire(row,q,()=>fresh(q),code=>{reason=code;});
    const output={target,revision:result?.revision};
    if(!lifeAnswer(output))return diagnostic(q,reason);
    if(result.selection!==selection(row)||!selected(q,match))return diagnostic(q,'selection');
    if(!unchanged(row,result.head))return 'history';
    const proof=await lifeProof(issuer,pc,q,output);if(!selected(q,match))return diagnostic(q,'selection');
    const sig=await signCng(proof);if(!signature(sig)||!selected(q,match))return diagnostic(q,'proof');
    offer={row,...output,head:result.head,until:q.until,end:Math.min(leaseEnd,deadline(q))};
    send({t:'retire-check-answer',g,nonce:q.nonce,output,sig});return true;
  }
  async function commit(q){
    const auth=await consume(q);if(auth!==true)return auth;
    const held=offer;
    if(!held||q.revision!==held.revision||q.target!==held.target||q.until>held.until||!sameWatch(q.input,held.row.watch))return 'pc-offer';
    offer=null; // No second dispatch, even after a timeout or a failed check.
    if(now()>=held.end)return 'offer-expired';
    if(!selected(q,held))return diagnostic(q,'selection');
    const {row,head,target,revision}=held;
    let born=(await processStarts([row.pid])).get(row.pid);
    // One inconclusive read, never an observed exit or PID mismatch. This is
    // before the sole local request, under the same consumed offer and nonce.
    if(born===undefined&&now()+1000<Math.min(held.end,deadline(q))&&selected(q,held)&&unchanged(row,head)){
      born=(await processStarts([row.pid])).get(row.pid);
    }
    if(born===null)return 'pid-gone';
    if(!Number.isSafeInteger(born)||born<=0)return 'pid-unknown';
    if(born>row.started)return 'pid-changed';
    if(!selected(q,held))return diagnostic(q,'selection');
    if(!unchanged(row,head))return 'history';
    let reason='window-unavailable';
    const ack=await checkRetire(row,q,()=>fresh(q)&&now()<held.end&&idleTargets.has(target),code=>{reason=code;});
    if(!ack?.accepted||ack.revision!==revision)return diagnostic(q,reason);
    // The permit may now expire. Only observe the original process. Missing
    // PID alone, PID reuse, query failure or socket loss never proves exit.
    const end=Math.min(now(),deadline(q),held.end)+SETTLE_MS;
    const observing=()=>connected(q)&&now()<end;
    let saved,gone=false;
    while(observing()){
      saved=reader.closure(held,q.nonce);
      if(saved){
        const status=(await processStarts([row.pid])).get(row.pid);
        if(status===null){gone=true;break;}
        if(status!==born)return 'settlement';
      }
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    const stable=()=>observing()&&!!saved&&reader.closure(held,q.nonce)===saved&&observing();
    const output={target,revision,closed:true,saved};
    if(!gone||!closedAnswer(output,q)||!stable())return 'closure';
    const proof=await lifeProof(issuer,pc,q,output);if(!observing())return 'settlement';
    const sig=await signCng(proof);if(!signature(sig)||!stable())return 'closure-proof';
    send({t:'retire-commit-answer',g,nonce:q.nonce,output,sig});return true;
  }
  async function revive(q){
    const x=q.input;
    if(!launchSaved||!reader||q.sub!==owner||!fresh(q))return;
    const text=await lifePermit(issuer,pc,q);
    if(!verify('RSA-SHA256',Buffer.from(text),permitKey,unb64(q.sig))||!fresh(q))return;
    for(const [nonce,end] of spent)if(end<=now())spent.delete(nonce);
    if(spent.has(q.nonce)||spent.size>=512)return;
    const complete=completionEnd(q);
    spent.set(q.nonce,complete);
    const record=reader.saved(x);if(!record||!fresh(q))return;
    const live=()=>connected(q)&&now()<complete;
    const matches=(pid,proving=false)=>live()&&reader.saved(x,pid,proving)?.head===record.head&&live();
    return launchSaved(q,record,()=>fresh(q)&&matches()&&fresh(q),live,matches,async({generation,base,nonce,pid},current)=>{
      const stable=()=>current()&&matches(pid)&&current();
      if(!stable())return;
      const output={revision:x.revision,generation,base,link:await successorLink(nonce)};
      if(!revivedAnswer(output,q)||!stable())return;
      const proof=await lifeProof(issuer,pc,q,output);if(!stable())return;
      const sig=await signCng(proof);
      if(!signature(sig)||!stable())return;
      return ()=>{
        if(!stable())return false;
        send({t:'revive-answer',g,nonce:q.nonce,output,sig});return true;
      };
    });
  }
  function lifecycle(q,run){
    const refused=reason=>{if(!closed)send({t:q.t+'-unavailable',g,nonce:q.nonce,
      ...(run!==revive?{reason:pcRefusal(reason)?reason:'pc-exception'}:{})});};
    if(retiring)return refused('pc-busy');
    retiring=true;
    void run(q).catch(()=>false).then(ok=>{retiring=false;if(ok!==true)refused(ok);}).catch(()=>{});
  }
  let opening,projects,projectTargets=new Map();
  const projectSwitch=project&&pinFeature('project');
  const projectLive=()=>!!projectSwitch?.()&&!!life?.()&&enabled()&&(!project.current||project.current()===true);
  function projectFresh(q){
    const row=projectTargets.get(q.input.target);
    return !!row&&projectLive()&&fresh(q)&&(q.t==='project-revive'?
      !!row.revision&&row.revision===q.input.revision&&row.saved===q.input.saved:
      row.project===true&&row.state==='idle'&&eligible.has(q.input.target));
  }
  async function answerProject(q){
    if(!projects||!projectFresh(q)||!verify('RSA-SHA256',Buffer.from(projectPermit(issuer,pc,q)),permitKey,unb64(q.sig))||!projectFresh(q))return false;
    const output=await projects.run(q);
    const stable=()=>projectLive()&&q.g===g&&(q.t!=='project-check'||projectFresh(q));
    if(!stable()||!projectOutput(output,q))return false;
    const proof=await projectProof(issuer,pc,q,output);if(!stable())return false;
    const sig=await signCng(proof);if(!signature(sig)||!stable())return false;
    send({t:'project-answer',g,nonce:q.nonce,output,sig});return true;
  }
  function initialize(){
    return opening??=(async()=>{
      const valid=live;
      const {registryInventory}=await import('./registry-inventory.mjs');
      if(!valid())return;
      const namespaceKey=await registryNamespace({pc,owner,issuer,signCng});
      if(!namespaceKey)return;
      try{
        if(!valid())return;
        const inventory=registryInventory({pc,roster:config.roster,current:live,namespaceKey,chat:enabled,probe:processes?.probe??project?.probe,peerProbe});
        let candidate;
        if(inventory&&projectLive())try{
          const {projectHost}=await import('./project-host.mjs');
          if(projectLive())candidate=projectHost({pc,owner,issuer,g,permitKey,namespaceKey,db:project.db,launch:project.launch,
            link:projectLive,fresh:projectFresh,probe:project.probe??projectStarts,select:target=>inventory.select(target,true),
            allowed:inventory.projectAllowed,rows:inventory.projectRows});
        }catch{} // An unprovisioned Project adapter never displaces discovery or chat.
        if(!live()){candidate?.stop();inventory?.close();return;}
        projects=candidate;reader=inventory;
      }finally{namespaceKey.fill(0);}
    })().finally(()=>{opening=undefined;});
  }
  async function answer(q){
    const expires=now()+q.remainingMs;
    const valid=()=>live()&&now()<expires;
    if(!valid())return;
    if(!reader)await initialize();
    if(!valid())return;
    if(projects&&projectLive())await projects.recover();
    if(!valid())return;
    let snapshot=await reader?.read();
    if(snapshot&&projects&&projectLive())try{snapshot=projects.inventory(snapshot,reader);}catch{} // No Project controls on incomplete proof.
    const rows=snapshot?.map(({target,type,state,name,folder,chat,legacy,push,tail,original,project,revision,saved,checkPc})=>({target,type,state,name,folder,
      ...(project?{project:true}:checkPc?{revision,checkPc:true}:revision?{revision,saved}:{}),...(original&&life?.()?{original}:{}),...(chat?{chat:true}:{}),...(legacy?{legacy:true}:push?{push:true,...(tail?{tail:true}:{})}:{})}));
    if(!valid()||!rowsOK(rows))return;
    const sample=now();
    const proof=await inventoryText(issuer,pc,q,rows,sample);if(!valid())return;
    const sig=await signInventory(proof);if(!valid())return;
    crossing=anchor&&sample>anchor?{anchor,eligible,end:leaseEnd,until}:null;
    eligible=new Set(rows.filter(r=>r.chat).map(r=>r.target));until=q.until;
    projectTargets=new Map(rows.filter(r=>r.project||r.revision&&!r.checkPc).map(r=>[r.target,r]));
    idleTargets=new Set(rows.filter(r=>!r.chat&&r.state==='idle').map(r=>r.target));
    if(offer&&!idleTargets.has(offer.target))offer=null;
    anchor=sample;leaseEnd=expires;
    send({t:'inventory-answer',g,nonce:q.nonce,rows,sig,anchor});return true;
  }
  send({t:'inventory-ready',g});
  if(life?.())send({t:'retire-check-ready',g});
  if(enabled())send({t:'window-chat-ready',g,pipes:4});
  let peers,peerLane;
  if(enabled()&&pinFeature('peers'))try{
    const {peerHost}=createRequire(import.meta.url)('./peer-host.mjs');
    peerLane=signCng.peerLane?.();
    peers=peerHost({pc,owner,issuer,g,permitKey,signCng:peerLane?.sign??signCng,send,current:enabled,inventory:async()=>{if(!reader)await initialize();return reader;}});
    if(!peers){peerLane?.close();peerLane=undefined;}
  }catch{peerLane?.close();peerLane=undefined;}
  // Start empty interpreters only after every potentially throwing ready
  // notification. Otherwise construction could fail without returning close().
  try{inventoryLane?.warm();processes?.warm();}catch{}
  try{peerLane?.warm();}catch{}
  // Start evidence-only reconciliation as soon as the authenticated PC link
  // is ready, even without an open phone. First inventory joins this pass.
  if(projectLive())void initialize().then(()=>projects?.recover()).catch(()=>{});
  return {
    peer:x=>peers?.receive(x),
    remember(entry){
      void (async()=>{
        if(!life?.()||!live())return;
        if(!reader)await initialize();
        if(live()&&life())reader?.remember(entry);
      })().catch(()=>{});
    },
    projectAction(q){
      if(closed||!projects||q?.g!==g||q.sub!==owner||!(projectRequest(q)||projectRevive(q)))return;
      const refuse=()=>{if(!closed)send({t:'project-unavailable',g,nonce:q.nonce});};
      if(retiring)return refuse();
      retiring=true;
      void answerProject(structuredClone(q)).catch(()=>false).then(ok=>{retiring=false;if(!ok)refuse();}).catch(()=>{});
    },
    revive(q){
      if(!reviveRequest(q)||closed||q.g!==g)return;
      lifecycle(q,revive);
    },
    preflight(q){
      if(!lifeRequest(q)||closed||q.g!==g)return;
      lifecycle(q,preflight);
    },
    commit(q){
      if(!lifeCommit(q)||closed||q.g!==g)return;
      lifecycle(q,commit);
    },
    chat(packet){
      if(closed||packet.g!==g)return;
      // Follow-only transport hint; no input can select another pipe.
      // Strip before validating and forwarding the original signed permit.
      const {pipe:slot=0,...q}=packet;
      if(!Number.isInteger(slot)||slot<0||slot>3||('pipe' in packet&&!q.input?.follow))return;
      if(answering){send({t:'window-chat-unavailable',g,nonce:q.nonce});return;}
      answering=true;
      void answerChat(q,slot).catch(()=>false).then(ok=>{
        answering=false;
        const c=channels.get(slot);
        if(c?.watch===q){
          c.release();if(!ok)c.pipe.close();
        }
        if(!ok&&!closed)send({t:'window-chat-unavailable',g,nonce:q.nonce});
      }).catch(()=>{});
    },
    receive(q){
      if(!requestOK(q)||q.g!==g||q.sub!==owner||pending)return;
      pending=true;
      void answer(q).catch(()=>false).then(ok=>{
        pending=false;
        if(!ok&&!closed)send({t:'inventory-unavailable',g,nonce:q.nonce});
      }).catch(()=>{});
    },
    close(){closed=true;peers?.close();peerLane?.close();offer=null;projects?.stop();lane?.close();for(const c of channels.values())c.pipe.close();reader?.close();peerProcesses?.close();processes?.close();inventoryLane?.close();}
  };
}
