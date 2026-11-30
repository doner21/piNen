import path from 'node:path';
import { selection } from './selector.cjs';
export { selection } from './selector.cjs';
import { net, endpoint, send, frames, seal, open, failure, PROVIDER } from './protocol.mjs';
import { verifyPrivate, readKey } from './private-state.mjs';

const admittedConstructor = Symbol('synchronous selection admission');
export class SharedLoginClient {
  constructor(directory, { observeFrames, selected = false, admission } = {}) {
    this.selected = selected;
    this.observeFrames = observeFrames;
    // Only our synchronous factory can supply this unforgeable admission.
    // Its selection already checked the directory; capability ACL still checks.
    this.directory = admission === admittedConstructor ? directory : verifyPrivate(directory);
    try { this.key = readKey(this.directory); } catch { throw failure('UNAVAILABLE'); }
    this.generation = 0;
  }
  async request(op, minimum = 0, privateURL) {
    if (this.selected && selection() !== this.directory) throw failure('CONFLICT');
    if (!Number.isSafeInteger(minimum) || minimum < 0 || minimum > 3600000) throw failure('CONFLICT');
    const result = await new Promise((resolve, reject) => {
      let challenge, settled = false, parser;
      const socket = net.createConnection(endpoint(this.directory));
      const fail = code => {
        if (settled) return;
        settled = true; parser?.stop(); socket.destroy(); reject(failure(code));
      };
      socket.on('error', () => fail('UNAVAILABLE'));
      socket.on('close', () => { if (!settled) fail('UNAVAILABLE'); });
      parser = frames(socket, frame => {
        if (settled) return;
        try {
        if (!challenge) {
          if (!frame || frame.version !== 1 || typeof frame.challenge !== 'string' || !/^[a-f0-9]{64}$/.test(frame.challenge)
            || Object.keys(frame).sort().join() !== 'challenge,version') return fail('UNAUTHORIZED');
          challenge = frame.challenge;
          send(socket, seal(this.key, { op, providerId: PROVIDER, minimum, generation: this.generation }, 'request:' + challenge));
        } else {
          let value;
          try { value = open(this.key, frame, 'response:' + challenge); } catch { return fail('UNAUTHORIZED'); }
          if (value?.progress) {
            if (op !== 'private-login' || typeof privateURL !== 'function' || Object.keys(value).join() !== 'progress'
              || Object.keys(value.progress).sort().join() !== 'type,url' || value.progress.type !== 'auth_url'
              || typeof value.progress.url !== 'string' || value.progress.url.length > 8192) return fail('MALFORMED');
            if (this.selected && selection() !== this.directory) return fail('CONFLICT');
            privateURL(value.progress.url);
            return;
          }
          if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') return fail('MALFORMED');
          if (!value.ok) return fail(value.error?.code);
          const r = value.result;
          if (!r || r.providerId !== PROVIDER || !Number.isSafeInteger(r.generation) || r.generation < 0 || r.generation < this.generation) return fail('CONFLICT');
          const allowed = op === 'borrow' ? ['providerId','access','expires','accountId','generation'] : ['providerId','phase','generation'];
          if (Object.keys(r).sort().join() !== [...allowed].sort().join()) return fail('MALFORMED');
          if (op !== 'borrow' && !['ready','intent','uncertain','logged-out'].includes(r.phase)) return fail('MALFORMED');
          if (op === 'borrow' && (typeof r.access !== 'string' || !r.access || r.access.length > 16384 || typeof r.accountId !== 'string' || !r.accountId || r.accountId.length > 16384
            || !Number.isSafeInteger(r.expires) || Date.now() + minimum >= r.expires)) return fail('RELOGIN');
          this.generation = r.generation;
          settled = true; parser.stop(); socket.destroy(); resolve(r);
        }
        } catch (error) { fail(error?.code ?? 'MALFORMED'); }
      }, () => fail('MALFORMED'), { observe: this.observeFrames });
      socket.on('end', () => { if (!settled) fail(challenge ? 'UNAUTHORIZED' : 'UNAVAILABLE'); });
    });
    if (this.selected && selection() !== this.directory) throw failure('CONFLICT');
    return result;
  }
  borrow(minimum = 0) { return this.request('borrow', minimum); }
  status() { return this.request('status'); }
  login() { return this.request('login'); }
  privateLogin(privateURL) { return this.request('private-login', 0, privateURL); }
  logout() { return this.request('logout'); }
}

