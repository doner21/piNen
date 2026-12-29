import { realpathSync } from 'node:fs';
import { canonicalPath, claimWindow } from './gate.mjs';
import { windowBridge } from './pc.mjs';
import { conversation } from './capture.mjs';
import { deviceSigner } from './launch.mjs';
import { phoneTurn } from './phone-turn.mjs';
import { remoteOffCommand } from './sdk-turn-guard.mjs';
import { phoneStop } from './phone-stop.mjs';
import { diagnostic, stateJournal } from './diagnostic.mjs';

const restrictions = Object.freeze(['--no-session', '--no-extensions', '--no-skills', '--no-prompt-templates',
  '--no-themes', '--no-context-files', '--no-approve']);
export function launchMatches(argv, entry, directory) {
  const expected = [...restrictions, '--extension', entry, '--pinen-watch', directory];
  return typeof directory === 'string' && argv.length === expected.length && expected.every((arg, i) => argv[i] === arg);
}
export function dedicatedWindowsProcess(entry, cwd, agentDir) {
  return process.platform === 'win32' && process.stdin.isTTY && process.stdout.isTTY &&
    !process.execArgv.length && !process.env.NODE_OPTIONS && !process.env.PI_SESSION_ID &&
    !process.env.PI_SESSION_FILE && !process.env.PI_CODING_AGENT_SESSION_DIR &&
    canonicalPath(entry,'file') && cwd === realpathSync.native(process.cwd()) && canonicalPath(agentDir,'directory');
}
export function windowsHost(entry) {
  return {
    admission(directory, cwd) {
      const agentDir = process.env.PI_CODING_AGENT_DIR;
      if (launchMatches(process.argv.slice(2),entry,directory) && dedicatedWindowsProcess(entry,cwd,agentDir)) return {cwd,agentDir};
    },
    claim: claimWindow,
    journal: stateJournal,
    bridge: (config, directory, gate, onStop, onBound, onWritable, onDisconnect, onPhone, phoneAbort, onReady, journal) => windowBridge({ ...config,
      gate, onStop, onBound, onWritable, onDisconnect, onPhone, phoneAbort, onReady, journal, commands:false,
      sign: deviceSigner(config.pwsh, directory), dial: (url) => new WebSocket(url) }),
  };
}

export const textEvents = Object.freeze(['input', 'agent_start', 'agent_end', 'agent_settled', 'message_start', 'message_update', 'message_end',
  'tool_execution_start', 'tool_execution_end', 'ui_prompt_start', 'ui_prompt_end']);
const optInNotice = 'Remote watch enabled locally. Sharing filters can miss sensitive text; only share a non-sensitive conversation.';
const notices = Object.freeze({ off: 'Remote off', on: 'Remote watch on', onSend: 'Remote watch on · phone Send enabled',
  refused: 'Remote unavailable. Use a fresh dedicated interactive launch and unused local switch.',
  ended: 'Remote unavailable · session changed or ended', retry: 'Remote reconnecting', blocked: 'Remote waiting for the local gate' });
export const sessionId = (ctx) => ctx.sessionManager.getSessionId();
const ephemeral = (ctx) => ctx.sessionManager.getSessionFile() === undefined;
const pristine = (ctx) => ephemeral(ctx) && ctx.sessionManager.getEntries().every((e) =>
  ['model_change', 'thinking_level_change'].includes(e.type));

