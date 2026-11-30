import { createHash } from 'node:crypto';
// Compaction-only upgrade from the current public shared-login Pi 0.87.1.
// All existing credential ownership/admission transforms are already installed.
export const targets = {
  'dist/core/agent-session.js': '5ebfae51db5a900596145159428e7cb57d195af9d54a28f41d4ac8ff1bfd5729',
  'dist/bundle/chunks/chunk-OJP47DM6.js': '40287aa7b92ef406ee49d854d1be4c976d943965f01eb017f93125c37350194b',
};
export const diagnosticTargets = {
  'node_modules/@earendil-works/pi-ai/dist/api/openai-codex-responses.js': 'c2cb0c519e59b50527c6f2ecc8b948e0e5bb7de045ce60b1f97e154e16b99298',
  'dist/bundle/chunks/openai-codex-responses-QDSOTBBO.js': '3bf650af1bf58bdb748f4030d23fea454d00e255b1731ca4dcb9c691dce7335f',
};
export const unchangedTargets = { 'dist/index.js': '1e3601da1e18a7be4dfdcc625d7a7fb942cc095a5d737bb1b70211af33b61e05' };
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function transform(relative, bytes) {
  if (hash(bytes) !== targets[relative]) throw Error('UNSUPPORTED_SDK_BYTES: ' + relative);
  const source = bytes.toString('utf8');
  const anchor = relative.includes('/bundle/')
    ? 'async _getSummarizationRequestAuth(model,signal){'
    : 'async _getSummarizationRequestAuth(model, signal) {';
  if (source.split(anchor).length !== 2) throw Error('PATCH_ANCHOR_NOT_UNIQUE: ' + relative);
  // Do not resolve auth here. The ordinary stream's shared request admission
  // still validates selection, guards overrides and borrows access per request.
  return Buffer.from(source.replace(anchor, anchor + "if(model.provider==='openai-codex'&&this._modelRuntime.credentials.sharedLogin)return {model};"));
}
