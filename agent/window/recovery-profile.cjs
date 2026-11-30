'use strict';
// Recovery is intentionally NOT privateAgent(): no credential, context, cache,
// history or scheduler state copy. Unsupported selections fail without fallback.
const fs = require('node:fs/promises');
const path = require('node:path');
const publicModel = require('./handover.cjs');
async function json(source, name) {
 const file=path.join(source,name),st=await fs.lstat(file);
 if(!st.isFile() || st.isSymbolicLink() || st.nlink!==1 || st.size>1048576) throw Error('Recovery public configuration unavailable');
 return JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
}
async function prepare(source,target,sharedLoginDir) {
 if(typeof sharedLoginDir!=='string' || !sharedLoginDir) throw Error('Recovery requires existing shared login; no auth fallback');
 const settings=await json(source,'settings.json');
 if(!settings || settings.defaultProvider!=='openai-codex' || typeof settings.defaultModel!=='string' || !settings.defaultModel ||
     !['off','minimal','low','medium','high','xhigh','max'].includes(settings.defaultThinkingLevel) ||
     settings.enabledModels?.length || settings.thinkingBudgets!==undefined) throw Error('Unsupported recovery defaults');
 const thinkingLevel=settings.modelThinkingLevels?.[`${settings.defaultProvider}/${settings.defaultModel}`] ?? settings.defaultThinkingLevel;
 const metadata=await json(source,'models.json'),provider=metadata?.providers?.[settings.defaultProvider];
 // Provider-wide overrides/auth commands are not public selected-model DATA.
 // Do not execute them, read models-store/auth, or silently choose another route.
 if(!provider || Object.keys(provider).some(k=>k!=='models') || !Array.isArray(provider.models)) throw Error('Unsupported recovery provider metadata');
 const models=provider.models.filter(m=>m?.id===settings.defaultModel);
 if(models.length!==1) throw Error('Selected recovery model metadata unavailable');
 const definition=models[0];
 const selected=publicModel.route({model:{provider:settings.defaultProvider,...definition},thinkingLevel});
 const catalog=publicModel.modelCatalog(definition,selected);
 // Installed-resource declarations alone use the established validator/loader.
 const readDeclarations=await require('./resources.cjs').createDeclarationReader({},settings);
 const declarations=await readDeclarations();
 const fresh={...publicModel.launchSettings(selected),...declarations};
 await fs.writeFile(path.join(target,'settings.json'),JSON.stringify(fresh),{flag:'wx',mode:0o600});
 await fs.writeFile(path.join(target,'models.json'),JSON.stringify(catalog),{flag:'wx',mode:0o600});
 return selected;
}
module.exports={prepare};
