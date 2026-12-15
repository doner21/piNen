// Exact source transforms for managed /new, not resume/fork/cooperative transfer.
const replace = (source, from, to) => {
 if (source.split(from).length !== 2) throw Error('Refresh transform anchor mismatch: ' + from.slice(0, 100));
 return source.replace(from, () => to);
};
export function withRefreshRuntime(source) {
 source = replace(source, '    #sessionSwitchGuard;', `    #sessionSwitchGuard;
    #managedRefresh;
    setManagedRefresh(options) {
        if (this.#managedRefresh || !Number.isSafeInteger(options?.deadlineMs) || options.deadlineMs <= 0) throw new Error("Invalid managed refresh registration");
        this.#managedRefresh = options;
    }
    get managedRefreshEnabled() { return !!this.#managedRefresh; }
    prepareRefreshRebind;
    retainRefreshInput;
    async _managedNewSession(options, progress) {
        const policy = this.#managedRefresh, old = this.session, services = this.services;
        const runner = old.extensionRunner, manager = old.sessionManager, model = old.model, thinking = old.thinkingLevel;
        const generation = runner.participationGeneration;
        const abort = new AbortController();
        const current = () => !abort.signal.aborted && this.session === old && this.services === services &&
            old.extensionRunner === runner && old.sessionManager === manager && old.model === model && old.thinkingLevel === thinking &&
            runner.participationGeneration === generation;
        let candidate, release, drain, committed = false, stage = 'guard';
        const timeout = Object.freeze({ timeout: true });
        let deadline;
        const expired = new Promise((_, reject) => { deadline = setTimeout(() => { abort.abort(); reject(timeout); }, policy.deadlineMs); });
        const bound = (work, discard) => Promise.race([expired, Promise.resolve().then(work).then(value => {
            if (abort.signal.aborted && discard) discard(value);
            return value;
        })]);
        const discard = value => { try { value?.session?.dispose(); } catch {} };
        const report = (code, extra) => {
            const failure = { stage, code, committed, ...extra };
            try { Promise.resolve(policy.failure?.(this.session, options?.refreshRequestId, failure)).catch(() => {}); } catch {}
            return { cancelled: !committed, failure };
        };
        const enter = next => { stage = next; progress?.(next, 'pending'); };
        const done = () => progress?.(stage, 'fulfilled');
        try {
            drain = this.retainRefreshInput?.();
            enter('guard');
            const guard = await bound(() => this.#sessionSwitchGuard?.(old, abort.signal), value => {
                if (typeof value === 'function') Promise.resolve(value()).catch(() => {});
            });
            if (typeof guard !== 'function') {
                progress?.(stage, 'cancelled');
                return report(guard?.code ?? 'guard-refused');
            }
            release = guard;
            done();
            enter('before-switch');
            const before = await bound(() => this.emitBeforeSwitch('new'));
            if (before.cancelled) {
                progress?.(stage, 'cancelled', before.veto);
                return report('veto', before.veto ? { veto: before.veto } : undefined);
            }
            done();
            if (!current() || !old.isIdle) throw new Error('Refresh predecessor not idle');
            enter('preparation');
            const previousSessionFile = old.sessionFile, sessionDir = manager.getSessionDir();
            const next = manager.isPersisted() ? SessionManager.create(this.cwd, sessionDir) : SessionManager.inMemory(this.cwd);
            const parentSession = options?.parentSession ?? previousSessionFile;
            if (parentSession) next.newSession({ parentSession });
            done();
            enter('construction');
            candidate = await bound(() => createHostRuntime(this, {
                cwd: this.cwd, agentDir: services.agentDir, sessionManager: next,
                sessionStartEvent: { type: 'session_start', reason: 'new', previousSessionFile },
                managedRefresh: { signal: abort.signal, current, predecessor: old },
            }, () => {}), discard);
            if (!current()) throw new Error('Refresh predecessor changed');
            done();
            enter('setup');
            if (options?.setup) {
                await bound(() => options.setup(next));
                if (!current()) throw new Error('Refresh setup expired');
                candidate.session.refreshContext();
            }
            done();
            enter('rebind');
            const publishUI = await bound(() => this.prepareRefreshRebind?.(candidate.session, current));
            if ((this.rebindSession && typeof publishUI !== 'function') || !current() || !old.isIdle)
                throw new Error('Refresh presentation not ready');
            done();
            enter('apply');
            // There is no await between the last identity check and publication.
            // Neither the predecessor nor its live grants were retired to get here.
            this.apply(candidate);
            committed = true;
            done();
            enter('retirement');
            const failures = [];
            // Emit exact predecessor shutdown only after publication. UI teardown
            // belongs to the staged successor binder, not to a stale context.
            try { await bound(() => emitSessionShutdownEvent(runner, { type: 'session_shutdown', reason: 'new', targetSessionFile: next.getSessionFile() })); }
            catch (error) { failures.push(error); }
            try { old.dispose(); } catch (error) { failures.push(error); }
            if (failures.length) progress?.(stage, 'warning'); else done();
            enter('startup');
            // The post-publication binder owns real UI/startup; never repeat it.
            if (publishUI) await bound(publishUI);
            done();
            enter('with-session');
            if (options?.withSession) {
                const successor = this.session;
                let reported = false;
                await bound(() => options.withSession({ ...successor.createReplacedSessionContext(), reportKickoffFailure: () => {
                    if (reported || this.session !== successor) return;
                    reported = true;
                    try { Promise.resolve(policy.failure?.(successor, options.refreshRequestId, { stage: 'with-session', code: 'kickoff-rejected', committed: true })).catch(() => {}); } catch {}
                } }));
            }
            done();
            if (failures.length) return report('retirement-warning');
            return { cancelled: false };
        } catch (error) {
            progress?.(stage, committed ? 'warning' : 'rejected');
            return report(error === timeout ? 'deadline' : 'rejected');
        } finally {
            clearTimeout(deadline);
            if (!committed) { abort.abort(); discard(candidate); }
            try { await release?.(); } finally { drain?.(); }
        }
    }`);
 source = replace(source, 'try { release?.(); } finally { ready?.(); }', 'try { await release?.(); } finally { ready?.(); }');
 source = replace(source, 'return { cancelled: result?.cancel === true };\n    }\n    async emitBeforeFork', 'return { cancelled: result?.cancel === true, veto: result?.veto };\n    }\n    async emitBeforeFork');
 source = replace(source, '        if (typeof observer !== "function") return this._withSessionSwitch(ready => this._newSession(options, undefined, ready));', `        const run = progress => this.#managedRefresh
            ? this._withLifecycle(() => this._managedNewSession(options, progress))
            : this._withSessionSwitch(ready => this._newSession(options, progress, ready));
        if (typeof observer !== "function") return run();`);
 source = replace(source, '        const progress = (next, outcome) => {', '        const progress = (next, outcome, veto, failure) => {');
 source = replace(source, 'Object.freeze({ stage: next, outcome })', 'Object.freeze({ stage: next, outcome, veto, failure })');
 source = replace(source, `            const result = await this._withSessionSwitch(ready => this._newSession(options, progress, ready));
            progress("host", result.cancelled ? "cancelled" : "fulfilled");`, `            const result = await run(progress);
            progress("host", result.failure?.code === 'rejected' || result.failure?.code === 'deadline' ? 'rejected' : result.cancelled ? "cancelled" : "fulfilled", undefined, result.failure);`);
 return source;
}
export function withRefreshController(source) {
 return replace(source,
 '            const construct = replacement ? replacement.construct.bind(replacement) : this.operations.construct.bind(this.operations);',
 `            const refresh = options.managedRefresh;
            // Staging failures must not enter the live presentation ledger. The
            // returned owner is permanently fenced to its eventual destination.
            const detached = refresh && new HostOperations(() => !this.#closed, () => undefined);
            const ledger = detached || this.operations;
            const construct = replacement ? replacement.construct.bind(replacement) : ledger.construct.bind(ledger);`);
}
export function withRefreshOperations(source) {
 return replace(source, '    /** Raw bytes enter the existing boundary FIFO before parser/editor effects. */', `    #refreshInput;
    beginRefreshInput() {
        if (this.#refreshInput || this.#closed) throw new Error("Refresh ingress already owned");
        const fifo = [];
        this.#refreshInput = fifo;
        return () => {
            if (this.#refreshInput !== fifo) return;
            this.#refreshInput = undefined;
            for (const deliver of fifo) {
                // Delivery includes parser flush continuations. Do not retry an
                // input callback that may already have edited/submitted text.
                try { Promise.resolve(deliver()).catch(() => {}); } catch {}
            }
        };
    }
    /** Raw bytes enter the existing boundary FIFO before parser/editor effects. */`)
 .replace('        if (this.#inputBlocked()) return true;', `        if (this.#refreshInput) {
            const retained = typeof data === "string" ? data : Buffer.from(data);
            this.#refreshInput.push(() => deliver(retained));
            return true;
        }
        if (this.#inputBlocked()) return true;`);
}
export function withRefreshInteractive(source) {
 return replace(source, '        this.runtimeHost.setRebindSession(async (session, participation, ownership) => {', `        if (runtimeHost.managedRefreshEnabled && this.hostOperations) {
            runtimeHost.retainRefreshInput = () => this.hostOperations.beginRefreshInput();
            runtimeHost.prepareRefreshRebind = async (session, current) => {
                // Resolve settings, theme inventory and interaction joins while
                // the old renderer, editor and topic are still bound.
                const runner = session.extensionRunner, manager = session.sessionManager;
                runner.assertActive();
                session.settingsManager.getCompactionSettings(session.model);
                session.resourceLoader.getThemes();
                manager.buildSessionContext();
                await this.joinInteractionOperations();
                if (!current() || session.extensionRunner !== runner || session.sessionManager !== manager)
                    throw new Error("Stale refresh presentation plan");
                return async () => {
                    if (this.session !== session) throw new Error("Refresh publication changed");
                    this.resetExtensionUI();
                    await this.runtimeHost.rebindSession(session);
                };
            };
        }
        this.runtimeHost.setRebindSession(async (session, participation, ownership) => {`);
}
export function withRefreshRunner(source) {
 return replace(source, `                            return result;
                        }
                    }
                }
                catch (err) {
                    // Preserve failure`, `                            if (event.type !== 'session_before_switch') return result;
                            const path = ext.path.replace(/\\\\/g, '/');
                            const marker = path.lastIndexOf('/extensions/');
                            const extension = marker >= 0 ? path.slice(marker + 12) : path.split('/').slice(-2).join('/');
                            return { cancel: true, veto: { extension, handler: handlers.indexOf(handler) + 1 } };
                        }
                    }
                }
                catch (err) {
                    // Preserve failure`);
}
export function withRefreshBinding(source) {
 return replace(source, '        loadCleanupFailure: error => native.loadCleanupFailure?.(error),\n        sessionFailure: error => native.sessionFailure?.(error),', `        // The adapter decides whether a failure belongs to staging or to the
        // published owner; a provisional cleanup never quarantines a sibling.
        loadCleanupFailure: error => native.loadCleanupFailure?.(error),
        sessionFailure: error => native.sessionFailure?.(error),`);
}
export function withRefreshStdin(source) {
 return replace(source, '                if (work && !work.current()) { this.clear(); return; }', `                // An expiring partial sequence belongs to the same ordered
                // ingress as raw bytes while a reversible switch is pending.
                if (this.hostOwnership?.retainInput?.('', () => {
                    try {
                        return runHostWork(this.hostOwnership, 'stdin-refresh-flush', () => {
                            for (const sequence of this.flushOwned()) this.emitDataSequence(sequence);
                        });
                    } finally { this.settleBufferWork(); }
                })) return;
                if (work && !work.current()) { this.clear(); return; }`);
}
export function withRefreshTypes(source) {
 source = replace(source, '    readonly stage: "host" | "before-switch" | "preparation" | "retirement" | "construction" | "apply" | "setup" | "rebind" | "with-session";\n    readonly outcome: "pending" | "fulfilled" | "rejected" | "cancelled";', `    readonly stage: "host" | "guard" | "before-switch" | "preparation" | "retirement" | "construction" | "apply" | "setup" | "rebind" | "startup" | "with-session";
    readonly outcome: "pending" | "fulfilled" | "rejected" | "cancelled" | "warning";
    readonly veto?: RefreshVeto;
    readonly failure?: RefreshFailure;`);
 source = replace(source, 'export interface NewSessionProgress {', `export interface RefreshVeto { readonly extension: string; readonly handler: number; }
export interface RefreshFailure {
    readonly stage: NewSessionProgress['stage'];
    readonly code: string;
    readonly committed: boolean;
    readonly veto?: RefreshVeto;
}
export interface NewSessionProgress {`);
 source = replace(source, '    newSession(options?: {', '    newSession(options?: {\n        refreshRequestId?: string;');
 return replace(source, '        withSession?: (ctx: ReplacedSessionContext) => Promise<void>;\n    }): Promise<{\n        cancelled: boolean;\n    }>;\n    /** Fork', '        withSession?: (ctx: ReplacedSessionContext & { reportKickoffFailure?: () => void }) => Promise<void>;\n    }): Promise<{\n        cancelled: boolean;\n        failure?: RefreshFailure;\n    }>;\n    /** Fork');
}
export const refreshTransforms = new Map([
 ['dist/core/agent-session-runtime.js', withRefreshRuntime], ['dist/core/extensions/host-binding.js', withRefreshBinding],
 ['dist/core/extensions/runner.js', withRefreshRunner], ['dist/core/extensions/types.d.ts', withRefreshTypes], ['dist/modes/interactive/host-operations.js', withRefreshOperations],
 ['dist/modes/interactive/host-controller.js', withRefreshController], ['dist/modes/interactive/interactive-mode.js', withRefreshInteractive],
 ['node_modules/@earendil-works/pi-tui/dist/stdin-buffer.js', withRefreshStdin],
]);
