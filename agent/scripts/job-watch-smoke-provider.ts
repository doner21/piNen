// Only loaded explicitly by job-watch-smoke.cjs. No network or live account.
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default function fixture(pi: ExtensionAPI) {
 const root = process.cwd();
 const config = JSON.parse(readFileSync(join(root, 'fixture.json'), 'utf8'));
 if (!['interactive', 'headless'].includes(config.mode)) throw Error('Invalid smoke mode');
 const save = (file: string, value: unknown) => writeFileSync(join(root, file), JSON.stringify(value), { flag:'wx' });
 let round = 0, ctx: any, verified = false, returnedIdle = false;
 const doneMarker = 'JOB_WATCH_SMOKE_DONE';
 pi.on('session_start', (_, current) => { ctx = current; save('birth.json', { pid: process.pid }); });
 pi.on('session_shutdown', () => save('closed.json', { pid: process.pid, verified }));
 pi.on('agent_settled', (_, current) => {
  returnedIdle = true;
  if (verified && config.mode === 'interactive') setImmediate(() => current.shutdown());
 });
 const usage = { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
 pi.registerProvider('job-watch-fixture', {
  baseUrl: 'http://unused.invalid', api: 'job-watch-fixture', apiKey: 'fixture',
  models: [{ id:'local', name:'Job Watch fixture', reasoning:false, input:['text'], contextWindow:100000, maxTokens:128, cost:usage.cost }],
  streamSimple(model, context) {
   round++;
   const messages = context.messages;
   const last = messages[messages.length - 1];
   const text = JSON.stringify(last);
   let block: any, errorMessage: string | undefined;
   const tool = (name: string, args: Record<string, unknown>) => ({ type:'toolCall', id:`job_watch_test_${round}`, name, arguments:args });
   const say = (text: string) => ({ type:'text', text });
   if (round === 1) block = tool('start_job', { command: config.command, cwd: root, label:'smoke fixture', timeoutMinutes: 0.3 });
   else if (round === 2) {
    const id = text.match(/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/i)?.[0];
    if (last?.role !== 'toolResult' || last.isError || !id) errorMessage = 'start_job did not return a jobId';
    else block = tool(config.mode === 'interactive' ? 'watch_job' : 'wait_for', { jobId:id, timeoutMinutes:0.4 });
   } else if (round === 3 && config.mode === 'interactive') {
    if (last?.role !== 'toolResult' || last.isError) errorMessage = 'watch_job failed';
    else block = say('Fixture is waiting for the Job Watch follow-up.');
   } else if (round === (config.mode === 'interactive' ? 4 : 3)) {
    if (config.mode === 'interactive') {
     const completion = ctx?.sessionManager.getEntries().filter((e: any) => e.type === 'custom_message' && e.customType === 'job-watch-completion') ?? [];
     if (!returnedIdle || completion.length !== 1 || completion[0]?.details?.job?.exitCode !== 0 || !text.includes(doneMarker)) errorMessage = 'Expected a real idle follow-up with one successful completion';
     else verified = true;
    } else if (last?.role !== 'toolResult' || last.isError || !text.includes(doneMarker) || !/exitCode\\?":0/.test(text)) errorMessage = 'wait_for did not return a successful exit';
    else verified = true;
    if (verified) { save('verified.json', { pid:process.pid, mode:config.mode, round, verified }); block = say('Job Watch smoke passed.'); }
   } else errorMessage = 'Unexpected fixture model call';
   if (errorMessage) {
    save('failed.json', { errorMessage, round, role:last?.role });
    if (config.mode === 'interactive') setTimeout(() => ctx?.shutdown(), 100);
    block = say(errorMessage);
   }
   const message = { role:'assistant' as const, api:model.api, provider:model.provider, model:model.id, content:[block], stopReason:block.type === 'toolCall' ? 'toolUse' as const : 'stop' as const, timestamp:Date.now(), usage };
   const stream = createAssistantMessageEventStream();
   queueMicrotask(() => {
    stream.push({ type:'start', partial:message });
    stream.push({ type:'done', reason:message.stopReason, message });
    stream.end();
   });
   return stream;
  },
 });
}
