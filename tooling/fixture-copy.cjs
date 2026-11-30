'use strict';
// Point-in-time proof for an owned, quiescent fixture, not a filesystem sandbox.
const fs=require('node:fs'),path=require('node:path');
const OMIT=new Set(['node_modules','.git','native','assets','prebuilds']);
const CODE=/\.(?:[cm]?js|json|ts|cts|mts)$/;
function refuse(reason,p){throw Error('FIXTURE_ISOLATION_'+reason+' '+p);}
const normalized=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
function parents(file,checked){
 for(let dir=path.dirname(path.resolve(file));;dir=path.dirname(dir)){
  if(checked.has(dir))break;
  const s=fs.lstatSync(dir,{bigint:true});
  if(s.isSymbolicLink()||!s.isDirectory())refuse('DIRECTORY_ALIAS',dir);
  if(normalized(fs.realpathSync.native(dir))!==normalized(dir))refuse('REPARSE_ALIAS',dir);
  checked.add(dir);if(path.dirname(dir)===dir)break;
 }
}
function ordinary(file,checked){
 parents(file,checked);
 const s=fs.lstatSync(file,{bigint:true});
 if(s.isSymbolicLink()||!s.isFile())refuse('NOT_ORDINARY',file);
 if(normalized(fs.realpathSync.native(file))!==normalized(file))refuse('REPARSE_ALIAS',file);
 if(s.ino<=0n||s.dev<0n||s.nlink<1n)refuse('AMBIGUOUS_IDENTITY',file);
 return s;
}
function same(a,b){return a.dev===b.dev&&a.ino===b.ino;}
function single(s,p){if(s.nlink!==1n)refuse('NOT_SINGLE_LINK',p);}
function pair(source,fixture,checked=new Set()){
 const a=ordinary(source,checked),b=ordinary(fixture,checked);
 if(same(a,b))refuse('SHARED_IDENTITY',fixture);
 single(a,source);single(b,fixture);
 return {source,fixture,a,b};
}
function verify(records){
 const checked=new Set();
 for(const r of records){
  const now=pair(r.source,r.fixture,checked);
  if(!same(r.a,now.a)||!same(r.b,now.b)||r.a.size!==now.a.size||r.a.mtimeNs!==now.a.mtimeNs||r.b.size!==now.b.size||r.b.mtimeNs!==now.b.mtimeNs)refuse('CHANGED_IDENTITY_OR_CONTENT',r.fixture);
 }
 return {files:records.length,independent:true,singleLink:true};
}
function copier(){
 const records=[],checked=new Set();
 function file(source,fixture){
  const before=ordinary(source,checked);single(before,source);
  fs.copyFileSync(source,fixture,fs.constants.COPYFILE_EXCL); // no clone flags
  const r=pair(source,fixture,checked);
  if(r.a.size!==r.b.size)refuse('SIZE_MISMATCH',fixture);
  if(!same(before,r.a)||before.size!==r.a.size||before.mtimeNs!==r.a.mtimeNs)refuse('SOURCE_CHANGED',source);
  records.push(r);
 }
 function code(source,fixture){
  // Directory checks before enumeration; never descend into excluded payloads.
  parents(path.join(source,'NONAUTH-directory-proof'),checked);
  fs.mkdirSync(fixture,{recursive:true});
  parents(path.join(fixture,'NONAUTH-directory-proof'),checked);
  for(const e of fs.readdirSync(source,{withFileTypes:true})){
   if(OMIT.has(e.name))continue;
   const a=path.join(source,e.name),b=path.join(fixture,e.name);
   if(e.isSymbolicLink())refuse('LINK_ENTRY',a);
   if(e.isDirectory())code(a,b);
   else if(CODE.test(e.name))file(a,b);
  }
 }
 return {file,code,records,verify:()=>verify(records)};
}
module.exports={copier,pair,verify};
