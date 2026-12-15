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
const compactionResumeType = 'context-awareness-compaction-resume';
// Only a live independent Job Watch run can reserve one in-memory continuation.
// Capture at the tool call, not from the custom type or a persisted entry.
export function captureTerminalCompactionResume(session) {
 const row=terminalOwners.get(session), active=row?.active;
 if(!active?.directJobWatch || !active.jobWatchAfter || !session._isAgentRunActive || row.resume) return;
 if(!startedJobWatchAfter(session,active.jobWatchAfter)) return;
 const resume={origin:active,model:session.model,thinking:session.thinkingLevel}; row.resume=resume;
 return {
  status:()=>{
   if(terminalOwners.get(session)!==row || row.resume!==resume || !sameSession(session,active)) return 'stale';
   if(row.active===active) return 'settling';
   return canResume(session,row,resume) ? 'ready' : 'stale';
  },
  bind:message=>{
   if(row.resume!==resume || resume.message || resume.input || message?.customType!==compactionResumeType || !canResume(session,row,resume)) return false;
   resume.message=message;
   return true;
  },
 };
}
function canResume(session,row,resume) {
 const {origin,model,thinking}=resume;
 if(terminalOwners.get(session)!==row || row.active || !origin.settledLeaf || session.isIdle!==true ||
    session._isEmittingAgentSettled || session.agent.hasQueuedMessages() ||
    !sameSession(session,origin) || session.model!==model || session.thinkingLevel!==thinking) return false;
 const branch=origin.manager.getBranch(), at=branch.findIndex(e=>e.id===origin.settledLeaf);
 // Compaction may append a summary but must not cross new input or a fork.
 return at>=0 && branch.slice(at+1).every(e=>e.type==='compaction');
}
export function linkTerminalCompactionResume(session,message,appMessage) {
 const resume=terminalOwners.get(session)?.resume;
 if(resume?.message && resume.message===message && appMessage.customType===compactionResumeType) {
  resume.message=undefined;
  resume.input=appMessage;
 }
}
function sameSession(session,{manager,runner,generation,id,file}) {
 return session.sessionManager===manager && session.extensionRunner===runner && runner.participationGeneration===generation &&
  session.sessionId===id && session.sessionFile===file;
}
// Tool admission may ignore a historical inspection only for an independent
// Job Watch run or its one admitted compaction continuation.
export function startedJobWatchAfter(session, userEntryId) {
 const active=terminalOwners.get(session)?.active;
 return active?.jobWatchAfter === userEntryId && typeof userEntryId === 'string' && sameSession(session,active) &&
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
 const directJobWatch=startedByCustomMessage && messages.customType==='job-watch-completion';
 const resume=row.resume;
 // The very next run consumes the reservation. Neither a passive message nor
 // a fresh message with the same type can inherit the originating admission.
 const resumed=resume?.input && resume.input===messages && canResume(session,row,resume);
 row.resume=undefined;
 const jobWatchAfter=directJobWatch ? manager.getBranch().findLast(e=>e.type==='message' && e.message.role==='user')?.id
  : resumed ? resume.origin.jobWatchAfter : undefined;
 const active={directJobWatch,jobWatchAfter,manager,runner,generation,id,file}; row.active=active;
 // A tool can switch routes within this same run. Fence settlement against
 // the final route, not the route before the tool executed.
 return async (reason, model, thinking)=>{
  if(row.active!==active || terminalOwners.get(session)!==row) return;
  row.active=undefined;
  if (!['provider-error','settle-error','uncovered-work'].includes(reason) || !file || !id || session._agentRunAbortRequested ||
    !sameSession(session,active) || session.model!==model || session.thinkingLevel!==thinking || session.agent.hasQueuedMessages()) return;
  const branch=manager.getBranch(), at=anchor?branch.findIndex(e=>e.id===anchor):-1;
  if(anchor && at<0) return;
  if(reason==='uncovered-work') {
   if(row.resume?.origin===active) active.settledLeaf=manager.getLeafId();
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
 result=once(result,'                        streamingBehavior,\n', '                        streamingBehavior,\n                        onPreflightDone,\n');
 return once(result,'            compact: (options) => {', `            captureCompactionResume: () => {
                runner.assertActive();
                return runner.captureCompactionResumeFn?.();
            },
            compact: (options) => {`);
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
 src=once(src,'        runner.bindCore({','        runner.captureCompactionResumeFn = () => captureTerminalCompactionResume(this);\n        runner.bindCore({');
 src=once(src,'        else if (options?.triggerTurn) {\n            if (this._isEmittingAgentSettled) {', `        else if (options?.triggerTurn) {
            linkTerminalCompactionResume(this, message, appMessage);
            if (this._isEmittingAgentSettled) {`);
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
        // A response cut off at its output limit can still leave scheduled work uncovered.
        const finishedResponse = disposition==='stop' || disposition==='length';
        // A reporter failure must not mask the original run or settle outcome.
        try { await report?.(disposition==='aborted' ? undefined : cleanup.length || beforeSettle ? 'settle-error' : !failed && disposition==='error' ? 'provider-error' : !failed && finishedResponse ? 'uncovered-work' : undefined, finalModel, finalThinking); } catch {}
        const failures = failed ? [original,...cleanup] : cleanup;
        if(failures.length===1) throw failures[0];
        if(failures.length) throw new AggregateError(failures,'Agent run and cleanup failed',{cause:failures[0]});
    }
`+src.slice(end);
 return `import {beginTerminalObservation,retireTerminalObservation,captureTerminalCompactionResume,linkTerminalCompactionResume} from './host-work.js';\n`+src;
}
