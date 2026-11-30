---
name: agent-new-session
description: Agent-operated new-session workflow for Pi coding agent. Use when the agent needs to start a fresh session with a clean context window (equivalent to the human `/new` command) and continue afterward by scheduling a near-future wake-up with agent_scheduler BEFORE triggering the new-session tool.
---

# Agent New Session

Starts a clean Pi session while preserving a concise continuation on disk.

## Current architecture (Pi 0.84.2+)

`agent_new_session` is an LLM-callable tool, while `ctx.newSession()` is only
available to extension command handlers. The bridge is:

1. `agent_new_session` starts a background poll.
2. The poll waits for two stable idle ticks: `ctx.isIdle()` and no pending
   messages.
3. It dispatches the registered `/agent-new-session` extension command with:

   ```ts
   pi.sendUserMessage('/agent-new-session {"requestId":"<captured ID>","kickoff":"..."}', {
     expandPromptTemplates: true,
   });
   ```

4. The command calls `ctx.newSession()`.
5. Request-owned `session_shutdown { reason: "new" }` confirms shutdown, not
   successor kickoff. An explicit SDK cancellation terminates that request,
   preserves the current session and incoming work, and is never auto-retried.

Internal deferred commands carry their captured request ID; stale/mismatched
commands are ignored. Manual `/agent-new-session`, plain-text kickoff and JSON
`{"kickoff":"..."}` forms remain supported and locally coalesced.

The idle poll is essential. With `expandPromptTemplates: true`, Pi dispatches
extension commands before its streaming/follow-up queue logic, so calling this
path directly from an active tool turn can run the command too early.

The `expandPromptTemplates: true` option is also essential. Without it,
`pi.sendUserMessage()` sends literal slash-command text to the model.

## Why the private core patch is no longer required

Pi 0.84.2 added supported extension-command dispatch through
`pi.sendUserMessage(..., { expandPromptTemplates: true })`. Pi 0.84.3+ launches
the Node CLI from `dist/bundle/cli.js`; the legacy patcher edited only
`dist/core/*`, so an 11/11 static result did not mean the active CLI contained
`pi.executeCommand`.

The new-session bridge now uses the supported public API and survives Pi npm
updates. The legacy core patch remains only for modular-runtime compatibility
and unrelated historical patches.

## Procedure (follow in order)

### 1. Prepare the continuation

Use this compact template; keep only state needed to continue:

```text
RESUME AFTER NEW SESSION:
cwd: <working directory>
State: <finished work, essential decisions, remaining constraints>
Next task: <one concrete next action>
Essential paths/run IDs: <source, evidence, handoff>
First action: Read <PI_HOME>/agent/agent-new-session-diagnostics.json (default ~/.pi/agent/agent-new-session-diagnostics.json); recover the exact returned requestId from the originating tool result and correlate it before interpreting phase/confirmation. Other IDs are UNKNOWN; cancellation gets no automatic replay.
```

### 2. Schedule the continuation first

The continuation travels in two ways:

- **Normal path: the `kickoff`.** Pass the continuation as `kickoff` to
  `agent_new_session` (step 3). It is delivered into the new session at the
  moment of the switch, however late that is.
- **Fallback: one scheduled wake.** Call `agent_scheduler` in a separate tool
  call with `delayMinutes: 30` and confirm it succeeds. Its message says: read
  the diagnostics first and recover the exact returned request ID from the
  originating tool result (the fallback is scheduled before that ID exists).
  Interpret only matching diagnostics: `polling` means end the turn for idle;
  `done` confirms shutdown, and if kickoff work already resumed, do nothing
  more; `cancelled` means report once with no automatic replay or override;
  `failed` means report the unconfirmed outcome once, not forced recovery.
  A missing ID or another request's diagnostics is UNKNOWN for this request.

Never batch scheduling and `agent_new_session` in parallel.

The switch has **no give-up window** (changed 13 October 2026). An owner
message or a scheduler wake arriving after the request starts an ordinary turn;
the switch simply waits for that turn to end. Before this change the bridge
failed after 30 seconds of non-idle time, and two coordinator refreshes were
lost to an owner message arriving at the wrong moment.

