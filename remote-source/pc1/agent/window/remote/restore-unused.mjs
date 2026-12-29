// COPY-ONLY: evaluate the SDK initialization seam for empty managed revivals.
// A marker is just local snapshot metadata, not a grant. Call only after the
// current authenticated revive path proves the same file and exact saved head.
export const unusedMarker='pinen-never-used-checkpoint-v1';
const meta=new Set(['session_info','model_change','thinking_level_change']);
const levels=new Set(['off','minimal','low','medium','high','xhigh','max']);

export function unusedMetadata(manager){
  const entries=manager.getEntries(),leaf=entries.at(-1);
  if(leaf?.type!=='custom'||leaf.customType!==unusedMarker||leaf.data!==true||
     manager.getLeafId()!==leaf.id||!entries.slice(0,-1).every(e=>meta.has(e.type)))return null;
  const {model,thinkingLevel,messages}=manager.buildSessionContext();
  const modelEntry=entries.findLast(e=>e.type==='model_change');
  const thinking=entries.findLast(e=>e.type==='thinking_level_change');
  if(messages.length||!modelEntry||!thinking||modelEntry.provider!==model?.provider||modelEntry.modelId!==model?.modelId||
     !model?.provider||!model?.modelId||thinking.thinkingLevel!==thinkingLevel||!levels.has(thinkingLevel))return null;
  return Object.freeze({provider:model.provider,id:model.modelId,level:thinkingLevel,modelEntry:modelEntry.id,thinkingEntry:thinking.id});
}

// One constructor invocation, one resumed manager, exactly the two identical
// startup entries the SDK normally appends. Neither changed settings nor
// arbitrary new entries are accepted. Ordinary runtime methods are restored.
export function unchangedEmptyInitialization(manager,metadata,check){
  let used=false;
  return async function initialize(run){
    const refused=()=>{throw Error('Empty restore initialization changed');};
    if(used||typeof run!=='function')return refused();
    used=true;check();
    const model='appendModelChange',level='appendThinkingLevelChange';
    if(Object.hasOwn(manager,model)||Object.hasOwn(manager,level)||
       [model,level].some(k=>typeof manager[k]!=='function'))return refused();
    let step=0,installed=0;
    function sameModel(...args){
      if(this!==manager||step!==0||args.length!==2||args[0]!==metadata.provider||args[1]!==metadata.id)return refused();
      step=1;return metadata.modelEntry;
    }
    function sameLevel(...args){
      if(this!==manager||step!==1||args.length!==1||args[0]!==metadata.level)return refused();
      step=2;return metadata.thinkingEntry;
    }
    try{
      Object.defineProperty(manager,model,{value:sameModel,configurable:true});installed=1;
      Object.defineProperty(manager,level,{value:sameLevel,configurable:true});installed=2;
      const result=await run();
      if(step!==2||manager[model]!==sameModel||manager[level]!==sameLevel){result?.session?.dispose();return refused();}
      try{check();}catch(error){result?.session?.dispose();throw error;}
      return result;
    }finally{
      if(installed===2)delete manager[level];
      if(installed)delete manager[model];
    }
  };
}
