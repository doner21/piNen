'use strict';
const path=require('node:path'),{execFileSync}=require('node:child_process');
globalThis.fetch=()=>{throw Error('PROVIDER_SERVICE_DENIED');};
for(const name of ['test-host-context.cjs','test-host-dispatch.mjs']){
 const out=execFileSync(process.execPath,['--experimental-vm-modules',path.join(__dirname,name),process.env.ITEMS23_FROZEN],{windowsHide:true,env:{...process.env},stdio:['ignore','pipe','pipe']});
 process.stdout.write(out);
}
