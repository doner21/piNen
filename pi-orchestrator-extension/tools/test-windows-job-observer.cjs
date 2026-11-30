'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {ROOT,environment,physical,build}=require('./build-windows-job-observer.cjs');
const FROZEN='C:/Users/you/pi-headless-runs/round10-round8-host-20261019-tg095/frozen';
function loader(){const ts=require(path.join(FROZEN,'node_modules/typescript'));require.extensions['.ts']=(mod,file)=>{const source=fs.readFileSync(file,'utf8').replaceAll('import.meta.url',JSON.stringify(require('node:url').pathToFileURL(file).href));mod._compile(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,file);};return ts;}
let runtimePromise;
function runtime(){return runtimePromise??=(async()=>{
 const modules=path.join(FROZEN,'node_modules'),{registerHooks,createRequire,isBuiltin}=require('node:module'),{pathToFileURL,fileURLToPath}=require('node:url');
 const nativeRequire=createRequire(path.join(FROZEN,'package.json'));let resolving=false;
 registerHooks({resolve(specifier,context,next){
  if(resolving||isBuiltin(specifier)||specifier.startsWith('.')||specifier.startsWith('file:'))return next(specifier,context);
  let candidate=specifier;const normalized=specifier.replaceAll('\\','/'),marker='/node_modules/';
  if(normalized.includes(marker)&&!normalized.startsWith(modules.replaceAll('\\','/')+'/'))candidate=path.join(modules,normalized.slice(normalized.indexOf(marker)+marker.length));
  try{resolving=true;const file=nativeRequire.resolve(candidate);return {url:pathToFileURL(file).href,shortCircuit:true};}catch(e){if(e.code!=='MODULE_NOT_FOUND'&&e.code!=='ERR_PACKAGE_PATH_NOT_EXPORTED')throw e;}finally{resolving=false;}
  return next(specifier,context);
 }});
 const alias=Object.fromEntries([['@earendil-works/pi-coding-agent','@earendil-works/pi-coding-agent/dist/index.js'],['@earendil-works/pi-ai','@earendil-works/pi-ai/dist/compat.js'],['typebox','typebox/build/index.mjs']].map(([name,file])=>[name,path.join(modules,file)]));
 const load=require(path.join(modules,'jiti'))(__filename,{interopDefault:true,fsCache:false,alias,nativeModules:['@earendil-works/pi-coding-agent','@earendil-works/pi-ai','@earendil-works/pi-agent-core','@earendil-works/pi-tui','typebox','chalk']});
 const gen=await load.import(path.resolve(ROOT,'../src/process-generation.ts')),ownership=await load.import(path.resolve(ROOT,'../src/worker-ownership.ts'));
 const originalSpawn=ownership.spawnOwnedWorker;let launchObserver,launchConfiguration;
 ownership.spawnOwnedWorker=async(...args)=>{launchConfiguration?.(args);const child=await originalSpawn(...args);launchObserver?.(child);return child;};
 const sub=await load.import(path.resolve(ROOT,'../src/substrate.ts'));
 return {load,gen,ownership,sub,originalSpawn,observeLaunch(fn){launchObserver=fn;},configureLaunch(fn){launchConfiguration=fn;},async normalLauncher(preflight=false){
  const filename=path.resolve(ROOT,'../src/index.ts');
  // Load the ENTIRE current module with all real imports. Only expose its
  // private launcher in memory; no extracted bodies or mocked services.
  const mod=await load.evalModule(fs.readFileSync(filename,'utf8')+'\nexport { runSubagent as round10NormalLauncher, runProviderPreflight as round10ProviderPreflight };',{filename,async:true});
  return preflight?mod.round10ProviderPreflight:mod.round10NormalLauncher;
 }};
})();}
function ownedState(){
 const env=environment('.test'),base=physical(path.join(ROOT,'.test','repair-'+require('node:crypto').randomUUID()));fs.mkdirSync(base);
 for(const name of ['temp','agent','runs','cache','config'])fs.mkdirSync(physical(path.join(base,name)));
 return {base,env:{...env,TEMP:path.join(base,'temp'),TMP:path.join(base,'temp'),HOME:base,USERPROFILE:base,APPDATA:base,LOCALAPPDATA:base,XDG_CACHE_HOME:path.join(base,'cache'),XDG_CONFIG_HOME:path.join(base,'config'),DOTNET_CLI_HOME:base,NUGET_PACKAGES:base,PI_CODING_AGENT_DIR:path.join(base,'agent'),PI_ORCHESTRATOR_RUNS_ROOT:path.join(base,'runs'),ROUND10_NATIVE_TEST_STATE:base}};
}
async function main(){
 if(process.argv.includes('--check')){
  const base=physical(path.resolve(process.argv[process.argv.indexOf('--check')+1]));
  if(path.dirname(base)!==path.join(ROOT,'.test')||!path.basename(base).startsWith('repair-'))throw Error('FRESH_STATE_REQUIRED');
  const env=environment('.test');for(const k of Object.keys(process.env))delete process.env[k];Object.assign(process.env,env,{TEMP:path.join(base,'temp'),TMP:path.join(base,'temp')});
  const {gen}=await runtime(),snapshot=gen.snapshotProcesses();if(snapshot.error)throw Error(snapshot.error);
  const proof=JSON.parse(fs.readFileSync(path.join(base,'outside-root-proof.json'),'utf8'));
  const identities=[proof.rootIdentity,proof.parentIdentity,...proof.outsideCandidates,...proof.wholeTreeMembers,proof.proof.observer].filter(Boolean);
  const unique=[...new Map(identities.map(p=>[p.pid+':'+p.born,p])).values()];
  // CIM truncates FILETIME to microseconds. Treat its full precision bucket
  // conservatively as the original generation; a different bucket is a proven
  // replacement, not a surviving member. Never use PID presence as ownership.
  const birthBucket=born=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/.test(born)?born.slice(0,26):undefined;
  const remaining=unique.filter(p=>snapshot.rows.some(r=>r.pid===p.pid&&(!birthBucket(r.born)||!birthBucket(p.born)||birthBucket(r.born)===birthBucket(p.born))));
  const replacements=unique.flatMap(p=>snapshot.rows.filter(r=>r.pid===p.pid&&birthBucket(r.born)&&birthBucket(p.born)&&birthBucket(r.born)!==birthBucket(p.born)).map(current=>({original:p,current})));
  const report={result:proof.result,status:proof.status,job:proof.proof,captured:unique.length,absent:unique.length-remaining.length,remaining,replacements};
  fs.writeFileSync(physical(path.join(base,'external-proof-'+require('node:crypto').randomUUID()+'.json')),JSON.stringify(report,null,2));console.log('EXTERNAL_NATURAL_CLOSURE '+JSON.stringify(report));
  if(remaining.length||proof.status!=='clean'||proof.result!==(process.argv.includes('--expect-red')?1:0))throw Error('FRESH_OUTSIDE_RECONCILIATION_FAILED');return;
 }
 if(!process.argv.includes('--isolated')){const {base,env}=ownedState();console.log('NATIVE_TEST_STATE '+base);const child=cp.spawn(process.execPath,[__filename,...process.argv.slice(2),'--isolated'],{cwd:ROOT,env,stdio:'inherit',windowsHide:true});const result=await new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));console.log('ISOLATED_INNER_RESULT '+JSON.stringify(result));if(result.code!==0||result.signal)process.exitCode=1;return;}
 if(process.argv.includes('--typecheck')&&process.argv.includes('--inside')){
  const ts=loader(),program=ts.createProgram(['worker-ownership','process-generation','substrate','index','infrastructure-retry','worker-terminal'].map(name=>path.resolve(ROOT,'../src/'+name+'.ts')),{noEmit:true,strict:true,skipLibCheck:true,allowJs:true,checkJs:false,allowImportingTsExtensions:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,paths:{'*':[FROZEN+'/node_modules/*']},types:['node'],typeRoots:[path.join(FROZEN,'node_modules/@types')],esModuleInterop:true});
  const errors=ts.getPreEmitDiagnostics(program);for(const d of errors)console.log('TYPECHECK '+(d.file?path.relative(ROOT,d.file.fileName):'')+' '+d.code+' '+ts.flattenDiagnosticMessageText(d.messageText,' '));
  if(errors.length)throw Error('NATIVE_TYPES_FAILED');console.log('PASS native TypeScript types');return;
 }
 if(!process.argv.includes('--prebuilt')&&!process.argv.includes('--typecheck')){build();build(true);}
 const {ownership,gen}=await runtime();
 if(!process.argv.includes('--inside')){
  const before=gen.snapshotProcesses();if(before.error)throw Error(before.error);
  const rootIdentity=before.rows.find(r=>r.pid===process.pid),parentIdentity=before.rows.find(r=>r.pid===rootIdentity?.parentPid);
  const child=await ownership.spawnOwnedWorker(process.execPath,[__filename,'--prebuilt','--isolated','--inside',...(process.argv.includes('--typecheck')?['--typecheck']:[]),...(process.argv.includes('--boundaries')?['--boundaries']:[]),...(process.argv.includes('--preflight-ownership')?['--preflight-ownership']:[]),...(process.argv.includes('--preflight')?['--preflight','--native']:[])],{cwd:ROOT,env:process.env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);
  const closed=new Promise(resolve=>child.once('close',(code)=>resolve(code)));ownership.activateOwnedWorker(child);
  const during=gen.snapshotProcesses();if(during.error)throw Error(during.error);
  const observer=child.ownership.current().nativeJob.observer;
  const outsideCandidates=during.rows.filter(r=>r.pid===observer.pid||r.parentPid===observer.pid);
  const result=await closed;await child.ownership.ended;
  const tree=child.ownership.current(),after=gen.snapshotProcesses();if(after.error)throw Error(after.error);
  const absent=outsideCandidates.filter(g=>!after.rows.some(r=>r.pid===g.pid));
  const proof={result,status:tree.status,unknown:tree.unknown,proof:tree.nativeJob,rootIdentity,parentIdentity,outsideCandidates,independentlyAbsent:absent,wholeTreeMembers:tree.members};
  fs.writeFileSync(physical(path.join(process.env.ROUND10_NATIVE_TEST_STATE,'outside-root-proof.json')),JSON.stringify(proof,null,2));
  console.log('OUTSIDE_ROOT_ACCOUNTING '+JSON.stringify(proof));
  if(tree.status!=='clean'||absent.length!==outsideCandidates.length)throw Error('OUTSIDE_NATIVE_TREE_NOT_CLEAN');
  console.log('PASS outside-root natural completion');if(result!==0)throw Error('NATIVE_CASES_FAILED');return;
 }
 await require(process.argv.includes('--preflight-ownership')?'../tests/test-round10-preflight-ownership.cjs':process.argv.includes('--preflight')?'../tests/test-round10-preflight-outcomes.cjs':process.argv.includes('--boundaries')?'../tests/test-round10-fixture-boundaries.cjs':'../tests/test-round10-native-job.cjs').run();
}
module.exports={loader,FROZEN,runtime,main};if(require.main===module)main().catch(e=>{console.error('NATIVE_TEST_FAILURE '+e.name+' '+e.message);process.exitCode=1;});
