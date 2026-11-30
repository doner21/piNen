# Agent Scheduler Extension Intake

## Original prompt

> I need to be able to give agents schedulers. So for instance, if you were waiting for a download to finish we didn't need to actually be active as an agent. You should be able to create a scheduler, schedules in a countdown for when you should come back online to check if the download is finished. This could be anything that requires you to be switched off and at some later date or time to be put back on again. For instance, you may decide you want to run a headless agent to do some work, but you might decide that you need to schedule an estimated time to check if the agent has finished. The intent here is to create a scheduling extension that any agent can call upon to instantiate them back into action after they have switched themselves off. The user may decide to use this scheduling extension to turn an agent on to do specific tasks at certain times.

## Task statement

Create a Pi extension that lets agents schedule future wake-ups. A wake-up should be able to re-inject a user message into Pi after a relative countdown or absolute date/time so the agent can resume with a concrete task, such as checking a download or a headless subagent status.

## Primary users

- The active LLM agent, via an LLM-callable tool.
- The human user, via slash commands.
- Future automation workflows that need delayed agent activation.

## Core use cases

1. **Countdown wake-up**: Agent schedules itself to return in N seconds/minutes/hours/days with a prompt like "Check whether download X is done".
2. **Absolute wake-up**: User or agent schedules a task for a specific ISO/local time.
3. **List schedules**: Agent/user can inspect pending/completed/cancelled schedules.
4. **Cancel schedules**: Agent/user can cancel an unneeded wake-up.
5. **Persistence across reloads/restarts**: Schedules should survive extension reloads and Pi restarts as long as Pi is later opened again.
6. **Safe offline behavior**: If Pi is closed when a schedule becomes due, the extension should trigger it on next session start and clearly mark it as overdue.

## Invariants

- The extension must not start timers in the factory; timers must be session-scoped and cleaned up on `session_shutdown`.
- The tool must never silently create an immediate infinite loop; schedules due at or before now should be nudged to a small minimum delay or require an explicit immediate action policy.
- Scheduled messages must be explicit user messages (via `pi.sendUserMessage`) so they trigger agent turns when Pi is running.
- Schedules must be persisted outside transient in-memory state.
- Cancelling a schedule must prevent future triggering.
- A triggered schedule should not trigger repeatedly after completion.
- The implementation must work without UI in JSON/print/RPC contexts, with UI notifications only when available.

## Design constraints from Pi docs

- Extension background resources should be started on `session_start` or from commands/tools, not in the extension factory.
- `session_shutdown` should clear timers/resources.
- Tools get `ExtensionContext`, not `ExtensionCommandContext`, so tools cannot call session-switching/reload APIs directly.
- `pi.sendUserMessage(content, { deliverAs })` can inject a future user turn. If the agent is busy when a timer fires, use `followUp` to avoid interrupting active work.
- Extension state can be persisted with custom session entries, but cross-session/global scheduling is better served by a JSON state file under the Pi agent directory.

## Proposed artifact location

- Extension implementation: `agent/extensions/agent-scheduler/index.ts`
- Persistent store: `agent/scheduler.json` (computed with `getAgentDir()` at runtime)
- Intake artifact: `agent/extensions/agent-scheduler/intake.md`

## Public API candidates

### Tool: `agent_scheduler`

Actions:
- `schedule`: create a future wake-up.
- `list`: list schedules.
- `cancel`: cancel a pending schedule.
- `get`: inspect one schedule.

Schedule inputs:
- `message`: the future user prompt to send.
- `delaySeconds` or `delayMinutes`: relative countdown.
- `at`: absolute time, preferably ISO 8601; local parse accepted with warning/details.
- `label`: optional human-readable purpose.

### Commands

- `/schedule-agent <delay> <message>` for quick countdowns (`10m`, `2h`, `1d`).
- `/schedules` list pending schedules.
- `/cancel-schedule <id>` cancel a schedule.

## Success criteria

- Extension compiles/loads as a Pi extension.
- LLM-callable tool can create, list, get, and cancel schedules.
- Slash commands cover basic user workflows.
- Timers are restored on session start and cleared on shutdown.
- Due/overdue schedules trigger once by calling `pi.sendUserMessage`.
- Persistent JSON survives reloads/restarts.
- Verification includes at least a static/type/syntax check and a direct source inspection for lifecycle, persistence, and wake-up behavior.

## Non-goals for first version

- Operating-system-level wake from sleep or launching Pi when no Pi process is running.
- Cron daemon/service installation.
- Distributed scheduling across machines.
- Complex recurrence rules.
- Calendar integration.

## Open questions / assumptions

- Assumption: "instantiate them back into action" means re-injecting a user message into a running Pi session or on the next Pi startup if the due time passed while closed. It does not mean launching Pi from the OS when no process exists.
- Assumption: global schedules are acceptable; a future version can add per-project scoping.
- Assumption: user will reload/restart Pi after installing the extension.

## Historical original orchestration request (not this build's role routing)

