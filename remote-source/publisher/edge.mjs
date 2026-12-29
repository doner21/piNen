import { access } from './access.mjs';
import { frame, id, exact, startOwner } from './protocol.mjs';
import { hostChallenge, assignedBot, assignedPcPage, attachmentGrant, botAtPath, botGrant, configuredBots, devicePage, enabledPc, pcRegistry, questionGrant, registeredBot } from './bot-routing.mjs';
import { BOT_AFTER_HEADER, BOT_PAGE_SIZE, BOT_STATUS_HEADER, FIRST_PC_PAGE, OWNER_STEP_HEADER, botStatus, ownerVersion, resume } from './web/display.mjs';
import { PHONE_TEXT_FRAME, PHONE_TEXT_HEADER, PHONE_BYTES, PHONE_PATH, phoneInput } from './phone-message.mjs';
import { ONE_SEND_FRAME, ONE_SEND_HEADER, ONE_FILE_FRAME, ONE_FILE_HEADER, needsOneFile } from './web/one-send-wire.mjs';
import { MEDIA_HEADER } from './media-wire.mjs';
import { mediaMask, mediaPublisherOffer } from './media-admission.mjs';
import { QUESTION_CARD_HEADER } from './web/phone-question-wire.mjs';
import { stopInput } from './phone-stop.mjs';
import { handset, pushEnabled, PUSH_PATH, PUSH_SW, PUSH_BOUND } from './push-handset.mjs';

export const response = (code, body = null) => new Response(body, { status: code, headers: {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
} });
export const denied = () => response(403);
export const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data),{status,
  headers:{...Object.fromEntries(response(200).headers),'Content-Type':'application/json'}});
export const ws = (r) => r.headers.get('Upgrade')?.toLowerCase() === 'websocket';
import { NEWBOT_BODY, NEWBOT_ENABLED, PC_CATALOG, PC_CHANNEL, PC_PAGE_SIZE, PROJECT_OFFERS, projectInput, START_BOT, startInput, pcEntry } from './web/newbot-wire.mjs';

export const NEWBOT_PC = 'X-Pinen-Start-Pc';
export const pcRelay = (env, pc) => relay(env, `start:${pc}`);
export const WATCH_CONTEXT = 'X-Pinen-Watch';
export const MUTATION_BOT = 'X-Pinen-Mutation-Bot';
const DELETE_PATH = '/delete-conversation';
export const REVOKE_CONTROLS = '/revoke-controls';
export const RELAY_STATUS = 'https://relay.invalid/status';
const workerOrigin = (s) => /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(s);
const audience = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
export const relay = (env, bot = env.BOT) => env.RELAY.get(env.RELAY.idFromName(bot));
const token = (r) => r.headers.get('Cf-Access-Jwt-Assertion');
const administer = (env, bot, path, data) => relay(env, bot).fetch(new Request(`https://relay.invalid${path}`, {
  method: 'POST', body: JSON.stringify(data), headers: { [MUTATION_BOT]: bot },
}));
async function readRelayStatus(env, route) {
  // No user input or credentials cross the binding. Expose only the enum;
  // an unavailable relay must not block the list of assigned bots.
  try {
    const res = await relay(env, route.id).fetch(new Request(RELAY_STATUS,
      route.pcId ? {headers:{[MUTATION_BOT]:route.id}} : undefined));
    const status = res.ok ? await res.text() : null;
    if (botStatus(status)) return status;
  } catch {}
}
async function smallBody(r, bound = 192) {
  if (!r.body) return null;
  const reader = r.body.getReader();
  const buf = new Uint8Array(bound);
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > buf.length) {
        await reader.cancel();
        return null;
      }
      buf.set(chunk.value, size);
      size += chunk.value.length;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, size));
  } finally { reader.releaseLock(); }
}
function upgradeRelay(env, bot, path, context, bindWatch = false, card = false, one = false, media = 0, file = false, ownerSteps = false, longText=false) {
  // Start a fresh upgrade through the private binding. Do not copy any input
  // headers (including client-supplied watch metadata) or use a POST body.
  const headers = new Headers({ Upgrade: 'websocket' });
  if (context) headers.set(WATCH_CONTEXT, JSON.stringify(context));
  if (bindWatch) headers.set(MUTATION_BOT, bot);
  if (card) headers.set(QUESTION_CARD_HEADER,'2');
  if (one) headers.set(ONE_SEND_HEADER,'1');
  if (media) headers.set(MEDIA_HEADER,String(media));
  if (ownerSteps) headers.set(OWNER_STEP_HEADER,ownerSteps);
  if(longText)headers.set(PHONE_TEXT_HEADER,String(PHONE_BYTES));
  if (one && file) headers.set(ONE_FILE_HEADER,'1');
  return relay(env, bot).fetch(new Request(`https://relay.invalid/${path}`, { method: 'GET', headers }));
}

