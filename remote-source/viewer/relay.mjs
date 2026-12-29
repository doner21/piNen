import { denied, jsonResponse, MUTATION_BOT, NEWBOT_PC, RELAY_STATUS, response, WATCH_CONTEXT, ws } from './edge.mjs';
import { assign, current } from './assignments.mjs';
import { botGrant, confirmStartedBot, enabledPc, enrollStartedBot, namedObject, objectBot, pcEnrollment, registeredBot } from './bot-routing.mjs';
import { PHONE_FRAME, PHONE_PATH, phoneInput } from './phone-message.mjs';
import { phoneRelay, startRelay } from './phone-relay.mjs';
import { stopInput } from './phone-stop.mjs';
import { cursor, labels, live, resume } from './web/display.mjs';
import { activity, b64, capability, encode, epoch, event, exact, frame, id, jwtKeyFormat, MAX_RECORD_FRAME, MAX_REPLAY, pcProofText, PROOF_MS, proofText, REMOTE_OFF, seq, unb64 } from './protocol.mjs';

import { NEWBOT_WIRE, PC_CHANNEL, PROJECT_OFFERS, START_BOT, START_RECEIPT } from './web/newbot-wire.mjs';

const attach = (ws) => ws.deserializeAttachment() || {};
const send = (ws, data) => ws.send(JSON.stringify(data));
const close = (ws, code = 1008) => { try { ws.close(code, ''); } catch {} };
const nonce32 = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const viewerAllowed = async (db, bot, user, now = Date.now) => {
  try {
    const unexpired = () => seq(user.exp) && user.exp > Math.floor(now() / 1000);
    return unexpired() && !!(await current(db, user.sub, bot)) && unexpired();
  }
  catch { return false; }
};

export async function consumeProof(claim, challenge, env, replace, now = Date.now, route) {
  // Replace synchronously before any await, including for malformed or expired requests.
  if (challenge.role !== 'pending') return null;
  replace({ role: 'spent' });
  const keys = ['device', 'g', 'base', 'cap', 'sig'];
  const initial = exact(claim,[...keys,'initial']) && claim.initial === true && capability(claim.cap);
  if ((!initial && !exact(claim,keys)) || !id(claim.device) || !id(claim.g) ||
      !epoch(claim.base) || claim.base !== challenge.base || (claim.cap !== null && !capability(claim.cap)) ||
      challenge.expires <= now()) return null;
  const enrolled = await enrollment(env, claim.device, route);
  if (!enrolled) return null;
  try {
    const key = await crypto.subtle.importKey('spki', unb64(enrolled.spki), jwtKeyFormat(), false, ['verify']);
    if (key.algorithm.modulusLength < 2048) return null;
    const { device, g, base, cap } = claim;
    const payload = proofText(env.PUBLISH_ORIGIN, env.BOT, device, g, challenge.nonce, challenge.expires, base, cap,initial);
    if (!await crypto.subtle.verify(key.algorithm.name, key, unb64(claim.sig), encode(payload))) return null;
    if (route?.pcId && (await enrollment(env,device,route))?.spki !== enrolled.spki) return null;
    if (challenge.expires > now()) return {role:'publisher', device, g, base, cap,
      ...(initial ? {initial:true} : {}), ...(route?.pcId ? {spki:enrolled.spki} : {})};
  } catch {}
  return null;
}

function enrollment(env, device, route) {
  if (route?.pcId) return pcEnrollment(env.DB,route,device);
  return env.DB.prepare('SELECT spki FROM devices WHERE device = ? AND bot = ?').bind(device, env.BOT).first();
}

