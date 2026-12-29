'use strict';
// One read-only verdict. No caller-supplied DB, issuer, executable, signing
// input or output besides the fixed words. No socket, launch or recovery.
const {readStore}=require('./project-launch.cjs');
const {source,registryNamespace}=require('./registry-client.mjs');
const {startupExclusion}=require('./project-host.mjs');
const {registryInventory}=require('./registry-inventory.mjs');
const {exact}=require('./protocol.mjs');
const {projectFolder}=require('./window-classes.mjs');
async function check(cwd,file){
 const text=source(),config=JSON.parse(text);
 if(!exact(config,['pc','owner','roster'])||config.pc!=='pc1'||!Array.isArray(config.roster))throw Error();
 const {db,intact}=readStore();let key,inventory;
 try{
  if(!db.prepare("SELECT 1 FROM project_seats WHERE phase IN ('retired','reviving') LIMIT 1").get()||!projectFolder('pc1',cwd))return false;
  const identity=require('./remote-profile.cjs').readPcIdentity();
  if(identity.owner!==config.owner||identity.pc!==config.pc)throw Error();
  const current=()=>intact()&&source()===text;
  key=await registryNamespace(identity);
  inventory=registryInventory({...config,namespaceKey:key,current,chat:()=>true});
  if(!inventory)throw Error();
  // Avoid holding a SQLite read transaction across device signing.
  return startupExclusion(db,key,identity,current,cwd,file,inventory.projectAllowed);
 }finally{inventory?.close();key?.fill(0);db.close();}
}
if(require.main===module&&process.argv.length===4)check(...process.argv.slice(2)).then(skip=>console.log(skip?'skip':'open'),()=>console.log('unavailable'));