async function routeAtPath(env, bots, path, base) {
  const legacy = botAtPath(bots,path,base);
  if (legacy) return legacy;
  if (path.startsWith(`${base}/`)) return registeredBot(env,path.slice(base.length + 1),bots);
}

export async function viewer(r, env, verify = access) {
  try {
    const url = new URL(r.url);
    const bots = configuredBots(env);
    const primary = bots[0];
    const bot = primary?.id;
    if (!primary || !workerOrigin(env.VIEW_ORIGIN) || url.origin !== env.VIEW_ORIGIN) return denied();
    const origin = r.headers.get('Origin');
    if (origin !== null && origin !== url.origin) return denied();
    if (['/assign', '/revoke'].includes(url.pathname)) {
      // Coordinator-only Access audience on both paths; this does not grant
      // access to a watch socket, label, asset, or retained record.
      if (r.method !== 'POST' || ws(r) || url.search || origin !== url.origin || r.headers.has(MUTATION_BOT) ||
          !audience(env.ADMIN_AUD) || !audience(env.ACCESS_AUD) || env.ADMIN_AUD === env.ACCESS_AUD ||
          !id(env.COORDINATOR_SUB)) return denied();
      const admin = await verify(token(r), env.ACCESS_ISSUER, env.ADMIN_AUD);
      if (!admin || admin.sub !== env.COORDINATOR_SUB) return denied();
      const raw = await smallBody(r);
      const data = frame(raw, 192);
      if (url.pathname === '/assign') {
        // Only one explicit verified-subject ID, no policy or bot supplied by
        // the client. The grammar also rejects ambiguous duplicate keys.
        if (!exact(data, ['id']) || !id(data.id) || !/^[\t\r\n ]*\{[\t\r\n ]*"id"[\t\r\n ]*:[\t\r\n ]*"[a-z0-9-]+"[\t\r\n ]*\}[\t\r\n ]*$/.test(raw)) return denied();
      } else if (!exact(data, ['role', 'id']) || !['viewer', 'publisher'].includes(data.role) || !id(data.id)) return denied();
      // Route and bind the mutation using the same validated configuration value.
      return await administer(env, bot, url.pathname, data);
    }
    const user = await verify(token(r), env.ACCESS_ISSUER, env.ACCESS_AUD);
    if (!id(user?.sub)) return denied();
    const allowed = route => assignedBot(env.DB, user.sub, route);
    const legacyCatalog = async () => (await Promise.all(bots.map(async route => await allowed(route) ? route : null))).filter(Boolean);
    const pcPage = (after,limit) => pcRegistry(env) ? assignedPcPage(env,user.sub,after,limit,bots) : [];
    const grant = (route, action) => botGrant(env, route, user.sub, action);
    const fresh = () => Number.isSafeInteger(user.exp) && user.exp > Math.floor(Date.now() / 1000);
    const canStart = () => startOwner(env,user.sub) && fresh();
    if (url.pathname === PUSH_PATH) {
      if (!canStart() || origin !== url.origin || r.method !== 'POST' || ws(r) || url.search || r.signal.aborted ||
          [MUTATION_BOT,NEWBOT_PC,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const data = frame(await smallBody(r,PUSH_BOUND),PUSH_BOUND);
      const answer = await handset(env,user.sub,data,()=>fresh() && !r.signal.aborted);
      return answer ? jsonResponse(answer) : denied();
    }
    if (url.pathname === PUSH_SW && !canStart()) return denied();
    if ([PC_CATALOG,PROJECT_OFFERS,START_BOT].includes(url.pathname)) {
      if (!canStart() || origin !== url.origin || r.method !== 'POST' || ws(r) || url.search ||
          r.signal.aborted || [NEWBOT_PC,MUTATION_BOT,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const data = frame(await smallBody(r,NEWBOT_BODY),NEWBOT_BODY);
      if (!fresh() || r.signal.aborted) return denied();
      if (url.pathname === PC_CATALOG) {
        if (!exact(data,['after']) || (data.after !== null && !id(data.after))) return denied();
        const results=await devicePage(env,data.after??'',PC_PAGE_SIZE+1,false);
        if (!results.every(pcEntry)) return response(503);
        const pcs = results.slice(0,PC_PAGE_SIZE);
        return jsonResponse({pcs,after:results.length > PC_PAGE_SIZE ? pcs.at(-1).id : null});
      }
      if (!(url.pathname === START_BOT ? startInput(data) : projectInput(data))) return denied();
      if (!(await enabledPc(env,data.pc,'start')) || !fresh() || r.signal.aborted) return denied();
      try {
        return await pcRelay(env,data.pc).fetch(new Request(`https://relay.invalid${url.pathname}`,{method:'POST',
          headers:{[NEWBOT_PC]:data.pc},body:JSON.stringify({sub:user.sub,exp:user.exp,data})}));
      } catch { return response(url.pathname === START_BOT ? 504 : 503); }
    }
    if (url.pathname === REVOKE_CONTROLS || url.pathname.startsWith(`${REVOKE_CONTROLS}/`)) {
      const botId=url.pathname.slice(REVOKE_CONTROLS.length+1);
      if (!canStart() || !id(botId) || origin!==url.origin || r.method!=='POST' || ws(r) || url.search || r.signal.aborted ||
          [NEWBOT_PC,MUTATION_BOT,'Content-Encoding'].some(h=>r.headers.has(h)) ||
          r.headers.get('X-Pinen-Revoke-Controls')!==botId || (r.body !== null && (await smallBody(r,0))!=='')) return denied();
      const route=await registeredBot(env,botId,bots);
      if (route?.owner!==user.sub || route.confirmed!==true || !await allowed(route) || r.signal.aborted || !fresh()) return denied();
      return await administer(env,botId,REVOKE_CONTROLS,{sub:user.sub,exp:user.exp});
    }
    const deletion = await routeAtPath(env, bots, url.pathname, DELETE_PATH);
    const phoneBot = await routeAtPath(env, bots, url.pathname, PHONE_PATH);
    if (deletion || phoneBot) {
      const route = deletion ?? phoneBot;
      if (r.method !== 'POST' || ws(r) || url.search || origin !== url.origin || r.signal.aborted || !fresh() ||
          r.headers.has(MUTATION_BOT) || r.headers.has('Content-Encoding') || !(await allowed(route))) return denied();
      if (deletion) {
        if (!grant(route,'delete') || (r.body !== null && (await smallBody(r, 0)) !== '') || r.signal.aborted || !fresh()) return denied();
        return await administer(env, route.id, DELETE_PATH, { sub:user.sub, exp:user.exp });
      }
      if ((!grant(route,'send') && !grant(route,'stop')) ||
          !/^application\/json(?:;\s*charset=utf-8)?$/i.test(r.headers.get('Content-Type') ?? '')) return denied();
      const one=r.headers.get(ONE_SEND_HEADER);
      const enabled=kind=>env.PINEN_ONE_SEND==='1' && attachmentGrant(env,route,user.sub,kind==='image');
      if(one!==null && (one!=='1' || (!enabled('image') && !enabled('file'))))return denied();
      const file=r.headers.get(ONE_FILE_HEADER);
      if(file!==null && (file!=='1' || one!=='1' || !enabled('file')))return denied();
      const max=file ? ONE_FILE_FRAME : one ? ONE_SEND_FRAME : PHONE_TEXT_FRAME;
      const data = frame(await smallBody(r,max),max);
      if(one ? !data?.attachment || !enabled(data.attachment.kind) : data?.attachment !== undefined)return denied();
      if(needsOneFile(data?.attachment)!==(file==='1'))return denied();
      const action = stopInput(data) ? 'stop' : phoneInput(data) ? 'send' : null;
      if (!action || !grant(route, action) || r.signal.aborted || !fresh()) return denied();
      return await administer(env, route.id, PHONE_PATH, { sub:user.sub, exp:user.exp, message:data });
    }
    const watchBot = await routeAtPath(env, bots, url.pathname, '/watch');
    if (watchBot && r.method === 'GET' && ws(r) && origin === url.origin) {
      if (!(await allowed(watchBot))) return denied();
      let cursor = null;
      const params = new URLSearchParams(url.search);
      const composer = params.get('composer') === '2' && params.getAll('composer').length === 1;
      if (composer) params.delete('composer');
      const questions = composer && params.get('questions') === '1' && params.getAll('questions').length === 1;
      if (questions) params.delete('questions');
      const attachments = composer && params.get('attachments') === '1' && params.getAll('attachments').length === 1;
      if (attachments) params.delete('attachments');
      const photos=composer && params.get('photos')==='1' && params.getAll('photos').length===1;
      if (photos) params.delete('photos');
      if (params.size) {
        const number = (key) => /^(0|[1-9][0-9]{0,15})$/.test(params.get(key)) ? Number(params.get(key)) : NaN;
        cursor = { view: params.get('view'), base: number('base'), after: number('after') };
        if (params.size !== 3 || !resume(cursor)) return denied();
      }
      const phone = grant(watchBot,'send');
      const stop = composer && watchBot.kind === 'managed' && grant(watchBot,'stop');
      return upgradeRelay(env, watchBot.id, 'watch', { sub:user.sub, exp:user.exp, cursor,
        deleteBot:grant(watchBot,'delete') ? watchBot.id : null,
        ...(phone ? {phone:true} : {}), ...(stop ? {stop:true} : {}),
        ...(composer && (phone || stop) ? {composer:true} : {}),
        ...(questions && questionGrant(env,watchBot,user.sub) ? {questions:true} : {}),
        ...(attachments && attachmentGrant(env,watchBot,user.sub) ? {attachments:true} : {}),
        ...(photos && attachmentGrant(env,watchBot,user.sub,true) ? {photos:true} : {}) }, watchBot.kind === 'managed');
    }
    if (url.pathname === '/bots' && r.method === 'POST' && origin === url.origin && !url.search && !ws(r)) {
      const withStatus = r.headers.get(BOT_STATUS_HEADER);
      if ((withStatus !== null && withStatus !== '1') || (r.body !== null && (await smallBody(r, 0)) !== '')) return denied();
      const after = r.headers.get(BOT_AFTER_HEADER);
      if (after !== null && (!pcRegistry(env) || (after !== FIRST_PC_PAGE && !id(after)))) return denied();
      let routes, next;
      try {
        routes = after === null ? await legacyCatalog() : [];
        const room = BOT_PAGE_SIZE - routes.length;
        const pcs = await pcPage(after === FIRST_PC_PAGE ? '' : after ?? '',room + 1);
        if (pcs.length > room) next = room ? pcs[room - 1].id : FIRST_PC_PAGE;
        routes.push(...pcs.slice(0,room));
      } catch { return response(503); } // A failed assignment lookup is not a denial.
      if (!routes.length && after === null && !canStart()) return denied();
      const rows = await Promise.all(routes.map(async route => {
        const {id,labels,pcId} = route;
        const status = withStatus === '1' ? await readRelayStatus(env,route) : undefined;
        return {id,name:labels.bot,pc:labels.pc,...(pcId ? {pcId} : {}),...(status ? {status} : {})};
      }));
      const headers = new Headers(response(200).headers);
      if (next) headers.set(BOT_AFTER_HEADER,next);
      if (canStart()) headers.set(NEWBOT_ENABLED,'1');
      headers.set('Content-Type', 'application/json');
      return new Response(JSON.stringify(rows), {headers});
    }
    const versionCheck = url.pathname === '/view-version' && r.method === 'HEAD';
    if (url.search || ws(r) || (!versionCheck && (r.method !== 'GET' || !/^\/(?:|main\.mjs|model\.mjs|display\.mjs|phone-(?:compose|command-wire|question-wire|question)\.mjs|attachment-(?:card|draft|wire|screen)\.mjs|photo-(?:wire|normalize)\.mjs|view-refresh\.mjs|notification-settings\.mjs|notification-sw\.js|newbot(?:-wire)?\.mjs|phase1\.css|assets\/(?:app\.css|fonts\/(?:display|body-regular|body-bold)\.woff2))$/.test(url.pathname)))) return denied();
    if (!canStart() && !(await legacyCatalog()).length && !(await pcPage('',1)).length) return denied();
    const version = env.VIEW_VERSION?.id;
    const knownVersion = typeof version === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(version);
    if (versionCheck) {
      if (!fresh() || !knownVersion) return denied();
      const check = response(204);
      check.headers.set('X-Pinen-View-Version',version);
      return check;
    }
    // Forward no cookies, credentials, or other request headers to the private asset binding.
    const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname, env.VIEW_ORIGIN)));
    const headers = new Headers(response(200).headers);
    headers.set('Content-Type', asset.headers.get('Content-Type') || 'application/octet-stream');
    headers.set('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self' ${url.origin.replace('https:', 'wss:')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    if (url.pathname === PUSH_SW) {
      headers.set('Content-Type','text/javascript; charset=utf-8');
      headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'none'");
    }
    const result = new Response(asset.body, { status: asset.status, headers });
    const showPush = url.pathname === '/' && canStart() && pushEnabled(env);
    const showAttachments=url.pathname==='/' && env.PINEN_TEXT_ATTACHMENTS==='1' && user.sub===env.NEWBOT_OWNER_SUB;
    const showPhotos=url.pathname==='/' && env.PINEN_PHOTO_UPLOADS==='1' && user.sub===env.NEWBOT_OWNER_SUB;
    if (url.pathname === '/' && asset.ok && (knownVersion || showPush || showAttachments || showPhotos)) {
      const stamp = new HTMLRewriter();
      if (knownVersion) stamp.on('meta[name="pinen-view-version"]',{element:tag=>tag.setAttribute('content',version)});
      if (showPush) stamp.on('meta[name="pinen-notifications"]',{element:tag=>tag.setAttribute('content','on')});
      if (showAttachments) stamp.on('meta[name="pinen-text-attachments"]',{element:tag=>tag.setAttribute('content','on')});
      if (showPhotos) stamp.on('meta[name="pinen-photo-uploads"]',{element:tag=>tag.setAttribute('content','on')});
      return stamp.transform(result);
    }
    return result;
  } catch { return denied(); }
}

export async function publisher(r, env) {
  const url = new URL(r.url);
  if (!workerOrigin(env.PUBLISH_ORIGIN) || url.origin !== env.PUBLISH_ORIGIN ||
      url.origin === env.VIEW_ORIGIN || url.search ||
      r.method !== 'GET' || !ws(r) || ['Origin', 'Cookie', 'Authorization', 'Cf-Access-Jwt-Assertion', 'Sec-Fetch-Site']
        .some((name) => r.headers.has(name))) return denied();
  try {
    const bots = configuredBots(env);
    if (!bots.length) return denied();
    if (url.pathname.startsWith(`${PC_CHANNEL}/`)) {
      const pc = url.pathname.slice(PC_CHANNEL.length+1);
      if (!id(env.NEWBOT_OWNER_SUB) || !env.NEWBOT_SIGNING_JWK || !(await hostChallenge(env,pc))) return denied();
      return await pcRelay(env,pc).fetch(new Request(`https://relay.invalid${PC_CHANNEL}`,{
        headers:{Upgrade:'websocket',[NEWBOT_PC]:pc}}));
    }
    const route = await routeAtPath(env, bots, url.pathname, '/publish');
    if (!route || route.enabled === false) return denied();
    return await upgradeRelay(env, route.id, 'publish', null, !!route.pcId,
      !!route.pcId && r.headers.get(QUESTION_CARD_HEADER)==='2',
      !!route.pcId && env.PINEN_ONE_SEND==='1' && r.headers.get(ONE_SEND_HEADER)==='1',
      mediaMask(r.headers.get(MEDIA_HEADER)) & mediaPublisherOffer(env,route),
      r.headers.get(ONE_FILE_HEADER)==='1',
      env.PINEN_READABLE_STEPS==='1' && ownerVersion(r.headers.get(OWNER_STEP_HEADER)),
      r.headers.get(PHONE_TEXT_HEADER)===String(PHONE_BYTES));
  } catch { return response(503); }
}
