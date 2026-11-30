import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { physical } from './private-state.mjs';
import { failure } from './protocol.mjs';
import runtimePolicy from './patches/runtime-policy.json' with { type: 'json' };

// Production adapter is the existing version-bound OAuth implementation, not
// a static key, simulated rotation, custom endpoint, or client refresh path.
export async function codexAdapter(sdkRoot) {
  try {
    sdkRoot = physical(sdkRoot);
    if (JSON.parse(fs.readFileSync(path.join(sdkRoot, 'package.json'), 'utf8')).version !== '0.87.1') throw 0;
    const file = physical(path.join(sdkRoot, 'node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-codex.js'));
    if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== runtimePolicy.targets['node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-codex.js']) throw 0;
    const { openaiCodexOAuth } = await import(pathToFileURL(file).href);
    return { refresh: credential => openaiCodexOAuth.refresh(credential), login: interaction => openaiCodexOAuth.login(interaction) };
  } catch { throw failure('CONFLICT'); }
}

/** Browser-only interaction. Only an explicitly private local TTY may display
 * an authorization link. No manual callback/code input, transcripts or logs. */
export function privateBrowserInteraction() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw failure('ADMIN');
  return browserInteraction(url => process.stdout.write('Open this link in your PRIVATE browser (do not copy it into chat):\n' + url + '\n'));
}

// Authenticated service progress goes only to the private command's encrypted
// socket, never the service's stdout/stderr or an ordinary SDK login request.
export function privateServiceInteraction(socket, sendURL) {
  return browserInteraction(sendURL, cancel => {
    socket.once('end', cancel);
    socket.once('close', cancel);
    if (socket.destroyed || socket.readableEnded) cancel();
    return () => { socket.removeListener('end', cancel); socket.removeListener('close', cancel); };
  });
}
function browserInteraction(writeURL, onClose) {
  const controller = new AbortController();
  const cancel = () => controller.abort(failure('ADMIN'));
  const detach = onClose?.(cancel);
  return {
    browserOnly: true,
    signal: controller.signal,
    // The request owns these listeners, including phases before any prompt.
    dispose() { detach?.(); cancel(); },
    async prompt(spec) {
      controller.signal.throwIfAborted();
      spec.signal?.throwIfAborted();
      if (spec.type === 'select') return 'browser';
      if (spec.type === 'manual_code') return new Promise((_, reject) => {
        const signals = [controller.signal, spec.signal].filter(Boolean);
        const cancelled = () => {
          for (const signal of signals) signal.removeEventListener('abort', cancelled);
          reject(failure('ADMIN'));
        };
        for (const signal of signals) signal.addEventListener('abort', cancelled, { once: true });
        if (signals.some(signal => signal.aborted)) cancelled();
      });
      throw failure('ADMIN');
    },
    notify(event) {
      controller.signal.throwIfAborted();
      if (event.type !== 'auth_url') throw failure('MALFORMED');
      const u = new URL(event.url);
      const fixed = { response_type: 'code', client_id: 'app_EMoamEEZ73f0CkXaXp7hrann', redirect_uri: 'http://localhost:1455/auth/callback',
        scope: 'openid profile email offline_access', code_challenge_method: 'S256', id_token_add_organizations: 'true', codex_cli_simplified_flow: 'true', originator: 'pi' };
      if (u.origin !== 'https://auth.openai.com' || u.pathname !== '/oauth/authorize' || u.hash || u.username || u.password
        || !/^[a-f0-9]{32}$/.test(u.searchParams.get('state') ?? '') || !/^[a-zA-Z0-9_-]{43}$/.test(u.searchParams.get('code_challenge') ?? '')
        || [...u.searchParams.keys()].some(k => !Object.hasOwn(fixed, k) && !['state','code_challenge'].includes(k))
        || Object.entries(fixed).some(([k, v]) => u.searchParams.getAll(k).length !== 1 || u.searchParams.get(k) !== v)) throw failure('MALFORMED');
      writeURL(u.href);
    },
  };
}
