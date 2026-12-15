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
        const generation = runner.participationGeneration, leaf = manager.getLeafId();
        const abort = new AbortController();
        const current = () => !abort.signal.aborted && this.session === old && this.services === services &&
            old.extensionRunner === runner && old.sessionManager === manager && old.model === model && old.thinkingLevel === thinking &&
            runner.participationGeneration === generation && manager.getLeafId() === leaf;
        let candidate, release, drain, failureReceipt, committed = false, stage = 'guard';
        const activations = [];
        let accepting = false, confirmReceiver;
        const refresh = {
            signal: abort.signal, current, predecessor: old,
            deferActivation(activate, priority = 1) {
                if (!accepting || !current() || typeof activate !== 'function') throw new Error('Stale refresh startup registration');
                activations.push({ activate, priority });
            },
        };
        const binding = Object.freeze({
            signal: refresh.signal, deferActivation: refresh.deferActivation,
            predecessorManager: runner.createContext().sessionManager,
            confirmReceiver(confirm) {
                if (!accepting || !current() || confirmReceiver || typeof confirm !== 'function') throw new Error('Stale refresh receiver registration');
                confirmReceiver = confirm;
            },
        });
        const timeout = Object.freeze({ timeout: true });
        let deadline;
        const expired = new Promise((_, reject) => { deadline = setTimeout(() => {
            if (!committed) abort.abort();
            reject(timeout);
        }, policy.deadlineMs); });
        const bound = (work, discard) => Promise.race([expired, Promise.resolve().then(() => {
            if (abort.signal.aborted) throw timeout;
            return work();
        }).then(value => {
            if (abort.signal.aborted && discard) void discard(value);
            return value;
        })]);
        const discard = async value => {
            const session = value?.session;
            if (!session || session === old || this.session === session) return;
            let limit;
            try {
                const cleanup = session.extensionRunner.finishRefreshStartup(true);
                if (cleanup) await Promise.race([cleanup, new Promise(resolve => { limit = setTimeout(resolve, 1000); })]);
            } catch {} finally {
                clearTimeout(limit);
                try { session.dispose(); } catch {}
            }
        };
        const report = (code, extra) => {
            const failure = { stage, code, committed, ...extra };
            failureReceipt = { session: this.session, failure };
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
                managedRefresh: refresh,
            }, () => {}), discard);
            if (!current()) throw new Error('Refresh predecessor changed');
            const successor = candidate.session;
            successor.managedRefreshInput = () => committed && this.session === successor;
            this.cooperativeReplacement?.attach(successor); // does not change its live target
            done();
            enter('setup');
            if (options?.setup) {
                await bound(() => options.setup(next));
                if (!current()) throw new Error('Refresh setup expired');
                candidate.session.refreshContext();
            }
            done();
            enter('rebind');
            const rebind = this.rebindSession;
            await bound(() => this.prepareRefreshRebind?.(candidate.session, current));
            if (!current() || !old.isIdle) throw new Error('Refresh presentation not ready');
            done();
            enter('startup');
            accepting = true;
            const publishUI = await bound(() => rebind?.(candidate.session, undefined, undefined, { binding, current }));
            accepting = false;
            if ((rebind && typeof publishUI !== 'function') || this.rebindSession !== rebind || !current() || !old.isIdle || !candidate.session.isIdle)
                throw new Error('Refresh startup not ready');
            done();
            enter('receiver');
            if (confirmReceiver) {
                const confirmation = await bound(confirmReceiver);
                if (typeof confirmation !== 'function' || !confirmation()) {
                    progress?.(stage, 'rejected');
                    return report(confirmation === 'refused' ? 'topic-refused' : 'topic-unconfirmed');
                }
            }
            done();
            enter('apply');
            if (!current() || !old.isIdle || !successor.isIdle) throw new Error('Refresh predecessor or candidate changed');
            // There is no await between the last identity check and publication.
            // Neither the predecessor nor its live grants were retired to get here.
            this.apply(candidate);
            committed = true;
            successor.extensionRunner.finishRefreshStartup();
            const failures = [];
            done();
            enter('retirement');
            // Emit exact predecessor shutdown only after publication. UI teardown
            // belongs to the staged successor binder, not to a stale context.
            try { await bound(() => emitSessionShutdownEvent(runner, { type: 'session_shutdown', reason: 'new', targetSessionFile: next.getSessionFile() })); }
            catch (error) { failures.push(error); }
            try { old.dispose(); } catch (error) { failures.push(error); }
            if (failures.length) progress?.(stage, 'warning'); else done();
            enter('activation');
            let activationFailed = false;
            try { publishUI?.(); } catch { activationFailed = true; }
            // Operations requiring the published session (scheduler leases,
            // receiver coverage) are registered during the real bind.
            for (const { activate } of activations.sort((a, b) => a.priority - b.priority)) {
                try { await bound(() => { if (this.session === candidate.session) return activate(); }); }
                catch { activationFailed = true; }
            }
            if (activationFailed) { progress?.(stage, 'warning'); return report('activation-warning'); }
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
            accepting = false;
            activations.length = 0;
            if (!committed) { abort.abort(); await discard(candidate); }
            try { await release?.(); } finally {
                try { drain?.(); } finally {
                    // Status coverage needs the live scheduler after its switch
                    // hold is released, not while candidate cleanup is pending.
                    if (failureReceipt) {
                        try { Promise.resolve(policy.failure?.(failureReceipt.session, options?.refreshRequestId, failureReceipt.failure)).catch(() => {}); } catch {}
                    }
                }
            }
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
            progress("host", ['rejected', 'deadline', 'topic-refused', 'topic-unconfirmed'].includes(result.failure?.code) ? 'rejected' : result.cancelled ? "cancelled" : "fulfilled", undefined, result.failure);`);
 return source;
}
export function withRefreshController(source) {
 source = replace(source,
 '            const construct = replacement ? replacement.construct.bind(replacement) : this.operations.construct.bind(this.operations);',
 `            const refresh = options.managedRefresh;
            // Staging failures must not enter the live presentation ledger. The
            // returned owner is permanently fenced to its eventual destination.
            const detached = refresh && new HostOperations(() => !this.#closed, () => undefined);
            const ledger = detached || this.operations;
            const construct = replacement ? replacement.construct.bind(replacement) : ledger.construct.bind(ledger);`);
 source = replace(source, `                const current = (generation = participation, binding = participationBinding, boundSession = participationSession) => {
                    if (this.#runtime !== runtime || runtime.session !== session || runtime.services !== services ||`, `                const current = (generation = participation, binding = participationBinding, boundSession = participationSession, staging = false) => {
                    if (this.#runtime !== runtime || (staging ? !refresh?.current() : runtime.session !== session || runtime.services !== services) ||`);
 source = replace(source, '                    if (transitioned || !current()) throw new Error("Host participation transition is stale");', `                    const staging = !!refresh && runtime.session === predecessor;
                    if (transitioned || !current(participation, participationBinding, participationSession, staging))
                        throw new Error("Host participation transition is stale");`);
 return replace(source, '                    if (!current(expected, binding, session)) throw new Error("Host participation destination changed");', '                    if (!current(expected, binding, session, staging)) throw new Error("Host participation destination changed");');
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
            };
        }
        this.runtimeHost.setRebindSession(async (session, participation, ownership, refresh) => {
            if (refresh) return this.bindRefreshSession(session, refresh);`)
 .replace('    async bindCurrentSessionExtensions(participation) {\n        const session = this.session;', `    async bindRefreshSession(session, refresh) {
        const check = () => {
            if (!refresh.current()) throw new Error('Stale refresh binder');
            session.extensionRunner.assertActive();
        };
        check();
        const effects = [];
        let live;
        // Startup can configure the successor UI, not interact with the live
        // predecessor. Buffer only synchronous setters; dialogs need ingress
        // and cannot be driven during refresh.
        const old = this.createExtensionUIContext();
        const ui = {};
        for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(old))) {
            if (typeof descriptor.value !== 'function') {
                Object.defineProperty(ui, key, { enumerable: true, get: () => live ? live[key] : (check(), old[key]) });
                continue;
            }
            ui[key] = (...args) => {
                if (live) return live[key](...args);
                check();
                if (key === 'getEditorText') return '';
                if (key === 'getEditorComponent') return undefined;
                if (key === 'getAllThemes' || key === 'getTheme' || key === 'getToolsExpanded') return old[key](...args);
                if (key === 'onTerminalInput') {
                    let removed = false, remove;
                    effects.push(() => { if (!removed) remove = live[key](...args); });
                    return () => { removed = true; remove?.(); };
                }
                if (!key.startsWith('set') && key !== 'notify' && key !== 'addAutocompleteProvider' && key !== 'pasteToEditor' || key === 'setTheme')
                    throw new Error('Interactive UI unavailable while staging refresh');
                effects.push(() => live[key](...args));
            };
        }
        const participation = this.options.cooperativeParticipation?.prepareRefresh(session, session.cooperativeReplacementBoundary, refresh.current);
        await this.bindCurrentSessionExtensions(participation?.binding, { session, binding: refresh.binding, ui });
        check();
        return () => {
            if (this.session !== session) throw new Error('Stale refresh presentation');
            participation?.publish();
            this.unsubscribe?.();
            this.resetExtensionUI();
            this.applyRuntimeSettings();
            this.renderCurrentSessionState();
            this.subscribeToAgent();
            live = this.createExtensionUIContext();
            const failures = [];
            for (const effect of effects.splice(0)) {
                try { effect(); } catch (error) { failures.push(error); }
            }
            this.finishSessionExtensionPresentation(session);
            this.bindPresentationNotifications();
            this.updateEditorBorderColor();
            this.updateTerminalTitle();
            // Refresh uses the same configured theme; discovery/count updates
            // are cosmetic and may not hold or undo the receiver cutover.
            void Promise.resolve(this.updateAvailableProviderCount()).catch(() => {});
            if (failures.length) throw new AggregateError(failures, 'Refresh presentation effects failed');
        };
    }
    async bindCurrentSessionExtensions(participation, refresh) {
        const session = refresh?.session ?? this.session;`)
 .replace('const cooperativeParticipation = participation === undefined', 'const cooperativeParticipation = !refresh && participation === undefined')
 .replace('            ...(!this.hostOperations ? { uiContext: this.createExtensionUIContext() } : {}),', `            ...(refresh ? { managedRefresh: refresh.binding } : {}),
            ...(!this.hostOperations ? { uiContext: refresh?.ui ?? this.createExtensionUIContext() } : {}),`)
 .replace('        if (this.hostOperations) {\n            prepareHostUIContext(bindings, session, () => this.createExtensionUIContext());\n        }\n        await session.bindExtensions(bindings);', `        if (this.hostOperations) {
            prepareHostUIContext(bindings, session, () => refresh?.ui ?? this.createExtensionUIContext());
        }
        if (refresh) {
            const abort = bindings.abortHandler, shutdown = bindings.shutdownHandler, onError = bindings.onError;
            bindings.abortHandler = () => { if (this.session === session) abort(); };
            bindings.shutdownHandler = () => { if (this.session === session) shutdown(); };
            bindings.onError = error => { if (this.session === session) onError(error); };
        }
        await session.bindExtensions(bindings);
        if (!refresh) this.finishSessionExtensionPresentation(session);
    }
    finishSessionExtensionPresentation(session) {`);
}
export function withRefreshParticipation(source) {
 source = replace(source, 'map(([id, slot]) => Object.freeze({ id, observe: () => {\n            const registration = slot.registration;', `map(([id]) => Object.freeze({ id, observe: () => {
            const slot = this.#slots.get(id);
            const registration = slot.registration;`);
 return replace(source, '    /** Ordinary binding never grants reserved-mode admission. */', `    /** Keep existing participant registrations and observations live until commit. */
    prepareRefresh(session, boundary, current) {
        if (!current() || !boundary || session.cooperativeReplacementBoundary !== boundary)
            throw new Error('Refresh participation requires the exact staged session');
        const runner = session.extensionRunner, manager = session.sessionManager;
        const id = session.sessionId, file = session.sessionFile;
        const slots = new Map([...this.#slots.keys()].map(id => [id, { revision: 0, pending: 0 }]));
        let published = false;
        const generation = { valid: () => {
            try { runner.assertActive(); } catch { return false; }
            return (published ? this.#generation === generation : current()) && session.extensionRunner === runner &&
                runner.sessionManager === manager && session.sessionManager === manager && session.sessionId === id &&
                session.sessionFile === file && session.cooperativeReplacementBoundary === boundary;
        } };
        const binding = new SessionParticipation(session, boundary, generation, slots);
        return { binding, publish: () => {
            if (published || boundary.target !== session) throw new Error('Stale refresh participation');
            for (const [id, slot] of slots) slot.revision += this.#slots.get(id).revision + 1;
            this.#generation?.revoke?.();
            this.#slots = slots;
            this.#generation = generation;
            published = true;
        } };
    }
    /** Ordinary binding never grants reserved-mode admission. */`);
}
export function withRefreshSession(source) {
 source = replace(source, '    async _cooperativeInput(method, args) {', `    managedRefreshInput;
    async _cooperativeInput(method, args) {
        if (this.managedRefreshInput && !this.managedRefreshInput()) throw new Error('Refresh candidate does not own input');`);
 source = replace(source, '    async bindExtensions(bindings) {', `    async bindExtensions(bindings) {
        const refresh = bindings.managedRefresh;
        refresh?.signal.throwIfAborted();
        this._extensionRunner.assertActive();`);
 return replace(source, `        else await this._extensionRunner.emit(this._sessionStartEvent);
        await this.extendResourcesFromExtensions(this._sessionStartEvent.reason === "reload" ? "reload" : "startup");`, `        else await this._extensionRunner.emit(refresh ? { ...this._sessionStartEvent, managedRefresh: refresh } : this._sessionStartEvent);
        refresh?.signal.throwIfAborted();
        await this.extendResourcesFromExtensions(this._sessionStartEvent.reason === "reload" ? "reload" : "startup", refresh?.signal);
        refresh?.signal.throwIfAborted();`)
 .replace('    async extendResourcesFromExtensions(reason) {', '    async extendResourcesFromExtensions(reason, signal) {')
 .replace('        if (skillPaths.length === 0 && promptPaths.length === 0 && themePaths.length === 0) {', '        signal?.throwIfAborted();\n        if (skillPaths.length === 0 && promptPaths.length === 0 && themePaths.length === 0) {');
}
export function withRefreshRunner(source) {
 source = replace(source, '    async #emit(event, owner) {', `    #refreshStarted = new Set();
    finishRefreshStartup(discard = false) {
        const started = this.#refreshStarted;
        this.#refreshStarted = new Set();
        if (!discard || !started.size || this.isInvalidated) return;
        const ctx = this.createContext(), event = Object.freeze({ type: 'session_shutdown', reason: 'refresh-discard' });
        // Only a candidate extension whose startup was entered may clean up.
        // This is not a published shutdown: issue no host shutdown invocation.
        // Start all cleanups before joining, so a stuck handler cannot keep a
        // sibling's timers running. The host bounds the async join separately.
        return Promise.allSettled(snapshotEventHandlers(this.extensions, 'session_shutdown')
            .filter(({ ext }) => started.has(ext))
            .flatMap(({ handlers }) => handlers.map(async handler => invokeCooperativeHandler(this, undefined, handler, event, ctx))));
    }
    async #emit(event, owner) {`);
 source = replace(source, `                            return result;
                        }
                    }
                }
                catch (err) {
                    // Preserve failure`, `                            if (event.type !== 'session_before_switch') return result;
                            const path = ext.path.replace(/\\\\/g, '/');
                            const marker = path.lastIndexOf('/extensions/');
                            const inline = /^<inline:([a-zA-Z0-9_-]{1,64})>$/.exec(path);
                            const extension = inline ? 'inline/' + inline[1] : marker >= 0 ? path.slice(marker + 12) : path.split('/').slice(-2).join('/');
                            return { cancel: true, veto: { extension, handler: handlers.indexOf(handler) + 1 } };
                        }
                    }
                }
                catch (err) {
                    // Preserve failure`);
 source = replace(source, '        const shutdownFailures = [];\n        const settleFailures = [];\n        for (const { ext, handlers } of snapshotEventHandlers(this.extensions, event.type)) {\n            for (const handler of handlers) {', `        const shutdownFailures = [];
        const settleFailures = [];
        const refresh = event.type === 'session_start' ? event.managedRefresh : undefined;
        for (const { ext, handlers } of snapshotEventHandlers(this.extensions, event.type)) {
            for (const handler of handlers) {
                refresh?.signal.throwIfAborted();
                if (refresh) this.#refreshStarted.add(ext);`);
 return replace(source, '                    // Preserve failure before ordinary reporting consumes the handler error.', `                    if (refresh) throw err;
                    // Preserve failure before ordinary reporting consumes the handler error.`);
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
 source = replace(source, '    readonly stage: "host" | "before-switch" | "preparation" | "retirement" | "construction" | "apply" | "setup" | "rebind" | "with-session";\n    readonly outcome: "pending" | "fulfilled" | "rejected" | "cancelled";', `    readonly stage: "host" | "guard" | "before-switch" | "preparation" | "retirement" | "construction" | "apply" | "setup" | "rebind" | "startup" | "receiver" | "activation" | "with-session";
    readonly outcome: "pending" | "fulfilled" | "rejected" | "cancelled" | "warning";
    readonly veto?: RefreshVeto;
    readonly failure?: RefreshFailure;`);
 source = replace(source, '    reason: "quit" | "reload" | "new" | "resume" | "fork";', '    reason: "quit" | "reload" | "new" | "resume" | "fork" | "refresh-discard";');
 source = replace(source, 'export interface SessionStartEvent {', `export interface SessionStartEvent {
    /** Staged /new startup. Observe abort during async setup; defer background work until publication. */
    readonly managedRefresh?: {
        readonly signal: AbortSignal;
        readonly predecessorManager: ExtensionContext['sessionManager'];
        confirmReceiver(confirm: () => Promise<'refused' | 'unknown' | (() => boolean)>): void;
        deferActivation(activate: () => unknown, priority?: number): void;
    };`);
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
 ['dist/core/cooperative-participation.js', withRefreshParticipation], ['dist/core/agent-session.js', withRefreshSession], ['dist/core/agent-session-runtime.js', withRefreshRuntime], ['dist/core/extensions/host-binding.js', withRefreshBinding],
 ['dist/core/extensions/runner.js', withRefreshRunner], ['dist/core/extensions/types.d.ts', withRefreshTypes], ['dist/modes/interactive/host-operations.js', withRefreshOperations],
 ['dist/modes/interactive/host-controller.js', withRefreshController], ['dist/modes/interactive/interactive-mode.js', withRefreshInteractive],
 ['node_modules/@earendil-works/pi-tui/dist/stdin-buffer.js', withRefreshStdin],
]);