export class Relay {
  constructor(state, env) {
    this.state = state;
    this.config = env;
    this.legacy = objectBot(state, env);
    this.#useRoute(this.legacy);
    this.tail = Promise.resolve();
    this.newbot = startRelay({env,read:attach,send,nonce:nonce32,serial:task=>this.serial(task),
      publisher:()=>this.#pcPublisher(),verifyPeer:a=>this.#pcCurrent(a),enroll:data=>enrollStartedBot(env,data),
      confirm:data=>confirmStartedBot(env,data),
      spend:id=>{
        const sql = state.storage.sql;
        sql.exec('CREATE TABLE IF NOT EXISTS newbot_attempt (id TEXT PRIMARY KEY NOT NULL)');
        return [...sql.exec('INSERT OR IGNORE INTO newbot_attempt VALUES (?) RETURNING id',id)].length === 1;
      }});
    this.phone = phoneRelay({grants:(sub,action)=>this.#grant(sub,action), sockets:()=>state.getWebSockets('watch'), publisher:()=>this.#phonePublisher(),
      read:attach, write:(socket,data)=>socket.serializeAttachment(data), send, authorize:user=>this.#canWatch(user),
      verifyPeer:who=>this.#enrolled(who), nonce:nonce32, serial:task=>this.serial(task),
      line: local => {
        const {tip} = this.head();
        const n = this.history().tip - tip + local;
        return seq(local) && local <= tip + 64 && seq(n) ? n : null;
      }});
  }