// No local store is constructed in shared mode; non-Codex providers receive no
// stored credentials. Codex never uses ambient credentials or client refresh.
const adoptedCredentials = new WeakMap();
const ownedClients = new WeakMap();
export function sharedCredentials(options = {}, defaultAuthPath) {
  const directory = selection();
  if (!directory) return undefined;
  if (options.authPath !== undefined && (!defaultAuthPath || path.resolve(options.authPath) !== path.resolve(defaultAuthPath))) throw failure('CONFLICT');
  if (options.credentials !== undefined) {
    if (options.credentials.sharedLogin?.directory !== directory) throw failure('CONFLICT');
    // Cross-bridge SDK wrappers carry only selection metadata. Never delegate
    // read/borrow/refresh to a supplied credential object, even a lookalike.
    // Reconstruct the authenticated access-only adapter below, once per wrapper
    // so its authenticated generation history remains monotonic.
    if (ownedClients.has(options.credentials.sharedLogin)) return ownedClients.get(options.credentials.sharedLogin);
    if (adoptedCredentials.has(options.credentials)) return adoptedCredentials.get(options.credentials);
  }
  const client = new SharedLoginClient(directory, { selected: true, admission: admittedConstructor });
  const store = {
    sharedLogin: client,
    async read(id) {
      if (id !== PROVIDER) return undefined;
      try { return accessCredential(await client.borrow()); }
      catch (error) {
        if (error.code === 'RELOGIN' && (await client.status()).phase === 'logged-out') return undefined;
        throw error;
      }
    },
    async list() { const s = await client.status(); return s.phase === 'ready' ? [{ providerId: PROVIDER, type: 'oauth' }] : []; },
    async modify() { throw failure('CONFLICT'); },
    async delete() { throw failure('CONFLICT'); },
  };
  ownedClients.set(client, store);
  if (options.credentials !== undefined) adoptedCredentials.set(options.credentials, store);
  return store;
}
export function accessCredential(r) { return { type: 'oauth', access: r.access, expires: r.expires, accountId: r.accountId }; }
export function sharedGuard(credentials, model, options) {
  if (!credentials?.sharedLogin || (typeof model === 'string' ? model : model?.provider) !== PROVIDER) return;
  if (options?.apiKey !== undefined || options?.env !== undefined
    || ['baseUrl', 'endpoint', 'url', 'auth', 'credentials', 'accountId', 'cookie'].some(k => options?.[k] !== undefined)
    || (options?.headers && Object.keys(options.headers).some(k => /authorization|api[-_]?key|account[-_]?id|cookie/i.test(k)))
    || (typeof model === 'object' && ((model.baseUrl && model.baseUrl !== 'https://chatgpt.com/backend-api')
      || model.api !== 'openai-codex-responses' || (model.headers && Object.keys(model.headers).length)))) throw failure('CONFLICT');
}
// Callbacks run on a detached, noncredential header snapshot BEFORE borrowing.
// Snapshot again after await: callers cannot retain a mutable provider request.
function safeHeaders(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw failure('CONFLICT');
  const result = Object.create(null);
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'string'
      || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)
      || /authorization|api[-_]?key|account[-_]?id|cookie|token|secret|endpoint|base[-_]?url|^host$|^:|proxy/i.test(name)
      || /[\r\n\0]/.test(descriptor.value)) throw failure('CONFLICT');
    result[name] = descriptor.value;
  }
  return result;
}
export async function sharedPreflight(configured = {}, env = process.env, expectedDirectory) {
  const directory = selection(env, configured);
  if (expectedDirectory !== undefined && directory !== expectedDirectory) throw failure('CONFLICT');
  if (!directory) return undefined;
  const client = new SharedLoginClient(directory, { admission: admittedConstructor });
  const status = await client.status();
  if (selection(env, configured) !== directory) throw failure('CONFLICT');
  if (status.phase !== 'ready') throw failure('RELOGIN');
  // Fresh startup callers carry this admitted nonsecret identity into the next
  // CLI/import boundary; subsequent selection still rereads the publication.
  env.PI_SHARED_LOGIN_DIR = directory;
  return directory;
}
export async function prepareSharedRequest(credentials, provider, model, options) {
  if (!credentials?.sharedLogin || model?.provider !== PROVIDER) return undefined;
  const directory = credentials.sharedLogin.directory;
  const current = () => { if (selection() !== directory || model.provider !== PROVIDER || provider?.id !== PROVIDER) throw failure('CONFLICT'); };
  current(); sharedGuard(credentials, model, options); sharedProvider(credentials, provider);
  // Capture all request data before yielding and revalidate originals afterwards.
  const requestModel = { ...model }, requestOptions = { ...options };
  sharedGuard(credentials, requestModel, requestOptions);
  let headers = safeHeaders(requestOptions.headers);
  if (requestOptions.transformHeaders !== undefined) {
    if (typeof requestOptions.transformHeaders !== 'function') throw failure('CONFLICT');
    headers = safeHeaders(await requestOptions.transformHeaders({ ...headers }));
  }
  current(); sharedGuard(credentials, model, options); sharedProvider(credentials, provider);
  const borrowed = await credentials.sharedLogin.borrow(requestOptions.minOAuthValidityMs ?? 0);
  current(); sharedGuard(credentials, model, options); sharedProvider(credentials, provider);
  delete requestOptions.transformHeaders;
  // Provider callbacks receive the actual request model after auth. Keep its
  // endpoint immutable through the provider's later awaits, not just at setup.
  if (requestModel.headers) requestModel.headers = Object.freeze({ ...requestModel.headers });
  Object.freeze(requestModel);
  const onPayload = requestOptions.onPayload;
  if (onPayload !== undefined && typeof onPayload !== 'function') throw failure('CONFLICT');
  requestOptions.onPayload = async (...args) => {
    const result = await onPayload?.(...args);
    current(); sharedGuard(credentials, model, options); sharedProvider(credentials, provider);
    return result;
  };
  const transport = requestOptions.fetch ?? globalThis.fetch;
  requestOptions.fetch = (url, init) => {
    current(); sharedGuard(credentials, model, options); sharedProvider(credentials, provider);
    const target = new URL(url);
    if (target.origin !== 'https://chatgpt.com' || !target.pathname.startsWith('/backend-api/') || target.username || target.password) throw failure('CONFLICT');
    return transport(url, init);
  };
  const prepared = { ...requestOptions, headers, apiKey: borrowed.access };
  requestSecrets.set(prepared, [borrowed.access, borrowed.accountId]);
  return { provider, model: requestModel, options: prepared };
}
// Per-request secrets never enter a global token catalogue or persisted data.
// Sanitize before ANY provider event reaches SDK/session/CLI/window consumers.
const requestSecrets = new WeakMap();
export function sharedOutput(stream, options) {
  const secrets = requestSecrets.get(options);
  if (!secrets) return stream;
  const clean = value => {
    if (typeof value === 'string') {
      for (const secret of secrets) if (secret) value = value.split(secret).join('[REDACTED]');
      return value.replace(/(Bearer\\s+)[A-Za-z0-9._~+/-]+/gi, '$1[REDACTED]')
        .replace(/((?:refresh_token|access_token|api_key|authorization|cookie)["']?\\s*[:=]\\s*["']?)[^\\s,"'}]+/gi, '$1[REDACTED]');
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    return value;
  };
  return {
    async *[Symbol.asyncIterator]() { for await (const event of stream) yield clean(event); },
    async result() { return clean(await stream.result()); },
  };
}
export function sharedProvider(credentials, provider) {
  if (!credentials?.sharedLogin || provider.id !== PROVIDER) return;
  if (provider.baseUrl !== 'https://chatgpt.com/backend-api' || !provider.auth.oauth?.isSubscription || provider.auth.apiKey
    || (provider.headers && Object.keys(provider.headers).length)) throw failure('CONFLICT');
}
export async function sharedAuthStatus(credentials, provider) {
  sharedProvider(credentials, provider);
  const status = await credentials.sharedLogin.status();
  if (status.phase === 'logged-out') return undefined;
  if (status.phase !== 'ready') throw failure('RELOGIN');
  return { source: 'OAuth', type: 'oauth' };
}
export async function sharedResolution(credentials, provider, overrides) {
  sharedProvider(credentials, provider); sharedGuard(credentials, provider.id, overrides);
  if (!provider.auth.oauth) throw failure('CONFLICT');
  const borrowed = await credentials.sharedLogin.borrow(overrides?.minOAuthValidityMs ?? 0);
  // Built-in Codex toAuth is exactly {apiKey: access}. Do not invoke a replaced
  // provider adapter with broker material; the service fixes provider identity.
  return { auth: { apiKey: borrowed.access }, source: 'OAuth' };
}
export function sharedConfiguration(credentials, providerId, config, extension, native) {
  if (!credentials?.sharedLogin || providerId !== PROVIDER) return;
  if (native) throw failure('CONFLICT');
  for (const cfg of [config, extension].filter(Boolean)) {
    if (cfg.apiKey !== undefined || cfg.oauth !== undefined || cfg.authHeader !== undefined || cfg.headers !== undefined
      || cfg.streamSimple !== undefined || (cfg.baseUrl !== undefined && cfg.baseUrl !== 'https://chatgpt.com/backend-api')
      || (cfg.api !== undefined && cfg.api !== 'openai-codex-responses')) throw failure('CONFLICT');
    for (const model of [...(cfg.models ?? []), ...Object.values(cfg.modelOverrides ?? {})]) {
      if (model.headers !== undefined || (model.baseUrl !== undefined && model.baseUrl !== 'https://chatgpt.com/backend-api')
        || (model.api !== undefined && model.api !== 'openai-codex-responses')) throw failure('CONFLICT');
    }
  }
}
export function rejectSharedMutation(credentials, providerId) {
  if (credentials?.sharedLogin && providerId === PROVIDER) throw failure('CONFLICT');
}