export function installWatch(pi, host) {
  let born, startupCtx;
  let enabled;
  let phoneInputOwner;
  let latched = false;
  pi.registerFlag('pinen-watch', { description: 'Dedicated piNen watch launch directory', type: 'string' });
  const notice = (ctx, key) => {
    try { if (ctx?.mode === 'tui' && ctx.hasUI) ctx.ui.setStatus('pinen-watch', notices[key]); } catch {}
  };
  const write = (local, entry) => { try { local?.journal?.(entry); } catch {} };
  function finish(ctx, path) {
    if (latched) return;
    const intentional = path === 'command' || path === 'switch-file';
    latched = true;
    const old = enabled;
    enabled = undefined;
    old?.phone?.clear();
    old?.stopTurn?.clear();
    old?.capture?.stop();
    old?.gate?.close();
    notice(ctx, intentional ? 'off' : 'ended');
    if (old?.bridge) old.bridge.stop(intentional, path);
    else write(old, diagnostic(path, intentional ? 'off' : 'ended'));
  }
  const off = (ctx = startupCtx) => finish(ctx,'command');
  pi.on('session_start', (e, ctx) => {
    if (e.reason !== 'startup' || born || latched) { if (enabled) finish(ctx, 'session_start'); return; }
    try {
      if (host.admission(pi.getFlag('pinen-watch'), ctx.cwd) && pristine(ctx)) {
        startupCtx = ctx;
        host.installLocalOff?.(ctx,off);
        born = { id: sessionId(ctx), cwd: ctx.cwd };
      }
    } catch { notice(ctx, 'refused'); return; }
    notice(ctx, 'off');
  });
  for (const event of ['session_before_switch', 'session_before_fork', 'session_before_tree', 'session_shutdown']) {
    // The dedicated launch never follows a new session or branch. Even a
    // cancelled before-event has no matching safe resume event in Pi.
    pi.on(event, (_e, ctx) => { finish(ctx, event); });
  }
  const stillSelected = (ctx) => born?.id && born.id === sessionId(ctx) && born.cwd === ctx.cwd &&
    ctx.mode === 'tui' && ctx.hasUI && ephemeral(ctx);
  pi.registerCommand('pinen-watch-on', {
    description: 'Enable Remote once; add send to allow phone chat as well as watch',
    handler(args, ctx) {
      if (enabled || latched) return;
      const flag = args.trim(), send = flag === 'send';
      if ((flag && !send) || !stillSelected(ctx) || !ctx.isIdle() || !pristine(ctx) ||
          (send && (typeof pi.sendUserMessage !== 'function' || typeof ctx.hasPendingMessages !== 'function' || typeof ctx.ui.getEditorText !== 'function'))) {
        notice(ctx, 'refused'); return;
      }
      try {
        const directory = pi.getFlag('pinen-watch');
        const admission = host.admission(directory, ctx.cwd);
        if (!admission) { notice(ctx, 'refused'); return; }
        const local = enabled = { prompts:0, disconnects:0, journal: host.journal?.(directory) };
        const journal = entry => {
          write(local, entry);
          if (enabled === local && ['retry', 'blocked'].includes(entry.disposition) && local.status !== entry.disposition) {
            local.status = entry.disposition;
            notice(ctx, local.status);
          }
        };
        local.gate = host.claim(directory, admission.cwd, admission.agentDir, (path) => {
          if (enabled !== local) return;
          if (path === 'switch-file') finish(ctx, path);
          else local.bridge?.reconnect('gate');
        });
        if (enabled !== local) { local.gate.close(); return; }
        // The first named-route windows are watch-only. Keep the valid local
        // claim so an accidental 'send' can fall back to local watch consent.
        const canSend = send && local.gate.config.namedRoute !== true;
        if (canSend) local.phone = phoneInputOwner = phoneTurn({
          active: () => enabled === local && !!stillSelected(ctx) && local.bridge?.phoneReady() === true,
          ready: () => local.prompts === 0 && ctx.isIdle() === true && ctx.hasPendingMessages() === false && ctx.ui.getEditorText() === '',
          notify: (t,row) => local.bridge.phone(t,row),
          submit: text => pi.sendUserMessage(text, {expandPromptTemplates:false}),
          history: message => local.capture?.admittedUser(message),
          onError: () => finish(ctx, 'capture'),
        });
        if (canSend && typeof ctx.abort === 'function') local.stopTurn = phoneStop({
          active: () => enabled === local && !!stillSelected(ctx) && local.prompts === 0 && local.bridge?.phoneReady() === true,
          notify: (type,row) => local.bridge.stopControl?.(type,row),
        });
        const gate = () => {
          if (enabled !== local) return false;
          if (!stillSelected(ctx)) { finish(ctx, 'session-selection'); return false; }
          try { return local.gate.enabled(); } catch { return false; }
        };
        const connected = () => {
          if (enabled !== local) return;
          const key = canSend ? 'onSend' : 'on';
          if (local.status !== key) { local.status = key; notice(ctx, key); }
        };
        local.bridge = host.bridge(local.gate.config, directory, gate, () => {}, () => {},
          () => local.capture?.flushPreview(), () => {
            local.disconnects++;
            local.phone?.clear(); local.stopTurn?.clear(); local.capture?.resetPreview();
          }, canSend ? input => {
            if (input.t === 'phone-offer') return local.phone.offer(input);
            if (input.t === 'phone-permit') local.phone.permit(input);
            if (input.t === 'phone-cancel') local.phone.cancel(input);
            if (input.t === 'phone-stop-offer') return local.stopTurn?.offer(input);
            if (input.t === 'phone-stop-permit') local.stopTurn?.permit(input);
          } : undefined, !!local.stopTurn, () => {
            if (!gate()) { local.bridge.reconnect?.('gate'); return; }
            const before = local.disconnects;
            local.capture ??= conversation(item => local.bridge.publish(item) ?? false, { preview: local.bridge.preview, ownerShell: true });
            local.capture.syncPrompts(local.prompts);
            if (enabled !== local || local.disconnects !== before) return; // Initial status can itself trip the gate.
            connected();
            if (!local.notified) {
              local.notified = true;
              try { ctx.ui.notify(canSend ? `${optInNotice} Authorized phone text can start a turn in this window.` :
                send ? `${optInNotice} This bot is watch-only.` : optInNotice, 'info'); } catch {}
            }
          }, journal);
        local.bridge.start();
      } catch {
        if (latched) return;
        const old = enabled;
        enabled = undefined;
        if (old?.bridge) old.bridge.stop(false, 'claim');
        else write(old, diagnostic('claim', 'blocked'));
        old?.gate?.close();
        notice(ctx, 'refused');
      }
    },
  });
  pi.registerCommand(remoteOffCommand, { description: 'Turn Remote off without stopping Pi', handler: (_args, ctx) => off(ctx) });
  for (const event of textEvents) pi.on(event, (e, ctx) => {
    const rejectStaleInput = () => e.type === 'input' ? phoneInputOwner?.observe(e) : undefined;
    if (!enabled) return rejectStaleInput();
    try {
      const local = enabled;
      if (!stillSelected(ctx)) { finish(ctx, 'session-selection'); return rejectStaleInput(); }
      // Prompts may open or close during a gate outage; reconnecting never
      // treats an unobserved prompt as permission to deliver phone input.
      const prompt = (e.type === 'ui_prompt_start' || e.type === 'ui_prompt_end') && e.reason === 'ui_prompt';
      if (prompt) local.prompts = Math.max(0, local.prompts + (e.type === 'ui_prompt_start' ? 1 : -1));
      let allowed = false;
      try { allowed = local.gate.enabled(); } catch { /* Retried by the bridge. */ }
      if (!allowed) { local.bridge?.reconnect('gate'); return rejectStaleInput(); }
      const result = local.phone?.observe(e);
      if (result) return result;
      if (prompt) local.capture?.syncPrompts(local.prompts);
      else if (!local.phone?.ownsUserEnd(e)) local.capture?.observe(e);
      if (e.type === 'agent_start') local.stopTurn?.start(ctx);
      else if (e.type === 'agent_end' || e.type === 'agent_settled' || (e.type === 'ui_prompt_start' && e.reason === 'ui_prompt')) {
        local.stopTurn?.clear(true);
      }
    } catch {
      if (enabled) {
        enabled.capture?.stop();
        enabled.capture = undefined;
        enabled.bridge?.reconnect('capture');
      }
      return rejectStaleInput();
    }
  });
}