  #useRoute(route) {
    this.bot = route;
    this.env = route && route.kind !== 'primary' ? {...this.config,BOT:route.id,BOT_LABEL:route.labels.bot,PC_LABEL:route.labels.pc} : this.config;
  }
  async #select(bot) {
    if (this.legacy) return bot == null || bot === this.legacy.id;
    if (!namedObject(this.state,this.config,bot)) return false;
    this.#useRoute(await registeredBot(this.config,bot));
    return !!this.bot;
  }
  async #enrolled(who) {
    const current = await enrollment(this.env,who.device,this.bot);
    return !!current && (!this.bot?.pcId || current.spki === who.spki);
  }
  async #invalidatePublisher(ws) {
    ws.serializeAttachment({role:'spent'});
    close(ws);
    await this.phone.lost(ws);
    await this.broadcast(this.presence());
  }
  async #checkPcPeers() {
    if (!this.bot?.pcId) return;
    for (const ws of this.state.getWebSockets('publisher')) {
      const a = attach(ws);
      if (ws.readyState === 1 && a.role === 'publisher' && !(await this.#enrolled(a))) await this.#invalidatePublisher(ws);
    }
  }

  #initialize() {
    if (this.sql) return;
    // Called in the serialized path only when storage is needed, including
    // after hibernation. A denied mutation must not initialize a cold object.
    const storage = this.state.storage;
    const sql = storage.sql;
    storage.transactionSync(() => {
      sql.exec('CREATE TABLE IF NOT EXISTS generation (g TEXT PRIMARY KEY, ordinal INTEGER UNIQUE NOT NULL, tip INTEGER NOT NULL, activity TEXT, sealed INTEGER NOT NULL, device TEXT NOT NULL)');
      sql.exec('CREATE TABLE IF NOT EXISTS display (n INTEGER PRIMARY KEY, item TEXT NOT NULL, received INTEGER NOT NULL)');
      // Legacy display keys belong to the last generation; keep every row and
      // reserve its full sequence (including gaps from old pruning).
      sql.exec('CREATE TABLE IF NOT EXISTS history (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), base INTEGER NOT NULL, tip INTEGER NOT NULL)');
      sql.exec(`INSERT OR IGNORE INTO history SELECT 1, 0, max(
        coalesce((SELECT tip FROM generation ORDER BY ordinal DESC LIMIT 1), 0),
        coalesce((SELECT max(n) FROM display), 0))`);
      // No legacy publisher is given a resume grant. Preserve the ID ledger.
      sql.exec('CREATE TABLE IF NOT EXISTS publish_grant (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), g TEXT NOT NULL, base INTEGER NOT NULL, cap TEXT NOT NULL)');
    });
    this.sql = sql;
  }

  serial(task) {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }
  head() { return [...this.sql.exec('SELECT g, ordinal, tip, activity, sealed, device FROM generation ORDER BY ordinal DESC LIMIT 1')][0]; }
  history() { return [...this.sql.exec('SELECT base, tip FROM history WHERE singleton = 1')][0]; }
  grant() { return [...this.sql.exec('SELECT g, base, cap FROM publish_grant WHERE singleton = 1')][0]; }
  matches(a, grant) {
    return !!grant && a.g === grant.g && a.base === grant.base && a.cap === grant.cap;
  }
  online(g, except) {
    const grant = this.grant();
    return grant?.g === g && this.state.getWebSockets('publisher').some((ws) => {
      if (ws === except || ws.readyState !== 1) return false;
      const a = attach(ws);
      return a.role === 'publisher' && this.matches(a, grant);
    });
  }
  #phonePublisher() {
    const head = this.head(), grant = this.grant();
    if (!head || head.sealed || grant?.g !== head.g || grant.base !== this.history().base) return null;
    const peers = this.state.getWebSockets('publisher').filter(ws=>{
      const a = attach(ws);
      return ws.readyState === 1 && a.role === 'publisher' && capability(a.phoneEpoch) && a.device === head.device && this.matches(a,grant);
    });
    return peers.length === 1 ? peers[0] : null;
  }
  presence(head = this.head()) {
    return { t: 'presence', g: head?.g ?? null, online: !!head && !head.sealed && this.online(head.g), activity: head?.activity ?? null };
  }
  page(viewer, requested) {
    const { base, tip } = this.history();
    const from = requested?.view === viewer.viewKey && requested.base === base && requested.after <= tip ? requested.after : base;
    const rows = [...this.sql.exec('SELECT n, item FROM display WHERE n > ? AND n <= ? ORDER BY n LIMIT ?', from, tip, MAX_REPLAY + 1)];
    const more = rows.length > MAX_REPLAY;
    if (more) rows.pop();
    const after = more ? rows.at(-1).n : tip;
    const records = rows.map(({ n, item }) => event({ v: 2, n, item: frame(item, MAX_RECORD_FRAME) })).filter(Boolean);
    const { g, online, activity } = this.presence();
    const data = { t: 'snapshot', g, viewer: viewer.viewKey, exp: viewer.exp, deleteBot: viewer.deleteBot, base, from, after, more,
      records, online, activity, labels: labels(this.env) };
    return { data, viewer: { ...viewer, base, after, more } };
  }
  seal(g) {
    this.sql.exec('UPDATE generation SET activity = NULL, sealed = 1 WHERE g = ?', g);
    this.sql.exec('DELETE FROM publish_grant WHERE g = ?', g);
  }
  async retire(a) {
    if (!this.matches(a, this.grant()) || a.base !== this.history().base) return;
    this.state.storage.transactionSync(() => this.seal(a.g));
    for (const ws of this.state.getWebSockets('publisher')) {
      if (!this.matches(attach(ws), a)) continue;
      ws.serializeAttachment({ role: 'spent' });
      close(ws, REMOTE_OFF);
    }
    await this.phone.lost();
    await this.broadcast(this.presence());
  }
  #grant(sub, action) { return botGrant(this.env, this.bot, sub, action); }
  #canWatch(user) {
    return !!this.bot && this.bot.confirmed !== false && (this.bot.owner === null || user.sub === this.bot.owner) && viewerAllowed(this.env.DB, this.bot.id, user);
  }
  allowed(viewer) {
    return viewer.role === 'viewer' && typeof viewer.more === 'boolean' && this.#canWatch(viewer);
  }
  deliverPage(ws, { data, viewer }) {
    ws.serializeAttachment(viewer);
    send(ws, data);
    this.phone.sync(ws);
  }
  async broadcast(data) {
    for (const ws of this.state.getWebSockets('watch')) {
      if (ws.readyState !== 1) continue;
      const viewer = attach(ws);
      if (!(await this.allowed(viewer))) { close(ws); continue; }
      try {
        if (data === null) this.deliverPage(ws, this.page(viewer, null)); // Explicit deletion: replace even in-flight replay.
        else if (!viewer.more) {
          send(ws, data); // Catch-up pages deliver these records before switching to live.
          if (data.t === 'presence') this.phone.sync(ws);
        }
      } catch { close(ws, 1011); }
    }
  }
  upgrade(tag, data, initial) {
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server, [tag]);
    server.serializeAttachment(this.bot.pcId ? {...data, registryBot:this.bot.id} : data);
    send(server, initial);
    if (tag === 'watch') this.phone.sync(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  #pcScope(pc) {
    return !this.legacy && id(pc) && this.state.id.toString() === this.config.RELAY.idFromName(`start:${pc}`).toString();
  }
  #pcPublisher() {
    const peers = this.state.getWebSockets('newbot-pc').filter(s=>s.readyState === 1 && attach(s).role === 'newbot-pc');
    return peers.length === 1 ? peers[0] : null;
  }
  async #pcCurrent(a) { return (await enabledPc(this.config,a.pc))?.spki === a.spki && !!a.spki; }
  async #pcFetch(req) {
    const admitted = await this.serial(async () => {
      const url = new URL(req.url), pc = req.headers.get(NEWBOT_PC);
      if (url.origin !== 'https://relay.invalid' || url.search || !this.#pcScope(pc) || !(await enabledPc(this.config,pc))) return {code:403};
      if (url.pathname === PC_CHANNEL && req.method === 'GET' && ws(req)) {
        const peer = this.#pcPublisher();
        if (peer && !await this.#pcCurrent(attach(peer))) this.#pcClosed(peer);
        const sockets = this.state.getWebSockets('newbot-pc');
        for (const s of sockets) if (attach(s).role === 'newbot-pending' && attach(s).expires <= Date.now()) close(s);
        if (sockets.filter(s=>s.readyState === 1).length >= 4) return {code:429};
        const [client,server] = Object.values(new WebSocketPair());
        const challenge = {t:'newbot-challenge',pc,g:crypto.randomUUID(),nonce:nonce32(),expires:Date.now()+PROOF_MS};
        this.state.acceptWebSocket(server,['newbot-pc']);
        server.serializeAttachment({...challenge,role:'newbot-pending'});
        send(server,challenge);
        return {upgrade:new Response(null,{status:101,webSocket:client})};
      }
      const kind = url.pathname === START_BOT ? 'start' : url.pathname === PROJECT_OFFERS ? 'projects' : null;
      if (!kind || req.method !== 'POST' || ws(req)) return {code:403};
      return this.newbot.offer(pc,kind,await req.text());
    });
    if (admitted.upgrade) return admitted.upgrade;
    const {code,data,receipt} = admitted.result ? await admitted.result : admitted;
    const result = data === undefined ? response(code) : jsonResponse(data,code);
    if (code === 201 && receipt) result.headers.set(START_RECEIPT,receipt);
    return result;
  }
  #pcClosed(ws) {
    ws.serializeAttachment({role:'newbot-spent'});
    this.newbot.lost(ws);
    close(ws);
  }
  async #pcMessage(ws,raw,a) {
    if (!this.#pcScope(a.pc) || ws.readyState !== 1) return this.#pcClosed(ws);
    const x = frame(raw,NEWBOT_WIRE);
    if (a.role === 'newbot-pending') {
      ws.serializeAttachment({role:'newbot-spent'}); // Each challenge is one use, even on failed proof.
      if (!exact(x,['t','sig']) || x.t !== 'newbot-proof' || a.expires <= Date.now()) return this.#pcClosed(ws);
      const pc = await enabledPc(this.config,a.pc);
      if (!pc) return this.#pcClosed(ws);
      const key = await crypto.subtle.importKey('spki',unb64(pc.spki),jwtKeyFormat(),false,['verify']);
      const p = pcProofText(this.config.PUBLISH_ORIGIN,a.pc,a.g,a.nonce,a.expires);
      if (key.algorithm.modulusLength !== 2048 || !await crypto.subtle.verify(key.algorithm.name,key,unb64(x.sig),encode(p)) ||
          !await this.#pcCurrent({...a,spki:pc.spki}) || a.expires <= Date.now() || ws.readyState !== 1 || this.#pcPublisher()) return this.#pcClosed(ws);
      ws.serializeAttachment({role:'newbot-pc',pc:a.pc,g:a.g,spki:pc.spki});
      send(ws,{t:'newbot-ready',g:a.g});
      return;
    }
    if (this.#pcPublisher() !== ws || !await this.#pcCurrent(a)) return this.#pcClosed(ws);
    if (raw === 'ping') { ws.send('pong'); return; }
    if (!await this.newbot.receive(ws,x)) this.#pcClosed(ws);
  }
  fetch(req) {
    if (req.headers.has(NEWBOT_PC)) return this.#pcFetch(req).catch(()=>response(503));
    return this.serial(async () => {
      const url = new URL(req.url);
      if (url.origin !== 'https://relay.invalid' || url.search || !(await this.#select(req.headers.get(MUTATION_BOT)))) return denied();
      if (['/assign', '/revoke', '/delete-conversation'].includes(url.pathname)) {
        // Refuse before touching SQLite or inspecting sockets.
        const bot = req.headers.get(MUTATION_BOT);
        if (bot !== this.bot.id || (url.pathname !== '/delete-conversation' && this.bot.kind !== 'primary') ||
            req.method !== 'POST' || ws(req)) return denied();
        return this.#mutate(url.pathname, bot, frame(await req.text(), 192));
      }
      if (url.pathname === PHONE_PATH) {
        if (req.headers.get(MUTATION_BOT) !== this.bot.id || req.method !== 'POST' || ws(req)) return denied();
        const data = frame(await req.text(), PHONE_FRAME + 512);
        if (!exact(data,['sub','exp','message'])) return denied();
        const action = stopInput(data.message) ? 'stop' : phoneInput(data.message) ? 'send' : null;
        if (!action || !this.#grant(data.sub,action) || !(await this.#canWatch(data))) return denied();
        this.#initialize();
        return await (action === 'stop' ? this.phone.stop.offer(data) : this.phone.offer(data)) ? response(202) : denied();
      }
      if (req.url === RELAY_STATUS && req.method === 'GET' && !ws(req)) {
        this.#initialize();
        await this.#checkPcPeers();
        const { online, activity } = this.presence();
        return response(200, !online ? 'offline' : activity === 'idle' ? 'idle' :
          activity === 'working' || activity === 'waiting' ? 'working' : 'online');
      }
      const upgrade = req.method === 'GET' && ws(req);
      if (url.pathname === '/publish' && upgrade) {
        if (this.bot.enabled === false) return denied();
        const sockets = this.state.getWebSockets('publisher').filter((ws) => ws.readyState === 1);
        for (const ws of sockets) {
          const a = attach(ws);
          if (a.role === 'pending' && a.expires <= Date.now()) close(ws);
        }
        if (sockets.filter((ws) => ws.readyState === 1).length >= 4) return response(429);
        const nonce = nonce32();
        const expires = Date.now() + PROOF_MS;
        this.#initialize();
        const { base } = this.history();
        return this.upgrade('publisher', { role: 'pending', nonce, expires, base }, { t: 'challenge', nonce, expires, base });
      }
      if (url.pathname === '/watch' && upgrade) {
        const data = frame(req.headers.get(WATCH_CONTEXT));
        const route = req.headers.get(MUTATION_BOT);
        if (route !== this.bot.id && (route !== null || this.bot.kind === 'managed')) return denied();
        const fields = ['sub', 'exp', 'cursor', 'deleteBot'];
        const optional = ['phone','stop','composer'].filter(k=>data?.[k] === true);
        if (!exact(data, [...fields,...optional]) || (data.composer && !data.phone && !data.stop)) return denied();
        const { sub, exp, cursor } = data;
        if (!id(sub) || !seq(exp) || (data.deleteBot !== null && data.deleteBot !== this.bot.id) ||
            (cursor !== null && !resume(cursor))) return denied();
        const viewKey = b64(await crypto.subtle.digest('SHA-256', encode(JSON.stringify([this.env.VIEW_ORIGIN, this.env.BOT, sub]))));
        if (!(await this.#canWatch({ sub, exp }))) return denied();
        if (this.state.getWebSockets('watch').filter((socket) => socket.readyState === 1).length >= 8) return response(429);
        this.#initialize();
        // A rollout may configure Delete on only one Worker. Hide the action
        // unless both grant it, without denying otherwise authorized watch.
        const deleteBot = data.deleteBot && this.#grant(sub,'delete') ? this.bot.id : null;
        await this.#checkPcPeers();
        const page = this.page({ role: 'viewer', sub, exp, viewKey, deleteBot,
          ...(data.phone && this.#grant(sub,'send') ? {phone:true} : {}),
          ...(data.stop && this.#grant(sub,'stop') ? {stop:true} : {}), ...(data.composer ? {composer:true} : {}) }, cursor);
        return this.upgrade('watch', page.viewer, page.data);
      }
      return denied();
    }).catch(() => response(503));
  }
  async #mutate(path, bot, data) {
    if (path === '/delete-conversation') {
      // Designated subject is verified by the viewer Worker; check that the
      // forwarded identity still has access when this serialized mutation runs.
      if (!exact(data, ['sub', 'exp']) || !this.#grant(data.sub,'delete') || !(await this.#canWatch(data))) return denied();
      this.#initialize();
      const base = this.history().tip + 1;
      if (!seq(base)) return response(503);
      this.state.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM display');
        this.sql.exec('UPDATE history SET base = ?, tip = ? WHERE singleton = 1', base, base);
        const head = this.head();
        if (head) this.seal(head.g);
      });
      for (const ws of this.state.getWebSockets('publisher')) {
        try { ws.serializeAttachment({ role: 'spent' }); } catch {}
        close(ws);
      }
      await this.phone.lost();
      await this.broadcast(null);
      return response(204);
    }
    if (path === '/assign') {
      if (!exact(data, ['id']) || !id(data.id)) return denied();
      this.#initialize();
      return await assign(this.env.DB, data.id, bot) ? response(204) : denied();
    }
    if (!exact(data, ['role', 'id']) || !['viewer', 'publisher'].includes(data.role) || !id(data.id)) return denied();
    const viewer = data.role === 'viewer';
    this.#initialize();
    await this.env.DB.prepare(viewer ? 'DELETE FROM viewer_assignments WHERE subject = ? AND bot = ?' :
      'DELETE FROM devices WHERE device = ? AND bot = ?').bind(data.id, bot).run();
    for (const ws of this.state.getWebSockets(viewer ? 'watch' : 'publisher')) {
      const a = attach(ws);
      if ((viewer ? a.sub : a.device) === data.id) {
        ws.serializeAttachment({ role: 'revoked' });
        close(ws);
        await this.phone.lost(ws);
      }
    }
    if (!viewer) {
      const head = this.head();
      if (head && !head.sealed && head.device === data.id) {
        this.state.storage.transactionSync(() => this.seal(head.g));
        await this.broadcast(this.presence());
      }
    }
    return response(204);
  }
  webSocketMessage(ws, raw) {
    return this.serial(async () => {
      const a = attach(ws);
      if (a.role === 'newbot-pc' || a.role === 'newbot-pending') {
        try { return await this.#pcMessage(ws,raw,a); } catch { return this.#pcClosed(ws); }
      }
      if (!(await this.#select(a.registryBot))) return close(ws);
      if (a.role === 'viewer') {
        if (ws.readyState !== 1 || !(await this.allowed(a))) { close(ws); await this.phone.lost(ws); return; }
        if (raw === 'ping') {
          ws.send('pong');
          this.#initialize();
          await this.#checkPcPeers();
          this.phone.sync(ws);
          return;
        }
        if (raw !== 'next') return close(ws);
        if (a.more) {
          this.#initialize();
          this.deliverPage(ws, this.page(a, { view: a.viewKey, base: a.base, after: a.after }));
        }
        return; // A page request in flight at deletion has nothing left to do.
      }
      if (!['publisher', 'pending', 'superseded'].includes(a.role)) return close(ws);
      this.#initialize();
      const control = frame(raw);
      const { base } = this.history();
      if (a.base !== base) return close(ws);
      if (a.role === 'publisher' && !(await this.#enrolled(a))) return this.#invalidatePublisher(ws);
      if (exact(control, ['t', 'g', 'base', 'cap']) && control.t === 'retire') {
        // A bearer grant can only retire itself, even during a pending reconnect.
        // A bare close from that unauthenticated socket has no such authority.
        if (control.base !== base || !this.matches(control, this.grant()) ||
            (a.role !== 'pending' && !this.matches(a, control))) return close(ws);
        if (this.bot.pcId && (a.role === 'superseded' ? !await this.#enrolled(a) :
            a.role === 'pending' && !await enrollment(this.env,this.head()?.device,this.bot))) return close(ws);
        await this.retire(control);
        return close(ws, REMOTE_OFF);
      }
      if (a.role === 'superseded') return close(ws);
      if (a.role === 'pending') {
        const proof = await consumeProof(control, a, this.env, next => ws.serializeAttachment(next), Date.now, this.bot);
        if (!proof || ws.readyState !== 1) return close(ws);
        const {initial,...checked} = proof;
        const head = this.head();
        const legacy = checked.cap === null;
        const exists = (legacy || initial) && [...this.sql.exec('SELECT 1 FROM generation WHERE g = ?', checked.g)].length > 0;
        if ((legacy || initial) && !exists) {
          const ordinal = (head?.ordinal ?? 0) + 1;
          if (!seq(ordinal)) return close(ws);
          checked.cap ??= nonce32();
          this.state.storage.transactionSync(() => {
            if (head) this.seal(head.g);
            this.sql.exec('INSERT INTO generation VALUES (?, ?, 0, NULL, 0, ?)', checked.g, ordinal, checked.device);
            this.sql.exec('INSERT INTO publish_grant VALUES (1, ?, ?, ?)', checked.g, base, checked.cap);
          });
        } else if (legacy || !head || head.sealed || head.g !== checked.g || head.device !== checked.device ||
            (initial && head.tip !== 0) || !this.matches(checked, this.grant())) return close(ws);
        // An initial retry after a lost ready presents its original random
        // capability in a fresh proof. It neither creates nor resets the grant.
        for (const previous of this.state.getWebSockets('publisher')) {
          const binding = attach(previous);
          if (previous !== ws && binding.role === 'publisher') {
            // Same-grant late OFF closes still have authority to retire, but
            // the superseded socket may never append another record.
            previous.serializeAttachment({ ...binding, role: 'superseded' });
            close(previous);
            await this.phone.lost(previous);
          }
        }
        ws.serializeAttachment(this.bot.pcId ? {...checked,registryBot:this.bot.id} : checked);
        send(ws, { t: 'ready', base, cap: checked.cap, tip: this.head().tip });
        await this.broadcast(this.presence());
        return;
      }
      const head = this.head();
      if (ws.readyState !== 1 || !head || a.g !== head.g || head.sealed || a.device !== head.device ||
          !this.matches(a, this.grant())) return close(ws);
      // Heartbeats are accepted only on the proved, current, enrolled
      // publisher above. They neither touch history nor wake viewer tabs.
      if (control?.t === 'watch-ping') {
        if (!exact(control,['t','n']) || !seq(control.n)) return close(ws);
        send(ws,{t:'watch-pong',n:control.n});
        return;
      }
      if (control?.t === 'phone-ready') {
        const required = ['t','g','base'];
        const flags = [...(control.stop === true ? ['stop'] : []), ...(control.send === false && control.stop === true ? ['send'] : [])];
        if (!exact(control,[...required,...flags]) || this.bot.kind === 'extra' || control.g !== a.g || control.base !== a.base || a.phoneEpoch) return close(ws);
        ws.serializeAttachment({...a,phoneEpoch:nonce32(),...(control.stop ? {stop:true} : {}),...(control.send === false ? {noSend:true} : {})});
        for (const viewer of this.state.getWebSockets('watch')) {
          if (await this.allowed(attach(viewer))) this.phone.sync(viewer);
        }
        return;
      }
      if (typeof control?.t === 'string' && control.t.startsWith('phone-')) {
        if (!capability(a.phoneEpoch) || control.g !== a.g || control.base !== a.base) return close(ws);
        const worked = control.t === 'phone-stop-want' && a.stop === true ? await this.phone.stop.want(ws,control) :
          control.t === 'phone-stop-active' || control.t === 'phone-stop-idle' ? await this.phone.stop.announce(ws,control) :
          await this.phone.receive(ws,control);
        if (!worked) close(ws);
        return;
      }
      const payload = frame(raw, MAX_RECORD_FRAME);
      if (exact(payload, ['t', 'item']) && payload.t === 'live') {
        const projected = live(payload.item);
        if (!projected) return close(ws);
        await this.broadcast({ t: 'live', g: a.g, item: projected });
        return;
      }
      const record = event(payload);
      if (!record) return close(ws);
      if (record.n <= head.tip) { send(ws, { t: 'ack', n: record.n }); return; }
      if (record.n !== head.tip + 1) return close(ws);
      const n = this.history().tip + 1;
      if (!seq(n)) return close(ws, 1011);
      this.state.storage.transactionSync(() => {
        this.sql.exec('INSERT INTO display VALUES (?, ?, ?)', n, JSON.stringify(record.item), Date.now());
        this.sql.exec('UPDATE history SET tip = ? WHERE singleton = 1', n);
        this.sql.exec('UPDATE generation SET tip = ?, activity = ? WHERE g = ?', record.n,
          activity(record.item.kind) ? record.item.kind : head.activity, a.g);
      });
      send(ws, { t: 'ack', n: record.n });
      await this.broadcast({ t: 'record', g: a.g, record: { ...record, n } });
    }).catch(() => close(ws, 1011));
  }
  webSocketClose(ws, code) {
    return this.serial(async () => {
      const a = attach(ws);
      if (a.role?.startsWith('newbot-')) return this.#pcClosed(ws);
      if (!(await this.#select(a.registryBot))) return close(ws);
      if (code !== 1006) close(ws, code >= 3000 && code <= 4999 ? code : 1000);
      if (a.role === 'viewer') { await this.phone.lost(ws); return; }
      if (a.role !== 'publisher' && a.role !== 'superseded') return;
      ws.serializeAttachment({ role: 'spent' });
      this.#initialize();
      await this.phone.lost(ws);
      if (!this.matches(a, this.grant())) return;
      if (code === REMOTE_OFF && (!this.bot.pcId || await this.#enrolled(a))) return this.retire(a);
      if (a.role === 'publisher' && !this.online(a.g, ws)) {
        const { activity } = this.presence();
        await this.broadcast({ t: 'presence', g: a.g, online: false, activity });
      }
    }).catch(() => {});
  }
  webSocketError(ws) { close(ws, 1011); return this.webSocketClose(ws, 1006); }
}