1. Intake file must be written before planning.
2. GPT 5.5 creates the initial plan.
3. Opus 4.8 critiques the plan.
4. Orchestrator/GPT 5.5 reads the critique and updates the plan.
5. GLM 5.2 executes the updated plan.
6. DeepSeek V4 Pro verifies.
7. Loop plan/update/execute/verify until successful verification.

## Round10.4 items18 + 11 — bounded scheduler-only candidate

This candidate does not restore the rolled-back SDK/global admission implementation. Historical independent/limited-proof PASS, subsequent ordinary-input/wake real-use failure, and rollback remain unchanged. Ordinary prompts and ordinary scheduler envelopes retain their normal input/context path; there is no recovery-only admission layer.

### Work contract

`agent_scheduler` adds `action: "work"`. Inspect with that action alone, or record `workState: active|paused|stopped|done`, `nextTask`, `question`, `defaultAnswer`, `worker: none|live|unknown`, and `mutation: clear|unknown`. `workId` may identify explicitly authorized work but cannot reset an existing budget or transfer authority. `remind: true` emits at most two scheduler-owned reminder results; question/default/count are retained when closing scope. `/scheduler-work [state [JSON fields]]` is the owner equivalent. Example:

```
/scheduler-work active {"nextTask":"Inspect the already authorized build status","question":"Which report format?","defaultAnswer":"plain text","worker":"unknown","mutation":"unknown"}
/scheduler-work done {"nextTask":""}
```

Record the next **explicitly authorized** sensible task, or say scope done/blocked. Legacy active work with a recorded `nextTask` requires explicit empty `nextTask` for genuine completion; generic `done` leaves that work active. A question must retain its default and need not block unrelated authorized work. Automatic activity only inspects this state and reports; it does not begin a new writer or manufacture authorization from prose.

### Intermediate steps and authorized parent scope (tg-718528673)

Before completing a narrow step, separately record the already authorized parent scope and **one** remaining obligation. Neither `completedStep`, generic `done`, nor `nextTask:""` resolves this record:

```
/scheduler-work active {"remainingObligation":{"id":"delivery-18","parentScope":"Already authorized item18 correction","task":"Finish authorized implementation, review and delivery report"},"nextTask":"Review evidence"}
/scheduler-work done {"completedStep":"Evidence review","nextTask":""}
/scheduler-work done {"resolveObligation":"delivery-18","nextTask":""}
```

The middle command reports deferred completion, retains the obligation and active scope, and uses existing bounded read-only inspection if the final ordinary check is cancelled. The final command explicitly asserts the matching obligation was completed or withdrawn, permitting genuine closure. Tool equivalents use `action:"work"` and the same fields (`workState` supplies the command state). An outstanding record cannot be overwritten; resolve its exact id before registering another. `paused`/`stopped` remain immediate and retain the record without automatic activity; `active` explicitly resumes. Step transitions never change session/work/route identity, replenish the one inspection budget or reset the two-reminder count.

No prose analysis manufactures parent authorization. Legacy records remain readable without invented obligations, and already-closed legacy state is not retroactively reopened. If parent scope was never represented, or the agent falsely asserts explicit resolution of every obligation, the scheduler cannot know the semantic truth. This correction supplies inspection/status, not automatic implementation or worker/test replay.

### Durable authority and delivery

The existing locked/atomic scheduler store holds a bounded recovery ledger (128 sessions, no authority-evicting pruning). Exact session file/ID, work ID, active-branch ancestor, selected provider/model/API/base URL and thinking level bind each record. Route details stay local and are not included in tool summaries. One action per session is a conservative monotonic budget, not one per repeated error or tool call. The persisted user/context boundary registers provisional protection independently of user `message_end` persistence ordering; successful provisional work closes rather than becoming endless active scope. Idle startup creates no work. A session/file identity marker records actual work establishment, not read-only work inspection. A missing established **individual** work record is unavailable even when the enclosing recovery object is valid; it cannot recreate consumed0/reminders0 authority. Malformed/unreadable storage never becomes fresh authority. Unreadable storage is left untouched and reported unavailable rather than silently replaced. Recovery bookkeeping failures in ordinary `tool_call` are caught: automatic recovery is conservatively disabled, a bounded payload-free diagnostic/session marker is recorded, and the ordinary tool body remains permitted. This does not lift a genuinely owned inspection guard.

Finalized assistant messages and the declared `agent_before_settle` boundary identify a narrow connection/network error. A durable claim precedes one same-selected-route, read-only inspection continuation. Permanent/unclassified errors consume the budget without retry; repeated errors, lost results and reload do not refill it. Abort/pause/stop, genuine explicit completion, route/session/branch drift and shutdown suppress automatic action. The owned activity permits only built-in read/grep/find/ls and scheduler inspection/termination, not shell, mutation, custom tools, helper launch/replay/adoption or collector resets. An accepted ordinary input or ordinary scheduler receipt at the persisted context boundary clears the activity guard; dispatch alone and raw queued input cannot unguard a still-running inspection. Entering `agent_before_settle` is not settlement: chained continuations keep inspection restrictions until actual `agent_settled` or accepted ordinary activity. Exact appended automatic receipts can reconstruct only their owned guard after reload. No regular admission policy is replaced.