### 3. Trigger the tool

After scheduling succeeds, call:

```json
{ "kickoff": "RESUME AFTER NEW SESSION: ..." }
```

with `agent_new_session`.

A successful tool response says the new session was deferred and gives a
request ID. Correlate that exact ID, including when the response is coalesced;
do not infer identity from cwd or PI_HOME. The switch occurs after the current
turn ends and Pi becomes idle. A deferred response is not completed replacement.

### 4. Stop immediately

After calling `agent_new_session`:

- call no more tools
- write no files
- start no tasks
- end the turn

The old session is about to be destroyed.

## Diagnostics

Canonical path:

```text
<PI_HOME>/agent/agent-new-session-diagnostics.json
```

Default on this host:

```text
C:/Users/you/.pi/agent/agent-new-session-diagnostics.json
```

Interpretation:

- **Correlation first:** compare `requestId` with the exact ID returned by the
  tool. Another request's global diagnostics are **UNKNOWN** for this request,
  even with the same cwd/PI_HOME; they do not establish why an SDK veto occurred.
- **Shutdown confirmed:** matching `phase: "done"`, `newSessionConfirmed: true`,
  and `confirmedBy: "session_shutdown:new"`. Shutdown alone does not prove
  successor creation, kickoff delivery or resumed work.
- **Waiting:** `phase: "polling"`. The switch is waiting for the session to go
  idle. End the turn; do not ask the user anything.
- **Cancelled:** matching `phase: "cancelled"`, `newSessionCancelled: true`.
  The SDK admission veto kept the current session and incoming work intact.
  Report once; do not automatically replay, override or reopen the window.
- **Failure:** matching `phase: "failed"` with no authoritative confirmation.
  Report the unconfirmed outcome once; do not claim replacement never happened.
- **Historical fields:** `executeCommandAvailable`,
  `executeCommandRejected`, and `executeCommandDurationMs` remain in the
  diagnostics schema for compatibility. In bridge v4 they no longer imply a
  dependency on the private core patch.
- Confirmation wins over late timeout/rejection metadata.

Compact refresh records live at
`<PI_HOME>/agent/agent-new-session-refreshes/<requestId>.jsonl`
(default `~/.pi/agent/agent-new-session-refreshes/<requestId>.jsonl`). Each
exclusive file contains one JSON line: request ID, confirmation time, cwd and
confirmed outcome (plus schema/version and confirmation source), never the
continuation. Only confirmed bridge commands create records; duplicate or late
updates do not rewrite them. Failed/unconfirmed requests stay in diagnostics.
Recording is best-effort, not a transaction/fsync guarantee: a crash or write
failure can leave a missing/partial record; an existing file is not repaired.
Read latest diagnostics first and correlate the exact ID. A valid exact-ID
confirmation record may confirm that request's shutdown even when global
latest diagnostics name another request. Absence or a partial record is
inconclusive. Neither diagnostics nor a shutdown record alone proves successor
kickoff; check request-owned resumed-work evidence before resuming fallback work.

## Recovery

If the loaded `agent_new_session` tool still says `pi.executeCommand is not
available`, that identifies the pre-v4 extension still resident in memory, not
authority to reload or restart it. Leave installed-runtime changes to explicit
human authorization. Do not reapply the legacy core patch; it cannot patch the
bundled CLI.

A legitimate SDK cancellation is not an instruction to retry manually, bypass
admission or recover a window automatically. Preserve any genuine refusal
notice; the responsible admission handler must be established separately.
For other unconfirmed outcomes, report once and leave any recovery to explicit
human authorization.

## Safety invariants

- Schedule the fallback first; carry the continuation in `kickoff`.
- Dispatch only after stable idle.
- Always set `expandPromptTemplates: true`.
- Treat exact-request `session_shutdown:new` as authoritative for shutdown only.
- Never automatically retry an explicit SDK veto or infer status from another ID.
- Use only the replacement context inside `withSession`.
- Do not await a replacement-session LLM turn from the old command handler.
- Stop immediately after the tool call.
