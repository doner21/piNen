'use strict';
// PC1 offline regression. PI_WINDOW_SDK_ROOT may point at the tested piNen SDK.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const { createWindowSettingsManager, guardWindowRetry } = require('./retry-settings.cjs');
const { launchSettings } = require('./handover.cjs');
const root = process.env.PI_WINDOW_SDK_ROOT || path.resolve(__dirname, '../runtime/node_modules/@earendil-works/pi-coding-agent');
const sdk = file => import(pathToFileURL(path.join(root, 'dist/core', file)).href);

test('interactive ordinary and handover sessions retry without enabling disk/worker or provider retries', async () => {
 const {SettingsManager} = await sdk('settings-manager.js');
 for (const settings of [{retry:{enabled:false, maxRetries:0, baseDelayMs:80, maxAgentDelayMs:99, provider:{maxRetries:5, timeoutMs:30000}}}, launchSettings({provider:'fixture', id:'fixture', thinkingLevel:'high'})]) {
  const before = structuredClone(settings);
  const manager = createWindowSettingsManager(SettingsManager, settings);
  assert.deepEqual(manager.getRetrySettings(), {enabled:true, maxRetries:3, baseDelayMs:2000, maxAgentDelayMs:8000});
  assert.equal(manager.getProviderRetrySettings().maxRetries, 0);
  assert.equal(manager.getProviderRetrySettings().timeoutMs, settings.retry.provider.timeoutMs);
  assert.deepEqual(settings, before);
 }
});

test('installed agent post-run continuation: transport success, exact bounded exhaustion and exclusions', async () => {
 const {SettingsManager} = await sdk('settings-manager.js');
 const {AgentSession} = await sdk('agent-session.js');
 const manager = createWindowSettingsManager(SettingsManager, {retry:{enabled:false}});
 const proto = AgentSession.prototype;
 // Run the SDK decision, classifier and backoff; replace only elapsed time, history IO and UI.
 async function scenario(messages) {
  const delays = [], omitted = [], events = [];
  const session = {model:{contextWindow:100000}, settingsManager:manager, _retryAttempt:0,
   agent:{hasQueuedMessages:()=>false}, _emit:e=>events.push(e), _omitRecoveryAttempt:m=>omitted.push(m),
   _checkCompaction:async()=>false, _prepareRetry:proto._prepareRetry, _isRetryableError:proto._isRetryableError};
  guardWindowRetry(session);
  const timer = global.setTimeout;
  global.setTimeout = (fn, ms) => { delays.push(ms); return timer(fn, 0); };
  let calls=0, again;
  try {
   do {
    const message = messages[Math.min(calls++, messages.length-1)];
    message.usage ??= {input:0, cacheRead:0, cacheWrite:0, output:0};
    session._lastAssistantMessage = message;
    again = await proto._handlePostAgentRun.call(session);
    assert.ok(calls<=4, 'no fifth attempt');
   } while (again);
  } finally { global.setTimeout = timer; }
  return {calls, delays, omitted, events};
 }
 const failed = errorMessage => ({role:'assistant',stopReason:'error',errorMessage});
 for (const text of ['WebSocket idle timeout after 30000ms','fetch failed','Codex SSE response headers timed out after 30000ms']) {
  const failure=failed(text);
  const recovered=await scenario([failure,{role:'assistant',stopReason:'stop'}]);
  assert.deepEqual(recovered.delays,[2000]); assert.equal(recovered.calls,2); assert.deepEqual(recovered.omitted,[failure]);
  const exhausted=await scenario([failure]);
  assert.deepEqual(exhausted.delays,[2000,4000,8000]); assert.equal(exhausted.calls,4);
  assert.equal(exhausted.events.at(-1).success,false);
 }
 for (const m of [{role:'assistant',stopReason:'aborted'}, failed('401 Unauthorized'),failed('insufficient_quota'),failed('usage_limit_reached: Try again in ~500 min.'),failed('401 Unauthorized: session terminated'),failed('maximum context length exceeded')]) {
  const result=await scenario([m]); assert.equal(result.calls,1); assert.deepEqual(result.delays,[]);
 }
});
