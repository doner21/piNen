import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const adapterFile = 'openai-codex-responses-QDSOTBBO.js';
type Permit = { mark(body: object): void; revoke(): void };
type Options = { eligible(cwd: string): boolean; create(): Permit | undefined };

// Explicit producer-loaded extension only. One opportunity in the initial
// agent run; even an unexecuted tool call permanently vetoes further marks.
export function bindOrdinaryHelperRetry(pi: ExtensionAPI, options: Options): void {
    let permit: Permit | undefined;
    let started = false;
    let ended = false;
    const revoke = () => { ended = true; permit?.revoke(); permit = undefined; };
    pi.on('agent_start', (_event, ctx) => {
        if (started || ended) { revoke(); return; }
        started = true;
        if (ctx.mode !== 'json' || ctx.sessionManager.getSessionFile() !== undefined || ctx.model?.provider !== 'openai-codex') return;
        if (options.eligible(ctx.cwd)) permit = options.create();
    });
    pi.on('before_provider_request', (event, ctx) => {
        if (!permit) return;
        if (ctx.mode !== 'json' || ctx.model?.provider !== 'openai-codex' || !options.eligible(ctx.cwd)) { revoke(); return; }
        if (event.payload && typeof event.payload === 'object') permit.mark(event.payload);
    });
    pi.on('tool_execution_start', revoke);
    pi.on('tool_call', revoke);
    pi.on('agent_end', revoke);
    pi.on('session_shutdown', revoke);
}

function absent(file: string): boolean {
    try { lstatSync(file); return false; }
    catch (error: any) { return error?.code === 'ENOENT'; }
}

export default function ordinaryHelperWsRetry(pi: ExtensionAPI): void {
    const argv = process.argv.slice(2);
    const dir = process.env.PI_CODING_AGENT_DIR;
    const cli = process.argv[1];
    if (!dir || !cli || !path.isAbsolute(dir) || process.env.PI_HEADLESS_COORDINATOR_NO_FORCE_KILL !== '1'
        || !argv.includes('--no-session') || !argv.includes('-p') || argv[argv.indexOf('--mode') + 1] !== 'json'
        || !argv.includes('--standard-helper-test-binding')) return;
    const eligible = (cwd: string) => {
        try {
            const local = path.join(cwd, '.pi', 'settings.json');
            if (!absent(local) || !path.isAbsolute(cwd) || path.basename(dir) !== 'agent' || path.basename(path.dirname(dir)) !== 'runtime') return false;
            const info = lstatSync(path.join(dir, 'settings.json'));
            if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) return false;
            // This directory is composition-owned by the ordinary L2 host, not
            // the user's personal settings. Do not arm on alternate settings.
            const settings = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'));
            return settings.retry?.enabled === false && settings.retry?.maxRetries === 0
                && settings.retry?.provider?.maxRetries === 0 && settings.compaction?.enabled === false
                && settings.cacheWarming === 'off';
        } catch { return false; }
    };
    const create = () => {
        try {
            const entry = realpathSync.native(cli);
            if (path.basename(entry) !== 'cli.js' || path.basename(path.dirname(entry)) !== 'bundle') return undefined;
            // Native Node module identity, not a separate Jiti-transpiled copy
            // of the chunk. The bundled provider's lazy import sees this WeakMap.
            return createRequire(entry)(path.join(path.dirname(entry), 'chunks', adapterFile)).createOrdinaryHelperWebSocketRetry?.();
        } catch { return undefined; }
    };
    bindOrdinaryHelperRetry(pi, { eligible, create });
}
