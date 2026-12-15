import {createHash} from 'node:crypto';
import {withSettleCleanup} from './settle-cleanup.mjs';
// Pure source transforms over the pinned piNen postimages, never live edits.
export function withTerminalHost(source) {
 if(createHash('sha256').update(source).digest('hex')!=='5c83fcd47455a602c84c8d3f10aaeb2c030b412db9b9d21938cd70c07b030d96') throw Error('Unexpected host-work baseline');
 return source+`
import {randomUUID as terminalRunId} from 'node:crypto';
const terminalOwners = new WeakMap();
export function registerTerminalObserver(session, notify, onDispose) {
 if (!session || typeof notify !== 'function' || terminalOwners.has(session)) throw Error('Invalid terminal observer binding');
 if (onDispose !== undefined && typeof onDispose !== 'function') throw Error('Invalid terminal disposal binding');
 const row = {notify, onDispose, active:undefined}; terminalOwners.set(session,row);
 return () => { if(terminalOwners.get(session)===row) terminalOwners.delete(session); };
}
export function retireTerminalObservation(session) {
 const row=terminalOwners.get(session); if(!row)return;
 terminalOwners.delete(session);
 row.onDispose?.();
}
// Tool admission may ignore a historical inspection only during the separate
// run that the SDK actually started with a Job Watch receipt.
export function startedJobWatchAfter(session, userEntryId) {
 const active=terminalOwners.get(session)?.active;
 return active?.jobWatchAfter === userEntryId && typeof userEntryId === 'string' &&
  active.manager === session.sessionManager && active.runner === session.extensionRunner &&
  active.generation === active.runner.participationGeneration &&
  (session._isAgentRunActive || session._isEmittingAgentSettled);
}
export function beginTerminalObservation(session, messages) {
 const row=terminalOwners.get(session); if(!row) return;
 const runner=session.extensionRunner, manager=session.sessionManager, generation=runner.participationGeneration;
 const id=session.sessionId, file=session.sessionFile;
 const anchor=manager.getLeafId();
 // The SDK passes a single custom message only when it starts a separate
 // run. A queued or passively appended receipt cannot reclassify that run.
 const startedByCustomMessage=messages?.role==='custom';
 // A successful turn is only a candidate for a store check. Match this run's
 // single text input to a new user entry, never a historical branch message.
 const users=Array.isArray(messages)?messages.filter(m=>m?.role==='user'):[];
 const input=users.length===1?users[0]:undefined;
 const content=input?.content, text=Array.isArray(content)&&content.length===1&&content[0]?.type==='text'?content[0].text:undefined;
 const scheduled=typeof text==='string' && text.startsWith('[Agent Scheduler Wake-Up]\\nSchedule: #sched-') && Number.isSafeInteger(input.timestamp);
 const inputTime=input?.timestamp;
 const run=terminalRunId();
 const jobWatchAfter=startedByCustomMessage && messages.customType==='job-watch-completion'
  ? manager.getBranch().findLast(e=>e.type==='message' && e.message.role==='user')?.id : undefined;
 const active={jobWatchAfter,manager,runner,generation}; row.active=active;
 // A tool can switch routes within this same run. Fence settlement against
 // the final route, not the route before the tool executed.
 return async (reason, model, thinking)=>{
  if(row.active!==active || terminalOwners.get(session)!==row) return;
  row.active=undefined;
  if (!['provider-error','settle-error','uncovered-work'].includes(reason) || !file || !id || session._agentRunAbortRequested ||
    session.extensionRunner!==runner || session.sessionManager!==manager || runner.participationGeneration!==generation ||
    session.sessionId!==id || session.sessionFile!==file || session.model!==model || session.thinkingLevel!==thinking || session.agent.hasQueuedMessages()) return;
  const branch=manager.getBranch(), at=anchor?branch.findIndex(e=>e.id===anchor):-1;
  if(anchor && at<0) return;
  if(reason==='uncovered-work') {
   if(!scheduled) return;
   const entered=branch.slice(at+1).filter(e=>e.type==='message' && e.message.role==='user');
   if(entered.length!==1) return;
   const m=entered[0].message, c=m.content;
   if(m.timestamp!==inputTime || !Array.isArray(c) || c.length!==1 || c[0]?.type!=='text' || c[0].text!==text) return;
  }
  runner.assertActive(); await row.notify(Object.freeze({run,reason,...(startedByCustomMessage ? {startedByCustomMessage:true} : {})}));
 };
}
`;
}
function once(src,from,to){if(src.split(from).length!==2)throw Error('Unexpected run boundary');return src.replace(from,to);}
// Preserve the original errors for AgentSession's settle cleanup and private
// terminal observer without changing dispatch for ordinary or shutdown events.
export function withRunnerSettle(source){
 if(createHash('sha256').update(source).digest('hex')!=='154a33196c66665c17115f4316d462db3292c205d75e0435c07c1f7f98e72f31')throw Error('Unexpected extension runner baseline');
 const start=source.indexOf('    async #emit(event, owner) {'), end=source.indexOf('        return result;\n    }',start);
 if(start<0||end<=start)throw Error('Missing runner dispatch boundary');
 let body=source.slice(start,end);
 body=once(body,'const shutdownFailures = [];','const shutdownFailures = [];\n        const settleFailures = [];');
 body=once(body,'                    const message = err instanceof Error',`                    if (event.type === 'agent_settled') {
                        settleFailures.push(err);
                        try {
                            this.emitError({extensionPath:ext.path,event:event.type,error:err instanceof Error ? err.message : String(err),stack:err instanceof Error ? err.stack : undefined});
                        } catch (reportError) { settleFailures.push(reportError); }
                        continue;
                    }
                    const message = err instanceof Error`);
 let result=source.slice(0,start)+body+`        if (settleFailures.length === 1) throw settleFailures[0];
        if (settleFailures.length) throw new AggregateError(settleFailures, 'Extension settle handlers failed', {cause:settleFailures[0]});
`+source.slice(end);
 result=once(result,'async emitInput(text, images, source, streamingBehavior)', 'async emitInput(text, images, source, streamingBehavior, onPreflightDone)');
 return once(result,'                        streamingBehavior,\n', '                        streamingBehavior,\n                        onPreflightDone,\n');
}
export function withTerminalRun(source){
 let src=withSettleCleanup(source);
 // Input observers run before provider preflight. A rejected or intercepted
 // attempt has no agent_settled event; close its exact reservation here.
 src=once(src,'async _runInputHandlers(text, images, source, streamingBehavior)', 'async _runInputHandlers(text, images, source, streamingBehavior, onPreflightDone)');
 src=once(src,'this._extensionRunner.emitInput(text, images, source, streamingBehavior)', 'this._extensionRunner.emitInput(text, images, source, streamingBehavior, onPreflightDone)');
 src=once(src,'        const preflightResult = options?.preflightResult;\n        let messages;',`        const preflightResult = options?.preflightResult;
        const preflightObservers = new Set();
        const onPreflightDone = callback => { if (typeof callback === 'function') preflightObservers.add(callback); };
        let admitted = false, messages;`);
 src=once(src,'this.isStreaming ? options?.streamingBehavior : undefined);','this.isStreaming ? options?.streamingBehavior : undefined, onPreflightDone);');
 src=once(src,'                preflightResult?.(true);\n                return;\n            }\n            // Flush', '                preflightResult?.(true);\n                admitted = true;\n                return;\n            }\n            // Flush');
 src=once(src,'                messages.unshift(updateMessage);\n        }','                messages.unshift(updateMessage);\n            preflightResult?.(true);\n            admitted = true;\n        }');
 src=once(src,'        if (!messages) {\n            return;\n        }\n        preflightResult?.(true);\n        await this._runAgentPrompt(messages);',`        finally {
            for (const callback of preflightObservers) {
                try { callback(admitted); } catch {} // Never mask the preflight result.
            }
            preflightObservers.clear();
        }
        if (messages) await this._runAgentPrompt(messages);`);
 const disposeGuard='    dispose() {\n        if (this._cooperativeReplacement?.ownedDelivery(this))\n            throw new Error("Cooperative replacement owns disposal");';
 src=once(src,disposeGuard,disposeGuard+'\n        try { retireTerminalObservation(this); } catch {}');
 src=once(src,'    async _runAgentPrompt(messages) {','    async _runAgentPrompt(messages) {\n        let report; try { report = beginTerminalObservation(this, messages); } catch {}\n        let disposition, failed = false, beforeSettle = false, original;');
 src=once(src,'                if (await this._handlePostAgentRun()) {','                disposition = this._lastAssistantMessage?.stopReason;\n                if (await this._handlePostAgentRun()) {');
 src=once(src,'                if (this._agentRunAbortRequested || !(await this._runBeforeSettleBoundary()))\n                    break;', '                if (this._agentRunAbortRequested) break;\n                beforeSettle = true;\n                const resume = await this._runBeforeSettleBoundary();\n                beforeSettle = false;\n                if (!resume) break;');
 const start=src.indexOf('        finally {',src.indexOf('    async _runAgentPrompt(messages) {'));
 const end=src.indexOf('    async _handlePostAgentRun()',start);
 if(start<0 || end<=start)throw Error('Missing run finalizer');
 src=src.slice(0,start)+`        catch (e) { failed = true; original = e; }
        const cleanup = [];
        if (this._agentRunAbortRequested) { try {this._finishCancelledRetry();} catch(e) {cleanup.push(e);} }
        this._runSystemPromptOptions = undefined;
        try { this._flushPendingBashMessages(); } catch(e) {cleanup.push(e);}
        try { this._flushPendingCustomMessages(); } catch(e) {cleanup.push(e);}
        const finalModel = this.model, finalThinking = this.thinkingLevel;
        try { await this._emitAgentSettled(); } catch(e) {cleanup.push(e);}
        // A reporter failure must not mask the original run or settle outcome.
        try { await report?.(disposition==='aborted' ? undefined : cleanup.length || beforeSettle ? 'settle-error' : !failed && disposition==='error' ? 'provider-error' : !failed && disposition==='stop' ? 'uncovered-work' : undefined, finalModel, finalThinking); } catch {}
        const failures = failed ? [original,...cleanup] : cleanup;
        if(failures.length===1) throw failures[0];
        if(failures.length) throw new AggregateError(failures,'Agent run and cleanup failed',{cause:failures[0]});
    }
`+src.slice(end);
 return `import {beginTerminalObservation,retireTerminalObservation} from './host-work.js';\n`+src;
}
