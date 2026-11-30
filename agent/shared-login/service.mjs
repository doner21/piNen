import fs from 'node:fs';
import path from 'node:path';
import { net, endpoint, randomBytes, send, frames, seal, open, failure, safeError, PROVIDER } from './protocol.mjs';
import { verifyPrivate, initializeKey, readState, persistState, validateCredential } from './private-state.mjs';
import { privateServiceInteraction } from './provider.mjs';
import { acquireOwner } from './owner.mjs';

/** One fenced process owns all transitions. Disconnects never cancel committed
 * renewal. Recovery requires a kernel admission fence AND fresh owner death. */
export async function startService({ directory, adapter, initialCredential, fixture = false, privateInteraction,
  persist = persistState, now = Date.now, onClosed, observeFrames, observeOwner, observeAdmission } = {}) {
  directory = verifyPrivate(directory);
  if (!adapter || typeof adapter.refresh !== 'function') throw failure('MALFORMED');
  if (initialCredential && !fixture) throw failure('CONFLICT');
  const ownership = await acquireOwner(directory, { fixture, observe: observeOwner });
  const fence = ownership.fence;
  let server, closed = false, closing = false, closingPromise;
  const sockets = new Set(), privateLoginSockets = new Set(), pending = new Set();
  let tail = Promise.resolve();
  const serialize = task => {
    if (closing) return Promise.reject(failure('UNAVAILABLE'));
    const result = tail.then(() => {
      if (closing) throw failure('UNAVAILABLE');
      fence(); return task();
    });
    tail = result.catch(() => {});
    return result;
  };
  let state, key;
  const save = next => {
    try { fence(); persist(directory, next); state = next; }
    catch { state = { version: 1, generation: state.generation, phase: 'uncertain' }; throw failure('PERSISTENCE'); }
  };
  const status = () => ({ providerId: PROVIDER, generation: state.generation, phase: state.phase });
  async function borrow(minimum = 0, generation = 0) {
    if (generation > state.generation) throw failure('CONFLICT');
    if (state.phase !== 'ready') throw failure('RELOGIN');
    if (now() + Math.max(300000, minimum) >= state.credential.expires) {
      const old = state.credential;
      // Intent contains NO old refresh credential. Interrupted rotation cannot
      // accidentally reuse it, even if an operator later removes a dead lock.
      save({ version: 1, generation: state.generation, phase: 'intent' });
      let next;
      try {
        next = validateCredential(await adapter.refresh(old));
        if (next.accountId !== old.accountId || next.expires <= now() + minimum) throw failure('MALFORMED');
      } catch {
        save({ version: 1, generation: state.generation, phase: 'uncertain' });
        throw failure('RELOGIN');
      }
      save({ version: 1, generation: state.generation + 1, phase: 'ready', credential: next });
    }
    fence();
    const c = state.credential;
    if (c.expires <= now() + minimum) throw failure('RELOGIN');
    return { providerId: PROVIDER, access: c.access, expires: c.expires, accountId: c.accountId, generation: state.generation };
  }
  async function login(interaction = privateInteraction?.()) {
    if (!interaction || typeof adapter.login !== 'function') throw failure('ADMIN');
    save({ version: 1, generation: state.generation + 1, phase: 'intent' });
    try {
      const credential = validateCredential(await adapter.login(interaction));
      if (credential.expires <= now()) throw 0;
      save({ version: 1, generation: state.generation + 1, phase: 'ready', credential });
      return status();
    } catch { if (state.phase !== 'ready') save({ version: 1, generation: state.generation, phase: 'uncertain' }); throw failure('RELOGIN'); }
  }
  const logout = () => { save({ version: 1, generation: state.generation + 1, phase: 'logged-out' }); return status(); };
  function validateRequest(request) {
    if (!request || Object.keys(request).some(k => !['op', 'providerId', 'minimum', 'generation'].includes(k))
      || request.providerId !== PROVIDER || !['borrow', 'status', 'login', 'private-login', 'logout', 'shutdown'].includes(request.op)
      || !Number.isSafeInteger(request.minimum) || request.minimum < 0 || request.minimum > 3600000
      || !Number.isSafeInteger(request.generation) || request.generation < 0) throw failure('MALFORMED');
  }
  async function dispatch(request, privateLogin) {
    if (request.generation > state.generation) throw failure('CONFLICT');
    if (request.op === 'borrow') return borrow(request.minimum, request.generation);
    if (request.op === 'status' || request.op === 'shutdown') return status();
    if (request.op === 'private-login') {
      const interaction = privateLogin();
      try { return await login(interaction); }
      finally { interaction.dispose(); }
    }
    if (request.op === 'login') return login();
    return logout();
  }
  try {
    if (fs.existsSync(path.join(directory, 'transfer.pending'))) throw failure('RELOGIN');
    key = initializeKey(directory); state = readState(directory);
    if (state.phase === 'intent') save({ version: 1, generation: state.generation, phase: 'uncertain' });
    if (initialCredential) {
      if (state.generation !== 0) throw failure('CONFLICT');
      save({ version: 1, generation: 1, phase: 'ready', credential: validateCredential(initialCredential) });
    }
    server = net.createServer({ allowHalfOpen: true }, socket => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => { sockets.delete(socket); privateLoginSockets.delete(socket); });
      const challenge = randomBytes(32).toString('hex');
      let received = false;
      const reject = () => socket.destroy();
      // Flush only our bounded response, never wait for an adversarial peer FIN.
      const respond = value => new Promise(resolve => {
        const done = () => { socket.removeListener('close', done); socket.destroy(); resolve(); };
        if (socket.destroyed || socket.writableEnded || !socket.writable) { done(); return; }
        socket.once('close', done);
        try {
          let envelope;
          try { envelope = seal(key, value, 'response:' + challenge); send(socket, envelope); }
          catch { send(socket, seal(key, { ok: false, error: { code: 'MALFORMED' } }, 'response:' + challenge)); }
          socket.end(done);
        } catch { done(); }
      });
      const parser = frames(socket, envelope => {
        if (received || closing) { parser.stop(); reject(); return; }
        received = true; parser.stop();
        let request;
        try { request = open(key, envelope, 'request:' + challenge); }
        catch { reject(); return; }
        // Authenticate AND validate before shutdown can have any side effects.
        // Shutdown is admission control, not a transaction queued behind the
        // private interaction it must cancel. Its response never awaits close.
        let transaction, admitted = false;
        try {
          validateRequest(request);
          if (request.op === 'shutdown') {
            fence();
            if (request.generation > state.generation) throw failure('CONFLICT');
            transaction = Promise.resolve(status());
            void closeService().catch(() => {});
          } else {
            // Disconnect cancels only private interaction, never a credential
            // rotation already in progress. Recheck at dispatch, not just enqueue.
            transaction = serialize(() => dispatch(request, () => {
              if (socket.destroyed || socket.readableEnded) throw failure('ADMIN');
              privateLoginSockets.add(socket);
              return privateServiceInteraction(socket, url => {
                send(socket, seal(key, { progress: { type: 'auth_url', url } }, 'response:' + challenge));
              });
            }));
          }
          admitted = true;
        } catch (error) { transaction = Promise.reject(error); }
        const work = transaction.then(
          result => respond({ ok: true, result }),
          error => respond({ ok: false, error: safeError(error) }),
        ).catch(() => reject()).then(() => {
          pending.delete(work);
        });
        pending.add(work);
        if (admitted) observeAdmission?.({ op: request.op });
      }, reject, { observe: observeFrames });
      socket.on('end', () => { if (!received) reject(); });
      try { if (closing) { parser.stop(); reject(); } else send(socket, { challenge, version: 1 }); }
      catch { parser.stop(); reject(); }
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(endpoint(directory), () => { server.removeListener('error', reject); resolve(); });
    });
  } catch (error) {
    try { await ownership.close(); } catch { /* never unlink a replacement owner */ }
    throw failure(error?.code === 'OWNER' ? 'OWNER' : error?.code);
  }
  function closeService() {
    if (closingPromise) return closingPromise;
    closing = true;
    closingPromise = (async () => {
      if (closed) return;
      const stopped = new Promise((resolve, reject) => server.close(e => e ? reject(failure('UNAVAILABLE')) : resolve()));
      // Idle/rejected peers own no transaction and need not cooperate with FIN.
      // Accepted work remains alive independently and flushes its own response.
      for (const socket of sockets) if (socket.listenerCount('data') || privateLoginSockets.has(socket)) socket.destroy();
      await tail;
      await Promise.all(pending);
      for (const socket of sockets) socket.destroy();
      await stopped;
      try { await ownership.close(); } finally { closed = true; }
      onClosed?.();
    })();
    return closingPromise;
  }
  return {
    // Private in-process administration is never serialized back to clients.
    login: interaction => serialize(() => login(interaction)),
    logout: () => serialize(logout),
    status: () => serialize(status),
    close: closeService,
  };
}
