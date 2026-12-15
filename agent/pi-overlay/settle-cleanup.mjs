// Candidate source delta for the authenticated piNen 0.87.1 modular runtime.
// Pure transform: no file access or install. Preserve existing successful ordering.
import {createHash} from 'node:crypto';
const base='925486f3bbd03c5bae44c639e0a31387bbc0a0013dff08cce455e082ef66fbc7';
export function withSettleCleanup(source) {
 if (createHash('sha256').update(source).digest('hex')!==base) throw new Error('Unknown AgentSession settle baseline');
 const start=source.indexOf('    async _emitAgentSettled() {'),end=source.indexOf('    /** Internal handler for agent events',start);
 if(start<0||end<=start)throw new Error('Unknown settle boundaries');
 return source.slice(0,start)+`    async _emitAgentSettled() {
        const failures = [];
        try { this._cacheWarmer?.onAgentSettled(); } catch (e) { failures.push(e); }
        this._isAgentRunActive = false;
        this._isEmittingAgentSettled = true;
        try {
            try { await this._extensionRunner.emit({ type: "agent_settled" }); } catch (e) { failures.push(e); }
            try { this._emit({ type: "agent_settled" }); } catch (e) { failures.push(e); }
        } finally { this._isEmittingAgentSettled = false; }
        const deferred = this._deferredSettledActions.splice(0);
        // These actions were already queued by this run. Invoke each once;
        // never resubmit an action, including one that throws after a side effect.
        for (const action of deferred) {
            try { await action(); } catch (e) { failures.push(e); }
        }
        try { this._resolveIdleWaitIfIdle(); } catch (e) { failures.push(e); }
        if (failures.length === 1) throw failures[0];
        if (failures.length) throw new AggregateError(failures, "Agent settle failed", {cause: failures[0]});
        if (!deferred.length) wakeWindowHandover(this);
    }
`+source.slice(end);
}