Explicitly active work without a matching pending/delivering wake receives one distinct inspection record through the **existing** scheduler clock. Matching ordinary wakes supply coverage unchanged; delivering is possibly delivered and cannot justify a competitor. Tool and slash cancellation retain inspection coverage in the same atomic write, never the cancelled task. Eligible accepted provisional work receives distinct **conditional** cancellation coverage in that transaction, without requiring explicit active state. Actual successful settlement retires provisional coverage; an interrupted turn can restore only its existing durable coverage, not invent startup work. A failed cancellation commit retains its predecessor, while committed result loss reconciles the existing receipt. Accepted ordinary wakes establish/reopen provisional work just like ordinary input, without resetting consumption or overriding explicit pause/stop/done. A continuation retires its owned pending record before requesting continuation; a backstop claim spends the same budget before dispatch. Stop/done retire only exact owned automatic records, not unrelated ordinary schedules. Coordinator coverage uses explicit launch ownership rather than labels, and its pending record is the idempotent receipt for a lost result.

Void `sendUserMessage` is not delivery: confirmation requires the actual user entry on the active branch. New automatic confirmation additionally matches the exact session/envelope/claim timestamp. Confirmed `/new` ordinary retargeting and existing fork/busy-input controls remain; automatic records do not retarget. Async effects recheck generation/session after storage awaits; owned background work is joined naturally during shutdown. No additional timer machinery, provider setting or transport limit is added.

### Verification and limits

Historical technique reference only (not executed for this follow-up): the existing no-argv built-in-only `agent/extensions/tests/item18-11-recovery.test.cjs` transforms each whole TypeScript source with Node's `stripTypeScriptTypes`, registers the real extension against narrow import fixtures and drives registered tool admission **before** tool bodies, finalized assistant/tool messages, `turn_end`, materialized boundary drafts, context and separate dispatch/append confirmation. Storage and the existing clock are finite/in-memory. It retains installed-baseline causal controls and adds six behavioral differentials against immutable exact pre-repair source. The same ordinary spine on all three sources schedules and completes ordinary work, actually appends its ordinary wake, cancels the remaining last wake, and fails before settlement; only repaired source supplies one guarded recovery, without substituting explicit active state. Controls exercise provisional cancellation commit failure/result loss/reload before final events, ordinary tools under read/lock/write/rename faults before/after exhaustion, individual ledger loss, chained boundaries, early/due and final timer rearms, metadata-only corruption, and actual ordinary delivery after total-store readability returns. It uses no physical test fixtures, providers, SDK implementation, subprocesses, process queries or real test timers. Qualified adapter results, not this prose, determine test status; the fresh reviewer must run the same test independently.

Limitations/follow-up: this is bounded inspection recovery and explicit-work-state idle coverage, not arbitrary writer crash recovery, automatic next-task execution, all-window/hour-bound progress or a guaranteed solution to every stranded-window cause. Arbitrary prose stop/intention, external worker closure/mutation outcomes, and reminders through unrelated tools are not mechanically knowable; report them honestly via explicit state. A missing ledger and missing session marker together cannot be distinguished from genuine first use; valid-looking rollback of both independent stores is **not** tamper-proof monotonicity. A totally unreadable schedule store cannot make durable claims while unreadable: ordinary input/tools remain usable, and existing lifecycle events rediscover valid schedules after storage recovery. An atomic final provider-admission fence is unavailable through supported extension APIs: identity is checked immediately before extension-owned effects, not atomically at provider admission. No real-model/install proof is claimed by synthetic tests. Parent owns later guarded install/undo, normal own-window proof and outside process reconciliation. The reported 30-second WebSocket cause remains unproven here; no HTTP/provider/WebSocket limits were changed.

The focused follow-up test is `agent/extensions/tests/item18-step-completion.test.cjs`, run only through the supplied standard `pi-test-node-file` operation. It loads the whole current extension and exact external pre-edit baseline named by `reference/STEP-BASELINE.json`, retains causal active-nextTask/done/cancel/success failures in both orders, then verifies candidate inspection/append/guard behavior and explicit-obligation, ordinary coverage, completion/pause/stop, identity and exhausted-budget controls. Its filesystem and captured existing clock are finite/in-memory; it starts no children. Qualified adapter results and a fresh independent run determine success; see `ITEM18-STEP-NOTES.md`. No historical suite is run or adopted.

### Repair follow-ups (not runtime proof)

The public `sendUserMessage` contract is void; the unsupported Promise-compatibility rejection branch was removed rather than leaving unjoined work. Every existing timer rearm now retains its lifecycle context; absent context is not idle authorization. Provider admission still has no atomic route fence in public APIs. Existing ordinary-envelope confirmation and process-lease/stale-lock policies remain outside this repair. If session-marker persistence itself fails, the runtime can still disable automatic recovery locally, but cannot promise cross-reload authority detection without a durable independent marker. No installation, real-provider disconnect test, own-window proof or independent-review verdict is asserted here.
